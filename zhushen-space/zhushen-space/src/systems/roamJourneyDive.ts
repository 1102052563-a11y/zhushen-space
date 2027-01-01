import { useItems, type InventoryItem } from '../store/itemStore'
import { addProduct, consumeMaterials, isMaterialAvailable, materialFingerprint, payManufacturing } from './manufacturingCommon'
import { roamEvidence } from './roam'
import { journeyLabels, knows, permission, vein, type Board, type Contract, type Dive } from './roamJourneyBoard'

const terms = { deposit: '预付测深费', net: '净货计价', broker: '第三方担保' }
const credit = (n: number, reason: string) => {
  if (n) payManufacturing('乐园币', n, '漫游猎人 · ' + reason)
}
export function diveOrders(b: Board) {
  const { add, area } = b
  b.lines.push('测深、留锚、下潜、比样、选货或救人、上浮、隔离检验，最后凭日志交付。返程锁 2 点，负担上限 8，载位 2。')
  if (area.wells?.shallow) b.lines.push('白沙井 · ' + area.wells.shallow)
  if (area.wells?.deep) b.lines.push('只有一个买家 · ' + area.wells.deep)
  function order(kind: Dive['kind'], contract: Contract, label: string, tip: string) {
    const deep = kind === 'deep'
    const fee = deep && contract === 'deposit' ? 180 : 0
    add(kind + '.' + contract, label, tip, () => {
      credit(fee, '预付测深费')
      b.begin({ kind, contract, phase: 'permit', load: 0, original: false, support: false, anchored: false })
      return '《' + journeyLabels[kind] + '》测深完成。' + (fee ? '已收测深费 180 乐园币，原买家优先。' : '原样和坐标已登记。')
    }, area.wells?.[kind] ? '本次世界已结案' : permission(b, deep ? 12 : 10), true)
  }
  order('shallow', 'net', '绝强 · 白沙井', '浅潜支援班委托。交深度、返程负担与样本状态，空潜也能交课。')
  b.lines.push('至强 · 《只有一个买家》灭法者砾川托你找回魂能结晶，原样与净货均属委托物。三种合约只能签一份，每界一次，空矿也可能出现。')
  order('deep', 'deposit', '先收 180 乐园币', '余款每份净货 120。空潜交日志，测深费照付。')
  order('deep', 'net', '按净货结算', '每份 300 乐园币，或全单折一剂巡潮抑制剂，药材自备。无保底。')
  order('deep', 'broker', '委托北桥商会', '约定换货。商会若缺货须先结赔，改直签需双方另行同意。')
}

function reagent(it: InventoryItem) {
  return it.category === '材料' && /药材|草药|药草|药液|草根|药粉|药剂原液/.test(it.name + (it.subType || '')) && isMaterialAvailable(it)
}
function spend(it: InventoryItem) {
  consumeMaterials([{ itemId: it.id, name: it.name, gradeDesc: it.gradeDesc, category: it.category, itemFingerprint: materialFingerprint(it), qty: 1 }], false)
}

// 药师以实物换取全单货款。既验工单也验原瓶，调拨、出售或普通同名物品都不能代用。
function takeDose(b: Board, j: Dive) {
  const { s, area, add } = b
  if (area.dose || j.vented) return
  const prior = s.journey?.areas.find(a => a.vial && useItems.getState().items.some(it =>
    it.id === a.vial && it.category === '消耗品' && it.name === '巡潮抑制剂' && it.tags?.includes('漫游委制') && isMaterialAvailable(it)))
  const it = prior?.vial && useItems.getState().items.find(i => i.id === prior.vial)
  if (!prior || !it) return
  add('dose.' + it.id, '服用巡潮抑制剂', '实扣 1 瓶，负担 −1。与减压共用本潜窗口，每世界仅 1 剂。', () => {
    spend(it)
    prior.vial = undefined
    area.dose = it.id
    j.vented = true
    j.load--
    return '已用一剂巡潮抑制剂，负担降至 ' + j.load + '。下一界才可再用。'
  }, '', true)
}

