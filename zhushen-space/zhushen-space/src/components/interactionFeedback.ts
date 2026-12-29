import { useLayoutEffect, useRef } from 'react';
import { useMisc } from '../store/miscStore';
import { useTurnChanges, type TurnChangeRecord } from '../store/turnChangesStore';

const one = (root: ParentNode, selector: string) => root.querySelector<HTMLElement>(selector);
const all = (root: ParentNode, selector: string) => Array.from(root.querySelectorAll<HTMLElement>(selector));
const running = new Map<Element, Animation>();
const canMove = () => typeof window !== 'undefined' && !!Element.prototype.animate &&
  !document.hidden && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function play(el: Element | null, frames: Keyframe[], duration = 220, delay = 0) {
  if (!el?.isConnected || !canMove()) return;
  running.get(el)?.cancel();
  const animation = el.animate(frames, {
    id: 'panel:motion', duration, delay, fill: 'backwards', easing: 'cubic-bezier(.19,.8,.25,1)',
  });
  running.set(el, animation);
  const release = () => { if (running.get(el) === animation) running.delete(el); };
  animation.finished.then(release, release);
  return animation;
}

function reveal(node: Element | null, distance = 6, delay = 0) {
  play(node, [{ translate: '0 ' + distance + 'px', opacity: .22 }, { translate: '0 0', opacity: 1 }], 215, delay);
}

function pulse(node: Element | null) {
  play(node, [{ scale: '.93', opacity: .68 }, { scale: '1.04', offset: .54 }, { scale: '1', opacity: 1 }], 240);
}

function intersects(a: DOMRect, b: DOMRect) {
  return a.bottom > b.top && a.top < b.bottom && a.right > b.left && a.left < b.right;
}

// 位置仅随当前这组卡片存活。编辑名称不重置当前阅读区，也不把位置写入存档。
export function useWorldReader(index: number, name: string) {
  const reader = useRef<HTMLDivElement>(null);
  const positions = useRef(new Map<string, number>());
  const last = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const body = reader.current;
    if (!body) return;
    const previous = last.current;
    last.current = index;
    if (index !== previous) {
      body.scrollTop = positions.current.get(name) ?? 0;
      const title = one(body.parentElement!, '.atlas-world-title');
      if (canMove() && title) {
        if (previous === undefined) {
          reveal(title);
          reveal(body, 9, 35);
        } else {
          const sign = Math.sign(index - previous);
          const slide = (node: HTMLElement, px: number, delay: number) => play(node,
            [{ translate: sign * px + 'px 0', opacity: .24 }, { translate: '0 0', opacity: 1 }], 235, delay);
          all(title, ':scope > :not(.world-cover)').forEach(node => slide(node, 13, 0));
          const viewport = body.getBoundingClientRect();
          all(body, ':scope > div').filter(node => intersects(node.getBoundingClientRect(), viewport))
            .forEach((node, i) => slide(node, 18, Math.min(6, i) * 16));
        }
      }
    }
    const memory = positions.current;
    const remember = () => memory.set(name, body.scrollTop);
    body.addEventListener('scroll', remember, { passive: true });
    const card = body.closest('.atlas-world-card');
    card?.addEventListener('click', remember, true);
    return () => {
      body.removeEventListener('scroll', remember);
      card?.removeEventListener('click', remember, true);
    };
  }, [index, name]);
  return reader;
}

// 只测可见项，先读取位置，再在原组件完成更新后播放位移。文字始终按实际尺寸绘制。
function capture(region: HTMLElement, selector: string) {
  const viewport = region.getBoundingClientRect();
  const boxes = new Map<HTMLElement, DOMRect>();
  const nodes = region.querySelectorAll<HTMLElement>(selector);
  for (const node of nodes) {
    const box = node.getBoundingClientRect();
    if (box.top >= viewport.bottom && boxes.size) break;
    if (intersects(box, viewport)) boxes.set(node, box);
  }
  return boxes;
}

