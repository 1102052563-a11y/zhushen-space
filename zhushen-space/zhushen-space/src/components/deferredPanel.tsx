import { lazy, Suspense, useState, type ComponentType } from 'react';
import { hasSameOriginPages } from '../platform';
import PanelLoading from './PanelLoading';

interface Options<Props> {
  label: string;
  where?: 'overlay' | 'floating' | 'inline';
  close?: (props: Props) => void;
  hidden?: (props: Props) => boolean;
}

/** 局部挂起。成功的模块在同一会话复用；加载失败只影响当前入口，重试或重新打开时重新请求。 */
export function deferredPanel<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
  { label, where = 'inline', close, hidden }: Options<Props>,
) {
  type Slot = { input: Props; retry(): void };

  function Failure({ input, retry }: Slot) {
    if (hidden?.(input)) return null;
    const position = where === 'overlay' ? 'fixed inset-0 z-[220] grid place-items-center bg-black/70'
      : where === 'floating' ? 'absolute top-3 right-3 z-30' : 'shrink-0';
    return <div className={position}>
      <div role="alert" className="bg-panel border border-edge rounded p-3 text-xs text-dim flex flex-wrap items-center gap-2">
        <span>{label}加载失败</span>
        <button type="button" className="text-god px-2 py-1.5" onClick={retry}>重试</button>
        {close && <button type="button" className="px-2 py-1.5" onClick={() => close(input)}>关闭</button>}
      </div>
    </div>;
  }

  function prepare() {
    return lazy(async (): Promise<{ default: ComponentType<Slot> }> => {
      try {
        // 桌面版和 localhost 使用随包资源，离线时也可打开。
        if (hasSameOriginPages() && navigator.onLine === false) throw new Error('网页已离线');
        const Component = (await load())?.default;
        // Vite 全局 preloadError 处理器可能阻止抛错并返回 undefined。
        if (!Component) throw new Error('模块未加载');
        return { default: ({ input }) => <Component {...input} /> };
      } catch {
        cached = undefined;
        return { default: Failure };
      }
    });
  }
  let cached: ReturnType<typeof prepare> | undefined;
  const getPanel = () => cached ??= prepare();

  return function DeferredPanel(props: Props) {
    const [Panel, setPanel] = useState(getPanel);
    const loading = where === 'overlay' ? <PanelLoading />
      : where === 'inline' && !hidden?.(props)
        ? <div role="status" className="panel-loading-fade text-xs text-dim p-3">正在加载{label}…</div> : null;
    return <Suspense fallback={loading}>
      <Panel input={props} retry={() => setPanel(getPanel)} />
    </Suspense>;
  };
}
