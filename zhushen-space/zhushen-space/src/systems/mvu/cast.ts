import { npcItemRule } from './npcItemTypes';
import { loadoutLengthRule, profileLengthRule } from './detailLength';
import { NEW_NPC_GEAR_MIN } from './loadoutMinimum';
import { useTeam } from '../../store/adventureTeamStore';
import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkNpcField, useLocks } from '../../store/lockStore';
import { useSettings } from '../../store/settingsStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, hasRealNpcName, looksDead, useNpc, type NpcRecord } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { effectiveResource } from '../derivedStats';
import { autoGenMissingAttrs, ensureNpcLuck, ensureNpcVitalsCap, npcPanelLimits } from '../narrativeVitals';
import { contractorBaseline } from '../paradiseFame';
import { isCompanionTag, isPetLike, ownerOf } from '../petEvolution';
import { isTransientSummon } from '../summonIdentity';
import { requireInitialPrivateArchive } from '../privateArchive';
import { isHomeWorld } from '../playerVitals';
import { reputeSeenBy } from '../reputation';
import { sameWorld } from '../worldScope';
import { mergeRelations, unawareOfPrivateEvent } from '../npcRelationship';
import { npcRelationRule } from '../npcRelationRule';
import { firstNpcRelations } from '../npcCanonRelations';
import { withMvuScope } from './limits';
import { isRelaxedMvu, withRelaxedMvu } from './relaxed';
import { npcProfileFillFields } from './profileReview';
import { MvuValidationError } from './validation';
import { isCardUid, normalizeNpcCard } from './castCard';
import { normalizeNpcLoadout, planCastTables } from './castLoadout';
import { check, record, fields, line, numeric, plain, keyOf, isModelNpcName, equal, differences, type Data, type Write } from './castFields';
import { profileFields, profilePatch, profileView } from './castProfile';
import { privateEventGuard } from './privateEventGuard';
import { addRows, castRows, editableRows, planCastRows } from './castRows';
import { restingPet } from './castPet';
import { castIdentities, castName as named, castNames, checkCastScene, splitScene, presenceRule, partyRule, stillFaceToFace, metAndLeft } from './castScene';
import type { VerifiedPatch } from './protocol';
export { castSceneEvidence } from './castScene';

const roster = ['在场NPC', '宠物'] as const;
const statusLimit = 512;
const roots = [...roster, '新增NPC', '新增宠物'];
const indexedRoots = [...roots, '_离场NPC', '返场NPC'];
export const companionRule = '同一对象只保留一份档案。先查 NPC、离场名单和宠物的原编号、姓名、别名与主人。召唤师是职业，独立随从归 NPC。有明确主人、具名且长期存在或能反复召回的宠物和召唤物只进宠物表。会说话、人形、化形或改名均沿用原编号，别名写附加信息的化名。' +
  '临时召唤物不单独建档。一次性分身、无名骷髅群和短时技能造物只结算施术者消耗。持续效果在施术者的限时状态记录名称、时长和效果，瞬时效果只写正文。常驻伙伴短暂出场仍沿用原档。';
export const captureRule = '收服在场的无主 NPC 时，正文须明确主人和收服结果。仅 insert /宠物/- 一次，value 只填原编号、姓名、种类、主人、类别，保留原档。例：你将赤牙收为宠物，填原编号 C3、姓名 赤牙、种类 狼、主人 B1、类别 宠物。收服失败、临时控制或仅结伴不转档。';
export { npcProfileFillFields };
const writable = new Map([
  ...profileFields, ...editableRows,
  ['在场', 'onScene'], ['好感度', 'favor'], ['关系', 'relations'], ['状态', 'status'], ['HP', 'hp'], ['EP', 'mp'],
]);
export const tierRule = '类别只填土著、契约者或随从，不填人物重要性。核心人物（随从、好友、羁绊、队友）保留完整档案、关系和记忆。主要人物（当前任务关键者、战斗人员等）补身份、外观、性格、当前动机、能力和关系。普通居民、商人和店员可简写档案，技能、天赋和杂物按已知情况记录。身份升级沿用原编号。' +
  '每名新 NPC 至少' + NEW_NPC_GEAR_MIN + '件不同名的可穿戴装备，普通居民和店员也要有。优先采用已描写的穿戴，不足时按职业和世界设定补日常服饰，如店员的围裙和布鞋均归防具。逐件写入本人「物品」数组，不能只写外观、合并数量或用工具、材料、药剂抵数。';
