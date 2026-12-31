import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useEnhance } from '../store/enhanceStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { useLocks, lkCharSkill } from '../store/lockStore';
import { useSkillTree } from '../store/skillTreeStore';
import * as api from './apiChat';
import { buildMvuSnapshot } from './mvu/snapshot';
import { panelGuard } from './panelGuard';
import { panelEntries } from './panelHistory';
import { visiblePanelSummary } from './vaultVisibility';
import { skillMilestones, maxAffordable, milestoneEffect } from './skillMilestones';
import { generateSkillFusion, generateSkillUpgrade, levelUpCoinCost, rarityIndex, bumpRarity, rarityUpCoinCost } from './skillUpgrade';
import { fusionChoices, settleFusion, undoFusion, type FusionPlan } from './skillFusion';
import { currentTraining } from './panelHistory';
import { settleSkillUpgrade } from './skillTraining';
import { bindPanelAutoSave } from './panelAutoSave';
import { TurnManager } from './turnManager';
import { runStateTransaction } from './stateTransaction';
import { moveStorage } from './personalVault';
import { newMiefa, type MiefaState } from './miefa';
import { MIEFA_TREE_ID } from './miefaTree';
import { miefaStamp } from './miefaLoadout';

const restores = [useCharacters, useEnhance, useItems, useLocks, useNpc, useSkillTree].map(store => {
  const state = store.getState();
  return () => store.setState(state as never, true);
});
const char = (id = 'B1') => useCharacters.getState().characters[id];
const events = () => useItems.getState().panelEvents;
const owner = { id: 'B1', name: '主角' };
const product = (name = '霜潮') => ({ outKind: 'skill' as const, raw: {}, apply: { name, level: 'Lv.1', rarity: '稀有', effect: '剑气覆霜' } });
function plan(id = 'B1'): FusionPlan {
  return { mode: 'skill', owner: { id, name: id }, customInput: '',
    sources: char(id).skills.slice(0, 2).map(entry => ({ kind: 'skill', entry })) };
}
function populate(id = 'B1') {
  const c = useCharacters.getState();
  c.addSkill(id, { id: 'S_' + id + '_01', name: '白刃', level: 'Lv.8', rarity: '普通', effect: '斩击伤害+2', desc: '' });
  c.addSkill(id, { id: 'S_' + id + '_02', name: '霜步', level: 'Lv.23', rarity: '精良', effect: '加速', desc: '' });
  c.addTrait(id, { name: '霜眼', rarity: 'B', effect: '耐寒', desc: '' });
  c.addTrait(id, { name: '观潮', rarity: 'D', effect: '远视', desc: '' });
}
beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useSkillTree.setState({ progress: {} });
  useLocks.getState().clearLocks();
  useItems.setState({ items: [], personalVault: [], panelEvents: [], currency: { 乐园币: 36000, 技能点: 23, 黄金技能点: 0, 灵魂钱币: 0 } });
  useEnhance.getState().setEnhanceUseSharedApi(false);
  useEnhance.getState().setEnhanceApi({ baseUrl: 'https://example.invalid', apiKey: 'test' });
  populate();
});
afterEach(() => { vi.restoreAllMocks(); restores.forEach(reset => reset()); });
const steps = [{ level: 10, effect: '破除木盾' }, { level: 20, effect: '格挡后反击' }, { level: 30, effect: '卸去兵刃' }];
function mock(raw: unknown) {
  return vi.spyOn(api, 'apiChatFallback').mockResolvedValue({ content: JSON.stringify(raw), api: useEnhance.getState().enhanceApi });
}

it('普通级和整十级逐段计价，MAX 以实际余额为准，跨 Lv.30 和 Lv.60 一致', () => {
  const cost = (n: number) => levelUpCoinCost('普通', 8, n);
  expect(cost(23)).toBe(35000);
  expect(maxAffordable(34999, 100, cost)).toBe(22);
  expect(maxAffordable(36000, Number.MAX_SAFE_INTEGER - 8, cost)).toBe(24);
  expect(maxAffordable(999, 100, cost)).toBe(0);
  expect(levelUpCoinCost('精良', 29, 32)).toBe(28 * 3000 + 4 * 15000);
  expect(skillMilestones(29, 61)).toMatchObject({ count: 4, label: 'Lv.30、Lv.40、Lv.50、Lv.60' });
});

