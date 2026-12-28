// 主角档案短指令 + 限时状态·指令应用（从 App.tsx 抽出）。
// turnCountRef 改为 turn 入参（调用方传 turnCountRef.current），其余只读/写 store，无组件耦合。
import { usePlayer, type StatusEffect } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { normalizeTier, realmFromLevel, attrCapForTier } from './derivedStats';
import { ATTR_GROWTH_RE, stripWorldSourceBlocks } from './stateApply';
import { statusClockMinutes, parseDurationMinutes, parseDurationTurns } from './gameClock';
import { parseAttrBonus, ATTR_KEYS, ATTR_LABEL } from './attrBonus';
import { replayedAllocation } from './panelHistory';
import { isMvuMode } from '../store/variableMode';
import { settlementPool } from './partyRoster';
import { computeCompanionAwards, COMPANION_SETTLE_RATIO } from './companionSettlement';   // 随从·队友世界结算同步发点
import { getSettlementWhitelist, clearSettlementWhitelist } from './settlementSelection';   // 玩家弹窗勾选的随从白名单
import { pushSceneNotice } from './allocNotice';
import { rethrowInStateTransaction } from './stateTransactionCore';
import {
  defaultRepute, normDim, normLevel, normVisibility, canAffectRepute, applyRepute,
  type ReputeDim, type Visibility,
} from './reputation';
import type { PlayerAttrs } from '../store/playerStore';
import { identityFields, profileStrings } from './playerCommandFields';

/* 限时状态的六维加成解析：显式 attrs 对象优先（{con:15,agi:10}），其次 attrBonus/attr 字符串走 parseAttrBonus（"体质+15、敏捷+10"）。
   仅取明确给出的六维，不从 effect 文本瞎猜——存续期间折进有效六维、到期自动撤销。 */
function parseStatusAttrs(d: any): Partial<PlayerAttrs> | undefined {
  const out: Record<string, number> = {};
  if (d?.attrs && typeof d.attrs === 'object') {
    for (const k of ATTR_KEYS) { const v = Number((d.attrs as any)[k]); if (v) out[k] = (out[k] ?? 0) + v; }
  }
  const str = [d?.attrBonus, d?.attr].filter((x) => typeof x === 'string').join('、');
  if (str) { const p = parseAttrBonus(str); for (const k of ATTR_KEYS) if (p[k]) out[k] = (out[k] ?? 0) + p[k]!; }
  return Object.keys(out).length ? (out as Partial<PlayerAttrs>) : undefined;
}

// 限时状态常量（仅下面两个 applier 用，随之从 App 移入）
const CC_STATUS_RE = /昏迷|眩晕|晕眩|麻痹|麻痺|定身|冰冻|冻结|石化|沉默|击晕|僵直|瘫痪|震慑|束缚|禁锢|缴械|致盲|恐惧|魅惑|催眠|休克|窒息|击飞|倒地|失神|眩/;
const INDEFINITE_STATUS_RE = /永久|永远|长期|永续|不限|无限|terminal|permanent/i;
const DEFAULT_STATUS_TURNS = 4;   // 限时状态无明确时长时的默认持续回合
const STALE_STATUS_TURNS = 5;     // 旧存档无时限、未标永久的限时状态，超此回合数强制清理（兜底）

/* ⚠「永续/永久」判定：只测 duration 字段会漏——AI 常把永久性写进 name/type/effect/desc 而**不给 duration**
   （如 addStatus("B1",{name:"永续·龙鳞护体",effect:"永久提升体质"})），于是 durStr='' → INDEFINITE 不命中
   → 落到 DEFAULT_STATUS_TURNS=4 → 四回合后被 expireStatuses 清掉。这正是「永续状态过几个回合消失不见」的病根。
   故合并全部文本字段一起测。
   BUFF_AS_STATUS_RULE 早已写明"永久的绝不能写 addStatus、写成限时状态过几回合就被引擎清掉"，AI 照样违反
   → 纪律下沉代码：AI 既然把永久性说出口了，引擎就得听懂，而不是按默认时长把玩家的东西删掉。
   注：本判定**仅在 AI 没给出可解析时长时**才被咨询（见 applyTimedStatusCommands）——AI 明写了
   duration:"3回合" 就以 duration 为准，不会被 effect 里一句"永久疤痕"绑架。 */
