import { describe, expect, it } from 'vitest'
import { miefaAfterRank, miefaGate, newMiefa, type MiefaContext, type MiefaRoute, type MiefaState } from './miefa'
import { miefaAwakenings, miefaLessons } from './miefaProgress'
import {
  activeSoulCores, heritageActions, heritageBonuses, heritageSkillActive, heritageStatBonus, secretDays,
  soulSlots, tabletCapacity, techniqueLimit,
} from './miefaHeritage'

const context = (tier = 14): MiefaContext => ({
  tier, level: tier * 10, world: '试炼场', round: 8, skills: ['刀术专精', '近战宗师'],
  skillLevels: { 刀术专精: 8, 近战宗师: 65 }, native: { str: 60, agi: 50, int: 48, con: 65 },
})
function fixture(route: MiefaRoute = 'duanhun', tier = 14) {
  const s = newMiefa()
  s.route = route
  s.eligible = true
  s.vessel = route === 'shimo' ? 'half' : 'blade'
  s.done = Array.from({ length: Math.max(0, tier - 6) }, (_, i) => 'tier.' + (i + 7))
  s.nodes = ['A0', 'B3', 'C1', 'C2', 'F2', 'D2', route + '.R2', route + '.R3', route + '.R5']
  s.qing = 85
  s.qStage = 10
  s.day = 40
  s.traits = { strong: 2, revenge: 2 }
  s.points = 160
  return s
}
function find(s: MiefaState, id: string, ctx = context()) {
  return heritageActions(s, ctx).find(a => a.id === id)
}
function take(s: MiefaState, id: string, ctx = context()) {
  const a = find(s, id, ctx)
  expect(a, id).toBeDefined()
  expect(a!.lock, id).toBeFalsy()
  if (a!.trial) {
    const clone = structuredClone(s)
    a!.apply(clone)
    expect(clone, '未通过试炼时不得扣费或授技 ' + id).toEqual(s)
    s.done.push(id)
  }
  a!.apply(s)
  return s
}
function steps(s: MiefaState, ...ids: string[]) {
  for (const id of ids) take(s, id)
  return s
}
const pages = ['tablet.page.revenge1', 'tablet.page.revenge2']
const runes = ['tablet.page.strong1', 'tablet.page.strong2']

