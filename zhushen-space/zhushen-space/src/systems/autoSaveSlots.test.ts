import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { beginRestore, cancelRestore, finishRestore } from './webChatStorage';
import type { ChatMessage } from './chatMessage';
import { loadForDisplay, suspendChatUntilReload, type StoredMsg } from './chatDb';
import { debouncedLocalStorage, decompressMaybe, flushPersistWrites, persistWritesSuspended, resumePersistWrites } from './compressedStorage';
import { gameStorage } from '../platform/gameStorage';
import { ADVISOR_KEY, useAdvisor } from '../store/advisorStore';
import { VARIABLE_MODE_KEY, isMvuMode, useNextGameVariableMode, useVariableMode } from '../store/variableMode';
import { TurnManager } from './turnManager';
import { captureBackground } from './backgroundTasks';
import { TURN_POINT_KEY, type TurnRollback } from './turnRecovery';
import { bindBackgroundSave, bumpAutoSave } from './saveManager';
import { bindPanelAutoSave } from './panelAutoSave';
import {
  autoSaveSlot, AUTOSAVE_ID, AUTOSNAP_KEEP, AUTOSNAP_PREFIX, loadSlot, saveSlot, saveTurnPoint, UNDO_ID, undoPointHasChat, type SaveSlot,
} from './saveManager';

const db = vi.hoisted(() => ({
  slots: new Map<string, SaveSlot>(),
  fail: '',
}));
vi.mock('./saveDb', () => ({ saveDb: {
  get: async (id: string) => db.slots.get(id),
  keys: async () => [...db.slots.keys()],
  allMeta: async () => [...db.slots.values()],
  put: async (slot: SaveSlot) => {
    if (db.fail && slot.id.startsWith(db.fail)) throw new Error('写入失败');
    db.slots.set(slot.id, structuredClone(slot));
  },
  del: async (id: string) => {
    if (id === db.fail) throw new Error('删除失败');
    db.slots.delete(id);
  },
} }));
vi.mock('./webChatStorage', async original => ({
  ...await original<typeof import('./webChatStorage')>(),
  pendingRestore: vi.fn(), beginRestore: vi.fn(), cancelRestore: vi.fn(), finishRestore: vi.fn(),
}));
vi.mock('./chatDb', async original => {
  const chat = await original<typeof import('./chatDb')>();
  // 测试在同一模块中模拟多次重载，成功后不锁定下一用例的对话队列。
  return {
    ...chat, suspendChatUntilReload: vi.fn(), loadForDisplay: vi.fn(), currentChatRows: () => loadForDisplay(),
    commitChatRestore: (messages: StoredMsg[], commit: () => Promise<void>) => chat.commitChatRestore(messages, commit),
  };
});

const previous = [{ id: 1, role: 'assistant' as const, content: '第29回合' }];
const current = [
  { ...previous[0], images: [{ url: 'late.png' }] },
  { id: 2, role: 'user', content: '前进' },
  { id: 3, role: 'assistant', content: '第30回合' },
];
const other = [{ ...previous[0], content: '其他分支' }];

it('助战等回合外操作遵守回合锁，失败后不能覆盖自动档', async () => {
  const turns = new TurnManager();
  const write = vi.fn();
  const unbind = bindBackgroundSave(() => turns.run('save', write));
  try {
    await bumpAutoSave();
    expect(write).toHaveBeenCalledOnce();
    turns.beginTurn(2, 3);
    await bumpAutoSave();
    await turns.settle([Promise.reject(Error('写入失败'))]);
    await bumpAutoSave();
    expect(write).toHaveBeenCalledOnce();
    turns.acknowledge();
    await bumpAutoSave();
    expect(write).toHaveBeenCalledTimes(2);
  } finally {
    unbind();
    turns.acknowledge();
  }
});

beforeEach(() => {
  vi.stubGlobal('location', { reload: vi.fn() });
  vi.clearAllMocks();
});

