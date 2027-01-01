import { generateId, markAccountedRemoval, useItems, type InventoryItem } from '../store/itemStore';
import { itemConsume, itemCreate } from './ledger/itemCore';
import { isLoanItem, LOAN_MARK } from './mpExchangeGuard';
export { isLoanItem } from './mpExchangeGuard';

// 仅互借可以穿戴的装备，禁止消耗、镶嵌宝石套取、转借和私有备注/图片外发。

const textFields = ['id', 'name', 'category', 'gradeDesc', 'effect', 'subType', 'combatStat',
  'durability', 'requirement', 'affix', 'activeEffect', 'activeDuration', 'score', 'equipSet'] as const;
const numberFields = ['enhanceLevel', 'addedAt', 'sockets'] as const;
export type ExchangeItem = Pick<InventoryItem, typeof textFields[number] | typeof numberFields[number]
  | 'quantity' | 'condBonus' | 'tags'>;

// 与 RoomExchange.js 一致，输出次序固定。报价中只包含可公开的装备属性。
export function quoteItem(raw?: InventoryItem | ExchangeItem): ExchangeItem | undefined {
  const input = raw as InventoryItem;
  if (!input || input.seal || input.sealHold || !['武器', '防具', '饰品'].includes(input.category) || input.equipped ||
      input.locked || input.archived || input.gems?.length || isLoanItem(input) ||
      !Number.isSafeInteger(input.quantity) || input.quantity < 1) return;
  const item: Record<string, unknown> = {};
  for (const key of textFields) {
    const value = input[key];
    if (value == null) continue;
    if (typeof value !== 'string') return;
    item[key] = value;
  }
  if (!input.id?.trim() || !input.name?.trim() || input.id.length > 160 || input.name.length > 160) return;
  item.quantity = input.quantity;
  for (const key of numberFields) {
    const value = input[key];
    if (value == null) continue;
    if (!Number.isSafeInteger(value) || value < 0) return;
    item[key] = value;
  }
  if (input.condBonus) item.condBonus = true;
  if (input.tags != null) {
    if (!Array.isArray(input.tags) || input.tags.some(t => typeof t !== 'string')) return;
    item.tags = [...input.tags];
  }
  if (new TextEncoder().encode(JSON.stringify(item)).length <= 8192) return item as ExchangeItem;
}

export function currentQuote(item?: ExchangeItem) {
  if (!item) return;
  const matches = useItems.getState().items.filter(i => i.id === item.id);
  const now = matches.length === 1 ? quoteItem(matches[0]) : undefined;
  if (now && JSON.stringify(now) === JSON.stringify(quoteItem(item))) return now;
}

// 原件与临时装备在同一笔 drpg-items 写入中替换，崩溃重启也能原子还原。
// 不加入来宾奖励流水。独立的存档/备份带回此字段时，开机自动收回。
interface Loan { id: string; original: InventoryItem; index: number; loanId: string }
type Bag = ReturnType<typeof useItems.getState> & { mpLoan?: Loan };
const bag = (): Bag => useItems.getState();
export const loanId = () => bag().mpLoan?.id;
let originalImage: string | undefined;
let unwatch: (() => void) | undefined;

function account(removed?: InventoryItem, added?: InventoryItem) {
  try {
    if (removed) itemConsume(removed.name, removed.gradeDesc, removed.quantity, { source: 'mpExchange' });
    if (added) itemCreate(added.name, added.gradeDesc, added.quantity, { source: 'mpExchange' });
  } catch { /* 背包已提交，影子账本异常不影响归还 */ }
}

export function applyLoan(id: string, from: ExchangeItem, to: ExchangeItem): boolean {
  const s = bag();
  if (s.mpLoan) return s.mpLoan.id === id && s.items.some(it => it.id === s.mpLoan!.loanId);
  const incoming = quoteItem(to);
  if (!id || !incoming || !currentQuote(from) || s.items.some(isLoanItem)) return false;
  const index = s.items.findIndex(i => i.id === from.id);
  const { image, ...original } = s.items[index];
  // 沿用本地编号前缀，避免生成新装备时重用原物品编号。远端编号从不作为本地编号。
  const loanId = original.id + LOAN_MARK + id;
  const borrowed: InventoryItem = {
    ...incoming, id: loanId, equipped: false, locked: true, tags: incoming.tags || [],
    gradeDesc: incoming.gradeDesc || '', effect: incoming.effect || '', addedAt: Date.now(),
    acquisition: '联机互借 · 仅本局穿戴，离线归还',
  };
  originalImage = image;
  markAccountedRemoval(original.id);
  const items = [...s.items];
  items[index] = borrowed;
  const next: Partial<Bag> = { items, mpLoan: { id, original, index, loanId } };
  useItems.setState(next);
  account(original, borrowed);
  // 装备面板可穿脱，但不能通过解除锁定或改名把临时装备变成普通物品。
  unwatch = useItems.subscribe((live, before) => {
    if (live.items === before.items || (live as Bag).mpLoan?.id !== id) return;
    const item = live.items.find(i => i.id === loanId);
    if (!item) return;
    const normalized = { ...borrowed, equipped: item.equipped, equipSlot: item.equipSlot };
    if (JSON.stringify(item) !== JSON.stringify(normalized)) {
      useItems.setState({ items: live.items.map(i => i === item ? normalized : i) });
    }
  });
  return true;
}

export function returnLoan(id?: string) {
  const s = bag();
  const loan = s.mpLoan;
  if (id && (!loan || loan.id !== id)) return;
  unwatch?.();
  unwatch = undefined;
  const borrowed = s.items.find(isLoanItem);
  if (!loan && !borrowed && !s.recentlyDeleted?.some(isLoanItem)) return;
  const items = s.items.filter(i => !isLoanItem(i));
  const recentlyDeleted = (s.recentlyDeleted || []).filter(i => !isLoanItem(i));
  if (borrowed) markAccountedRemoval(borrowed.id);
  let restored: InventoryItem | undefined;
  if (loan?.original && !isLoanItem(loan.original)) {
    const original = loan.original;
    const existing = items.find(i => i.id === original.id);
    // 来宾单机档已还原时不得重复补发，有其他物品占号时则保留两件。
    if (!existing || existing.name !== original.name || existing.addedAt !== original.addedAt) {
      restored = { ...original, id: existing ? generateId(items) : original.id };
      if (originalImage) restored.image = originalImage;
      items.splice(loan.index, 0, restored);
    }
  }
  originalImage = undefined;
  const next: Partial<Bag> = { items, recentlyDeleted, mpLoan: undefined };
  useItems.setState(next);
  account(borrowed, restored);
}
