import type { MiscTask, QuestRing } from '../store/miscStore';
import type { WorldSourceEntry } from './worldSource';
import { questRings } from './questRings';

// 左边界依次为 0、5、10、15、20、25、30、40、55、100。
// SS、SSS 只在原有评级完成后追加，不改变基础档、任务升档或原有的 S+ 条件。
export const grades = ['E-','E','E+','D-','D','D+','C-','C','C+','B-','B','B+','A-','A','A+','S-','S','S+','SS','SSS'] as const;
export type Grade = typeof grades[number];
export function isAtLeast(grade:string, target:Grade) {
  return grades.indexOf(grade as Grade) >= grades.indexOf(target);
}
const sourceSteps: [number, Grade][] = [
  [100,'S'],[55,'S-'],[40,'A+'],[30,'A'],[25,'A-'],[20,'B+'],[15,'B'],[10,'B-'],[5,'C'],[0,'D'],
];
export const baseRating = (source:number): Grade => sourceSteps.find(([cut]) => source >= cut)?.[1] ?? 'D';
const promotion = (count:number) => count >= 10 ? 4 : count >= 7 ? 3 : count >= 5 ? 2 : count >= 2 ? 1 : 0;

// 数值只供旧界面兼容，不参与定档。奖励总属性包括本世界已领属性与升级赠点。
const gradeTable: Record<Grade, [number, number, number, number, number, number, number]> = {
  // 序位、通关币倍率、属性点总额、技能点、潜能、等级、烙印
  'E-':[0,0,0,0,0,0,0], E:[0,0,0,0,0,0,0], 'E+':[0,0,0,0,0,0,0],
  'D-':[15,0.15,1,0,1,0,0], D:[20,0.2,2,0,1,0,0], 'D+':[25,0.25,3,1,1,1,1],
  'C-':[30,0.3,3,1,2,1,1], C:[35,0.4,4,1,2,1,1], 'C+':[40,0.45,5,1,2,1,1],
  'B-':[45,0.5,5,2,3,1,1], B:[50,0.6,6,2,3,1,1], 'B+':[55,0.7,7,2,3,1,1],
  'A-':[60,0.8,8,3,4,2,2], A:[70,1,10,4,5,2,2], 'A+':[80,1.2,12,5,6,2,2],
  'S-':[90,1.9,15,6,8,2,2], S:[95,2.6,20,8,10,3,3], 'S+':[100,3.5,25,10,15,3,4],
  SS:[105,4.6,30,13,19,4,5], SSS:[110,6,36,16,24,5,6],
};
// 四阶起切换真实属性点，六阶起常规结算切换灵魂钱币。任务原始契约另行清算。
const bases = [10000,12000,15000,20000,30000,100,500,2000,10000,25000,60000,150000,400000,1000000];
const peakAttributes = [25,30,35,14,18,24,36,40,45,50,55,60,65,70];

export function gradeRewards(grade:Grade, player:number, world:number) {
  const [score,multiplier,points,skillPoints,potential,levels,brandLevels] = gradeTable[grade];
  const base = bases[player - 1], cap = Math.min(player,world);
  const growth = Math.max(levels*3,Math.round(points * peakAttributes[player-1] / 25));
  const chest = !score ? '' : score < 30 ? '残缺级' : score < 45 ? '寻常级' : score < 60 ? '精良级' :
    cap === 1 || score < 90 ? '稀有级' : cap <= 3 || grade === 'S-' ? '史诗级' : '传说级';
  const size = cap < 3 ? '小' : cap < 5 ? '中' : '大';
  const abovePlus = Math.max(0, grades.indexOf(grade) - grades.indexOf('S+'));
  const crystal: {size:'小'|'中'|'大';qty:number} | null = score < 70 ? null :
    { size, qty:cap <= 1 || score < 90 ? 1 : isAtLeast(grade,'S+') ? 3 + abovePlus : 2 };
  const materials: {name:string;quantity:number}[] = [];
  if (cap >= 6 && score > 0) {
    const quantity = isAtLeast(grade,'S+') ? 4 + abovePlus : grade === 'S' ? 3 : grade === 'S-' ? 2 : 1;
    if (cap === 6) materials.push({name:'圣灵级强化石',quantity});
    else if (cap === 7) materials.push({name:'不朽石',quantity});
    else if (cap === 8) materials.push({name:'精炼不朽石',quantity:quantity*5});
    else {
      materials.push({name:'灵魂晶魄',quantity});
      if (score >= 95) materials.push({name:cap >= 10 ? '力量源质' : '起源石',quantity:1});
    }
  }
  return { score, base, multiplier, amount:Math.round(base*multiplier), attrPoints:player < 4 ? growth : 0,
    realAttrPoints:player >= 4 ? growth : 0, skillPoints, potential, levels, brandLevels,
    chest, crystal, materials, medal:isAtLeast(grade,'S+') };
}

