import { load } from 'js-yaml';
import { inspectMvuData } from './snapshotGuard';
import { object, type Row } from './contextRows';

const start = '\n<status_current_variable>\n';
const end = '\n</status_current_variable>\n---\n';

// 已序列化的重试点只有对外变量表。只用这份 YAML 对照来源和差异，绝不拿它恢复完整游戏数据。
function read(prompt: string) {
  const text = prompt.replace(/\r\n/g, '\n');
  const open = text.indexOf(start), close = text.lastIndexOf(end);
  if (open < 0 || close <= open) return;
  let data: Row;
  try {
    data = object(load(text.slice(open + start.length, close)));
  } catch { return; }
  const world = object(data.世界).名称, turn = object(data.杂项)._累计回合;
  if (typeof world !== 'string' || typeof turn !== 'number') return;
  return { data, world, turn, header: text.slice(0, open), rules: text.slice(close + end.length) };
}

export function verifyRetryContext(original: string, current: string) {
  const old = read(original), now = read(current);
  if (!old || !now || old.header !== now.header) throw Error('无法识别中断前的 MVU 变量表，请从当前回合重新发起生成。');
  if (old.turn !== now.turn || old.world !== now.world)
    throw Error('中断后已切换世界或回合，不能继续上一场景的生成。');
}

function internal(data: Row) {
  const rename = (r: Row, old: string, key: string) => {
    if (Object.hasOwn(r, old)) { r[key] = r[old]; delete r[old]; }
  };
  rename(data, 'NPC', '在场NPC');
  rename(data, '物品', '背包');
  for (const group of ['在场NPC', '宠物']) {
    for (const actor of Object.values(object(data[group]))) rename(object(actor), '物品', '背包');
  }
  return data;
}

// 老调用方只有已发出去的整段文本。字段顺序和后台立绘变化不构成过期，未知来源仍不可套用。
export function inspectTextSnapshot(original: string, current: string) {
  const old = read(original), now = read(current);
  if (!old || !now || old.header !== now.header) return;
  return { drift: inspectMvuData(internal(old.data), internal(now.data)), rulesChanged: old.rules !== now.rules };
}
