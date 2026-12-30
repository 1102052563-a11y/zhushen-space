import { useSettings, resolveFeatureApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { blockedOutput, isModelServiceError, lengthLimit } from './completionStatus';
import { CODEX_GLOBAL_RULE, CODEX_MODULES, CODEX_SPECIAL } from '../worldCodexModules';
import { searchInstruction, searchKind, searchTools, withCodexSearch, type CodexSearch } from './codexSearch';
import type { SourceNote } from './webCitations';
import { safeCitations } from '../store/codexLibraryStore';

export interface CodexTask {
  id: string;
  key: string;
  ipName: string;
  edition: string;
  anchor?: string;
  question?: string;
  context?: string;
  web?: boolean;
}

export interface CodexResult {
  content: string;
  /** 仅来自成功请求的结构化引文，空数组表示没有可查的检索凭据。 */
  sources: string[];
  search?: CodexSearch;
  sourceNotes?: SourceNote[];
}

/** 七栏共享作品资料，只向主动打开的局内查询提供切入点或参考。绝不读取聊天、任务或存档。 */
export function codexPrompt(task: CodexTask) {
  const { key } = task;
  const special = key === 'brief' || key === 'chapter' || key === 'question' ? CODEX_SPECIAL[key] : undefined;
  const mod = special ?? CODEX_MODULES.find(m => m.key === key);
  if (!mod) throw new Error('未知的百科栏目');
  if (!task.ipName.trim()) throw new Error('请先填写作品名');
  if ((key === 'chapter' || key === 'question') && !task.question?.trim()) {
    throw new Error(key === 'chapter' ? '请先填写篇章名' : '请先填写问题');
  }
  const input = {
    目标作品: task.ipName.trim(),
    版本: task.edition.trim() || '原著正篇',
    切入点: special ? task.anchor?.trim().slice(0, 500) || undefined : undefined,
    篇章: key === 'chapter' ? task.question?.trim() : undefined,
    问题: key === 'question' ? task.question?.trim() : undefined,
    公开参考: key === 'chapter' || key === 'question' ? task.context?.trim().slice(0, 3500) || undefined : undefined,
  };
  return {
    title: mod.title,
    messages: [
      { role: 'system', content: task.web ? CODEX_GLOBAL_RULE + '\n\n' + searchInstruction : CODEX_GLOBAL_RULE },
      { role: 'user', content: mod.prompt + '\n\n【查询数据】\n' + JSON.stringify(input) },
    ],
  };
}

export async function generateCodexTask(
  task: CodexTask, signal?: AbortSignal, onProgress?: (chars: number) => void,
): Promise<CodexResult> {
  const { title, messages } = codexPrompt(task);
  const ss = useSettings.getState();
  const routes = resolveFeatureApiChain('codex', true, ss.textApi, ss);
  const chain = task.web ? routes.map(withCodexSearch).filter(api=>searchKind(api)) : routes;
  if (!chain.length && task.web && routes.length) throw new Error('当前协议不支持百科联网。请切换考据接口或关闭联网搜索。');
  const { content, sourceUrls, sourceNotes, finish, api } = await apiChatFallback(chain, messages, {
    label: '世界百科 · ' + title, promptTask: 'worldCodex', timeoutMs: 180000, signal,
    preExpanded: true, requireContent: true, collectSources: true,
    onDelta: onProgress ? text => onProgress(text.length) : undefined,
    // 回退时按实际接口构造参数。不开启时完全沿用原请求。
    extraForApi: task.web ? searchTools : undefined,
  });
  if (signal?.aborted) throw new DOMException('已取消', 'AbortError');
  if (lengthLimit(finish)) throw new Error('回复达到输出上限，未保存。请提高输出上限或改查单篇');
  if (blockedOutput(finish)) throw new Error('接口没有提供可用的正式回答，未保存');
  if (finish === 'tool_calls' || finish === 'tool_use' || finish === 'pause_turn') {
    throw new Error('接口尚未完成检索，请检查接口工具配置');
  }
  const text = content.trim();
  if (!text || isModelServiceError(text)) throw new Error('接口未返回有效的百科内容，请重试');
  const sources = safeCitations(sourceUrls);
  const notes = sourceNotes?.filter(n => sources.includes(n.url));
  return { content: text, sources,
    ...(task.web ? { search: searchKind(api) } : {}), ...(notes?.length ? { sourceNotes:notes } : {}) };
}
