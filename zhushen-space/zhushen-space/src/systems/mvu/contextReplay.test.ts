import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useNpc } from '../../store/npcStore';
import { useMisc } from '../../store/miscStore';
import { useSettings } from '../../store/settingsStore';
import { useVariableMode } from '../../store/variableMode';
import { createNarrativeState } from '../narrativeState';
import { createProgressActions } from '../progressActions';
import { TurnManager } from '../turnManager';
import * as save from '../saveManager';
import { trialMvuFullTurns, useMvuContextStats } from '../../store/mvuContextStats';
import * as api from '../apiChat';
import { itemCoreReset, seedItemsIfEmpty } from '../ledger/itemCore';
import { runStateTransaction } from '../stateTransaction';
import { readRecalculation } from '../turnReplay';
import { compressWithMark } from '../compressedStorage';
import { rerollPolicy } from './replayStore';
import { retrySelection } from './moduleRetry';
import { issue } from './settlementGroups';
import { previewMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object } from './contextRows';
import { insertMvuPrompt, prepareMvuSettlement } from './narrative';
import { requestMvuUpdate, splitMvuRequest } from './request';

const options = useSettings.getState();
const ep = { ...options.api, modelId: 'fixed-replay' };
const code = (patch: object[]) => '<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' +
  JSON.stringify(patch) + '</JSONPatch></UpdateVariable>';
const input = '我在大厅向守卫打招呼。';
const story = '守卫点头回应，递来一张雪山地图，提到旧药100。';
const gift = { op: 'insert', path: '/物品/-', value: {
  名称: '雪山地图', 类型: '凡物', 数量: 1, 品级: '白色', 效果: '标出山路',
} };
const effect = { op: 'replace', path: '/物品/I_B1_100/效果', value: '凝固血液' };
function split(separate: boolean, action = input) {
  const messages = insertMvuPrompt([{ role: 'system', content: '雪山世界' }, { role: 'user', content: action }],
    action, separate, '世界书 {{format_message_variable::stat_data.物品.I_B1_101.数量}}');
  return splitMvuRequest(messages, action, separate ? [ep] : undefined);
}
const signal = new AbortController().signal;
const people = useNpc.getState().upsertNpc;

beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext({ fullTurns: 0 }), variableJson: false });
  options.setMvuBreak({ strategy: 'off' });
  useMisc.setState({ turnCount: 4, worldName: '雪山' });
  useNpc.setState({ npcs: {} });
  people('C1', { name: '守卫', onScene: true, hp: 80, maxHp: 100, favor: 9 });
  useItems.setState({ items: Array.from({ length: 60 }, (_, i) => ({
    id: 'I_B1_' + (100 + i), name: '旧药' + (100 + i), category: '消耗品' as const,
    quantity: i + 2, gradeDesc: '绿色', equipped: false, tags: [], addedAt: i + 1,
    effect: '编号' + (100 + i) + '专属药效' + '缓解疲劳'.repeat(40),
  })) });
  seedItemsIfEmpty(useItems.getState().items);
});
afterEach(() => {
  vi.restoreAllMocks();
  useSettings.setState(options, true);
  useMisc.setState(useMisc.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useItems.setState(useItems.getInitialState());
  itemCoreReset();
  useMvuContextStats.setState({ latest: undefined, previous: undefined });
});

it.each([100, 3, 0, 5])('C1/C6 完整期 %i 的边界与预览独立，始终保留全部编号和数量', fullTurns => {
  options.setMvuContext({ fullTurns });
  const original = useItems.getState().items;
  useMisc.setState({ turnCount: fullTurns });
  const full = split(false);
  expect(useMvuContextStats.getState().latest).toMatchObject({ full: true, turn: fullTurns });
  expect(JSON.stringify(full.story)).toContain('编号100专属药效');
  const preview = previewMvuContext(input);
  expect(preview.stats).toMatchObject({ full: false, turn: fullTurns + 1 });
  expect(useMisc.getState().turnCount).toBe(fullTurns);
  expect(useMvuContextStats.getState().latest?.turn).toBe(fullTurns);
  useMisc.setState({ turnCount: fullTurns + 1 });
  const compressed = split(false);
  const text = compressed.story.map(m => m.content).join('\n');
  expect(useMvuContextStats.getState().latest).toMatchObject({ full: false, turn: fullTurns + 1 });
  expect(text).not.toContain('编号100专属药效');
  const data = object(load(text.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0]));
  const bag = object(data.物品);
  expect(Object.keys(bag)).toHaveLength(60);
  for (const { id, quantity } of original) expect(bag[id]).toMatchObject({ 数量: quantity, 已锁定: false });
  expect(useItems.getState().items).toBe(original);
});

