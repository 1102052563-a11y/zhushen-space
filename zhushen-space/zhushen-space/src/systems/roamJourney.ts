import { useWorldRecord } from '../store/worldRecordStore'
import { looksDead } from '../store/npcStore'
import { activeNpcs } from './worldScope'
import { tierIdxOf } from './skillTree'
import { hasRoam, type RoamState } from './roam'
import { roamHidden, roamRun, roamTier, roamWorld } from './roamRuntime'
import { roamLessonBusy } from './roamLessons'
import { journeyLabels, jobTab, signed, type Area, type Board, type Choice, type Job, type JourneyEnv,
  type JourneyTab, type RoamJourney } from './roamJourneyBoard'
import { diveOrders, diveStep } from './roamJourneyDive'
import { relayOrders, relayStep } from './roamJourneyRelay'
import { applySiteFight, handoverStep, stationOrders, stationStep } from './roamJourneyStations'
export type { RoamJourney, JourneyTab } from './roamJourneyBoard'

export function roamJourneyBusy(j?: RoamJourney): string {
  const job = j?.active?.job
  return job ? '请先在' + jobTab(job) + '页交班或退出《' + journeyLabels[job.kind] + '》。' : ''
}
function currentArea() {
  const w = useWorldRecord.getState().getActive()
  if (!w?.id || w.status !== 'active') return { key: '', name: '未进入任务世界', worldTier: 0 }
  return { key: roamWorld(), name: w.name + ' · 第' + w.instanceId + '次', worldTier: tierIdxOf(w.tier) + 1 }
}
function crew(s: RoamState) {
  const j = s.journey?.active?.job
  const assigned = j?.kind === 'relay' ? j.actors : undefined
  const present = activeNpcs().filter(n => n.id && n.id !== 'B1' && n.onScene && !n.archived && !n.frozenAt &&
    !n.isDead && !looksDead(n.status) && !n.inCombat && (n.hp ?? 1) > 0 && n.favor >= 0 && (n.isFriend || n.partyMember || (n.trust ?? 0) >= 40))
  const scythe = present.find(n => (!assigned || n.id === assigned.scythe) && /魔镰/.test(n.profession || ''))
  const closer = present.find(n => (!assigned || n.id === assigned.closer) && n.id !== scythe?.id && /灭法之影|灭法者/.test(n.profession || ''))
  if (scythe && closer) return { scythe: scythe.id, closer: closer.id, scytheName: scythe.name, closerName: closer.name }
}
function localEnv(s: RoamState, tab: JourneyTab): JourneyEnv {
  return { ...currentArea(), tier: roamTier(), hidden: roamHidden(), actors: tab === '交阵' ? crew(s) : undefined }
}

function withdraw(area: Area, j: Job) {
  if (j.kind === 'shallow' || j.kind === 'deep') {
    const wells = area.wells ??= {}
    wells[j.kind] = '接应班代收原样、救援与隔离。余款取消。'
  } else if (j.kind === 'station') {
    const sites = area.sites ??= {}
    sites[j.site] = { bias: j.bias, slots: j.slots, outcome: '停机撤离' }
    area.abandoned ??= j.site === '井' ? '雨井' : '老渠'
  } else if (j.kind === 'relay') {
    area.relay = '中途弃阵，阵址失守。'
    area.abandoned ??= '北城门'
  } else if (j.kind === 'handover' && j.posted) area.handover = '未能回访，旧桥封路。'
  return '退出《' + journeyLabels[j.kind] + '》。' + (j.kind === 'drill' ? '演练未通过。' : '已移交当地，未发放新报酬。')
}

