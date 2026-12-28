import { afterEach, beforeEach, expect, it } from 'vitest';
import { useTeam } from '../../store/adventureTeamStore';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { buildCast, castSceneEvidence, planCast } from './cast';
import { parseMvuReply } from './protocol';

const put = useNpc.getState().upsertNpc;
const all = () => useNpc.getState().npcs;
const set = (id: string, field: string, value: unknown) => ({ op: 'replace', path: '/在场NPC/' + id + '/' + field, value });
const recall = { op: 'insert', path: '/返场NPC/-', value: 'C8' };
const add = (name: string) => ({ op: 'insert', path: '/新增NPC/-', value: {
  姓名: name, 身份: '店员', 好感度: -20, HP: 10, 背景: '旧档不应覆盖', 新增物品: [{ 名称: '不应重复发放' }],
} });
function plan(ops: object[], text: string, input = '', fill = false) {
  const before = buildCast(input).data;
  const reply = '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  return planCast(before, parseMvuReply(reply, before), text, fill);
}

beforeEach(() => {
  useMisc.setState({ turnCount: 8, worldName: '雪山' });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  put('C1', { name: '向导', onScene: true, hp: 80, maxHp: 100 });
  put('C8', { name: '晚秋|女', onScene: false, hp: 24, maxHp: 100, favor: 51, profession: '医师',
    npcTag: '土著', worldName: '雪山', background: '旧档', innerVoice: '独白', extra: { 化名: '霜叶', 昵称: '小秋' } });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useTeam.setState(useTeam.getInitialState());
  localStorage.clear();
});

