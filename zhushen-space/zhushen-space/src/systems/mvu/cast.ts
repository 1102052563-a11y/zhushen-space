import { npcItemRule } from './npcItemTypes';
import { loadoutLengthRule, profileLengthRule } from './detailLength';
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
import { isHomeWorld } from '../playerVitals';
import { reputeSeenBy } from '../reputation';
import { sameWorld } from '../worldScope';
import { MvuValidationError } from './validation';
import { isCardUid, normalizeNpcCard } from './castCard';
import { normalizeNpcLoadout, planCastTables } from './castLoadout';
import { check, record, fields, line, numeric, plain, keyOf, equal, differences, dimensions, type Data, type Write } from './castFields';
import { profileFields, profilePatch, profileView } from './castProfile';
import { addRows, castRows, editableRows, planCastRows } from './castRows';
import { castIdentities, castName as named, castNames, sceneFacts } from './castScene';
export { castSceneEvidence } from './castScene';

const roster = ['在场NPC', '宠物'] as const;
const roots = [...roster, '新增NPC', '新增宠物'];
const indexedRoots = [...roots, '_离场NPC', '返场NPC'];
// 单独补档只允许空白文本。普通结算仍使用完整的可写字段与原有校验。
export const npcProfileFillFields: readonly string[] = [
  '性别', '形态', '性格', '对主角称呼', '背景', '外观', '常驻外貌', '当前动机', '短期目标',
  '长期目标', '外貌详情', '头衔', '职业', '年龄', '自述', '范例台词', '原则底线',
];
const writable = new Map([
  ...profileFields, ...editableRows,
  ['在场', 'onScene'], ['好感度', 'favor'], ['关系', 'relations'], ['状态', 'status'], ['HP', 'hp'], ['EP', 'mp'],
]);
function castRules() {
  const wear = useSettings.getState().allowAutoEquipNpc;
  return [
  '  NPC:',
  '    type: object',
  '    check:',
  '      - 按姓名与原编号逐一对照本轮言行。互动者先补首次明确的档案，再核对动作、位置、称呼、动机、目标、关系与重要经历。仅写有依据的差异，未互动且无新事实者保持原样。仅补已展露却漏记的能力和物品，_已初始化空栏不补发，禁止按职业反复发放家当。已有技能、天赋、随身物品和已穿戴装备先核对名称及编号，已有同名只改变化字段。',
  '      - 已有角色沿用表中原编号逐字段更新，例如 replace /NPC/C1/好感度，value 填变化后的整数。可改实际变化的档案、在场、好感度、关系、状态、HP、EP 与子表。姓名、身份、主人、类别、上限和原卡编号只读。好感度为 -100 至 100 的整数，HP、EP 为 0 到各自上限的整数。',
  '      - 在场用布尔值。正文明确本人离场才改为 false，未提到不等于离场。离场者本人正式重返才改为 true。回忆、传闻、预告、通信均不算到场。确认死亡须正文点名且同时写状态为已死亡、HP 为 0，系统保留档案并使其离场。濒死、失联、假死均不算死亡。',
  '      - 队友不可直接离场。仅明确退出临时队伍时把退出队伍改为 true，退队不等于离场。若正文写明某队友退出队伍并走出大厅，则对该原编号同时 replace 退出队伍为 true 和在场为 false。',
  '      - 关系用 B1:关系;C2:关系 格式，保留未变化关系。状态限 120 字符，关系限 240 字符。只用单行文本，禁止指令。',
  '      - 逐字段修改已有角色的性格、对主角称呼、背景、内心想法、外观（动作|穿着|位置|身段|样貌）、常驻外貌、当前动机、短期目标、长期目标、外貌详情、头衔、职业、年龄、评价、战斗中等。形态限人形、兽形、非人形。身份、姓名保持不变。性别、职业、性格、外貌详情已有值仅在明确变化时更新。',
  '      - 创角随行者已在表内，沿用原编号和归属，按创建时的职业、强度和本轮共同经历补空项。已有背景者先补第一人称自述、范例台词和原则底线，后续互动再用新增小传记来历与性格成因，不改已有值。契约者编号只可首次补全，新增心声只记录当下独白。附加信息按键保存位置、所属势力、种族、化名等单行文本。退出队伍仅在正文写明退队时设为 true。',
  '      - 信任、尊重、情欲、沉沦为 0 到 100 整数，每轮普通变化至多 8 点，沉沦至多 5 点且无救赎不回退。阶位形如 一阶·Lv.2|守卫，生物强度形如 T1·普通，遵从原有晋阶证据和世界上限。基础属性下只改力量、敏捷、体质、智力、魅力，普通成长每轮每项至多 2 点或原值的 5%，幸运只改幸运增量，属性锁定时禁止修改。宠物成长须有明确主人投入或进化依据。',
  '      - 人物下的背包和技能按编号、天赋和称号按名称更新。已有物品只通过槽位穿脱，已装备和已锁定只读。未装备数量归零代表移除。新增物品写名称、类型、品级、效果，可选数量和槽位等背包详情。' + npcItemRule + '同步执行主角的装备、技能和天赋量化要求，已有内部参数只读。新增天赋写名称、品级（D 至 SSS 或负面）、类型、等级、效果与适用的属性加成，可附来源、描述、备注。新增称号写名称、品级，可选获得时间、来源、效果、额外效果、描述、已佩戴，每人最多佩戴一个。确实永久失去技能、天赋或称号时，正文原句必须同时指明人物与条目名称，技能填遗忘为 true，天赋或称号填移除为 true。',
  '      - 限时状态按编号更新，只在解除时把解除设为 true。新增限时状态必填名称、时长（如 3回合），可选类型、表情、倾向（buff、debuff 或 neutral）、效果、描述、来源、标签数组、属性加成（以六维中文名为键的整数对象）。新增经历必填描述，新增记忆必填内容，均可选时间、地点。所有新增行用 insert 追加到所属人物下同名新增数组的 /- 路径。',
  '      - ' + (wear
    ? '允许 NPC 和宠物穿戴符合自身物品类型的装备。按主角规则使用槽位编号，不得顶替已锁定的装备。'
    : '已关闭 NPC 自动装备，人物和宠物的新装备只入储存空间，槽位留空。'),
  '      - 逐一核对真正到场的具名人物。提及、远程联络和无名路人不建档。每位初次登场者用姓名作路径末段，例如 insert /NPC/林川，value 为单个人物对象，必填姓名、身份，姓名与路径一致。仅用中文姓名，限 24 字符，不能用编号或已有名字。每轮最多 6 人。',
  '      - 新人物默认在场，省略在场字段。只有本人本轮首次出场后又明确离开，才在新人物 value 最外层填写布尔值「在场」为 false，完整保留其档案与子表。禁止填写编号、退出队伍、离场、已死亡、私密或下划线字段，不得复制已有档案的管理字段。',
  '      - ' + profileLengthRule,
  '      - ' + loadoutLengthRule,
  '      - 每位具名剧情人物首次建档都要初始化完整面板。先核对正文和世界设定，再按其身份、阶位与已展露的能力设计合理初始配置。不要只填姓名身份或把技能装备塞进背景。新人物初始持有不等于主角获得、交易或掉落。禁止从主角复制装备、虚增战利品或写未来剧情。',
  '      - 同一对象填写类别（土著、契约者、随从，随从另填主人）、职业、性别、年龄、阶位、单位类型、生物强度、形态、状态、常驻外貌、外观、性格、背景、对主角称呼、当前动机、短期目标、长期目标、好感度与关系。附加信息内写位置、种族与所属势力。依据具体言行写动机与立场，未知项省略。位置和穿着不能写成永久外貌。',
  '      - 初始阶位写阶位·Lv.等级|身份，等级与世界上限吻合。生物强度按战力定位，例如 T1·普通、T2·精英。基础属性如填写须含力量、敏捷、体质、智力、魅力五个整数。缺省由前端计算，勿写幸运和血蓝上限，满状态不写 HP 和 EP。已有伤病写状态，限时效果写新增限时状态。',
  '      - 同一对象内逐项填写新增技能、新增天赋、新增物品数组。每名新 NPC 至少 3 件不同装备、3 项不同技能、2 项不同天赋。武器、防具、饰品与法宝逐件记录，材料和药剂不计入装备。普通人优先职业技能、日用穿戴和生活特长，称号与限时状态有依据时才写。',
  '      - 技能逐条写名称、类型、等级（Lv.1 等）、品级（普通、精良、稀有、史诗、传说、奥义、极境）、效果。主动必填消耗、冷却、目标，攻击技必填伤害。装备与随身物品统一写在这个人的新增物品，逐件写名称、类型、品级、效果，装备必填攻防、耐久和评分。数量用正整数，上述数值详情写单行字符串。' +
    (wear ? '穿戴的装备加槽位，按现有主副武器、防具、饰品槽位分配，不得占同一槽。' : '新装备不填槽位。'),
  '      - 每个新人物只占一条操作，全部子表放入该人物的 value。按末尾示例逐行核对必填项，物品用颜色或装备品级，技能用技能品级，天赋用字母品级。无法确定槽位时省略槽位。',
  '  _离场NPC:',
  '    type: object',
  '    check:',
  '      - 只读的场外人物编号与姓名，供核对身份。不得据此安排登场、泄露信息或补写场外经历。',
  '  返场NPC:',
  '    type: array',
  '    check:',
  '      - 本轮正文明确写出 _离场NPC 中某人本人重返现场时，向 /返场NPC/- insert 原编号字符串，例如 "C8"。每人一次，沿用原档，不再新增。已在 NPC 表中者直接修改其在场字段。',
  '  宠物:',
  '    type: object',
  '    check:',
  '      - 按原编号核对出场宠物与召唤物的行动、外观、状态、伤势、体力和消耗，沿用主人、身份、种类与类别。受伤不改基础属性，投喂不重复扣主人背包。只在明确进化或主人投入时更新成长值，不能把别的宠物的收获记给它。',
  '  新增宠物:',
  '    type: array',
  '    check:',
  '      - 只向 /新增宠物/- 插入确立归属的有名宠物，最多 4 只。必填姓名、种类、主人，可选类别（宠物或召唤物）及新人物的可选字段。主人必为 B1 或本轮已知在场人物编号，不能认领旧宠物。',
  '      - 第一次建档在同一对象写形态、阶位、生物强度、年龄、外观、常驻外貌、性格、背景、当前动机、状态和关系。物种特征、与主人的相处方式和召唤来源分别写清。新增技能、新增天赋、新增物品按实际能力与携带情况逐条填写，限时召唤写明持续时间，不凭空授予装备。',
  ].join('\n');
}

