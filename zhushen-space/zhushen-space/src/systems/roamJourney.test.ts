import { afterEach, beforeEach, expect, it } from 'vitest'
import { useItems } from '../store/itemStore'
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore'
import { newRoam, type RoamRoute } from './roam'
import { journeyAction, journeyView, roamJourneyBusy, roamJourneyContext, roamSite, settleRoamSite } from './roamJourney'
import { applySiteFight } from './roamJourneyStations'
import type { JourneyTab, JourneyEnv, Station } from './roamJourneyBoard'

const items = useItems.getState()
const worlds = useWorldRecord.getState()
beforeEach(() => {
  useItems.setState({ items: [], currency: { ...items.currency, 乐园币: 0 } })
  useWorldRecord.setState({ activeId: 'well', records: [{ id: 'well', name: '旧矿', status: 'active', tier: '无上之境', instanceId: 1 } as WorldRecord] })
})
afterEach(() => {
  useItems.setState(items, true)
  useWorldRecord.setState(worlds, true)
})
function scene(tab: JourneyTab, key = 'e', route: RoamRoute = 'dive') {
  const s = newRoam()
  s.enrolled = s.eligible = true
  s.nodes = ['A0', 'E1']
  s.stage = 14
  s.route = route
  const env: JourneyEnv = { key, name: '旧矿', tier: 14, worldTier: 14 }
  const view = () => journeyView(s, tab, env)
  const go = (...ids: string[]) => {
    for (const id of ids) {
      journeyAction(s, tab, id, view().token, env)
      s.revision++
    }
  }
  const area = () => s.journey!.areas[0]
  return { s, env, view, go, area }
}
const down = ['permit', 'sample', 'anchor', 'descend', 'check']
const wallet = () => useItems.getState().currency.乐园币
const roster = { scythe: 'A', closer: 'B', scytheName: '甲', closerName: '乙' }
const join = ['scythe', 'closer', 'guard', 'array', 'join', 'receive']
it('默认关闭，未选、资料未开放、低阶世界或过期选择均无法签单', () => {
  const { env, s, go, view } = scene('深潜')
  s.enrolled = false
  expect(view().choices).toHaveLength(0)
  s.enrolled = true
  env.hidden = true
  expect(view().choices).toHaveLength(0)
  env.hidden = false
  env.worldTier = 9
  expect(() => go('deep.deposit')).toThrow()
  env.worldTier = 14
  const stale = view().token
  env.key = '新世界'
  expect(() => journeyAction(s, '深潜', 'deep.deposit', stale, env)).toThrow()
  expect(wallet()).toBe(0)
  expect(s.journey).toBeUndefined()
})
it('只付一次测深费，空矿能交课且不会生成魂晶', () => {
  const { s, go } = scene('深潜', 'd')
  go('deep.deposit')
  expect(wallet()).toBe(180)
  expect(roamJourneyBusy(s.journey)).toContain('只有一个买家')
  expect(() => go('anchor')).toThrow()
  go(...down)
  expect(() => go('take')).toThrow()
  go('rise', 'land', 'isolate', 'report')
  expect(() => go('deep.deposit')).toThrow()
  expect(s.evidence).toContain('onlyBuyer')
  expect(wallet()).toBe(180)
  expect(useItems.getState().items).toHaveLength(0)
})
it('浅潜救援与深潜实货分开、超限先处置、一次去污染与直签', () => {
  const { s, area, go, view } = scene('深潜', 'a', 'trace')
  go('shallow.net', ...down, 'save', 'rise', 'land', 'isolate', 'report')
  expect(s.evidence).toEqual(expect.arrayContaining(['whiteWell', 'diverSaved']))
  go('deep.broker', ...down, 'take', 'rise')
  expect(view().warning).toContain('超限')
  expect(() => go('land')).toThrow()
  go('unload', 'land', 'isolate', 'report')
  expect(area().wells?.deep).toContain('空潜')
  expect(wallet()).toBe(0)
})
it('第三方先赔再谈，双方确认才能交付同一批净货', () => {
  const { go, area } = scene('深潜')
  go('deep.broker', ...down, 'take', 'seal', 'rise', 'land', 'isolate', 'assay')
  expect(() => go('sell')).toThrow()
  go('claim')
  expect(wallet()).toBe(60)
  expect(() => go('claim')).toThrow()
  go('offer', 'sign', 'sell')
  expect(area().wells?.deep).toContain('净货 2')
  expect(wallet()).toBe(540)
  expect(() => go('sell')).toThrow()
})
it('换药实扣药材，原瓶入库后按世界限用', () => {
  const { env, go, view } = scene('深潜')
  useItems.setState({ items: [{ id: 'h', category: '材料', name: '草药', quantity: 1, gradeDesc: '白色', tags: [], equipped: false, effect: '', addedAt: 1 }] })
  go('deep.net', ...down, 'take', 'seal', 'rise', 'land', 'isolate', 'assay')
  const mix = view().choices.find(c => c.id.startsWith('mix.'))!.id
  go(mix)
  expect(useItems.getState().items.map(i => i.name)).toEqual(['巡潮抑制剂'])
  expect(wallet()).toBe(0)
  env.key = 'a'
  go('shallow.net', ...down)
  go(view().choices.find(c => c.id.startsWith('dose.'))!.id)
  expect(useItems.getState().items).toHaveLength(0)
  expect(view().choices.some(c => c.id.startsWith('dose.'))).toBe(false)
})
it('跨界仅可移交在途货物，不在新世界结算', () => {
  const { s, go, env, view } = scene('深潜')
  go('deep.net', ...down, 'take', 'rise')
  env.key = 'world.other'
  expect(view().choices.map(c => c.id)).toEqual(['withdraw'])
  go('withdraw')
  expect(wallet()).toBe(0)
  expect(s.evidence).not.toContain('onlyBuyer')
  expect(roamJourneyBusy(s.journey)).toBe('')
})
it('勘测现场绑定当前世界，实战回写偏差，守城和交班跟随后果', () => {
  const { s, go, area } = scene('调衡', 'world.well', 'balance')
  go('survey.井')
  const site = roamSite(s)!
  expect(site.bias).toBe(-2)
  expect(settleRoamSite(s, 'stale', { pulseFired: true })).toBe('')
  expect(settleRoamSite(s, site.id, { pulseFired: true, endBias: -3 })).toContain('失守')
  expect(roamSite(s)).toBeUndefined()
  expect(() => go('divert')).toThrow()
  go('evac', 'survey.渠', 'guard', 'divert', 'divert')
  expect(() => go('divert')).toThrow()
  go('log', 'root', 'local', 'repair', 'handover', '接难民', 'sign', 'legacy', 'leave', 'visit')
  expect(s.evidence).toContain('returnHandover')
  expect(area().sites?.井?.bias).toBe(-2)
  expect(roamJourneyContext(s)).toContain('兰禾接班')
  useWorldRecord.setState({ activeId: null })
  expect(roamJourneyContext(s)).toBe('')
})
it('先脉冲后调偏也按实际终值和余槽结算', () => {
  const j: Station = { id: 'x', kind: 'station', site: '渠', bias: 1, pulse: 1, slots: 2 }
  applySiteFight(newRoam(), j, { adjusted: 2, pulseFired: true, endBias: 0 })
  expect([j.bias, j.slots]).toEqual([0, 0])
})
it('演练晚交必须求援，交阵后仍需守城，演练不写实战结果', () => {
  const { go, s } = scene('交阵')
  go('drill', ...join, 'wave', 'wave', 'wave', 'wave', 'signal', 'wave')
  expect(() => go('transfer')).toThrow()
  go('help', 'carry', 'transfer', 'defend')
  expect(s.evidence).toContain('relay')
  expect(s.evidence).not.toContain('cityHeld')
  expect(s.journey!.areas).toHaveLength(0)
})
it('实战逐席核对，离场中断，早交必须掩护撤离，单界不能再开', () => {
  const { s, env, go } = scene('交阵')
  s.journey = { areas: [{ key: env.key, name: '旧矿', sites: { 井: { bias: -1, slots: 1, outcome: '保住' } } }] }
  expect(() => go('relay')).toThrow()
  env.actors = roster
  go('relay')
  expect(() => go('join')).toThrow()
  go(...join, 'wave', 'wave', 'signal')
  env.actors = undefined
  expect(() => go('wave')).toThrow()
  env.actors = roster
  go('wave', 'transfer')
  expect(() => go('defend')).toThrow()
  go('cover', 'defend')
  expect(() => go('relay')).toThrow()
  expect(s.evidence).toContain('cityHeld')
})
it('陷阱师留下真坐标，援救伤员后仅能再探一次', () => {
  const { s, area, go } = scene('深潜', 'b', 'snare')
  go('deep.net', 'permit', 'sample', 'anchor', 'spare', 'descend', 'check', 'mark', 'save', 'rise', 'rescue', 'recover')
  expect(() => go('recover')).toThrow()
  go('take', 'rise', 'land', 'isolate', 'assay', 'sell')
  expect(s.evidence).toContain('diverSaved')
  expect(area().wells?.deep).toContain('救回一人')
  expect(wallet()).toBe(300)
})
it('交棒后离城失守，不发实绩，不能再开', () => {
  const { s, area, go, env } = scene('交阵')
  s.journey = { areas: [{ key: env.key, name: '旧矿', sites: { 井: { bias: -1, slots: 1, outcome: '保住' } } }] }
  env.actors = roster
  go('relay', ...join, 'wave', 'wave', 'signal', 'wave', 'transfer', 'leave')
  expect(s.evidence).not.toContain('relay')
  expect(area().abandoned).toBe('北城门')
  expect(() => go('relay')).toThrow()
})
it('场上先调到零再遇逆向脉冲，按实战终值结算', () => {
  const j: Station = { id: 'b', kind: 'station', site: '井', bias: 1, pulse: -1, slots: 2 }
  applySiteFight(newRoam(), j, { adjusted: 1, pulseFired: true, endBias: -1 })
  expect(j.bias).toBe(-1)
})
