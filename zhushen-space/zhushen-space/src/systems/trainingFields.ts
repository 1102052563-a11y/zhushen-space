import type { NpcRecord } from '../store/npcStore';
import { PRIVATE_ARCHIVE_FIELDS, PRIVATE_ARCHIVE_GROUPS, canUsePrivateArchive, isArchiveMeter, isArchiveUnknown, readPrivateArchive } from './privateArchive';

// 字段名、别名、百分比范围由角色档案定义。调教只决定本轮的变化如何累积。
const progress = new Set(PRIVATE_ARCHIVE_GROUPS.find(([title]) => title === '开发程度')?.[1]);
const first = new Set(['处女', '初吻', '初体验', '破处对象', '破处时间', '部位初次']);
const cumulative = new Set([
  '性经验', '表性癖', '里性癖', '敏感部位', '性观念', '特殊刻印', '解锁服装', '独特技巧', '性爱姿势', '开发玩法',
  '床上淫语风格', '羞耻点', '子嗣', '常用体位', '常去场所', '红线禁忌', '喜欢的动作', '对主角期待', '心结软肋',
  '执念渴望', '雷点禁忌', '喜好', '厌恶', '癖好趣味', '性癖', '偏好体位',
]);

export function trainingFieldKind(key: string) {
  if (isArchiveMeter(key)) return progress.has(key) ? 'progress' : 'meter';
  if (/次数$|人数$/.test(key)) return 'count';
  if (key === '私密记录') return 'log';
  if (first.has(key)) return 'first';
  return cumulative.has(key) ? 'append' : 'current';
}

const instructions: Record<ReturnType<typeof trainingFieldKind>, string> = {
  meter: '即时数值（0 到 100，可升可降）',
  progress: '累积进度（0 到 100，只增不减）',
  count: '累计次数和人数（非负整数，只增不减）',
  first: '不可逆状态与首次记录（处女只用是或否，首次事实不可覆盖）',
  append: '累积文本（只写新增内容）',
  current: '当前描述（仅在确有变化时更新，沦陷度写阶段描述）',
  log: '每轮必写一行简短事实摘要，不复述原话、历史或未发生的计划',
};

export const TRAINING_FIELDS_RULE = [
  '【调教变量】每轮都输出一个完整的 <调教> 块。逐项核对本人私密档案，只写本轮实际变化和一条私密记录。没有数值变化时也要写私密记录，不得虚增计数。',
  '每行一项，键=值。已有明确数值也可写键+=N 或键-=N。未知不等于零，同一项只写一次，不重复计算历史，不用占位值覆盖已有内容。',
  ...Object.entries(instructions).map(([kind, rule]) =>
    '· ' + rule + '：' + PRIVATE_ARCHIVE_FIELDS.filter(key => trainingFieldKind(key) === kind).join(' / ')),
].join('\n');

// 旧档有百分比、分数、带说明的读数和文字计数，不能把多个数字拼起来，也不能把未知当零。
export function trainingNumber(value: unknown): number | undefined {
  const text = String(value ?? '').trim();
  if (/^(?:Lv\.?\s*)?MAX$/i.test(text)) return 100;
  const match = /^([+-]?\d+(?:\.\d+)?)\s*(?:[%％次人]|\/\s*100)?(?:[（(].*[）)])?$/.exec(text);
  if (match && Number.isFinite(Number(match[1]))) return Number(match[1]);
}

export function trainingAppellation(npc: NpcRecord, fallback = ''): string {
  if (!canUsePrivateArchive(npc)) return '';
  const value = readPrivateArchive(npc).对主角的称呼;
  if (!isArchiveUnknown(value)) return String(value).trim();
  return isArchiveUnknown(fallback) ? '' : fallback.trim();
}
