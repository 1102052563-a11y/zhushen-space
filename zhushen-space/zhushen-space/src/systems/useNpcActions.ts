import { isMvuMode } from '../store/variableMode';
import { useRef, useState } from 'react';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePetEvo } from '../store/petEvoStore';
import { usePlayer } from '../store/playerStore';
import { resolveApiChain } from '../store/settingsStore';
import { reportGenerationFailure } from './generationDiagnostics';
import type { EvolutionContext, EvolutionGuard } from './evolutionRequest';
import { getNpcApi, npcChatCompletion, npcObservationText, npcReplyCheck } from './npcEvolutionHelpers';
import { eventsKnownTo, buildObservePrompt } from './npcObserve';
import { isPetLike } from './petEvolution';
import { petApiReady } from './petEvolutionPhase';
import { sameWorld } from './worldScope';

type Toast = { kind: 'info' | 'ok' | 'err'; text: string };
interface Actions extends EvolutionContext {
  narrative(): string;
  busy(): boolean;
  saveChanges(): Promise<void>;
  runNpcEvolutionForTarget(id: string, text: string, created: Set<string>, guard: EvolutionGuard): Promise<number>;
  runPetEvolutionPhaseCore(text: string, id: string): Promise<boolean | undefined>;
}

/** 观测结果只供面板显示。切换进度或同编号换人时，丢弃在途响应。 */
export async function requestObservation(id: string, guard: EvolutionGuard) {
  const rec = useNpc.getState().npcs[id];
  if (!rec || !guard.current()) return;
  const state = useMisc.getState();
  const worldName = state.worldName || '';
  const sys = buildObservePrompt(rec, {
    worldName, worldTime: state.worldTime || state.paradiseTime || '',
    playerName: usePlayer.getState().profile.name || '主角',
    knownEvents: eventsKnownTo(state.worldEvents ?? [], rec.name, worldName, sameWorld),
  });
  const check = npcReplyCheck('NPC 观测');
  const reply = check.watch(await npcChatCompletion(sys, '请输出观测片段。', 'observe', guard.signal, check.onTrace));
  const live = useNpc.getState().npcs[id];
  if (!guard.current() || !live || live.name !== rec.name || live.archived !== rec.archived ||
      live.frozenAt !== rec.frozenAt || live.isDead !== rec.isDead) return;
  try {
    return { text: npcObservationText(reply, '观测'), turn: guard.turn };
  } catch (error) {
    check.fail(error);
    throw error;
  }
}

/** 手动只更新指定角色。同步占用请求，避免同一帧两次点击重复结算。 */
export function useNpcActions(ctx: Actions) {
  const [npcManualUpdatingId, setUpdating] = useState<string | null>(null);
  const [npcObservingId, setObserving] = useState<string | null>(null);
  const [npcObservations, setObservations] = useState<Record<string, { text: string; turn: number }>>({});
  const [npcManualToast, setToast] = useState<Toast | null>(null);
  const updating = useRef<EvolutionGuard | null>(null);
  const observing = useRef<EvolutionGuard | null>(null);

  function notify(kind: Toast['kind'], text: string) {
    const next = { kind, text };
    setToast(next);
    if (kind !== 'info') setTimeout(() => setToast(value => value === next ? null : value), 5000);
    return next;
  }

  async function observeNpc(id: string) {
    if (observing.current?.current()) return;
    const guard = ctx.evolutionTurn();
    observing.current = guard;
    setObserving(id);
    try {
      const result = await requestObservation(id, guard);
      if (result && guard.current()) setObservations(old => ({ ...old, [id]: result }));
    } catch (error) {
      if (guard.current()) notify('err', '观测失败，' + (error instanceof Error ? error.message : '接口错误'));
    } finally {
      if (observing.current === guard) { observing.current = null; setObserving(null); }
    }
  }

  async function triggerNpcUpdateManually(id: string) {
    if (updating.current?.current()) return;
    const rec = useNpc.getState().npcs[id];
    const narrative = ctx.narrative();
    const pet = rec && isPetLike(rec);
    if (isMvuMode()) { notify('err', '当前使用 MVU，请在最新回复下重 Roll MVU，常规人物演化已暂停。'); return; }
    if (!rec || rec.archived || rec.frozenAt != null) { notify('err', '该角色已不在当前演化范围内。'); return; }
    if (rec.isDead) { notify('err', '该角色已死亡。若状态有误，请先在档案中复活。'); return; }
    if (ctx.busy()) { notify('err', '请等当前回合和演化结束后再更新。'); return; }
    if (!narrative.trim()) { notify('err', '暂无正文内容，请先发送一条行动。'); return; }
    if (pet) {
      if (!usePetEvo.getState().settings.enabled) { notify('err', '宠物演化未启用'); return; }
      if (!petApiReady()) {
        const error = '请先配置宠物演化 API 或 pet 路由。';
        reportGenerationFailure({ label: '宠物演化', error, stage: '配置' });
        notify('err', error);
        return;
      }
    } else {
      const [api] = resolveApiChain('npc', getNpcApi());
      if (!api?.baseUrl || !api.apiKey) {
        const error = '请先配置 NPC 演化 API 或 npc 路由。';
        reportGenerationFailure({ label: 'NPC 演化', error, stage: '配置' });
        notify('err', error);
        return;
      }
    }
    const guard = ctx.evolutionTurn();
    const name = rec.name || id;
    updating.current = guard;
    setUpdating(id);
    const pending = notify('info', '正在更新「' + name + '」…');
    try {
      if (pet) {
        const result = await ctx.runPetEvolutionPhaseCore(narrative, id);
        if (result && guard.current() && !ctx.busy()) await ctx.saveChanges();
        if (guard.current()) notify(result ? 'ok' : 'err', '宠物「' + name + '」' + (result ? '更新完成' : '未更新，请检查演化状态。'));
      } else {
        const changes = await ctx.runNpcEvolutionForTarget(id, narrative, new Set(), guard);
        if (guard.current() && !ctx.busy() && (changes > 0 || useNpc.getState().npcs[id] !== rec)) await ctx.saveChanges();
        if (guard.current()) notify('ok', '「' + name + '」更新完成，' + (changes ? changes + ' 项变化' : '本轮无需改动'));
      }
    } catch (error) {
      if (guard.current()) notify('err', '「' + name + '」更新失败，' + (error instanceof Error ? error.message.slice(0, 80) : '请重试'));
    } finally {
      if (updating.current === guard) {
        updating.current = null;
        setUpdating(null);
        setToast(value => value === pending ? null : value);
      }
    }
  }

  return {
    npcManualUpdatingId, npcObservingId, npcObservations, npcManualToast, observeNpc, triggerNpcUpdateManually, notify,
    resetObservations: () => { setObservations({}); setToast(null); },
  };
}
