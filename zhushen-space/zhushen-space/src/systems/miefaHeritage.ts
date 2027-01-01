import { canChangeForm, ROUTES, type MiefaAction, type MiefaContext, type MiefaState } from './miefa'
import { daomoSkills } from './daomo'

// 学会、装备、授课资格分别记账。试炼由职业委托结算，枚举本身永不改档。
const RESONANCE = ['技法共鸣·急速', '技法共鸣·灵感']
const THUNDER = ['天雷怒', '暗渊闪', '雷霆之魂']
const BASIC = ['适应之力', '不灭体质', '灵魂感电强化']
const ADVANCED = { pokong: '破空止步', shimo: '界斩', jizhi: '极之影合招', daomo:'黑蓝烟幕' } as const
export const TABLET_SKILLS: readonly string[] = [
  ...BASIC, ...RESONANCE, '完美体质', ...THUNDER, '时·支配者', ...Object.values(ADVANCED),
]
export const MENTOR_SKILLS: readonly string[] = [
  '一息开牢', '高压晶枪', '剥离黑球', '同影分守', '回星穿阵', '虚弦照隙',
  '弓影接力', '封刃听息', '一刀考核', '战斗义肢', '错拍回刀', '断后收势',
]
const ROUTE_SKILLS: Record<string, string[]> = {
  daomo: [...daomoSkills],
  duanhun: ['魂盘初开', '借痕断续', '断魂一刃', '灵犀', '刃灵苏醒', '超脱之境', '主副魂盘', '魂裂', '魂噬', '魂灭'],
  pokong: ['留隙', '穿空追斩', '连续魔刃', '回锋', '截阵三步', '破空止步', '单体逼位', '连斩精通', '满线追斩', '双层切入'],
  shimo: ['半吞', '封禁', '百噬归身', '反咬', '触碰换位', '余烬', '一息开牢', '活物锚点', '界斩', '灰烬蔓延', '要害重构', '开牢换位', '封禁精通', '余烬精通'],
  jizhi: ['定式', '一式千磨', '破限初成', '返照', '拆招复盘', '极之影合招', '合招归一', '技法破限', '技法绝对极限', '断契留人'],
}
const GATED: Record<string, (s: MiefaState) => boolean> = {
  '一息开牢': s => s.vessel === 'sealed',
  '开牢换位': s => s.vessel === 'sealed',
  '封禁精通': s => s.vessel === 'sealed',
  '要害重构': s => ['half', 'full'].includes(s.vessel),
  '灰烬蔓延': s => s.vessel === 'full',
  '余烬精通': s => s.vessel === 'full',
  '虚弦照隙': s => s.vessel === 'blade' && s.nodes.includes('E2'),
  '弓影接力': s => s.vessel === 'blade' && s.nodes.includes('E2'),
  '一刀考核': s => ['sealed', 'blade'].includes(s.vessel) && s.nodes.includes('D3'),
}
function unavailable(s: MiefaState, name: string) {
  return s.traits['已失去·' + name] || (Object.hasOwn(GATED, name) && !GATED[name](s))
    || Object.entries(ROUTE_SKILLS).some(([route, names]) => s.route !== route && names.includes(name))
}
export function heritageSkillActive(s: MiefaState, name: string): boolean {
  if (unavailable(s, name)) return false
  if (TABLET_SKILLS.includes(name)) return s.slots.includes(name)
  if (MENTOR_SKILLS.includes(name)) return s.loadout.includes(name)
  return true
}

function insert(list: string[], name: string) {
  if (!list.includes(name)) list.push(name)
}
function learn(s: MiefaState, name: string) {
  insert(s.learned, name)
  if (TABLET_SKILLS.includes(name)) insert(s.slots, name)
  if (MENTOR_SKILLS.includes(name) && s.loadout.length < 2) insert(s.loadout, name)
}
const has = (s: MiefaState, name: string) => s.learned.includes(name)
const val = (s: MiefaState, key: string) => s.traits[key] ?? 0
const mark = (s: MiefaState, key: string) => { s.traits[key] = 1 }
const inRoute = (s: MiefaState, node: string) => !!s.route && s.nodes.includes(s.route + '.' + node)
const pass = (s: MiefaState, i: number) => s.done.includes('tier.' + i)
const rank = (ctx: MiefaContext) => Math.max(0, ...Object.entries(ctx.skillLevels ?? {})
  .filter(([key]) => /宗师/.test(key)).map(([, level]) => level))
const masteryTest = '从连续三次佯攻中识破真正破绽。在敌人收招前准确格挡，再完成一次受控反击。'
const rite = (i: number) => i === 8 ? '完成八阶传承任务，取回拓本' : '完成九阶传承任务，护送残碑归位'
export const tabletCapacity = (s: MiefaState) => pass(s, 9) ? (s.traits['十槽'] ? 10 : 9) : pass(s, 8) ? 3 : 0

type Gate = string | undefined | false | 0
type Step = Omit<MiefaAction, 'group' | 'lock' | 'apply'> & {
  tier: number; need?: Gate; points?: number; give?: string; apply?: (next: MiefaState) => void
}
type Stage = (step: Step) => void
const TIERS = ['未入阶', '一阶', '二阶', '三阶', '四阶', '五阶', '六阶', '七阶', '八阶', '九阶', '绝强', '巅峰绝强', '至强', '巅峰至强', '无上之境']

export function heritageActions(s: MiefaState, ctx: MiefaContext): MiefaAction[] {
  if (!s.eligible || !s.nodes.includes('A0')) return []
  const actions: MiefaAction[] = []
  function stage(group: MiefaAction['group']): Stage {
    return ({ tier, need, give, points = 0, apply, ...action }) => {
      if (give && (has(s, give) || s.traits['已失去·' + give])) return
      const slot = !!give && TABLET_SKILLS.includes(give)
      const auto = !!give && MENTOR_SKILLS.includes(give)
      const lock = ctx.tier < tier ? '需' + TIERS[tier] : need
        || (slot && s.slots.length >= tabletCapacity(s) && '刻印已满，请在休整时停用一项')
        || (points > s.points && '还缺' + (points - s.points) + '碑点') || undefined
      const cost = [action.cost, points && points + '碑点', slot && '占1格', auto && (s.loadout.length < 2 ? '自动准备' : '入册待准备')].filter(Boolean).join(' · ')
      actions.push({
        ...action, group, lock, cost: cost || undefined,
        apply(next) {
          if (lock || (action.trial && !next.done.includes(action.id)) || next.points < points) return
          if (give && (has(next, give) || next.traits['已失去·' + give])) return
          if (slot && next.slots.length >= tabletCapacity(next)) return
          next.points -= points
          if (give) learn(next, give)
          apply?.(next)
        },
      })
    }
  }
  const mentor = stage('先代师承')
  mentorCourses(s, ctx, mentor)
  if (ctx.tier >= 11) secretCourses(s, ctx, mentor)
  if (ctx.tier >= 7) tablet(s, ctx, stage('唤醒之碑'))
  if (inRoute(s, 'R2')) routeStudy(s, ctx, stage('主道精研'))
  if (ctx.tier >= 14) research(s, ctx, stage('唤醒之碑'))
  return actions
}

