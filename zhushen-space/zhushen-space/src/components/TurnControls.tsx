import GameGlyph from './GameGlyph';
import { useEffect, useState } from 'react';
import type { ChatMessage } from '../systems/chatMessage';
import type { PanelId } from '../systems/panelNavigation';
import type { TurnActivity } from '../systems/turnManager';
import { lastRow } from '../systems/recentNarrative';
import { speakText, stopTts, useTtsSpeaking, ttsSupported } from '../systems/tts';

type Props = {
  activity: TurnActivity;
  narrativePhase: string;
  canPauseNarrative: boolean;
  recalling?: boolean;
  backgroundBusy?: boolean;
  canUndo: boolean;
  canRegenerateOpening?: boolean;
  savingPoint: boolean;
  stopGeneration(reason?: 'narrative-pause'): void;
  stopAllPhases(): void;
  regenerateTurn(): void;
  rollbackTurn(): void;
  setConfirmAction(action: { title: string; desc: string; run(): void }): void;
  openPanel(id: PanelId): void;
  messagesRef: { current: ChatMessage[] };
};

function Progress({ step }: { step: string }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span className="flex items-center gap-1.5 text-god/90">
    <span aria-hidden="true" className="animate-spin inline-block text-god">◌</span>
    <span role="status">{step}</span><span className="font-mono tabular-nums text-dim">{seconds} 秒</span>
  </span>;
}

export default function TurnControls({
  activity: { generating, settling, operation }, narrativePhase, canPauseNarrative, canUndo, canRegenerateOpening, savingPoint,
  stopGeneration, stopAllPhases, regenerateTurn, rollbackTurn, setConfirmAction, openPanel, messagesRef, recalling, backgroundBusy,
}: Props) {
  const [opsOpen, setOpsOpen] = useState(false);           // 手机：本回合操作按钮行（重生/回退/重算/朗读/停止）默认折叠省屏，桌面恒显
  const ttsSpeaking = useTtsSpeaking();

  return (
    <div className="turn-buttons">
      {generating ? (
        <>
          <Progress step={recalling ? '正在检索剧情记忆…' : narrativePhase || (operation === 'restore'
            ? '正在重新请求变量…' : operation === 'profiles' ? '正在核对 MVU 变量…' : '正在准备正文…')} />
          {canPauseNarrative && <button type="button" onClick={() => stopGeneration('narrative-pause')}
            title="保留本回合输入，稍后可确认重新请求正文"
            className="px-2.5 py-1 rounded border border-god/40 text-god hover:bg-god/10">暂停并保留</button>}
          <button onClick={() => stopGeneration()}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-blood/40 text-blood hover:bg-blood/10 transition-colors">■ 停止生成</button>
        </>
      ) : (
        <>
          <button aria-expanded={opsOpen} onClick={() => setOpsOpen((o) => !o)}
            className="lg:hidden flex items-center gap-1 px-2.5 py-1.5 rounded border border-edge text-dim/80 text-[13px]"
            title="展开/收起本回合操作（重新生成正文 / 回退 / 重算变量 / 朗读 / 停止）">
            <GameGlyph name="tools" size={15} /> 本回合操作 <span className={`text-[10px] transition-transform ${opsOpen ? 'rotate-180' : ''}`}>▾</span>
          </button>
          <div className={`turn-commands ${opsOpen ? 'flex' : 'hidden'} lg:flex flex-wrap items-center gap-2 max-lg:gap-2.5 max-lg:w-full max-lg:mt-1`}>
          <button onClick={() => setConfirmAction({
              title: '重新生成本回合',
              desc: '将撤销最新回合的正文与全部演化（人物、物品、记忆等），按最近一次行动保存的内容重新生成。已有的有效检定会沿用。新正文会在当前页替换原回复，可能再次计费。确定继续？',
              run: regenerateTurn })} disabled={!(canUndo || canRegenerateOpening) || settling || !!operation}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-edge text-dim hover:border-god/40 hover:text-god disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
            title="撤销最新回合和全部演化，按最新行动重新生成正文" aria-label="⟳ 重新生成正文"><GameGlyph name="redo" size={15} /><span>重新生成正文</span></button>
          <button onClick={() => setConfirmAction({
              title: '回退上一回合',
              desc: '将撤销本回合的正文与所有演化（NPC / 物品 / 势力 / 领地 / 冒险团 / 杂项 / 记忆等），恢复到上一回合结束时的状态。操作会刷新页面，确定继续？',
              run: rollbackTurn })} disabled={!canUndo || settling || !!operation}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-edge text-dim hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
            title={settling ? '请等本回合结算完成' : canUndo ? '回退到上一回合结束时的状态（撤销本回合的正文+所有演化）' : '当前进度没有可用的上一回合记录'} aria-label="↩ 回退上一回合"><GameGlyph name="back" size={15} /><span>回退上一回合</span></button>
          <button onClick={() => openPanel('revar')}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-edge text-dim hover:border-sky-500/40 hover:text-sky-300 transition-colors"
            title="重算单项变量：打开菜单，单独重 ROLL 物品/主角/NPC/势力… 某一项（或全部）" aria-label="♻ 重算变量"><GameGlyph name="tools" size={15} /><span>重算变量</span></button>
          {ttsSupported() && <button onClick={() => {
              if (ttsSpeaking) { stopTts(); return; }
              const msgs = messagesRef.current || [];
              const last = lastRow(msgs, (m) => m.role === 'assistant' && !String(m.content || '').startsWith('🎬'));
              if (last?.content) speakText(String(last.content));
            }}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-edge text-dim hover:border-god/40 hover:text-god transition-colors"
            title="朗读本回合正文（旁白/台词分离·每 NPC 不同声音·再点停止）" aria-label={ttsSpeaking ? '停止朗读' : '朗读'}>
              <GameGlyph name={ttsSpeaking ? 'stop' : 'speak'} size={15} /><span>{ttsSpeaking ? '停止朗读' : '朗读'}</span>
            </button>}
          {ttsSupported() && <button onClick={() => openPanel('ttsSettings')}
            className="flex items-center gap-1 px-2 py-1 max-lg:px-2.5 max-lg:py-2 max-lg:text-[13px] rounded border border-edge text-dim/60 hover:border-god/40 hover:text-god transition-colors"
            title="语音设置（引擎/后端/语速/音色）——也在右侧导航「🔊 语音」" aria-label="语音设置"><GameGlyph name="voice" size={15}/></button>}
          {savingPoint ? <span role="status" className="text-xs text-dim">保存回退点中…</span> : (settling || backgroundBusy) && (
          <button onClick={stopAllPhases}
            className="flex items-center gap-1 px-2.5 py-1 max-lg:px-3 max-lg:py-2 max-lg:text-[13px] rounded border border-blood/40 text-blood/80 hover:border-blood hover:text-blood hover:bg-blood/10 transition-colors"
            title="停止正在进行的全部变量演化与生图，保留已完成的结果" aria-label="停止后台更新" data-stop-updates=""><GameGlyph name="stop" size={15} /><span>停止后台更新</span></button>
          )}
          </div>
        </>
      )}
    </div>
  );
}
