import type { ItemGrade } from '../store/itemStore';
import type { Grade } from './settlementGrade';

export interface WorldOffer {
  id: 'local' | 'deed' | 'realm' | 'medal';
  name: string;
  reason: string;
  effect: string;
  gradeDesc: ItemGrade;
  category: '消耗品' | '饰品';
  currency: '乐园币' | '灵魂钱币' | '通关勋章';
  price: number;
  redeemed: boolean;
}

/** 仅供本版新兑换的实物回收，货架展示和本地成交共用。 */
export function exchangeReturn(paid: Pick<WorldOffer, 'price' | 'currency'>) {
  if (!paid || !Number.isSafeInteger(paid.price) || paid.price <= 0 || !Number.isSafeInteger(paid.price * 7) ||
      (paid.currency !== '乐园币' && paid.currency !== '灵魂钱币')) return null;
  return { currency: paid.currency, price: Math.max(1, Math.floor(paid.price * 7 / 10)) };
}

export interface WorldExchange {
  /** 入场实例，旧档无实例时使用结算里程碑同用的入场边界。 */
  id: string;
  home: string;
  world: string;
  turn: number;
  grade: Grade;
  slots: WorldOffer[];
  /** 随本次核账封存；旧清单和自建乐园不追认、不重新定价。 */
  realmCheck?: {
    specialty: string;
    matched: boolean;
    evidence: string;
    regularPrice: number;
    price: number;
    currency: '乐园币' | '灵魂钱币';
  };
}

const line = (s:unknown): s is string => typeof s === 'string' && !!s.trim() &&
  s.length <= 256 && !/[\p{Cc}\p{Cf}<>]/u.test(s);

export function validExchange(entry: WorldExchange | null | undefined): entry is WorldExchange {
  if (!entry || !line(entry.id) || !line(entry.world) || !line(entry.home) ||
      !Number.isSafeInteger(entry.turn) || entry.turn < 0 || !line(entry.grade) ||
      !Array.isArray(entry.slots) || !entry.slots.length || entry.slots.length > 4) return false;
  const check = entry.realmCheck;
  if (check !== undefined) {
    const slot = entry.slots.find(s => s?.id === 'realm');
    if (!check || !slot || typeof check.matched !== 'boolean' || !line(check.specialty) || !line(check.evidence) ||
      !Number.isSafeInteger(check.regularPrice) || !Number.isSafeInteger(check.price) ||
      check.price !== slot.price || check.currency !== slot.currency ||
      (check.matched ? check.price >= check.regularPrice : check.price !== check.regularPrice)) return false;
  }
  const seen = new Set<string>();
  return entry.slots.every(s => {
    if (!s || !['local','deed','realm','medal'].includes(s.id) || seen.has(s.id)) return false;
    seen.add(s.id);
    return line(s.name) && line(s.reason) && line(s.effect) && line(s.gradeDesc) &&
      typeof s.redeemed === 'boolean' && Number.isSafeInteger(s.price) && s.price > 0 &&
      (s.category === '消耗品' || s.category === '饰品') &&
      (s.id === 'medal' ? s.currency === '通关勋章' && s.price === 1 && ['S+','SS','SSS'].includes(entry.grade)
        : s.currency === '乐园币' || s.currency === '灵魂钱币');
  });
}

// 每次离场只有一份账。冲突记录不参与兑换，防止残缺或旧版快照回填另一档的库存。
export function restoredExchanges(value: unknown): WorldExchange[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>(), duplicates = new Set<string>();
  for (const entry of value) {
    if (ids.has(entry?.id)) duplicates.add(entry.id);
    ids.add(entry?.id);
  }
  return value.filter(e => validExchange(e) && !duplicates.has(e.id));
}
