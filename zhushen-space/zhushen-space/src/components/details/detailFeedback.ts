type Target = Element | null | undefined
type Section = 'archive' | 'company' | 'venue' | 'crest' | 'manager'
const easing = 'cubic-bezier(.18,.76,.2,1)'
const venueSheets = new Set(['combatSetup', 'Combat', 'Arena', 'Enhance', 'Craft', 'Chest', 'Gem', 'SkillUpgrade', 'SystemShop', 'Joy'])
const crestPanels = [
  '.forge-titles', '.forge-achieve', '.forge-builds', '.path-desk', '.forge-wardrobe',
  '.atlas-misc', '.adv-sheet', '.atlas-vault', '.atlas-monument', '.atlas-chaosWorld',
  '.atlas-workshop', '[data-sheet=tts]', '[data-sheet=TurnInsight]', '[data-sheet=Audit]',
  '[data-sheet=Backpack][aria-label="钱包流水"]',
].join(',')

function direction(button: Element, previous: Target) {
  return previous && (button.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1
}

// 在控件原有的点击处理结束后读取界面结果，不接管按键、请求或游戏状态。
export function attachDetailFeedback() {
  const controller = new AbortController()
  const { signal } = controller
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const running = new Map<Element, Animation>()
  const pending = new Map<Element, number>()
  const enabled = () => !document.hidden && !reduced.matches && !signal.aborted

  function stop() {
    for (const frame of pending.values()) cancelAnimationFrame(frame)
    pending.clear()
    for (const animation of running.values()) animation.cancel()
    running.clear()
  }

  function after(scope: Target, action: () => void) {
    if (!scope) return
    const last = pending.get(scope)
    if (last !== undefined) cancelAnimationFrame(last)
    pending.set(scope, requestAnimationFrame(() => {
      pending.delete(scope)
      if (enabled() && scope.isConnected) action()
    }))
  }

  function play(section: Section, target: Target, frames: Keyframe[], duration: number, delay = 0) {
    if (!target?.isConnected || !target.animate || !target.getClientRects().length) return
    running.get(target)?.cancel()
    const animation = target.animate(frames, {
      id: section + ':feedback', duration, delay, fill: delay ? 'backwards' : 'none',
      easing: section === 'company' ? 'cubic-bezier(.18,.78,.22,1)' : easing,
    })
    running.set(target, animation)
    const clear = () => {
      if (running.get(target) === animation) running.delete(target)
    }
    animation.finished.then(clear, clear)
  }

  function slide(section: Section, target: Target, x: number, opacity: number, ms: number, delay = 0) {
    play(section, target, [{ opacity, translate: x + 'px 0' }, { opacity: 1, translate: '0 0' }], ms, delay)
  }

  function archive(b: Element, scope: Element) {
    const tabs = b.closest('.sm-tabs,.wc-flex nav,.atlas-tabs,.atlas-records,.atlas-catalog-filter')
    const topic = b.matches('.sm-title[aria-expanded=false]')
    if (!tabs && !topic && !b.matches('.sm-ref')) return
    const selected = '[aria-pressed=true],[aria-current=true]'
    const previous = tabs?.querySelector(selected)
    if (previous === b) return
    const dir = direction(b, previous)
    after(scope, () => {
      if (topic) {
        if (b.matches('[aria-expanded=true]')) {
          play('archive', b.querySelector('.sm-number'), [
            { opacity: .52, scale: .89 }, { opacity: 1, scale: 1.055, offset: .62 }, { scale: 1 },
          ], 220)
        }
        return
      }
      if (tabs && !b.matches(selected)) return
      const title = scope.querySelector('.sm-body h3,.atlas-reader .atlas-spot h2,.wc-scroll :is(h2,h3),.atlas-library button:first-child>div,.atlas-reader h3')
      slide('archive', title, dir * 5, .38, 195)
      const glyph = scope.querySelector('.wc-flex nav button[aria-pressed=true] small')
      play('archive', glyph, [{ scale: .82, opacity: .48 }, { scale: 1.075, opacity: 1, offset: .61 }, { scale: 1 }], 215)
    })
  }

  function company(b: Element) {
    const pulse = (el: Target) => play('company', el, [
      { scale: .86, opacity: .55 }, { scale: 1.06, offset: .64 }, { scale: 1, opacity: 1 },
    ], 205)
    if (b.matches('.atlas-channel button[title^="点赞"]')) {
      after(b, () => { if (b.getAttribute('title') === '已点赞') pulse(b) })
    } else if (b.matches('.nd-cultivate button:is([aria-label^="增加"],[aria-label^="减少"])')) {
      const count = b.parentElement?.querySelector('span')
      const before = count?.textContent
      after(count, () => { if (count?.textContent !== before) pulse(count) })
    } else if (b.matches('.atlas-faction-button[aria-expanded=false]')) {
      after(b, () => { if (b.matches('[aria-expanded=true]')) pulse(b.firstElementChild) })
    } else if (b.matches(':is(.atlas-team,.atlas-cosmos,.atlas-channel,.atlas-produce,.atlas-assist) button[aria-pressed=false]')) {
      const panel = b.closest('.atlas-view')
      const dir = direction(b, b.parentElement?.querySelector('button[aria-pressed=true]'))
      after(panel, () => {
        if (!b.matches('[aria-pressed=true]')) return
        const area = panel?.querySelector('.atlas-entities,.atlas-channel-posts,:scope>.overflow-y-auto')
        if (!area) return
        const box = area.getBoundingClientRect()
        let n = 0
        for (const card of area.children) {
          const r = card.getBoundingClientRect()
          if (r.top >= box.bottom) break
          if (r.bottom <= box.top || !r.height) continue
          slide('company', card, dir * 4, .56, 205, n * 18)
          if (++n === 3) break
        }
      })
    }
  }

  function venue(b: Element, box: Element) {
    const current = b.getAttribute('aria-pressed')
    const step = b.closest('.forge-stepper,.forge-chest-row')?.querySelector('.forge-stepper :is(span,input)')
    const value = () => step instanceof HTMLInputElement ? step.value : step?.textContent
    const initial = value()
    const cue = (el: Target, dir = 1) => slide('venue', el, dir * 3, .6, 203)
    after(box, () => {
      if (step && initial !== value()) {
        play('venue', step, [
          { opacity: .5, translate: Number(initial) > Number(value()) ? '0 -2px' : '0 2px' },
          { opacity: 1, translate: '0 0' },
        ], 158)
      } else if (b.matches('.pc-fighter [aria-pressed]') && b.getAttribute('aria-pressed') !== current) {
        const ally = b.matches(':first-child')
        cue(box.querySelector(ally ? '.pc-sides>div:first-child p' : '.pc-sides>div:last-child p'), ally ? -1 : 1)
      } else if (b.matches('.temper-list button[aria-pressed=true]') && current === 'false') {
        play('venue', box.querySelector('.temper-dial'), [{ rotate: '-12deg', opacity: .45 }, { rotate: '0deg', opacity: 1 }], 295)
        cue(box.querySelector('.temper-chance strong'))
      } else if (b.matches('.arena-history')) {
        cue(box.querySelector('.arena-tools,.arena-records .arena-place'), -1)
      } else if (b.matches('.forge-part,.forge-stepper button')) {
        cue(box.querySelector('.forge-staging .forge-caption span,.craft-bill strong'))
      } else if (b.matches('.cb-card,.cb-quick button,.cb-actions button,.joy-photo') && b.matches('[aria-pressed=true]') && current === 'false') {
        cue(b.querySelector('.cb-name,.cb-forecast,svg'))
      } else if (b.matches('.forge-strip button,.forge-list-label+div button,.temper-nav button')) {
        cue(box.querySelector('.forge-caption h3,.temper-label h3,.forge-balances strong'))
      }
    })
  }

  function crest(b: Element, scope: Element) {
    const tab = b.closest('.atlas-tabs,.path-tabs,.forge-strip,.atlas-facets')
    const current = tab?.querySelector('[aria-pressed=true]')
    if (current === b) return
    const dir = direction(b, current)
    const touch = (el: Target, stamp = false, sign = 1) => {
      if (stamp) play('crest', el, [{ opacity: .45, scale: .82 }, { opacity: 1, scale: 1.06, offset: .68 }, { scale: 1 }], 235)
      else slide('crest', el, sign * 4, .56, 186)
    }
    after(scope, () => {
      const icon = b.querySelector('svg')
      if (tab) {
        if (b.matches('[aria-pressed=false]')) return
        // 公共页签已有图标回弹，避免同一图标重复播放。
        if (!icon || !tab.matches('.atlas-tabs,.path-tabs')) touch(icon ?? b, !!icon, dir)
        const first = scope.querySelector('.path-view .path-seal,.forge-track>span,.atlas-task-title,.atlas-entry strong,.atlas-spot strong')
        if (first) touch(first, first.matches('.path-seal'), dir)
      } else if (b.matches('.path-node')) {
        touch(icon, true)
        touch(scope.querySelector('.path-detail-head>span'))
      } else if (b.matches('.pc-insight-head button')) touch(scope.querySelector('.pc-insight-head p'))
      else if (scope.matches('.forge-titles')) touch(scope.querySelector('.forge-worn strong,.forge-worn b,footer .font-bold,.forge-worn'))
      else if (b.matches('.adv-reference,.adv-tool,.path-options button,.path-budget,.adv-caption button')) touch(icon ?? b, true)
      else if (b.matches('[aria-pressed=true],[aria-expanded=true]') || scope.matches('.forge-builds,.atlas-monument,.atlas-vault,[data-sheet=tts],[aria-label="钱包流水"]')) {
        touch(icon ?? b, !!icon)
      }
    })
  }

  function click(e: MouseEvent) {
    if (!enabled() || !(e.target instanceof Element)) return
    const b = e.target.closest('button,summary,.vm-entry,.cursor-pointer')
    if (!b || b.matches(':disabled,[data-sheet-close],[aria-disabled=true]')) return
    const manager = b.closest('.pc-manager,.vm-directory,.vm-choices,.pref-page[data-page=story-memory]')
    if (manager && b.matches('.pc-manager button[aria-pressed=false],.vm-choices button[aria-pressed=false],.vm-entry,details>summary')) {
      const entry = b.matches('.vm-entry')
      const frame = manager.closest('.pref-frame')
      // 目录条目进入子页后会卸载，标题仍属于同一设置面板。
      after(entry ? frame : b, () => {
        const target = entry ? frame?.querySelector('.pref-crumb h1') : b.querySelector('svg') ?? b
        slide('manager', target, -3, .52, 185)
      })
      return
    }
    const panel = b.closest(crestPanels)
    if (panel) return crest(b, panel)
    const button = e.target.closest('button:enabled')
    if (!button) return
    const scope = button.closest('.sm-dialog,.wc-shell,.atlas-worldRecord,.atlas-worldLib')
    if (scope) return archive(button, scope)
    const sheet = button.closest<HTMLElement>('[data-sheet]')
    if (sheet && venueSheets.has(sheet.dataset.sheet ?? '')) return venue(button, sheet)
    company(button)
  }

  document.addEventListener('click', click, { capture: true, passive: true, signal })
  document.addEventListener('visibilitychange', stop, { signal })
  reduced.addEventListener('change', stop, { signal })
  return () => {
    controller.abort()
    stop()
  }
}