export const availableMvuNpc = (n: NpcRecord) => /^[CG]\d{1,12}$/.test(n.id) && hasRealNpcName(n) && !!named(n) &&
  !n.archived && n.frozenAt == null && !n.isDead && !looksDead(n.status) && !n.isCanonLocked &&
  (n.npcTag !== '土著' || !n.worldName || sameWorld(n.worldName, useMisc.getState().worldName)) &&
  !useTeam.getState().dispatchActive?.memberIds.includes(n.id);

// 归档、离场等不可见角色仍占用编号。旧存档若有重复绑定，任何一方都不得通过该编号寻址。
function cardOwners(npcs: Record<string, NpcRecord>) {
  const ids = new Map<string, string | null>();
  for (const [id, n] of Object.entries(npcs)) {
    if (isCardUid(n.mvuUid)) ids.set(n.mvuUid, ids.has(n.mvuUid) ? null : id);
  }
  return ids;
}

function view(n: NpcRecord, bindings: ReadonlyMap<string, string | null>): Data {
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
    _锁定: [...profile._锁定, ...Array.from(editableRows).filter(([, field]) => isLockedKey(lkNpcField(n.id, field))).map(([label]) => label)],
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
  function group(pets: boolean) {
    const list = all.filter(n => isPetLike(n) === pets);
    const selected = [...list.filter(mentioned), ...list.filter(n => n.onScene && !mentioned(n))];
    return Object.fromEntries(selected.map(n => [n.id, view(n, bindings)]));
  }
  const present = group(false);
  const outside = Object.fromEntries(all.filter(n => !n.onScene && !present[n.id] && !isPetLike(n) &&
    !isLockedKey(lkNpcField(n.id, 'onScene'))).map(n => [n.id, plain(named(n))]));
  // 只为本来就能返场且有唯一绑定的人物保留旧卡标识。模型仍用 _离场NPC 中的本机编号。
  const outsideIds = Object.fromEntries([...bindings].filter(([, id]) => id && Object.hasOwn(outside, id)));
  const index = Object.keys(outsideIds).length ? { _离场原卡编号: outsideIds } : {};
  return { data: { 在场NPC: present, 宠物: group(true), _离场NPC: outside, ...index, 返场NPC: [], 新增NPC: [], 新增宠物: [] }, rules: castRules() };
}

