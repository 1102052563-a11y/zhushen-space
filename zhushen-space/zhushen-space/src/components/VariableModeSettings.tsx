import { useId, useState, type ReactNode } from 'react';
import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { supportsVariableMode, useNextGameVariableMode, useVariableMode } from '../store/variableMode';
import './EvolutionSchedule.css';

export type VariableModeSettingsProps = { busy: boolean; forNewGame: boolean; reason?: string; recovery?: string; review?: () => void };

type ModePanelProps = VariableModeSettingsProps & {
  children?: ReactNode;
  sharedOptions?: (options: { disabled: boolean; showMvu: boolean }) => ReactNode;
};

export default function VariableModeSettings({ busy, forNewGame, reason, recovery, review, children, sharedOptions }: ModePanelProps) {
  const singlePlayer = useMp(s => supportsVariableMode(s.status));
  const separate = useSettings(s => s.mvuSeparate);
  const current = useVariableMode();
  const next = useNextGameVariableMode();
  const { mode, setMode } = forNewGame ? next : current;
  const mvu = singlePlayer && mode === 'mvu';
  const locked = busy || !singlePlayer;
  // 展开状态只属于本次打开的调度页，不能从存档模式推断，也不写入存档。
  const [open, setOpen] = useState(false);
  const expanded = mvu && open;
  const panelId = useId();

  function selectMode(nextMode: 'standard' | 'mvu') {
    if (locked) return;
    if (mode !== nextMode) setMode(nextMode);
    setOpen(nextMode === 'mvu' && !expanded);
  }

  return <>
  <section className="pref-card pref-variable-mode evo-picker">
    <h3>{forNewGame ? '变量模式 · 下次新游戏' : '变量模式'}</h3>
    <p>{forNewGame ? '变量模式仅用于下一次新游戏，不影响已有存档。' : '变量模式随单机存档保存。'}</p>
    <div className="pref-history-controls">
      <div role="group" aria-label="变量模式">
        <button type="button" aria-pressed={!mvu} disabled={locked} onClick={() => selectMode('standard')}>常规演化</button>
        <button type="button" aria-pressed={mvu} aria-expanded={expanded} aria-controls={expanded ? panelId : undefined}
          disabled={locked} onClick={() => selectMode('mvu')}>MVU 同步更新</button>
      </div>
    </div>
    {!locked && !expanded && <p>{mvu ? '已启用 MVU。点击上方「MVU 同步更新」展开设置。' : '常规演化按阶段更新变量。选择「MVU 同步更新」可切换模式并展开设置。'}</p>}
    {expanded && <p>当前{separate ? '在正文后另发一次请求更新变量' : '一次生成正文与变量'}。每轮生成结束后，展开正文下方的「MVU 代码」即可查看和复制原文。</p>}
    {locked && <p role="status">{singlePlayer
      ? (reason ?? '请等待当前操作结束') + '。'
      : '联机时使用常规演化，离开房间后恢复单机选择。'}</p>}
    {recovery && !locked && <div className="rounded-lg border border-god/30 bg-god/5 p-3 text-sm" role="status">
      <p>{recovery}。现在可以切换模式，已有正文和进度会保留。切换不会补算本轮。</p>
      <p>请核对本轮进度，确认无误后在对话页选择「保留现状并继续」。</p>
      {review && <button type="button" className="mt-2 rounded border border-god/40 px-3 py-2 text-god" onClick={review}>返回对话核对</button>}
    </div>}
    {expanded && <details>
      <summary>MVU 更新范围</summary>
      <p>主角可升级、提升基础属性、觉醒天赋、获得和佩戴称号。同步档案、重要经历、能量条、限时状态和自定义变量。声誉和成就保留在游戏面板。</p>
      <p>背包、装备与技能支持按字段更新。强化、镶嵌、点数分配等由游戏系统处理。NPC 返场沿用原编号。未召唤的宠物仅显示基本资料，召唤后恢复详情。</p>
      <p>世界信息包括世界时间、轮回历、天气、地点、当地货币、契约者人数与动向、已确认的真相。任务按本轮剧情接取、推进和结算。只发送与本轮有关的势力和正在使用的已解锁副职业。</p>
      <p>交易同步商品与收支，也可记录服务支出和非实物收入。精简范围以本存档的变量预览为准，其他面板和已有资料保留。</p>
      <p>下方可调整每次发送的变量范围。更新块无效时保留正文，提示核对，不自动补算。</p>
      <p>冒险团由独立接口维护。可在「变量管理 → 冒险团演化」选择独立 API 并启用，按设定间隔另发请求。单独重 Roll MVU 不会再次请求冒险团接口。</p>
      <p>开箱、合成和强化等已结算操作只向正文通报结果。记忆总结和配图仍可独立调用模型。联机期间使用常规演化。</p>
    </details>}
  </section>
  {expanded && <div id={panelId} className="pref-stack evo-mvu">{children}</div>}
  {sharedOptions?.({ disabled: locked, showMvu: expanded })}
  </>;
}
