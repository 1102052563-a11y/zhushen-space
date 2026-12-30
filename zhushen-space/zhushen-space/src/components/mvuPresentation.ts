import { readMvuEnvelope } from '../systems/mvu/envelope';
import { publicMvuPath } from '../systems/mvu/publicPaths';

type Data = Record<string, unknown>;
const object = (v: unknown): v is Data => !!v && typeof v === 'object' && !Array.isArray(v);

// 按原序保留空位。旧楼没有合法补丁时只展示已保存的诊断，不影响代码查看和人工修改。
export function readIssueRows(code: string, separate: boolean): unknown[] {
  try {
    const { patch } = readMvuEnvelope(code, separate ? 'separate' : 'joint');
    return Array.isArray(patch) ? patch : [];
  } catch { return []; }
}

function compareField(message: string, rows: Data[]) {
  // 仅采用诊断明确给出的建议，且该组须有唯一一条指令能印证原值。
  const pair = /([\p{L}_]{1,12})为「([^」]{1,64})」，(?:请核对是否应为|建议改为|应为)「([^」]{1,64})」/u.exec(message);
  const field = pair?.[1] ?? /请核对「([^」]{1,32})」/.exec(message)?.[1];
  if (!field) return;
  const matches: { label: string; original: string }[] = [];
  for (const row of rows) {
    const value = row.value;
    const key = typeof row.path === 'string' ? row.path.split('/').at(-1) : undefined;
    const fields = object(value) ? value : key && row.op === 'replace' ? { [key]: value } : {};
    for (const [label, v] of Object.entries(fields)) {
      const root = typeof row.path === 'string' ? row.path.split('/')[1] : '';
      if (!label || (field !== label && !(pair && root && field === root + label))) continue;
      if (typeof v !== 'string' && typeof v !== 'number' && typeof v !== 'boolean') continue;
      const original = String(v);
      if (!original.trim() || original.length > 64 || (pair && original !== pair[2])) continue;
      matches.push({ label, original });
    }
  }
  if (matches.length !== 1) return;
  const { label, original } = matches[0];
  if (pair && original !== pair[3]) return { original, label: '建议' + label, value: pair[3] };
  return { original, label: '核对字段', value: label };
}

export function describeIssue(reason: string, indices: number[], patch: unknown[]) {
  const paths: { number: number; path: string; operation: string }[] = [];
  const rows: Data[] = [];
  for (const index of indices) {
    const raw = patch[index];
    if (!object(raw)) continue;
    const row: Data = typeof raw.path === 'string' ? { ...raw, path: publicMvuPath(raw.path) } : raw;
    rows.push(row);
    if (typeof row.path === 'string' && row.path)
      paths.push({ number: index + 1, path: row.path, operation: typeof row.op === 'string' ? row.op : '' });
  }
  // 完整诊断和关联路径始终可查。标题优先放原因，避免一大串编号遮住问题。
  const message = reason.replace(/^\/[^\n]*? · /, '').replace(/^MVU [^：\n]{1,20}更新失败：/, '').trim() || reason;
  const comparison = compareField(message, rows);
  const sentence = message.match(/^([^。\n]{1,50})[。\n]/)?.[1];
  const title = sentence || (message.length > 56 ? '请核对本组更新' : message);
  const detail = sentence ? message.slice(sentence.length + 1).trim() : title === message ? '' : message;
  return { title, detail, comparison, paths };
}
