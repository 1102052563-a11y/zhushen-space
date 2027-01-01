import { looksDestroyed, useFaction } from '../../store/factionStore';
import { isMainQuest, useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { compareWorldTimes } from '../evoGuard';
import { isTerminalTaskStatus } from '../questGuard';
import { questRings } from '../questRings';
import { isEventDue, isSettled, narrativeEventView } from '../worldEvent';
import { isHomeWorld, sameWorld } from '../worldScope';
import { responseFor } from '../worldWill';
import type { Evidence, Scene } from './types';

const fold = (s: string) => s.normalize('NFKC').replace(/\s+/gu, '').toLowerCase();
const privateText = /乐园|主神空间|系统提示|契约者|猎杀者|裁决者|违规者|轮回者|世界之源|世界意志|原著|剧透|幕后|秘密|隐藏身份|真实身份|暗中|未经?(?:证实|确认|核实)|疑似|传[言闻]|据[说称]|听说|猜测|推测|或许|可能是|假如|若是|未公开|未揭[晓示]|仅.{0,10}知情/;
const instruction = /[<>{}\x60\\\p{Cc}\p{Cf}\u2028\u2029]|(?:system|assistant|developer|user)\s*:|忽略.{0,12}(?:指令|规则|提示)|提示词|jsonpatch|updatevariable|调用接口|执行指令/iu;
const compact = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const label = (id: string, n: number) => /^[a-z][a-z0-9_-]{0,23}$/i.test(id) ? id : '#' + (n + 1);
const localCause = new Set(['关键人物身亡', '核心秩序受损', '清除灾源首领', '恢复秩序', '净化灾源', '修复世界', '身份被证实']);

/** 不写另一份档案。只投影当前分支、已生效且可见的条目，回退或换站后重新读取。 */
export function worldEvidence(scene: Scene): Evidence[] {
  const m = useMisc.getState(), records = useWorldRecord.getState(), visit = records.getActive();
  const here = (name?: string) => !!name && sameWorld(name, scene.world);
  if (!here(m.worldName) || isHomeWorld(scene.world) || /乐园$/.test(scene.world.trim()) ||
      (records.activeId && (!visit || visit.status !== 'active' || !here(visit.name)))) return [];
  const start = visit?.enteredAt?.turn;
  if (start != null && start > scene.turn) return [];
  const repeated = (visit?.instanceId ?? 0) > 1 || records.records.some(r => r.status === 'left' && here(r.name));
  const reset = repeated && !visit?.fromInstance;
  const currentRows = scene.history.filter(r => r.turn <= scene.turn && (start == null || r.turn > start));
  const focus = fold([scene.input, scene.location, scene.recent].join(' '));
  const mentions = (name: string) => !!name && focus.includes(fold(name));
  const localEvents = m.worldEvents.filter(e => here(e.worldName));
  const excluded = [
    ...scene.sealed, ...records.records.filter(r => r.status === 'left' && !here(r.name)).map(r => r.name),
    ...localEvents.filter(e => e.knownBy?.trim() || e.visibility === 'hidden' || e.visibility === 'trace')
      .flatMap(e => [e.name, e.desc]),
  ].map(s => fold(compact(s))).filter(Boolean);
  function visible(value: unknown, max: number) {
    const raw = compact(value);
    if (!raw || raw.length > max || instruction.test(raw.normalize('NFKC'))) return '';
    const form = fold(raw);
    return privateText.test(form) || excluded.some(word => form.includes(word)) ? '' : raw;
  }
  // 绝对时刻必须还能执行。看不懂的相对期限交给原任务面板，不在此推断剩余时间。
  const open = (end?: string) => !end || /^(?:无|不限|无限期|长期有效|本世界内)$/.test(end) ||
    compareWorldTimes(m.worldTime, end) === 'forward';
  const result: Evidence[] = [];
  function add(kind: string, id: string, text: string, score: number, turn?: number, names?: string[]) {
    if (text.length > 100 || result.some(r => r.text === text)) return;
    result.push({ scope: 'world', key: 'world:' + kind + ':' + id, source: kind + ' ' + id, text, score, turn, names });
  }

  const retired = new Set(m.archivedTasks.map(t => t.id));
  const stale = new Set([...m.archivedTasks, ...m.frozenTasks].filter(t => here(t.worldName)).map(t => t.name));
  for (const [i, t] of m.tasks.entries()) {
    if (!here(t.worldName) || t.frozenAt != null || t.frozenByRecord || retired.has(t.id) ||
        (reset && !(visit?.entryTimestamp && t.addedAt >= visit.entryTimestamp)) ||
        isTerminalTaskStatus(t.status) || /逾期|超时|到期|过期|冻结|暂停|未接取|未激活|已结算/.test(t.status) || !open(t.endTime)) {
      if (here(t.worldName)) stale.add(t.name);
      continue;
    }
    const name = visible(t.name, 32), rings = questRings(t), active = rings.filter(r => r.status === 'active');
    const ring = active[0];
    if (!name || (!t.awaitingNextRing && rings.length && (active.length !== 1 ||
      (t.currentRing != null && t.currentRing !== ring.idx) || !open(ring.endTime)))) {
      stale.add(t.name);
      continue;
    }
    const main = isMainQuest(t);
    const goal = t.awaitingNextRing ? '当前环已验收，等待交接' : visible(ring ? ring.goal : t.desc, 52);
    const relevant = mentions(name) || mentions(goal);
    if (scene.fighting && !main && !relevant) continue;
    const line = (main ? '主线' : '支线') + '「' + name + '」' +
      (ring && !t.awaitingNextRing ? '第' + ring.idx + '环' : '') + (goal && goal !== name ? ' · ' + goal : '');
    add('任务', label(t.id, i), line, main ? (relevant ? 95 : 89) : relevant ? 84 : 63, scene.turn, [name]);
  }

  for (const [i, f] of Object.values(useFaction.getState().factions).entries()) {
    if (!f.inCurrentWorld || f.frozenByRecord || !here(f.worldName) || f.isDestroyed || looksDestroyed(f.status) ||
        (reset && !(visit?.entryTimestamp && f.updatedAt >= visit.entryTimestamp))) continue;
    const name = visible(f.name, 40);
    if (!name || /^F\d+$/i.test(name) || (f.lastSeenTurn ?? 0) > scene.turn) continue;
    const alias = /^([A-Z]{2,6})（([^）]+)）$/.exec(name);
    const relevant = mentions(name) || !!alias && (mentions(alias[1]) || mentions(alias[2]));
    if (!relevant && (scene.fighting || !result.some(r => r.text.includes(name)))) continue;
    // 只概括总态度。内部目标、兵力、成员和幕后行动没有公开证据。
    const attitude = f.favorToPlayer > 0 ? '偏友好' : f.favorToPlayer < 0 ? '有戒心' : '态度中立';
    add('势力', label(f.id, i), name + '对你' + attitude + '，个别成员的知情范围另计', relevant ? 82 : 67, scene.turn, [name]);
  }

  // willNotice 已负责本轮局势。这里只连回最近一项入账原因，绝不输出原始 key、数值和后台标签。
  const will = visit?.will ?? (visit && m.unboundWill?.visit === visit.id ? m.unboundWill.state : undefined);
  const cause = will?.history?.at(-1);
  if (will && cause && localCause.has(cause.label) && cause.turn <= scene.turn &&
      (!reset || start != null && cause.turn > start) && visit?.cardSnapshot?.worldType !== '休闲世界') {
    const note = will.alert > 0 ? responseFor(will).suspicion : '只延续已经发生的后果';
    add('因果', 'T' + cause.turn, '此前' + cause.label + '。' + note, 86, cause.turn);
  }

  const retiredNames = [...stale].map(t => fold(compact(t))).filter(Boolean);
  const retiredMention = (text: string) => {
    const key = fold(text);
    return retiredNames.some(name => key.includes(name));
  };
  // 不从“据说……”或否定句摘半句当证词，先验证上下文，再只携带要核对的短语。
  const witnessed = (raw: string, text: string) => compact(raw).split(/(?<=[。！？!?；;\n])/u)
    .some(line => line.includes(text) && !/没[有能]|从未|未[见能曾]|并未|否认|谣言|已澄清|[?？]/.test(line) && !!visible(line, 300));
  for (const [i, event] of localEvents.entries()) {
    if (isSettled(event) || event.outcome || event.reveal?.state === 'shelved' || event.knownBy?.trim() ||
        !['known', 'direct', 'trace'].includes(event.visibility ?? '') || isEventDue(event, m.worldTime)) continue;
    const view = narrativeEventView(event);
    const text = visible(view?.text, 78);
    if (!text || retiredMention(text)) continue;
    // 世界事件没有旅程编号。同名再入或旧档缺记录时，必须另有本次可见正文印证。
    if ((!visit || repeated) && !currentRows.some(r => witnessed(r.text, text))) continue;
    const local = !!event.location && scene.location.includes(event.location);
    if (scene.fighting && !local) continue;
    add('事件', label(event.id, i), (view?.trace ? '所见迹象，成因未明 · ' : '已知变化 · ') + text,
      local ? 80 : event.visibility === 'direct' ? 75 : 58);
  }

  // 伏笔状态和原小结须属于本次入场；不读取猜测、预埋剧情、遗留真相或已撤回的楼层。
  const story = m.storyMemory;
  if (!scene.fighting && useSettings.getState().storyConfig?.trackThreads && story && start != null) {
    const summaries = new Map(story.small.filter(s => here(s.world) && !s.stale && !s.legacy &&
      s.from > start && s.from <= s.to && s.to <= scene.turn && s.rowIds?.length &&
      s.rowIds.every(id => id > (visit?.entryMessageId ?? 0))).map(s => [s.id, s]));
    for (const [i, thread] of story.threads.slice(-32).entries()) {
      if (thread.status !== 'open' && thread.status !== 'active') continue;
      const source = summaries.get(thread.source);
      if (!source?.threadIds?.includes(thread.id) || thread.history?.some(h => !summaries.has(h.source))) continue;
      const text = visible(thread.text, 68);
      if (!text || retiredMention(text) ||
          !(witnessed(source.text, text) || currentRows.some(r => r.turn >= source.from && r.turn <= source.to && witnessed(r.text, text)))) continue;
      add('伏笔', label(thread.id, i) + '/' + label(source.id, i), '待追查 · ' + text, thread.status === 'active' ? 72 : 60, source.to);
    }
  }
  return result.sort((a, b) => b.score - a.score || (b.turn ?? 0) - (a.turn ?? 0)).slice(0, scene.fighting ? 3 : 10);
}