function build(s: RoamState, tab: JourneyTab, env: JourneyEnv) {
  const actions = new Map<string, () => string>()
  const choices: Choice[] = []
  const journal = s.journey ?? { areas: [] }
  const active = journal.active
  const j = active?.job
  const drill = j?.kind === 'drill'
  const same = !active || drill || active.world === env.key
  const area = journal.areas.find(a => a.key === (active?.world || env.key)) ?? { key: env.key, name: env.name }
  const b: Board = {
    s, area, env, lines: [], warning: '',
    add(id, label, tip, action, blocked = '', confirm = false) {
      choices.push({ id, label, tip, blocked, confirm })
      if (!blocked) actions.set(id, action)
    },
    begin(job) {
      if (active) throw Error('另有委托未完成')
      const real = job.kind !== 'drill'
      if (real && !journal.areas.includes(area)) journal.areas.push(area)
      journal.active = { job, world: real ? env.key : '' }
      s.journey = journal
    },
    finish() { journal.active = undefined },
  }
  const own = j && jobTab(j) === tab
  if (!hasRoam(s, 'A0')) b.warning = '请先在技能树主动学习踏线。'
  else if (j && !own) b.warning = roamJourneyBusy(journal)
  else if (roamLessonBusy(s)) b.warning = roamLessonBusy(s)
  else {
    if (!same) b.warning = '已离开委托世界。不能把当地压力或货物带进新世界，只可远程移交。'
    else if (env.hidden) b.warning = '五阶且资料解封后开放。'
    else if (!j) {
      if (tab === '深潜') diveOrders(b)
      else if (tab === '调衡') stationOrders(b)
      else relayOrders(b)
    } else if (j.kind === 'station') stationStep(b, j)
    else if (j.kind === 'handover') handoverStep(b, j)
    else if (j.kind === 'relay' || j.kind === 'drill') relayStep(b, j)
    else if (j.kind === 'shallow' || j.kind === 'deep') diveStep(b, j)
    const urgent = j && (j.kind === 'deep' || j.kind === 'shallow') && j.load > 8
    if (j && (!urgent || !same || env.hidden)) b.add('withdraw', drill ? '退出演练' : '弃约移交',
      drill ? '不留现场记录。' : '立即结束本单，原样和人员交接应班，场地停运或弃阵。此单不重开。', () => {
        b.finish()
        return withdraw(area, j)
      }, '', true)
  }
  return {
    actions,
    view: {
      title: own ? journeyLabels[j.kind] : tab,
      place: drill ? '三席教场' : same ? env.name : area.name,
      token: JSON.stringify([s.revision, tab, env]), lines: b.lines, warning: b.warning, choices,
    },
  }
}

export function journeyView(s: RoamState, tab: JourneyTab, env = localEnv(s, tab)) {
  return build(s, tab, env).view
}
export function journeyAction(s: RoamState, tab: JourneyTab, id: string, token: string, env = localEnv(s, tab)) {
  const { actions, view } = build(s, tab, env)
  const action = actions.get(id)
  if (view.token !== token || !action) throw Error('条件已变化，请重新核对本次选择。')
  return action()
}
export function journeyPick(rev: number, tab: JourneyTab, id: string, token: string) {
  return roamRun(rev, s => journeyAction(s, tab, id, token))
}

export function roamSite(s: RoamState) {
  const active = s.journey?.active
  const j = active?.job
  if (!hasRoam(s, 'A0') || j?.kind !== 'station' || j.fired || !active?.world || active.world !== currentArea().key) return
  return { id: j.id, bias: j.bias, slots: j.slots, pulse: j.pulse }
}
export function settleRoamSite(s: RoamState, id: string, change: Parameters<typeof applySiteFight>[2] = {}) {
  const j = s.journey?.active?.job
  if (!id || j?.kind !== 'station' || roamSite(s)?.id !== id) return ''
  return applySiteFight(s, j, change)
}

export function roamJourneyContext(s: RoamState) {
  if (!s.journey || !hasRoam(s, 'A0')) return ''
  const current = currentArea()
  if (!current.key) return ''
  const a = s.journey.areas.find(item => item.key === current.key)
  if (!a) return ''
  const active = s.journey.active
  const j = active?.world === current.key ? active.job : undefined
  const rows = [
    a.sites?.井 && '雨井' + signed(a.sites.井.bias) + a.sites.井.outcome,
    a.sites?.渠 && '老渠' + signed(a.sites.渠.bias) + a.sites.渠.outcome,
    a.stable && '轮值维护已移交',
    a.wells?.shallow, a.wells?.deep, a.relay, a.handover,
  ]
  if (j) {
    rows.push('进行中《' + journeyLabels[j.kind] + '》')
    if (j.kind === 'station') rows.push('偏差' + signed(j.bias) + '，余槽' + j.slots + (j.fired ? '脉冲已结算' : '预告脉冲' + signed(j.pulse)))
    if (j.kind === 'shallow' || j.kind === 'deep') rows.push('负担' + j.load + '/8，原样和货物仅限本单，禁止入库')
    if (j.kind === 'relay' && j.actors) rows.push('首席' + j.actors.scytheName + '、你、末席' + j.actors.closerName + '。中段' + j.wave + '股，承受' + j.load + '/5')
    if (j.kind === 'handover' && j.aid) rows.push('路契用途' + j.aid)
  }
  return '本界委托 · ' + rows.filter(Boolean).join('。')
}