function deliver(b: Board, j: Dive) {
  const { s, add, area } = b
  const deep = j.kind === 'deep'
  const n = j.net || 0
  const name = deep ? '砾川' : '井灯班'
  const result = '井深 ' + (deep ? 310 : 48) + ' 米，返程负担 ' + j.load + '/8。' +
    (j.passenger || j.saved ? '救回一人。' : '') + (j.cargo ? '站员柳芷去深渊化，毛货 ' + j.gross + '，损耗 ' + ((j.gross || 0) - n) + '，净货 ' + n + '。' : '空潜。')
  b.lines.push(result)
  function close(note: string) {
    const line = result + '原样归还' + name + '。' + note
    ;(area.wells ??= {})[j.kind] = line
    roamEvidence(s, deep ? 'onlyBuyer' : 'whiteWell')
    if (j.passenger) roamEvidence(s, 'diverSaved')
    b.finish()
    return line
  }
  if (!n || !deep) {
    add('report', '还样并交日志', n ? '全部交井灯班留样。' : '无货不付尾款，保留测深记录。', () => close(n ? '样本归档。' : '无尾款。'))
    return
  }
  if (j.contract === 'broker' && !j.direct) {
    if (!j.compensated) {
      add('claim', '核对违约单', '商会拿不出约定药剂。先收 60 乐园币违约金，货权未转移。', () => {
        credit(60, '商会违约赔偿')
        j.compensated = true
        return '北桥商会已赔付 60 乐园币，解除撮合。'
      })
    } else if (!j.consent) {
      add('offer', '申请改为直签', '交还原合同，向原买家报每份 240 乐园币。', () => {
        j.consent = true
        return '砾川当面签字。还差你的确认。'
      })
    } else {
      add('sign', '签署直购协议', '双方同意后按原批次净货结算。', () => {
        j.direct = true
        return '双方已签字，商会不再参与。'
      })
    }
    return
  }
  const reward = n * (j.contract === 'deposit' ? 120 : j.direct ? 240 : 300)
  add('sell', '交付给砾川', '净货 ' + n + ' 份换 ' + reward + ' 乐园币，归还原样。', () => {
    credit(reward, '魂能结晶净货交付')
    return close('已交货，尾款 ' + reward + ' 乐园币。')
  }, '', true)
  if (j.contract !== 'net') return
  b.lines.push('可请站内药师杜荑换制巡潮抑制剂。全单换一瓶，另付一份未锁定的药材。下潜时在此服用，每界一次。')
  const ingredients = useItems.getState().items.filter(reagent)
  if (!ingredients.length) b.lines.push('背包暂无可用药材。')
  for (const it of ingredients) {
    add('mix.' + it.id + '.' + materialFingerprint(it), '改换一瓶 · ' + it.name + ' −1', '药师杜荑现场制作。净货全部抵价，本单不支付乐园币。', () => {
      const serial = 'rh-vial-' + (s.revision + 1)
      spend(it)
      addProduct({ name: '巡潮抑制剂', category: '消耗品', quantity: 1, equipped: false, tags: ['漫游委制'],
        gradeDesc: '蓝色', effect: '下潜时负担 −1，与减压共用窗口。每世界仅 1 剂。杜荑制 · ' + serial,
        notes: '在漫游猎人的深潜面板用药，原料为' + it.name })
      const bottle = useItems.getState().items.filter(i => i.name === '巡潮抑制剂' && i.effect.endsWith(serial))
      if (bottle.length !== 1 || bottle[0].quantity !== 1) throw Error('委制批号冲突')
      area.vial = bottle[0].id
      return close('已交货换药。杜荑以' + it.name + ' ×1 制巡潮抑制剂 ×1。')
    }, '', true)
  }
}

