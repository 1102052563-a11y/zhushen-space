import './AtlasViews.css';
import { useWorldReader } from './interactionFeedback';
import { useCosmos } from '../store/cosmosStore';
import { useCosmosRunning } from '../systems/cosmosActions';
import { cosmosWorldLines } from '../systems/cosmosConsequences';
import { useState } from 'react';
import { selectionPlayerTier, selectionTierName, type WorldOption } from './WorldSelector';
import { TIERS } from '../systems/derivedStats';
import { usePlayer } from '../store/playerStore';
import WorldCover from './WorldCover';
import './WorldCardView.css';

// 难度字段通常同时包含等级和一段理由。只压缩展示，不改写传给入场流程的原文。
function dangerSummary(text: string) {
  const full = text.trim();
  const level = full.match(/(?:LV|等级)\s*[.．:：]?\s*\d+(?:\.\d+)?(?:\s*[-~～—–至]\s*(?:LV\s*[.．]?\s*)?(?:\d+(?:\.\d+)?|\?+))?/i)?.[0];
  const brief = level ?? (full.length <= 8 && !full.includes('\n') ? full : '');
  return { brief: level ? level.replace(/\s+/g, '') : brief, detail: full === brief ? '' : full };
}

// 可编辑的正文字段（均为字符串）。顺序即卡片正文展示顺序，与 enterWorld 拼装顺序一致。
type SectionKey =
  | 'desc' | 'peakPower' | 'contractorDist' | 'priorLegacy' | 'plotDrift' | 'identity' | 'entryPoint'
  | 'mainMission' | 'sideMission' | 'warning' | 'reward';

// contentOnly：仅当该字段有内容时才显示（编辑空态也不显示）——用于混沌世界卡专属栏，避免污染普通世界卡的编辑视图。
const SECTIONS: { key: SectionKey; label: string; accent?: string; contentOnly?: boolean }[] = [
  { key: 'desc',           label: '世界简介' },
  { key: 'peakPower',      label: '巅峰战力' },
  { key: 'contractorDist', label: '契约者分布' },
  { key: 'priorLegacy',    label: '👣 前人遗产', accent: 'god',   contentOnly: true },
  { key: 'plotDrift',      label: '🌀 剧情偏移', accent: 'blood', contentOnly: true },
  { key: 'identity',       label: '主角身份', accent: 'god' },
  { key: 'entryPoint',     label: '切入点',   accent: 'god' },
  { key: 'mainMission',    label: '主线任务', accent: 'amber' },
  { key: 'sideMission',    label: '支线任务' },
  { key: 'warning',        label: '警告',     accent: 'blood' },
  { key: 'reward',         label: '奖励预览', accent: 'gold' },
];

