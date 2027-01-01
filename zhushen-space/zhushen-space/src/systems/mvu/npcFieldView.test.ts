import { afterEach, beforeEach, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useItems } from '../../store/itemStore';
import { useSettings } from '../../store/settingsStore';
import { useNpc } from '../../store/npcStore';
import { lkCharSkill, lkItemField, lkNpcField, useLocks } from '../../store/lockStore';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { captureContext, contextForMacros, projectMvuContext } from './context';
import { readMvuContext } from './contextOptions';
import { object, type Row } from './contextRows';
import { selectCastLoadout } from './castLoadoutView';
import { compactNpcFields } from './npcFieldView';
import { applyMvuPatch, formatMvuMacro, formatMvuVariable } from './protocol';
import { repairPatch } from './repair';
import { withRelaxedMvu } from './relaxed';
import { profileReview } from './profileReview';
import { buildMvuSnapshot } from './snapshot';
import { insertMvuPrompt, prepareMvuSettlement, renderMvu } from './narrative';
import { splitMvuRequest } from './request';

const original = [useSettings, useItems, useNpc, useMisc, useLocks, useCharacters].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
const input = '我与白榆交谈。';
const actor = (data: Row) => object(object(data.在场NPC).C1);
const replace = (path: string, value: unknown) => ({ op: 'replace', path, value });
const table = (text: string) => object(load(text.split('<status_current_variable>\n')[1].split('</status_current_variable>')[0]));
beforeEach(() => {
  useSettings.setState({ mvuContext: readMvuContext() });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useMisc.setState({ turnCount: 2, tasks: [] });
  useLocks.getState().clearLocks();
  useNpc.getState().upsertNpc('C1', { name: '白榆', profession: '守卫', onScene: true, extra: { 自定义: '' } });
  useNpc.getState().upsertNpc('G1', { name: '白狐', profession: '狐狸', ownerId: 'B1', npcTag: '宠物', onScene: true });
});
afterEach(() => original.forEach(reset => reset()));

const insert = (path: string, value: unknown) => ({ op: 'insert', path, value });
const details = [
  insert('/NPC/C1/性别', '男'), insert('/NPC/C1/外貌详情', '左耳有旧伤'),
  insert('/NPC/C1/生图标签', 'guard, blue coat'), insert('/NPC/C1/原则底线', '不让无关人员通过'),
];

it('旧人再次当面互动时仅补可见的公开空栏，不替模型返场或解锁', () => {
  const data = buildMvuSnapshot(input).data;
  Object.assign(actor(data), { 在场: false });
  const ops = [replace('/NPC/C1/外观', '站立|蓝衣|门口|高挑|黑发'), details[1], details[2],
    insert('/NPC/C1/记忆/-', { 内容: '看过新凭证' })];
  const apply = (separateStory: string, rows: object[] = ops) =>
    applyMvuPatch(rows, data, undefined, [], { relaxed: true, separateStory });
  const story = '白榆走到我面前，接过凭证。';
  expect(actor(apply(story))).toMatchObject({ 在场: false, 外貌详情: '左耳有旧伤', 生图标签: 'guard, blue coat' });
  for (const text of ['', '我回忆白榆走到我面前的那一幕。', '白榆在电话里说话。', '其他人在门口。']) {
    expect(() => apply(text)).toThrow(/insert/);
  }
  expect(() => apply(story, ops.slice(0, -1))).toThrow(/insert/);
  Object.assign(actor(data), { _锁定: ['外貌详情'] });
  expect(() => apply(story)).toThrow(/insert/);
  Object.assign(actor(data), { _锁定: [], 外貌详情: '旧档' });
  expect(() => apply(story)).toThrow(/insert/);
});

