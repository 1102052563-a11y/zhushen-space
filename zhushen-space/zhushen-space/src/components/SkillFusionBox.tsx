import { useEffect, useRef, useState } from 'react';
import { ForgeEmpty } from './ForgeKit';
import type { Skill, Trait } from '../store/characterStore';
import { useLocks } from '../store/lockStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { normalizeSkillLevel } from '../systems/skillLevelNorm';
import { generateSkillFusion, inheritedSkillLevel, type FuseKind, type FusionOwner } from '../systems/skillUpgrade';
import {
  assertFusionReady, FUSE_MAX, fusionChoices, settleFusion, sourceKey, undoFusion,
  type FuseSnapshot, type FusionMode, type FusionPlan,
} from '../systems/skillFusion';

const modes: [FusionMode, string][] = [['mixed', '混合熔铸'], ['skill', '技能推演融合'], ['talent', '天赋吞噬升华']];
const chip = (active: boolean) => 'rounded-lg border px-2.5 py-1.5 text-xs transition-colors disabled:opacity-50 ' +
  (active ? 'border-amber-400/70 bg-amber-400/10 text-amber-200' : 'border-edge text-slate-300 hover:border-amber-400/40');

function roll(plan: FusionPlan): FuseKind {
  if (plan.mode !== 'mixed') return plan.mode;
  const skills = plan.sources.filter(s => s.kind === 'skill').length;
  const chance = Math.min(0.75, Math.max(0.25, skills / plan.sources.length));
  return Math.random() < chance ? 'skill' : 'talent';
}

type Props = { owner: FusionOwner; skills: Skill[]; traits: Trait[]; onBusyChange?: (busy: boolean) => void };
export default function SkillFusionBox(props: Props) {
  return <OwnerFusion key={props.owner.id} {...props} />;
}