// 碑点只在正式学习时结算。孔位上限以完成的任务为准，升级和补领不会追加三格。
function pinned(s: MiefaState, name: string) {
  if (name === '不灭体质' && (s.ultimate === '对群' || s.traits['极限唤醒'])) return '用于青影王极限唤醒'
  if (name === '暗渊闪' && has(s, '界斩')) return '用于界斩'
  if (name === '极之影合招' && has(s, '合招归一')) return '用于合招归一'
  if (name === '完美体质') return '基础属性已开始单独计账'
  return undefined
}
function tablet(s: MiefaState, ctx: MiefaContext, add: Stage) {
  const rub = !pass(s, 8) && rite(8)
  const full = !pass(s, 9) && rite(9)
  const basicOwned = BASIC.some(n => has(s, n))
  for (const name of TABLET_SKILLS.filter(n => has(s, n))) {
    const on = s.slots.includes(name)
    add({
      id: (on ? 'tablet.pause.' : 'tablet.resume.') + name, title: (on ? '停用' : '恢复') + ' · ' + name,
      tier: 8, cost: s.slots.length + '/' + tabletCapacity(s) + '格',
      desc: on ? '休整时退回一格，保留已付点数和原选择。' : '重新占用一格，不再扣点。',
      need: ctx.rest === false ? '仅休整时可调换' : on ? pinned(s, name) : (unavailable(s, name) ? '当前主道或载体不支持' : s.slots.length >= tabletCapacity(s) && '刻印已满'),
      apply(n) { if (on) n.slots = n.slots.filter(v => v !== name); else insert(n.slots, name) },
    })
  }
  const basicText = [
    '从敌人已显露的特性中辨认最强一项，为该特性建立对应抗性。',
    '生命降至25%及以下时依体魄增防。完成对群青影王改造后需持续占槽。',
    '有效燃能触发15%麻痹，覆盖原感电。空能、分身和同一主行动的后续段不重复判定。',
  ]
  BASIC.forEach((give, i) => add({
    id: 'tablet.basic.' + i, title: give, tier: 8, give, points: 10,
    need: rub || (!pass(s, 9) && basicOwned && '拓本限授一项，登碑后可补修') || (i === 2 && s.qStage < 3 && '需青钢影达到感电阶段'),
    desc: basicText[i],
  }))
  if (!s.traits['拓本预演']) add({
    id: 'tablet.preview', title: '借位试演', tier: 8, need: rub,
    desc: '临时借一个模拟位，比较适应、不灭、感电三项。试演结束退还模拟位，技能不会带出。',
    trial: '在拓本内分别应对同一种法伤、残血围攻和蓄力逃逸。指出三种碑刻各能解决哪一种危险。',
    apply: n => mark(n, '拓本预演'),
  })
  if (!s.traits['十槽']) add({
    id: 'tablet.tenth', title: '开第十格', tier: 10, need: full,
    desc: '在完整碑上额外开启一格。只收真实体力300的证明或等效考核。',
    trial: '提交真实体力300的认定，或背负残碑承受三轮逐次增强的冲击，全程保持九道刻痕完好。',
    apply: n => mark(n, '十槽'),
  })
  for (const [give, desc] of [
    ['限定解除', '解除新人成长时四项主属性相差不得超过3的限制。当前角色未受限时仅留碑文。'],
    ['能力铭刻', '取得记录自研招式的资格。无上之境完成验证后方能写入，先代秘传不得转录。'],
  ]) add({ id: 'tablet.permit.' + give, tier: 9, title: give, desc, give, need: full })
  if (ctx.tier < 9) return
  const occupied = (group: string[]) => group.find(n => has(s, n) || s.traits['已失去·' + n])
  RESONANCE.forEach((give, i) => {
    const other = occupied(RESONANCE)
    add({
      id: 'tablet.resonance.' + i, tier: 9, title: give, points: 10, give,
      desc: '已掌握的有效技法合计每10级，提高' + (i ? '感知' : '行动速度') + '1%，最多15%。同一技法只取一版。',
      need: full || (other && '共鸣已选' + other), danger: '只能选择一种共鸣，停用不重置选择。',
    })
  })
  add({
    id: 'tablet.perfect', title: '完美体质', tier: 9, give: '完美体质', need: full, points: 10,
    desc: '只按刻印后力量、敏捷、体质、智力各自的永久原生增量计数。每新增5点额外记1点，不递归，不超阶。',
    apply(n) {
      for (const key of ['str', 'agi', 'con', 'int']) n.traits['体质基线·' + key] = ctx.native?.[key] ?? -1
    },
  })
  THUNDER.forEach((give, i) => {
    const target = ['界雷', '暗雷', '魂雷'][i]
    const other = occupied(THUNDER)
    add({
      id: 'tablet.thunder.' + i, title: give + ' · ' + target, tier: 9, give, points: 10,
      desc: '取得' + target + '抗性。按承压试炼结算，不另算亲和力版。' + (i === 1 ? '可进修噬魔影·界斩。' : ''),
      trial: '在隔离阵内承受三轮' + target + '，保持控能并救援一名被困同伴。',
      danger: '三种雷抗只能选择一种，停用不重选。界斩需暗渊闪。', need: full || (other && '雷抗已选' + other),
    })
  })
  add({
    id: 'tablet.time', title: '时·支配者', tier: 9, give: '时·支配者', points: 10, need: full,
    desc: '识破破绽并命中后，可格挡、撤步或补刀一次。每战一次，不再触发追击。',
    trial: rank(ctx) >= 70 ? undefined : masteryTest,
  })
  for (const [type, title, item] of [['strong', '通用被动', '强者之魂'], ['revenge', '本道进阶', '复仇之魂']]) {
    const key = '已开页·' + type
    const page = val(s, key) + 1
    if (page > 2) continue
    add({
      id: 'tablet.page.' + type + page, title: title + ' · 第' + page + '页', tier: type === 'revenge' && page === 2 ? 10 : 9,
      desc: type === 'strong' ? (page === 1 ? '开放强化Ⅰ至Ⅲ。' : '开放强化Ⅳ至Ⅵ，仍需达到相应阶位。') : (page === 1 ? '开放本道第一项刻印。也可追缴遗物获得复仇之魂。' : '开放主道专精与魂盘重构。'),
      need: full || (val(s, type) < 1 && '还缺一枚' + item + '，请补传承任务'), cost: item + ' ×1',
      apply(n) { n.traits[type]--; n.traits[key] = page },
    })
  }
  strengthen(s, ctx, add)
  if (ctx.tier >= 12) refine(s, add)
}

export function heritageStatBonus(s: MiefaState, native: Record<string, number>, cap: number): Record<string, number> {
  const out: Record<string, number> = {}
  for (const key of ['str', 'agi', 'con', 'int']) {
    const before = s.traits['体质基线·' + key]
    const now = native[key]
    out[key] = s.slots.includes('完美体质') && before >= 0 && Number.isFinite(now)
      ? Math.max(0, Math.min(Math.floor((now - before) / 5), cap - now)) : 0
  }
  return out
}