it('旧档字母天赋带加减号时按主档计价和筛选，升阶不可从 C+ 降为 C', () => {
  const talent = { ...char().traits[0], name: '听潮', rarity: 'C+' };
  useCharacters.getState().addTrait('B1', talent);
  const entry = char().traits.find(t => t.name === '听潮')!;
  expect(rarityIndex('C+', true)).toBe(rarityIndex('C', true));
  expect(bumpRarity('C+', true, 1)).toBe('B');
  expect(bumpRarity('ＳＳ＋', true, 1)).toBe('SSS');
  expect(rarityUpCoinCost(rarityIndex('C+', true), 1)).toBe(100000);
  const low = (rarity: string) => fusionChoices('B1', [], [{ ...entry, rarity }], 'talent')[0].low;
  expect(low('C+')).toBe(true);
  expect(low('B-')).toBe(true);
  expect(low('A+')).toBe(false);
  expect(low('未知')).toBe(false);
  const input = { entry, isTalent: true, mode: 'golden' as const, ownerId: 'B1', points: 1, pay: 'points' as const };
  useItems.getState().setCurrency({ 黄金技能点: 1 });
  expect(() => settleSkillUpgrade(input, { rarity: 'C', effect: '观潮' })).toThrow(/品级/);
  expect(useItems.getState().currency.黄金技能点).toBe(1);
  expect(settleSkillUpgrade(input, { rarity: 'B', effect: '观潮' }).rarity).toBe('B');
  expect(useItems.getState().currency.黄金技能点).toBe(0);
});

it('8→31 只生成一次，保留三项质变，实际扣款仅一次，生成失败不改状态', async () => {
  const entry = char().skills[0];
  const args = { entry, isTalent: false, mode: 'normal' as const, points: 23, newLevelNum: 31,
    newRarity: '普通', crossed: false, customInput: '', pay: 'coin' as const, ownerId: 'B1' };
  mock({ effect: '斩击伤害+5', milestones: steps.slice(1) });
  await expect(generateSkillUpgrade(args)).rejects.toThrow(/质变/);
  expect(events()).toEqual([]);
  expect(char().skills[0]).toBe(entry);
  const call = mock({ effect: '斩击伤害+5', milestones: [...steps].reverse(), rarity: '极境', level: 'Lv.99' }).mockClear();
  const result = await generateSkillUpgrade(args);
  expect(call).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(call.mock.calls[0][1])).toContain('Lv.10、Lv.20、Lv.30');
  expect(() => settleSkillUpgrade(args, { ...result.apply, effect: '缺少节点' })).toThrow(/节点/);
  const next = settleSkillUpgrade(args, result.apply);
  expect(next).toMatchObject({ level: 'Lv.31', rarity: '普通' });
  expect(next.effect).toBe('斩击伤害+5\n【Lv.10】破除木盾\n【Lv.20】格挡后反击\n【Lv.30】卸去兵刃');
  expect(() => settleSkillUpgrade(args, result.apply)).toThrow(/变更/);
  expect(useItems.getState().currency.乐园币).toBe(1000);
  expect(events()).toHaveLength(1);
  expect(buildMvuSnapshot().data._面板已结算).toContain('Lv.10、Lv.20、Lv.30');
  expect(buildMvuSnapshot().data._面板已结算).toContain('当前Lv.31（升级前');
  expect(buildMvuSnapshot().data._面板已结算).toContain('初始等级只代表获得时状态');
  expect(currentTraining(events())).toContain('当前Lv.31');
  expect(currentTraining(events())).not.toContain('升级前');
});

it('拒绝重复、越级、空白、缺漏节点，保留已有节点', () => {
  for (const item of [steps[0], { level: 40, effect: '裂石' }, { ...steps[2], effect: '  ' }, { ...steps[2], effect: steps[0].effect }]) {
    expect(() => milestoneEffect('', { milestones: [steps[0], steps[1], item] }, skillMilestones(8, 31))).toThrow(/未扣费/);
  }
  expect(milestoneEffect('斩击\n【Lv.10】破除木盾', { effect: '斩击附加反击' }, skillMilestones(11, 20)))
    .toBe('斩击附加反击\n【Lv.10】破除木盾');
  expect(milestoneEffect('斩击\n【Lv.10】破除木盾', { effect: '斩击增强', milestones: steps.slice(1) }, skillMilestones(11, 31))).toContain('破除木盾');
});