function columns(row: Data) {
  const cols: Record<string, string | number> = {};
  if (Object.hasOwn(row, '好感度')) cols['15'] = numeric(row.好感度, '好感度', -100, 100);
  if (Object.hasOwn(row, '关系')) cols['13'] = line(row.关系, '关系', 240, true);
  if (Object.hasOwn(row, '状态')) cols['4'] = line(row.状态, '状态', 120);
  return cols;
}

function existing(n: NpcRecord, before: Data, after: Data, narrative: string, profilesOnly: boolean,
  identities: ReadonlyMap<string, string | null>) {
  const id = n.id;
  const diff = differences(before, after);
  for (const key of Object.keys(diff)) {
    const field = writable.get(key);
    check(field, id + ' 的' + key + '只读');
    check(!isLockedKey(lkNpcField(id, field)), id + ' 的' + key + '已锁定');
    if (profilesOnly) {
      check(n.onScene && !isPetLike(n) && npcProfileFillFields.includes(key), '仅可补全在场 NPC 的档案');
      check(!plain(before[key]).trim(), id + ' 的' + key + '已有内容');
      line(diff[key], key, 2048);
    }
  }
  if (!Object.keys(diff).length) return;
  check(typeof after.在场 === 'boolean', id + ' 的在场必须是布尔值');
  check(n.onScene || after.在场, id + ' 离场期间不更新');
  const dead = looksDead(String(diff.状态 ?? ''));
  const present = after.在场 && !dead;
  if (dead || diff.退出队伍 || n.onScene !== present) {
    const names = castNames(n).filter(name => identities.get(keyOf(name)) === id);
    const facts = sceneFacts(names, narrative, n.gender);
    if (diff.退出队伍) check(facts.leftParty, id + ' 须明确本人退出队伍');
    if (dead) {
      check(n.onScene && facts.kind === 'death', id + ' 缺少本人当场死亡的正文依据');
      check(!isLockedKey(lkNpcField(id, 'onScene')) && !(n.partyMember && isLockedKey(lkNpcField(id, 'partyMember'))),
        id + ' 的场景或队伍已锁定');
    } else if (n.onScene !== present) {
      check(!n.partyMember || present || diff.退出队伍 === true, id + ' 是队友，不能直接离场');
      // 早期独立调用 planCast 不传正文。实际回合必须逐位核对，不能用他人的动作或传闻改变场景。
      if (narrative) check(facts.kind === (present ? 'arrival' : 'departure'),
        id + (present ? ' 缺少本人明确返场依据' : ' 缺少本人明确离场依据'));
    }
  }
  const extra = profilePatch(n, diff, diff.退出队伍 ? narrative.replace(/(退出|离开|脱离)了队伍/g, '$1队伍') : narrative);
  if (profilesOnly) return () => useNpc.getState().upsertNpc(id, extra);
  const children: Write[] = [];
  planCastRows({ ...n, ...extra }, before, diff, children, narrative);
  const cols = columns(diff);
  if (dead) {
    check(!isLockedKey(lkNpcField(id, 'isDead')), id + ' 的生死已锁定');
    check(after.HP === 0, id + ' 确认死亡需同时将 HP 置零');
  }
  const vitals: Partial<NpcRecord> = {};
  if ('HP' in diff) {
    vitals.maxHp = before._HP上限 as number;
    check(n.maxHp === vitals.maxHp || !isLockedKey(lkNpcField(id, 'maxHp')), id + ' 的 HP 上限已锁定');
    vitals.hp = numeric(diff.HP, id + ' HP', 0, vitals.maxHp);
  }
  if ('EP' in diff) {
    vitals.maxMp = before._EP上限 as number;
    check(n.maxMp === vitals.maxMp || !isLockedKey(lkNpcField(id, 'maxMp')), id + ' 的 EP 上限已锁定');
    vitals.mp = numeric(diff.EP, id + ' EP', 0, vitals.maxMp);
  }
  return () => {
    const api = useNpc.getState();
    if (Object.keys(cols).length) api.applyColumns(id, cols);
    if (Object.keys(extra).length) api.upsertNpc(id, extra);
    if (diff.退出队伍 || (dead && n.partyMember)) api.leaveParty(id);
    for (const write of children) write();
    if (children.length || extra.attrs || extra.realm || extra.luckDelta !== undefined) {
      ensureNpcLuck(target => target === id);
      ensureNpcVitalsCap(target => target === id, true);
      const limits = npcPanelLimits(useNpc.getState().npcs[id]);
      if (vitals.hp !== undefined) {
        vitals.maxHp = limits.maxHp;
        vitals.hp = Math.min(vitals.hp, limits.maxHp);
      }
      if (vitals.mp !== undefined) {
        vitals.maxMp = limits.maxMp;
        vitals.mp = Math.min(vitals.mp, limits.maxMp);
      }
    }
    const turn = useMisc.getState().turnCount;
    // setScene 只在入场时记回合。主动离场也要记，避免本回合又被离场自治接管。
    if (!present) vitals.lastSeenTurn = turn;
    if (Object.keys(vitals).length) api.upsertNpc(id, vitals);
    api.setScene(id, present, turn);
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
    return run();
  } catch (error) {
    if (!(error instanceof MvuValidationError)) throw error;
    throw new MvuValidationError('MVU 人物更新失败：' + label + '，' +
      error.message.replace(/^MVU [^：]{1,20}更新失败：/, ''));
  }
}