export const npcDetailRule = '在场核心、主要人物首建及互动时逐人核对「外观」「性格」「当前动机」。开局按首轮清单一次建档，后续互动只补言行已体现的空项，未知不猜。阵营和工牌号分别填「附加信息」内的「所属势力」和「胸牌」。人物编号由客户端分配，不写「编号」。私密档案仅按专用规则更新。';
export function castRules(wear = useSettings.getState().allowAutoEquipNpc, tiered = false) {
  return [
  '  NPC:',
  '    type: object',
  '    check:',
  '      - 按姓名与原编号逐一对照本轮言行。互动者先补首次明确的档案，再核对动作、位置、称呼、动机、目标、关系与重要经历。仅写有依据的差异，未互动且无新事实者保持原样。已有角色仅补已展露却漏记的能力和物品，_已初始化空栏不补发，禁止按职业反复发放家当。已有技能、天赋、随身物品和已穿戴装备先核对名称及编号，已有同名只改变化字段。',
  '      - 已有角色沿用表中原编号逐字段更新，例如 replace /NPC/C1/好感度，value 填变化后的整数。可改实际变化的档案、在场、好感度、关系、状态、HP、EP 与子表。姓名、身份、主人、类别、上限和原卡编号只读。好感度为 -100 至 100 的整数，HP、EP 为 0 到各自上限的整数。',
  '      - ' + presenceRule + '确认死亡时写状态为已死亡，系统将 HP 归零、保留档案并使其离场。濒死、失联、假死均不算死亡。',
  '      - ' + partyRule,
  '      - ' + npcRelationRule + '状态限 ' + statusLimit + ' 字符。只用单行文本，禁止指令。',
  '      - 逐字段修改已有角色的性格、对主角称呼、背景、内心想法、外观（动作|穿着|位置|身段|样貌）、常驻外貌、当前动机、短期目标、长期目标、外貌详情、头衔、职业、年龄、评价、战斗中等。形态限人形、兽形、非人形。身份、姓名保持不变。性别、职业、性格、外貌详情已有值仅在明确变化时更新。',
  '      - 创角随行者已在表内，沿用原编号和归属，按创建时的职业、强度和本轮共同经历补空项。' + (tiered ? '核心人物中' : '') + '已有背景者先补第一人称自述、范例台词和原则底线，后续互动再用小传记录来历与性格成因。契约者编号只可首次补全，心声只记录当下独白。附加信息按键保存位置、所属势力、种族、化名等单行文本。退出队伍仅在正文写明退队时设为 true。',
  '      - 信任、尊重、情欲、沉沦为 0 到 100 整数，通常每轮变化至多 8 点，沉沦至多 5 点。阶位形如 一阶·Lv.2|守卫，生物强度形如 T1·兵卒。基础属性按阶位和生物强度填写，普通成长每轮每项至多 2 点或原值的 5%，幸运优先改幸运增量。超界数值自动调整到允许范围，锁定属性禁止修改。',
  '      - 人物下的物品和技能按编号、天赋和称号按名称更新。已有物品只通过槽位穿脱，已装备和已锁定只读。物品数量归零代表消耗或移除。物品写名称、类型、品级、效果，可选数量和槽位等背包详情。' + npcItemRule + '同步执行主角的装备、技能和天赋量化要求，已有内部参数只读。天赋写名称、品级（D 至 SSS 或负面）、类型、等级、效果与适用的属性加成，可附来源、描述、备注。称号写名称、品级，可选获得时间、来源、效果、额外效果、描述、已佩戴，每人最多佩戴一个。确实永久失去技能、天赋或称号时，技能填遗忘为 true，天赋或称号填移除为 true。',
  '      - 限时状态按编号更新，只在解除时把解除设为 true。限时状态必填名称、时长（如 3回合），可选类型、表情、倾向（buff、debuff 或 neutral）、效果、描述、来源、标签数组、属性加成（以六维中文名为键的整数对象）。每人每轮最多记录一条不重复的重要经历，描述可用【重要】标明转折。记忆必填内容，均可选时间、地点。给已有角色添加条目用 insert，例如 /NPC/C1/物品/-、/NPC/C1/技能/-、/宠物/G1/天赋/-，不可直接覆盖整张子表。',
  '      - ' + (wear
    ? '允许 NPC 和宠物穿戴符合自身物品类型的装备。新 NPC 优先穿戴符合职业的装备，逐件填不同的合适空槽位，如外衣 armor:upper、鞋子 armor:feet、主武器 weapon:main。不得顶替已锁定的装备。'
    : '已关闭 NPC 自动装备，新 NPC 仍需写足装备。人物和宠物的新装备只入储存空间，省略槽位。'),
  '      - 逐一核对真正到场的具名人物。提及、远程联络和无名路人不建档。每位初次登场者用姓名作路径末段，例如 insert /NPC/林川，value 为单个人物对象，必填姓名、身份，姓名与路径一致。仅用中文姓名，限 24 字符，不能用编号或已有名字。',
  '      - 新人物默认在场，省略在场字段。本人本轮首次出场后已离开，在新人物 value 最外层填写布尔值「在场」为 false，完整保留其档案与子表。禁止填写编号、退出队伍、离场、已死亡或下划线字段，私密字段只允许放在本人私密档案对象内，不得复制已有档案的管理字段。',
  '      - ' + npcDetailRule,
  '      - ' + profileLengthRule,
  '      - ' + loadoutLengthRule,
  ...(tiered ? ['      - ' + tierRule] : []),
  '      - ' + (tiered ? '核心及主要人物首次建档须写完整面板，按下列更高数量要求配置。' : '每位具名剧情人物首次建档都要初始化完整面板。') + '先核对正文和世界设定，再按其身份、阶位与已展露的能力设计合理初始配置。不要只填姓名身份或把技能装备塞进背景。新人物初始持有不等于主角获得、交易或掉落。禁止从主角复制装备、虚增战利品或写未来剧情。',
  '      - 同一对象填写类别（土著、契约者、随从，随从另填主人）、职业、性别、年龄、阶位、单位类型、生物强度、形态、状态、常驻外貌、外观、性格、背景、对主角称呼、当前动机、短期目标、长期目标、好感度与关系。附加信息内写位置、种族与所属势力。依据具体言行写动机与立场，开局必填项不可省略。位置和穿着不能写成永久外貌。',
  '      - 初始阶位写阶位·Lv.等级|身份，等级与世界上限吻合。生物强度按战力定位，例如 T1·兵卒、T2·精英。基础属性如填写须含力量、敏捷、体质、智力、魅力五个整数。缺省由前端计算，勿写幸运和血蓝上限，满状态不写 HP 和 EP。已有伤病写状态，限时效果写限时状态。',
  '      - 同一对象内逐项填写技能、天赋、物品数组。' + (tiered ? '新核心及主要人物' : '每名新 NPC') + ' 至少 3 件不同名的可穿戴装备、3 项不同技能、2 项不同天赋。仅武器、防具、饰品与法宝计入装备，每件单独一条。' + (tiered ? '' : '普通人优先职业技能、日用穿戴和生活特长。') + '称号与限时状态有依据时才写。',
  '      - 技能逐条写名称、类型、等级（Lv.1 等）、品级（普通、精良、稀有、史诗、传说、奥义、极境）、效果。主动必填消耗、冷却、目标，攻击技必填伤害。装备与随身物品统一写在这个人的物品，逐件写名称、类型、品级、效果，装备必填攻防、耐久和评分。数量用正整数，上述数值详情写单行字符串。' +
    (wear ? '穿戴的装备加槽位，按现有主副武器、防具、饰品槽位分配，不得占同一槽。' : '新装备不填槽位。'),
  '      - 每个新人物只占一条操作，全部子表放入该人物的 value。' + (tiered ? '仅核心和主要人物' : '') + '按末尾示例逐行核对必填项，物品用颜色或装备品级，技能用技能品级，天赋用字母品级。无法确定槽位时省略槽位。',
  '  _离场NPC:',
  '    type: object',
  '    check:',
  '      - 这里只读编号与姓名，不据此安排登场或补写场外经历。正文确认本人回到现场时，先用 replace /NPC/C8/在场 写 true，C8 换为原编号。需要记录本人当场见闻时再 insert /NPC/C8/记忆/-，只填内容及可选的时间、地点。其余字段待下轮，不重复建档。',
  '  宠物:',
  '    type: object',
  '    check:',
  '      - ' + companionRule,
  '      - ' + captureRule,
  '      - 未在场的宠物和召唤物只列基本资料，提及不等于召唤。确实出场时仅用 replace /宠物/G1/在场 写 true，G1 换为原编号。下一轮读取原档，不补发技能或物品。收回时将同一字段改为 false。',
  '      - 按原编号核对在场宠物与召唤物的行动、外观、状态、伤势、体力和消耗，沿用主人、身份、种类与类别。受伤不改基础属性，投喂不重复扣主人背包。',
  '      - 确认归属的有名新宠物或长期召唤物才 insert /宠物/-，必填姓名、种类、主人和类别（宠物或召唤物）。主人必为 B1 或本轮已知在场人物编号，不能认领旧宠物。新档不填原编号。',
  '      - 第一次建档在同一对象写形态、阶位、生物强度、年龄、外观、常驻外貌、性格、背景、当前动机、状态和关系。物种特征、与主人的相处方式和召唤来源分别写清。技能、天赋、物品按实际能力与携带情况逐条填写，不套用 NPC 数量要求。',
  ].join('\n');
}

