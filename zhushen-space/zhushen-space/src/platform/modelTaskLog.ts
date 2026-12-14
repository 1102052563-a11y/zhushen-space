import type { ModelKind, TaskStatus, TaskSummary } from './modelTasks';

// 设备日志与更新偏好一样留在 WebView，独立于 SQLite 游戏状态、存档和迁移包。
export const TASK_LOG_KEY = 'lunhui-desktop-model-log-v1';
export const TASK_HISTORY_LIMIT = 100;
export const categories = ['正文前置', '主角演化', '物品演化', 'NPC演化', '队伍演化', '任务演化', '势力演化', '地图演化', '领地演化', '叙事记忆', '频道', '文本翻译', '编年史', '数据库推进', '技能', '装备工艺', '品级进阶', '生图提示词'];
const kinds: readonly ModelKind[] = ['narrative', 'agent', 'background', 'auxiliary'];
const pending: readonly TaskStatus[] = ['authorizing', 'queued', 'running', 'receiving'];
const stages: readonly TaskStatus[] = [...pending, 'completed', 'cancelled', 'failed', 'interrupted', 'paused'];

// performance.now() 的原点在重新打开页面后改变，磁盘上只保留墙钟时间和毫秒差。
interface RecordV1 {
  id: number;
  kind: ModelKind;
  category?: string;
  stage: TaskStatus;
  attempts: number;
  createdAt: number;
  endedAt: number;
  waitMs?: number;
  firstByteMs?: number;
}

function natural(value: number, max: number) {
  return Number.isSafeInteger(value) && value >= 0 && value <= max;
}

// 读写使用同一组白名单。尤其不能把来自本机旧记录的其他字段、自由文本带入导出文件。
function checked(row: RecordV1): RecordV1 | undefined {
  if (!row || !natural(row.id, 0xffffffff) || !row.id || !kinds.includes(row.kind) ||
    !stages.includes(row.stage) || !natural(row.attempts, 0xffffffff) ||
    !natural(row.createdAt, 8.64e15) || !natural(row.endedAt, 8.64e15)) return;
  const { id, kind, stage, category, attempts, createdAt, endedAt, waitMs, firstByteMs } = row;
  const total = endedAt - createdAt;
  if (total < 0 || (waitMs !== undefined && !natural(waitMs, total)) ||
    (firstByteMs !== undefined && (waitMs === undefined || !natural(firstByteMs, total - waitMs)))) return;
  return { id, kind, stage, attempts, createdAt, endedAt, waitMs, firstByteMs,
    category: category && categories.includes(category) ? category : undefined };
}

/** 正在运行的任务只写入最后一次观察到的时间，中断时不会计入离线时长。 */
export function encodeTaskLog(tasks: readonly TaskSummary[], pretty = false) {
  const now = performance.now();
  const records: RecordV1[] = [];
  for (const task of tasks.slice(0, TASK_HISTORY_LIMIT)) {
    const { id, kind, stage, category, attempts, created, createdAt, started, firstByte } = task;
    const waitMs = started === undefined ? undefined : Math.round(started - created);
    const row = checked({
      id, kind, stage, category, attempts, createdAt, waitMs,
      endedAt: task.endedAt ?? createdAt + Math.round(now - created),
      firstByteMs: waitMs === undefined || firstByte === undefined ? undefined : Math.round(firstByte - created) - waitMs,
    });
    if (row) records.push(row);
  }
  return JSON.stringify({ schema: 1, records }, null, pretty ? 2 : undefined);
}

export function decodeTaskLog(raw: string | null): TaskSummary[] {
  if (!raw || raw.length > 64 * 1024) return [];
  let value;
  try { value = JSON.parse(raw); } catch { return []; }
  if (value?.schema !== 1 || !Array.isArray(value.records)) return [];
  const seen = new Set<number>();
  const history: TaskSummary[] = [];
  for (const input of value.records.slice(0, TASK_HISTORY_LIMIT)) {
    const row = checked(input);
    if (!row || seen.has(row.id)) continue;
    const { id, kind, stage, category, attempts, createdAt, endedAt, waitMs, firstByteMs } = row;
    seen.add(id);
    // 旧任务仅作为历史展示，不复活取消回调，也不重发请求。
    history.push({
      id, kind, category, attempts, createdAt, endedAt, cancellable: false,
      stage: pending.includes(stage) ? 'interrupted' : stage,
      created: 0, started: waitMs, ended: endedAt - createdAt,
      firstByte: firstByteMs === undefined ? undefined : (waitMs ?? 0) + firstByteMs,
    });
  }
  return history;
}
