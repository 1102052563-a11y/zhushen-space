import './fateTable.css';
import type { StoryActor } from './systems/storyTypes';
import {
  acceptSurrender, actorTier, aimAllowed, aimRules, battleReport, conditions, countAlive,
  currentRound, encounters, grades, moraleRules, moves, newBattle, playRound, spend,
  stat, tactics, usable, validateOrder,
  type Aim, type Encounter, type FateBattle, type FateRound, type Fighter,
  type Orders, type Strike, type Tactic,
} from './systems/fateBattle';

const keys = <T extends object>(obj: T) => Object.keys(obj) as (keyof T & string)[];
const percent = (v: number, max: number) => Math.max(0, Math.min(100, 100 * v / max));
const num = (n: number) => n.toLocaleString('en-US');
const standing = (u: Fighter) => u.state === '在场' || u.state === '请降';
function select(label: string, name: string, current: string, items: string[], disabled: string[] = []) {
  return `<label><span>${label}</span><select data-select="${name}">${items.map(k =>
    `<option value="${k}"${k === current ? ' selected' : ''}${disabled.includes(k) ? ' disabled' : ''}>${k}</option>`).join('')}</select></label>`;
}
function shownCost(u: Fighter, name: Strike) {
  const { mp, sp } = spend(u, name);
  return [mp && num(mp) + ' MP', sp && num(sp) + ' SP'].filter(Boolean).join(' + ') || '不耗资源';
}
function plans(b: FateBattle, u: Fighter, order: Orders) {
  if (b.outcome !== '交战中' || !standing(u)) return conditions(u);
  if (u.state === '请降') return '等待回应';
  if (u.stun) return '眩晕，跳过行动';
  const plan = u.side === 'P' ? order : currentRound(b).plans[u.id];
  const target = b.units.find(t => t.id === plan?.target);
  return target ? plan.tactic + ' · ' + plan.strike + ' → ' + target.name : '待命';
}

function unitCard(b: FateBattle, u: Fighter, order: Orders) {
  const selected = order.target === u.id && standing(u) && b.outcome === '交战中';
  const selectable = u.side === 'E' && standing(u) && b.outcome === '交战中';
  const status = conditions(u);
  const stats = (['力','敏','体','智','精'] as const).map(k => `<span>${k} <b>${stat(u,k)}</b></span>`).join('');
  const choice = selectable ? `<button type="button" data-enemy="${u.id}" aria-label="选择${u.name}" aria-pressed="${selected}"></button>` : '';
  return `<section class="ft-unit ft-${u.side} ${selected ? 'ft-chosen' : ''} ${standing(u) ? '' : 'ft-out'}">
    ${choice}<div class="ft-title"><b><i>${u.id}</i>${u.name}${u.group > 1 ? ' ×' + countAlive(u) : ''}</b>
      <span>${u.tier} 层 · Lv.${u.lv}</span></div>
    <div class="ft-meter"><span>HP</span> <b>${num(u.hp)} / ${num(u.hpMax)}</b></div>
    <div class="ft-track"><span style="width:${percent(u.hp,u.hpMax)}%"></span></div>
    <div class="ft-res"><span>MP ${u.mp}/${u.mpMax}</span><span>SP ${u.sp}/${u.spMax}</span></div>
    <div class="ft-stats">${stats}</div>
    <div class="ft-plan">${plans(b,u,order)}${standing(u) && status !== '正常' && u.state !== '请降' && !u.stun ? ' · ' + status : ''}</div>
    </section>`;
}

function logBook(b: FateBattle, r: FateRound, open: boolean) {
  const names = (id: string) => b.units.find(u => u.id === id)?.name;
  const tape = (['P','A','E'] as const).map(side => {
    const dice = r.draws.filter(d => d.side === side);
    return !dice.length ? '' : `<div class="ft-receipt ft-${side}">${dice.map(d =>
      `<span title="${d.purpose}">${d.label} <b>${d.value}</b></span>`).join('')}</div>`;
  }).join('');
  return `<details class="ft-report"${open ? ' open' : ''}><summary>第 ${r.n} 回合 · ${r.draws.length} 颗 D20</summary>
    <div class="ft-transactions">${tape}</div>
    <details><summary>回合初始面板与先攻</summary><p>${[...r.snapshot, ...r.timeline.map(t => names(t.id) + ' · ' + t.formula)].join('\n')}</p></details>
    ${r.lines.map(line => `<details class="ft-${line.side}"><summary>${line.title}</summary><p>${line.detail}</p></details>`).join('')}
  </details>`;
}

