import { gameStorage } from '../../platform/gameStorage';
import type { ChatMessage } from '../chatMessage';
import type { NarrativeState, TurnGemDrops } from '../narrativeState';
import { compressWithMark, decompressMaybe } from '../compressedStorage';
import { MVU_REPLAY_KEY, reviveMvuOpening } from '../saveManager';
import { isRecord } from '../portableSecrets';
import { lastRow } from '../recentNarrative';
import { anchorHash } from '../turnFingerprint';
import { readTurnPoint, type TurnPoint } from '../turnRecovery';
import { readLandReceipt, type LandReceipt } from '../landProposal';
import { readTeamReply } from '../turnReplay';
import type { MvuBaseline } from './narrative';
import { readMvuContext } from './contextOptions';
import type { readRecalculation } from '../turnReplay';

type RecordOnFloor = ChatMessage['mvu'];
interface Snapshot {
  version: 1;
  replayId: string;
  turn: number;
  id: number;
  input: string;
  user: string;
  displayed: string;
  narrative: string;
  code: string;
  appliedCode?: string;
  separate: boolean;
  teamReply?: string;
  landReceipt?: LandReceipt;
  drops: TurnGemDrops;
  before: MvuBaseline;
  point: TurnPoint;
  opening?: { stores: Record<string, string> };
}

function validBaseline(value: MvuBaseline, turn: number) {
  const d = value?.data;
  return isRecord(d) && isRecord(d.主角) && isRecord(d.世界) && isRecord(d.杂项) &&
    d.杂项._累计回合 === turn && isRecord(d.背包) && isRecord(d.在场NPC) &&
    typeof value.rules === 'string' && !!value.rules.trim() &&
    (value.worldBookText == null || typeof value.worldBookText === 'string') &&
    (value.facilityGranted == null || (Array.isArray(value.facilityGranted) &&
      value.facilityGranted.every(s => typeof s === 'string')));
}

function userKey(user: ChatMessage) {
  // 正则、检定可能使模型输入与屏幕文字不同，分别保存原行动和玩家楼指纹。
  // 同一张图片在内存、SQLite 及导出档中会分别是 data URL、令牌或新引用。
  // 本轮的唯一编号绑定回复，附件只比数量，严禁将整张图写进变量快照。
  return anchorHash(user) + '/' + (user.inputImages?.length ?? 0);
}

/** 只持久化最后一个可重算回合。聊天楼层存关联编号，不附带第二份变量、对话或图片。 */
export function saveMvuReplay(state: NarrativeState, user: ChatMessage | undefined, record: RecordOnFloor): boolean {
  const anchor = state.replayAnchor.current;
  const narrative = state.lastRawNarrativeRef.current;
  if (!anchor?.mvuBefore || !anchor.mvu || !record?.replayId || !narrative || !user || user.role !== 'user' ||
      anchor.turn !== state.turnCountRef.current || !validBaseline(anchor.mvuBefore, anchor.turn)) return false;
  const stores = anchor.opening?.slot?.data.stores;
  const point = stores ? readTurnPoint(stores) : anchor.point;
  if (!point || point.before !== anchor.turn - 1 || !!stores !== (anchor.turn === 1)) return false;
  try {
    const { data, rules, worldBookText, facilityGranted, context } = anchor.mvuBefore;
    const snapshot: Snapshot = {
      version: 1, replayId: record.replayId, turn: anchor.turn, id: anchor.id, user: userKey(user),
      input: anchor.input, displayed: anchor.displayed, narrative, code: record.code, separate: !!record.separate,
      appliedCode: record.edited ? record.appliedCode : undefined, teamReply: anchor.mvu.teamReply,
      landReceipt: anchor.landReceipt, drops: state.savedDrops.current, before: { data, rules, worldBookText, facilityGranted, context },
      point: { id: point.id, before: point.before }, ...(stores ? { opening: { stores } } : {}),
    };
    gameStorage.setItem(MVU_REPLAY_KEY, compressWithMark(JSON.stringify(snapshot)));
    return true;
  } catch {
    // 网页空间不足时不能让一个可选记录拖垮常规自动存档。
    clearMvuReplay();
    return false;
  }
}

export function clearMvuReplay() {
  try { if (gameStorage.getItem(MVU_REPLAY_KEY) != null) gameStorage.removeItem(MVU_REPLAY_KEY); }
  catch { /* 存储不可用时保留内存中的记录，旧编号也不能匹配下一楼。 */ }
}

