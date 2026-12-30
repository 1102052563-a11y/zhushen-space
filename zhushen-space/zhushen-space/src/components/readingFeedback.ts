// 只在现有操作完成后装饰可见元素。虚拟列表挂载、读档、流式增量均不触发入场。
const one = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const all = (root: ParentNode, selector: string) => root.querySelectorAll<HTMLElement>(selector);
const active = new Map<Element, Animation>();
const frames = new Map<string, number>();
const marks = new Map<Element, number>();
let motion: MediaQueryList | undefined;
const enabled = () => motion && !motion.matches && !document.hidden && typeof Element.prototype.animate === 'function';

function play(node: Element | null, keys: Keyframe[], duration: number, delay = 0) {
  if (!node?.isConnected || !enabled() || !node.getClientRects().length) return;
  active.get(node)?.cancel();
  const anim = node.animate(keys, {
    id: 'detail:feedback', duration, delay, easing: 'cubic-bezier(.18,.78,.22,1)', fill: 'backwards',
  });
  active.set(node, anim);
  const clear = () => { if (active.get(node) === anim) active.delete(node); };
  anim.finished.then(clear, clear);
}

function reveal(node: Element | null, x = 0, y = -4, duration = 198, delay = 0) {
  play(node, [{ opacity: .43, translate: x + 'px ' + y + 'px' }, { opacity: 1, translate: '0 0' }], duration, delay);
}

function pulse(node: Element | null) {
  play(node, [{ opacity: .6, scale: '.97' }, { opacity: 1, scale: '1.045', offset: .55 }, { opacity: 1, scale: '1' }], 230);
}

// 同一个操作只保留最新一帧。等待虚拟楼层时才短暂重试，不监听整棵 DOM。
function afterRender(key: string, read: () => void | boolean, waitMs = 0) {
  if (!enabled()) return;
  const pending = frames.get(key);
  if (pending != null) cancelAnimationFrame(pending);
  const end = performance.now() + waitMs;
  const step = () => {
    frames.delete(key);
    if (enabled() && read() === false && performance.now() < end) frames.set(key, requestAnimationFrame(step));
  };
  frames.set(key, requestAnimationFrame(step));
}

function revealRecords(message: Element) {
  const boxes = all(message, '[data-zs-box], [data-settle-report]');
  let count = 0;
  for (const box of boxes) {
    if (count === 4) break;
    const bounds = box.getBoundingClientRect();
    if (bounds.bottom < 0 || bounds.top > window.innerHeight) continue;
    count++;
    const inside = (selector: string) => one(box, selector);
    play(inside(':scope > .rec-top .mark'), [
      { opacity: .28, transform: 'rotate(-16deg) scale(.77)' },
      { opacity: 1, transform: 'none' },
    ], 320);
    play(inside(':scope > .rec-top .rec-rule'), [
      { transform: 'scaleX(.04)', opacity: .4 }, { transform: 'none', opacity: 1 },
    ], 420);
    reveal(inside(':scope > .rec-body .rec-name, :scope > .rec-top .rec-name'), 0, 3, 240, 40);
    play(inside(':scope > .rec-body .rec-result'), [
      { opacity: .45, scale: '1.18' }, { opacity: 1, scale: '1' },
    ], 280, 140);
    reveal(inside(':scope > .rec-body .income .rec-value'), 0, 4, 320, 180);
    reveal(inside(':scope > .rec-body:only-child, :scope > .zs-formula, :scope > .rec-top .zs-meta, :scope > .settlement-body > .zs-world-section, .ws-grade, :scope > h4'), 0, 2, 260, 65);
    for (const value of Array.from(all(box, '.rec-vital svg, .zs-share, .ws-value')).slice(0, 4)) {
      play(value, [{ opacity: .56 }, { opacity: 1 }], 240, 140);
    }
  }
}

export function revealPosted(id: number) {
  afterRender('message-' + id, () => {
    const msg = one(document, '#chat .mes[data-msg-id="' + id + '"]');
    if (!msg) return false;
    if (msg.getAttribute('is_user') === 'true') {
      reveal(one(msg, '.mes_text'), 7, 0, 179);
      revealRecords(msg);
      return;
    }
    const heading = one(msg, '.narrative-heading');
    const content = one(msg, '.narrative-content');
    if (!content || !heading) return false;
    msg.classList.add('lh-new');
    clearTimeout(marks.get(msg));
    marks.set(msg, window.setTimeout(() => {
      marks.delete(msg);
      msg.classList.remove('lh-new');
    }, 610));
    reveal(one(heading, 'svg'), -5, 0, 210);
    play(content, [{ opacity: .8 }, { opacity: 1 }], 188);
    revealRecords(msg);
  }, 650);
}

