import type { ChatMessage } from '../systems/chatMessage';
import { sameJson } from '../systems/mvu/moduleRetry';
import { publicMvuOperation, publicMvuText } from '../systems/mvu/publicPaths';
import { storyFacts } from '../systems/storyFacts';
import { readIssueRows } from './mvuPresentation';

type Report = NonNullable<ChatMessage['mvu']>;
type Row = Record<string, unknown>;
const isRow = (x: unknown): x is Row => !!x && typeof x === 'object' && !Array.isArray(x);
const lines = (rows?: string[]) => Array.isArray(rows) ? rows.filter(s => typeof s === 'string' && s.trim()) : [];

// 回执只保留前几条，并可能把余下的数量记在最后一行。提示和空白档案不能算作写入失败。
export function receiptTotal(rows: string[]) {
  const more = rows.at(-1)?.match(/^另有 (\d{1,6}) 项$/);
  return rows.length + (more ? Number(more[1]) - 1 : 0);
}

export function diagnosisSummary(result: Report, issues: number) {
  const receipt = result.pending ? undefined : result.receipt;
  const checks = lines(receipt?.checks).map(publicMvuText);
  const local = receiptTotal(lines(receipt?.repairs));
  const automatic = result.correction?.accepted === true && ['续写', '纠错'].includes(result.correction.kind) && !result.pending;
  const hasCode = [result.code, result.appliedCode].some(code => typeof code === 'string' && !!code.trim());
  const hasReceipt = !!lines(receipt?.changes).length && Array.isArray(receipt?.checks) && Array.isArray(receipt?.gaps);
  const hasRepair = !result.pending && (automatic || local > 0 || result.correction?.accepted === true || !!result.retry
    || !!result.edited || (!!result.appliedCode && result.appliedCode !== result.code));
  return {
    issues: issues || (result.pending ? 1 : 0), checks, review: receiptTotal(checks),
    gaps: receiptTotal(lines(receipt?.gaps)), local, automatic, hasCode, hasReceipt, hasRepair,
  };
}

// 只引用本楼可见的正文，按具体物品、任务或人物查找。没有命中时保留校验原话。
export function storyLines(story: string) {
  return storyFacts(story)
    .replace(/<(?:UpdateVariable|state|think|thinking|analysis|JSONPatch)\b[\s\S]*$/i, '')
    .replace(/<[^>]*>/g, ' ').replace(/[*#]/g, '')
    .split(/(?<=[。！？!?])|\n/).map(s => s.trim()).filter(Boolean);
}

export function relatedLine(reason: string, story: string[]) {
  const subject = /([\p{Script=Han}]{2,10})的说法带有保留/u.exec(reason)?.[1]
    ?? /「([^」\n]{2,60})」/.exec(reason)?.[1]
    ?? /(?:请核对)?([^ ·/，。]{2,20})(?: 可能已离开|的生死状态)/.exec(reason)?.[1];
  if (!subject) return;
  const base = subject.replace(/[（(][^）)]*[）)]$/, '');
  const names = [subject, base, base.replace(/^(?:半|一)[领件瓶张枚卷块]/, '')].filter(s => s.length >= 2);
  const matches = story.filter(line => names.some(name => line.includes(name)));
  const verb = /交出|扣除/.test(reason) ? /接过|收下|还给|交还|赠送|转交|用尽|交给|递来/
    : /进度|任务/.test(reason) ? /确认|拒绝|回绝|完成|证实|没看清|不确定/ : undefined;
  const line = (verb && matches.find(s => verb.test(s))) || matches[0];
  if (!line) return;
  const start = Math.max(0, line.indexOf(names.find(s => line.includes(s))!) - 46);
  return (start ? '…' : '') + line.slice(start, start + 116) + (line.length > start + 116 ? '…' : '');
}

function displayOp(raw: unknown) {
  if (!isRow(raw)) return '无对应指令';
  const value = publicMvuOperation(raw);
  const op = value.op;
  const path = typeof value.path === 'string' ? value.path : '';
  if (op === 'move') return '移动 · ' + String(value.from) + ' → ' + String(value.to);
  if (op === 'remove') return '移除 · ' + path;
  const verb = op === 'replace' ? '设为' : op === 'delta' ? '增减' : op === 'insert' ? '新增' : '操作';
  const formatted = JSON.stringify(value.value) ?? '缺少值';
  return verb + ' · ' + path + '　' + formatted;
}

// 长对象从不同的第一个字附近截取，避免前后两列都只显示相同的开头。
function context(text: string, offset: number) {
  if (text.length <= 148) return text;
  const start = Math.max(0, Math.min(offset - 42, text.length - 148));
  return (start ? '…' : '') + text.slice(start, start + 148) + (text.length > start + 148 ? '…' : '');
}

// 展示的是指令的修改，实际库存和金额以提交后的回执为准。分组重算从原整楼比较，避免错位。
export function operationDiff(result: Report) {
  if (result.pending) return [];
  const oldCode = result.appliedCode ? result.code : result.retry?.original ??
    (result.correction?.accepted ? result.correction.original : undefined);
  const newCode = result.appliedCode || result.code;
  if (!oldCode || !newCode || oldCode === newCode) return [];
  const before = readIssueRows(oldCode, true), after = readIssueRows(newCode, true);
  if (!before.length || before.length !== after.length) return [];
  const skipped = new Set(Array.isArray(result.issues) ? result.issues.flatMap(e => e?.indices ?? []) : []);
  return before.flatMap((row, i) => {
    if (skipped.has(i) || sameJson(row, after[i])) return [];
    const left = displayOp(row), right = displayOp(after[i]);
    if (left === right) return [];
    let offset = 0;
    while (offset < left.length && left[offset] === right[offset]) offset++;
    return [{ ordinal: i + 1, before: context(left, offset), after: context(right, offset) }];
  });
}

export function reviewText(message: string) {
  const note = publicMvuText(message);
  return note.includes(' · ') ? note.slice(note.indexOf(' · ') + 3) : note;
}
