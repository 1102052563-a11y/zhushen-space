import { castRules, npcDetailRule, tierRule } from './cast';
import { fullNpcTier, npcTier } from './npcTier';
import { partyRule, presenceRule } from './castScene';
import { entries, object, type Row } from './contextRows';
import { loadoutTarget } from './loadoutMinimum';

// 延迟构造内置段，不在模块加载时访问其他模块。显式传入两种装备开关，不读取实时设置。
let originals: Set<string> | undefined;
export function npcGuide(part: string, detailed: boolean, tiered = false, quiet = false): string {
  if (detailed && !tiered) return part;
  originals ??= new Set([true, false].flatMap(wear => castRules(wear).split(/\n(?=  [^\s:]+:)/u)));
  const normalized = part.replaceAll('\r\n', '\n');
  if (!originals.has(normalized)) return part;
  const lines = normalized.split('\n');
  const section = (...rules: string[]) => [...lines.slice(0, 3), ...rules.map(rule => '      - ' + rule)].join('\n');
  if (lines[0] === '  宠物:') {
    if (detailed) return part;
    return section(
      '未在场只列基本资料，实际召唤仅 replace /宠物/G1/在场 写 true，收回写 false。沿用原编号、主人、种类和类别，不重复建档。仅改在场宠物实际变化的档案、状态、HP、EP 和子表，受伤不改基础属性，投喂不重复扣账。',
      '确认归属的有名新宠物或召唤物才 insert /宠物/-，同一对象必填姓名、种类、主人（B1 或本轮在场人物编号），按实填类别、外观、性格、阶位、状态、关系、限时和实际持有的技能、天赋、物品，不套用 NPC 数量要求。',
    );
  }
  const wear = lines.find(line => /^      - (?:允许 NPC 和宠物穿戴|已关闭 NPC 自动装备)/.test(line));
  if (lines[0] !== '  NPC:' || !wear) return part;
  if (detailed) return castRules(wear.includes('允许 NPC'), true).split(/\n(?=  [^\s:]+:)/u)[0];
  return section(
    '核对姓名和原编号，只改本人知情且实际变化的字段，如 replace /NPC/C1/好感度。关系文字、好感、四轴独立判断，初印象缺省由本地声誉计算。锁定项、下划线字段、已有姓名、身份、主人、类别和上限只读。好感度 -100 至 100，HP、EP 为 0 至上限的整数。关系用 B1:关系;C2:关系，保留未变部分。',
    presenceRule + partyRule + '确认死亡才写状态为已死亡，濒死和失联不算。',
    '互动时补已明确的档案，外观按动作|穿着|位置|身段|样貌，区别常驻外貌。核对位置、动机、目标、关系、状态与战斗中。契约者编号只补一次。信任、尊重、情欲、沉沦为 0 至 100，通常每轮至多变动 8 点，沉沦 5 点。临时加成不改基础属性。',
    '本人名下物品、技能、限时状态按编号，天赋、称号按名称。逐条 insert /NPC/C1/物品/- 等，禁止整表覆盖、同名重发和补发 _已初始化空栏。穿脱改槽位，用尽数量归零。明确失去才将技能遗忘、天赋或称号移除、状态解除设为 true。每人每轮至多一条不重复的重要经历，填描述，记忆填内容。',
    wear.slice('      - '.length),
    npcDetailRule,
    quiet && tiered ? '初次在场逐人 insert /NPC/中文姓名。必填姓名（与路径一致，限24字）和身份，随从填主人。默认在场，已离开写在场 false。无名、转述和远程人物不建档。' + tierRule :
    '意外初次到场的具名人物也须每人一条 insert /NPC/中文姓名，value 必填同名的姓名（限24字）、身份。' +
      (tiered ? tierRule : '按实补类别、职业、性格、背景、外貌、目标和阶位（一阶·Lv.2|身份），') +
      '随从填主人。默认在场，本轮已离开填在场 false。无名、转述和远程人物不建档。',
    quiet && tiered ? '物品、技能、天赋数组同放本人 value。仅核心和主要人物要求' + loadoutTarget + '，各不重复。装备只计武器、防具、饰品、法宝。各写名称、品级、适用类型，按技能组量化效果和装备数值，技能填等级。初始持有不算主角所得，转交和收支只结算一次。' :
    '新 NPC 的物品、技能、天赋数组放在同一 value 内，' + (tiered ? '仅核心和主要人物要求' : '') + loadoutTarget + '，各不重复。装备只算武器、防具、饰品、法宝。条目写名称、品级、量化效果和适用类型。装备填攻防、耐久、评分，技能填等级，主动填消耗、冷却、目标，攻击技填伤害。初始持有不算主角所得，转交和收支只结算一次。',
  );
}

