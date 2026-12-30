import './AtlasViews.css';
import './CosmosPanel.css';
import { useEffect, useState } from 'react';
import { AtlasEmpty } from './AtlasViews';
import GameGlyph from './GameGlyph';
import { SheetHeading } from './PanelChrome';
import { openSettingsPage } from '../systems/navBus';
import { observeCodexTarget } from '../systems/codexFocus';
import CosmosEventsView, { criticalNotice } from './CosmosEventsView';
import CosmosHistory from './CosmosHistory';
import CosmosIntel from './CosmosIntel';
import { CosmosTraits } from './CosmosTraits';
import type { CosmosEvent } from '../systems/cosmosEvents';
import { CRITICAL_AT, CRITICAL_STEPS, netIntervention, VERDICT_LABEL, type PotentialEra, type EraOutcome } from '../systems/eraModel';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { supportsVariableMode, useVariableMode } from '../store/variableMode';
import {
  useCosmos, cleanCosmosName, cosmosNameEq, cosmosPower, COSMOS_CATEGORIES,
  type CosmosCategory, type CosmosEntity, type CosmosNews,
} from '../store/cosmosStore';

const PAGES = ['宇宙快讯', '虚空大事件', '势力档案', '时代脉络', '情报追踪', '历史图谱'] as const;
type Page = typeof PAGES[number];
const returnLabel = (page: Page) => page === '宇宙快讯' ? '返回快讯' : page === '虚空大事件' ? '返回大事件' : '返回' + page;
const PRIORITY = ['核心', '次要', '边缘'];
const signed = (n: number) => n > 0 ? '+' + n : String(n);
const byRank = (a: CosmosEntity, b: CosmosEntity) => (a.rank ?? Infinity) - (b.rank ?? Infinity);

function Bulletin({ issue, latest, entities, events, showEntity, showEras, showEvent }: {
  issue: CosmosNews; latest: boolean; entities: CosmosEntity[]; events: CosmosEvent[];
  showEntity: (e: CosmosEntity) => void; showEras: () => void; showEvent: (id: string) => void;
}) {
  const [expanded, setExpanded] = useState(latest);
  return (
    <details className="cs-issue" open={expanded} onToggle={e => setExpanded(e.currentTarget.open)}>
      <summary>
        <span className="cs-line cs-meta">
          {latest && <b>最新</b>}<span>第 {issue.turn} 回合</span>
          {issue.world && <span>{issue.world}</span>}{issue.date && <span>{issue.date}</span>}
          <GameGlyph name="down" />
        </span>
        <strong>{issue.digest}</strong>
      </summary>
      {expanded && issue.events?.map(event => {
        const current = events.find(e => e.id === event.id);
        const notice = latest && criticalNotice(current);
        return <div key={event.id} className="cs-item">
          <div className="cs-line">
            <span className="cs-meta">虚空大事件</span>
            {current
              ? <button className="cs-link" onClick={() => showEvent(event.id)} title="查看虚空大事件">
                  {event.name}<GameGlyph name="down" size={14} />
                </button>
              : <strong>{event.name}</strong>}
          </div>
          {event.text && event.text !== issue.digest && <p>{event.text}</p>}
          {notice && <p className="cs-risk">{notice}</p>}
        </div>;
      })}
      {expanded && issue.items.map((item, i) => {
        const name = cleanCosmosName(item.name);
        const entity = entities.find(e => cosmosNameEq(e.name, name));
        return (
          <div className="cs-item" key={item.name + i}>
            <div className="cs-line">
              {entity
                ? <button className="cs-link" onClick={() => showEntity(entity)} title="查看势力档案">
                    {name}<GameGlyph name="down" size={14} />
                  </button>
                : <strong>{name}</strong>}
              {item.relevant && <span className="cs-relevant">与你有关</span>}
              {item.change && <span className="cs-shift">{item.change}</span>}
            </div>
            {item.text && <p>{item.text}</p>}
          </div>
        );
      })}
      {expanded && issue.eras.length > 0 && (
        <div className="cs-item">
          <button className="cs-link" onClick={showEras}>时代动向<GameGlyph name="down" size={14} /></button>
          {issue.eras.map((text, i) => <p key={i}>{text}</p>)}
        </div>
      )}
    </details>
  );
}

