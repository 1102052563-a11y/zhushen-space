import { useItems } from '../store/itemStore';
import { useMvuRollFailure } from '../store/mvuRollFailure';
import type { MvuBaseline } from './mvu/narrative';
import { useLocations } from '../store/locationStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { useOutfits } from '../store/outfitStore';
import { usePlayer } from '../store/playerStore';
import { sweepAchievements } from './achievementEngine';
import { captureBackground } from './backgroundTasks';
import { extractMonthDay } from './calendar';
import type { rollGemDrops } from './gemDrop';
import { sameRoomTurn } from './mpSession';
import { reconcileHomeWorld, reconcilePlayerVitals, syncPlayerVitalsMax } from './playerVitals';
import { expireStatuses } from './statusCommands';
import { captureMvuOpening } from './saveManager';
import type { TurnPoint } from './turnRecovery';
import { TurnSettlement } from './turnSettlement';
import { reconcileWorldScope } from './worldEntry';

export type TurnGemDrops = ReturnType<typeof rollGemDrops>;
type Anchor = {
  id: number; turn: number; input: string; displayed: string; point?: TurnPoint;
  mvu?: { pending?: string; update?: string; world?: string; teamReply?: string };
  // 每个存档只关联最新回合的重算资料，聊天楼层仅留关联编号。
  landReceipt?: import('./landProposal').LandReceipt;
  mvuBefore?: MvuBaseline;
  opening?: ReturnType<typeof captureMvuOpening>;
};

/* 🗺 足迹观察（观察式记录）：主角位置变了就记进已探索地点树。
   一个观察点覆盖所有写入路径（AI 指令/手动编辑/演化改写），连续同地不重复计数。幂等，可每回合调。 */
function reconcileLocationTrail(): void {
  try {
    const loc = usePlayer.getState().profile.location || '';
    if (!loc.trim()) return;
    const M = useMisc.getState();
    useLocations.getState().recordVisit(loc, M.worldName || '', M.turnCount || 0);
  } catch { /* 静默 */ }
}

/* 👗 日期变化自动随机换装（借鉴V3.2）：世界时间进入新的一天时，为开了「每日随机」的角色从随机候选换一套。
   幂等（同日只换一次）；解析不出日期=世界没在走日历，静默不动。 */
function reconcileOutfitDaily(): void {
  try {
    const md = extractMonthDay(useMisc.getState().worldTime);
    if (!md) return;
    const changed = useOutfits.getState().runDailyRandom(`${md.month}-${md.day}`);
    if (changed.length) console.log(`[衣柜] 👗 新的一天，自动随机换装：${changed.join('、')}`);
  } catch { /* 静默 */ }
}

/** 一局共用同一组回合引用。回退、重算与重试即使复用相同回合号，也不能复用旧请求的写入权限。 */
export function createNarrativeState() {
  const turnCountRef = { current: 0 };
  const lastUserInputRef = { current: '' };
  const lastNarrativeRef = { current: '' };
  const lastRawNarrativeRef = { current: '' };
  const eventBookRef = { current: null as TurnSettlement | null };
  const savedDrops = { current: [] as TurnGemDrops };
  const generationEpoch = { current: 0 };
  const replayAnchor = { current: null as Anchor | null };
  const opening = { current: undefined as Anchor['opening'] };

  function captureTurnIdentity() {
    const room = useMp.getState();
    const generation = generationEpoch.current;
    const turn = turnCountRef.current;
    return () => generationEpoch.current === generation && turn === turnCountRef.current && sameRoomTurn(room);
  }

  function capturePublication() {
    const sameTurn = captureTurnIdentity();
    const live = captureBackground();
    return () => live() && sameTurn();
  }

  function eventBook(turn = turnCountRef.current) {
    if (turn !== turnCountRef.current) throw Error('回合已经变化，旧请求不能替换当前结算记录。');
    if (eventBookRef.current?.turn !== turn) eventBookRef.current = new TurnSettlement(turn);
    return eventBookRef.current;
  }
  // 单机、联机与重放都从同一处推进累计回合数以及物品回收站时钟。
  function advanceTurnCount(openingInput?: string | Anchor['opening']) {
    opening.current = undefined;
    if (turnCountRef.current === 0 && openingInput) {
      try { opening.current = typeof openingInput === 'string' ? captureMvuOpening(openingInput) : openingInput; }
      catch (error) { console.warn('[MVU] 无法记录开局快照，本次开局不能重 Roll', error); }
    }
    const turn = ++turnCountRef.current;
    useMisc.getState().setTurnCount(turn);
    useItems.getState().setItemTurn(turn);
    return turn;
  }
  function invalidateReplay() {
    const { failure, fill, history } = useMvuRollFailure.getState();
    if (failure || fill || history) useMvuRollFailure.setState({ failure: undefined, fill: undefined, history: undefined });
    generationEpoch.current++;
    savedDrops.current = [];
    lastRawNarrativeRef.current = '';
    lastNarrativeRef.current = '';
    replayAnchor.current = null;
    eventBookRef.current = null;
  }
  return {
    turnCountRef, lastUserInputRef, lastNarrativeRef, lastRawNarrativeRef, eventBookRef,
    savedDrops, generationEpoch, replayAnchor, opening, eventBook, advanceTurnCount, invalidateReplay, capturePublication, captureTurnIdentity,
  };
}

export type NarrativeState = ReturnType<typeof createNarrativeState>;

export function prepareNarrativeTurn(turn: number, reconcilePartyLifecycle: () => void) {
  expireStatuses(turn);                      // 回合推进：清理已过期的限时状态（主角+NPC）
  reconcileHomeWorld();                  // 回归乐园一致性兜底：时间同步 + 任务世界势力移出当前世界
  reconcileWorldScope();                 // 🧊 人在乐园却还有任务世界土著没冻（读档/AI 直接改 worldName 等路径）→ 补冻
  reconcilePlayerVitals();               // HP/EP 兜底：仍是 100/50 旧默认时按六维重算为满
  syncPlayerVitalsMax();                  // 每回合：同步存储上限=真实上限（当前 HP/EP 由正文末尾<状态结算>驱动，本函数不补血）
  reconcilePartyLifecycle();             // 临时队伍：非当前世界的队友自动解散（离场归档；有冒险团则弹转正）
  sweepAchievements();                   // 🏅 成就图鉴：对各 store 快照机械求值，达标自动解锁（幂等·零API）
  reconcileOutfitDaily();                // 👗 新的一天 → 每日随机换装（幂等·零API）
  reconcileLocationTrail();              // 🗺 位置变化 → 记进已探索地点树（幂等·零API）
}