it.each([false, true])('宽松模式补齐精简视图中省略的档案栏，保留同组数值与记忆，独立更新 %s', separate => {
  useNpc.getState().upsertNpc('C1', { inCombat: true });
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, separate);
  const source = splitMvuRequest(messages, input, separate ? [useSettings.getState().api] : undefined).mvuOriginal!;
  const story = '白榆左耳有旧伤，穿着蓝衣守在门前。';
  const ops = [replace('/NPC/C1/HP', 5), replace('/NPC/C1/EP', 2), replace('/NPC/C1/状态', '守门'),
    ...details, insert('/NPC/C1/记忆/-', { 内容: '在门口核对通行证' })];
  const raw = structuredClone(ops);
  const update = '<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const plan = prepareMvuSettlement(separate ? story : story + update, separate ? { ...source, update } : source,
    input, [], { separate, relaxed: true, strict: true });
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.issues ?? []).toEqual([]);
  plan.apply!();
  expect(useNpc.getState().npcs.C1).toMatchObject({ hp: 5, mp: 2, status: '守门', gender: '男',
    appearanceDetail: '左耳有旧伤', imageTags: 'guard, blue coat', principles: '不让无关人员通过' });
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{ content: '在门口核对通行证' }]);
  expect(ops).toEqual(raw);
});

it.each(['', '北桥巡队'])('在场人物的所属势力只允许补空栏或同值，原值「%s」',所属势力=>{
  useNpc.getState().upsertNpc('C1',{gender:'男',extra:{所属势力,自定义:'保留'}});
  const patch=[replace('/NPC/C1/小传','自幼在北桥长大。'),insert('/NPC/C1/附加信息/所属势力','北桥巡队')];
  const plan=npcUpdate(patch);
  expect(plan.issues,JSON.stringify(plan.issues)).toBeUndefined();
  plan.apply!();
  expect(useNpc.getState().npcs.C1).toMatchObject({lifeStory:'自幼在北桥长大。',extra:{所属势力:'北桥巡队',自定义:'保留'}});
});
const boot={id:'I_C1_01',name:'皮靴',category:'防具',effect:'防水',gradeDesc:'白色',quantity:1,equipped:false,addedAt:3};
const notePath='/NPC/C1/物品/I_C1_01/备注';
function npcUpdate(ops:object[], strict=false) {
  const update='<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>'+JSON.stringify(ops)+'</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement('白榆在桥边出示巡队证，蹲下擦净皮靴上的泥。',{update},input,[],{relaxed:true,separate:true,strict});
}
it.each(['','已擦净泥迹'])('人物物品已有备注「%s」时安全补写，不更改数量、效果或既有记忆',notes=>{
  useNpc.getState().upsertNpc('C1',{gender:'男',items:[{...boot,notes}],mvuLoadoutReady:{gear:true}});
  const ops=[replace('/NPC/C1/外观','雨衣，皮靴'),insert(notePath,'已擦净泥迹'),
    insert('/NPC/C1/记忆/-',{内容:'桥边核实了通行证'})];
  const original=structuredClone(ops);
  const plan=npcUpdate(ops);
  expect(plan.issues,JSON.stringify(plan.issues)).toBeUndefined();
  expect(ops).toEqual(original);
  plan.apply!();
  const n=useNpc.getState().npcs.C1;
  expect(n.items.find(it=>it.id===boot.id)).toMatchObject({notes:'已擦净泥迹',quantity:1,effect:'防水'});
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{content:'桥边核实了通行证'}]);
});
it('物品备注和所属势力不得绕过严格模式、已填档、人物锁、物品锁或重复操作',()=>{
  const team=insert('/NPC/C1/附加信息/所属势力','北桥巡队'),note=insert(notePath,'本次已更新');
  const data=()=>buildMvuSnapshot(input).data;
  const check=(op:object)=>expect(()=>applyMvuPatch([op],data(),undefined,[],{relaxed:true})).toThrow(/insert/);
  useNpc.getState().upsertNpc('C1',{items:[{...boot,notes:'旧记录'}],extra:{所属势力:'西桥'}});
  check(team);check(note);
  useNpc.getState().upsertNpc('C1',{items:[boot],extra:{所属势力:''}});
  for(const op of [team,note]){
    expect(()=>applyMvuPatch([op],data())).toThrow(/insert/);
    expect(()=>applyMvuPatch([op,op],data(),undefined,[],{relaxed:true})).toThrow(/insert/);
  }
  for(const key of [lkNpcField('C1','extra'),lkNpcField('C1','所属势力')]){
    useLocks.getState().lock(key,true);check(team);useLocks.getState().clearLocks();
  }
  for(const key of [lkNpcField('C1','items'),lkItemField(boot.id,'notes')]){
    useLocks.getState().lock(key,true);check(note);useLocks.getState().clearLocks();
  }
  useNpc.getState().upsertNpc('C1',{items:[{...boot,locked:true}]});
  check(note);
  useNpc.getState().upsertNpc('C1',{items:[boot],onScene:false});
  check(team);check(note);
});