function reflow(region: HTMLElement, selector: string, active?: HTMLElement | null) {
  const before = capture(region, selector);
  return () => {
    for (const node of before.keys()) running.get(node)?.cancel();
    const after = capture(region, selector);
    let order = 0;
    for (const [node, box] of after) {
      const old = before.get(node);
      if (!old) { reveal(node, 7, Math.min(order++, 5) * 16); continue; }
      const x = old.x - box.x, y = old.y - box.y;
      const width = box.width - old.width, height = box.height - old.height;
      if (Math.abs(x) + Math.abs(y) + Math.abs(width) + Math.abs(height) < 1) continue;
      const main = active === node;
      const far = !main && (Math.abs(x) > 80 || Math.abs(y) > box.height + 30);
      const limit = far ? 16 : main ? 22 : 126;
      const clamp = (v: number) => Math.max(-limit, Math.min(v, limit));
      const start: Keyframe = { translate: clamp(x) + 'px ' + clamp(y) + 'px', opacity: far ? .12 : Math.abs(x) > 36 ? .45 : 1 };
      const end: Keyframe = { translate: '0 0', opacity: 1 };
      if (main && (width > 0 || height > 0)) {
        const w = Math.max(0, width);
        start.clipPath = 'inset(0 ' + (x > 5 ? 0 : w) + 'px ' + Math.max(0, height) + 'px ' + (x > 5 ? w : 0) + 'px)';
        end.clipPath = 'inset(0 0px 0px 0px)';
      }
      play(node, [start, end], main ? 265 : 226, far ? 40 : 0);
    }
  };
}

function switchMark(group: HTMLElement) {
  const selected = () => one(group, 'button[aria-pressed=true]');
  const from = selected(), start = from?.getBoundingClientRect();
  return () => {
    const to = selected();
    if (!start || !to || from === to || !canMove()) return;
    const box = to.getBoundingClientRect();
    const vertical = Math.abs(start.y - box.y) > Math.abs(start.x - box.x);
    const line = document.createElement('i');
    line.className = 'feedback-mark';
    line.setAttribute('aria-hidden', 'true');
    Object.assign(line.style, {
      left: (vertical ? box.x : box.x + 6) + 'px', top: (vertical ? box.y + 4 : box.bottom - 2) + 'px',
      width: (vertical ? 2 : box.width - 12) + 'px', height: (vertical ? box.height - 8 : 2) + 'px',
    });
    document.body.append(line);
    const anim = play(line, [
      { translate: (start.x - box.x) + 'px ' + (start.y - box.y) + 'px', opacity: .47 },
      { opacity: 1, offset: .6 }, { translate: '0 0', opacity: 0 },
    ], 300);
    const remove = () => line.remove();
    if (anim) anim.finished.then(remove, remove);
    else remove();
  };
}

