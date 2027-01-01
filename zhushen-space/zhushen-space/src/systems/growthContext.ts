import { sealActive, sealState } from './seal';
import { sealCareerContext } from './sealCareer';
import { sealStoryContext } from './sealStory';
import { sealWorkContext } from './sealWork';
import { isAbyssLocked } from './derivedStats';
import { usePlayer } from '../store/playerStore';
import { alchemyStory } from './alchemy';
import { jewelCareerContext } from './jewelCareer';
import { mechCareerContext } from './mechanicCareer';
import { enchantContext } from './enchantCareer';
import { smithStory } from './smith';
import { miefaStory } from './miefaRuntime';
import { roamStory } from './roamRuntime';
import { ROAM_TREE_ID } from './roam';
import { molianStory } from './molianRuntime';
import { MOLIAN_TREE_ID } from './molian';
import { sameProf, useCharacters, type Recipe, type Skill, type SubProfession } from '../store/characterStore';
import { subProfMastery, subProfTreeProgress, useSubProfTree } from '../store/subProfTreeStore';
import { acquiredRoam, acquiredMolian, skillTreeProgress, useSkillTree, visibleGrowthTarget } from '../store/skillTreeStore';
import type { InventoryItem } from '../store/itemStore';
import { inspectLearnedRecipe, learnedMode } from './craftLearned';
import { isUnlocked } from './skillTree';
import { usesTechnique } from './recipePractice';

const lesson = /练习|训练|传承|请教|导师|师傅|拜师|修行|修炼|指导|指点|研习|领悟|教学|学习|传授/;
const work = /制作|炼制|调配|调制|打造|锻造|烹饪|尝试|鉴定|医治|诊断|侦查|侦察|检定|施展|练习|施救|钻研|研究|改良|使用技法/;
const task = /委托|悬赏|接单|任务大厅|雇佣|求助|救助|订单|报酬|交付/;
const market = /材料|采集|搜寻|购买|补给|摆摊|商店|交易|收集|收购|拾取|搜刮|货架|采购/;
const safe = (s: unknown, len = 80) => String(s ?? '').replace(/[<>\r\n]/g,' ').slice(0,len);
const label = (r: Recipe) => r.specialty === 'economy' ? '节材' : r.specialty === 'potency' ? '增效'
  : r.specialty === 'stability' ? '稳定复现' : '';

/** NPC 继续沿用自己的职业档案。仅主角读取角色当前存档的分树进度。 */
export function playerProfessionLines(jobs: SubProfession[], limit: number, input: string, inventory: InventoryItem[]) {
  if (limit <= 0) return [];
  const target = visibleGrowthTarget(useSkillTree.getState().progress.B1);
  const matches = (r: Recipe) => input.includes(r.name);
  function score(sp: SubProfession) {
    return (sp.recipes?.some(matches) ? 4 : 0) + (input.includes(sp.name) ? 2 : 0) +
      (target?.kind === 'sub' && sameProf(target.profession, sp.name) ? 1 : 0);
  }
  return [...jobs].sort((a,b) => score(b) - score(a)).slice(0,limit).map(sp => {
    const m = subProfMastery(sp.name);
    const recipes = [...(sp.recipes ?? [])].sort((a,b) => Number(matches(b)) - Number(matches(a)));
    const list = recipes.slice(0,6).map(r => safe(r.name) + '(' + (r.progress ?? 0) + '%' +
      (label(r) ? '·' + label(r) : '') + ')').join('、');
    const detail = recipes.filter(r => matches(r) && (work.test(input) || usesTechnique(input, r.name, sp.name))).slice(0,2).map(r => {
      if (!learnedMode(sp.name)) return '技法「' + safe(r.name) + '」' + safe(r.output || r.desc, 120) +
        '。随行动检定，按现有能力与情境判结果，不生成工坊物品或重复叠加属性。';
      const check = inspectLearnedRecipe(sp.name,r,inventory);
      const parts = check.materials.map(p => safe(p.name) + '×' + p.qty).join('、');
      return '配方「' + safe(r.name) + '」' + safe(parts || r.materials,120) + '。' +
        (check.ok ? '库存可供 ' + check.batches + ' 炉' : safe(check.reason,100)) +
        '。目标为' + safe(r.output || r.name,120) + '。未付料不产出，面板已完成的炉次只作回顾。';
    });
    return '    · ' + safe(sp.name) + '[' + m.tier + ' · 本档' + m.pct + '% · 成长×' + m.growthMul + ']' +
      (list ? ' ' + safe(sp.recipeLabel || '配方') + ' ' + list + (recipes.length > 6 ? '等' + recipes.length + '项' : '') : '') +
      (detail.length ? ' ' + detail.join(' ') : '');
  });
}