describe('传承行动的前置、碑点、槽位与替换', () => {
  it('未入门、仅预览均无发放。所有路线列出的选项稳定且不修改传承', () => {
    const empty = newMiefa()
    expect(heritageActions(empty, context())).toEqual([])
    empty.nodes.push('A0')
    expect(heritageActions(empty, context())).toEqual([])
    for (const route of ['duanhun', 'pokong', 'shimo', 'jizhi'] as const) {
      for (let tier = 1; tier <= 14; tier++) {
        const s = fixture(route, tier)
        const saved = structuredClone(s)
        const ids = heritageActions(s, context(tier)).map(a => a.id)
        expect(new Set(ids).size).toBe(ids.length)
        expect(s).toEqual(saved)
      }
    }
  })
  it('八阶教学只授一项，九阶并入九格，等效承压再开十格', () => {
    const s = fixture('duanhun', 7)
    expect(find(s, 'tablet.basic.0')?.lock).toContain('拓本')
    s.done.push('tier.8')
    expect(tabletCapacity(s)).toBe(3)
    take(s, 'tablet.preview', context(8))
    expect(s.learned).toEqual([])
    take(s, 'tablet.basic.1', context(8))
    expect(find(s, 'tablet.basic.0')?.lock).toContain('拓本限授')
    s.done.push('tier.9')
    expect(tabletCapacity(s)).toBe(9)
    steps(s, 'tablet.basic.0', 'tablet.tenth')
    expect(tabletCapacity(s)).toBe(10)
    expect(s.slots).toEqual(['不灭体质', '适应之力'])
    expect(s.points).toBe(140)
    expect(find(s, 'tablet.basic.0')).toBeUndefined()
  })
  it('停用只释放槽位，不退款、不重选，休整外不可调换，已作改造前提不能停用', () => {
    const s = steps(fixture(), 'tablet.resonance.0', 'tablet.basic.1')
    expect(find(s, 'tablet.pause.技法共鸣·急速', { ...context(), rest: false })?.lock).toContain('休整')
    take(s, 'tablet.pause.技法共鸣·急速')
    expect(heritageSkillActive(s, '技法共鸣·急速')).toBe(false)
    expect(find(s, 'tablet.resonance.1')?.lock).toContain('已选')
    take(s, 'tablet.resume.技法共鸣·急速')
    s.traits['极限唤醒'] = 1
    expect(find(s, 'tablet.pause.不灭体质')?.lock).toContain('极限唤醒')
    s.slots = Array(10).fill('其他')
    expect(find(s, 'tablet.basic.2')?.lock).toContain('刻印已满')
    expect(s.points).toBe(140)
  })
  it('完美体质只认初学后每项原生净增，不递归、不超阶', () => {
    const s = take(fixture(), 'tablet.perfect')
    expect(heritageStatBonus(s, { str: 73, agi: 51, con: 93, int: 45 }, 95)).toEqual({ str: 2, agi: 0, con: 2, int: 0 })
    expect(heritageStatBonus(s, context().native!, 95)).toEqual({ str: 0, agi: 0, con: 0, int: 0 })
  })
  it('开页扣魂、不扣点。强化Ⅴ按实际等级收一次，无法重选时不收钱', () => {
    const s = fixture()
    s.nodes.push('D3')
    expect(find(s, 'tablet.rune.Ⅰ.1')?.lock).toContain('强者之魂')
    steps(s, ...runes)
    expect(s.traits.strong).toBe(0)
    expect(find(s, 'tablet.rune.Ⅴ.1')?.lock).toContain('资格')
    expect(s.points).toBe(160)
    s.traits['满潜力'] = 1
    steps(s, 'tablet.rune.Ⅴ.1', 'tablet.rune.Ⅴ.10', 'tablet.rune.Ⅳ.10')
    expect(s.qing).toBe(95)
    expect(s.points).toBe(140)
    expect(s.traits['青钢影·强化Ⅴ']).toBe(10)
    expect(find(s, 'tablet.rune.Ⅴ.10')).toBeUndefined()
    expect(s.slots).toEqual([])
  })
  it('精炼升档不能把3换1的存量当成5换1，注入不二次扣费', () => {
    const s = take(fixture(), 'tablet.refine')
    expect(find(s, 'tablet.upgrade')?.lock).toBeTruthy()
    steps(s, 'tablet.refine.青钢影', 'tablet.upgrade', 'tablet.refine', 'tablet.refine.青钢影')
    expect(s.points).toBe(152)
    expect(s.refined).toBe(0)
    expect(heritageBonuses(s)['青钢影']).toBe(14)
  })
})

describe('师承、自然日与不可逆转化', () => {
  it('先见面再授课，第三招排队；正式封禁和化身只发资格', () => {
    const s = take(fixture(), 'mentor.marvin.meet')
    expect(s.learned).toEqual([])
    steps(s, 'mentor.marvin.lesson', 'mentor.marvin.马文封禁资格',
      'mentor.green.meet', 'mentor.green.lesson', 'mentor.green.剥离黑球',
      'mentor.huna.meet', 'mentor.huna.lesson', 'mentor.huna.青影化身资格')
    expect(s.learned).toContain('马文封禁资格')
    expect(s.form).toBe('')
    expect(s.vessel).toBe('blade')
    expect(s.loadout).toEqual(['高压晶枪', '剥离黑球'])
    expect(heritageSkillActive(s, '同影分守')).toBe(false)
    steps(s, 'mentor.off.高压晶枪', 'mentor.on.同影分守')
    expect(heritageSkillActive(s, '同影分守')).toBe(true)
    expect(find(s, 'mentor.green.lesson')).toBeUndefined()
    expect(s.points).toBe(160)
  })
  it('一位主师，多位引路人，巅峰至强不新拜师', () => {
    const s = steps(fixture(), 'mentor.marvin.meet', 'mentor.marvin.lesson', 'mentor.cang.meet', 'mentor.cang.lesson')
    expect(find(s, 'mentor.marvin.master')).toBeUndefined()
    take(s, 'mentor.marvin.master', context(11))
    expect(find(s, 'mentor.cang.master', context(11))).toBeUndefined()
    expect(s.choice.master).toBe('马文·华尔兹')
  })
  it('仅受教的十五日内可转化，不动五核与旧主修；失去后不能免费重领', () => {
    const s = steps(fixture(), 'tablet.basic.0', 'secret.lesson.0.1')
    expect(find(s, 'secret.pick.适应之力')?.lock).toBeTruthy()
    expect(find(s, 'secret.pick.青钢影')).toBeUndefined()
    steps(s, 'tablet.pause.适应之力', 'secret.pick.适应之力')
    expect(s.learned).toContain('适应之力')
    s.day += 14
    expect(secretDays(s, '溶解之兆')).toBe(1)
    take(s, 'secret.use.溶解之兆.适应之力.青钢影')
    expect(find(s, 'tablet.basic.0')).toBeUndefined()
    expect(s.learned).not.toContain('适应之力')
    s.day++
    expect(secretDays(s, '溶解之兆')).toBe(0)
    expect(heritageBonuses(s)['青钢影']).toBe(3)
    expect(find(s, 'secret.lesson.0.2')?.trial).toContain('亲授')
  })
  it('融合同时牺牲两个副修，极限吞噬只加上限，过期后仍可精炼实修', () => {
    const s = steps(fixture(), 'tablet.basic.0', 'tablet.basic.2', 'tablet.pause.适应之力', 'tablet.pause.灵魂感电强化',
      'secret.lesson.1.1', 'secret.pick.适应之力', 'secret.fuse.适应之力.灵魂感电强化')
    expect(s.learned).toHaveLength(1)
    expect(s.learned[0]).toMatch(/回声/)
    steps(s, 'tablet.time', 'tablet.pause.时·支配者', 'secret.lesson.2.1', 'secret.pick.时·支配者', 'secret.use.极限吞噬.时·支配者.断魂影')
    expect(heritageBonuses(s)['断魂影']).toBe(0)
    s.day += 16
    steps(s, 'tablet.refine', 'tablet.raise.断魂影')
    expect(heritageBonuses(s)['断魂影']).toBe(5)
    expect(find(s, 'tablet.raise.断魂影')).toBeUndefined()
  })
})