const RUNES = ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'Ⅵ']
const RUNE_EFFECT = [
  '每级提高1%燃能额度，仍以实际可燃量结算。', '每级提高1%燃能真伤，沿用当阶伤害上限。',
  '每级提高3%傲歌强度。', '每级提升青钢影1级，阶位与试炼仍须单独达成。',
  '满级取得一次战斗形态改换资格。仍须在青钢影处选择，防御形态不变。',
  '满级后续升级所需能量增加15%，单级成长增幅提高10%。已获得的等级不追溯。',
]
function strengthen(s: MiefaState, ctx: MiefaContext, add: Stage) {
  RUNES.forEach((rune, i) => {
    const name = '青钢影·强化' + rune
    const current = val(s, name)
    if (current >= 10) return
    const page = i < 3 ? 1 : 2
    const need = !pass(s, 9) && rite(9)
      || val(s, '已开页·strong') < page && '先用强者之魂打开第' + page + '页'
      || i === 4 && (s.core && '青钢影核心路径已经定型'
        || !canChangeForm(ctx.skills.includes('魔刃') && !s.nodes.includes('D3') ? { ...s, nodes: [...s.nodes, 'D3'] } : s) && '至少满足一种可选形态的资格')
      || i === 5 && (s.qing < 95 || !s.traits['满潜力']) && '需青钢影Lv.95及满潜力'
    const amounts = [1]
    if (!need && current < 9 && s.points >= 10 - current && ctx.tier >= (i === 5 ? 11 : i === 4 ? 10 : 9)) amounts.push(10 - current)
    for (const amount of amounts) add({
      id: 'tablet.rune.' + rune + '.' + (current + amount), tier: i === 5 ? 11 : i === 4 ? 10 : 9,
      title: name + ' · ' + current + ' → ' + (current + amount), desc: RUNE_EFFECT[i],
      points: amount, need, apply(n) {
        n.traits[name] = current + amount
        if (i === 3) n.qing += amount
        if (n.traits[name] === 10) learn(n, name)
      },
    })
  })
}
function refine(s: MiefaState, add: Stage) {
  const need = !pass(s, 12) && '先完成至强传承任务'
  for (const target of ['青钢影', '青影王', '傲歌', ...Object.values(ROUTES)]) {
    const key = '突破·' + target
    if (!val(s, key)) continue
    add({
      id: 'tablet.raise.' + target, tier: 12, title: '修满突破额度 · ' + target, cost: '1精炼点',
      desc: '极限吞噬的上限增量尚余' + val(s, key) + '%，本次将其中5%转为实际增幅。原秘传到期不影响这次训练。',
      need: need || (s.refined < 1 && '请先精炼'),
      apply(n) { n.refined--; n.traits[key] -= 5; n.traits['增幅·' + target] = val(n, '增幅·' + target) + 5 },
    })
  }
  const final = !!s.traits['精炼升级']
  const rate = final ? 5 : 3
  const strength = final ? 10 : 4
  if (!final) add({
    id: 'tablet.upgrade', title: '补全精炼碑文', tier: 13, need: need || (s.refined > 0 && '先使用余下初阶精炼点'),
    desc: '每枚精炼点的增幅从4%升到10%，原有增幅不追溯。', danger: '确认后永久改为5碑点换1精炼点。',
    trial: '取回唤醒之碑碎片，完成一次不破坏原有碑文的拼合并试算两档精炼差异。',
    apply: n => mark(n, '精炼升级'),
  })
  add({
    id: 'tablet.refine', title: '精炼 · ' + rate + '换1', tier: 12, need, points: rate,
    desc: '获得1精炼点。投入青钢影或傲歌后，该能力额外增强' + strength + '%。不占槽，使用时不再扣普通碑点。',
    apply(n) { n.refined++ },
  })
  for (const target of ['青钢影', '傲歌']) add({
    id: 'tablet.refine.' + target, title: '注入 · ' + target, tier: 12, cost: '1精炼点',
    need: need || (s.refined < 1 && '请先精炼') || (target === '傲歌' && !s.nodes.includes('B3') && '先学傲歌塑形'),
    desc: (target === '青钢影' ? '燃能额度' : '护盾强度') + '增幅从' + val(s, '增幅·' + target) + '%升至' + (val(s, '增幅·' + target) + strength) + '%。',
    apply(n) { n.refined--; n.traits['增幅·' + target] = val(n, '增幅·' + target) + strength },
  })
}
export function heritageBonuses(s: MiefaState): Record<string, number> {
  const result: Record<string, number> = {}
  for (const name of ['青钢影', '青影王', '傲歌', ...Object.values(ROUTES)]) {
    result[name] = val(s, '增幅·' + name)
  }
  return result
}

