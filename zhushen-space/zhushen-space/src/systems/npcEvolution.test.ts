import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createEvolutionBudget } from './evolutionSchedule';
import { reconcileScenePresence } from './narrativeVitals';
import { resolveNpcPresence } from './npcPresence';
import { npcBatchBlocks, npcFocusJobs } from './npcBatch';
import { useCharacters } from '../store/characterStore';
import { defaultNpcRecord, useNpc, type NpcRecord } from '../store/npcStore';
import { extractNpcPresetFromJson, useNpcEvo } from '../store/npcEvoStore';
import { usePetEvo } from '../store/petEvoStore';
import { useSettings } from '../store/settingsStore';
import { createNpcEvolution } from './npcEvolution';
import * as helpers from './npcEvolutionHelpers';
import { computeFocusList, gateFocusIds, maybeAskCleanup, maybePurgeDead } from './npcEvolutionRoster';
import { createNpcShortCommands } from './npcShortCommands';
import { readNpcReply } from './npcReply';
import { sceneInstruction } from './npcScene';
import { requestObservation } from './useNpcActions';
import * as gate from './rosterGate';
import * as audit from './evoGuard';

import { generationLog } from './generationDiagnostics';
import { migrateOldStory } from './oldStory';
import { currentSettings, currentPrompts } from './retiredConfig';
import { extractItemPresetFromJson, useItems } from '../store/itemStore';
import { transferOwnedItem } from './ownedTransfer';
import { lkNpcField, useLocks } from '../store/lockStore';
import { archiveField, PRIVATE_ARCHIVE_FIELDS, privateArchiveRule } from './privateArchive';
import { PRIVATE_COLS } from './privateCols';

const settings = useSettings.getState(), pets = usePetEvo.getState(), phase = useNpcEvo.getState();
const npc = (id: string, extra: Partial<NpcRecord> = {}) =>
  ({ ...defaultNpcRecord(id), name: '守卫' + id, onScene: false, status: '正常', ...extra });
const live = () => useNpc.getState().npcs;
function schedule(values: Partial<typeof phase.settings.scheduling>) {
  const current = useNpcEvo.getState().settings;
  useNpcEvo.setState({ settings: { ...current, scheduling: { ...current.scheduling, ...values } } });
}
const reply = '<upstore>add("C1",{"4":"疲倦"})</upstore>';

function runtime() {
  let turn = 7, sequence = 0;
  const currentTurn = () => turn;
  const guard = (at = turn, key?: string) => {
    const token = key ? ++sequence : sequence;
    const latest = () => token === sequence;
    return { turn: at, current: () => latest() && turn === at, latest };
  };
  const setNpcPhaseLog = vi.fn();
  return {
    ...createNpcEvolution({ ...createNpcShortCommands(currentTurn), currentTurn, evolutionTurn: guard,
      setNpcPhaseLog, setNpcPhaseRunning: vi.fn(), setCleanupNpcs: vi.fn() }),
    guard, setNpcPhaseLog, advance: () => { turn++; },
  };
}

beforeEach(() => {
  useSettings.setState({ apiRoutes: {}, textUseSharedApi: true, api: { ...settings.api, baseUrl: 'https://local.test', apiKey: 'mock' } });
  usePetEvo.setState({ settings: { ...pets.settings, enabled: true } });
  useNpcEvo.setState({ npcUseSharedApi: true, settings: { ...phase.settings, enabled: true, strategy: 'A',
    entries: [{ identifier: 'demo', enabled: true, role: 'system', name: '测试', content: '核对人物' }], frequency: 1 } });
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: { C1: npc('C1', { onScene: true, kitDone: true }) } });
  vi.spyOn(helpers, 'npcChatCompletion').mockResolvedValue(reply);
});
afterEach(() => {
  vi.restoreAllMocks();
  generationLog.clear();
  useNpcEvo.setState(phase);
  usePetEvo.setState(pets);
  useSettings.setState(settings);
});

it('已归档好友、冻结对象和独立演化的宠物不占用名额，宠物演化关闭后仍可由 NPC 调度', () => {
  useNpc.setState({ npcs: {
    C1: npc('C1', { archived: true, isFriend: true }),
    C2: npc('C2', { frozenAt: 0, isFriend: true }),
    C3: npc('C3', { npcTag: '宠物', isFriend: true }),
    C4: npc('C4', { isFriend: true, lastEvolvedTurn: 2 }),
  } });
  schedule({ friendsPerTurn: 1, offSceneQuota: 0 });
  expect(computeFocusList(new Set(), 7, '')).toEqual(['C4']);
  schedule({ targetMode: 'manual', manualFocusIds: ['C1', 'C2', 'C3', 'C4'] });
  expect(computeFocusList(new Set(['C2']), 7, '')).toEqual(['C4']);
  usePetEvo.setState({ settings: { ...pets.settings, enabled: false } });
  expect(computeFocusList(new Set(), 7, '')).toEqual(['C3', 'C4']);
});

it('独立宠物只提供核对用的身份，沿用原编号及别名，不占用新人物编号', async () => {
  const pet = npc('C9', { name: '雪团', extra: { 别名: '小白' }, npcTag: '宠物', ownerId: 'C1', background: '旧日身世' });
  useNpc.getState().upsertNpc('C9', pet);
  const vars = helpers.buildNpcVars('');
  expect(vars.next_available_npc_id).toBe('C10');
  expect(vars.offscreen_biographies).not.toContain('旧日身世');
  expect(sceneInstruction(live())).toContain('C9 雪团/小白 宠物 主人C1');
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C10 = {n:"小白",r:"一阶|旅人",tag:"土著"}</state><upstore>add("C10",{"4":"化成人形"})</upstore>');
  await runtime().runNpcEvolutionForTarget('', '雪团化形后自称小白。', new Set(), undefined, undefined, true);
  expect(Object.keys(live())).toEqual(['C1', 'C9']);
  expect(live().C9).toMatchObject({ name: '雪团', npcTag: '宠物', ownerId: 'C1', status: '正常' });
  usePetEvo.setState({ settings: { ...pets.settings, enabled: false } });
  expect(helpers.buildNpcVars('').offscreen_biographies).toContain('旧日身世');
});

it('同一回复重复建档只保留有明确主人的召唤物，已有角色被收服时保留原编号', async () => {
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C2 = {n:"金羽",r:"一阶|化形人"}\nnpc.G1 = {n:"金羽",tag:"召唤物",ow:"B1",bg:"长期契约"}\n' +
    'character.C1.npcTag = "宠物"\ncharacter.C1.owner = "B1"</state>' +
    '<upstore>add("C2",{"4":"重复档"})\nadd("G1",{"4":"警戒"})</upstore>');
  await runtime().runNpcEvolutionForTarget('C1', '你收服守卫，长期契约的金羽化形。', new Set(), undefined, undefined, true);
  expect(Object.keys(live())).toEqual(['C1', 'G1']);
  expect(live().C1).toMatchObject({ name: '守卫C1', npcTag: '宠物', ownerId: 'B1', kitDone: true });
  expect(live().G1).toMatchObject({ name: '金羽', npcTag: '召唤物', ownerId: 'B1', status: '警戒' });
});

