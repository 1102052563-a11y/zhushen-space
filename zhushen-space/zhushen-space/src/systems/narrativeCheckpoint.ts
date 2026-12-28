import { sqlite } from '../platform/sqlite';
import { consumeCheckpoint } from './chatDb';
import { anchorHash } from './turnFingerprint';

interface Anchor {
  anchorId: number;
  floorId: number;
  turnCount: number;
  presetName: string;
  draftKey: string;
}

export interface NarrativeSnapshot extends Anchor {
  schema: 1;
  userText: string;
  anchorHash: string;
  settlementParty?: string[];
  messages: { role: string; content: string }[];
  stream: boolean;
  prefilledOpenThink: boolean;
}
type Ticket = { id: string; revision: number };
export interface NarrativeMeta extends Anchor, Ticket { updatedAt: number }
export interface NarrativeClaim { meta: NarrativeMeta; snapshot: NarrativeSnapshot }
export type NarrativeAction =
  | { kind: 'start'; snapshot: NarrativeSnapshot }
  | { kind: 'peek' }
  | ({ kind: 'claim' | 'finish' | 'discard' } & Ticket);

function send<T>(action: NarrativeAction) {
  return sqlite<T>({ op: 'narrative', action });
}
const ticket = ({ id, revision }: Ticket) => ({ id, revision });

export const narrativeCheckpoints = {
  start: (snapshot: NarrativeSnapshot) => send<NarrativeMeta>({ kind: 'start', snapshot }),
  peek: () => send<NarrativeMeta | null>({ kind: 'peek' }),
  claim: (meta: Ticket) => send<NarrativeClaim>({ kind: 'claim', ...ticket(meta) }),
  finish: (meta: Ticket) => consumeCheckpoint('finish', meta),
  discard: (meta: Ticket) => consumeCheckpoint('discard', meta),
};

interface Floor { id: number; role: string; content: string; raw?: string; narrativeDraft?: string }

export function isNarrativeDraft(row: Floor | undefined, job: Anchor) {
  return row?.id === job.floorId && row.role === 'assistant' && !!job.draftKey && row.narrativeDraft === job.draftKey;
}

// 仅同一末楼的未结算草稿允许重写。重试沿用已组装的文本，不重做掷骰、计回合及一次性提示词消费。
export function validateNarrative<T extends Floor>({ meta, snapshot: s }: NarrativeClaim,
  rows: readonly T[], turn: number, preset: string): T {
  if (s.schema !== 1 || !s.draftKey || s.floorId <= s.anchorId || meta.floorId !== s.floorId ||
      meta.anchorId !== s.anchorId || meta.draftKey !== s.draftKey || meta.turnCount !== s.turnCount ||
      meta.presetName !== s.presetName || !s.messages?.length || s.messages[0]?.role !== 'system' ||
      !s.messages.every(m => ['system', 'user', 'assistant'].includes(m.role) && typeof m.content === 'string')) {
    throw new Error('正文检查点格式不兼容，请放弃此次重试。');
  }
  if (preset.trim() !== s.presetName) throw new Error('请先切回原来的正文预设。');
  const end = rows.length - 1;
  const input = rows[end - (rows[end] && isNarrativeDraft(rows[end], s) ? 1 : 0)];
  if (!input || turn !== s.turnCount || input.role !== 'user' || input.id !== s.anchorId ||
      anchorHash(input) !== s.anchorHash || rows.some(row => row.id > s.anchorId && !isNarrativeDraft(row, s))) {
    throw new Error('当前回合、玩家输入或末楼已经改变，已阻止重复写入。');
  }
  return input;
}

export function narrativeDraft<T extends Floor>(rows: T[], job: Anchor, draft: T): T[] {
  if (!isNarrativeDraft(draft, job)) return rows;
  const last = rows[rows.length - 1];
  if (last && isNarrativeDraft(last, job)) return [...rows.slice(0, -1), draft];
  if (last?.role !== 'user' || last.id !== job.anchorId) return rows;
  return [...rows, draft];
}
