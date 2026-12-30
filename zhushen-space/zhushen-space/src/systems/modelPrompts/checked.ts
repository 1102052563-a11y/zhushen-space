import { profileMessages, type PromptTask } from './index';
import type { NarrativeMessage } from '../narrativeRequest';
import { reviewCore, reviewExtra } from './reviewCore';
import { reviewGame } from './reviewGame';
import { reviewSocial } from './reviewSocial';

export const reviewRules = { ...reviewCore, ...reviewSocial, ...reviewGame, ...reviewExtra };
export type ReviewTask = keyof typeof reviewRules;
export function reviewTask(task?: PromptTask): ReviewTask | undefined {
  return task && Object.hasOwn(reviewRules, task) ? task as ReviewTask : undefined;
}

type Text = { role: string; content: string };
type Profile = Parameters<typeof profileMessages>[1];

// 只提取前端任务卡上的整数。角色、名称、自定义要求等动态文本不回填到系统规则。
function limits(key: ReviewTask, source: NarrativeMessage[]) {
  if (key !== 'craftSuit' && key !== 'equipUpgrade' && key !== 'skillLevel') return '';
  const card = source.find(m => m.role === 'user')?.content;
  if (typeof card !== 'string') return '';
  if (key === 'craftSuit') {
    const n = card.match(/^【词缀预算】全套合计最多 (\d{1,3}) 条/m)?.[1];
    return n ? '本次全部部件合计最多 ' + n + ' 条词缀。' : '';
  }
  if (key === 'skillLevel') {
    const level = card.match(/^【升级方式】普通升级[^\n]*⇒ Lv\.(\d{1,6})/m)?.[1];
    return level ? '目标为 Lv.' + level + '，level 只填该目标。' : '';
  }
  const due = card.match(/^本次强化档数 N=(\d{1,3})（/m)?.[1];
  const count = due && !/^现有词缀\(affix\):/m.test(card)
    ? '本件没有旧词缀，affix 最终总数只能是 ' + due + ' 条。' : '';
  const old = card.match(/^现有效果\(effect\):([^\n]*)/m)?.[1];
  const stats = old && /\d/.test(old) && !old.includes('【镶嵌加成') && !/^【镶嵌加成/m.test(card)
    ? '原效果中的属性数值不是宝石，系统已另存。本次 effect 仅输出不含数字的文字特性，不要补写任何【镶嵌加成】段。' : '';
  return count + stats;
}

// 只处理发给当前候选接口的副本。核对独立于模型适配开关，不改变采样、预填、协议或原始消息。
export function checkedMessages(task: PromptTask | undefined, profile: Profile, source: Text[], key?: ReviewTask): Text[];
export function checkedMessages(task: PromptTask | undefined, profile: Profile, source: NarrativeMessage[], key?: ReviewTask): NarrativeMessage[];
export function checkedMessages(task: PromptTask | undefined, profile: Profile, source: NarrativeMessage[], key = reviewTask(task)): NarrativeMessage[] {
  const messages = profileMessages(task, profile, source);
  if (!key || !messages.length || task === 'narrative' || task === 'branchNarrative') return messages;
  // 这三条路径已经按本轮时钟、任务开关、作者经历动态构建核对内容。
  if (key === 'worldEvolution' || key === 'worldWithSummary' || key === 'npcDiary') return messages;
  const [level, rule] = reviewRules[key];
  const lead = level === 'deep' ? '核对依据、限制与后果。' : level === 'light' ? '核对本次相关信息。' : '只核验本次目标。';
  const instruction = '【生成前核对】' + lead + rule + limits(key, source) + '按原定格式交付，不附核对过程或额外字段。';
  const head = messages[0];
  if (head.role !== 'system' || typeof head.content !== 'string') return [{ role: 'system', content: instruction }, ...messages];
  if (head.content.includes(instruction)) return messages;
  return [{ ...head, content: head.content + '\n\n' + instruction }, ...messages.slice(1)];
}
