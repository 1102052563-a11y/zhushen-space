import { completePrivateArchives } from './privateCompletion';
import { privateArchiveRule } from '../privateArchive';
import { fillScope, reconcileFill, finishAutomaticFill } from './automaticFill';
import { npcNumberRule } from './loadoutDetails';
import { useTeam } from '../../store/adventureTeamStore';
import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkPlayerField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { looksDead, useNpc, type NpcRecord } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { displayNarrative } from '../narrativeOutput';
import { runStateTransaction } from '../stateTransaction';
import { planFill, rememberFillFailure } from './fillRepair';
import { buildCast, npcProfileFillFields, planCast } from './cast';
import { check, fields, keyOf, line, plain, rows, type Data } from './castFields';
import { profileFields } from './castProfile';
import { detailReport, loadoutLengthRule, profileLengthRule, profileLimit, shortText, withDetail } from './detailLength';
import { expansionSlots, planExpansion, type ExpansionIndex } from './profileExpansion';
import { buildHero, planHero } from './hero';
import { labels, loadoutKey, loadoutTarget, minimumGroups, targets } from './loadoutMinimum';
import { planMinimum, minimumPrompt, minimumReport, reportMinimum } from './profileLoadout';
import { publicMvuPath, publicMvuText } from './publicPaths';
import { formatMvuVariable, parseMvuReply, stripMvuUpdates, type PatchContext } from './protocol';
import { mvuRoutes, requestMvuUpdate, responseEndpoint } from './request';

const heroFields = ['身份', '职业', '原职业', '头衔', '外貌基底', '体型', '性别', '种族', '种族详情', '性格', '性格详情', '背景'];
const required = ['姓名', '身份'];
const newcomerFields = [...required, ...npcProfileFillFields.filter(k => k !== '职业')];

// 只外发档案空缺、识别信息和去重所需的名称，不发送完整人物快照。
function snapshot() {
  const profile = usePlayer.getState().profile, npcs = useNpc.getState().npcs;
  const locks = useLocks.getState().locks, dispatch = useTeam.getState().dispatchActive;
  const characters = useCharacters.getState().characters;
  const { turnCount, worldName, worldTier } = useMisc.getState();
  const autoEquip = useSettings.getState().allowAutoEquipNpc;
  const hero = buildHero().data, cast = buildCast('').data;
  const actors = cast.在场NPC as Record<string, Data>;
  const expansions: ExpansionIndex = new Map();
  const writable = new Set<string>(), paths = new Set<string>(), satisfied = new Set<string>();
  function slots(root: string, row: Data, allowed: string[]) {
    const locked = row._锁定 as string[];
    const entries = allowed.filter(key => row[key] === '' && !locked.includes(key));
    for (const key of entries) writable.add(root + '/' + key);
    return Object.fromEntries(entries.map(key => [key, '']));
  }
  const main: Data = { 姓名: plain(profile.name) };
  if (!profile.appearance && !isLockedKey(lkPlayerField('appearance'))) {
    main.外观 = '';
    writable.add('/主角/外观');
  }
  const present: Record<string, Data> = {};
  for (const [id, row] of Object.entries(actors)) {
    const n = npcs[id];
    if (!n.onScene || looksDead(n.status)) continue;
    // 显示时已做文本清洗，必须同时核对原始档案，不能把被遮蔽的内容当作空值。
    const allowed = npcProfileFillFields.filter(k => !n[profileFields.get(k) as keyof typeof n]);
    present[id] = { 姓名: row.姓名, 身份: row.身份, ...slots('/在场NPC/' + id, row, allowed),
      ...minimumPrompt(id, paths, satisfied), ...expansionSlots(id, expansions) };
  }
  const data = {
    _世界: plain(worldName), _世界阶位: plain(worldTier),
    主角: main, 主角档案: slots('/主角档案', hero.主角档案, heroFields), 在场NPC: present, 新增NPC: [] as Data[],
  };
  const unchanged = () => profile === usePlayer.getState().profile && npcs === useNpc.getState().npcs &&
    characters === useCharacters.getState().characters && locks === useLocks.getState().locks &&
    dispatch === useTeam.getState().dispatchActive && autoEquip === useSettings.getState().allowAutoEquipNpc &&
    worldTier === useMisc.getState().worldTier && turnCount === useMisc.getState().turnCount && worldName === useMisc.getState().worldName;
  return { data, writable, paths, satisfied, expansions, unchanged, hero, cast, actors, protectedIds: new Set<string>() };
}