// 在场和离场名单都来自行动前快照。仅将名字用作文本匹配，不将用户内容编译成正则。
function maskKnown(data: Row, text: string) {
  const names = new Set<string>();
  function add(name: unknown) {
    if (typeof name === 'string' && name.trim()) names.add(name.trim());
  }
  add(object(data.主角).姓名);
  for (const [id, name] of Object.entries(object(data._离场NPC))) { add(id); add(name); }
  for (const group of [data.在场NPC, data.NPC, data.宠物]) for (const [id, row] of entries(group)) {
    add(id);
    add(row.姓名);
    for (const key of ['化名', '昵称', '别名']) {
      const alias = object(row.附加信息)[key];
      if (typeof alias === 'string') alias.split(/[,，、;；|/]/).forEach(add);
    }
  }
  text = text.replace(/\b[CG]\d+\b/g, id => names.has(id) ? '¤' : id);
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (!/^[CG]\d+$/.test(name)) text = text.replaceAll(name, '¤');
  }
  return text;
}

const remote = /回忆|想起|听说|提及|提到|据说|传闻|梦见|远程|通讯|视频|电话|来信|如果|假如|并未|没(?:有)?(?:遇|见|出现|来|人|招募|收服)|不(?:会|再|要|打算)(?:遇|见|招募|召唤|收服)/;
const dossier = /补档|建档|(?:补齐|补全|补写|完善|补充|补录|建立|新建).{0,15}(?:档案|资料|人物卡|角色卡|人设)|(?:详细询问|了解|深挖|追问).{0,12}(?:来历|身世|背景|过往)/i;
const first = /初次(?:见面|登场|现身|相遇|遇见)|首次(?:登场|出场|现身|遇见|见到)|(?:新(?!人(?:[一二三四五六七八九十两半\d]+小时)?(?:适应|试炼|保护|引导|礼包|福利))(?:来的|的)?|陌生的?|不认识的|没见过的)\s*(?:NPC|角色|人物|面孔|队友|伙伴|同伴|随从|来客|访客|人|客人|朋友|宠物|召唤物|灵兽|男|女|少年|少女|旅人|守卫|商人)|招募|结识|邂逅|收服|收养|驯服|认主|签订.{0,6}(?:主仆|宠物|召唤|随从|灵兽)契约/i;
const introduced = /(?:自报(?:家门|姓名)|自我介绍|自称|(?:守卫|男子|女子|少年|少女|来人|宠物|随从|同伴|伙伴|召唤物).{0,5}(?:名叫|名为)|名字叫|我叫(?!起|醒|住|了|停|出)|(?:^|[“「『【：:])在下(?!坡|游(?:的|河|码头)|[雪雨](?:天|时|后)|午|层|水道|方|一(?:刻|秒|步|个|条|层))是?)\s*[“「『【：:]?\s*[\p{Script=Han}·]{2,12}/u;
const stranger = /(?:一|另[一]?|有|来了)[个名位].{0,12}(?:人|男子|女子|男孩|女孩|老者|少年|少女|姑娘|商贩|商人|访客|猎人|卫兵|守卫|士兵|刺客|旅者|冒险者|契约者|向导)|(?:有人|来人|陌生人).{0,5}(?:拦住|敲门|挡住|现身|走来|搭话|叫住)/;
const arrival = /^(?:(?:忽然|突然|这时|此时|只见|紧接着|门外|身后|门口)\s*)?(?![你我他她它咱]|众人|大家|一行人)[\p{Script=Han}·]{2,8}(?:推门而入|破门而入|走上前来|走近了?(?:$|[你我])|走了过来|走进(?:大厅|房间|酒馆)|挡住了?[你我]|拦住了?[你我]|叫住了?[你我]|向[你我]走来|现身|登场)/u;
const identify = /(?:问|打听|询问|探听|请教).{0,10}(?:姓名|名字|叫什么|名讳|如何称呼|怎么称呼|是谁(?!经手|签收|登记|盖章|送来|写的|留下))|(?:请|让).{0,8}自我介绍/;
const pet = /(?:召唤|契约|获得|领养|孵化|缔约|捕获|收为).{0,6}(?:一只|一头|一匹|一名|宠物|战宠|召唤物|灵宠|魔宠|契约兽|灵兽)|(?:成为|成了|收为).{0,6}(?:宠物|随从|召唤物|伙伴)/;