function EntityCard({ e, home, expanded, toggle }: {
  e: CosmosEntity; home: string; expanded: boolean; toggle: () => void;
}) {
  const own = cosmosNameEq(e.name, home);
  const power = cosmosPower(e, home);
  return (
    <div className="cs-entity" data-status={e.status}>
      <button onClick={toggle} aria-expanded={expanded}>
        <span className="cs-line">
          <strong>{cleanCosmosName(e.name)}</strong>
          {e.rank != null && <span className="text-god">第 {e.rank}</span>}
          <span className="cs-status">{e.status}</span>
          {own ? <b className="text-god">母园</b> : !e.isPlayerKnown && <span>未接触</span>}
          <GameGlyph name="down" />
        </span>
        {power && <span className="cs-power">{power}</span>}
      </button>
      {expanded && (
        <div className="cs-facts">
          <div className="cs-meta">{[e.category, PRIORITY[e.priority], e.lastEvolvedTurn ? '第 ' + e.lastEvolvedTurn + ' 回合更新' : ''].filter(Boolean).join(' · ')}</div>
          {e.category === '种族' && <CosmosTraits entity={e} />}
          {e.territory && <div><span>疆域</span>{e.territory}</div>}
          {e.resources && <div><span>资源</span>{e.resources}</div>}
          {e.goal && <div><span>动向</span>{e.goal}</div>}
          {!own && e.towardParadise && <div><span>对{home}</span>{e.towardParadise}</div>}
          {e.relations.length > 0 && <div><span>关系</span>{e.relations.map(r => r.target + '（' + r.relation + '）').join('、')}</div>}
          {Object.entries(e.extra).map(([k, v]) => <div key={k}><span>{k}</span>{v}</div>)}
          {e.era && <div><span>纪元</span>{e.era}</div>}
          {e.deeds.length > 0 && <div className="cs-deeds">
            <strong>大事记</strong>
            {e.deeds.slice(0, 8).map((d, i) => <p key={i}>{d.time && <time>{d.time} </time>}{d.desc}</p>)}
          </div>}
        </div>
      )}
    </div>
  );
}

function Archives({ entities, target, home, back, origin }: {
  entities: CosmosEntity[]; target?: CosmosEntity; home: string; back: () => void; origin: Page;
}) {
  const paradises = entities.filter(e => e.category === '乐园').sort(byRank);
  const categories = COSMOS_CATEGORIES.filter(c => entities.some(e => e.category === c));
  const [selected, setSelected] = useState<CosmosCategory | undefined>(target?.category);
  const [opened, setOpened] = useState(target?.id);
  const tab = selected && categories.includes(selected) ? selected : categories[0];
  const list = entities.filter(e => e.category === tab).sort((a, b) =>
    Number(a.destroyed) - Number(b.destroyed) || (tab === '乐园' && byRank(a, b)) || a.priority - b.priority);
  const [pinned, setPinned] = useState(target?.id);
  if (pinned) list.sort((a, b) => Number(b.id === pinned) - Number(a.id === pinned));
  return (
    <section className="cs-body flex-1 overflow-y-auto" aria-label="势力档案">
      {target && <button className="cs-link" onClick={back}><GameGlyph name="back" />{returnLabel(origin)}</button>}
      {paradises.length > 0 && <div className="cs-board">
        <h3>{paradises.length === 7 ? '七乐园战力排行' : '乐园战力排行'}</h3>
        <div className="atlas-ranks">
          {paradises.map(p => (
            <button key={p.id} onClick={() => { setSelected('乐园'); setOpened(p.id); setPinned(p.id); }}>
              <b>{p.rank ?? '—'}</b>{cleanCosmosName(p.name)}{cosmosNameEq(p.name, home) && <span> · 母园</span>}
            </button>
          ))}
        </div>
      </div>}
      <nav className="atlas-tabs cs-categories" aria-label="势力分类">
        {categories.map(c => (
          <button key={c} aria-pressed={tab === c} onClick={() => { setSelected(c); setOpened(undefined); setPinned(undefined); }}>
            {c} <span>{entities.filter(e => e.category === c).length}</span>
          </button>
        ))}
      </nav>
      <div className="atlas-entities">
        {list.map(e => <EntityCard key={e.id} e={e} home={home} expanded={opened === e.id}
          toggle={() => setOpened(opened === e.id ? undefined : e.id)} />)}
      </div>
    </section>
  );
}

