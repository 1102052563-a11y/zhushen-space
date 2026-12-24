import { generationScope } from './generationDiagnostics';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { runStateTransaction } from './stateTransaction';
import { useJoy, hydrateJoyWorldBooks } from '../store/joyStore';
import { buildJoySystem, parseJoyReply, buildGreetPrompt } from './joyGirls';
import { buildJoyWbInjection } from './joyWorldBook';
import { buildSelectedPlaysInjection } from './joyPlays';
import { socialRequest } from './socialRequest';

/* 欢愉宫：看板娘迎宾「再说一句」（点立绘）*/
export async function onJoyGreet(madamId: string): Promise<string> {
  const J = useJoy.getState();
  const madam = J.settings.girls.find((g) => g.id === madamId);
  if (!madam) return '';
  const request = socialRequest(() => useJoy.getState().settings.girls.includes(madam));
  const ss = useSettings.getState();
  const legacy = J.joyUseSharedApi ? (ss.textUseSharedApi ? ss.api : ss.textApi) : J.joyApi;
  const chain = resolveApiChain('joy', legacy);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return '（欢愉宫的 AI 接口还没配置呢…去 设置→变量管理→欢愉宫 设置吧）';
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: buildGreetPrompt(madam) },
      { role: 'user', content: '（老板走进欢愉宫大厅）' },
    ], { promptTask: 'joyGreet', timeoutMs: 60000, signal: request.signal }));
    return request.current() ? content.trim() : '';
  } catch (error) {
    responseCheck.fail(error); return ''; }
}

/* 欢愉宫：包间一轮对话 —— 调 AI → 解析 <joy> → 写 store（情欲值/私密/立绘随之更新）*/
export async function onJoySend(girlId: string, text: string): Promise<void> {
  const session = useJoy.getState().sessions[girlId];
  const live = socialRequest();
  await hydrateJoyWorldBooks();   // 确保内置世界书已加载（幂等，只首次拉）
  const J = useJoy.getState();
  const girl = J.settings.girls.find((g) => g.id === girlId);
  if (!girl || !live.current() || J.sessions[girlId] !== session) return;
  const sess = J.sessions[girlId];   // 本轮调用前的会话快照（system/history 用它）
  J.appendMessage(girlId, 'user', text);
  const pending = useJoy.getState().sessions[girlId];
  const current = () => live.current() && useJoy.getState().sessions[girlId] === pending &&
    useJoy.getState().settings.girls.includes(girl);
  const ss = useSettings.getState();
  const legacy = J.joyUseSharedApi ? (ss.textUseSharedApi ? ss.api : ss.textApi) : J.joyApi;
  const chain = resolveApiChain('joy', legacy);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
    J.appendMessage(girlId, 'assistant', '（欢愉宫的 AI 接口还没配置…请到 设置→变量管理→欢愉宫 设置接口）');
    return;
  }
  const history = (sess?.messages ?? []).slice(-12).map((m) => ({ role: m.role, content: m.content }));
  // 世界书注入：matchCtx = 本轮输入 + 最近对话 → 蓝灯常驻 + 绿灯关键词命中
  const matchCtx = [text, ...(sess?.messages ?? []).slice(-8).map((m) => m.content)].join(' ');
  const wbText = buildJoyWbInjection(J.worldBooks, matchCtx);
  // 🎲玩法菜单（借鉴V3.2按选注入）：勾选的玩法拼单块随每轮注入；{{random}} 变体每轮现场展开＝同玩法每轮细节不同；未勾选零开销
  const playText = await buildSelectedPlaysInjection();
  if (!current()) return;
  const messages = [
    { role: 'system', content: buildJoySystem(girl, sess) },
    ...(wbText ? [{ role: 'system', content: wbText }] : []),
    ...(playText ? [{ role: 'system', content: playText }] : []),
    ...history,
    { role: 'user', content: text },
  ];
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, messages, { promptTask: 'joyChat', timeoutMs: 120000, signal: live.signal }));
    if (!current()) return;
    const { narrative, desireDelta, desireSet, affectionDelta, affectionSet, appellation, innerThought, privacyPatch } = parseJoyReply(content);
    runStateTransaction('包间对话', () => {
      J.appendMessage(girlId, 'assistant', narrative);
      J.applyTurn(girlId, { desireDelta, desireSet, affectionDelta, affectionSet, appellation, innerThought, privacyPatch });
    });
  } catch (e: any) {
    responseCheck.fail(e);
    if (!current()) return;
    J.appendMessage(girlId, 'assistant', `（接口异常：${e?.message ?? '请求失败'}）`);
  }
}
