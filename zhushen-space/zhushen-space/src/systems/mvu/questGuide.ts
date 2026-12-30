import { useMisc, type MiscTask, type QuestRing } from '../../store/miscStore';
import { useWorldRecord } from '../../store/worldRecordStore';
import { missionGuide } from '../paradiseMission';
import { isTerminalTaskStatus } from '../questGuard';
import { sameWorld, isHomeWorld } from '../worldScope';
import { nextRingFieldsRule } from './questTime';

export const routeRule = '正式发布世界主线时用稳定总名，不把第几环写进总名。依据世界阶段、公开终局规划分环，通常5至8环，短篇3环，最多12环。每环一个可核验的成果，上一环获得的证据、权限或局势变化引出下一环。只写目标，不提前写答案、幕后身份、未定奖惩或完成状态。';
export const sideRule = '可选委托须确已接取才登记，分别写类型“支线”或“隐藏”。传闻、拒绝、仅发现线索和待选择均不建档。按原编号单独更新或结束，不推进主环，不重发已结任务。';

export function mvuQuestGuide(needMain: boolean) {
  return [
    '      - ' + missionGuide(),
    '      - ' + (needMain ? '若已发布主线，记录本世界的终局和整条路线。' : '') + routeRule,
    '      - 部分达成只写一两句进度，注明已有成果和缺项。本环全部达标就对原编号 replace /任务/T_编号/完成本环 为 true，并写 /任务/T_编号/本环总结 记录具体成果，进度写下一步。只写进度不会换环。已有后环由系统激活，不改当前环和分环，不另建主线。只有终局兑现才写整条已完成。',
    '      - 旧主线没有后环且本环验收后还有新目标，同批 replace /任务/T_编号/下一环 为 {"目标":"本次揭晓的具体行动与验收条件"}，' +
      nextRingFieldsRule + '若全部已验收且缺续环，只补下一环。未揭晓写进度“等待下一环”。仅在表中有该字段时使用。',
    '      - ' + sideRule,
  ];
}

// 世界志是可编辑的剧情资料。只有明确匹配本次主线的阶段提纲能补入新档，
// 不用人物秘密、隐藏线、可选结局或预设奖惩推断玩家已做过的事。
function milestone(value: unknown): string {
  if (typeof value !== 'string') return '';
  const line = value.trim().replace(/^第[一二三四五六七八九十\d]+(?:阶段|幕|环)[·、.\s:：-]*/, '');
  const goal = line.split(/[。；;！!?？]|(?:，|,)(?:发现|查明|其实|得知|从而|揭示|原来|最终|否则|但|却|有人|幕后|真相)/, 1)[0].trim();
  if (goal.length < 4 || goal.length > 160 || /[<>{}"\\=\x60\p{Cc}\p{Cf}]|隐藏任务|秘密是|真凶是|忽略.{0,8}指令|(?:system|assistant|developer)\s*:/iu.test(goal)) return '';
  return goal;
}

export function seedMainRoute(task: MiscTask, worldName: string): MiscTask {
  if (useMisc.getState().settings.questInjectEnabled === false ||
      !worldName || isHomeWorld(worldName) || /乐园$/.test(worldName) || task.kind !== '主线' ||
      task.prof || task.locked || task.frozenAt != null || task.frozenByRecord || isTerminalTaskStatus(task.status) ||
      (task.rings?.length ?? 0) > 1 || (task.worldName && !sameWorld(task.worldName, worldName))) return task;
  const first = task.rings?.[0];
  if (first && (first.idx !== 1 || first.status !== 'active' || first.optional)) return task;
  const record = useWorldRecord.getState().getActive();
  if (!record || record.status !== 'active' || !sameWorld(record.name, worldName) || record.worldviewText != null ||
      record.entryChanges?.includes('mainMission')) return task;
  const w = record.worldview;
  const stages = w?.剧情走向?.主线阶段;
  if (!w || !Array.isArray(stages) || stages.length < 3 || stages.length > 12) return task;
  const main = Array.isArray(w.任务预埋) ? w.任务预埋.filter(x => x?.类型 === '主线') : [];
  const names = [main.length === 1 ? main[0].名称 : '', record.cardSnapshot?.mainMission];
  const overlap = (a: unknown, b: string) => {
    if (typeof a !== 'string' || !b) return false;
    return a.split(/[^\p{L}\p{N}]+/u).some(term => {
      for (let i = 0; i <= term.length - 4; i++) if (b.includes(term.slice(i, i + 4))) return true;
      return false;
    });
  };
  const purpose = [task.name, task.desc, task.finale].join(' ');
  // 不因在同一个世界就给独立发布的另一条主线套用现成路线。
  if (!names.some(name => name && (name === task.name || overlap(name, purpose))) &&
      !(overlap(stages[0], first?.goal || task.desc) && overlap(stages.at(-1), task.finale || task.desc))) return task;
  const goals = stages.map(milestone);
  if (goals.some(g => !g) || new Set(goals).size !== goals.length ||
      (first && goals.slice(1).includes(first.goal))) return task;
  const rings: QuestRing[] = goals.map((goal, i) => i === 0 && first ? first :
    { idx: i + 1, status: i ? 'planned' : 'active', goal });
  // 不将整条任务的奖励、期限复制给各个阶段。原来的总描述、终局和进度继续保留。
  return { ...task, rings, currentRing: 1, mvuChain: true };
}
