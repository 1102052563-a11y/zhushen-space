import { getSettlementWhitelist } from './settlementSelection';
import { MAX_SETTLE_COMPANIONS, selectSettlingCompanions } from './companionSettlement';
import { settlementPool } from './partyRoster';
import { useMisc, type ArchivedTask } from '../store/miscStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useSkillTree } from '../store/skillTreeStore';
import { usePlayer } from '../store/playerStore';
import type { ChatMessage } from './chatMessage';
import { readNativePatch, row } from './mvu/nativePatch';
import { settlementCommands } from './settlementCard';
import { potentialBudget } from './skillTree';
import type { captureTurnValues } from './turnChanges';
import { sameWorld } from './worldScope';
import { preparePayout } from './settlementPayout';
import type { SettlementPlan } from './settlementPlan';
import type { WorldSourceEntry } from './worldSource';
export { rememberTaskPayments } from './settlementDues';

type Snapshot = ReturnType<typeof captureTurnValues>;
type Paid = NonNullable<ArchivedTask['received']>;
type Field = keyof Paid;
const positive = (n: number) => n > 0 && Number.isSafeInteger(n);
const amount = (v: string) => Number(v.replaceAll(',', ''));
const signed = (v: number) => (v > 0 ? '+' : '') + v.toLocaleString('zh-CN');
const paidText = (body: string, key: Field, n: number) => {
  const clean = body.replace(/[*，,]/g, '');
  return /(?:已(?:锁定)?入账|已(?:经)?(?:核发|发放|到账)|实际发放|奖励到账|核销发放)/.test(clean) &&
    new RegExp(key + '\\s*[+＋]\\s*' + n + '(?![\\d.])').test(clean);
};

// 旧档无 received。只读本次入场后的已完成楼层，要求原指令、归档、发放文字和前后余额共同印证。
function legacyPayments(tasks: ArchivedTask[], history: ChatMessage[]) {
  const paid = new Map<string, Paid>();
  const visit = useWorldRecord.getState().getActive();
  if (!visit?.entryMessageId || !sameWorld(visit.name, useMisc.getState().worldName)) return paid;
  const snapshots = useTurnInsight.getState().snapshots;
  for (const m of history) {
    if (m.id <= visit.entryMessageId || m.role !== 'assistant' || !m.mvu?.receipt || m.mvu.pending ||
        m.mvu.issues?.length || !m.mvu.code.includes('/任务/')) continue;
    let ops;
    try { ops = readNativePatch(m.mvu.code, !!m.mvu.separate).map(row); } catch { continue; }
    const done = tasks.filter(t => ops.some(op => op.path === '/任务/' + t.id + '/状态' &&
      /^(?:已)?(?:完成|达成|成功)$/.test(String(op.value))));
    if (done.length !== 1 || done[0].received) continue;
    const task = done[0];
    const end = snapshots.find(s => sameWorld(s.worldName, visit.name) && s.time >= task.settledAt && s.time - task.settledAt < 120000);
    const prev = end && snapshots.find(s => s.turn === end.turn - 1 && sameWorld(s.worldName, visit.name));
    if (!prev || !end || prev.time > task.settledAt) continue;
    const credits = ops.filter(op => op.op === 'delta' && op.path === '/主角/乐园币');
    const coins = Number(credits[0]?.value);
    if (credits.length !== 1 || !positive(coins) || !paidText(m.content, '乐园币', coins) ||
        end.player.parkCoin == null || prev.player.parkCoin == null || end.player.parkCoin - prev.player.parkCoin !== coins) continue;
    const got: Paid = { 乐园币: coins };
    const attrs = ops.filter(op => op.op === 'delta' && op.path === '/主角档案/_属性点');
    const n = Number(attrs[0]?.value);
    if (attrs.length === 1 && positive(n) && paidText(m.content, '普通属性点', n) &&
        (usePlayer.getState().profile.attrPoints ?? 0) >= n) got.普通属性点 = n;
    paid.set(task.id, got);
  }
  return paid;
}

