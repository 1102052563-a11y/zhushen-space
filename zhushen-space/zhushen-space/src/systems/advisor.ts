import { ADVISOR_SYSTEM_RULE } from '../promptRules';
import { useAdvisor, type AdvisorMsg } from '../store/advisorStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { realmProfile } from './realmIdentity';
import { getPrompt } from '../store/promptOverrideStore';
import { activeApiRoute, endpointToConfig, resolveApiChain, useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { captureBackground } from './backgroundTasks';
import { TYPE_META } from './calendar';
import type { ChatMessage } from './chatMessage';
import { effectiveResource } from './derivedStats';
import { playerMaxEp, playerMaxHp } from './playerVitals';
import {
  advisorTasks, advisorThreads, advisorCalendar, applyProposal, parseProposals, stripProposalsForApi,
} from './proposalCard';
import { stripLeakedThinking } from './stateApply';
import { threadCandidates } from './storyMemory/plotThreads';
import { storyFacts as advisorProse } from './storyFacts';

const trimTo = (text: string, max: number) => text.length <= max ? text : text.slice(0, max - 1) + '…';
const join = (values: (string | undefined)[]) => values.filter(Boolean).join(' · ');

function section(title: string, lines: string[], limit: number) {
  if (!lines.length) return '';
  // 留出省略标记，避免在编号中间截断一条可被引用的记录。
  let text = '【' + title + '】';
  for (const line of lines) {
    const row = trimTo(line, 280);
    if (text.length + row.length > limit) return text + '\n（其余略）';
    text += '\n' + row;
  }
  return text;
}

export { advisorProse };

/** 只读当前界面已加载的行动和正文，不读原始回复、图片、推理或 MVU 更新块。 */
export function recentStory(rows: readonly ChatMessage[]) {
  const parts: string[] = [];
  let remaining = 3500;
  for (let i = rows.length - 1; i >= 0 && parts.length < 4 && remaining > 32; i--) {
    const row = rows[i];
    if (row.narrativeDraft || row.role === 'system' || !row.content.trim() ||
        (row.role === 'assistant' && row.content.startsWith('🎬'))) continue;
    const tag = row.role === 'user' ? '【行动】' : '【正文】';
    const body = row.role === 'assistant' ? advisorProse(row.content) : row.content.trim();
    if (!body) continue;
    const limit = Math.min(2200, remaining - tag.length);
    const part = tag + (body.length > limit ? '…' + body.slice(1 - limit) : body);
    parts.unshift(part);
    remaining -= part.length + 1;
  }
  return parts.join('\n');
}

export function advisorContext(rows: readonly ChatMessage[], withStory: boolean) {
  const m = useMisc.getState();
  const p = usePlayer.getState().profile;
  const v = useGame.getState().player;
  const hp = playerMaxHp(), ep = playerMaxEp();
  const tasks = advisorTasks();
  const threads = advisorThreads();
  const auto = threadCandidates(m.storyMemory, m.worldName);
  const realm = realmProfile(p.homeParadise, m.worldName, p.location);
  const calendar = advisorCalendar();
  const actors = Object.values(useNpc.getState().npcs)
    .filter(n => n.onScene && !n.isDead && !n.archived && !n.frozenAt).slice(0, 10);
  const story = withStory ? recentStory(rows) : '';
  const text = [
    trimTo('【当前位置】' + join([realm.worldName, realm.location, m.worldTime || m.paradiseTime, m.weather, '第 ' + m.turnCount + ' 回合']), 250),
    p.homeParadise && trimTo('【所属乐园】' + realm.name + '，侧重' + realm.specialty + '。已接任务按原条款。' +
      (realm.hub ? [realm.room, realm.shop, realm.forge, realm.trial].join('、') : ''), 155),
    trimTo('【主角】' + join([p.name, p.tier, p.profession,
      'HP ' + effectiveResource(v.hp, v.maxHp, hp) + '/' + hp, 'EP ' + effectiveResource(v.mp, v.maxMp, ep) + '/' + ep,
      p.status, p.statusEffects?.map(s => s.name).join('、')]), 320),
    actors.length && trimTo('【在场人物】' + actors.map(n => join([(n.name || n.id).split('|')[0], n.realm])).join('、'), 420),
    section('进行中任务', tasks.map(t => {
      const ring = t.rings?.find(r => r.status === 'active') ?? t.rings?.find(r => r.idx === t.currentRing);
      return join([t.id, t.kind || '支线', t.name, t.locked || t.prof ? '已锁定' : '', t.endTime && '截止 ' + t.endTime,
        ring && '当前环 ' + ring.goal, t.progress, t.desc, t.reward && '奖励 ' + t.reward, t.penalty && '代价 ' + t.penalty]);
    }), 2100),
    section('未回收伏笔', threads.map(t => join([t.id, t.title, t.state, t.subject, t.expect, t.note])), 1300),
    section('剧情记忆中的伏笔，仅供参考', auto.map(t => t.text), 850),
    section('世界历', calendar.map(c => join([c.id, c.name, TYPE_META[c.type]?.label, c.month + '月' + c.day + '日',
      (c.days ?? 1) > 1 ? '共' + c.days + '天' : '', c.world || '跨世界', c.note])), 900),
    section('已确认的事实，注意角色的知情范围', m.truths, 850),
    story,
  ].filter(Boolean).join('\n\n');
  return { text, tasks: tasks.length, threads: threads.length + auto.length, dates: calendar.length, actors: actors.length };
}

// 保留同一世界最近六轮完整对话，回传前移除旧提案。没有归属信息的旧档对话仅在面板回看。
export function advisorHistory(messages: readonly AdvisorMsg[], world: string) {
  const history: { role: string; content: string }[] = [];
  let budget = 5600;
  for (let i = messages.length - 1; i > 0 && history.length < 12; i--) {
    const a = messages[i], q = messages[i - 1];
    if (a.role !== 'assistant' || q.role !== 'user' || a.world !== world || q.world !== world) continue;
    const answer = trimTo(stripProposalsForApi(a.content), 1500);
    const question = trimTo(q.content, 900);
    budget -= answer.length + question.length;
    if (budget < 0) break;
    history.unshift({ role: 'user', content: question }, { role: 'assistant', content: answer });
    i--;
  }
  return history;
}

export function advisorRoute() {
  const s = useSettings.getState(), m = useMisc.getState();
  const direct = activeApiRoute(s, 'advisor');
  if (direct.length) return { label: '参谋专用', chain: direct.map(endpointToConfig) };
  const legacy = m.miscUseSharedApi ? (s.textUseSharedApi ? s.api : s.textApi) : m.miscApi;
  const chain = resolveApiChain('misc', legacy);
  if (chain[0]?.baseUrl && chain[0]?.apiKey) return { label: '杂项演化', chain };
  if (m.miscUseSharedApi && activeApiRoute(s, 'text').length)
    return { label: '正文接口', chain: resolveApiChain('text', legacy) };
  return { label: '未配置接口', chain: [] };
}

export function advisorAnswer(raw: string) {
  return stripLeakedThinking(raw).split(/<(?:think|thinking|thought)\b/i, 1)[0].trim();
}

export async function askAdvisor(question: string, rows: readonly ChatMessage[], withStory: boolean,
  signal: AbortSignal, preview: (text: string) => void) {
  const live = captureBackground(signal);
  const history = useAdvisor.getState().msgs;
  const { worldName, turnCount } = useMisc.getState();
  const current = () => live() && history === useAdvisor.getState().msgs &&
    worldName === useMisc.getState().worldName && turnCount === useMisc.getState().turnCount;
  if (!current() || !question.trim()) return false;
  const { chain } = advisorRoute();
  if (!chain.length) throw Error('请在「接口」中选择可用模型，或先在综合设置配置杂项演化或共用接口。');
  const context = advisorContext(rows, withStory);
  const { content } = await apiChatFallback(chain, [
    { role: 'system', content: getPrompt('ADVISOR_SYSTEM_RULE', ADVISOR_SYSTEM_RULE) + '\n\n【本次存档资料】\n' + context.text },
    ...advisorHistory(history, worldName),
    { role: 'user', content: question },
  ], {
    label: '参谋', promptTask: 'advisor', timeoutMs: 120000, requireContent: true, preExpanded: true, signal: live.signal,
    onDelta: raw => {
      // 整张卡片校验成功之前不展示 JSON，也不给未完成的回复挂操作按钮。
      if (current()) preview(advisorAnswer(raw).split(/<proposal\b|<[^>]*$|```/i, 1)[0].trim());
    },
  });
  if (!current()) return false;
  const answer = advisorAnswer(content);
  if (!answer) throw Error('没有收到有效回复，请重试。');
  useAdvisor.getState().commitExchange(question, answer, worldName, turnCount);
  return true;
}

export function acceptAdvisorCard(message: AdvisorMsg, index: number) {
  const store = useAdvisor.getState();
  const live = captureBackground();
  if (message.role !== 'assistant' || !store.msgs.includes(message) || message.applied?.includes(index) ||
      message.world !== useMisc.getState().worldName || !live()) {
    return { ok: false, msg: '会话或世界已变化，请重新核对提案。' };
  }
  const card = parseProposals(message.content).cards[index];
  if (!card) return { ok: false, msg: '未找到有效提案，请让参谋重新拟定。' };
  const result = applyProposal(card);
  if (result.ok) store.markApplied(message.id, index);
  return result;
}
