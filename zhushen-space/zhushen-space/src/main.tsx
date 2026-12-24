import React from 'react'
import ReactDOM from 'react-dom/client'
import LaunchMenu, { type RuntimeAction } from './components/LaunchMenu'
import ErrorBoundary from './components/ErrorBoundary'
import { resumingGame, prepareChunkReload } from './systems/resumeFlag'
import { migrateCompressLegacy, COMPRESSED_KEYS } from './systems/compressedStorage'
import { installGlobalCrashReporter } from './systems/crashReport'
import { isDesktop } from './platform'
import { afterFirstPaint } from './platform/firstPaint'
import { reloadGame } from './platform/storageLifecycle'

// 全局崩溃上报兜网（事件回调/Promise 里的异常；渲染期异常由 ErrorBoundary/PanelBoundary 上报）
installGlobalCrashReporter()

let migrated = false
function beforeStores() {
  if (migrated) return
  migrateCompressLegacy(COMPRESSED_KEYS)
  migrated = true
}
const DesktopMenuTools = React.lazy(() => {
  beforeStores()
  return import('./components/DesktopMenuTools')
})
const GameRuntime = React.lazy(() => {
  beforeStores()
  return import('./GameRuntime')
})

type Menu = { hasChat: boolean }

function Startup({ menu }: { menu?: Menu }) {
  const [resume] = React.useState(resumingGame)
  const [painted, setPainted] = React.useState(false)
  const [choice, setChoice] = React.useState<RuntimeAction>()
  const choose = (action: RuntimeAction) => setChoice(prior => prior ?? action)
  React.useEffect(() => {
    if (!resume && !choice) return afterFirstPaint(() => React.startTransition(() => setPainted(true)))
  }, [resume, choice])
  // 无恢复任务的桌面封面只加载播放器、语言和更新工具。离开封面后再展开整局状态。
  const ready = resume || !!choice || (!menu && painted)
  const cover = resume || choice ? <div role="status" className="grid h-screen place-items-center text-god">
    {resume ? '正在恢复进度…' : '正在打开…'}
  </div> : <>
    <LaunchMenu onChoose={choose} onReturn={menu?.hasChat ? () => choose('return') : undefined} />
    {menu && painted && <React.Suspense fallback={null}>
      <DesktopMenuTools onUpdate={() => choose('desktop-updates')} />
    </React.Suspense>}
  </>
  return <React.Suspense fallback={cover}>{ready ? <GameRuntime initialAction={choice} /> : cover}</React.Suspense>
}

export function mountGame(menu?: Menu) {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <ErrorBoundary>
        <Startup menu={menu} />
      </ErrorBoundary>
    </React.StrictMode>,
  )
}

// 陈旧部署兜底：vite 预加载动态 chunk 失败（旧版页面遇到新部署、旧 chunk 已 404）→ 刷新一次取最新版。
// ⚠此前是**纯静默**刷新：玩家视角=「点了按钮毫无反应，等好几秒整页白刷才出来」，像卡死/点击失灵
//   （每次部署后开着的旧标签第一次点懒加载面板必现一次）。现在刷新前先给一条即时横幅说明缘由。
window.addEventListener('vite:preloadError', (e) => {
  // 网页版由玩家确认切换已就绪的新版本。离线时某个面板加载失败也不能打断游戏。
  if (!isDesktop()) return;
  e.preventDefault();
  try {
    // 循环守卫 + 续玩标志都用 localStorage：跨 location.reload() 稳定存活（手机/PWA 下 sessionStorage 会丢）
    const last = Number(localStorage.getItem('zs-chunk-reload-ts') || 0);
    if (Date.now() - last > 20000) {
      localStorage.setItem('zs-chunk-reload-ts', String(Date.now()));
      prepareChunkReload();
      try {
        const tip = document.createElement('div');
        tip.textContent = '⚡ 检测到新版本，正在为你刷新…';
        tip.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:99999;background:rgba(10,12,20,.95);color:#e2e8f0;border:1px solid rgba(148,163,184,.4);border-radius:10px;padding:8px 14px;font-size:13px;font-family:system-ui;box-shadow:0 8px 30px rgba(0,0,0,.5)';
        document.body.appendChild(tip);
      } catch { /* 横幅失败不影响刷新 */ }
      setTimeout(reloadGame, 250);   // 留一帧给横幅渲染，桌面版等 SQLite 写入后刷新
    }
  } catch { /* */ }
});