export function diveStep(b: Board, j: Dive) {
  const { s, add, lines, area } = b
  const deep = j.kind === 'deep'
  const rock = vein(area.key)
  const risk = deep && rock.broken
  const depth = deep ? 3 : 2
  const type = deep ? '魂能结晶' : '白沙样本'
  const carried = j.passenger ? 2 : j.cargo ? 1 : 0
  const wash = knows(s, 'dive', 12) && j.anchored || !!j.bypass
  const preview = (cost: number) => '负担 ' + j.load + ' → ' + (j.load + cost) + '/8'
  lines.push((deep ? '砾川 · 深段 310 米 · ' + terms[j.contract] : '井灯班 · 浅段 48 米') + '　负担 ' + j.load + '/8　载位 ' + carried + '/2')
  lines.push([j.support ? '接应到位' : '等候许可', j.original ? '已借原样' : '未借原样', j.anchored ? '返程锁 2' : '待留锚',
    j.cargo ? type + (j.sealed ? '已封存' : '待封') : j.passenger ? '伤员在位' : '空载'].join(' · '))
  if (j.load > 8) b.warning = '外力冲击导致超限，仅可应急处置。'
  if (j.phase === 'permit') {
    add('permit', '核对许可与返程班', '在场站员柳芷签发本段许可，返程绞盘留岗。', () => {
      j.support = true
      j.phase = 'anchor'
      return '站员柳芷在井口接应，本段许可生效。'
    })
    return
  }
  if (j.phase === 'anchor') {
    if (!j.original) add('sample', '借可靠原样', '所有权仍归委托人。排除一道假回声，上浮后须交还。', () => {
      j.original = true
      return '已核验原样与归还条款，划去右壁假回声。'
    })
    add('anchor', '锁返程锚', preview(2) + '。占一锚，预留回程。', () => {
      j.load = 2
      j.anchored = true
      j.phase = 'ready'
      return '返程锚锁在井口，保留两点返程预算。'
    }, !j.original ? '先核对原样与归还条款' : '')
    return
  }
  if (j.phase === 'ready') {
    if (knows(s, 'dive', 8)) lines.push('暗礁 · ' + (risk ? '下段引索磨断，绞盘代拉会增加 1 负担。' : '返程绞盘通畅。'))
    if (knows(s, 'snare', 10) && !j.spare) add('spare', '逆索 · 预埋备用绳', '引索若断，自动改用备用绳。', () => {
      j.spare = true
      return '已预埋一条备用绳。'
    })
    add('descend', '下潜', preview(depth) + '。遇断绳须改用绞盘或备用绳。', () => {
      j.load += depth
      j.phase = 'search'
      j.returnRisk = risk && !j.spare
      return '抵达矿脉。' + (risk ? j.spare ? '逆索替换了断绳。' : '引索已断，返程须加 1 点代拉负担。' : '绳号清晰。')
    }, !j.anchored || !j.support || !j.original ? '缺有效锚、原样或接应' : '')
    return
  }
  if (j.phase === 'pay') return deliver(b, j)
  if (j.phase === 'isolate') {
    add('isolate', '转入隔离间', '核对归属、原样与沾染标记。受托物不能在背包交易。', () => {
      j.phase = j.cargo ? 'assay' : 'pay'
      return j.cargo ? '站员已接收并封存样本，等待去深渊化。' : '已交回寄存物，空载日志待签。'
    })
    return
  }
  if (j.phase === 'assay') {
    add('assay', '委托柳芷去深渊化', '毛货 3。基础损耗 1，受污染另损耗 1。', () => {
      j.gross = 3
      j.net = j.tainted ? 1 : 2
      j.phase = 'pay'
      return '柳芷复验' + type + '，毛货 3，净货 ' + j.net + '，损耗 ' + (3 - j.net) + '。'
    })
    return
  }
  if (j.phase === 'search') {
    const expert = knows(s, 'trace', deep ? 12 : 10)
    lines.push('可靠原样已排除右壁回声。' + (expert ? '因果联系排除了左壁同貌异物。' : '另有一处同貌异物，先核对底层沉积。'))
    if (!expert && !j.error) add('decoy', '查左壁的同色矿', preview(1) + '。颜色相同，来源未核定。', () => {
      j.load++
      j.error = true
      return '左壁是假回声。因果不连，不能冒充原物。'
    })
    add('check', expert ? '循样 · 核实矿底' : '比对底层沉积', preview(1) + '。查验真伪，空矿也能交日志。', () => {
      j.load++
      j.inspected = true
      j.located = !deep || !rock.empty
      j.phase = 'load'
      return j.located ? '底层有一包真品。上游另有一名伤员。' : '底层已空，只有一名受伤的勘探员。'
    })
    return
  }
  if (!j.vented && j.load > 2) {
    if (knows(s, 'dive', 10)) add('vent', '减压 · 停留一手', preview(-1) + '。每潜一次，返程预算保持锁定。', () => {
      j.vented = true
      j.load--
      return '减压完成，保留返程锚。'
    })
    takeDose(b, j)
  }
  if (j.phase === 'rise') {
    if (j.load > 8) {
      if (j.cargo) add('unload', '卸下未交付的毛货', preview(-1) + '。原样仍随身携带。', () => {
        j.load--
        j.cargo = false
        return '放回毛货，保留受托原样。'
      })
      add('rescue', '呼援 · 转交站员', '伤员和原样由接应班带走，放弃货物，改交日志。', () => {
        j.cargo = false
        j.load = 2
        if (!j.marked || j.recovered) j.phase = 'isolate'
        return j.marked && !j.recovered ? '接应班已到浅台，仍可沿标记再入。' : '绞盘将潜员送回，站员接管受托物与伤员。'
      })
    } else if (j.marked && !j.recovered && !j.cargo) {
      add('recover', '留标回收 · 再入矿底', '先安置伤员，以原坐标重潜一次。负担回到 ' + (depth + 2) + '，无第二份货。', () => {
        if (j.passenger) { roamEvidence(s, 'diverSaved'); j.saved = true }
        j.recovered = true
        j.passenger = false
        j.load = 2 + depth
        j.phase = 'load'
        j.vented = false
        return '原坐标仍在。接应班已接人，循标回到原处。'
      })
    }
    if (j.load <= 8) add('land', '上浮到站', '结束此次潜水，站员接手。', () => {
      j.phase = 'isolate'
      return '返程锚已解开，隔离间开门。'
    })
    return
  }
  const surcharge = Number(!!j.returnRisk)
  lines.push((j.located ? '一包真品。' : '空矿。') + '伤员需两格。' +
    (surcharge ? '绞盘代拉 +1。' : '') + (wash ? '已避开普通冲刷。' : '普通冲刷 +1。') +
    (deep && rock.surge ? '另有坠底风险，外力可能再加 1。' : ''))
  if (!carried && j.located) {
    add('take', '带走' + type, preview(1) + '，占一格。', () => {
      j.cargo = true
      j.load++
      return type + '入载位。'
    }, j.load + 1 + surcharge > 8 ? '代拉后超限' : '')
    if (knows(s, 'snare', 12) && !j.marked) add('mark', '留标 · 预留返探点', '以余锚记录同一地点，可先送人再折返一次。', () => {
      j.marked = true
      return '已留回收标记。'
    })
  }
  if (!carried && !j.recovered) add('save', '救勘探员', preview(2) + '，占满两格。', () => {
    j.passenger = true
    j.load += 2
    return '已托住伤员，两格载位用尽。'
  }, j.load + 2 + surcharge > 8 ? '代拉后超限，可改由救援班接人' : '')
  if (!j.bypass && knows(s, 'balance', 10)) add('bypass', '浮标 · 绕行背流侧', '避开前方普通冲刷。', () => {
    j.bypass = true
    return '已标出恶化侧，船队改走背流。'
  })
  if (j.cargo && !j.sealed) {
    const protect = knows(s, 'balance', 12) || knows(s, 'dive', 9)
    add('seal', '先封存' + (protect ? ' · 拦一次普通沾染' : ''), '仍需隔离和去深渊化。', () => {
      j.sealed = true
      return protect ? '样本可安全通过普通污染区。' : '已封存，外层仍有沾染风险。'
    })
  }
  add('rise', carried ? '沿锚上浮' : '空载上浮', preview(surcharge + Number(!wash)) + '。冲刷导致超限时先应急处置。', () => {
    j.phase = 'rise'
    j.load += surcharge + Number(!wash) + Number(deep && rock.surge)
    j.tainted = !!j.cargo && !(j.sealed && (knows(s, 'dive', 9) || knows(s, 'balance', 12)))
    return '到达浅台，实际负担 ' + j.load + '/8。' + (j.load > 8 ? '必须先卸载、减压或呼援。' : '可上浮到站。')
  }, '', !carried)
}
