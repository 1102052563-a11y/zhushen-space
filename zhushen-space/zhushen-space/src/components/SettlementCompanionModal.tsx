import { useState, useEffect, useMemo } from 'react';
import { MAX_SETTLE_COMPANIONS } from '../systems/companionSettlement';
import { seedOffer, type SeedOffer } from '../systems/settlementDraft';

/* 「结算任务」随从勾选弹窗：点【结算任务】时弹出，让玩家勾选本次给哪些随从/队友同步发放属性点/技能点。
   - 默认勾选「本会自动结算」的随从（在场/羁绊/队友）；離場的旧随从默认不勾、但可手动勾上。
   - 确认 → 回传勾选的 id 列表（走 setSettlementWhitelist），随后把【结算任务】塞进输入框由玩家发送。
   - 取消 → 什么都不做（不进入结算）。
   模块级组件（勿内联进父组件），避免受控输入每键重挂导致输入法拼音断字（见 inline-wrapper-component-breaks-ime）。*/
export interface SettleCompanion {
  id: string;
  name: string;
  tier?: string;       // 阶位
  tag?: string;        // 标签（随从/宠物/召唤物/契约者…）
  onScene?: boolean;   // 是否在场
  defaultChecked: boolean;  // 默认是否勾选（=本会自动结算者）
}
export interface SettlementCompanionModalProps {
  open: boolean;
  companions: SettleCompanion[];
  ratioPct: number;    // 折算比例（展示用，如 50 = 主角的一半）
  onConfirm: (selectedIds: string[], choice?: {offer: SeedOffer; kind:'seed'|'keys'}) => string | void;
  onCancel: () => void;
}

