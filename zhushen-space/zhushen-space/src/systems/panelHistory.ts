import type { InventoryItem, CurrencyWallet } from '../store/itemStore';

export type PanelChange = { id: string; name: string; delta: number; left: number; from?: number; to?: number; changed?: boolean };
type Coin = { name: string; delta: number; left: number };
export type PanelTarget = { owner?: string; kind: '技能' | '天赋' | '配方'; name: string; profession?: string };
type Allocation = { turn: number; label: string; base: number; real: boolean; from: number; to: number };
type PanelFact = { text: string; target?: PanelTarget; allocation?: Allocation };
export type PanelEntry = { id: string; source: string; items: PanelChange[]; coins: Coin[]; facts?: PanelFact[]; dmPartner?: string };
type State = { items: InventoryItem[]; currency: CurrencyWallet };

// 只接受玩家已确认并且实际写入的面板事务。正文、演化、补录、读档和后台校正都不在此列。
export const panelSources = new Set([
  '漫游猎人', '炼金研习',
  '领地存入', '领地取出', '领地施工',
  '主角属性分配', '主角里程碑天赋', '开箱入库', '合成开炉', '合成入库', '装备强化', '强化收尾', '品级进阶', '装备工艺', '精髓提取',
  '系统商店购买', '系统商店出售', '系统商店买卖', '系统商店赎回', '世界专属兑换',
  '私信成交', '宠物培养', '讨伐奖励入账', '竞技场结算',
  '锻造研习', '附魔研习', '宝石研习', '机械研习', '机械工坊', '封印研习', '封印工坊',
  '产业购买', '产业招募', '铁匠铺强化', '产业门票', '产业营收', '云端营收',
  '频道购买', '频道求购', '频道出售', '频道换物',
  '技能熔铸', '技能树学习', '技能树升级', '星座觉醒', '技能树洗点', '潜能点兑换', '技能升级', '天赋升级',
  '副职业进修', '副职业学习', '配方升级', '副职业兑换', '配方专精',
  '背包使用', '货币兑换', '宝石购买', '宝石打造', '宝石合成', '宝石镶嵌', '宝石取出', '宝石打孔', '宝石切面',
]);
const clean = (v: string) => v.replace(/[\p{Cc}\p{Cf}<>]/gu, ' ').trim().slice(0, 96);
let seq = 0;
let recording: { source: string; facts: PanelFact[]; occupied: Set<string>; split: Map<string, InventoryItem>; dmPartner?: string } | undefined;

/** 收据按真正加工的一件计算。余件只是换号，不能当作材料消耗和新奖励。 */
export function recordEquipmentSplit(id: string, rest: InventoryItem) {
  recording?.split.set(id, rest);
}

// 只供本地核对私信交付，不写入发给正文的面板摘要。
export function recordDmPartner(id?: string) {
  if (recording?.source === '私信成交' && id && /^C\d{1,12}$/.test(id)) recording.dmPartner = id;
}

// 只记录同步事务内已确认的事实。背包和余额始终取实际差额，不能靠调用方提供的文字修改。
export function recordPanelFact(source: string, text: string, target?: PanelTarget) {
  if (!recording || recording.source !== source || !text.trim()) return;
  recording.facts.push({ text: clean(text), ...(target ? { target: { ...target } } : {}) });
}

function validAllocation(a: Allocation) {
  return !!a && ['力量', '敏捷', '体质', '智力', '魅力'].includes(a.label) && typeof a.real === 'boolean' &&
    [a.turn, a.base, a.from, a.to].every(n => Number.isSafeInteger(n) && n >= 0) &&
    a.turn > 0 && a.to > a.from && (a.real || a.base === a.to);
}

export function recordPanelAllocation(a: Allocation) {
  if (recording?.source !== '主角属性分配' || !validAllocation(a)) return;
  const text = (a.real ? '真实直加' : '基础') + a.label + ' ' + a.from + '→' + a.to +
    '（消耗' + (a.to - a.from) + (a.real ? '真实属性点' : '属性点') + '）';
  recording.facts.push({ text, allocation: a });
}

