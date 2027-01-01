import { hasRoam, type RoamRoute, type RoamState } from './roam'

export type JourneyTab = '深潜' | '调衡' | '交阵'
export type Contract = 'deposit' | 'net' | 'broker'
export type Dive = {
  kind: 'shallow' | 'deep'
  phase: 'permit' | 'anchor' | 'ready' | 'search' | 'load' | 'rise' | 'isolate' | 'assay' | 'pay'
  contract: Contract
  original: boolean
  support: boolean
  anchored: boolean
  load: number
  error?: boolean
  inspected?: boolean
  located?: boolean
  marked?: boolean
  recovered?: boolean
  spare?: boolean
  vented?: boolean
  bypass?: boolean
  sealed?: boolean
  tainted?: boolean
  washed?: boolean
  passenger?: boolean
  saved?: boolean
  cargo?: boolean
  gross?: number
  net?: number
  compensated?: boolean
  consent?: boolean
  direct?: boolean
  returnRisk?: boolean
}
export type Station = {
  kind: 'station'
  id: string
  site: '井' | '渠'
  bias: number
  slots: number
  pulse: number
  fired?: boolean
  blocked?: boolean
  stopped?: boolean
  emergency?: boolean
  delayed?: boolean
  upstream?: boolean
}
export type Relay = {
  kind: 'relay' | 'drill'
  actors?: { scythe: string; closer: string; scytheName: string; closerName: string }
  phase: 'meet' | 'head' | 'flow' | 'transfer' | 'relief' | 'city'
  scythe?: boolean
  closer?: boolean
  guard?: boolean
  aligned?: boolean
  wave: number
  load: number
  signal?: number
  secured?: boolean
  diverted?: boolean
  evacuated?: boolean
  signed?: boolean
  rescued?: boolean
  cover?: boolean
}
export type Handover = {
  kind: 'handover'
  aid?: '接难民' | '送猎队' | '交引流口'
  signed?: boolean
  route?: RoamRoute
  posted?: boolean
  exit?: boolean
}
export type Job = Dive | Station | Relay | Handover
export type Area = {
  key: string
  name: string
  wells?: { shallow?: string; deep?: string }
  sites?: Partial<Record<'井' | '渠', { bias: number; slots: number; outcome: string }>>
  abandoned?: string
  upstream?: boolean
  volunteers?: boolean
  stable?: boolean
  relay?: string
  handover?: string
  dose?: string
  vial?: string
}
export type RoamJourney = { areas: Area[]; active?: { world: string; job: Job } }
export type JourneyEnv = { key: string; name: string; tier: number; worldTier: number; actors?: Relay['actors']; hidden?: boolean }
export const journeyLabels = {
  shallow: '白沙井', deep: '只有一个买家', station: '雨井与老渠',
  relay: '第六股潮以后', drill: '交棒演练', handover: '末站仍有人',
}
export const jobTab = (j: Job): JourneyTab =>
  j.kind === 'station' || j.kind === 'handover' ? '调衡' : j.kind === 'relay' || j.kind === 'drill' ? '交阵' : '深潜'
export type Choice = { id: string; label: string; tip: string; blocked: string; confirm: boolean }
export interface Board {
  s: RoamState
  area: Area
  env: JourneyEnv
  lines: string[]
  warning: string
  add: (id: string, label: string, tip: string, act: () => string, reason?: string, confirm?: boolean) => void
  begin: (j: Job) => void
  finish: () => void
}
export const knows = (s: RoamState, route: RoamRoute, rank: number) =>
  hasRoam(s, 'A0') && s.route === route && s.stage >= rank
export function permission(b: Board, tier: number, world = true) {
  if (b.env.tier < tier) return '猎人阶位不足'
  if (b.s.stage + 1 < tier) return '先完成上一阶的主道课程'
  if (world && !b.env.key) return '请进入有记录的任务世界'
  if (world && b.env.worldTier < tier) return '此界阶位不足或尚未核定'
  return ''
}
export const signed = (n: number) => n > 0 ? '+' + n : String(n)
export const danger = (n: number) => Math.abs(n) >= 3 ? '事故' : Math.abs(n) === 2 ? '濒临失守' : n ? '异常' : '平衡'
// 以实例而非打开界面的时间决定矿脉。重读、放弃和改选合约都不能重抽。
export function vein(world: string) {
  let seed = 0
  for (const c of world) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  return { empty: seed % 5 === 0, broken: seed % 2 === 0, surge: seed % 3 === 1 }
}
