import type { buildMvuSnapshot } from './snapshot';
import { hasTransfer } from './tradeEvidence';
import { isMvuHub } from './localCurrency';
import { itemKey } from './inventory';
import { publicMvuPath, publicMvuText } from './publicPaths';
import { paymentDirection } from './tradePayment';
import { looksDead } from '../../store/npcStore';
import { generatedWeatherCss } from '../weatherEvolution';

type Snapshot = ReturnType<typeof buildMvuSnapshot>;
export const modules = {
  100: '返回结构', 101: '变量接口', 110: '操作与路径', 120: '回合快照', 130: '写入校验',
  200: '主角档案', 210: '生命与能量', 220: '属性与成长', 230: '状态', 240: '自定义变量',
  300: '物品、装备与收支', 310: '技能', 320: '天赋与称号', 330: '副职业',
  400: 'NPC', 410: '宠物', 420: '人物子项',
  500: '任务', 510: '世界与时间', 520: '势力', 540: '入场',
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
  if (message.startsWith('独立 MVU 接口')) return issue(101, message);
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
  if (root === '基础属性') return 220;
  if (root === '宠物') return 410;
  if (root === '经历') return 200;
  if (root === 'NPC' || root === '人物档案库' || Object.hasOwn(snapshot.cast, root)) return 400;
  if (Object.hasOwn(snapshot.hero, root)) return 200;
  if (Object.hasOwn(snapshot.honors, root)) return 320;
  if (Object.hasOwn(snapshot.statuses, root)) return 230;
  if (Object.hasOwn(snapshot.gear, root)) return 310;
  if (Object.hasOwn(snapshot.professions, root)) return 330;
  if (Object.hasOwn(snapshot.quests, root)) return 500;
  if (Object.hasOwn(snapshot.world, root)) return 510;
  if (Object.hasOwn(snapshot.factions, root)) return 520;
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

// 混合交易中只拆明确免费发放或独立拾取的实物。拿不准出处或交付对象就保留原关联。
// 任何对新增队列的索引使用都锁住整条队列，避免剔除一行后交易指向另一件物品。
function separateDrops(ops: unknown[], paths: string[], story: string, snapshot: Snapshot) {
  const frozen = new Set<string>(), duplicate = new Set<string>(), names = new Set<string>();
  const candidates: { index: number; bucket: string; key: string; name: string }[] = [];
  function record(name: unknown) {
    if (typeof name !== 'string') return '';
    const key = itemKey(name);
    if (names.has(key)) duplicate.add(key);
    names.add(key);
    return key;
  }
  for (const bucket of ['背包', '装备']) {
    for (const row of Object.values(snapshot.data[bucket] ?? {})) record(field(row, '名称'));
  }
  const none = new Set<number>();
  for (const [index, row] of ops.entries()) {
    const path = paths[index], action = field(row, 'op'), value = field(row, 'value');
    if (action === 'move' || /^\/(?:物品|装备|交易事件)$/.test(path)) return none;
    if (path.startsWith('/交易事件/')) {
      if (path !== '/交易事件/-' || (action !== 'insert' && action !== 'add')) return none;
      for (const side of ['收到', '交出']) {
        const lines = field(value, side);
        if (lines === undefined) continue;
        if (!Array.isArray(lines)) return none;
        for (const line of lines) {
          const id = field(line, '编号');
          if (typeof id !== 'string') return none;
          const bucket = /^\/(?:新增)?(物品|装备)\//.exec(id)?.[1];
          if (bucket) frozen.add(bucket);
        }
      }
    }
    if (/^\/(?:NPC|人物档案库|宠物)\//.test(path)) {
      // 交接双方出现同名物品或无法解析的整表操作时不拆。已建档 NPC 消耗自己的药品不妨碍主角拾取。
      const [, root, who, stock, id] = path.split('/');
      if (!stock) return none;
      if (/^(?:物品|装备|物品栏|背包|新增物品)$/.test(stock)) {
        const person = field(snapshot.data[root === 'NPC' ? '在场NPC' : root], who);
        const old = field(field(person, '背包'), id);
        const name = field(old, '名称') ?? field(value, '名称');
        if (!name) return none;
        record(name);
        if (path.endsWith('/名称')) record(value);
      }
    }
    const [, bucket, key, ...rest] = path.split('/');
    if (bucket !== '物品' && bucket !== '装备') continue;
    if (!key || /^\d+$/.test(key) || (key === '-' && rest.length)) frozen.add(bucket);
    if (rest.length) {
      if (rest[0] === '名称') record(value);
      continue;
    }
    if (action !== 'insert' && action !== 'add') return none;
    const label = key.replace(/~1/g, '/').replace(/~0/g, '~');
    const name = field(value, '名称') ?? (key === '-' ? '' : label);
    const normalized = record(name), origin = field(value, '获得途径');
    if (!normalized || (key !== '-' && label !== name) || typeof origin !== 'string') continue;
    if (/买|购|售|付|花费|交易|换取|兑换|合成|转交|奖励|赠|交付|出让|加工|消耗|未获|计划|预计|并非|不是/.test(origin)) continue;
    if (/免费(?:发放|领取|获得|登记)|无偿发放|战利品|拾取|捡到|拾得|击杀.{0,40}(?:割取|掉落|取得|获得|搜取)/.test(origin))
      candidates.push({ index, bucket, key: normalized, name });
  }
  const conflicting = story.split(/[。！？；\n]/).filter(line => /买|购|卖|售|支付|付费|交换|兑换|转交|转移|交付|赠送|消耗|合成|分解|未获得/.test(line));
  return new Set(candidates.filter(c => !frozen.has(c.bucket) && !duplicate.has(c.key) &&
    !conflicting.some(line => line.includes(c.name))).map(c => c.index));
}

// 明确无交接时，已持有武器的单独杀敌计数、在场人物的动机和普通离场不依赖付款。
// 排除本轮新建、转移、死亡、退队及相关装备的其他改动。计数的重复写入仍须整组处理。
function tradeMetadata(ops: unknown[], paths: string[], snapshot: Snapshot) {
  const blocked = new Set<string>(), candidates = new Map<number, string>();
  let scene = true;
  for (const [i, row] of ops.entries()) {
    const [, root, id, key, ...rest] = paths[i].split('/');
    const action = field(row, 'op'), value = field(row, 'value');
    if (action === 'move') return;
    if (root === '交易事件') {
      const type = field(value, '类型');
      if (paths[i] !== '/交易事件/-' || (action !== 'insert' && action !== 'add') ||
        (type !== '出售' && type !== '购买' && !paymentDirection(type))) return;
      if (field(value, '对方')) scene = false;
      for (const side of ['收到', '交出']) {
        const lines = field(value, side);
        if (lines === undefined) continue;
        if (!Array.isArray(lines)) return;
        for (const line of lines) {
          const item = field(line, '编号');
          if (typeof item !== 'string') return;
          blocked.add(item);
        }
      }
    } else if (root === '装备') {
      if (!id) return;
      if (key === '杀敌数' && !rest.length && action === 'replace' && field(snapshot.data.装备, id)) candidates.set(i, id);
      else blocked.add(id);
    } else if (root === 'NPC') {
      const actor = field(snapshot.data.在场NPC, id);
      if (!actor || !key || !['在场', '当前动机', '短期目标', '状态', 'EP', '物品'].includes(key) ||
        (key === '状态' && looksDead(String(value))) || (key === '在场' && value !== false)) scene = false;
      if (action === 'replace' && !rest.length && field(actor, '在场') === true &&
        (key === '当前动机' || key === '短期目标' || key === '在场' && value === false)) candidates.set(i, '');
    } else if (root === '人物档案库' || root === '返场NPC' || root === '宠物') scene = false;
  }
  for (const [i, id] of candidates) if (id ? blocked.has(id) : !scene) candidates.delete(i);
  return candidates;
}

type Bundle = { id: Group; indices: number[] };
const profileColumn = /^\/NPC\/C\d{1,12}\/(?:生物强度|私密档案(?:\/[^/]+)?)$/;
const narrativeColumn = /^\/NPC\/C\d{1,12}\/(?:在场|记忆\/-|好感度|信任|尊重|关系|当前动机|内心想法|短期目标|长期目标|外观|外貌详情|生图标签|对主角称呼|自述|范例台词|原则底线|背景)$/;

export function partition(ops: unknown[], snapshot: Snapshot, input: string, story: string) {
  // 对新旧路径使用相同的关联规则。保留原操作及其下标，实际写入仍须逐条通过协议校验。
  const paths = ops.map(op => publicMvuPath(pathOf(op)));
  const ids = paths.map(path => classify(path, snapshot));
  const bindings = personBindings(snapshot);
  const assets = ids.includes(300);
  const hub = isMvuHub(String(field(snapshot.data.世界, '名称') ?? ''));
  // 与 planArrival 的结构识别保持一致。时间、地点和任务单独通过时也不能拆掉入场的一半。
  const entry = hub && (paths.includes('/世界/名称') || ids.includes(500) && (
    paths.includes('/世界/地点') && ops.some((op, i) => paths[i] === '/世界/时间' && /[·・]/.test(String(field(op, 'value')))) ||
    /(?:进入|传送|前往|开启|开始).{0,50}世界/.test(input) ||
    /世界(?:锚定|传送)|已(?:经)?(?:进入|抵达|到达).{0,30}世界|任务区域[：:]/.test(story)));
  // 入场经历可为缺世界名前缀的当地地址作证，隔离其他错误时不可拆出后单独写入。
  const entryTime = entry && field(ops[paths.indexOf('/世界/时间')], 'value');
  const trade = paths.some(p => p.startsWith('/交易事件/'));
  const inventory = paths.some(p => /^\/(?:物品|装备)\//.test(p));
  const castStock = paths.some(p => /^\/(?:NPC|人物档案库|宠物)\/[^/]+\/(?:物品|物品栏|装备|背包|新增物品)(?:\/|$)/.test(p));
  const gift = ops.some(op => /^(?:赠送|转移|交换)$/.test(field(field(op, 'value'), '类型')));
  const transfer = gift || ((trade || inventory) && (hasTransfer(story) || castStock));
  const castDebit = castStock && ops.some((op, i) => (ids[i] === 400 || ids[i] === 410) &&
    (field(op, 'op') === 'remove' || /\/(数量|持有者|归属)$/.test(paths[i])));
  const fromWorld = ids.includes(500) && !hub && paths.includes('/世界/时间');
  const reward = ids.includes(500) && (paths.some(p => /^\/任务\/[^/]+\/(?:状态|.*奖励|.*结算|.*完成)/.test(p))
    || /任务.{0,20}(?:完成|发放|结算)|(?:领取|获得).{0,10}奖励|奖励.{0,20}(?:发放|到账|领取|获得)/.test(story));
  // 纯拾取可按新物品分开。任何索引引用、支付、消耗、同名冲突或交易都不能拆分。
  const drops = new Set<string>();
  const recipeWork = ids.includes(330) && /调制|调配|试制|配制|炼制|制成|制出|锻造|打造|烹饪|烹制|酿造|熬制|煎煮|绘制|炼成|炼出|制作|合成/.test(story);
  // 为鉴定摘下装备并不消耗它。单纯穿脱的错误不应撤掉独立的技法练习。
  const equipOnly = inventory && !trade && !transfer && !reward && !entry && !castDebit && !recipeWork &&
    paths.every((p, i) => ids[i] !== 300 || /^\/装备\/[^/]+\/(?:槽位|已装备)$/.test(p) && field(ops[i], 'op') === 'replace');
  const loot = inventory && !trade && !transfer && !reward && !recipeWork &&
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
  const mixed = trade && inventory && !entry && !reward && !gift && !recipeWork;
  const freeDrops = mixed ? separateDrops(ops, paths, story, snapshot) : undefined;
  const metadata = mixed && !hasTransfer(story) ? tradeMetadata(ops, paths, snapshot) : undefined;
  const groups = new Map<string, Bundle>();
  // 同一条目的关联写入、数组索引与同一路径上的多次增减必须一起保留。
  const linkedCast = new Set<string>();
  const profileInserts = new Set<string>(), coupled = new Set<string>();
  // 明确不适用的档案整栏仍要拒绝。只有该人物其余操作仅涉及叙事时，
  // 才单独报告这一条，保留原始下标；多次写入、身份或物品变化仍按人物关联。
  const unsupported = new Map<string, number>();
  for (const [i, row] of ops.entries()) {
    if (ids[i] !== 400 && ids[i] !== 410) continue;
    const op = field(row, 'op');
    const who = personKey(row, i, bindings);
    // 旧人在场、只有叙事字段变化时，错填的档案不能拖掉记忆、离场或另一栏。
    // 新建、转移、身份变更、阶位与战斗数值等仍按同一人物整组校验。
    if (ids[i] === 400) {
      const profile = profileColumn.test(paths[i]);
      const actor = field(snapshot.data.在场NPC, who);
      if (op === 'replace' && paths[i] === '/NPC/' + who + '/私密档案' &&
          field(actor, '在场') === true && field(actor, '私密档案') === undefined &&
          (field(actor, '性别') === '男' || field(actor, '形态') === '兽形' || field(actor, '形态') === '非人形')) {
        unsupported.set(who, unsupported.has(who) ? -1 : i);
      } else if (op === 'move' || op === 'remove' ||
          (!narrativeColumn.test(paths[i]) && !(op === 'replace' && paths[i] === '/NPC/' + who + '/状态'))) {
        unsupported.set(who, -1);
      }
      if (op === 'move' || (!profile && !narrativeColumn.test(paths[i]))) coupled.add(who);
      else if (profile && (op === 'insert' || op === 'add') &&
        field(field(snapshot.data.在场NPC, who), '在场') === true) profileInserts.add(who);
    }
    if (paths[i].split('/').length <= 3 || typeof op === 'string' && /^(?:insert|add|move|remove)$/.test(op))
      linkedCast.add(who);
  }
  for (const [i, row] of ops.entries()) {
    let id = ids[i];
    const p = paths[i];
    const malformed = id === 110 || !/^\/[^/]+\/.+/.test(p) ||
      /\/(?:_|constructor(?:\/|$)|prototype(?:\/|$))/.test(p);
    // 保留交易事件索引和交接双方。消耗与效果、兑换与成长、任务与实际发奖也不拆账。
    if (malformed) id = 110;
    else if (entry && ([500, 510, 520, 540].includes(id) || (id === 300 && !loot) ||
      (entryTime && /^\/(?:主角\/)?经历\/-$/.test(p) && field(field(row, 'value'), '时间') === entryTime) ||
      (id === 400 && /^\/NPC\/[^/]+$/.test(p)) ||
      (transfer && (id === 400 || id === 410)) || (reward && [210, 220, 230, 310, 320, 330].includes(id)))) id = 540;
    else if (!(equipOnly && id === 330 && /^\/副职业\/(?:医术|鉴定|侦查|侦察)\/配方\/[^/]+\/基础增量$/.test(p)) &&
      !metadata?.has(i) && ((transfer && (id === 400 || id === 410)) || (castDebit && (id === 400 || id === 410)) ||
      ((inventory || trade) && !loot && [210, 220, 230, 310, 320, 330].includes(id)) ||
      (assets && !loot && [220, 310, 330].includes(id)) || (reward && ([210, 220, 230, 310, 320, 330, 500].includes(id) || (fromWorld && id === 510))))) id = 300;
    else if (fromWorld && id === 500) id = 510;
    let key = String(id);
    if (id === 110) key += ':' + i;
    else if (id === 400 || id === 410) {
      const who = personKey(row, i, bindings);
      key += ':' + who;
      if (id === 400 && !entry && unsupported.get(who) === i) key += ':私密档案';
      else if (id === 400 && !entry && !coupled.has(who) && profileInserts.has(who) && profileColumn.test(p))
        key += ':' + p.split('/')[3];
      else if (!linkedCast.has(who) && !/^\/[^/]+\/[^/]+\/(?:物品|天赋|技能|装备|阶位|生物强度|基础属性上限)(?:\/|$)/.test(p))
        key += ':' + p.split('/').slice(3).join('/');
    } else if (id === 300 && (loot || freeDrops?.has(i))) key = 'loot:' + i;
    else if (id === 300 && metadata?.has(i)) key = 'kills:' + metadata.get(i);
    else if (id === 300 && !trade && !inventory && !reward && !transfer && !castDebit &&
      /^\/主角\/(?:世界之源|主神奖励点)$/.test(p)) key += ':' + p;
    else if (id === 510 && !fromWorld && /^\/世界\/(?:地点|天气|时间|名称)$/.test(p)) key += ':' + p;
    // 有效样式和天气一起提交或跳过，不能在天气失败时把代码写到旧天气上。非法样式独立拦截。
    else if (id === 510 && !fromWorld && p === '/杂项/天气特效') key += generatedWeatherCss(field(row, 'value')) ? ':/世界/天气' : ':' + p;
    else if ([200, 210, 220, 240].includes(id)) {
      if (/^\/主角\/理智(?:值|上限)$/.test(p)) key += ':理智';
      else if (!/^\/(?:主角)?经历\//.test(p)) key += ':' + p;
    } else if ([310, 320, 330, 500, 520].includes(id)) {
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
    // 任务、时钟与奖品处于同一事务，诊断仍应指向实际报错的任务。重试继续沿用整组索引。
    const cause = /MVU 任务更新失败/.test(reason) && paths.some(p => p.startsWith('/任务/')) ? 500
      : /限时状态/.test(reason) && paths.some(p => p.startsWith('/限时状态/')) ? 230 : id;
    const focus = cause === 500 ? paths.filter(p => p.startsWith('/任务/')) : paths;
    const label = focus.slice(0, 3).map(path => path.slice(0, 120)).join('、');
    const linked = focus.length < paths.length ? '（含关联操作）' : '';
    const prefix = label && !reason.includes(label) ? label + (focus.length > 3 ? ' 等' : '') + linked + ' · ' : '';
    issues.push(issue(cause, prefix + reason, '拦截', indices));
  }
  probe(split.groups, failed);
  if (!issues.length) return { issues: [issue(600, failed)] };
  if (strict || result === undefined) return { issues };
  for (const item of issues) item.level = '跳过';
  return { result, issues };
}