type Teacher = { id: string; name: string; tier: number; test: string; skill: string; effect: string; source?: string }
const TEACHERS: Teacher[] = [
  { id: 'marvin', name: '马文·华尔兹', tier: 1, test: '不用主动法术挡过一轮法术齐射。分别标出被绝魔体质拦截的法伤和仍会命中的实体载体。', skill: '绝魔辨识', effect: '分辨法伤与物理载体，保留原有法术的封存记录。' },
  { id: 'green', name: '格林·吉莉安', tier: 3, test: '压缩晶体，以一枪穿过木偶而不碎。再从被附体者身上切除一条寄生魂须，不伤宿主。', skill: '高压晶枪', effect: '将晶体压成穿透长枪。须预先储力，发射后不能拿同一团晶体护身。' },
  { id: 'cang', name: '仓', tier: 3, test: '连续三次穿障取物，不回头也能标明退路。第四次要带一名队友撤出。', skill: '落点预判', effect: '在穿障前标明一处可撤离的落点。不能省略龙影闪冷却，也不授予魔刃。' },
  { id: 'elder', name: '老灭法', tier: 4, test: '以自己为饵，构造一座青钢影牢笼。模拟魔灵突破，连续三次收束成功。', skill: '束灵收束', effect: '失控前收紧束缚、暂停本场外放。跨道只学收束。' },
  { id: 'akas', name: '吞星·阿卡斯', tier: 4, test: '估算自身压制魔灵的余量。让三段弹射穿过敌阵、避开所有同伴并及时收束。', skill: '回星穿阵', effect: '穿体后弹射增速，可收束或震爆，全程共用一次攻击预算。' },
  { id: 'huna', name: '凯瑟·休娜', tier: 5, test: '在两处布置晶体假身，分别保护医师和撤离口。结束时仍有余力亲自撤出。', skill: '同影分守', effect: '一具替身承担一次警戒。替身没有独立魔灵，也不能复制整套招式。' },
  { id: 'simon', name: '席曼·阿奇德', tier: 5, source: '历史战例', test: '只在外放魔灵出箭实体化的瞬间击中它。标明本体位置，护住后颈。', skill: '识破虚弦', effect: '识破外放实射时机，内吞者仍可保留这份经验。' },
  { id: 'baiye', name: '苏晓·白夜', tier: 5, source: '后世碑页', test: '同一招式遭遇格挡、闪避和卸力各一次，拿出三个不同的修正动作。', skill: '晶线缝合', effect: '用灵影线暂时缝合晶层，保留进一步研究义肢的资格。' },
  { id: 'blade', name: '历代刀魔', tier: 6, source: '战例复演', test: '复演第二代刀魔的节奏斩压。辨认第三次变拍，主动停手，避免误伤。', skill: '错拍回刀', effect: '看过两次相同防御后可延后第三刀争取缴械。对手抢攻可中断。' },
  { id: 'barn', name: '血魔刃·巴恩·迪瓦', tier: 7, test: '三名目标血线相同，找出替身与锁血目标，指出唯一可以斩杀的真身。', skill: '封刃听息', effect: '弃掉一次追击，获知一项不可斩的原因。' },
]
function mentorCourses(s: MiefaState, ctx: MiefaContext, add: Stage) {
  for (const name of MENTOR_SKILLS.filter(n => has(s, n))) {
    const on = s.loadout.includes(name)
    add({
      id: (on ? 'mentor.off.' : 'mentor.on.') + name, tier: 1, title: (on ? '收起' : '准备') + ' · ' + name,
      cost: s.loadout.length + '/2项', desc: '休整时改换导师招式。未准备的招式仍留在册中。',
      need: ctx.rest === false && '仅休整时可调换' || (!on && (unavailable(s, name) ? '当前主道或载体不支持' : s.loadout.length >= 2 && '先收起一项导师招式')),
      apply(n) { if (on) n.loadout = n.loadout.filter(v => v !== name); else insert(n.loadout, name) },
    })
  }
  for (const t of TEACHERS) {
    if (t.tier > ctx.tier) continue
    const id = 'mentor.' + t.id
    const seen = s.traits[id]
    const passed = s.traits[id + '.lesson'] || (t.id==='blade' && (has(s,'错拍回刀') || s.traits['已失去·错拍回刀']))
    const self = (ctx.early || s.early) && t.id === 'baiye'
    const label = self ? '独立研究' : t.source ?? (ctx.tier >= 13 ? '传承记录' : '引路人')
    const name = self ? '晶体与技法' : t.name
    if (!seen) {
      add({
        id: id + '.meet', title: name + ' · ' + label, tier: t.tier, desc: '查看课题，不授予能力。' + t.test,
        apply: n => mark(n, id),
      })
    } else if (!passed) {
      add({
        id: id + '.lesson', title: name + ' · ' + t.skill, tier: t.tier, give: t.skill, desc: t.effect,
        trial: label + ' · ' + name + '。' + t.test, apply: n => mark(n, id + '.lesson'),
      })
    } else if (!s.choice.master && !t.source && ctx.tier < 13 && inRoute(s, 'R2')) {
      add({
        id: id + '.master', tier: 5, title: '拜师 · ' + name, desc: '由一名主师监督修习。其他引路人仍可授课。师承秘传另需大成者亲授。',
        danger: '此后由' + name + '担任本门主师，不能改换，主道保持不变。',
        trial: '取得' + name + '本人、可核验的残魂或传承意识认可。复盘本门弱点，完成一轮有监督的修习，投影不能代替认可。',
        apply(n) { n.choice.master = name },
      })
    }
  }
  function lesson(id: string, tier: number, give: string, desc: string, trial: string, need?: Gate) {
    if (tier > ctx.tier || (!s.traits['mentor.' + id + '.lesson'] &&
      !(id==='blade' && (has(s,'错拍回刀') || s.traits['已失去·错拍回刀'])))) return
    const teacher = TEACHERS.find(t => t.id === id)!
    const title = id === 'baiye' && (s.early || ctx.early) ? '独立研究' : teacher.name
    add({ id: 'mentor.' + id + '.' + give, tier, title: title + ' · ' + give, give, desc, trial, need })
  }
  const blade = !s.nodes.includes('D3') && '需已掌握魔刃'
  const release = (s.vessel !== 'blade' || !s.nodes.includes('E2')) && '需刃内载体及魔灵觉醒'
  lesson('marvin', 4, '马文封禁资格', '可申请噬魔影封禁路线。入道仍需魔刃及合格载体。', '确认载体，封牢魔灵再演练开牢一刀，挥空也要花一行动重封。')
  if (s.route === 'shimo' && s.vessel === 'sealed') {
    lesson('marvin', 10, '一息开牢', '封禁中保留一次魔刃，释放后重封一轮，期间禁用本体低线处决。', '通过首刀挥空的险局，在敌方攻击前完成重封。', blade || !has(s, '马文封禁资格') && '先通过封禁课')
  }
  lesson('green', 6, '剥离黑球', '隔离友方供能后以黑球剥离目标魔能，失控时也会误吸同伴能量。', '先模拟一次误吸，再隔开医师供能，完整收束敌方外放能量。')
  if (s.route === 'duanhun') lesson('green', 7, '切核止势', '比较三核固定与灵活魂盘，取得超脱之境课题。', '斩断一条寄生链，在传播到第二名宿主前停手。轮换青钢与斩魂核各一次。', !inRoute(s, 'R3') && '先学借痕断续')
  if (s.route === 'shimo') lesson('elder', 6, '锚点复核', '移动过的物品按当前位置落点，不延长接触有效期。', '标记两枚锚点，移动其中一枚，舍弃被封锁的落点完成换位。', !inRoute(s, 'R3') && '先学触碰换位')
  if (s.route === 'pokong') lesson('cang', 7, '高线演练', '演练换目标连杀和主动停刀，不自动增加斩杀线。', '选对第一个可斩目标，接连换目标后在友军入阵时收手。', blade || !inRoute(s, 'R5') && '先学连续魔刃')
  lesson('huna', 10, '青影化身资格', '取得形态候选资格，仍须练满强化Ⅴ，在战斗形态位正式替换。', '通过体魄承压、五体分流和八次有效傲歌塑形考核。收回化身不补充当前法力。', !s.nodes.includes('B3') && '先学傲歌塑形')
  lesson('akas', 11, '群战青影王资格', '获得群战改造资格，仍需单独完成极限唤醒。', '分别独战强者、独守城门，复盘个人主动和对群被动两类奥义的得失。', !s.traits['完全唤醒'] && '先完全唤醒青影王')
  lesson('simon', 6, '虚弦照隙', '由外放魔灵实射或佯射，出箭时可受反击。', '比较实射与诱骗闪避，只在有掩护时拉弓。', release)
  lesson('simon', 7, '弓影接力', '外放魔灵实射后与本体换位，同一时刻只有一个落点。', '利用魔灵出箭后的短暂实体窗口换位，不留下第二具魔灵。', release || !has(s, '虚弦照隙') && '需虚弦照隙')
  lesson('barn', 11, '一刀考核', '宣告后对方才得到替身，可放弃攻击保留魔灵，每世界一次。', '区分出刀前的替身与宣告后出现的替身，只对后者收刀。', blade || !['sealed', 'blade'].includes(s.vessel) && '当前不能释放魔刃')
  lesson('baiye', 7, '战斗义肢', '用傲歌晶体接替受损肢体，恢复基本动作。', '用灵影线与晶体层接合模拟断臂，在受击后仍能握刀并主动卸除。', (!s.nodes.includes('C1') || !s.nodes.includes('C2')) && '先学晶体层和灵影线')
  lesson('blade', 13, '断后收势', '预设同伴呼唤与撤退点。复演不能授予魔影，也不能消除不可逆刀魔化。', '复演末代刀魔与同行者的记录。面对不间断追击，约定撤退信号，听到信号后主动收势，掩护最后一人离开。独行者护送原件信匣。')
}