it('熔铸与重铸合并保存，写入中撤回需在解锁后重存最后状态', async () => {
  const turns = new TurnManager();
  let release!: () => void;
  const first = new Promise<void>(resolve => { release = resolve; });
  const saved: string[][] = [];
  const stop = bindPanelAutoSave(turns, () => true, async () => {
    await turns.run('save', async () => {
      saved.push([...char().skills.map(s=>s.name),...events().map(e=>e.id)]);
      if (saved.length === 1) await first;
    });
  });
  try {
    const source=plan();
    const prior=settleFusion(source,product());
    const current=settleFusion(source,product('寒潮'),prior);
    await Promise.resolve();
    expect(saved).toEqual([['寒潮',current.receiptId]]);
    undoFusion(current);
    await Promise.resolve();
    expect(saved).toHaveLength(1);
    release();
    await vi.waitFor(()=>expect(saved).toEqual([['寒潮',current.receiptId],['白刃','霜步']]));
  } finally { release(); stop(); }
});

it('跳过回滚、直接写入、扣费预览和回合内变动，存取物品及入库后才保存', async () => {
  const turns = new TurnManager();
  const save = vi.fn(async () => {});
  const stop = bindPanelAutoSave(turns,()=>true,save);
  const spend = (source:string) => runStateTransaction(source,()=>useItems.getState().adjustCurrency('乐园币',-1,source));
  try {
    const item: InventoryItem = {id:'I_B1_01',name:'护腕',category:'防具',gradeDesc:'白色',quantity:1,
      equipped:false,effect:'护臂',tags:[],addedAt:1};
    useItems.setState({items:[item]});
    useItems.getState().adjustCurrency('乐园币',-1,'非面板写入');
    expect(()=>runStateTransaction('回滚',()=>{ spend('品级进阶'); throw Error('不提交'); })).toThrow();
    spend('合成开炉');
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
    turns.beginTurn(2,3);
    spend('装备工艺');
    turns.acknowledge();
    await Promise.resolve();
    expect(save).not.toHaveBeenCalled();
    spend('合成入库');
    await Promise.resolve();
    expect(save).toHaveBeenCalledOnce();
    moveStorage([item],'tactical');
    await Promise.resolve();
    expect(save).toHaveBeenCalledTimes(2);
    spend('宝石购买');
    await turns.run('restore',async()=>{});
    expect(save).toHaveBeenCalledTimes(2);
  } finally { turns.acknowledge(); stop(); }
});

it('按角色读取当前和其他树、锁、装备赋予并过滤低阶，拒绝生成中上锁', () => {
  const p = plan();
  const current = useSkillTree.getState();
  current.setActiveTree('B1', 'test');
  const progress = useSkillTree.getState().progress.B1;
  useSkillTree.setState({ progress: { B1: { ...progress, byTree: { other: { ranks: {}, treeSpent: 1,
    grantedRefs: [{ kind: 'trait', name: '观潮' }] } } } } });
  useItems.setState({ items: [{ id: 'i', name: '护腕', category: '防具', gradeDesc: '白色', quantity: 1, equipped: true,
    effect: '穿戴后附带【霜步】', tags: [], addedAt: 1 }] });
  useLocks.getState().lock(lkCharSkill('B1', '白刃', 'level'));
  const rows = fusionChoices('B1', char().skills, char().traits, 'mixed');
  expect(rows.filter(s => s.low).map(s => s.entry.name)).toEqual(['霜眼']);
  expect(rows.map(v => v.reason)).toEqual(expect.arrayContaining(['字段已锁定', '装备授予', '职业传承']));
  expect(() => settleFusion(p, product())).toThrow(/锁定/);
  expect(char().skills).toHaveLength(2);
  expect(events()).toEqual([]);
});

function heritage(patch: Partial<MiefaState>, active = true) {
  useSkillTree.getState().setActiveTree('B1', 'test');
  const p = useSkillTree.getState().progress.B1;
  useSkillTree.setState({ progress: { B1: { ...p, activeTreeId: active ? MIEFA_TREE_ID : 'test',
    ranks: active ? { A0: 1 } : {}, miefa: { ...newMiefa(), eligible: true, nodes: ['A0'], ...patch } } } });
}

