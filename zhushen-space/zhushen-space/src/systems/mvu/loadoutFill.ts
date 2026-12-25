import { detailReport, shortEffect, withDetail, type DetailReport } from './detailLength';
import { deficits, loadoutCounts, loadoutKey, loadoutTarget } from './loadoutMinimum';
import { loadoutDetailRules } from './loadoutDetails';
import { useTeam } from '../../store/adventureTeamStore';
import { SKILL_TIER_ORDER, useCharacters } from '../../store/characterStore';
import { npcItemRule } from './npcItemTypes';
import { ITEM_GRADES } from '../../store/itemStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { fillScope, reconcileFill, finishAutomaticFill } from './automaticFill';
import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { useNpc } from '../../store/npcStore';
import { useSettings } from '../../store/settingsStore';
import { normalizeEquipSlot, SLOT_DEFS } from '../equipSlots';
import { displayNarrative } from '../narrativeOutput';
import { planFill, rememberFillFailure } from './fillRepair';
import { buildCast } from './cast';
import { check, plain, rows, type Data } from './castFields';
import { loadoutContext, planLoadoutAdditions } from './loadoutAdditions';
import { publicMvuPath, publicMvuText } from './publicPaths';
import { formatMvuVariable, parseMvuReply, stripMvuUpdates, type PatchContext } from './protocol';
import { mvuRoutes, requestMvuUpdate } from './request';

const maxEntries = 20;

function snapshot(id: string) {
  // 空输入避免将正文里提到的场外人物加入可写范围。请求只包含选中角色的档案摘要。
  const actors = buildCast('').data.在场NPC as Record<string, Data>;
  check(Object.hasOwn(actors, id) && actors[id].在场 === true, '只可补录未冻结、未锁定的在场 NPC');
  const actor = actors[id], npcs = useNpc.getState().npcs, ch = useCharacters.getState().characters[id];
  const npc = npcs[id];
  // 只在本机核对可能重名的在场角色，不把其他人物资料发送给单人补录接口。
  const sceneNames = Object.fromEntries(Object.entries(actors).map(([key, row]) => [key, String(row.姓名)]));
  const { turnCount, worldName, worldTier } = useMisc.getState();
  const { locks } = useLocks.getState(), dispatch = useTeam.getState().dispatchActive;
  const { autoEquip, writable, occupied, old } = loadoutContext(id, actor);
  check(writable.length, '该人物的技能、物品、天赋和称号均已锁定');
  const paths = writable.map(k => '/在场NPC/' + id + '/' + k + '/-');
  const needed = deficits(loadoutCounts(old.新增物品, old.新增技能, old.新增天赋), npc.mvuLoadoutReady);
  const names = (list: {name: string}[]) => list.map(it => plain(it.name));
  const profile = ['姓名', '身份', '职业', '阶位', '生物强度', '类别', '性别', '头衔', '背景', '性格', '当前动机', '外观', '常驻外貌', '外貌详情'];
  const data = {
    _世界: plain(worldName), _世界阶位: plain(worldTier),
    在场NPC: { [id]: {
      ...Object.fromEntries(profile.filter(k => actor[k]).map(k => [k, actor[k]])),
      _尚缺: Object.fromEntries(Object.entries(needed).filter(([name]) => writable.some(k => k === name))
        .map(([name, count]) => [loadoutKey(name), count])),
      _已有技能: names(old.新增技能), _已有天赋: names(old.新增天赋),
      _已有称号: names(old.新增称号), _已佩戴称号: names(old.新增称号.filter(t => t.equipped)),
      _已有物品: old.新增物品.map(it => ({ 名称: plain(it.name), 类型: plain(it.category),
        ...(it.equipped ? { 已占用槽位: normalizeEquipSlot(it.equipSlot, it.category) } : {}) })),
      ...Object.fromEntries(writable.map(k => [k, []])),
    } },
  };
  return { id, npc, actor, old, occupied, autoEquip, data, paths, writable, sceneNames, unchanged() {
    const misc = useMisc.getState();
    return useNpc.getState().npcs === npcs && useCharacters.getState().characters[id] === ch &&
      useLocks.getState().locks === locks && useTeam.getState().dispatchActive === dispatch &&
      useSettings.getState().allowAutoEquipNpc === autoEquip &&
      misc.turnCount === turnCount && misc.worldName === worldName && misc.worldTier === worldTier;
  } };
}