/** 只抵扣总表中明确列入的小计。普通单笔、额外奖金、不完整算式及重名任务不作推测。 */
export function netSettlement(text: string, tasks: ArchivedTask[], notes: string[]) {
  const seen = new Set<Field>();
  const changes = new Map<Field, [number, number]>();
  const adjusted = text.replace(/<世界结算>[\s\S]+?<\/世界结算>/, panel => {
    const start = panel.lastIndexOf('【最终清算】');
    if (start < 0) return panel;
    const body = panel.slice(start);
    const breakdown = /(?:获得货币\s*[:：]\s*([0-9,]+)\s*乐园币|(普通属性点|技能点)\s*[+＋]\s*([0-9,]+)\s*点?)\s*[（(]([^()（）\n]+)[）)]/g;
    return panel.slice(0, start) + body.replace(breakdown, (match, coin, label, points, parts: string) => {
      const field: Field = coin ? '乐园币' : label;
      const gross = amount(coin ?? points);
      if (seen.has(field) || !positive(gross)) return match;
      const grants = parts.split(/[|｜]/).map(s => /^(.+?)\s*[+＋]\s*([\d,]+)\s*点?\s*$/.exec(s));
      if (grants.length < 2 || grants.some(g => !g || !positive(amount(g[2]))) ||
          grants.reduce((total, g) => total + amount(g![2]), 0) !== gross) return match;
      let credited = 0;
      const used = new Set<string>();
      for (const g of grants) {
        const part = g![1].trim();
        const named = /^(主线|支线)\s*(T_\d+)?\s*(?:任务)?(?:核发|结算|奖励|报酬|已发放|发放)$/.exec(part);
        if (!named) continue;
        const hits = tasks.filter(t => t.kind === named[1] && (!named[2] || t.id === named[2]));
        if (hits.length !== 1 || used.has(hits[0].id)) continue;
        const task = hits[0], actual = task.received?.[field] ?? 0;
        if (!positive(actual)) continue;
        used.add(task.id);
        const listed = amount(g![2]);
        credited += Math.min(actual, listed);
        if (actual !== listed) notes.push(task.id + ' 清单列 ' + listed + ' ' + field + '，此前实领 ' + actual + '，按实际入账核对。');
      }
      if (!credited) return match;
      const net = gross - credited;
      seen.add(field);
      changes.set(field, [gross, net]);
      notes.push(field + ' 总计 ' + gross + '，已领 ' + credited + '，本次入账 ' + net + '。');
      return match.replace(coin ?? points, String(net));
    });
  });
  if (!changes.size) return text;
  return adjusted.replace(/<state>[\s\S]*?<\/state>/gi, block => block.replace(
    /^([ \t]*)(乐园币|技能点|character\.B1\.attrPoints)[ \t]*\+=[ \t]*(\d+)[ \t]*$/gm,
    (line, space, key: string, value: string) => {
      const pair = changes.get(key === 'character.B1.attrPoints' ? '普通属性点' : key as Field);
      if (!pair) return line;
      if (Number(value) !== pair[0] && Number(value) !== pair[1]) throw Error('清算明细与入账指令不一致，未更改原存档。');
      return space + key + ' += ' + pair[1];
    }));
}

const pp = () => useSkillTree.getState().progress.B1?.aiBonusPP ?? 0;
export type SettlementReceipt = { world: string; actual: string[]; notes: string[];
  exchangeId?: string;
  plan?: SettlementPlan & { paidLines?: string[]; dueLines?: string[]; milestones?:string[]; seedExchange?:boolean;
    worldKeys?:boolean; attrPaid?:number; attrFromLevel?:number; attrDue?:number }; sourceJournal?: WorldSourceEntry[];
  source?: number; careNeeded?: boolean; recoveryUnconfirmed?: boolean; companionUnconfirmed?: boolean };