function isIndefiniteStatus(d: { name?: unknown; type?: unknown; effect?: unknown; desc?: unknown; durationDesc?: unknown }): boolean {
  const txt = [d?.name, d?.type, d?.effect, d?.desc, d?.durationDesc].filter((x) => typeof x === 'string').join(' ');
  return INDEFINITE_STATUS_RE.test(txt);
}

/* ── 忠于正文·状态时长守卫（治"正文说3回合、状态却给15回合"）──
   narratedMaxTurns：本轮正文里**明确声明**的最长「前向回合时长」。只认明确时长短语(接下来/持续/维持/…N回合、N回合内)，
   避开"第3回合/3回合前"等非时长数字；并**先剥掉 <state>/<upstore> 指令块**，否则会把状态指令自己写的 15回合 当成"正文声明"。*/
export function narratedMaxTurns(reply: string): number {
  const prose = (reply || '').replace(/<(?:state|upstore)>[\s\S]*?<\/(?:state|upstore)>/gi, '');
  const re = /(?:接下来的?|未来的?|之后|往后|持续|维持|长达|连续|接连)\s*(\d{1,3})\s*个?回合|(\d{1,3})\s*个?回合(?:之?内)/g;
  let m: RegExpExecArray | null, max = 0;
  while ((m = re.exec(prose))) { const v = Number(m[1] ?? m[2]); if (v > 0 && v < 1000) max = Math.max(max, v); }
  return max;
}
/* 把一段文本里「N回合」中超过上限的回合数夹下来（上限来自正文声明；上限≤0 时原样返回、不动）。
   只动"数字+回合"，不碰"每回合/无数字回合"，对短状态文本足够安全。*/
export function clampTurnsInText(text: string, maxTurns: number): string {
  if (!text || maxTurns <= 0) return text;
  return text.replace(/(\d{1,3})(\s*个?回合)/g, (full, n: string, unit: string) =>
    Number(n) > maxTurns ? `${maxTurns}${unit}` : full);
}
/** 显示层的明确总量优先。隐藏块由主角演化转成绝对指令，不再扫描其验算式里的上回合累计。
 *  同楼可能先报任务、再报击杀，取末次当前累计。明细和本回合小计均不能当成累计或另行相加。 */
