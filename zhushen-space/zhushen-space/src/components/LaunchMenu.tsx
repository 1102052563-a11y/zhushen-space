import { useEffect, useState } from 'react';
import { latestSave } from './opening/latest';
import { isDesktop } from '../platform';
import StartScreen from './StartScreen';
import { TaskShortcut } from './TaskShortcut';

export type MenuAction = 'start' | 'continue' | 'load' | 'settings' | 'model-tasks' | 'resource-packs' | 'web-updates';
export type RuntimeAction = MenuAction | 'return' | 'desktop-updates';
interface Props {
  onChoose: (action: MenuAction) => void;
  onReturn?: () => void;
  hideTools?: boolean;
  bootstrap?: boolean;
}

// 启动与游戏共用同一份封面和操作入口。此模块不能静态导入游戏 store。
export default function LaunchMenu({ onChoose, onReturn, hideTools, bootstrap }: Props) {
  const desktop = isDesktop();
  const [canContinue, setCanContinue] = useState(false);
  useEffect(() => {
    if (hideTools) return;
    let request = 0;
    function refresh() {
      const current = ++request;
      void latestSave().then(slot => {
        if (request === current) setCanContinue(!!slot);
      }, () => {
        if (request === current) setCanContinue(false);
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => { ++request; window.removeEventListener('focus', refresh); };
  }, [hideTools]);

  return <StartScreen bootstrap={bootstrap} paused={hideTools} onStart={() => onChoose('start')}
    canContinue={canContinue} onContinue={() => onChoose('continue')} onLoad={() => onChoose('load')}
    onSettings={() => onChoose('settings')} onReturn={onReturn}
    onUpdates={desktop || hideTools ? undefined : () => onChoose('web-updates')}
    tools={desktop && !hideTools && <>
      <TaskShortcut onOpen={() => onChoose('model-tasks')} />
      <button type="button" onClick={() => onChoose('resource-packs')} title="管理本地百科、立绘、换装与向量资料库">
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
          <path d="m3 7 9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5" />
        </svg>
        资源管理中心
      </button>
    </>} />;
}
