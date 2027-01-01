import { useComposer } from '../store/composerStore';
import { SettlementExchange } from './WorldExchange';
import { isAtLeast } from '../systems/settlementGrade';
import { actualLines, hasGradeDetails, rewardDetails, type PostedSettlement } from '../systems/settlementView';
import type { WorldSourceEntry } from '../systems/worldSource';
import './WorldSettlement.css';
import './SettlementReports.css';

const number = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 4 });
const percent = (n: number) => number(n) + '%';
const signed = (n: number) => (n > 0 ? '+' : '') + percent(n);

/** 任务面板传本次行程的流水，结算楼层只传离场时保留的副本。 */
export function SourceLedger({ entries, total }: { entries?: WorldSourceEntry[]; total: number }) {
  const rows = Array.isArray(entries) ? entries.filter(r => r && Number.isFinite(r.amount) && Number.isFinite(r.total)) : [];
  const title = <>
    <span>世界之源{rows.length > 0 && <small> · {rows.length} 笔</small>}</span>
    <strong>{percent(total)}</strong>
  </>;
  if (!rows.length) return <div className="ws-source ws-source-total">{title}</div>;
  return <details className="ws-source">
    <summary>{title}</summary>
    <ol aria-label="世界之源明细">
      {rows.map((r, i) => <li key={i}>
        <span className="ws-turn">{r.kind === '期初' ? '期初' : '第 ' + Number(r.turn) + ' 回合'}</span>
        <span>{r.kind !== '期初' && <b>{String(r.kind)}</b>}{String(r.label ?? '')}</span>
        <span className="ws-delta">{signed(r.amount)}<small>累计 {percent(r.total)}</small></span>
      </li>)}
    </ol>
  </details>;
}

function Grade({ grade }: { grade: string }) {
  return <div className="ws-grade" aria-label={'综合评级 ' + grade}>
    <svg aria-hidden="true" viewBox="0 0 112 112" fill="none" stroke="currentColor">
      <circle cx="56" cy="56" r="47" opacity=".5" />
      <circle cx="56" cy="56" r="42" strokeDasharray="1 4.5" opacity=".8" strokeWidth="3" />
      <path d="M56 2 73 15 95 17 97 39 110 56 97 73 95 95 73 97 56 110 39 97 17 95 15 73 2 56 15 39 17 17 39 15Z" opacity=".57" />
      <path d="M17 17 56 9 95 17 103 56 95 95 56 103 17 95 9 56Z" opacity=".37" />
      <path d="M56 3 60 9 56 15 52 9ZM56 97 60 103 56 109 52 103ZM3 56 9 52 15 56 9 60ZM97 56 103 52 109 56 103 60Z" fill="currentColor" stroke="none" />
    </svg>
    <span data-length={grade.length}>{grade}</span>
  </div>;
}

type Plan = PostedSettlement['plan'];

function GradeDetails({ plan: p }: { plan: Plan }) {
  const gap = Math.max(0, 150 - p.worldSource);
  return <div className="ws-grading">
    <div className="ws-equation">
      <span>世界之源 {percent(p.worldSource)} · 有效任务 {p.effectiveCount} 项</span>
      <b>基础 {p.baseGrade} → 综合 {p.grade}</b>
    </div>
    {p.greedDone != null && p.greedDone > 0 && <p>有效任务中含贪婪环 {p.greedDone} 项</p>}
    {p.gradeReasons?.filter(v => !v.includes('世界级宝箱') && !(p.seedExchange && /黄金技能点|世界之种/.test(v)))
      .map((v,i) => <p key={i}>{v}</p>)}
    {p.complete && !p.forced && !p.seedExchange && <p className="ws-world-chest">
      {p.worldKeys ? '已改领世界钥匙 ×3' : p.worldChest ? '世界级宝箱 ×1' :
        ['世界级宝箱', ...(gap > 0 ? ['还需 ' + percent(gap) + ' 世界之源'] : []),
          ...(!isAtLeast(p.grade,'S+') ? ['需 S+ 及以上评价'] : [])].join(' · ')}
    </p>}
  </div>;
}