const activeNpc = (n: NpcRecord) => /^[CG]\d{1,12}$/.test(n.id) && hasRealNpcName(n) && !!named(n) &&
  !n.archived && n.frozenAt == null && !n.isDead && !looksDead(n.status) &&
  (n.npcTag !== '土著' || !n.worldName || sameWorld(n.worldName, useMisc.getState().worldName)) &&
  !useTeam.getState().dispatchActive?.memberIds.includes(n.id);
export const availableMvuNpc = (n: NpcRecord) => !n.isCanonLocked && activeNpc(n);

// 归档、离场等不可见角色仍占用编号。旧存档若有重复绑定，任何一方都不得通过该编号寻址。
function cardOwners(npcs: Record<string, NpcRecord>) {
  const ids = new Map<string, string | null>();
  for (const [id, n] of Object.entries(npcs)) {
    if (isCardUid(n.mvuUid)) ids.set(n.mvuUid, ids.has(n.mvuUid) ? null : id);
  }
  return ids;
}

function view(n: NpcRecord, bindings: ReadonlyMap<string, string | null>): Data {
  if (isPetLike(n) && !n.onScene) return restingPet({
    姓名: plain(named(n)), 类别: plain(n.npcTag), 种类: plain(n.profession), 主人: plain(ownerOf(n)),
    在场: false, 状态: plain(n.status), 阶位: plain(n.realm),
    _锁定: isLockedKey(lkNpcField(n.id, 'onScene')) ? ['在场'] : [],
  });
  const { maxHp: hp, maxMp: ep } = npcPanelLimits(n);
  const profile = profileView(n);
  const ch = useCharacters.getState().characters[n.id], ready = n.mvuLoadoutReady;
  // 已售尽、已遗忘或手动移除的空栏不再作为首建缺口提示模型。
  const empty: string[] = [];
  if (ready?.skills && !ch?.skills.length) empty.push('技能');
  if (ready?.traits && !ch?.traits.length) empty.push('天赋');
  if (ready?.gear && !n.items?.length) empty.push('背包');
  const identity = isPetLike(n) ? n.profession : n.realm?.split('|')[1]?.trim() || n.profession;
  return {
    姓名: plain(named(n)), 身份: plain(identity || n.realm?.split('|')[1]), 类别: plain(n.npcTag),
    ...(n.mvuUid && bindings.get(n.mvuUid) === n.id ? { _原卡编号: n.mvuUid } : {}),
    ...(isPetLike(n) ? { 种类: plain(n.profession) } : {}),
    ...(isCompanionTag(n) ? { 主人: plain(ownerOf(n)) } : {}),
    在场: n.onScene, 好感度: n.favor, 关系: plain(n.relations), 状态: plain(n.status),
    HP: effectiveResource(n.hp, n.maxHp, hp), EP: effectiveResource(n.mp, n.maxMp, ep), _HP上限: hp, _EP上限: ep,
    ...profile, ...castRows(n, ch), ...(empty.length ? { _已初始化空栏: empty } : {}),
    _锁定: [...profile._锁定, ...Array.from(writable).filter(([label, field]) =>
      !profileFields.has(label) && isLockedKey(lkNpcField(n.id, field))).map(([label]) => label)],
  };
}

