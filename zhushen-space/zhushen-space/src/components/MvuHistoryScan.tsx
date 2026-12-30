import { useEffect, useMemo, useRef, useState } from 'react';
import { captureBackground, onCancelBackground } from '../systems/backgroundTasks';
import { committedChatVersion, loadArchive } from '../systems/chatDb';
import { focusCodexTarget } from '../systems/codexFocus';
import { readMessageWindow } from '../systems/messageWindow';
import { historyLabels, scanMvuHistory, type HistoryScan } from '../systems/mvu/historyScan';
import './MvuHistoryScan.css';

type Status = keyof typeof historyLabels;
const statuses = Object.keys(historyLabels) as Status[];
const pageSize = 6;

export default function MvuHistoryScan() {
  const [result, setResult] = useState<HistoryScan>();
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Status>('error');
  const [page, setPage] = useState(0);
  const job = useRef<AbortController>();
  useEffect(() => {
    const unsubscribe = onCancelBackground(() => {
      job.current?.abort();
      setResult(undefined);
      setProgress('');
      setError('');
    });
    return () => { job.current?.abort(); unsubscribe(); };
  }, []);

  const rows = useMemo(() => result?.rows.filter(row => row.status === filter) ?? [], [result, filter]);
  function select(status: Status) {
    setFilter(status);
    setPage(0);
  }
  function close() {
    job.current?.abort();
    setResult(undefined);
    setProgress('');
    setError('');
  }
  async function start() {
    close();
    job.current = new AbortController();
    const active = captureBackground(job.current.signal);
    if (!active()) return setError('存档正在切换，请稍后重试。');
    setProgress('读取中…');
    try {
      const report = await scanMvuHistory(readMessageWindow, loadArchive, active,
        (done, total) => setProgress('已读 ' + done + ' / ' + total + ' 条消息'), committedChatVersion());
      if (!active()) return;
      select(statuses.find(status => report.counts[status]) ?? 'missing');
      setResult(report);
    } catch {
      if (active()) setError('存档已变化或读取不完整，请稍后重新扫描。');
    } finally {
      if (active()) setProgress('');
    }
  }
  async function locate(id: number, version: string) {
    const active = captureBackground(job.current?.signal);
    try {
      const target = await readMessageWindow({ id, expected: version, countUsers: false, limit: 1 });
      if (!active()) return;
      if (target.match == null) throw new Error();
      focusCodexTarget('story', String(id));
    } catch {
      if (active()) setError('原楼已变化或暂时无法定位，请重新扫描。');
    }
  }
  return <section className="mvu-history-scan" aria-label="全存档扫描">
    <div className="mhs-toolbar">
      {!progress && <button type="button" onClick={start}>{result || error ? '重新扫描' : '全存档扫描'}</button>}
      <span role="status">{progress || '只读本局历史 MVU 记录，不调用模型'}</span>
      {(progress || result || error) && <button type="button" onClick={close}>{progress ? '取消' : '收起'}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p>本局共 {result.rows.length} 条回复，按当时记录逐楼统计。报错含未应用、拦截和跳过，仍有问题的楼层优先列入报错或待核对。</p>
      <div className="mhs-tabs" role="group" aria-label="按历史记录筛选">
        {statuses.map(status => <button type="button" key={status} disabled={!result.counts[status]}
          aria-pressed={status === filter} onClick={() => select(status)}>
          {historyLabels[status]} <b>{result.counts[status]}</b>
        </button>)}
      </div>
      {rows.length > 0 && <ol key={filter + page} className="mhs-rows" aria-label={historyLabels[filter]}>
        {rows.slice(page * pageSize, (page + 1) * pageSize).map(row => <li key={row.id}>
          <div className="mhs-toolbar">
            <strong>第 {row.ordinal} 条回复</strong>
            <button type="button" aria-label={'定位第 ' + row.ordinal + ' 条回复'} onClick={() => locate(row.id, result.version)}>定位原楼</button>
          </div>
          <p>{row.reasons[0]}</p>
          {row.reasons.length > 1 && <details><summary>另有 {row.reasons.length - 1} 项记录</summary>
            {row.reasons.slice(1).map((reason, i) => <p key={i}>{reason}</p>)}
          </details>}
        </li>)}
      </ol>}
      {rows.length > pageSize && <div className="mhs-toolbar">
        <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>上一页</button>
        <span>{page + 1} / {Math.ceil(rows.length / pageSize)}</span>
        <button type="button" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage(page + 1)}>下一页</button>
      </div>}
      <p>已修复含当时的本地处理和已采纳的修正。无提示仅指回执未列出问题。旧楼缺少记录时无法判断，扫描不会重算历史或修改存档。</p>
      {result.archived > 0 && <p>另有 {result.archived} 条旧世界回复只归档了正文，无 MVU 记录，未计入上方统计。</p>}
    </>}
  </section>;
}
