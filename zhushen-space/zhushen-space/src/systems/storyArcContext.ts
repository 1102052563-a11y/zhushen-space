import { useMisc } from '../store/miscStore';
import { useCalendar } from '../store/calendarStore';
import { useNpc } from '../store/npcStore';
import { TYPE_META, visibleIn } from './calendar';
import { activeThreads } from './plotThreads';

/** 为故事弧线规划提供当前任务、未回收伏笔、世界历和在场人物。 */
export function buildArcContext(): string {
  const M = useMisc.getState();
  const parts: string[] = [];
  const bits = [M.worldName && `世界：${M.worldName}`, M.worldTime && `世界时间：${M.worldTime}`, M.paradiseTime && `乐园时间：${M.paradiseTime}`, M.weather && `天气：${M.weather}`].filter(Boolean);
  if (bits.length) parts.push(`【当前时空】${bits.join('｜')}`);

  const tasks = M.tasks ?? [];
  parts.push(tasks.length
    ? `【进行中任务·带 id】\n${tasks.map((t) => {
      const ring = t.rings?.find((r) => r.idx === t.currentRing) ?? t.rings?.find((r) => r.status === 'active');
      return `- ${t.id}｜${t.kind === '主线' ? '主线' : '支线'}「${t.name}」${ring ? `·当前环 ${ring.idx}：${ring.goal}` : ''}${t.locked ? '·已锁定' : ''}`;
    }).join('\n')}`
    : '【进行中任务】（无）');

  const live = activeThreads(M.storyThreads, M.worldName);
  parts.push(live.length
    ? `【未回收伏笔·带编号】\n${live.map(t => `- ${t.id}｜「${t.title}」·${t.state || '埋下'}${t.expect ? '·预期回收：' + t.expect : ''}`).join('\n')}`
    : '【未回收伏笔】（无）');

  // 和信息条一致，仅保留当前世界和跨世界的日历条目。
  const alm = visibleIn(useCalendar.getState().items, M.worldName);
  parts.push(alm.length
    ? `【世界历·带 id（只列本世界可见的：本世界专属 + 跨世界）】\n${alm.map((it) => `- ${it.id}｜${it.month}/${it.day}${(it.days ?? 1) > 1 ? `起${it.days}天` : ''} ${TYPE_META[it.type].label}「${it.name}」${it.world ? `·${it.world}` : '·跨世界'}`).join('\n')}`
    : '【世界历】（无）');

  try {
    const npcs = Object.values(useNpc.getState().npcs).filter((n) => n.onScene && !n.isDead && !n.archived).slice(0, 10);
    if (npcs.length) parts.push(`【在场角色】${npcs.map((n) => `${String(n.name || n.id).split('|')[0]}${n.realm ? `（${n.realm}）` : ''}`).join('、')}`);
  } catch { /* NPC 库不可用则略过 */ }
  const truths = (M.truths ?? []).slice(0, 12);
  if (truths.length) parts.push(`【已确立真相（不知情角色不能直接获知）】\n${truths.map((t, i) => `${i + 1}. ${t}`).join('\n')}`);

  return parts.join('\n\n');
}

/** 仅在需要规划时加载最近正文，避免在模块初始化时打开对话库。 */
export async function buildArcNarrativeTail(): Promise<string> {
  try {
    const { loadForDisplay } = await import('./chatDb');
    const all = await loadForDisplay();
    const tail = all.filter((m) => m.role === 'user' || (m.role === 'assistant' && !String(m.content || '').startsWith('🎬'))).slice(-4);
    const parts: string[] = [];
    let total = 0;
    for (let i = tail.length - 1; i >= 0; i--) {
      const t = `【${tail[i].role === 'user' ? '主角行动' : '正文'}】${String(tail[i].content || '').trim()}`;
      total += t.length;
      parts.unshift(t);
      if (total > 3500) break;
    }
    return parts.join('\n\n');
  } catch { return ''; }
}