it('旧演化合并骨架、短指令和编号列过滤临时召唤，不漏建召唤师和长期伙伴', async () => {
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C2 = {n:"苏木",r:"一阶|召唤师"}\nnpc.G1 = {n:"骨兵",tag:"召唤物",ow:"C2"}\n' +
    'npc.C3 = {n:"镜光",r:"一阶|临时召唤物"}\nnpc.G4 = {n:"墨羽",tag:"召唤物",ow:"C2",bg:"长期契约"}\n' +
    'character.G1.status = "仅持续三回合"</state><upstore>add("G2",{"1":"幻狼","2":"一阶|召唤物","4":"两回合后消散"})\n' +
    'add("G1",{"3":"听从命令"})\naddSkill("G1",{"name":"骨刺"})\nadd("C3",{"4":"警戒"})</upstore>');
  await runtime().runNpcEvolutionForTarget('', '苏木召唤了骨兵和幻狼，身旁站着墨羽。', new Set(), undefined, undefined, true);
  expect(Object.keys(live())).toEqual(['C1', 'C2', 'G4']);
  expect(live().C2.name).toBe('苏木');
  expect(live().G4).toMatchObject({ name: '墨羽', npcTag: '召唤物', ownerId: 'C2' });
  expect(useCharacters.getState().characters.G1).toBeUndefined();
});

it('旧预设只用 add 也保留 NPC 的宠物归属，已建档单位的临时状态仍可更新', async () => {
  usePetEvo.setState({ settings: { ...pets.settings, enabled: false } });
  const send = vi.mocked(helpers.npcChatCompletion);
  send.mockResolvedValueOnce('<upstore>add("G2",{"1":"夜羽","类别":"召唤物","主人":"C1"})</upstore>');
  await runtime().runNpcEvolutionForTarget('', '守卫的召唤物夜羽飞来。', new Set(), undefined, undefined, true);
  expect(live().G2).toMatchObject({ name: '夜羽', npcTag: '召唤物', ownerId: 'C1' });
  send.mockResolvedValueOnce('<upstore>add("G2",{"4":"仅持续三回合"})</upstore>');
  await runtime().runNpcEvolutionForTarget('G2', '夜羽这次仅持续三回合。', new Set(), undefined, undefined, true);
  expect(live().G2).toMatchObject({ name: '夜羽', ownerId: 'C1', status: '仅持续三回合' });
});

it('自动清理不会删除冻结和已归档的记录，也不建议清理已离开的世界', () => {
  useNpc.setState({ npcs: {
    C1: npc('C1', { archived: true, isDead: true, deadTurn: 1 }),
    C2: npc('C2', { frozenAt: 1, isDead: true, deadTurn: 1 }),
    C3: npc('C3', { frozenAt: 0, lastSeenTurn: 1 }),
  } });
  schedule({ autoPurgeDead: true, deadPurgeDelay: 2, cleanupEnabled: true, cleanupCycle: 2 });
  const ask = vi.fn();
  maybePurgeDead(10);
  maybeAskCleanup(10, ask);
  expect(Object.keys(live())).toEqual(['C1', 'C2', 'C3']);
  expect(ask).not.toHaveBeenCalled();
});

it.each([{ archived: true }, { frozenAt: 0 }, { name: '另一名守卫' }, { isDead: true }])(
  '等待单个 NPC 回复期间角色变更 %o，原回复不得更新', async patch => {
    const pending = runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set());
    useNpc.getState().upsertNpc('C1', patch);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(live().C1.status).toBe('正常');
  });

it('指定已死亡角色默认不发请求，遗物仍可正常转移，显式复活后能继续更新', async () => {
  const before = useItems.getState();
  const key = { id: 'I_C9_01', name: '柜门钥匙', category: '重要物品', gradeDesc: '白色', effect: '', quantity: 1, equipped: false, addedAt: 0 };
  useNpc.setState({ npcs: { C9: npc('C9', { isDead: true, status: '已死亡', onScene: true, items: [key] }) } });
  const run = () => runtime().runNpcEvolutionForTarget('C9', '检查门锁。', new Set());
  await expect(run()).rejects.toMatchObject({ name: 'AbortError' });
  expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  try {
    transferOwnedItem({ from: 'C9', to: 'B1', itemId: key.id, name: key.name, quantity: 1 });
    expect(live().C9.items).toHaveLength(0);
    expect(useItems.getState().items.some(i => i.name === key.name)).toBe(true);
  } finally { useItems.setState(before, true); }
  useNpc.getState().upsertNpc('C9', { isDead: false, deadTurn: undefined });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<upstore>add("C9",{"4":"开锁完毕"})</upstore>');
  await run();
  expect(live().C9).toMatchObject({ status: '开锁完毕', isDead: false });
});

it('允许调度已死亡角色时，普通状态和短指令不能覆盖死亡文本，明确死亡描述及其他列可更新', async () => {
  schedule({ skipDead: false });
  const run = () => runtime().runNpcEvolutionForTarget('C1', '守卫已经阵亡，确认身份。', new Set());
  const respond = (reply: string) => vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply);
  respond('<upstore>add("C1",{"4":"已死亡"})</upstore>');
  await run();
  expect(live().C1).toMatchObject({ isDead: true, status: '已死亡' });
  respond('<upstore>add("C1",{"4":"开锁完毕","15":12})</upstore><state>character.C1.status = "正常"</state>');
  await run();
  expect(live().C1).toMatchObject({ isDead: true, status: '已死亡', favor: 12 });
  const merge = useNpc.persist.getOptions().merge!;
  expect(merge({ npcs: live() }, useNpc.getState()).npcs.C1.isDead).toBe(true);
  respond('<state>character.C1.status = "确认阵亡，遗物已交还"</state>');
  await run();
  expect(live().C1).toMatchObject({ isDead: true, status: '确认阵亡，遗物已交还' });
  const stale = run();
  useNpc.getState().upsertNpc('C1', { isDead: false, status: '已复活' });
  await expect(stale).rejects.toMatchObject({ name: 'AbortError' });
  expect(live().C1).toMatchObject({ isDead: false, status: '已复活' });
});

it('逐人演化忽略思考示例，只有推演或截断时不登记演化回合', async () => {
  const run = () => runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set());
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<npc_cot>' + reply);
  await expect(run()).rejects.toThrow(/未收到完整/);
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<think>' + reply + '</think><state/>');
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C1.lastEvolvedTurn).toBe(7);
});

