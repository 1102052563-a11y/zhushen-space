import { describe, it, expect } from 'vitest';
import { rollbackEvoDomains } from './saveManager';
import { compressWithMark } from './compressedStorage';
import { useNpc } from '../store/npcStore';
import { useItems } from '../store/itemStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useVariables } from '../store/variableStore';
import { VARIABLE_MODE_KEY, isMvuMode, useVariableMode } from '../store/variableMode';
import { captureEvoSnapshot } from '../store/snapshotStore';

const persisted = (state: any) => JSON.stringify({ state, version: 0 });

describe('rollbackEvoDomains 回滚演化变量域（数据库引入②）', () => {
  it('背包与赎回、世界货架同步回退，保留当前世界记录，旧档没有凭据时清空', () => {
    const w = useWorldRecord.getState(), b = useItems.getState();
    try {
      const shelf = { id: 'world-a', slots: [{ id: 'reward', redeemed: false }] };
      const claim = { id: 'buyback-a', price: 45 };
      const personalVault = [{ id:'I_B1_05', name:'铁锭', quantity:1, category:'材料' }];
      rollbackEvoDomains({ turn: 3, stores: {
        'drpg-items': persisted({ items: [], personalVault, shopBuybacks: [claim], shopOrders: ['order-a'] }),
        'drpg-worldrecord': compressWithMark(persisted({ activeId: 'wrong', exchanges: [shelf] })),
      } });
      expect(useWorldRecord.getState()).toMatchObject({ activeId: w.activeId, exchanges: [shelf] });
      expect(useItems.getState()).toMatchObject({ personalVault, shopBuybacks: [claim], shopOrders: ['order-a'] });
      rollbackEvoDomains({ turn: 2, stores: { 'drpg-items': persisted({ items: [] }) } });
      expect(useWorldRecord.getState().exchanges).toEqual([]);
      expect(useItems.getState()).toMatchObject({ personalVault: [], shopOrders: [], shopBuybacks: [] });
    } finally {
      useWorldRecord.setState(w);
      useItems.setState(b);
    }
  });
  it('尚未落盘的初始变量也可回滚首次改动', () => {
    localStorage.removeItem('drpg-variables');
    const before = useVariables.getState().variables;
    const snapshot = captureEvoSnapshot(0)!;
    useVariables.getState().upsertDefinition({ key: '新建变量', label: '新建变量', type: 'number', value: 1, showInStatusBar: false });
    expect(rollbackEvoDomains(snapshot)).toContain('drpg-variables');
    expect(useVariables.getState().variables).toEqual(before);
  });
  it('快照恢复自定义变量，保留当前变量模式', () => {
    const initial = useVariables.getState().variables;
    try {
      useVariables.getState().upsertDefinition({ key: '信任', label: '信任', type: 'number', value: 7, showInStatusBar: false });
      useVariableMode.getState().setMode('standard');
      const snapshot = captureEvoSnapshot(1)!;
      expect(snapshot.stores[VARIABLE_MODE_KEY]).toBeTruthy();
      useVariables.getState().setVariable('信任', 20);
      useVariableMode.getState().setMode('mvu');
      const restored = rollbackEvoDomains(snapshot);
      expect(restored).toContain('drpg-variables');
      expect(restored).not.toContain(VARIABLE_MODE_KEY);
      expect(useVariables.getState().variables.find(v => v.key === '信任')?.value).toBe(7);
      expect(isMvuMode()).toBe(true);
    } finally {
      useVariables.setState({ variables: initial });
      useVariableMode.getState().setMode('standard');
    }
  });
  it('可以恢复压缩的演化快照', () => {
    const raw = compressWithMark(persisted({ npcs: { C8: { name: '测试角色' } } }));
    expect(rollbackEvoDomains({ turn: 8, stores: { 'drpg-npc': raw } })).toContain('drpg-npc');
    expect(useNpc.getState().npcs.C8.name).toBe('测试角色');
  });
  it('★把 npc / items 还原到快照、跳过非回滚域', () => {
    // 现状：被"演化"改坏
    useNpc.setState({ npcs: { C1: { id: 'C1', name: '改坏的名字', realm: '一阶', items: [] } } } as any);
    useItems.setState({ items: [{ id: 'I9', name: '多出来的脏物', category: '武器', quantity: 1 }] } as any);
    // 快照：演化前的好状态
    const snap = {
      turn: 5, ts: Date.now(),
      stores: {
        'drpg-npc': persisted({ npcs: { C1: { id: 'C1', name: '芙莉莲', realm: '四阶', items: [] } } }),
        'drpg-items': persisted({ items: [{ id: 'I0', name: '原本的剑', category: '武器', quantity: 1 }] }),
        'drpg-settings': persisted({ foo: 'bar' }),   // 非回滚域，应被忽略
      },
    };
    const restored = rollbackEvoDomains(snap);
    expect(restored).toContain('drpg-npc');
    expect(restored).toContain('drpg-items');
    expect(restored).not.toContain('drpg-settings');           // 配置不回滚
    expect(useNpc.getState().npcs.C1.name).toBe('芙莉莲');        // NPC 还原
    expect(useItems.getState().items.length).toBe(1);
    expect(useItems.getState().items[0].name).toBe('原本的剑');   // 背包还原
  });

  it('快照里缺某域 / 坏 JSON → 跳过不报错', () => {
    const snap = { turn: 3, ts: Date.now(), stores: { 'drpg-npc': '{坏的', 'drpg-items': persisted({ items: [] }) } };
    const restored = rollbackEvoDomains(snap);
    expect(restored).toContain('drpg-items');     // 好的还原
    expect(restored).not.toContain('drpg-npc');   // 坏的跳过
  });
});