function rules(b: FateBattle, borrowed: boolean) {
  const threshold = moraleRules[b.kind];
  return `<details class="ft-manual"><summary>战斗规则与面板明细</summary>
    <p>每回合按英雄 P、队友 A、敌方 E 分池顺取 D20。敏捷 + D20 + 先攻决定顺序，平手按面板排序。先执行动作，再攻击。撤退失败仍会攻击。在目标退出后改为常规攻击其他敌人。</p>
    <p>高层攻击低层掷两颗取高，反之取低。高出两层时无视闪避，低两层的特殊意图无效。检定总值为 D20 + 命中 − 闪避，多项取最高。</p>
    <div class="ft-grades">${grades.map(g => `<span>${g.min === -Infinity ? '≤3' : '≥' + g.min} ${g.name} ×${g.factor}</span>`).join('')}</div>
    <p>瞄准时双方各掷 D20 + 层级 × 5，防守方再加意图难度。攻方持平即通过，失败按常规结算。暴击直接附加状态，勉强、有效再作属性对抗，眩晕抵抗额外 +5。迟缓使敏捷 −3，衰弱使五维 −2，易伤使受到伤害 +25%。</p>
    <p>非英雄生命低于 ${threshold.threshold}% 时${threshold.automatic ? '自动动摇' : '掷 D20，低于 12 时崩溃'}。敌人请降后需选择接受或继续攻击。追击仍按 HP 结算，归降、撤退、昏迷均不计击杀经验。友军崩溃后需通过敏捷对抗才能撤离。</p>
    <p>${borrowed ? '借用当前角色五维比例，魅力映射为精神。' : '使用演练角色。'}七层为上限，武器、招式和护甲均为本场训练配置。切换演练或关闭窗口将清空记录。</p>
    <p>${b.units.map(u => u.name + ' · 武器 ' + u.weapon + ' · 护甲 ' + u.armor + ' · 命中 +' + u.hit + ' · 闪避 +' + u.dodge + ' · 先攻 +' + u.init + ' · 抵抗 +' + u.resist).join('\n')}</p>
  </details>`;
}