it('C9 唯一状态行是副职业，保留后续天赋和技能，下一轮能看到原进度', async () => {
  useNpc.setState({ npcs: { C9: npc('C9', { name: '安娜', onScene: true }) } });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>\nca.C9.lockcraft = 新手/15\n</state>\n<upstore>\n' +
    'addTalent("C9",{"name":"天生敏锐","rarity":"D"})\naddSkill("C9",{"name":"快速拆卸"})\n</upstore>');
  const run = () => runtime().runNpcEvolutionForTarget('C9', '安娜拆下锁芯。', new Set());
  expect(await run()).toBe(3);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(useCharacters.getState().characters.C9).toMatchObject({
    subProfessions: [{ name: '巧手', tier: '新手', progress: 15 }],
    traits: [{ name: '天生敏锐' }], skills: [{ name: '快速拆卸' }],
  });
  expect(helpers.serializeNpcSnapshot(live().C9)).toContain('巧手 新手/15');
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<state>ca.C9.巧手.p += 90</state>');
  expect(await run()).toBe(1);
  expect(useCharacters.getState().characters.C9.subProfessions).toMatchObject([{ name: '巧手', tier: '新手', progress: 99 }]);
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<state>ca.C9.lockcraft.t = 熟练\nca.C9.lockcraft.p = 12\nca.C9.巧手.p -= 5</state>');
  expect(await run()).toBe(3);
  expect(useCharacters.getState().characters.C9.subProfessions).toMatchObject([{ name: '巧手', tier: '熟练', progress: 7 }]);
});

it('NPC 只为同轮实际建档的新角色记副职业，未知编号不能生成空档', async () => {
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>ca.C9.appraisal = 新手/12\nca.C10.stealth = 大师/90</state><upstore>add("C9",{"1":"安南|男"})</upstore>');
  await runtime().runNpcEvolutionForTarget('', '安南走来鉴定了短剑。', new Set(), undefined, undefined, true);
  expect(useCharacters.getState().characters.C9.subProfessions).toMatchObject([{ name: '鉴定', tier: '新手', progress: 12 }]);
  expect(useCharacters.getState().characters.C10).toBeUndefined();
  expect(live().C10).toBeUndefined();
});

it('不合规副职业会说明原因，只有无效行不登记成功，后面有合法技能则保留', () => {
  const report = vi.fn();
  const read = (text: string) => readNpcReply(text, 'NPC C1 重点演化', { before: live(), target: 'C1', narrative: '' }, report);
  const invalid = '<state>ca.C1.lockcraft = 新手/100</state>';
  expect(() => read(invalid)).toThrow(/副职业/);
  const valid = '<upstore>addSkill("C1",{"name":"拆卸"})</upstore>';
  const repaired = read(invalid + valid);
  expect(repaired).toContain(valid);
  expect(repaired).not.toContain('lockcraft');
  expect(report).toHaveBeenCalledWith([expect.stringContaining('副职业')]);
  expect(() => read('<state>ca.C1.lockcraft = 新手/12; ca.C1.cooking = 大师/15</state>' + valid)).toThrow(/混入/);
});

it('同场副职业只写对应角色，不执行越权、思考或档案字符串中的指令', async () => {
  const { run } = smartB();
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<think><state>ca.C1.stealth = 专家/39</state></think>' +
    '<npc id="C1"><state>ca.B1.cooking = 大师/80\nca.C2.oratory = 新手/12\nca.C1.firstaid = 新手/8</state></npc>' +
    '<npc id="C2"><upstore>add("C2",{"4":"笔记 ca.C2.cooking = 专家/80"})</upstore></npc>');
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  const chars = useCharacters.getState().characters;
  expect(chars.C1.subProfessions).toMatchObject([{ name: '急救', tier: '新手', progress: 8 }]);
  expect(chars.B1).toBeUndefined();
  expect(chars.C2?.subProfessions).toBeUndefined();
  expect(live().C2.status).toContain('笔记');
});

it('合并演化期间同编号角色被替换，旧回复不写入新人档案', async () => {
  const pending = runtime().runNpcEvolutionPhase('守卫赶路。');
  useNpc.setState({ npcs: { C1: npc('C1', { name: '新角色' }) } });
  await pending;
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1.status).toBe('正常');
});

it('已停止的预筛结果不生成审计提示或后续演化', async () => {
  schedule({ evoGateMode: 'ai', evoGateForceFullEvery: 0 });
  vi.spyOn(gate, 'runRosterGate').mockResolvedValue({ ok: false, selected: new Set(), rawNames: [], raw: '', error: '超时' });
  const report = vi.spyOn(audit, 'reportConsistency');
  const ctx = runtime();
  const pending = gateFocusIds(['C1'], '守卫赶路。', new Set(), 7, ctx.guard().current);
  ctx.advance();
  expect(await pending).toEqual([]);
  expect(report).not.toHaveBeenCalled();
});

it('离开回合后返回的即时观测不得写到本轮面板', async () => {
  const ctx = runtime();
  vi.mocked(helpers.npcChatCompletion).mockResolvedValue('夜色降临，我点起灯。');
  const pending = requestObservation('C1', ctx.guard());
  ctx.advance();
  expect(await pending).toBeUndefined();
});


const summary = '左小腿划伤已感染（灰紫肿胀、黄黑脓血），低烧虚弱；态度由敌对转为戒备性求助';
const compact = '- 马洛｜Lv.2｜一阶｜灰石村巡路民兵：' + summary;

it.each(['A', 'B'] as const)('NPC %s 可按中文人物简表建档，不代执行主角和背包说明', async strategy => {
  const { run, report } = smartB('巡路民兵马洛拖着伤腿赶到。', '待判', 1);
  useNpcEvo.getState().setSettings({ strategy });
  useNpc.setState({ npcs: {} });
  const mixed = '<state>\n时间结算：+170分钟｜任务世界时间：四方世界·第一日 16:05\n当前位置：四方世界·边境林道\n' +
    '天赋·复制：唯一槽位空置（0/1）\n世界之源：0%（本回合+0%）\n</state>\n' +
    '<upstore>\n【获得】\n- 铁短剑\n【转移】\n- 羊皮水囊 → 已抛予马洛\n【情报】\n- 车夫已死亡\n【人物】\n' + compact + '\n</upstore>';
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(strategy === 'A' ? mixed : '以下是本轮变动\n【人物】\n' + compact + '\n以上。');
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls[0][5]).toBe(strategy === 'A' ? 'NPC 整体演化' : 'NPC 新人物演化');
  expect(report.lastAppliedTurn.npc).toBe(7);
  expect(Object.keys(live())).toEqual(['C1']);
  expect(live().C1).toMatchObject({ name: '马洛', status: summary, onScene: true, lastEvolvedTurn: 7 });
  expect(live().C1.realm).toContain('灰石村巡路民兵');
});