function OwnerFusion({ owner, skills, traits, onBusyChange }: Props) {
  const [mode, setMode] = useState<FusionMode>('mixed');
  const [selection, setSelection] = useState<string[]>([]);
  const [customInput, setCustom] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [last, setLast] = useState<FuseSnapshot | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useLocks(s => s.locks);
  useSkillTree(s => s.progress[owner.id]);
  useItems(s => owner.id === 'B1' ? s.items : undefined);
  useNpc(s => s.npcs[owner.id]?.items);
  const pending = useItems(s => !!last && s.panelEvents.some(e => e.id === last.receiptId));
  const choices = fusionChoices(owner.id, skills, traits, mode);
  const low = choices.filter(s => s.low).slice(0, 2);
  const selected = selection.flatMap(key => choices.filter(s => sourceKey(s) === key && !s.reason));
  const valid = selected.length >= 2 && selected.length === selection.length && selected.length <= FUSE_MAX;
  const who = owner.name || (owner.id === 'B1' ? '主角' : owner.id);
  const targetLabel = mode === 'mixed' ? '随机技能或天赋' : mode === 'skill' ? '技能 · Lv.' + inheritedSkillLevel(selected) : '天赋';

  function toggle(key: string) {
    setError('');
    setSelection(old => old.includes(key) ? old.filter(k => k !== key) : old.length >= FUSE_MAX ? old : [...old, key]);
  }

  async function submit(previous?: FuseSnapshot) {
    if (busy || (!previous && !valid)) return;
    const plan: FusionPlan = previous
      ? { owner, mode: previous.mode, sources: previous.sources, customInput: previous.customInput }
      : { owner, mode, sources: selected.map(({ kind, entry }) => ({ kind, entry })), customInput };
    try {
      assertFusionReady(plan, previous);
      const names = plan.sources.map(s => s.entry.name).join('、');
      const message = previous ? '重新合成将替换当前产物，不再消耗来源。'
        : '将消耗所选条目，产物为' + targetLabel + '。在本面板可撤回本次操作。';
      if (!window.confirm(who + ' · ' + modes.find(m => m[0] === plan.mode)?.[1] + '\n' + names + '\n' + message + '\n将调用一次 AI 接口。')) return;
      setBusy(true); onBusyChange?.(true); setError('');
      const result = await generateSkillFusion({ ...plan, outKind: roll(plan) });
      if (!live.current) return;
      setLast(settleFusion(plan, result, previous));
      if (!previous) { setSelection([]); setCustom(''); }
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : '融合失败');
    } finally {
      if (live.current) { setBusy(false); onBusyChange?.(false); }
    }
  }
  function undo() {
    if (!last || busy) return;
    try {
      undoFusion(last);
      setMode(last.mode);
      setSelection(last.sources.map(sourceKey));
      setCustom(last.customInput);
      setLast(null); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : '撤回失败'); }
  }

  return (
    <fieldset disabled={busy} className="forge-desk forge-upgrade min-w-0 space-y-3">
      <div className="grid grid-cols-3 gap-1" aria-label="熔铸模式">
        {modes.map(([id, label]) => <button key={id} aria-pressed={id === mode} className={chip(id === mode)}
          onClick={() => { if (mode !== id) { setMode(id); setSelection([]); setError(''); } }}>{label}</button>)}
      </div>
      <div className="forge-note">
        {who} · 选择 2 至 {FUSE_MAX} 项。{mode === 'mixed' ? '技能和天赋可以混合，随机生成一项。' :
          mode === 'skill' ? '只融合技能，继承素材中的最高等级。' : '只消耗天赋，生成一项新天赋。'}
        <b className="text-amber-200">仅消耗所选条目。</b>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button className={chip(false)} disabled={low.length < 2} onClick={() => { setSelection(low.map(sourceKey)); setError(''); }}>＋ 一键选低阶 ×2</button>
        <span className="text-[11px] text-dim/70">普通至稀有 · D 至 B · 跳过锁定项</span>
        {!!selection.length && <button className={chip(false)} onClick={() => setSelection([])}>清空</button>}
      </div>

      {!choices.length && <ForgeEmpty id="craft" heading="暂无可选条目" />}
      {(['skill', 'talent'] as const).map(kind => {
        const rows = choices.filter(s => s.kind === kind);
        return !rows.length ? null : <div key={kind}>
          <div className="forge-list-label">{kind === 'skill' ? '技能' : '天赋'}</div>
          <div className="flex flex-wrap gap-1.5">
            {rows.map(s => {
              const key = sourceKey(s), pos = selection.indexOf(key);
              const info = kind === 'skill' ? normalizeSkillLevel(s.entry.level, s.entry.rarity) : s.entry;
              return <button key={key} aria-pressed={pos >= 0} className={chip(pos >= 0)}
                disabled={!!s.reason || (pos < 0 && selection.length >= FUSE_MAX)} onClick={() => toggle(key)}>
                {pos >= 0 && (pos + 1) + '. '}{s.entry.name}
                <span className="ml-1 text-[11px] text-dim/80">{[info.rarity, info.level].filter(Boolean).join(' · ')}</span>
                {s.reason && <span className="ml-1 text-[11px] text-amber-300">锁定 · {s.reason}</span>}
              </button>;
            })}
          </div>
        </div>;
      })}
      <textarea value={customInput} onChange={e => setCustom(e.target.value)} rows={2} aria-label="融合倾向"
        placeholder="融合倾向（流派、效果、意象，可留空）"
        className="w-full resize-none rounded-xl border border-edge bg-panel2/40 px-3 py-2 text-xs text-slate-200" />
      <div className="text-center text-xs text-slate-300" aria-live="polite">已选 {selected.length} / {FUSE_MAX}　→　{targetLabel}</div>
      <button onClick={() => submit()} disabled={!valid || busy}
        className="w-full rounded-xl border border-amber-500/60 bg-amber-500/15 py-2.5 text-sm font-semibold text-amber-200 disabled:opacity-40">
        {busy ? '熔铸中…' : valid ? '融合（' + selected.length + ' 合 1）' : '融合（至少选 2 项）'}
      </button>
      {error && <div role="alert" className="rounded-lg border border-blood/30 bg-blood/10 p-2 text-xs text-blood">{error}</div>}
      {last && <div className="space-y-2 rounded-xl border border-amber-500/50 bg-amber-500/10 p-3">
        <div className="text-xs font-semibold text-amber-300">已熔铸{last.product.kind === 'skill' ? '技能' : '天赋'}「{last.product.entry.name}」
          {[last.product.entry.rarity, last.product.entry.level].filter(Boolean).join(' · ')}</div>
        <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-300">{last.product.entry.effect}</div>
        <div className="text-[11px] text-dim/70">{pending ? '可在离开本页、再次融合或发送正文前撤回。重铸只替换新产物。' : '回执已结算。'}</div>
        {pending && <div className="flex gap-2">
          <button onClick={undo} className={chip(false) + ' flex-1'}>撤回（还原来源）</button>
          <button onClick={() => submit(last)} className={chip(true) + ' flex-1'}>重新合成</button>
        </div>}
      </div>}
    </fieldset>
  );
}