it('C2 预算充足时点名最早道具从 15 份详情增加到 16 份', () => {
  options.setMvuContext({ maxChars: 1000000 });
  const count = (action: string) => JSON.stringify(split(false, action).story).match(/编号\d+专属药效/g)?.length;
  expect(count(input)).toBe(15);
  expect(count(input + '查看旧药100。')).toBe(16);
  expect(useMvuContextStats.getState().latest?.retained).toEqual({ 本轮点名: 1, 按详情名额: 15 });
});

it.each([0, 5, 23])('C6 试用三档后恢复原完整期 %i，保留其他偏好，不沿用上次请求视图', original => {
  options.setMvuContext({ fullTurns: original });
  const first = split(false);
  for (const value of [100, 3, 0] as const) trialMvuFullTurns(value);
  expect(useMvuContextStats.getState().previous).toBe(original);
  options.setMvuContext({ npcDetail: 7 });
  trialMvuFullTurns();
  expect(useSettings.getState().mvuContext).toMatchObject({ fullTurns: original, npcDetail: 7 });
  expect(useMvuContextStats.getState().previous).toBeUndefined();
  useMisc.setState({ worldName: '新档' });
  useItems.setState({ items: [] });
  expect(JSON.stringify(split(false).story)).not.toContain('旧药100');
  expect(prepareMvuSettlement(story + code([gift]), first.mvuOriginal!, input, [], { strict: true }).apply).toBeUndefined();
});

it('C3 别名与编号只唤醒合法索引，跨世界、归档和同名不会借机返场', async () => {
  useMisc.setState({ turnCount: 101 });
  people('C8', { name: '晚秋', extra: { 化名: '霜叶' }, onScene: false, lastSeenTurn: 1, background: '不得回填' });
  people('C80', { name: '新雪', onScene: false, lastSeenTurn: 1 });
  people('C2', { name: '月桥', onScene: false, archived: true });
  people('C3', { name: '深林', onScene: false, npcTag: '土著', worldName: '月城' });
  // 模拟旧档同名。新建接口会主动合并同名记录。
  people('C4', { name: '鸣钟', onScene: false, lastSeenTurn: 1 });
  useNpc.setState(({ npcs }) => ({ npcs: {
    ...npcs, C4: { ...npcs.C4, mvuUid: 'char_004' }, C5: { ...npcs.C4, id: 'C5', mvuUid: 'char_005' },
  } }));
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code([]), api: ep });
  const req = split(true);
  const before = useNpc.getState().npcs;
  for (const text of ['C80', '霜叶']) await requestMvuUpdate(req.mvuUpdate!, '闲谈。'.repeat(300) + text + '、月桥、深林和鸣钟。', signal);
  const [a, b] = send.mock.calls.map(([, rows]) => JSON.stringify(rows));
  expect(a).toContain('C80: 新雪');
  expect(a).not.toContain('C8: 晚秋');
  expect(b).toContain('C8: 晚秋');
  expect((a + b).match(/不得回填|C2: 月桥|C3: 深林|C[45]: 鸣钟/g)).toBeNull();
  expect(useNpc.getState().npcs).toBe(before);
});

it.each([false, true])('C4/C5 固定回复回放，新增一次，独立=%s', async separate => {
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code([gift]), api: ep });
  const original = structuredClone(useItems.getState().items);
  const req = split(separate);
  const source = separate ? await requestMvuUpdate(req.mvuUpdate!, story, signal) : req.mvuOriginal!;
  expect(send).toHaveBeenCalledTimes(Number(separate));
  if (separate) {
    expect(JSON.stringify(send.mock.calls[0][1])).toContain('编号100专属药效');
    expect(JSON.stringify(send.mock.calls[0][1])).not.toContain('编号101专属药效');
  }
  const result = prepareMvuSettlement(separate ? story : story + code([gift]), source, input, [], { strict: true });
  expect(result.plan.pending).toBeUndefined();
  expect(useItems.getState().items).toEqual(original);
  runStateTransaction('地图回放', result.apply!);
  expect(useItems.getState().items).toHaveLength(61);
  expect(useItems.getState().items).toEqual(expect.arrayContaining(original));
  expect(prepareMvuSettlement(separate ? story : story + code([gift]), source, input, [], { strict: true }).apply).toBeUndefined();
});

