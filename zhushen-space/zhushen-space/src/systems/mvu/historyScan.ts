import type { ChatMessage } from '../chatMessage';
import type { MessageWindow, WindowQuery } from '../messageWindow';
import { publicMvuText } from './publicPaths';

export const historyLabels = {
  error: '报错', check: '待核对', fixed: '已修复', recorded: '无提示', missing: '未记录',
} as const;
type Status = keyof typeof historyLabels;
type Finding = { status: Status; reasons: string[] };
export interface HistoryScan {
  version: string;
  archived: number;
  counts: Record<Status, number>;
  rows: (Finding & { id: number; ordinal: number })[];
}

function line(value: unknown) {
  if (typeof value !== 'string') return '';
  const text = publicMvuText(value.slice(0, 512)).replace(/\s+/g, ' ').trim()
    .replace(/https?:\/\/\S+|(?:bearer\s+|sk-)[\w.-]+/gi, '（已隐藏）');
  return text.length > 160 ? text.slice(0, 160) + '…' : text;
}

function lines(values: unknown): string[] {
  return Array.isArray(values) ? values.map(line).filter(Boolean) : [];
}

// 只解释该楼保存的诊断和回执。旧代码没有执行结果时，不能靠重放或当前面板反推。
export function inspectMvuRecord(mvu: ChatMessage['mvu']): Finding {
  if (!mvu) return { status: 'missing', reasons: ['此楼没有保存 MVU 记录。'] };
  const errors: string[] = [], checks: string[] = [], repairs: string[] = [];
  const pending = line(mvu.pending);
  if (pending) errors.push('未应用 · ' + pending);
  if (Array.isArray(mvu.issues)) {
    for (const issue of mvu.issues) {
      const reason = line(issue?.reason);
      if (!reason) continue;
      const failed = issue.level === '拦截' || issue.level === '跳过';
      (failed ? errors : checks).push([line(issue.code), line(issue.module), line(issue.level), reason].filter(Boolean).join(' · '));
    }
  }
  const { receipt, correction, retry } = mvu;
  checks.push(...lines(receipt?.checks), ...lines(receipt?.gaps).map(s => '档案缺项 · ' + s));
  if (!pending) {
    repairs.push(...lines(receipt?.repairs).map(s => '本地处理 · ' + s));
    if (correction?.accepted === true && ['纠错', 'AI 修复', '续写'].includes(correction.kind)) {
      repairs.push(['AI ' + (correction.kind === 'AI 修复' ? '修复' : correction.kind) + '已采纳', line(correction.reason)].filter(Boolean).join(' · '));
    }
    if (Array.isArray(retry?.indices) && retry.indices.length && line(retry.response)) {
      repairs.push(retry.manual ? '人工重算已应用' : '分组重算已应用');
    } else if (line(mvu.appliedCode) && mvu.appliedCode !== mvu.code) {
      repairs.push('人工修正已应用');
    }
  }
  if (errors.length || checks.length || repairs.length) {
    return {
      status: errors.length ? 'error' : checks.length ? 'check' : 'fixed',
      reasons: Array.from(new Set([...errors, ...checks, ...repairs])),
    };
  }
  const changes = lines(receipt?.changes);
  if (changes.length && Array.isArray(receipt?.checks) && Array.isArray(receipt?.gaps)) {
    return { status: 'recorded', reasons: ['回执未列出问题 · ' + changes[0]] };
  }
  return { status: 'missing', reasons: ['未保存可判定的结算结果。仅凭代码无法判断是否生效。'] };
}

// 读取独立的存档窗口，保持界面当前加载范围不变。每次只保留一页消息和诊断摘要。
export async function scanMvuHistory(
  read: (request: WindowQuery) => Promise<MessageWindow>,
  archive: () => Promise<readonly { role: string }[]>,
  active: () => boolean,
  progress: (done: number, total: number) => void,
  expected?: string,
): Promise<HistoryScan> {
  const counts = { error: 0, check: 0, fixed: 0, recorded: 0, missing: 0 };
  const rows: HistoryScan['rows'] = [];
  const archived = (await archive()).reduce((n, m) => n + Number(m?.role === 'assistant'), 0);
  let start = 0, total: number | undefined;
  while (active()) {
    const page = await read({ start, expected, countUsers: false });
    if (!active()) break;
    if ((expected !== undefined && page.version !== expected) || (total !== undefined && total !== page.total)
      || page.start !== start || (!page.rows.length && start < page.total)) throw new Error('对话已变化，请重新扫描。');
    expected = page.version;
    total = page.total;
    for (const message of page.rows) {
      if (message.role !== 'assistant' || message.narrativeDraft) continue;
      const finding = inspectMvuRecord(message.mvu);
      counts[finding.status]++;
      rows.push({ ...finding, id: message.id, ordinal: rows.length + 1 });
    }
    start += page.rows.length;
    progress(start, total);
    if (start === total) return { version: expected, archived, rows: rows.reverse(), counts };
  }
  throw new Error('已停止扫描。');
}
