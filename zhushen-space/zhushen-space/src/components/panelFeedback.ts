type Target = Element | null | undefined

// 动效只观察现有控件。捕获切换前的选中状态，在 React 完成更新后确认新节点。
export function attachPanelFeedback() {
  const controller = new AbortController()
  const { signal } = controller
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const running = new Map<Element, Animation>()
  const pending = new Set<number>()
  const enabled = () => !signal.aborted && !reduce.matches && !document.hidden
  const stop = () => {
    for (const frame of pending) cancelAnimationFrame(frame)
    for (const motion of running.values()) motion.cancel()
    pending.clear()
    running.clear()
  }

  function after(fn: () => void) {
    const frame = requestAnimationFrame(() => {
      pending.delete(frame)
      if (enabled()) fn()
    })
    pending.add(frame)
  }

  function play(el: Target, frames: Keyframe[], duration = 195, id = 'social:feedback', delay = 0) {
    if (!enabled() || !el?.isConnected || !el.animate || !el.getClientRects().length) return
    running.get(el)?.cancel()
    const easing = id === 'pref:feedback' ? 'cubic-bezier(.2,.75,.25,1)' : 'cubic-bezier(.18,.76,.2,1)'
    const motion = el.animate(frames, { id, duration, delay, easing, fill: delay ? 'backwards' : 'none' })
    running.set(el, motion)
    const done = () => { if (running.get(el) === motion) running.delete(el) }
    motion.finished.then(done, done)
  }

  function settings(button: Element) {
    const area = button.closest('.pref-tabs,.pref-sizes,.pref-history-controls,.aps-palette,.aps-options')
    if (!area) return
    const previous = area.querySelector('button[aria-pressed=true]')
    if (previous === button) return
    const dir = previous && (button.compareDocumentPosition(previous) & Node.DOCUMENT_POSITION_FOLLOWING) ? -1 : 1
    after(() => {
      if (!button.isConnected || !button.matches('[aria-pressed=true]')) return
      if (area.matches('.pref-tabs')) {
        play(area.parentElement?.querySelector('.pref-body'), [
          { opacity: .65, translate: (dir * 4) + 'px 0' }, { opacity: 1, translate: '0 0' },
        ], 195, 'pref:feedback')
      } else {
        const target = area.matches('.pref-sizes') ? area.parentElement?.querySelector('.pref-sample') : button
        play(target, [{ scale: '.982', opacity: .7 }, { scale: '1', opacity: 1 }], 188, 'pref:feedback')
      }
    })
  }

  const reveal = (el: Target) => play(el, [{ opacity: .42, translate: '-4px 0' }, { opacity: 1, translate: '0 0' }])
  const stamp = (el: Target) => play(el, [
    { scale: .9, opacity: .66 }, { scale: 1.045, offset: .64 }, { scale: 1, opacity: 1 },
  ], 230)

  function social(button: Element, scope: Element) {
    const find = (selector: string) => scope.querySelector(selector)
    if (button.matches('.dm-tabs button[aria-pressed=false]')) {
      after(() => {
        if (!button.matches('[aria-pressed=true]')) return
        stamp(button.querySelector('svg'))
        reveal(find('.dm-inbox .dm-search svg'))
      })
    } else if (button.matches('.dm-inbox .dm-person:not([aria-current=true]),.dm-contacts .dm-person:not([aria-pressed])')) {
      after(() => {
        reveal(find('.dm-thread-head strong'))
        stamp(find('.dm-inbox [aria-current=true] .dm-portrait'))
      })
    } else if (button.matches('.dm-send .dm-primary')) {
      play(button.querySelector('svg'), [
        { translate: '0 0' }, { translate: '3px -3px', opacity: .08, offset: .42 },
        { translate: '-3px 3px', opacity: 0, offset: .43 }, { translate: '0 0', opacity: 1 },
      ], 245)
    } else if (button.matches('.dm-contacts .dm-person[aria-pressed]')) {
      after(() => stamp(find('.dm-picker-footer div>span')))
    } else if (button.matches('.diary-person[aria-pressed=false]')) {
      after(() => {
        stamp(find('.diary-owner .nr-face'))
        reveal(find('.diary-owner h3'))
      })
    } else if (button.matches('.diary-choose')) {
      after(() => reveal(find(scope.matches('[data-choosing=true]') ? '.diary-people .nr-query svg' : '.diary-owner h3')))
    } else if (button.matches('.diary-pages button[aria-pressed=false]')) {
      after(() => reveal(find('.diary-paper h4')))
    } else if (button.matches('.diary-foot button')) {
      after(() => reveal(find('.diary-foot [role=status]')))
    }
  }

  function exchange(button: Element, board: Element) {
    const category = button.closest('.atlas-trade>.overflow-x-auto')
    const history = button.matches('.atlas-trade>header>button:first-of-type:not([data-sheet-close])')
    if (!history && !category) return
    const selected = category?.querySelector('[aria-pressed=true]')
    if (selected === button) return
    const sign = history ? 0 : selected && (selected.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_PRECEDING) ? 1 : -1
    after(() => {
      if (!board.isConnected || (category && !button.matches('[aria-pressed=true]'))) return
      const list = board.querySelector(':scope>.overflow-y-auto')
      if (!list) return
      // 限定在首屏可见的四条，避免长列表级联等待。
      const box = list.getBoundingClientRect()
      let n = 0
      for (const card of list.children) {
        if (!card.matches('.rounded-xl')) continue
        const r = card.getBoundingClientRect()
        if (r.top >= box.bottom || n >= 4) break
        if (r.bottom <= box.top) continue
        play(card, [
          { opacity: .44, translate: sign * 5 + 'px ' + (history ? 4 : 0) + 'px' },
          { opacity: 1, translate: '0 0' },
        ], 205, 'exchange-feedback', n++ * 24)
      }
    })
  }

  document.addEventListener('click', event => {
    if (!enabled() || !(event.target instanceof Element)) return
    const button = event.target.closest('button:enabled')
    if (!button) return
    const panel = button.closest('.pref-frame,.diary-frame,.atlas-dm,.atlas-trade')
    if (!panel) return
    if (panel.matches('.pref-frame')) settings(button)
    else if (panel.matches('.atlas-trade')) exchange(button, panel)
    else social(button, panel)
  }, { capture: true, signal })
  document.addEventListener('visibilitychange', stop, { signal })
  reduce.addEventListener('change', stop, { signal })
  return () => { controller.abort(); stop() }
}