it.each([
  '<state>add("C1",{"4":"失眠"})</state>',
  '本轮只有一项变化。\n<upstore>character.C1.status = "失眠"</upstore>\n更新完毕。',
  '<upstore>add("C1",{"4":"失眠"})</state>',
  'C1｜状态｜失眠',
  'C1.状态 = 失眠',
  '<state>character.C1.status = “失眠”</state>',
  '<upstore>add("C1",{"状态":"失眠"})</upstore>',
  '【人物】\n- C1 状态：失眠',
  '<state>状态：失眠</state><upstore>无变化</upstore>',
])('NPC 单人兼容指令块错位、首尾说明或中文状态行 %s', async raw => {
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(raw);
  await runtime().runNpcEvolutionForTarget('C1', '守卫一夜没有合眼。', new Set());
  expect(live().C1.status).toBe('失眠');
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
});

it('NPC 简表只跟唯一姓名，不将旧等级说明覆盖当前档案', async () => {
  useNpc.setState({ npcs: { C1: npc('C1', { name: '马洛', realm: '二阶·Lv.15|医师' }) } });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('【人物】\n' + compact);
  await runtime().runNpcEvolutionForTarget('C1', '马洛受伤了。', new Set());
  expect(live().C1).toMatchObject({ name: '马洛', realm: '二阶·Lv.15|医师', status: summary });
});

it('NPC 简表不会把名字不符、示例和指令文本当角色资料', async () => {
  for (const input of ['C2 状态：失眠', '例如\n' + compact, compact, 'C1 状态：轻伤，de("C2")',
    'C1 状态：周围安静，character.C1.stats.favor = 88', '<npc_cot>' + compact + '</npc_cot>']) {
    vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(input);
    await expect(runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set())).rejects.toThrow();
    expect(live().C1.status).toBe('正常');
    expect(live().C1.lastEvolvedTurn).not.toBe(7);
  }
});

it('NPC 简表与既有完整指令并列时，不以不明对象覆写目标', async () => {
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<upstore>add("C1",{"4":"照常巡逻"})\n【人物】\n' + compact + '</upstore>');
  await runtime().runNpcEvolutionForTarget('C1', '守卫赶路。', new Set());
  expect(live().C1.status).toBe('照常巡逻');
  expect(live().C2).toBeUndefined();
});

const gathering = '青衣点了点头。白露应了一声。';
const people = 'C1:stay,C2:stay';
const packed = '<npc id="C1">' + reply + '</npc>\n<npc id="C2"><state/></npc>';
function smartB(narrative = gathering, presence = people, limit = 0) {
  useNpcEvo.getState().setSettings({ strategy: 'B' });
  schedule({ targetMode: 'auto', friendsPerTurn: 0, offSceneQuota: 0, defaultFreqInterval: 1, evoGateMode: 'ai' });
  useNpc.setState({ npcs: {
    C1: npc('C1', { name: '青衣', onScene: true }), C2: npc('C2', { name: '白露', onScene: true }),
    C3: npc('C3', { name: '远方朋友', onScene: false, background: '隐藏哨标' }),
  } });
  const { controls, report } = createEvolutionBudget(7, limit, vi.fn(), () => true);
  const context = { ...controls, latest: narrative, raw: narrative, presence, smart: true };
  const rt = runtime();
  return { report, context, rt, run: () => rt.runNpcEvolutionPhase(narrative, false, context) };
}

const handoff = '青衣把羊皮水囊递给白露，白露接过收好。';

it.each(['整体', '单人', '同场分段'])('私密档案在%s演化中只回传目标档案，嵌套对象增量入库', async mode => {
  const { run, rt } = smartB();
  if (mode === '整体') useNpcEvo.getState().setSettings({ strategy: 'A' });
  const api = useNpc.getState();
  api.upsertNpc('C1', { gender: '女', age: '26岁', kitDone: true, extra: { '8': '原有列', '22': '10' },
    privateArchive: { 关系定位: '同盟', 私密记录: '本人旧档', 亲密次数: 3 } });
  api.upsertNpc('C2', { gender: '男', age: '30岁', kitDone: true });
  api.upsertNpc('C3', { gender: '女', age: '22岁', privateArchive: { 私密记录: '非目标旧档' } });
  const send = vi.mocked(helpers.npcChatCompletion);
  send.mockImplementationOnce(async (_, _user, feature) => {
    const changes = '<upstore>add("C1",{"4":"值夜","私密档案":{"亲密次数":4,"私密记录":"本人新档"}})\n' +
      'add("C1",{"私密档案":{"羞耻度":0}})</upstore>';
    return feature === 'group' ? '<npc id="C1">' + changes + '</npc><npc id="C2"><state/></npc>' : changes;
  });
  if (mode === '单人') await rt.runNpcEvolutionForTarget('C1', gathering, new Set());
  else await run();
  const [system, user] = send.mock.calls[0];
  expect(system).toContain(privateArchiveRule('regular', gathering));
  expect(system).toContain('本人旧档');
  expect(system + user).not.toContain('非目标旧档');
  expect(helpers.serializeNpcSnapshot(live().C1)).not.toMatch(/本人旧档|原有列/);
  expect(live().C1).toMatchObject({ status: '值夜', extra: { '8': '原有列', '22': '10' },
    privateArchive: { 关系定位: '同盟', 私密记录: '本人旧档\n本人新档', 亲密次数: 4, 羞耻度: 0 } });
  expect(live().C1.extra).not.toHaveProperty('私密档案');
  expect(live().C2.privateArchive).toBeUndefined();
});

function initialArchive(exclude: string[] = []) {
  const values: Record<string, string | number> = { 处女: '是', 身高: '170cm', 经验人数: 0, 沦陷百分比: 15, 关系定位: '初识' };
  return Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.filter(k => !exclude.includes(k)).map(k => [k, values[k] ?? (/次数|人数/.test(k) ? 0 : '测试人物的' + k)]));
}

it('新建角色先处理年龄短指令，再接收私密档案全部字段', async () => {
  const values = initialArchive();
  expect(Object.keys(values)).toHaveLength(96);
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>character.C9.age = "25岁"</state><upstore>add("C9",' +
    JSON.stringify({ '1': '安娜|女', 私密档案: values }) + ')</upstore>');
  await runtime().runNpcEvolutionForTarget('', '安娜走来。', new Set(), undefined, undefined, true);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C9.privateArchive).toEqual(values);
  expect(live().C9.extra).not.toHaveProperty('私密档案');
});

it.each(['A', 'B'] as const)('策略 %s 仅在首次回复创建完整档案，漏项直接撤销且不发补录请求', async strategy => {
  const { run, report } = smartB('林榆赶到了。', '待判');
  useNpcEvo.getState().setSettings({ strategy });
  useNpc.setState({ npcs: {} });
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C1 = {n:"林榆|女",r:"一阶·Lv.3|斥候"}\ncharacter.C1.age = "25岁"</state>' +
    '<upstore>add("C1",' + JSON.stringify({ 私密档案: initialArchive(['喜好']) }) + ')</upstore>');
  await expect(run()).rejects.toThrow(/私密档案/);
  expect(live()).toEqual({});
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][1]).toContain('填写全部 96 项私密档案');
  expect(report.used).toBe(1);
  expect(report.lastAppliedTurn.npc).toBeUndefined();
});