export default function SettlementCompanionModal({ open, companions, ratioPct, onConfirm, onCancel }: SettlementCompanionModalProps) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [offer] = useState(seedOffer);
  const [exchanging, setExchanging] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [takeKeys, setTakeKeys] = useState(false);
  const [warning, setWarning] = useState('');

  // 打开时按 defaultChecked 初始化勾选集合
  useEffect(() => {
    if (open) setSelected(new Set(companions.filter((c) => c.defaultChecked).slice(0,MAX_SETTLE_COMPANIONS).map((c) => c.id)));
  }, [open, companions]);

  // Esc = 取消
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onCancel(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  const allChecked = useMemo(() => companions.length > 0 && selected.size === Math.min(companions.length,MAX_SETTLE_COMPANIONS), [companions, selected]);

  if (!open) return null;
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else if (n.size<MAX_SETTLE_COMPANIONS) n.add(id); return n; });
  const toggleAll = () => setSelected(allChecked ? new Set() : new Set(companions.slice(0,MAX_SETTLE_COMPANIONS).map((c) => c.id)));
  const choose = (seed: boolean) => { setWarning(''); setAcknowledged(false); setExchanging(seed); };
  const confirm = () => {
    if (exchanging && (!offer || !acknowledged)) return;
    const choice = offer && (exchanging || (takeKeys && offer.keysAvailable))
      ? { offer, kind: exchanging ? 'seed' as const : 'keys' as const } : undefined;
    const error = onConfirm(exchanging ? [] : [...selected], choice);
    if (error) setWarning(error);
  };

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[95] flex items-center justify-center bg-black/60 backdrop-blur-sm p-3 sm:p-6">
      <div data-sheet="SettlementCompanion" className="w-full max-w-lg max-h-[88vh] flex flex-col bg-panel border border-edge rounded-xl shadow-2xl overflow-hidden">
        {/* 头 */}
        <div data-sheet-head="" className="flex items-center justify-between px-4 py-3 border-b border-edge">
          <div>
            <div data-sheet-title="" className="text-base font-semibold text-slate-100">
              {offer ? (exchanging ? '确认转化世界之种' : '世界结算') : '🎖️ 结算随从选择'}
            </div>
            {offer && <div className="text-xs text-dim mt-0.5 break-all">{offer.worldName} · 世界之源 {offer.worldSource}%</div>}
            {!offer && <div className="text-xs text-dim mt-0.5">按主角本次结算奖励的 {ratioPct}% 分别折算属性点和技能点，向下取整。升级附加点不参与折算。</div>}
          </div>
          <button data-sheet-close="" onClick={onCancel} className="text-dim hover:text-slate-200 text-xl leading-none px-2" title="取消（Esc）">×</button>
        </div>

        {/* 体 */}
        <div className="flex-1 min-h-0 p-3 overflow-y-auto">
          {offer && (exchanging ? (
            <div className="text-sm space-y-3 leading-relaxed">
              <p className="text-god">消耗 100% 世界之源，获得世界之种 ×1。</p>
              <p>本次将放弃 {offer.grade} 级通关奖励，包括 {offer.amount.toLocaleString('zh-CN')} {offer.currency}、成长奖励和通关宝箱。战斗折算和本次评价里程碑也不发放。离场时剩余世界之源归零。</p>
              <p className="text-dim">已到账奖励保留，已验收的任务另约照常核对。确认后仅填入草稿，发送并成功结算后生效。</p>
              <label className="flex items-start gap-2 p-3 text-amber-200 rounded-md border border-amber-500/40 bg-amber-500/5 cursor-pointer">
                <input className="accent-god w-4 h-4 mt-1 shrink-0" type="checkbox" checked={acknowledged}
                  onChange={e => setAcknowledged(e.target.checked)} />
                我确认放弃本次通关奖励，选择转化世界之种。
              </label>
            </div>
          ) : (
            <div className="rounded-lg border border-god/30 bg-god/5 p-3 text-sm leading-relaxed">
              <div className="flex justify-between gap-2 flex-wrap text-god">
                <strong>正常结算 · {offer.grade}</strong>
                <span>{offer.amount.toLocaleString('zh-CN')} {offer.currency}</span>
              </div>
              <p className="text-xs text-dim mt-1">正常结算将获得通关奖励。也可以消耗 100% 世界之源转化为世界之种，放弃本次通关奖励。</p>
              {offer.keysAvailable && <label className="flex items-start gap-2 mt-3 cursor-pointer text-sm text-slate-100">
                <input className="accent-god w-4 h-4 mt-0.5 shrink-0" type="checkbox" checked={takeKeys}
                  onChange={e => setTakeKeys(e.target.checked)} />
                改领世界钥匙 ×3，替代额外的世界级宝箱 ×1
              </label>}
              <button type="button" className="mt-2 text-sm text-god hover:underline py-1"
                onClick={() => choose(true)}>转化为世界之种 ›</button>
            </div>
          ))}
          {exchanging || (offer && !companions.length) ? null : companions.length === 0 ? (
            <div className="py-10 text-center text-sm text-dim">当前没有可结算的随从/队友。</div>
          ) : (
            <>
              {offer && <div className="mt-3 mb-2 text-xs text-dim">随从选择 · 按主角本次结算奖励的 {ratioPct}% 折算属性点和技能点，升级附加点不参与折算。</div>}
              <button
                onClick={toggleAll}
                className="mb-2 px-2.5 py-1 rounded-md text-xs border border-edge text-slate-300 hover:border-god/50 hover:text-god transition"
              >{allChecked ? '☐ 全不选' : '☑ 全选'}（已选 {selected.size}/{companions.length}）</button>
              <div className="space-y-1.5">
                {companions.map((c) => {
                  const on = selected.has(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`flex items-center gap-2.5 px-3 py-2 rounded-md border cursor-pointer transition ${on ? 'border-god/50 bg-god/5' : 'border-edge hover:border-slate-500'}`}
                    >
                      <input type="checkbox" checked={on} disabled={!on && selected.size>=MAX_SETTLE_COMPANIONS} onChange={() => toggle(c.id)} className="accent-god w-4 h-4 shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="text-sm text-slate-100">{c.name}</span>
                        <span className="ml-2 text-[11px] text-dim">
                          {c.tier || '阶位未定'}{c.tag ? ` · ${c.tag}` : ''}
                          <span className={c.onScene ? 'text-emerald-400/70' : 'text-amber-400/60'}> · {c.onScene ? '在场' : '离场'}</span>
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="mt-2 text-[11px] text-dim/70 leading-relaxed">在场的契约者好友可手动勾选。未选者不发点，结算不会改变队伍归属。最多 {MAX_SETTLE_COMPANIONS} 人。</div>
            </>
          )}
          {warning && <p role="alert" className="text-sm text-amber-200 mt-3">{warning}</p>}
        </div>

        {/* 脚 */}
        <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-edge">
          <button
            onClick={exchanging ? () => choose(false) : onCancel}
            className="px-3 py-1.5 rounded-md text-sm border border-edge text-dim hover:text-slate-200 hover:border-slate-500 transition"
          >{exchanging ? '返回' : '取消'}</button>
          <button
            disabled={exchanging && !acknowledged}
            onClick={confirm}
            className="px-4 py-1.5 rounded-md text-sm font-semibold bg-god/80 text-void hover:bg-god transition disabled:opacity-40"
          >{exchanging ? '确认转化并填入草稿' : takeKeys ? '结算并领取钥匙' : offer ? '正常结算' : '✅ 确认结算'}
            {!exchanging && companions.length > 0 && '（' + selected.size + ' 名）'}</button>
        </div>
      </div>
    </div>
  );
}
