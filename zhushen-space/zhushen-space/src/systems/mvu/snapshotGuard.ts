import { equal, type Data } from './castFields';
import type { VerifiedPatch } from './protocol';
import { publicMvuPath } from './publicPaths';

type Snapshot = { data: Data; rules: string };

// 诊断只显示内置字段与系统编号。自定义变量、角色姓名、装备名等自由键不进入错误信息。
const roots = /^(?:主角|主角档案|基础属性|杂项|世界|背包|装备|技能|天赋|限时状态|任务|在场NPC|宠物|势力|能量条|自定义变量|_面板已结算|_离场NPC|_离场原卡编号|交易事件)$/;
const field = /^(?:名称|时间|天气|地点|当地货币名?|生命值|生命上限|法力值|法力上限|理智值|乐园币|灵魂钱币|主神奖励点|世界之源|数量|耐久|槽位|已装备|已锁定|锁定字段|_锁定|_主角锁定|_属性锁定|_累计回合|_世界阶位|_数值|在场|HP|EP|外观|状态|进度|等级|阶位|背包|生图提示词|生图标签)$/;
const id = /^(?:[CG]\d{1,12}|I_[BCG]\d{1,12}_\d{1,12}|T_\d{1,12})$/;
function label(path: string[]) {
  if (!roots.test(path[0])) return '其他变量';
  const result = [path[0]];
  for (const part of path.slice(1)) {
    const profile = result.length === 2 && (path[0] === '在场NPC' || path[0] === '宠物') &&
      /^(?:_已有小传|契约者编号|_心声回合|_好友|好感度|关系|性格|附加信息|_自主行动)$/.test(part);
    if (path[0] === '自定义变量' || !(field.test(part) || id.test(part) || profile)) break;
    result.push(part);
  }
  return publicMvuPath('/' + result.join('/'));
}

// 上一轮的肖像和装备配图可能在本轮等待接口时回写。只允许确切容器内的只读显示标记变化。
// 不能笼统忽略下划线字段，战斗配置、回合、所有权、档案锁及面板已结算记录都参与核对。
function displayOnly(path: string[]) {
  const [root, key, child] = path;
  if (path.length === 2 && root === '主角档案') return /^_(有立绘|立绘标签|立绘提示词|立绘外观)$/.test(key);
  if (path.length === 3 && (root === '背包' || root === '装备')) return child === '_有图片';
  if (root === '在场NPC' || root === '宠物') {
    if (path.length === 3) return /^_(有头像|头像标签|头像提示词)$/.test(child);
    return path.length === 5 && child === '背包' && path[4] === '_有图片';
  }
  return false;
}

export function inspectMvuData(before: Data, now: Data) {
  const blocked = new Set<string>();
  const changes: string[][] = [];
  const tags = new Set<string>();
  function visit(a: unknown, b: unknown, path: string[]) {
    if (a === b || displayOnly(path)) return;
    // 旧楼的主线没有一次性“下一环”输入框。仅兼容新加的空值，不放过真实的路线变化。
    if (path.length === 3 && path[0] === '任务' && /^T_\d+$/.test(path[1]) && path[2] === '下一环' &&
        a === undefined && b === null) return;
    if (typeof a === 'string' && typeof b === 'string' &&
        ((path.length === 2 && path[0] === '主角档案' && path[1] === '生图提示词') ||
         (path.length === 3 && (path[0] === '在场NPC' || path[0] === '宠物') &&
          /^[CG]\d{1,12}$/.test(path[1]) && path[2] === '生图标签'))) {
      tags.add('/' + path.join('/'));
      return;
    }
    // 数组顺序有意义，字典的插入顺序无关。整行增删不能按单个图片字段放行。
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
        visit(Object.hasOwn(a, k) ? Reflect.get(a, k) : undefined,
          Object.hasOwn(b, k) ? Reflect.get(b, k) : undefined, [...path, k]);
      }
    } else if (!equal(a, b)) {
      changes.push(path);
      if (blocked.size < 3) blocked.add(label(path));
    }
  }
  if (!equal(before, now)) visit(before, now, []);
  return { conflict: [...blocked].join('、'), tags, changes };
}