export function revealSearchHit() {
  if (enabled()) reveal(one(document, '.game-pages [data-search-hit]'), -3, 0, 165);
}

export function revealChanges(dialog: HTMLDialogElement, filtered: boolean) {
  if (!enabled()) return;
  const box = dialog.getBoundingClientRect();
  let delay = 0;
  for (const article of all(dialog, '[data-outcome]')) {
    const rect = article.getBoundingClientRect();
    if (rect.top >= box.bottom) break;
    if (rect.bottom <= box.top) continue;
    if (filtered) reveal(article, 0, 5, 170, delay);
    else reveal(one(article, 'strong+span'), -4, 0, 205, 85 + delay);
    for (const row of all(article, 'li[data-diff]')) {
      const r = row.getBoundingClientRect();
      if (r.top > box.bottom) break;
      if (r.bottom < box.top) continue;
      const next = one(row, '[aria-label="新值"]');
      if (!next) continue;
      reveal(next.previousElementSibling, -3, 0, 174, delay + 45);
      reveal(next, -4, 0, 205, delay + 83);
      reveal(next.nextElementSibling, 0, 3, 215, delay + 115);
      delay = Math.min(delay + 36, 170);
    }
  }
}

function showDetail(btn: HTMLElement) {
  if (btn.getAttribute('aria-expanded') !== 'true') return;
  if (btn.matches('[data-condition],.forge-status')) {
    const block = btn.hasAttribute('data-condition') ? btn.nextElementSibling : btn.parentElement?.nextElementSibling;
    if (!block) return;
    reveal(block, -4, 0, 190);
    Array.from(all(block, ':scope>div')).slice(0, 6).forEach((line, i) => reveal(line, -4, 0, 186, i * 24));
    return;
  }
  const group = btn.closest('.dossier-vitals,.dossier-attributes,.dossier-derived');
  const box = group?.matches('.dossier-derived') ? group.parentElement : group;
  const part = box && one(box, '[data-breakdown]');
  if (part) {
    reveal(part, 0, -5, 210);
    Array.from(all(part, ':scope>div>span:last-child')).slice(0, 7).forEach((x, i) => reveal(x, -4, 0, 186, 28 * i));
  }
  pulse(one(btn, ':scope>div>div:first-child>span:last-child') || one(btn, ':scope>span:last-child'));
}

function respond(event: MouseEvent) {
  if (!enabled() || !(event.target instanceof Element)) return;
  const btn = event.target.closest<HTMLElement>('button,summary');
  if (!btn) return;
  const row = btn.closest('dialog[data-sheet=history] li');
  if (row) {
    afterRender('value', () => reveal(one(row, 'form,[role=status]')));
  } else if (btn.closest('#player-panel')) {
    if (btn.matches('[data-condition],.forge-status,.dossier-gauges>button,.dossier-stat button[aria-expanded],.dossier-derived button')) {
      afterRender('detail', () => showDetail(btn));
    } else if (btn.closest('.dossier-stat,.dossier-step')) {
      const stat = btn.closest('.dossier-stat');
      afterRender('points', () => {
        pulse(stat && one(stat, '[title="待确认的加点"]'));
        reveal(one(document, '#player-panel .dossier-attributes .dossier-title .text-gold'), 0, 2);
      });
    } else if (btn.tagName === 'SUMMARY') {
      afterRender('identity', () => { if (btn.parentElement?.matches('details[open]')) reveal(btn.nextElementSibling); });
    }
  } else if (btn.matches('.game-pages [aria-label="对话历史"] button[title*="最新"]')) {
    afterRender('latest', () => {
      const heading = one(document, '#chat .last_mes .narrative-heading');
      if (!heading) return false;
      reveal(heading, -7, 0);
    }, 650);
  }
}

function stop() {
  for (const a of active.values()) a.cancel();
  active.clear();
  for (const frame of frames.values()) cancelAnimationFrame(frame);
  frames.clear();
  for (const [msg, timer] of marks) {
    clearTimeout(timer);
    msg.classList.remove('lh-new');
  }
  marks.clear();
}

export function attachReadingFeedback() {
  motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  motion.addEventListener('change', stop);
  document.addEventListener('visibilitychange', stop);
  document.addEventListener('click', respond, true);
  return () => {
    motion?.removeEventListener('change', stop);
    motion = undefined;
    document.removeEventListener('visibilitychange', stop);
    document.removeEventListener('click', respond, true);
    stop();
  };
}