// 只开放无主干依赖的副修课。星图、魂盘、主道、奥义、任务用技和转化前提不会成为材料。
const MATERIALS = ['适应之力', '灵魂感电强化', '时·支配者', '同影分守', '高压晶枪', '剥离黑球', '回星穿阵', '战斗义肢', '错拍回刀', '封刃听息', '一刀考核', '弓影接力']
const SECRETS = ['溶解之兆', '融合魔心', '极限吞噬']
export function secretDays(s: MiefaState, name: string) {
  return Math.max(0, val(s, '秘传截止·' + name) - s.day)
}
function sacrifice(s: MiefaState, name: string) {
  s.learned = s.learned.filter(n => n !== name)
  s.slots = s.slots.filter(n => n !== name)
  s.loadout = s.loadout.filter(n => n !== name)
  mark(s, '已失去·' + name)
  delete s.choice.material
}
function secretCourses(s: MiefaState, ctx: MiefaContext, add: Stage) {
  const candidates = MATERIALS.filter(n => has(s, n) && !pinned(s, n) && !s.traits['任务锁定·' + n])
  const priceOf = (name: string) => name + (TABLET_SKILLS.includes(name) ? '（已投入10碑点）' : '（导师课业）')
  const usable = (name: string) => candidates.includes(name) && !s.slots.includes(name) && !s.loadout.includes(name)
  const active = SECRETS.filter(n => secretDays(s, n) > 0)
  SECRETS.forEach((name, i) => {
    const count = val(s, '受教次数·' + name)
    const days = secretDays(s, name)
    const prior = s.choice.master || '持有该秘传的大成灭法者'
    const ready = days ? '剩余' + days + '自然日' : count ? '重修' : '亲授'
    add({
      id: 'secret.lesson.' + i + '.' + (count + 1), title: name + ' · ' + ready, tier: 11,
      desc: ['拆解一项副修以滋养主体。', '融合两项副修，结果有两种可能。', '牺牲一项副修，突破主体的成长上限。'][i]
        + '亲授后保留15自然日，不可升级。已完成的转化不随秘传消失。',
      need: days ? '有效至第' + val(s, '秘传截止·' + name) + '日开始前'
        : !inRoute(s, 'R5') && '先完成本道终极' || !pass(s, 11) && '先完成巅峰绝强传承任务',
      trial: '请由' + prior + '亲授「' + name + '」，核对实体、残魂、传承意识或可验证的本次亲授记录。须说明可牺牲项和不可逆后果，影像与碑文无效。',
      apply(n) {
        n.traits['秘传截止·' + name] = n.day + 15
        n.traits['受教次数·' + name] = count + 1
        n.choice['秘传师承·' + name] = prior
        n.traits['亲授日·' + name] = n.day
      },
    })
  })
  if (!active.length) return
  const first = s.choice.material
  if (first) add({
    id: 'secret.clear', title: '取消选材 · ' + first, tier: 11, desc: '清空预选，不消耗能力，也不改变有效期。',
    apply(n) { delete n.choice.material },
  })
  if (!usable(first)) {
    for (const name of candidates) add({
      id: 'secret.pick.' + name, title: '预选副修 · ' + name, tier: 11, desc: priceOf(name) + '。只作预选，可无损取消。',
      need: !usable(name) && '先在休整时停用或收起这项能力', apply(n) { n.choice.material = name },
    })
    return
  }
  const warning = (second = '') => '永久失去' + priceOf(first) + (second ? '与' + priceOf(second) : '')
    + '，无主干依赖，投入不退，原课程不可再次领取。剩余有效期不影响已完成的转化。'
  if (active.includes('融合魔心')) {
    for (const second of candidates.filter(n => n !== first)) {
      add({
        id: 'secret.fuse.' + first + '.' + second, title: '融合魔心 · ' + first + '与' + second, tier: 11,
        desc: '可能获得晶壳回声（傲歌强度＋8%）或裂刃回声（青钢影燃能＋5%）。同名结果只结算一次。',
        danger: warning(second), need: !usable(second) && '先停用或收起第二项',
        apply(n) {
          // 相同角色、课业、世界与材料产生相同结果，交换顺序或重新打开页面不重掷。
          const seed = [first, second].sort().join('/') + ctx.world + val(n, '受教次数·融合魔心')
          const roll = [...seed].reduce((sum, char) => Math.imul(sum ^ char.charCodeAt(0), 16777619), 0)
          const shield = ((roll >>> 8) & 1) === 1
          const name = shield ? '晶壳回声' : '裂刃回声'
          const key = '增幅·' + (shield ? '傲歌' : '青钢影')
          sacrifice(n, first)
          sacrifice(n, second)
          if (!has(n, name)) {
            learn(n, name)
            n.traits[key] = val(n, key) + (shield ? 8 : 5)
          }
          n.choice['融合·' + first + '与' + second] = name
        },
      })
    }
  }
  const targets = ['青钢影']
  if (s.nodes.includes('B3')) targets.push('傲歌')
  if (s.king > 0) targets.push('青影王')
  if (s.route) targets.push(ROUTES[s.route])
  for (const name of active.filter(n => n !== '融合魔心')) {
    for (const target of targets) {
      const dissolve = name === '溶解之兆'
      const key = (dissolve ? '增幅·' : '突破·') + target
      add({
        id: 'secret.use.' + name + '.' + first + '.' + target, tier: 11, title: name + ' · ' + first + ' → ' + target,
        desc: dissolve ? '主体增幅＋3%，不直接升级。' : '主体成长上限＋5%。至强后可消耗1精炼点修满这份额度，当前强度不变。',
        danger: warning(), apply(n) {
          sacrifice(n, first)
          n.traits[key] = val(n, key) + (dissolve ? 3 : 5)
          n.choice['转化·' + first] = name + ' → ' + target
        },
      })
    }
  }
}