const scene = [replace('/NPC/C1/当前动机', '继续巡桥'), insert('/NPC/C1/记忆/-', { 内容: '我看过过桥凭证' })];
const loan = insert('/物品/-', { 名称: '雨披', 类型: '凡物', 品级: '白色', 数量: 1, 效果: '挡雨',
  标签: ['借用品'], 获得途径: '巡队借用', 备注: '出借人巡队，用完须归还' });
function noteUpdate(ops: object[], options: { strict?: boolean; show?: boolean; hide?: string; locked?: boolean; old?: string } = {}) {
  useNpc.getState().upsertNpc('C1', { gender: '男', items: [{ ...boot, locked: options.locked, notes: options.old }],
    mvuLoadoutReady: { gear: true } });
  const data = structuredClone(buildMvuSnapshot(input).data);
  const who = actor(data);
  const bag = object(who.背包);
  const shoe = object(bag[boot.id]);
  if (!options.show) delete shoe.备注;
  if (options.hide === 'person') delete object(data.在场NPC).C1;
  if (options.hide === 'item') delete bag[boot.id];
  if (options.hide === 'goal') delete who.当前动机;
  const update = '<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement('白榆在桥边检查凭证，接着沿桥巡逻。', { update, sentView: { data, separate: true } },
    input, [], { relaxed: true, separate: true, strict: options.strict });
}

it('只收到人物物品摘要时，未公开的备注不落档、不泄漏，其余可见叙事仍通过原校验', () => {
  const ops = [...scene, replace(notePath, '擦去泥迹')];
  const plan = noteUpdate(ops, { old: '隐去的原文' });
  expect(plan.issues).toMatchObject([{ code: 'MVU-400', indices: [2], level: '跳过' }]);
  expect(plan.issues![0].reason).not.toMatch(/隐去的原文|擦去泥迹/);
  plan.apply!();
  expect(useNpc.getState().npcs.C1).toMatchObject({ motiveNow: '继续巡桥' });
  expect(useNpc.getState().npcs.C1.items.find(i => i.id === boot.id)).toMatchObject({ notes: '隐去的原文', quantity: 1 });
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{ content: '我看过过桥凭证' }]);
});

it('未展示的备注与本轮须归还的借物一并待核对，不给玩家新增资产，也不吞掉其他人物记忆', () => {
  useNpc.getState().upsertNpc('C2', { name: '林瑞', onScene: true, gender: '男' });
  const ops = [loan, insert('/NPC/C2/记忆/-', { 内容: '我在桥头值守' }), ...scene, insert(notePath, '沾了泥')];
  const before = useItems.getState().items;
  const plan = noteUpdate(ops);
  expect(plan.issues).toMatchObject([{ code: 'MVU-300', indices: [0, 4], level: '跳过' }]);
  expect(plan.issues![0].reason).toContain('交接待核对');
  plan.apply!();
  expect(useItems.getState().items).toEqual(before);
  expect(useNpc.getState().npcs.C1.items.find(i => i.id === boot.id)?.notes ?? '').toBe('');
  expect(useCharacters.getState().characters.C2.memory?.shortTerm).toMatchObject([{ content: '我在桥头值守' }]);
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{ content: '我看过过桥凭证' }]);
});

it('严格模式仍拦截缺项，备注实际可见时沿用普通校验', () => {
  const ops = [...scene, replace(notePath, '擦去泥迹')];
  expect(noteUpdate(ops, { strict: true }).plan.pending).toBeTruthy();
  const full = noteUpdate(ops, { show: true });
  expect(full.issues).toBeUndefined();
  full.apply!();
  expect(useNpc.getState().npcs.C1.items.find(i => i.id === boot.id)?.notes).toBe('擦去泥迹');
});