// 这里仅用于有原始快照的实时生成。重 Roll、确认预览和载入旧档不做跨快照合并。
export function boundaryChange(changes: string[][]) {
  const found = changes.find(([root, key]) =>
    (root === '世界' && (!key || key === '名称')) ||
    (root === '杂项' && (!key || key === '_累计回合' || key === '_世界阶位')));
  return found && label(found);
}

function related([group, id, field]: string[], [root, key, child]: string[]) {
  const old = group.replace(/^新增/, ''), target = root.replace(/^新增/, '');
  const actor = (k: string) => /^(在场NPC|NPC|返场NPC|_离场NPC|_离场原卡编号|宠物)$/.test(k);
  const bag = (k: string) => /^(物品|背包|装备)$/.test(k);
  const wallet = (k: string, f: string) => (k === '世界' && /^当地货币名?$/.test(f)) ||
    (k === '主角' && /^(乐园币|灵魂钱币|主神奖励点)$/.test(f));
  // 收支变化仍保护对应交易组。天气、人物对话等独立指令无需因此回滚。
  if (old === '_面板已结算') return wallet(target, key) || bag(target) || target === '交易事件' ||
    ['技能', '天赋', '称号', '基础属性', '副职业'].includes(target) || (actor(target) && (child === '背包' || child === '新增物品'));
  if (old === '主角档案' && id === '_主角锁定') return target === '主角' && ['状态','外观'].includes(key);
  if (old === '主角档案' && id === '_锁定') return target === '主角档案' ||
    (target === '世界' && key === '地点') || (target === '主角' && ['等级','阶位'].includes(key)) || target === '限时状态';
  if (old === '基础属性' && id === '_锁定') return target === '基础属性';
  if (old === '世界' && id === '天气' && target === '杂项' && key === '天气特效') return true;
  if (actor(old) && actor(target) && id === key && field?.endsWith('锁定')) return true;
  if (target === '交易事件') return bag(old) || wallet(old, id) ||
    (actor(old) && (!field || /^(姓名|在场|背包|装备)$/.test(field)));
  if (wallet(old, id) && wallet(target, key)) return old === target && (old === '世界' || id === key);
  if (bag(old) && bag(target)) return id === key || key === '-' || field === '槽位' || child === '槽位';
  if (actor(old) && actor(target)) {
    if (root === '新增NPC' || root === '新增宠物' || root === '返场NPC') return !field || field === '姓名' || field === '在场';
    if (id !== key) return false;
    if (!field || field === '姓名' || field === '在场' || !child) return true;
    return field === child || (field === '背包' && child === '新增物品');
  }
  if ((old === '世界' && id === '时间') || (old === '杂项' && id === '轮回历'))
    return (target === '世界' && key === '时间') || (target === '杂项' && key === '轮回历') ||
      target === '任务' || target === '限时状态';
  if (old !== target) return false;
  // 一份任务、技能或装备由多字段组合而成，保守地保护整条记录。
  return !id || !key || key === '-' || id === key;
}

export function changedTarget(changes: string[][], patch: VerifiedPatch) {
  if (!changes.length) return;
  for (const op of patch.operations) {
    for (const path of op.op === 'move' ? [op.from, op.to] : [op.path]) {
      const parts = path.slice(1).split('/').map(k => k.replace(/~1/g, '/').replace(/~0/g, '~'));
      const conflict = changes.find(change => related(change, parts));
      if (conflict) return label(conflict);
    }
  }
}

// 自动提词和 MVU 都可以写生图标签。等协议解析完别名与修复路径，再沿用关联组隔离冲突。
export function changedTag(tags: Set<string>, patch: VerifiedPatch) {
  if (!tags.size) return;
  for (const op of patch.operations) {
    for (const path of op.op === 'move' ? [op.from, op.to] : [op.path]) {
      for (const tag of tags) {
        if (tag === path || tag.startsWith(path + '/') || path.startsWith(tag + '/')) return publicMvuPath(tag);
      }
    }
  }
}

// 预览确认和重 Roll 会整批重放，不在新旧请求之间合并可写字段。
export function snapshotConflict(before: Snapshot, now: Snapshot) {
  if (before.rules !== now.rules) return '更新规则';
  const { conflict, tags } = inspectMvuData(before.data, now.data);
  return conflict || [...tags].slice(0, 3).map(publicMvuPath).join('、');
}
