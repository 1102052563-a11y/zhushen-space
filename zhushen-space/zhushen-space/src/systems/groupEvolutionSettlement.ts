import { useFaction, type FactionRecord } from '../store/factionStore';
import { canTransition, diploName, formatEdges, normException, parseLegacyRelations } from './diplomacy';
import { recordEvo } from './ledger/evoLedger';
import {
  applyCharacterCommands, applyFactionCommands, applyItemCommands, applyTeamCommands, applyTerritoryCommands,
  editToTeamText, editToTerritoryText, parseAllCharCommands, parseAllFactionCommands, parseAllItemCommands,
} from './stateParser';
import { runStateTransaction } from './stateTransaction';
import { captureTurnValues, recordTurnChanges } from './turnChanges';

interface Guard { turn: number; current(): boolean }
interface FactionJudgment {
  entries?: { id: string; name?: string; type?: string; stateCommands?: string }[];
  exits?: { id: string }[];
}
type FactionReply = { raw: string; target?: FactionRecord };

function visibleReply(raw: string) {
  return (raw || '').replace(/<think[^>]*>[\s\S]*?<\/think>/gi, '').trim();
}

function applyFactionShortCommands(reply: string, turn: number, onlyId?: string) {
  const fac = useFaction.getState(); let m: RegExpExecArray | null;
  const ok = (id: string) => !onlyId || id === onlyId;
  const numRe = /\bfaction\.(F\d+)\.favorToPlayer\s*(=|\+=|-=)\s*(-?\d+)/g;
  while ((m = numRe.exec(reply))) { if (!ok(m[1])) continue; const cur = useFaction.getState().factions[m[1]]?.favorToPlayer ?? 0; const v = Number(m[3]); fac.upsertFaction(m[1], { favorToPlayer: m[2] === '=' ? v : m[2] === '+=' ? cur + v : cur - v }); }
  const boolRe = /\bfaction\.(F\d+)\.inCurrentWorld\s*=\s*(true|false)/g;
  while ((m = boolRe.exec(reply))) { if (!ok(m[1])) continue; fac.setWorld(m[1], m[2] === 'true', turn); }
  const strFields = ['status', 'goal', 'territory', 'leader', 'resources', 'scale', 'powerLevel', 'type'];
  for (const f of strFields) {
    const re = new RegExp(`\\bfaction\\.(F\\d+)\\.${f}\\s*=\\s*"([^"]*)"`, 'g');
    while ((m = re.exec(reply))) { if (ok(m[1])) { fac.upsertFaction(m[1], { [f]: m[2] }); } }
  }
  // ── 外交关系：**过八级闸门**（systems/diplomacy）而不是照单全收 ──
  //   relations 仍是那串自由文本存储（不动 schema），但每条边逐一比对新旧档位：
  //   跨 ≥2 档且无已完结事件链 → 回落到"朝目标渐变 1 档"，并打日志。
  //   例外直降（核心人物被杀/重大背叛/公开宣战）从本轮 reply 里找依据。
  {
    const relRe = /\bfaction\.(F\d+)\.relations\s*=\s*"([^"]*)"/g;
    const exc = normException(reply);
    while ((m = relRe.exec(reply))) {
      const fid = m[1];   // ⚠ 先取出来：m 会被下一次 exec 重置，闭包里直接用 m[1] 既不安全也过不了类型窄化
      if (!ok(fid)) continue;
      const prev = parseLegacyRelations(useFaction.getState().factions[fid]?.relations);
      const next = parseLegacyRelations(m[2]);
      const prevBy = new Map(prev.map((e) => [e.target, e.level]));
      const gated = next.map((e) => {
        const from = prevBy.get(e.target);
        if (from == null) return e;   // 新出现的关系：没有历史可比，照收
        const v = canTransition(from, e.level, { exception: exc });
        if (!v.ok) console.warn(`[外交] ${fid}→${e.target} ${diploName(from)}→${diploName(e.level)} 被拦：${v.reason}`);
        return { ...e, level: v.ok ? e.level : v.fallback };
      });
      // 保留 AI 没提到的旧关系（治"每次只写两条，其余全被抹掉"）
      const merged = [...gated];
      for (const p of prev) if (!merged.some((x) => x.target === p.target)) merged.push(p);
      fac.upsertFaction(fid, { relations: formatEdges(merged) });
    }
  }
}

