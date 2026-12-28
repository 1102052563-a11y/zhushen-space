import { generationScope } from './generationDiagnostics';
import { useMp, type HiddenCondition } from '../store/multiplayerStore';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { apiChatFallback } from './apiChat';
import { captureBackground } from './backgroundTasks';
import { mpClient } from './mpClient';
import { myTextChain, povJson } from './mpPovGeneration';
import { sameRoom } from './mpSession';
import { partyRoster } from './mpSnapshot';

// 联机房主：真人队友不是NPC的铁则（附给 NPC + 物品阶段，避免房主把队友当NPC演化/给物品）
export function mpHostExcludeRule(): string {
  const mp = useMp.getState();
  if (mp.status !== 'connected' || mp.role !== 'host') return '';
  const names = partyRoster().map(s => s.name);
  if (!names.length) return '';
  return `\n\n【联机·真人队友铁则】以下是真人玩家操控的队友角色，**不是NPC**：${names.join('、')}。绝不要为他们建立或更新NPC档案、不要演化他们的属性/技能、不要给他们增减任何物品或装备——他们由各自的玩家自行演化。你只演化真正的NPC与世界本身。`;
}

// ── 分头行动·隐藏结局（Phase 3 跨玩家条件触发）──
// 允许排版差异，不用子串匹配。普通「钥匙」或「王城钥匙碎片」都不能替代「王城钥匙」。
function itemName(value: unknown) {
  return typeof value === 'string' ? value.normalize('NFKC').trim().replace(/^【(.+)】$/, '$1').trim().toLowerCase() : '';
}

function partyItemNames(): Set<string> {
  const set = new Set<string>();
  function addItems(items: unknown) {
    if (!Array.isArray(items)) return;
    for (const it of items) {
      const name = itemName(it?.name);
      if (name && Number(it?.quantity ?? 1) > 0) set.add(name);
    }
  }
  addItems(useItems.getState().items);
  for (const { snapshot } of partyRoster()) {
    addItems(snapshot?.equipment);
    addItems(snapshot?.items);
  }
  return set;
}

// 生成只取得提示词。房主收到对应的正文发布确认后才提交，停止或失败后可以继续触发。
export function prepareHiddenConditions(): { inject: string; commit(requestId?: string): void } {
  const start = useMp.getState();
  const conds = start.hiddenConditions;
  const empty = { inject: '', commit() {} };
  if (start.status !== 'connected' || start.role !== 'host' || !start.room || !conds.length) return empty;
  const have = partyItemNames();
  const unlocked = new Set(conds.filter(c => c.met).map(c => c.id));
  const ready = new Map<string, HiddenCondition>();
  for (const c of conds) {
    if (!c.id || unlocked.has(c.id) || ready.has(c.id)) continue;
    if (c.requiredItems.length && c.requiredItems.every(req => have.has(itemName(req)))) ready.set(c.id, c);
  }
  if (!ready.size) return empty;
  const inject = [...ready.values()].map(c => `【隐藏条件达成·${c.title}】队伍已集齐【${c.requiredItems.join('、')}】！请据此触发隐藏剧情/结局：${c.reward}。让它成为本回合的高光转折，而非一笔带过。`).join('\n');
  return {
    inject,
    commit(requestId) {
      const live = useMp.getState();
      // 更换条件库、重复回执或切房均不能把旧解锁写进当前状态。
      if (live.hiddenConditions !== conds) return;
      if (requestId && start.turn?.requestId && requestId !== start.turn.requestId) return;
      if (!sameRoom(start, live)) {
        // 刚刚发布就断线时，只接受服务器重连快照中与本次发布一致的回执。
        if (!requestId || live.room?.lastRequestId !== requestId ||
          !sameRoom(start, { ...live, connectionId: start.connectionId })) return;
      }
      const conditions = conds.map(c => ready.has(c.id) ? { ...c, met: true } : c);
      live._set({ hiddenConditions: conditions });
      if (!mpClient.relay('hidden_sync', { conditions })) live._set({ error: '隐藏结局已解锁，未能同步给队友。' });
    },
  };
}
// 房主：用 AI 编织 1~2 个跨玩家隐藏条件（集齐剧情道具触发）→ 全房可见当目标
let generation = 0;
export async function genHiddenConditions(setGenError: (message: string) => void) {
  const start = useMp.getState();
  if (start.role !== 'host' || start.status !== 'connected') return;
  const ticket = ++generation;
  const active = captureBackground();
  const current = () => active() && ticket === generation && sameRoom(start)
    && useMp.getState().hiddenConditions === start.hiddenConditions;
  const chain = myTextChain();
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { setGenError('编织隐藏结局需要房主配置「正文生成」API'); return; }
  const myName = usePlayer.getState().profile.name || '主角';
  const roster = [myName, ...partyRoster().map(s => s.name)].join('、');
  const haveItems = Array.from(partyItemNames()).slice(0, 30).join('、') || '（暂无）';
  const world = useMisc.getState().worldName;
  const sys = `你是「隐藏结局编织者」。为这局组队设计 1~2 个【跨玩家隐藏条件】——只有当队伍通过分头行动集齐特定「剧情道具」时才触发的隐藏剧情/结局，鼓励玩家分头去不同支线搜集稀有之物、再回援汇合。
每个条件：
- title：隐藏条件名（4~8字，有悬念）
- requiredItems：触发所需的剧情道具名数组（2~3件，应是需要冒险/支线才能得到的稀有之物，可以是当前还没有、需要玩家去争取的）
- reward：集齐后解锁的隐藏剧情/结局/合体能力（一句话，埋悬念）
严格只输出 JSON：{"conditions":[{"title":"...","requiredItems":["...","..."],"reward":"..."}]}，不要输出别的。
【队伍】${roster}　【当前已有关键物品】${haveItems}　【世界】${world}`;
  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(chain, [
      { role: 'system', content: sys },
      { role: 'user', content: '只输出 JSON 对象。' },
    ], { promptTask: 'mpEnding', timeoutMs: 60000, signal: active.signal }));
    if (!current() || useMisc.getState().worldName !== world) return;
    const arr = povJson(content).conditions;
    if (!Array.isArray(arr) || !arr.length) { setGenError('隐藏结局生成失败，请重试'); return; }
    const conds: HiddenCondition[] = arr.slice(0, 3).map((c: any, i: number) => ({
      id: `hc_${Date.now()}_${i}`,
      title: String(c?.title || `隐藏条件${i + 1}`).slice(0, 20),
      requiredItems: (Array.isArray(c?.requiredItems) ? c.requiredItems : []).map((x: any) => String(x || '').trim()).filter(Boolean).slice(0, 4),
      reward: String(c?.reward || '').slice(0, 200),
      met: false,
    })).filter((c) => c.requiredItems.length);
    if (!conds.length) { setGenError('未能生成有效的隐藏结局条件。'); return; }
    useMp.getState()._set({ hiddenConditions: conds });
    try { mpClient.relay('hidden_sync', { conditions: conds }); } catch { /* */ }
  } catch (e) {
    responseCheck.fail(e); if (!current()) return; console.warn('[隐藏结局] 生成失败', e); setGenError('隐藏结局生成失败'); }
}