it.each([true, false])('灭法封存的旧技能不能投入熔炉，旧档名称和原编号均受保护，主修=%s', active => {
  const p = plan();
  heritage({ sealed: [char().skills[0].id, char().skills[1].name] }, active);
  const rows = fusionChoices('B1', char().skills, [], 'skill');
  expect(rows.every(s => !s.low && s.reason === '灭法封存')).toBe(true);
  expect(() => settleFusion(p, product())).toThrow('灭法封存');
  expect(char().skills).toHaveLength(2);
  expect(events()).toEqual([]);
});

it('改名后仍按灭法来源保护天赋，不依赖旧授予名或进修前时间戳', () => {
  const source = { ...char().traits[0], ...miefaStamp('star.trait.A'), name: '新名' };
  useCharacters.getState().addTrait('B1', source);
  const p: FusionPlan = { ...plan(), mode: 'talent', sources: char().traits.slice(-2).map(entry => ({ kind: 'talent', entry })) };
  expect(() => settleFusion(p, { outKind: 'talent', raw: {}, apply: { name: '霜视', effect: '看清风雪' } })).toThrow('职业传承');
  expect(char().traits.map(t => t.name)).toEqual(['霜眼', '观潮', '新名']);
});

it('极之影绑定既有核心与第二技法，提交时复查，随从同名技能正常熔铸', () => {
  const p = plan();
  heritage({ route: 'jizhi', choice: { focus: '白刃', pair: '霜步' } });
  expect(fusionChoices('B1', char().skills, [], 'skill').map(s => s.reason)).toEqual(['传承绑定技法', '传承绑定技法']);
  expect(() => settleFusion(p, product('白刃'))).toThrow('传承绑定技法');
  useNpc.getState().upsertNpc('C1', { name: '阿岚', npcTag: '随从' });
  populate('C1');
  expect(settleFusion(plan('C1'), product('白刃')).product.entry.level).toBe('Lv.23');
  expect(char().skills[0].level).toBe('Lv.8');
});

it('按继承后的真实等级核对极之影上限和绝魔体质，失败保留素材或上次产物与回执', () => {
  heritage({ route: 'jizhi', choice: { focus: '霜潮' }, traits: { 技法初始上限: 22 } });
  const before = char().skills;
  expect(() => settleFusion(plan(), product())).toThrow('Lv.22');
  expect(char().skills).toEqual(before);
  expect(events()).toEqual([]);
  const p = plan();
  const prior = settleFusion(p, product('霜裂'));
  const paid = events();
  expect(() => settleFusion(p, product('火球术'), prior)).toThrow('绝魔体质');
  expect(events()).toEqual(paid);
  expect(char().skills).toEqual([prior.product.entry]);
  undoFusion(prior);
  expect(char().skills).toEqual(before);
});

it('封箱不解除装备授予的熔铸保护，也不影响随从的同名技能', () => {
  const p = plan();
  const gear: InventoryItem = { id: 'I_B1_01', name: '护腕', category: '防具', gradeDesc: '白色', quantity: 1, equipped: false,
    effect: '装备附带【霜步】', tags: [], addedAt: 1 };
  const guard = (id: string) => fusionChoices(id, char(id).skills, char(id).traits, 'skill')
    .find(v => v.entry.name === '霜步')?.reason;
  useItems.setState({ items: [gear] });
  expect(guard('B1')).toBe('装备授予');
  useItems.setState({ items: [], personalVault: [gear] });
  expect(guard('B1')).toBe('装备授予');
  expect(() => settleFusion(p, product())).toThrow(/装备授予/);
  expect(char().skills).toHaveLength(2);
  expect(events()).toEqual([]);
  useNpc.getState().upsertNpc('C1', { name: '阿岚', npcTag: '随从' });
  populate('C1');
  expect(guard('C1')).toBe('');
});

