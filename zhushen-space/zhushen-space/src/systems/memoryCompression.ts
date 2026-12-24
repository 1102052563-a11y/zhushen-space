import { MEMORY_TIERS_RULE } from '../promptRules';
import { useCharacters, type MemoryEntry } from '../store/characterStore';
import { useMemory } from '../store/memoryStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { getPrompt, renderPrompt } from '../store/promptOverrideStore';
import { resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { applyMemoryCompression } from './backgroundMemory';
import { captureBackground } from './backgroundTasks';
import { toTiered, planDecay, serializeTiersForEvo, usesTieredMemory } from './memoryTiers';

export async function runMemoryCompressionPhase(onlyPlayer = false) {
  const current = captureBackground();
  if (!current()) return;
  const { settings, memoryUseSharedApi, memoryApi } = useMemory.getState();
  if (!settings.enabled) return;

  const chars = useCharacters.getState().characters;
  const inScope = (id: string) => {
    const isPlayer = /^B\d+$/.test(id);
    const isNpc = /^[CG]\d+$/.test(id);
    if (onlyPlayer) return isPlayer;   // 联机来宾：只压自己(B*)，不碰房主同步来的 NPC
    if (settings.scope === 'player') return isPlayer;
    if (settings.scope === 'npc') return isNpc;
    return isPlayer || isNpc;
  };
  const overThreshold = (mem?: { shortTerm: MemoryEntry[]; longTerm: MemoryEntry[] }) =>
    !!mem && ((mem.shortTerm?.length ?? 0) >= settings.shortTermThreshold
      || (mem.longTerm?.length ?? 0) >= settings.longTermThreshold);

  const npcs = useNpc.getState().npcs;
  const targets = Object.values(chars).filter(c =>
    inScope(c.id) && overThreshold(c.memory) && !npcs[c.id]?.frozenAt && !npcs[c.id]?.archived);
  if (targets.length === 0) return;

  // API：生平压缩独立 API（可共用正文 API）
  const ss = useSettings.getState();
  const legacyApi = memoryUseSharedApi
    ? (ss.textUseSharedApi ? ss.api : ss.textApi)
    : memoryApi;
  const chain = resolveApiChain('memory', legacyApi);
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) { console.warn('[Memory] API 未配置，跳过生平压缩'); return; }

  const { background: playerBg, location } = usePlayer.getState().profile;
  const { worldName, worldTime, paradiseTime, turnCount } = useMisc.getState();
  const currentTime = worldTime || paradiseTime || `第${turnCount}回合`;
  const payload = targets.map((c) => ({
    id: c.id,
    currentTime,
    currentLocation: /^B\d+$/.test(c.id) ? (location || worldName) : worldName,
    name: /^B\d+$/.test(c.id) ? '主角' : (npcs[c.id]?.name ?? c.id),
    bio: /^B\d+$/.test(c.id) ? playerBg : (npcs[c.id]?.background ?? ''),
    shortTerm: c.memory?.shortTerm ?? [],
    longTerm: c.memory?.longTerm ?? [],
    core: c.memory?.core ?? [],
  }));

  // 🧠 三层记忆（systems/memoryTiers）：**衰退的"谁该动"由前端机械算**，只把结论喂给 AI 去压文字。
  //    仅对 paradise 作用域角色（契约者/随从/宠物）+ 主角；土著在一个任务世界里攒不出三层。
  const tierBrief = targets.map((c) => {
    const isPlayer = /^B\d+$/.test(c.id);
    if (!isPlayer && !usesTieredMemory(npcs[c.id]?.npcTag)) return '';
    const t = toTiered(c.memory);
    const plan = planDecay(t);
    if (!plan.dirty) return '';
    const nm = isPlayer ? '主角' : (npcs[c.id]?.name ?? c.id);
    return `【${c.id} ${nm}】\n${serializeTiersForEvo(t, plan)}`;
  }).filter(Boolean).join('\n\n');
  const tierBlock = tierBrief
    ? `\n\n${getPrompt('MEMORY_TIERS_RULE', MEMORY_TIERS_RULE)}\n\n【本轮各角色的记忆分层与待衰退项（前端已算好·你只负责把标了"需压缩"的那几条写成更短的版本）】\n${tierBrief}`
    : '';

  const systemPrompt = renderPrompt(settings.prompt).replaceAll('${characters_payload}', () => JSON.stringify(payload, null, 2)) + tierBlock;
  console.log('[Memory] 生平压缩触发，目标:', targets.map((t) => t.id).join(', '));

  try {
    await applyMemoryCompression(current, payload, settings, () => apiChatFallback(chain, [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: '请按【输出格式】只输出 JSON 对象。' },
    ], { promptTask: 'memoryCompress', timeoutMs: 120000, signal: current.signal, rawLang: true, requireContent: true }));
  } catch (error) {
    if (current()) console.error('[Memory] 生平压缩失败:', error instanceof Error ? error.message : error);
  }
}
