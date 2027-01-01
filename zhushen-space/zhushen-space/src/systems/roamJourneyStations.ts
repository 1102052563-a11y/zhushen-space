import { roamEvidence, type RoamState } from './roam'
import { danger, knows, permission, signed, type Board, type Handover, type Station } from './roamJourneyBoard'

const names = { 井: '雨井', 渠: '老渠' }
const branch = {
  trace: '末矢留名 · 放弃源攻击，留存闸门被改过的永久证据',
  snare: '无人之门 · 把一条已布防线交给守军，可报警一次',
  dive: '最后一班 · 把个人返程位让给同伴，自己改走检修道',
  balance: '一界有期 · 与两处站员各调一格，回访时复核',
}
const results = { trace: '源迹留档，可追责。', snare: '前哨警报发出一次，守军依约接手。', dive: '同伴乘末班车抵达，你从检修道归队。', balance: '两站各做一轮校正并复核。' }

export function stationOrders(b: Board) {
  const { add, area, lines } = b
  lines.push('− 偏深渊，+ 偏元素。绝对值到 1 为异常，2 预告失守，3 立即撤人。只影响本界的两处站点，离线时不会恶化。')
  for (const site of ['井', '渠'] as const) {
    const receipt = area.sites?.[site]
    lines.push(names[site] + ' · ' + (receipt ? signed(receipt.bias) + '，' + receipt.outcome + '，余槽 ' + receipt.slots : '未勘测'))
    if (!receipt) add('survey.' + site, '勘测' + names[site], '开启双源现场。可在这里处理，也可带入本界战斗。', () => {
      const pulse = site === '井' ? -1 : 1
      b.begin({ kind: 'station', id: area.key + '/' + site + '/' + b.s.revision, site, bias: pulse * 2, slots: 2, pulse })
      return names[site] + '已校准，下一次脉冲 ' + signed(pulse) + '，失守前有一次干预机会。'
    }, b.s.stage < 5 ? '先学会五阶主道' : permission(b, 5))
  }
  const both = area.sites?.井 && area.sites?.渠
  if (both) {
    if (!area.upstream) add('root', '追查上游旧闸', '修复反接的分流阀，切断回涌主因。', () => {
      area.upstream = true
      return '两站记录吻合，已换下反装的闸芯。'
    })
    else if (!area.volunteers) add('local', '征询两班站员', '当面说明接班责任、上限与关闸条件。', () => {
      area.volunteers = true
      return '井工兰禾和老渠的阀匠朔签署了轮班约定。'
    })
    else if (!area.stable) add('repair', '移交两站维护', '由当地人长期管理本界两站。不会恢复本班损失。', () => {
      area.stable = true
      return '主因解除，雨井与老渠已交当地轮值。其他地方仍需另查。'
    })
    else lines.push('两站已长期移交，事故记录保留。')
  }
  if (area.handover) lines.push('末站仍有人 · ' + area.handover)
  else {
    if (both && !area.abandoned) add('cede', '停运旧线', '两站均已接手，放弃旧线的最后一班产量，保留返场交班机会。', () => {
      area.abandoned = '旧线'
      return '最后一车矿石留在井口，旧线停运。'
    }, permission(b, 14) || (!area.stable ? '先完成两站维护' : ''), true)
    add('handover', '无上 · 末站仍有人', '回到' + (area.abandoned || '曾经失守或放弃的站点') + '，本界只够交付一条路线。', () => {
      b.begin({ kind: 'handover' })
      return '车灯还亮着，守路的老人问你这班车留给谁。'
    }, permission(b, 14) || (!area.abandoned ? '须有本界停运、失守或放弃的地点' : ''))
  }
}
export function sitePulse(j: Station, blocked: boolean) {
  if (j.fired) return
  j.fired = true
  j.blocked = blocked
  if (!blocked) j.bias += j.pulse
  j.emergency = Math.abs(j.bias) >= 3
}
export function stationStep(b: Board, j: Station) {
  const { add, area, lines, s } = b
  const name = names[j.site]
  lines.push(name + ' · 偏差 ' + signed(j.bias) + '（' + danger(j.bias) + '）　承接槽 ' + j.slots + '/2')
  const finish = (outcome: string) => {
    const sites = area.sites ??= {}
    sites[j.site] = { bias: j.bias, slots: j.slots, outcome }
    if (j.emergency || j.stopped) area.abandoned ??= name
    b.finish()
    return name + '偏差 ' + signed(j.bias) + '。' + outcome
  }
  if (j.emergency) {
    b.warning = '脉冲越界，现场失守，立即撤离。后续可回场修复。'
    add('evac', '疏散站员', '关闭产线，事故登记。', () => finish('事故撤离，停产'))
    return
  }
  if (!j.fired) {
    b.warning = '下一次脉冲 ' + signed(j.pulse) + '，若不拦截将到 ' + signed(j.bias + j.pulse) + '。进入本界实战时在第 3 轮末触发，缓冲可延到第 4 轮末。'
    add('pulse', '让脉冲通过', '现场按预告结算。', () => {
      sitePulse(j, false)
      return name + '偏差 ' + signed(j.bias) + '。' + danger(j.bias)
    }, '', Math.abs(j.bias + j.pulse) >= 3)
    if (knows(s, 'balance', 5)) add('guard', '听潮 · 留锚拦截', '占本班现场锚，拦掉本次冲击，根源仍在。', () => {
      sitePulse(j, true)
      roamEvidence(s, 'tideBlocked')
      return '脉冲消散，未发生偏移。'
    })
  } else {
    add('log', '交班留档', '偏差和承接余量保留在本界。', () => finish(j.blocked ? '脉冲被截，保留产量' : '设备可用'))
  }
  add('divert', '引流至' + (j.site === '井' ? '旧渠' : '蓄水井'), '占一格，向零调一格。每站最多两次。', () => {
    j.slots--
    j.bias -= Math.sign(j.bias)
    roamEvidence(s, 'tideShift')
    return name + '偏差回到 ' + signed(j.bias) + '。'
  }, !j.slots ? '承接槽已满' : !j.bias ? '本站已平衡' : '')
  add('stop', '停机撤离', '放弃本次产量，保护站员。', () => {
    j.stopped = true
    return finish('主动停机，放弃产量')
  }, '', true)
}
export function applySiteFight(s: RoamState, j: Station, change: {
  adjusted?: number; intercepted?: boolean; pulseFired?: boolean; won?: boolean; endBias?: number
}) {
  if (j.fired || j.emergency) return ''
  // 战斗先脉冲再引流时，现场可调量会增加。核对终值和真实槽耗，不按开场偏差截断。
  const pulse = change.pulseFired && !change.intercepted ? j.pulse : 0
  const shifts = change.adjusted ?? 0
  if (!Number.isInteger(shifts) || shifts < 0 || shifts > j.slots || shifts > 2) throw Error('现场承接槽不足')
  // 两次引流可能分居脉冲前后。偏差到零不可越调，失守后不能继续引流。
  let next: number | undefined
  for (let before = shifts; before >= 0; --before) {
    if (before > Math.abs(j.bias)) continue
    const mid = j.bias - before * Math.sign(j.bias) + pulse
    const after = shifts - before
    if (after > Math.abs(mid) || (after && Math.abs(mid) >= 3)) continue
    const target = mid - after * Math.sign(mid)
    if (change.endBias === undefined || target === change.endBias) { next = target; break }
  }
  if (next === undefined) throw Error('现场偏差与本轮承接记录不符')
  j.slots -= shifts
  j.bias = next
  if (shifts) roamEvidence(s, 'tideShift')
  if (change.pulseFired || change.intercepted) {
    j.fired = true
    j.blocked = !!change.intercepted
    j.emergency = Math.abs(next) >= 3
    if (change.intercepted) roamEvidence(s, 'tideBlocked')
  }
  if (!change.won && !change.pulseFired && !change.intercepted) return shifts ? names[j.site] + '已调偏 ' + shifts + ' 格。' : ''
  return names[j.site] + '偏差 ' + signed(j.bias) + (j.emergency ? '，现场失守，须在调衡页撤离。' : j.blocked ? '，拦住脉冲。' : '，待回场交班。')
}

