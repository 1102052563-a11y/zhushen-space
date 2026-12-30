import { useMemo, useState } from 'react';
import { useComposer } from '../store/composerStore';
import { useCosmos, type CosmosEntity } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { buildCosmosIntel, INTEL_WINDOW, intelDraft, type CosmosClue } from '../systems/cosmosIntel';
import { persistWritesSuspended } from '../systems/compressedStorage';
import { hasInterruptedTurn } from '../systems/turnManager';
import './CosmosIntel.css';

type Props = { showEntity: (e: CosmosEntity) => void; showEvent: (id: string) => void; onClose: () => void };

export function followCosmosEntity(name: string, follow: boolean) {
  if (!name || hasInterruptedTurn() || persistWritesSuspended()) return false;
  const { tracked = [], entities } = useCosmos.getState();
  if (follow && !entities.some(e => e.name === name)) return false;
  useCosmos.setState({ tracked: follow ? [...new Set([...tracked, name])] : tracked.filter(n => n !== name) });
  return true;
}

export function investigateCosmosClue(row: CosmosClue, onClose: () => void) {
  useComposer.getState().appendOnce(intelDraft(row));
  onClose();
}

const filters = ['全部', '已关注', '亲历', '旧闻'] as const;
const PAGE_SIZE = 10;

export default function CosmosIntel({ showEntity, showEvent, onClose }: Props) {
  const entities = useCosmos(s => s.entities);
  const tracked = useCosmos(s => s.tracked);
  const events = useCosmos(s => s.events);
  const news = useCosmos(s => s.news);
  const turn = useMisc(s => s.turnCount);
  const rows = useMemo(() => buildCosmosIntel({ entities, tracked, events, news }, turn), [entities, tracked, events, news, turn]);
  const [filter, setFilter] = useState<typeof filters[number]>('全部');
  const [choice, setChoice] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [blocked, setBlocked] = useState(false);
  const options = entities.filter(e => !tracked.includes(e.name));
  const list = rows.filter(row => filter === '旧闻' ? row.archived
    : !row.archived && (filter === '全部' || (filter === '已关注' ? row.followed : row.personal)));
  function change(name: string, follow: boolean) {
    const ok = followCosmosEntity(name, follow);
    setBlocked(!ok);
    if (ok && follow) { setChoice(''); setFilter('已关注'); setLimit(PAGE_SIZE); }
  }
  function archiveLink(name: string) {
    const entity = entities.find(e => e.name === name);
    return entity ? <button type="button" key={name} className="cs-link" onClick={() => showEntity(entity)}
      aria-label={'查看「' + name + '」档案'}>{name}</button> : <span key={name}>{name}</span>;
  }
  return <div className="cs-intel">
    <div className="ci-watch">
      <h3>关注势力</h3>
      <p>关注后，近期动向可能成为相关世界的调查线索。</p>
      {options.length > 0 && <div className="ci-pick">
        <select aria-label="选择关注势力" value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="">选择势力</option>
          {options.map(e => <option key={e.id} value={e.name}>{e.name} · {e.category}</option>)}
        </select>
        <button type="button" className="ci-action" disabled={!choice} onClick={() => change(choice, true)}>关注</button>
      </div>}
      {tracked.length > 0 && <div className="ci-chips">
        {tracked.map(name => <span key={name}>
          {archiveLink(name)}
          <button type="button" aria-label={'取消关注「' + name + '」'} onClick={() => change(name, false)}>×</button>
        </span>)}
      </div>}
      {blocked && <p role="alert">当前无法变更关注，请等回合结算完成再试。</p>}
    </div>
    <div className="ci-tabs" role="group" aria-label="筛选情报">
      {filters.map(f => <button type="button" key={f} aria-pressed={filter === f}
        onClick={() => { setFilter(f); setLimit(PAGE_SIZE); }}>{f}</button>)}
    </div>
    {filter === '旧闻' && <p>超过 {INTEL_WINDOW} 回合或回合不明的记录仅供追溯，现况有待核实。</p>}
    {!list.length && <p className="ci-empty">{filter === '已关注'
      ? tracked.length ? '关注的势力暂时没有新线索。' : '选择想关注的势力，即可在这里追踪动向。'
      : filter === '亲历' ? '尚无亲历记录。正文中直接接触势力或完成委托后，相关经历会记录在此。'
      : filter === '旧闻' ? '暂时没有旧闻。' : '暂无近期情报。快讯和大事件有新进展时，线索会出现在这里。'}</p>}
    {list.slice(0, limit).map(row => <article className="ci-clue" key={row.id} data-level={row.confidence}>
      <header>
        <strong>{row.confidence}</strong>
        <span>{row.source}</span>
        {row.followed && <span className="ci-focus">已关注</span>}
        <time>{row.turn != null ? '第 ' + row.turn + ' 回合' : row.date || '时间不详'}</time>
      </header>
      {row.event && <button type="button" className="cs-link" aria-label={'查看事件「' + row.event.name + '」'}
        onClick={() => showEvent(row.event!.id)}>{row.event.name} ›</button>}
      <div className="ci-body">{row.text}</div>
      {row.worlds.length > 0 && <p>{row.event ? '涉及世界' : row.personal ? '接触地点' : '收到快讯'} · {row.worlds.join('、')}</p>}
      <footer>
        {row.names.map(archiveLink)}
        <button type="button" className="ci-action" onClick={() => investigateCosmosClue(row, onClose)}>填入调查</button>
      </footer>
    </article>)}
    {limit < list.length && <button type="button" className="ci-more" onClick={() => setLimit(n => n + PAGE_SIZE)}>
      更多情报 · 还有 {list.length - limit} 条
    </button>}
  </div>;
}
