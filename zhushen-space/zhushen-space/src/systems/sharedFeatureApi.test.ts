import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activeApiRoute, resolveTreeApiChain, useSettings, type ApiEndpoint } from '../store/settingsStore';
import { useArena } from '../store/arenaStore';
import { useChest } from '../store/chestStore';
import { useCraft } from '../store/craftStore';
import { useEnhance } from '../store/enhanceStore';
import { useItems } from '../store/itemStore';
import * as chat from './apiChat';
import { arenaChain } from './arenaSettlement';
import { createChestSession } from './chestSession';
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
    useArena.setState({ arenaUseSharedApi: true, arenaApi: api('legacy-arena') });
  });

  const trees = () => resolveTreeApiChain().map(a => a.modelId);
  const forge = () => resolveForgeApiChain().map(a => a.modelId);
  const arena = () => arenaChain().map(a => a.modelId);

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
    useSettings.setState({ apiRouteProfiles: [], apiRoutes: { subproftree: ['skills'], arena: ['old', 'backup'] } });
    saveApiRouteProfile('旧方案', false);
    setApiRoute('skilltree', ['backup']);
    setApiRoute('enhance', ['forge', 'backup']);
    saveApiRouteProfile('新方案', false);
    const [old, current] = useSettings.getState().apiRouteProfiles;
    applyApiRouteProfile(old.id);
    expect(trees()).toEqual(['skills']);
    expect(forge()).toEqual(['old', 'backup']);
    expect(arena()).toEqual(forge());
    applyApiRouteProfile(current.id);
    expect(trees()).toEqual(['backup']);
    expect(forge()).toEqual(['forge', 'backup']);
    expect(arena()).toEqual(forge());
  });

  it('强化、合成与竞技场的独立旧配置可继续使用，接口库选择优先', () => {
    useArena.setState({ arenaUseSharedApi: false });
    expect(forge()).toEqual(['legacy-arena']);
    expect(arena()).toEqual(forge());
    useCraft.setState({ craftUseSharedApi: false });
    expect(forge()).toEqual(['legacy-workshop']);
    expect(arena()).toEqual(forge());
    useEnhance.setState({ enhanceUseSharedApi: false });
    expect(forge()).toEqual(['legacy-equipment']);
    expect(arena()).toEqual(forge());
    useSettings.getState().setApiRoute('craft', ['forge', 'backup']);
    expect(forge()).toEqual(['forge', 'backup']);
    expect(arena()).toEqual(forge());
    expect(trees()).toEqual(['text', 'backup']);
  });

  it('旧路由优先强化、其次工坊、最后竞技场，不拼接各自的备用列表', () => {
    const old = { enhance: ['forge'], craft: ['skills'], arena: ['old', 'backup'] };
    useSettings.setState({ apiRoutes: old });
    expect(arena()).toEqual(['forge']);
    useSettings.setState({ apiRoutes: { ...old, enhance: ['off'] } });
    expect(arena()).toEqual(['skills']);
    useSettings.setState({ apiRoutes: { ...old, enhance: ['off'], craft: ['empty'] } });
    expect(forge()).toEqual(['old', 'backup']);
    expect(arena()).toEqual(forge());
  });

  it.each(['enhance', 'craft', 'arena', 'chest'])('从 %s 清空共享路由后不再启用同组旧选择', key => {
    const other = { text: ['text', 'backup'], skilltree: ['skills'] };
    useSettings.setState({ apiRoutes: { ...other, enhance: ['forge'], craft: ['old'], arena: ['backup'] } });
    useSettings.getState().setApiRoute(key, []);
    expect(useSettings.getState().apiRoutes).toEqual({ ...other, enhance: [] });
    expect(arena()).toEqual(other.text);
    expect(forge()).toEqual(other.text);
    expect(trees()).toEqual(other.skilltree);
  });

  it('旧强化组已明确跟随正文时，竞技场的旧路由或独立接口都不能接管', () => {
    useArena.setState({ arenaUseSharedApi: false });
    useSettings.setState({ apiRoutes: { enhance: [], arena: ['old'], text: ['text', 'backup'] } });
    expect(activeApiRoute(useSettings.getState(), 'arena')).toEqual([]);
    expect(arena()).toEqual(['text', 'backup']);
    expect(forge()).toEqual(arena());
  });

  it('旧竞技场路由不能覆盖已在使用的独立强化接口', () => {
    useEnhance.setState({ enhanceUseSharedApi: false });
    useSettings.setState({ apiRoutes: { arena: ['old'] } });
    expect(arena()).toEqual(['legacy-equipment']);
    expect(forge()).toEqual(arena());
    useSettings.getState().setApiRoute('chest', ['forge']);
    expect(arena()).toEqual(['forge']);
  });

  it('从竞技场设置主备接口，开箱实际请求沿用整条链，正文和成长组不变', async () => {
    const { setApiRoute } = useSettings.getState();
    setApiRoute('skilltree', ['skills']);
    setApiRoute('arena', ['forge', 'backup']);
    expect(arena()).toEqual(['forge', 'backup']);
    expect(manufacturingChain('craft')).toEqual(arenaChain());
    expect(resolveForgeApiChain()).toEqual(arenaChain());
    expect(trees()).toEqual(['skills']);
    expect(useSettings.getState().apiRoutes.text).toEqual(['text', 'backup']);

    const items = useItems.getState().items;
    const chest = useChest.getState();
    const call = vi.spyOn(chat, 'apiChatFallback');
    try {
      useItems.setState({ items: [{ id: 'box', name: '白色宝箱', category: '特殊物品', gradeDesc: '白色',
        quantity: 1, equipped: false, effect: '', tags: [], addedAt: 1 }] });
      chest.setSelectQty('box', 1, 1);
      expect(chest.startBatch(useItems.getState().items).ok).toBe(true);
      const { slots } = useChest.getState().session.jobs[0].plan;
      call.mockResolvedValue({ api: arenaChain()[0], content: JSON.stringify(slots.map((_, i) =>
        ({ slot: i + 1, name: '晶石' + i, category: '材料' }))) });
      await createChestSession().runChestOpenPhase();
      expect(call).toHaveBeenCalledTimes(1);
      expect(call.mock.calls[0][0]).toEqual(arenaChain());
      expect(useChest.getState().session.jobs[0].status).toBe('done');
    } finally {
      call.mockRestore();
      chest.endSession();
      useItems.setState({ items });
    }
  });
});
