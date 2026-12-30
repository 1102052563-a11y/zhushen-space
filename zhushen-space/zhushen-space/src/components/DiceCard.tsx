import { ReceiptView } from './TablePanel';
import { useEffect, useState } from 'react';
import DiceRoller, { type RollOutcome } from './DiceRoller';
import { useDice } from '../store/diceStore';
import type { DiceCardData } from '../systems/autoDice';
import './SettlementReports.css';

/* 自动检定结果卡：挂在用户气泡下方。挂载即播一次摇骰动画定格到本次掷点，按成败着色。
   与「对读者隐藏、只喂 API」配套——`<检定结果>` 文本不进正文，玩家看这张卡即知判定。 */

const LEVEL_CLS: Record<string, string> = {
  大成功: 'text-amber-300 border-amber-400/40 bg-amber-400/[0.06]',
  碾压成功: 'text-emerald-300 border-emerald-400/40 bg-emerald-400/[0.06]',
  极难成功: 'text-emerald-300 border-emerald-400/40 bg-emerald-400/[0.06]',
  困难成功: 'text-emerald-300 border-emerald-400/40 bg-emerald-400/[0.06]',
  成功: 'text-emerald-300 border-emerald-400/40 bg-emerald-400/[0.06]',
  失败: 'text-slate-300 border-slate-500/40 bg-slate-500/[0.05]',
  大失败: 'text-red-400 border-red-500/40 bg-red-500/[0.06]',
};

export default function DiceCard({ data }: { data: DiceCardData }) {
  const animMs = useDice((s) => s.settings.animMs);
  const [token, setToken] = useState(0);
  useEffect(() => {
    // 降低动态效果时保留初始最终点数，避免隐藏旋转后数字仍然跳动。
    if (!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) setToken(1);
  }, []);

  if(data.table)return <ReceiptView receipt={data.table}/>;
  const outcome: RollOutcome =
    data.level === '大成功' ? 'crit' : data.level === '大失败' ? 'fumble' : data.success ? 'success' : 'fail';
  const cls = LEVEL_CLS[data.level] ?? LEVEL_CLS['成功'];
  const calc = data.calcNote   // AI 全包：显示 AI 的数值推演摘要（无前端 DC/P）
    ? data.calcNote
    : data.mode === 'd20'
      ? `d20:${data.chosen}${data.modsTotal >= 0 ? '+' : ''}${data.modsTotal}=${data.chosen + data.modsTotal} / DC${data.dc}`
      : `d100:${data.chosen} / 成功率${data.P}%`;
  const mult = data.level === '大失败' ? '· 反噬' : data.multiplier !== 1 ? `· 后果×${data.multiplier}` : '';

  const r=data.story;
  if (r) {
    const edge = r.edge==='adv' ? '优势' : r.edge==='dis' ? '劣势' : r.intent.advantage && r.intent.disadvantage ? '优劣抵消' : '普通掷骰';
    const source=data.source==='ai'?'AI 识别':data.source==='fallback'?'已回退本地':'本地识别';
    const tint=r.outcome==='有代价的成功' ? LEVEL_CLS.大成功 : cls;
    return <div className={`mt-2 w-full max-w-md rounded-xl border p-3 text-[13px] leading-relaxed break-words ${tint}`}
      data-settle-report="story" data-roll-tone={r.outcome==='有代价的成功'?'cost':data.success?'yes':'no'}>
      <div className="flex gap-3 items-center">
        {r.dice.length>0 && <div className="shrink-0"><DiceRoller mode={r.mode} finalValue={r.chosen} outcome={outcome} rollToken={token} animMs={animMs} size={56} /></div>}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap"><strong className="text-base">{r.outcome}</strong>
            <span>{r.dice.length ? data.attrLabel+(r.intent.kind==='save'?'豁免':'检定')+' · '+edge : '免掷'}</span>
          </div>
          <div className="sr-roll-action">{data.action}</div>
          {!!r.dice.length && <div className="font-mono">{calc}</div>}
        </div>
      </div>
      <div className="mt-1">{r.consequence}</div>
      <details className="mt-1">
        <summary className="cursor-pointer text-xs py-1">{source} · 判定依据{r.dice.length?' · 总通过率 '+r.chance+'%':''}</summary>
        {r.reason && <p>{r.reason}</p>}
        {!!r.dice.length && <>
          <p>{r.intent.difficulty} · {r.breakdown.map(b=>b.label+' '+(b.value>=0?'+':'')+b.value).join('　')}</p>
          {r.intent.advantage && <p>优势　{r.intent.advantage}</p>}
          {r.intent.disadvantage && <p>劣势　{r.intent.disadvantage}</p>}
          <p>无代价 {r.cleanChance}%　带代价 {Number((r.chance-r.cleanChance).toFixed(2))}%</p>
        </>}
      </details>
    </div>;
  }
  return (
    <div className={`mt-1 w-full max-w-sm rounded-xl border px-3 py-2 ${cls}`}
      data-settle-report="dice" data-roll-tone={data.success?'yes':'no'}>
      <div className="flex items-center gap-3">
        <div className="shrink-0 -my-1">
          <DiceRoller mode={data.mode} finalValue={data.chosen} outcome={outcome} rollToken={token} animMs={animMs} size={56} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold">🎲 {data.level}</span>
            <span className="text-[11px] font-mono opacity-70">{mult}</span>
            {data.usedAI && <span className="text-[10px] font-mono px-1 rounded bg-void/50 text-dim/70">AI 裁定</span>}
            {data.rerolls ? <span className="text-[10px] font-mono px-1 rounded bg-void/50 text-dim/70">重掷×{data.rerolls}</span> : null}
          </div>
          <div className="text-[11px] font-mono text-dim/70 mt-0.5">
            {data.actorName}（{data.attrLabel}）· {calc}
          </div>
          {data.reasoning && <div className="text-[12px] text-slate-300/90 mt-1 leading-snug">{data.reasoning}</div>}
          {data.consequences && data.consequences.length > 0 && (
            <div className="text-[11px] font-mono text-dim/60 mt-0.5">后果：{data.consequences.join('；')}</div>
          )}
        </div>
      </div>
    </div>
  );
}
