import type { ChatMessage } from './chatMessage';
import { actualLines, settlementPresentation } from './settlementView';

type Row = Pick<ChatMessage, 'role' | 'content' | 'settlementReceipt'>;

// 只投影已经核定的历史楼。原文、重放输入、存档哈希和结算指令仍使用原始内容。
export function historyText(row: Row, text = row.content) {
  const receipt = row.settlementReceipt;
  if (row.role !== 'assistant' || !receipt || !text?.includes('<世界结算>') || !text.includes('</世界结算>')) return text;
  const posted = settlementPresentation(text, receipt);
  if (!posted.receipt || typeof receipt.world !== 'string' || !receipt.world.trim() ||
      !receipt.actual.length || !receipt.actual.every(line => typeof line === 'string')) return text;
  const { plan } = posted.receipt;
  const source = Number.isFinite(receipt.source) ? receipt.source : plan.worldSource;
  const { balances, other } = actualLines(receipt.actual);
  // 不把计划金额、差异说明、当时余额或扣除升级附加后的分项当成第二笔收入。
  const changes = balances.map(line => line.name + ' ' + line.change.replaceAll(',', ''));
  const extras = other.filter(line => /^(?:入包|烙印等级|生命)\s/.test(line));
  const facts = ['综合评级 ' + plan.grade, '离场世界之源 ' + source + '%', ...changes, ...extras];
  const receiptText = '【' + receipt.world + '·清算实收】' + facts.join('，') +
    '。如与正文描述冲突，以本回执为准。已入账，不重复结算。';
  const outstanding = (Array.isArray(receipt.notes) ? receipt.notes : []).filter(line => typeof line === 'string' &&
    line.startsWith('未定量的任务约定，按剧情核对：') && !/技能|熟练度|天赋|等级|属性点/.test(line))
    .map(line => line.slice('未定量的任务约定，按剧情核对：'.length)).slice(0,4);
  const contracts = outstanding.length ? '任务约定原文（当时未定量，未计入本次清算实收，须核对既有发放记录后处理）' + outstanding.join('、') : '';
  return [posted.text, receiptText, contracts].filter(Boolean).join('\n\n');
}