it('C4 随正文不能凭新正文或请求后修改的设置回写被隐藏的物品详情，独立更新可补回', async () => {
  const joint = split(false);
  const separate = split(true);
  options.setMvuContext({ enabled: false });
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code([effect]), api: ep });
  const source = await requestMvuUpdate(separate.mvuUpdate!, story, signal);
  expect(prepareMvuSettlement(story, source, input, [], { strict: true }).plan.pending).toBeUndefined();
  const result = prepareMvuSettlement(story + code([effect]), joint.mvuOriginal!, input, [], { strict: true });
  expect(result.plan.pending).toContain('未列在本轮变量表中');
  expect(result.apply).toBeUndefined();
  expect(useItems.getState().items[0].effect).toContain('编号100专属药效');
});

it('C4 不能整体替换、移动、删除摘要覆盖原档', () => {
  const req = split(false);
  for (const op of [
    { op: 'replace', path: '/物品', value: {} }, { op: 'remove', path: '/物品/I_B1_100' },
    { op: 'move', from: '/物品/I_B1_100/效果', to: '/物品/I_B1_101/效果' },
  ]) {
    const result = prepareMvuSettlement(story + code([op]), req.mvuOriginal!, input, [], { strict: true });
    expect(result.apply).toBeUndefined();
  }
});

it.each(['完整', '精简', '缺旧视图', '回退点不同'] as const)('同页重算全部变量沿用原楼可见范围 · %s', async mode => {
  const previous = useVariableMode.getState();
  try {
    previous.setMode('mvu');
    options.setMvuContext({ fullTurns: mode === '精简' ? 0 : 100, itemDetail: 0 });
    const base = split(true).mvuUpdate!.baseline!;
    const state = createNarrativeState();
    const point = { id: 'scene-4', before: 3 };
    const prose = '你重新收好行囊。';
    const update = code([effect, { op: 'insert', path: '/物品/I_B1_100/备注', value: '已查验' }]);
    const rows = [{ id: 7, role: 'user' as const, content: input },
      { id: 8, role: 'assistant' as const, content: prose, mvu: { code: update, separate: true } }];
    state.turnCountRef.current = 4;
    state.lastUserInputRef.current = input;
    state.lastRawNarrativeRef.current = prose;
    state.replayAnchor.current = { id: 8, turn: 4, input, displayed: prose, mvu: { update },
      point: mode === '回退点不同' ? { ...point, id: 'other' } : point,
      mvuBefore: mode === '缺旧视图' ? { ...base, context: undefined } : base };
    // 回退时视图会卸载旧锚点，当前设置也可能已改变。不能用这两份状态重算权限。
    options.setMvuContext({ fullTurns: mode === '完整' ? 0 : 100, itemDetail: 0 });
    vi.spyOn(save, 'loadSlot').mockImplementation(async (_, done) => {
      state.invalidateReplay();
      state.turnCountRef.current = 3;
      done?.();
      return true;
    });
    const received = vi.fn();
    const actions = createProgressActions({
      state, turns: new TurnManager(), messagesRef: { current: rows }, ready: () => true, paged: () => false,
      ensureFull: async () => true, stopAutoAdvance: vi.fn(), setGenError: vi.fn(), showConfirmation: vi.fn(),
      saves: { refreshCurrent: async () => true, beforeChange: async () => true, beforeManual: async () => true,
        beforeUndo: async () => true, turnPoint: { current: point }, manualPoint: { current: point } },
      replay: { install: vi.fn(), async run(action) {
        if (action.kind === 'revar') received(action.data.mvu);
      } },
    });
    await actions.regenerateVarsOnly();
    expect(received).toHaveBeenCalledTimes(1);
    const source = received.mock.calls[0][0];
    expect(source.context).toEqual(mode === '完整' || mode === '精简' ? base.context : undefined);
    const result = prepareMvuSettlement(prose, source, input, [], { relaxed: true });
    if (mode === '完整') {
      expect(result.issues ?? []).toEqual([]);
      runStateTransaction('同楼重算', result.apply!);
      expect(useItems.getState().items[0]).toMatchObject({ effect: '凝固血液', notes: '已查验' });
    } else {
      expect(result.issues?.some(item => item.reason.includes('未列在本轮变量表中'))).toBe(true);
    }
  } finally {
    useVariableMode.setState(previous, true);
  }
});

