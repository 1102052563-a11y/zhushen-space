import React from 'react'
import ReactDOM from 'react-dom/client'
import LaunchMenu, { type RuntimeAction } from './components/LaunchMenu'
import ErrorBoundary from './components/ErrorBoundary'
import { resumingGame } from './systems/resumeFlag'
import { migrateCompressLegacy, COMPRESSED_KEYS } from './systems/compressedStorage'
import { installGlobalCrashReporter } from './systems/crashReport'
import { contentUpdates } from './platform/contentUpdates'
import { afterFirstPaint } from './platform/firstPaint'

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

// 在挂载成功后确认试运行内容。加载失败时交由错误边界提示，避免自动刷新打断进度。
function ContentMounted() {
  React.useEffect(() => { void contentUpdates.confirm() }, [])
  return null
}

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
  const cover = resume || choice ? <div role="status" className="op-loading grid h-screen place-items-center text-god">
    {resume ? '正在恢复进度…' : '正在打开…'}
  </div> : <>
    <LaunchMenu bootstrap onChoose={choose} onReturn={menu?.hasChat ? () => choose('return') : undefined} />
    {menu && painted && <React.Suspense fallback={null}>
      <DesktopMenuTools onUpdate={() => choose('desktop-updates')} />
    </React.Suspense>}
  </>
  return <React.Suspense fallback={cover}>
    {ready ? <GameRuntime initialAction={choice} /> : cover}
    <ContentMounted />
  </React.Suspense>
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