describe('本道精研和自研传承', () => {
  it('魂槽和碑槽独立。未唤醒的刃灵不能使用，强化占三格，剥离可复装', () => {
    const s = fixture()
    expect(soulSlots(s)).toEqual({ used: 4, max: 6 })
    expect(activeSoulCores(s)).toEqual(['青钢', '疾速', '斩魂'])
    steps(s, 'soul.blade', ...pages, 'soul.strengthen.刃灵')
    expect(soulSlots(s)).toEqual({ used: 6, max: 6 })
    expect(find(s, 'soul.buy.黑暗')?.lock).toContain('魂槽')
    take(s, 'soul.strip.刃灵')
    expect(soulSlots(s)).toEqual({ used: 3, max: 6 })
    steps(s, 'soul.restore.刃灵', 'soul.use.刃灵')
    expect(s.choice.soul).toBe('刃灵')
    expect(s.slots).toEqual([])
    expect(s.points).toBe(140)
    expect(find(s, 'soul.strip.刃灵')?.lock).toContain('主核')
  })
  it('十二槽超脱重塑固定三核，不能再加副位或回头买核', () => {
    const s = steps(fixture(), ...pages, 'mentor.green.meet', 'mentor.green.lesson', 'mentor.green.切核止势', 'soul.compare')
    expect(find(s, 'soul.transcend.疾速')?.lock).toContain('十二')
    steps(s, 'soul.expand.6.4', 'soul.expand.10.2', 'soul.feed', 'soul.strengthen.青钢', 'soul.transcend.疾速')
    expect(soulSlots(s)).toEqual({ used: 12, max: 12 })
    expect(s.traits['魂核强化·青钢']).toBeUndefined()
    expect(activeSoulCores(s)).toEqual(['青钢', '斩魂', '疾速'])
    expect(find(s, 'soul.flex')).toBeUndefined()
    expect(find(s, 'soul.buy.落雷')).toBeUndefined()
    expect(find(s, 'soul.support.1')).toBeUndefined()
    take(s, 'soul.limit.魂灭')
    expect(s.choice.limit).toBeUndefined()
    take(s, 'soul.finish.魂灭')
    expect(s.choice.limit).toBe('魂灭')
    expect(find(s, 'soul.limit.魂裂')).toBeUndefined()
    expect(s.learned).toContain('魂灭')
  })
  it('灵活盘每次只开一副位，旧道变更后不再生效', () => {
    const s = steps(fixture(), 'soul.compare', 'soul.flex')
    expect(activeSoulCores(s)).toEqual(['青钢', '斩魂', '噬暗'])
    for (let i = 1; i <= 5; i++) take(s, 'soul.support.' + i)
    expect(soulSlots(s)).toEqual({ used: 5, max: 5 })
    expect(find(s, 'soul.support.6')).toBeUndefined()
    s.route = 'jizhi'
    expect(activeSoulCores(s)).toEqual([])
    expect(heritageSkillActive(s, '主副魂盘')).toBe(false)
  })
  it('破空必须先练魔刃，不直接得到满血斩', () => {
    const s = steps(fixture('pokong'), ...pages, 'path.pokong.截阵三步', 'path.pokong.破空止步')
    expect(s.slots).toEqual(['破空止步'])
    expect(find(s, 'path.pokong.连斩精通')?.lock).toContain('魔刃')
    s.traits['魔刃提升'] = 1
    steps(s, 'path.pokong.连斩精通', 'path.pokong.满线追斩', 'path.pokong.双层切入')
    expect(s.points).toBe(149)
    expect(s.learned).toContain('双层切入')
  })
  it('界斩锁定暗雷前提，切换至完全内吞后开牢失效', () => {
    const s = steps(fixture('shimo'), ...pages)
    expect(find(s, 'path.shimo.界斩')?.lock).toContain('暗渊闪')
    steps(s, 'tablet.thunder.1', 'path.shimo.界斩')
    expect(find(s, 'tablet.pause.暗渊闪')?.lock).toContain('界斩')
    expect(find(s, 'tablet.thunder.0')?.lock).toContain('已选')
    s.vessel = 'sealed'
    take(s, 'path.shimo.开牢换位')
    expect(find(s, 'path.shimo.要害重构')).toBeUndefined()
    s.vessel = 'full'
    expect(heritageSkillActive(s, '开牢换位')).toBe(false)
    steps(s, 'path.shimo.要害重构', 'path.shimo.灰烬蔓延')
    expect(heritageSkillActive(s, '要害重构')).toBe(true)
  })
  it('极之影破限不送等级。晋升之后才能获得星界力量', () => {
    const s = fixture('jizhi')
    s.choice.focus = '刀术专精'
    s.traits['技法初始上限'] = 18
    s.traits['技法上限增量'] = 5
    steps(s, ...pages, 'path.review', 'path.combine.近战宗师', 'path.unify')
    expect(techniqueLimit(s)).toBe(28)
    take(s, 'path.rebind.0.近战宗师')
    expect(s.choice.focus).toBe('近战宗师')
    expect(s.choice.pair).toBe('刀术专精')
    expect(techniqueLimit(s)).toBe(75)
    take(s, 'path.rebind.1.刀术专精')
    expect(techniqueLimit(s)).toBe(28)
    take(s, 'path.break')
    expect(techniqueLimit(s)).toBe(0)
    expect(find(s, 'path.ascend')?.lock).toContain('无上力量')
    for (let i = 0; i < 8; i++) take(s, 'path.proof.' + i)
    expect(find(s, 'path.cosmos')).toBeUndefined()
    steps(s, 'path.ascend', 'path.cosmos', 'path.link')
    expect(s.learned).toContain('断契留人')
    expect(find(s, 'path.proof.4')).toBeUndefined()
    expect(s.traits['极境·深渊之心']).toBeUndefined()
  })
  it('传授只接受自研版本。先留笔记，验证权限后只可公开一版', () => {
    const s = steps(fixture(), 'research.start.duanhun', 'research.verify.duanhun')
    expect(find(s, 'research.record.duanhun.正式刻碑')?.lock).toContain('铭刻')
    steps(s, 'research.record.duanhun.私人笔记', 'tablet.permit.能力铭刻', 'research.record.duanhun.低阶传本')
    expect(find(s, 'research.record.duanhun.正式刻碑')).toBeUndefined()
    expect(s.choice['去向·借痕断续·自研版']).toBe('低阶传本')
  })
})

