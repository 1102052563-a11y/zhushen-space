import { storyItemIndex } from './storyItemIndex';
import { battleView } from './battleView';
import { useCombat } from '../../store/combatStore';
import { useSettings } from '../../store/settingsStore';
import type { MvuContextStats } from '../../store/mvuContextStats';
import { buildMvuSnapshot } from './snapshot';
import { buildMvuPrompt, formatMvuVariable } from './protocol';
import { selectRuleGuide } from './ruleGuide';
import { isMvuOpening } from './openingProfile';
import { contextBudget, readMvuContext, type MvuContextOptions } from './contextOptions';
import { indexCast, selectCast, type CastIndex } from './contextCast';
import { selectCastLoadout } from './castLoadoutView';
import { compactHeroLoadout } from './heroLoadoutView';
import { compactHeroProfile } from './heroProfileView';
import { rememberFields } from './fieldView';
import { compactNpcFields } from './npcFieldView';
import { npcProfilePlan } from './npcProfileView';
import { selectLoadout } from './contextLoadout';
import { selectActivities, selectWorld } from './contextWorld';
import { object, type Row } from './contextRows';
import { mvuFactionHint } from './factionLore';

type Base = { data: Row; rules: string };
type Phase = MvuContextStats['phase'];
export interface MvuContext {
  options: MvuContextOptions;
  turn: number;
  budget: number;
  recent: string;
  index: CastIndex;
  participants?: string[];
}

// 此处只读取行动前的索引。独立更新的二次筛选不能借用结算后的背包或事后状态。
export function captureContext(data: Row, recent = '', preview = false, replayOptions?: MvuContextOptions): MvuContext {
  const options = readMvuContext(replayOptions ?? useSettings.getState().mvuContext);
  const turn = Number(object(data.杂项)._累计回合 ?? 0) + Number(preview);
  const budget = turn > options.fullTurns ? contextBudget(options) : 0;
  const fight = useCombat.getState().battle;
  return { options, turn, budget, ...(fight.active ? { participants:Object.keys(fight.participants) } : {}), recent: recent.slice(-5000), index: budget || options.tieredNpcs ? indexCast(data) : {} };
}

// 副职业、势力只向本轮发送相关条目。保存、核对和重算始终保留完整的行动前资料。
export function activityView(base: Base, input: string, story = '', recent = '') {
  return selectActivities(base.data, base.data, base.rules, { input, story, recent });
}

const end = '</status_current_variable>';
const notice = '本表按行动精简。省略不表示消失或数值归零，不据此重建、整组覆盖或删除。仅操作可见编号和字段。离场索引只读，现场去留写 /NPC/原编号/在场。面板收支已入账，不重复结算。';
const portion = (prompt: string, phase: Phase) => phase === '正文参考'
  ? prompt.slice(0, prompt.lastIndexOf(end) + end.length) : prompt;

// 从最终 YAML 的顶层边界计量，避免为估算分项再次序列化整个档案。
function breakdown(text: string) {
  const body = text.slice(text.indexOf('<status_current_variable>\n') + '<status_current_variable>\n'.length, text.lastIndexOf(end));
  const sections: Record<string, number> = {};
  let start = 0, key = '';
  for (const match of body.matchAll(/^([^\s:]+):/gmu)) {
    if (key) sections[key] = match.index! - start;
    start = match.index!;
    key = match[1];
  }
  if (key) sections[key] = body.length - start;
  sections['规则与协议'] = text.length - Object.values(sections).reduce((a, b) => a + b, 0);
  return sections;
}

function fieldView(base: Row, policy: MvuContext, input: string, story: string) {
  const plan = policy.options.tieredNpcs !== false ? npcProfilePlan(base, policy.index, input, story, policy.recent) : undefined;
  const apply = (view: Row) => {
    const result = plan ? plan.apply(view) : view;
    const actors = policy.options.compactNpcLoadout !== false ? selectCastLoadout(base, result, input, story, policy.recent) : result;
    const hero = policy.options.compactHeroFields !== false
      ? rememberFields(actors, compactHeroLoadout(compactHeroProfile(actors))) : actors;
    return policy.options.compactNpcFields !== false ? compactNpcFields(hero) : hero;
  };
  return { apply, lightIds: plan?.light };
}

