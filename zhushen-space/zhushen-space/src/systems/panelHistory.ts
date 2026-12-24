import type { InventoryItem, CurrencyWallet } from '../store/itemStore';

export type PanelChange = { id: string; name: string; delta: number; left: number; from?: number; to?: number; changed?: boolean };
type Coin = { name: string; delta: number; left: number };
export type PanelTarget = { owner?: string; kind: '技能' | '天赋' | '配方'; name: string; profession?: string };
type PanelFact = { text: string; target?: PanelTarget };
export type PanelEntry = { id: string; source: string; items: PanelChange[]; coins: Coin[]; facts?: PanelFact[] };
type State = { items: InventoryItem[]; currency: CurrencyWallet };

// 只接受玩家已确认并且实际写入的面板事务。正文、演化、补录、读档和后台校正都不在此列。
export const panelSources = new Set([
  '开箱入库', '合成开炉', '合成入库', '装备强化', '强化收尾', '品级进阶', '装备工艺', '精髓提取',
  '系统商店购买', '系统商店出售', '私信成交', '宠物培养', '讨伐奖励入账', '竞技场结算',
  '产业购买', '产业招募', '铁匠铺强化', '产业门票', '产业营收', '云端营收',
  '频道购买', '频道求购', '频道出售', '频道换物',
  '技能树学习', '技能树升级', '星座觉醒', '技能树洗点', '潜能点兑换', '技能升级', '天赋升级',
  '副职业进修', '副职业学习', '配方升级', '副职业兑换',
  '背包使用', '货币兑换', '宝石购买', '宝石合成', '宝石镶嵌', '宝石取出', '宝石打孔',
]);
const clean = (v: string) => v.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').trim().slice(0, 96);
let seq = 0;
let recording: { source: string; facts: PanelFact[]; occupied: Set<string> } | undefined;

// 只记录同步事务内已确认的事实。背包和余额始终取实际差额，不能靠调用方提供的文字修改。
export function recordPanelFact(source: string, text: string, target?: PanelTarget) {
  if (!recording || recording.source !== source || !text.trim()) return;
  recording.facts.push({ text: clean(text), ...(target ? { target: { ...target } } : {}) });
}

export function panelItemReserved(id: string) {
  return recording?.occupied.has(id) ?? false;
}

export function capturePanelFacts<T>(source: string, before: State & { panelEvents: PanelEntry[] }, write: () => T, save: (facts: PanelFact[]) => void): T {
  // 同一笔业务若调用另一项设施，不重复计算内层的收支。
  if (recording) return write();
  const facts: PanelFact[] = [];
  // 开箱、合成、换物经常先扣掉最后一件再加新物。原编号仍用于核对收据，不能马上重用。
  const occupied = new Set(before.items.map(it => it.id));
  for (const e of before.panelEvents ?? []) for (const item of e.items) occupied.add(item.id);
  recording = { source, facts, occupied };
  try {
    const result = write();
    save(facts);
    return result;
  } finally {
    recording = undefined;
  }
}
export function panelDelta(source: string, before: State, after: State, facts: PanelFact[] = []): PanelEntry | undefined {
  if (!panelSources.has(source)) return;
  const items: PanelChange[] = [], coins: Coin[] = [];
  const old = new Map(before.items.map(it => [it.id, it]));
  const live = new Map(after.items.map(it => [it.id, it]));
  for (const id of new Set([...old.keys(), ...live.keys()])) {
    const a = old.get(id), b = live.get(id);
    if (a === b || (!a && !b)) continue;
    const left = b?.quantity ?? 0, delta = left - (a?.quantity ?? 0);
    const changed = !!a && !!b && (a.name !== b.name || a.score !== b.score || a.affix !== b.affix ||
      a.gradeDesc !== b.gradeDesc || a.effect !== b.effect || a.durability !== b.durability ||
      a.enhanceLevel !== b.enhanceLevel || a.gems !== b.gems || a.sockets !== b.sockets || a.combatStat !== b.combatStat);
    if (!delta && !changed) continue;
    items.push({ id, name: clean((b ?? a)!.name), left, delta, ...(changed ? { changed } : {}),
      ...(a && b && (a.enhanceLevel ?? 0) !== (b.enhanceLevel ?? 0) ? { from: a.enhanceLevel ?? 0, to: b.enhanceLevel ?? 0 } : {}) });
  }
  for (const [name, amount] of Object.entries(after.currency)) {
    const left = amount ?? 0, delta = left - (before.currency[name as keyof CurrencyWallet] ?? 0);
    if (delta && Number.isFinite(delta)) coins.push({ name, delta, left });
  }
  if (items.length || coins.length || facts.length) return { id: 'P' + Date.now().toString(36) + '-' + (++seq).toString(36), source, items, coins, ...(facts.length ? { facts } : {}) };
}

// 存档迁移只恢复可识别的轻量条目，不恢复物品原文、图片和可执行指令。
export function panelEntries(data: unknown): PanelEntry[] {
  if (!Array.isArray(data)) return [];
  return data.slice(-128).filter((e: PanelEntry) => e && typeof e.id === 'string' && /^P[a-z0-9]+-[a-z0-9]+$/.test(e.id)
    && panelSources.has(e.source) && Array.isArray(e.items) && Array.isArray(e.coins)
    && e.items.every(i => i && typeof i.id === 'string' && typeof i.name === 'string' &&
      Number.isFinite(i.delta) && Number.isFinite(i.left) && (i.from == null || (Number.isFinite(i.from) && Number.isFinite(i.to))))
    && (e.facts == null || (Array.isArray(e.facts) && e.facts.every(f => f && typeof f.text === 'string' &&
      (!f.target || (['技能', '天赋', '配方'].includes(f.target.kind) && typeof f.target.name === 'string' &&
       (f.target.owner == null || typeof f.target.owner === 'string') &&
       (f.target.profession == null || typeof f.target.profession === 'string'))))))
    && e.coins.every(c => c && typeof c.name === 'string' && Number.isFinite(c.delta) && Number.isFinite(c.left)));
}
const signed = (n: number) => n > 0 ? '+' + n : String(n);
export function panelSummary(events: readonly PanelEntry[] = []): string {
  if (!events.length) return '';
  const lines = events.map(e => {
    const goods = e.items.map(i => '「' + clean(i.name) + '」' + clean(i.id) +
      (i.delta ? ' ' + signed(i.delta) + '（余' + i.left + '）' : '') +
      (i.from != null ? ' 强化+' + i.from + '→+' + i.to : i.changed ? ' 属性已更新' : ''));
    const money = e.coins.map(c => clean(c.name) + signed(c.delta) + '（余' + c.left + '）');
    return e.id + ' ' + e.source + ' ' + [...goods, ...money, ...(e.facts ?? []).map(f => clean(f.text))].join('、');
  });
  let brief = '';
  for (let n = lines.length - 1; n >= 0; n--) {
    if (brief.length + lines[n].length > 2200) {
      brief = (n ? '另有 ' + n + ' 条较早记录已结算。\n' : '') + lines[n].slice(0, Math.max(0, 2200 - brief.length)) + '…\n' + brief;
      break;
    }
    brief = lines[n] + '\n' + brief;
  }
  return '【面板已结算 · 只读】以下均发生在玩家本次输入之前，已经扣料、入库或付费。当前变量已经包含这些结果。可据此描写后续反应，不要重演过程，不要生成对应的收入、消耗、强化、交易、学习或升级指令。只结算本轮新发生的事实。\n' + brief.trim();
}