it.each([undefined, { ...initialArchive(), 喜好: '待补录' }, { ...initialArchive(), 喜好: '未知' }])('新角色整项缺失或字段使用占位时不留下半份人物记录', async archive => {
  const before = live();
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<upstore>add("C9",' +
    JSON.stringify({ '1': '安娜|女', 年龄: '25岁', 私密档案: archive }) + ')</upstore>');
  await expect(runtime().runNpcEvolutionForTarget('', '安娜走来。', new Set(), undefined, undefined, true)).rejects.toThrow(/私密档案/);
  expect(live()).toBe(before);
  expect(send).toHaveBeenCalledTimes(1);
});

it.each([
  '<upstore>add("C9",{"姓名":"安娜","性别":"女性","年龄":"16岁"})</upstore>',
  '<state>npc.C9 = {n:"安娜|女"}</state>',
])('女性人形新角色无论年龄均执行首建校验 %s', async reply => {
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply);
  await expect(runtime().runNpcEvolutionForTarget('', '安娜走来。', new Set(), undefined, undefined, true)).rejects.toThrow(/私密档案/);
  expect(live().C9).toBeUndefined();
  expect(send).toHaveBeenCalledTimes(1);
});

it('不适用私密档案的新角色在同一回复正常创建', async () => {
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<upstore>add("C9",{"1":"林江|男","年龄":"28岁"})\n' +
    'add("C6",{"1":"白雪|女","年龄":"30岁","类别":"宠物"})\nadd("C5",{"1":"灰羽|女","年龄":"35岁","形态":"兽形"})</upstore>');
  await runtime().runNpcEvolutionForTarget('', '林江、白雪和灰羽赶到。', new Set(), undefined, undefined, true);
  expect(send).toHaveBeenCalledTimes(1);
  for (const id of ['C5', 'C6', 'C9']) {
    expect(live()[id].lastEvolvedTurn).toBe(7);
    expect(live()[id].privateArchive).toBeUndefined();
  }
});

it.each(['17岁', '未知', ''])('女性人形新角色不因年龄（%s）跳过私密档案首建', async age => {
  const values = initialArchive();
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<upstore>add("C9",' +
    JSON.stringify({ '1': '安娜|女', 年龄: age, 私密档案: values }) + ')</upstore>');
  await runtime().runNpcEvolutionForTarget('', '安娜走来。', new Set(), undefined, undefined, true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(live().C9.privateArchive).toEqual(values);
});

it.each([
  { gender: '男', age: '23岁' },
  { gender: '女', age: '17岁', bodyType: '兽形' },
] as const)('不向非女性人形的角色写入或回传私密档案 %o', async patch => {
  useNpc.getState().upsertNpc('C1', patch);
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<upstore>add("C1",{"4":"守夜","私密档案":{"私密记录":"误写"},"初吻":"误写","8":"误写","19":"portrait","表性癖":"误写","淫纹":"误写"})</upstore>');
  await runtime().runNpcEvolutionForTarget('C1', gathering, new Set());
  expect(send.mock.calls[0][0]).not.toContain(privateArchiveRule('regular', gathering));
  expect(live().C1.status).toBe('守夜');
  expect(live().C1.privateArchive).toBeUndefined();
  expect(live().C1.extra).not.toHaveProperty('私密档案');
  expect(live().C1.extra).not.toHaveProperty('初吻');
  expect(live().C1.extra).not.toHaveProperty('8');
  expect(live().C1.extra).not.toHaveProperty('表性癖');
  expect(live().C1.extra).not.toHaveProperty('淫纹');
  expect(live().C1.imageTags).toBe('portrait');
});

it('初见同一回复的旧数字列、命名列与嵌套对象合并后一次校验，嵌套对象优先', async () => {
  const send = vi.mocked(helpers.npcChatCompletion);
  const values = { ...initialArchive(['性经验', '情欲值']), 初体验: '本人记录', 亲密次数: 2, 沦陷百分比: 0 };
  send.mockResolvedValueOnce('<upstore>add("C9",{"1":"安娜|女","年龄":"25岁","8":"旧列","22":12,"初体验":"旧值","性爱次数":4})\n' +
    'add("C9",' + JSON.stringify({ 私密档案: values }) + ')\n' +
    'add("C9",{"性爱次数":7,"初体验":"另一个旧值"})\n' +
    'add("C8",' + JSON.stringify({ '1': '白露|女', 年龄: '27岁', 私密档案: initialArchive() }) + ')</upstore>');
  await runtime().runNpcEvolutionForTarget('', '安娜和白露走来。', new Set(), undefined, undefined, true);
  expect(send).toHaveBeenCalledTimes(1);
  for (const id of ['C8', 'C9']) expect(Object.keys(live()[id].privateArchive ?? {})).toHaveLength(96);
  expect(live().C8.privateArchive).toEqual(initialArchive());
  expect(live().C9.privateArchive).toMatchObject({ 性经验: '旧列', 情欲值: 12, 初体验: '本人记录', 亲密次数: 2, 沦陷百分比: 0 });
  expect(live().C9.extra).toMatchObject({ '8': '旧列', '22': '12', 初体验: '本人记录', 性爱次数: '2' });
});

it('旧档更新明确列出缺键和占位，已知内容不重复填写', async () => {
  useNpc.getState().upsertNpc('C8', { name: '白露', gender: '女', age: '27岁', onScene: true,
    privateArchive: { ...initialArchive(['厌恶']), 关系定位: '旧识', 喜好: '待补录', 当前心事: '未知' } });
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<upstore>add("C8",{"17":"新变化","开发·乳部":15,"私密档案":{"喜好":"清早听潮","厌恶":"船舱里的霉味","当前心事":"担心夜潮冲走渔船"}})</upstore>');
  await runtime().runNpcEvolutionForTarget('C8', '白露在场。', new Set());
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0][0]).toContain('本轮必须逐项补齐 3 项（当前心事、喜好、厌恶）');
  expect(send.mock.calls[0][0]).not.toMatch(/"喜好":"待补录"|"当前心事":"未知"|未知处明确标为未知/);
  expect(live().C8.privateArchive).toMatchObject({ 关系定位: '旧识', 表性癖: '新变化', 胸部开发: 15,
    喜好: '清早听潮', 厌恶: '船舱里的霉味', 当前心事: '担心夜潮冲走渔船' });
});