function Calculation({ plan: p }: { plan: Plan }) {
  const modern = hasGradeDetails(p);
  const scores = [['主线', p.scores?.main], ['世界之源', p.scores?.source], ['支线', p.scores?.side],
    ['特殊表现', p.scores?.special]] as const;
  const grants = [['普通属性点', p.attrPoints], ['真实属性点', p.realAttrPoints], ['技能点', p.skillPoints],
    ['黄金技能点', p.goldSkillPoints], ['潜能点', p.potential], ['等级', p.levels], ['烙印等级', p.brandLevels]] as const;
  const extras = [
    ...grants.filter(([, n]) => n > 0).map(([label, n]) =>
      label + (modern && label.endsWith('属性点') ? '总额 ' : ' +') + number(n)),
    p.chest && String(p.chest) + '宝箱', p.crystal && '灵魂结晶（' + p.crystal.size + '）×' + p.crystal.qty,
    p.medal && '通关勋章 ×1',
    ...(Array.isArray(p.materials) ? p.materials
      .filter(x => typeof x?.name === 'string' && x.name.trim() && Number.isSafeInteger(x.quantity) && x.quantity > 0)
      .map(x => x.name + ' ×' + number(x.quantity)) : []),
  ].filter(Boolean);
  const promises = Array.isArray(p.promises) ? p.promises.filter(Boolean) : [];
  return <details className="ws-fold">
    <summary>评分与奖励明细</summary>
    <div className="ws-inset">
      {modern ? <GradeDetails plan={p} /> : <div className="ws-scores">
        {scores.map(([label, value]) => <div key={label}>
          <span>{label}</span>
          <i aria-hidden="true"><i style={{ width: Math.max(0, Math.min(100, value || 0)) + '%' }} /></i>
          <strong>{value == null ? '未计入' : number(value)}</strong>
        </div>)}
      </div>}
      {p.seedExchange ? <p>已转化世界之种，放弃本次通关奖励。</p> :
        modern ? <div className="ws-equation"><span>通关奖励</span>
          <b>{number(p.amount)} {p.currency}</b></div> :
          <div className="ws-equation"><span>基础奖励 × 倍率</span>
            <b>{number(p.base)} × {number(p.multiplier)} = {number(p.amount)} {p.currency}</b></div>}
      {!p.seedExchange && p.encounterAmount > 0 && <div className="ws-equation"><span>战斗折算</span><b>{number(p.encounterAmount)} {p.currency}</b></div>}
      {!p.seedExchange && extras.length > 0 && <p>核定奖励　{extras.join('、')}</p>}
      {Array.isArray(p.paidLines) && p.paidLines.map((v, i) => <p key={i}>此前已领　{String(v)}</p>)}
      {Array.isArray(p.dueLines) && p.dueLines.map((v, i) => <p key={i}>本次应付　{String(v)}</p>)}
      {promises.length > 0 && <details className="ws-terms">
        <summary>任务原约定 · {promises.length} 项</summary>
        <ol>{promises.map((v, i) => <li key={i}>
          {String(v.taskName)}{v.ring ? ' · 第' + v.ring + '环' : ''}　{String(v.reward)}
        </li>)}</ol>
      </details>}
    </div>
  </details>;
}

export function WorldSettlement({ receipt, record, latest }: {
  receipt: PostedSettlement; record: string; latest: boolean;
}) {
  const p = receipt.plan;
  const { balances, other } = actualLines(receipt.actual);
  const modern = hasGradeDetails(p);
  const counts = modern ? [['主线任务链', p.mainDone], ['主线环节', p.mainStages + ' / ' + p.mainStagesTotal],
    ['支线', p.sideDone], ['隐藏', p.hiddenDone], ['失败', p.failed], ['有效任务', p.effectiveCount]] as const :
    [['主线', p.mainDone], ['支线', p.sideDone], ['隐藏', p.hiddenDone], ['失败', p.failed]] as const;
  return <section className="ws-report" aria-label="本次清算实收" data-settle-report="world">
    <header className="ws-head">
      <div>
        <p className="ws-caption">世界结算</p>
        <h3>{String(receipt.world || p.worldName)}</h3>
        <p className="ws-status">
          <span>{String(p.worldTier || p.playerTier)}</span>
          <span>{p.seedExchange ? '已转化世界之种' : p.forced ? '强制回归' : p.complete ? '主线达成' : '主线未达成'}</span>
        </p>
      </div>
      <div className="ws-rank"><Grade grade={p.grade} />
        {modern ? <div>综合评价</div> : <div>综合评分 <strong>{number(p.score)}</strong></div>}
      </div>
    </header>
    <dl className={modern ? 'ws-counts ws-stages' : 'ws-counts'}>
      {counts.map(([name, n]) => <div key={name}><dt>{name}</dt><dd>{n}</dd></div>)}
    </dl>
    <SourceLedger entries={receipt.sourceJournal} total={Number.isFinite(receipt.source) ? receipt.source! : p.worldSource} />
    <div className="ws-actual">
      <h4>清算实收</h4>
      {balances.length > 0 && <div className="ws-balances">
        {balances.map((v, i) => {
          const details = rewardDetails(p, v.name);
          const row = <>
            <span>{v.name}{v.balance && <small>现有 {v.balance}</small>}</span>
            <span className={/^[−-]/.test(v.change) ? 'ws-value ws-debit' : 'ws-value'}>{v.change}</span>
          </>;
          return details.length ? <details key={i}>
            <summary>{row}</summary>
            {details.map((line, k) => <p key={k}>{line}</p>)}
          </details> : <div key={i}>{row}</div>;
        })}
      </div>}
      {other.length > 0 && <ul>{other.map((line, i) => <li key={i}>{line}</li>)}</ul>}
      {Array.isArray(p.milestones) && p.milestones.length > 0 && <div className="ws-milestones">
        {p.milestones.map((line,i) => <p key={i}>达成里程碑　{String(line)}</p>)}
      </div>}
      {!receipt.actual.length && <p>本次没有实收记录。</p>}
      {latest && receipt.careNeeded === true && <button type="button"
        onClick={() => useComposer.getState().appendOnce('我检查当前伤势、生命和能量，只询问治疗方案、需要的时间及费用，暂不治疗，不付款，等我决定。')}>
        询问治疗方案 · 填入草稿
      </button>}
      {receipt.notes.length > 0 && <div className="ws-notes">{receipt.notes.map((line, i) => <p key={i}>{String(line)}</p>)}</div>}
    </div>
    {receipt.exchangeId && <SettlementExchange exchangeId={receipt.exchangeId} />}
    <Calculation plan={p} />
    {record && <details className="ws-fold">
      <summary>剧情记录<small>实际到账以清算实收为准</small></summary>
      <div className="ws-inset ws-story">{record}</div>
    </details>}
  </section>;
}
