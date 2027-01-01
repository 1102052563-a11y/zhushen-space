import { useCharacters, type Skill } from '../../store/characterStore';
import { ITEM_STACK_LIMIT, isStackableCat, markAccountedRemoval, stackItemGain, useItems, type InventoryItem } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import type { NpcOwnedItem } from '../../store/npcStore';
import { itemCommit, itemsToSigMap } from '../ledger/itemCore';
import { itemEffectWithBonus } from '../loadoutItemDetails';
import { entries, object, type Row } from './contextRows';
import { mvuNumericInput } from './limits';
import { slotAlias } from './rowAliases';
import { currencyOf, type Coin } from './tradeEvidence';
import { paymentDirection } from './tradePayment';
import { tradeStockId } from './stockPaths';
import { isBoundScythe, SCYTHE_LOCK } from '../molianBinding';

// 这里只做面板数据的双向字段转换。保留未投影的图片、演练规则和资源绑定。
// 不将模型文本传回旧的命令解析器，不调用会合并同名条目或检查锁的入库方法。
const itemText = {
  名称: 'name', 类型: 'category', 品级: 'gradeDesc', 效果: 'effect', 外观: 'appearance', 备注: 'notes',
  获得途径: 'acquisition', 产地: 'origin', 细分类型: 'subType', 攻防: 'combatStat', 耐久: 'durability',
  需求: 'requirement', 词缀: 'affix', 主动效果: 'activeEffect', 持续时长: 'activeDuration',
  评分: 'score', 简介: 'intro', 杀敌数: 'killCount', _锻造套装: 'equipSet',
  宝石部位: 'gemSlot', 宝石属性: 'gemAttr', 宝石套装: 'gemSet',
} satisfies Record<string, keyof InventoryItem>;
const itemNumbers = {
  数量: 'quantity', _强化等级: 'enhanceLevel', _历史最高强化等级: 'maxEnhanceLevel', _词缀结算等级: 'affixLevel',
  _觉醒阶数: 'awakenLv', _进阶次数: 'ascendLv', _镶嵌孔: 'sockets',
} satisfies Record<string, keyof InventoryItem>;
const skillText = {
  名称: 'name', 类型: 'skillType', 等级: 'level', 品级: 'rarity', 效果: 'effect', 冷却: 'cooldown', 消耗: 'cost',
  目标: 'target', 伤害: 'damage', 属性加成: 'attrBonus', 描述: 'desc', 层级进度: 'layerProgress', 总层数: 'layers',
  各层效果: 'layerEffects', 备注: 'note',
} satisfies Record<string, keyof Skill>;

const str = (v: unknown) => v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
const yes = (v: unknown) => v === true || v === 1 || v === 'true' || v === '1' || v === '是';
const same = (a: unknown, b: unknown) => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
const changed = (a: Row, b: Row, k: string) => !same(a[k], b[k]);
const rows = (v: unknown) => Array.isArray(v) ? v.map(object) : [];

function fields(old: Row, row: Row, source: NpcOwnedItem | Skill, skill: boolean) {
  const result: Row = {};
  for (const [key, field] of Object.entries(skill ? skillText : itemText))
    if (changed(old, row, key)) result[field] = str(row[key]);
  if (changed(old, row, '标签')) result.tags = Array.isArray(row.标签) ? row.标签.map(str) : row.标签 ? [str(row.标签)] : [];
  if (changed(old, row, '_加入时间')) result.addedAt = mvuNumericInput(row._加入时间) ?? source.addedAt;
  if (changed(old, row, '_数值')) result.numeric = row._数值 ? object(row._数值) : undefined;
  if (changed(old, row, '数值')) {
    const prev = object(old.数值), next = object(row.数值);
    const numeric = { ...('numeric' in result ? object(result.numeric) : source.numeric) };
    for (const key of Object.keys(prev)) if (!Object.hasOwn(next, key)) delete numeric[key];
    result.numeric = { ...numeric, ...next, ...(skill && { kind: 'skill' }) };
  }
  return result;
}

type Asset = NpcOwnedItem | Skill;
type Sheet = { row: Row; table: string };

