import { useWorldCodex } from '../store/worldCodexStore';
import { modes, useCodexLibrary, type ReadingMode } from '../store/codexLibraryStore';
import { useCodexJobs } from '../systems/worldCodexJobs';
import { CODEX_MODULES } from '../worldCodexModules';
import ApiRoutePicker from './ApiRoutePicker';

export default function WorldCodexManager() {
  const enabled = useWorldCodex(s => s.enabled);
  const setEnabled = useWorldCodex(s => s.setEnabled);
  const { mode, web, prefs } = useCodexLibrary();
  return <div className="max-w-2xl mx-auto space-y-5">
    <h2 className="text-lg font-bold">世界百科</h2>
    <p className="text-sm leading-relaxed">打开百科即可查阅现有资料和本局记录。只有主动考据才会调用模型。查阅不会生成角色、发放物品或改变剧情。</p>
    <label className="flex items-center gap-3 px-4 py-3 rounded-xl border border-edge bg-panel">
      <input type="checkbox" checked={enabled} onChange={e => {
        if (!e.target.checked) useCodexJobs.getState().cancel();
        setEnabled(e.target.checked);
      }}/>
      <span>启用世界百科</span>
    </label>
    <label className="flex items-center gap-3 flex-wrap">默认剧透范围
      <select className="border border-edge bg-panel p-2 rounded-lg" value={mode}
        onChange={e => prefs({ mode: e.target.value as ReadingMode })}>
        {Object.entries(modes).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
    </label>
    <p className="text-sm text-dim leading-relaxed">完整先知包含结局。当前篇章按已确认的路线或阅读进度显示。轻度剧透隐藏未来剧情和未分期的资料。自由展开可逐条查看。无法确认时点的条目默认收起。</p>
    <h3 className="font-semibold">考据接口</h3>
    <p className="text-sm text-dim">未单独选择时沿用正文接口。只有接口返回的检索记录可作为来源链接，模型生成内容仍需核对。</p>
    <ApiRoutePicker routeKey="codex" />
    <label className="flex gap-2 items-start">
      <input type="checkbox" className="mt-1" checked={web} onChange={e=>prefs({ web:e.target.checked })}/>
      <span>在 Gemini 原生协议下请求 Google 搜索。需要接口支持，可能产生额外费用。</span>
    </label>
    <h3 className="font-semibold">资料与存档</h3>
    <p className="text-sm leading-relaxed">{CODEX_MODULES.map(m=>m.title).join('、')}按作品和版本保存在本机书架。旧版资料可在书架查看和复制。速览、篇章问答、收藏、搜索、批注与本局对照单独随档保存。导出作品不会包含这些记录。</p>
  </div>;
}