it('封存物品与熔铸技能或天赋重名时，保留人物回执、去重及撤回', () => {
  useItems.setState({ personalVault: [{ id: 'I_B1_01', name: '霜潮', category: '防具', gradeDesc: '白色',
    quantity: 1, equipped: false, effect: '封存说明', tags: [], addedAt: 1 }] });
  const done = settleFusion(plan(), product('霜潮破刃'));
  expect(visiblePanelSummary()).toContain('技能「霜潮破刃」');
  const view = buildMvuSnapshot().data;
  expect(view._面板已结算).toContain('技能「霜潮破刃」');
  expect(JSON.stringify(view)).not.toMatch(/「霜潮」|封存说明|I_B1_01/);
  const replay = { ...view, 新增技能: [{ 名称: '霜潮破刃' }] };
  panelGuard(events(), '继续', '刚才熔铸出了霜潮破刃。').stripMvu(view, replay);
  expect(replay.新增技能).toEqual([]);
  undoFusion(done);
  expect(visiblePanelSummary()).not.toContain('霜潮破刃');
  const p: FusionPlan = { ...plan(), mode: 'talent', sources: char().traits.map(entry => ({ kind: 'talent', entry })) };
  settleFusion(p, { outKind: 'talent', raw: {}, apply: { name: '霜潮', effect: '感知寒流' } });
  expect(visiblePanelSummary()).toContain('天赋「霜潮」');
});

it('随从选择不能写入主角，定向技能继承最高等级，重铸只替换自己的收据，撤回保留原编号、时间和次序', async () => {
  useNpc.getState().upsertNpc('C1', { name: '阿岚', npcTag: '随从' });
  populate('C1');
  const p = plan('C1');
  expect(() => settleFusion({ ...p, owner }, product())).toThrow(/素材/);
  const other = settleFusion(plan(), product());
  const originals = char('C1').skills;
  mock(product().apply);
  const result = await generateSkillFusion({ ...p, outKind: 'skill' });
  expect(result.apply.level).toBe('Lv.23');
  const first = settleFusion(p, result);
  expect(char('C1').skills).toHaveLength(1);
  expect(panelEntries(events())).toEqual(events());
  const second = settleFusion(p, product('霜弦'), first);
  expect(events().map(e => e.id)).toEqual([other.receiptId, second.receiptId]);
  expect(() => undoFusion(first)).toThrow();
  expect(char('C1').skills[0].name).toBe('霜弦');
  undoFusion(second);
  expect(char('C1').skills).toEqual(originals);
  expect(events().map(e => e.id)).toEqual([other.receiptId]);
  expect(char().skills[0].name).toBe('霜潮');
});

it('定向天赋和 4 项混合皆可用，防止重发、复活素材及结算后撤回', () => {
  const p: FusionPlan = { ...plan(), mode: 'talent', sources: char().traits.map(entry => ({ kind: 'talent', entry })) };
  const t = settleFusion(p, { outKind: 'talent', raw: {}, apply: { name: '霜视', effect: '看清风雪' } });
  expect(char().traits).toHaveLength(1);
  undoFusion(t);
  const mixed = settleFusion({ ...plan(), mode: 'mixed', sources: [...plan().sources, ...p.sources] }, product());
  const view = buildMvuSnapshot().data;
  const replay = { ...view, 新增技能: [{ 名称: '霜潮' }, { 名称: '霜步' }], 新增天赋: [{ 名称: '观潮' }] };
  panelGuard(events(), '继续', '刚才熔铸出了霜潮。').stripMvu(view, replay);
  expect(replay.新增技能).toEqual([]);
  expect(replay.新增天赋).toEqual([]);
  useItems.setState({ panelEvents: [] });
  expect(() => undoFusion(mixed)).toThrow(/结算/);
});

it('同名冲突、写入被拒、读档和升级后的旧撤回不会吞掉或复制条目', () => {
  const p = plan();
  const orig = char().skills;
  useCharacters.getState().addSkill('B1', { id: 's3', name: '霜潮', effect: '', desc: '', level: 'Lv.3' });
  expect(() => settleFusion(p, product())).toThrow(/重名/);
  const add = useCharacters.getState().addSkill;
  useCharacters.setState({ addSkill: () => {} });
  expect(() => settleFusion(p, product('霜裂'))).toThrow(/未写入/);
  expect(char().skills.slice(0, 2)).toEqual(orig);
  expect(events()).toEqual([]);
  useCharacters.setState({ addSkill: add });
  const done = settleFusion(p, product('霜裂'));
  useCharacters.getState().updateSkill('B1', char().skills[1].id, { level: 'Lv.24' });
  expect(() => undoFusion(done)).toThrow(/变化/);
  expect(char().skills).toHaveLength(2);
});