// 主角分背包和装备，人物把两者放在一个背包。已存在的对象只改动有变化的字段，
// 包括原本未出现在变量表里的存档内容。新增数组的每一项都单独分配编号。
function mapRows<T extends Asset>(prefix: string, list: T[], before: Row, after: Row, tables: string[],
  apply: (old: Row, row: Row, source?: T) => T | undefined, reserved: { id: string }[] = [],
  expand?: (item: T, allocate: () => string) => T[]) {
  const original = new Map<string, Row>(), current = new Map<string, Sheet>();
  const additions: Sheet[] = [];
  for (const table of tables) {
    if (same(before[table], after[table])) continue;
    for (const [key, row] of entries(before[table])) original.set(key, row);
    for (const [key, row] of entries(after[table])) current.set(key, { row, table });
    for (const row of rows(after[table])) additions.push({ row, table });
  }
  if (!original.size && !current.size && !additions.length) return list;
  const ids = new Set([...list, ...reserved].map(it => it.id));
  let serial = 0;
  for (const id of ids) {
    if (typeof id !== 'string' || !id.startsWith(prefix)) continue;
    const n = Number(id.slice(prefix.length));
    if (Number.isSafeInteger(n) && n < 1e15) serial = Math.max(serial, n);
  }
  const result: T[] = [];
  for (const source of list) {
    const key = source.id;
    const prev = original.get(key), next = current.get(key);
    if (!next && prev) continue;
    current.delete(key);
    if (!next || same(prev, next.row)) { result.push(source); continue; }
    const updated = apply(prev ?? {}, next.row, source);
    if (updated) result.push(updated);
  }
  function allocate() {
    let id: string;
    do { id = prefix + String(++serial).padStart(2, '0'); } while (ids.has(id));
    ids.add(id);
    return id;
  }
  function add({ row, table }: Sheet, key = '') {
    if (!Object.keys(row).length) return;
    let id = str(row._编号 ?? row.编号 ?? (key.startsWith(prefix) ? key : ''));
    if (!id || ids.has(id) || ['constructor', 'prototype', '__proto__'].includes(id)) {
      id = allocate();
    }
    ids.add(id);
    const fallback = table.includes('装备') ? { 类型: '其他物品' } : {};
    const item = apply({}, { 名称: key || id, ...fallback, ...row });
    if (item) {
      item.id = id;
      result.push(item);
    }
  }
  for (const [key, entry] of current) if (!same(original.get(key), entry.row)) add(entry, key);
  for (const entry of additions) add(entry);
  // 原始新增行先分配编号，再为溢出组取号。这样拆组不改变后续新增行的编号和交易索引。
  return expand ? result.flatMap(it => expand(it, allocate)) : result;
}

export function nativeSkills(id: string, list: Skill[], before: Row, after: Row): Skill[] {
  return mapRows('S_' + id + '_', list, before, after, ['技能', '新增技能'], (old, row, source) => {
    if (yes(row.遗忘) || yes(row.移除)) return;
    const skill = source ?? { id: '', name: '', level: 'Lv.1', desc: '', effect: '', addedAt: Date.now() };
    return { ...skill, ...fields(old, row, skill, true) };
  });
}