export default function WorldCardView({ error, entering, blockedReason, cancelGeneration, worlds, index, pending, onPrev, onNext, onJump, onSelect, onEdit, onClose, onGenWorldview, genBusy, hasWorldview, onGenProfQuests, profBusy, profQuests, onEnterWithProf, onProfQuestsChange }: {
  error?: string;
  entering?: boolean;
  blockedReason?: string;
  cancelGeneration?: () => void;
  worlds: WorldOption[];
  pending?: number;
  index: number;
  onPrev: () => void;
  onNext: () => void;
  onJump: (i: number) => void;
  onSelect: (name: string, world: WorldOption) => void;
  onEdit: (index: number, patch: Partial<WorldOption>) => void;   // 编辑卡片字段：把改动提升到上层 worlds 状态，"进入此世界"即用改后的内容
  onClose: () => void;
  onGenWorldview?: (index: number, world: WorldOption) => void;   // 🌐 为本卡生成/重生成「世界观骨架」（存进世界记录·进世界后注入正文最深处）
  genBusy?: boolean;        // 当前卡正在生成世界观
  hasWorldview?: boolean;   // 当前卡已有世界观记录（显示「重生成 ✓」）
  onGenProfQuests?: (index: number, world: WorldOption) => void;   // 🎯 为本卡生成「职业专属任务+奖励」（读技能树/副职业树）
  profBusy?: boolean;       // 当前卡正在生成职业任务
  profQuests?: string;      // 当前卡已生成的职业任务内容（展示在卡片下方）
  onEnterWithProf?: (index: number, world: WorldOption) => void;   // 🚪 带入这些职业任务并进入此世界
  onProfQuestsChange?: (index: number, world: WorldOption, text: string) => void;   // ✎ 手动编辑职业任务文本（写回上层 profQuests 状态·带入时即用改后内容）
}) {
  const world = worlds[index];
  const playerTier = usePlayer(s => selectionPlayerTier(s.profile));
  const taskTier = selectionTierName(world.tier);
  const gap = playerTier && taskTier && world.worldType !== '休闲世界'
    ? TIERS.findIndex(t => t === taskTier) - TIERS.findIndex(t => t === playerTier) : 0;
  const difficulty = dangerSummary(String(world.dangerLevel ?? ''));
  const reader = useWorldReader(index, world.name);
  const waitingFor = [genBusy && '世界观', profBusy && '职业任务'].filter(Boolean).join('和');
  const reason = waitingFor ? waitingFor + '生成中，完成后可进入世界。'
    : blockedReason || (!world.entryPoint?.trim() ? '缺少切入点，请编辑补充或返回列表补卡。' : undefined);
  const [editing, setEditing] = useState(false);
  const events = useCosmos(s => s.events);
  const cosmos = useCosmosRunning() ? cosmosWorldLines(events, world.name, world.worldType) : [];
  const [profEditing, setProfEditing] = useState(false);   // 职业任务区的编辑开关

  return (
    // 常规桌面在叙事区内展示。小窗口和手机使用顶栏下方的可用空间。
    <div aria-busy={entering} data-escape-layer={!entering && !waitingFor ? '' : undefined}
      onClickCapture={entering ? e => { e.stopPropagation(); e.preventDefault(); } : undefined}
      onKeyDownCapture={entering ? e => { e.stopPropagation(); e.preventDefault(); } : undefined}
      className="atlas-view atlas-world-card flex flex-col items-center bg-void/90 backdrop-blur-sm">
      {entering && <div className="absolute inset-0 z-50 grid place-items-center bg-void/80 text-gold" role="status">正在保存并进入世界…</div>}
      <div className="world-card-counter text-sm max-lg:text-xs font-mono text-dim">
        <span className="tracking-widest">{index + 1} / {worlds.length}</span>
        {!!pending && <span className="ml-2 text-amber-300">{pending} 项待补</span>}
        {editing && <span className="ml-3 max-lg:hidden text-god/70">✎ 编辑中</span>}
        <button type="button" onClick={onClose} data-escape-close=""
          className="text-dim hover:text-blood transition-colors">✕ 关闭</button>
      </div>
      {error && !entering && <div role="alert" className="mb-2 max-w-lg max-h-16 overflow-y-auto text-sm text-red-300">{error}</div>}

      {/* 卡片 + 左右箭头 */}
      <div className="world-card-frame flex flex-1 items-stretch gap-3 w-full max-w-4xl min-h-0">
        {/* 窄屏把两侧箭头移到底部，给卡片留足宽度。 */}
        {worlds.length > 1 && <button
          onClick={onPrev} aria-label="上一个世界"
          className="max-xl:hidden shrink-0 w-10 h-10 self-center flex items-center justify-center border border-edge rounded-full text-dim hover:border-god/50 hover:text-god transition-colors text-2xl"
        >
          ‹
        </button>}

        {/* 卡片 */}
        <div className="world-card-panel flex-1 border border-god/30 rounded-2xl bg-panel flex flex-col min-h-0">

          {/* ── 头部：编号 + 世界名 + 类型 ── */}
          <div className="atlas-world-title border-b border-edge shrink-0">
            {!editing && <WorldCover key={world.name} name={world.name} />}
            <div className="world-card-id flex items-center justify-between gap-2 font-mono text-xs">
              <span className="shrink-0 text-god/70 tracking-widest uppercase">
                World · {String(index + 1).padStart(2, '0')}
              </span>
              {editing ? (
                <input
                  value={world.worldType}
                  onChange={(e) => onEdit(index, { worldType: e.target.value })}
                  placeholder="类型"
                  className="text-sm font-mono px-2 py-0.5 w-28 bg-void border border-god/30 text-god/70 rounded outline-none focus:border-god/60 text-center"
                />
              ) : world.worldType ? (
                <span className="min-w-0 px-2 py-0.5 border border-god/20 text-god/80 rounded">
                  {world.worldType}
                </span>
              ) : null}
            </div>

            {editing ? (
              <input
                value={world.name}
                onChange={(e) => onEdit(index, { name: e.target.value })}
                placeholder="世界名称"
                className="world-card-name w-full font-bold text-slate-100 bg-void border border-god/30 rounded px-2 py-1 outline-none focus:border-god/60"
              />
            ) : (
              <h2 className="world-card-name font-bold text-slate-100 god-glow">{world.name}</h2>
            )}

            {/* 阶位与简短等级。难度说明、区域与其编辑框随正文滚动。 */}
            {editing ? (
              <label className="world-card-level flex items-center gap-2 font-mono text-sky-400/80">阶位
                <input
                  value={world.tier}
                  onChange={(e) => onEdit(index, { tier: e.target.value })}
                  className="w-24 bg-void border border-god/30 rounded px-1.5 py-0.5 text-sky-300 outline-none focus:border-god/60"
                />
              </label>
            ) : (
              <div className="world-card-level flex items-center flex-wrap gap-x-3 font-mono">
                {world.tier !== '' && (
                  <span className="text-sky-400/90">
                    {typeof world.tier === 'number' || /^\d+$/.test(world.tier)
                      ? `${world.tier} 阶`
                      : world.tier}
                  </span>
                )}
                {difficulty.brief && <span className="text-amber-400/90">{difficulty.brief}</span>}
              </div>
            )}
            {gap > 0 && <div role="status" id="world-tier-warning"
              className="mt-1 rounded-md border border-amber-500/50 bg-amber-500/10 px-2 py-1 text-xs leading-relaxed text-amber-200">
              <strong>越阶提醒</strong>　角色{playerTier}，世界{taskTier}，高出 {gap} 阶。仍可进入。
            </div>}
          </div>

          {/* ── 可滚动正文 ── 编辑模式下展示全部字段（含空字段，便于补写）；浏览模式只显示非空字段 */}
          <div ref={reader} className="atlas-reader flex-1 overflow-y-auto min-h-0 divide-y divide-edge/40">
            {(world.ecology != null || world.objective != null || world.atmosphere != null) && (editing ?
              <>
                <CardSection label="本局生态" editing content={world.ecology || ''} onChange={ecology => onEdit(index, { ecology })} />
                <CardSection label="题材风貌" editing content={world.atmosphere || ''} onChange={atmosphere => onEdit(index, { atmosphere })} />
                <CardSection label="行动方向" editing content={world.objective || ''} onChange={objective => onEdit(index, { objective })} />
              </> :
              <dl className="world-card-details" aria-label="本局安排">
                {world.ecology && <><dt className="text-god">本局生态</dt><dd>{world.ecology}</dd></>}
                {world.atmosphere && <><dt className="text-dim">题材风貌</dt><dd>{world.atmosphere}</dd></>}
                {world.objective && <><dt className="text-amber-400/80">行动方向</dt><dd>{world.objective}</dd></>}
              </dl>
            )}
            {editing ? (
              <>
                <CardSection label="难度" accent="amber" editing content={String(world.dangerLevel ?? '')}
                  onChange={dangerLevel => onEdit(index, { dangerLevel })} />
                <CardSection label="任务区域" editing content={String(world.region ?? '')}
                  onChange={region => onEdit(index, { region })} />
              </>
            ) : (difficulty.detail || world.region) && (
              <dl className="world-card-details">
                {difficulty.detail && <><dt className="text-amber-400/80">难度说明</dt><dd>{difficulty.detail}</dd></>}
                {world.region && <><dt className="text-dim">任务区域</dt><dd>{world.region}</dd></>}
              </dl>
            )}
            {!editing && cosmos.length > 0 && <section className="world-card-section" aria-label="虚空局势">
              <h3 className="text-god text-sm mb-1">虚空局势</h3>
              {cosmos.map(line => <p key={line} className="text-sm leading-relaxed break-words">{line}</p>)}
            </section>}
            {SECTIONS.filter((s) => s.contentOnly ? world[s.key] : (editing || world[s.key])).map((s) => (
              <CardSection
                key={s.key}
                label={s.label}
                accent={s.accent}
                content={String(world[s.key] ?? '')}
                editing={editing}
                onChange={(v) => onEdit(index, { [s.key]: v } as Partial<WorldOption>)}
              />
            ))}
            {profQuests !== undefined && (
              <div className="world-card-section bg-amber-500/[0.05]">
                <div className="flex items-center gap-2 mb-1.5">
                  <span className="flex-1 text-sm max-lg:text-xs font-mono text-amber-300/80">🎯 职业专属任务（据你的技能树 / 副职业生成 · 完成后经正文即时发放奖励，不计世界结算）</span>
                  {onProfQuestsChange && (
                    <button
                      onClick={() => setProfEditing((v) => !v)}
                      className={`text-[12px] font-mono px-2 py-0.5 rounded border transition-colors ${profEditing ? 'border-amber-400/60 text-amber-200 bg-amber-500/10' : 'border-edge text-dim hover:border-amber-400/40 hover:text-amber-300'}`}
                    >{profEditing ? '✓ 完成' : '✎ 编辑'}</button>
                  )}
                </div>
                {profEditing && <p className="mb-1 text-xs text-amber-200">手改后的文字会带入正文。如需同步到任务面板，请附上 &lt;职业任务&gt;[&#123;&quot;name&quot;:&quot;任务名&quot;&#125;]&lt;/职业任务&gt;。</p>}
                {profEditing && onProfQuestsChange ? (
                  <textarea
                    value={profQuests}
                    onChange={(e) => onProfQuestsChange(index, world, e.target.value)}
                    rows={Math.min(18, Math.max(4, (profQuests || '').split('\n').length + 1))}
                    placeholder="手动填写 / 修改本世界的职业任务与奖励…（每条：任务名 / 目标 / 难度 / 奖励）"
                    className="w-full bg-void border border-amber-400/30 rounded px-2 py-1.5 text-[15px] text-slate-200 leading-relaxed outline-none focus:border-amber-400/60 resize-y placeholder:text-dim/40"
                  />
                ) : (
                  <p className="text-[15px] text-slate-200 leading-relaxed whitespace-pre-wrap">{profQuests || <span className="text-dim/50">（空·点「✎ 编辑」可手动填写，或用上方「🎯 生成职业任务」）</span>}</p>
                )}
                {onEnterWithProf && (profQuests || '').trim() && (
                  <button
                    onClick={() => onEnterWithProf(index, world)}
                    aria-describedby={gap > 0 ? 'world-tier-warning' : undefined}
                    disabled={!!reason || entering} title={reason}
                    className="disabled:cursor-not-allowed disabled:opacity-50 mt-3 px-5 py-2 border border-amber-400/50 text-amber-200 bg-amber-500/10 rounded-lg hover:bg-amber-500/20 text-sm font-mono transition-colors"
                  >🚪 带入并进入此世界（把职业任务一起带进去）</button>
                )}
              </div>
            )}
          </div>

          {/* ── 底部按钮 ── */}
          <div className="world-card-actions border-t border-edge flex flex-wrap items-center justify-center shrink-0">
            {reason && !entering && <div role="status" className="w-full text-center text-sm max-lg:text-xs text-amber-200">
              {reason}
              {waitingFor && cancelGeneration && <button type="button" className="ml-1 underline py-1"
                title="停止当前卡片的生成，保留已有内容" onClick={cancelGeneration}>取消生成</button>}
            </div>}
            <button
              onClick={() => setEditing((v) => !v)}
              className={`border transition-colors ${
                editing ? 'border-god/60 text-god bg-god/15' : 'border-edge text-dim hover:border-god/40 hover:text-god'
              }`}
            >
              {editing ? '✓ 完成编辑' : '✎ 编辑'}
            </button>
            {onGenWorldview && (
              <button
                onClick={() => !genBusy && onGenWorldview(index, world)}
                disabled={genBusy}
                title="据主角当前阶位/等级 + 本卡信息，生成一份世界观骨架（剧情走向/势力/人物·性格锚点·行为特征）。进入此世界后自动注入正文最深处；可在右侧「世界记录」查看。"
                className={`border transition-colors ${
                  genBusy ? 'border-violet-400/40 text-violet-300/60 cursor-wait'
                  : hasWorldview ? 'border-violet-400/50 text-violet-200 bg-violet-500/10 hover:bg-violet-500/20'
                  : 'border-violet-500/40 text-violet-300 hover:bg-violet-500/10'
                }`}
              >
                {genBusy ? '◌ 生成中…' : <>🌐 {hasWorldview ? '重生成' : '生成'}世界观</>}
              </button>
            )}
            {onGenProfQuests && (
              <button
                onClick={() => !profBusy && onGenProfQuests(index, world)}
                disabled={profBusy}
                title="读取主角的职业技能树 + 副职业树，为本世界生成贴合你流派的额外「职业任务 + 奖励」（与世界选择同一条 API）。生成后展示在卡片下方，可「带入并进入」；奖励在完成后经正文 + 演化即时发放，不计入世界结算。"
                className={`border transition-colors ${
                  profBusy ? 'border-amber-400/40 text-amber-300/60 cursor-wait'
                  : profQuests ? 'border-amber-400/50 text-amber-200 bg-amber-500/10 hover:bg-amber-500/20'
                  : 'border-amber-500/40 text-amber-300 hover:bg-amber-500/10'
                }`}
              >
                {profBusy ? '◌ 生成中…' : <>🎯 {profQuests ? '重生成' : '生成'}职业任务</>}
              </button>
            )}
            <button
              onClick={() => onSelect(world.name, world)}
              aria-describedby={gap > 0 ? 'world-tier-warning' : undefined}
              disabled={!!reason || entering} title={reason}
              className="world-card-enter disabled:cursor-not-allowed disabled:opacity-50 border border-god/50 bg-god/10 text-god font-semibold hover:bg-god/20 transition-colors"
            >
              进入此世界
            </button>
          </div>
        </div>

        {/* 右箭头（手机端移到底部圆点行）*/}
        {worlds.length > 1 && <button
          onClick={onNext} aria-label="下一个世界"
          className="max-xl:hidden shrink-0 w-10 h-10 self-center flex items-center justify-center border border-edge rounded-full text-dim hover:border-god/50 hover:text-god transition-colors text-2xl"
        >
          ›
        </button>}
      </div>

      {/* 缩略点导航（手机端两侧并入 ‹ ›，替代被隐藏的侧边箭头）*/}
      {worlds.length > 1 && <div className="world-card-pages flex items-center gap-2 max-lg:gap-1.5 shrink-0">
        <button
          onClick={onPrev} aria-label="上一个世界"
          className="xl:hidden shrink-0 w-8 h-8 flex items-center justify-center border border-edge rounded-full text-dim text-lg leading-none"
        >
          ‹
        </button>
        <div className="flex flex-wrap justify-center gap-2 max-lg:gap-1.5">
          {worlds.map((item, i) => (
            <button
              key={i}
              aria-label={`查看第 ${i + 1} 个世界 ${item.name}`}
              title={item.name}
              onClick={() => onJump(i)}
              className={`w-2 h-2 max-lg:w-2.5 max-lg:h-2.5 rounded-full transition-all ${
                i === index ? 'bg-god scale-125' : 'bg-dim/40 hover:bg-dim'
              }`}
            />
          ))}
        </div>
        <button
          onClick={onNext} aria-label="下一个世界"
          className="xl:hidden shrink-0 w-8 h-8 flex items-center justify-center border border-edge rounded-full text-dim text-lg leading-none"
        >
          ›
        </button>
      </div>}
    </div>
  );
}

const accentMap: Record<string, string> = {
  god:   'text-god/60',
  amber: 'text-amber-400/70',
  blood: 'text-blood/70',
  gold:  'text-gold/70',
};

function CardSection({ label, content, accent, editing, onChange }: {
  label: string;
  content: string;
  accent?: string;
  editing: boolean;
  onChange: (v: string) => void;
}) {
  const labelColor = accent ? accentMap[accent] ?? 'text-dim' : 'text-dim';
  return (
    <div className="world-card-section">
      <div className={`text-sm font-mono mb-1 ${labelColor}`}>{label}</div>
      {editing ? (
        <textarea
          value={content}
          aria-label={label}
          onChange={(e) => onChange(e.target.value)}
          rows={Math.min(8, Math.max(2, content.split('\n').length + 1))}
          placeholder={`填写${label}…`}
          className="w-full bg-void border border-god/30 rounded px-2 py-1.5 text-[15px] text-slate-300 leading-relaxed outline-none focus:border-god/60 resize-y placeholder:text-dim/40"
        />
      ) : (
        <p className="text-[15px] text-slate-300 leading-relaxed whitespace-pre-wrap">{content}</p>
      )}
    </div>
  );
}