it('C4 局部处理阻断隐藏字段，保留公开路径的独立更新', () => {
  const request = split(false);
  const reply = code([effect, { op: 'replace', path: '/世界/天气', value: '阴天' }]);
  const result = prepareMvuSettlement('大厅外转阴。' + reply, request.mvuOriginal!, input, [], { relaxed: true });
  expect(result.issues?.some(item => item.reason.includes('未列在本轮变量表中'))).toBe(true);
  expect(result.apply).toBeDefined();
  runStateTransaction('保留独立更新', result.apply!);
  expect(useMisc.getState().weather).toBe('阴天');
  expect(useItems.getState().items[0].effect).toContain('编号100专属药效');
});

it('C5 预设失效未发出变量请求时，保留最近的正文参考用量', async () => {
  const request = split(true);
  const previous = useMvuContextStats.getState().latest;
  options.setMvuBreak({ strategy: 'other', presetId: 'missing' });
  const send = vi.spyOn(api, 'apiChatFallback');
  const result = await requestMvuUpdate(request.mvuUpdate!, story, signal);
  expect(result.pending).toContain('预设');
  expect(send).not.toHaveBeenCalled();
  expect(useMvuContextStats.getState().latest).toBe(previous);
});

it('C4 离场索引外不猜号返场，可见索引与正文共同确认的返场沿用原编号', async () => {
  useMisc.setState({ turnCount: 101 });
  people('C8', { name: '晚秋', onScene: false, lastSeenTurn: 1 });
  const update = code([{ op: 'replace', path: '/NPC/C8/在场', value: true }]);
  const text = '晚秋推门而入。';
  const joint = split(false);
  expect(JSON.stringify(joint.story)).not.toContain('C8: 晚秋');
  const result = prepareMvuSettlement(text + update, joint.mvuOriginal!, input, [], { strict: true });
  expect(result.apply).toBeUndefined();
  vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: update, api: ep });
  const source = await requestMvuUpdate(split(true).mvuUpdate!, text, signal);
  const ok = prepareMvuSettlement(text, source, input, [], { strict: true });
  expect(ok.plan.pending).toBeUndefined();
  runStateTransaction('返场回放', ok.apply!);
  expect(useNpc.getState().npcs.C8.onScene).toBe(true);
});

it('C4 重算和分组重试沿用原策略，只有重试组可见独立正文新提及的条目', async () => {
  const joint = split(false);
  const context = joint.mvuOriginal!.context!;
  const replacement = code([effect]);
  const floor = { code: replacement, issues: [issue(300, '待核对', '跳过', [0])] };
  const retry = retrySelection(floor, 0);
  const req = split(true);
  useSettings.setState({ textPresets: [{ id: 'replay', name: '变量', regexScripts: [], entries: [{
    identifier: 'check', name: '只读', role: 'system', enabled: true, marker: false, system_prompt: false,
    content: '表 {{format_message_variable::stat_data.物品}} 隐藏 {{format_message_variable::stat_data.物品.I_B1_101.效果}}',
  }] }] });
  options.setMvuBreak({ strategy: 'other', presetId: 'replay' });
  options.setMvuContext({ fullTurns: 100 });
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: replacement, api: ep });
  const response = await requestMvuUpdate({ ...req.mvuUpdate!, reroll: true, retry }, story, signal);
  const sent = send.mock.calls[0][1].map(m => m.content).join('\n');
  expect(sent).toContain('表 （见本轮变量表） 隐藏');
  expect(sent).toContain('只重算失败模块');
  expect(sent).toContain('编号100专属药效');
  expect(sent).not.toContain('编号101专属药效');
  const combined = retry.combine(response.update!, req.mvuUpdate!.baseline!.data);
  const point = { before: 3, id: 'test-slot' };
  const snapshot = compressWithMark(JSON.stringify({ version: 1, before: req.mvuUpdate!.baseline, input,
    point, turn: 4, displayed: story }));
  for (const storyIndices of [[], [0]]) {
    const replay = readRecalculation(JSON.stringify({
      input, point, narrative: story, mvu: { update: combined.code, storyIndices, replayRecent: '',
        reroll: { code: combined.code, content: story }, context: { ...context, budget: 0 } },
    }), 3);
    expect(replay.mvu?.context).toBeUndefined();
    const selected = rerollPolicy(snapshot, replay, 4)!;
    expect(selected.options.fullTurns).toBe(0);
    expect(() => rerollPolicy(snapshot, { ...replay, point: { ...point, id: 'another' } }, 4)).toThrow('不符');
    for (const scope of [undefined, { ...selected, storyIndices }]) {
      const source = { ...replay.mvu, context: scope };
      const result = prepareMvuSettlement(story, source, input, [], { strict: true });
      expect(!!result.apply).toBe(storyIndices.length > 0);
      if (!scope && storyIndices.length) expect(result.repairs?.join('')).toContain('旧楼缺少原发送视图');
    }
  }
});

