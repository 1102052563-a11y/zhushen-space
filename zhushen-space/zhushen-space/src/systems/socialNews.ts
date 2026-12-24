import { generationScope } from './generationDiagnostics';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { WORLD_NEWS_RULE, WORLD_PAPER_RULE, PARADISE_SEARCH_RULE } from '../promptRules';
import { useWorldNews } from '../store/worldNewsStore';
import { buildNewsCandidates, serializeNewsCandidates, parseNewsReply, parsePaperReply } from './worldNews';
import { sameWorld } from './worldScope';
import { useMisc } from '../store/miscStore';
import { getPrompt } from '../store/promptOverrideStore';
import { parseSearchReply, searchCandidateBlock } from './paradiseSearch';
import { refreshOwner, socialRequest } from './socialRequest';

const beginNews = refreshOwner();
/* 🌍 世界见闻（P2·借鉴世界背面舆情层）：手动刷新——从本世界已公开素材（known/direct 事件·trace 表象·传闻流传版）
   生成当地新闻/论坛快照。hidden 连候选都进不来；trace 归一化硬夹（只出论坛·unofficial·rumor/mixed）。
   featureKey='worldNews'（未配路由回退正文 API）；只读氛围层，绝不写回世界事实。 */
export async function refreshWorldNews(): Promise<{ ok: boolean; msg: string }> {
  const WN = useWorldNews.getState();
  if (WN.refreshing) return { ok: false, msg: '正在生成中…' };
  const M = useMisc.getState();
  const wn = (M.worldName || '').trim();
  const cands = buildNewsCandidates(M.worldEvents ?? [], M.rumors ?? [], wn, sameWorld);
  if (!cands.length) return { ok: false, msg: '当前世界还没有可传播的公开事件/传闻（hidden 幕后事件不会进舆情）——先让世界发生点什么' };
  const ss = useSettings.getState();
  const chain = resolveApiChain('worldNews', ss.textUseSharedApi ? ss.api : ss.textApi);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { ok: false, msg: '接口未配置：在本页「⚙ 接口路由」指定，或先配置正文 API（默认回退）' };
  const request = beginNews(WN.setRefreshing, () => useWorldNews.getState().refreshing);
  const responseCheck = generationScope();
  try {
    const sys = getPrompt('WORLD_NEWS_RULE', WORLD_NEWS_RULE)
      + `\n\n【当前世界】${wn || '（未设定）'}｜【世界时间】${M.worldTime || '（未设定）'}${M.weather ? `｜【天气】${M.weather}` : ''}`
      + (M.contractors?.count ? `\n【本世界契约者人口】约 ${M.contractors.count} 人（舆情可偶尔捕捉到"神秘外来者"的都市传说，但不得点破契约者/轮回乐园设定）` : '')
      + `\n\n【候选清单（唯一素材来源）】\n${serializeNewsCandidates(cands)}`;
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: '请按【输出格式】只输出 JSON。' },
    ], { promptTask: 'worldNews', timeoutMs: 120000, signal: request.signal }));
    if (!request.current()) { responseCheck.fail('当前进度已改变，未写入。'); return { ok: false, msg: '当前进度已改变，未写入。' }; }
    const items = parseNewsReply(content, cands);
    if (!items.length) { responseCheck.fail('模型没有产出可用的见闻（格式不符或内容全被安全裁剪），可再试一次'); return { ok: false, msg: '模型没有产出可用的见闻（格式不符或内容全被安全裁剪），可再试一次' }; }
    WN.pushSnapshot({ worldName: wn, worldTime: M.worldTime || '', turn: M.turnCount || 0, generatedAt: Date.now(), items });
    return { ok: true, msg: `已生成 ${items.length} 条世界见闻` };
  } catch (e) {
    responseCheck.fail(e);
    console.warn('[世界见闻] 生成失败', e);
    return { ok: false, msg: `生成失败：${e instanceof Error ? e.message : '网络或接口错误'}` };
  } finally { request.release(); }
}

/* 🔎 乐园检索（借鉴Abstract外置手机 browser·拉取式情报）：检索词→3~5条世界内搜索结果。
   认知门与世界见闻同一道（buildNewsCandidates：hidden 连候选都进不来·trace 只给表象）；
   候选空≠不能搜——只是事实池为空，仍可搜生活化信息（与见闻"空则不白花钱"不同，检索是玩家主动行为）。 */
