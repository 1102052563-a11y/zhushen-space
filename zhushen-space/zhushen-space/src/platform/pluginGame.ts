import { useEffect, useSyncExternalStore } from 'react';
import { hasEnabledPlugins, onPluginChange, syncPluginGame } from '../plugins/host';
import { useComposer } from '../store/composerStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { resolveApiChain, useSettings, type WorldBookEntry } from '../store/settingsStore';
import { useVariables } from '../store/variableStore';
import { isMvuMode, useVariableMode } from '../store/variableMode';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { useCharacters } from '../store/characterStore';
import { useCalendar } from '../store/calendarStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { useLocks } from '../store/lockStore';
import { useResource } from '../store/resourceStore';
import { useOutfits } from '../store/outfitStore';
import { useSubProfTree } from '../store/subProfTreeStore';
import { useTeam } from '../store/adventureTeamStore';
import { publicMvuData } from '../systems/mvu/publicPaths';
import { activityView } from '../systems/mvu/context';
import { buildMvuSnapshot } from '../systems/mvu/snapshot';
import type { ChatMessage } from '../systems/chatMessage';
import { persistWritesSuspended } from '../systems/compressedStorage';
import { PLUGIN_CHAT_KEY, pluginChatId } from '../systems/pluginChatIdentity';
import { gameStorage } from './gameStorage';
import { previewStamp } from '../systems/streamPreview';
import type { TurnManager } from '../systems/turnManager';

type Entry = Pick<WorldBookEntry, 'uid' | 'key' | 'keysecondary' | 'comment' | 'content' | 'enabled' |
  'constant' | 'selective' | 'order' | 'position' | 'depth' | 'role'>;

export type PluginGameSnapshot = {
  chatId: string;
  model?: string;
  playerName: string;
  characterName: string;
  turn: number;
  messages: Pick<ChatMessage, 'id' | 'role' | 'content'>[];
  variables: Record<string, unknown>;
  characters: { id: string; name: string; description: string }[];
  worldBooks: { id: string; name: string; enabled: boolean; entries: Entry[] }[];
};

// 明确挑选可读字段，不传整个 store、原始推理、图片、账号或接口配置。
function pluginMvuData(input: string) {
  // publicMvuData 已生成独立的角色行。插件不能读取私密表或把它带进共享状态。
  const data = publicMvuData(activityView(buildMvuSnapshot(input), input).data);
  for (const row of Object.values((data.NPC ?? {}) as Record<string, Record<string, unknown>>)) {
    delete row.私密档案;
    if (Array.isArray(row._锁定)) row._锁定 = row._锁定.filter(k => k !== '私密档案');
  }
  return data;
}

export function pluginSnapshot(rows: readonly ChatMessage[]): PluginGameSnapshot {
  const { profile } = usePlayer.getState();
  const { worldName, worldTier, worldTime, turnCount } = useMisc.getState();
  const playerName = profile.name || '主角';
  const current = rows.filter(row => !row.narrativeDraft && (row.role === 'user' || row.role === 'assistant')).slice(-2);
  const latest = current.map(row => row.content).join('\n').slice(-3500);
  const variables = Object.fromEntries(useVariables.getState().variables
    .filter(v => !['__proto__', 'prototype', 'constructor'].includes(v.key) &&
      ['string', 'number', 'boolean'].includes(typeof v.value))
    .map(v => [v.key, v.value]));
  const characters = Object.values(useNpc.getState().npcs)
    .filter(npc => npc.onScene && !npc.archived)
    .map(npc => ({ id: npc.id, name: npc.name,
      description: [npc.realm, npc.personality, npc.background].filter(Boolean).join('\n') }));
  const settings = useSettings.getState();
  const model = resolveApiChain('text', settings.textUseSharedApi ? settings.api : settings.textApi, settings)[0]?.modelId;
  const worldBooks = settings.textWorldBooks.filter(book => book.enabled)
    .map(({ id, name, enabled, entries }) => ({
      id, name, enabled,
      entries: entries.filter(entry => entry.enabled).map(
        ({ uid, key, keysecondary, comment, content, constant, selective, enabled, order, position, depth, role }) =>
          ({ uid, key: [...(key ?? [])], keysecondary: [...(keysecondary ?? [])], comment, content,
            constant, selective, enabled, order, position, depth, role })),
    }));
  return {
    chatId: pluginChatId(), model, playerName, characterName: worldName || '轮回乐园', turn: turnCount,
    messages: rows.filter(row => !row.narrativeDraft).map(({ id, role, content }) => ({ id, role, content })),
    variables: { ...variables, custom: variables, worldName, worldTier, worldTime, turn: turnCount,
      ...(isMvuMode() ? { stat_data: pluginMvuData(latest) } : {}),
      player: { name: playerName, level: profile.level, tier: profile.tier,
        profession: profile.profession, location: profile.location } },
    characters, worldBooks,
  };
}