function prompt({ data, paths }: ReturnType<typeof snapshot>) {
  return [
    '【MVU · 仅补全当前人物档案】正文已结算。补录正文确证的空白文字，并补齐在场人物的基础装备和能力。不续写，不改写已有私密设定，不重做任何结算。',
    '<status_current_variable>', formatMvuVariable(data, 'stat_data'), '</status_current_variable>',
    '逐一检查主角和每名在场 NPC。只对上表已有空字符串使用 replace，每个字段一次。姓名和现有 NPC 的身份只用于辨认。',
    '玩家用 /主角/外观 或 /主角档案/字段。已有 NPC 用 /NPC/原编号/字段，例如 /NPC/C1/性格。只用表内原编号。外观写当前动作穿着，常驻外貌写稳定特征。体型和形态限人形、兽形、非人形，性别限男或女。',
    '仅当正文明确写出中文姓名且人物本人在场、从未建档时，才可 insert 到 /NPC/中文姓名，例如 /NPC/叶青。每人一个对象，最多六人。不能把化名、称谓、回忆、远程联系或仅提及者当作新人。',
    '新人物的姓名取自路径，value 必填身份，禁止自编编号。可选文字字段为' + newcomerFields.slice(2).join('、') + '。文字字段均为单行纯文字。',
    '以下私密档案规则仅对本次新建的 NPC 生效。' + privateArchiveRule('mvu', data._世界),
    profileLengthRule, loadoutLengthRule, publicMvuText(npcNumberRule),
    '对已有条目逐个核对 _待详述。只在有依据时用 replace 写 /NPC/原编号/补充说明/E编号，对应同一人的 E1、E2 等。每段补充说明单独达到所列最少字数，写实际用法和局限。原效果不动，不增减战力、数值、技能或物品，不要复读原句。',
    '每名 NPC 总计' + loadoutTarget + '。已有角色按 _尚缺 数量用 insert 逐项补足，每次一个对象。下划线字段只读。',
    paths.size ? '已有 NPC 本次只可向以下路径追加 ' + [...paths].map(publicMvuPath).join('、') + '。只从这里逐字复制路径，每条 value 是一个对象。'
      : '已有 NPC 本次没有可以追加的装备、技能或天赋，不对已有 NPC 使用 insert。',
    '每个角色分别检查。禁止追加经历、记忆、称号、状态、奖励或现金。已达标的组不再追加。补充原条目只用本次 _待详述 中的 E 编号，不写原列表，不新建同名人。',
    '新建人物在同一个 value 内直接写物品、技能、天赋三个数组，每人分别 3、3、2 条。',
    '物品写名称、类型（武器/防具/饰品/法宝）、品级（普通用白色）、效果，每件数量1，省略槽位，原称如短剑写入细分类型。技能写名称、类型、等级（如 Lv.1）、品级（普通至极境）、效果。天赋写名称、类型、等级、品级（D 至 SSS 或负面）、效果。加成和攻防使用字符串。',
    '优先正文明确展露的家当与能力，不足时据职业、阶位和世界补合适的基础条目。普通人用日常护具、职业技能和自然特长。不能同义重复、恢复已失去的物品或能力、复制主角物品。',
    '各条目的数值只写在该对象内，严禁改动已有内容、主角资产、奖励、状态或其他资料。没有依据的文字跳过，禁止用“未知”等占位。',
    '只输出一个完整更新块。Analysis 简述正文可核对的事实，JSONPatch 为严格 JSON 数组，没有可补内容时填 []。',
    '<UpdateVariable><Analysis>本轮可核实的档案信息</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>',
  ].join('\n');
}