function Eras({ eras, history }: { eras: PotentialEra[]; history: EraOutcome[] }) {
  if (!eras.length && !history.length) return (
    <AtlasEmpty id="cosmos" title="尚无时代记录">时代萌芽后，可在这里追踪影响它的事件与最终结局。</AtlasEmpty>
  );
  return (
    <>
      {eras.length > 0 && <h3>正在演化</h3>}
      {[...eras].sort((a,b) => b.pct - a.pct).map(e => (
        <article key={e.name} className="cs-era" data-critical={e.pct >= CRITICAL_AT}>
          <div className="cs-line"><strong>{e.name}</strong><span>{e.phase}</span><b>{e.pct}%</b></div>
          <div role="progressbar" aria-label={e.name} aria-valuenow={e.pct} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: e.pct + '%' }} />
          </div>
          {e.criticalEvent && <>
            <p className="cs-critical">临界事件 · {e.criticalEvent}</p>
            <p className="cs-meta">临界进展 {e.criticalSteps ?? 0}/{CRITICAL_STEPS} · 累计 {CRITICAL_STEPS} 次进展或进度达到 100% 时裁决</p>
          </>}
          {e.desc && <p>{e.desc}</p>}
          <div className="cs-facts">
            {e.drivers && <div><span>推动</span>{e.drivers}</div>}
            {e.blockers && <div><span>抑止</span>{e.blockers}</div>}
          </div>
          {e.chain.length > 0 && <details className="cs-nodes">
            <summary className="cs-line">事件脉络 · {e.chain.length} 条<span>净干预 {signed(netIntervention(e.chain))}</span><GameGlyph name="down" /></summary>
            {[...e.chain].reverse().map((n, i) => <p key={i}><time>{n.date} {n.direction} · {n.intensity} </time>{n.desc}</p>)}
          </details>}
        </article>
      ))}
      {history.length > 0 && <h3>历史结局</h3>}
      {history.map((h, i) => (
        <article className="cs-era" key={i}>
          <div className="cs-line"><strong>{h.name}</strong><b>{VERDICT_LABEL[h.verdict]}</b></div>
          <div className="cs-meta">第 {h.turn} 回合 {h.date} · 净干预 {signed(h.net)}</div>
          {h.criticalEvent && <p>临界事件 · {h.criticalEvent}</p>}
          {h.summary && <p>{h.summary}</p>}
        </article>
      ))}
    </>
  );
}