it.each([{ hide: 'person' }, { hide: 'item' }, { hide: 'goal' }, { locked: true }])(
  '整人、整物、其他叙事不可见或物品上锁时不拆分 %#', options => {
    const plan = noteUpdate([replace(notePath, '沾了泥'), ...scene], options);
    expect(plan.issues?.some(i => i.indices?.includes(0) && i.indices.includes(2))).toBe(true);
  });

it.each([
  replace(notePath, '第二笔'), replace('/NPC/C1/物品/I_C1_01/数量', 0), replace('/NPC/C1/私密档案', { 当前心事: '隐藏' }),
  insert('/物品/-', { ...loan.value as object, 标签: ['赠品'] }), insert('/交易事件/-', { 类型: '转移' }),
  replace('/主角/乐园币', 3), loan,
])('重复写、隐私、交接、收支及多笔借用仍保持原关联 %#', extra => {
  const ops = [loan, ...scene, replace(notePath, '沾了泥'), extra];
  const plan = noteUpdate(ops);
  expect(plan.issues?.some(i => i.indices?.includes(0) && i.indices.includes(2) && i.indices.includes(3))).toBe(true);
});


function skillScene(mode = '') {
  const id = 'S_C1_01';
  const cast = useCharacters.getState();
  cast.addSkill('C1', { id, name: '疾行', level: 'Lv.1', desc: '轻装前行', effect: '加快步伐',
    target: '自己', cost: 'EP5', cooldown: '2回合', skillType: '主动' });
  cast.addTrait('C1', { name: '耳聪', effect: '听得更远', desc: '辨别方向', rarity: 'D' });
  if (mode === 'locked') useLocks.getState().lock(lkCharSkill('C1', '疾行', 'effect'), '加快步伐');
  useNpc.getState().upsertNpc('C1', { gender: '男', items: [boot], mvuLoadoutReady: { gear: true, skills: true, traits: true } });
  const base = buildMvuSnapshot(input).data;
  const data = mode === 'full' ? base : selectCastLoadout(base, base, input, '', '');
  if (mode === 'noSkill') delete object(actor(data).技能)[id];
  const ops = [...scene, insert('/NPC/C1/技能/' + id + '/目标', '全队'), insert('/NPC/C1/技能/' + id + '/效果', '瞬移'),
    insert('/NPC/C1/天赋/耳聪/效果', '辨认所有人'), insert('/NPC/C1/物品/I_C1_01/效果', '提高移速')];
  if (mode === 'private') ops.push(replace('/NPC/C1/私密档案', { 当前心事: '未公开' }));
  if (mode === 'transfer') ops.push(insert('/物品/-', { 名称: '皮靴', 品级: '白色', 类型: '防具', 数量: 1, 效果: '防水' }));
  const update = '<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  return prepareMvuSettlement('白榆核验过桥凭证后继续沿桥巡逻。', { update, sentView: { data, separate: true } },
    input, [], { relaxed: true, separate: true });
}

it('独立结算把精简人物摘要误当空白时，整批技能、天赋和装备明细均保持原样，仍结算可见记忆', () => {
  const plan = skillScene();
  expect(plan.issues).toMatchObject([{ code: 'MVU-400', indices: [2, 3, 4, 5], level: '跳过' }]);
  expect(plan.issues![0].reason).not.toMatch(/瞬移|加快步伐|听得更远/);
  plan.apply!();
  expect(useCharacters.getState().characters.C1).toMatchObject({
    skills: [{ target: '自己', effect: '加快步伐' }], traits: [{ effect: '听得更远' }],
    memory: { shortTerm: [{ content: '我看过过桥凭证' }] },
  });
  expect(useNpc.getState().npcs.C1.items.find(i => i.id === boot.id)?.effect).toBe('防水');
});

it.each(['full', 'noSkill', 'locked', 'private', 'transfer'])('精简明细保护不改变整条档案、锁、隐私或交易核验 %s', mode => {
  const plan = skillScene(mode);
  expect(plan.issues?.some(i => i.indices?.includes(1) && i.indices.includes(2))).toBe(true);
  plan.apply?.();
  expect(useCharacters.getState().characters.C1.skills[0]).toMatchObject({ target: '自己', effect: '加快步伐' });
  expect(useNpc.getState().npcs.C1.privateArchive).toBeUndefined();
});