function takenNames() {
  const names = new Set([keyOf(usePlayer.getState().profile.name)]);
  for (const n of Object.values(useNpc.getState().npcs)) {
    const aliases = [n.name.split('|')[0], n.extra?.化名, n.extra?.别名, n.extra?.昵称];
    for (const alias of aliases) if (alias) {
      for (const part of alias.split(/[,，、;；|/]/)) names.add(keyOf(part));
    }
  }
  return names;
}

function validateText(key: string, value: unknown) {
  const text = line(value, key, key === '外观' ? 512 : 2048);
  if (/^(?:未知|不详|暂无|未设定|待补充|无|[?？-]+)$/.test(text)) throw Error(key + '不能写入占位符');
  if (key === '性别' && !['男', '女'].includes(text)) throw Error('性别格式不正确');
}

function rejectPath(op: { op: string; path?: string }, state: ReturnType<typeof snapshot>): never {
  const path = op.path ?? '';
  if (op.op !== 'insert' && op.op !== 'replace') throw Error('补全不能扣除、结算、删除或移动数据，只允许填空与追加');
  const [, root, id, group] = path.split('/');
  if (root === '在场NPC') {
    if (!Object.hasOwn(state.data.在场NPC, id)) throw Error('本次可补档的在场 NPC 中没有该编号，请检查是否离场、冻结或锁定');
    if (group === '补充说明') throw Error('只能补全本次列出的说明编号，每条一次。该编号不存在、已补充、重复或已锁定');
    const key = minimumGroups.find(k => k === group);
    if (key) {
      if (!state.paths.has('/在场NPC/' + id + '/' + key + '/-'))
        throw Error(labels[targets[key]] + '已达标或该栏已锁定，不再追加。额外条目可用单人补录');
      throw Error('追加条目必须逐个 insert 到 ' + publicMvuPath('/在场NPC/' + id + '/' + key + '/-') + '，不能修改原条目');
    }
    if (group === '新增称号') throw Error('批量补档不补称号，可用「补录所选人物」单独追加');
    if (group === '新增经历' || group === '新增记忆') throw Error('经历和记忆不在补档范围，请留给正文回合更新');
    if (group === '姓名' || group === '身份') throw Error('姓名和已有身份只用于辨认人物，不能改写');
    if (!npcProfileFillFields.includes(group)) throw Error('该人物字段不在补档范围，不能改写状态、好感、数值或原条目');
  } else if (root === '新增NPC') throw Error('新人物必须有姓名和身份，使用 insert 向 /NPC/中文姓名 写入完整对象');
  else if (root !== '主角档案' && !(root === '主角' && id === '外观'))
    throw Error('该路径不属于可补档的文字或在场人物，不能修改主角数值、物品、收支或世界状态');
  if (state.writable.has(path)) throw Error('同一空白字段只能补全一次，或操作类型有误');
  throw Error('只能补全未锁定的空白档案字段。该项已有内容、已锁定或不在本次空缺列表中');
}

