import { sqlite } from '../../platform/sqlite';
import { consumeCheckpoint } from '../chatDb';
import type { AgentMsg, AgentNarrativeSettings, AgentRunInputs } from './agentTypes';
import type { AgentProtocol } from './agentProtocol';
import type { ReadState } from './agentWorkspace';
import { textHash } from './agentWorkspace';

export interface AgentAnchor {
  anchorId: number;
  floorId: number;
  turnCount: number;
  anchorHash: string;
  draftKey: string;
}
export interface AgentSnapshot extends AgentAnchor {
  schema: 1;
  presetName: string;
  round: number;
  toolCalls: number;
  commits: number;
  protocol: AgentProtocol;
  systemIndex: number;
  messages: AgentMsg[];
  inputs: AgentRunInputs;
  settings: AgentNarrativeSettings;
  sampling?: { temperature?: number; top_p?: number; max_tokens?: number; frequency_penalty?: number; presence_penalty?: number; seed?: number };
  files: Record<string, string>;
  reads: Record<string, ReadState>;
  rawCommitted: string;
  driftAttempts: number;
  reviewsDone: number;
  skillUsed: number;
  delegationsUsed: number;
  perSubUsed: Record<string, number>;
  perToolUsed: Record<string, number>;
}

type Ticket = { id: string; revision: number };
export interface AgentMeta extends Ticket {
  updatedAt: number;
  round: number;
  toolCalls: number;
  commits: number;
  anchorId: number;
  floorId: number;
  presetName: string;
  // 老检查点的摘要可能没有草稿标记。不能仅凭楼层号认领它。
  draftKey?: string;
}
export type ClaimedAgent = { meta: AgentMeta; snapshot: AgentSnapshot };
export interface ToolPlan { decisions: ('allow' | 'total' | 'tool')[]; parallelism: 1 | 2 }
export type CheckpointAction =
  | { kind: 'start'; snapshot: AgentSnapshot }
  | { kind: 'peek' }
  | ({ kind: 'save'; snapshot: AgentSnapshot } & Ticket)
  | ({ kind: 'plan'; round: number; tools: string[] } & Ticket)
  | ({ kind: 'claim' | 'finish' | 'discard' } & Ticket);

function request<T>(action: CheckpointAction) {
  return sqlite<T>({ op: 'agent', action });
}
function ticket({ id, revision }: Ticket): Ticket { return { id, revision }; }

export const agentCheckpoints = {
  peek: () => request<AgentMeta | undefined>({ kind: 'peek' }),
  start: (snapshot: AgentSnapshot) => request<AgentMeta>({ kind: 'start', snapshot }),
  save: (meta: Ticket, snapshot: AgentSnapshot) => request<AgentMeta>({ kind: 'save', ...ticket(meta), snapshot }),
  plan: (meta: Ticket, round: number, tools: string[]) => request<ToolPlan>({ kind: 'plan', ...ticket(meta), round, tools }),
  finish: (meta: Ticket) => consumeCheckpoint('agent', 'finish', meta),
  discard: (meta: Ticket) => consumeCheckpoint('agent', 'discard', meta),
  claim: (meta: Ticket) => request<ClaimedAgent>({ kind: 'claim', ...ticket(meta) }),
};

// 只保存工具策略和数值采样。模型路由、密钥、UI 回调及网络请求对象不属于运行快照。
export function checkpointSettings(s: AgentNarrativeSettings, maxRounds: number, maxToolCalls: number): AgentNarrativeSettings {
  return {
    enabled: true, protocol: s.protocol, maxRounds, maxToolCalls, toolToggles: { ...s.toolToggles },
    maxCallsPerTool: s.maxCallsPerTool && { ...s.maxCallsPerTool },
    useTextApi: s.useTextApi, presetName: s.presetName, initialHistoryMsgs: s.initialHistoryMsgs,
    reviewerEnabled: s.reviewerEnabled, reviewerPasses: s.reviewerPasses, parallelDelegates: s.parallelDelegates,
  };
}

interface Floor { id: number; role: string; content: string; raw?: string; agentDraft?: string }
export function isAgentDraft(row: Floor, owner: Pick<AgentMeta, 'floorId' | 'draftKey'>) {
  return !!owner.draftKey && row.id === owner.floorId && row.role === 'assistant' && row.agentDraft === owner.draftKey;
}
export function anchorHash(row?: Floor) {
  return row ? textHash(JSON.stringify([row.id, row.role, row.content, row.raw])) : '';
}

/** 防止重开、编辑末楼或另一个请求占用预留 id 后覆盖当前进度。 */
export function validateResume({ meta, snapshot: s }: ClaimedAgent, rows: Floor[], presetName: string) {
  if (s.schema !== 1 || !s.draftKey || !s.inputs || !s.settings || !s.files || !s.reads ||
      (meta.draftKey !== undefined && s.draftKey !== meta.draftKey) ||
      s.floorId !== meta.floorId || s.anchorId !== meta.anchorId || s.round !== meta.round ||
      s.toolCalls !== meta.toolCalls || s.commits !== meta.commits ||
      s.floorId <= s.anchorId || s.messages?.[s.systemIndex]?.role !== 'system') {
    throw new Error('检查点格式不兼容，请放弃本次续写。');
  }
  if (s.presetName !== presetName.trim()) throw new Error('请先切回原来的 Agent 正文预设。');
  const anchor = rows.find(m => m.id === s.anchorId);
  if ((s.anchorId > 0 && !anchor) || (s.anchorHash && anchorHash(anchor) !== s.anchorHash) ||
      rows.some(m => m.id > s.anchorId && !isAgentDraft(m, s))) {
    throw new Error('当前楼层或输入已改变，已阻止续写以保护现有进度。');
  }
}
