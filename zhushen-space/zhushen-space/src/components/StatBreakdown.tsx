import { useState, type ReactNode } from 'react';
import type { DerivedStats, VitalBreakdown } from '../systems/derivedStats';
import type { StatDetail } from '../systems/attrBonus';

const signed = (n: number) => (n > 0 ? '+' : '') + n;

/** 两种视图都显示相对原始值的净变化，直加、装备和封顶差额在构成中分列。 */
export function AttributeValue({ label, total, original, real, expanded, toggle, npc = false }: {
  label: string; total: number; original: number; real: boolean; expanded: boolean; toggle: () => void; npc?: boolean;
}) {
  const delta = total - original;
  return (
    <button type="button" onClick={toggle} title="点击查看属性构成" aria-expanded={expanded}
      aria-label={`${real ? '真实' : ''}${label} ${total}，查看构成`}
      className={`font-mono font-bold hover:text-god transition-colors ${npc ? 'text-sm text-left min-h-7' : ''} ${real ? (npc ? 'text-amber-300/90 ra-gold' : 'text-gold') : 'text-slate-100'}`}>
      {total}{delta !== 0 && <span className={`ml-0.5 text-[11px] ${delta > 0 ? 'text-emerald-400/80' : 'text-blood'}`}>({signed(delta)})</span>}
    </button>
  );
}

function BreakdownCard({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return (
    <div data-breakdown="" className="mt-2 rounded-lg border border-god/30 bg-void/50 px-3 py-2 text-[12px] font-mono space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-god/90">{title}</span>
        <button type="button" onClick={close} aria-label={`关闭${title}`} className="shrink-0 w-7 h-7 text-dim/70 hover:text-blood">✕</button>
      </div>
      {children}
    </div>
  );
}

function Row({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-dim/75 min-w-0 break-words">{name}</span>
      <span className="shrink-0 text-slate-200">{children}</span>
    </div>
  );
}

function Total({ value }: { value: number }) {
  return <div className="flex justify-between border-t border-edge/40 pt-1"><span className="text-slate-300">合计</span><span className="text-slate-100 font-bold">{value}</span></div>;
}

const derivedFields = [
  ['patk', '物理攻击', '力敏较高值×3 + 力量'],
  ['pdef', '物理防御', '体质×3'],
  ['matk', '法术攻击', '智力×3'],
  ['mdef', '法术防御', '智力×1.6 + 魅力×1.4'],
] as const;

function EnemyValue({ label, total, close }: { label: string; total: number; close: () => void }) {
  return <BreakdownCard title={label + ' · 最终值'} close={close}>
    <Row name="正文【敌方信息】">{total}</Row>
    <div className="text-dim/75">已包含装备加成，按单体数值结算。</div>
  </BreakdownCard>;
}

export function StatBreakdown({ label, detail, close, editBase, formula, realMult = 1 }: {
  label: string; detail: StatDetail; close: () => void; editBase?: (value: number) => ReactNode; formula?: string; realMult?: number;
}) {
  if (detail.enemyFinal) return <EnemyValue label={label} total={detail.total} close={close} />;
  return (
    <BreakdownCard title={label + (formula ? ' · 公式与构成' : ' · 构成')} close={close}>
      {formula && <div className="text-dim/75 text-[11px] leading-relaxed">
        <div>{realMult > 1 ? `（${formula}）×${realMult}` : formula} + 等级×2</div>
        <div>按生效六维换算，再加固定值，最后结算攻防百分比。</div>
      </div>}
      <Row name={formula ? '原始六维换算 + 等级项' : editBase ? '原始（点数字可改）' : '原始'}>
        {editBase ? editBase(detail.base) : detail.base}
      </Row>
      {detail.items.map(({ name, amount }, i) => (
        <Row key={i} name={name}><span className={amount > 0 ? 'text-emerald-300/90' : 'text-blood'}>{signed(amount)}</span></Row>
      ))}
      <Total value={detail.total} />
    </BreakdownCard>
  );
}

export function DerivedStatsGrid({ stats, npc = false, missing = false }: {
  stats: { derived: DerivedStats; realMult: number; derivedBreakdown: (key: keyof DerivedStats) => StatDetail };
  npc?: boolean; missing?: boolean;
}) {
  const [selected, setSelected] = useState<keyof DerivedStats | null>(null);
  const field = derivedFields.find(([key]) => key === selected);
  const values = missing ? null : stats.derived;
  return (
    <>
      <div className={npc ? 'grid grid-cols-2 sm:grid-cols-4 gap-2' : 'dossier-derived'}>
        {derivedFields.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setSelected(selected === key ? null : key)}
            disabled={missing} title={missing ? '需先生成六维' : '点击查看构成'} aria-expanded={!missing && selected === key}
            className={npc ? 'text-left rounded-lg border border-edge bg-void/40 px-2 py-1.5 hover:border-god/40 aria-expanded:border-god/50 transition-colors' : undefined}>
            <span className={npc ? 'block text-[11px] font-mono text-dim/50' : undefined}>{label}</span>
            <span className={npc ? 'block text-sm font-mono font-bold text-amber-300/90' : 'font-mono'}>{values?.[key] ?? '—'}</span>
          </button>
        ))}
      </div>
      {field && !missing && <StatBreakdown label={field[1]} formula={field[2]} realMult={stats.realMult}
        detail={stats.derivedBreakdown(field[0])} close={() => setSelected(null)} />}
    </>
  );
}

export function VitalDetails({ label, detail, close }: { label: string; detail: VitalBreakdown; close: () => void }) {
  if (detail.enemyFinal) return <EnemyValue label={label} total={detail.total} close={close} />;
  const mult = detail.realMult > 1 ? ` ×${detail.realMult} 真实倍率` : '';
  return (
    <BreakdownCard title={label + ' · 上限构成'} close={close}>
      <Row name={'六维换算' + mult}>{detail.attrBase}</Row>
      {detail.flatItems.map((x, i) => <Row key={i} name={`${x.source}·${x.name}`}><span className="text-amber-300/90">{signed(x.amount)}</span></Row>)}
      {detail.pctItems.map((x, i) => <Row key={i} name={`${x.source}·${x.name}`}><span className={x.pct > 0 ? 'text-emerald-300/90' : 'text-blood'}>{signed(x.pct)}%</span></Row>)}
      {detail.pctItems.length > 0 && <Row name={`百分比合计 ${signed(detail.pctTotal)}%（六维换算 + 固定值）`}>{signed(detail.pctAdd)}</Row>}
      {detail.crossItems.map((x, i) => <Row key={i} name={`${x.source}·${x.name} 跨资源`}><span className="text-fuchsia-300/90">{signed(x.amount)}</span></Row>)}
      <Total value={detail.total} />
    </BreakdownCard>
  );
}