function itemFeedback(button: HTMLElement, signal: AbortSignal) {
  const root = document.getElementById('root');
  if (!root) return;
  const source = button.getBoundingClientRect();
  const selector = '[data-sheet=ItemDetail],[data-sheet=Equipment]';
  if (one(root, selector)) return;
  const observer = new MutationObserver(() => {
    const panel = one(root, selector);
    if (!panel) return;
    end();
    if (!button.isConnected || !canMove()) return;
    const box = panel.getBoundingClientRect();
    const x = (source.x + source.width / 2 - box.x) / Math.max(box.width, 1) - .5;
    const y = (source.y + source.height / 2 - box.y) / Math.max(box.height, 1) - .5;
    play(panel, [{ opacity: .2, translate: x * 14 + 'px ' + y * 12 + 'px', scale: '.978' },
      { opacity: 1, translate: '0 0', scale: '1' }], 216);
    all(panel, '.item-body > :not(style)').slice(0, 4).forEach((n, i) => reveal(n, 6, 28 + 20 * i));
  });
  const timer = window.setTimeout(end, 800);
  function end() {
    clearTimeout(timer);
    observer.disconnect();
    signal.removeEventListener('abort', end);
  }
  signal.addEventListener('abort', end, { once: true });
  observer.observe(root, { subtree: true, childList: true });
}
// 生命值只读已确认的本回合记录。覆盖层独立于 React 的数字文本，连续结算时立即取消旧动画。
function turnFeedback(record: TurnChangeRecord) {
  if (!canMove()) return;
  const button = one(document, '.turn-strip > button[aria-haspopup=dialog]');
  if (button) {
    button.classList.add('turn-confirmed');
    const signal = play(button, [
      { boxShadow: 'inset 0 0 0 1px rgb(var(--c-gold)/0)' },
      { boxShadow: 'inset 0 0 0 1px rgb(var(--c-gold)/.65)', offset: .28 },
      { boxShadow: 'inset 0 0 0 1px rgb(var(--c-gold)/0)' },
    ], 825);
    const finish = () => { if (!running.has(button)) button.classList.remove('turn-confirmed'); };
    signal?.finished.then(finish, finish);
  }
  const change = record.changes.find(r => r.target?.kind === 'player' && r.target.key === 'hp' || r.label === '主角 HP');
  if (!change || typeof change.before !== 'number' || typeof change.after !== 'number') return;
  const gauge = one(document, '.dossier-gauges > button:first-child');
  if (!gauge || !gauge.getClientRects().length || getComputedStyle(gauge).visibility === 'hidden') return;
  const number = one(gauge, ':scope > div > div:first-child > span:last-child');
  const bar = one(gauge, '.barfill');
  const text = number ? Array.from(number.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.textContent).join('') : '';
  const match = text.match(/^(\d+)(\s*\/\s*)(\d+)/);
  if (!number || !bar?.parentElement || !match || Number(match[1]) !== change.after || !Number(match[3])) return;
  const diff = change.after - change.before;
  if (!Number.isFinite(diff) || !diff) return;
  const prev = String(change.before), next = String(change.after), sign = Math.sign(diff);
  const overlay = (target: HTMLElement, label: string) => {
    one(target, '.' + label)?.remove();
    const layer = document.createElement('span');
    layer.className = label;
    layer.setAttribute('aria-hidden', 'true');
    target.append(layer);
    return layer;
  };
  const reel = overlay(number, 'feedback-reel');
  number.classList.remove('feedback-counting');
  reel.style.color = getComputedStyle(number).color;
  number.classList.add('feedback-counting');
  for (let i = 0; i < next.length; i++) {
    const digit = document.createElement('i');
    digit.textContent = next[i];
    reel.append(digit);
    const from = prev[i + prev.length - next.length];
    if (next[i] === from) continue;
    const old = document.createElement('i');
    old.textContent = from ?? '';
    old.style.top = sign * 100 + '%';
    digit.append(old);
    play(digit, [{ translate: '0 ' + (-sign * 100) + '%' }, { translate: '0 0' }], 360, (next.length - i - 1) * 38);
  }
  reel.append(text.slice(match[1].length));
  const cleanup = (node: HTMLElement, anim?: Animation) => {
    const end = () => {
      if (node === reel && node.parentNode === number) number.classList.remove('feedback-counting');
      node.remove();
    };
    if (anim) anim.finished.then(end, end);
    else end();
  };
  cleanup(reel, play(reel, [{ opacity: 1 }, { opacity: 1 }], 405 + next.length * 38));
  const delta = overlay(number, 'feedback-delta');
  delta.textContent = (diff < 0 ? '−' : '+') + Math.abs(diff);
  if (diff > 0) delta.style.color = 'var(--feedback-accent)';
  cleanup(delta, play(delta, [
    { opacity: 0, translate: '0 5px' }, { opacity: 1, translate: '0 0', offset: .16 },
    { opacity: 1, translate: '0 0', offset: .7 }, { opacity: 0, translate: '0 -5px' },
  ], 1080));
  if (diff < 0) {
    const loss = overlay(bar.parentElement, 'feedback-loss');
    const max = Number(match[3]);
    loss.style.left = Math.min(100, 100 * change.after / max) + '%';
    loss.style.width = Math.max(0, 100 * (Math.min(max, change.before) - change.after) / max) + '%';
    cleanup(loss, play(loss, [{ scale: '1 1', opacity: .75 }, { scale: '0 1', opacity: 0 }], 475, 215));
  }
}

