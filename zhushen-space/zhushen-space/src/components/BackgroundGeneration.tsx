import { useSyncExternalStore } from 'react';
import { backgroundGeneration as control, backgroundPlatform } from '../platform/backgroundGeneration';

function useGeneration() {
  return useSyncExternalStore(control.subscribe, control.snapshot, control.snapshot);
}

function warning(status: string) {
  if (status === 'expired') return '后台保护已结束。请保持游戏在前台，等待本次任务完成。';
  if (status === 'failed') return backgroundPlatform() === 'android'
    ? '后台服务不可用。请保持游戏在前台，并检查通知权限及电池限制。'
    : '无法启用后台保护。请保持电脑唤醒，暂时不要关闭窗口。';
}

export function BackgroundGenerationSettings() {
  const { enabled, busy, status, unsaved } = useGeneration();
  const desktop = backgroundPlatform() === 'desktop';
  const problem = warning(status);
  return <section className="max-w-xl space-y-4 text-sm leading-relaxed">
    <div className="pref-card space-y-3">
      <button type="button" role="switch" aria-label="后台继续生成" aria-checked={enabled}
        className="flex w-full min-h-12 items-center justify-between gap-4 text-left"
        onClick={() => control.setEnabled(!enabled)}>
        <span className="font-semibold text-base text-[var(--pf-title)]">后台继续生成</span>
        <span className="flex items-center gap-2 text-xs">
          {enabled ? '已开启' : '已关闭'}
          <span className={'flex w-11 h-6 rounded-full p-1 ' + (enabled ? 'bg-god justify-end' : 'bg-slate-600')}>
            <span className="h-4 w-4 rounded-full bg-white shadow" />
          </span>
        </span>
      </button>
      <p role="status" className={problem ? 'text-amber-400' : 'text-[var(--pf-accent)]'}>
        {problem ?? (!enabled ? '关闭时按系统默认方式运行。'
          : status === 'starting' ? '正在申请后台运行…'
          : busy ? '任务进行中，可以切换到其他应用。'
          : '当前没有生成任务。下次生成时自动启用。')}
      </p>
      {unsaved && <p role="alert">本机无法保存偏好，本次修改仅在当前会话有效。</p>}
    </div>
    <div className="pref-card space-y-3">
      <h2 className="font-semibold text-[var(--pf-title)]">{desktop ? '切换窗口或最小化' : '切到其他应用'}</h2>
      {desktop ? <>
        <p>生成期间，点窗口右上角的关闭按钮会最小化到任务栏。点任务栏图标即可返回。任务结束时，如果你在其他窗口，任务栏图标会闪烁提醒。</p>
        <p>要中途退出，可先关掉此开关，或在最小化后从任务栏关闭窗口。退出会中断正在生成的内容。空闲时点关闭会照常退出。</p>
      </> : <>
        <p>首次生成时请允许通知。看到运行通知后，可回到桌面或切换应用，点通知回到游戏。请保留最近任务中的游戏。</p>
        <p>省电限制、强制停止或从最近任务划掉游戏都可能中断生成。</p>
      </>}
      <p className="text-dim">覆盖正文、开局、演化和生图。仅在生成期间申请防休眠，单次最长 30 分钟，可能增加耗电。主动休眠、断网或需要你确认的步骤仍可能中断进度。</p>
    </div>
  </section>;
}

function Warning() {
  const { status, busy } = useGeneration();
  const message = busy && warning(status);
  return message ? <div role="alert" className="pointer-events-none fixed inset-x-3 top-16 z-[201] mx-auto max-w-lg rounded-lg border border-amber-600/50 bg-slate-950/95 px-4 py-2 text-sm text-amber-200">{message}</div> : null;
}

export function BackgroundGenerationWarning() {
  return backgroundPlatform() ? <Warning /> : null;
}
