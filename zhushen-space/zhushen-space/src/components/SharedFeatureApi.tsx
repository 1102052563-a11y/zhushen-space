import { useContext } from 'react';
import { useEnhance } from '../store/enhanceStore';
import { useCraft } from '../store/craftStore';
import { useArena } from '../store/arenaStore';
import { activeApiRoute, routeIds, sharedApiReady, sharedRoutes, useSettings } from '../store/settingsStore';
import { forgeApiSource } from '../systems/forgeApi';
import { OpenApiLibrary } from './settingsNavigation';
import Icon from './SettingsIcon';
import GameGlyph from './GameGlyph';
import './SharedFeatureApi.css';

export default function SharedFeatureApi({ group, initiallyOpen }: { group: keyof typeof sharedRoutes; initiallyOpen?: boolean }) {
  const openLibrary = useContext(OpenApiLibrary);
  const apiLibrary = useSettings(s => s.apiLibrary);
  const routes = useSettings(s => s.apiRoutes);
  const setRoute = useSettings(s => s.setApiRoute);
  const textApi = useSettings(s => s.textUseSharedApi ? s.api : s.textApi);
  const enhance = useEnhance(s => group === 'forge' && !s.enhanceUseSharedApi ? s.enhanceApi : undefined);
  const craft = useCraft(s => group === 'forge' && !s.craftUseSharedApi ? s.craftApi : undefined);
  const arena = useArena(s => group === 'forge' && !s.arenaUseSharedApi ? s.arenaApi : undefined);
  const { apiRoutes, legacy } = forgeApiSource(routes, enhance, craft, arena);
  const source = { apiLibrary, apiRoutes };
  const key = sharedRoutes[group][0];
  const ids = routeIds(source, key);
  const active = activeApiRoute(source, key);
  const text = activeApiRoute(source, 'text')[0] ?? textApi;
  const current = active[0] ?? legacy ?? text;
  const following = !active.length && !legacy;
  const ready = current?.baseUrl?.trim() && current.apiKey?.trim() && current.modelId?.trim();
  const name = active[0]?.name || (following ? '跟随正文' : '旧版独立接口');
  const available = apiLibrary.filter(e => sharedApiReady(e) && !ids.includes(e.id));

  function select(value: string) {
    if (value.startsWith('id:')) {
      const id = value.slice(3);
      setRoute(key, [id, ...ids.slice(1).filter(other => other !== id)]);
      return;
    }
    // 显式跟随正文时也退出旧的独立模式，保留旧接口数据。
    if (!value && group === 'forge') {
      useEnhance.getState().setEnhanceUseSharedApi(true);
      useCraft.getState().setCraftUseSharedApi(true);
      useArena.getState().setArenaUseSharedApi(true);
    }
    setRoute(key, []);
  }

  function promote(index: number) {
    const next = [...ids];
    [next[index], next[index - 1]] = [next[index - 1], next[index]];
    setRoute(key, next);
  }

  return <details className="shared-api" data-group={group} open={initiallyOpen}>
    <summary>
      <Icon name="api" size={20} />
      <span><strong>共享接口</strong><small>{group === 'trees' ? '技能树、副职业共用' : '装备强化、合成工坊、技能强化、开箱、竞技场共用'}</small></span>
      <span className="sa-current"><b>{name}</b>{(!ready || name !== current.modelId) && <small>{ready ? current.modelId : '待配置'}</small>}</span>
      <GameGlyph name="down" size={15} />
    </summary>
    <div className="sa-editor">
      <label><span>主接口</span>
        <select value={ids.length ? 'id:' + ids[0] : legacy ? 'legacy' : ''} onChange={e => select(e.target.value)}>
          <option value="">跟随正文</option>
          {legacy && (legacy !== arena || !ids.length) && <option value="legacy">旧版独立接口 · {legacy.modelId}</option>}
          {ids.length > 0 && !apiLibrary.some(e => e.id === ids[0]) && <option disabled value={'id:' + ids[0]}>接口已删除</option>}
          {apiLibrary.map(e => <option key={e.id} value={'id:' + e.id} disabled={!sharedApiReady(e)}>
            {e.name}{e.modelId && e.name !== e.modelId ? ' · ' + e.modelId : ''}{!e.enabled ? '（已禁用）' : !sharedApiReady(e) ? '（未配置）' : ''}
          </option>)}
        </select>
      </label>
      {ids.length > active.length && <p role="status">已跳过不可用的接口，当前使用上方显示的配置。</p>}
      {ids.slice(1).map((id, i) => <div key={id} className="sa-next">
        <span>备用 {i + 1}</span>
        <span>{apiLibrary.find(e => e.id === id)?.name || '接口已删除'}</span>
        <button type="button" onClick={() => promote(i + 1)}>上移</button>
        <button type="button" onClick={() => setRoute(key, ids.filter(x => x !== id))}>移除</button>
      </div>)}
      {ids.length > 0 && available.length > 0 && <label><span>备用接口</span>
        <select value="" onChange={e => { if (e.target.value) setRoute(key, [...ids, e.target.value]); }}>
          <option value="">可选，失败时按顺序尝试</option>
          {available.map(e => <option key={e.id} value={e.id}>{e.name}{e.name !== e.modelId ? ' · ' + e.modelId : ''}</option>)}
        </select>
      </label>}
      <div className="sa-help"><span>在这里设置一次，组内同步生效。</span>
        {openLibrary && <button type="button" onClick={openLibrary}>管理接口库</button>}
      </div>
    </div>
  </details>;
}
