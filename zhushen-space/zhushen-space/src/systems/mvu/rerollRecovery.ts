import type { ChatMessage } from '../chatMessage';
import { clearResumeFlag, getResumeFlag, setResumeFlag } from '../resumeFlag';
import { loadSlot, saveSlot } from '../saveManager';
import { AUTOSNAP_PREFIX } from '../turnAutoSave';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import type { MvuReroll } from './narrative';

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

export async function recoverRejectedReroll(reroll: MvuReroll, turn: number, id: number, cause: unknown, restored: () => void) {
  if (!validRerollSlot(reroll.checkpoint)) throw cause;
  const reason = cause instanceof Error ? cause.message : '更新未能提交。';
  const ok = await loadSlot(reroll.checkpoint, () => {
    restored();
    setResumeFlag(noticeKey, JSON.stringify({ turn, id, reason, code: reroll.selection?.response ?? reroll.code }));
  });
  if (!ok) throw Error('未找到重算前的备份。请打开存档检查自动备份。');
}

export function readRerollNotice(turn: number, id: number) {
  const raw = getResumeFlag(noticeKey);
  clearResumeFlag(noticeKey);
  if (!raw) return;
  try {
    const data = JSON.parse(raw);
    if (data?.turn !== turn || data.id !== id || typeof data.code !== 'string' || typeof data.reason !== 'string') return;
    useMvuRollFailure.setState({ failure: { id, code: data.code, reason: data.reason } });
    return 'MVU 重算未通过，已恢复重算前的存档，包含私信和手动操作。' + data.reason;
  } catch { return; }
}
