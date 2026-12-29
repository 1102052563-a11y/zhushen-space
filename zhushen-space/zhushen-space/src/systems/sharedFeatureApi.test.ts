import { beforeEach, describe, expect, it } from 'vitest';
import { activeApiRoute, resolveTreeApiChain, useSettings, type ApiEndpoint } from '../store/settingsStore';
import { useCraft } from '../store/craftStore';
import { useEnhance } from '../store/enhanceStore';
import { resolveForgeApiChain } from './forgeApi';
import { manufacturingChain } from './manufacturingCommon';

function api(id: string, patch?: Partial<ApiEndpoint>): ApiEndpoint {
  return { ...useSettings.getInitialState().api, id, name: id, enabled: true,
    baseUrl: 'https://example.test/v1', modelId: id, apiKey: 'local-test', ...patch };
}

describe('两组共享接口', () => {
  beforeEach(() => {
    useSettings.setState({
      apiLibrary: [api('text'), api('backup'), api('skills'), api('forge'), api('old'),
        api('off', { enabled: false }), api('empty', { modelId: ' ' }), api('nokey', { apiKey: ' , ' })],
      apiRoutes: { text: ['text', 'backup'] }, api: api('common'), textApi: api('own'), textUseSharedApi: false,
    });
    useEnhance.setState({ enhanceUseSharedApi: true, enhanceApi: api('legacy-equipment') });
    useCraft.setState({ craftUseSharedApi: true, craftApi: api('legacy-workshop') });
  });

  const trees = () => resolveTreeApiChain().map(a => a.modelId);
  const forge = () => resolveForgeApiChain().map(a => a.modelId);

  it('初始跟随正文的完整顺序，未选正文路由时跟随实际正文配置', () => {
    expect(trees()).toEqual(['text', 'backup']);
    expect(forge()).toEqual(trees());
    useSettings.getState().setApiRoute('text', []);
    expect(trees()).toEqual(['own']);
    expect(forge()).toEqual(['own']);
    useSettings.setState({ textUseSharedApi: true });
    expect(trees()).toEqual(['common']);
    expect(forge()).toEqual(['common']);
  });

  it('沿用旧的副职业和工坊路由，改动一组不影响另一组或正文', () => {
    useSettings.setState({ apiRoutes: { text: ['text'], subproftree: ['skills'], craft: ['forge', 'backup'] } });
    expect(trees()).toEqual(['skills']);
    expect(forge()).toEqual(['forge', 'backup']);
    expect(manufacturingChain('craft')).toEqual(manufacturingChain('enhance'));
    expect(manufacturingChain('enhance')).toEqual(resolveForgeApiChain());
    const set = useSettings.getState().setApiRoute;
    set('subproftree', ['old', 'backup']);
    set('enhance', ['forge']);
    expect(useSettings.getState().apiRoutes).toEqual({ text: ['text'], skilltree: ['old', 'backup'], enhance: ['forge'] });
    expect(activeApiRoute(useSettings.getState(), 'craft').map(a => a.id)).toEqual(['forge']);
    expect(activeApiRoute(useSettings.getState(), 'subproftree').map(a => a.id)).toEqual(trees());
    set('skilltree', []);
    expect(trees()).toEqual(['text']);
    expect(forge()).toEqual(['forge']);
    set('craft', []);
    expect(forge()).toEqual(['text']);
  });

  it('导入两套旧路由时优先技能树和装备强化，整条不可用才取同组另一条', () => {
    const old = { skilltree: ['off', 'empty', 'skills'], subproftree: ['old'], enhance: ['forge'], craft: ['old'] };
    useSettings.setState({ apiRoutes: old });
    expect(trees()).toEqual(['skills']);
    expect(forge()).toEqual(['forge']);
    useSettings.setState({ apiRoutes: { ...old, skilltree: ['empty', 'deleted'], enhance: ['off', 'nokey'] } });
    expect(trees()).toEqual(['old']);
    expect(forge()).toEqual(['old']);
    useSettings.getState().setApiRoute('craft', []);
    expect(forge()).toEqual(['own']);
  });

  it('切换旧方案和新方案时，按组恢复各自的选择及备用顺序', () => {
    const { saveApiRouteProfile, applyApiRouteProfile, setApiRoute } = useSettings.getState();
    useSettings.setState({ apiRouteProfiles: [], apiRoutes: { subproftree: ['skills'], craft: ['old'] } });
    saveApiRouteProfile('旧方案', false);
    setApiRoute('skilltree', ['backup']);
    setApiRoute('enhance', ['forge', 'backup']);
    saveApiRouteProfile('新方案', false);
    const [old, current] = useSettings.getState().apiRouteProfiles;
    applyApiRouteProfile(old.id);
    expect(trees()).toEqual(['skills']);
    expect(forge()).toEqual(['old']);
    applyApiRouteProfile(current.id);
    expect(trees()).toEqual(['backup']);
    expect(forge()).toEqual(['forge', 'backup']);
  });

  it('强化与合成的独立旧配置可继续使用，接口库选择优先', () => {
    useCraft.setState({ craftUseSharedApi: false });
    expect(forge()).toEqual(['legacy-workshop']);
    useEnhance.setState({ enhanceUseSharedApi: false });
    expect(forge()).toEqual(['legacy-equipment']);
    useSettings.getState().setApiRoute('craft', ['forge', 'backup']);
    expect(forge()).toEqual(['forge', 'backup']);
    expect(trees()).toEqual(['text', 'backup']);
  });
});
