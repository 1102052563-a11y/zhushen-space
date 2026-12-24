import { PLOT_GUIDANCE_RULE } from '../promptRules';
import { useNpc } from '../store/npcStore';
import { renderPrompt } from '../store/promptOverrideStore';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { buildCastBriefInput } from './castBrief';
import type { ChatMessage } from './chatMessage';
import { buildWorldTimeInjection, buildQuestInjection, buildCanonWorldInjection, buildSuxiaoTrackInjection } from './promptInjections';
import { stripLeakedThinking } from './stateApply';
import { buildPlotStateBrief } from './plotThreads';

/* 剧情指导·产出护栏：判断「剧情指导」是否跑偏成了正文（而非要点建议）。命中正文硬结构标记（【正文】/时间结算/
   任务世界绝对时刻/状态栏/【主角资源】/<state> 等——这些只该出现在正文预设规定的输出里），或整体过长即判定跑偏。
   纪律下沉代码：不管用户把 guidancePrompt 自定义成了什么，都用这道防线拦「剧情指导替正文把活干了」。 */
export const guidanceLooksLikeNarrative = (t: string): boolean => {
  const s = (t || '').trim();
  if (!s) return false;
  const markers = ['【正文】', '时间结算', '任务世界绝对时刻', '任务期限', '【主角资源', '状态栏', '<state', '<upstore', '状态结算'];
  const hit = markers.filter((m) => s.includes(m)).length;
  if (hit >= 2) return true;                     // 命中≥2个正文结构标记＝几乎肯定是正文
  if (hit >= 1 && s.length > 1200) return true;  // 含结构标记且成篇
  if (s.length > 2200) return true;              // 超长（要点建议 3~7 条一句话远不到）＝跑偏成长文
  return false;
};

/* 角色立场简报·输入块：本回合可能出场角色的**瘦人格档案**（性格/四轴/原则/口癖/关系/动机，无任何数值）。
   角色立场和反应在生成细纲时一并规划，不增加模型调用。 */
export const buildCastBlock = (userText: string, npcIds: ReadonlySet<string>): string => {
  const ss = useSettings.getState();
  if (!ss.castBrief) return '';
  return buildCastBriefInput(Object.values(useNpc.getState().npcs).filter(n => npcIds.has(n.id)), userText, { max: ss.castBriefMax });
};

/** 模型可能忽略取消。既要中止底层请求，也要让等候中的正文立即返回。 */
async function requestPlan(
  chain: ReturnType<typeof resolveApiChain>, messages: { role: string; content: string }[],
  signal: AbortSignal, label: string, wallMs: number, timeoutMs = wallMs,
): Promise<string> {
  if (signal.aborted) return '';
  const controller = new AbortController();
  const stop = () => controller.abort();
  const cancelled = new Promise<null>(resolve => {
    controller.signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  signal.addEventListener('abort', stop, { once: true });
  const timer = setTimeout(() => {
    console.warn(`[${label}] 超过 ${wallMs / 1000}s，已停止本次规划请求`);
    stop();
  }, wallMs);
  try {
    const reply = await Promise.race([cancelled, apiChatFallback(chain, messages, {
      promptTask: 'guidance',
      foreground: true, rawLang: true, requireContent: true, timeoutMs, signal: controller.signal,
    })]);
    return reply && !controller.signal.aborted ? stripLeakedThinking(reply.content || '').trim() : '';
  } catch (e) {
    if (!controller.signal.aborted) console.warn(`[${label}] 调用失败`, e);
    return '';
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export async function plotGuidance(userText: string, history: ChatMessage[], signal: AbortSignal) {
  const { guidancePrompt, textUseSharedApi, api, textApi } = useSettings.getState();
  const gApi = textUseSharedApi ? api : textApi;
  const chain = resolveApiChain('guidance', gApi);   // 未配 guidance 路由则回退到正文 API
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { console.warn('[剧情指导] guidance 路由与正文 API 均未配置，跳过'); return ''; }
  // 上下文：最近5楼 + 玩家这步 + 当前任务/场景
  const recent5 = history.slice(-5)
    .map((m) => `[${m.role === 'user' ? '玩家' : '正文'}] ${m.content}`).join('\n\n');
  const questScene = [...buildQuestInjection(), ...buildWorldTimeInjection(), ...buildCanonWorldInjection(), ...buildSuxiaoTrackInjection()].map((m) => m.content).join('\n');
  const plotState = buildPlotStateBrief();
  const sys = renderPrompt((guidancePrompt && guidancePrompt.trim()) ? guidancePrompt : PLOT_GUIDANCE_RULE);
  const user = `【最近正文（最多5楼·仅供你了解剧情进展的只读参考，切勿续写它、切勿仿写它的格式与结构模块）】\n${recent5 || '（暂无）'}\n\n【玩家这一步】\n${userText || '（无显式输入，续写）'}\n\n【当前任务 / 场景】\n${questScene || '（暂无）'}${plotState ? `\n\n${plotState}` : ''}\n\n请据上面，给出本回合的【剧情优化建议】：3~7 条要点式方向建议即可。⛔ 只给"写什么剧情"的方向，绝不要产出正文本身——不写散文/对白/标题/时间结算/状态栏/【主角资源】等任何正文内容。`;
  return requestPlan(chain, [{ role: 'system', content: sys }, { role: 'user', content: user }],
    signal, '剧情指导', 35000, 20000);
}