function prepare(code: string, state: ReturnType<typeof snapshot>, story: string, context?: PatchContext) {
  const { data, paths, hero, cast, actors } = state;
  // 本地修复可能试验多个候选子集，不消耗原快照中的可写字段或补充说明编号。
  const writable = new Set(state.writable), expansions = new Map(state.expansions);
  const detail = detailReport(), explanations: (() => void)[] = [];
  const shortExpansions = new Set<string>();
  const names = takenNames();
  let count = 0;
  // 逐操作验证，防止先删后加、先改后还原等操作绕过最终差异校验。
  const next = parseMvuReply(code, data, ops => {
    for (const op of ops) {
      if (op.op === 'replace') {
        const target = expansions.get(op.path);
        const before = detail.skipped.length;
        if (planExpansion(expansions, op.path, op.value, detail, explanations)) {
          if (target && before !== detail.skipped.length) {
            expansions.set(op.path, target);
            shortExpansions.add(op.path);
          }
          continue;
        }
        if (!writable.has(op.path)) rejectPath(op, state);
        const field = op.path.split('/').at(-1)!;
        validateText(field, op.value);
        // 过短文字不占用空白字段，同一返回里后续的合格值仍可采用。
        const min = op.path.startsWith('/在场NPC/') && profileLimit(field);
        if (!min || !shortText(field, String(op.value), min)) writable.delete(op.path);
        else continue;
      } else if (op.op === 'insert' && op.path === '/新增NPC/-') {
        const row = fields(op.value, [...newcomerFields, '私密档案', ...minimumGroups], '新人物', required);
        for (const [key, value] of Object.entries(row)) {
          if (key === '私密档案') continue;
          if (newcomerFields.includes(key)) validateText(key, value);
          else rows(value, loadoutKey(key));
        }
        const name = line(row.姓名, '姓名', 24), normalized = keyOf(name);
        if (names.has(normalized)) throw Error('已有同名人物或化名，不能重复建档');
        if (!story.split(/[。！？\n]/).some(part => part.includes(name) &&
          !/提及|提起|谈到|听说|据说|回忆|想起|不在场|未到场|没有出现|远程联系/.test(part))) {
          throw Error('正文缺少新人物本人登场的姓名依据');
        }
        names.add(normalized);
      } else if (op.op === 'insert' && paths.has(op.path)) {
        continue; // 追加条目在去重和裁剪后单独计数。
      } else rejectPath(op, state);
      count++;
    }
  }, undefined, context) as typeof data;
  for (const [path, target] of expansions) if (!shortExpansions.has(path)) detail.pending.push(target.title);
  // 短句逐项排除，不让一个字段使其他人物和有效条目整批回滚。
  function filterText(row: Data) {
    for (const [label, text] of Object.entries(row)) {
      const min = profileLimit(label);
      if (!min || typeof text !== 'string' || !text) continue;
      const short = shortText(row.姓名 + ' · ' + label, text, min);
      if (!short) continue;
      detail.skipped.push(short);
      delete row[label];
    }
  }
  for (const row of Object.values(next.在场NPC)) filterText(row);
  for (const row of next.新增NPC) filterText(row);
  const loadout = minimumReport();
  const result = { count: count + detail.expanded, loadout };
  const outcome = () => ({ ...result, ...withDetail(detail) });
  if (!result.count && !paths.size) {
    // 全部达标或仅有被锁住的缺口，只核对现状，不提交空事务。
    for (const id of Object.keys(data.在场NPC)) reportMinimum(id, loadout);
    return { outcome, summaries: [] as string[] };
  }
  const updated = { ...hero, 主角档案: { ...hero.主角档案, ...next.主角档案 } };
  const fillHero = planHero(hero, updated, story, usePlayer.getState().profile.level);
  const present = { ...actors };
  const textOnly = (row: Data, allowed: readonly string[]) =>
    Object.fromEntries(Object.entries(row).filter(([key]) => allowed.includes(key)));
  for (const [id, row] of Object.entries(next.在场NPC)) present[id] = { ...actors[id], ...textOnly(row, npcProfileFillFields) };
  const newcomers = next.新增NPC.map(row => textOnly(row, [...newcomerFields, '私密档案']));
  const staged: NpcRecord[] = [];
  const fillCast = planCast(cast, { ...cast, 在场NPC: present, 新增NPC: newcomers }, story, true, undefined, staged);
  check(staged.length === next.新增NPC.length, '新人物建档计划与补全信息不一致');
  const plans = Object.entries(next.在场NPC).filter(([id]) => !state.protectedIds.has(id))
    .map(([id, row]) => planMinimum(id, row, story, loadout, detail));
  for (const [i, npc] of staged.entries()) plans.push(planMinimum(npc.id, next.新增NPC[i], story, loadout, detail, npc));
  const summaries = plans.flatMap(p => p.summary ? [p.summary] : []);
  result.count += loadout.generated + loadout.local;
  return { outcome, summaries, apply() {
    fillHero();
    if (next.主角.外观) usePlayer.getState().setProfile({ appearance: String(next.主角.外观) });
    fillCast();
    for (const plan of plans) plan.apply();
    for (const write of explanations) write();
  } };
}