// 新宠物和 NPC 可共用卡片文本、血蓝比例和子表的校验。种类、主人须由调用方显式提供。
function initialProfile(value: unknown, pet: boolean, narrative: string): Data {
  const row = record(value, pet ? '新增宠物' : '新增NPC');
  if (!pet) {
    if (!Object.hasOwn(row, '在场')) return normalizeNpcCard(row);
    const { 在场, ...card } = row;
    check(typeof 在场 === 'boolean' && !!narrative.trim(), '新增NPC的在场须为布尔值，并有本轮正文依据');
    check(在场 || !Object.hasOwn(card, '是否已离场'), '新人物在场与原卡离场标记冲突');
    return normalizeNpcCard(card);
  }
  check(!('UID' in row), '宠物不能指定原卡人物编号 UID');
  check(!('身份' in row), '新增宠物应填种类，不填身份');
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
    check(!pet, '补档不能新增宠物');
    for (const key of Object.keys(row)) {
      if (needed.includes(key)) continue;
      check(key !== '职业' && npcProfileFillFields.includes(key), '新增档案不能填写' + key);
      line(row[key], key, 2048);
    }
  }
  const name = line(row.姓名, '姓名', 24);
  // 与档案看门狗保持一致，拒绝编号、罗马音别名和无名壳，防止被自动并入别人的档案。
  check(/[\u4e00-\u9fff]/.test(name) && /^[\p{Script=Han}·•]+$/u.test(name) &&
    !/^(主角|玩家|自己|未知|无名|佚名|路人|某人|宠物|召唤物|未命名)$/.test(name), '请填写真实中文姓名');
  check(!names.has(keyOf(name)), '姓名重复，已有角色请使用原编号');
  if (!pet && narrative && !profilesOnly) {
    const facts = sceneFacts([name], narrative, row.性别);
    check(facts.local, '新人物缺少本人在场的正文依据，不能根据回忆或通信建档');
    check(!left || facts.kind === 'departure', name + ' 的在场为 false，但正文缺少本人本轮明确离场依据');
  }
  const job = line(pet ? row.种类 : row.身份, pet ? '种类' : '身份', 48);
  check(!job.includes('|'), '身份或种类中不能夹带档案列');
  const world = targetWorld ?? useMisc.getState().worldName.trim();
  const npcTag = Object.hasOwn(row, '类别') ? row.类别 : pet ? '宠物' : isHomeWorld(world) ? '契约者' : '土著';
  check(typeof npcTag === 'string' && (pet ? ['宠物', '召唤物'] : ['契约者', '土著', '随从']).includes(npcTag), '类别格式不正确');
  const companion = pet || npcTag === '随从';
  const owner = companion ? line(row.主人, '主人', 16) : undefined;
  check(companion ? owner && owners.has(owner) : !('主人' in row), '必须明确指向主角或在场人物，不能冒领或转移宠物');
  const cols = columns(row);
  check(!looksDead(String(cols['4'] ?? '')), '不为已经死亡的角色新建档案');
  if (pet && '职业' in row) check(row.职业 === job, '宠物职业不能覆盖种类');
  const patch: Partial<NpcRecord> = {
    name, profession: job, npcTag, ...(owner ? { ownerId: owner } : {}),
    ...(mvuUid ? { mvuUid } : {}),
    ...(!profilesOnly ? { realm: '一阶·Lv.1|' + (pet ? npcTag : job) } : {}),
    ...(pet ? { unitType: '凶兽魔兽' } : npcTag === '土著' ? { worldName: world } : {}),
  };
  const n = { ...defaultNpcRecord(id), ...patch };
  const extra = profilePatch(n, row, narrative, true);
  // 批量补档需要在写入前按实际分配的编号校验新人物装备和能力。
  if (profilesOnly) staged?.push({ ...n, ...extra });
  if (profilesOnly) return () => {
    useNpc.getState().upsertNpc(id, { ...patch, ...extra });
    check(useNpc.getState().npcs[id]?.name === name, '新档案未能写入');
  };
  const children: Write[] = [];
  planCastRows({ ...n, ...extra }, {}, row, children, narrative);
  const hp = 'HP' in row ? numeric(row.HP, 'HP', 0, Number.MAX_SAFE_INTEGER) : undefined;
  const mp = 'EP' in row ? numeric(row.EP, 'EP', 0, Number.MAX_SAFE_INTEGER) : undefined;
  return () => {
    const api = useNpc.getState();
    api.upsertNpc(id, { ...patch, ...firstImpression(npcTag, job), ...extra, onScene: !left, lastSeenTurn: useMisc.getState().turnCount });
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
    if (hp !== undefined || mp !== undefined || hpRatio !== undefined || epRatio !== undefined) {
      const limits = npcPanelLimits(useNpc.getState().npcs[id]);
      const valueAt = (ratio: unknown, max: number) => {
        if (ratio === undefined) return;
        check(typeof ratio === 'number' && ratio >= 0 && ratio <= 1, '新人物资源比例越界');
        return ratio > 0 && max > 0 ? Math.max(1, Math.round(max * ratio)) : 0;
      };
      const life = hp ?? valueAt(hpRatio, limits.maxHp), energy = mp ?? valueAt(epRatio, limits.maxMp);
      check((life ?? 0) <= limits.maxHp && (energy ?? 0) <= limits.maxMp, '新人物血量或能量越界');
      api.upsertNpc(id, { ...(life !== undefined ? { hp: life } : {}), ...(energy !== undefined ? { mp: energy } : {}) });
    }
  };
}

