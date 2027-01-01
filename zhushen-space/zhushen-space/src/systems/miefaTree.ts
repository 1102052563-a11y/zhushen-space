import type { CharacterData, Skill } from '../store/characterStore';
import type { CharTreeProgress, NodeGrants, TreeConstellation, TreeDef, TreeNode } from '../store/skillTreeStore';
import type { MiefaState } from './miefa';
import type { TreePage } from './treeProgress';
import { techniqueLimit } from './miefaHeritage';

export const MIEFA_TREE_ID = 'tree_miefa_v2';
export const MIEFA_LEGACY_ID = 'tree_miefa_v1';
export const MIEFA_LEGACY_TITLE = '灭法之影·旧版五脉（旧档保留）';

export function lingyingEffect(s?:Pick<MiefaState,'traits'>) {
  const amount = s?.traits['灵影100'] ? 100 : s?.traits['灵影45'] ? 45 : 30;
  return '生命值额外提升量=最大法力值的' + amount + '%。消耗法力不会降低生命上限。';
}
export const LINGYING_DESC = '将法力分散到全身形成循环。';

// 依据主动施法的确证，不能把耗蓝、魔刃、反魔法技法或受击获得抗性算作法术。
export function isMiefaSpell(skill:Partial<Skill>) {
  const type = String(skill.skillType ?? '');
  if (/被动|常驻|生活|休整|抗性|免疫/.test(type) || skill.numeric?.activeProfile === 'passive') return false;
  const tags = Array.isArray(skill.tags) ? skill.tags.map(String) : [];
  if ([type,...tags].some(t => /(?:^|[·／/、\s])(?:主动)?(?:法术|魔法|术法|元素法术|魔咒|咒术|施法|法系|咏唱|法术攻击)(?:$|[·／/、\s])/u.test(t))) return true;
  const description = String(skill.effect ?? '') + '。' + String(skill.desc ?? '');
  return /(?:自身|本人|主动|通过|^|[。，])(?:消耗[^。，]{0,10})?(?:施放|吟唱|施展|咏唱|释放)(?:一道|一项|一个)?(?:[^。，]{0,5})(?:法术|咒术|魔法|术法)/u.test(description)
    || /^(火球术|冰锥术|奥术飞弹|魔法飞弹|闪电术|治疗魔法)$/.test(skill.name ?? '');
}

export function miefaSkillBlock(s:MiefaState|undefined, entry:Partial<Skill>, nextLevel?:number) {
  if (!s?.eligible || !s.nodes.includes('A0')) return '';
  if (isMiefaSpell(entry) || (entry.id && s.sealed.includes(entry.id)) || (entry.name && s.sealed.includes(entry.name)))
    return '绝魔体质已生效，不能学习或进修主动法术与封存技能。';
  if (s.route === 'jizhi' && entry.name && entry.name === s.choice.focus && nextLevel !== undefined) {
    const limit = techniqueLimit(s);
    if (limit > 0 && nextLevel > limit) return '核心技法当前可修至 Lv.' + limit + '，请先完成极之影破限。';
  }
  return '';
}