export function attachInteractionFeedback() {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const controller = new AbortController();
  const signal = controller.signal;
  const queued = new Map<Element, number>();
  function stop() {
    for (const frame of queued.values()) cancelAnimationFrame(frame);
    queued.clear();
    for (const anim of running.values()) anim.cancel();
    running.clear();
  }
  function after(scope: HTMLElement, draw: () => void) {
    const pending = queued.get(scope);
    if (pending !== undefined) cancelAnimationFrame(pending);
    queued.set(scope, requestAnimationFrame(() => {
      queued.delete(scope);
      if (scope.isConnected && canMove()) draw();
    }));
  }
  function inventory(root: HTMLElement, button?: HTMLElement) {
    if (button?.matches('.bp-collapse')) {
      const part = button.closest('.bp-wallet') ? '.bp-balances' : '.bp-categories';
      after(root, () => reveal(one(root, part), -5));
      return;
    }
    if (button?.matches('.bp-open[aria-pressed]')) {
      const old = button.getAttribute('aria-pressed');
      after(button, () => {
        if (old !== button.getAttribute('aria-pressed')) pulse(one(root, '.bp-batch .bp-line > span'));
      });
      return;
    }
    const group = button?.closest<HTMLElement>('.bp-categories,.bp-tabs');
    const mark = group && switchMark(group);
    const body = one(root, '.bp-body'), grid = one(root, '.bp-inventory');
    if (!body || !grid) return;
    const region = getComputedStyle(grid).overflowY === 'visible' ? body : grid;
    const update = reflow(region, '.bp-tile');
    after(root, () => {
      mark?.();
      if (!region.isConnected) reveal(one(root, '.bp-inventory'));
      else update();
    });
  }

  function handle(event: Event) {
    if (!(event.target instanceof Element) || !canMove()) return;
    if (event.type !== 'click') {
      if (!event.target.matches(event.type === 'input' ? '.bp-find input' : '.bp-filters select')) return;
      const bag = event.target.closest<HTMLElement>('.bp-window');
      if (bag) inventory(bag);
      return;
    }
    const btn = event.target.closest('button');
    if (!btn || btn.disabled) return;
    if (btn.matches('.eq-slot,.bp-open:not([aria-pressed])')) {
      itemFeedback(btn, signal);
      return;
    }
    const board = btn.closest<HTMLElement>('.eq-board');
    if (board && btn.matches('.eq-styles button,.eq-nav button,[data-look-option]')) {
      const former = one(board, '.eq-sentinel'), group = one(board, '.eq-styles');
      const mark = group && switchMark(group);
      after(board, () => {
        if (former === one(board, '.eq-sentinel') || one(board, '.eq-look[data-motion=false]')) return;
        mark?.();
        reveal(one(board, '.eq-sentinel .eq-form'), 5);
      });
      return;
    }
    const bag = btn.closest<HTMLElement>('.bp-window');
    if (bag && btn.matches('.bp-open[aria-pressed],.bp-collapse,.bp-categories button,.bp-tabs button[aria-pressed],.bp-find button,.bp-control')) {
      inventory(bag, btn);
      return;
    }
    const panel = btn.closest<HTMLElement>('[data-sheet=Character]');
    if (panel && btn.matches('.forge-strip button,.forge-ability-head')) {
      const region = one(panel, '.forge-abilities-body');
      if (!region) return;
      const card = btn.closest<HTMLElement>('.forge-ability');
      const strip = btn.closest<HTMLElement>('.forge-strip');
      const mark = strip && switchMark(strip);
      const update = reflow(region, '.forge-ability', card);
      after(region, () => {
        mark?.();
        update();
        if (!card || !one(card, '.forge-ability-detail')) return;
        reveal(one(card, '.forge-ability-detail'), 7, 48);
        reveal(one(card, '.ability-values-preview'), 4, 34);
        all(card, '[aria-label="条件触发数值"] .ability-values-grid dd').slice(0, 5)
          .forEach((n, i) => reveal(n, 3, i * 31));
      });
      return;
    }
    const config = btn.closest<HTMLElement>('.atlas-world-config');
    if (config) {
      const update = reflow(config, '.grid > div:has(input[type=number])');
      after(config, update);
      return;
    }
    const menu = btn.closest<HTMLElement>('.gn-scroll');
    if (menu && btn.matches('.gn-heading')) {
      const update = reflow(menu, '.gn-section');
      const wasClosed = btn.getAttribute('aria-expanded') === 'false';
      after(menu, () => {
        update();
        if (wasClosed && btn.parentElement) reveal(one(btn.parentElement, '.gn-grid'), -6);
      });
    }
  }

  for (const type of ['click', 'input', 'change']) document.addEventListener(type, handle, { capture: true, signal });
  reduced.addEventListener('change', stop, { signal });
  document.addEventListener('visibilitychange', stop, { signal });
  const unsubscribe = useTurnChanges.subscribe(({ records }, prev) => {
    const current = records[0];
    if (!current || current.turn !== useMisc.getState().turnCount || current.id === prev.records[0]?.id || !canMove()) return;
    if (current.status !== 'applied' && current.status !== 'corrected') return;
    after(document.documentElement, () => {
      if (useTurnChanges.getState().records[0]?.id === current.id) turnFeedback(current);
    });
  });
  return () => { controller.abort(); unsubscribe(); stop(); };
}