afterEach(() => {
  resumePersistWrites();
  db.slots.clear();
  db.fail = '';
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('回合外批升 Lv.1→10 同步固定自动档，保留手动档、滚动档和回执', async () => {
  const { useCharacters } = await import('../store/characterStore');
  const { useItems } = await import('../store/itemStore');
  const { useSettings } = await import('../store/settingsStore');
  const { settleSkillUpgrade } = await import('./skillTraining');
  const turns = new TurnManager();
  const unbind = bindBackgroundSave(write => turns.run('save', write));
  const stop = bindPanelAutoSave(turns, () => true, bumpAutoSave);
  const items = useItems.getState(), characters = useCharacters.getState();
  const prior = useSettings.getState().autoSaveEnabled;
  try {
    useSettings.setState({autoSaveEnabled:true});
    useItems.setState({panelEvents:[],currency:{...items.currency,技能点:15}});
    useCharacters.setState({characters:{}});
    characters.addSkill('B1',{id:'S_B1_01',name:'霜步',level:'Lv.1',effect:'加速',rarity:'普通',desc:''});
    const entry = useCharacters.getState().characters.B1.skills[0];
    const rows: StoredMsg[] = [{id:1,role:'user',content:'前往工坊'}, {id:2,role:'assistant',content:'抵达工坊'}];
    vi.mocked(loadForDisplay).mockResolvedValueOnce(structuredClone(rows));
    const manual = await saveSlot(null,'手动',rows,false);
    const auto = await autoSaveSlot(rows);
    expect(auto).toMatchObject({saved:true,snapshot:true});
    const state = (id:string,key:string) => JSON.parse(decompressMaybe(db.slots.get(id)!.data.stores[key])!).state;
    const level = (id:string) => state(id,'drpg-characters').characters.B1.skills[0].level;
    const wallet = (id:string) => state(id,'drpg-items');
    const input={entry,ownerId:'B1',mode:'normal' as const,pay:'points' as const,isTalent:false,points:9};
    settleSkillUpgrade(input,{level:'Lv.10',effect:'加速\n【Lv.10】短暂踏浪'});
    await vi.waitFor(()=>expect(level(AUTOSAVE_ID)).toBe('Lv.10'));
    expect(wallet(AUTOSAVE_ID)).toMatchObject({currency:{技能点:6},panelEvents:[{source:'技能升级'}]});
    expect(loadForDisplay).toHaveBeenCalledOnce();
    expect(db.slots.size).toBe(3);
    for(const id of [manual,auto.snapshotId]){
      expect(level(id)).toBe('Lv.1');
      expect(wallet(id).currency.技能点).toBe(15);
    }
    useSettings.setState({autoSaveEnabled:false});
    settleSkillUpgrade({...input,entry:useCharacters.getState().characters.B1.skills[0],points:1},{level:'Lv.11'});
    await Promise.resolve();
    expect(loadForDisplay).toHaveBeenCalledOnce();
    expect(level(AUTOSAVE_ID)).toBe('Lv.10');
  } finally {
    stop(); unbind();
    useCharacters.setState(characters,true);
    useItems.setState(items,true);
    useSettings.setState({autoSaveEnabled:prior});
    flushPersistWrites();
  }
});

it('找不到存档时保持后台任务，正式读档在提交前取消，失败后仅允许新任务', async () => {
  const old = captureBackground();
  expect(await loadSlot('missing')).toBe(false);
  expect(old()).toBe(true);
  const id = await saveSlot(null, '之前', previous, false);
  const observed: boolean[] = [];
  vi.mocked(finishRestore).mockImplementationOnce(async () => {
    observed.push(old(), captureBackground()());
    throw Error('替换失败');
  });
  await expect(loadSlot(id)).rejects.toThrow('替换失败');
  expect(observed).toEqual([false, false]);
  expect(old()).toBe(false);
  expect(captureBackground()()).toBe(true);
});

it.each(['standard', 'mvu', 'legacy'] as const)('普通读档恢复变量模式，缺少该选项的旧档用常规演化 · %s', async mode => {
  if (mode !== 'legacy') useVariableMode.getState().setMode(mode);
  const id = await saveSlot(null, '变量模式', previous, false);
  useVariableMode.getState().setMode(mode === 'mvu' ? 'standard' : 'mvu');
  expect(await loadSlot(id)).toBe(true);
  if (mode === 'legacy') expect(localStorage.getItem(VARIABLE_MODE_KEY)).toBeNull();
  await useVariableMode.persist.rehydrate();
  expect(isMvuMode()).toBe(mode === 'mvu');
});

it('封面选择不写入已有存档，普通读档也不清除下次开局的选择', async () => {
  useVariableMode.getState().setMode('standard');
  useNextGameVariableMode.getState().setMode('mvu');
  const first = await saveSlot(null, '当前旅程', previous, false);
  const stores = db.slots.get(first)!.data.stores;
  expect(JSON.parse(stores[VARIABLE_MODE_KEY]).state.mode).toBe('standard');
  expect(stores).not.toHaveProperty(useNextGameVariableMode.persist.getOptions().name!);
  expect(await loadSlot(first)).toBe(true);
  await useNextGameVariableMode.persist.rehydrate();
  expect(useNextGameVariableMode.getState().mode).toBe('mvu');
  useNextGameVariableMode.getState().setMode('standard');
});

it('游戏插件的聊天标识跟随存档恢复，旧档不会沿用当前对话', async () => {
  const { pluginChatId, PLUGIN_CHAT_KEY } = await import('./pluginChatIdentity');
  const original = pluginChatId();
  const first = await saveSlot(null, '旅程甲', previous, false);
  localStorage.removeItem(PLUGIN_CHAT_KEY);
  expect(pluginChatId()).not.toBe(original);
  await loadSlot(first);
  expect(localStorage.getItem(PLUGIN_CHAT_KEY)).toBe(original);
});

it.each([false, true])('参谋聊天、草稿和采用记录随存档切换，旧档缺键时从空白开始，旧档 %s', async legacy => {
  const { push, clear, setDraft, markApplied } = useAdvisor.getState();
  if (!legacy) {
    clear();
    const id = push('assistant', '甲的提案', '水城', 29);
    markApplied(id, 1);
    setDraft('甲的追问');
  }
  const slot = await saveSlot(null, '旅程甲', previous, false);
  expect(db.slots.get(slot)!.data.messages).toEqual(previous);
  clear();
  push('user', '另一条时间线', '山城', 7);
  setDraft('乙的追问');
  await loadSlot(slot);
  await useAdvisor.persist.rehydrate();
  if (legacy) {
    expect(localStorage.getItem(ADVISOR_KEY)).toBeNull();
    expect(useAdvisor.getState()).toMatchObject({ msgs: [], draft: '' });
  } else {
    expect(useAdvisor.getState()).toMatchObject({
      msgs: [{ role: 'assistant', content: '甲的提案', world: '水城', turn: 29, applied: [1] }], draft: '甲的追问',
    });
  }
});

it.each(['固定自动档', '滚动快照'])('%s 保存真正发送前的对话和状态，旧快照隔多轮也不串档', async kind => {
  await saveSlot('autosnap_1000000000000', '25 回合', other, false);
  const oldInventory = JSON.stringify({ state: { items: ['物品29'] } });
  const newInventory = JSON.stringify({ state: { items: ['物品30'] } });
  localStorage.setItem('drpg-items', oldInventory);
  await saveSlot(UNDO_ID, '发送前', previous, false);
  localStorage.setItem('drpg-items', newInventory);
  const result = await autoSaveSlot(current, { embedUndo: true });
  expect(result).toMatchObject({ saved: true, snapshot: true });
  const id = kind === '固定自动档' ? AUTOSAVE_ID : result.snapshotId;
  await saveSlot(UNDO_ID, '别的时间线', other, false);
  expect(await loadSlot(id)).toBe(true);
  expect(finishRestore).toHaveBeenCalledWith(current, undefined, undefined);
  expect(db.slots.get(UNDO_ID)?.data).toMatchObject({ messages: previous, stores: { 'drpg-items': oldInventory } });
  expect(localStorage.getItem('drpg-items')).toBe(newInventory);
  expect(db.slots.get(UNDO_ID)?.data.undo).toBeUndefined();
});

it('无可信发送前记录时两个槽均不嵌入，读旧滚动档清掉其他分支的回退点', async () => {
  await saveSlot(UNDO_ID, '旧分支', other, false);
  const { snapshotId } = await autoSaveSlot(current, { embedUndo: false });
  expect(db.slots.get(AUTOSAVE_ID)?.data.undo).toBeUndefined();
  expect(db.slots.get(snapshotId)?.data.undo).toBeUndefined();
  await saveSlot('autosnap_1000000000000', '另一分支', other, false);
  await loadSlot(snapshotId);
  expect(db.slots.has(UNDO_ID)).toBe(false);
});

it.each([
  { name: '不同分支', prior: other, now: current },
  { name: '跨多回合', prior: previous, now: current.concat({ id: 4, role: 'user', content: '再走' }) },
  { name: '回退点为空', prior: [], now: current },
])('含有$名的旧档可以正常读取，禁用不可信的回退点', async ({ prior, now }) => {
  const id = await saveSlot(null, '旧档', now, false);
  db.slots.get(id)!.data.undo = { messages: prior, stores: {} };
  await saveSlot(UNDO_ID, '当前回退点', previous, false);
  await loadSlot(id);
  expect(finishRestore).toHaveBeenCalledWith(now, undefined, undefined);
  expect(db.slots.has(UNDO_ID)).toBe(false);
});

it.each([AUTOSAVE_ID, AUTOSNAP_PREFIX])('%s 写入失败会返回结果，重试不多留快照', async failing => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  db.fail = failing;
  const first = await autoSaveSlot(current);
  expect(first.saved).toBe(failing !== AUTOSAVE_ID);
  expect(first.snapshot).toBe(failing !== AUTOSNAP_PREFIX);
  db.fail = '';
  const retried = await autoSaveSlot(current, { snapshotId: first.snapshotId });
  expect(retried).toEqual({ saved: true, snapshot: true, snapshotId: first.snapshotId });
  expect([...db.slots.keys()].sort()).toEqual([AUTOSAVE_ID, first.snapshotId]);
});

it('滚动快照只裁剪超限的旧槽', async () => {
  for (let i = 0; i < AUTOSNAP_KEEP; i++) {
    await saveSlot(AUTOSNAP_PREFIX + (1000000000000 + i), '较早', previous, false);
  }
  await autoSaveSlot(current);
  expect(db.slots.has(AUTOSNAP_PREFIX + '1000000000000')).toBe(false);
  expect([...db.slots.keys()].filter(k => k.startsWith(AUTOSNAP_PREFIX))).toHaveLength(AUTOSNAP_KEEP);
});

it('旧回退点清理失败时停止切档且不重载页面', async () => {
  const { snapshotId } = await autoSaveSlot(current, { embedUndo: false });
  await saveSlot(UNDO_ID, '旧分支', other, false);
  db.fail = UNDO_ID;
  await expect(loadSlot(snapshotId)).rejects.toThrow('删除失败');
  expect(finishRestore).not.toHaveBeenCalled();
  expect(cancelRestore).toHaveBeenCalledOnce();
  expect(location.reload).not.toHaveBeenCalled();
});

it('升级后的实时回退点只适用于同一前文之后的单次输入，检查不删除原槽', async () => {
  const before: ChatMessage = { id: 1, role: 'assistant', content: '原文' };
  const input: ChatMessage = { id: 2, role: 'user', content: '继续' };
  const reply: ChatMessage = { id: 3, role: 'assistant', content: '回应' };
  expect(await undoPointHasChat([before, input])).toBe(false);
  await saveSlot(UNDO_ID, '旧版回退点', [before], false);
  expect(await undoPointHasChat()).toBe(true);
  expect(await undoPointHasChat([before])).toBe(false);
  expect(await undoPointHasChat([before, reply])).toBe(false);
  expect(await undoPointHasChat([before, input])).toBe(true);
  expect(await undoPointHasChat([before, input, reply])).toBe(true);
  expect(await undoPointHasChat([before, input, reply, { ...input, id: 4 }])).toBe(false);
  expect(await undoPointHasChat([{ ...before, content: '另一支线' }, input])).toBe(false);
  expect(db.slots.get(UNDO_ID)?.data.messages).toEqual([before]);
});

async function webTurnPoint() {
  const before: StoredMsg[] = [{ id: 1, role: 'assistant', content: '已完成第29回合' }];
  const rows: StoredMsg[] = [...before, { id: 2, role: 'user', content: '进城' }, { id: 3, role: 'assistant', content: '进城后' }];
  localStorage.setItem('drpg-misc', '{"state":{"turnCount":29}}');
  localStorage.setItem('drpg-items', '{"state":{"items":["旧物"]}}');
  const point = await saveTurnPoint(before, 29);
  const rollback: TurnRollback = { point, inputId: 2, replyId: 3, current: () => true, rows: () => rows };
  localStorage.setItem('drpg-misc', '{"state":{"turnCount":30}}');
  localStorage.setItem('drpg-items', '{"state":{"items":["新物"]}}');
  localStorage.setItem('drpg-npc', '{"state":{"npcs":{"C1":{"name":"守卫"}}}}');
  localStorage.setItem('drpg-settings', '{"state":{"historyLimit":12}}');
  vi.mocked(loadForDisplay).mockResolvedValue(structuredClone(rows));
  return { before, rows, rollback };
}

it.each(['新回退点', '旧回退点', '普通旧档'])('首次入场前没有世界志，%s 恢复后重放只产生一趟行程和一笔奖励', async mode => {
  const { useWorldRecord } = await import('../store/worldRecordStore');
  const { useMisc } = await import('../store/miscStore');
  const { useItems } = await import('../store/itemStore');
  const { usePlayer } = await import('../store/playerStore');
  const { replayWorldEntry } = await import('./worldEntry');
  const { walletReset } = await import('./ledger/walletCore');
  const restore = [useWorldRecord, useMisc, useItems, usePlayer].map(store => {
    const state = store.getState();
    return () => store.setState(state as never, true);
  });
  // 测试环境不连浏览器会话库，保留原页恢复的真实状态重载、入场与货币流程。
  vi.spyOn(await import('./chatDb'), 'resumeRestoredChat').mockImplementation(async install => install(previous as ChatMessage[]));
  const kv = await import('./ledger/coreKv');
  vi.spyOn(kv, 'resetEventCoresIdb').mockResolvedValue();
  vi.spyOn(kv, 'commitCoreValue').mockResolvedValue();
  const key = 'drpg-worldrecord';
  const entry = { id: 2, card: { name: '烽火渡口', tier: '一阶' } };
  const enter = () => {
    replayWorldEntry(entry, entry.id);
    useItems.getState().adjustCurrency('乐园币', 100, '护送委托', true);
  };
  try {
    useWorldRecord.setState(useWorldRecord.getInitialState(), true);
    useMisc.setState({ worldName: '轮回乐园', turnCount: 29 });
    useItems.setState(s => ({ currency: { ...s.currency, 乐园币: 70 } }));
    localStorage.removeItem(key);
    const point = mode === '普通旧档' ? undefined : await saveTurnPoint(previous, 29);
    const id = point ? UNDO_ID : await saveSlot(null, '第一次出发', previous, false);
    const stores = db.slots.get(id)!.data.stores;
    expect(stores).not.toHaveProperty(key);
    if (mode === '旧回退点') {
      const old = JSON.parse(stores[TURN_POINT_KEY]);
      old.missing = old.missing.filter((k: string) => k !== key);
      stores[TURN_POINT_KEY] = JSON.stringify(old);
    }
    enter();
    expect(useWorldRecord.getState().records).toHaveLength(1);
    const prefs = '{"state":{"historyLimit":17}}';
    localStorage.setItem('drpg-settings', prefs);
    const check = point ? { turn: 30, point, keepCosmos: mode === '新回退点' } : undefined;
    expect(await loadSlot(id, undefined, check, vi.fn())).toBe(true);
    expect(localStorage.getItem('drpg-settings')).toBe(prefs);
    expect(useItems.getState().currency.乐园币).toBe(70);
    expect(useWorldRecord.getState().records).toHaveLength(0);
    expect(useWorldRecord.getState().activeId).toBeNull();
    enter();
    expect(useItems.getState().currency.乐园币).toBe(170);
    expect(useWorldRecord.getState().records).toMatchObject([
      { name: entry.card.name, instanceId: 1, status: 'active', entryMessageId: 2 },
    ]);
  } finally {
    resumePersistWrites();
    walletReset();
    restore.forEach(fn => fn());
    flushPersistWrites();
  }
});

it('普通旧档同时缺少世界志和背包时卸下当前行程、货架和赎回凭证，保留物品与个人仓库', async () => {
  const id = await saveSlot(null, '早期存档', previous, false);
  const stores = db.slots.get(id)!.data.stores;
  delete stores['drpg-worldrecord'];
  delete stores['drpg-items'];
  const inventory = {
    items: [{id:'I_B1_01', name:'行囊'}],
    personalVault: [{id:'I_B1_02', name:'封存道具'}],
    currency:{乐园币:86},
  };
  localStorage.setItem('drpg-items', JSON.stringify({ state: {...inventory,shopBuybacks:[{id:'claim-a'}]} }));
  localStorage.setItem('drpg-worldrecord', JSON.stringify({state:{
    activeId:'new',records:[{id:'new',status:'active'}],exchanges:[{id:'new'}],
  }}));
  expect(await loadSlot(id)).toBe(true);
  expect(localStorage.getItem('drpg-worldrecord')).toBeNull();
  expect(JSON.parse(localStorage.getItem('drpg-items')!).state).toEqual(inventory);
});

it.each([true, false])('已有世界志时保留档案和草稿，不沿用另一趟行程，回退 %s', async undo => {
  const key = 'drpg-worldrecord';
  const old = { records: [{ id: 'a', status: 'left' }, { id: 'b', status: 'draft' }], activeId: null };
  localStorage.setItem(key, JSON.stringify({ state: old, version: 0 }));
  const point = undo ? await saveTurnPoint(previous, 29) : undefined;
  const id = point ? UNDO_ID : await saveSlot(null, '入场前', previous, false);
  localStorage.setItem(key, JSON.stringify({ state: { records: [{ id: 'c', status: 'active' }], activeId: 'c' } }));
  expect(await loadSlot(id, undefined, point && { turn: 30, point })).toBe(true);
  expect(JSON.parse(localStorage.getItem(key)!).state).toEqual(old);
});

it.each([true, false])('网页同楼 MVU 重算保留已提交的棋盘，普通回退还原原档，曾有棋盘 %s', async hasBoard => {
  const key = 'drpg-cosmos';
  if (hasBoard) localStorage.setItem(key, '{"state":{"entities":[{"name":"旧势力"}]}}');
  const { rollback } = await webTurnPoint();
  const board = '{"state":{"entities":[{"name":"新势力"}]}}';
  localStorage.setItem(key, board);
  await loadSlot(UNDO_ID, undefined, { turn: 30, point: rollback.point, keepCosmos: true });
  expect(localStorage.getItem(key)).toBe(board);
  expect(localStorage.getItem('drpg-items')).toContain('旧物');
  resumePersistWrites();
  await loadSlot(UNDO_ID, undefined, { turn: 30, point: rollback.point });
  if (hasBoard) expect(localStorage.getItem(key)).toContain('旧势力');
  else expect(localStorage.getItem(key)).toBeNull();
});

it('关闭自动存档后从31回退到30，仍可使用进城前的状态重新生成第30轮', async () => {
  const { before, rows, rollback } = await webTurnPoint();
  const next = await saveTurnPoint(rows, 30, rollback.point);
  const later: StoredMsg[] = [...rows, { id: 4, role: 'user', content: '出城' }, { id: 5, role: 'assistant', content: '出城后' }];
  expect(await undoPointHasChat(later)).toBe(true);
  expect(await loadSlot(UNDO_ID, undefined, { turn: 31, point: next, stepBack: true })).toBe(true);
  expect(finishRestore).toHaveBeenLastCalledWith(rows, undefined, undefined);
  expect(localStorage.getItem('drpg-items')).toContain('新物');
  resumePersistWrites();
  const identify = vi.fn();
  expect(await undoPointHasChat(rows, identify, 30)).toBe(true);
  expect(identify).toHaveBeenCalledWith(rollback.point);
  const activate = vi.fn();
  expect(await loadSlot(UNDO_ID, activate, { turn: 30, point: rollback.point })).toBe(true);
  expect(activate).toHaveBeenCalledOnce();
  expect(finishRestore).toHaveBeenLastCalledWith(before, undefined, undefined);
  expect(localStorage.getItem('drpg-items')).toContain('旧物');
  expect(localStorage.getItem('drpg-npc')).toBeNull();
});

it('正文重放沿用当前点，另一局的副本不能接到同回合的新分支', async () => {
  const { rows, rollback } = await webTurnPoint();
  const point = await saveTurnPoint(rows, 30, rollback.point);
  await loadSlot(UNDO_ID, undefined, { turn: 31, point });
  expect(db.slots.get(UNDO_ID)?.data.messages).toEqual(rows);
  resumePersistWrites();
  const other = await saveTurnPoint(rows, 30, null);
  await loadSlot(UNDO_ID, undefined, { turn: 31, point: other, stepBack: true });
  expect(await undoPointHasChat(rows)).toBe(false);
});

it('旧版已回退的同一楼只借用匹配备份里的行动前快照，点击时重新核对', async () => {
  const { rows, rollback } = await webTurnPoint();
  const { snapshotId } = await autoSaveSlot(rows);
  for (const id of [snapshotId, AUTOSAVE_ID]) db.slots.get(id)!.preview.turn = 30;
  await saveTurnPoint(rows, 30, null);
  const identify = vi.fn();
  expect(await undoPointHasChat(rows, identify, 30)).toBe(true);
  const point = identify.mock.calls[0][0];
  expect(point).toMatchObject(rollback.point);
  expect(db.slots.get(UNDO_ID)?.data.messages).toEqual(rows);
  db.slots.delete(AUTOSAVE_ID);
  const backup = db.slots.get(snapshotId)!;
  backup.data.messages[2].content = '同楼另一结果';
  expect(await undoPointHasChat(rows, identify, 30)).toBe(false);
  await expect(loadSlot(UNDO_ID, undefined, { turn: 30, point })).rejects.toThrow('备份已变化');
  expect(beginRestore).not.toHaveBeenCalled();
  backup.data.messages[2].content = rows[2].content;
  expect(await loadSlot(UNDO_ID, undefined, { turn: 30, point })).toBe(true);
  expect(localStorage.getItem('drpg-items')).toContain('旧物');
});

it('回退参谋会话时还原草稿和提案状态，去掉此后新增的问答', async () => {
  const { push, clear, setDraft, markApplied } = useAdvisor.getState();
  clear();
  const id = push('assistant', '备选路线', '山城', 29);
  setDraft('追问风险');
  const { rollback } = await webTurnPoint();
  markApplied(id, 0);
  setDraft('');
  push('user', '追问风险', '山城', 30);
  await loadSlot(UNDO_ID, undefined, { turn: 30, point: rollback.point });
  await useAdvisor.persist.rehydrate();
  expect(useAdvisor.getState()).toMatchObject({ msgs: [{ id, turn: 29 }], draft: '追问风险' });
  expect(useAdvisor.getState().msgs[0].applied).toBeUndefined();
});

it.each(['standard', 'mvu', 'legacy'] as const)('回退、重生成和重算共用的恢复点保留当前变量模式 · %s', async old => {
  if (old !== 'legacy') useVariableMode.getState().setMode(old);
  const { rollback } = await webTurnPoint();
  const currentMode = old === 'mvu' ? 'standard' : 'mvu';
  useVariableMode.getState().setMode(currentMode);
  const activate = vi.fn();
  expect(await loadSlot(UNDO_ID, activate, { turn: 30, point: rollback.point })).toBe(true);
  expect(activate).toHaveBeenCalledOnce();
  await useVariableMode.persist.rehydrate();
  expect(useVariableMode.getState().mode).toBe(currentMode);
});

it.each(['换成其他分支', '累计回合数错位', '回退点标记残缺', '目标不是上一回合'])(
  '即使楼层只有一轮之差，手动回退发现%s也要在覆盖进度前停止', async reason => {
    const { rollback } = await webTurnPoint();
    const activate = vi.fn();
    const stores = db.slots.get(UNDO_ID)!.data.stores;
    const check = { turn: 30, point: rollback.point };
    if (reason === '换成其他分支') check.point = { before: 29, id: 'other' };
    if (reason === '累计回合数错位') stores['drpg-misc'] = '{"state":{"turnCount":25}}';
    if (reason === '回退点标记残缺') stores[TURN_POINT_KEY] = '{';
    if (reason === '目标不是上一回合') check.turn = 33;
    await expect(loadSlot(UNDO_ID, activate, check)).rejects.toThrow(/回退/);
    expect(activate).not.toHaveBeenCalled();
    expect(beginRestore).not.toHaveBeenCalled();
    expect(localStorage.getItem('drpg-misc')).toBe('{"state":{"turnCount":30}}');
    expect(localStorage.getItem('drpg-items')).toContain('新物');
  });

it.each([true, false])('老回退点没有累计回合数时，从 30 回到 29，保留其他字段，包含杂项快照=%s', async present => {
  await webTurnPoint();
  const stores = db.slots.get(UNDO_ID)!.data.stores;
  delete stores[TURN_POINT_KEY];
  if (present) stores['drpg-misc'] = '{"state":{"weather":"雨"}}';
  else delete stores['drpg-misc'];
  localStorage.setItem('drpg-misc', '{"state":{"turnCount":30,"weather":"晴"}}');
  expect(await loadSlot(UNDO_ID, undefined, { turn: 30 })).toBe(true);
  expect(JSON.parse(localStorage.getItem('drpg-misc')!).state).toEqual({ turnCount: 29, weather: present ? '雨' : '晴' });
});

it('网页仅在核对本轮回退点与落盘对话后恢复旧背包，清除本轮首次创建的进度域', async () => {
  const { before, rollback } = await webTurnPoint();
  const activate = vi.fn();
  expect(await loadSlot(UNDO_ID, activate, rollback)).toBe(true);
  expect(loadForDisplay).toHaveBeenCalledOnce();
  expect(finishRestore).toHaveBeenCalledWith(before, undefined, undefined);
  expect(localStorage.getItem('drpg-misc')).toBe('{"state":{"turnCount":29}}');
  expect(localStorage.getItem('drpg-items')).toBe('{"state":{"items":["旧物"]}}');
  expect(localStorage.getItem('drpg-npc')).toBeNull();
  expect(localStorage.getItem('drpg-settings')).toBe('{"state":{"historyLimit":12}}');
  expect(localStorage.getItem(TURN_POINT_KEY)).toBeNull();
  expect(activate).toHaveBeenCalledOnce();
  expect(activate.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(location.reload).mock.invocationCallOrder[0]);
});

it.each(['回退点编号不同', '槽内回合数不符', '已存同楼正文不同', '复核时当前行动失效'])(
  '网页自动回退遇到%s，保留现场且不激活恢复', async reason => {
    const { rows, rollback } = await webTurnPoint();
    const activate = vi.fn();
    if (reason === '回退点编号不同') rollback.point = { ...rollback.point, id: '另一分支' };
    if (reason === '槽内回合数不符') db.slots.get(UNDO_ID)!.data.stores['drpg-misc'] = '{"state":{"turnCount":28}}';
    if (reason === '已存同楼正文不同') {
      vi.mocked(loadForDisplay).mockResolvedValueOnce(rows.map(row => row.id === 3 ? { ...row, content: '另一条支线' } : row));
    }
    if (reason === '复核时当前行动失效') {
      vi.mocked(loadForDisplay).mockImplementationOnce(async () => {
        rollback.current = () => false;
        return rows;
      });
    }
    await expect(loadSlot(UNDO_ID, activate, rollback)).rejects.toThrow();
    expect(beginRestore).not.toHaveBeenCalled();
    expect(finishRestore).not.toHaveBeenCalled();
    expect(activate).not.toHaveBeenCalled();
    expect(location.reload).not.toHaveBeenCalled();
    expect(persistWritesSuspended()).toBe(false);
    expect(localStorage.getItem('drpg-misc')).toBe('{"state":{"turnCount":30}}');
    expect(localStorage.getItem('drpg-items')).toBe('{"state":{"items":["新物"]}}');
    expect(localStorage.getItem('drpg-npc')).toContain('守卫');
  },
);

it('替换网页对话失败时还原先前的回退点', async () => {
  await saveSlot(UNDO_ID, '发送前', previous, false);
  const { snapshotId } = await autoSaveSlot(current, { embedUndo: true });
  await saveSlot(UNDO_ID, '切档前', other, false);
  vi.mocked(finishRestore).mockRejectedValueOnce(new Error('对话写入失败'));
  await expect(loadSlot(snapshotId)).rejects.toThrow('对话写入失败');
  expect(beginRestore).toHaveBeenCalledOnce();
  expect(cancelRestore).toHaveBeenCalledOnce();
  expect(db.slots.get(UNDO_ID)?.data.messages).toEqual(other);
  expect(location.reload).not.toHaveBeenCalled();
});

it('网页部分状态写入后配额耗尽，撤销已写和已删除的键，不激活重放，恢复正常写入', async () => {
  localStorage.setItem('drpg-items', '{"state":{"bag":"新背包"}}');
  localStorage.setItem('zhushen-save-v1', '{"hp":1}');
  const id = await saveSlot(null, '新进度', current, false);
  await saveSlot(UNDO_ID, '旧分支', other, false);
  localStorage.setItem('zhushen-save-v1', '{"hp":100}');
  localStorage.setItem('drpg-skilltree', '旧技能树进度');
  localStorage.removeItem('drpg-items');
  const write = localStorage.setItem.bind(localStorage);
  const spy = vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
    if (key === 'drpg-items') throw new Error('容量不足');
    write(key, value);
  });
  const activate = vi.fn();
  await expect(loadSlot(id, activate)).rejects.toThrow('容量不足');
  expect(spy).toHaveBeenCalledWith('zhushen-save-v1', '{"hp":1}');
  expect(localStorage.getItem('zhushen-save-v1')).toBe('{"hp":100}');
  expect(localStorage.getItem('drpg-skilltree')).toBe('旧技能树进度');
  expect(localStorage.getItem('drpg-items')).toBeNull();
  expect(db.slots.get(UNDO_ID)?.data.messages).toEqual(other);
  expect(finishRestore).not.toHaveBeenCalled();
  expect(cancelRestore).toHaveBeenCalledOnce();
  expect(activate).not.toHaveBeenCalled();
  expect(location.reload).not.toHaveBeenCalled();
  spy.mockRestore();
  debouncedLocalStorage.setItem('drpg-items', '{"state":{"bag":"之后的操作"}}');
  flushPersistWrites();
  expect(localStorage.getItem('drpg-items')).toBe('{"state":{"bag":"之后的操作"}}');
  await loadSlot(id, activate);
  expect(activate).toHaveBeenCalledOnce();
  expect(activate.mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(location.reload).mock.invocationCallOrder[0]);
});