// 策略 B 的出入场裁决是后续重点请求的依据，单独提交，不能把事务延长到网络等待期间。
export function settleFactionEntries(guard: Guard, judgment: FactionJudgment) {
  if (!guard.current()) return;
  runStateTransaction('势力出入场', () => {
    const store = useFaction.getState();
    const used = new Set(Object.keys(store.factions));
    const nextFree = () => { let n = 1; while (used.has(`F${n}`)) n++; return `F${n}`; };
    for (const entry of Array.isArray(judgment.entries) ? judgment.entries : []) {
      if (!/^F\d+$/.test(entry?.id)) continue;
      let id = entry.id;
      const live = useFaction.getState().factions;
      const existing = live[id];
      if (entry.type === 'new' && existing?.name && existing.name !== id && existing.name !== entry.name) id = nextFree();
      const dup = Object.values(live).find(f => f.name && f.name === entry.name && f.id !== id);
      if (entry.type === 'new' && dup) {
        store.setWorld(dup.id, true, guard.turn);
        continue;
      }
      used.add(id);
      store.upsertFaction(id, { name: entry.name ?? id, inCurrentWorld: true });
      store.setWorld(id, true, guard.turn);
      if (entry.stateCommands) applyFactionShortCommands(String(entry.stateCommands), guard.turn, id);
    }
    for (const exit of Array.isArray(judgment.exits) ? judgment.exits : []) {
      if (/^F\d+$/.test(exit?.id)) store.setWorld(exit.id, false);
    }
  });
}

// 策略 A 传一份全局回复。策略 B 等全部重点请求结束后按原顺序提交，迟到回复不能改写已换人的档案。
export function settleFactionReplies(guard: Guard, replies: FactionReply[]) {
  if (!guard.current() || !replies.length) return false;
  return runStateTransaction('势力演化', () => {
    const ctx = { source: 'faction-phase', turn: guard.turn };
    let accepted = false;
    for (const { raw, target } of replies) {
      const reply = visibleReply(raw);
      if (!reply || (target && useFaction.getState().factions[target.id] !== target)) continue;
      const id = target?.id;
      applyFactionCommands(parseAllFactionCommands(reply).filter(c => !id || c.id === id), ctx);
      applyCharacterCommands(parseAllCharCommands(reply).filter(c => id ? c.charId === id : /^F\d+$/.test(c.charId)), undefined, ctx);
      applyFactionShortCommands(reply, guard.turn, id);
      if (id) useFaction.getState().markEvolved(id, guard.turn);
      accepted = true;
    }
    return accepted;
  });
}

export function settleTerritoryEvolution(guard: Guard, raw: string) {
  if (!guard.current()) return;
  const reply = visibleReply(raw);
  return runStateTransaction('领地演化', () => {
    const ctx = { source: 'territory-phase', turn: guard.turn };
    const before = captureTurnValues();
    // 成员归并与仓库去重由 applyTerritoryCommands 在同一批内完成。
    const applied = applyTerritoryCommands(reply.replace(/<edit\b[^>]*>[\s\S]*?<\/edit>/gi, editToTerritoryText));
    const items = parseAllItemCommands(reply);
    if (items.length) {
      applyItemCommands(items, ctx);
      recordTurnChanges(before, { ...ctx, eventId: 'territory:' + guard.turn, reason: '领地被动产出与物品' });
    }
    if (applied > 0) recordEvo('territory', ctx, 'apply', '领地', 'applied', `${applied} 项`);
    return applied;
  });
}

export function settleTeamEvolution(guard: Guard, raw: string) {
  if (!guard.current()) return;
  const reply = visibleReply(raw);
  return runStateTransaction('冒险团演化', () => {
    const applied = applyTeamCommands(reply + '\n' + editToTeamText(reply));
    if (applied > 0) recordEvo('team', { source: 'team-phase', turn: guard.turn }, 'apply', '冒险团', 'applied', `${applied} 项`);
    return applied;
  });
}
