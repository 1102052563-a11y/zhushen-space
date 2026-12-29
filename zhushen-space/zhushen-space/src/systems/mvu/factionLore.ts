import { entries, object, type Row } from './contextRows';

export const factionLoreRule = '势力档案记录组织本身，不限于主角见闻。先辨作品、版本和时间点，以本档明确改写为先，查世界书、随附资料及可靠的原作设定。新档和旧档空栏主动补首领、核心成员、类型、规模、地盘、资源、资产、目标、背景。首领填该时期整个组织的负责人姓名，未出场也能填。勿把现场队长、接头人、创始人或最强成员当作现任首领。资料不明的字段省略，不混用版本或提前写入后续事件。资料中的姓名不触发人物建档、出场或相识，主角态度、关系变化和大事仍须有本轮依据。';

// 资料只供查证，不能作为新组织出场的证据。来源与校对时点见 MVU.md。
type Facts = Partial<Record<'首领' | '核心成员' | '类型' | '地盘' | '背景' | '资源' | '资产' | '目标', string>>;
type Reference = { id: string; label: string; match: RegExp; mention: RegExp; facts: Facts };
const resident = /生化危机|惡靈古堡|恶灵古堡|resident evil/i;
const naruto = /火影忍者|火影疾风传|naruto/i;
const jujutsu = /咒术回战|咒術廻戦|jujutsu kaisen/i;
const stars: Reference = {
  id: 'stars', label: 'S.T.A.R.S.', match: /^stars(?:小队|特警队|特种部队)?$/i,
  mention: /(?<![a-z])s[.·\s]*t[.·\s]*a[.·\s]*r[.·\s]*s(?![a-z])/i,
  facts: { 类型: '警察特种部队', 地盘: '浣熊市', 背景: '隶属浣熊市警察局，分为阿尔法与布拉沃两支小队。' },
};
const umbrella: Reference = {
  id: 'umbrella', label: '保护伞公司', match: /^(?:保护伞|安布雷拉|umbrella)(?:公司|集团|corporation|corp)?$/i,
  mention: /保护伞(?:公司|集团)|安布雷拉|(?<![a-z])umbrella(?![a-z])/i,
  facts: { 类型: '跨国制药企业', 背景: '经营制药业务，并秘密开展生物武器研究。' },
};
const akatsuki: Reference = {
  id: 'akatsuki', label: '晓组织', match: /^(?:晓|曉)(?:组织|組織)?$|^akatsuki$/i,
  mention: /(?<!知|拂|揭|通|破)[晓曉](?:组织|組織)|[「『“【][晓曉][」』”】]|(?:^|\n)[晓曉](?=\n|$)|\bakatsuki\b/i,
  facts: { 类型: '忍者组织', 背景: '由弥彦、长门和小南在雨之国创建。' },
};
function school(city: '东京' | '京都', prefix: string): Reference {
  const name = city + '(?:' + prefix + ')?(?:咒术)?(?:高等专门学校|高专)';
  return { id: city, label: city + '咒术高专', match: new RegExp('^' + name + '$'), mention: new RegExp(name),
    facts: { 类型: '咒术教育机构', 地盘: city, 目标: '培养咒术师，组织咒灵祓除任务。' } };
}
const tokyo = school('东京', '都立'), kyoto = school('京都', '府立');
function catalog(world: string): Reference[] {
  if (resident.test(world)) return [stars, umbrella];
  if (naruto.test(world)) return [akatsuki];
  if (jujutsu.test(world)) return [tokyo, kyoto];
  return [];
}
const normalized = (s: string) => s.normalize('NFKC').replace(/[.·\s「」“”]/g, '');
export function factionIdentity(world: string, name: string) {
  return catalog(world).find(entry => entry.match.test(normalized(name)))?.id;
}
export function mentionsFaction(world: string, name: string, scene: string) {
  return catalog(world).some(entry => entry.match.test(normalized(name)) && entry.mention.test(scene.normalize('NFKC')));
}

