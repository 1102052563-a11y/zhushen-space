import { beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TurnChangesView } from '../components/TurnChangesPanel';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc, type MiscTask } from '../store/miscStore';
import { defaultNpcRecord, useNpc } from '../store/npcStore';
import { useVariables, type GameVariable } from '../store/variableStore';
import { CHANGE_DETAIL_CAP, TURN_CHANGE_CAP, useTurnChanges } from '../store/turnChangesStore';
import { captureTurnValues, clearTurnChanges, correctTurnChange, recordTurnChanges, recordTurnNotice } from './turnChanges';

const meta = { turn: 7, eventId: 'turn-7/a', source: 'narrative' };
const records = () => useTurnChanges.getState().records;
const latest = () => records()[0];
const setPlayer = (hp: number, mp = 40) => useGame.setState(s => ({ player: { ...s.player, hp, mp } }));
const variable: GameVariable = { key: '信任度', label: '信任度', type: 'number', value: 20, showInStatusBar: false, min: 1, max: 100 };
const item: InventoryItem = { id: 'I_21', addedAt: 1, quantity: 2, name: '绷带', effect: '', category: '消耗品', equipped: false, tags: [], gradeDesc: '白色' };
const setVar = (v: number) => useVariables.getState().setVariable(variable.key, v);
function track(run: () => void, source = 'narrative') {
  const start = captureTurnValues();
  run();
  recordTurnChanges(start, { ...meta, source });
  return latest();
}

beforeEach(() => {
  clearTurnChanges();
  useGame.setState(s => ({ player: { ...s.player, hp: 90, mp: 40, maxHp: 100, maxMp: 50 } }));
  useMisc.setState({ turnCount: 7, tasks: [], archivedTasks: [] });
  useNpc.setState({ npcs: {} });
  useItems.setState(s => ({ currency: { ...s.currency, 乐园币: 50 }, items: [item] }));
  useVariables.setState({ variables: [variable] });
});