const badPrivate=replace('/NPC/C1/私密档案',{当前心事:'不写入'});
const visible=[replace('/NPC/C1/状态','守门'),replace('/NPC/C1/当前动机','巡桥'),
  insert('/NPC/C1/记忆/-',{内容:'桥边已核验凭证'})];
it('不适用档案的整栏写入仍明确拒绝，正确叙事保留，拒绝项按原始序号可核对',()=>{
  useNpc.getState().upsertNpc('C1',{gender:'男'});
  const ops=[...visible,badPrivate];
  const strict=npcUpdate(ops,true);
  expect(strict.plan.pending).toBeTruthy();
  const plan=npcUpdate(ops);
  expect(plan.issues).toMatchObject([{code:'MVU-400',indices:[3],level:'跳过'}]);
  expect(plan.issues![0].reason).not.toContain('不写入');
  plan.apply!();
  const n=useNpc.getState().npcs.C1;
  expect(n.privateArchive).toBeUndefined();
  expect(n.status).toBe('守门');
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{content:'桥边已核验凭证'}]);
});
it.each([badPrivate,replace('/NPC/C1/性别','女'),replace('/NPC/C1/生物强度','T1'),
  insert('/NPC/C1/物品/-',{名称:'草药',类型:'材料',效果:'入药',数量:1,品级:'白色'})])(
  '重复私密写入、身份或物品变动时不拆分关联数据 %#',op=>{
    useNpc.getState().upsertNpc('C1',{gender:'男'});
    const plan=npcUpdate([...visible,badPrivate,op]);
    expect(plan.issues?.some(i=>i.indices?.includes(3)&&i.indices.includes(2))).toBe(true);
    expect(useNpc.getState().npcs.C1.privateArchive).toBeUndefined();
  });

it.each(['', '人类'])('独立更新重复插入种族（原值「%s」）时同组状态和记忆一起生效', species => {
  useNpc.getState().upsertNpc('C1', { extra: { 种族: species, 自定义: '保留' } });
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, true);
  const source = splitMvuRequest(messages, input, [useSettings.getState().api]).mvuOriginal!;
  const ops = [replace('/NPC/C1/状态', '守门'), insert('/NPC/C1/附加信息/种族', '人类'),
    insert('/NPC/C1/记忆/-', { 内容: '看过新凭证' })];
  const update = '<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const plan = prepareMvuSettlement('白榆站在门口，接过凭证。', { ...source, update }, input, [], { separate: true, relaxed: true });
  expect(plan.plan.pending).toBeUndefined();
  expect(plan.issues ?? []).toEqual([]);
  plan.apply!();
  expect(useNpc.getState().npcs.C1).toMatchObject({ status: '守门', extra: { 种族: '人类', 自定义: '保留' } });
  expect(useCharacters.getState().characters.C1.memory?.shortTerm).toMatchObject([{ content: '看过新凭证' }]);
});

it('种族补录不覆盖冲突值、锁、离场人物或同批操作，严格模式保留原协议', () => {
  const data = buildMvuSnapshot(input).data;
  const entry = insert('/在场NPC/C1/附加信息/种族', '人类');
  expect(() => applyMvuPatch([entry], data)).toThrow(/insert/);
  for (const other of [entry, replace(entry.path, '人类'), replace('/在场NPC/C1/附加信息', {})]) {
    expect(withRelaxedMvu(true, () => repairPatch([entry, other], data).patch)).toEqual([entry, other]);
  }
  for (const change of [{ 附加信息: { 种族: '精灵' } }, { _锁定: ['附加信息'] }, { _锁定: ['附加信息/种族'] },
    { _锁定: null }, { 在场: false }]) {
    const copy = structuredClone(data);
    Object.assign(actor(copy), change);
    expect(() => applyMvuPatch([entry], copy, undefined, [], { relaxed: true })).toThrow(/insert/);
  }
});