// 只匹配已佩戴称号、装备、被动技能或有效团队效果中独立的固定条款。
// 名称、未获得的奖励预告、未触发的条件、随机效果与模型回执均不能提供这些加成。
export function settlementPerks(effects: readonly string[]) {
  let gradeUp = false, gold = 0;
  for (const raw of effects) {
    if (typeof raw !== 'string') continue;
    const term = raw.normalize('NFKC').replace(/\s+/g,'').replace(/[。.]$/,'');
    if (/^(?:世界结算时?[,、:]?)?(?:世界|通关)?综合评价(?:提升|\+)(?:1|一)(?:个)?(?:小)?(?:等级|级|档)?$/.test(term)) gradeUp = true;
    const bonus = /^世界结算时?[,、:]?(?:额外)?(?:获得)?(?:黄金技能点(?:\+|×)([1-9])|([1-9])点黄金技能点)$/.exec(term);
    if (bonus) gold = Math.max(gold,Number(bonus[1] || bonus[2]));
  }
  return { gradeUp, gold };
}

function compact(value?:string) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
}
const goalKey = (goal:string) => compact(goal).replace(/^第[零一二三四五六七八九十百\d]+(?:环|阶段)/,'');
const unaccepted = /^(?:尚未|还未|暂未|未|待|可)(?:正式)?(?:接取|接受|接单|承接|解锁|发布|选择)|^(?:已)?(?:拒绝|预告|传闻|待确认|仅发现线索)/;
export const acceptedTask = (t:MiscTask) => !unaccepted.test(compact(t.status));
export const creditedTask = (t:MiscTask) => acceptedTask(t) &&
  (!t.prof || /(?:纳入|计入)(?:世界)?(?:任务数量|综合评价)/.test(t.reward) && !/不计|不纳入/.test(t.reward));

// 主线按独立目标验收。没有流水的旧档仍接受原 done 状态。同轮批量关闭的计划环
// 如无各自的验收总结，只计一次，不能靠复制目标、修改序号或整体关单获得多个名额。
export function countStages(mains: MiscTask[], complete:(t:MiscTask)=>boolean, journal:readonly WorldSourceEntry[], shared = false) {
  const log = new Map<string,Map<number,WorldSourceEntry>>();
  for (const e of journal) {
    if (!e.taskId || !e.ring || !Number.isSafeInteger(e.ring) || e.ring < 1 || e.ring > 12 ||
        !(e.amount > 0) || !['主线','贪婪','终局'].includes(e.kind)) continue;
    // 逐环揭晓时会晚一轮补终局差额，仍以首次验收这环的回合为准。
    const entries = log.get(e.taskId) ?? new Map<number,WorldSourceEntry>();
    const prev = entries.get(e.ring);
    if (!prev || prev.turn > e.turn) entries.set(e.ring,e);
    log.set(e.taskId,entries);
  }
  const goals = new Set<string>();
  const accepted = new Set<string>();
  // 固定主线权重后，面板可直接显示实际验收环数。同楼验收多环也无需压成一环。
  const requiredKeys = new Set<string>(), doneKeys = new Set<string>();
  const receipts = new Set<string>();
  const greedy = new Set<string>();
  const claimed = new Set<string>();
  function count(t:MiscTask, ring:QuestRing, cleared:boolean) {
    if (!Number.isSafeInteger(ring.idx) || ring.idx < 1 || ring.idx > 12) return;
    const key = t.id + ':' + ring.idx, goal = goalKey(ring.goal);
    if (!goal || /^(?:待定|待揭晓|待公开|待解锁|待剧情展开后规划)$/.test(goal) || claimed.has(key)) return;
    claimed.add(key);
    if (!ring.optional) {
      goals.add(goal);
      requiredKeys.add(key);
      if (cleared) doneKeys.add(key);
    }
    if (!cleared || accepted.has(goal) || greedy.has(goal)) return;
    const turn = log.get(t.id)?.get(ring.idx)?.turn;
    if (turn != null) {
      const evidence = t.id + ':' + turn + ':' + compact(ring.summary);
      if (receipts.has(evidence)) return;
      receipts.add(evidence);
    }
    if (ring.optional) greedy.add(goal);
    else accepted.add(goal);
  }
  for (const t of mains) {
    const rings = questRings(t);
    if (!rings.length) {
      // 旧归档可能折叠成一条主线，原始逐环流水仍在。仅恢复已结案同编号的有效环数，
      // 无环号的旧终局就是整条完成标记，不再加一项，也不重建奖励或改写原存档。
      const history = log.get(t.id);
      if (complete(t) && history) {
        let required = false;
        for (const [idx,e] of history) {
          const optional = e.kind === '贪婪';
          if (!optional) required = true;
          count(t,{idx,goal:'存档流水' + t.id + '环' + idx,status:'done',optional},true);
        }
        if (required) continue;
      }
      const key = compact(t.name) || t.id;
      goals.add(key);
      requiredKeys.add(key);
      if (complete(t)) { accepted.add(key); doneKeys.add(key); }
      continue;
    }
    const single = !t.mvuChain && complete(t) && rings.filter(r => !r.optional).length === 1;
    for (const r of rings) count(t,r,r.status === 'done' || (single && !r.optional && r.status === 'active'));
  }
  return { mainStages:shared ? doneKeys.size : accepted.size,
    mainStagesTotal:shared ? requiredKeys.size : goals.size, greedDone:greedy.size };
}

