import type { ChatMessage } from '../chatMessage';
import { isDesktop } from '../../platform';
import { clearResumeFlag, getResumeFlag, setResumeFlag } from '../resumeFlag';
import { loadSlot, saveSlot, type InstallTurn } from '../saveManager';
import { AUTOSNAP_PREFIX } from '../turnAutoSave';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { failedRoll, readRollHistory } from './rerollFeedback';
import type { MvuReroll } from './narrative';
import { rejectMvuReplay } from './settlementDiagnostics';

// 回退点是行动前的进度，不能用它恢复重算前刚做的交易、私信和其他面板操作。
// 独立的本地滚动档自带原回退点。跨页重放只带编号，不在会话标志里塞进度或配置。
const noticeKey = 'drpg-mvu-recovered';
export function validRerollSlot(value: unknown): value is string {
  return typeof value === 'string' && /^autosnap_\d+_mvu_[a-z0-9-]{1,48}$/.test(value);
}

export function saveBeforeReroll(rows: ChatMessage[], turn: number) {
  const suffix = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  const id = AUTOSNAP_PREFIX + Date.now() + '_mvu_' + suffix;
  return saveSlot(id, '重算前 · 第 ' + turn + ' 回合', rows, false);
}

export async function recoverRejectedReroll(reroll: MvuReroll, turn: number, id: number, cause: unknown, restored: () => void,
  install?: InstallTurn) {
  if (!validRerollSlot(reroll.checkpoint)) {
    rejectMvuReplay(reroll, cause, 'failed');
    throw cause;
  }
  const reason = cause instanceof Error ? cause.message : typeof cause === 'string' ? cause : '更新未能提交。';
  try {
    const ok = await loadSlot(reroll.checkpoint, () => {
      restored();
      const group = reroll.selection?.indices.join();
      const history = reroll.history && failedRoll(reroll.history, reason, group);
      setResumeFlag(noticeKey, JSON.stringify({ turn, id, reason, group, history, code: reroll.selection?.response ?? reroll.code }));
    }, undefined, install);
    if (!ok) throw Error('未找到重算前的备份');
    rejectMvuReplay(reroll, cause, 'restored');
  } catch (error) {
    rejectMvuReplay(reroll, cause, 'failed');
    // 备份恢复失败也要保留重算失败的原因。不能重新取令牌覆盖此时发生的真实进度变化。
    const detail = error instanceof Error ? error.message : String(error);
    const section = isDesktop() ? '自动快照' : '自动备份';
    throw Error(reason.replace(/。+$/, '') + '。自动恢复未完成（' + detail + '）。请先别刷新或发送新行动。打开「存档管理 → ' +
      section + '」，核对「重算前 · 第 ' + turn + ' 回合」的时间，确认后再回滚。');
  }
}

export function readRerollNotice(turn: number, id: number) {
  const raw = getResumeFlag(noticeKey);
  clearResumeFlag(noticeKey);
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (data?.turn !== turn || data.id !== id || typeof data.code !== 'string' || typeof data.reason !== 'string') return;
    useMvuRollFailure.setState({ history: readRollHistory(data.history), failure: { id, code: data.code, reason: data.reason,
      group: typeof data.group === 'string' ? data.group : undefined } });
    return 'MVU 重算未通过，已恢复重算前的存档，包含私信和手动操作。' + data.reason;
  } catch { return; }
}
