import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useTurnChanges } from '../store/turnChangesStore';
import { useLedger } from './ledger/ledgerStore';
import { settleNpcEntry, settleNpcKits, settleNpcRefresh, settleNpcReply } from './npcSettlement';
import { panelGuard } from './panelGuard';
import { StateTransactionError } from './stateTransaction';
import { clearTurnChanges } from './turnChanges';
import { drainArbitration, logArbitration } from './npcGrowthGuard';
import { reconcileNewNpcNames } from './npcNameGuard';
import { runAliasGuard } from './aliasGuard';

vi.mock('./aliasGuard', async (original) => ({
  ...await original<typeof import('./aliasGuard')>(), runAliasGuard: vi.fn(),
}));

const live = () => useNpc.getState().npcs;
const records = () => useTurnChanges.getState().records;
const opts = {
  turn: 8, growth: { narrative: '山间赶路。' },
  reply: '<upstore>add("C1",{"4":"疲倦"}) addSkill("C1",{"name":"采药"}) de("C2") addSkill("C2",{"name":"点火"})</upstore>'
    + '<自述 id="C1">我在山里长大。</自述><小传 id="C2">不应写入。</小传>',
  shortCommands: () => 0,
};
const fail = () => { throw new Error('写入异常'); };

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {
    C1: { ...defaultNpcRecord('C1'), name: '小青', onScene: true, status: '正常' },
    C2: { ...defaultNpcRecord('C2'), name: '小白', onScene: true },
  } });
  useLedger.getState().clear();
  drainArbitration();
});
afterEach(() => {
  clearTurnChanges();
  vi.clearAllMocks();
});

function failAfterWrite(subscribe: (listener: () => void) => () => void, run: () => unknown) {
  const stop = subscribe(() => { stop(); fail(); });
  try { expect(run).toThrow(StateTransactionError); }
  finally { stop(); }
}