export function handoverStep(b: Board, j: Handover) {
  const { area, s, lines, add } = b
  lines.push('回访 · ' + area.abandoned + '。旧桥或轮值失效时封路，禁止无人接班通行。')
  if (!j.aid) {
    for (const aid of ['接难民', '送猎队', '交引流口'] as const) add(aid, aid, {
      接难民: '空出最后一车，猎队留下。', 送猎队: '送出追索队，难民暂住井灯站。', 交引流口: '把唯一通路让给当地维护班，车辆停发。',
    }[aid], () => {
      j.aid = aid
      return '旧路用于' + aid + '，不重复占用。'
    }, '', true)
    return
  }
  lines.push('既定用途 · ' + j.aid)
  if (!j.signed) {
    add('sign', '请守桥人兰禾接班', '核验旧桥、警戒线、检修道与接班人同意。', () => {
      j.signed = true
      return '兰禾签收，闸门源迹已核实，警戒线布好。末班车和检修道都能通行。'
    })
  } else if (!j.posted) {
    const r = s.route
    if (r && knows(s, r, 14) && !j.route) add('legacy', branch[r], '采用本路交班法，结果写入本界档案。', () => {
      j.route = r
      return branch[r]
    }, r === 'balance' && !area.stable ? '先在两站处理主因并完成维护交班' : '')
    if (j.route === 'dive' && !j.exit) {
      add('exit', '从检修道离开', '个人返程位已转让。', () => {
        j.exit = true
        return '沿已核验的检修道折返。'
      })
    } else add('leave', '离站交班', '仅兰禾一人持有本界路契，下一班必须回访。', () => {
      j.posted = true
      return '兰禾接管旧桥。下一班到了，回去看看。'
    })
  } else {
    add('visit', '回访 · 核对下一班', '核查路线、接班人与失效条件，结案后不可重复派车。', () => {
      if (j.route === 'balance' && area.stable) for (const st of Object.values(area.sites ?? {})) {
        if (st) st.bias -= Math.sign(st.bias)
      }
      area.handover = j.aid + '。兰禾接班，旧桥或值守中断时失效。回访通过。' + (j.route ? results[j.route] : '')
      roamEvidence(s, 'returnHandover')
      b.finish()
      return area.handover
    }, '', true)
  }
}
