import type { buildMvuSnapshot } from './snapshot';
import { hasTransfer } from './tradeEvidence';
import { isMvuHub } from './localCurrency';
import { itemKey } from './inventory';
import { publicMvuPath, publicMvuText } from './publicPaths';

type Snapshot = ReturnType<typeof buildMvuSnapshot>;
export const modules = {
  100: '返回结构', 110: '操作与路径', 120: '回合快照', 130: '写入校验',
  200: '主角档案', 210: '生命与能量', 220: '属性与成长', 230: '状态', 240: '自定义变量',
  300: '物品、装备与收支', 310: '技能', 320: '天赋与称号', 330: '副职业',
  400: 'NPC', 410: '宠物', 420: '人物子项', 430: '穿搭',
  500: '任务', 510: '世界与时间', 520: '势力', 530: '领地与团体', 540: '入场',
  600: '关联操作', 610: '校验规模',
} as const;
export type Group = keyof typeof modules;
export type MvuIssue = {
  code: string;
  module: string;
  reason: string;
  level: '保留' | '跳过' | '拦截';
  /** 仅整组拒绝、能重新定位到原始请求的条目可按组重算。下标从 0 开始。 */
  indices?: number[];
};
export function issue(id: Group, reason: string, level: MvuIssue['level'] = '拦截', indices?: number[]): MvuIssue {
  return { code: 'MVU-' + id, module: modules[id], level, reason: publicMvuText(reason), ...(indices ? { indices } : {}) };
}
export const messageOf = (e: unknown) => e instanceof Error ? publicMvuText(e.message) : '无法校验本轮更新';
export function failureIssue(message: string) {
  return issue(/期间|快照|规则已改变/.test(message) ? 120 : /JSONPatch 第|路径/.test(message) ? 110 : 100, message);
}