function readPolicy(context: MvuBaseline['context'], turn: number) {
  if (!context) return;
  if (context.turn !== turn || typeof context.recent !== 'string' || !isRecord(context.index) ||
      !Number.isSafeInteger(context.budget) || context.budget < 0 ||
      !Object.values(context.index).every(p => Array.isArray(p?.names) && p.names.every(n => typeof n === 'string')) ||
      (context.storyIndices !== undefined && (!Array.isArray(context.storyIndices) ||
        !context.storyIndices.every(n => Number.isSafeInteger(n) && n >= 0)))) throw Error('原楼变量视图无效');
  // 旧回放未按场景缩写规则，恢复只作用于原楼。
  const sceneRules = context.options?.sceneRules === true;
  return { ...context, options: { ...readMvuContext(context.options), battleFocus: context.options?.battleFocus === true, sceneRules } };
}

/** 跨页重算复用重算前的备份。只提取经过回合、原楼和分支核对的视图参数，不读取新局的设置。 */
export function rerollPolicy(raw: string | undefined, data: ReturnType<typeof readRecalculation>, turn: number) {
  if (!raw || !data.mvu?.reroll) return;
  const saved: Snapshot = JSON.parse(decompressMaybe(raw)!);
  if (saved?.version !== 1 || saved.turn !== turn || saved.input !== data.input ||
      saved.displayed !== data.mvu.reroll.content || !validBaseline(saved.before, turn) ||
      !saved.point?.id || saved.point.before !== turn - 1 ||
      (data.point ? data.point.id !== saved.point.id : turn !== 1 || !saved.opening))
    throw Error('重算前的变量视图与原回合不符，已停止重算。');
  // 首轮只重算 MVU 时保留了当前万族进度。必须复用真正的开局前快照，
  // 否则稍后选择「重新生成正文」会把第一楼的快讯和进度带回开场，再推进一次。
  if (turn === 1 && saved.opening) data.originalOpening = reviveMvuOpening(saved.input, saved.opening.stores);
  return readPolicy(saved.before.context, turn);
}

/** 单机启动完成后只恢复重算能力，不执行补丁、不启动请求。数据不匹配时不改动任一引用。 */
export function resumeMvuReplay(state: NarrativeState, rows: ChatMessage[], point?: TurnPoint | null): boolean {
  const last = rows.at(-1);
  const user = lastRow(rows, row => row.role === 'user');
  if (!user || last?.role !== 'assistant' || !last.mvu?.replayId || last.narrativeDraft) return false;
  try {
    const raw = decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY));
    if (!raw) return false;
    const s: Snapshot = JSON.parse(raw);
    const turn = state.turnCountRef.current;
    if (s?.version !== 1 || !Number.isSafeInteger(turn) || turn < 1 || turn !== s.turn ||
        s.replayId !== last.mvu.replayId || s.id !== last.id || s.user !== userKey(user) ||
        s.displayed !== last.content || s.code !== last.mvu.code || s.separate !== !!last.mvu.separate ||
        s.appliedCode !== (last.mvu.edited ? last.mvu.appliedCode : undefined) ||
        (last.mvu.edited && (last.mvu.pending || typeof s.appliedCode !== 'string' || !s.appliedCode.trim())) ||
        typeof s.input !== 'string' || !s.input.trim() || typeof s.narrative !== 'string' || !s.narrative.trim() ||
        !validBaseline(s.before, turn) || s.point?.before !== turn - 1 || !s.point.id ||
        !Array.isArray(s.drops) || !s.drops.every(d => d?.category === '宝石' && typeof d.name === 'string' &&
          Number.isSafeInteger(d.quantity) && d.quantity > 0)) return false;

    let opening;
    if (turn === 1) {
      if (rows.length !== 2 || rows[0] !== user || !s.opening?.stores ||
          readTurnPoint(s.opening.stores)?.id !== s.point.id) return false;
      opening = reviveMvuOpening(s.input, s.opening.stores);
    } else if (s.opening || point?.before !== turn - 1 || point.id !== s.point.id) return false;
    if (s.before.context) s.before.context = readPolicy(s.before.context, turn);
    const world = s.before.worldBookText;
    state.replayAnchor.current = {
      id: s.id, turn, input: s.input, displayed: s.displayed, point: opening ? undefined : s.point,
      opening, mvuBefore: s.before, ...(s.landReceipt && { landReceipt: readLandReceipt(s.landReceipt, turn) }),
      mvu: { world, update: s.appliedCode ?? (s.separate ? s.code : undefined), pending: last.mvu.pending, teamReply: readTeamReply(s.teamReply) },
    };
    state.lastUserInputRef.current = s.input;
    state.lastRawNarrativeRef.current = s.narrative;
    state.savedDrops.current = s.drops;
    return true;
  } catch { return false; }
}