/** 只读提示。由玩家行动决定是否提供线索，未学目标永远不进入技能表。 */
export function growthDirection(input: string, inventory: InventoryItem[], jobs: SubProfession[], skills: Skill[]) {
  const lines: string[] = [];
  const target = visibleGrowthTarget(useSkillTree.getState().progress.B1);
  if (target?.kind === 'sub' && target.materials && target.recipeId) {
    const job = jobs.find(sp => sameProf(sp.name, target.profession));
    const recipe = job?.recipes?.find(r => r.id === target.recipeId);
    if (recipe && job && (market.test(input) || input.includes(recipe.name))) {
      const view = inspectLearnedRecipe(job.name,recipe,inventory);
      const missing = view.materials.filter(p => p.qty > p.available).map(p => safe(p.name) + '×' + (p.qty-p.available));
      if (missing.length) lines.push('正在为「' + safe(recipe.name) + '」寻找' + missing.join('、') +
        '。只按当前商贩、环境和已有情报提供采集或交易线索，不能虚构库存、价格或自动购买。');
    }
  } else if (target && (lesson.test(input) || input.includes(target.name))) {
    const main = target.kind === 'skill';
    const tree = (main ? useSkillTree : useSubProfTree).getState().trees[target.treeId];
    const node = tree?.nodes.find(n => n.id === target.nodeId);
    const page = (main ? skillTreeProgress : subProfTreeProgress)('B1',target.treeId);
    if (node && (target.treeId!==ROAM_TREE_ID || acquiredRoam()) && (target.treeId!==MOLIAN_TREE_ID || acquiredMolian()) && !isUnlocked(page,node.id) && !skills.some(s => s.name === node.grants.skill?.name)) {
      lines.push('玩家追踪「' + safe(tree.profession) + ' · ' + safe(node.name) +
        '」，节点未点亮。若有合适导师，可给训练、传承条件或试炼线索。不能代学、当作已会或擅自转职。');
    }
  }
  if (jobs.length && task.test(input)) lines.push('可结合已学手艺和委托人实际需求提出合适委托。接单需玩家决定，交付成品只扣库存，报酬走任务结算。旁人只知道亲见或被告知的手艺。');
  if (skills.length && /战斗|交战|迎击|施放|进攻|伏击|对决|突围/.test(input))
    lines.push('结合已学技能的目标、距离、资源与冷却给出可行动作。检定沿用有效属性，已计入的星图和被动不再叠加。');
  return lines.length ? '  【成长线索】' + lines.join(' ') : '';
}

// 副职只提供已结算的证据。未登记、已暂停、无关叙事均不添加专属线索。
export function sealGrowthContext(input:string){
  const s=sealState();
  if(!sealActive() || !s || s.pause || !/封印|封具|封存|封缄|解封|禁忌|保管|霧渡|雾渡|药匣|第四声|守夜人|岸塔|鸣钟厂|原罪|移封|交接|值夜|共振|错印|钟塔|验漏|封口|隔离站|补缝|空位|工会实作/.test(input))return '';
  const info=[sealStoryContext(s),sealWorkContext(s),sealCareerContext(s)].filter(Boolean).join(' ').replace(/[<>\r\n]/g,' ').slice(0,520);
  const text='【封印师·只读】'+info+' 限本人和在场知情者。仿品或踪迹不作真品，不能代替玩家签约、开封、授职、授图或重复结算。';
  return isAbyssLocked(usePlayer.getState().profile)?text.replace(/深渊|原罪物?/g,'未知异常'):text;
}

/** 正文的实际发送入口独立于资料检索。只描述本次点名的项目及适用线索，不带内部编号。 */
export function currentGrowthContext(input: string, inventory: InventoryItem[]) {
  if (!input.trim()) return '';
  const owner = useCharacters.getState().characters.B1;
  const jobs = (owner?.subProfessions ?? []).filter(j => !sameProf(j.name, '封印师') || (sealActive() && !sealState()?.pause)), skills = owner?.skills ?? [];
  const lines = [sealGrowthContext(input), mechCareerContext(input), jewelCareerContext(input), enchantContext(input), alchemyStory(input), smithStory(input), miefaStory(input), molianStory(input), roamStory(input), growthDirection(input, inventory, jobs, skills)];
  const action = work.test(input) || lesson.test(input) || task.test(input) ||
    jobs.some(sp => sp.recipes?.some(r => usesTechnique(input, r.name, sp.name)));
  if (action && !/买下|购买|出售|卖掉|售出|交易成品/.test(input)) {
    const relevant = jobs.flatMap(job => {
      const recipes = (job.recipes ?? []).filter(r => r.name && input.includes(r.name));
      if (!recipes.length && !input.includes(job.name)) return [];
      return [{ ...job, recipes: recipes.slice(0, 2) }];
    });
    if (relevant.length) lines.push('【本次相关手艺】', ...playerProfessionLines(relevant, 2, input, inventory));
  }
  if (lesson.test(input) || /战斗|交战|迎击|施放|施展|进攻|伏击|对决|突围|使用|释放/.test(input)) {
    for (const s of skills.filter(s => s.name && input.includes(s.name)).slice(0, 2)) {
      lines.push('【已学技能】' + [s.name, s.level, s.skillType, s.target, s.cost, s.cooldown, s.effect || s.desc]
        .filter(Boolean).map(x => safe(x, 100)).join(' · '));
    }
  }
  return lines.filter(Boolean).join('\n').slice(0, 1100);
}