export function buildCast(input: string): { data: Data; rules: string } {
  const npcs = useNpc.getState().npcs;
  const bindings = cardOwners(npcs);
  const all = Object.entries(npcs)
    .filter(([id, n]) => n.id === id && availableMvuNpc(n)).map(([, n]) => n);
  const ids = new Set(input.match(/\b[CG]\d+\b/g));
  const known = castIdentities(Object.values(npcs), usePlayer.getState().profile.name);
  const mentioned = (n: NpcRecord) => ids.has(n.id) || castNames(n).some(name =>
    input.includes(name) && known.get(keyOf(name)) === n.id);
  function group(pets: boolean, visibleOwners: Record<string, Data> = {}) {
    const list = all.filter(n => isPetLike(n) === pets);
    const selected = [...list.filter(mentioned), ...list.filter(n => n.onScene && !mentioned(n))];
    if (pets) selected.push(...list.filter(n => !n.onScene && !mentioned(n) &&
      (ownerOf(n) === 'B1' || visibleOwners[ownerOf(n)]?.在场 === true)));
    return Object.fromEntries(selected.map(n => [n.id, view(n, bindings)]));
  }
  const present = group(false);
  const outside = Object.fromEntries(all.filter(n => !n.onScene && !present[n.id] && !isPetLike(n) &&
    !isLockedKey(lkNpcField(n.id, 'onScene'))).map(n => [n.id, plain(named(n))]));
  // 只为本来就能返场且有唯一绑定的人物保留旧卡标识。模型仍用 _离场NPC 中的本机编号。
  const outsideIds = Object.fromEntries([...bindings].filter(([, id]) => id && Object.hasOwn(outside, id)));
  const index = Object.keys(outsideIds).length ? { _离场原卡编号: outsideIds } : {};
  // 返场队列只在本地兼容旧回合。新旧路径最终都由 returnById 核对原编号和归属。
  return { data: { 在场NPC: present, 宠物: group(true, present), _离场NPC: outside, ...index, 返场NPC: [], 新增NPC: [], 新增宠物: [] }, rules: castRules() };
}

function columns(row: Data, existing?: NpcRecord) {
  const cols: Record<string, string | number> = {};
  // 已有人物的好感与四轴一起收拢，绝对赋值不能绕开本轮已处理标记。
  if (!existing && Object.hasOwn(row, '好感度')) cols['15'] = numeric(row.好感度, '好感度', -100, 100);
  if (Object.hasOwn(row, '关系')) {
    const update = line(row.关系, '关系', 240, true);
    cols['13'] = existing ? mergeRelations(existing.relations, update, existing) : update;
  }
  if (Object.hasOwn(row, '状态')) cols['4'] = line(row.状态, '状态', statusLimit);
  return cols;
}

function existing(n: NpcRecord, before: Data, after: Data, narrative: string, profilesOnly: boolean, eventId?: string) {
  const id = n.id;
  const diff = differences(before, after);
  let informed: ReturnType<typeof privateEventGuard> | undefined;
  for (const key of Object.keys(diff)) {
    const field = writable.get(key);
    check(field, id + ' 的' + key + '只读');
    check(!isLockedKey(lkNpcField(id, field)), id + ' 的' + key + '已锁定');
    if (['trust', 'respect', 'lust', 'corruption', 'favor', 'relations', 'memory', 'deedLog', 'privateArchive'].includes(field)) {
      informed ??= privateEventGuard(n, narrative, before, after);
      check(informed(key), id + ' 未知情，不能根据私下互动更新' + key);
    }
    if (profilesOnly) {
      check(n.onScene && !isPetLike(n) && npcProfileFillFields.includes(key), '仅可补全在场 NPC 的档案');
      check(!plain(before[key]).trim(), id + ' 的' + key + '已有内容');
      line(diff[key], key, 2048);
    }
  }
  if (!Object.keys(diff).length) return;
  check(typeof after.在场 === 'boolean', id + ' 的在场必须是布尔值');
  const dead = looksDead(String(diff.状态 ?? ''));
  const present = after.在场 && !dead;
  if (diff.退出队伍) checkCastScene(castNames(n), narrative, '退出队伍');
  if (!dead && present !== n.onScene) checkCastScene(castNames(n), narrative, present ? '返场' : '离场');
  if (dead) {
    checkCastScene(castNames(n), narrative, '死亡');
    check(!isLockedKey(lkNpcField(id, 'onScene')) && !(n.partyMember && isLockedKey(lkNpcField(id, 'partyMember'))),
      id + ' 的场景或队伍已锁定');
    check(!isLockedKey(lkNpcField(id, 'isDead')) && !isLockedKey(lkNpcField(id, 'hp')), id + ' 的生死或 HP 已锁定');
  }
  const extra = profilePatch(n, diff, narrative, false, eventId);
  if (profilesOnly) return () => useNpc.getState().upsertNpc(id, extra);
  const children: Write[] = [];
  planCastRows({ ...n, ...extra }, before, diff, children, narrative);
  const cols = columns(diff, n);
  // 装备或六维发生变化时，等重算完成后再按新上限截取 HP 和 EP。
  const recalc = children.length || extra.attrs || extra.realm || extra.bioStrength || extra.luckDelta !== undefined;
  const vitals: Partial<NpcRecord> = dead ? { hp: 0 } : {};
  if ('HP' in diff) {
    vitals.maxHp = before._HP上限 as number;
    check(n.maxHp === vitals.maxHp || !isLockedKey(lkNpcField(id, 'maxHp')), id + ' 的 HP 上限已锁定');
    vitals.hp = numeric(diff.HP, 'HP', 0, dead ? 0 : recalc ? undefined : vitals.maxHp);
  }
  if ('EP' in diff) {
    vitals.maxMp = before._EP上限 as number;
    check(n.maxMp === vitals.maxMp || !isLockedKey(lkNpcField(id, 'maxMp')), id + ' 的 EP 上限已锁定');
    vitals.mp = numeric(diff.EP, 'EP', 0, recalc ? undefined : vitals.maxMp);
  }
  return () => {
    const api = useNpc.getState();
    if (Object.keys(cols).length) api.applyColumns(id, cols);
    if (Object.keys(extra).length) api.upsertNpc(id, extra);
    if (diff.退出队伍 || (dead && n.partyMember)) api.leaveParty(id);
    for (const write of children) write();
    if (recalc) {
      ensureNpcLuck(target => target === id);
      ensureNpcVitalsCap(target => target === id, true);
      const limits = npcPanelLimits(useNpc.getState().npcs[id]);
      if (vitals.hp !== undefined) {
        vitals.maxHp = limits.maxHp;
        vitals.hp = numeric(vitals.hp, 'HP', 0, limits.maxHp);
      }
      if (vitals.mp !== undefined) {
        vitals.maxMp = limits.maxMp;
        vitals.mp = numeric(vitals.mp, 'EP', 0, limits.maxMp);
      }
    }
    const turn = useMisc.getState().turnCount;
    // setScene 只在入场时记回合。主动离场也要记，避免本回合又被离场自治接管。
    if (!present && n.onScene) vitals.lastSeenTurn = turn;
    if (Object.keys(vitals).length) api.upsertNpc(id, vitals);
    if (present || n.onScene) api.setScene(id, present, turn);
  };
}

