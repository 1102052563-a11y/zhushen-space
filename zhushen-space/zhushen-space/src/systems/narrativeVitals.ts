import { resolveNpcPresence } from './npcPresence';
import { useNpc, isGhostNpc, type NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import {
  clampBaseAttrs, lvFromRealm, realmFromLevel,
  TIERS, TIER_LEVEL_RANGE, attrCapForTier,
} from './derivedStats';
import { useGame } from '../store/gameStore';
import { isMvuMode } from '../store/variableMode';
import { playerMaxHp, playerMaxEp } from './playerVitals';
import { useCharacters } from '../store/characterStore';
import { generateNpcAttrs, resolveForm, generateLuck } from './npcAttrGen';
import { tierIdxOf, logArbitration } from './npcGrowthGuard';
import { nominalTierNum, peakCapForTier, clampToTierWindow, bioInnate } from './bioStrength';
import { npcCombatStats } from './combatStats';

/* 直接从正文「人物信息卡」抽取六维并写入对应角色（主角/已建档NPC，按名字匹配）。
   解决"正文卡里写了六维但演化没照抄/漏项导致属性与正文不一致"。 */
export function applyNarrativeAttrs(narrative: string) {
  // 名称/姓名…(窗口内)…六维[属性]: 力X[｜| ]敏Y…幸C —— 容忍"姓名/名称"、"六维属性："、全角｜、空格、冒号
  const re = /(?:名称|姓名)\s*[:：]\s*([^\n（(｜|]{1,20})[\s\S]{0,320}?六维[^力\n]{0,8}?力[量]?\s*[:：]?\s*(\d{1,3})[^敏\n]{0,6}?敏[捷]?\s*[:：]?\s*(\d{1,3})[^体\n]{0,6}?体[质]?\s*[:：]?\s*(\d{1,3})[^智\n]{0,6}?智[力]?\s*[:：]?\s*(\d{1,3})[^魅\n]{0,6}?魅[力]?\s*[:：]?\s*(\d{1,3})[^幸\n]{0,6}?幸[运]?\s*[:：]?\s*(\d{1,3})/g;
  let m: RegExpExecArray | null; let applied = 0;
  const npc = useNpc.getState();
  const P = usePlayer.getState();
  const pName = P.profile.name?.trim();
  while ((m = re.exec(narrative)) !== null) {
    const name = m[1].trim();
    if (!name) continue;
    const attrs = { str: +m[2], agi: +m[3], con: +m[4], int: +m[5], cha: +m[6], luck: +m[7] };
    // 主角？仅当主角六维仍是未分配的默认(全5)时才用正文卡填充；已分配过(创建/加点)就不让正文卡覆盖，
    // 避免"创建时加好的点、进世界被 AI 卡写回 5"的清零 bug（主角属性以创建+主角演化 character.B1.attrs 为准）。
    if (pName && (name === pName || name.includes(pName) || pName.includes(name))) {
      const c = P.profile.attrs;
      const untouched = !c || (c.str === 5 && c.agi === 5 && c.con === 5 && c.int === 5 && c.cha === 5 && c.luck === 5);
      if (untouched) { P.setProfile({ attrs: clampBaseAttrs(attrs, P.profile.tier, P.profile.level) }); applied++; }
      continue;
    }
    // 已建档 NPC（按名字匹配；卡名常含前缀如"灰烬拾荒者·卡尔"，做包含匹配，名字≥2字防误配）
    const rec = Object.values(npc.npcs).find((r) => {
      const rn = r.name?.trim();
      return rn && rn !== r.id && rn.length >= 2 && (rn === name || name.includes(rn) || rn.includes(name));
    });
    // 幸运不照抄卡片(前端独占)：保留该 NPC 现有幸运，随后由 ensureNpcLuck 统一重算为 base+delta
    if (rec) { npc.upsertNpc(rec.id, { attrs: { ...clampBaseAttrs(attrs, rec.realm), luck: rec.attrs?.luck ?? attrs.luck } }); applied++; }
  }
  if (applied > 0) console.log(`[Attr] 从正文人物卡照抄六维：${applied} 个角色`);
}

// 敌怪 / 死亡 词：正文血量兜底用来识别「这行 HP 属于被击杀的对手，不是主角/友方」（主角与NPC共用）
const OTHER_VITAL_WORDS = '敌|怪|魔物|魔兽|妖兽|对手|尸体|死亡|阵亡|殒命|陨落|被击败|被击杀|被斩杀|被斩|被杀|斩杀|击杀|灰飞烟灭|化作飞灰|消散|湮灭|Boss|BOSS';

type VitalDetail = { end: number; before: number; value: [number, number] };

/** 例：状态与收益：主角轮休调息恢复HP 6点（186/200 -> 192/200）、净恢复EP 16点（118/150 -> 134/150）。
 *  只读主角开头的已发生明细。变化量仅用来验算，准备和收尾都直接取终值，避免重复加减。 */
function playerVitalDetails(narrative: string, maxHp: number, maxEp: number) {
  const latest: { hp?: VitalDetail; mp?: VitalDetail } = {};
  const peers: [number, number][] = [];
  const rows = /^[ \t>*]*状态与收益[ \t*]*[:：]([^\r\n<]*)/gm;
  const player = /(?:^|[；;])[ \t*]*主角([^；;。！？]*)([；;](?![ \t*]*(?:主角|当前|HP|EP|MP)).*)?/i;
  const action = /^(?:轮休|调息|休整|休息|冥想|睡眠|进食|饮水|自然|战后|赛后|治疗|疗伤|救护|后|并|已|累计|实际|共|净)+/;
  const change = /^(恢复|回复|消耗|损失|扣除)(HP|EP|MP)(\d{1,7})点?[（(](\d{1,7})\/(\d{1,7})(?:->|→|=>|➜|⟶)(\d{1,7})\/(\d{1,7})[）)]$/i;
  for (const row of narrative.matchAll(rows)) {
    // 同一行可能先写物品或同伴，再写主角。只从分句开头认主语，排除前后同伴的数值。
    const self = player.exec(row[1]);
    if (!self) continue;
    const start = row.index + row[0].length - row[1].length + self.index;
    const end = start + self[0].length;
    if (self.index) peers.push([row.index, start]);
    if (self[2]) peers.push([end - self[2].length, end]);
    for (const part of self[1].replace(/[ \t*]/g, '').split(/[、，,]/)) {
      const m = change.exec(part.replace(action, ''));
      if (!m) break;
      const key = m[2].toUpperCase() === 'HP' ? 'hp' : 'mp';
      const max = key === 'hp' ? maxHp : maxEp;
      const [amount, before, oldMax, after, newMax] = m.slice(3).map(Number);
      const delta = /恢复|回复/.test(m[1]) ? amount : -amount;
      if (!amount || before > max || after > max || oldMax !== max || newMax !== max || after - before !== delta) continue;
      latest[key] = { end, before, value: [after, max] };
    }
  }
  return { ...latest, belongsToPeer: (at: number) => peers.some(([start, end]) => at >= start && at < end) };
}

type CombatValues = { hp: Record<string, number>; ep: Record<string, number> };

// 战报重复讲述的伤害不能再扣一次。若同一回合还去治疗，后续各阶段须共用治疗后的终值。
export function combatAftercare(combat: CombatValues | null, narrative: string, mvu?: { pending?: string }) {
  if (!combat || mvu?.pending || !/战后|赛后|离场后|恢复点|治疗|疗伤|救护|诊疗/.test(narrative)) return combat;
  const current = useGame.getState().player;
  const maxHp = playerMaxHp(), maxEp = playerMaxEp();
  const details = playerVitalDetails(narrative, maxHp, maxEp);
  function retain(values: Record<string, number>, limit: number, applied: number | undefined, detail?: VitalDetail) {
    // MVU 只保留已实际提交的增加，不能凭叙述补一条未批准的更新。常规模式核对主角、起值、上限和差额。
    const end = mvu ? applied : detail?.before === values.B1 ? detail.value[0] : undefined;
    return end != null && Number.isFinite(end) && end > values.B1 && end <= limit ? { ...values, B1: end } : values;
  }
  return { hp: retain(combat.hp, maxHp, current.hp, details.hp), ep: retain(combat.ep, maxEp, current.mp, details.mp) };
}

/* 从正文抽取主角「当前HP：X/Y」「当前EP/MP：X/Y」并写入 gameStore（取最后一次=最新状态）。
   解决"正文说 HP 恢复到 145/160、侧栏 HP 却没变"——AI 漏输出 hp.B1 时用正文显式数值兜底。仅认带"当前"的状态行，避免误抓 NPC 卡。
   防误抓：HP/EP 行的直接主语若是别的角色/敌怪（如战死敌人「当前HP：0」），或归零行没有「主角/你/我」主语，就不当作主角 → 修复"敌人死亡 HP=0 被写成主角 HP=0"。 */
export function applyNarrativeVitals(narrative: string, settled: readonly ('hp'|'mp')[] = []) {
  const g = useGame.getState();
  const dmh = playerMaxHp(), dme = playerMaxEp();   // 真实上限：六维 + 装备 + 被动/天赋上限加成
  const details = playerVitalDetails(narrative, dmh, dme);
  // 别的角色名（含敌怪死亡词）：HP 行紧前若出现，说明那行 HP 不是主角的
  const otherNames = Object.values(useNpc.getState().npcs)
    .map((r) => (r.name || '').split('|')[0].trim())
    .filter((n) => n.length >= 2 && !/^(主角|你|我)$/.test(n))
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const OTHER_RE = new RegExp([...otherNames, OTHER_VITAL_WORDS].join('|'));
  const SELF_RE = /(?:主角|你|我)的?$/;   // 直接主语是「主角/你/我」才算主角自己
  // 取「与主角关联」的最后一个 X/Y：直接主语是别人→跳过；主语空缺但同句前文有敌怪→跳过；HP 归零须有主角主语
  const grabLast = (src: string, field: 'hp' | 'mp'): [number, number] | null => {
    const r = new RegExp(src, 'gi'); let m: RegExpExecArray | null, last: [number, number] | null = null;
    // 已核实明细之前的伤害或消耗只是中间值。仍需检查后续的战斗和正式状态结算。
    r.lastIndex = details[field]?.end ?? 0;
    while ((m = r.exec(narrative)) !== null) {
      if (details.belongsToPeer(m.index)) continue;
      const before = narrative.slice(Math.max(0, m.index - 30), m.index);
      const seg = (before.split(/[。！？!?\n，,、；;]/).pop() || '').trim();   // 紧贴 HP 的那一小句（直接主语）
      const self = SELF_RE.test(seg);
      if (OTHER_RE.test(seg)) continue;               // 直接主语是别的角色/敌怪
      if (!self && OTHER_RE.test(before)) continue;   // 主语空缺，但同句前文提到敌怪（如「斩杀X，当前HP：0」）
      const cur = Number(m[1]);
      if (field === 'hp' && cur === 0 && !self) continue;  // HP 归零须有「主角/你/我」直接主语（防战死敌人误判）
      last = [cur, Number(m[2])];
    }
    return last;
  };
  // 只有当正文报的"上限"与真实上限相符(±容差)时，才采信它的"当前值"；
  // 否则（如开局 AI 在人物卡瞎写「当前HP：100/100」）忽略，避免把刚拉满的主角写回默认值。只写当前值、不写 gameStore 上限。
  const within = (max: number, dm: number) => dm > 0 && Math.abs(max - dm) <= Math.max(6, dm * 0.12);
  // ★优先认「以 主角/你/我 开头的整行」（<状态结算> 逐行一个角色，主角一行同时含 HP 与 EP）：
  //   从这一行里同取 HP+EP，与该行是否有 NPC、NPC 是否已建档全无关——根治"主角行(96/100)后紧跟
  //   NPC 行(女性村民 14/20)时、NPC 的当前值被 grabLast 当成最后匹配写成主角血量"。取最后一条主角行=最新。
  const SELF_LINE_RE = /^[ \t　【\[（(]*(?:主角|你|我)(?:[\s：:的】\]）)（(][^\n]*)?$/gim;
  let selfHp: [number, number] | null = null, selfEp: [number, number] | null = null;
  for (let lm: RegExpExecArray | null; (lm = SELF_LINE_RE.exec(narrative)) !== null; ) {
    const line = lm[0];
    const h = line.match(/当前\s*(?:HP|血量|生命值?)\s*[:：]\s*(\d{1,7})\s*\/\s*(\d{1,7})/i);
    const e = line.match(/当前\s*(?:EP|MP|蓝量|法力|能量|精力)\s*[:：]\s*(\d{1,7})\s*\/\s*(\d{1,7})/i);
    if (h && lm.index >= (details.hp?.end ?? 0)) selfHp = [Number(h[1]), Number(h[2])];
    if (e && lm.index >= (details.mp?.end ?? 0)) selfEp = [Number(e[1]), Number(e[2])];
  }
  // 先认「当前HP：X/Y」（主角行优先，否则 grabLast 兜底）；没有则认成长块箭头「HP: 180/180 -> 400/400」取箭头后的最终值
  const hp = selfHp ?? grabLast('当前\\s*(?:HP|血量|生命值?)\\s*[:：]\\s*(\\d{1,7})\\s*/\\s*(\\d{1,7})', 'hp')
    ?? grabLast('(?:HP|血量|生命值?)\\s*[:：]?\\s*\\d{1,7}\\s*/\\s*\\d{1,7}\\s*(?:->|→|=>|➜|⟶)\\s*(\\d{1,7})\\s*/\\s*(\\d{1,7})', 'hp')
    ?? details.hp?.value;
  // 采信条件：① 受伤值（当前<上限）→ 直接采信（正文报的上限哪怕和前端算的略有出入，当前血量仍是真实的，钳到前端上限即可）；
  //          ② 满血值（当前=上限）→ 仍要求上限相符，防开局 AI 瞎写「100/100」把刚拉满的主角写回默认。
  const hpOk = !settled.includes('hp') && !!hp && hp[0] >= 0 && hp[1] > 0 && (hp[0] < hp[1] || within(hp[1], dmh));
  if (hpOk) g.setPlayerField('hp', Math.min(hp![0], dmh));
  const ep = selfEp ?? grabLast('当前\\s*(?:EP|MP|蓝量|法力|能量|精力)\\s*[:：]\\s*(\\d{1,7})\\s*/\\s*(\\d{1,7})', 'mp')
    ?? grabLast('(?:EP|MP|蓝量|法力|能量|精力)\\s*[:：]?\\s*\\d{1,7}\\s*/\\s*\\d{1,7}\\s*(?:->|→|=>|➜|⟶)\\s*(\\d{1,7})\\s*/\\s*(\\d{1,7})', 'mp')
    ?? details.mp?.value;
  const epOk = !settled.includes('mp') && !!ep && ep[0] >= 0 && ep[1] > 0 && (ep[0] < ep[1] || within(ep[1], dme));
  if (epOk) g.setPlayerField('mp', Math.min(ep![0], dme));
  if (hpOk || epOk) console.log(`[Vitals] 正文照抄主角 ${hpOk ? `HP ${hp![0]}/${dmh}` : ''} ${epOk ? `EP ${ep![0]}/${dme}` : ''}`);
}

/* 从正文抽取【NPC】「(当前)HP/EP：X/Y」写入 npcStore（参考主角 applyNarrativeVitals 逻辑，按 NPC 名字定位）：
   名字后窗口内找 HP/EP；仅当正文报的上限与该 NPC 真实上限(体×20/智×15)相符时才采信，
   既避免误抓邻近角色、也避免 AI 瞎写的数值；只写当前值、上限由六维自动算。AI 漏输出 hp.<id> 时兜底。
   防误抓：名字与 HP 之间若跨到了别的角色名/敌怪死亡词（如「李雷斩杀哥布林，哥布林当前HP：0」），这段 HP 属于别人 → 跳过。*/
export function applyNarrativeNpcVitals(narrative: string) {
  const npc = useNpc.getState();
  const recs = Object.values(npc.npcs).filter((r) => r.name && r.name !== r.id && r.name.trim().length >= 2 && !r.isDead && r.attrs);
  if (recs.length === 0) return;
  const within = (max: number, dm: number) => dm > 0 && Math.abs(max - dm) <= Math.max(8, dm * 0.15);
  const allNames = recs.map((r) => r.name.split('|')[0].trim());
  let applied = 0;
  for (const r of recs) {
    const { maxHp: dmh, maxMp: dme } = npcPanelLimits(r);
    const selfName = r.name.split('|')[0].trim();
    const nameEsc = selfName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 跨越词：别的角色名 + 敌怪死亡词；出现在 name→HP 之间，说明这段 HP 属于别人
    const others = allNames.filter((n) => n !== selfName).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const CROSS_RE = new RegExp([...others, OTHER_VITAL_WORDS].join('|'));
    const grab = (kws: string, dm: number): number | null => {
      if (dm <= 0) return null;
      const re = new RegExp(`${nameEsc}([\\s\\S]{0,160}?)(?:当前)?\\s*(?:${kws})\\s*[:：]\\s*(\\d{1,7})\\s*/\\s*(\\d{1,7})`, 'gi');
      let m: RegExpExecArray | null, last: [number, number] | null = null;
      while ((m = re.exec(narrative)) !== null) {
        if (CROSS_RE.test(m[1])) continue;   // name→HP 之间跨到别的角色/敌怪 → 不是本人的状态行
        last = [Number(m[2]), Number(m[3])];
      }
      // 受伤值(当前<上限)直接采信(钳到前端上限)；满血值才要求上限相符——与主角 applyNarrativeVitals 同口径
      return last && last[0] >= 0 && last[1] > 0 && (last[0] < last[1] || within(last[1], dm)) ? Math.min(last[0], dm) : null;
    };
    const hp = grab('HP|血量|生命值?', dmh);
    const ep = grab('EP|MP|蓝量|法力|能量|精力', dme);
    const patch: Partial<NpcRecord> = {};
    // 顺手把存储上限缓存刷成真实上限：手动回满(attr缺失兜底)/镜像表/派遣等读 rec.maxHp 的地方不再拿到陈旧值
    if (hp != null) { patch.hp = hp; patch.maxHp = dmh; }
    if (ep != null) { patch.mp = ep; patch.maxMp = dme; }
    if (Object.keys(patch).length) { npc.upsertNpc(r.id, patch); applied++; }
  }
  if (applied > 0) console.log(`[Vitals] 正文照抄 NPC HP/EP：${applied} 个角色`);
}

function parseTierNum(realm?: string): number {
  const map: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  const m = /([一二三四五六七八九])阶/.exec(realm ?? '');
  if (m) return map[m[1]];
  if (/无上|巅峰至强/.test(realm ?? '')) return 9;
  if (/至强|绝强/.test(realm ?? '')) return 9;
  return 1;
}
/* 给在场、缺六维（或五项全等=平均默认）的 NPC 自动生成六维——走 bioStrength 机械引擎
   (注水分配/形态压制/定位纠偏/闭环自检)，与属性面板·生物强度显示同尺度(ATTR_CAP)，治旧版尺度不一致+离谱 */
export function autoGenMissingAttrs(inScope?: (id: string) => boolean) {
  const npc = useNpc.getState(); let n = 0;
  for (const r of Object.values(npc.npcs)) {
    if (inScope && !inScope(r.id)) continue;
    if (r.isDead) continue;
    const a = r.attrs;
    const isDefault = !!a && a.str === 5 && a.agi === 5 && a.con === 5 && a.int === 5 && a.cha === 5; // 恰好默认 5/5/5/5/5
    // MVU 明确写出的均匀属性也是有效档案，不能在补缺或读档时重新随机分配。
    if (!a || (isDefault && !(r.attrsEstablished && isMvuMode()))) {
      const mT = /[Tt]\s*(\d)/.exec(`${r.bioStrength ?? ''} ${r.realm ?? ''}`);
      const attrs = generateNpcAttrs({
        tier: r.realm, level: lvFromRealm(r.realm),
        bioTier: mT ? Number(mT[1]) : parseTierNum(r.realm),                  // realm/bio 写了 T 档就用，否则按阶位序估，再被定位/窗口夹正
        type: r.unitType,                                                     // NPC 演化 ty 字段(封闭类型标签)→收编 职业排序/形态/凡人
        job: r.profession || r.realm,                                         // 类型缺失时的职业花名兜底(realm 身份段 神官/队长… 自动归类)
        role: `${r.profession ?? ''} ${r.realm ?? ''} ${r.npcTag ?? ''} ${r.bioStrength ?? ''}`,  // 身份段+职业+标签+AI给的bs定位 → 定位纠偏(首领抬、杂兵压)
        form: resolveForm(`${r.npcTag ?? ''}${r.profession ?? ''}${(r as any).species ?? ''}${r.name ?? ''}`),
        identity: r.npcTag, seed: r.id,
      });
      npc.upsertNpc(r.id, { attrs, attrsEstablished: true }); n++;   // 机械生成=一次完整建档 → 落锁，此后 AI 的 `=` 走增量收敛
    }
  }
  if (n > 0) console.log(`[Attr] 机械生成六维(bioStrength引擎)：${n} 个NPC`);
}

/* NPC 体检 npcSanitySweep（机械·零API·幂等）：载入后 + 回合末防漂哨之后各跑一遍，治历史脏档与漏网写入。
   跑点选在 guardNpcAttrDrift 之后＝体检修复不会被基线对账当"无据漂移"退回；🔒锁定字段随后由 enforceLocks 钉回，锁权威不破。
   ① realm 缺失/认不出阶位 → 按 Lv/bs 推保守阶位补全（治「空realm当一阶→六维静默夹平50 + HP自相矛盾」）；
   ② 战斗五维全相等且非默认5（如 50×5=历史夹平签名）→ 按档案机械重生成（默认5×5=未生成，留给 autoGenMissingAttrs）；
   ③ 存量六维超 本阶上限∧bs峰值 → 夹回存储值（与写入端 npcAttrRe 同口径，补历史脏数据的差）；
   ④ 资质占用率为负（阶位/等级矛盾余波·读取端 lvFromRealm 已夹）→ 只上报仲裁日志不改数；
   ⑤ attrsEstablished 回填：已有一套非全等六维的旧档 NPC 落锁，防演化把它当"未建档"整套重写。 */
export function npcSanitySweep(mvu = isMvuMode()): void {
  const npc = useNpc.getState();
  let fixed = 0;
  for (const r of Object.values(npc.npcs)) {
    if (r.isDead) continue;
    if (!r.name || r.name === r.id) continue;   // 无名壳（幽灵）不修饰，交 pruneGhostNpcs
    const patch: Partial<NpcRecord> = {};
    // ① realm 补全
    if (tierIdxOf((r.realm ?? '').split('|')[0]) < 0) {
      const mLv = /Lv\.?\s*(\d+)/i.exec((r.realm ?? '').split('|')[0]);
      const bsM = /T\s*(\d+)/i.exec(r.bioStrength ?? '');
      const tierName = mLv ? realmFromLevel(Number(mLv[1]))
        : bsM ? TIERS[Math.max(0, Math.min(8, Number(bsM[1]) - 2))]   // bs 档窗口所含的最低阶位（宁低勿高）
        : '一阶';
      const lv = mLv ? Number(mLv[1]) : (TIER_LEVEL_RANGE[tierName]?.[0] ?? 1);
      const idPart = (r.realm ?? '').includes('|') ? (r.realm as string).slice((r.realm as string).indexOf('|') + 1).trim() : (r.realm ?? '').trim();
      patch.realm = `${tierName}·Lv.${lv}${idPart ? '|' + idPart : ''}`;
      logArbitration(r.name, `体检：阶位缺失/认不出（「${r.realm || '∅'}」）→ 保守补全为「${patch.realm}」`);
    }
    const realmEff = patch.realm ?? r.realm;
    const a = r.attrs;
    if (a && !mvu) {
      const five = [a.str, a.agi, a.con, a.int, a.cha];
      const allEq = five.every((v) => v === five[0]);
      if (allEq && (five[0] ?? 0) > 5) {
        // ② 全等非默认 → 夹平签名：机械重生成（与 autoGenMissingAttrs 同参数口径）
        const bsM2 = /[Tt]\s*(\d)/.exec(`${r.bioStrength ?? ''} ${realmEff ?? ''}`);
        patch.attrs = generateNpcAttrs({
          tier: realmEff, level: lvFromRealm(realmEff),
          bioTier: bsM2 ? Number(bsM2[1]) : parseTierNum(realmEff),
          type: r.unitType, job: r.profession || realmEff,
          role: `${r.profession ?? ''} ${realmEff ?? ''} ${r.npcTag ?? ''} ${r.bioStrength ?? ''}`,
          form: resolveForm(`${r.npcTag ?? ''}${r.profession ?? ''}${r.name ?? ''}`),
          identity: r.npcTag, seed: r.id,
        });
        patch.attrsEstablished = true;
        logArbitration(r.name, `体检：战斗五维全等（${five[0]}×5＝历史夹平签名）→ 按档案机械重生成六维`);
      } else {
        // ③ 超上限夹回
        const tierCap = attrCapForTier(realmEff);
        const bsM3 = /T\s*(\d+)/i.exec(r.bioStrength ?? '');
        let cap = tierCap;
        if (bsM3) { const tn = nominalTierNum(realmEff, lvFromRealm(realmEff)); cap = Math.min(tierCap, peakCapForTier(clampToTierWindow(Number(bsM3[1]), tn), tn)); }
        if (isFinite(cap)) {
          const over = (['str', 'agi', 'con', 'int', 'cha'] as const).filter((k) => (a[k] ?? 0) > cap);
          if (over.length) {
            const clamped = { ...a };
            for (const k of over) clamped[k] = cap;   // over 的键本就是 PlayerAttrs 的字面量键，无需转 Record
            patch.attrs = clamped;
            logArbitration(r.name, `体检：${over.join('/')} 超出 阶位∧bs峰值上限(${cap}) → 夹回`);
          }
        }
        // ⑤ 建档锁回填（静默，不进日志）
        if (!r.attrsEstablished && !allEq) patch.attrsEstablished = true;
        // ④ 资质地板告警
        const bi = bioInnate(a, realmEff, lvFromRealm(realmEff));
        if (bi && bi.ratio < 0) logArbitration(r.name, `体检警报：资质占用率为负(${bi.ratio.toFixed(2)})——「${realmEff}」阶位/等级疑似矛盾（已按阶位夹回读取，请检查档案）`);
      }
    }
    if (Object.keys(patch).length) { npc.upsertNpc(r.id, patch); fixed++; }
  }
  if (fixed) {
    console.log(`[体检] npcSanitySweep 修正 ${fixed} 个 NPC`);
    ensureNpcLuck();
    ensureNpcVitalsCap(undefined, mvu);
  }
}

/* 幸运·前端独占重算：幸运是「特殊属性」(不进六维预算/不算战力；diceEngine.luckMod 比的是相对六维均值)。
   基础幸运一律由前端按 NPC id 种子机械生成(常态 0~20 浮动；偶尔「天生幸运」随五维上下浮动可超 20；
   机械/虫群无命数≈0、亡灵/植物倒霉折半)，AI 给的绝对赋值忽略、只保留剧情 += / -=(累在 luckDelta)。
   每次正文/演化写完六维后 + 载入时各跑一次：把在场 NPC 的 attrs.luck 重置为 base+luckDelta（确定性·幂等）。 */
export function npcLuckBase(r: NpcRecord) {
  const a = r.attrs;
  if (!a) return 0;
  return generateLuck({
    mean5: (a.str + a.agi + a.con + a.int + a.cha) / 5,
    cap: Math.max(20, attrCapForTier(r.realm)),
    form: `${r.npcTag ?? ''}${r.profession ?? ''}${(r as any).species ?? ''}${r.name ?? ''}`,
    themeText: `${r.profession ?? ''}${r.npcTag ?? ''}${r.unitType ?? ''}`,
    seed: r.id,
  });
}

// MVU 将指定的幸运总值折算为与同一基数的差额，载入与回合结束沿用相同上限。
export function ensureNpcLuck(inScope?: (id: string) => boolean) {
  const npc = useNpc.getState(); let n = 0;
  for (const r of Object.values(npc.npcs)) {
    if (inScope && !inScope(r.id)) continue;
    if (r.isDead || !r.attrs) continue;   // 无六维者先由 autoGenMissingAttrs 生成，下一轮再算幸运
    const a = r.attrs;
    const cap = Math.max(20, attrCapForTier(r.realm));
    const base = npcLuckBase(r);
    const want = Math.min(cap, Math.max(0, base + (r.luckDelta ?? 0)));
    if (a.luck !== want) { npc.upsertNpc(r.id, { attrs: { ...a, luck: want } }); n++; }
  }
  if (n > 0) console.log(`[Attr] 幸运·前端重算(base+delta)：${n} 个NPC`);
}

// 两套演化模式共用入场上限。仅原来满血或未设时补齐上限，受伤时保留当前数值。
export function ensureNpcVitalsCap(inScope?: (id: string) => boolean, _mvu?: boolean) {
  const npc = useNpc.getState(); let n = 0;
  for (const r of Object.values(npc.npcs)) {
    if (inScope && !inScope(r.id)) continue;
    if (r.isDead || !r.attrs) continue;   // 无六维者先由 autoGenMissingAttrs 生成，下一轮再算上限
    const { maxHp, maxMp } = npcPanelLimits(r);
    const hpFull = r.hp == null || (r.maxHp != null && r.maxHp > 0 && r.hp >= r.maxHp);
    const epFull = r.mp == null || (r.maxMp != null && r.maxMp > 0 && r.mp >= r.maxMp);
    const hp = hpFull ? maxHp : Math.min(r.hp ?? maxHp, maxHp);
    const mp = epFull ? maxMp : Math.min(r.mp ?? maxMp, maxMp);
    if (r.maxHp !== maxHp || r.maxMp !== maxMp || r.hp !== hp || r.mp !== mp) {
      npc.upsertNpc(r.id, { maxHp, maxMp, hp, mp }); n++;
    }
  }
  if (n > 0) console.log(`[Attr] HP/EP上限·前端按档位机械重算：${n} 个NPC`);
}

/** MVU 视图、角色档案校正和读档共用面板的实际装备与技能加成。 */
export function npcPanelLimits(n: NpcRecord) {
  const character = useCharacters.getState().characters[n.id];
  const { maxHp, maxEp } = npcCombatStats(n, character?.skills, character?.traits);
  return { maxHp, maxMp: maxEp };
}

/* 在场/离场校正（兜底，解决"NPC 演化漏标 exits 导致离场B区一直空、离场角色不进档案"）：
   - 本轮正文提到姓名：离场角色→回到在场；在场角色→刷新出场回合。
   - 在场角色连续 ARCHIVE_AFTER 回合没在正文出现（且非羁绊/非手动保留）→ 自动归档到离场B区（仍在档案、可查看）。*/
export function reconcileScenePresence(narrative: string, turn: number, signal?: string) {
  const npc = useNpc.getState();
  const text = narrative || '';
  const presence = resolveNpcPresence(signal, text, npc.npcs);
  const ARCHIVE_AFTER = 2;
  for (const r of Object.values(npc.npcs)) {
    if (r.isDead || !r.name || r.name === r.id) continue;
    if (r.archived || r.frozenAt != null) continue;   // 归档=玩家封存：即便正文点名也不自动上场，须玩家显式「重新上场」
    // 队友恒在场：随主角同行的队友若被（历史 bug 等）误判离场，对账时拉回在场——只有剧情明确离队 / leaveParty / 世界结束解散才真离场。
    if (r.partyMember && !r.onScene) { npc.setScene(r.id, true, turn); continue; }
    const nameKey = r.name.split('|')[0].trim();
    if (nameKey.length < 2) continue;                       // 单字名易误命中，跳过
    const mode = presence?.get(r.id);
    if (mode === 'exit') {
      if (r.onScene) npc.setScene(r.id, false);
      continue;
    }
    // 远程联系和仅被提到的角色不更新现场时间，也不能靠这些信息拉回现场。
    const mentioned = mode !== 'remote' && mode !== 'mention' && text.includes(nameKey);
    if (mentioned) {
      if (!r.onScene) npc.setScene(r.id, true, turn);       // 离场角色重新出现→回到在场
      else npc.upsertNpc(r.id, { lastSeenTurn: turn });
    } else if (r.onScene && !r.isBond && !r.keepForever && !r.partyMember) {
      // 豁免「随主角同行」的角色：羁绊/keepForever(助战)/队友——他们跟着主角走，正文不一定每回合点名，
      // 绝不能因 N 回合没被提名就自动判离场（队友只在剧情明确离队 / leaveParty 指令 / 世界结束解散时才离场）。
      const last = r.lastSeenTurn ?? turn;
      if (turn - last >= ARCHIVE_AFTER) npc.setScene(r.id, false);   // 久未出场→自动离场
      else if (r.lastSeenTurn == null) npc.upsertNpc(r.id, { lastSeenTurn: turn });
    }
  }
}

/* 清理"无名空壳"NPC：名字仍是占位ID且**毫无实质内容**（典型来源＝散落的 hp.C22 短指令把一个不存在的ID
   建成了"只有血条"的空壳，如 8/100·好感0·Lv.1）。严格判定：任何真实内容迹象（六维/阶位/背景/性格/称号/
   好感≠0/物品/技能天赋/羁绊·队友·好友·长期保留…）都保留。每回合在NPC 演化**之前**跑一次，清掉上一回合遗留的空壳。*/
export function pruneGhostNpcs(): number {
  // 回合末兜底：判定共用 npcStore.isGhostNpc（与 NPC facade 闸门单一来源）。幽灵的即时清除已由 facade
  // 闸门(subscribe·删沉淀幽灵)承担，本函数保留为回合末全量兜底（含 facade 未及的"本回合最后一次变动才冒出的幽灵"）。
  const npc = useNpc.getState();
  const charData = useCharacters.getState().characters;
  const ghosts = Object.values(npc.npcs).filter((r) => isGhostNpc(r, charData)).map((r) => r.id);
  for (const id of ghosts) npc.hardRemoveNpc(id);   // hardRemoveNpc 会一并清掉 characterStore 里的孤儿数据
  if (ghosts.length) console.warn(`[NPC] 清理无名空壳 ${ghosts.length} 个: ${ghosts.join(', ')}`);
  return ghosts.length;
}
