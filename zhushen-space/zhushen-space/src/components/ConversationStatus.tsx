import { reloadGame } from '../platform/storageLifecycle';

interface Props {
  loading: boolean;
  failure: string;
  onRetry?: () => void;
  onBack: () => void;
}

export default function ConversationStatus({ loading, failure, onRetry, onBack }: Props) {
  if (!loading && !failure) return null;
  return <div className="fixed inset-0 z-[1000] grid place-items-center bg-black/55 px-5">
    <div className="max-w-md rounded-xl border border-edge bg-panel p-5 text-sm leading-relaxed text-slate-200 shadow-xl"
      role={failure ? 'alert' : 'status'}>
      {failure ? <>
        <p className="font-semibold text-amber-200">未能读取完整对话，已暂停这次操作</p>
        <p className="my-3 break-words text-dim">{failure}</p>
        <div className="flex justify-end flex-wrap gap-3">
          <button type="button" onClick={onBack} className="rounded border border-edge px-3 py-1.5">返回</button>
          <button type="button" onClick={reloadGame} className="rounded border border-edge px-3 py-1.5">重新载入游戏</button>
          {onRetry && <button type="button" onClick={onRetry} className="rounded border border-god/40 px-3 py-1.5 text-god">重试读取</button>}
        </div>
      </> : <span className="text-god">正在核对完整对话…</span>}
    </div>
  </div>;
}
