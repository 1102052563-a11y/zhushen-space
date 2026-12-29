import { entries, matcher, object, type Row } from './contextRows';
import type { ContextSelection } from './contextTypes';
import { mentionsFaction } from './factionLore';

// 别名不作为可写字段或提示词内容。按行动前的势力表绑定，选择时不访问实时存档。
const aliases = new WeakMap<object, Map<string, string[]>>();
export function indexFactionAliases(live: Row, rows: [string, { extra?: Record<string, string> }][]) {
  const index = new Map<string, string[]>();
  for (const [id, row] of rows) {
    const names = row.extra?.别名;
    if (names) index.set(id, names.split(/[、，,|]/));
  }
  if (index.size) aliases.set(live, index);
}

const generic = /^(?:无|未知|暂无|不明|未公开|不详|未命名|势力|组织|公会|工会|商会|军队|帮派|王国|帝国|学院|首领|会长|团长|队长|守卫|士兵|成员|城门|城内|市区|城区|主城|全城|总部|据点|当地|本地|附近|主角|玩家|B1)$/;
const words = (v: unknown) => typeof v === 'string' ? v.split(/[\s、，,；;|/（）()：:]+/) : [];

// 仅对势力名和别名合并逐字母缩写，保留英文词界，不跨场景字段拼接。
export function factionWords(text: string) {
  return text.normalize('NFKC').toLowerCase()
    .replace(/(?<![\w-])[a-z](?:[.· \t]+[a-z])+(?![\w-])/g, token => token.replace(/[.· \t]/g, ''))
    .replace(/([a-z])[.· \t]+(?=\p{Script=Han}|$)/gmu, '$1')
    .replace(/[\w-]+/g, ' $& ');
}

function currentTasks(tasks: unknown) {
  const parts: unknown[] = [];
  // 快照本身只含本世界未结束的任务。分环的远期目标和已完成环不唤醒势力。
  for (const [, task] of entries(tasks)) {
    parts.push(task.名称, task.进度);
    const rings = Array.isArray(task.分环) ? task.分环.map(object) : [];
    const current = rings.find(r => r.状态 === 'active') ?? rings.find(r => r.序号 === task.当前环);
    if (current) parts.push(current.目标, current.提示);
    else parts.push(task.描述);
  }
  return parts.join('\n');
}

export function selectFactions(base: Row, view: Row, c: Pick<ContextSelection, 'input' | 'story' | 'recent'>) {
  const live = object(base.势力);
  const archive = object(base._势力归档);
  if (!Object.keys(live).length && !Object.keys(archive).length) return { live: {}, archive: {} };
  const index = aliases.get(live);
  const scene = [c.input, c.story, c.recent.slice(-1000), currentTasks(base.任务), object(base.世界).地点];
  const actors = [];
  for (const [id, actor] of [...entries(base.在场NPC ?? base.NPC), ...entries(base.宠物)]) {
    if (actor.在场 === false) continue;
    const info = object(actor.附加信息);
    scene.push(info.所属势力, info.势力, actor.所属势力);
    actors.push(id, actor.姓名);
  }
  const text = scene.join('\n');
  const inScene = matcher(text);
  const folded = factionWords(text);
  const world = String(object(base.世界).名称 ?? '');
  const organization = (name: unknown) => {
    const s = typeof name === 'string' ? name.trim() : '';
    return !!s && !generic.test(s) && ((s.length >= 2 && folded.includes(factionWords(s))) || mentionsFaction(world, s, text));
  };
  const member = matcher(actors.join('\n'));
  const named = (name: unknown, inPerson = false) => {
    const s = typeof name === 'string' ? name.trim() : '';
    return s.length >= 2 && !generic.test(s) && (inScene(s) || (inPerson && member(s)));
  };
  function involved(id: string) {
    const row = object(live[id]);
    if (inScene(id) || organization(row.名称 ?? archive[id]) || index?.get(id)?.some(organization)) return true;
    if (words(row.地盘).some(name => name.length >= 3 && name !== row._世界 && named(name))) return true;
    return [...words(row.首领), ...words(row.核心成员)].some(name => named(name, true));
  }
  // 保留投影已有的列，绝不从全量快照把被别处省略的资料补回去。
  const pick = (rows: unknown) => Object.fromEntries(Object.entries(object(rows)).filter(([id]) => involved(id)));
  return { live: pick(view.势力), archive: pick(view._势力归档) };
}