// 只生成已校验的列和数值，绝不将模型文本拼成角色控制指令。写入由外层正文事务统一提交。
export function planCast(before: Data, after: Data, narrative = '', profilesOnly = false, targetWorld?: string,
  staged?: NpcRecord[], repairs?: string[], skipped?: string[]): () => void {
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
  const returnById = (id: unknown) => {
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
    const labels = castNames(n).filter(name => identities.get(keyOf(name)) === id);
    check(sceneFacts(labels, narrative, n.gender).kind === 'arrival', id + ' 缺少本人明确返场依据');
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
      check(keys.every(k => equal(original[k], expected[k])), id + ' 的档案已改变');
      const row = fields(entries[id], keys, id);
      // 原条目变化可能是合成、转交或遗忘，不能因新条目损坏而单独执行扣除。
      const split = skipped && !profilesOnly && addRows.some(key => !equal(original[key], row[key])) &&
        ['背包', '技能', '天赋', '称号', '限时状态'].every(key => equal(original[key], row[key]));
      const apply = split
        ? planCastTables(differences(original, row), addRows, false,
          diff => existing(n, original, { ...original, ...diff }, narrative, false, identities),
          named(n) + '（' + id + '）', repairs, skipped)
        : existing(n, original, row, narrative, profilesOnly, identities);
      if (apply) { touched.push(id); writes.push(apply); }
      if (group === '在场NPC' && row.在场 && !looksDead(String(row.状态))) owners.add(id);
    }
  }

  for (const id of recalls) returnById(id);
  const names = new Set(identities.keys());
  const used = new Set([...Object.keys(live), ...Object.keys(useCharacters.getState().characters)]);
  for (const n of Object.values(live)) if (n.ownerId) used.add(n.ownerId);
  for (const root of ['新增NPC', '新增宠物']) {
    const pet = root === '新增宠物';
    const list = after[root];
    check(Array.isArray(before[root]) && !before[root].length && Array.isArray(list) && list.length <= (pet ? 4 : 6),
      root + '必须是限量新增列表');
    for (const [index, raw] of list.entries()) {
      const name = raw?.姓名 ?? raw?.名称;
      const who = typeof name === 'string' && /^[\p{Script=Han}·•]{1,24}$/u.test(name) ? '（' + name + '）' : '';
      const label = root + ' 第' + (index + 1) + (pet ? '只' : '人') + who;
      checkNewcomer(label, () => {
        const row = !profilesOnly ? initialProfile(raw, pet, narrative) : raw;
        const left = !pet && !profilesOnly && raw.在场 === false;
        const uid = !pet && !profilesOnly && isCardUid(raw.UID) ? raw.UID : undefined;
        if (!pet && !profilesOnly && typeof row.姓名 === 'string') {
          const previous = identities.get(keyOf(row.姓名));
          if (previous && !live[previous]?.onScene) {
            check(!uid || bindings.get(uid) === previous, '原卡人物编号与同名档案不符，不能借返场绑定');
            check(!left, '同名档案已离场，不能按新增人物返场并离场');
            line(row.姓名, '姓名', 24);
            line(row.身份, '身份', 48);
            returnById(previous);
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
        // 首次建档缺维时使用既有职业推导流程，不把缺失维度默填为 0，也不丢弃合法的其他子表。
        // 陌生键、伪造幸运及非法数值仍按原权限检查。已有档案绝不走该分支。
        let input = row;
        if (skipped && !profilesOnly && Object.hasOwn(row, '基础属性')) {
          const attrs = record(row.基础属性, '基础属性');
          const required = Object.values(dimensions).filter(d => d !== '幸运');
          const missing = required.filter(k => !Object.hasOwn(attrs, k));
          if (missing.length && Object.entries(attrs).every(([k, v]) =>
            required.some(key => key === k) && typeof v === 'number' && Number.isSafeInteger(v) && v >= 0)) {
            input = { ...row };
            delete input.基础属性;
            skipped.push(label + ' · 基础属性缺少' + missing.join('、') + '，本次按职业与阶位生成整组属性。');
          }
        }
        const write = profilesOnly ? build(row) : planCastTables(input, addRows, true,
          (input, note) => build(normalizeNpcLoadout(input, uid, note)), label, repairs, skipped);
        names.add(keyOf(String(row.姓名)));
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