it('C4 关闭预算时仍不可改写分级省略的旧人物背景，允许按权限明确查阅后的更新', () => {
  people('C7', { name: '云禾', onScene: true, profession: '店员', background: '店里旧事' });
  options.setMvuContext({ enabled: false });
  const reply = '云禾讲了店里的老故事。' + code([{ op: 'replace', path: '/NPC/C7/背景', value: '新的经历' }]);
  for (const action of [input, '查阅云禾的档案']) {
    const request = split(false, action);
    expect(JSON.stringify(request.story).includes('店里旧事')).toBe(action !== input);
    const result = prepareMvuSettlement(reply, request.mvuOriginal!, action, [], { strict: true });
    expect(!!result.apply).toBe(action !== input);
  }
});

// 同一存档的请求级对照。计量 JSON 消息数组的 UTF-16 长度，非 HTTP 包或模型 token。
// 设置 VITE_MVU_BENCH=1 额外输出本地样本。常规 CI 不作硬件相关的时间断言。
it('C1/C5 100、3、0 和工作树默认 5 的序列化请求对照', async () => {
  const send = vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: code([gift]), api: ep });
  const samples = import.meta.env.VITE_MVU_BENCH === '1' ? 10 : 1;
  const size = (messages: unknown) => JSON.stringify(messages).length;
  for (const turnCount of [1, 4, 6, 101]) {
    useMisc.setState({ turnCount });
    for (const fullTurns of [100, 3, 0, 5]) {
      options.setMvuContext({ fullTurns });
      const times: number[][] = [];
      const sizes: number[][] = [];
      for (let n = 0; n < samples; n++) {
        const t0 = performance.now();
        const joint = split(false);
        const t1 = performance.now();
        const separate = split(true);
        const t2 = performance.now();
        const source = await requestMvuUpdate(separate.mvuUpdate!, story, signal);
        const t3 = performance.now();
        const variables = send.mock.calls.at(-1)![1];
        const plans = [
          prepareMvuSettlement(story + code([gift]), joint.mvuOriginal!, input, [], { strict: true }),
          prepareMvuSettlement(story, source, input, [], { strict: true }),
        ];
        for (const plan of plans) expect(plan.plan.pending).toBeUndefined();
        for (const rows of [joint.story, separate.story]) {
          expect(JSON.stringify(rows).includes('编号100专属药效')).toBe(turnCount <= fullTurns);
          expect(JSON.stringify(rows)).toContain('守卫');
        }
        expect(JSON.stringify(variables)).toContain('编号100专属药效');
        times.push([t1 - t0, t2 - t1, t3 - t2].map(ms => Math.round(ms * 100) / 100));
        sizes.push([size(joint.story), size(separate.story), size(variables)]);
      }
      expect(sizes.every(row => row.every((v, i) => v === sizes[0][i]))).toBe(true);
      if (samples > 1) console.info('MVU_REPLAY ' + JSON.stringify({ turnCount, fullTurns, chars: sizes[0], times }));
    }
  }
  expect(send).toHaveBeenCalledTimes(16 * samples);
}, 30000);