it('只转换在场、未锁、空白或同值的档案文本，保留原序号且不改写输入', () => {
  useNpc.getState().upsertNpc('C1', { gender: '男', appearanceDetail: '  ' });
  const data = buildMvuSnapshot(input).data;
  const notes: string[] = [], raw = structuredClone(details);
  const patch = (ops: object[], relaxed = true) =>
    applyMvuPatch(ops, data, undefined, notes, { relaxed }, [37, 38, 39, 40]);
  expect(() => patch(details, false)).toThrow(/insert/);
  expect(actor(patch(details))).toMatchObject({ 性别: '男', 外貌详情: '左耳有旧伤', 原则底线: '不让无关人员通过' });
  expect(notes.map(text => text.match(/^第\d+条/)?.[0])).toEqual(['第38条', '第39条', '第40条', '第41条']);
  expect(details).toEqual(raw);
  expect(actor(data).外貌详情).toBe('  ');
  for (const [field, value] of [['性别', '女'], ['原则底线', ' '], ['外貌详情', 5], ['HP', '1'], ['在场', '是'],
    ['身份', '新身份'], ['_归属世界', '新世界'], ['私密档案', '文本'], ['附加信息/位置', '门口']] as const) {
    // 不存在的新键可能允许 insert，不能把它或受保护的栏位转为覆盖。
    const original = insert('/在场NPC/C1/' + field, value);
    expect(withRelaxedMvu(true, () => repairPatch([original], data).patch), field).toEqual([original]);
    if (Object.hasOwn(actor(data), field)) expect(() => patch([insert('/NPC/C1/' + field, value)]), field).toThrow();
  }
  const entry = insert('/在场NPC/C1/原则底线', '守信');
  for (const other of [entry, replace(entry.path, '守信'), replace('/在场NPC/C1', {}), replace('/在场NPC', {}),
    { op: 'move', from: entry.path, to: '/在场NPC/C1/背景' }, { op: 'move', from: '/在场NPC/C1/背景', to: entry.path }]) {
    expect(withRelaxedMvu(true, () => repairPatch([entry, other], data).patch)).toEqual([entry, other]);
  }
  for (const change of [{ 在场: false }, { _锁定: ['原则底线'] }, { _锁定: null }, { 原则底线: false }, { 原则底线: '旧记录' }]) {
    const copy = structuredClone(data);
    Object.assign(actor(copy), change);
    expect(() => applyMvuPatch([entry], copy, undefined, undefined, { relaxed: true })).toThrow(/insert/);
  }
  useLocks.getState().lock(lkNpcField('C1', 'gender'));
  expect(() => applyMvuPatch([details[0]], buildMvuSnapshot(input).data, undefined, undefined, { relaxed: true })).toThrow();
});

it.each([
  ['', '手动保留', 'insert 不能覆盖已有键'],
  ['旧约定', '', '生成期间变量已改变'],
])('生成期间从「%s」手动改为「%s」不被补录覆盖，也不影响其他组', (before, current, reason) => {
  useNpc.getState().upsertNpc('C1', { principles: before });
  const base = buildMvuSnapshot(input);
  useNpc.getState().upsertNpc('C1', { principles: current });
  const update = '<UpdateVariable><Analysis>Guard.</Analysis><JSONPatch>' +
    JSON.stringify([details[3], replace('/世界/天气', '薄雾')]) + '</JSONPatch></UpdateVariable>';
  const result = prepareMvuSettlement('白榆仍守在门边。', {
    update, actionData: base.data, actionRules: base.rules,
  }, input, [], { relaxed: true });
  expect(result.issues?.[0].reason).toContain(reason);
  result.apply!();
  expect(useNpc.getState().npcs.C1.principles).toBe(current);
  expect(useMisc.getState().weather).toBe('薄雾');
});