describe('NPC 和宠物演化事务', () => {
  it('登场骨架、离场、经历和正文属性同步撤销，重试正常，重名仅建一份', () => {
    const reply = {
      entries: [
        { id: 'C3', type: 'new', name: '小红', stateCommands: 'npc.C3 = {n:"小红",r:"一阶"}' },
        { id: 'C4', type: 'new', name: '小红' },
        { id: 'C5', type: 'new', name: 'C5' },
      ],
      exits: [{ id: 'C1' }], deedsUpdates: { C1: '去采药' },
    };
    const initial = live();
    expect(() => settleNpcEntry(reply, 8, opts.growth, fail)).toThrow(StateTransactionError);
    expect(live()).toBe(initial);
    expect(records()).toHaveLength(0);
    expect([...settleNpcEntry(reply, 8, opts.growth, () => {})]).toEqual(['C3']);
    expect(live().C1.onScene).toBe(false);
    expect(live().C1.deedLog).toHaveLength(1);
    expect(live().C3.name).toBe('小红');
    expect(live().C4).toBeUndefined();
    expect(live().C5).toBeUndefined();
    expect(records()[0].eventId).toBe('npc-entry:8');
  });

  it('聚焦队列单个目标的档案、技能、自述、更新标记与日志同成同败', () => {
    const initial = live();
    const write = () => settleNpcReply({ ...opts, kind: 'focus', id: 'C1' });
    for (const subscribe of [useNpc.subscribe, useCharacters.subscribe, useLedger.subscribe, useTurnChanges.subscribe]) {
      failAfterWrite(subscribe, write);
      expect(live()).toBe(initial);
      expect(useCharacters.getState().characters.C1).toBeUndefined();
      expect(useLedger.getState().events).toHaveLength(0);
      expect(records()).toHaveLength(0);
    }
    expect(write().total).toBe(2);
    expect(live().C1).toMatchObject({ selfNarration: '我在山里长大。', lastEvolvedTurn: 8 });
    expect(live().C2.onScene).toBe(true);
    expect(live().C2.lifeStory).toBeFalsy();
    expect(useCharacters.getState().characters.C1.skills).toHaveLength(1);
    expect(useCharacters.getState().characters.C2).toBeUndefined();
    expect(records()[0].eventId).toBe('npc:8:C1');
  });

  it.each(['all', 'pet'] as const)('%s 合并回复核对失败时撤销此前所有写入及仲裁日志', kind => {
    const initial = live();
    const inScope = (id: string) => kind === 'all' || id === 'C1';
    const shortCommands = (_: string, scope: (id: string) => boolean) => {
      for (const id of Object.keys(live())) if (scope(id)) useNpc.getState().upsertNpc(id, { favor: 12 });
      logArbitration('小青', '数值超出上限');
      return 1;
    };
    const run = (refresh: () => void) => settleNpcReply({ ...opts, kind, shortCommands, inScope, refresh });
    expect(() => run(fail)).toThrow(StateTransactionError);
    expect(live()).toBe(initial);
    expect(useCharacters.getState().characters).toEqual({});
    expect(useLedger.getState().events).toHaveLength(0);
    expect(records()).toHaveLength(0);
    expect(drainArbitration()).toEqual([]);
    run(() => {});
    expect(live().C1.favor).toBe(12);
    expect(live().C2.onScene).toBe(kind === 'pet');
    expect(live().C2.favor === 12).toBe(kind === 'all');
    expect(drainArbitration()).toHaveLength(1);
    expect(records()[0].source).toBe(kind === 'pet' ? 'pet-phase' : 'npc-phase');
  });

  it('无效离场、删除不存在的技能与重复指令仅被拒绝，保留有效写入', () => {
    const reply = '<upstore>de("C9") deSkill("C1","不存在") add("C1",{"4":"疲倦"}) add("C1",{"4":"疲倦"})</upstore>';
    settleNpcReply({ ...opts, reply, kind: 'all', inScope: () => true, refresh: () => {} });
    expect(live().C1.status).toBe('疲倦');
    expect(useLedger.getState().events.map(x => x.outcome).sort()).toEqual(['applied', 'dup', 'fail', 'fail']);
  });

  it('NPC 演化仅跳过该角色已结算的技能，保留另一人的同名学习和其他档案变化', () => {
    const panel = panelGuard([{ id: 'P1-1', source: '技能升级', items: [], coins: [],
      facts: [{ text: '小青已提升采药', target: { kind: '技能', owner: 'C1', name: '采药' } }] }]);
    const result = settleNpcReply({ ...opts, kind: 'all', panel, inScope: () => true, refresh: () => {},
      reply: opts.reply.replace('de("C2") ', '').replace('点火', '采药') });
    expect(result.skills).toBe(1);
    expect(live().C1.status).toBe('疲倦');
    expect(useCharacters.getState().characters.C1?.skills ?? []).toHaveLength(0);
    expect(useCharacters.getState().characters.C2.skills[0].name).toBe('采药');
  });

  it('后续核对失败不会回退已完成的独立目标', () => {
    settleNpcReply({ ...opts, kind: 'focus', id: 'C1' });
    const committed = live();
    expect(() => settleNpcRefresh(8, 'focus', () => {
      useNpc.getState().removeNpc('C1');
      fail();
    })).toThrow(StateTransactionError);
    expect(live()).toBe(committed);
    expect(records()).toHaveLength(1);
  });

  it('NPC 初始装备优先使用档名，缺失时使用数值档或评分', () => {
    const eligible = new Map([['C1', '小青']]);
    const equip = [
      { name:'甲', numeric:{ grade:11 } }, { name:'乙', score:'950' },
      { name:'丙', gradeDesc:'白色', score:'950' }, { name:'丁', grade:'15' },
    ];
    expect(settleNpcKits([{ npcId:'C1', equip }], eligible, 8, false)).toBe(4);
    const items = live().C1.items ?? [];
    expect(Object.fromEntries(items.map(it=>[it.name,it.gradeDesc]))).toEqual({ 甲:'圣灵级',乙:'史诗级',丙:'白色',丁:'创世' });
    expect(items.find(it=>it.name==='甲')?.numeric?.grade).toBe(11);
  });

  it('初始装备交付中断不占用补发标记，跳过同编号换人与无效批次', () => {
    const eligible = new Map([['C1', '小青'], ['C2', '旧名字']]);
    const kits = [{ npcId: 'C1', storage: [{ name: '水壶' }] }, { npcId: 'C2', storage: [{ name: '干粮' }] }];
    const run = () => settleNpcKits(kits, eligible, 8, false);
    const initial = live();
    failAfterWrite(useNpc.subscribe, run);
    expect(live()).toBe(initial);
    expect(settleNpcKits([{ npcId: 'C1', storage: [{}] }], eligible, 8, false)).toBe(0);
    expect(live().C1.kitDone).toBeFalsy();
    expect(run()).toBe(1);
    expect(run()).toBe(0);
    expect(live().C1.kitDone).toBe(true);
    expect(live().C2.kitDone).toBeFalsy();
  });

  it('别名裁决等待期间不改动档案，过期直接丢弃，归并失败恢复原名', async () => {
    const initial = live();
    let valid = true;
    const run = () => reconcileNewNpcNames([], new Set(['C1']), ['小青'], '', () => valid, 8);
    vi.mocked(runAliasGuard).mockImplementationOnce(async spec => {
      spec.onAlias(live().C2, '小青');
      expect(live()).toBe(initial);
      valid = false;
      return 1;
    });
    expect(await run()).toBe(0);
    expect(live()).toBe(initial);
    valid = true;
    vi.mocked(runAliasGuard).mockImplementationOnce(async spec => { spec.onAlias(live().C2, '小青'); return 1; });
    const stop = useNpc.subscribe(() => { stop(); fail(); });
    try { await expect(run()).rejects.toBeInstanceOf(StateTransactionError); }
    finally { stop(); }
    expect(live()).toBe(initial);
  });
});