export function nativeInventory(id: string, list: NpcOwnedItem[], before: Row, after: Row): NpcOwnedItem[] {
  const equipped = new Set<NpcOwnedItem>();
  const split = new Set<NpcOwnedItem>();
  const bag = useItems.getState();
  const next = mapRows('I_' + id + '_', list, before, after, ['背包', '物品', '装备', '新增物品', '新增装备'], (old, row, source) => {
    const base = source ?? { id: '', name: '', category: '凡物', gradeDesc: '', effect: '', quantity: 1, equipped: false,
      tags: [], addedAt: Date.now() };
    const patch = fields(old, row, base, false);
    // 真名标记只读，模型改写其它字段时仍保留该件装备与其名称。
    if ((source as InventoryItem | undefined)?.forgeName?.locked) delete patch.name;
    for (const [key, name] of Object.entries(itemNumbers)) {
      if (changed(old, row, key)) patch[name] = mvuNumericInput(row[key]) ?? (name === 'quantity' ? base.quantity : undefined);
    }
    if (patch.quantity === 0 || yes(row.移除)) return;
    if (changed(old, row, '槽位')) {
      patch.equipSlot = str(slotAlias(row.槽位)) || undefined;
      patch.equipped = !!patch.equipSlot;
    }
    if (changed(old, row, '已装备')) patch.equipped = yes(row.已装备);
    if (changed(old, row, '已锁定')) patch.locked = yes(row.已锁定);
    if (changed(old, row, '条件加成')) patch.condBonus = yes(row.条件加成);
    if (changed(old, row, '_已收纳')) patch.archived = yes(row._已收纳);
    if (changed(old, row, '_嵌入宝石')) patch.gems = rows(row._嵌入宝石);
    if (changed(old, row, '_工艺')) patch.craft = row._工艺 ? object(row._工艺) : undefined;
    const item = { ...base, ...patch };
    if (item.equipped && item.equipSlot && patch.equipped) equipped.add(item);
    if (changed(old, row, '属性加成')) item.effect = itemEffectWithBonus(item.effect, row.属性加成, item.affix, item.combatStat);
    // 原生新增行相互独立。明确为普通物品时才拆分本轮入库，未分类的自由数据及未变动的旧库存照旧保留。
    if (id === 'B1' && (source || row.类型) && item.quantity > ITEM_STACK_LIMIT && item.quantity > (source?.quantity ?? 0) &&
        isStackableCat(item.category) && !item.equipped && !isBoundScythe(item as InventoryItem)) split.add(item);
    return item;
  }, id === 'B1' ? [...bag.recentlyDeleted, ...bag.personalVault, ...(bag.panelEvents ?? []).flatMap(e => e.items)] : [],
  (it, allocate) => split.has(it) ? stackItemGain([], it as InventoryItem, allocate) : [it]);
  if (next === list) return list;
  // 原生模式直接写整张背包，整行删除也须保留传承实物。常规耐久和换装照常结算。
  if (id === 'B1') for (const old of list) {
    const bound = old as InventoryItem;
    if (!isBoundScythe(bound)) continue;
    const item = next.find(v => v.id === old.id);
    if (!item) next.push(old);
    else if (item !== old) Object.assign(item, {
      name: bound.name, category: bound.category, quantity: 1, locked: true,
      archived: bound.archived, molianBinding: bound.molianBinding,
      tags: Array.from(new Set([...(bound.tags ?? []), ...(item.tags ?? [])])),
    });
  }
  // 旧槽位被明确换装时卸回背包，不能让旧装备仍然提供加成。明确指定的新装备全部保留。
  const slots = new Set([...equipped].map(item => item.equipSlot));
  const remaining = new Set(next.map(it => it.id));
  for (const old of list) if (!remaining.has(old.id)) markAccountedRemoval(old.id);
  return next.map(it => it.equipped && slots.has(it.equipSlot) && !equipped.has(it)
    ? { ...it, equipped: false, equipSlot: undefined } : it);
}

// 交易事件可能没有任何钱包或背包指令。先在独立副本上算出同样的收支和交割，再核对玩家的行动。
export function previewTradeAssets(before: Row, after: Row, paths: readonly string[]) {
  if (!rows(after.交易事件).length) return after;
  const snapshot = { ...after };
  trades(before, snapshot, paths, (coin, amount) => {
    const group = coin === '当地货币' ? '世界' : '主角';
    const data = object(snapshot[group]);
    snapshot[group] = { ...data, [coin]: (mvuNumericInput(data[coin]) ?? 0) + amount };
  });
  return snapshot;
}

// 交易中仅声明名称时仍可定位唯一库存；给出了品级、效果等属性时不能沿用同名异物的行。
const identity = ['名称', '类型', '细分类型', '品级', '效果', '主动效果', '持续时长', '属性加成', '词缀', '数值', '攻防', '需求',
  '耐久', '宝石属性', '宝石部位', '宝石套装', '评分'];
function matchesGoods(item: Row, goods: Row) {
  return identity.every(k => goods[k] == null || goods[k] === '' || same(goods[k], item[k]));
}