it('所有旧私密列名与列号在正式演化中均落入合并后的对应字段', async () => {
  const values = Object.fromEntries(PRIVATE_COLS.map(col =>
    [col.key, col.num ? 5 : col.key === '贞操状态' ? '是' : '内容' + col.key]));
  const archive = initialArchive(PRIVATE_COLS.map(col => archiveField(col.key)!));
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<upstore>add("C9",' + JSON.stringify({ '1': '安娜|女', 年龄: '25岁', ...values, 私密档案: archive }) + ')</upstore>');
  await runtime().runNpcEvolutionForTarget('', '安娜走来。', new Set(), undefined, undefined, true);
  for (const col of PRIVATE_COLS) {
    const name = archiveField(col.key);
    expect(name).toBeTruthy();
    expect(archiveField(col.alias)).toBe(name);
    expect(live().C9.privateArchive?.[name!]).toBe(values[col.key]);
  }
});

it('旧版预设的性别分流和剧情门槛不推迟初次建档，女性格式、画像和字段说明仍保留', async () => {
  const rules = [
    { id: 'npc-columns-male', content: '## NPC第8列性经验详解（男性NPC）\n男性 NPC 第8列记录行为履历' },
    { id: 'npc-columns-female', content: '## NPC第8列性经验详解（女性NPC）\n女档格式' },
    { id: 'npc-columns-nsfw', content: '| 8 | 性经验 | 按当前目标性别读取对应性别专属规则：男 NPC 只参考男性 NPC 第8列专属规则 |\n| 19 | 画像提示 | 画像规则 |' },
    { id: 'npc-columns-private-extra', content: '## 女性私密补充字段\n**仅当目标为女性 NPC、且本轮正文确有性接触/身体开发剧情时**才维护；\n| 独特技巧 | 字段说明 |' },
  ];
  const preset = extractNpcPresetFromJson(JSON.stringify({ prompts: { npc: { rules } } }))!;
  useNpcEvo.getState().setPresetEntries(preset.entries, '旧预设');
  useNpc.getState().upsertNpc('C1', { gender: '女', age: '26岁' });
  await runtime().runNpcEvolutionForTarget('C1', gathering, new Set());
  const system = vi.mocked(helpers.npcChatCompletion).mock.calls[0][0];
  expect(system).toContain('女档格式');
  expect(system).toContain('画像规则');
  expect(system).toContain('字段说明');
  expect(system).toContain('首次建档必填');
  expect(system).toContain('96 个不同键');
  expect(system).not.toMatch(/男性 NPC 第8列|本轮正文确有性接触|正文有相应剧情才写|完整38项|次要女角待/);
});

it('私密档案锁定或玩家在请求期间修正时，回复不能覆盖旧值', async () => {
  const api = useNpc.getState();
  const key = lkNpcField('C1', 'privateArchive');
  api.upsertNpc('C1', { gender: '女', age: '成年', privateArchive: { 关系定位: '锁定值' } });
  const send = vi.mocked(helpers.npcChatCompletion);
  const change = '<upstore>add("C1",{"8":"过期旧列","淫纹":"过期标记","私密档案":{"关系定位":"过期回复"}})</upstore>';
  const run = () => runtime().runNpcEvolutionForTarget('C1', gathering, new Set());
  useLocks.getState().lock(key);
  try {
    send.mockResolvedValueOnce(change);
    await run();
    expect(live().C1.privateArchive?.关系定位).toBe('锁定值');
    expect(live().C1.extra).not.toHaveProperty('8');
    expect(live().C1.extra).not.toHaveProperty('淫纹');
    expect(send.mock.calls[0][0]).not.toContain('锁定值');
  } finally { useLocks.getState().unlock(key); }
  send.mockImplementationOnce(async () => {
    api.upsertNpc('C1', { privateArchive: { 关系定位: '新值' } });
    return change;
  });
  await run();
  expect(live().C1.privateArchive?.关系定位).toBe('新值');
});

const longStory = handoff + '雾气笼住林道，马蹄声越来越远。'.repeat(450) + '黄昏时，驿站的灯亮了。';

it.each(['整体', '单人', '同场分段'])('NPC %s演化能读到长文开头的物品交接和结尾', async mode => {
  const { run, rt } = smartB(longStory);
  if (mode === '整体') useNpcEvo.getState().setSettings({ strategy: 'A' });
  useNpcEvo.getState().updatePresetEntry('demo', { content: '本轮记录：${story_text}' });
  for (const id of ['C1', 'C2']) useNpc.getState().upsertNpc(id, { kitDone: true });
  const send = vi.mocked(helpers.npcChatCompletion);
  send.mockImplementationOnce(async (_, user, feature) => {
    const change = user.includes(handoff) ? '<upstore>add("C1",{"4":"已把水囊交给白露"})</upstore>' : '<state/>';
    return feature === 'group' ? '<npc id="C1">' + change + '</npc><npc id="C2"><state/></npc>' : change;
  });
  if (mode === '单人') await rt.runNpcEvolutionForTarget('C1', longStory, new Set());
  else await run();
  expect(send).toHaveBeenCalledTimes(1);
  const [system, user, feature] = send.mock.calls[0];
  expect(feature).toBe(mode === '同场分段' ? 'group' : 'npc');
  expect(send.mock.calls[0][5]).toBe(mode === '同场分段' ? 'NPC 合并演化' : mode === '单人' ? 'NPC C1 重点演化' : 'NPC 整体演化');
  expect(user.includes(longStory)).toBe(true);
  expect(system.includes(longStory)).toBe(true);
  expect(live().C1.status).toBe('已把水囊交给白露');
  expect(live().C2.status).toBe('正常');
});

it('可选的 NPC 轻量预筛仍只发送末尾 6000 字', async () => {
  schedule({ evoGateMode: 'ai', evoGateForceFullEvery: 0 });
  const prefilter = vi.spyOn(gate, 'runRosterGate').mockResolvedValue({
    ok: true, selected: new Set(['C1']), rawNames: ['守卫C1'], raw: '守卫C1',
  });
  await gateFocusIds(['C1'], longStory, new Set(), 7, () => true);
  expect(prefilter.mock.calls[0][0].narrative).toBe(longStory.slice(-6000));
});

it('带前后说明的批量 NPC 简表仍按编号逐段处理', async () => {
  const { run } = smartB();
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('本轮变更如下。\n<npc id="C1">状态：疲倦</npc>\n' +
    '<npc id="C2"><upstore>白露｜状态：警觉</upstore></npc>\n已整理。');
  await run();
  expect(live().C1.status).toBe('疲倦');
  expect(live().C2.status).toBe('警觉');
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
});