it('场外索引只含可返场人物的编号和姓名，点名才展开，隐藏不可操作的人物', () => {
  put('C2', { name: '归档者', onScene: false, archived: true });
  put('C3', { name: '冻结者', onScene: false, frozenAt: 0 });
  put('C4', { name: '派遣者', onScene: false });
  put('C5', { name: '已故者', onScene: false, status: '已死亡' });
  put('C6', { name: '异界者', onScene: false, npcTag: '土著', worldName: '月城' });
  put('C7', { name: '锁定者', onScene: false });
  put('G9', { name: '小白', onScene: false, npcTag: '宠物' });
  useLocks.getState().lock(lkNpcField('C7', 'onScene'));
  useTeam.getState().beginDispatch({ id: 'd1', startTurn: 6, endTurn: 9, memberIds: ['C4'], memberNames: ['派遣者'],
    offer: { id: 'q1', title: '护送', world: '雪山', tier: 1, turns: 3, slots: 1, minPower: 1, danger: 0 } });
  const { data } = buildCast('');
  expect(data._离场NPC).toEqual({ C8: '晚秋' });
  expect(JSON.stringify(data)).not.toMatch(/霜叶|小秋|独白|旧档|归档者|冻结者|派遣者|已故者|异界者|锁定者/);
  expect(buildCast('寻找霜叶').data).toMatchObject({ 在场NPC: { C8: { 姓名: '晚秋', 在场: false } } });
  expect(() => plan([{ op: 'replace', path: '/_离场NPC/C8', value: '另一个人' }], '')).toThrow('只读');
  for (const value of ['C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'G9', 'C90']) {
    expect(() => plan([{ ...recall, value }], '众人来到门外。')).toThrow('返场');
  }
});

it.each([[recall, '晚秋'], [add('晚秋'), '晚秋'], [add('霜叶'), '霜叶']] as const)(
  '玩家未点名也能依据正文恢复原档，误新增不重发物品或重置血量 %j', (op, name) => {
    const write = plan([op], name + '推门而入。');
    expect(all().C8.onScene).toBe(false);
    write();
    expect(Object.keys(all())).toEqual(['C1', 'C8']);
    expect(all().C8).toMatchObject({ name: '晚秋', profession: '医师', onScene: true, hp: 24, favor: 51,
      background: '旧档', items: [], lastSeenTurn: 8 });
  });

it.each(['你想起晚秋推门而入的那一幕。', '据说晚秋已经回来了。', '晚秋在电话里说她走进了大厅。',
  '通讯频道里，晚秋的身影出现了。', '“晚秋已经回来了。”向导说。', '晚秋并没有回到大厅。',
  '如果晚秋走进来，该怎么办？', '向导提到晚秋。', '晚秋目送你走进房间。', '远方传来晚秋的消息。'])(
  '仅提及、传闻、远程或假设时，显式返场、旧路径与误新增均不可召回 %s', text => {
    expect(castSceneEvidence(all().C8, text)).toBe('mention');
    expect(() => plan([recall], text)).toThrow('返场');
    expect(() => plan([add('晚秋')], text)).toThrow('返场');
    expect(() => plan([set('C8', '在场', true)], text, '寻找晚秋')).toThrow('返场');
    expect(all().C8.onScene).toBe(false);
  });

it.each(['晚秋推门而入，提起昨日的事。', '晚秋没有回话，走进大厅。', '你想起晚秋。晚秋朝你招手。',
  '晚秋拎着木箱向你点头。'])('传闻和否定不能否决同一轮另有现场互动的明确返场 %s', story => {
  plan([recall], story)();
  expect(all().C8).toMatchObject({ onScene: true, lastSeenTurn: 8, background: '旧档' });
});

it('不根据提及私自改动，不根据有歧义的别名创建、合并或恢复角色', () => {
  const before = all();
  plan([], '晚秋回到大厅。向导离开了。')();
  expect(all()).toBe(before);
  put('C2', { name: '春分', extra: { 别名: '霜叶' }, archived: true, onScene: false });
  expect(() => plan([add('霜叶')], '霜叶推门而入。')).toThrow('姓名重复');
  expect(() => plan([recall], '霜叶推门而入。')).toThrow('返场');
  const duplicate = { op: 'insert', path: '/新增NPC/-', value: { 姓名: '晚秋', 身份: '员工' } };
  expect(() => plan([duplicate], '晚秋来到门口。', '', true)).toThrow('姓名重复');
  expect(() => plan([recall], '晚秋来到门口。', '', true)).toThrow('返场');
});

it('队友退出和离场分别核验，退队不自动离场，离场记当前回合', () => {
  put('C1', { partyMember: true });
  const quit = set('C1', '退出队伍', true);
  const exit = set('C1', '在场', false);
  plan([exit], '向导走出了大厅。')();
  expect(all().C1).toMatchObject({ partyMember: true, onScene: false, lastSeenTurn: 8 });
  plan([set('C1', '在场', true)], '向导回到大厅。', '寻找向导')();
  expect(all().C1).toMatchObject({ partyMember: true, onScene: true });
  expect(() => plan([quit, exit], '向导退出队伍。')).toThrow('离场');
  expect(() => plan([quit, exit], '你想起向导退出队伍并离开大厅的那天。')).toThrow('队伍');
  plan([quit], '向导退出了队伍。')();
  expect(all().C1).toMatchObject({ partyMember: false, onScene: true });
  put('C1', { partyMember: true });
  plan([quit, exit], '向导退出队伍，转身走出大厅。')();
  expect(all().C1).toMatchObject({ partyMember: false, onScene: false, lastSeenTurn: 8 });
});

it('同一人物道别后省略主语的离场可核验，换人、传闻、否定与等待均不算离场', () => {
  put('C1', { name: '叶青' });
  const exit = set('C1', '在场', false);
  for (const story of ['叶青向你道别，晚秋离开了酒馆。', '叶青向你道别，你离开了酒馆。',
    '叶青向你道别，等候同伴离开。', '叶青向你道别，并未离开。', '你回忆起叶青向你道别，离开了酒馆。',
    '传闻叶青向你道别，离开了酒馆。', '叶青向你道别，准备离开。', '叶青目送晚秋离开。']) {
    expect(() => plan([exit], story), story).toThrow('离场');
  }
  expect(castSceneEvidence(all().C1, '叶青向你挥手道别，随后转身走出酒馆。')).toBe('departure');
  plan([exit], '叶青向你道别，离开了酒馆。蚀刻短刀在一次格挡中磨损到零耐久。')();
  expect(all().C1).toMatchObject({ onScene: false, lastSeenTurn: 8 });
});

it('连续动作中的离开和再次返回按最后的明确证据核验，其他人移动不算离场', () => {
  put('C1', { name: '叶青' });
  const fact = (s: string) => castSceneEvidence(all().C1, s);
  const departure = '叶青大口喘气，吐出泥沙，把手杖放下，踉跄着扶着墙，头也不回地往大厅东侧的长廊挪去。';
  expect(fact(departure)).toBe('departure');
  expect(fact('叶青推门而入，随后走出大厅。')).toBe('departure');
  expect(fact(departure + '叶青又回到了门口。')).toBe('arrival');
  for (const prose of ['叶青扶着墙，林川头也不回地往门外走去。', '叶青目送林川，头也不回地往门外走去。',
    '叶青扶着墙，朝长廊望去。', '叶青扶着墙，准备头也不回地往门外走去。', '叶青收起刀，林川走出大厅。'])
    expect(fact(prose)).not.toBe('departure');
});

it('明确死亡自动归零，濒死与传言不能判死，不删除档案或解锁人物', () => {
  const died = [set('C1', '状态', '已死亡'), set('C1', 'HP', 0)];
  const evidence = '向导当场身亡。';
  useLocks.getState().lock(lkNpcField('C1', 'hp'));
  expect(() => plan(died.slice(0, 1), evidence)).toThrow('HP');
  useLocks.getState().clearLocks();
  expect(() => plan(died, '向导听说队友死亡。')).toThrow('死亡');
  expect(() => plan(died, '向导濒临死亡。')).toThrow('死亡');
  useLocks.getState().lock(lkNpcField('C1', 'onScene'));
  expect(() => plan(died, evidence)).toThrow('锁定');
  useLocks.getState().clearLocks();
  put('C1', { partyMember: true });
  plan(died.slice(0, 1), evidence)();
  expect(all().C1).toMatchObject({ name: '向导', isDead: true, hp: 0, onScene: false, partyMember: false });
  expect(buildCast('向导').data._离场NPC).toEqual({ C8: '晚秋' });
  expect(() => plan([add('向导')], '向导回到现场。')).toThrow('返场');
});

it('返场回包与提交期间检查旧索引、重复指令、场景锁和档案一致性', () => {
  const story = '晚秋走进大厅。';
  expect(() => plan([recall, recall], story)).toThrow('唯一');
  const write = plan([recall], story);
  useLocks.getState().lock(lkNpcField('C8', 'onScene'));
  expect(write).toThrow('锁定');
  useLocks.getState().clearLocks();
  const write2 = plan([recall], story);
  put('C8', { archived: true });
  expect(write2).toThrow('档案');
  expect(all().C8.onScene).toBe(false);
});
