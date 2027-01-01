import { canStackItems, isStackableCat, useItems } from '../store/itemStore';
import { pickTargetItem } from './stateParser';
import type { CharCommand, ItemCommand, StateUpdate } from './stateParser';
import { replayedAllocation, type PanelEntry, type PanelTarget } from './panelHistory';
import { practicedRecipe } from './recipePractice';
import { mvuNumericInput } from './mvu/limits';

type Row = Record<string, unknown>;
const key = (s: unknown) => String(s ?? '').normalize('NFKC').replace(/[\s·•・\-—_,，.。、|｜【】〔〕「」『』〈〉（）()]/g, '').toLowerCase();
const object = (v: unknown): v is Row => !!v && typeof v === 'object' && !Array.isArray(v);
const sourceWord = /开箱|开启.{0,5}宝箱|合成|开炉|强化|工坊|工艺|进阶|镶嵌|打孔|剥离|面板|已结算|场外|交易行|频道|契约者广场|系统商店|私信|铁匠铺|产业|营收|技能树|配方树|洗点|潜能点兑换|兑换潜能点|技能熔铸|融合|熔铸|吞噬升华|技能升级|天赋升级|副职业进修|配方升级|回顾|先前|之前|刚才|此前|方才|刚刚|上次|回想|回忆/;
const fresh = /重新|(?<!不)再(?:次|用|吃|喝|花|买|付|卖|消耗|获得)|另(?:一|外)|额外|又(?:花|买|卖|用|喝|付|消耗|获得)|本次行动|本轮新/;
const selling = /出售|售出|售给|卖出|卖掉|卖给|卖了|再卖|继续卖/;
const giving = /赠送|赠予|赠与|赠给|转赠|送给|送出|交给|交付|交还|归还|转交|转移|移交|递给|再送/;
const spending = /交易|喝下|服下|服用|吞下|使用|用掉|消耗|丢弃|分解|销毁|吃掉|(?:再|又|继续)[喝用吃服]/;
const assetIds = (s: string): string[] => s.match(/(?<![\w-])I_B1_\d+(?![\w-])/g) ?? [];
const deniedItem = /不再|并未|尚未|没有|未能|取消|拒绝|打算|准备|计划|询问|能否|是否|(?:未|没|别|不)(?:要|会|能|再|再次|继续){0,3}(?:喝|吃|用|服|使|消耗|卖|出售|转移|交给|转交|赠|送)/;
const receiving = /买下|购买|再买|购得|捡到|拾取|获得|掉落|领取|交给你|送给你|奖励/;
// 收据只存原编号。回放时对照原组的实际属性，不把同名异品级或异效果的新获物当作回执。
function matchesGain(id: string, row: Row, before?: Row) {
  const held = useItems.getState().items.find(it => it.id === id);
  const old = object(before?.背包) && before.背包[id] || object(before?.装备) && before.装备[id];
  const prior = object(old) ? old : {};
  const fits = (a: unknown, b: unknown) => !a || !b || String(a).trim() === String(b).trim();
  return fits(row.品级 ?? row['3'] ?? row.gradeDesc ?? row.grade ?? row.quality, prior.品级 ?? held?.gradeDesc)
    && fits(row.效果 ?? row['4'] ?? row.effect, prior.效果 ?? held?.effect)
    && fits(row.类型 ?? row['2'] ?? row.category, prior.类型 ?? held?.category)
    && fits(row.细分类型 ?? row.subType, prior.细分类型 ?? held?.subType);
}
const cleanStory = (s: string) => s.replace(/<(?:state|edit|upstore|think|UpdateVariable)\b[^>]*>[\s\S]*?<\/(?:state|edit|upstore|think|UpdateVariable)>/gi, '');
const past = /回顾|回忆|回想|复述|此前|之前|先前|上次|上回|方才|刚才|刚刚|已结算/;
const again = /又|另|再|新一|本次|本轮|重新|继续/;
const noFee = /(?:无需|不用|不必|免于|没有|并未|尚未|不|未|拒绝)(?:需要|用)?(?:再(?:次)?|另行|额外|继续)?(?:支付|缴纳|付|花费|扣除|扣款|收费)|免费|免单/;