export default function CosmosPanel({ onClose }: { onClose: () => void }) {
  const entities = useCosmos(s => s.entities);
  const news = useCosmos(s => s.news) ?? [];
  const events = useCosmos(s => s.events) ?? [];
  const eras = useCosmos(s => s.eras) ?? [];
  const history = useCosmos(s => s.eraHistory) ?? [];
  const settings = useCosmos(s => s.settings);
  const home = usePlayer(s => cleanCosmosName(s.profile.homeParadise) || '轮回乐园');
  const single = useMp(s => supportsVariableMode(s.status));
  const mvu = useVariableMode(s => s.mode === 'mvu') && single;
  const [selected, setSelected] = useState<Page>();
  const [archive, setArchive] = useState<{ entity: CosmosEntity; source: HTMLElement }>();
  const [eventFocus, setEventFocus] = useState<{ id: string; source?: HTMLElement }>();
  const [eraSource, setEraSource] = useState<HTMLElement>();
  useEffect(() => observeCodexTarget('cosmos', id => {
    setArchive(undefined);
    setEraSource(undefined);
    setEventFocus({ id });
    setSelected('虚空大事件');
  }), []);
  const defaultPage = news.length ? '宇宙快讯' : events.length ? '虚空大事件'
    : entities.length ? '势力档案' : eras.length || history.length ? '时代脉络' : '宇宙快讯';
  const section = selected ?? defaultPage;
  const page = archive ? '势力档案' : eventFocus ? '虚空大事件' : eraSource ? '时代脉络' : section;
  const hasData = !!(entities.length || news.length || eras.length || history.length || events.length);
  const paused = !settings.enabled ? '万族演化未启用' : mvu && !settings.mvuEnabled ? 'MVU 模式独立推演未启用' : '';
  const random = !entities.length && settings.seedMode === 'random';
  const emptyTitle = paused || (random ? '尚未生成随机棋盘' : '暂时没有快讯');
  const hint = paused ? mvu ? '请在设置中打开「启用万族演化」和「MVU 模式独立推演」。' : '请在设置中打开「启用万族演化」。'
    : random ? '请先在万族演化设置中生成随机势力。'
    : entities.length ? '下一次演化后，势力变化和时代动向会记录在这里。'
    : settings.seedMode === 'blank' ? '空白起步会从正文中出现的势力逐步建档。'
    : '首次演化时会自动载入原著棋盘。';
  function select(next: Page) {
    setSelected(next);
    setArchive(undefined);
    setEventFocus(undefined);
    setEraSource(undefined);
  }
  function showEntity(entity: CosmosEntity) {
    setSelected(section);
    setArchive({ entity, source: document.activeElement as HTMLElement });
  }
  function showEvent(id: string) {
    setSelected(section);
    setEventFocus({ id, source: document.activeElement as HTMLElement });
  }
  function showEras() {
    setSelected(section);
    setEraSource(document.activeElement as HTMLElement);
  }
  function back() {
    const source = archive?.source ?? eventFocus?.source ?? eraSource;
    if (archive) setArchive(undefined);
    else if (eventFocus) setEventFocus(undefined);
    else setEraSource(undefined);
    requestAnimationFrame(() => source?.focus({ preventScroll: true }));
  }
  function configure() {
    onClose();
    openSettingsPage('cosmos-manager');
  }
  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Cosmos" role="dialog" aria-modal="true" aria-label="万族态势"
        className="atlas-view atlas-cosmos w-full max-w-2xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void overflow-hidden">
        <SheetHeading id="cosmos" name="万族态势" onClose={onClose}
          subtitle={paused || [home, entities.length + ' 方势力', eras.length + ' 个时代'].join(' · ')}>
          <button className="cs-setup" title="万族演化设置" aria-label="万族演化设置" onClick={configure}><GameGlyph name="tools" size={19} /></button>
        </SheetHeading>
        {(hasData || !paused || eventFocus) && <nav className="atlas-tabs cs-pages" aria-label="万族态势导航">
          {PAGES.map(p => (
            <button key={p} aria-pressed={page === p} onClick={() => select(p)}>{p}</button>
          ))}
        </nav>}
        {/* 保留已展开的往期快讯和滚动位置，查看档案后可原路返回。 */}
        <section hidden={page !== '宇宙快讯'} className="cs-body flex-1 overflow-y-auto" aria-label="宇宙快讯">
          {news.length ? news.map((issue, i) => <Bulletin key={issue.id} issue={issue} latest={i === 0}
            entities={entities} events={events} showEntity={showEntity} showEvent={showEvent} showEras={showEras} />) :
            <AtlasEmpty id="cosmos" title={emptyTitle} action={<button onClick={configure}>设置万族演化</button>}>{hint}</AtlasEmpty>}
        </section>
        {(section === '虚空大事件' || eventFocus) && <section key={eventFocus?.id || 'all'} hidden={!!archive}
          className="cs-body flex-1 overflow-y-auto" aria-label="虚空大事件">
          <CosmosEventsView events={events} target={eventFocus?.id} fromNews={!!eventFocus?.source}
            back={back} backLabel={returnLabel(section)} showAll={() => select('虚空大事件')} entities={entities} showEntity={showEntity} onClose={onClose} />
        </section>}
        {page === '势力档案' && (entities.length
          ? <Archives entities={entities} target={archive?.entity} home={home} back={back} origin={eventFocus ? '虚空大事件' : section} />
          : <section className="cs-body flex-1 overflow-y-auto"><AtlasEmpty id="cosmos" title="尚无势力档案">{hint}</AtlasEmpty></section>)}
        {page === '时代脉络' && <section className="cs-body flex-1 overflow-y-auto" aria-label="时代脉络">
          {eraSource && <button className="cs-link" onClick={back}><GameGlyph name="back" />{returnLabel(section)}</button>}
          <Eras eras={eras} history={history} />
        </section>}
        {section === '情报追踪' && <section hidden={page !== section} className="cs-body flex-1 overflow-y-auto" aria-label="情报追踪">
          <CosmosIntel showEntity={showEntity} showEvent={showEvent} onClose={onClose} />
        </section>}
        {section === '历史图谱' && <section hidden={page !== section} className="cs-body flex-1 overflow-y-auto" aria-label="历史图谱">
          <CosmosHistory showEntity={showEntity} showEvent={showEvent} showEras={showEras} />
        </section>}
      </div>
    </div>
  );
}