it('网页延迟落盘失败不覆盖已有手动档、自动档或快照，释放空间后可重试', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const id = await saveSlot(null, '旧档', other, false);
  const fail = vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('空间不足'); });
  debouncedLocalStorage.setItem('drpg-items', '本回合背包');
  try {
    await expect(saveSlot(id, '当前进度', current, false)).rejects.toThrow('空间不足');
    expect(db.slots.get(id)?.data.messages).toEqual(other);
    expect(await autoSaveSlot(current)).toMatchObject({ saved: false, snapshot: false });
    expect([...db.slots.keys()]).toEqual([id]);
  } finally {
    fail.mockRestore();
  }
  expect(await autoSaveSlot(current)).toMatchObject({ saved: true, snapshot: true });
  expect(db.slots.get(AUTOSAVE_ID)?.data.stores['drpg-items']).toBe('本回合背包');
});

it('回滚本身中止后保持存储锁并通知页面暂停，在重新载入前禁止写入或切档', async () => {
  const event = vi.fn();
  const browser = new EventTarget();
  browser.addEventListener('lunhui:restore-incomplete', event);
  vi.stubGlobal('window', browser);
  const id = await saveSlot(null, '新档', current, false);
  vi.mocked(finishRestore).mockRejectedValueOnce(new Error('对话失败'));
  vi.mocked(cancelRestore).mockRejectedValueOnce(new Error('撤销失败'));
  await expect(loadSlot(id)).rejects.toThrow('已保留恢复记录');
  expect(event).toHaveBeenCalledOnce();
  expect(suspendChatUntilReload).toHaveBeenCalledOnce();
  expect(persistWritesSuspended()).toBe(true);
  gameStorage.setItem('drpg-items', '旧页面的写入');
  expect(localStorage.getItem('drpg-items')).toBeNull();
  await expect(saveSlot(id, '覆盖', other, false)).rejects.toThrow('进度正在切换');
  await expect(loadSlot(id)).rejects.toThrow('进度正在切换');
  expect(location.reload).not.toHaveBeenCalled();
});