describe('回合变更记录', () => {
  it('MVU 在变量变化中保留记录和字段趋势，常规演化仍用原面板', () => {
    const render = (mvuMode: boolean) => renderToStaticMarkup(createElement(TurnChangesView, {
      records: records(), mvuMode, onClose() {},
    }));
    const standard = render(false);
    expect(standard).toContain('回合变更记录');
    expect(standard).not.toContain('字段趋势');
    const mvu = render(true);
    expect(mvu).toContain('变量变化视图');
    expect(mvu).toContain('aria-pressed="true">变更记录');
    expect(mvu).toContain('aria-pressed="false">字段趋势');
    expect(mvu).toContain('本次游戏尚无记录');
    expect(mvu).toContain('趋势角色');
    expect(mvu).toContain('趋势字段');
    expect(mvu).not.toMatch(/变量回滚|改动账本/);
  });

  it('跳过空调用，保留拒绝、重复和同一事件的操作理由', () => {
    track(() => {});
    expect(records()).toHaveLength(0);
    recordTurnChanges(captureTurnValues(), { ...meta, status: 'rejected', reason: '未定义' });
    recordTurnNotice({ ...meta, status: 'skipped', reason: '重复事件' });
    expect(records().map(r => r.reason)).toEqual(['重复事件', '未定义']);
    expect(records().every(r => !r.changes.length && r.eventId === meta.eventId)).toBe(true);
  });

  it('同一主角血蓝可分别修改，数值必须有效，后续的写入不能被旧记录覆盖', () => {
    const rec = track(() => setPlayer(81, 31));
    expect(rec.changes.map(c => [c.before, c.after])).toEqual([[90, 81], [40, 31]]);
    for (const n of [-1, 101, 5.2, '99', NaN, Infinity]) expect(correctTurnChange(rec.id, 0, n).ok).toBe(false);
    expect(correctTurnChange(rec.id, 0, 95).ok).toBe(true);
    expect(latest()).toMatchObject({ source: 'manual', status: 'corrected', eventId: meta.eventId });
    expect(correctTurnChange(rec.id, 1).ok).toBe(true);
    expect(correctTurnChange(rec.id, 0).ok).toBe(false);
    expect(useGame.getState().player).toMatchObject({ hp: 95, mp: 40 });
  });

  it('数值改走后又变回，或者上限变过，也不能撤销', () => {
    const rec = track(() => setPlayer(60));
    setPlayer(51);
    setPlayer(60);
    expect(correctTurnChange(rec.id, 0).ok).toBe(false);
    const next = track(() => setPlayer(55));
    useGame.getState().setPlayerField('maxHp', 95);
    expect(correctTurnChange(next.id, 0).ok).toBe(false);
  });

  it('货币用余额差调整，撤销一笔不会撤销另一笔', () => {
    const add = (n: number) => useItems.getState().adjustCurrency('乐园币', n);
    const first = track(() => add(30));
    const second = track(() => add(-20));
    expect(correctTurnChange(first.id, 0).ok).toBe(false);
    expect(correctTurnChange(second.id, 0).ok).toBe(true);
    expect(useItems.getState().currency.乐园币).toBe(80);
    expect(correctTurnChange(first.id, 0).ok).toBe(false);
  });

  it('只改现存物品的正整数数量，禁止替换、删除、装备和跨对象交易', () => {
    const qty = (n: number) => useItems.getState().updateItem(item.id, { quantity: n });
    const first = track(() => qty(5));
    expect(correctTurnChange(first.id, 0, 0).ok).toBe(false);
    expect(correctTurnChange(first.id, 0).ok).toBe(true);
    expect(useItems.getState().items[0].quantity).toBe(2);
    const stale = track(() => qty(8));
    useItems.setState({ items: [{ ...item, quantity: 8, addedAt: 9 }] });
    expect(correctTurnChange(stale.id, 0).ok).toBe(false);
    const trade = track(() => { qty(3); useItems.getState().adjustCurrency('乐园币', 10); });
    expect(trade.changes.every(c => !c.target)).toBe(true);
    expect(track(() => qty(4), 'trade').changes[0].target).toBeUndefined();
    expect(track(() => useItems.getState().updateItem(item.id, { equipped: true })).changes[0].target).toBeUndefined();
    expect(track(() => useItems.setState({ items: [] })).changes[0].target).toBeUndefined();
  });

  it('自定义变量校验类型、区间和条目身份，删除后同名重建无法覆盖', () => {
    const a = track(() => setVar(42));
    for (const n of [0, 101, false, '33']) expect(correctTurnChange(a.id, 0, n).ok).toBe(false);
    expect(correctTurnChange(a.id, 0, 17.5).ok).toBe(true);
    const b = track(() => setVar(30));
    useVariables.getState().removeVariable('信任度');
    useVariables.getState().upsertDefinition({ ...variable, value: 30 });
    expect(correctTurnChange(b.id, 0).ok).toBe(false);
  });

  it('旧对象被移出又放回，不能靠复用 id 和引用通过校验', () => {
    const event = track(() => setVar(29));
    const old = useVariables.getState().variables;
    useVariables.setState({ variables: [] });
    useVariables.setState({ variables: old });
    expect(correctTurnChange(event.id, 0).ok).toBe(false);
  });

  it('展示事件、来源与修正入口，只对当前回合提供原阶段重算', () => {
    track(() => setVar(50), 'player-phase');
    const render = (currentTurn: number, busy = false) => renderToStaticMarkup(createElement(TurnChangesView, {
      records: records(), currentTurn, busy, onClose: () => {}, onRecalculate: () => {},
    }));
    const html = render(7);
    for (const value of ['主角演化', meta.eventId, '信任度', '修正', '撤销', '重算本回合主角阶段']) expect(html).toContain(value);
    expect(render(8)).not.toContain('重算本回合主角阶段');
    expect(render(7, true)).toContain('结束后可修正或重算');
  });

  it('不留存隐式推理、密钥、自定义敏感字符串或完整游戏快照', () => {
    useVariables.setState({ variables: [{ ...variable, key: 'apiKey', type: 'string', value: 'private' }] });
    const start = captureTurnValues();
    useVariables.getState().setVariable('apiKey', 'new-secret');
    recordTurnChanges(start, { ...meta, reason: '<think>不对外</think>', evidence: 'Bearer private' });
    expect(JSON.stringify(records())).not.toMatch(/private|new-secret|不对外|apiKey|Bearer|绷带/);
    expect(latest().changes[0].target).toBeUndefined();
  });

  it('人物状态、好感、任务进度仅作展示', () => {
    const npc = defaultNpcRecord('C1');
    const task: MiscTask = { id: 'Q1', name: '护送', status: '进行中', startTime: '', endTime: '', penalty: '', reward: '', addedAt: 0, desc: '' };
    useNpc.setState({ npcs: { C1: npc } });
    useMisc.setState({ tasks: [task] });
    const rec = track(() => {
      useNpc.setState({ npcs: { C1: { ...npc, favor: 10, status: '受伤' } } });
      useMisc.setState({ tasks: [{ ...task, progress: '已到达' }] });
    });
    expect(rec.changes.map(x => x.after)).toEqual([10, '受伤', '已到达']);
    expect(rec.changes.every(c => !c.target)).toBe(true);
  });

  it('列表有界，清空后已在途的快照、淘汰记录和旧事件均不能写回', () => {
    const old = track(() => setVar(44));
    for (let i = 0; i < TURN_CHANGE_CAP; i++) recordTurnNotice({ ...meta, eventId: String(i) });
    expect(records()).toHaveLength(TURN_CHANGE_CAP);
    expect(correctTurnChange(old.id, 0).ok).toBe(false);
    const huge = track(() => useVariables.setState({ variables: Array.from({ length: 200 }, (_, i) => ({ ...variable, key: 'K' + i })) }));
    expect(huge.changes).toHaveLength(CHANGE_DETAIL_CAP);
    expect(huge.omitted).toBeGreaterThan(0);
    const start = captureTurnValues();
    clearTurnChanges();
    setPlayer(55);
    recordTurnChanges(start, meta);
    expect(records()).toHaveLength(0);
  });
});
