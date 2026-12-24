import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc, defaultNpcRecord } from '../store/npcStore';
import { usePetEvo } from '../store/petEvoStore';
import { useSettings } from '../store/settingsStore';
import { createPetCultivation } from './petCultivation';
import { createPetEvolution } from './petEvolutionPhase';
import { createEvolutionBudget, type EvolutionContext } from './evolutionSchedule';
import { createNpcShortCommands } from './npcShortCommands';
import * as helpers from './npcEvolutionHelpers';

const settings = useSettings.getState();
const pets = usePetEvo.getState();
const inventory = useItems.getState();
const live = () => useNpc.getState().npcs;
const mat: InventoryItem = { id: 'I1', name: '灵果', gradeDesc: '绿色', category: '材料', quantity: 2, effect: '', equipped: false, tags: [], addedAt: 1 };
const materials = [{ id: mat.id, name: mat.name, qty: 1 }];
const answer = '<pet_cot><upstore>addSkill("C1",{"name":"示例技能"})</upstore></pet_cot>' +
  '<upstore>add("C1",{"4":"振奋"}) addSkill("C1",{"name":"飞跃"}) add("C2",{"4":"越界"}) addSkill("B1",{"name":"越界"})</upstore>';

beforeEach(() => {
  vi.useFakeTimers();
  useSettings.setState({ apiRoutes: {}, textUseSharedApi: true, api: { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock' } });
  usePetEvo.setState({ petUseSharedApi: true, settings: { ...pets.settings, enabled: true, entries: [], frequency: 1 } });
  useCharacters.setState({ characters: {} });
  useItems.setState({ items: [mat] });
  useNpc.setState({ npcs: Object.fromEntries(['C1', 'C2'].map(id => [id, {
    ...defaultNpcRecord(id), name: id === 'C1' ? '小青' : '小白', npcTag: '宠物', onScene: true, status: '正常',
  }])) });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  useItems.setState(inventory);
  usePetEvo.setState(pets);
  useSettings.setState(settings);
});

function setup() {
  let turn = 7, sequence = 0;
  const currentTurn = () => turn;
  const ctx = {
    ...createNpcShortCommands(currentTurn), currentTurn,
    evolutionTurn(at = turn, phase?: string) {
      const serial = phase ? ++sequence : 0;
      const latest = () => !phase || sequence === serial;
      return { turn: at, latest, current: () => turn === at && latest() };
    },
    setPetPhaseRunning: vi.fn(), setPetPhaseLog: vi.fn(), onAccepted: vi.fn(),
  };
  const show = vi.fn();
  const chat = vi.spyOn(helpers, 'petChatCompletion').mockResolvedValue(answer);
  const controller = createPetCultivation(ctx, show);
  controller.openCultivateFor(live().C1);
  return { ...controller, ...createPetEvolution(ctx), ...ctx, chat,
    view: () => show.mock.calls.at(-1)?.[0], expire: () => { turn++; } };
}

function scheduled(text: string, changes: Partial<EvolutionContext> = {}) {
  const { report, controls } = createEvolutionBudget(7, 1, vi.fn(), () => true);
  const schedule: EvolutionContext = { ...controls, latest: text, raw: text, smart: true, plan: new Set(), ...changes };
  return { schedule, report };
}

function enablePresetRoster() {
  useNpc.getState().upsertNpc('C2', { name: '房檐外的那只猫', personality: '不会发送这段猫咪设定' });
  usePetEvo.setState({ settings: { ...pets.settings, enabled: true, frequency: 2, entries: [{
    identifier: 'roster', name: '名单', enabled: true, role: 'system',
    content: '{{character_id}} {{existing_character_ids}} {{onscreen_characters}} {{offscreen_biographies}}',
  }] } });
}

it('合并演化遵守独立频率，单只手动更新不应改到另一只宠物或主角', async () => {
  const ctx = setup();
  enablePresetRoster();
  await ctx.runPetEvolutionPhase('巡查');
  expect(ctx.chat).not.toHaveBeenCalled();
  await ctx.runPetEvolutionPhaseCore('巡查', 'C1');
  expect(ctx.chat.mock.calls[0].join('\n')).not.toMatch(/房檐外的那只猫|不会发送这段猫咪设定/);
  expect(live().C1.status).toBe('振奋');
  expect(live().C2.status).toBe('正常');
  const characters = useCharacters.getState().characters;
  expect(characters.C1.skills.map(s => s.name)).toEqual(['飞跃']);
  expect(characters.B1).toBeUndefined();
});

it('有可信跳过信号且未出现宠物时不调用模型，也不推进成功记录', async () => {
  const ctx = setup();
  const { report, schedule } = scheduled('茶楼里人声鼎沸。');
  await ctx.runPetEvolutionPhase(schedule.latest, false, schedule);
  expect(report).toMatchObject({ used: 0, skipped: ['pet'], lastAppliedTurn: {} });
  expect(ctx.chat).not.toHaveBeenCalled();
});

it('单宠按需演化只发一份档案，不重复检查频率，越权扣款、状态和主人的数值指令全部隔离', async () => {
  const ctx = setup();
  enablePresetRoster();
  const { report, schedule } = scheduled('我给小青喂过了灵果。');
  const owner = { ...defaultNpcRecord('C3'), name: '猫主人', mp: 50 };
  useNpc.getState().upsertNpc('C3', owner);
  useNpc.getState().upsertNpc('C1', { ownerId: 'C3' });
  const money = useItems.getState().currency;
  ctx.chat.mockResolvedValueOnce(answer + '\n<state>\nmp.C3 -= 10\ncurrency.乐园币 -= 18\n' +
    'addStatus("C2",{"name":"越界"})\nconsumeItem({"itemId":"I1","quantity":1})\n</state>');
  await ctx.runPetEvolutionPhase(schedule.latest, false, schedule);
  expect(ctx.chat).toHaveBeenCalledOnce();
  expect(ctx.chat.mock.calls[0].join('\n')).not.toMatch(/房檐外的那只猫|不会发送这段猫咪设定/);
  expect(report).toMatchObject({ used: 1, calls: { pet: 1 }, lastAppliedTurn: { pet: 7 } });
  expect(live().C1.status).toBe('振奋');
  expect(live().C2.status).toBe('正常');
  expect(live().C2.statusEffects ?? []).toEqual([]);
  expect(live().C3.mp).toBe(50);
  expect(useItems.getState().items[0].quantity).toBe(2);
  expect(useItems.getState().currency).toEqual(money);
});

it.each([{ smart: false }, { plan: undefined }])('智能关闭或信号不可靠时保留原有合批范围 %j', async changes => {
  const ctx = setup();
  const { schedule } = scheduled('茶楼里人声鼎沸。', changes);
  await ctx.runPetEvolutionPhase(schedule.latest, false, schedule);
  expect(ctx.chat.mock.calls[0][1]).toContain('小青');
  expect(ctx.chat.mock.calls[0][1]).toContain('小白');
});

it('已用完本轮预算时不发送，未应用的目标不推进，手动更新仍可执行', async () => {
  const ctx = setup();
  const { schedule, report } = scheduled('小青跳上屋顶。');
  schedule.take('npc', '测试先使用一次');
  await ctx.runPetEvolutionPhase(schedule.latest, false, schedule);
  expect(ctx.chat).not.toHaveBeenCalled();
  expect(report).toMatchObject({ blocked: ['pet'], lastAppliedTurn: {} });
  expect(live().C1.status).toBe('正常');
  await ctx.runPetEvolutionPhaseCore(schedule.latest, 'C1');
  expect(ctx.chat).toHaveBeenCalledOnce();
  expect(live().C1.status).toBe('振奋');
});

it('自动请求期间归属改变后不更新宠物或成功回合', async () => {
  const ctx = setup();
  const { schedule, report } = scheduled('小青跳上屋顶。');
  const pending = ctx.runPetEvolutionPhase(schedule.latest, false, schedule);
  useNpc.getState().upsertNpc('C1', { ownerId: 'C9' });
  await pending;
  expect(report).toMatchObject({ used: 1, lastAppliedTurn: {} });
  expect(live().C1.status).toBe('正常');
});

it('培养单宠时预设的角色列表也只包含选中的宠物', async () => {
  const ctx = setup();
  enablePresetRoster();
  await ctx.runPetCultivation('力量', materials);
  expect(ctx.chat.mock.calls[0].join('\n')).not.toMatch(/房檐外的那只猫|不会发送这段猫咪设定/);
});

it('上一轮宠物演化迟到不能写档，也不能提前关闭新请求的进度', async () => {
  const ctx = setup();
  let done!: (reply: string) => void;
  ctx.chat.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
  const old = ctx.runPetEvolutionPhase('先前');
  ctx.chat.mockResolvedValueOnce('<state/>');
  const next = ctx.runPetEvolutionPhase('当前');
  done(answer);
  await Promise.all([old, next]);
  expect(live().C1.status).toBe('正常');
  expect(ctx.setPetPhaseRunning.mock.calls).toEqual([[true], [true], [false]]);
});

it.each([{ archived: true }, { frozenAt: 0 }, { frozenAt: 7 }])(
  '已封存的羁绊宠物不参与自动或手动演化，回复与采纳时同样复核 %j', async blocked => {
    const ctx = setup();
    const freeze = () => useNpc.getState().upsertNpc('C1', { onScene: false, isBond: true, ...blocked });
    await ctx.runPetCultivation('力量', materials);
    const pending = ctx.runPetEvolutionPhase('归档前');
    freeze();
    await pending;
    ctx.acceptPetCultivation();
    expect(live().C1.status).toBe('正常');
    expect(useCharacters.getState().characters.C1).toBeUndefined();
    expect(useItems.getState().items[0].quantity).toBe(2);
    useNpc.getState().upsertNpc('C2', { onScene: false, isFriend: true, ...blocked });
    ctx.chat.mockClear();
    await ctx.runPetEvolutionPhase('归档后');
    expect(await ctx.runPetEvolutionPhaseCore('归档后', 'C1')).toBe(false);
    expect(ctx.chat).not.toHaveBeenCalled();
  });

it.each([true, false])('切换宠物或同一只重掷时，旧请求迟到不能替换新提案，切换=%s', async switchPet => {
  const ctx = setup();
  let resolve!: (reply: string) => void;
  ctx.chat.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const pending = ctx.runPetCultivation('耐力', materials);
  if (switchPet) {
    ctx.closeCultivate();
    ctx.openCultivateFor(live().C2);
  }
  const second = '<upstore>add("' + (switchPet ? 'C2' : 'C1') + '",{"4":"轻快"})</upstore>';
  ctx.chat.mockResolvedValueOnce(second);
  await ctx.runPetCultivation('敏捷', []);
  resolve(answer);
  await pending;
  expect(ctx.view().result).toEqual(second);
  ctx.acceptPetCultivation();
  expect(live().C1.status).toBe(switchPet ? '正常' : '轻快');
  expect(live().C2.status).toBe(switchPet ? '轻快' : '正常');
  expect(useItems.getState().items[0].quantity).toBe(2);
});

it('采纳只按生成时的材料扣一次，保留目标的正式更新并剔除推演示例', async () => {
  const ctx = setup();
  const picked = [{ ...materials[0] }];
  await ctx.runPetCultivation('力量', picked);
  picked[0].qty = 2;
  ctx.acceptPetCultivation();
  ctx.acceptPetCultivation();
  expect(ctx.onAccepted).toHaveBeenCalledOnce();
  expect(live().C1.status).toBe('振奋');
  expect(live().C2.status).toBe('正常');
  expect(useCharacters.getState().characters.C1.skills.map(s => s.name)).toEqual(['飞跃']);
  expect(useItems.getState().items[0].quantity).toBe(1);
});

it.each(['空标签', '重复现有状态', '无关角色', '停止或换世界', '宠物离世', '库存变化', '材料用尽', '未扣除', '扣除后抛错'])(
  '培养遇到%s不会扣除材料或保留部分提升', async failure => {
    const ctx = setup();
    if (failure === '空标签') ctx.chat.mockResolvedValueOnce('<state/>');
    if (failure === '重复现有状态') {
      useNpc.setState({ npcs: { ...live(), C1: { ...live().C1, updatedAt: 1 } } });
      ctx.chat.mockResolvedValueOnce('<upstore>add("C1",{"4":"正常"})</upstore>');
    }
    if (failure === '无关角色') ctx.chat.mockResolvedValueOnce('<upstore>add("C2",{"4":"越界"})</upstore>');
    await ctx.runPetCultivation('力量', materials);
    if (failure === '停止或换世界') ctx.expire();
    if (failure === '宠物离世') useNpc.getState().upsertNpc('C1', { isDead: true });
    if (failure === '库存变化') useItems.setState({ items: [{ ...mat, equipped: true }] });
    if (failure === '材料用尽') useItems.setState({ items: [] });
    if (failure === '未扣除') useItems.setState({ consumeItem: () => {} });
    if (failure === '扣除后抛错') useItems.setState({ consumeItem: (id, qty) => {
      inventory.consumeItem(id, qty);
      throw Error('模拟写入失败');
    } });
    ctx.acceptPetCultivation();
    expect(ctx.onAccepted).not.toHaveBeenCalled();
    expect(ctx.view()?.error).toBeTruthy();
    expect(live().C1.status).toBe('正常');
    expect(live().C2.status).toBe('正常');
    expect(useCharacters.getState().characters).toEqual({});
    if (failure === '材料用尽') expect(useItems.getState().items).toEqual([]);
    else expect(useItems.getState().items[0].quantity).toBe(2);
  });