// 提及既有人物不会触发首建，但他带来的另一名现场角色仍可能需要详例。
const brought = /¤.{0,8}(?:带来|带着|领来|领着|引来|请来|叫来|带进|领进)了?([^¤]+)$/;
function newFace(clause: string) {
  if (first.test(clause) || introduced.test(clause)) return true;
  if (!clause.includes('¤')) return stranger.test(clause);
  const guest = brought.exec(clause)?.[1];
  return !!guest && stranger.test(guest);
}

/** 明确是日常角色时，沿用简短建档说明。补档、战斗和招募场景仍走完整模板。 */
export function simpleIntroduction(input: string, story: string) {
  const text = input + '\n' + story;
  return !dossier.test(text) && !/随从|队友|羁绊|好友|关键|主线|任务|招募|加入|补齐|补录|宠物|召唤物|契约/.test(text) &&
    !fullNpcTier(npcTier({ 身份: text }));
}

/** 只选择首建说明的详略。意外登场仍可按常驻规则建档，场景匹配不增加写权限。 */
export function needsNpcGuide(data: Row, input: string, story: string, recent: string): boolean {
  const current = maskKnown(data, input + '\n' + story);
  for (const sentence of current.split(/[。！？；\n]/u)) {
    if (dossier.test(sentence) && !/(?:主角|自己|个人|我的|装备|物品|世界)(?:的)?(?:档案|资料|补档)/.test(sentence)) return true;
    if (/(?:NPC|随从|宠物|¤)/i.test(sentence) && /(?:补齐|补录|补全).{0,10}(?:天赋|装备|技能)/.test(sentence)) return true;
    // 从回忆转回现场只识别显式转折，传闻、假设、远程联络仍按整句排除。
    const present = /回忆|想起/.test(sentence) && !remote.test(sentence.replace(/回忆|想起/g, ''))
      ? sentence.split(/[，,]\s*(?=回过神来|回到眼前|就在这时|这时|此时|忽然|突然)/u).at(-1)! : sentence;
    if (remote.test(present)) continue;
    for (const part of present.split(/[，,]/)) {
      const clause = part.trim();
      if (newFace(clause)) return true;
      if (clause.includes('¤')) continue;
      if (arrival.test(clause) || identify.test(clause) || pet.test(clause)) return true;
    }
  }
  // 只有指向上轮来客的续写才查最近一小段，避免历史出场提示在休息、交易等回合反复命中。
  if (!recent || !/(?:继续|接着|追问|问问|询问|请|让|打量|走近|招呼|搭话).{0,6}(?:他|她|对方|那人|来人|来客|这人|那位|那只)/.test(input)) return false;
  return maskKnown(data, recent.slice(-320)).split(/[。！？；\n]/u).some(line =>
    !remote.test(line) && line.split(/[，,]/u).some(part => newFace(part.trim())));
}