function firstImpression(npcTag: string, job: string) {
  if (npcTag === '契约者') return contractorBaseline();
  const rep = usePlayer.getState().profile.repute;
  if (npcTag !== '土著' || !rep) return {};
  const { level } = reputeSeenBy(rep, job);
  return { respect: Math.round(level * 8), trust: 10 + Math.round((level - 2) * 2) };
}

function checkNewcomer<T>(label: string, run: () => T): T {
  try {
    return withMvuScope(label, run);
  } catch (error) {
    if (!(error instanceof MvuValidationError)) throw error;
    throw new MvuValidationError('MVU 人物更新失败：' + label + '，' +
      error.message.replace(/^MVU [^：]{1,20}更新失败：/, ''));
  }
}

// 新宠物和 NPC 可共用卡片文本、血蓝比例和子表的校验。种类、主人须由调用方显式提供。
function initialProfile(row: Data, pet: boolean, note: (text: string) => void, targetWorld?: string): Data {
  if (!pet) {
    const card = normalizeNpcCard(row);
    // 有些回复把建档详略写进类别。仅在任务世界无归属、无跨世界身份线索时沿用当地人的默认值。
    if (isRelaxedMvu() && typeof card.类别 === 'string' && /^(?:主要|普通|次要|关键)人物$/.test(card.类别) &&
        typeof card.身份 === 'string' && !('主人' in card) && !('契约者编号' in card) &&
        !/契约者|猎杀者|随从|召唤物|违规者|职工者|使徒/.test(card.身份 + String(card.职业 ?? '')) &&
        !isHomeWorld(targetWorld ?? useMisc.getState().worldName.trim())) {
      note('「' + card.类别 + '」说明人物重要性，按任务世界当地人登记，保留原身份');
      return { ...card, 类别: '土著' };
    }
    if (isRelaxedMvu() && typeof card.类别 === 'string' && /^(?:商人|摊主|商贩|店主|店员|公证员|(?:轮回)?乐园职员)$/.test(card.类别) &&
        typeof card.身份 === 'string' && !('主人' in card)) {
      // 商人或职员的身份不足以认定为契约者，更不能推定随从关系。
      note('「' + card.类别 + '」按当地人物登记，保留身份与职业');
      return { ...card, 类别: '土著', 职业: card.职业 || card.类别 };
    }
    return card;
  }
  check(!('UID' in row), '宠物不能指定原卡人物编号 UID');
  check(!('身份' in row), '宠物应填种类，不填身份');
  const petCard: Data = { ...row, 身份: row.种类 };
  if ('人物类型' in petCard) {
    const tag = petCard.人物类型;
    check((tag === '宠物' || tag === '召唤物') && (!('类别' in row) || row.类别 === tag), '宠物类别冲突');
    petCard.类别 = tag;
    delete petCard.人物类型;
  }
  const { 身份: _role, ...normalized } = normalizeNpcCard(petCard);
  return normalized;
}