function visibleWorldSource(narrative: string): number | undefined {
  if (!narrative.includes('世界之源')) return;
  const visible = stripWorldSourceBlocks(narrative).replace(/\*+/g, '');
  const total = /(当前世界之源|累计|总计|合计|已达|共计)[ \t]*[:：]?[ \t]*(\d+(?:\.\d+)?)[ \t]*[%％]/g;
  let result: number | undefined;
  for (const match of visible.matchAll(total)) {
    const prefix = visible.slice(Math.max(0, match.index - 48), match.index);
    // 兼容「世界之源累计」和「世界之源 +3.5%（当前总计 …）」，不跨行搜索其他数值。
    const label = match[1] === '当前世界之源' ? '' :
      prefix.match(/世界之源(?:[^\r\n。！？；;<>]{0,32}?(?:当前|本世界)|[ \t:：】]*(?:[+＋]?[ \t]*\d+(?:\.\d+)?[ \t]*[%％][ \t]*[（(，,｜|]?[ \t]*)?)$/)?.[0];
    if (label == null) continue;
    const context = prefix.slice(0, prefix.length - label.length);
    if (/(?:上(?:一|个)?(?:回合|世界)|此前|先前|回顾|预计|预估|预告|假设|如果|若|目标)[^\r\n。，！；？]{0,10}$/.test(context)) continue;
    const value = Number(match[2]);
    if (Number.isFinite(value)) result = value;
  }
  return result;
}

/* 主角档案短指令（character.B1.* / 仅主角演化阶段）→ playerStore
   narrative=本轮正文（用于「基础六维只在正文写明成长时才许上调」的防乱加校验；缺省回退用 reply 自身查信号） */
export function applyPlayerProfileCommands(reply: string, narrative: string, turn: number, latest = narrative): number {
  const sp = usePlayer.getState().setProfile;
  const sa = usePlayer.getState().setAttr;
  let n = 0; let m: RegExpExecArray | null;

  for (const [field, key] of Object.entries(identityFields)) {
    const re = new RegExp(`\\bcharacter\\.B\\d+\\.identity\\.${field}\\s*=\\s*"([^"]*)"`, 'g');
    while ((m = re.exec(reply))) { sp({ [key]: m[1] } as any); n++; }
  }
  // 阶位：只接受合法阶位名（一阶~无上之境）；非法则按当前等级推导，绝不写入"结丹/三阶中期"等
  const tierRe = /\bcharacter\.B\d+\.identity\.tier\s*=\s*"([^"]*)"/g;
  while ((m = tierRe.exec(reply))) { sp({ tier: normalizeTier(m[1]) || realmFromLevel(usePlayer.getState().profile.level) }); n++; }
  for (const field of profileStrings) {
    const re = new RegExp(`\\bcharacter\\.B\\d+\\.${field}\\s*=\\s*"([^"]*)"`, 'g');
    while ((m = re.exec(reply))) {
      // 护栏：基底外观=常驻长相基准（身高/发色/瞳色/体型/骨相），一旦已有非空值就锁定、忽略 AI 覆盖
      //（专治"1m4 矮子被演化阶段瞎写成 2m 龙傲天"的漂移）；仅"空→有"时允许首次建锚。要改长相走玩家手动编辑。
      if (field === 'baseAppearance' && (usePlayer.getState().profile.baseAppearance ?? '').trim()) {
        console.warn('[Player] 基底外观已锁定，忽略 AI 覆盖:', (m[1] || '').slice(0, 40));
        continue;
      }
      sp({ [field]: m[1] } as any); n++;
    }
  }
  // 当前状态：固定格式 = 含「:Emoji(…)」结构。若新值是纯状态名、而当前已是固定格式，拒绝覆盖
  // （避免主角演化阶段用纯文本把主正文写好的"带图标+可展开详情"的状态胶囊清掉）。
  const statusRe = /\bcharacter\.B\d+\.status\s*=\s*(?:"([^"]*)"|'([^']*)'|(无状态|一切正常|正常|清空|无)(?=\s*(?:$|<\/state>|#|\/\/)))/gm;
  const isFmtStatus = (s: string) => /[:：]\s*\S{0,4}\s*[（(]/.test(s || '');
  const maxTurns = narratedMaxTurns(narrative || reply);   // 正文声明的最长回合时长 → 夹状态文本里"持续N回合"
  const updateStatus = (raw: string) => {
    // 明确清除只影响常驻状态，限时效果仍由 deStatus 和过期逻辑管理。
    const incoming = /^(?:无|无状态|正常|一切正常|清空)?$/.test(raw.trim()) ? '' : clampTurnsInText(raw, maxTurns);
    const cur = usePlayer.getState().profile.status ?? '';
    if (incoming && !isFmtStatus(incoming) && isFmtStatus(cur)) return;   // 纯文本不覆盖已格式化状态
    sp({ status: incoming }); n++;
  };
  while ((m = statusRe.exec(reply))) updateStatus(m[1] ?? m[2] ?? m[3]);
  // 等级变化时，阶位随等级自动对应；并按「真实上升的级数」自动结算每级奖励：+3 属性点 + 1 技能点。
  //（前端确定性·仿潜能点 4/级；delta 守卫=仅 lv>旧值才发，AI 每轮重写同一等级 delta=0 不重复发，本函数被多处多次调用亦幂等）
  const lvRe = /\bcharacter\.B\d+\.level\s*=\s*(\d+)/g;
  while ((m = lvRe.exec(reply))) {
    const lv = Number(m[1]);
    const oldLv = usePlayer.getState().profile.level ?? 1;
    const gained = Math.max(0, lv - oldLv);
    const prof0 = usePlayer.getState().profile;
    // 四阶起(Lv.31+)「六维即真实属性」→ 每级奖励发「真实属性点」(realAttrPoints)；否则发「普通属性点」(attrPoints)
    const ptPatch = gained <= 0 ? {}
      : lv >= 31 ? { realAttrPoints: (prof0.realAttrPoints ?? 0) + 3 * gained }
      : { attrPoints: (prof0.attrPoints ?? 0) + 3 * gained };
    sp({ level: lv, tier: realmFromLevel(lv), ...ptPatch });
    if (gained > 0) {
      try { useItems.getState().adjustCurrency('技能点', gained); }
      catch (e) { rethrowInStateTransaction(e); }
    }
    n++;
  }
  const attrRe = /\bcharacter\.B\d+\.attrs\.(str|agi|con|int|cha|luck)\s*(=|\+=|-=)\s*(-?\d+)/g;
  const hasGrowth = ATTR_GROWTH_RE.test(narrative || reply);   // 本轮正文是否写了「属性/实力成长」依据
  while ((m = attrRe.exec(reply))) {
    const prof = usePlayer.getState().profile;
    const a = prof.attrs as unknown as Record<string, number>;
    const cur = a[m[1]] ?? 5;
    const v = Number(m[3]);
    const next0 = m[2] === '=' ? v : m[2] === '+=' ? cur + v : cur - v;
    if (!narrative && !isMvuMode() && replayedAllocation(useItems.getState().panelEvents, turn,
      ATTR_LABEL[m[1] as keyof PlayerAttrs], cur, next0, reply)) continue;
    // 忠于原文·防乱加：正文毫无「属性/实力成长」描写时，拒绝任何让基础六维「上调」的指令（下调/受损不挡）
    if (next0 > cur && !hasGrowth) { console.warn(`[Player] 拒绝无正文依据的基础属性上调 ${m[1]} ${cur}→${next0}（本轮正文无成长描写）`); continue; }
    const cap = attrCapForTier(prof.tier, prof.level);   // 基础属性夹到本阶上限（装备/技能/天赋加成另算，不受限）
    sa(m[1] as any, Math.min(cap, Math.max(0, next0)));
    n++;
  }
  // 兼容预设的列写法 add("B1",{"16":动作|穿着|位置|身段|样貌,"10":背景}) → 同步到 profile.appearance/location/background
  // （侧栏外观描写读 profile.appearance，旧预设却用列16输出，导致外观不更新——这里做映射）
  const b1AddRe = /\badd\s*\(\s*"B\d+"\s*,\s*(\{[\s\S]*?\})\s*\)/g;
  while ((m = b1AddRe.exec(reply))) {
    let payload: any;
    try { payload = JSON.parse(m[1]); } catch { try { payload = JSON.parse(m[1].replace(/'/g, '"')); } catch { continue; } }
    if (typeof payload['16'] === 'string' && payload['16'].trim()) {
      const parts = payload['16'].split('|').map((s: string) => s.trim());
      if (parts.length >= 5) {
        sp({ appearance: [parts[1], parts[3], parts[4]].filter(Boolean).join('；') });
        if (parts[2]) sp({ location: parts[2] });
      } else {
        sp({ appearance: payload['16'].trim() });
      }
      n++;
    }
    if (typeof payload['4'] === 'string') updateStatus(payload['4'].trim());
    if (typeof payload['10'] === 'string' && payload['10'].trim()) {
      usePlayer.getState().setBackground(payload['10'].trim());
      n++;
    }
    // 列19 / imageTags：生图提示词（英文 NAI tags）→ profile.imageTags
    const tags19 = payload['19'] ?? payload.imageTags ?? payload['生图提示词'];
    if (typeof tags19 === 'string' && tags19.trim()) { sp({ imageTags: tags19.trim() }); n++; }
  }
  // 跨楼核对时，历史楼只提供成长等事实，不能覆盖本楼的世界之源。
  {
    const dirs: { op: string; v: number }[] = [];
    const wsRe = /\bcharacter\.B\d+\.worldSource\s*(=|-=|\+=)\s*([\d.]+)/g;
    while ((m = wsRe.exec(reply))) dirs.push({ op: m[1], v: Number(m[2]) });
    const homeNow = /轮回乐园|专属房间|主神空间/.test(useMisc.getState().worldName || '');   // 人在乐园
    if (homeNow) {
      // ★回归乐园：世界之源**必归零**（每个任务世界独立累计、绝不跨世界带入）——正文里的"总计X%"只是
      //   已结束世界的回顾、不入账；与 reconcileHomeWorld 同口径，双保险不靠 AI 记得发 = 0。
      if ((usePlayer.getState().profile.worldSource ?? 0) !== 0) { sp({ worldSource: 0 }); n++; }
    } else {
      const hasReset = dirs.some((d) => d.op === '=' && d.v === 0);   // 显式归零：最高优先，绝不被可见总量覆盖
      const visTotal = hasReset ? undefined : visibleWorldSource(latest);
      if (visTotal != null) {
        sp({ worldSource: Math.round(visTotal * 10) / 10 });   // 忠于玩家可见的"当前总计 X%"（含小数），侧栏与正文一致
        n++;
      } else {
        for (const d of dirs) {
          const cur = usePlayer.getState().profile.worldSource ?? 0;
          const raw = d.op === '=' ? d.v : d.op === '+=' ? cur + d.v : Math.max(0, cur - d.v);
          sp({ worldSource: Math.round(raw * 10) / 10 });   // 最多保留 1 位小数，避免 0.3000000004 浮点误差
          n++;
        }
      }
    }
  }
  // 四维声誉：repute("维度", "档名或±N", "可见性依据")  —— 见 systems/reputation.ts
  // ⚠ 第三参（可见性）是**硬闸门**：写不出"谁看见的/什么物证/哪条传闻"就一律拒绝入账
  //   （无人知晓的隐秘行为只影响个人恩怨，不动公共声誉）。同一批指令合并后过一次护栏，
  //   这样"单次行为最多影响 3 维"和"非崩塌事件一次一档"才数得准。
  {
    const repRe = /\brepute\(\s*"([^"]+)"\s*,\s*"([^"]+)"\s*(?:,\s*"([^"]*)"\s*)?\)/g;
    const changes: { dim: ReputeDim; delta: number }[] = [];
    let vis: Visibility = 'unknown';
    let collapse = false;
    while ((m = repRe.exec(reply))) {
      const dim = normDim(m[1]);
      if (!dim) continue;
      const cur = (usePlayer.getState().profile.repute ?? defaultRepute())[dim];
      const raw = (m[2] ?? '').trim();
      let delta: number | null = null;
      const rel = /^([+-])\s*(\d+)$/.exec(raw);
      if (rel) delta = (rel[1] === '-' ? -1 : 1) * Number(rel[2]);
      else { const lv = normLevel(raw); if (lv != null) delta = lv - cur; }
      if (delta == null || delta === 0) continue;
      changes.push({ dim, delta });
      const v = normVisibility(m[3]);
      if (canAffectRepute(v)) vis = v;                       // 任一条给出了合格依据即放行本批
      if (/背叛|揭穿|通敌|叛国|恶行败露/.test(m[3] ?? '')) collapse = true;   // 崩塌事件才允许跨级
    }
    if (changes.length) {
      const cur = usePlayer.getState().profile.repute ?? defaultRepute();
      const res = applyRepute(cur, changes, { visibility: vis, collapse });
      if (res.applied.length) { sp({ repute: res.next }); n += res.applied.length; }
      if (res.rejected.length) console.warn('[声誉] 拒绝的变动：', res.rejected.map((r) => `${r.dim}(${r.reason})`).join('、'));
    }
  }
  // 属性点 / 真实属性点：**只在「世界结算」时由正文发放**（平时只"计入/统计"不入账，消耗交前端确定性系统；演化阶段输出不含 <世界结算> 故不会重复计数）
  if (/<世界结算>/.test(reply)) {
    const ptRe = /\bcharacter\.B\d+\.(attrPoints|realAttrPoints)\s*(=|-=|\+=)\s*(\d+)/g;
    const seenPt = new Set<string>();
    while ((m = ptRe.exec(reply))) {
      const dk = m[0].replace(/\s+/g, ''); if (seenPt.has(dk)) continue; seenPt.add(dk);   // 去重：统计+发放同一条只算一次
      let key = m[1] as 'attrPoints' | 'realAttrPoints';
      // 四阶前·真实属性点绝对封锁：主角未达四阶(本阶单属性上限<150)时，AI 若误发真实属性点，自动降级为等价的普通属性点——真实属性是四阶「属性觉醒」后才解锁的专属概念。
      if (key === 'realAttrPoints' && attrCapForTier(usePlayer.getState().profile.tier, usePlayer.getState().profile.level) < 150) {
        console.warn('[Player] 四阶前禁真实属性点 → 自动降级为普通 attrPoints'); key = 'attrPoints';
      }
      const cur = (usePlayer.getState().profile as any)[key] ?? 0;
      const v = Number(m[3]);
      sp({ [key]: m[2] === '=' ? v : m[2] === '+=' ? cur + v : Math.max(0, cur - v) } as any);
      n++;
    }
    // ── 随从·队友同步结算：主角本次结算发点的同回合，在场随从/羁绊/临时队友按主角同项折算（默认×0.5）一并获得
    //    属性点/技能点（四阶+随从发真实属性点、三阶及下发普通属性点）。前端确定性发放——读主角本次 += 的点数，
    //    不依赖 AI 逐个写 character.C*.*（易漏人/写错ID/凭空膨胀）；随从加点消耗仍走 NpcDetail 面板。──
    try {
      const sumPt = (re: RegExp) => { let s = 0, mm: RegExpExecArray | null; const seen = new Set<string>(); while ((mm = re.exec(reply))) { const k = mm[0].replace(/\s+/g, ''); if (seen.has(k)) continue; seen.add(k); s += Number(mm[1]) || 0; } return s; };
      const pAttr = sumPt(/\bcharacter\.B\d+\.attrPoints\s*\+=\s*(\d+)/g);
      const pReal = sumPt(/\bcharacter\.B\d+\.realAttrPoints\s*\+=\s*(\d+)/g);
      let pSkill = 0; { const re = /(黄金技能点|技能点)\s*\+=\s*(\d+)/g; let mm: RegExpExecArray | null; const seen = new Set<string>(); while ((mm = re.exec(reply))) { if (mm[1] !== '技能点') continue; const k = mm[0].replace(/\s+/g, ''); if (seen.has(k)) continue; seen.add(k); pSkill += Number(mm[2]) || 0; } }
      const awards = computeCompanionAwards({ attrPoints: pAttr, realAttrPoints: pReal, skillPoints: pSkill }, settlementPool(), { whitelist: getSettlementWhitelist() });
      if (awards.length) {
        const NP = useNpc.getState();
        for (const a of awards) {
          const rec = NP.npcs[a.id]; if (!rec) continue;
          const patch: { attrPoints?: number; realAttrPoints?: number; skillPoints?: number } = {};
          if (a.attrPoints) patch.attrPoints = (rec.attrPoints ?? 0) + a.attrPoints;
          if (a.realAttrPoints) patch.realAttrPoints = (rec.realAttrPoints ?? 0) + a.realAttrPoints;
          if (a.skillPoints) patch.skillPoints = (rec.skillPoints ?? 0) + a.skillPoints;
          NP.upsertNpc(a.id, patch); n++;
        }
        console.log(`[世界结算·随从] ${awards.length} 名随从同步结算（主角 属性点${pAttr + pReal}/技能点${pSkill} ×${COMPANION_SETTLE_RATIO}）:`, awards.map((a) => `${a.name}+${a.attrPoints + a.realAttrPoints}属/+${a.skillPoints}技`).join('，'));
        try { pushSceneNotice(`【场外·随从结算】本次世界结算，随行的 ${awards.map((a) => a.name).join('、')} 已按主角结算档位同步获得属性点/技能点（前端已入账、记入各自档案）。后续正文与之保持一致即可，勿据此再另行发放/结算。`); }
        catch (e) { rethrowInStateTransaction(e); }
      }
    } catch (e) { rethrowInStateTransaction(e); console.warn('[世界结算·随从] 结算失败', e); }
    clearSettlementWhitelist();   // consume-once：本次结算用掉玩家的随从勾选，下次结算回到自动判定
  }
  applyTimedStatusCommands(reply, turn);   // 主角限时状态 addStatus/deStatus
  return n;
}

/* 限时状态指令：addStatus("B1"/"C1",{name,emoji,tone,effect,source,duration}) / deStatus("id","name")
   duration 例："3回合"（回合制）/ "5分钟"/"2小时"/"3天"（游戏时间制，需杂项演化时间可解析）。
   引擎据此自动过期（见 expireStatuses）。按单个角色或本次演化允许的角色范围过滤。 */
export function applyTimedStatusCommands(reply: string, turn: number, onlyId?: string | ((id: string) => boolean)) {
  const allowed = typeof onlyId === 'function' ? onlyId : (id: string) => !onlyId || id === onlyId;
  const M = useMisc.getState();
  const nowGameMin = statusClockMinutes(M.worldTime, M.paradiseTime);
  let m: RegExpExecArray | null;
  // 新增/更新
  const addRe = /\baddStatus\s*\(\s*"([A-Za-z]\w*)"\s*,\s*(\{[\s\S]*?\})\s*\)/g;
  while ((m = addRe.exec(reply))) {
    const cid = m[1];
    if (!allowed(cid)) continue;
    let d: any; try { d = JSON.parse(m[2]); } catch { try { d = JSON.parse(m[2].replace(/'/g, '"')); } catch { continue; } }
    const name = String(d.name ?? '').trim();
    if (!name) continue;
    const durStr = String(d.duration ?? d.dur ?? d.durationDesc ?? '').trim();
    let durTurns = parseDurationTurns(durStr);
    const durMin = parseDurationMinutes(durStr);
    // 无明确时长（如"持续"）→ 按类型给默认回合数，避免限时状态永不过期；
    // 标了"永久/永续/长期"的（不限 duration 字段，name/type/effect/desc 里说了也算）保留无限期，绝不塞默认时长
    if (durTurns == null && durMin == null && !isIndefiniteStatus({ ...d, durationDesc: durStr })) {
      durTurns = CC_STATUS_RE.test(`${name}${d.type ?? ''}${d.effect ?? ''}`) ? 2 : DEFAULT_STATUS_TURNS;
    }
    // 忠于正文：回合制时长不得超过本轮正文明确声明的最长回合时长（治"正文3回合、状态15回合"），并同步胶囊显示文本
    let durDesc = durStr;
    const maxTurns = narratedMaxTurns(reply);
    if (durTurns != null && maxTurns > 0 && durTurns > maxTurns) {
      console.warn(`[Status] "${name}" 时长 ${durTurns} 回合 > 正文声明的最长 ${maxTurns} 回合，按正文夹到 ${maxTurns}`);
      durTurns = maxTurns;
      durDesc = clampTurnsInText(durStr, maxTurns) || `${maxTurns}回合`;
    }
    const eff: StatusEffect = {
      id: `ST_${cid}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      name,
      type: d.type,
      emoji: d.emoji,
      tone: d.tone === 'buff' || d.tone === 'debuff' || d.tone === 'neutral' ? d.tone : undefined,
      effect: d.effect,
      desc: d.desc ?? d.description,
      tags: Array.isArray(d.tags) ? d.tags : undefined,
      source: d.source,
      startTurn: turn,
      durationTurns: durTurns ?? undefined,
      durationDesc: durDesc || undefined,
      startGameMin: nowGameMin,
      expireAtMin: (durMin != null && nowGameMin != null) ? nowGameMin + durMin : null,
      attrs: parseStatusAttrs(d),   // 限时六维加成（发动/服药类）→ 存续期间折进有效六维、到期自动撤销
      addedAt: Date.now(),
    };
    if (/^B\d+$/.test(cid)) usePlayer.getState().addStatusEffect(eff);
    else if (/^[CG]\d+$/.test(cid)) { if (useNpc.getState().npcs[cid]) useNpc.getState().addNpcStatus(cid, eff); }
  }
  // 移除
  const delRe = /\bdeStatus\s*\(\s*"([A-Za-z]\w*)"\s*,\s*"([^"]*)"\s*\)/g;
  while ((m = delRe.exec(reply))) {
    const cid = m[1]; const nm = m[2];
    if (!allowed(cid)) continue;
    if (/^B\d+$/.test(cid)) usePlayer.getState().removeStatusEffect(nm);
    else if (/^[CG]\d+$/.test(cid)) useNpc.getState().removeNpcStatus(cid, nm);
  }
}

/* 发请求前按回合和时间清理。MVU 提交完当轮时钟后只同步分钟计时，不多扣一回合。 */
export function expireStatuses(turn?: number, previousClock?: number | null, clockShift = 0, crossingWorld = false) {
  const M = useMisc.getState();
  const nowMin = statusClockMinutes(M.worldTime, M.paradiseTime);
  const isExpired = (e: StatusEffect): boolean => {
    // ★存量救援（治「永续状态过几个回合消失不见」）：durationDesc 为空 = 这条时长不是 AI 明写的、
    //   而是前端 DEFAULT_STATUS_TURNS 兜底塞进去的；此时状态自身文本若自称永续/永久，说明它本就不该有时限 → 绝不清。
    //   （AI 明写过时长的 durationDesc 非空，照常按时限过期，不被 effect 里一句"永久疤痕"绑架。）
    //   宁可留着让玩家自己删，也不静默删掉玩家挣来的东西——同 db-as-library 铁则。
    if (!String(e.durationDesc ?? '').trim() && isIndefiniteStatus(e)) return false;
    if (turn !== undefined && e.durationTurns != null && turn - e.startTurn >= e.durationTurns) return true;
    if (e.expireAtMin != null && nowMin != null && nowMin >= e.expireAtMin) return true;
    // 兜底：旧存档里既无回合上限也无时间上限、且未标注永久/长期的限时状态，超过 STALE 回合强制清理
    if (turn !== undefined && e.durationTurns == null && e.expireAtMin == null
        && parseDurationMinutes(e.durationDesc) === null
        && !isIndefiniteStatus(e)
        && typeof e.startTurn === 'number' && turn - e.startTurn >= STALE_STATUS_TURNS) return true;
    return false;
  };
  function reconcile(list: StatusEffect[]) {
    let changed = false;
    const kept: StatusEffect[] = [];
    for (let effect of list) {
      // 本轮新建或续期的状态已按新时钟起算。旧 ISO 存档跨午夜后起点可能早于
      // 当日零点，只保留非负起点，到期点按实际剩余时间计算。
      if (clockShift && (crossingWorld || effect.startTurn < M.turnCount) && effect.durationTurns == null && effect.expireAtMin != null) {
        effect = { ...effect,
          startGameMin: effect.startGameMin == null ? effect.startGameMin : Math.max(0, effect.startGameMin + clockShift),
          expireAtMin: Math.max(0, effect.expireAtMin + clockShift),
        };
        changed = true;
      }
      // 同轮只更新轮回历时，MVU 可能先登记状态再写入轮回历。只校正本轮刚开始的倒计时。
      const lateClock = !crossingWorld && previousClock !== undefined && previousClock !== nowMin &&
        effect.startTurn === M.turnCount && effect.startGameMin === previousClock;
      if (effect.durationTurns == null && nowMin != null && (effect.expireAtMin == null || lateClock)) {
        const minutes = parseDurationMinutes(effect.durationDesc);
        if (minutes !== null && minutes > 0) {
          const start = lateClock ? nowMin : effect.startGameMin ?? nowMin;
          effect = { ...effect, startGameMin: start, expireAtMin: start + minutes };
          changed = true;
        }
      }
      if (isExpired(effect)) changed = true;
      else kept.push(effect);
    }
    return changed ? kept : list;
  }
  // 主角
  const pe = usePlayer.getState().profile.statusEffects ?? [];
  const peKept = reconcile(pe);
  if (peKept !== pe) usePlayer.getState().setStatusEffects(peKept);
  // NPC
  const npcs = useNpc.getState().npcs;
  for (const id of Object.keys(npcs)) {
    if (crossingWorld && npcs[id].frozenAt) continue;
    const list = npcs[id].statusEffects ?? [];
    if (list.length === 0) continue;
    const kept = reconcile(list);
    if (kept !== list) useNpc.getState().setNpcStatuses(id, kept);
  }
}