const SOUL_TEXT: Record<string, string> = {
  青钢: '燃能额度提高20%，按实际燃烧结算一次。',
  疾速: '一次位移可多走一段，下一次位移消耗翻倍。',
  斩魂: '命中对应肉身且灵魂占优时，干涉该部位的魂体连接。',
  刃灵: '围攻中击杀同阶者逐次强化，最多三层，脱战清空。',
  黑暗: '稳定环境切换一轮后加强体魄与防御，移动速度降低93%至95%。',
  落雷: '只提升雷抗，不提供落雷攻击。',
  噬暗: '豁免30%所受伤害，换出后失效。',
}
const START_CORES = ['青钢', '疾速', '斩魂', '刃灵']
function rawCores(s: MiefaState) {
  return [...START_CORES, ...['黑暗', '落雷'].filter(n => s.traits['魂核·' + n])]
    .filter(n => !s.traits['剥离·' + n])
}
export function activeSoulCores(s: MiefaState): string[] {
  if (s.route !== 'duanhun' || !inRoute(s, 'R2')) return []
  if (s.choice.deck === '超脱') return ['青钢', '斩魂', s.choice.third].filter(Boolean)
  if (s.choice.deck === '灵活') return ['青钢', '斩魂', '噬暗']
  return rawCores(s).filter(n => n !== '刃灵' || has(s, '刃灵苏醒'))
}
export function soulSlots(s: MiefaState) {
  if (s.choice.deck === '超脱') return { used: 12, max: 12 }
  if (s.choice.deck === '灵活') return { used: val(s, '滋养魂核'), max: 5 }
  const used = rawCores(s).reduce((v, n) => v + (s.traits['魂核强化·' + n] ? 3 : 1), 0)
    + val(s, '滋养魂核') * 3
  return { used, max: 6 + val(s, '魂盘扩容') }
}
function reshape(s: MiefaState, deck: string, third = '') {
  // 一次清算旧盘，不把旧三槽强化、常驻滋养叠到新主位上。
  for (const name of rawCores(s)) {
    if (s.traits['魂核强化·' + name]) mark(s, '旧盘强化·' + name)
    delete s.traits['魂核强化·' + name]
  }
  s.traits['旧盘滋养'] = val(s, '滋养魂核')
  s.traits['滋养魂核'] = deck === '超脱' ? 5 : 0
  s.choice.deck = deck
  s.choice.third = third
  s.choice.soul = '青钢'
}
function soulStudy(s: MiefaState, ctx: MiefaContext, add: Stage, first: Gate, second: Gate) {
  const { used, max } = soulSlots(s)
  const free = max - used
  const soul = s.choice.soul || '青钢'
  const count = (s.choice.deck === '灵活' ? '滋养副位' : '魂盘') + ' ' + used + '/' + max
  const active = activeSoulCores(s)
  for (const name of active) add({
    id: 'soul.use.' + name, tier: 5, title: name + '魂核' + (soul === name ? ' · 已主修' : ' · 设为主核'), cost: count,
    desc: SOUL_TEXT[name], need: soul === name && '仅一颗主核生效' || ctx.rest === false && '战斗中请通过战斗行动切核',
    apply(n) { n.choice.soul = name },
  })
  if (!inRoute(s, 'R5')) return
  if (!s.choice.deck) {
    const stage = !pass(s, 9) && rite(9)
    add({
      id: 'soul.blade', title: '苏醒 · 刃灵魂核', tier: 9, give: '刃灵苏醒', cost: count, need: stage || s.traits['剥离·刃灵'] > 0 && '先复装刃灵',
      desc: SOUL_TEXT['刃灵'] + '宗师Lv.70或通过破绽考核。', trial: rank(ctx) >= 70 ? undefined : masteryTest,
    })
    for (const name of ['黑暗', '落雷']) {
      if (s.traits['魂核·' + name]) continue
      add({
        id: 'soul.buy.' + name, tier: 9, title: '刻入 · ' + name + '魂核', desc: SOUL_TEXT[name],
        need: first || free < 1 && '还需一格魂槽', cost: count + ' · 需1魂槽', points: 1,
        apply: n => mark(n, '魂核·' + name),
      })
    }
    const expanded = val(s, '魂盘扩容')
    if (max < 12) {
      for (const amount of [3, 4]) {
        if (expanded && amount === 4) continue
        const gain = Math.min(amount, 12 - max)
        add({
          id: 'soul.expand.' + max + '.' + gain, tier: 10, title: '魂核拓展 · ' + max + ' → ' + (max + gain),
          desc: '最多十二格。' + (expanded ? '补齐外围槽位，原核完整保留。' : '提交真实体力400证明或通过承压试炼。'),
          trial: '保持现有魂核稳定，逐个载入' + gain + '道压力。' + (amount === 4 ? '额外承受一次完整魂压回流。' : '卸压时不得伤及原核。'),
          need: second, points: 10, cost: count, apply(n) { n.traits['魂盘扩容'] = expanded + gain },
        })
      }
    }
    if (!s.traits['滋养魂核']) add({
      id: 'soul.feed', title: '滋养魂核', tier: 10, points: 20, cost: count + ' · 需3魂槽',
      desc: '常驻，主核强度提高20%，不占主位。不与重塑后的滋养重复计算。',
      need: second || free < 3 && '需三格空魂槽', apply: n => mark(n, '滋养魂核'),
    })
    const stripped = val(s, '剥离次数')
    for (const name of [...START_CORES, '黑暗', '落雷']) {
      const key = '魂核强化·' + name
      const removed = '剥离·' + name
      const size = s.traits[key] ? 3 : 1
      if (s.traits[removed]) {
        add({
          id: 'soul.restore.' + name, tier: 9, title: '复装 · ' + name, desc: '复装原核和已支付的强化，不再扣点。', cost: count,
          need: first || free < size && '需要' + size + '格空魂槽', apply(n) { delete n.traits[removed] },
        })
        continue
      }
      if (!rawCores(s).includes(name)) continue
      if (!s.traits[key] && active.includes(name)) add({
        id: 'soul.strengthen.' + name, tier: 10, title: '强化 · ' + name + '魂核', points: 10, cost: count,
        desc: '由一格增为三格，此核强度提高20%。', need: second || free < 2 && '强化需要额外两格',
        apply: n => mark(n, key),
      })
      if (name === '青钢' || name === '斩魂') continue
      add({
        id: 'soul.strip.' + name, tier: 9, title: '剥离 · ' + name, points: 10, cost: count,
        desc: '保留配方和已投入强化，腾出' + size + '格。可复装，已剥离' + stripped + '/6次。',
        need: first || stripped >= 6 && '六次机会已用完' || soul === name && '先切换主核',
        apply(n) { mark(n, removed); n.traits['剥离次数'] = stripped + 1 },
      })
    }
    if (ctx.tier < 11) return
    if (!s.traits['比盘']) add({
      id: 'soul.compare', title: '对照两种魂盘', tier: 11, need: !pass(s, 11) && '先完成巅峰绝强传承任务',
      desc: '超脱固定青钢、斩魂和自选第三核，十二槽集中滋养。灵活盘保留青钢、斩魂、噬暗，并以五副位逐步强化。',
      trial: '分别演练三核重塑和主副盘。对照无法换核的损失、主副盘的培养时间，验证断魂影EX强度。',
      apply(n) { mark(n, '比盘'); mark(n, '断魂影EX') },
    })
    const danger = '永久替换旧盘，旧核和已付强化只存档，不能叠加或换回。'
    for (const name of active.filter(n => n !== '青钢' && n !== '斩魂')) add({
      id: 'soul.transcend.' + name, tier: 11, title: '超脱之境 · 第三核选' + name, give: '超脱之境', cost: count,
      desc: '青钢、斩魂、' + name + '固定。外围重塑为十二格滋养，三核仍能单独切换。',
      trial: '凭吉莉安的传承，通过十二槽重塑考核，将三颗选定魂核移到中心，承受外围滋养的全部压力。',
      need: !s.traits['比盘'] && '先对照魂盘并验证断魂影EX' || !has(s, '切核止势') && '先完成吉莉安切核课' || max < 12 && '需要十二魂槽',
      danger, apply: n => reshape(n, '超脱', name),
    })
    add({
      id: 'soul.flex', tier: 12, title: '灵活路线 · 主副魂盘', give: '主副魂盘', desc: '主位切换青钢、斩魂或噬暗。每级灵魂考核开一副位。',
      trial: '分别识别魂体、寄生源和复生媒介，选其中一项干涉，其余两项保持完好。',
      need: !s.traits['比盘'] && '先对照两种魂盘' || !pass(s, 12) && '先完成至强传承任务',
      danger, apply: n => reshape(n, '灵活'),
    })
  }
  if (s.choice.deck === '灵活' && used < 5) add({
    id: 'soul.support.' + (used + 1), title: '滋养副位 · 第' + (used + 1) + '颗', tier: 12, cost: count,
    desc: '此后所有主核强度共提高' + (used + 1) * 20 + '%，面板仅计一次。',
    trial: '验证灵魂强度达到' + (used + 1) * 300 + '或通过同级灵魂压力考核，轮换三主核不失衡。',
    apply(n) { n.traits['滋养魂核'] = used + 1 },
  })
  if (!s.choice.deck || ctx.tier < 13) return
  for (const [name, effect] of [['魂裂', '分开两个共生魂体'], ['魂噬', '吞掉一个无主魂壳'], ['魂灭', '毁掉被斩部位的因果']]) {
    if (!s.choice.limitTopic && !s.choice.limit) add({
      id: 'soul.limit.' + name, title: '终境研究 · ' + name, tier: 13, desc: effect + '。无上之境完成实证后才实授。',
      danger: '永久选择一个终境课题。', need: !pass(s, 13) && '先完成巅峰至强传承任务',
      trial: '找出灵魂结构中允许干涉的部分，验证如何' + effect + '，不连累无关对象。',
      apply(n) { n.choice.limitTopic = name },
    })
    if (s.choice.limitTopic === name) add({
      id: 'soul.finish.' + name, title: '断魂终境 · ' + name, tier: 14, give: name, desc: effect + '。须实际命中所对应的部位。',
      trial: '在无上之境实战中' + effect + '，确认命中范围和代价。',
      apply(n) { n.choice.limit = name },
    })
  }
}

