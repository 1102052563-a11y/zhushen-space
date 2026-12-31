import type { WorldRecord } from '../store/worldRecordStore';
import type { ChatMessage } from './chatMessage';
import type { EntryQuests } from './worldEntry';
import type { WorldOption } from '../components/WorldSelector';
import { cardFields, snapshotWorldCard } from './worldCardSnapshot';

// 回退点位于进入世界之前。重放只带上入场指令，不能带入正文已经生成的收益、任务进度和敌人。
export type EntryReplay = {
  id: number;
  card: Record<string,string>;
  from?: string;
  tasks?: EntryQuests['profTasks'];
};

export function readEntryReplay(entry: EntryReplay | undefined, input: string) {
  if (entry === undefined) return;
  const {id,card,from,tasks} = entry || {};
  if (!Number.isSafeInteger(id) || id < 1 || !card || typeof card.name !== 'string' || !card.name.trim() || typeof input !== 'string' ||
    !input.startsWith('【进入世界：' + card.name + '】\n') ||
    !Object.entries(card).every(([k,v]) => Object.hasOwn(cardFields,k) && typeof v === 'string') ||
    (from !== undefined && (!from || typeof from !== 'string')) ||
    (tasks !== undefined && (!Array.isArray(tasks) || !tasks.every(t => typeof t?.name === 'string' &&
      t.name.trim() && (t.desc == null || typeof t.desc === 'string') && (t.reward == null || typeof t.reward === 'string'))))) {
    throw Error('入场卡与原行动不一致，已停止重放。');
  }
  return {id,card:snapshotWorldCard(card as unknown as WorldOption),from,
    tasks:tasks?.map(({name,desc,reward})=>({name,desc,reward}))};
}

export function captureEntryReplay(record: WorldRecord | undefined, user: ChatMessage | undefined) {
  if (!user) return;
  const input = user.raw ?? user.content;
  if (!record || record.status !== 'active' || record.entryMessageId !== user.id) {
    // 旧版有入场原文却没有可靠的关联记录。不能让普通行动流程在出发地执行这次入场。
    if (/^【进入世界：[^\n]+】\r?\n(?:【入场范围】|类型：|阶位：)/.test(input))
      throw Error('找不到与本楼对应的入场记录，已保留当前进度。请回退后重新选世界。');
    return;
  }
  if (!record.entryScoped && !record.entryProfTasks && input.includes('\n【职业专属任务（'))
    throw Error('这份旧档未保存入场时的职业任务，请回退后重新选世界。');
  if (!record.cardSnapshot || !record.entrySnapshot) throw Error('此入场回合没有保存完整的世界卡，无法安全重放，请回退后重新选世界。');
  return readEntryReplay({ id:user.id, card:record.cardSnapshot, from:record.fromInstance, tasks:record.entryProfTasks }, input);
}
