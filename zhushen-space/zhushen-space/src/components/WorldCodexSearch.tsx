import { useCodexLibrary } from '../store/codexLibraryStore';
import { resolveFeatureApiChain, useSettings } from '../store/settingsStore';
import { searchKind, withCodexSearch } from '../systems/codexSearch';

export default function WorldCodexSearch({ compact=false }:{ compact?:boolean }) {
  const web = useCodexLibrary(s=>s.web);
  const prefs = useCodexLibrary(s=>s.prefs);
  const route = useSettings(s=>{
    const raw = resolveFeatureApiChain('codex', true, s.textApi, s).find(a=>a?.baseUrl && a.apiKey && searchKind(a));
    if (!raw) return '';
    const api = withCodexSearch(raw);
    return searchKind(api)==='google' ? 'Google 搜索' + (raw !== api ? '（同站 Gemini 原生接口）' : '') : 'OpenAI 兼容搜索';
  });
  return <div className="wc-search-option">
    <label className="wc-check flex items-center gap-2 cursor-pointer">
      <input type="checkbox" aria-label="联网搜索" checked={web} onChange={e=>prefs({web:e.target.checked})}/>
      <span>联网搜索</span>
      {compact && <small>{web ? route || '请检查接口' : '可能额外计费'}</small>}
    </label>
    {!compact && <p className="wc-hint text-sm text-dim leading-relaxed">
      {route ? '首选' + route + '。' : '请先配置支持联网的 Gemini 或 OpenAI 兼容接口。'}
      开启后，主动考据时才会请求检索，搜索词可能交给搜索服务，可能额外计费。已有资料不会自动重查，需重新考据对应栏目。
    </p>}
  </div>;
}
