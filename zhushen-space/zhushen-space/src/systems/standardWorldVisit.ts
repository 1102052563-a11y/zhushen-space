import { isMainQuest, useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { mentionsRealm } from './realmIdentity';
import { useWorldRecord } from '../store/worldRecordStore';
import type { ChatMessage } from './chatMessage';
import { parseWorldTime } from './evoGuard';
import { isHomeWorld, sameWorld } from './worldScope';

// 仅补首趟行程。预告、倒计时和人物口述的目的地都不足以证明已经落地。
function landed(text: string, name: string) {
  const lines = text.replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"\n]*"|\*\*/g, '')
    .split(/\r?\n/).map(line => line.replace(/^[\s>*【]+/, '').trim()).filter(Boolean);
  let declared = false, arrived = false;
  for (const line of lines) {
    if (/(?:传送|投放)(?:已)?(?:失败|中断|取消)|(?:尚未|未能|取消)(?:进入|传送|投放)/.test(line)) return false;
    if (/^(?:下一站|世界|任务世界|入场|传送|投放)?(?:预告|预览|演示|模拟传送)/.test(line)) return false;
    if (/预告|预览|演示|即将|预计|假如|如果|倒计时|尚未|未能|能否|是否/.test(line)) continue;
    const target = /^进入世界\s*[：:]\s*([^（(｜|】]+)/.exec(line)?.[1];
    if (target && !sameWorld(target, name)) return false;
    if (target) declared = true;
    if (!line.includes(name)) continue;
    if (declared && /^(?:本地时间与降落点|降落点|落地点|投放地点)\s*[：:]/.test(line)) arrived = true;
    const place = /(?:你们?|^|[。！!，,：:])已(?:经)?(?:正式)?(?:进入|抵达|降落在|传送至)(?:任务世界|衍生世界)?\s*[：:]?\s*(.*)/.exec(line)?.[1];
    if (place?.startsWith(name)) arrived = true;
  }
  return arrived;
}

// 旧版缺记录时，仅核对紧邻的上一个正式回复。手动世界卡已有自己的入场流程。
export function previousWorldStory(rows: ChatMessage[], id?: number) {
  if (id == null) return;
  let current = rows.length - 1;
  while (current >= 0 && rows[current].role !== 'assistant') current--;
  if (rows[current]?.id !== id || rows[current].mvu || rows[current].narrativeDraft) return;
  for (let i = current - 1; i >= 0; i--) {
    const row = rows[i], text = row.raw || row.content;
    if (row.role === 'user' && /^\s*【进入世界[:：]/.test(text)) return;
    if (row.role !== 'assistant') continue;
    if (row.mvu || row.narrativeDraft || text.includes('<世界结算>')) return;
    const action = rows[i - 1];
    if (action?.role === 'user' && /^\s*【进入世界[:：]/.test(action.raw || action.content)) return;
    return text;
  }
}

export function recordFirstWorldVisit(before: ReturnType<typeof useMisc.getState>, turn: number,
  narrative: string, previousStory?: () => string | undefined) {
  const records = useWorldRecord.getState(), now = useMisc.getState();
  const name = now.worldName.trim(), boundary = now.lastWorldSettleAt;
  if (records.activeId || records.records.length || !name || isHomeWorld(name) || turn < 1 ||
      turn !== now.turnCount || !boundary || before.archivedTasks.length || before.frozenTasks.length) return;
  const entering = isHomeWorld(before.worldName);
  if (entering ? before.worldTime === now.worldTime || before.lastWorldSettleAt === boundary
    : turn < 2 || before.worldName !== now.worldName || before.lastWorldSettleAt !== boundary) return;
  const at = entering ? now : before, entryTurn = entering ? turn : turn - 1;
  const time = at.worldTime.trim();
  if (!time || time === at.paradiseTime || /轮回历/.test(time) || isHomeWorld(time) || parseWorldTime(time).clockMin == null) return;
  const main = at.tasks.find(t => isMainQuest(t) && sameWorld(t.worldName, name) &&
    t.miscCreatedTurn === entryTurn && t.addedAt > boundary);
  if (!main || (entering && before.tasks.some(t => t.id === main.id))) return;
  const story = entering ? narrative : previousStory?.();
  if (!story || (!entering && !mentionsRealm(story, usePlayer.getState().profile.homeParadise)) || !landed(story, name)) return;
  const id = records.activateWorld({ name, tier: at.worldTier, turn: entryTurn, worldTime: time });
  // 主线先于本次补记写入。沿用 setTime 的入场边界，否则结算会把已登记的任务算到上一次行程。
  records.updateRecord(id, { entryTimestamp: boundary });
}
