import { useWorldCodex } from '../store/worldCodexStore';
import WorldCodexSearch from './WorldCodexSearch';
import { useCodexJobs } from '../systems/worldCodexJobs';
import { CODEX_MODULES } from '../worldCodexModules';
import ApiRoutePicker from './ApiRoutePicker';

export default function WorldCodexManager() {
  const enabled = useWorldCodex(s => s.enabled);
  const setEnabled = useWorldCodex(s => s.setEnabled);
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
    <h3 className="font-semibold">考据接口</h3>
    <p className="text-sm text-dim">未单独选择时沿用正文接口。只有接口返回的检索记录可作为来源链接，模型生成内容仍需核对。</p>
    <ApiRoutePicker routeKey="codex" />
    <WorldCodexSearch />
    <p className="text-sm text-dim">仅百科尝试切换请求协议。若中转不支持搜索，可关闭联网或单独指定考据接口。收到来源也需要核对原文。</p>
    <h3 className="font-semibold">资料与存档</h3>
    <p className="text-sm leading-relaxed">{CODEX_MODULES.map(m=>m.title).join('、')}按作品和版本保存在本机书架。旧版资料可在书架查看和复制。速览、篇章问答、收藏、搜索、批注与本局对照单独随档保存。导出作品不会包含这些记录。</p>
  </div>;
}