function newcomer(value: unknown, pet: boolean, id: string, names: ReadonlySet<string>, owners: Set<string>, narrative: string,
  profilesOnly: boolean, left: boolean, mvuUid?: string, targetWorld?: string, staged?: NpcRecord[]) {
  const needed = pet ? ['姓名', '种类', '主人'] : ['姓名', '身份'];
  const keys = [...needed, '类别', '主人', '状态', '好感度', '关系', 'HP', 'EP', ...profileFields.keys(), ...addRows];
  // 原卡的血蓝上限只用于换算初始状态，不能改动本机按属性和装备算出的上限。
  let hpRatio: unknown, epRatio: unknown;
  if (!profilesOnly) {
    const { 体力比例, 能量比例, ...normalized } = record(value, pet ? '新增宠物' : '新增NPC');
    hpRatio = 体力比例;
    epRatio = 能量比例;
    value = normalized;
  }
  const row = fields(value, keys, pet ? '新增宠物' : '新增NPC', needed);
  if (profilesOnly) {
    check(!pet, '补档不能创建宠物');
    for (const key of Object.keys(row)) {
      if (needed.includes(key) || key === '私密档案' || key === '关系') continue;
      check(key !== '职业' && npcProfileFillFields.includes(key), '新档案不能填写' + key);
      line(row[key], key, 2048);
    }
  }
  const name = line(row.姓名, '姓名', 24);
  // 只允许带明确中文称谓的型号全名，单独的编号和罗马音别名仍不能建档。
  const model = !pet && !profilesOnly && isRelaxedMvu() && isModelNpcName(name);
  check(/[\u4e00-\u9fff]/.test(name) && (model || /^[\p{Script=Han}·•]+$/u.test(name)) &&
    !/^(主角|玩家|自己|未知|无名|佚名|路人|某人|宠物|召唤物|未命名)$/.test(name), '请填写真实中文姓名');
  check(!names.has(keyOf(name)), '姓名重复，已有角色请使用原编号');
  const job = line(pet ? row.种类 : row.身份, pet ? '种类' : '身份', 48);
  check(!job.includes('|'), '身份或种类中不能夹带档案列');
  const world = targetWorld ?? useMisc.getState().worldName.trim();
  const npcTag = Object.hasOwn(row, '类别') ? row.类别 : pet ? '宠物' : isHomeWorld(world) ? '契约者' : '土著';
  check(typeof npcTag === 'string' && (pet ? ['宠物', '召唤物'] : ['契约者', '土著', '随从']).includes(npcTag), '类别格式不正确');
  const companion = pet || npcTag === '随从';
  const owner = companion ? line(row.主人, '主人', 16) : undefined;
  check(companion ? owner && owners.has(owner) : !('主人' in row), '必须明确指向主角或在场人物，不能冒领或转移宠物');
  const cols = columns(row);
  if (npcTag === '土著') {
    const relations = firstNpcRelations(world, name, String(cols['13'] ?? ''));
    if (relations) cols['13'] = relations;
  }
  const dead = looksDead(String(cols['4'] ?? ''));
  if (dead || left) checkCastScene([name], narrative, dead ? '死亡' : '离场');
  if (pet && '职业' in row) check(row.职业 === job, '宠物职业不能覆盖种类');
  const patch: Partial<NpcRecord> = {
    name, profession: job, npcTag, ...(owner ? { ownerId: owner } : {}),
    ...(profilesOnly && typeof cols['13'] === 'string' ? { relations: cols['13'] } : {}),
    ...(mvuUid ? { mvuUid } : {}),
    ...(!profilesOnly ? { realm: '一阶·Lv.1|' + (pet ? npcTag : job) } : {}),
    ...(pet ? { unitType: '凶兽魔兽' } : npcTag === '土著' ? { worldName: world } : {}),
  };
  const n = { ...defaultNpcRecord(id), ...patch };
  const extra = profilePatch(n, row, narrative, true);
  // 使用同一轮操作合并后的最终档案，先校验再规划子表和写入。普通批量建档也走此处。
  const initial = { ...n, ...extra };
  try { requireInitialPrivateArchive(initial); }
  catch (error) { check(false, error instanceof Error ? error.message : '首次建档缺少完整私密档案'); }
  // 批量补档需要在写入前按实际分配的编号校验新人物装备和能力。
  if (profilesOnly) staged?.push(initial);
  if (profilesOnly) return () => {
    useNpc.getState().upsertNpc(id, { ...patch, ...extra });
    check(useNpc.getState().npcs[id]?.name === name, '新档案未能写入');
  };
  const children: Write[] = [];
  planCastRows(initial, {}, row, children, narrative);
  const hp = 'HP' in row ? numeric(row.HP, 'HP', 0, Number.MAX_SAFE_INTEGER) : undefined;
  const mp = 'EP' in row ? numeric(row.EP, 'EP', 0, Number.MAX_SAFE_INTEGER) : undefined;
  return () => {
    const api = useNpc.getState();
    api.upsertNpc(id, { ...patch, ...firstImpression(npcTag, job), ...extra, onScene: !left && !dead, lastSeenTurn: useMisc.getState().turnCount });
    check(useNpc.getState().npcs[id]?.name === name, '新档案未能写入');
    check(useNpc.getState().npcs[id]?.mvuUid === mvuUid, '原卡人物编号未能绑定');
    if (Object.keys(cols).length) api.applyColumns(id, cols);
    for (const write of children) write();
    {
      const stored = useNpc.getState().npcs[id];
      const ch = useCharacters.getState().characters[id];
      const details = [
        ['新增技能', ch?.skills], ['新增天赋', ch?.traits], ['新增称号', ch?.titles], ['新增物品', stored.items],
      ] as const;
      // 一些旧存储接口会按名称合并或拒绝条目，不能把漏写误报成已建档。
      for (const [key, actual] of details) {
        const expected = row[key] as Data[] | undefined;
        if (!expected?.length) continue;
        check(actual?.length === expected.length && expected.every(entry =>
          actual.some(saved => keyOf(saved.name) === keyOf(String(entry.名称)))),
        name + ' 的' + key + '未完整保存，请核对同名条目或字段');
      }
      if (!pet && stored.items?.length && !isLockedKey(lkNpcField(id, 'kitDone'))) api.upsertNpc(id, { kitDone: true });
    }
    const fresh = (target: string) => target === id;
    if (!extra.attrs) autoGenMissingAttrs(fresh);
    ensureNpcLuck(fresh);
    ensureNpcVitalsCap(fresh, true);
    if (dead || hp !== undefined || mp !== undefined || hpRatio !== undefined || epRatio !== undefined) {
      const limits = npcPanelLimits(useNpc.getState().npcs[id]);
      const valueAt = (ratio: unknown, max: number) => {
        if (ratio === undefined) return;
        const fraction = numeric(ratio, '资源比例', 0, 1, false);
        return fraction > 0 && max > 0 ? Math.max(1, Math.round(max * fraction)) : 0;
      };
      const life = hp ?? valueAt(hpRatio, limits.maxHp), energy = mp ?? valueAt(epRatio, limits.maxMp);
      api.upsertNpc(id, {
        ...(dead || life !== undefined ? { hp: numeric(life ?? 0, 'HP', 0, dead ? 0 : limits.maxHp) } : {}),
        ...(energy !== undefined ? { mp: numeric(energy, 'EP', 0, limits.maxMp) } : {}),
      });
    }
  };
}

// 只补明确省略的在场标记。原补丁中的 false 即使与旧值相同也必须保留。
// 使用 applyMvuPatch 创建的独立副本，后续 planCast 仍执行全部锁、角色和场景校验。
export function repairCastReturn(next: Data, patch: VerifiedPatch, narrative: string, repairs: string[]) {
  if (isRelaxedMvu()) return;
  const rows = record(next.在场NPC, '人物资料');
  const live = useNpc.getState().npcs;
  const player = usePlayer.getState().profile.name;
  for (const [id, value] of Object.entries(rows)) {
    const n = live[id];
    if (!n || n.onScene || isPetLike(n) || !availableMvuNpc(n) || isLockedKey(lkNpcField(id, 'onScene'))) continue;
    const row = record(value, id);
    if (row.在场 !== false || row.退出队伍 || !row.外观 || row.外观 === n.appearance5 ||
        typeof row.状态 !== 'string' || row.状态 === n.status || looksDead(row.状态)) continue;
    const name = named(n);
    if (!stillFaceToFace(name, player, row.状态, narrative) ||
        castIdentities(Object.values(live), player).get(keyOf(name)) !== id ||
        patch.operations.some(op => op.op === 'move' || op.path === '/在场NPC/' + id + '/在场' || op.path === '/返场NPC/-')) continue;
    row.在场 = true;
    repairs.push(name + ' · 当面接触的状态、外观与正文结尾一致，补记返场');
  }
}

