import { create } from 'zustand';
import { persist } from '../platform/persist';
import { lzStorage } from '../systems/compressedStorage';
import { readStudios, type Studio } from '../systems/advisorDraft';

// 局外对话按存档保留，不并入正文消息或剧情记忆。沿用旧版键和提案序号。
export const ADVISOR_KEY = 'drpg-advisor';
export const ADVISOR_CAP = 40;

export interface AdvisorMsg {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  ts: number;
  world?: string;
  turn?: number;
  applied?: number[];
}

interface AdvisorState {
  studios: Record<string, Studio>;
  resetSession(): void;
  msgs: AdvisorMsg[];
  draft: string;
  withStory: boolean;
  setWithStory(enabled: boolean): void;
  setDraft(text: string): void;
  push(role: AdvisorMsg['role'], content: string, world: string, turn?: number): number;
  commitExchange(question: string, answer: string, world: string, turn: number): void;
  markApplied(msgId: number, cardIdx: number): void;
  clear(): void;
}

const isIndex = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

// 旧档没有世界、回合和草稿。只恢复可识别的字段，避免把上一局的字段或方法带入本档。
function readSession(value: unknown) {
  const saved = value as Partial<AdvisorState> | null;
  const msgs: AdvisorMsg[] = [];
  const seen = new Set<number>();
  if (Array.isArray(saved?.msgs)) {
    for (const row of saved.msgs.slice(-ADVISOR_CAP)) {
      if (!isIndex(row?.id) || seen.has(row.id) ||
          (row.role !== 'user' && row.role !== 'assistant') || typeof row.content !== 'string') continue;
      seen.add(row.id);
      const msg: AdvisorMsg = {
        id: row.id, role: row.role, content: row.content, ts: isIndex(row.ts) ? row.ts : 0,
      };
      if (typeof row.world === 'string') msg.world = row.world;
      if (isIndex(row.turn)) msg.turn = row.turn;
      if (row.role === 'assistant' && Array.isArray(row.applied)) msg.applied = [...new Set(row.applied.filter(isIndex))];
      msgs.push(msg);
    }
  }
  return { msgs, studios: readStudios(saved?.studios), draft: typeof saved?.draft === 'string' ? saved.draft : '', withStory: saved?.withStory !== false };
}

let sequence = 0;
function append(msgs: AdvisorMsg[], rows: [AdvisorMsg['role'], string][], world: string, turn?: number) {
  const ids = new Set(msgs.map(m => m.id));
  sequence = Math.max(sequence, ...ids);
  const ts = Date.now();
  const next = msgs.slice(rows.length - ADVISOR_CAP);
  for (const [role, content] of rows) {
    do { sequence = sequence === Number.MAX_SAFE_INTEGER ? 1 : sequence + 1; } while (ids.has(sequence));
    ids.add(sequence);
    next.push({ id: sequence, role, content, ts, world, turn });
  }
  return next;
}

export const useAdvisor = create<AdvisorState>()(
  persist(
    (set, get): AdvisorState => ({
      studios: {},
      resetSession: () => set({ msgs: [], draft: '', studios: {} }),
      msgs: [],
      draft: '',
      withStory: true,
      setWithStory: withStory => set({ withStory }),
      setDraft: draft => set({ draft }),
      push: (role, content, world, turn) => {
        const msgs = append(get().msgs, [[role, content]], world, turn);
        set({ msgs });
        return msgs.at(-1)!.id;
      },
      // 只在请求成功后提交，一次写入完整问答，读档不会看到半段会话。
      commitExchange: (question, answer, world, turn) => set({
        msgs: append(get().msgs, [['user', question], ['assistant', answer]], world, turn),
        draft: '',
      }),
      markApplied: (msgId, cardIdx) => {
        const { msgs } = get();
        const target = msgs.find(m => m.id === msgId);
        if (target?.role !== 'assistant' || !isIndex(cardIdx) || target.applied?.includes(cardIdx)) return;
        const applied = [...(target.applied ?? []), cardIdx];
        set({ msgs: msgs.map(m => m === target ? { ...m, applied } : m) });
      },
      clear: () => set({ msgs: [], draft: '' }),
    }),
    {
      name: ADVISOR_KEY,
      storage: lzStorage(),
      merge: (saved, current) => ({ ...current, ...readSession(saved) }),
    },
  ),
);