function field(v: unknown, key: string) {
  return v && typeof v === 'object' && Object.hasOwn(v, key) ? Reflect.get(v, key) : undefined;
}
export function pathOf(row: unknown): string {
  const path = field(row, 'path');
  return typeof path === 'string' ? path.replace(/^\/stat_data\//, '/') : '';
}

function classify(path: string, snapshot: Snapshot): Group {
  const [, root, key] = path.split('/');
  if (!root || root.startsWith('_')) return 110;
  if (root === '主角') {
    if (/^(乐园币|灵魂钱币|主神奖励点|世界之源)$/.test(key)) return 300;
    if (/^(外观|姓名|状态)$/.test(key)) return 200;
    if (/^(等级|阶位|攻击|防御)$/.test(key)) return 220;
    return 210;
  }
  if (root === '世界') return /^(?:当地|本地)货币/.test(key) ? 300 : 510;
  if (/^(交易事件|物品|装备)$/.test(root)) return 300;
  if (root === '自定义变量') return 240;
  if (root === '能量条') return 210;
  if (root === '穿搭') return 430;
  if (root === '基础属性') return 220;
  if (root === '宠物') return 410;
  if (root === '经历') return 200;
  if (root === '世界历') return 510;
  if (root === 'NPC' || root === '人物档案库' || Object.hasOwn(snapshot.cast, root)) return 400;
  if (Object.hasOwn(snapshot.hero, root)) return 200;
  if (Object.hasOwn(snapshot.honors, root)) return 320;
  if (Object.hasOwn(snapshot.statuses, root)) return 230;
  if (Object.hasOwn(snapshot.gear, root)) return 310;
  if (Object.hasOwn(snapshot.professions, root)) return 330;
  if (Object.hasOwn(snapshot.quests, root)) return 500;
  if (Object.hasOwn(snapshot.world, root)) return 510;
  if (Object.hasOwn(snapshot.factions, root)) return 520;
  if (Object.hasOwn(snapshot.communities, root)) return 530;
  return 110;
}

// 仅用于分组，不作为授权依据。未知操作、跨路径移动、整表操作及保留字段均不能靠分组绕过校验。
function personBindings(snapshot: Snapshot) {
  const names = new Map<string, string>();
  for (const table of [snapshot.cast.在场NPC, snapshot.cast.宠物]) {
    if (!table || typeof table !== 'object') continue;
    for (const [id, item] of Object.entries(table)) {
      for (const value of [field(item, '姓名'), field(item, '_原卡编号')]) {
        if (typeof value === 'string' && value) names.set(value, names.has(value) ? '' : id);
      }
    }
  }
  return names;
}

function personKey(row: unknown, index: number, bindings: Map<string, string>) {
  const [, root, key] = pathOf(row).split('/');
  const value = field(row, 'value');
  const name = field(value, '姓名') ?? field(value, '名称');
  if (root === '返场NPC') return typeof value === 'string' ? value : '#' + index;
  const who = key === '-' && typeof name === 'string' ? name : key;
  return who && who !== '-' ? bindings.get(who) || who : '#' + index;
}

type Bundle = { id: Group; indices: number[] };
export function partition(ops: unknown[], snapshot: Snapshot, input: string, story: string) {
  // 对新旧路径使用相同的关联规则。保留原操作及其下标，实际写入仍须逐条通过协议校验。
  const paths = ops.map(op => publicMvuPath(pathOf(op)));
  const ids = paths.map(path => classify(path, snapshot));
  const bindings = personBindings(snapshot);
  const assets = ids.includes(300);
  const hub = isMvuHub(String(field(snapshot.data.世界, '名称') ?? ''));
  const entry = hub && ids.includes(500) && (/(?:进入|传送|前往|开启|开始).{0,50}世界/.test(input) ||
    /世界(?:锚定|传送)|已(?:经)?(?:进入|抵达|到达).{0,30}世界|任务区域[：:]/.test(story));
  const trade = paths.some(p => p.startsWith('/交易事件/'));
  const inventory = paths.some(p => /^\/(?:物品|装备)\//.test(p));
  const castStock = paths.some(p => /^\/(?:NPC|人物档案库|宠物)\/[^/]+\/(?:物品|物品栏|装备|背包|新增物品)(?:\/|$)/.test(p));
  const gift = ops.some(op => /^(?:赠送|转移|交换)$/.test(field(field(op, 'value'), '类型')));
  const transfer = gift || ((trade || inventory) && (hasTransfer(story) || castStock));
  const castDebit = castStock && ops.some((op, i) => (ids[i] === 400 || ids[i] === 410) &&
    (field(op, 'op') === 'remove' || /\/(数量|持有者|归属)$/.test(paths[i])));
  const fromWorld = ids.includes(500) && (paths.some(p => (!hub && p === '/世界/时间') || /\/来源事件$/.test(p))
    || ops.some(op => !!field(field(op, 'value'), '来源事件')));
  const reward = ids.includes(500) && (paths.some(p => /^\/任务\/[^/]+\/(?:状态|.*奖励|.*结算|.*完成)/.test(p))
    || /任务.{0,20}(?:完成|发放|结算)|(?:领取|获得).{0,10}奖励|奖励.{0,20}(?:发放|到账|领取|获得)/.test(story));
  // 纯拾取可按新物品分开。任何索引引用、支付、消耗、同名冲突或交易都不能拆分。
  const drops = new Set<string>();
  const loot = inventory && !trade && !transfer && !reward &&
    !/购买|交易|出售|付清|支付|兑换|花费|消耗|制作|强化|合成|分解|开箱/.test(story) &&
    paths.every((p, i) => {
      if (ids[i] !== 300) return true;
      const key = /^\/(?:物品|装备)\/([^/]+)$/.exec(p)?.[1];
      const op = field(ops[i], 'op');
      if (!key || (op !== 'insert' && op !== 'add') || /^\d+$/.test(key)) return false;
      const name = field(field(ops[i], 'value'), '名称');
      const label = key.replace(/~1/g, '/').replace(/~0/g, '~');
      if (key !== '-' && name !== undefined && name !== label) return false;
      const drop = key === '-' ? name : label;
      const dropKey = typeof drop === 'string' ? itemKey(drop) : '';
      if (!dropKey || drops.has(dropKey)) return false;
      drops.add(dropKey);
      return true;
    });
  const groups = new Map<string, Bundle>();
  // 同一条目的关联写入、数组索引与同一路径上的多次增减必须一起保留。
  const linkedCast = new Set<string>();
  for (const [i, row] of ops.entries()) {
    if (ids[i] !== 400 && ids[i] !== 410) continue;
    const op = field(row, 'op');
    if (paths[i].split('/').length <= 3 || typeof op === 'string' && /^(?:insert|add|move|remove)$/.test(op))
      linkedCast.add(personKey(row, i, bindings));
  }
  for (const [i, row] of ops.entries()) {
    let id = ids[i];
    const p = paths[i];
    const malformed = id === 110 || !/^\/[^/]+\/.+/.test(p) ||
      /\/(?:_|constructor(?:\/|$)|prototype(?:\/|$))/.test(p);
    // 保留交易事件索引和交接双方。消耗与效果、兑换与成长、任务与实际发奖也不拆账。
    if (malformed) id = 110;
    else if (entry && ([500, 510, 520, 540].includes(id) || (id === 300 && !loot) ||
      (transfer && (id === 400 || id === 410)) || (reward && [210, 220, 230, 310, 320, 330].includes(id)))) id = 540;
    else if ((transfer && (id === 400 || id === 410)) || (castDebit && (id === 400 || id === 410)) ||
      (inventory && !loot && [210, 220, 230, 310, 320, 330].includes(id)) ||
      (assets && !loot && [220, 310, 330].includes(id)) || (reward && ([210, 220, 230, 310, 320, 330, 500].includes(id) || (fromWorld && id === 510)))) id = 300;
    else if (fromWorld && id === 500) id = 510;
    let key = String(id);
    if (id === 110) key += ':' + i;
    else if (id === 400 || id === 410) {
      const who = personKey(row, i, bindings);
      key += ':' + who;
      if (!linkedCast.has(who) && !/^\/[^/]+\/[^/]+\/(?:物品|天赋|技能|装备|穿搭|阶位|生物强度|基础属性上限)(?:\/|$)/.test(p))
        key += ':' + p.split('/').slice(3).join('/');
    } else if (id === 300 && loot) key = 'loot:' + i;
    else if (id === 300 && !trade && !inventory && !reward && !transfer && !castDebit &&
      /^\/主角\/(?:世界之源|主神奖励点)$/.test(p)) key += ':' + p;
    else if (id === 510 && !fromWorld && /^\/世界\/(?:地点|天气|时间|名称)$/.test(p)) key += ':' + p;
    else if ([200, 210, 220, 240, 430].includes(id)) {
      if (/^\/主角\/理智(?:值|上限)$/.test(p)) key += ':理智';
      else if (!/^\/(?:主角)?经历\//.test(p)) key += ':' + p;
    } else if ([310, 320, 330, 500, 520, 530].includes(id)) {
      const [, table, entity] = p.split('/');
      key += ':' + table + '/' + entity;
    }
    if (!groups.has(key)) groups.set(key, { id, indices: [] });
    groups.get(key)!.indices.push(i);
  }
  return { groups: [...groups.values()], paths, ids, allowChildSkips: !trade && !transfer && !castDebit && !entry };
}

export type Partition = ReturnType<typeof partition>;

/** 分治只做同步预检。每次包含已接受的原始操作，按原序重新规划，绝不重复执行增减。
 * 大批更新只有少数错误时无需逐条重建快照。交易、转移、入场和发奖始终以关联组为单位。
 */
export function isolate<T>(split: Partition, failed: string,
  attempt: (indices: number[]) => T, strict: boolean) {
  const issues: MvuIssue[] = [];
  let accepted: number[] = [];
  let result: T | undefined;
  let budget = 128;
  function probe(groups: Bundle[], known?: string): void {
    if (!groups.length) return;
    const batch = groups.flatMap(g => g.indices);
    let reason = known;
    if (reason === undefined) {
      if (budget-- <= 0) {
        issues.push(issue(610, '异常操作过多，已保留通过核对的更新，其余操作未写入。', '拦截', batch));
        return;
      }
      const candidate = [...accepted, ...batch].sort((a, b) => a - b);
      try {
        result = attempt(candidate);
        accepted = candidate;
        return;
      } catch (error) { reason = messageOf(error); }
    }
    if (groups.length > 1) {
      const mid = Math.floor(groups.length / 2);
      probe(groups.slice(0, mid));
      probe(groups.slice(mid));
      return;
    }
    const { id, indices } = groups[0];
    const paths = [...new Set(indices.map(i => split.paths[i]).filter(Boolean))];
    const label = paths.slice(0, 3).map(path => path.slice(0, 120)).join('、');
    const prefix = label && !reason.includes(label) ? label + (paths.length > 3 ? ' 等' : '') + ' · ' : '';
    issues.push(issue(id, prefix + reason, '拦截', indices));
  }
  probe(split.groups, failed);
  if (!issues.length) return { issues: [issue(600, failed)] };
  if (strict || result === undefined) return { issues };
  for (const item of issues) item.level = '跳过';
  return { result, issues };
}