function factsAt(entry: Reference, context: string): Facts {
  const basic = entry.facts;
  if (entry === stars || entry === umbrella) {
    const game = /游戏版|游戏线|游戏原作|初代游戏|1998年/.test(context);
    const film = /真人电影|电影版|电影线|电影第一部/.test(context) || (/蜂巢/i.test(context) && /2002年|爱丽丝|蕾恩|薛德|红后/.test(context));
    if (film && !game && entry === umbrella && /蜂巢|电影第一部|2002年/.test(context))
      return { ...basic, 首领: '亚历山大·艾萨克斯', 资产: '蜂巢地下研究设施', 资源: '安保部队、红后人工智能系统' };
    if (game && !film && /洋馆|洋樓|洋楼|1998年7月/.test(context) && !/洋馆事件(?:结束|之后|后)|浣熊市毁灭/.test(context)) {
      if (entry === stars) return { ...basic, 首领: '阿尔伯特·威斯克', 核心成员: '克里斯·雷德菲尔德、吉尔·瓦伦蒂安', 目标: '调查阿克雷山区的异常事件' };
      return { ...basic, 首领: '奥斯维尔·E·斯宾塞', 资产: '阿克雷山区研究设施' };
    }
    return entry === stars && film ? {} : basic;
  }
  if (entry === akatsuki) {
    const early = /初创|创立初期|刚刚?成立|弥彦(?:仍|还)?(?:在世|健在)|弥彦时期/.test(context);
    const pain = /佩恩(?:尚未|还未|即将)?(?:入侵|袭击|进攻|攻打)木叶|自来也潜入雨隐|佩恩时期/.test(context);
    if (/弥彦(?:刚|已经?|之)?死|佩恩(?:入侵|袭击|进攻)木叶(?:后|之后)|长门(?:已死|死亡|死后)|第四次忍界大战/.test(context) || (early && pain)) return basic;
    if (early) return { ...basic, 首领: '弥彦', 核心成员: '长门、小南', 目标: '为雨之国争取和平' };
    if (pain) return { ...basic, 首领: '佩恩', 核心成员: '小南', 目标: '收集尾兽' };
    return basic;
  }
  if (/怀玉|玉折|涩谷事变(?:结束|后|之后)|死灭回游|2018年(?:11|12)月/.test(context)) return basic;
  if (/2018年(?:0?[1-9]|10)月|涩谷事变(?:尚未|前|之前)|京都姐妹校交流会|姐妹校交流会/.test(context))
    return entry === tokyo ? { ...basic, 首领: '夜蛾正道', 核心成员: '五条悟（教师）、家入硝子（校医）' }
      : { ...basic, 首领: '乐岩寺嘉伸', 核心成员: '庵歌姬（教师）' };
  return basic;
}

const alternate = /架空|平行世界|魔改|原创世界|非原作|同人改编|改写原作|另设首领|继任|接任|取代.{0,8}(?:首领|校长|队长)/;
export function factionFacts(world: string, scene: string, name: string): Facts {
  const ref = catalog(world).find(r => r.match.test(normalized(name)));
  const context = world + '\n' + scene;
  return ref && !alternate.test(context) ? factsAt(ref, context) : {};
}

export function factionLoreHint(world: string, scene: string): string {
  const scope = !world || world === '轮回乐园' ? scene : world;
  const rows: string[] = [];
  for (const ref of catalog(scope)) {
    if (!ref.mention.test(scene.normalize('NFKC'))) continue;
    const facts = factionFacts(scope, scene, ref.label);
    const details = Object.entries(facts).map(([key, value]) => key + '为' + value.replace(/。$/, ''));
    if (details.length) rows.push(ref.label + '（' + details.join('，') + '）');
  }
  return rows.length ? '本世界组织资料，仅供补全已确认的组织，沿用原名和编号，不据此触发剧情。' + rows.join('。') + '。' : '';
}

export function mvuFactionHint(data: Row, input: string, story: string) {
  const w = object(data.世界);
  const names = entries(data.势力).map(([, row]) => row.名称);
  const affiliations = entries(data.在场NPC).filter(([, n]) => n.在场 === true && n.类别 === '土著')
    .map(([, n]) => object(n.附加信息).所属势力);
  return factionLoreHint(String(w.名称 ?? ''), [w.时间, w.地点, input, story, ...names, ...affiliations].join('\n'));
}