function trades(before: Row, after: Row, paths: readonly string[], recordCash: (coin: Coin, amount: number) => void) {
  const events = rows(after.交易事件);
  if (!events.length) return;
  const explicit = (path: string) => paths.some(p => p === path || path.startsWith(p + '/'));
  const cash = new Map<Coin, number>();
  const stock = new Map<string, { item: Row; change: number }>();
  const incoming: Row[] = [];
  type Delivery = { item: Row; change: number; peer: string };
  const people = new Map<string, Map<string, Delivery>>();
  const local = str(object(after.世界).当地货币名) || '当地货币';
  const owned = [...entries(before.背包), ...entries(before.装备)];
  const actors = [...entries(after.在场NPC), ...entries(after.宠物)];
  const added = ['物品', '装备'].flatMap(key => rows(after['新增' + key]).map((it, i) => [key + '/' + i, it] as const));

  for (const event of events) {
    const type = str(event.类型), other = str(event.对方);
    const coin = currencyOf(str(event.货币), local);
    const direction = paymentDirection(type);
    const sign = type === '出售' || direction === '非实物收入' ? 1 : type === '购买' || direction === '服务支出' ? -1 : 0;
    if (coin && sign) cash.set(coin, (cash.get(coin) ?? 0) + sign * (mvuNumericInput(event.金额) ?? 0));
    for (const side of ['交出', '收到']) for (const goods of rows(event[side])) {
      const key = tradeStockId(before, str(goods.编号 ?? goods.名称));
      const ref = key.replace(/^\/(?:新增)?/, '');
      // 存量原编号优先于名称。新增索引只对应自己的队列，禁止把同名第一组当作交割目标。
      let found = owned.find(([id]) => id === key);
      let fresh = found ? undefined : added.find(([id]) => id === ref);
      if (found || fresh) {
        if (!matchesGoods(found?.[1] ?? fresh![1], goods)) throw Error('交易物品属性与对应编号不符');
      } else {
        const existing = owned.filter(([, it]) => it.名称 === key && matchesGoods(it, goods));
        const recent = added.filter(([, it]) => (it.名称 === key || it.编号 === key || it._编号 === key) && matchesGoods(it, goods));
        if (existing.length + recent.length > 1) throw Error('同名物品有多组，请按原编号交易');
        if (/^(?:I_(?:B1|[CG]\d+)_\d+|\/(?:stat_data\/)?(?:新增)?(?:物品|装备|背包)\/)/.test(key))
          throw Error('交易物品编号或新增索引不存在');
        found = existing[0];
        fresh = recent[0];
        if (!found && !fresh && side === '交出' && owned.some(([, it]) => it.名称 === key))
          throw Error('交易物品属性与库存不符');
      }
      if (side === '交出' && !fresh && isBoundScythe(useItems.getState().items.find(v => v.id === (found?.[0] ?? key)))) {
        throw Error(SCYTHE_LOCK);
      }
      const item = fresh?.[1] ?? found?.[1] ?? goods;
      const name = str(item.名称);
      const units = goods.数量 === undefined ? 1 : mvuNumericInput(goods.数量);
      if (units === undefined || !Number.isSafeInteger(units) || units < 1) throw Error('交易数量须为正整数');
      const change = (side === '交出' ? -1 : 1) * units;
      // 新增物品的数量即最终数量。已有物品收到多笔交易时合计，明确写过数量则直接采用该值。
      if (found) {
        const id = found[0];
        stock.set(id, { item, change: (stock.get(id)?.change ?? 0) + change });
      } else if (!fresh && name && change > 0) {
        incoming.push({ ...item, _编号: undefined, 编号: undefined, 已装备: false, 槽位: '', 数量: change });
      }
      const peer = str(goods.对方物品编号);
      if (peer && (!other || !name || type !== '赠送' && type !== '转移')) throw Error('对方物品编号缺少交接对象');
      if (name && other && (type === '赠送' || type === '转移')) {
        const targets = actors.filter(([id, actor]) => id === other || actor.姓名 === other);
        if (targets.length > 1) throw Error('同名交接对象请填写人物原编号');
        const recipient = targets[0]?.[0] ?? other;
        const bag = people.get(recipient) ?? new Map<string, Delivery>();
        const target = JSON.stringify([peer, name, item.类型, item.品级, item.效果]);
        bag.set(target, { item, peer, change: (bag.get(target)?.change ?? 0) - change });
        people.set(recipient, bag);
      }
    }
  }

  function move(prev: Row, next: Row, path: string, id: string, item: Row, change: number) {
    if (!change) return;
    const table = Object.hasOwn(object(prev.装备), id) ? '装备' : '背包';
    const old = object(object(prev[table])[id]), row = object(object(next[table])[id]);
    if (Object.keys(old).length) {
      const left = (mvuNumericInput(old.数量) ?? 0) + change;
      if (!Number.isSafeInteger(left) || left < 0) throw Error('交易原编号库存不足或数量越界，不能跨组扣除');
      if (!Object.keys(row).length || changed(old, row, '数量') || explicit(path + '/' + table + '/' + id + '/数量')) return;
      next[table] = { ...object(next[table]), [id]: { ...row, 数量: left } };
    } else if (change > 0 && !['新增物品', '新增装备'].some(key => rows(next[key]).some(it => it.名称 === item.名称))) {
      const received = { ...item, _编号: undefined, 编号: undefined, 已装备: false, 槽位: '', 数量: change };
      next.新增物品 = [...rows(next.新增物品), received];
    }
  }
  for (const [id, { item, change }] of stock) move(before, after, '', id, item, change);
  if (incoming.length) after.新增物品 = [...rows(after.新增物品), ...incoming];
  // 人物侧交接也合入同一份候选变量，随后由人物映射一次写入。
  for (const [target, bag] of people) {
    let matched = false;
    for (const group of ['在场NPC', '宠物']) {
      const partner = entries(after[group]).find(([id]) => id === target);
      if (!partner) continue;
      matched = true;
      const [owner, next] = partner, prev = object(object(before[group])[owner]);
      const actor = { ...next };
      // 明填原编号与按属性唯一匹配的两笔可能指向同一行。先合计，再与显式库存核对一次。
      const resolved = new Map<string, { item: Row; change: number }>();
      for (const { item, change, peer } of bag.values()) {
        const name = str(item.名称);
        const same = entries(prev.背包).filter(([, row]) => row.名称 === name);
        const candidates = same.filter(([id, row]) => (!peer || id === peer && peer.startsWith('I_' + owner + '_') &&
          row._编号 === peer) && ['类型','品级','效果'].every(k => !row[k] || !item[k] || row[k] === item[k]));
        if ((peer || same.length) && candidates.length !== 1)
          throw Error('对方同名物品无法唯一确认，请核对对方物品编号和属性');
        const id = candidates[0]?.[0] ?? name;
        if (change < 0 && (!candidates.length || Number(candidates[0][1].数量) < -change))
          throw Error('交接对象的指定物品库存不足');
        if (!same.length && [...bag.values()].some(other => other.item !== item && other.item.名称 === name))
          throw Error('同名不同属性的交接物品不能合并');
        const earlier = resolved.get(id);
        if (earlier && earlier.change * change < 0) throw Error('同一组物品不能同时转入和转出');
        resolved.set(id, { item, change: (earlier?.change ?? 0) + change });
      }
      for (const [id, { item, change }] of resolved) move(prev, actor, '/' + group + '/' + owner, id, item, change);
      after[group] = { ...object(after[group]), [owner]: actor };
      break;
    }
    if (!matched && (/^[CG]\d+$/.test(target) || [...bag.values()].some(d => d.peer))) throw Error('无法确认人物和对方物品编号');
  }
  // 明细全部定位后再记账，避免同名目标有歧义时先发放货款。
  for (const [coin, amount] of cash) {
    const group = coin === '当地货币' ? '世界' : '主角';
    if (!amount || explicit('/' + group + '/' + coin) || changed(object(before[group]), object(after[group]), coin)) continue;
    recordCash(coin, amount);
  }
}