it.each([0, 1])('仅处理在场角色，保留空表、写入口、锁、零值和行动前查询，预算 %i', budget => {
  useLocks.getState().lock(lkNpcField('C1', 'personality'));
  useLocks.getState().lock(lkNpcField('C1', '位置'));
  const base = buildMvuSnapshot(input), saved = structuredClone(base.data);
  const policy = { ...captureContext(base.data), budget };
  const fourth = projectMvuContext(base, input, '', '随正文',
    { ...policy, options: { ...policy.options, compactNpcFields: false } });
  const day = projectMvuContext(base, input, '', '随正文', policy);
  expect(day.stats.sent).toBeLessThan(fourth.stats.sent);
  expect(day.stats.original).toBe(fourth.stats.original);
  expect(Object.values(day.stats.sections).reduce((sum, value) => sum + value, 0)).toBe(day.prompt.length);
  const visible = table(day.prompt);
  expect(visible).toMatchObject({ NPC: { C1: {
    物品: {}, 技能: {}, 天赋: {}, 称号: {}, 限时状态: {}, 经历: [], 记忆: [],
    性格: '', 好感度: 0, 战斗中: false, 附加信息: { 位置: '', 自定义: '' },
    _锁定: expect.arrayContaining(['性格', '附加信息/位置']),
  } } });
  expect(actor(day.data)).not.toHaveProperty('当前动机');
  expect(object(day.data.宠物).G1).not.toHaveProperty('当前动机');
  expect(day.prompt).toContain(profileReview(fourth.data));
  expect(day.prompt).toContain('有新事实时按原路径逐项 replace');
  for (const group of ['主角', '主角档案', '物品', '技能', '基础属性', '自定义变量'])
    expect(visible[group]).toEqual(table(fourth.prompt)[group]);
  expect(base.data).toEqual(saved);
});

it('只合并相同效果、编号和只读数值，独立倍率、不同描述和资源条件保留', () => {
  const raw = {
    在场NPC: { C1: { 在场: true,
      背包: { I1: { _编号: 'I1', 数量: 0, 已装备: false, 槽位: '', 效果: '挡风', 简介: '挡风', 外观: '',
        数值: { grade: 3, statLines: ['敏捷+1'] }, _数值: { grade: 3, statLines: ['敏捷+1'], affix: '夜行', combat: { secret: true } } } },
      技能: { S1: { _编号: '原名', 效果: '破甲', 描述: '破甲两秒', 数值: { grade: 1, summonProfile: { count: 2 } },
        _数值: { grade: 2, summonProfile: { count: 2 }, resGate: { id: '门槛', amount: 0 } } } },
      天赋: { 灵敏: { 效果: '明察', 描述: '明察', _锁定: ['描述'], 移除: false } },
      限时状态: { D1: { _编号: 'D1', 时长: '3回合', _开始回合: 0, _持续回合: 3, _战斗修正: { 倍率: 1 },
        效果: '减速', 描述: '减速', 属性加成: { 力量: 0 }, 解除: false } },
    } },
    宠物: { G2: { 在场: false, 种类: '黑猫', 阶位: '' } },
    自定义变量: { NPC: { 姓名: '', _数值: {} } },
  };
  const copy = structuredClone(raw), view = compactNpcFields(raw);
  const result = actor(view);
  expect(object(result.背包).I1).toEqual({ 数量: 0, 已装备: false, 槽位: '', 效果: '挡风',
    数值: { grade: 3, statLines: ['敏捷+1'] }, _数值: { affix: '夜行' } });
  expect(object(result.技能).S1).toEqual({ ...raw.在场NPC.C1.技能.S1, _数值: { grade: 2, resGate: { id: '门槛', amount: 0 } } });
  expect(result.天赋).toEqual(raw.在场NPC.C1.天赋);
  expect(object(result.限时状态).D1).toEqual({ 时长: '3回合', _开始回合: 0, _持续回合: 3, _战斗修正: { 倍率: 1 },
    效果: '减速', 属性加成: { 力量: 0 }, 解除: false });
  expect(view.自定义变量).toEqual(raw.自定义变量);
  expect(view.宠物).toEqual(raw.宠物);
  expect(raw).toEqual(copy);
  expect(formatMvuMacro(view, 'stat_data.在场NPC.C1.背包.I1.简介')).toBe('挡风');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1._数值.grade')).toBe('3');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1._数值.combat')).toBe('');
  expect(formatMvuMacro(view, 'stat_data.NPC.C1.物品.I1')).not.toContain('简介');
});