/** 名单在指令消费前拍下。逐名核算，避免一人实际入账就遮住另一人的缺漏。 */
export function companionAmounts(before: Snapshot['npcs'], after: Snapshot['npcs'], selected:string[], card:string) {
  const actual:string[]=[],notes:string[]=[];
  const roster=new Set(selected);
  const lines=card.split('\n').filter(s=>/(?:随从|同伴|队友|契约者).{0,12}结算|结算.{0,10}(?:随从|队友|同伴)/.test(s));
  const asserts=lines.filter(line=>/入账|已发放|获得|发点|记入档案|已到账|同步成长/.test(line) &&
    !/未入账|尚未|未发放|未获得|以.{0,8}实收为准/.test(line));
  let credited=0,unconfirmed=false;
  for (const n of Object.values(before)) {
    const current=after[n.id];
    const named=!!n.name && n.name.length>=2 && asserts.some(s=>s.split(/[。；]/).some(part=>
      part.includes(n.name) && (part.indexOf(n.name)<25 || /(?:随从|同伴|队友|契约者).{0,6}$/.test(part.slice(0,part.indexOf(n.name))))));
    if (!current || current.name!==n.name) {
      if (roster.has(n.id)) {notes.push(n.name+' · 档案已变，无法核对结算。');unconfirmed=true;}
      continue;
    }
    const ordinary=(current.attrPoints??0)-(n.attrPoints??0);
    const real=(current.realAttrPoints??0)-(n.realAttrPoints??0);
    const skills=(current.skillPoints??0)-(n.skillPoints??0);
    if (ordinary || real || skills) {
      credited++;
      actual.push(n.name+'　'+(real?'真实属性点 '+signed(real)+(ordinary?'、普通属性点 '+signed(ordinary):''):'属性点 '+signed(ordinary))+'、技能点 '+signed(skills));
    } else if (roster.has(n.id)) {
      actual.push(n.name+'　属性点 0、技能点 0');
      if (named) unconfirmed=true;
      notes.push(n.name+' · 本次未收到点数。按主角结算所得的一半向下取整，升级附加点不参与。');
    } else if (named) {
      notes.push(n.name+' · 不在本次结算名单中，未发点。同行好友可在回归前的结算名单里勾选。');
      unconfirmed=true;
    }
  }
  if (!credited && asserts.length && !unconfirmed) {
    unconfirmed=true;
    notes.push('本次未检测到同伴属性点或技能点入账。');
  }
  return {actual,notes,unconfirmed};
}