// 用正式课程和星图门槛回放。星图扣潜能另有专测，这里检查课程顺序和开页物资。
describe('从入门到无上，不额外注入碑点和开页物', () => {
  it.each(['duanhun', 'pokong', 'shimo', 'jizhi'] as const)('%s 能依次毕业，模板与各道终境不互锁', r => {
    let s = newMiefa()
    s.eligible = true
    let c = context(1)
    const rank = (...ids: string[]) => {
      for (const id of ids) {
        expect(miefaGate(id, s), id).toBe('')
        s = miefaAfterRank(s, id)
      }
    }
    const menu = () => [...miefaLessons(s, c), ...miefaAwakenings(s, c), ...heritageActions(s, c)]
    const run = (...ids: string[]) => {
      for (const id of ids) {
        const rows = menu().filter(a => a.id === id)
        expect(rows.length, id).toBe(1)
        const a = rows[0]
        expect(a.lock, id).toBeFalsy()
        if (a.trial) s.done.push(id)
        a.apply(s)
        expect(s.points).toBeGreaterThanOrEqual(0)
      }
    }
    rank('A0', 'A1', 'A2', 'A3')
    run('blue.1')
    c = context(2)
    s.weapon = '白刀'
    rank('A4', 'B1', 'B2')
    run('blue.2')
    rank('B3')
    c = context(3)
    run('blue.3', 'space', 'try.' + r)
    rank('C1', 'C2', 'C3', 'C4')
    c = context(4)
    run('blue.4', 'vessel.blade', 'circulate')
    rank('D1', 'D2', 'D3')
    if (r === 'shimo') run('mentor.marvin.meet', 'mentor.marvin.lesson', 'mentor.marvin.马文封禁资格')
    c = context(5)
    run('blue.5', 'control', 'choose.' + r + '.' + (r === 'shimo' ? '封禁' : r === 'jizhi' ? '刀术专精' : ''))
    rank('E1', r + '.R1', r + '.R2')
    c = context(6)
    run('blue.6', 'talent', 'king.20', r + '.mid')
    rank('F1', 'F2', r + '.R3')
    c = context(7)
    run('blue.7', 'king.30', r + '.final')
    rank(r + '.R4', r + '.R5')
    run('tier.7')
    c = context(8)
    run('blue.8', 'king.40', 'tier.8', 'tablet.basic.1')
    expect(s.points).toBe(0)
    c = context(9)
    run('thunder', 'blue.9', 'tier.9', 'circulate100', pages[0], runes[0], 'king.近战', 'blade30')
    if (r === 'shimo') run('tablet.thunder.1')
    c = context(10)
    run('blue.10', 'tier.10', pages[1], runes[1], 'mentor.huna.meet', 'mentor.huna.lesson', 'mentor.huna.青影化身资格',
      'tablet.rune.Ⅴ.10', 'form.青影化身')
    expect(s.form).toBe('青影化身')
    expect([s.traits.strong, s.traits.revenge]).toEqual([0, 0])
    c = context(11)
    run('blue.11', 'tier.11', 'mentor.akas.meet', 'mentor.akas.lesson', 'mentor.akas.群战青影王资格', 'king.army')
    c = context(12)
    run('tier.12', 'king.ex', 'core.吞噬', 'blue.12')
    if (r === 'duanhun') run('soul.compare', 'soul.flex')
    if (r === 'pokong') run('path.pokong.截阵三步', 'path.pokong.破空止步', 'path.pokong.连斩精通')
    if (r === 'shimo') run('path.shimo.活物锚点', 'path.shimo.界斩')
    if (r === 'jizhi') run('path.review', 'path.combine.近战宗师', 'path.unify', 'path.break')
    c = context(13)
    run('blue.13', 'heart', 'tier.13')
    if (r === 'duanhun') run('soul.limit.魂灭')
    if (r === 'pokong') run('path.pokong.满线追斩')
    if (r === 'shimo') run('path.shimo.开牢换位')
    if (r === 'jizhi') for (let i = 0; i < 8; i++) run('path.proof.' + i)
    c = context(14)
    run('blue.14', 'tier.14')
    if (r === 'duanhun') run('soul.finish.魂灭')
    if (r === 'pokong') run('path.pokong.双层切入')
    if (r === 'shimo') run('path.shimo.封禁精通')
    if (r === 'jizhi') run('path.ascend', 'path.cosmos', 'path.link')
    run('tablet.permit.能力铭刻', 'research.start.' + r, 'research.verify.' + r, 'research.record.' + r + '.正式刻碑')
    expect(s.qStage).toBe(14)
    expect(s.traits['对群EX']).toBe(1)
    expect(s.points).toBe(160 - 50 - (r === 'shimo' ? 10 : 0) - (r === 'duanhun' ? 0 : 11))
  })
})
