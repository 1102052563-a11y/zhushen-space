import { withGrowthGuardCtx, guardBioStrength, logArbitration, guardAttrValue } from './npcGrowthGuard';
import { useNpc, DISPOSITION_COLS, looksDead } from '../store/npcStore';
import { type DispAxis, DISP_DEFAULT, clampDispositionDelta } from './dispositionGuard';
import {
  normalizeTier, realmFromLevel, lvFromRealm, effectiveResource,
  attrCapForTier,
} from './derivedStats';
import { npcCombatStats } from './combatStats';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { isPetLike } from './petEvolution';
import { nominalTierNum, peakCapForTier, clampToTierWindow } from './bioStrength';
import { generateNpcAttrs } from './npcAttrGen';
import { applyTimedStatusCommands } from './statusCommands';
import { buildGrowthGuardCtx } from './npcEvolutionPrompts';

export function createNpcShortCommands(currentTurn: () => number) {
  /* 解析 NPC <state> 短指令（favor/title/realm/hp），可按 charId 过滤。
     解析期间挂成长闸门上下文（npcGrowthGuard）：内部 cr.<id>、列2、bs、attrs 的变更全部经证据+步长裁决。 */
  function applyNpcShortCommands(reply: string, onlyId?: string | ((id: string) => boolean), narrative?: string): number {
    return withGrowthGuardCtx(buildGrowthGuardCtx(reply, narrative), () => applyNpcShortCommandsImpl(reply, onlyId, narrative));
  }
  function applyNpcShortCommandsImpl(reply: string, onlyId?: string | ((id: string) => boolean), narrative?: string): number {
    const npc = useNpc.getState();
    let n = 0;
    const ok = typeof onlyId === 'function' ? onlyId : (id: string) => !onlyId || id === onlyId;
    let m: RegExpExecArray | null;

    const favorRe = /\bcharacter\.([CG]\d+)\.stats\.favor\s*=\s*(-?\d+)/g;
    while ((m = favorRe.exec(reply))) { if (ok(m[1])) { npc.applyColumns(m[1], { '15': Number(m[2]) }); n++; } }

    // 四轴 disposition 增量（走 dispositionGuard 限速 + 沉沦棘轮）：character.C1.disp.信任 += N / -= N / = N（中/英轴名皆可）
    {
      const dispRe = /\bcharacter\.([CG]\d+)\.disp\.(信任|尊重|情欲|沉沦|trust|respect|lust|corruption)\s*(\+=|-=|=)\s*(-?\d+)/g;
      const want: Record<string, number> = {};   // key=`${id}|${axis}`；先汇总每轴净增量(相对当前值)，最后按护栏夹逼一次
      while ((m = dispRe.exec(reply))) {
        const id = m[1]; if (!ok(id)) continue;
        const axis = DISPOSITION_COLS[m[2]] as DispAxis | undefined;
        const rec0 = npc.npcs[id];
        if (!axis || !rec0) continue;             // 未建档不凭空建(防幽灵)
        const v = Number(m[4]); if (!Number.isFinite(v)) continue;
        const cur = (rec0[axis] as number | undefined) ?? DISP_DEFAULT[axis];
        const net = m[3] === '=' ? (v - cur) : m[3] === '-=' ? -v : v;
        const key = `${id}|${axis}`;
        want[key] = (want[key] ?? 0) + net;
      }
      const narr = narrative ?? reply;            // 就近强事件判定用真正的正文；缺省回退 reply
      for (const [key, net] of Object.entries(want)) {
        const [id, axis] = key.split('|') as [string, DispAxis];
        const capped = clampDispositionDelta(axis, net, npc.npcs[id]?.name || id, narr);
        if (capped !== 0) { const patch: any = {}; patch[`${axis}Delta`] = capped; npc.applyDisposition(id, patch); n++; }
      }
    }

    const titleRe = /\bcharacter\.([CG]\d+)\.identity\.title\s*=\s*"([^"]*)"/g;
    while ((m = titleRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { title: m[2] }); n++; } }

    // 状态短指令：character.C1.status = "..."（仅当状态表示"真的死亡"时才标记 isDead，避免"濒临死亡"等误杀）
    const statRe = /\bcharacter\.([CG]\d+)\.status\s*=\s*"([^"]*)"/g;
    while ((m = statRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const dead = looksDead(m[2]);
      npc.upsertNpc(m[1], dead ? { status: m[2], isDead: true } : { status: m[2] });
      n++;
    }

    // 临时队友中途离队：partyLeave("C1") / leaveParty("C1")（剧情驱动，世界未结束时主动退队，仍在场待归档）
    const leaveRe = /\b(?:partyLeave|leaveParty)\(\s*["']?([CG]\d+)["']?\s*\)/g;
    while ((m = leaveRe.exec(reply))) { if (ok(m[1]) && npc.npcs[m[1]]?.partyMember) { npc.leaveParty(m[1]); n++; } }

    // cr.C1 = 一阶/8 → 列2 "一阶·Lv.8|（保留原身份）"；无 /Lv 时只写阶位
    const crRe = /\bcr\.([CG]\d+)\s*=\s*([^\n/]+?)(?:\/([\d.]+))?\s*(?:\n|$)/g;
    while ((m = crRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const lv = m[3];
      // 阶位只接受合法名；非法则按 Lv 推导（保证只出现 一阶~无上之境）
      const tier = normalizeTier(m[2]) || (lv ? realmFromLevel(Number(lv)) : '一阶');
      const prev = npc.npcs[m[1]]?.realm ?? '';
      const idPart = prev.includes('|') ? prev.slice(prev.indexOf('|') + 1) : '';
      const realmStr = lv ? `${tier}·Lv.${lv}` : tier;
      npc.applyColumns(m[1], { '2': idPart ? `${realmStr}|${idPart}` : realmStr });
      n++;
    }

    // hp.C1 -= 20 / += 10 / = 80：上限=体质×20+装备/技能天赋的「HP上限」加成（与卡片/详情显示同口径，忽略 AI 写的 /上限），未记录当前值时以满血为基准
    const hpRe = /\bhp\.([CG]\d+)\s*(=|-=|\+=)\s*(\d+)(?:\s*\/\s*(\d+))?/g;
    while ((m = hpRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const rec = npc.npcs[m[1]];
      const nc = useCharacters.getState().characters[m[1]];
      const dmax = npcCombatStats(rec, nc?.skills, nc?.traits).maxHp;
      const base = effectiveResource(rec?.hp, rec?.maxHp, dmax);
      const v = Number(m[3]);
      const next = m[2] === '=' ? v : m[2] === '+=' ? Math.min(base + v, dmax) : Math.max(0, base - v);
      npc.upsertNpc(m[1], { hp: next, maxHp: dmax });
      n++;
    }

    // identity 字段 → 写入 extra，供 NPC 档案"伪装身份/战斗属性"栏显示
    const idStr: Record<string, string> = { aliasName: '化名', disguiseRealm: '伪装境界', youthRetentionReason: '驻颜理由' };
    for (const [field, label] of Object.entries(idStr)) {
      const re = new RegExp(`\\bcharacter\\.([CG]\\d+)\\.identity\\.${field}\\s*=\\s*"([^"]*)"`, 'g');
      while ((m = re.exec(reply))) {
        if (!ok(m[1])) continue;
        const rec = npc.npcs[m[1]];
        npc.upsertNpc(m[1], { extra: { ...(rec?.extra ?? {}), [label]: m[2] } });
        n++;
      }
    }
    const idNum: Record<string, string> = { appearanceAge: '外貌年龄', extraShouyuan: '额外寿元' };
    for (const [field, label] of Object.entries(idNum)) {
      const re = new RegExp(`\\bcharacter\\.([CG]\\d+)\\.identity\\.${field}\\s*=\\s*(-?\\d+)`, 'g');
      while ((m = re.exec(reply))) {
        if (!ok(m[1])) continue;
        const rec = npc.npcs[m[1]];
        npc.upsertNpc(m[1], { extra: { ...(rec?.extra ?? {}), [label]: m[2] } });
        n++;
      }
    }

    // 新增身份字段：职业 / 竞技场排名 / 烙印等级 / 契约者ID
    const npcStr: Record<string, keyof import('../store/npcStore').NpcRecord> = {
      profession: 'profession', arenaRank: 'arenaRank', brandLevel: 'brandLevel', contractorId: 'contractorId', affiliatedTeam: 'affiliatedTeam',
    };
    for (const [field, key] of Object.entries(npcStr)) {
      const re = new RegExp(`\\bcharacter\\.([CG]\\d+)\\.identity\\.${field}\\s*=\\s*"([^"]*)"`, 'g');
      while ((m = re.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { [key]: m[2] } as any); n++; } }
    }
    // 隶属冒险团：character.C1.affiliatedTeam = "团名·角色"（非 identity 路径的简写）
    const teamAffRe = /\bcharacter\.([CG]\d+)\.affiliatedTeam\s*=\s*"([^"]*)"/g;
    while ((m = teamAffRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { affiliatedTeam: m[2] }); n++; } }
    // 外观描写 → 列34
    const apRe = /\bcharacter\.([CG]\d+)\.appearance\s*=\s*"([^"]*)"/g;
    while ((m = apRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { appearanceDetail: m[2] }); n++; } }
    // 生物强度模板（T0~T9，含非人生物）：character.C1.bioStrength = "T3·勇士"
    // ⚠ bs 是六维 bs 峰值封顶的锚，绝不裸写：夹进本阶窗口；已有档升/降档过证据裁决（防"AI 先抬 bs 再灌属性"绕过护栏）
    const bioRe = /\bcharacter\.([CG]\d+)\.bioStrength\s*=\s*"([^"]*)"/g;
    while ((m = bioRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const live = useNpc.getState().npcs[m[1]];
      const gb = guardBioStrength(live?.bioStrength, m[2], live?.realm, live?.name || m[1]);
      for (const nt of gb.notes) logArbitration(live?.name || m[1], nt);
      npc.upsertNpc(m[1], { bioStrength: gb.bs });
      n++;
    }
    // 年龄：character.C1.age = "约25岁"（正文有则照抄，没有则按设定生成）
    const ageRe = /\bcharacter\.([CG]\d+)\.age\s*=\s*"([^"]*)"/g;
    while ((m = ageRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { age: m[2] }); n++; } }
    // 诙谐评价：character.C1.review = "..."
    const reviewRe = /\bcharacter\.([CG]\d+)\.review\s*=\s*"([^"]*)"/g;
    while ((m = reviewRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { review: m[2] }); n++; } }
    // 💭 心声（P2.5·借鉴世界背面 innerVoice）：处境/情绪真变化时演化顺手更新。仅幕后视角显示，绝不注入正文
    const voiceRe = /\bcharacter\.([CG]\d+)\.innerVoice\s*=\s*"([^"]*)"/g;
    while ((m = voiceRe.exec(reply))) {
      if (ok(m[1]) && m[2].trim()) { npc.upsertNpc(m[1], { innerVoice: m[2].trim().slice(0, 120), innerVoiceAt: useMisc.getState().turnCount || 0 }); n++; }
    }
    // 标签（契约者/土著/随从/宠物/召唤物）：character.C1.npcTag = "随从"（含 G 系——召唤物常用 G 编号，C-only 会让召唤物永远改不了标签）
    const tagRe = /\bcharacter\.([CG]\d+)\.npcTag\s*=\s*"([^"]*)"/g;
    while ((m = tagRe.exec(reply))) { if (ok(m[1])) { npc.upsertNpc(m[1], { npcTag: m[2] }); n++; } }
    // 主人登记（随从/宠物/召唤物的归属外键）：character.C7.owner = "B1"（B1=主角；也可写主人 NPC 的 C/G 编号）。只挂到已建档角色，不凭空建档
    const ownerRe = /\bcharacter\.([CG]\d+)\.owner\s*=\s*"?(B1|[CG]\d+)"?/g;
    while ((m = ownerRe.exec(reply))) { if (ok(m[1]) && npc.npcs[m[1]] && m[2] !== m[1]) { npc.upsertNpc(m[1], { ownerId: m[2] }); n++; } }
    // 所处位置 → extra.位置
    const locRe2 = /\bcharacter\.([CG]\d+)\.location\s*=\s*"([^"]*)"/g;
    while ((m = locRe2.exec(reply))) {
      if (!ok(m[1])) continue;
      const rec = npc.npcs[m[1]];
      npc.upsertNpc(m[1], { extra: { ...(rec?.extra ?? {}), 位置: m[2] } });
      n++;
    }
    // 六维基础属性（支持 = 绝对值 / += / -= 增减；含 C 与 G 系 NPC；可随剧情成长/受损更新）
    const npcAttrRe = /\bcharacter\.([CG]\d+)\.attrs\.(str|agi|con|int|cha|luck)\s*(=|\+=|-=)\s*(-?\d+)/g;
    const attrGenDims = new Map<string, Set<string>>();   // 未建档 NPC 本轮经 `=` 生成的维度（≥4 维=一次完整生成 → 落 attrsEstablished）
    while ((m = npcAttrRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const key = m[2], op = m[3], v = Number(m[4]);
      // 幸运=前端独占的「特殊属性」：忽略 AI 的绝对赋值(luck=N)；只把剧情增减(+=/-=)累进 luckDelta，
      // 由 ensureNpcLuck 叠加到前端基础幸运上（前端重算不丢、绝对赋值不越权）。
      if (key === 'luck') {
        if (op === '=') continue;                                     // 绝对赋值忽略，幸运基础由前端定
        const live = useNpc.getState().npcs[m[1]];
        npc.upsertNpc(m[1], { luckDelta: (live?.luckDelta ?? 0) + (op === '+=' ? v : -v) });
        n++;
        continue;
      }
      // 每次都读「最新」记录：同一 NPC 本轮多条 attrs 指令时，upsertNpc 是不可变替换，
      // 若用函数开头捕获的 npc 快照取 base，第二条会用旧值覆盖掉第一条（与主角路径保持一致：逐次取最新）。
      const live = useNpc.getState().npcs[m[1]];
      const base = live?.attrs ?? { str: 5, agi: 5, con: 5, int: 5, cha: 5, luck: 5 };
      const cur = (base as unknown as Record<string, number>)[key] ?? 5;
      // 成长闸门（npcGrowthGuard）：未建档的 `=` 是生成路径放行；已建档后 `=` 折算成增量收敛，
      // 增减一律 宠物冻结→下调要证据→步长限幅（突破/结算放宽）。治"每回合整套重写/自我强化螺旋"。
      const established = !!live?.attrsEstablished;
      const gv = guardAttrValue({ cur, desired: v, op: op as '=' | '+=' | '-=', established, isPet: isPetLike({ npcTag: live?.npcTag }), name: live?.name || m[1] });
      if (gv.note) logArbitration(live?.name || m[1], `${key} ${gv.note}`);
      if (!established && op === '=') {
        const dims = attrGenDims.get(m[1]) ?? new Set<string>();
        dims.add(key); attrGenDims.set(m[1], dims);
      }
      const next = gv.value;
      // 双护栏：① 本阶单属性上限 ② 生物强度档窗口峰值（AI 给的六维不得越出NPC 演化所定 bs 档·守"不接受纯提示词"铁律）。
      const tierCap = attrCapForTier(live?.realm);
      const bsM = /T\s*(\d+)/i.exec(live?.bioStrength ?? '');
      let cap = tierCap;
      if (bsM) {
        const tn = nominalTierNum(live?.realm, lvFromRealm(live?.realm));
        cap = Math.min(tierCap, peakCapForTier(clampToTierWindow(Number(bsM[1]), tn), tn));   // bs 档峰值封顶（装备/技能/天赋加成另算，不受限）
      }
      npc.upsertNpc(m[1], { attrs: { ...base, [key]: Math.min(cap, Math.max(0, next)) } });
      n++;
    }
    // 六维建档落锁：本轮对「未建档」NPC 经 `=` 完整生成（≥4 维）→ 标 attrsEstablished，此后 AI 的 `=` 降级为增量收敛。
    // 只认"一次完整生成"，零散写 1~2 维不落锁——防正文阶段先写一两维、演化阶段的全量生成反被步长夹住。
    for (const [gid, dims] of attrGenDims) {
      if (dims.size >= 4 && useNpc.getState().npcs[gid]?.attrs) npc.upsertNpc(gid, { attrsEstablished: true });
    }
    // NPC 六维·机械生成(治 API 幻觉乱给离谱属性)：character.<id>.genAttrs = "阶位·Lv|生物强度档|类型|形态|定位"
    // 前端据 阶位/生物强度档/类型/形态/定位 用 generateNpcAttrs 反推六维(种子=id 可复现)；首次建档优先用它，不再让 AI 手写属性
    const genAttrRe = /\bcharacter\.([CG]\d+)\.genAttrs\s*=\s*"([^"]*)"/g;
    while ((m = genAttrRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const [realmStr, bioTier, typeTag, form, role] = m[2].split('|').map((s) => s.trim());
      if (!bioTier) continue;
      const live = useNpc.getState().npcs[m[1]];
      const realm = realmStr || live?.realm || '';
      const attrs = generateNpcAttrs({ tier: realm, level: lvFromRealm(realm), bioTier, type: typeTag || live?.unitType, job: live?.profession, form, role, identity: live?.npcTag, seed: m[1] });
      npc.upsertNpc(m[1], { attrs, attrsEstablished: true, ...(realmStr && !live?.realm ? { realm: realmStr } : {}), ...(typeTag ? { unitType: typeTag } : {}) });
      n++;
    }
    // mp.C1（蓝量 EP）：上限=智力×15+装备/技能天赋的「EP上限」加成（与卡片/详情显示同口径，忽略 AI 写的 /上限），未记录当前值时以满蓝为基准
    const mpRe = /\bmp\.([CG]\d+)\s*(=|-=|\+=)\s*(\d+)(?:\s*\/\s*(\d+))?/g;
    while ((m = mpRe.exec(reply))) {
      if (!ok(m[1])) continue;
      const rec = npc.npcs[m[1]];
      const nc = useCharacters.getState().characters[m[1]];
      const dmax = npcCombatStats(rec, nc?.skills, nc?.traits).maxEp;
      const base = effectiveResource(rec?.mp, rec?.maxMp, dmax);
      const v = Number(m[3]);
      const next = m[2] === '=' ? v : m[2] === '+=' ? Math.min(base + v, dmax) : Math.max(0, base - v);
      npc.upsertNpc(m[1], { mp: next, maxMp: dmax });
      n++;
    }
    // 属性点 / 真实属性点 / 技能点：**只在「世界结算」时由正文发放**（同主角口径，平时不入账、不按"消耗"扣减）
    if (/<世界结算>/.test(reply)) {
      const npcPtRe = /\bcharacter\.([CG]\w*)\.(attrPoints|realAttrPoints|skillPoints)\s*(=|-=|\+=)\s*(\d+)/g;
      while ((m = npcPtRe.exec(reply))) {
        if (!ok(m[1])) continue;
        const key = m[2] as 'attrPoints' | 'realAttrPoints' | 'skillPoints';
        const cur = ((npc.npcs[m[1]] as any)?.[key]) ?? 0;
        const v = Number(m[4]);
        npc.upsertNpc(m[1], { [key]: m[3] === '=' ? v : m[3] === '+=' ? cur + v : Math.max(0, cur - v) } as any);
        n++;
      }
    }
    applyTimedStatusCommands(reply, currentTurn(), onlyId);   // NPC 限时状态 addStatus/deStatus
    return n;
  }

  return { applyNpcShortCommands, applyNpcShortCommandsImpl };
}
