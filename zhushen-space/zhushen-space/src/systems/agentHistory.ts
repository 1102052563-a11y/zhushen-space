import { sqlite } from '../platform/sqlite';
import type { RegexScript } from '../store/settingsStore';
import type { AgentHistoryRef, AgentHistorySource } from './agent/agentTypes';
import { needsFrozenHistory, type PromptHistoryCache } from './promptHistory';
import { WINDOW_SIZE } from './messageWindow';

type Renderer = ReturnType<PromptHistoryCache['open']>['page'];
type Bounds = Pick<AgentHistoryRef, 'anchorId' | 'length' | 'lastId'>;
type Projected = { id: number; role: 'assistant' | 'user' | 'system'; raw?: string; content?: string };

// 忽略导入时随机分配的脚本 id 和 UI 名称，只绑定会影响提示词文本的选项及其顺序。
async function ruleDigest(scripts: readonly RegexScript[], locked: boolean) {
  const rules = scripts.filter(s => !s.disabled && !s.markdownOnly && s.findRegex).map(s => [
    s.findRegex, s.flags, s.replaceString, s.trimStrings, s.placement, !!s.promptOnly,
    s.substituteRegex ?? 0, s.minDepth, s.maxDepth,
  ]);
  const bytes = new TextEncoder().encode(JSON.stringify([locked, rules]));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}

export async function openAgentHistory(
  bounds: Bounds, expected: string | undefined, scripts: readonly RegexScript[], locked: boolean,
  render: Renderer, previous?: AgentHistoryRef,
) {
  const { anchorId, lastId, length } = bounds;
  if (!Number.isSafeInteger(anchorId) || !Number.isSafeInteger(lastId) || lastId >= anchorId ||
      !Number.isSafeInteger(length) || length < 1 || needsFrozenHistory(scripts)) {
    throw new Error('当前对话或提示词规则不支持按页读取历史。');
  }
  const rules = await ruleDigest(scripts, locked);
  if (previous && (previous.rules !== rules || previous.anchorId !== anchorId ||
      previous.lastId !== lastId || previous.length !== length || !previous.digest)) {
    throw new Error('Agent 的历史范围或提示词规则已变化，请先恢复原来的预设和正则设置。');
  }
  const { session, digest } = await sqlite<{ session: string; digest: string }>({
    op: 'agentHistoryOpen', anchorId, lastId, length, expected, digest: previous?.digest,
  });
  if (!session || !digest || (previous && previous.digest !== digest)) {
    throw new Error('Agent 历史校验失败，已停止读取。');
  }
  const historyRef: AgentHistoryRef = { anchorId, lastId, length, rules, digest };
  const historySource: AgentHistorySource = {
    length,
    async page(start, limit) {
      if (!Number.isSafeInteger(start) || start < 0 || start >= length || !Number.isSafeInteger(limit) ||
          limit < 1 || limit > WINDOW_SIZE) throw new Error('Agent 请求的历史范围无效。');
      const part = await sqlite<Projected[]>({ op: 'agentHistoryPage', session, start, limit });
      if (!Array.isArray(part) || !part.length || part.length > limit || start + part.length > length ||
          part.some((m, i) => !Number.isSafeInteger(m?.id) || (i && m.id <= part[i - 1].id) ||
            m.id > lastId || (m.id === lastId) !== (start + i + 1 === length) ||
            !['user','assistant','system'].includes(m.role) || typeof (m.raw ?? m.content) !== 'string')) {
        throw new Error('Agent 历史楼层不连续，已停止读取。');
      }
      return render(part.map(row => ({ ...row, content: row.content ?? '' })), start, length);
    },
  };
  return { history: [], historyRef, historySource };
}
