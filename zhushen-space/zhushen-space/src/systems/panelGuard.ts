import { useItems } from '../store/itemStore';
import { pickTargetItem } from './stateParser';
import type { CharCommand, ItemCommand, StateUpdate } from './stateParser';
import { replayedAllocation, type PanelEntry, type PanelTarget } from './panelHistory';

type Row = Record<string, unknown>;
const key = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/[\s·•・\-—_,，.。、|｜【】〔〕「」『』〈〉（）()]/g, '').toLowerCase();
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const sourceWord = /开箱|开启.{0,5}宝箱|合成|开炉|强化|工坊|工艺|进阶|镶嵌|打孔|剥离|面板|已结算|场外|交易行|频道|契约者广场|系统商店|私信|铁匠铺|产业|营收|技能树|配方树|洗点|潜能点兑换|兑换潜能点|技能升级|天赋升级|副职业进修|配方升级|回顾|先前|之前|刚才|此前|方才|刚刚|上次|回想|回忆/;
const fresh = /重新|(?<!不)再(?:次|用|吃|喝|花|买|付|卖|消耗|获得)|另(?:一|外)|额外|又(?:花|买|卖|用|喝|付|消耗|获得)|本次行动|本轮新/;
const spending = /交给|交付|出售|卖出|交易|喝下|服下|服用|吞下|使用|用掉|消耗|丢弃|分解|销毁|赠送|吃掉/;
const receiving = /买下|购买|再买|购得|捡到|拾取|获得|掉落|领取|交给你|送给你|奖励/;
const cleanStory = (s: string) => s.replace(/<(?:state|edit|upstore|think|UpdateVariable)\b[^>]*>[\s\S]*?<\/(?:state|edit|upstore|think|UpdateVariable)>/gi, '');