// 数值相同不足以判重。正文必须在同一句明确指向这次面板加点和对应维度、增量或前后值。
// 一旦有另一笔成长的依据，交回原有的成长校验处理。
export function replayedAllocation(events: readonly PanelEntry[], turn: number, label: string,
  current: number, proposed: number, story: string, input = '') {
  if (proposed <= current) return false;
  const rows = events.flatMap(e => e.source === '主角属性分配' ? e.facts ?? [] : [])
    .flatMap(f => f.allocation ? [f.allocation] : [])
    .filter(a => validAllocation(a) && a.turn === turn && a.label === label &&
      a.base === current && a.to - a.from === proposed - current);
  if (!rows.length) return false;
  const text = story.replace(/<(state|edit|upstore|think|UpdateVariable)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const clauses = text.normalize('NFKC').replace(/[ \t]/g, '').split(/[。！？!?\n;]/);
  const panel = (s: string) => /面板/.test(s) && /加点|分配|投入|消耗\d+点?(?:真实)?属性点/.test(s) &&
    !/NPC|随从|队友|伙伴|宠物|模拟|预览|(?:未|没|不|准备|打算|可|取消).{0,5}(?:加点|分配|投入)/i.test(s);
  const extra = /额外|另外|另行|再次|又(?:获得|提升|增加)|训练|锻炼|突破|升级|药剂|药水|服用|奖励|觉醒|天赋|血统|洗髓|强化舱/;
  const growth = /提升|永久|提高|增加|增长|[+＋]\s*\d/;
  if ([input, ...clauses].some(s => {
    if (s.includes(label) || /六维|全属性/.test(s)) return extra.test(s) || (!panel(s) && growth.test(s));
    return !/力量|敏捷|体质|智力|魅力|幸运/.test(s) && extra.test(s) && growth.test(s);
  })) return false;
  return rows.some(a => clauses.some(s => {
    if (!panel(s) || !s.includes(label) || /真实(?:属性点|直加|力量|敏捷|体质|智力|魅力)/.test(s) !== a.real) return false;
    const tail = s.slice(s.indexOf(label) + label.length);
    return new RegExp('^(?:[:：·]|直加|永久|数值|属性|值)*(?:[+]|提升|增加|提高|增长)(?:了)?' + (a.to - a.from) + '(?![\\d.])').test(tail) ||
      new RegExp('^(?:[:：·]|直加|由|从)*' + a.from + '(?:→|->|提升到|提升至|增加到|增加至|变为)' + a.to + '(?![\\d.])').test(tail);
  }));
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
  recording = { source, facts, occupied, split: new Map() };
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
  if (recording?.facts === facts) for (const [id, rest] of recording.split) {
    const original = old.get(id);
    if (!original || old.has(rest.id) || live.get(rest.id) !== rest || original.quantity !== rest.quantity + 1) continue;
    old.set(id, { ...original, quantity: 1 });
    live.delete(rest.id);
  }
  for (const id of new Set([...old.keys(), ...live.keys()])) {
    const a = old.get(id), b = live.get(id);
    if (a === b || (!a && !b)) continue;
    const left = b?.quantity ?? 0, delta = left - (a?.quantity ?? 0);
    const changed = !!a && !!b && (a.name !== b.name || a.score !== b.score || a.affix !== b.affix ||
      a.gradeDesc !== b.gradeDesc || a.effect !== b.effect || a.durability !== b.durability ||
      a.enhanceLevel !== b.enhanceLevel || a.gems !== b.gems || a.sockets !== b.sockets || a.combatStat !== b.combatStat ||
      a.ascendLv !== b.ascendLv || a.craft !== b.craft);
    if (!delta && !changed) continue;
    items.push({ id, name: clean((b ?? a)!.name), left, delta, ...(changed ? { changed } : {}),
      ...(a && b && (a.enhanceLevel ?? 0) !== (b.enhanceLevel ?? 0) ? { from: a.enhanceLevel ?? 0, to: b.enhanceLevel ?? 0 } : {}) });
  }
  for (const [name, amount] of Object.entries(after.currency)) {
    const left = amount ?? 0, delta = left - (before.currency[name as keyof CurrencyWallet] ?? 0);
    if (delta && Number.isFinite(delta)) coins.push({ name, delta, left });
  }
  const dmPartner = recording?.source === source && recording.facts === facts ? recording.dmPartner : undefined;
  if (items.length || coins.length || facts.length) return { id: 'P' + Date.now().toString(36) + '-' + (++seq).toString(36),
    source, items, coins, ...(facts.length ? { facts } : {}), ...(dmPartner ? { dmPartner } : {}) };
}

// 存档迁移只恢复可识别的轻量条目，不恢复物品原文、图片和可执行指令。
export function panelEntries(data: unknown): PanelEntry[] {
  if (!Array.isArray(data)) return [];
  return data.slice(-128).filter((e: PanelEntry) => e && typeof e.id === 'string' && /^P[a-z0-9]+-[a-z0-9]+$/.test(e.id)
    && panelSources.has(e.source) && Array.isArray(e.items) && Array.isArray(e.coins)
    && (e.dmPartner == null || e.source === '私信成交' && typeof e.dmPartner === 'string' && /^C\d{1,12}$/.test(e.dmPartner))
    && e.items.every(i => i && typeof i.id === 'string' && typeof i.name === 'string' &&
      Number.isFinite(i.delta) && Number.isFinite(i.left) && (i.from == null || (Number.isFinite(i.from) && Number.isFinite(i.to))))
    && (e.facts == null || (Array.isArray(e.facts) && e.facts.every(f => f && typeof f.text === 'string' &&
      (!f.allocation || (e.source === '主角属性分配' && validAllocation(f.allocation))) &&
      (!f.target || (['技能', '天赋', '配方'].includes(f.target.kind) && typeof f.target.name === 'string' &&
       (f.target.owner == null || typeof f.target.owner === 'string') &&
       (f.target.profession == null || typeof f.target.profession === 'string'))))))
    && e.coins.every(c => c && typeof c.name === 'string' && Number.isFinite(c.delta) && Number.isFinite(c.left)));
}
const signed = (n: number) => n > 0 ? '+' + n : String(n);
/** 长档里前一楼奖励摘要仍带初始等级。只把最后一次已生效的主角成长结果贴近本轮输入。 */
export function currentTraining(events: readonly PanelEntry[]) {
  const lines = new Map<string,string>();
  for (const event of events) {
    if (event.source !== '技能升级' && event.source !== '天赋升级') continue;
    for (const {target,text} of event.facts ?? []) {
      if (!target || target.owner !== 'B1' || !['技能','天赋'].includes(target.kind)) continue;
      const line = clean(text).replace(/（升级前[^）]*）/g, '');
      if (!line.includes('当前')) continue;
      const key = target.kind + ':' + target.name;
      lines.delete(key);
      lines.set(key,line);
    }
  }
  if (!lines.size) return '';
  return '\n【当前已掌握】' + [...lines.values()].slice(-3).join('。') +
    '。若描写面板或状态，按以上当前值。任务初领等级已经过时，本次没有新的收费或升级。';
}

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
  const allocation = events.some(e => e.source === '主角属性分配')
    ? '面板加点的基础值、真实直加和余额均已写入。不得再次修改六维或扣发点数，真实直加不叠加到基础值。仅另有明确独立永久成长时，按当前值计算新增部分。\n' : '';
  const afterglow = events.some(e => /强化|技能熔铸|进阶|合成入库|工艺|技能树|升级|星座觉醒|进修|系统商店/.test(e.source))
    ? '若情境合适，用一句动作、手感或旁人反应承接最相关的变化，不复述账单、不重演操作，不让无关人物知道面板信息。\n' : '';
  const upgraded = events.some(e => e.source === '技能升级' || e.source === '天赋升级')
    ? '技能与天赋以同一持有人最后一条升级回执的当前等级和品级为准，旧任务、旧奖励的初始等级只代表获得时状态，别当成当前值。\n' : '';
  return '【面板已结算 · 只读】以下均发生在玩家本次输入之前，已经扣料、入库或付费。当前变量已经包含这些结果。可据此描写后续反应，不要重演过程，不要生成对应的收入、消耗、强化、交易、学习或升级指令。只结算本轮新发生的事实。\n' + allocation + upgraded + afterglow + brief.trim();
}
