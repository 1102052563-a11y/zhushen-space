import { useState } from 'react';
import { useLedger } from '../systems/ledger/ledgerStore';
import { useSnapshots } from '../store/snapshotStore';
import { rollbackEvoDomains } from '../systems/saveManager';
import FieldTrend from './FieldTrend';

/* 变量审计 + 回滚：把演化账本(drpg-ledger)露成"本回合改了什么"，
   把整份快照(drpg-evosnap)露成"一键回滚整回合"。 */

const ENTITY_NAME: Record<string, string> = { item: '物品', npc: 'NPC', char: '主角', faction: '势力', territory: '领地', team: '团队', misc: '世界' };
const OUTCOME_CLS: Record<string, string> = { applied: 'text-emerald-300/90', dup: 'text-slate-400', fail: 'text-amber-300/90', error: 'text-rose-300/90' };
const OUTCOME_CN: Record<string, string> = { applied: '应用', dup: '去重', fail: '退回', error: '异常' };

export default function AuditRollback() {
  const events = useLedger((s) => s.events);
  const snaps = useSnapshots((s) => s.snaps);
  const [onlyGuard, setOnlyGuard] = useState(false);
  const [tab, setTab] = useState<'ledger' | 'trend' | 'restore'>('ledger');
  const [msg, setMsg] = useState('');

  const shown = events.slice(-150).reverse().filter((e) =>
    !onlyGuard || e.source === 'drift-guard' || e.source === 'field-lock' || e.source === 'attr-clamp' || e.outcome === 'fail' || e.outcome === 'error');

  function doRollback(sn: { turn: number; ts: number; stores: Record<string, string> }) {
    if (!window.confirm(
      `回滚到「第 ${sn.turn} 回合演化前」？\n\n` +
      '会把 NPC / 背包 / 技能天赋 / 主角档案 / 势力 / 领地 / 冒险团 / 杂项 / 万族 还原到那一刻\n（HP·EP、配置、账本不动）。\n\n此操作不可撤销。',
    )) return;
    const restored = rollbackEvoDomains(sn);
    setMsg(`✅ 已回滚到第 ${sn.turn} 回合演化前，还原了 ${restored.length} 个变量域。`);
  }

  return (
    <div className="pc-audit text-sm">
      <div className="pc-segments">
        <button aria-pressed={tab === 'ledger'} onClick={() => setTab('ledger')}>改动账本</button>
        <button aria-pressed={tab === 'trend'} onClick={() => setTab('trend')}>字段趋势</button>
        <button aria-pressed={tab === 'restore'} onClick={() => setTab('restore')}>变量回滚</button>
      </div>
      <section hidden={tab !== 'restore'}>
        <h3>还原到指定回合演化前</h3>
        <p>将还原人物、物品和世界等变量，正文保持原样。快照仅在本次会话有效，刷新或读档后清空。</p>
        <p>要同时撤销正文，请在对话区使用「回退上一回合」。</p>
        {snaps.length === 0 ? <div className="text-slate-500 text-xs">（暂无快照——发一条消息、跑一回合演化后才有）</div> : (
          <div className="space-y-1">
            {snaps.slice().reverse().map((sn, i) => (
              <div key={sn.ts} className="pc-snapshot">
                <span className="text-slate-300 text-xs">第 <b className="text-teal-200">{sn.turn}</b> 回合演化前 <span className="text-slate-500">· {new Date(sn.ts).toLocaleTimeString()}{i === 0 ? ' · 最近' : ''}</span></span>
                <button onClick={() => doRollback(sn)} className="px-2 py-0.5 rounded text-xs border border-amber-400/50 text-amber-200 hover:bg-amber-500/15 transition">↶ 回滚到此</button>
              </div>
            ))}
          </div>
        )}
        {msg && <div className="text-xs text-emerald-300">{msg}</div>}
      </section>

      <section hidden={tab !== 'trend'}>
        <h3>字段历史趋势</h3>
        <FieldTrend />
      </section>
      <section hidden={tab !== 'ledger'}>
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <h3>最近 {shown.length} 条改动</h3>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={onlyGuard} onChange={(e) => setOnlyGuard(e.target.checked)} className="accent-teal-500" /> 只看退回/锁定/夹回
          </label>
        </div>
        {shown.length === 0 ? <div className="text-slate-500 text-xs">{onlyGuard ? '暂无符合筛选条件的记录' : '暂无改动。回合结算后，变量的变化会逐条显示在这里。'}</div> : (
          <div className="pc-records">
            {shown.map((e) => (
              <div key={e.seq} className="pc-record">
                <span className="text-slate-500 shrink-0 w-7 text-right">T{e.turn}</span>
                <span className="shrink-0">{ENTITY_NAME[e.entity] || e.entity}</span>
                <span className={`shrink-0 w-7 ${OUTCOME_CLS[e.outcome] || 'text-slate-300'}`}>{OUTCOME_CN[e.outcome] || e.outcome}</span>
                <span className="text-slate-300" title={`${e.op}${e.ref ? ' ' + e.ref : ''}${e.detail ? ' — ' + e.detail : ''}`}>
                  <span className="text-slate-400">{e.op}</span>{e.ref ? ` ${e.ref}` : ''}{e.detail ? <span className="text-slate-500"> — {e.detail}</span> : ''}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