const PREVIEW = {
  daomo: '复演二代刀魔硬挡、后撤和错拍三局。对照中断与成功的顺序，缺失战报时用残碑。临时魂雷不得带出。',
  duanhun: '模拟黑暗核的迟滞、落雷核的抗性以及占三格的滋养核。核对现有魂槽，不实际装核。',
  pokong: '在断桥上放弃一次追击，折返接住伤员，确认起点仍有退路。',
  shimo: '标记接触过的活物，先取得同伴同意，再验证敌方对抗。未接触者无效。',
  jizhi: '从一次真实受挫中找出第二种修正方法。重复击倒同一弱敌与回放均不算。',
}
function routeStudy(s: MiefaState, ctx: MiefaContext, add: Stage) {
  const r = s.route!
  const formed = inRoute(s, 'R5')
  const first = !pass(s, 9) && rite(9) || !s.traits['已开页·revenge'] && '先用复仇之魂打开进阶第一页'
  const second = first || val(s, '已开页·revenge') < 2 && '先用第二枚复仇之魂打开进阶第二页'
  if (formed && ctx.tier >= 8 && !s.traits['拓本·' + r]) add({
    id: 'path.preview.' + r, title: ROUTES[r] + ' · 拓本预演', tier: 8, trial: PREVIEW[r], need: !pass(s, 8) && rite(8),
    desc: PREVIEW[r] + '只保存演练记录。', apply: n => mark(n, '拓本·' + r),
  })
  if (r === 'duanhun') {
    soulStudy(s, ctx, add, first, second)
    return
  }
  if (!formed) return
  if (r === 'daomo') {
    daomoStudy(s,ctx,add,first,second)
    return
  }
  const next = (tier: number, give: string, desc: string, trial: string, need?: Gate, points = 0, apply?: Step['apply']) => {
    if (tier > ctx.tier + 1) return
    add({
      id: 'path.' + r + '.' + give, tier, title: give, desc, trial, give, apply, points,
      need: need || !pass(s, tier) && '先完成' + TIERS[tier] + '传承任务',
    })
  }
  if (r === 'pokong') {
    next(9, '截阵三步', '预留三个落点，每斩一名有效目标开放下一步。救援落地时可代挡一次。', '从三个落点中连续切入两次，再放弃最后一斩保护人质。', first, 1)
    next(10, '破空止步', '落点被封时舍弃一层连斩，原地收势，每战一次。', '接近被封落点，在踩中陷阱前收势。', second, 10)
    next(11, '单体逼位', '对手主动跨越留隙落点后可折返一次，不计斩杀。', '独战无援军的强敌，让它主动跨过已标记的落点，再折返救人。')
    next(12, '连斩精通', '连续斩杀上限提高至75%。只有真实且不同的同阶目标能续杀。', '用三名不同敌人验证追斩顺序，在中断时一次性结算休眠。', !s.traits['魔刃提升'] && '先完成魔刃进阶')
    next(13, '满线追斩', '上限升至100%。基础30%，每次有效续斩＋10个百分点，至少七次才满线。', '连续换目标，避开友军与幻象，完成七次有效斩杀后主动停刀。', !has(s, '连斩精通') && '先完成连斩精通')
    next(14, '双层切入', '在不同空间层记录两端，命中前只选一处落地，仍须检查魔刃休眠。', '跨两个空间层追击，落地前舍弃一个端点，不重复命中。', !has(s, '满线追斩') && '先完成满线追斩')
  }
  if (r === 'shimo') {
    next(9, '活物锚点', '接触过的活物也能标定。友方须同意，敌方要通过对抗，封锁区无效。', PREVIEW.shimo, first, 1)
    next(10, '界斩', '承受暗雷后斩开目标边界。需要持续维持暗渊闪。', '连续承受三轮高强度暗雷，贴近封闭边界后完成一斩并安全撤回。', second || !s.slots.includes('暗渊闪') && '需选暗渊闪并保持启用', 10)
    const sealed = s.vessel === 'sealed'
    if (s.vessel === 'full') next(12, '灰烬蔓延', '放弃一次回身护盾，将处决余烬传给相邻低血目标，每战一次，不能继续传递。', '在密集敌阵中只蔓延到一名低血目标，主动切断延伸，避开伤员。')
    if (sealed) {
      next(13, '开牢换位', '遭致命锁定时开牢换位，优先存续。若转完全内吞会失效。', '模拟一次致命锁定，在重封前换位自救并及时收回魔灵。')
      next(14, '封禁精通', '每世界一次隔绝魔灵反噬，仍须在开牢后重封。', '遭遇一次魔灵反噬，主动隔绝，重封前保护同伴。', !has(s, '开牢换位') && '先学开牢换位')
    } else if (s.vessel === 'half' || s.vessel === 'full') {
      next(13, '要害重构', '借内吞余力重构一处要害。与封禁路线的开牢换位互斥。', '模拟要害破损，用内吞能量临时重构，不能召出第二个魔灵。')
      next(14, '余烬精通', '每世界一次将灰烬蔓延用于远端低血目标，仍不允许递归。', '以彻底内吞状态护住撤退点，精准处决远端敌人并截断余烬。', !has(s, '灰烬蔓延') && '需完全内吞并掌握灰烬蔓延')
    }
  }
  if (r === 'jizhi') extreme(s, ctx, add, first, second)
}

function daomoStudy(s:MiefaState, ctx:MiefaContext, add:Stage, first:Gate, second:Gate) {
  const courses = [
    ['每战一次，先付一层斩势迎雷。实挡后下一刀对原目标最多削去其生命上限8%的护盾。',
      '二代刀魔战例。先辨敌方魂雷或雷属性直击，排除友军引雷和持续电弧。预付一层势，实挡后反斩原目标。'],
    ['每战一次，两层势、8%最大法力、6点刀魔化。压制敌对灵魂领域对一人的下一次脉冲。',
      '识别敌对灵魂领域，区分可压制脉冲与剧情封锁。只护送一人，再自行应对第二次脉冲。'],
    ['以打断换额外削盾，上限为敌方生命上限12%。承雷与破壁同手取高。',
      '双层屏障课。第一道破碎时辨认引爆，决定留势护送还是破壁。禁止把削盾溢出计入生命。'],
    ['每战一次，替身出现时舍一层势，下一手仅可回鞘或对核实后的原身续刀。完成知其名。',
      '魔灵对峙。用自己修过的撤离钟验明身份。两件成品中找出装反的簧片并亲手修正，敲出原节拍。猜错重做。'],
    ['战前在第三声钟登记撤离信号。信号只提醒，必须亲手收势。',
      '与同行者约定撤离信号。独行者可校准信匣上的响铃。辨出伪造信号，在真信号后主动撤退。'],
    ['护送两名登记对象，共挡一次拦截，成功后本战不能再借刃。',
      '门两边都有求援者。登记同一路上的两名撤离者，共用一次开路，放弃追击。'],
  ]
  const i=daomoSkills.findIndex(name=>!has(s,name))
  if(i<0||ctx.tier<8+i)return
  const tier=9+i, give=daomoSkills[i]
  const price=i===0?1:i===1?10:0
  const offset=i<2?Math.min(price,s.daomo?.credits?.[i]??0):0
  const lock=!s.traits['拓本·daomo']&&'先复演二代刀魔拓本' || (i===0?first:i===1?second:undefined) ||
    !pass(s,tier)&&'先完成'+TIERS[tier]+'传承任务'
  if(i===3&&!s.done.includes('daomo.repair')) {
    add({id:'daomo.repair',tier,need:lock,title:'知其名 · 修钟',desc:'亲自修好撤离钟，不需要副职业。修好后再与魔灵对峙。',
      trial:'对照自己留下的记录，亲手拆开撤离钟，校正簧片，敲出两短一长并留下修理痕迹。只辨认不动手不算修好。'})
    return
  }
  add({id:'path.daomo.'+give,tier,give,title:give,desc:courses[i][0],trial:courses[i][1],need:lock,
    points:price-offset,cost:offset?'原道抵扣'+offset+'碑点':undefined,
    apply(n){if(offset&&n.daomo?.credits)n.daomo.credits[i]=0}})
}