// “回顾上次入库，支付100，随后又调制一瓶”中的100仍属上次。新动作只能引用自己的金额。
function currentActions(text: string) {
  return text.replace(/(?<=\d)[,，](?=\d{3}(?!\d))/g, '').split(/[。！？\n；;]/).flatMap(sentence => {
    let history = false;
    return sentence.split(/[，,]|(?:但|随后|接着|然后|转而)(?=又|再|我|你|重新)/).filter(part => {
      if (past.test(part)) history = true;
      else if (again.test(part)) history = false;
      // “系统商店已购买两件，支付40，已结算”中的金额也属于前面的面板收据。
      else if (sourceWord.test(part) && (/已结算/.test(sentence) ||
        /已(?:经)?(?:购买|买下|卖出|出售|售出|支付|入库|合成|制作|发放|到账)/.test(part))) history = true;
      return part && !history;
    });
  });
}

// 模型可能把几次强化合写为一笔。只核对按时间连续的强化扣款，其他业务不参与凑数。
// 费用均为正整数，左右边界各经过一遍即可。不先相加，避免超过安全整数。
function enhancementSubtotal(costs: readonly number[], amount: number) {
  if (costs.length < 2 || !Number.isSafeInteger(amount) || amount <= 0) return false;
  let start = 0, sum = 0;
  for (let end = 0; end < costs.length; end++) {
    const cost = costs[end];
    if (!Number.isSafeInteger(cost) || cost <= 0 || cost > amount) {
      start = end + 1;
      sum = 0;
      continue;
    }
    while (sum > amount - cost) sum -= costs[start++];
    sum += cost;
    if (sum === amount && end > start) return true;
  }
  return false;
}