export function prepareSettlementAccount(text: string, history: ChatMessage[], before: Snapshot, input = '') {
  const paid = before.archivedTasks.filter(t => sameWorld(t.worldName, before.worldName) &&
    t.settledAt > before.world.lastWorldSettleAt && /完成|达成|成功/.test(t.status));
  const legacy = legacyPayments(paid, history);
  const notes: string[] = [];
  const validated = settlementCommands(text);
  const payout = input ? preparePayout(validated, input, before, legacy, notes) : undefined;
  const commands = payout?.commands ?? netSettlement(validated, paid.map(t =>
    t.received || !legacy.has(t.id) ? t : { ...t, received: legacy.get(t.id) }), notes);
  const originalPP = pp();
  const party=selectSettlingCompanions(settlementPool(),getSettlementWhitelist()).slice(0,MAX_SETTLE_COMPANIONS).map(c=>c.id);
  const card = (/<世界结算>([\s\S]+?)<\/世界结算>/.exec(text)?.[1] ?? '').replace(/\*/g, '');
  return { commands, plan: payout?.plan, settlementChests: payout?.settlementChests, verify(snapshot: () => Snapshot, turn?: number) {
    if (!payout) return;
    const extra = payout.supplement();
    if (extra) useSkillTree.getState().grantBonusPP('B1',extra);
    payout.verify(snapshot(), turn);
  }, receipt(after: Snapshot, notice?: string): SettlementReceipt {
    const a = before.profile, b = after.profile;
    const actual: string[] = [];
    const source = a.worldSource ?? 0;
    const announced = /(?:回归前累计世界之源|世界之源清算|累计世界之源)\s*[:：]\s*([\d.]+)\s*[%％]/.exec(card);
    actual.push('世界之源 ' + source + '% → ' + (b.worldSource ?? 0) + '%');
    if (announced && Number(announced[1]) !== source)
      notes.push('离场存档为 ' + source + '%，清单写 ' + announced[1] + '%。' +
        (payout ? '本次已按离场存档重新核定。' : '折算依据有出入，未另行推算奖励。'));
    for (const key of ['乐园币','灵魂钱币','技能点','黄金技能点'] as const) {
      const n = after.currency[key] - before.currency[key];
      if (n || key === '乐园币') actual.push(key + ' ' + signed(n) + '（现有 ' + after.currency[key] + '）');
    }
    const levels = b.level - a.level;
    if (payout && a.brandLevel !== b.brandLevel) actual.push('烙印等级 ' + a.brandLevel + ' → ' + b.brandLevel);
    for (const k of ['attrPoints','realAttrPoints'] as const) {
      const delta = (b[k] ?? 0) - (a[k] ?? 0);
      if (delta) actual.push((k === 'attrPoints' ? '普通属性点 ' : '真实属性点 ') + signed(delta) +
        (payout ? '（现有 ' + b[k] + '）' : ''));
    }
    const budget = potentialBudget(b.level, b.tier) - potentialBudget(a.level, a.tier);
    const points = pp() - originalPP + budget;
    if (points) actual.push('潜能点 ' + signed(points));
    if (levels > 0) {
      const rewardAttr=(b.attrPoints??0)-(a.attrPoints??0)+(b.realAttrPoints??0)-(a.realAttrPoints??0)-levels*3;
      const rewardSkills=after.currency.技能点-before.currency.技能点-levels;
      if (rewardAttr>=0 && rewardSkills>=0 && points>=budget)
        actual.push('扣除升级附加后 · 属性点 '+signed(rewardAttr)+'、技能点 '+signed(rewardSkills)+'、潜能点 '+signed(points-budget));
    }
    if (levels > 0) notes.push('等级 ' + a.level + ' → ' + b.level + '。以上增量含升级所得的属性点 ' +
      signed(3 * levels) + '、技能点 ' + signed(levels) + '、潜能点 ' + signed(budget) + '。');
    if (notice) notes.push(notice);
    const rewards = after.items.flatMap(i => {
      const n = i.quantity - (before.items.find(x => x.id === i.id)?.quantity ?? 0);
      return n > 0 ? [i.name + ' ×' + n] : [];
    });
    if (rewards.length) actual.push('入包　' + rewards.join('、'));
    const hp=after.player.hp, ep=after.player.mp;
    actual.push('生命 ' + hp + '/' + after.player.maxHp + '　能量 ' + ep + '/' + after.player.maxMp);
    const status=String(b.status??'').trim();
    const injured=!!status && !/^(?:健康|良好|正常|无|无伤|无异常|完好|一切正常|状态良好|安好|无伤势)[。！.！]?$/.test(status);
    const careNeeded=hp<after.player.maxHp || ep<after.player.maxMp || injured;
    if (injured) actual.push('当前状态　'+status.slice(0,180)+(status.length>180?'…':''));
    const recoveryUnconfirmed = /恢复完成|治疗完毕|伤势已恢复|已完成恢复|已治愈|治疗完成|恢复至满|伤势恢复已启动|扣除.{0,8}治疗费/.test(card) &&
      (careNeeded || (before.player.hp===hp && before.player.mp===ep && a.status===b.status));
    if (recoveryUnconfirmed) notes.push('清单的治疗描述与档案不符。本次清算不扣治疗费，状态以上方实收为准。');
    const companionRows=companionAmounts(before.npcs,after.npcs,party,card);
    actual.push(...companionRows.actual);
    notes.push(...companionRows.notes);
    return { world: before.worldName, actual, notes, source, careNeeded, recoveryUnconfirmed,
      ...(payout && { plan:payout.plan, sourceJournal:payout.journal, exchangeId:payout.exchangeId }),
      companionUnconfirmed:companionRows.unconfirmed };
  } };
}