// 仅检查已有在场角色，不依赖模型返回，不经过新增档案、主角和交易逻辑。
export function planMinimumOnly(story: string) {
  const state = snapshot();
  const report = minimumReport(), detail = detailReport();
  const plans = Object.keys(state.data.在场NPC).map(id => planMinimum(id, {}, story, report, detail));
  const updates = plans.flatMap(p => p.summary ? [p.summary] : []);
  if (!updates.length) throw Error(plans.length ? '在场 NPC 已达标，或缺少的栏目已锁定，无需补齐。' : '没有可补齐的在场 NPC。');
  let used = false;
  return {
    preview: { fixes: ['仅补足已有在场 NPC 的基础装备、技能和天赋。'], updates },
    commit() {
      if (used || !state.unchanged()) throw Error('人物、档案锁或世界已变化，请重新预览。');
      used = true;
      runStateTransaction('MVU 本地补齐装备和能力', () => { for (const plan of plans) plan.apply(); });
      return { count: report.local, loadout: report, code: '', localRepair: true, minimumOnly: true };
    },
  };
}

export function planLocalProfiles(raw: string, original: string, story: string) {
  const state = snapshot();
  return planFill(raw, state, 'batch', (code, context) => prepare(code, state, story, context), original);
}

/** 无回退点时只填当前档案。既不重放正文，也不调用回合结算和奖励流程。 */
export async function fillMvuProfiles(input: string, narrative: string, id: number, signal: AbortSignal,
  current: () => boolean, strategy: 'strict' | 'automatic' = 'strict') {
  const active = () => {
    if (signal.aborted || !current()) throw new DOMException('补全档案已取消', 'AbortError');
  };
  active();
  useMvuRollFailure.setState({ failure: undefined });
  let code = '', unchanged: (() => boolean) | undefined;
  try {
    const state = snapshot();
    unchanged = state.unchanged;
    const start = fillScope(state.data.在场NPC);
    const apiChain = mvuRoutes(true, []).update!;
    const story = displayNarrative(stripMvuUpdates(narrative), t => t);
    const reply = await requestMvuUpdate({ apiChain, input, data: state.data, prompt: prompt(state) }, story, signal);
    active();
    code = reply.pending ? reply.update ?? '' : await completePrivateArchives(reply.update ?? '', true, responseEndpoint.get(reply) ?? apiChain[0], signal);
    active();
    if (strategy === 'automatic') {
      const now = snapshot();
      const scope = reconcileFill(start, now.data.在场NPC);
      // 只使用原请求与当前档案都允许的交集。新解锁/清空的字段不收旧回答。
      now.protectedIds = scope.protectedIds;
      for (const path of now.writable) if (!state.writable.has(path)) now.writable.delete(path);
      for (const path of now.paths) if (!state.paths.has(path) || scope.protectedIds.has(path.split('/')[2])) now.paths.delete(path);
      for (const path of now.expansions.keys()) {
        if (!state.expansions.has(path) || scope.protectedIds.has(path.split('/')[2])) now.expansions.delete(path);
      }
      return finishAutomaticFill(code, reply.pending, story, scope, now.unchanged, () =>
        planFill(code, now, 'batch', safe => prepare(safe, now, story), undefined, true));
    }
    if (reply.pending) throw Error(reply.pending);
    if (!state.unchanged()) throw Error('请求期间人物、档案锁或世界已改变，未写入任何补全内容');
    return planFill(code, state, 'batch', safe => prepare(safe, state, story)).commit();
  } catch (error) {
    active();
    const reason = error instanceof Error ? publicMvuText(error.message) : '无法补全档案';
    rememberFillFailure(id, code, reason, narrative, unchanged);
    if (error instanceof Error && error.message !== reason) error.message = reason;
    throw error;
  }
}