it('精确比较量化指标，保留不同伤害、目标数、资源门槛和不同单位', () => {
  const raw = { 宠物: { G1: { 在场: true, 技能: { S1: {
    伤害: '120%', 属性加成: '力量+10', 数值: { maxTargets: 2 },
    _数值: { combat: { secret: true }, resCost: { id: '怒气', amount: 0 }, resGate: { id: '专注', amount: 5 },
      mvu: { metrics: [
        { label: '目标上限', value: '2 名' }, { label: '目标上限', value: '2 组' },
        { label: '每段伤害', value: '110%' }, { label: '力量', value: '+1' }, { label: '力量', value: '+10' },
      ] } },
  } } } } };
  const text = formatMvuVariable(compactNpcFields(raw), 'stat_data.宠物');
  expect(text).toContain('目标上限 2 组，每段伤害 110%，力量 +1');
  expect(text).toContain('maxTargets: 2');
  expect(text).toContain('怒气');
  expect(text).toContain('专注');
  expect(text).not.toMatch(/目标上限 2 名|力量 \+10|secret|combat:/);
});

it.each([false, true])('按原路径首次写入档案、位置与宠物物品，锁定字段不可绕过，独立更新 %s', separate => {
  useLocks.getState().lock(lkNpcField('C1', 'personality'));
  const messages = insertMvuPrompt([{ role: 'system', content: '剧情' }, { role: 'user', content: input }], input, separate);
  const request = splitMvuRequest(messages, input, separate ? [useSettings.getState().api] : undefined);
  const source = request.mvuOriginal!;
  expect(source.prompt).toBe(renderMvu({ ...buildMvuSnapshot(input), input }, separate));
  expect(actor(source.actionData!).当前动机).toBe('');
  const plan = (ops: object[]) => {
    const story = '白榆站在西门旁，留心过往行人的动向。白狐得到一块铁矿。';
    const update = '<UpdateVariable><Analysis>Confirmed.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
    return prepareMvuSettlement(separate ? story : story + update, separate ? { ...source, update } : source, input);
  };
  const locked = plan([replace('/NPC/C1/性格', '守信')]);
  expect(locked.plan.pending ?? JSON.stringify(locked.issues)).toContain('锁定');
  const valid = plan([replace('/NPC/C1/附加信息/位置', '西门旁'),
    replace('/NPC/C1/当前动机', '他准备守住西门并逐一核对来往人员的通行凭据以免有人冒名潜入城中'),
    { op: 'insert', path: '/宠物/G1/物品/-', value: { 名称: '铁矿', 类型: '材料', 品级: '白色', 效果: '冶炼' } }]);
  expect(valid.plan.pending).toBeUndefined();
  valid.apply!();
  expect(useNpc.getState().npcs.C1.extra?.位置).toBe('西门旁');
  expect(useNpc.getState().npcs.C1.motiveNow).toContain('西门');
  expect(useNpc.getState().npcs.G1.items?.[0].name).toBe('铁矿');
});

it('开关只控制字段省略，重算使用行动前选项与数据，宏不恢复上轮已省略的装备详情', () => {
  useCharacters.getState().addSkill('C1', { id: 'S1', name: '巡查', level: 'Lv.1', desc: '辨认字迹', effect: '辨认字迹' });
  const base = buildMvuSnapshot(input), policy = captureContext(base.data);
  const before = projectMvuContext(base, input, '', '重算', policy, { json: true });
  const macros = contextForMacros(base, input);
  expect(formatMvuMacro(macros, 'stat_data.NPC.C1.技能.S1.描述')).toBe('');
  expect(formatMvuVariable(macros, 'stat_data')).toBe(before.prompt.split('<status_current_variable>\n')[1].split('\n</status_current_variable>')[0]);
  const details = contextForMacros(base, '查看白榆的技能');
  expect(formatMvuMacro(details, 'stat_data.NPC.C1.技能.S1.描述')).toBe('辨认字迹');
  expect(formatMvuMacro(details, 'stat_data.NPC.C1.技能.S1').match(/辨认字迹/g)).toHaveLength(1);
  useSettings.getState().setMvuContext({ compactNpcFields: false });
  useNpc.getState().upsertNpc('C1', { motiveNow: '回到营地' });
  expect(actor(contextForMacros(base, input)).当前动机).toBe('');
  expect(projectMvuContext(base, input, '', '重算', policy, { json: true }).prompt).toBe(before.prompt);
});