// 环数仍用于展示和核验，按同一条主线拆分多少个目标都不能重复升档。
// 未全验收的进度只作预览，跳过的目标不能凑齐完整主线的四项权重。
export function mainRatingUnits(stages: ReturnType<typeof countStages>, complete: boolean) {
  if (complete && stages.mainStages > 0 && stages.mainStages === stages.mainStagesTotal) return 4;
  if (!stages.mainStages || !stages.mainStagesTotal) return 0;
  return Math.min(3, Math.floor(4 * stages.mainStages / stages.mainStagesTotal));
}

interface RatingFacts {
  worldSource:number;
  complete:boolean;
  forced:boolean;
  effectiveCount:number;
  perfect:boolean;
  specialChallenge:boolean;
  worldImpact:boolean;
  higherTier:boolean;
  gradeUp:boolean;
}
export function worldRating(f: RatingFacts) {
  const baseGrade = baseRating(f.worldSource);
  const gradeReasons = ['累计世界之源 ' + f.worldSource + '%，基础评价 ' + baseGrade];
  if (!f.complete) {
    gradeReasons.push(f.forced ? '已确认强行回归，E 级零收益' : '必选主线尚未全部验收，暂不发放通关奖');
    return {baseGrade, grade:'E' as const, gradeReasons, worldChest:false};
  }
  const start = grades.indexOf(baseGrade);
  const end = Math.min(grades.indexOf('S'), start + promotion(f.effectiveCount));
  let grade = grades[end];
  gradeReasons.push('有效任务 ' + f.effectiveCount + ' 项，' + (end > start ? '提升 ' + (end-start) + ' 档至 ' + grade :
    grade === 'S' ? '常规评价已达 S' : '保持 ' + grade));
  const special = f.worldSource >= 100 && f.effectiveCount >= 5 && f.perfect ? '完美攻略' :
    f.worldSource >= 150 ? '极限探索' :
    f.worldSource >= 80 && f.specialChallenge ? '高难度攻略' :
    f.higherTier ? '越阶挑战' : f.worldImpact ? '世界级贡献' : '';
  if (grade === 'S' && special) {
    grade = 'S+';
    gradeReasons.push(special + '，晋升 S+');
  } else if (f.gradeUp) {
    grade = grades[end+1];
    gradeReasons.push('已生效的综合评价提升条款，晋升 ' + grade);
  }
  if (grade === 'S+' && f.worldSource >= 125) {
    const top = f.worldSource >= 150;
    grade = top ? 'SSS' : 'SS';
    gradeReasons.push('已达 S+ 且世界之源达到 ' + (top ? 150 : 125) + '%，晋升 ' + grade);
  }
  const worldChest = isAtLeast(grade,'S+') && f.worldSource >= 150;
  if (worldChest) gradeReasons.push('达到 150% 世界之源且评价 ' + grade + '，额外获得世界级宝箱');
  return {baseGrade,grade,gradeReasons,worldChest};
}