it('已知两名角色同场只请求一次，逐段结算，不向模型发送其他档案或追加家当请求', async () => {
  const { run, report } = smartB();
  const prefilter = vi.spyOn(gate, 'runRosterGate');
  useNpcEvo.getState().updatePresetEntry('demo', { content: '${all_character_ids} ${offscreen_biographies}' });
  const all = useNpcEvo.getState().settings;
  useNpcEvo.setState({ settings: { ...all, entries: [...all.entries, {
    ...all.entries[0], name: 'Standalone NPC Target Scope', content: '强制单人规则',
  }] } });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(packed.replace('<state/>',
    '<state>character.C1.status = "越权"</state>'));
  await run();
  expect(prefilter).not.toHaveBeenCalled();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls[0].join(' ')).not.toMatch(/远方朋友|隐藏哨标|强制单人规则/);
  expect(live().C1.status).toBe('疲倦');
  expect(live().C1.lastEvolvedTurn).toBe(7);
  expect(live().C2.lastEvolvedTurn).toBe(7);
  expect(live().C3.lastEvolvedTurn).not.toBe(7);
  expect(report.calls.npc).toBe(1);
  expect(report.lastAppliedTurn.npc).toBe(7);
});

it('回忆与通话不会拉回离场人物，安静回合也不需要额外判断或初始装备', async () => {
  for (const [text, hint] of [['我想起远方朋友。', 'C3:mention'], ['电话那头的远方朋友回应我。', 'C3:remote'], ['我在岸边等天亮。', '无']]) {
    const { run } = smartB(text, hint);
    reconcileScenePresence(text, 7, hint);
    await run();
    expect(live().C3.onScene).toBe(false);
    expect(live().C3.lastSeenTurn).not.toBe(7);
    expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  }
});

it('明确的离场与重入沿用已知编号，未参与的人不创建装备', async () => {
  const text = '青衣离开了。远方朋友推门进来。', hint = 'C1:exit,C3:enter';
  const { run } = smartB(text, hint);
  reconcileScenePresence(text, 7, hint);
  await run();
  expect(live().C1.onScene).toBe(false);
  expect(live().C3.onScene).toBe(true);
  expect(live().C3.lastSeenTurn).toBe(7);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C2.kitDone).toBeFalsy();
});

it('名册不可信时首个演化任务兼管进出，有限额度不额外消耗，未执行目标不推进', async () => {
  const { run, report } = smartB(gathering, 'C1:enter,C2:exit', 1);
  const extra = vi.spyOn(gate, 'runRosterGate');
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce('<state>scene.C3 = enter\nscene.C2 = exit</state>' + reply);
  await run();
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls[0][2]).toBe('npc');
  expect(extra).not.toHaveBeenCalled();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1.status).toBe('疲倦');
  expect(live().C3.onScene).toBe(true);
  expect(live().C2.onScene).toBe(false);
  expect(report.blocked).toContain('npc');
  expect(report.lastAppliedTurn.npc).toBeUndefined();
  expect(live().C1.lastEvolvedTurn).toBe(7);
  expect(live().C2.lastEvolvedTurn).not.toBe(7);
});

it('手动执行只让首个演化任务核对场景，保留逐人路径，不占自动调度配额', async () => {
  const { rt, context, report } = smartB();
  schedule({ evoGateMode: 'off' });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply).mockResolvedValueOnce('<state/>')
    .mockResolvedValueOnce('{"kits":[{"npcId":"C1","storage":[{"name":"水壶"}]}]}');
  expect(await rt.runNpcEvolutionPhase(gathering, true, context)).toBe(true);
  const calls = vi.mocked(helpers.npcChatCompletion).mock.calls;
  expect(calls.map(c => c[2])).toEqual(['npc', 'npc', 'gear']);
  expect(calls[2][5]).toBe('NPC 初始装备');
  expect(calls[0][0]).toContain('本次 NPC 演化同时核对场景');
  expect(calls[1][0]).not.toContain('本次 NPC 演化同时核对场景');
  expect(report.used).toBe(0);
});

it.each(['A', 'B'] as const)('策略 %s 空名单可用同一条回复完成建档与档案更新', async strategy => {
  const { run, report } = smartB('林榆疲倦地赶到了。', '待判', 1);
  useNpcEvo.getState().setSettings({ strategy });
  useNpc.setState({ npcs: {} });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>npc.C1 = {n:"林榆|男",r:"一阶·Lv.3|斥候",ty:"斥候",bs:"T0",tag:"土著"}</state>' + reply);
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C1).toMatchObject({ name: '林榆', onScene: true, status: '疲倦', lastEvolvedTurn: 7 });
  expect(report.lastAppliedTurn.npc).toBe(7);
});

it('矛盾的进退场与截断回复显示原文和原因，不能部分结算', async () => {
  const { run, report } = smartB('青衣赶到。', '待判', 1);
  const raw = '<state>scene.C2 = enter\nscene.C2 = exit</state>' + reply;
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(raw);
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  expect(report.lastAppliedTurn.npc).toBeUndefined();
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: raw, problem: expect.stringContaining('矛盾') });
  const cut = reply + '<state>scene.C1 = exit';
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(cut);
  await expect(runtime().runNpcEvolutionForTarget('C1', gathering, new Set())).rejects.toThrow('不完整');
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: cut, problem: expect.stringContaining('不完整') });
});

it('旧档仅清除废弃配置，保留 NPC 接口、人物和既有玩家规则', () => {
  const key = 'drpg-entry-judge';
  expect(migrateOldStory({ [key]: '{}', 'drpg-npc': '原档' })).toEqual({ 'drpg-npc': '原档' });
  const apiRoutes = { npcEntry: ['旧'], npc: ['新'], npcGate: ['筛选'] };
  const routes = { npc: ['新'], npcGate: ['筛选'] };
  expect(currentSettings({ apiRoutes, apiRouteProfiles: [{ routes: apiRoutes }] })).toMatchObject({
    apiRoutes: routes, apiRouteProfiles: [{ routes }],
  });
  expect(currentPrompts({ overrides: { ENTRY_COT_RULE: '旧', NPC_COT_RULE: '保留' } }).overrides).toEqual({ NPC_COT_RULE: '保留' });
  const entrySharedRules = [{ id: 'entry-output', content: 'deedsUpdates' }];
  const custom = { id: 'custom', content: '自定义' };
  const legacy = JSON.stringify({ entrySharedRules, prompts: { npc: { rules: [custom] } } });
  expect(extractNpcPresetFromJson(legacy)?.entries.map(e => e.identifier)).toEqual(['custom']);
  expect(extractItemPresetFromJson(legacy)?.entries.map(e => e.identifier)).toEqual(['custom']);
  expect(extractNpcPresetFromJson(JSON.stringify({ entrySharedRules: [custom] }))?.entries[0].content).toBe('自定义');
});

it('只有建档资格的任务不能重写旧档，已归档同名人物不会被重新拉回', async () => {
  const { run } = smartB('陌生人来访。', '待判', 1);
  schedule({ targetMode: 'manual', manualFocusIds: [] });
  useNpc.getState().upsertNpc('C3', { archived: true });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(
    '<state>scene.C3 = enter\nnpc.C4 = {n:"远方朋友|男"}\nnpc.C5 = {\n"n": "旅人|男",\n"r": "一阶·Lv.1|商人"\n}</state>' + reply);
  await run();
  expect(live().C1.status).toBe('正常');
  expect(live().C3.onScene).toBe(false);
  expect(live().C4).toBeUndefined();
  expect(live().C5.name).toBe('旅人');
});