export function mountFateTable(element: HTMLElement, actor?: StoryActor): () => void {
  const root = document.createElement('div');
  root.className = 'fate43';
  element.replaceChildren(root);
  let b = newBattle({ actor });
  let order: Orders = { target: 'E1', aim: '常规', strike: '重斩', tactic: '专注' };
  let nextScene = b.scene, nextKind = b.kind, nextTier = actorTier(actor);
  let disposed = false;
  function normalize() {
    const u = b.units[0];
    const alive = b.units.filter(v => v.side === 'E' && standing(v));
    const target = alive.find(v => v.id === order.target) ?? alive[0];
    if (!target) return;
    order.target = target.id;
    if (!usable(u, order.strike) || (target.state === '请降' && moves[order.strike].area > 1)) order.strike = '普攻';
    if (order.tactic === '饮药' && !u.potion) order.tactic = '格挡';
    if (!aimAllowed(target, order.aim, order.strike)) order.aim = '常规';
  }

  function controls() {
    const p = b.units[0], ended = b.outcome !== '交战中';
    if (ended) return `<div class="ft-result"><div><b>${b.outcome}</b> · 模拟经验 +${b.xp}
      <p>未写入任何角色或存档。</p></div><button type="button" data-action="restart" class="ft-gold">再战一次</button></div>`;
    const target = b.units.find(v => v.id === order.target)!;
    const requested = b.units.filter(v => v.state === '请降');
    const surrender = requested.map(v =>
      `<div class="ft-result"><b>${v.name}请求投降</b><div class="ft-answer">
       ${p.state === '在场' && !p.stun && (v !== target || order.aim !== '处决') ?
        `<button type="button" data-execute="${v.id}">准备处决</button>` : ''}
       <button type="button" data-accept="${v.id}">接受投降</button></div></div>`).join('');
    if (p.state !== '在场' || p.stun) return surrender +
      `<div class="ft-result"><b>${conditions(p)} · 自动跳过英雄行动</b><button type="button" data-action="play" class="ft-gold">推进回合</button></div>`;
    if (target.state === '请降' && order.aim !== '处决') return surrender +
      '<p>请选择如何回应，或点选其他仍在战斗的敌人。</p>';
    const skill = moves[order.strike], aim = aimRules[order.aim];
    const error = validateOrder(b, order);
    const submit = order.tactic === '撤退' ? '尝试撤退' : order.aim === '处决' ? '确认处决' : '锁定并结算';
    return surrender + `<div class="ft-orders">
      <div class="ft-inputs">
        ${select('攻击技', 'strike', order.strike, keys(moves), keys(moves).filter(s => !usable(p,s) || (target.state === '请降' && moves[s].area > 1)))}
        ${select('攻击意图', 'aim', order.aim, keys(aimRules), keys(aimRules).filter(a => !aimAllowed(target,a,order.strike)))}
        ${select('战术动作', 'tactic', order.tactic, keys(tactics), p.potion ? [] : ['饮药'])}
        <button type="button" data-action="play" class="ft-gold"${error ? ' disabled' : ''}>${submit} ↗</button>
      </div>
      <div class="ft-guide"><span>${skill.attr} · ${skill.type}${skill.hits > 1 ? ' · 2 段' : skill.area > 1 ? ' · 范围 2' : ' · 单体'} · ${shownCost(p, order.strike)}${order.strike === '穿界' ? ' · 限一次' : ''}</span>
      <span>${aim.extra ? '难度 +' + aim.extra + ' · ×' + aim.factor + '。' : ''}${aim.hint}</span><span>${tactics[order.tactic]}</span></div>
      ${error ? `<p>${error}</p>` : ''}
    </div>`;
  }

  function render() {
    if (disposed) return;
    normalize();
    const r = currentRound(b);
    const active = b.outcome === '交战中';
    const openSetup = !!root.querySelector('.ft-setup[open]');
    const manual = !!root.querySelector('.ft-manual[open]');
    const prior = b.rounds.filter(x => x !== r || !active || x.lines.length > 0).slice().reverse();
    const last = prior.find(round => round.plans.P);
    const blows = last?.lines.filter(line => line.title.includes('→') &&
      (line.side === 'P' || line.title.includes('→ ' + b.units[0].name))) ?? [];
    const groups = [b.units.filter(v => v.side !== 'E'), b.units.filter(v => v.side === 'E')];
    root.innerHTML = `<div class="ft-wrap">
      <div class="ft-head"><div><div class="ft-kicker">战斗演练　 /　 V4.3</div>
        <div class="ft-heading">${b.scene}<span>${b.kind} · 第 ${r.n} 回合</span></div></div>
        <button type="button" data-action="copy">复制战报</button>
      </div>
      <details class="ft-setup"${openSetup ? ' open' : ''}><summary>更换场景与层级</summary>
        <div class="ft-inputs">
          ${select('场景', 'scene', nextScene, keys(encounters))}
          ${select('战斗类型', 'kind', nextKind, keys(moraleRules))}
          ${select('生命层级', 'tier', String(nextTier), ['1','2','3','4','5','6','7'])}
          <button type="button" data-action="restart">重新开战</button>
        </div><p data-description>${encounters[nextScene]} 重新开战将清空本场记录。</p>
      </details>
      <div class="ft-line"><span>先攻</span>${r.timeline.map(t => {
        const u = b.units.find(v => v.id === t.id)!;
        return `<span class="ft-${u.side}" title="${t.formula}">${u.name} <b>${t.total}</b></span>`;
      }).join('<em>›</em>')}</div>
      <div class="ft-board">${groups.map((list, i) => `<div>
        <div class="ft-camp">${i ? '敌方' : '我方'}<span>${i ? (active ? '点选攻击目标' : '战斗结束') : actor ? '借用角色五维' : '训练配置'}</span></div>
        ${list.map(u => unitCard(b,u,order)).join('')}</div>`).join('')}</div>
      ${controls()}
      ${blows.length ? `<div class="ft-impact" aria-live="polite"><b>第 ${last?.n} 回合</b>${blows.map(line =>
        `<span class="ft-${line.side}">${line.title}</span>`).join('')}</div>` : ''}
      <div class="ft-foot"><div aria-live="polite" data-feedback></div>独立演练 · 不消耗存档资源</div>
      ${rules(b, !!actor)}
      ${active ? `<details class="ft-live"><summary>本回合先攻明细</summary><p>${r.timeline.map(t => b.units.find(u => u.id === t.id)!.name + ' · ' + t.formula).join('\n')}</p></details>` : ''}
      ${prior.map((round,i) => logBook(b, round, i === 0)).join('')}
    </div>`;
    if (manual) root.querySelector<HTMLDetailsElement>('.ft-manual')!.open = true;
  }

  function change(event: Event) {
    const el = event.target;
    if (!(el instanceof HTMLSelectElement)) return;
    switch (el.dataset.select) {
      case 'scene':
        nextScene = el.value as Encounter;
        root.querySelector('[data-description]')!.textContent = encounters[nextScene] + ' 重新开战将清空本场记录。';
        return;
      case 'kind': nextKind = el.value as FateBattle['kind']; return;
      case 'tier': nextTier = Number(el.value); return;
      case 'aim': order.aim = el.value as Aim; break;
      case 'tactic': order.tactic = el.value as Tactic; break;
      case 'strike': order.strike = el.value as Strike; break;
      default: return;
    }
    render();
    root.querySelector<HTMLSelectElement>('[data-select="' + el.dataset.select + '"]')?.focus({ preventScroll: true });
  }
  async function copy() {
    const report = battleReport(b);
    const feedback = root.querySelector<HTMLElement>('[data-feedback]')!;
    try {
      await navigator.clipboard.writeText(report);
      feedback.textContent = '已复制本场战报';
    } catch {
      feedback.textContent = '浏览器未开放剪贴板，请手动复制下方战报。';
      const box = document.createElement('textarea');
      box.value = report;
      box.readOnly = true;
      feedback.append(box);
      box.select();
    }
  }
  function click(event: MouseEvent) {
    const button = event.target instanceof Element && event.target.closest('button');
    if (!button) return;
    const { action, enemy, accept, execute } = button.dataset;
    if (action === 'copy') { void copy(); return; }
    if (action === 'restart') {
      b = newBattle({ actor, tier: nextTier, kind: nextKind, scene: nextScene });
      order = { target: 'E1', strike: '重斩', tactic: '专注', aim: '常规' };
      root.querySelector('.ft-setup')?.removeAttribute('open');
    } else if (action === 'play') {
      b = playRound(b, order);
      if (b.units.some(v => v.id === order.target && v.state === '请降')) {
        order.target = b.units.find(v => v.side === 'E' && v.state === '在场')?.id ?? order.target;
      }
      if (order.tactic === '撤退') order.tactic = '格挡';
      if (order.aim === '处决') order.aim = '常规';
    } else if (accept) b = acceptSurrender(b, accept);
    else if (execute) { order.target = execute; order.aim = '处决'; }
    else if (enemy) {
      if (enemy !== order.target && order.aim === '处决') order.aim = '常规';
      order.target = enemy;
    }
    else return;
    render();
    if (enemy) root.querySelector<HTMLButtonElement>('[data-enemy="' + enemy + '"]')?.focus({ preventScroll: true });
  }
  root.addEventListener('change', change);
  root.addEventListener('click', click);
  render();
  return () => {
    disposed = true;
    root.removeEventListener('change', change);
    root.removeEventListener('click', click);
    root.remove();
  };
}
