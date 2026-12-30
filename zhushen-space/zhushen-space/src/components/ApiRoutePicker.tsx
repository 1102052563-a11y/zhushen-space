import { routeIds, sharedApiReady, useSettings } from '../store/settingsStore';
import { teamApiReady } from '../systems/teamApi';
import { socialApiReady } from '../systems/socialApi';
import { keysOf } from '../systems/apiUrl';

/* 接口路由选择：从「综合设置 → API 接口库」勾选多条接口，按优先级（上=先调用）轮流调用、
   失败自动 fallback。留空则回退到该功能下方的「单独配置 / 共用 API」。
   routeKey 为功能键（text/world/item/player/npc/faction/territory/team/dispatch/misc/memory/nm）。 */
interface ApiRoutePickerProps {
  routeKey: string;
  className?: string;
  independentTeam?: boolean;
  fallbackHint?: string;
}

export default function ApiRoutePicker({ routeKey, className = '', independentTeam, fallbackHint }: ApiRoutePickerProps) {
  const library = useSettings((s) => s.apiLibrary);
  const routes = useSettings((s) => s.apiRoutes);
  const setApiRoute = useSettings((s) => s.setApiRoute);

  const lib = library ?? [];
  const route = routeIds({ apiRoutes: routes, apiLibrary: lib }, routeKey);
  const inRoute = route.map((id) => lib.find((e) => e.id === id)).filter(Boolean) as typeof lib;
  const available = lib.filter((e) => !route.includes(e.id));
  const team = routeKey === 'team';
  const territory = routeKey === 'territory';
  const social = routeKey === 'npcDiary' || routeKey === 'groupChat';
  const preflight = routeKey === 'dice' || routeKey === 'nm';
  const checkRoute = team || territory || preflight || social;
  const indexModel = useSettings(s => routeKey === 'nm' ? s.storyConfig?.indexModel?.trim() : undefined);
  const usable = (e: typeof lib[number]) => e.enabled && (routeKey === 'enhance' ? sharedApiReady(e) : team ? teamApiReady(e)
    : territory ? !!e.baseUrl?.trim() && keysOf(e).length > 0 && !!e.modelId?.trim()
    : social ? socialApiReady(e)
    : preflight ? !!e.baseUrl?.trim() && keysOf(e).length > 0 && !!(indexModel || e.modelId?.trim())
    : !!e.baseUrl && !!e.apiKey);
  const reason = (e: typeof lib[number]) => !e.enabled ? '已禁用'
    : !(checkRoute ? e.baseUrl?.trim() : e.baseUrl) ? '缺接口地址'
    : !(preflight || social || territory ? keysOf(e).length : team ? e.apiKey?.trim() : e.apiKey) ? '缺密钥'
    : routeKey === 'nm' ? '缺索引模型' : '缺模型 ID';
  const staleIds = route.filter((id) => !lib.some((e) => e.id === id));   // 路由里指向已删除接口的 id

  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= inRoute.length) return;
    // i/j 是「可见列表 inRoute」的下标；route 里可能夹着指向已删除接口的 stale id，
    // 直接拿 i 去 swap route 会错位 → 顺序调整看起来失效。改为按可见项的 id 定位 route 中真实位置再交换。
    const next = [...route];
    const ai = next.indexOf(inRoute[i].id);
    const bi = next.indexOf(inRoute[j].id);
    if (ai < 0 || bi < 0) return;
    [next[ai], next[bi]] = [next[bi], next[ai]];
    setApiRoute(routeKey, next);
  };
  const remove = (id: string) => setApiRoute(routeKey, route.filter((x) => x !== id));
  const add = (id: string) => { if (id) setApiRoute(routeKey, [...route, id]); };

  if (lib.length === 0 && !(checkRoute && route.length)) {
    return <div className={`text-[12px] font-mono text-dim/40 ${className}`}>{routeKey === 'advisor' && '参谋默认跟随杂项演化接口。'}接口库为空 —— 在「综合设置 → API 接口库」添加后，可在此勾选多条接口轮流调用。</div>;
  }

  return (
    <div className={`rounded-lg border border-god/25 bg-god/5 p-2.5 space-y-2 ${className}`}>
      <div className="text-[12px] font-mono text-god/70">{social ? '从接口库选择 · 多个接口按顺序尝试' : routeKey === 'nm' ? '剧情记忆路由 · 从上到下依次排序' : '⚡ 接口路由（多选·按优先级轮流调用，上面的先调用，失败自动切下一条）'}</div>

      {inRoute.length === 0 ? (
        !(checkRoute && route.length) && <div className="text-[12px] text-dim/60 font-mono">{fallbackHint ?? (routeKey === 'advisor' ? '默认跟随杂项演化接口。如需单独指定，请在下方添加。' : '未选接口 —— 当前用下方「单独配置 / 共用 API」。从下拉添加可启用多接口轮流。')}</div>
      ) : (
        <div className="space-y-1">
          {inRoute.map((ep, i) => (
            <div key={ep.id} className={`flex items-center gap-1.5 px-2 py-1 rounded border bg-void/60 ${usable(ep) ? 'border-edge' : 'border-blood/40'}`}>
              <span className="text-[11px] font-mono text-amber-300/70 w-5 shrink-0">#{i + 1}</span>
              <span className={`flex-1 min-w-0 text-[12px] text-slate-200 ${team || social ? 'break-all' : 'truncate'}`}>{ep.name} <span className="text-dim/50">· {ep.modelId || '未设模型'}</span>{!usable(ep) && <span className="text-blood/80 ml-1">（{reason(ep)}）</span>}</span>
              <button onClick={() => move(i, -1)} disabled={i === 0} className="text-dim/50 hover:text-god disabled:opacity-20 px-0.5 shrink-0">↑</button>
              <button onClick={() => move(i, 1)} disabled={i === inRoute.length - 1} className="text-dim/50 hover:text-god disabled:opacity-20 px-0.5 shrink-0">↓</button>
              <button onClick={() => remove(ep.id)} className="text-dim/40 hover:text-blood px-0.5 shrink-0">✕</button>
            </div>
          ))}
        </div>
      )}

      {/* 校验：路由里没有一条真正可用 → 解释为何仍报"未配置"，并指向去补全 */}
      {team && route.length > 0 && !inRoute.some(usable) && (
        <div className="text-[12px] text-amber-300 leading-relaxed" role="status">
          {independentTeam ? '没有可用路由，暂停请求。请在接口库启用并补全接口，或移除全部路由后单独填写。'
            : '请在接口库启用并补全接口。没有启用且已填地址和密钥的路由时，沿用正文接口。'}
        </div>
      )}
      {preflight && route.length > 0 && !inRoute.some(usable) && (
        <div className="text-[12px] text-amber-300" role="status">
          所选接口均不可用，{routeKey === 'dice' ? '行动分类直接使用本地规则。' : '剧情索引直接使用本地匹配。'}
        </div>
      )}
      {!checkRoute && inRoute.length > 0 && !inRoute.some(usable) && (
        <div className="text-[11px] text-blood/85 leading-snug">⚠ 此路由勾的接口都<b>不可用</b>（禁用 / 缺接口地址 / 缺密钥）→ 实际仍会回退、并提示「未配置接口」。请到「综合设置 → API 接口库」把它<b>启用</b>并填好 接口地址 + 密钥。</div>
      )}
      {staleIds.length > 0 && (
        <div className="text-[11px] text-amber-400/80 leading-snug">⚠ 路由里有 {staleIds.length} 条指向<b>已删除接口</b>的记录（不显示、不生效）。<button onClick={() => setApiRoute(routeKey, route.filter((id) => lib.some((e) => e.id === id)))} className="underline hover:text-amber-200">清理</button></div>
      )}

      {available.length > 0 && (
        <select aria-label="添加接口到路由" value="" onChange={(e) => { add(e.target.value); e.target.value = ''; }}
          className="w-full bg-void border border-edge rounded px-2 py-1 text-[12px] font-mono text-slate-300 outline-none focus:border-god">
          <option value="">+ 添加接口到路由…</option>
          {available.map((ep) => <option key={ep.id} value={ep.id}>{ep.name} · {ep.modelId || '未设模型'}{ep.enabled ? '' : '（已禁用）'}</option>)}
        </select>
      )}
    </div>
  );
}