export function projectMvuContext(base: Base, input: string, story: string, phase: Phase,
  policy = captureContext(base.data), { json = false, restoreRules = false, preparedBody = '', itemIndex = false } = {}) {
  const opening = isMvuOpening(base.data, input);
  const { turn } = policy;
  const budget = opening ? 0 : policy.budget;
  const explanation = policy.options.compactNpcFields !== false || policy.options.compactHeroFields !== false
    ? notice.replace('可见编号和字段', '可见编号和字段及规则允许补写的空栏') : notice;
  const source = activityView(base, input, story, policy.recent);
  const battle = budget && policy.options.battleFocus ? battleView(source.data,input,story,policy.recent,policy.participants) : undefined;
  const active = battle ? {...source,data:battle.view} : source;
  // 保留完整的行动前规则用于重算和结算核对。正文参考只发送变量，无须筛选输出示例。
  // 开局的玩家输入只提供创角资料。根据它精简会漏掉正文才出现的建档、物品和交易模板。
  const dynamic = policy.options.dynamicRules && !restoreRules && phase !== '正文参考' && !opening;
  const { apply, lightIds } = opening ? { apply: (data: Row) => data, lightIds: undefined }
    : fieldView(active.data, policy, input, story);
  const guide = selectRuleGuide(active.data, active.rules, input, story, policy.recent, dynamic, !!lightIds, policy.options.sceneRules);
  // 首次发送的完整检查点已生成同一份 YAML 和协议。近况可能额外唤醒势力或副职业，届时重新计量。
  const factionHint = phase === '正文参考' ? '' : mvuFactionHint(active.data, input, story);
  const originalBody = preparedBody && !factionHint && !story && !json && (!policy.recent || !hasActivities(base.data))
    ? preparedBody : buildMvuPrompt(source.data, source.rules, { json, opening, factionHint });
  const original = portion(originalBody, phase).length;
  const options = {
    json, opening, factionHint, brief: guide.brief, lightIds, compact: !opening && policy.options.compactNpcLoadout !== false,
    compactProtocol: !opening && policy.options.compactProtocol !== false && !restoreRules && phase !== '正文参考',
  };
  const output = guide.sceneMode === '日常简写' ? { ...options, quiet: true } : options;
  let data = active.data, sleeping = 0, awakened = 0, prompt = originalBody;
  let retained: Record<string, number> | undefined;
  if (!budget) {
    data = apply(active.data);
    if (dynamic || lightIds || options.compact || options.compactProtocol || data !== active.data) prompt = buildMvuPrompt(data, guide.sceneRules ?? guide.rules, output);
  } else {
    // 固定按第六轮的规则长度分配资料。补回示例时允许超过软上限，不能挤掉当轮记录。
    // 以整条记录降级。不得截断 YAML、协议、已结算凭据或正在使用的核心资料。
    // 轻微超出预算时先尝试保留三份详情中的两份，避免直接从三人降到一人。
    let selectedYaml: string | undefined;
    for (const scale of [1, 2 / 3, 0.35, 0]) {
      const selection = { ...policy, input, story, scale };
      const cast = selectCast(active.data, selection, policy.index, lightIds);
      const world = selectWorld(active.data, guide.rules, selection);
      const counts: Record<string, number> = {};
      const view = apply({ ...active.data, ...cast.view, ...selectLoadout(active.data, selection, counts), ...world.view, _精简说明: explanation });
      const current = guide.sceneRules ? formatMvuVariable(view, 'stat_data') : undefined;
      const candidate = buildMvuPrompt(view, world.rules, { ...options, current });
      const size = portion(candidate, phase).length;
      if (scale === 1 || size < portion(prompt, phase).length) {
        data = view;
        prompt = candidate;
        selectedYaml = current;
        retained = counts;
        sleeping = cast.sleeping;
        awakened = cast.awakened;
      }
      if (size <= budget) break;
    }
    if (guide.sceneRules) prompt = buildMvuPrompt(data, guide.sceneRules, { ...output, current: selectedYaml });
  }
  // Project the already selected view, never the original backpack. The snapshot,
  // separate updater, variable macros and combat presentation retain their own view.
  // fullTurns protects the actual variable updater. Its independent writing
  // reference can still use the story switch. Respect an explicit full/off setting.
  let indexed = false;
  if (itemIndex && phase === '正文参考' && !opening && turn > 1 && policy.options.enabled &&
      policy.options.mode !== 'full' && !battle && !policy.participants && !story && !json &&
      !Object.values(object(data.在场NPC)).some(row => object(row).战斗中 === true)) {
    const index = storyItemIndex(data, input, policy.recent);
    if (index !== data) {
      const candidate = buildMvuPrompt(index, guide.sceneRules ?? guide.rules, output);
      if (portion(candidate, phase).length < portion(prompt, phase).length) {
        data = index;
        indexed = true;
        prompt = candidate;
      }
    }
  }
  const sent = portion(prompt, phase);
  const stats: MvuContextStats = {
    turn, phase, full: !budget && !indexed, budget, original, sent: sent.length, sleeping, awakened, sections: breakdown(sent),
    ...(guide.sceneMode ? { sceneMode: guide.sceneMode } : {}),
    ...(battle ? { battle: battle.stats } : {}),
    ...(retained ? { retained } : {}),
  };
  return { prompt, data, stats };
}

function hasActivities(data: Row) {
  return ['副职业', '势力', '_势力归档'].some(group => Object.keys(object(data[group])).length > 0) ||
    ['在场NPC', '宠物'].some(group => Object.values(object(data[group])).some(row => !!object(row)._副职业));
}

/** 仅自定义预设实际使用变量宏时才生成。防止宏把刚省略的旧档重新展开。 */
export function contextForMacros(base: Base, input: string) {
  const policy = captureContext(base.data);
  if (policy.budget || isMvuOpening(base.data, input)) return projectMvuContext(base, input, '', '随正文', policy).data;
  const active = activityView(base, input).data;
  return fieldView(active, policy, input, '').apply(active);
}

/** 设置页试算，不触发 API、修改回合计数或覆盖实际请求统计。 */
export function previewMvuContext(input = '') {
  const base = buildMvuSnapshot(input);
  const policy = captureContext(base.data, '', true);
  const { mvuSeparate, variableJson } = useSettings.getState();
  return projectMvuContext(base, input, '', mvuSeparate ? '独立更新' : '随正文', policy, { json: mvuSeparate && variableJson });
}
