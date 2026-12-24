import { useMp } from '../store/multiplayerStore';
import { useSettings } from '../store/settingsStore';
import { supportsVariableMode, useNextGameVariableMode, useVariableMode } from '../store/variableMode';

export type VariableModeSettingsProps = { busy: boolean; forNewGame: boolean; reason?: string; recovery?: string; review?: () => void };

export default function VariableModeSettings({ busy, forNewGame, reason, recovery, review }: VariableModeSettingsProps) {
  const singlePlayer = useMp(s => supportsVariableMode(s.status));
  const separate = useSettings(s => s.mvuSeparate);
  const current = useVariableMode();
  const next = useNextGameVariableMode();
  const { mode, setMode } = forNewGame ? next : current;
  const mvu = singlePlayer && mode === 'mvu';
  const locked = busy || !singlePlayer;

  return <section className="pref-card pref-variable-mode">
    <h3>{forNewGame ? '变量模式 · 下次新游戏' : '变量模式'}</h3>
    <p>{forNewGame ? '变量模式仅用于下一次新游戏，不影响已有存档。' : '变量模式随单机存档保存。'}
      MVU 接管主角成长、物品装备、技能、NPC、宠物、任务、副职业、势力、领地、冒险团、万族和世界杂项。单机每回合只用一套变量系统。</p>
    <div className="pref-history-controls">
      <div role="group" aria-label="变量模式">
        <button type="button" aria-pressed={!mvu} disabled={locked} onClick={() => setMode('standard')}>常规演化</button>
        <button type="button" aria-pressed={mvu} disabled={locked} onClick={() => setMode('mvu')}>MVU 同步更新</button>
      </div>
    </div>
    {mvu && <p>当前{separate ? '在正文后另发一次请求更新变量' : '一次生成正文与变量'}。每轮生成结束后，展开正文下方的「MVU 代码」即可查看和复制原文。</p>}
    {locked && <p role="status">{singlePlayer
      ? (reason ?? '请等待当前操作结束') + '。'
      : '联机时使用常规演化，离开房间后恢复单机选择。'}</p>}
    {recovery && !locked && <div className="rounded-lg border border-god/30 bg-god/5 p-3 text-sm" role="status">
      <p>{recovery}。现在可以切换模式，已有正文和进度会保留。切换不会补算本轮。</p>
      <p>请核对本轮进度，确认无误后在对话页选择「保留现状并继续」。</p>
      {review && <button type="button" className="mt-2 rounded border border-god/40 px-3 py-2 text-god" onClick={review}>返回对话核对</button>}
    </div>}
    <details>
      <summary>MVU 更新范围</summary>
      <p>主角可升级、成长基础属性、觉醒天赋、获得和佩戴称号。同步档案、声誉、成就、能量条、穿搭、限时状态和自定义变量。</p>
      <p>背包、装备与技能支持按字段更新。强化、镶嵌、点数分配等由游戏系统处理。NPC 和宠物可同步档案、关系、成长及随身物品。</p>
      <p>杂项包括双时间、天气、世界事件、传闻、世界历、经济等。任务按本轮正文证据接取、推进分环和结算。</p>
      <p>下方可调整每次发送的变量范围。更新块无效时保留正文，提示核对，不自动补算。</p>
      <p>开箱、合成和强化等已结算操作只向正文通报结果。记忆总结和配图仍可独立调用模型。联机期间使用常规演化。</p>
    </details>
  </section>;
}
