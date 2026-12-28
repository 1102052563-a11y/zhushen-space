import { hiddenArchivePath } from './privateCast';
import { itemView } from './inventory';
import { useItems } from '../../store/itemStore';
import { useGame } from '../../store/gameStore';
import { useMisc } from '../../store/miscStore';
import { usePlayer } from '../../store/playerStore';
import { useResource } from '../../store/resourceStore';
import { useVariables } from '../../store/variableStore';
import { record, row, type Data } from './nativePatch';

// 在原生模式下，下一条 delta 必须从实际值开始，不能从其他模式提供给模型的截断值开始。
export function addNativeFields(data: Data) {
  const p = usePlayer.getState().profile, stats = useGame.getState().player;
  Object.assign(row(data.主角), { 生命值: stats.hp, 法力值: stats.mp, 生命上限: stats.maxHp, 法力上限: stats.maxMp,
    姓名: p.name, 阶位: p.tier, 外观: p.appearance, 状态: p.status });
  const world = useMisc.getState();
  Object.assign(row(data.世界), { 名称: world.worldName, 地点: p.location, 天气: world.weather, 时间: world.worldTime });
  for (const r of useResource.getState().resources) {
    const entry = row(data.能量条)[r.id];
    if (record(entry)) entry.当前值 = r.cur;
  }
  const bag = row(data.背包), gear = row(data.装备);
  for (const it of useItems.getState().items) {
    if (!Object.hasOwn(bag, it.id) && !Object.hasOwn(gear, it.id) && (!Number.isSafeInteger(it.quantity) || it.quantity < 0))
      Object.defineProperty(bag, it.id, { enumerable: true, configurable: true, writable: true, value: itemView(it) });
  }
  const custom = row(data.自定义变量);
  for (const v of useVariables.getState().variables) {
    if (v.key.startsWith('_') && v.key !== '__proto__') custom[v.key] = v.value;
  }
  // 额外字段只能挂在变量数据上，不允许穿过继承属性、创建失效的 ID 或覆盖新版本已支持的字段。
  for (const { keys, value } of world.nativeMvuFields ?? []) {
    if (!keys.length || hiddenArchivePath(keys) || keys.some(k => ['__proto__','constructor','prototype'].includes(k))) continue;
    const parent = keys.slice(0, -1).reduce<unknown>((v, k) =>
      record(v) && Object.hasOwn(v, k) ? v[k] : undefined, data);
    const key = keys[keys.length - 1];
    if (record(parent) && !Object.hasOwn(parent, key)) parent[key] = structuredClone(value);
  }
}

// 单独保存未绑定到任何面板的 JSON 数据。只存新增的扩展键，不复制人物、物品或整个快照。
export function saveNativeFields(before: Data, after: Data) {
  const extra = new Map<string, string[]>();
  for (const { keys } of useMisc.getState().nativeMvuFields ?? []) extra.set(JSON.stringify(keys), keys);
  function find(old: Data, next: Data, parent: string[]) {
    for (const [k, v] of Object.entries(next)) {
      if (!Object.hasOwn(old, k)) {
        const keys = [...parent, k];
        if (!parent.length || !['副职业','能量条','在场NPC','宠物','任务','势力','背包','技能','装备','天赋','称号','限时状态'].includes(parent.at(-1)!))
          extra.set(JSON.stringify(keys), keys);
      } else if (record(v) && record(old[k])) find(old[k], v, [...parent, k]);
    }
  }
  find(before, after, []);
  const nativeMvuFields = [...extra.values()].flatMap(keys => {
    if (hiddenArchivePath(keys)) return [];
    const value = keys.reduce<unknown>((v, k) => record(v) && Object.hasOwn(v, k) ? v[k] : undefined, after);
    return value === undefined || (keys[0] === '自定义变量' && keys.length === 2 &&
      ['string','boolean','number'].includes(typeof value)) ? [] : [{ keys, value: structuredClone(value) }];
  });
  if (extra.size) useMisc.setState({ nativeMvuFields });
}