type Session = { rows: () => readonly ChatMessage[]; turns: TurnManager };
let live: { session: Session; chatId: string; refresh: () => void } | undefined;
const singlePlayer = () => !['connecting', 'connected'].includes(useMp.getState().status);

// 插件只能提议一条待确认的行动，不可代发、覆盖玩家输入或写入游戏进度。
export function fillPluginInput(text: string): boolean {
  if (!live?.chatId || typeof text !== 'string' || !text.trim() || text.length > 16000 ||
      !singlePlayer() || !hasEnabledPlugins() || persistWritesSuspended()) return false;
  const { turns } = live.session;
  if (turns.busy || turns.isSettling() || turns.snapshot().unfinished || useComposer.getState().value ||
      live.chatId !== gameStorage.getItem(PLUGIN_CHAT_KEY)) return false;
  useComposer.getState().fill(text);
  return true;
}

export function connectPluginGame(session: Session) {
  let enabled = false;
  let release: (() => void) | undefined;
  const update = () => {
    const next = hasEnabledPlugins();
    if (enabled === next) return;
    // 首个插件启用时，先于运行环境初始化同步当前存档，避免先装载空对话。
    enabled = next;
    if (enabled) release = subscribeGame(session);
    else { release?.(); release = undefined; }
  };
  const stop = onPluginChange(update);
  update();
  return () => { stop(); release?.(); };
}

function subscribeGame(session: Session) {
  let queued = false;
  let dirty = true;
  let previous: readonly ChatMessage[] | undefined;
  const current = { session, chatId: '', refresh };
  live = current;
  function publish() {
    if (live !== current || !singlePlayer() || !hasEnabledPlugins() || persistWritesSuspended()) return;
    const { operation, generating, settling } = session.turns.snapshot();
    if (settling || operation === 'restore' || operation === 'clear' || operation === 'save') return;
    const rows = session.rows();
    if (!dirty && rows === previous) return;
    // 流式输出期间不反复复制整段对话与世界书。定稿及暂停会刷新一次。
    if (generating && (rows.at(-1)?.role === 'assistant' || previewStamp(rows).previous)) return;
    try {
      const snapshot = pluginSnapshot(rows);
      current.chatId = snapshot.chatId;
      syncPluginGame(snapshot);
      previous = rows;
      dirty = false;
    } catch (error) {
      current.chatId = '';
      console.warn('[插件] 游戏上下文同步失败', error);
    }
  }
  function refresh() {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      publish();
    });
  }
  function stateChanged() { dirty = true; refresh(); }
  const unsub = [
    useVariableMode.subscribe(stateChanged),
    useCharacters.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useCalendar.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useCanonRoute.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useLocks.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useResource.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useOutfits.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useSubProfTree.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useTeam.subscribe(() => { if (isMvuMode()) stateChanged(); }),
    useGame.subscribe((s, p) => { if (s.player !== p.player && isMvuMode()) stateChanged(); }),
    useItems.subscribe((s, p) => { if ((s.items !== p.items || s.currency !== p.currency) && isMvuMode()) stateChanged(); }),
    usePlayer.subscribe((s, p) => { if (s.profile !== p.profile || (isMvuMode() && s.achievements !== p.achievements)) stateChanged(); }),
    useNpc.subscribe((s, p) => { if (s.npcs !== p.npcs) stateChanged(); }),
    useVariables.subscribe((s, p) => { if (s.variables !== p.variables) stateChanged(); }),
    useSettings.subscribe((s, p) => {
      if (s.textWorldBooks !== p.textWorldBooks || s.apiLibrary !== p.apiLibrary || s.apiRoutes !== p.apiRoutes ||
          s.textUseSharedApi !== p.textUseSharedApi || s.textApi !== p.textApi || s.api !== p.api) stateChanged();
    }),
    useMisc.subscribe((s, p) => {
      if (s.turnCount !== p.turnCount || s.worldName !== p.worldName ||
          s.worldTier !== p.worldTier || s.worldTime !== p.worldTime ||
          isMvuMode()) stateChanged();
    }),
    session.turns.subscribe(() => {
      const { generating, settling } = session.turns.snapshot();
      if (!generating && !settling) refresh();
    }),
  ];
  publish();
  return () => {
    unsub.forEach(stop => stop());
    if (live === current) {
      live = undefined;
      syncPluginGame({ chatId: '', playerName: '', characterName: '', turn: 0, messages: [],
        variables: {}, characters: [], worldBooks: [] });
    }
  };
}

export function usePluginGame(active: boolean, messages: ChatMessage[], ref: { current: ChatMessage[] }, turns: TurnManager) {
  const enabled = useSyncExternalStore(onPluginChange, hasEnabledPlugins);
  const connected = active && enabled;
  useEffect(() => {
    if (active) return connectPluginGame({ rows: () => ref.current, turns });
  }, [active, ref, turns]);
  useEffect(() => {
    if (live && !previewStamp(messages).previous) live.refresh();
  }, [messages]);
  return connected;
}