type Context = ReturnType<typeof snapshot>;
function prompt({ data, paths: internalPaths, autoEquip, occupied }: Context) {
  const paths = internalPaths.map(publicMvuPath);
  const free = SLOT_DEFS.filter(s => !occupied.has(s.key)).map(s => s.key + '(' + s.allowedCats.join('/') + ')');
  return [
    '【MVU · 单人能力与装备补录】只核对下表这一位 NPC 的既有家当。上轮已经结算，不续写、升级、交易或发奖励。',
    '<status_current_variable>', formatMvuVariable(data, 'stat_data'), '</status_current_variable>',
    '先核对已有名称、穿戴及正文。只补有根据的缺项，含义相同的不得改名重复添加。已失去、破损或消耗的东西不得借机恢复。',
    '依本人身份、职业、外观、世界与阶位补录合适的基础能力和装备，普通人物优先日常工具、护具与职业技能。',
    '每位 NPC 初始总量' + loadoutTarget + '。以 _尚缺 为准，缺口为0的组只补本轮明确展露却漏记的条目。已有装备含未穿戴的武器、防具、饰品及法宝。资料已足且没有新依据返回空数组。',
    '只允许 insert 到以下路径，每次一个对象，合计最多' + maxEntries + '条。禁止修改现有条目、已用槽位、佩戴称号、其他人物或主角。',
    paths.join('、') + '。格式为 {"op":"insert","path":"' + paths[0] + '","value":{}}，value 必须填入相应条目的中文字段，不填编号。',
    '技能写名称、类型、等级（Lv.1 至 Lv.9999 或 Lv.EX）、品级（' + SKILL_TIER_ORDER.join('/') + '）、效果，主动必填消耗、冷却、目标，攻击技必填伤害。按实际填写属性加成、描述、总层数、层级进度、各层效果、标签、备注。',
    '物品写名称、类型、品级（' + ITEM_GRADES.join('/') + '）、效果，按示例补齐已知详情，数量为正整数，评分和杀敌数为字符串，标签为字符串数组。不得把钱币、点数当物品。' + npcItemRule,
    autoEquip && free.length ? '穿戴才填槽位，可用编号及对应类型为' + free.join('、') + '。每槽最多一件。' : '新物品只入背包，省略槽位。',
    '天赋写名称、品级（D/C/B/A/S/SS/SSS/负面）、类型、等级、效果。常驻加成例如“力量+1”单独填属性加成。可附描述、来源、备注。',
    '称号写名称、品级、效果，可附描述、来源。仅在尚无已佩戴称号时可给一个新称号写已佩戴为 true。',
    publicMvuText(loadoutDetailRules('npc')),
    '只输出一个完整更新块。Analysis 简述补录依据，JSONPatch 为严格 JSON 数组。',
    '<UpdateVariable><Analysis>档案核对结果</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>',
  ].join('\n');
}

function prepare(code: string, s: Context, story: string, detail: DetailReport, context?: PatchContext) {
  const next = parseMvuReply(code, s.data, ops => {
    check(ops.length <= maxEntries, '单次补录至多' + maxEntries + '条');
    for (const op of ops) check(op.op === 'insert' && s.paths.includes(op.path),
      '只可在选中 NPC 未锁定的技能、物品、天赋或称号路径末尾追加，收到 ' + op.op + ' ' + publicMvuPath(op.op === 'move' ? op.to : op.path));
  }, undefined, context);
  const actor = (next.在场NPC as Record<string, Data>)[s.id];
  const accepted: Data = {};
  for (const k of s.writable) {
    accepted[k] = rows(actor[k], loadoutKey(k)).filter(row => {
      const short = shortEffect(k, row);
      if (short) {
        planLoadoutAdditions({ [k]: [row] }, loadoutContext(s.id, s.actor), story);
        detail.skipped.push(s.npc.name.split('|')[0] + ' · ' + short);
      }
      return !short;
    });
  }
  return planLoadoutAdditions(accepted, s, story);
}

function planSingle(raw: string, state: Context, story: string, original?: string, automatic = false) {
  return planFill(raw, state, 'single', (code, context) => {
    const detail = detailReport();
    const { count, apply } = prepare(code, { ...state, occupied: new Set(state.occupied) }, story, detail, context);
    return { apply, outcome: () => ({ count, ...withDetail(detail) }) };
  }, original, automatic);
}

export function planLocalLoadout(raw: string, original: string, story: string, npcId: string) {
  return planSingle(raw, snapshot(npcId), story, original);
}

/** 手动补录单人在场 NPC，不保存回退点，也不重放剧情。 */
export async function fillMvuLoadout(input: string, narrative: string, id: number, signal: AbortSignal,
  current: () => boolean, npcId: string, strategy: 'strict' | 'automatic' = 'strict') {
  const active = () => {
    if (signal.aborted || !current()) throw new DOMException('补录已取消', 'AbortError');
  };
  active();
  useMvuRollFailure.setState({ failure: undefined });
  let code = '', unchanged: (() => boolean) | undefined;
  try {
    const state = snapshot(npcId);
    unchanged = state.unchanged;
    const start = fillScope(state.data.在场NPC);
    const apiChain = mvuRoutes(true, []).update!;
    const story = displayNarrative(stripMvuUpdates(narrative), t => t);
    const reply = await requestMvuUpdate({ apiChain, input, data: state.data, prompt: prompt(state) }, story, signal);
    active();
    code = reply.update ?? '';
    if (strategy === 'automatic') {
      const now = snapshot(npcId);
      const scope = reconcileFill(start, now.data.在场NPC);
      now.paths = now.paths.filter(path => state.paths.includes(path) && !scope.protectedIds.has(npcId));
      return finishAutomaticFill(code, reply.pending, story, scope, now.unchanged, () =>
        planSingle(code, now, story, undefined, true));
    }
    if (reply.pending) throw Error(reply.pending);
    check(state.unchanged(), '请求期间人物、锁定、装备开关或世界已改变，未写入补录内容');
    return planSingle(code, state, story).commit();
  } catch (error) {
    active();
    const reason = error instanceof Error ? publicMvuText(error.message) : '无法补录人物能力与装备';
    rememberFillFailure(id, code, reason, narrative, unchanged, npcId);
    if (error instanceof Error && error.message !== reason) error.message = reason;
    throw error;
  }
}