it.each([0, 1, 2])('重点演化超时仅按配置额外重试 %i 次，不更新失败目标', async retryCount => {
  schedule({ retryCount });
  const send = vi.mocked(helpers.npcChatCompletion).mockRejectedValue(new DOMException('等待首包超时', 'TimeoutError'));
  await expect(runtime().runNpcEvolutionForTarget('C1', gathering, new Set())).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(send).toHaveBeenCalledTimes(1 + retryCount);
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
});

it('初始物资超时不触发演化重试，不重发已结算的 NPC 更新', async () => {
  schedule({ retryCount: 2 });
  useNpc.getState().upsertNpc('C1', { kitDone: false });
  const send = vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply)
    .mockRejectedValue(new DOMException('接收中断超时', 'TimeoutError'));
  await runtime().runNpcEvolutionPhase(gathering);
  expect(send.mock.calls.map(call => call[2])).toEqual(['npc', 'gear']);
  expect(live().C1.status).toBe('疲倦');
  expect(live().C1.kitDone).toBe(false);
});

it('无效指令与物资错误分别关联自己的回复', async () => {
  const raw = '<upstore>add("C1",{"4":})</upstore>';
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(raw);
  await expect(runtime().runNpcEvolutionForTarget('C1', gathering, new Set())).rejects.toThrow('没有可解析');
  expect(generationLog.snapshot()[0]).toMatchObject({ reply: raw, label: 'NPC C1 重点演化' });
  expect(live().C1.lastEvolvedTurn).not.toBe(7);
  useNpc.getState().upsertNpc('C1', { kitDone: false });
  vi.mocked(helpers.npcChatCompletion).mockResolvedValueOnce(reply).mockResolvedValueOnce('{"items":[]}');
  await runtime().runNpcEvolutionPhase(gathering);
  expect(generationLog.snapshot()[0]).toMatchObject({ label: 'NPC 初始装备', problem: expect.stringContaining('kits'), reply: '{"items":[]}' });
  expect(live().C1.kitDone).toBe(false);
});

it('批量目标归档、末尾截断或换回合均不提交前半批或登记回合', async () => {
  for (const mode of ['archive', 'truncated', 'stop']) {
    const { run, rt, report } = smartB();
    vi.mocked(helpers.npcChatCompletion).mockImplementationOnce(async () => {
      if (mode === 'archive') useNpc.getState().upsertNpc('C2', { archived: true });
      if (mode === 'stop') rt.advance();
      return mode === 'truncated' ? packed.slice(0, -3) : packed;
    });
    await run();
    expect(live().C1.status).toBe('正常');
    expect(live().C1.lastEvolvedTurn).not.toBe(7);
    expect(report.lastAppliedTurn.npc).toBeUndefined();
  }
});

it('缺段、重复、未知或内层缺口拒绝整批，个人长文不被合并，未到频率的目标不重复更新', async () => {
  const { run } = smartB();
  for (const invalid of [packed.replace('C2', 'C1'), packed.replace('C2', 'C3'), packed.replace('<state/>', '<state>'), packed + '末段']) {
    expect(() => npcBatchBlocks(invalid, ['C1','C2'])).toThrow();
  }
  const presence = resolveNpcPresence(people, gathering, live());
  expect(npcFocusJobs(['C1', 'C2'], live(), presence).size).toBe(1);
  useNpc.getState().upsertNpc('C2', { background: '白露的来历', lastEvolvedTurn: 6, freqInterval: 3 });
  expect(npcFocusJobs(['C1', 'C2'], live(), presence).size).toBe(2);
  await run();
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(live().C2.lastEvolvedTurn).toBe(6);
});

it('已归档、同名、重号、预测、远程误报和遗漏名单不允许走快速判断', () => {
  smartB();
  for (const hint of ['待判', '无', 'C1:stay', 'C1:stay,C1:stay,C2:stay', 'C1:exit,C2:stay', 'C2:remote,C1:stay']) {
    expect(resolveNpcPresence(hint, gathering, live())).toBeUndefined();
  }
  expect(resolveNpcPresence('C1:enter', '如果青衣推门进来。', live())).toBeUndefined();
  expect(resolveNpcPresence('C1:stay', '我在电话里听见青衣。', live())).toBeUndefined();
  useNpc.getState().upsertNpc('C2', { archived: true });
  expect(resolveNpcPresence(people, gathering, live())).toBeUndefined();
  const duplicate = { ...live(), C2: npc('C2', { name: '青衣' }) };
  expect(resolveNpcPresence('C1:stay', '青衣点头。', duplicate)).toBeUndefined();
});

it('独立宠物的名单不会触发额外的 NPC 登场、建档或装备请求', async () => {
  const { run } = smartB('白露低头。', 'C2:stay');
  useNpc.getState().upsertNpc('C2', { npcTag: '宠物' });
  await run();
  expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  expect(live().C2.lastEvolvedTurn).not.toBe(7);
});

it('关闭独立宠物演化后仍可更新状态，但不按 NPC 标准为其补发装备', async () => {
  usePetEvo.setState({ settings: { ...pets.settings, enabled: false } });
  useNpc.getState().upsertNpc('C1', { npcTag: '召唤物', kitDone: false });
  await runtime().runNpcEvolutionPhase('守卫C1有些疲倦。');
  expect(live().C1.status).toBe('疲倦');
  expect(vi.mocked(helpers.npcChatCompletion).mock.calls.map(c => c[2])).toEqual(['npc']);
});

it('策略 A 由统一调度判定频率，预算不足不会推进时间，自动登记只在成功后产生', async () => {
  useNpcEvo.getState().setSettings({ frequency: 3 });
  const rt = runtime();
  const { controls, report } = createEvolutionBudget(7, 1, vi.fn(), () => true);
  const context = { ...controls, latest: gathering, raw: gathering, smart: true };
  await rt.runNpcEvolutionPhase(gathering);
  expect(helpers.npcChatCompletion).not.toHaveBeenCalled();
  await rt.runNpcEvolutionPhase(gathering, false, context);
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(report.lastAppliedTurn.npc).toBe(7);
  const exhausted = createEvolutionBudget(7, 1, vi.fn(), () => true);
  exhausted.controls.take('item', '物品');
  await rt.runNpcEvolutionPhase(gathering, false, { ...context, ...exhausted.controls });
  expect(helpers.npcChatCompletion).toHaveBeenCalledTimes(1);
  expect(exhausted.report.lastAppliedTurn.npc).toBeUndefined();
  expect(exhausted.report.blocked).toContain('npc');
});
