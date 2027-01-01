import { roamEvidence } from './roam'
import { knows, permission, type Board, type Relay } from './roamJourneyBoard'

export function relayOrders(b: Board) {
  const { area, lines, add } = b
  lines.push('魔镰迎首潮，你以漫游猎人身份调流，灭法者收尾。各自入阵、应答，任何一人缺席都要停下。')
  lines.push('第 2、4 股后可发信号，再过一股才能交棒。承受上限 5 格。交棒后仍须守城，不授予元素之眼或阶位。')
  if (area.relay) lines.push('本界实战 · ' + area.relay)
  for (const kind of ['drill', 'relay'] as const) {
    const real = kind === 'relay'
    add(kind, real ? '第六股潮以后' : '交棒 · 三席演练',
      real ? '本界一次。先在调衡页结清一站。要有在场、可行动且友好的魔镰和灭法者各一人，须为好友、队友或信任至少 40。' : '教场投影，不影响当地人和真实站点。', () => {
        b.begin({ kind, actors: real ? b.env.actors : undefined, phase: 'meet', wave: 0, load: 0 })
        return real ? '场外敌军逼近。魔镰与灭法者分别走进城门。' : '教场布置好三席投影。'
      }, permission(b, 13, real) || (real && (area.relay ? '本界已结案' : !area.sites ? '先向本界一站交班，取得阵址记录' : !b.env.actors ? '缺独立在场的魔镰和灭法席' : '')) || '', real)
  }
}