// 只保护已经执行的同向变动。获得药剂后在剧情中服用、卖出刚合成的剑等反向动作仍可正常结算。
export function panelGuard(events: readonly PanelEntry[] = [], input = '', story = '') {
  const items = events.flatMap(e => e.items);
  const learned = events.flatMap(e => e.facts ?? []).flatMap(f => f.target ? [f.target] : []);
  const coins = events.flatMap(e => e.coins);
  const enhancementCosts = events.filter(e => e.source === '装备强化')
    .map(e => -(e.coins.find(c => c.name === '乐园币')?.delta ?? 0));
  const prose = cleanStory(story);
  const clauses = prose.split(/[。！？\n；]/);
  const orders = currentActions(input), actions = currentActions(prose);
  // 一炉的产物、扣料和熟练度共用同一份“再次制作”证据，不靠“获得”“使用”猜两次。
  // 回顾旧批次、交付成品或仅喝药都不是开新炉。配方名本身也可能包含“制作”。
  const workshop = events.filter(e => e.source === '合成入库');
  const repeated = workshop.filter(e => {
    const names = new Set(e.items.filter(i => i.delta > 0).map(i => i.name));
    for (const fact of e.facts ?? []) if (fact.target?.kind === '配方') names.add(fact.target.name);
    return [...names].some(name => {
      const making = (s: string) => {
        if (!name || !s.includes(name)) return false;
        const action = s.replaceAll(name, '◆');
        return /制作|制造|制成|制出|合成|调配|调制|炼制|炼成|锻造|打造|烹饪|再做|再炼|再制|重做|做好|做了/.test(action)
          && !/回顾|回忆|刚[刚才]?|此前|之前|先前|上次|方才|已经|已在|尚未|没有|并未|并不|不再|打听|询问|(?:制作|制造|合成|制成|炼制|调配|打造)的[「【]?◆/.test(action)
          && practicedRecipe(s, name, '');
      };
      if (actions.some(s => again.test(s) && making(s))) return true;
      return orders.some(making) && !actions.some(s => s.includes(name) &&
        /(?:不再|没有|并未|尚未|拒绝)(?:再次)?(?:做|制|合成|调制|调配|炼制|打造)/.test(s));
    });
  });
  // 只认开箱收据中的原箱，不拿同批产物或别的消耗品作为开箱依据。
  const opened = new Map(events.filter(e => e.source === '开箱入库')
    .flatMap(e => e.items.filter(i => i.delta < 0)).map(i => [i.id, i]));
  const spent = new Map(events.filter(e => /^(背包使用|系统商店出售|系统商店买卖|私信成交|频道出售|频道换物|合成入库|锻造研习|炼金研习|宝石研习|宝石合成|宝石镶嵌)$/.test(e.source))
    .flatMap(e => e.items.filter(i => i.delta < 0)).map(i => [i.id, i]));
  const remaining = [...opened.values()].filter(i => i.left > 0);
  function openAgain(id: string, name: string) {
    const chest = opened.get(id);
    if (!chest || chest.left <= 0 || chest.name !== name || !name) return false;
    const target = (s: string) => {
      const ids = s.match(/I_B1_\d+/g);
      if (ids) return ids.includes(id);
      if (s.includes(name)) return remaining.filter(i => i.name === name).length === 1;
      return remaining.length === 1 && remaining[0].id === id &&
        /开(?:启)?(?:了)?(?:剩下的?|剩余的?|其中的?)?[零一二三四五六七八九十两\d]*[只个件]?(?:宝箱|箱子)/.test(s);
    };
    const denied = /没有|并未|尚未|未能|无法|拒绝|停止|取消|(?:不|别|未|没)(?:要|能|会|再|再次|继续|暂时|打算){0,3}(?:打|拆)?开/;
    const refused = (s: string) => target(s) && s.includes('开') && denied.test(s.replaceAll(name, '◆'));
    if (orders.some(refused) || actions.some(refused)) return false;
    const confirmed = (s: string) => {
      if (!target(s)) return false;
      const act = s.replaceAll(name, '◆');
      return /(?:打开|开启|拆开|开封|(?:再|又|继续|^|只|我|你)开)(?!了?的|出|始)/.test(act) &&
        !denied.test(act) && !/回执|面板|场外|查看|核对|询问|能否|是否|已经|已开|计划|打算/.test(act);
    };
    return orders.some(confirmed) || actions.some(s => again.test(s) && confirmed(s));
  }
  const action = (name: string, gain: boolean, id?: string, kind?: '出售' | '交付') => {
    if (!kind && !gain && id && openAgain(id, name)) return true;
    if (!kind && repeated.some(e => e.items.some(i => (id ? i.id === id : key(i.name) === key(name)) &&
        (gain ? i.delta > 0 : i.delta < 0)))) return true;
    const matches = (s: string) => kind === '出售' ? selling.test(s) : kind === '交付' ? giving.test(s) :
      gain ? receiving.test(s) : spending.test(s) || selling.test(s) || giving.test(s);
    // 玩家点名某一组时，正文省掉编号也不能让相邻同名组一起变成新动作。
    const selected = id ? orders.flatMap(s => matches(s) && !deniedItem.test(s) ? assetIds(s) : []) : [];
    const target = (s: string) => {
      if (!id) return s.includes(name);
      const ids = assetIds(s);
      if (ids.length) return ids.includes(id);
      return s.includes(name) && (!selected.length || selected.includes(id));
    };
    const direct = (s: string) => target(s) && matches(s.replaceAll(name, '◆'));
    if ([...orders, ...actions].some(s => direct(s) && deniedItem.test(s))) return false;
    if (orders.some(s => direct(s) && (!sourceWord.test(s) || fresh.test(s)))) return true;
    return actions.some(s => direct(s) && (fresh.test(s) || !sourceWord.test(s) && (
      again.test(s) || !past.test(input) && (gain
        ? /买下|购得|捡到|拾取|掉落|交给你|送给你|任务奖励|战利品/.test(s)
        : /喝下|吞下|服下|服用|吃掉|丢弃|销毁/.test(s) || giving.test(s) || selling.test(s)))));
  };
  function learnedBefore(kind: PanelTarget['kind'], name: unknown, profession?: unknown, owner = 'B1') {
    if (typeof name !== 'string' || !name || !learned.some(t => t.kind === kind && (t.owner ?? 'B1') === owner &&
      key(t.name) === key(name) && (kind !== '配方' || key(t.profession) === key(profession)))) return false;
    if (kind === '配方') {
      const batches = workshop.filter(e => e.facts?.some(f => f.target?.kind === '配方' &&
        (f.target.owner ?? 'B1') === owner && key(f.target.name) === key(name) && key(f.target.profession) === key(profession)));
      if (batches.some(e => repeated.includes(e))) return false;
      const practice = (s: string) => (!sourceWord.test(s) || fresh.test(s)) &&
        (!batches.length || /练习|钻研|研究|改良/.test(s.replaceAll(name, ''))) &&
        practicedRecipe(s, name, String(profession ?? ''));
      return !practice(input) && !clauses.some(practice);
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
    if (!same(coins.filter(c => c.name === name).map(c => c.delta), delta) &&
        !(name === '乐园币' && enhancementSubtotal(enhancementCosts, -delta))) return false;
    const independent = (s: string) => {
      if (!s || delta < 0 && noFee.test(s)) return false;
      if (sourceWord.test(s) && !fresh.test(s) && !/又(?:在|到|去|回到)?工坊|又(?:支付|调制|调配|制作|合成)/.test(s)) return false;
      const amounts = [...s.matchAll(/(?<![\w-])(\d+)\s*(乐园币|灵魂钱币|魂币)?/g)];
      if (!amounts.some(m => {
        if (Number(m[1]) !== Math.abs(delta)) return false;
        if (m[2]) return m[2] === name || m[2] === '魂币' && name === '灵魂钱币';
        // 支付未标币种时金额必须紧跟付款动作或费用名称，不能拿“调制100瓶”里的数量当费用。
        return delta > 0 || /(?:支付|付|付费|付款|缴纳|花费|门票|车费|路费|服务费|住宿费|入场费|打赏|扣除)(?:了)?\s*$/.test(s.slice(0, m.index));
      })) return false;
      return (delta < 0 ? /购买|买下|再买|再付|支付|付给|付费|付款|缴纳|花费|门票|车费|路费|服务费|住宿费|入场费|打赏|扣除/
        : /出售|卖出|报酬|任务奖励|奖励金|战利品|收取|收款|赏金|收入/).test(s);
    };
    if (actions.some(independent)) return false;
    if (delta < 0 && actions.some(s => noFee.test(s))) return true;
    if (sourceWord.test(reason) && !fresh.test(reason)) return true;
    return !(orders.some(independent) || currentActions(reason).some(independent));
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
    // 原编号已用尽时，名称回退会命中另一组同名库存。
    if (!create && id && items.filter(i => i.id === id).at(-1)?.left === 0 &&
        !useItems.getState().items.some(i => i.id === id)) return true;
    const target = !create && pickTargetItem(useItems.getState().items, id, rawName);
    const name = key(rawName ?? id);
    const matches = items.filter(t => create ? (name ? key(t.name) === name : t.id === id) && matchesGain(t.id, it)
      : target ? t.id === target.id : t.id === id || (name && key(t.name) === name));
    if (!matches.length) return false;
    const last = matches.at(-1)!;
    if (create && action(last.name, true)) return false;
    if (create) return matches.some(i => i.delta > 0 || i.changed || !i.left);
    if (cmd.type === 'consumeItem' || cmd.type === 'destroyItem' || cmd.type === 'transferItem')
      return matches.some(i => i.delta < 0) && !action(last.name, false, last.id);
    if (cmd.type === 'updateItemQuantity' || cmd.type === 'updateItem') {
      const qty = Number(d.newQuantity ?? d.patch?.quantity ?? d.quantity ?? d.updates?.quantity);
      if (Number.isFinite(qty)) return matches.some(i => i.delta * (qty - last.left) > 0) && !action(last.name, qty > last.left, last.id);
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
          ['等级', '品级', '效果', '属性加成', '伤害', '目标', '消耗', '冷却', '总层数', '层级进度', '各层效果'];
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
  function priorTrade(event: Row, before: Row, next: Row) {
    if (Object.keys(event).some(k => !['类型', '金额', '货币', '收到', '交出', '对方'].includes(k))) return;
    const { 类型: type, 金额: price, 交出: give = [], 收到: get = [] } = event;
    if (!Array.isArray(give) || !Array.isArray(get) || !give.length && !get.length) return;
    const gift = type === '转移' || type === '赠送';
    const expected = give.length ? get.length ? '交换' : '出售' : '购买';
    if (gift ? !event.对方 || !!give.length === !!get.length : type !== expected) return;
    const money = event.货币 === '魂币' ? '灵魂钱币' : event.货币;
    if (gift || type === '交换' ? price != null || money != null :
        typeof price !== 'number' || !Number.isSafeInteger(price) || price <= 0 || !money) return;
    const local = object(before.世界) && before.世界.当地货币名;
    const localTrade = typeof local === 'string' && !!local && (money === local || money === '当地货币' || money === '本地货币');
    const lines = [...give.map(g => [g, -1] as const), ...get.map(g => [g, 1] as const)];
    return events.find(e => {
      if (!/^(?:频道|系统商店|私信|产业购买)/.test(e.source) || !e.items.length) return false;
      if (e.dmPartner) {
        const actor = object(before.在场NPC) ? before.在场NPC : {};
        const owners = Object.keys(actor).filter(k => object(actor[k]) && actor[k].姓名 === event.对方);
        if (event.对方 && event.对方 !== e.dmPartner && (owners.length !== 1 || owners[0] !== e.dmPartner)) return false;
      }
      if (gift && (!e.dmPartner || e.coins.length)) return false;
      if (price && !e.coins.some(c => c.name === money && c.delta === (type === '出售' ? price : -price))) {
        if (!localTrade || e.source !== '系统商店' + type || !e.facts?.some(f =>
          f.text === local + (type === '出售' ? ' +' : ' -') + price)) return false;
      }
      // 一笔购买补满一组后溢出到新编号，收据会有多行。每行实增量最多核销一次。
      const left = e.items.map(i => i.delta);
      const used = new Set<string>();
      return lines.every(([row, sign]) => {
        if (!object(row) || typeof row.编号 !== 'string' || typeof row.数量 !== 'number' ||
            !Number.isSafeInteger(row.数量) || row.数量 < 1 || Object.keys(row).length !== 2) return false;
        const ref = /^\/(新增物品|新增装备)\/(\d+)$/.exec(row.编号);
        const list = ref && next[ref[1]];
        const added = ref && Array.isArray(list) && list[Number(ref[2])];
        if (used.has(row.编号)) return false;
        used.add(row.编号);
        // 单行回写原编号时，只有本单实际补进该组，其他实增组又与它完全兼容，才可合计。
        const anchor = !ref && type === '购买' && lines.length === 1 &&
          e.items.some(it => it.id === row.编号 && it.delta > 0) && useItems.getState().items.find(it => it.id === row.编号);
        let needed = row.数量;
        for (const [index, item] of e.items.entries()) {
          if (left[index] * sign <= 0) continue;
          const other = anchor && useItems.getState().items.find(it => it.id === item.id);
          if (ref ? !object(added) || key(item.name) !== key(added.名称) || !matchesGain(item.id, added, before) :
            item.id !== row.编号 && (!anchor || !other || !canStackItems(anchor, other))) continue;
          if (action(item.name, sign > 0, item.id, gift ? '交付' : type === '出售' ? '出售' : undefined)) return false;
          const count = Math.min(needed, Math.abs(left[index]));
          left[index] -= sign * count;
          needed -= count;
          if (!needed) break;
        }
        return needed === 0;
      }) && left.every(n => n === 0);
    });
  }

  // 仅调整校验前的候选表。先确认稳定编号和本地余额，交易事件另由交易模块核对。
  const allocation = (turn: number, label: string, current: number, proposed: number) =>
    replayedAllocation(events, turn, label, current, proposed, story, input);

  function stripMvu(before: Row, next: Row, matchedTrades?: PanelEntry[], native = false) {
    const skipped = new Set<string>();
    const base = before.基础属性, attrs = next.基础属性;
    const turn = object(before.杂项) && before.杂项._累计回合;
    // 原生模式沿用基础属性直通规则。技能与工坊的面板收据在下方单独核对。
    if (!native && object(base) && object(attrs) && typeof turn === 'number') for (const label of Object.keys(attrs)) {
      const current = base[label], value = attrs[label];
      if (typeof current === 'number' && typeof value === 'number' && allocation(turn, label, current, value)) {
        attrs[label] = current;
        skipped.add('属性分配 · ' + label);
      }
    }
    protectLearning(before, next, skipped);
    const traded = new Set<string>(), wallets = new Set<string>();
    const local = object(before.世界) && before.世界.当地货币名;
    const unit = (sale: Row) => sale.货币 === '魂币' ? '灵魂钱币' :
      (local && sale.货币 === local || sale.货币 === '本地货币') ? '当地货币' : String(sale.货币);
    const echoes = new Map<string, number>();
    const settled = new Set<string>();
    if (Array.isArray(next.交易事件) && events.length) {
      next.交易事件 = next.交易事件.filter(sale => {
        if (!object(sale)) return true;
        const prior = priorTrade(sale, before, next);
        if (!prior) return true;
        if (Array.isArray(sale.收到)) for (const line of sale.收到) if (object(line)) settled.add(String(line.编号));
        if (sale.金额) {
          const coin = unit(sale);
          echoes.set(coin, (echoes.get(coin) ?? 0) + Number(sale.金额) * (sale.类型 === '出售' ? 1 : -1));
        }
        matchedTrades?.push(prior);
        skipped.add(prior.source + ' · ' + prior.items.map(i => i.name).join('、'));
        return false;
      });
    }
    const pending = Array.isArray(next.交易事件) ? next.交易事件 : [];
    for (const sale of pending) {
      if (!object(sale)) continue;
      if (sale.金额) wallets.add(unit(sale));
      for (const list of [sale.交出, sale.收到]) {
        if (Array.isArray(list)) for (const it of list) if (object(it)) traded.add(String(it.编号));
      }
    }
    for (const bucket of ['背包', '装备']) {
      const prev = before[bucket], now = next[bucket];
      if (!object(prev) || !object(now)) continue;
      for (const id of new Set(items.map(i => i.id))) {
        const old = prev[id], row = now[id];
        if (!object(old)) continue;
        const matches = items.filter(i => i.id === id);
        const last = matches.at(-1)!;
        if (old.名称 !== last.name || traded.has(id)) continue;
        const amounts = matches.map(i => i.delta);
        // 面板开 2 余 3 后，原生删除整行或归零相当于再扣 3，不能只用 -2 匹配重放。
        const lot = bucket === '背包' && typeof old.类型 === 'string' &&
          (isStackableCat(old.类型) || old.类型 === '宝石') && spent.get(id) === last;
        const partial = (lot || opened.get(id) === last) && last.left > 0 && old.数量 === last.left;
        if (!object(row)) {
          if (!Object.hasOwn(now, id) && old.数量 === last.left && (partial || same(amounts, -last.left)) && !action(last.name, false, id)) {
            now[id] = old;
            skipped.add(last.name + '数量');
          }
          continue;
        }
        const qty = partial ? mvuNumericInput(row.数量) : typeof row.数量 === 'number' ? row.数量 : undefined;
        if (partial && native && [true, 1, 'true', '1', '是'].some(v => v === row.移除) && !action(last.name, false, id)) {
          delete row.移除;
          skipped.add(last.name + '数量');
        }
        if (old.数量 === last.left && qty !== undefined &&
            (!native || partial && qty < last.left || same(amounts, qty - last.left) || settled.has(id) && qty > last.left) &&
            matches.some(i => i.delta * (qty - last.left) > 0) && !action(last.name, qty > last.left, id)) {
          row.数量 = old.数量;
          skipped.add(last.name + '数量');
        }
        // 原生回写整行时也不能恢复已经拆下的宝石、抹掉新孔位或重复增加强化与进阶次数。
        if (native && matches.some(i => i.changed)) {
          for (const k of ['_嵌入宝石', '_镶嵌孔', '_强化等级', '_历史最高强化等级', '_词缀结算等级', '_进阶次数', '_工艺']) {
            if (JSON.stringify(old[k]) === JSON.stringify(row[k])) continue;
            if (Object.hasOwn(old, k)) row[k] = old[k];
            else delete row[k];
            skipped.add(last.name + '装备工艺');
          }
        }
        if (matches.some(i => i.changed || !native && i.delta > 0)) {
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
      // 同名 A 的旧交易和 B 的新交易可能合写一次。只认同方向交易的精确合计，不猜净额。
      for (const [coin, echo] of echoes) {
        if (!['乐园币', '灵魂钱币', '当地货币'].includes(coin)) continue;
        const table = coin === '当地货币' ? '世界' : '主角';
        const old = before[table], row = next[table];
        if (!object(old) || !object(row)) continue;
        const current = Number(old[coin]), amount = Number(row[coin]) - current;
        const sales = pending.filter(s => object(s) && unit(s) === coin);
        if (!sales.length && coin !== '当地货币') continue;
        if (sales.length && (!echo || !sales.every(s => s.类型 === (echo > 0 ? '出售' : '购买') &&
            Number.isSafeInteger(s.金额) && s.金额 > 0))) continue;
        const freshAmount = Math.sign(echo) * sales.reduce((n, s) => n + s.金额, 0);
        if (Number.isSafeInteger(amount) && amount === echo + freshAmount) {
          row[coin] = current + freshAmount;
          skipped.add(coin);
        }
      }
      const prev = before.主角, now = next.主角;
      if (object(prev) && object(now)) for (const k of ['乐园币', '灵魂钱币']) {
        if (!wallets.has(k) && typeof now[k] === 'number' && typeof prev[k] === 'number' && currency(k, now[k] - prev[k])) {
          now[k] = prev[k];
          skipped.add(k);
        }
      }
      const moved = new Map<string, string>();
      for (const k of ['新增物品', '新增装备']) {
        const list = next[k];
        if (!Array.isArray(list)) continue;
        let keep = 0;
        next[k] = list.filter((row, i) => {
          const path = '/' + k + '/' + i;
          if (traded.has(path) && settled.has(path)) throw Error('交易引用与面板重复入库冲突，请核对新增行编号');
          const matching = object(row) && items.filter(t => t.delta > 0 && key(t.name) === key(row.名称) && matchesGain(t.id, row, before));
          if (!traded.has(path) && object(row) && (settled.has(path) || matching && matching.length &&
              !action(String(row.名称), true) && (!native || same(matching.map(t => t.delta), Number(row.数量 ?? 1))))) {
            skipped.add(String(row.名称));
            return false;
          }
          if (keep !== i) moved.set(path, '/' + k + '/' + keep);
          keep++;
          return true;
        });
      }
      // 去掉旧回执对应的插入行后，同步重排仍待处理的交易索引，不改原 JSONPatch。
      if (moved.size && pending.length) next.交易事件 = pending.map(event => {
        if (!object(event)) return event;
        const copy = { ...event };
        for (const side of ['收到', '交出']) {
          const lines = event[side];
          if (Array.isArray(lines)) copy[side] = lines.map(line => object(line) && typeof line.编号 === 'string' && moved.has(line.编号)
            ? { ...line, 编号: moved.get(line.编号) } : line);
        }
        return copy;
      });
    }
    return [...skipped].map(s => '面板已结算，跳过重复更新 · ' + s);
  }
  const freshGrant = (name: string) => items.some(i => i.delta > 0 && key(i.name) === key(name) && action(i.name, true));
  // 开 2 余 1 时，同一笔 -2 的回显会先触发库存不足。只为最后一笔匹配的回执保留去重机会。
  const chestEcho = (id: string, name: unknown, qty: number, delta: number) => {
    const last = items.filter(i => i.id === id).at(-1);
    return !!last && (last === opened.get(id) || last === spent.get(id)) && last.name === name && last.left === qty &&
      (delta === last.delta || delta === 0) && !action(last.name, false, id);
  };
  return { blocked, state, stripMvu, character, allocation, freshGrant, chestEcho, debitEcho: chestEcho };
}