// 只生成已校验的列和数值，绝不将模型文本拼成角色控制指令。写入由外层正文事务统一提交。
export function planCast(before: Data, after: Data, narrative = '', profilesOnly = false, targetWorld?: string,
  staged?: NpcRecord[], repairs?: string[], skipped?: string[], patch?: VerifiedPatch, actionId?: number): () => void {
  const start = skipped?.length ?? 0;
  const indexed = Object.hasOwn(before, '_离场NPC');
  const hasUids = indexed && Object.hasOwn(before, '_离场原卡编号');
  const keys = hasUids ? [...indexedRoots, '_离场原卡编号'] : indexed ? indexedRoots : roots;
  if (hasUids) check(equal(before._离场原卡编号, after._离场原卡编号), '离场人物原卡编号只读');
  fields(before, keys, '人物原始资料');
  fields(after, keys, '人物资料');
  const live = useNpc.getState().npcs;
  const bindings = cardOwners(live);
  const owners = new Set(['B1']);
  const writes: Write[] = [];
  const characters = useCharacters.getState().characters;
  const locks = useLocks.getState().locks;
  const player = usePlayer.getState().profile.name;
  const identities = castIdentities(Object.values(live), player);
  const touched: string[] = [];
  const offscreen = indexed ? before._离场NPC : {};
  check(offscreen && typeof offscreen === 'object' && !Array.isArray(offscreen) &&
    (!indexed || equal(offscreen, after._离场NPC)), '离场人物索引只读');
  const recalls = indexed ? after.返场NPC : [];
  check(Array.isArray(recalls) && (!indexed || (Array.isArray(before.返场NPC) && !before.返场NPC.length)) &&
    (!profilesOnly || !recalls.length), '返场名单不正确');
  const returned = new Set<string>();
  // 只恢复场景归属，不把误写在“新增”里的初始值、物品、属性等覆盖到原档。
  const returnById = (id: unknown, staysAway = false) => {
    check(typeof id === 'string' && /^[CG]\d{1,12}$/.test(id) && !returned.has(id) && !touched.includes(id),
      '请填写唯一的返场人物编号');
    const n = live[id];
    check(n && id === n.id && availableMvuNpc(n) && !isPetLike(n) && !n.onScene &&
      !isLockedKey(lkNpcField(id, 'onScene')), id + ' 不可返场或已在场');
    check((Object.hasOwn(offscreen, id) && Reflect.get(offscreen, id) === plain(named(n))) ||
      Object.hasOwn(before.在场NPC as object, id), id + ' 不在原离场名单中');
    if (hasUids && Object.hasOwn(offscreen, id)) {
      const previous = Object.entries(record(before._离场原卡编号, '原卡编号索引')).find(([, target]) => target === id)?.[0];
      if (previous) check(bindings.get(previous) === id, '离场人物原卡绑定已改变');
    }
    // 对已离场的同名档案重复声明离场时保留原档，不产生返场或重复发放。
    if (staysAway) return;
    // 编号、归属和同名冲突始终校验。宽松模式不以正文中的别名推翻已唯一定位的编号。
    if (!isRelaxedMvu()) {
      const aliases = castNames(n).filter(name => narrative.includes(name));
      check(!aliases.length || aliases.some(name => identities.get(keyOf(name)) === id), '返场依据中的姓名有歧义');
      checkCastScene(aliases, narrative, '返场');
    }
    returned.add(id);
    owners.add(id);
    touched.push(id);
    writes.push(() => useNpc.getState().setScene(id, true, useMisc.getState().turnCount));
  };
  for (const group of roster) {
    const old = before[group];
    check(old && typeof old === 'object' && !Array.isArray(old), group + '原始列表无效');
    const entries = fields(after[group], Object.keys(old), group);
    for (const [id, previous] of Object.entries(old)) {
      const n = live[id];
      check(n && id === n.id && availableMvuNpc(n) && isPetLike(n) === (group === '宠物'), group + '包含无效编号');
      const original = view(n, bindings);
      const keys = Object.keys(original);
      const expected = fields(previous, keys, id);
      check(equal(original._锁定, expected._锁定), id + ' 的档案锁定设置已变化');
      check(keys.every(k => equal(original[k], expected[k])), id + ' 的档案已改变');
      const row = fields(entries[id], keys, id);
      if (group === '宠物' && !n.onScene) {
        check(keys.every(k => k === '在场' || equal(original[k], row[k])), id + ' 未在场，只能更新在场');
      }
      // 原条目变化可能是合成、转交或遗忘，不能因新条目损坏而单独执行扣除。
      const split = skipped && !profilesOnly &&
        ['背包', '技能', '天赋', '称号', '限时状态'].every(key => equal(original[key], row[key]));
      const label = named(n) + '（' + id + '）';
      const eventId = patch ? 'mvu:' + (actionId ?? 'legacy') + ':' + id : undefined;
      const apply = withMvuScope(label, () => split
        ? planCastTables(differences(original, row), addRows, false,
          diff => existing(n, original, { ...original, ...diff }, narrative, false, eventId), label, repairs, skipped)
        : existing(n, original, row, narrative, profilesOnly, eventId));
      if (apply) { touched.push(id); writes.push(() => withMvuScope(label, apply)); }
      if (apply && patch && !profilesOnly && !targetWorld && group === '在场NPC' && !n.onScene &&
          row.在场 === false && typeof row.状态 === 'string' && row.状态 !== original.状态 && !looksDead(row.状态) &&
          typeof row.外观 === 'string' && row.外观 !== original.外观 && identities.get(keyOf(named(n))) === id &&
          !isLockedKey(lkNpcField(id, 'onScene')) && !isLockedKey(lkNpcField(id, 'lastSeenTurn')) &&
          patch.operations.some(op => op.op === 'replace' && op.path === '/在场NPC/' + id + '/在场' && op.value === false) &&
          metAndLeft(named(n), narrative, row.状态, row.外观)) {
        repairs?.push(named(n) + ' · 本轮见面后离开，更新最近在场回合，仍为离场');
        writes.push(() => useNpc.getState().upsertNpc(id, { lastSeenTurn: useMisc.getState().turnCount }));
      }
      if (group === '在场NPC' && row.在场 && !looksDead(String(row.状态))) owners.add(id);
    }
  }

  // 离场索引没有完整人物表。只接受先前已通过返场校验的同一原编号，
  // 不读取或覆盖旧记忆，新增内容复用在场人物的字段、锁定与去重校验。
  for (const entry of recalls) {
    if (typeof entry === 'string') { returnById(entry); continue; }
    const { 原编号: id, 记忆: memory } = fields(entry, ['原编号', '记忆'], '返场记忆');
    check(typeof id === 'string' && returned.has(id) && Object.hasOwn(offscreen, id), '记忆须在本人明确返场后追加');
    const n = live[id];
    const aliases = castNames(n).filter(name => identities.get(keyOf(name)) === id && narrative.includes(name));
    check(aliases.length && !unawareOfPrivateEvent(n, narrative), id + ' 的返场记忆缺少本人在场的正文依据');
    withRelaxedMvu(false, () => checkCastScene(aliases, narrative, '返场'));
    planCastRows(n, {}, { 新增记忆: [memory] }, writes, narrative);
  }
  const names = new Set(identities.keys());
  const used = new Set([...Object.keys(live), ...Object.keys(useCharacters.getState().characters)]);
  for (const n of Object.values(live)) if (n.ownerId) used.add(n.ownerId);
  for (const root of ['新增NPC', '新增宠物']) {
    const pet = root === '新增宠物';
    const list = after[root];
    check(Array.isArray(before[root]) && !before[root].length && Array.isArray(list),
      pet ? '宠物列表无效' : 'NPC 列表无效');
    for (const [index, raw] of list.entries()) {
      const name = raw?.姓名 ?? raw?.名称;
      const who = typeof name === 'string' && /^[\p{Script=Han}·•]{1,24}$/u.test(name) ? '（' + name + '）' : '';
      const label = root + ' 第' + (index + 1) + (pet ? '只' : '人') + who;
      checkNewcomer(label, () => {
        const source = record(raw, label);
        check(!isTransientSummon(source, narrative), '临时召唤物不单独建档，持续效果记录在施术者的限时状态');
        const { card, left } = profilesOnly ? { card: source, left: false } : splitScene(source);
        const uid = !pet && !profilesOnly && isCardUid(raw.UID) ? raw.UID : undefined;
        if (!pet && !profilesOnly && typeof name === 'string') {
          const previous = identities.get(keyOf(name));
          if (previous && !live[previous]?.onScene) {
            const row = initialProfile(card, pet, text => repairs?.push(text));
            check(!uid || bindings.get(uid) === previous, '原卡人物编号与同名档案不符，不能借返场绑定');
            line(row.姓名, '姓名', 24);
            line(row.身份, '身份', 48);
            // 原著路线会预建离场契约者，且不向 MVU 提供其编号。仅忽略明确重复离场的整张新卡，
            // 不将其加入返场队列、同伴主人名单或可写档案，跨站成长仍由原著路线处理。
            const original = live[previous];
            if (left && original?.isCanonLocked && original.onScene === false && previous === original.id &&
                activeNpc(original) && !isPetLike(original) && !isLockedKey(lkNpcField(previous, 'onScene')) &&
                original.npcTag === '契约者' && row.类别 === original.npcTag && row.姓名 === named(original) &&
                !looksDead(String(row.状态 ?? ''))) {
              repairs?.push(row.姓名 + ' · 原著档案已离场，忽略重复建档，保留原档');
              return;
            }
            returnById(previous, left);
            return;
          }
        }
        check(!uid || !bindings.has(uid), '原卡人物编号已绑定或在本轮重复使用');
        const prefix = pet ? 'G' : 'C';
        let i = 1;
        while (used.has(prefix + i) || useLocks.getState().locksWithPrefix('npc:' + prefix + i + ':').length) i++;
        const id = prefix + i;
        if (uid) bindings.set(uid, id);
        used.add(id);
        touched.push(id);
        const build = (candidate: Data) => newcomer(candidate, pet, id, names, owners, narrative, profilesOnly, left, uid, targetWorld, staged);
        const write = profilesOnly ? build(card) : planCastTables(card, addRows, true,
          (input, note) => build(normalizeNpcLoadout(initialProfile(input, pet, note, targetWorld), uid, note)), label, repairs, skipped);
        names.add(keyOf(String(name)));
        writes.push(() => checkNewcomer(label, write));
      });
    }
  }
  if (!writes.length && skipped && skipped.length > start) {
    throw new MvuValidationError('MVU 人物更新失败：' + skipped.splice(start).join('。'));
  }
  return () => {
    if (!writes.length) return;
    check(useLocks.getState().locks === locks, '人物锁定设置已变化');
    check(useNpc.getState().npcs === live && usePlayer.getState().profile.name === player &&
      touched.every(id => (!live[id] || availableMvuNpc(live[id])) && useCharacters.getState().characters[id] === characters[id]),
      '人物档案在写入前发生变化');
    for (const apply of writes) apply();

  };
}
