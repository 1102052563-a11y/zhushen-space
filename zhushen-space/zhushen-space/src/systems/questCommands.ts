import { lenientJsonParse } from './stateParser';

type Row = Record<string, unknown>;
const object = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const columns: Record<string, string[]> = {
  '0': ['id', 'taskId', '编号', '任务编号', '任务ID'], '1': ['name', 'title', '名称', '任务名', '任务名称', '标题'],
  '2': ['desc', 'description', 'goal', '任务描述', '描述', '目标', '任务目标'], '3': ['reward', '奖励', '成功奖励'],
  '4': ['penalty', '惩罚', '失败惩罚'], '5': ['status', '状态', '任务状态'], kind: ['type', '类型', '任务类型', '线别'],
  startTime: ['开始时间'], endTime: ['截止时间', '结束时间', 'deadline'], progress: ['进度', '当前进度'],
  rings: ['分环', '环节', '任务环', '阶段'], currentRing: ['当前环'], finale: ['终局', '终局目标'],
  evidence: ['证据', '引用'], rating: ['评分', '评级'], summary: ['总结', '行为总结'], sourceEvent: ['来源事件'],
};
const ringFields = {
  idx: ['序号', '环号'], goal: ['目标', '任务目标'], status: ['状态'], hint: ['提示'],
  reward: ['奖励'], penalty: ['惩罚'], optional: ['可选'], startTime: ['开始时间'], endTime: ['截止时间', '结束时间'],
};
function mapFields(row: Row, aliases: Record<string, string[]>) {
  const mapped = { ...row };
  for (const [dest, names] of Object.entries(aliases)) {
    for (const alias of names) {
      if (!Object.hasOwn(row, alias)) continue;
      if (Object.hasOwn(mapped, dest) && mapped[dest] !== row[alias]) throw Error('任务字段重复且不一致：' + dest);
      mapped[dest] = row[alias];
      delete mapped[alias];
    }
  }
  return mapped;
}

// 仅拼接括号中的完整指令。引号内的换行、分号与括号不作为命令边界。
export function miscCommandLines(reply: string) {
  const blocks = [...reply.matchAll(/<upstore\s*>([\s\S]*?)<\/upstore\s*>/gi)];
  const parts = blocks.length ? blocks.map(b => b[1]) : [reply];
  const lines: string[] = [];
  for (const part of parts) {
    let quote = '', start = 0, depth = 0;
    for (let i = 0; i < part.length; i++) {
      const c = part[i];
      if (quote) {
        if (c === '\\') i++;
        else if (c === quote) quote = '';
      } else if (c === '"' || (c === "'" && depth > 0)) quote = c;
      else if (c === '(') depth++;
      else if (c === ')' && depth) depth--;
      else if (!depth && (c === '\n' || c === ';' || c === '；')) {
        const line = part.slice(start, i).trim();
        if (line) lines.push(line);
        start = i + 1;
      }
    }
    const tail = part.slice(start).trim();
    if (tail) lines.push(tail);
  }
  return lines;
}

export function parseQuestCommand(line: string) {
  const m = /^(set|add|de|ringAdvance|setTask|addTask|updateTask)\s*\(([\s\S]*)\)$/i.exec(line);
  if (!m) return;
  const verb = m[1].toLowerCase();
  const args = lenientJsonParse('[' + m[2] + ']');
  if (!Array.isArray(args) || !args.length || args.length > 2) return;
  const explicit = typeof args[0] === 'string';
  if (!explicit && args.length > 1) return;
  const raw = explicit ? args[1] ?? {} : args[0];
  if (!object(raw) || (verb === 'de' && (!explicit || args.length !== 1))) return;
  const data = mapFields(raw, columns);
  const id = explicit ? args[0] : data['0'];
  if (typeof id !== 'string' || !/^T_\d+$/.test(id)) return;
  if (explicit && data['0'] !== undefined && data['0'] !== id) throw Error('任务编号与指令目标不一致');
  data['0'] = id;
  if (Array.isArray(data.rings)) data.rings = data.rings.map(row => object(row) ? mapFields(row, ringFields) : row);
  const op = verb === 'ringadvance' ? 'ringAdvance' : verb === 'de' ? 'de'
    : verb === 'set' || verb === 'settask' || verb === 'addtask' ? 'set' : 'add';
  return { op, id, data };
}