// 只保护已经执行的同向变动。获得药剂后在剧情中服用、卖出刚合成的剑等反向动作仍可正常结算。
export function panelGuard(events: readonly PanelEntry[] = [], input = '', story = '') {
  const items = events.flatMap(e => e.items);
  const learned = events.flatMap(e => e.facts ?? []).flatMap(f => f.target ? [f.target] : []);
  const coins = events.flatMap(e => e.coins);
  const clauses = cleanStory(story).split(/[。！？\n；]/);
  const action = (name: string, gain: boolean) => {
    const matches = gain ? receiving : spending;
    const direct = (s: string) => s.includes(name) && matches.test(s);
    if (direct(input) && (!sourceWord.test(input) || fresh.test(input))) return true;
    return clauses.some(s => direct(s) && (fresh.test(s) || (!sourceWord.test(s) && (gain
      ? /买下|购得|捡到|拾取|掉落|交给你|送给你|任务奖励|战利品/.test(s)
      : /喝下|吞下|服下|服用|吃掉|交付|转交|丢弃|销毁|卖出|赠送|出售/.test(s)))));
  };
  function learnedBefore(kind: PanelTarget['kind'], name: unknown, profession?: unknown, owner = 'B1') {
    if (typeof name !== 'string' || !name || !learned.some(t => t.kind === kind && (t.owner ?? 'B1') === owner &&
      key(t.name) === key(name) && (kind !== '配方' || key(t.profession) === key(profession)))) return false;
    const byWorkshop = kind === '配方' && events.some(event => event.source === '合成入库' &&
      event.facts?.some(f => f.target?.kind === '配方' && key(f.target.name) === key(name) && key(f.target.profession) === key(profession)));
    if (byWorkshop) {
      const practice = /(?:尝试|继续|重新|再次|再做|再来|再炼|再制|练习|研究|改良|制造|钻研|制作|调配|炼制|锻造|打造|烹饪)/;
      const newBatch = (s: string) => s.includes(name) && practice.test(s) &&
        !/回顾|回忆|刚[刚才]?|此前|之前|先前|上次|方才|已经|已在|尚未|没有|并未|并不|不再|打听|询问/.test(s);
      if (!newBatch(input) && !clauses.some(s => newBatch(s) && /又|另|再|新一|本次/.test(s))) return true;
    }
    const newPractice = (s: string) => s.includes(name) && (!sourceWord.test(s) || fresh.test(s)) &&
      /制作|研制|制成|练习|实战|钻研|研究|突破|再(?:次)?(?:学习|升级|提升|进阶|领悟)|晋升|进化|再做|再炼|调配|炼制|改良/.test(s);
    return !newPractice(input) && !clauses.some(newPractice);
  }

  function character(cmd: CharCommand) {
    const d = object(cmd.payload) ? cmd.payload : {};
    const name = d.name ?? d.recipe ?? cmd.payload;
    switch (cmd.type) {
      case 'addSkill': return learnedBefore('技能', name, undefined, cmd.charId);
      case 'addTrait': case 'addTalent': return learnedBefore('天赋', name, undefined, cmd.charId);
      case 'addRecipe': case 'bumpRecipe':
        return learnedBefore('配方', name, d.prof ?? d.subProfession ?? d.profession, cmd.charId);
      default: return false;
    }
  }
  const replay = (id: unknown) => !!id && events.some(e => e.id === id);
  const same = (values: number[], delta: number) => delta && (values.includes(delta) ||
    values.length > 1 && values.reduce((n, x) => n + x, 0) === delta);
  function currency(name: string, delta: number, reason = '') {
    if (!same(coins.filter(c => c.name === name).map(c => c.delta), delta)) return false;
    if (sourceWord.test(reason) && !fresh.test(reason)) return true;
    const independent = (s: string) => {
      if (!s || sourceWord.test(s) && !fresh.test(s)) return false;
      const amounts = [...s.replace(/(?<=\d)[,，](?=\d{3}(?!\d))/g, '').matchAll(/(\d+)\s*(乐园币|灵魂钱币|魂币)?/g)];
      if (!amounts.some(m => Number(m[1]) === Math.abs(delta) && (!m[2] || m[2] === name ||
        m[2] === '魂币' && name === '灵魂钱币'))) return false;
      return (delta < 0 ? /购买|买下|再买|再付|支付|付给|花费|门票|车费|路费|服务费|住宿费|入场费|打赏|扣除/
        : /出售|卖出|报酬|任务奖励|奖励金|战利品|收取|收款|赏金|收入/).test(s);
    };
    return !(independent(input) || clauses.some(independent) || independent(reason));
  }

  function blocked(cmd: ItemCommand) {
    const d = cmd.data ?? {};
    if (replay(d.eventId)) return true;
    if (cmd.type === 'transferCurrency' || cmd.type === 'transferSpiritStones') {
      if (d.from !== 'B1' && d.to && d.to !== 'B1') return false;
      const name = /魂|上品|极品/.test(String(d.type ?? d.grade)) ? '灵魂钱币' : '乐园币';
      return currency(name, Number(d.amount) * (d.from === 'B1' ? -1 : 1), String(d.reason ?? d.note ?? ''));
    }
    const it = d.item ?? d;
    if ((d.owner ?? d.from ?? it.owner ?? 'B1') !== 'B1') return false;
    const create = cmd.type === 'createItem';
    const rawName = (create ? it['1'] ?? it.name : it.name ?? it['1']) ?? d.itemName;
    const id = d.itemId ?? it.id ?? it['0'];
    const target = !create && pickTargetItem(useItems.getState().items, id, rawName);
    const name = key(rawName ?? id);
    const matches = items.filter(t => target ? t.id === target.id : t.id === id || (name && key(t.name) === name));
    if (!matches.length) return false;
    const last = matches.at(-1)!;
    if (create && action(last.name, true)) return false;
    if (create) return matches.some(i => i.delta > 0 || i.changed || !i.left);
    if (cmd.type === 'consumeItem' || cmd.type === 'destroyItem' || cmd.type === 'transferItem')
      return matches.some(i => i.delta < 0) && !action(last.name, false);
    if (cmd.type === 'updateItemQuantity' || cmd.type === 'updateItem') {
      const qty = Number(d.newQuantity ?? d.patch?.quantity ?? d.quantity ?? d.updates?.quantity);
      if (Number.isFinite(qty)) return matches.some(i => i.delta * (qty - last.left) > 0) && !action(last.name, qty > last.left);
      return matches.some(i => i.changed || i.delta > 0) && !clauses.some(s => s.includes(last.name) && /受损|破损|磨损|损坏|修复|耐久下降|觉醒|蜕变/.test(s));
    }
    return false;
  }

  function state(u: StateUpdate, balance: number) {
    const n = Number(u.value);
    return currency(u.key, u.op === '=' ? n - balance : u.op === '-=' ? -n : n);
  }

  function protectLearning(before: Row, next: Row, skipped: Set<string>) {
    if (!learned.length) return;
    function group(kind: PanelTarget['kind'], old: Row, now: Row, profession?: string, owner = 'B1') {
      const list = now['新增' + kind];
      if (Array.isArray(list)) now['新增' + kind] = list.filter(row => {
        if (!object(row) || !learnedBefore(kind, row.名称, profession, owner)) return true;
        skipped.add(kind + '「' + row.名称 + '」');
        return false;
      });
      const prev = old[kind], after = now[kind];
      if (!object(prev) || !object(after)) return;
      for (const [id, entry] of Object.entries(prev)) {
        const row = after[id];
        if (!object(entry) || !object(row)) continue;
        const name = entry.名称 ?? entry._名称 ?? id;
        if (!learnedBefore(kind, name, profession, owner)) continue;
        const fields = kind === '配方' ? ['基础增量', '档位'] :
          ['等级', '品级', '效果', '属性加成', '伤害', '消耗', '冷却', '总层数', '层级进度', '各层效果'];
        for (const field of fields) {
          if (!Object.hasOwn(row, field) || !Object.hasOwn(entry, field) ||
              JSON.stringify(entry[field]) === JSON.stringify(row[field])) continue;
          row[field] = entry[field];
          skipped.add(kind + '「' + name + '」');
        }
      }
    }
    group('技能', before, next);
    group('天赋', before, next);
    if (object(before.在场NPC) && object(next.在场NPC)) {
      for (const [id, old] of Object.entries(before.在场NPC)) {
        const now = next.在场NPC[id];
        if (!object(old) || !object(now)) continue;
        group('技能', old, now, undefined, id);
        group('天赋', old, now, undefined, id);
      }
    }
    if (object(before.副职业) && object(next.副职业)) {
      for (const [prof, old] of Object.entries(before.副职业)) {
        const now = next.副职业[prof];
        if (object(old) && object(now)) group('配方', old, now, prof);
      }
    }
  }

  // 交易事件本身也能触发扣款和交货。仅当类型、所有明细及总额都对应同一张收据才剔除。
  // 不完整或混入其他购买的事件依然交由交易校验处理，不拆单猜测。
  function priorTrade(event: Row, next: Row) {
    if (Object.keys(event).some(k => !['类型', '金额', '货币', '收到', '交出', '对方'].includes(k))) return;
    const { 类型: type, 金额: price, 交出: give = [], 收到: get = [] } = event;
    if (!Array.isArray(give) || !Array.isArray(get) || !give.length && !get.length) return;
    const expected = give.length ? get.length ? '交换' : '出售' : '购买';
    if (type !== expected) return;
    const money = event.货币 === '魂币' ? '灵魂钱币' : event.货币;
    if (type === '交换' ? price != null || money != null :
        typeof price !== 'number' || !Number.isSafeInteger(price) || price <= 0 || !money) return;
    const lines = [...give.map(g => [g, -1] as const), ...get.map(g => [g, 1] as const)];
    return events.find(e => {
      if (!/^(?:频道|系统商店|私信|产业购买)/.test(e.source) || e.items.length !== lines.length) return false;
      if (price && !e.coins.some(c => c.name === money && c.delta === (type === '出售' ? price : -price))) return false;
      const used = new Set<string>();
      return lines.every(([row, sign]) => {
        if (!object(row) || typeof row.编号 !== 'string' || typeof row.数量 !== 'number' ||
            !Number.isSafeInteger(row.数量) || row.数量 < 1 || Object.keys(row).length !== 2) return false;
        const ref = /^\/(新增物品|新增装备)\/(\d+)$/.exec(row.编号);
        const list = ref && next[ref[1]];
        const added = ref && Array.isArray(list) && list[Number(ref[2])];
        const match = e.items.find(i => (ref ? object(added) && key(i.name) === key(added.名称) : i.id === row.编号) &&
          i.delta === sign * Number(row.数量) && !used.has(i.id));
        if (!match || action(match.name, sign > 0)) return false;
        used.add(match.id);
        return true;
      });
    });
  }

  // 仅调整校验前的候选表。先确认稳定编号和本地余额，交易事件另由交易模块核对。
  const allocation = (turn: number, label: string, current: number, proposed: number) =>
    replayedAllocation(events, turn, label, current, proposed, story, input);

  function stripMvu(before: Row, next: Row, matchedTrades?: PanelEntry[]) {
    const skipped = new Set<string>();
    const base = before.基础属性, attrs = next.基础属性;
    const turn = object(before.杂项) && before.杂项._累计回合;
    if (object(base) && object(attrs) && typeof turn === 'number') for (const label of Object.keys(attrs)) {
      const current = base[label], value = attrs[label];
      if (typeof current === 'number' && typeof value === 'number' && allocation(turn, label, current, value)) {
        attrs[label] = current;
        skipped.add('属性分配 · ' + label);
      }
    }
    protectLearning(before, next, skipped);
    const traded = new Set<string>(), wallets = new Set<string>();
    if (Array.isArray(next.交易事件) && events.length) {
      next.交易事件 = next.交易事件.filter(sale => {
        const prior = object(sale) && priorTrade(sale, next);
        if (!prior) return true;
        matchedTrades?.push(prior);
        skipped.add(prior.source + ' · ' + prior.items.map(i => i.name).join('、'));
        return false;
      });
    }
    for (const sale of Array.isArray(next.交易事件) ? next.交易事件 : []) {
      if (!object(sale)) continue;
      if (sale.金额) wallets.add(sale.货币 === '魂币' ? '灵魂钱币' : String(sale.货币));
      for (const list of [sale.交出, sale.收到]) {
        if (Array.isArray(list)) for (const it of list) if (object(it)) traded.add(String(it.编号));
      }
    }
    for (const bucket of ['背包', '装备']) {
      const prev = before[bucket], now = next[bucket];
      if (!object(prev) || !object(now)) continue;
      for (const id of new Set(items.map(i => i.id))) {
        const old = prev[id], row = now[id];
        if (!object(row) || !object(old)) continue;
        const matches = items.filter(i => i.id === id);
        const last = matches.at(-1)!;
        if (old.名称 !== last.name || traded.has(id)) continue;
        if (old.数量 === last.left && typeof row.数量 === 'number' &&
            matches.some(i => i.delta * (Number(row.数量) - last.left) > 0) && !action(last.name, row.数量 > last.left)) {
          row.数量 = old.数量;
          skipped.add(last.name + '数量');
        }
        if (matches.some(i => i.changed || i.delta > 0)) {
          for (const k of ['评分', '效果', '词缀', '攻防', '外观', '简介', '品级']) {
            if (typeof row[k] === 'string' && typeof old[k] === 'string' && row[k] !== old[k] &&
                !clauses.some(s => s.includes(last.name) && /进化|觉醒|附魔|蜕变|淬炼|受损|破损|磨损|损坏|修复|耐久下降/.test(s))) {
              row[k] = old[k];
              skipped.add(last.name + '强化属性');
            }
          }
        }
      }
    }
    {
      const prev = before.主角, now = next.主角;
      if (object(prev) && object(now)) for (const k of ['乐园币', '灵魂钱币']) {
        if (!wallets.has(k) && typeof now[k] === 'number' && typeof prev[k] === 'number' && currency(k, now[k] - prev[k])) {
          now[k] = prev[k];
          skipped.add(k);
        }
      }
      for (const k of ['新增物品', '新增装备']) {
        const list = next[k];
        if (!Array.isArray(list)) continue;
        const indexed = [...traded].some(id => id.startsWith('/' + k + '/'));
        next[k] = list.filter((row, i) => {
          if (traded.has('/' + k + '/' + i)) return true;
          if (!object(row) || !blocked({ type: 'createItem', data: { name: row.名称 }, raw: '' })) return true;
          if (indexed) throw Error('交易引用与面板重复入库冲突，请核对新增行编号');
          skipped.add(String(row.名称));
          return false;
        });
      }
    }
    return [...skipped].map(s => '面板已结算，跳过重复更新 · ' + s);
  }
  return { blocked, state, stripMvu, character, allocation };
}