export function relayStep(b: Board, j: Relay) {
  const { s, area, lines, add } = b
  const real = j.kind === 'relay'
  const scythe = j.actors?.scytheName || '赫烬'
  const closer = j.actors?.closerName || '砾川'
  if (real && (!j.actors || b.env.actors?.scythe !== j.actors.scythe || b.env.actors.closer !== j.actors.closer)) {
    b.warning = '原定三席已不齐，待原班归位或弃阵。'
    return
  }
  const end = (win: boolean, note: string) => {
    if (real) {
      area.relay = note
      if (!win) area.abandoned ??= '北城门'
    }
    if (win) {
      roamEvidence(s, 'relay')
      if (real) roamEvidence(s, 'cityHeld')
    }
    b.finish()
    return (real ? '三席仪式' : '演练') + ' · ' + note
  }
  lines.push((real ? '城门阵址' : '教场投影') + '　中段 ' + j.wave + ' 股　承受 ' + j.load + '/5')
  lines.push('首席 · 魔镰' + scythe + (j.scythe ? ' 已应答' : ' 待应答') + '　中席 · 你　末席 · 灭法者' + closer + (j.closer ? ' 已应答' : ' 待应答'))
  if (j.phase === 'meet') {
    if (!j.scythe) add('scythe', '请' + scythe + '接首冲', '核验独立的魔镰席与现场应答。', () => {
      j.scythe = true
      return scythe + '把镰尖插进地缝。“开头交给我，听到第二声再上。”'
    })
    if (!j.closer) add('closer', '请' + closer + '负责末段', '确认灭法席在场，约定信号延迟。', () => {
      j.closer = true
      return closer + '验过末席阵纹。“我答应接。信号到了，还要一股潮才能站稳。”'
    })
    if (!j.guard) add('guard', '调守军进内城', '核对城门、撤离路线和守备席。', () => {
      j.guard = true
      return '兰禾将守备班调至阵门，撤离队还需五股潮。'
    })
    if (!j.aligned) add('array', '验阵并校正亲和', '巡查首、中、末三处阵纹与双源通道。', () => {
      j.aligned = true
      return '阵式贯通，双源亲和校验通过。你能承受五股潮。'
    })
    add('join', '应答并入中席', '首冲后须完成交棒，提前离开会弃阵。', () => {
      j.phase = 'head'
      return '三席分别答应，' + scythe + '独自迎上首冲。'
    }, !j.scythe || !j.closer || !j.guard || !j.aligned ? '先取得两名同伴同意、守城与阵式记录' : '')
  } else if (j.phase === 'head') {
    add('receive', '确认首冲完成，接过中段', '看见' + scythe + '离阵才可接棒。', () => {
      j.phase = 'flow'
      return '镰锋离阵，第一股潮正向你涌来。'
    })
  } else if (j.phase === 'flow') {
    lines.push('第 2、4 股后可发信号。第 3 股交棒时撤离未完，第 5 股敌军会撞门。')
    if (!j.signal && (j.wave === 2 || j.wave === 4)) add('signal', '发交棒信号', '再承受一股，等待末席确认。', () => {
      j.signal = j.wave
      return closer + '应声，还要再守一股。'
    })
    if (j.signal) lines.push('已发信号，下一股后核验末席。')
    if (j.signal === 4 && knows(s, 'snare', 13) && !j.secured)
      add('alarm', '空席预警 · 预拦撞门队', '敌方将打断下一席入阵，立刻让守军截住。', () => {
        j.secured = true
        return '诱线响过一次，守军提前截住了撞门队。'
      })
    if (j.signal && !j.signed && knows(s, 'trace', 13)) add('target', '交标 · 递交撞门队源迹', '已目击行动，交给末席拦截，无额外伤害。', () => {
      j.signed = j.secured = true
      return closer + '接过联系，在城门侧截住撞门队。'
    })
    const drain = Object.values(area.sites ?? {}).find(st => st && st.slots > 0 && Math.abs(st.bias) < 3)
    if (knows(s, 'balance', 13) && !j.diverted) add('spill', '分洪 · 预留承接槽', '下一股转入空槽，减少一格承受。', () => {
      if (real && drain) drain.slots--
      j.diverted = true
      return '一格承接槽已锁，下一股分洪。'
    }, real && !drain ? '本站没有空余的承接槽' : '')
    add('wave', '承受第 ' + (j.wave + 1) + ' 股', j.wave === 4 && !j.signal ? '错过最后信号将弃阵。' : '本股结束再核对交棒条件。', () => {
      j.wave++
      j.load = j.wave - Number(!!j.diverted)
      if (j.wave >= 5 && !j.signal) return end(false, '错过信号，末席无人接棒，阵式失去主导。')
      if (j.signal) j.phase = j.wave === 5 && !j.secured ? 'relief' : 'transfer'
      if (j.wave >= 5) j.evacuated = true
      return '中段第 ' + j.wave + ' 股。' + (j.phase === 'relief' ? closer + '被撞门队拦住！' : j.signal ? '末席已站稳。' : '阵门还在。')
    }, '', j.wave === 4 && !j.signal)
  } else if (j.phase === 'relief') {
    b.warning = '末席受袭。不可继续硬扛，必须求援或弃阵。'
    add('help', '请求守军掩护', '护送' + closer + '到位，你要留下补守城门。', () => {
      j.phase = 'transfer'
      return '守军护送' + closer + '站稳，门上缺人。'
    })
  } else if (j.phase === 'transfer') {
    if (knows(s, 'dive', 13) && !j.rescued) add('carry', '托离 · 带走负伤的' + scythe + '', '末席已稳定，先把退阵者送到安全区。', () => {
      j.rescued = true
      return scythe + '已抵达内城救护站。'
    })
    add('transfer', '交棒并留守', closer + '接末段，仪式进入反馈期。', () => {
      j.phase = 'city'
      return closer + '接阵。' + (j.evacuated ? '撤离已经完成，还差最后一道门。' : '撤离队仍在城外！')
    })
  } else {
    if (!j.evacuated) add('cover', '掩护撤离队', '先把城外人带回，再关门。', () => {
      j.evacuated = true
      return '撤离队过桥。'
    })
    add('defend', '守住反馈期', '关门护阵，等到最后一股潮声消失。', () =>
      end(true, closer + '收尾，反馈期守城成功。' + (j.rescued ? scythe + '已获救。' : '') + '元素之眼另由世界核定。'),
    !j.evacuated ? '撤离队尚未进城' : '', true)
    add('leave', '提前离城', '无人守门，阵址失守。', () => end(false, '反馈期失守，仪式中断。'), '', true)
  }
}
