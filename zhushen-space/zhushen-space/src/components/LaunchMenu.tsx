import { isDesktop } from '../platform';
import StartScreen from './StartScreen';
import { TaskShortcut } from './TaskShortcut';

export type MenuAction = 'start' | 'load' | 'settings' | 'model-tasks' | 'resource-packs';
export type RuntimeAction = MenuAction | 'return' | 'desktop-updates';
interface Props {
  onChoose: (action: MenuAction) => void;
  onReturn?: () => void;
  hideTools?: boolean;
}

// 启动与游戏共用同一份封面和操作入口。此模块不能静态导入游戏 store。
export default function LaunchMenu({ onChoose, onReturn, hideTools }: Props) {
  return <>
    <StartScreen paused={hideTools} onStart={() => onChoose('start')} onContinue={() => onChoose('load')} onSettings={() => onChoose('settings')} />
    {isDesktop() && !hideTools && (
      <div className="fixed bottom-5 right-5 z-30 flex max-sm:flex-col items-end gap-2">
        {onReturn && <button type="button" onClick={onReturn}
          className="rounded-lg border border-edge bg-slate-950/80 px-4 py-2 text-sm text-slate-200 hover:text-god">返回当前对话</button>}
        <TaskShortcut onOpen={() => onChoose('model-tasks')} />
        <button type="button" onClick={() => onChoose('resource-packs')}
          title="管理本地百科、立绘、换装与向量资料库"
          className="flex items-center gap-2 rounded-lg border border-cyan-200/25 bg-slate-950/80 px-4 py-2 text-sm text-cyan-100 shadow-lg hover:bg-slate-800 focus-visible:ring-2 focus-visible:ring-cyan-300">
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5" />
          </svg>
          资源管理中心
        </button>
      </div>
    )}
  </>;
}
