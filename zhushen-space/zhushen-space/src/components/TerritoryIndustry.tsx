import { useEffect, useState } from 'react';
import { useTeam } from '../store/adventureTeamStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { useTerritory, type Building } from '../store/territoryStore';
import {
  aptitude, buildingBusy, formulasFor, previewOrder, recallWorker, researchBonus,
  startOrder, tickTerritory, workerReason, workTime, type TerritoryJob,
} from '../systems/territoryIndustry';
import { territoryCraftDiscount } from '../systems/territoryStaff';
import './TerritoryIndustry.css';

function WorkCard({ job, run }: { job: TerritoryJob; run: (action: () => void) => void }) {
  const building = useTerritory(s => s.buildings.find(b => b.id === job.buildingId));
  const worker = useNpc(s => job.workerId && s.npcs[job.workerId]?.name);
  const remaining = job.remaining;
  const progress = Math.floor(100 * (1 - remaining / job.total));
  return <article className="ti-task">
    <header><strong>{job.name}</strong><small>{job.kind}</small>
      <span className="ti-remaining">还需 {workTime(remaining)}</span></header>
    <div className="ti-track" role="progressbar" aria-label={job.name} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
      <i style={{width: progress + '%'}} />
    </div>
    <div className="ti-row land-muted">
      <span>{job.blueprint ? '完工后建设进度 +25' : building?.name}{job.product && ' · 已入库 ' + job.done + '/' + job.batches} · {progress}%</span>
      {job.workerId && <button className="land-btn" onClick={() => run(() => recallWorker(job.id))}>召回{worker || '成员'}</button>}
    </div>
  </article>;
}

function OrderForm({ facility, report }: { facility: Building; report: (message: string) => void }) {
  const members = useTerritory(s => s.members);
  const npcs = useNpc(s => s.npcs);
  useTeam(s => s.dispatchActive);
  useTeam(s => s.injury);
  useCharacters(s => s.characters);
  const choices = formulasFor(facility);
  const research = facility.plan?.kind === '研究';
  const [formulaId, choose] = useState('');
  const [batches, setBatches] = useState('1');
  const [topic, setTopic] = useState('');
  const [worker, setWorker] = useState('');
  const formula = choices.find(f => f.key === formulaId) || choices[0];
  if (!formula) return <p className="land-muted">在建筑蓝图里填写产物名称，或学习配比明确的炼金、烹饪、制符配方。</p>;
  const order = { buildingId: facility.id, batches: research ? 1 : Number(batches), topic, workerId: worker || undefined, formula: formula.key };
  const { job, error, costs, efficiency, skill } = previewOrder(order);
  const submit = () => {
    try {
      const message = startOrder(order);
      report(message || '「' + job?.name + '」已排入工作队列');
    } catch (e) {
      report(e instanceof Error ? e.message : '未能开工，请核对库存');
    }
  };
  return <>
    <div className="ti-control">
      {research ? <label>研究课题
        <input className="land-field" placeholder={formula.title} value={topic} maxLength={80} onChange={e => setTopic(e.target.value)} />
      </label> : <>
        <label>每批产物
          <select className="land-field" value={formula.key} onChange={e => choose(e.target.value)}>
            {choices.map(f => <option key={f.key} value={f.key}>{f.title} ×1 · {f.profession || '蓝图'}</option>)}
          </select>
        </label>
        <label>批次
          <input className="land-field" type="number" min="1" max="24" step="1" value={batches} onChange={e => setBatches(e.target.value)} />
        </label>
      </>}
    </div>
    <label>驻守成员
      <select className="land-field" value={worker} onChange={e => setWorker(e.target.value)}>
        <option value="">自动运行 · 无需驻守</option>
        {members.map(m => {
          const reason = workerReason(m.id);
          return <option key={m.id} value={m.id} disabled={!!reason}>
            {npcs[m.id]?.name || m.id}{m.role && ' · ' + m.role} · {reason || '工时 −' + aptitude(m.id, facility, formula.profession) + '%'}
          </option>;
        })}
      </select>
    </label>
    <p className="land-muted">{members.length ? '驻守期间暂停派遣及个人行动，随行或在场成员需先离队离场。' : '可在成员页添加驻守人选。'}{research ? '研究成果会缩短后续生产与研究工时。' : '每批完成后自动入库。'}</p>
    {job && <div className="ti-receipt">
      <div className="ti-row"><span>开工投入</span><b>{costs?.length ? costs.map(c => c.name + ' ×' + c.qty).join('、') : '无需原料'}</b></div>
      <div className="ti-row"><span>{research ? '研究耗时' : '全部批次'}</span><b>{workTime(job.total)}</b></div>
      {((efficiency ?? 0) + (skill ?? 0) > 0) && <div className="ti-row"><span>工时减免</span>
        <b>建筑与研究 {efficiency}% · 驻守 {skill}%</b>
      </div>}
    </div>}
    {error && <p className="ti-warning" role="status">{error}</p>}
    <button className="land-btn primary" disabled={!!error} onClick={submit}>{research ? '开始研究' : '确认生产'}</button>
  </>;
}

