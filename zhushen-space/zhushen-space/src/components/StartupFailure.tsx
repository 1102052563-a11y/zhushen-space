import type { StartupStep } from '../systems/startupSteps';

const labels: Record<StartupStep, string> = {
  intent: '恢复记录读取失败',
  ledger: '事件账本重置失败',
  library: '个人资料库读取失败',
  images: '图片库读取失败',
  checkpoints: '未完成的正文读取失败',
  chat: '对话记录读取失败',
  restore: '进度恢复未完成',
};

export default function StartupFailure({ step, retry }: { step: StartupStep; retry(): void }) {
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-void p-5 text-slate-200">
      <section role="alert" className="max-w-md rounded-xl border border-edge bg-panel p-5 shadow-xl">
        <h1 className="text-lg font-bold text-amber-200">{labels[step]}</h1>
        <p className="mt-3 text-sm leading-relaxed">已暂停进入游戏。请检查本机的存储空间和访问权限，关闭其他正在使用同一存档的窗口后重试。</p>
        <p className="mt-2 text-sm text-slate-300">重试不会自动重发行动或重算变量。</p>
        <button type="button" onClick={retry} className="mt-5 min-h-11 w-full rounded-lg border border-god/60 bg-god/10 text-god hover:bg-god/20">
          重试读取
        </button>
      </section>
    </main>
  );
}