export function recordedLevel(text?:string) {
  const match = /(?:Lv\.?\s*(\d+)|(\d+)\s*级)/i.exec(text ?? '');
  const n = Number(match?.[1] ?? match?.[2]);
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

type Attribute = 'str' | 'agi' | 'int' | 'con';
type Ability = [name: string, effect: string, type?: string, cost?: string, target?: string];
type Path = {
  id: NonNullable<MiefaState['route']>; name: string; color: string; desc: string;
  first: [string, Attribute]; second: [string, Attribute];
  entry: Ability; action: Ability; ultimate: Ability; award: Ability;
};

const paths: Path[] = [
  {
    id: 'duanhun', name: '断魂影', color: '#74b5ff', desc: '辨认真身，切换魂核，截断附体和再生。须完成验魂并取得魂盘图谱。',
    first: ['凝魂','con'], second: ['断续','str'],
    entry: ['魂盘初开','六格魂盘初装青钢、疾速、斩魂和沉睡的刃灵。主核仅能生效一颗，本次进攻触发后不可再切回防御。','被动'],
    action: ['借痕断续','青钢核命中留痕两次本人行动。换斩魂核再斩同一部位，灵魂占优时阻断再生两轮。换壳或护住伤处可破解。'],
    ultimate: ['断魂一刃','锁定一处魂体连接。灵魂对抗成功则截断一次附体或部位再生，失败只结算普通刀伤。','奥义','最大法力的12%'],
    award: ['灵犀','每场一次，在攻击前免费退回误切前的主核。两核不能同时生效。'],
  },
  {
    id: 'pokong', name: '破空影', color: '#4cd5c2', desc: '掌握龙影闪、魔刃并保有可恢复的刃内魔灵。留隙折返，斩杀后择机再追。',
    first: ['踏隙','agi'], second: ['定锚','int'],
    entry: ['留隙','龙影闪在出发处留下可见落点，保留至下次本人行动结束。支付4%最大法力折返一次，龙影闪冷却照常计算。','主动','最大法力的4%','自身'],
    action: ['穿空追斩','魔刃成功可暂缓休眠，向另一名敌人追移一次，或放弃追杀，带一名接触到的友军折返。六阶只续一次。'],
    ultimate: ['连续魔刃','每斩杀一名同阶有效目标，下一刀斩杀线提高10个百分点，受阶位上限约束。下次本人主行动未斩杀或主动停止，统一结算休眠。','奥义'],
    award: ['回锋','每场一次，放弃未用的追击，免费带一名伤员回到起点。'],
  },
  {
    id: 'shimo', name: '噬魔影', color: '#e2a366', desc: '通过压制试炼后选择内吞或封禁，近身反击与独立放刃不能同时生效。',
    first: ['合流','int'], second: ['固身','con'],
    entry: ['半吞与封禁','半吞后暂停独立魔刃和外放，被近身命中可耗5%法力反咬，每场一次。马文封禁线须开牢再放刃。','被动'],
    action: ['触碰换位','标定30分钟内实际接触过的物件或生灵。每场一次换到锚点当前位置，空间封锁时无效，友方须同意。'],
    ultimate: ['百噬归身','半吞或经确认完全内吞，伤害型魔灵动作附一次低线处决，纯换位不触发。封禁线改为一次释刃再封，完全内吞后不可开牢。','奥义'],
    award: ['余烬','每场首次低线处决失败，可将余力变为最大生命8%的护盾，维持一轮。选择反攻则放弃护盾。'],
  },
  {
    id: 'jizhi', name: '极之影', color: '#c7a1ec', desc: '选定一门核心技法，记录受挫与修正，逐步提高训练上限。',
    first: ['定式修行','str'], second: ['拆招','agi'],
    entry: ['定式','记录被格挡、避开或卸力中的一种。核心技法再次遇到同类防御时可修正一次攻击角度，仍需命中判定。','被动'],
    action: ['一式千磨','完成三次不同的真实破解与修正，获得一次突破资格。反复挑战同一弱敌、空挥和演练回放无效。','被动'],
    ultimate: ['破限初成','选定技法的可修上限提升5级，实际等级不变。未练满时保留额度，不可挪给别的技法。','被动'],
    award: ['返照','每世界一次，复盘一次真实失败，重演不产生战利品的训练，找出一个可修正的动作。'],
  },
  {
    id:'daomo', name:'刀魔', color:'#639ad4', desc:'灭法之影·疯狂。向刃中魔灵借力。两次实接后可以收刀、断招或为人开路。超过70%后不可逆。目睹刀痕不会锁定主道。',
    first:['握刀','str'], second:['守心','con'],
    entry:['借刃','锁定近战目标，刀魔化+6。实接后下一手对同一目标续刀。可放弃攻击回鞘，按一、二层斩势抵消下一次直接伤害的20%、35%。','主动','最大法力的4%'],
    action:['斩压','消耗两层斩势，刀魔化+4。以130%系数攻击并截断可打断蓄力，无蓄力时可压住一次普通反击。','主动','最大法力的6%'],
    ultimate:['开路','每战一次，消耗两层斩势，刀魔化+8。攻击守卫并为指定撤离者挡一次普通拦截。','奥义','最大法力的10%'],
    award:['余势','每战首次因敌人脱离或替身断势，可在下一次本人行动时按一层就地回鞘。不能对新目标续刀。'],
  },
];

function talent([name, effect]: Ability): NodeGrants {
  return { trait: { name, desc: effect, effect, level: 'Lv.1', source: '灭法之影·传承', rarity: 'S', category: '特殊异能类' } };
}

function technique([name, effect, skillType = '主动', cost, target]: Ability): NodeGrants {
  return { skill: { name, desc: '灭法之影 · ' + name, effect, level: 'Lv.1', skillType,
    rarity: skillType === '奥义' ? '传说' : '稀有', target: target ?? (skillType === '被动' ? '自身' : '单体'),
    cost, tags: ['灭法之影'] } };
}

// 章节编号是存档键。前置由技能本身决定，不从绘图层级或遍历顺序反推。
export function buildMiefaTree(): TreeDef {
  const nodes: TreeNode[] = [];
  const constellations: TreeConstellation[] = [];
  function add(id: string, tier: string, prereqs: string[], kind: TreeNode['kind'], cost: number,
    grants: NodeGrants, overrides: Partial<TreeNode> = {}) {
    const branch = id.includes('.') ? id.split('.')[0] : 'trunk';
    nodes.push({
      id, branch, name: grants.skill?.name ?? grants.trait?.name ?? id, kind, cost,
      layer: prereqs.length ? 1 + Math.max(...prereqs.map(p => nodes.find(n => n.id === p)!.layer)) : 0,
      tierGate: tier + '阶', prereqs, grants,
      desc: grants.skill?.effect || grants.trait?.effect, ...overrides,
    });
  }
  function practice(id: string, tier: string, parent: string, name: string, key: Attribute, cost = 1) {
    add(id, tier, [parent], 'minor', cost, {}, { name, ptAttr: { [key]: 1 },
      desc: name + '每次使' + ({ str:'力量', agi:'敏捷', con:'体质', int:'智力' }[key]) + '提高1点。' });
  }
  function socket(id: string, parent: string, name: string, tier: string) {
    add(id, tier, [parent], 'minor', 0, {}, { name, socket: true, maxRank: 1,
      desc: '用背包物品镶嵌星核。仅增强半径内点亮的微星。' });
  }
  function award(id: string, nodeIds: string[], reward: Ability) {
    const grant = talent(reward);
    grant.trait!.source = '灭法之影·星座';
    constellations.push({ id, name: reward[0], nodeIds, reward: grant, desc: reward[1] });
  }
  add('A0','一',[], 'minor',0,{
    ...technique(['青钢影','开启后近战命中可燃烧对方身体能量，按实际燃能结算真实伤害。可随时关闭，空能目标不触发感电。','状态·主动','按当前挡位','自身']),
    ...talent(['绝魔体质','获得法术抗性。本人不能学习不兼容的主动法术，原有冲突法术会封存，保留原卡。']),
  }, { name:'传承初醒', maxRank:1, desc:'免费点亮，获得青钢影和绝魔体质。主修期间封存不兼容的主动法术，切走后解除限制。' });
  add('A1','一',['A0'],'medium',4,technique(['刀术专精','初阶近战伤害提高10%。同一武器的专精只计最高一项。','被动']));
  practice('A2','一','A0','引流','int');
  const spirit = talent(['灵影体质',lingyingEffect()]);
  spirit.trait!.desc = LINGYING_DESC;
  add('A3','一',['A2'],'major',6,spirit, { desc:'生命上限按常态法力上限折算。初授30%，循环试炼45%，深度唤醒100%。' });
  add('A4','一',['A1'],'medium',4,technique(['至尊锋刃','绑定一件合格白色兵器。吞噬合格同类武器积累锋刃值，达到100%时预览升品，锁定与借入物不可吞噬。','被动']));
  socket('socket','A2','共通星核位','一');

  practice('B1','二','A3','辨源','con');
  add('B2','二',['B1'],'major',6,technique(['吞噬之核','休整时辨识并处理一份已持有的高等生物能量，滋养青钢影。环境能量无效。','休整','消耗一份样本','自身']));
  add('B3','二',['B2'],'medium',4,technique(['傲歌塑形','选择盾、棱面或楔块。实付法力形成等值护盾，持续至下次本人行动或被击碎。','主动','最大法力的5%至15%','自身']));
  award('miefa.common',['A1','A3','B2'],['能量辨识','战前辨别法力、异种能量或无能量，无法看到真实数值。']);

  add('C1','三',['B3'],'medium',4,technique(['晶体层','对方宣告攻击时保护一个部位，格挡一次直接伤害的30%。与傲歌护盾二选一。','主动','最大法力的5%','自身']));
  add('C2','三',['B3'],'medium',4,technique(['灵影线','拉出一根细线，救人、缝合或索降。维持占用一手，受力超过锚点承载时断开。','主动','最大法力的3%']));
  practice('C3','三','A4','定隙','agi');
  add('C4','三',['C3'],'major',6,technique(['龙影闪','携带本命武器穿过不超过5米的直线障碍，空间封锁时失效。五阶可另做内化试炼。','主动·位移','最大法力的8%','自身']));
  nodes[nodes.length - 1].grants.skill!.cooldown = '2回合';

  practice('D1','四','B2','束灵','con',2);
  add('D2','四',['D1'],'major',6,technique(['刃之魔灵','将唯一的一份魔灵封入武器或临时收束在体内。更换武器不会复制魔灵。','被动']));
  add('D3','四',['D2'],'medium',4,technique(['魔刃','命中后生命不高于25%才可斩杀。命核、替身和锁血等限制先结算。成功后休眠五个世界内自然日，未触发不休眠。']));
  add('D4','四',['D2'],'medium',4,technique(['回流','本轮未攻击时可撤回未碎的傲歌，返还剩余护盾的一半，不超过实付法力的一半。','主动','撤盾','自身']));
  add('E1','五',['B2'],'medium',4,technique(['青影王·影燃','维持青钢影三次本人行动，下一次自创技加速，释放后或提前关停时清空蓄势。','被动']));
  add('E2','五',['D2'],'medium',4,technique(['魔灵觉醒','通过压制试炼后可与外放魔灵换位一次。内吞者改为增加一个接触备选点，不能外放分身。','主动','每战一次','自身']));
  practice('F1','六','B2','聚魂','int');
  add('F2','六',['F1'],'major',6,talent(['灭法天赋·猎影','将一次有效战利品封存为一次性能力，或转为魂能。魂能达到100%可转为1灭法技能点。']));
  add('F3','六',['C1','C2'],'medium',4,technique(['屠戮之影与放逐','让晶体离体追击或钉住机关。放逐收回前不能用同一份晶体护体。','主动','最大法力的8%']));
  add('G1','七',['D2'],'medium',4,technique(['魔灵唤醒','破除生命低于10%的不灭滋生物的本源，消化3至10个自然日。内吞者由本体吞噬，九阶专项后阈值可提高至30%。']));

  for (const p of paths) {
    const key = p.id + '.';
    practice(key+'R1','五','D2',...p.first);
    add(key+'R2','五',[key+'R1'],'major',6,technique(p.entry));
    add(key+'R3','六',[key+'R2'],'medium',4,technique(p.action));
    practice(key+'R4','七',key+'R3',...p.second,2);
    add(key+'R5','七',[key+'R4'],'capstone',14,technique(p.ultimate), { spentGate:16 });
    socket(key+'socket',key+'R1',p.name+'星核位','五');
    add(key+'sink','七',[key+'R5'],'capstone',4,{}, { name:p.name+'·无尽', sink:true, maxRank:999, realAttr:true,
      ptAttr:{ [p.second[1]]:1 }, desc:'点满共通必修、所选主道与有效延伸链后，每4点潜能提升1点真实属性。' });
    award('miefa.'+p.id, [key+'R2',key+'R3',key+'R5'], p.award);
  }
  return {
    id:MIEFA_TREE_ID, profession:'灭法之影', title:'灭法之影·四道传承', version:2, source:'builtin', layout:'trunk',
    branches: [{ id:'trunk', name:'共通主干', color:'#8db6de', desc:'传承初醒、青钢影与魔灵载体' },
      ...paths.map(({ id,name,color,desc }) => ({ id,name,color,desc }))],
    nodes, constellations,
  };
}

// 发现进度属于角色，不把带剧透的树定义直接交给预览、搜索或推荐。
export function visibleMiefaTree(tree:TreeDef,state?:MiefaState):TreeDef {
  if(tree.id!==MIEFA_TREE_ID) return tree;
  const revealed=state?.eligible && state.nodes.includes('A0') && state.daomo?.revealed;
  const title=/^灭法之影·[四五]道传承$/.test(tree.title??'') ?
    (revealed?'灭法之影·五道传承':'灭法之影·四道传承') : tree.title;
  if(revealed) return tree.title===title ? tree : {...tree,title};
  const hidden=new Set(tree.nodes.filter(n=>n.branch==='daomo'||n.id.startsWith('daomo.')).map(n=>n.id));
  if(!hidden.size && !tree.branches.some(b=>b.id==='daomo') && title===tree.title) return tree;
  return {...tree,title,branches:tree.branches.filter(b=>b.id!=='daomo'),
    nodes:tree.nodes.filter(n=>!hidden.has(n.id)).map(n=>n.prereqs?.some(id=>hidden.has(id))?{...n,prereqs:n.prereqs.filter(id=>!hidden.has(id))}:n),
    constellations:tree.constellations?.filter(c=>c.id!=='miefa.daomo'&&!c.nodeIds.some(id=>hidden.has(id)))};
}

type LegacyData = Pick<CharTreeProgress, 'activeTreeId'|'byTree'|'ranks'|'legacyTreeId'|'pendingLegacy'>;
export function miefaHasLegacy(p?: LegacyData) {
  const ranks = p?.activeTreeId === MIEFA_LEGACY_ID ? p.ranks : p?.byTree?.[MIEFA_LEGACY_ID]?.ranks;
  return Object.values(ranks ?? {}).some(n => n > 0) ||
    (p?.legacyTreeId === MIEFA_LEGACY_ID && !!Object.keys(p.pendingLegacy?.ranks ?? {}).length);
}

// 不按 n4 等序号推断归属。旧树的物品、旁修与分支不作为新主道或新物品的来源。
const previous: Record<string,[string,string]> = {
  灵影体质:['trunk','A3'], 青钢影:['jiben','A0'], 吞噬之核:['shimo','B2'],
  至尊锋刃:['pokong','A4'], 龙影闪:['pokong','C4'], 魔刃:['duanhun','D3'],
};
export type MiefaReview = {
  id:string; name:string; status:'可沿用'|'待核对'|'保留旧档'; reason:string;
  skillId?:string; traitAddedAt?:number; conflict?:boolean;
};
export function miefaLegacyReview(p: CharTreeProgress | undefined, trees: Record<string, TreeDef>, ch?: CharacterData): MiefaReview[] {
  const old = trees[MIEFA_LEGACY_ID];
  if (!old || !p || !miefaHasLegacy(p)) return [];
  const page = p.activeTreeId === old.id ? p : p.byTree?.[old.id];
  const rows: MiefaReview[] = [];
  if (p.pendingLegacy && p.legacyTreeId === old.id) rows.push({ id:'legacy',name:'旧档归属',status:'待核对',reason:'先在技能树管理中核对未归属的旧节点。' });
  for (const n of old.nodes) {
    if (!page?.ranks[n.id]) continue;
    const kind = n.grants?.skill ? 'skill' : 'trait';
    const name = n.grants?.[kind]?.name;
    if (!name) continue;
    const pair = previous[name];
    if (!pair) {
      const reason = n.branch === 'mizhuan' ? '保留为旧档知识，不补发配方或副职。' :
        name === '本源容器' ? '装备须另核实，不补发实物。' : '保留原有能力，不据此选择新主道或解锁猎影。';
      rows.push({ id:'legacy.'+n.id, name, status:'保留旧档', reason });
      continue;
    }
    const [branch,id] = pair;
    const ref = page.grantedRefs?.find(r => r.kind === kind && r.name === name && (!r.nodeId || r.nodeId === n.id));
    const skills = ch?.skills?.filter(v => v.name === name) ?? [];
    const traits = ch?.traits?.filter(v => v.name === name) ?? [];
    const valid = kind === 'skill' ? (skills.length === 1 && (!ref?.skillId || ref.skillId === skills[0].id)) :
      (traits.length === 1 && (!ref?.traitAddedAt || ref.traitAddedAt === traits[0].addedAt));
    const proven = old.source === 'builtin' && old.version === 6 && !old.userEdited &&
      (branch === 'trunk' ? n.layer === 0 && n.branch === 'jiben' : n.branch === branch) &&
      !!(ref || page.paid?.[n.id]?.length || page.upgrades?.[n.id]?.[kind]?.name === name);
    const conflict = !valid && (kind === 'skill'
      ? !!(skills.length || ref?.skillId && ch?.skills.some(v => v.id === ref.skillId))
      : !!(traits.length || ref?.traitAddedAt && ch?.traits.some(v => v.addedAt === ref.traitAddedAt)));
    rows.push({ id, name, skillId:skills[0]?.id, traitAddedAt:traits[0]?.addedAt, conflict,
      status:valid && proven ? '可沿用' : '待核对',
      reason:conflict ? '角色能力重名或已换名，请先在角色管理核对。' :
        !valid ? '旧能力已失去，点击对应节点后按新树费用补修。' :
        !proven ? '旧模板或来源有变，确认采用新树后只关联当前同名能力。' :
        '按新树完成前置后沿用原能力，首次关联免潜能，旧投入不转移。' });
  }
  return rows;
}

// 无尽只要求必修、所选道、当前实际生效的星核延伸。选修能力和其他主道不挡毕业。
export function miefaRequired(node: TreeNode, s: MiefaState, page?: Pick<TreePage,'ranks'|'sockets'>) {
  if (node.socket || node.sink || (node.branch !== 'trunk' && node.branch !== s.route)) return false;
  if (node.id === 'D3') return s.vessel === 'blade' && s.form !== '致命绽放' &&
    (s.route === 'pokong' || s.route === 'daomo' || !page?.ranks.D4);
  if (node.id === 'D4') return !page?.ranks.D3 || s.form === '致命绽放' || s.vessel === 'full' || s.vessel === 'half';
  if (['E2','F3','G1'].includes(node.id)) return false;
  const socket = Object.values(page?.sockets ?? {}).find(v => v.chainNodeIds?.includes(node.id));
  if (socket) return socket.active !== false;
  return !node.id.startsWith('SC_');
}