export default function TerritoryIndustry() {
  const t = useTerritory();
  const time = useMisc(s => s.paradiseTime);
  const [choice, choose] = useState('');
  const [notice, setNotice] = useState('');
  const data = t.industry;
  const jobs = data?.jobs ?? [];
  const stations = t.buildings.filter(b => b.plan && ['生产','研究','生态'].includes(b.plan.kind));
  const usable = stations.filter(b => !buildingBusy(b.id));
  const facility = usable.find(b => b.id === choice) || usable[0];
  const discount = territoryCraftDiscount(t);
  const run = (action: () => void) => {
    try { setNotice(''); action(); }
    catch(e) { setNotice(e instanceof Error ? e.message : '工作未完成，请核对领地日志'); }
  };
  useEffect(() => {
    try { tickTerritory(); }
    catch(e) { setNotice(e instanceof Error ? e.message : '工时同步失败'); }
  }, []);
  return <div className="ti-content">
    <section className="land-box ti-box">
      <div className="ti-row"><h3>工作队列 · {jobs.length}</h3>
        <span className="land-muted">{time || '等待乐园时钟'}</span></div>
      {jobs.map(j => <WorkCard key={j.id} job={j} run={run} />)}
      {!jobs.length && <p className="land-muted">暂无进行中的工作。开工后，项目随乐园时间自动推进。</p>}
      {(!time || jobs.length > 0) && <p className="land-muted">工期只按轮回历累计。回合结束时自动结算，任务世界的当地时间不计入。</p>}
      {notice && <div className="ti-note" role="status">{notice}</div>}
      {data?.lastReport && <div className="ti-note">{data.lastReport}</div>}
    </section>
    <section className="land-box ti-box">
      <h3>安排生产与研究</h3>
      {facility ? <>
        <label>工作设施
          <select className="land-field" value={facility.id} onChange={e => { choose(e.target.value); setNotice(''); }}>
            {stations.map(b => <option key={b.id} value={b.id} disabled={buildingBusy(b.id)}>
              {b.name} · {b.plan?.kind} Lv.{b.level}{buildingBusy(b.id) && '（工作中）'}
            </option>)}
          </select>
        </label>
        <OrderForm key={facility.id} facility={facility} report={setNotice} />
      </> : <p className="land-muted">{stations.length ? '设施均有工作安排，完工后可继续委托。' : '先在建筑页建造一座生产、生态或研究设施。'}</p>}
    </section>
    <section className="land-box ti-box">
      <h3>领地增益</h3>
      <div className="ti-row"><span>后续生产与研究工时</span><strong>−{researchBonus()}%</strong></div>
      <div className="ti-row"><span>合成工坊手工费</span><strong>−{discount}%</strong></div>
      <p className="land-muted">每项研究减免 3% 工时，最高 15%。训练设施每级减免 2% 手工费，最高 10%。</p>
      {!!data?.discoveries.length && <details><summary>研究成果 · {data.discoveries.length} 项</summary>
        <ul>{data.discoveries.map(d => <li key={d.id}>{d.title}</li>)}</ul></details>}
    </section>
  </div>;
}