export async function paradiseSearch(query: string): Promise<{ ok: boolean; msg: string; hits: import('./paradiseSearch').SearchHit[] }> {
  const request = socialRequest();
  const q = (query || '').trim().slice(0, 60);
  if (!q) return { ok: false, msg: '输入点什么再搜', hits: [] };
  const M = useMisc.getState();
  const wn = (M.worldName || '').trim();
  const cands = buildNewsCandidates(M.worldEvents ?? [], M.rumors ?? [], wn, sameWorld);
  const ss = useSettings.getState();
  const chain = resolveApiChain('paradiseSearch', ss.textUseSharedApi ? ss.api : ss.textApi);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { ok: false, msg: '接口未配置：接口路由 paradiseSearch 或正文 API（默认回退）', hits: [] };
  const responseCheck = generationScope();
  try {
    const sys = PARADISE_SEARCH_RULE
      + `\n\n【当前世界】${wn || '（未设定·轮回乐园本部）'}｜【世界时间】${M.worldTime || M.paradiseTime || '（未设定）'}`
      + `\n${searchCandidateBlock(cands)}`;
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: `检索词：「${q}」\n请按【输出】只输出 JSON。` },
    ], { promptTask: 'paradiseSearch', timeoutMs: 90000, signal: request.signal }));
    if (!request.current()) return { ok: false, msg: '检索已取消', hits: [] };
    const hits = parseSearchReply(content || '');
    if (!hits.length) { responseCheck.fail('没检索到可用结果（格式不符或没相关内容），换个词试试'); return { ok: false, msg: '没检索到可用结果（格式不符或没相关内容），换个词试试', hits: [] }; }
    return { ok: true, msg: `${hits.length} 条结果`, hits };
  } catch (e) {
    responseCheck.fail(e);
    console.warn('[检索] 失败', e);
    return { ok: false, msg: `检索失败：${e instanceof Error ? e.message : '网络或接口错误'}`, hits: [] };
  }
}

/* 📰 本世界日报（借鉴Zsd报纸板块）：与见闻同一套可见性门控候选，出一期 头条+栏目文章+读者来信 的本地刊物。
   往期头条注入防重复报道；头条缺失=整期作废提示重试。走 worldNews 接口路由。 */
export async function genWorldPaper(): Promise<{ ok: boolean; msg: string }> {
  const WN = useWorldNews.getState();
  if (WN.refreshing) return { ok: false, msg: '正在生成中…' };
  const M = useMisc.getState();
  const wn = (M.worldName || '').trim();
  const cands = buildNewsCandidates(M.worldEvents ?? [], M.rumors ?? [], wn, sameWorld);
  if (!cands.length) return { ok: false, msg: '当前世界还没有可传播的公开事件/传闻——先让世界发生点什么再出刊' };
  const ss = useSettings.getState();
  const chain = resolveApiChain('worldNews', ss.textUseSharedApi ? ss.api : ss.textApi);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { ok: false, msg: '接口未配置：在本页「⚙ 接口路由」指定，或先配置正文 API（默认回退）' };
  const request = beginNews(WN.setRefreshing, () => useWorldNews.getState().refreshing);
  const responseCheck = generationScope();
  try {
    const prevHeads = (WN.papers ?? []).filter((p) => sameWorld(p.worldName, wn)).slice(-3).map((p) => `《${p.headline.title}》`).join('、');
    const sys = getPrompt('WORLD_PAPER_RULE', WORLD_PAPER_RULE)
      + `\n\n【当前世界】${wn || '（未设定）'}｜【世界时间】${M.worldTime || '（未设定）'}${M.weather ? `｜【天气】${M.weather}` : ''}`
      + (M.contractors?.count ? `\n【本世界契约者人口】约 ${M.contractors.count} 人（报纸可偶尔以"神秘外来者"都市传说笔法捕捉，但不得点破契约者\\轮回乐园设定）` : '')
      + (prevHeads ? `\n【往期头条】${prevHeads}` : '')
      + `\n\n【候选清单（唯一素材来源）】\n${serializeNewsCandidates(cands)}`;
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: '请按【输出格式】只输出 JSON。' },
    ], { promptTask: 'worldPaper', timeoutMs: 120000, signal: request.signal }));
    if (!request.current()) { responseCheck.fail('当前进度已改变，未写入。'); return { ok: false, msg: '当前进度已改变，未写入。' }; }
    const paper = parsePaperReply(content);
    if (!paper) { responseCheck.fail('模型没有产出可用的报纸（头条缺失或格式不符），可再试一次'); return { ok: false, msg: '模型没有产出可用的报纸（头条缺失或格式不符），可再试一次' }; }
    useWorldNews.getState().pushPaper({ worldName: wn, worldTime: M.worldTime || '', turn: M.turnCount || 0, generatedAt: Date.now(), ...paper });
    return { ok: true, msg: `已出刊：《${paper.headline.title}》` };
  } catch (e) {
    responseCheck.fail(e);
    console.warn('[日报] 生成失败', e);
    return { ok: false, msg: `生成失败：${e instanceof Error ? e.message : '网络或接口错误'}` };
  } finally { request.release(); }
}