export function techniqueLimit(s: MiefaState): number {
  // 技法破限只解除职业附加的个人上限，技能栏的普通品质与训练费用照旧。
  if (has(s, '技法破限')) return 0
  return val(s, '技法初始上限') + val(s, '技法上限增量')
}
function extreme(s: MiefaState, ctx: MiefaContext, add: Stage, first: Gate, second: Gate) {
  const focus = s.choice.focus
  const level = ctx.skillLevels?.[focus] || (ctx.skills.includes(focus) ? 1 : 0)
  const missing = !focus || !level ? '需恢复原先绑定的核心技法' : undefined
  const origin = focus + ' · 实修' + level + '级 / ' + (techniqueLimit(s) ? '可修' + techniqueLimit(s) + '级。' : '已解除个人上限。')
  add({
    id: 'path.review', tier: 9, title: '拆招复盘 · 第二次破限', desc: origin + '增加5级可修上限，保留当前等级。',
    trial: '从三个不同的真实败因中找出可重复修正的一处，实战验证新角度。', need: first || missing, give: '拆招复盘', points: 1,
    apply(n) { n.traits['技法上限增量'] = val(n, '技法上限增量') + 5 },
  })
  const options = [...new Set(ctx.skills)].filter(n => n !== focus && /刀|剑|枪|戟|斩|拳|格斗|近战|技法|刺击|棍/.test(n)
    && !['魔刃', '至尊锋刃', '断魂一刃', '连续魔刃', ...s.sealed].includes(n))
  // 改绑只迁移修行方向。每门技法的上限与破限额各自保存，不能靠来回改绑刷新。
  for (const other of options) {
    const initial = val(s, '个人上限·' + other) || (ctx.skillLevels?.[other] ?? 1) + 10
    const extra = val(s, '个人破限·' + other)
    const swap = s.choice.pair === other
    add({
      id: 'path.rebind.' + val(s, '改绑次数') + '.' + other, tier: 7, title: '改绑技法 · ' + other,
      desc: origin + (has(s, '技法破限') ? '已解除个人上限，技能训练仍独立结算。' : '新技法可修' + (initial + extra) + '级。'),
      need: swap && !level && '先恢复合招的另一门技法',
      trial: '以' + other + '完成一次独立课题。记录两种不同的失败，实战验证修正。若已有合招或终境资格，须再次验证对应招式。',
      danger: '原技法退出定式，保留投入。新技法沿用自身实修与破限额度，不能复制原技法的等级或上限。' + (swap ? '两门合招技法交换主次。' : ''),
      apply(n) {
        n.traits['个人上限·' + focus] = val(n, '技法初始上限')
        n.traits['个人破限·' + focus] = val(n, '技法上限增量')
        n.traits['技法初始上限'] = initial
        n.traits['技法上限增量'] = extra
        n.traits['改绑次数'] = val(n, '改绑次数') + 1
        if (swap) n.choice.pair = focus
        n.choice.focus = other
      },
    })
  }
  for (const other of options.length ? options : ['']) add({
    id: 'path.combine.' + other, tier: 10, title: '极之影合招 · ' + (other || '待选第二技法'), points: 10, give: '极之影合招',
    desc: origin + '从两门技法中提取一个共同动作，一次只判一个破绽。', need: second || missing || !other && '需另一门已实修的技法',
    trial: '将' + focus + '与' + other + '中相同的发力动作拆出，以同一次出手完成两种修正，不能重复结算。',
    apply(n) { n.choice.pair = other },
  })
  add({
    id: 'path.unify', tier: 11, title: '合招归一', give: '合招归一', desc: origin + '记录合招实修来源，不复制技能经验或重复加成。',
    trial: '在同一场交锋内，让核心技法承接第二技法的共同动作，舍弃一段重复增益。',
    need: missing || !s.slots.includes('极之影合招') && '请先刻入并启用极之影合招' || !ctx.skills.includes(s.choice.pair) && '需恢复第二技法',
    apply(n) { n.traits['合招实修'] = Math.max(level, ctx.skillLevels?.[n.choice.pair] ?? 1) },
  })
  add({
    id: 'path.break', tier: 12, title: '越过普通上限', give: '技法破限', desc: origin + '以指定技法进入绝对极限准备，不改变青钢影的核心路径。',
    trial: '同一核心动作在不同强敌面前完成三次修正，验证接近一般极限时的稳定性。',
    need: missing || !has(s, '拆招复盘') && '先完成拆招复盘' || !pass(s, 12) && '先完成至强传承任务',
  })
  if (ctx.tier < 13 || !has(s, '技法破限')) return
  const proofs = ['无上力量', '无上敏捷', '无上体力', '无上智力', '深渊之心', '元素之眼', '顶峰之路', '极致调和石']
  for (const [i, item] of proofs.entries()) {
    if (s.traits['极境·' + item] || s.traits['绝对极限晋升']) continue
    add({
      id: 'path.proof.' + i, tier: 13, title: '绝对极限 · ' + item, desc: i < 4 ? '核对无上属性80资格，普通六维不能替代。' : '取得不可重复提交的专属凭证，晋升时核销。',
      trial: i < 4 ? '在取得无上体质资格后，通过' + item + '80的独立考核。普通属性记录无效。' : '取得' + item + '，证明来源和所有权，将其封入本次晋升专用的凭证。',
      need: !pass(s, 13) && '先完成巅峰至强传承任务', apply: n => mark(n, '极境·' + item),
    })
  }
  const lack = proofs.filter(item => !s.traits['极境·' + item])
  if (!s.traits['绝对极限晋升']) add({
    id: 'path.ascend', tier: 14, title: '绝对极限 · 晋升', desc: origin + '验证四项无上凭证，核销四件专用物。晋升后再取星界力量。',
    need: missing || lack.length > 0 && '缺' + lack.join('、'), danger: '消耗深渊之心、元素之眼、顶峰之路、极致调和石四份专用凭证，晋升不可逆。',
    trial: '在无上之境以四项凭证和四件晋升物完成极致调和，保留原有技法修行记录。',
    apply(n) { for (const item of proofs.slice(4)) delete n.traits['极境·' + item]; mark(n, '绝对极限晋升') },
  })
  if (s.traits['绝对极限晋升']) add({
    id: 'path.cosmos', tier: 14, title: '掌握星界力量', give: '技法绝对极限', desc: origin + '具备切断已查明关联的资格。',
    trial: '晋升后取得星界力量，再用核心技法验证因果斩切。不得使用晋升前的材料替代。', need: missing,
  })
  if (has(s, '技法绝对极限')) add({
    id: 'path.link', tier: 14, title: '断契留人', give: '断契留人', desc: '仅能切已查明的契约关联。救下当事人会失去沿此契约反追的证据。',
    trial: '查明契约媒介、受益者与承受者，明确放弃反追证据，斩断关联且不伤宿主。', need: missing,
  })
}

// 只允许验证后代可以安全使用的自研变体，始终排除本体、秘传和先代原版。
function research(s: MiefaState, ctx: MiefaContext, add: Stage) {
  if (!s.route || !inRoute(s, 'R5')) return
  const r = s.route
  const source = { duanhun: '借痕断续', pokong: '留隙', shimo: '触碰换位', jizhi: '定式', daomo:'斩压' }[r]
  const key = '研究·' + r
  const version = source + '·自研版'
  if (!s.choice[key]) add({
    id: 'research.start.' + r, title: '立项 · ' + version, tier: 14, desc: '选择本人已实修的主道动作，改良一个环节。只验证本人有权传授的新版本。',
    need: !pass(s, 14) && '先完成无上传承任务' || !inRoute(s, 'R3') && '需本道第二招',
    trial: r==='daomo'?'将斩压的截断变为保护撤离者的警示。只能改动自己的招式，不得传授不可逆风险、先代战技或结局。':'为' + source + '设计一项自己的改动，核实传授权属。不得改写新人青钢影、青影王或转录先代秘传。',
    apply(n) { n.choice[key] = version },
  })
  else {
    const status = '去向·' + version
    const proof = '验证·' + version
    if (!s.traits[proof]) add({
      id: 'research.verify.' + r, tier: 14, title: '验证 · ' + version, desc: '同一世界内各记录一次成功、失效与代价。完成后本道额外增强3%，不会改动原始传承。',
      trial: '在同一个世界的一项实际委托中验证' + version + '。提交一次成功、一次失效和一次付出代价的记录，三方面齐全才算通过。',
      apply(n) {
        mark(n, proof)
        n.choice['实证·' + version] = ctx.world
        const key = '增幅·' + ROUTES[r]
        n.traits[key] = val(n, key) + 3
      },
    })
    else if (!s.choice[status] || s.choice[status] === '私人笔记') {
      for (const mode of ['私人笔记', '低阶传本', '正式刻碑']) {
        if (s.choice[status] === mode) continue
        const privateOnly = mode === '私人笔记'
        add({
          id: 'research.record.' + r + '.' + mode, title: mode + ' · ' + version, tier: 14,
          desc: privateOnly ? '只留个人研究记录。日后可再决定是否传授。' : mode === '低阶传本' ? '只留下安全的低负荷练习，保留完整版本的个人笔记。' : '记录经过验证的完整改良课题，原始传承保持不变。',
          need: !privateOnly && !has(s, '能力铭刻') && '需先在碑上取得能力铭刻权限',
          danger: privateOnly ? undefined : '仅传授本人的改良内容，同一版本只可选择一种传授方式。'+(r==='daomo'?'低阶只传格挡和收刀，不能授予先代战技、不可逆代价或清醒资格。':''),
          apply(n) { n.choice[status] = mode },
        })
      }
    }
  }
}