// 数量账本记录实际写入的差额，不参与审核。
function commitInventory(previous: InventoryItem[], items: InventoryItem[]) {
  const from = itemsToSigMap(previous), to = itemsToSigMap(items);
  const changes: Parameters<typeof itemCommit>[0] = [];
  for (const sig of new Set([...Object.keys(from), ...Object.keys(to)])) {
    const delta = (to[sig] ?? 0) - (from[sig] ?? 0);
    if (delta) changes.push({ op: delta > 0 ? 'create' : 'consume', payload: { sig, delta: Math.abs(delta) } });
  }
  if (changes.length) itemCommit(changes, { source: 'mvu-native' });
  useItems.setState({ items });
}

export function applyNativeAssets(before: Row, after: Row, paths: readonly string[] = []): void {
  const cash = new Map<Coin, number>();
  trades(before, after, paths, (coin, amount) => cash.set(coin, amount));
  const bag = useItems.getState();
  const items = nativeInventory('B1', bag.items, before, after) as InventoryItem[];
  for(const kept of bag.items) if((kept.seal||kept.sealHold)&&items!==bag.items){
    const match=items.filter(it=>it.id===kept.id);
    if(match.length!==1 || JSON.stringify(match[0])!==JSON.stringify(kept))throw Error('封印工坊专管的实物不可由剧情更改');
  }
  for (const [coin, amount] of cash) {
    if (coin === '当地货币') useMisc.setState(s => ({ localCurrency: s.localCurrency + amount }));
    else bag.setCurrency({ [coin]: useItems.getState().currency[coin] + amount });
  }
  if (items !== bag.items) {
    // 回收站和普通模式共享编号序列，避免下一楼把刚用尽的物品编号发给新品。已转交的物品不进回收站。
    const owned = new Set(items.map(it => it.id));
    const given = new Set(rows(after.交易事件).flatMap(e => rows(e.交出).map(r => r.编号)));
    const consumed = bag.items.filter(it => !owned.has(it.id) && !given.has(it.id) && !given.has(it.name));
    if (consumed.length) bag.binItems(consumed, { kind: 'used', reason: '原生 MVU 移除' });
    commitInventory(bag.items, items);
  }

  const { characters } = useCharacters.getState();
  const hero = characters.B1 ?? { id: 'B1', skills: [], traits: [] };
  const skills = nativeSkills('B1', hero.skills, before, after);
  if (skills !== hero.skills) useCharacters.setState({ characters: { ...characters, B1: { ...hero, skills } } });
}
