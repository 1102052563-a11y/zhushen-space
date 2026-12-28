import { beforeEach, describe, expect, it } from 'vitest';
import { load } from 'js-yaml';
import { useTeam } from '../../store/adventureTeamStore';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useSettings } from '../../store/settingsStore';
import { healWatchdog } from '../ledger/watchdog';
import { finishEvolution, prepareEvolution } from '../narrativeSettlement';
import { pruneGhostNpcs } from '../narrativeVitals';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { buildCast, planCast } from './cast';
import { withMvuBounds } from './limits';
import { parseMvuReply } from './protocol';

type Row = Record<string, unknown>;
type Cast = { 在场NPC: Record<string, Row>; 宠物: Record<string, Row>; 新增NPC: Row[]; 新增宠物: Row[] };
const current = (input = '') => buildCast(input).data as Cast;
const npcs = () => useNpc.getState().npcs;
const add = useNpc.getState().upsertNpc;
const person = { 姓名: '林川', 身份: '巡逻守卫' };
const fox = { 姓名: '小白', 种类: '白狐', 主人: 'B1' };

function publish(turn: number, apply?: () => void) {
  const ctx = { book: new TurnSettlement(turn), narrative: '向导转身离去。hp.C1 = 10', combat: null,
    facilityGranted: [], onTerritoryNotice() {}, onItemNotice() {} };
  ctx.book.apply(ctx.narrative, 'narrative', { mvu: { plan: {}, commands: '', apply } });
  return ctx;
}

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
  useMisc.setState({ turnCount: 7, worldName: '雪山' });
  usePlayer.getState().setProfile({ name: '阿明' });
  add('C1', { name: '向导', favor: 6, attrs: { str: 6, agi: 7, con: 10, int: 7, cha: 10, luck: 5 },
    hp: 160, maxHp: 200, mp: 80, maxMp: 105 });
  add('C8', { name: '晚秋', onScene: false });
  add('G1', { name: '黑羽', npcTag: '宠物', profession: '乌鸦', ownerId: 'C1', hp: 32, maxHp: 40, mp: 12, maxMp: 20 });
});

describe('MVU 角色与宠物', () => {
  it('结薪时的长状态按原文入档，仍限制长度、换行和字段锁', () => {
    const before = current();
    const plan = (状态: string) => {
      const after = structuredClone(before);
      after.在场NPC.C1.状态 = 状态;
      return planCast(before, after);
    };
    const status = '已验收并结清当日工钱，'.repeat(11) + '回前仓巡火';
    expect(status.length).toBeGreaterThan(120);
    expect(buildCast('').rules).toContain('状态限 512 字符');
    expect(() => plan('甲'.repeat(512))).not.toThrow();
    expect(() => plan('甲'.repeat(513))).toThrow();
    expect(() => plan('已结薪\n回前仓')).toThrow();
    useLocks.getState().lock(lkNpcField('C1', 'status'), '锁定');
    expect(() => plan(status)).toThrow('锁定');
    useLocks.getState().clearLocks();
    plan(status)();
    expect(npcs().C1.status).toBe(status);
  });

  it('按档案标签分组，屏蔽死亡、手动归档、冻结、占位和锁定角色，只召回点名的离场角色', () => {
    add('C2', { name: '金铃', npcTag: '召唤物' });
    add('G2', { name: '猎人', npcTag: '土著' });
    add('C3', { name: '死者', isDead: true });
    add('C4', { name: '收纳', archived: true });
    add('C5', { name: '冻结', frozenAt: 0 });
    add('C6', { name: '白夜', isCanonLocked: true });
    add('C7', { name: 'C7' });
    const { rules } = buildCast('');
    expect(load('变量更新规则:\n' + rules)).toMatchObject({ 变量更新规则: { NPC: { type: 'object' }, 宠物: { type: 'object' } } });
    expect(rules).toContain('insert /NPC/林川');
    expect(rules).toContain('replace /NPC/C1/好感度');
    expect(rules).toContain('/NPC/C8/在场');
    expect(rules).not.toContain('返场NPC');
    expect(rules).not.toMatch(/新增NPC|在场NPC/);
    expect(Object.keys(current().在场NPC).sort()).toEqual(['C1', 'G2']);
    expect(current().宠物).toMatchObject({ G1: { 主人: 'C1' }, C2: { 主人: 'B1' } });
    expect(current('晚秋、白夜、收纳与冻结').在场NPC.C8.在场).toBe(false);
    expect(current('C8回来').在场NPC.C8.姓名).toBe('晚秋');
    const old = npcs();
    planCast(current(), current())();
    expect(npcs()).toBe(old);
  });

  it('原卡编号与本机编号独立保存，旧角色没有绑定时不猜测，绑定不能被模型改写', () => {
    const before = current();
    const after = structuredClone(before);
    after.新增NPC.push({ ...person, UID: 'char_001' });
    const write = planCast(before, after);
    after.新增NPC[0].UID = 'char_altered';
    runStateTransaction('原卡人物建档', write);
    expect(npcs().C2).toMatchObject({ name: '林川', mvuUid: 'char_001' });
    const options = useNpc.persist.getOptions();
    const saved = JSON.parse(JSON.stringify(options.partialize!(useNpc.getState())));
    expect(options.merge!(saved, useNpc.getInitialState()).npcs.C2.mvuUid).toBe('char_001');
    add('C2', { mvuUid: 'char_forged' });
    const snap = current();
    expect(snap.在场NPC.C1).not.toHaveProperty('_原卡编号');
    expect(snap.在场NPC.C2._原卡编号).toBe('char_001');
    const forged = structuredClone(snap);
    forged.在场NPC.C2._原卡编号 = 'char_999';
    expect(() => planCast(snap, forged)).toThrow('原卡编号只读');
    const update = structuredClone(snap);
    update.在场NPC.C2.在场 = false;
    planCast(snap, update, '林川走出了大厅。')();
    expect(current('林川').在场NPC.C2).toMatchObject({ 在场: false, _原卡编号: 'char_001' });
    const outside = current();
    const back = structuredClone(outside);
    back.新增NPC.push({ ...person, UID: 'char_002' });
    expect(() => planCast(outside, back, '林川推门而入。')).toThrow('与同名档案不符');
    back.新增NPC[0].UID = 'char_001';
    planCast(outside, back, '林川推门而入。')();
    expect(npcs().C2).toMatchObject({ onScene: true, mvuUid: 'char_001' });
  });

  it('不能靠自动合并同名档案转移原卡编号', () => {
    add('C3', { name: '向导', mvuUid: 'char_007' });
    expect(useNpc.getState().dedupeByName()).toBe(0);
    expect(npcs().C1.mvuUid).toBeUndefined();
    expect(npcs().C3.mvuUid).toBe('char_007');
  });

  it('同批、归档和场外旧角色占用的 UID 均不能被冒领，存量歧义绑定不用于寻址', () => {
    add('C6', { name: '白夜', archived: true, onScene: false, mvuUid: 'char_006' });
    add('C5', { name: '曲明', mvuUid: 'char_006' });
    const original = npcs();
    const snap = current();
    expect(snap.在场NPC.C5).not.toHaveProperty('_原卡编号');
    for (const entries of [
      [{ ...person, UID: 'char_006' }],
      [{ ...person, UID: 'char_010' }, { 姓名: '田远', 身份: '医师', UID: 'char_010' }],
      [{ 姓名: '晚秋', 身份: '医师', UID: 'char_008' }],
    ]) {
      const after = structuredClone(snap);
      after.新增NPC.push(...entries);
      expect(() => planCast(snap, after)).toThrow('原卡人物编号');
      expect(npcs()).toBe(original);
    }
  });

  it('新建档案的错误定位到人物和字段，异常键名和字段内容不回显', () => {
    const before = current();
    const fail = (row: Row) => () => planCast(before, { ...before, 新增NPC: [person, { 姓名: '叶青', ...row }] });
    expect(fail({ 外貌: '未映射的内容' })).toThrow(/第2人（叶青）.*无效字段：外貌.*缺少字段：身份/);
    expect(fail({ 身份: '弓手', 技能: { 速射: { 命中倍率: '秘密值' } } })).toThrow(/第2人（叶青）.*技能（速射）.*命中倍率/);
    expect(fail({ 身份: '弓手', 基础属性: { 力量: 8, 速度: 9 } })).toThrow(/第2人（叶青）.*基础属性.*无效字段：速度/);
    expect(fail({ 身份: '弓手', 新增物品: [{ 名称: '短弓', 类型: '武器' }] })).toThrow(/第2人（叶青）.*物品.*缺少字段：品级、效果/);
    expect(fail({ 身份: '弓手', 新增技能: [{ 名称: '速射', 类型: '主动', 等级: 1, 命中倍率: '敏感信息' }] }))
      .toThrow(/第2人（叶青）.*技能字段无效（速射）.*缺少字段：效果.*无效字段：命中倍率/);
    for (const row of [{ 'sk_不应出现在错误': 1 }, { '异常\n不应出现在错误': 2 }, { 私密档案: '不应出现在错误' },
      { 技能: { 'sk_不应出现在错误': { 等级: 1 } } }, { 装备: { '副武器\n不应出现在错误': '弯弓' } },
      { 新增技能: [{ 名称: '速射', 'sk_不应出现在错误': true, 等级: 'Lv.1', 类型: '主动', 效果: '连发' }] },
      { 年龄: { 备注: '不应出现在错误' } }]) {
      expect(fail({ 身份: '弓手', ...row })).toThrow(/^MVU 人物更新失败：NPC 第2人（叶青），(?!.*不应出现在错误).+$/);
    }
  });

  it('派遣中的队员交由派遣引擎管理，不能通过点名召回', () => {
    useTeam.getState().beginDispatch({
      id: 'd1', startTurn: 6, endTurn: 9, memberIds: ['C8'], memberNames: ['晚秋'],
      offer: { id: 'q1', title: '护送', world: '雪山', tier: 1, turns: 3, slots: 1, minPower: 1, danger: 0 },
    });
    try {
      expect(current('晚秋，C8').在场NPC.C8).toBeUndefined();
    } finally { useTeam.getState().abortDispatch(); }
  });

  it('从真实 JSONPatch 一次更新血蓝、关系、好感和状态，离场与重返都保持原编号', () => {
    const before = current('晚秋回到现场');
    const original = npcs();
    const after = parseMvuReply('正文<UpdateVariable><Analysis>受伤，返回。</Analysis><JSONPatch>' +
      JSON.stringify([
        { op: 'delta', path: '/在场NPC/C1/好感度', value: -10 },
        { op: 'replace', path: '/在场NPC/C1/关系', value: 'B1:同伴' },
        { op: 'replace', path: '/在场NPC/C1/状态', value: '濒临死亡' },
        { op: 'delta', path: '/在场NPC/C1/HP', value: -120 },
        { op: 'replace', path: '/在场NPC/C1/EP', value: 20 },
        { op: 'replace', path: '/在场NPC/C1/在场', value: false },
        { op: 'replace', path: '/在场NPC/C8/在场', value: true },
        { op: 'replace', path: '/宠物/G1/状态', value: '羽翼擦伤' },
        { op: 'delta', path: '/宠物/G1/HP', value: -5 },
        { op: 'delta', path: '/宠物/G1/EP', value: -2 },
      ]) + '</JSONPatch></UpdateVariable>', before);
    const apply = planCast(before, after);
    expect(npcs()).toBe(original);
    runStateTransaction('MVU', apply);
    expect(npcs().C1).toMatchObject({ favor: -4, hp: 40, mp: 20, status: '濒临死亡', onScene: false, relations: 'B1:同伴' });
    expect(npcs().C1.isDead).toBeFalsy();
    expect(npcs().C8).toMatchObject({ onScene: true, lastSeenTurn: 7 });
    expect(npcs().G1).toMatchObject({ ownerId: 'C1', status: '羽翼擦伤', hp: 27, mp: 10, lastSeenTurn: 7 });
    expect(current().宠物.G1).toMatchObject({ HP: 27, EP: 10, _HP上限: 40, _EP上限: 20 });
  });

  it('实际建档时分配新编号，归属与原有档案不混淆，机械生成属性并通过面板清理流程', () => {
    const before = current();
    const after = structuredClone(before);
    after.新增NPC.push({ ...person, 性别: '男', 好感度: 3, 关系: 'B1:初识', 状态: '戒备' });
    after.新增宠物.push({ ...fox }, { 姓名: '金羽', 主人: 'C1', 种类: '猎鹰', 类别: '召唤物' });
    const apply = planCast(before, after);
    expect(Object.keys(npcs())).toHaveLength(3);
    after.新增宠物[0].主人 = 'C1';
    runStateTransaction('MVU', apply);
    expect(npcs().C2).toMatchObject({ name: '林川', gender: '男', profession: '巡逻守卫', npcTag: '土著', worldName: '雪山',
      relations: 'B1:初识', favor: 3, status: '戒备', onScene: true, lastSeenTurn: 7 });
    expect(npcs().G2).toMatchObject({ name: '小白', npcTag: '宠物', ownerId: 'B1', profession: '白狐' });
    expect(npcs().G3).toMatchObject({ name: '金羽', npcTag: '召唤物', ownerId: 'C1' });
    for (const id of ['C2', 'G2', 'G3']) {
      expect(npcs()[id].attrs?.con).toBeGreaterThan(0);
      expect(npcs()[id].hp).toBeGreaterThan(0);
      expect(npcs()[id].mp).toBeGreaterThan(0);
      expect(npcs()[id].partyMember).toBeFalsy();
    }
    expect(pruneGhostNpcs()).toBe(0);
    expect(healWatchdog()).toMatchObject({ npcDeduped: 0, npcAliasMerged: 0 });
    expect(current().宠物.G2.主人).toBe('B1');
    expect(current().在场NPC.C2.姓名).toBe('林川');
  });

  it('优先列出点名人物，人数众多时仍完整保留全部在场档案', () => {
    for (let i = 10; i < 36; i++) add('C' + i, { name: '守卫' + i });
    const before = current('与守卫35对话');
    expect(before.在场NPC.C35).toBeTruthy();
    expect(Object.keys(before.在场NPC)).toHaveLength(27);
    expect(Object.keys(before.在场NPC)[0]).toBe('C35');
    const after = structuredClone(before);
    after.在场NPC.C36 = { 好感度: 8 };
    expect(() => planCast(before, after)).toThrow();
  });

  it('经过实际正文结算、演化前后两次检查，离场和装备加成后的 HP 都保留', () => {
    add('C1', { hp: 250, maxHp: 250, items: [{ id: 'I_C1_01', name: '护符', category: '装备', gradeDesc: '普通',
      effect: '生命值上限+50', quantity: 1, equipped: true, addedAt: 1 }] });
    const before = current('晚秋');
    expect(before.在场NPC.C1._HP上限).toBe(250);
    const after = structuredClone(before);
    after.在场NPC.C1.HP = 230;
    after.在场NPC.C1.在场 = false;
    after.在场NPC.C8.在场 = true;
    const ctx = publish(7, planCast(before, after));
    expect(npcs().C1).toMatchObject({ hp: 230, onScene: false });
    finishEvolution(ctx, prepareEvolution(ctx));
    expect(npcs().C1).toMatchObject({ hp: 230, onScene: false });
    expect(npcs().C8.onScene).toBe(true);
  });

  it('启用离场自治时，刚离场角色从下一回合开始行动，避免同一回合重复更新', () => {
    const { npcAutonomyOn, npcAutonomyEvery } = useSettings.getState();
    useSettings.setState({ npcAutonomyOn: true, npcAutonomyEvery: 1 });
    try {
      add('C1', { npcTag: '契约者', auto: { phase: 'mission', turns: 3, world: '古城' } });
      const before = current();
      const after = structuredClone(before);
      after.在场NPC.C1.在场 = false;
      after.在场NPC.C1.状态 = '暂时离队';
      const now = publish(7, planCast(before, after));
      finishEvolution(now, prepareEvolution(now));
      expect(npcs().C1).toMatchObject({ onScene: false, lastSeenTurn: 7, status: '暂时离队', auto: { turns: 3 } });
      useMisc.getState().setTurnCount(8);
      const next = publish(8);
      finishEvolution(next, prepareEvolution(next));
      expect(npcs().C1.auto?.turns).toBe(2);
    } finally { useSettings.setState({ npcAutonomyOn, npcAutonomyEvery }); }
  });

  const invalid: [string, (after: Cast) => void][] = [
    ['改姓名', after => after.在场NPC.C1.姓名 = '主角'],
    ['改身份', after => after.在场NPC.C1.身份 = '主人'],
    ['改主人', after => after.宠物.G1.主人 = 'B1'],
    ['无效类别', after => after.新增宠物.push({ ...fox, 类别: null })],
    ['无效性别', after => after.新增宠物.push({ ...fox, 性别: null })],
    ['宠物冒领人物档案', after => after.宠物.C1 = after.在场NPC.C1],
    ['修改上限', after => after.宠物.G1._HP上限 = 300],
    ['非法布尔', after => after.宠物.G1.在场 = 'true'],
    ['移除旧角色', after => delete after.在场NPC.C1],
    ['注入指令', after => after.在场NPC.C1.状态 = '休整\nhp.B1 = 500'],
    ['虚假编号', after => after.新增NPC.push({ ...person, 姓名: 'C20' })],
    ['冒领主角', after => after.新增NPC.push({ ...person, 姓名: '阿明' })],
    ['重复旧人物', after => after.新增宠物.push({ ...fox, 姓名: '晚秋' })],
    ['同批重名', after => after.新增宠物.push({ ...fox, 姓名: '林川' })],
    ['未知主人', after => after.新增宠物.push({ ...fox, 主人: 'C90' })],
    ['借宠物作主人', after => after.新增宠物.push({ ...fox, 主人: 'G1' })],
    ['缺少归属', after => after.新增宠物.push({ 姓名: '小白', 种类: '狐狸' })],
    ['越权授予队友', after => after.新增NPC.push({ 姓名: '青云', 身份: '剑客', partyMember: true })],
    ['宠物注入', after => after.新增宠物.push({ ...fox, 状态: 'leaveParty(C1)' })],
    ['超量创建', after => { after.新增宠物 = Array(5).fill(fox); }],
  ];
  it.each(invalid)('%s 导致整批拒绝且无副作用', (_reason, mutate) => {
    const original = npcs();
    const before = current('晚秋');
    const after = structuredClone(before);
    after.新增NPC.push({ ...person });
    after.宠物.G1.好感度 = 6;
    mutate(after);
    expect(() => planCast(before, after)).toThrow('MVU');
    expect(npcs()).toBe(original);
  });

  it('好感、血量和能量超界按各自上限修正，提交前不写档', () => {
    const before = current('晚秋');
    const after = structuredClone(before);
    after.在场NPC.C1.好感度 = 101;
    after.在场NPC.C1.HP = 201;
    after.宠物.G1.EP = 21;
    const notes: string[] = [];
    const apply = withMvuBounds(notes, () => planCast(before, after));
    expect(current('晚秋')).toEqual(before);
    apply();
    expect(npcs().C1).toMatchObject({ favor: 100, hp: before.在场NPC.C1._HP上限 });
    expect(npcs().G1.mp).toBe(before.宠物.G1._EP上限);
    for (const label of ['好感度 101', 'HP 201', 'EP 21']) expect(notes.join('')).toContain(label);
  });

  it('已点名的离场 NPC 可更新好感，但不能顺带返场或刷新最后见面回合', () => {
    add('C8', { lastSeenTurn: 2 });
    const before = current('晚秋');
    const after = structuredClone(before);
    after.在场NPC.C8.好感度 = 50;
    planCast(before, after, '晚秋发来感谢信。')();
    expect(npcs().C8).toMatchObject({ favor: 50, onScene: false, lastSeenTurn: 2 });
  });

  it('宠物仅声明确认死亡时自动归零并离场，保留原归属和档案', () => {
    const before = current();
    const after = structuredClone(before);
    after.宠物.G1.状态 = '已死亡';
    expect(() => planCast(before, after, '黑羽尚未死亡。')).toThrow('死亡');
    expect(npcs().G1.hp).toBe(32);
    planCast(before, after, '黑羽当场身亡。')();
    expect(npcs().G1).toMatchObject({ hp: 0, isDead: true, onScene: false, ownerId: 'C1' });
  });

  it('队友可以暂时离场，字段锁和过时档案不可绕过', () => {
    add('C1', { partyMember: true });
    const before = current();
    const after = structuredClone(before);
    after.在场NPC.C1.在场 = false;
    useLocks.getState().lock(lkNpcField('C1', 'onScene'));
    expect(() => planCast(before, after)).toThrow('锁定');
    useLocks.getState().clearLocks();
    const leave = planCast(before, after);
    expect(npcs().C1).toMatchObject({ partyMember: true, onScene: true });
    after.在场NPC.C1.在场 = true;
    after.宠物.G1.好感度 = 23;
    useLocks.getState().lock(lkNpcField('G1', 'favor'), 0);
    expect(() => planCast(before, after)).toThrow('锁定');
    useLocks.getState().clearLocks();
    const apply = planCast(before, after);
    add('G1', { ownerId: 'B1' });
    expect(() => planCast(before, after)).toThrow('档案');
    expect(apply).toThrow('档案');
    expect(leave).toThrow('锁定设置已变化');
    expect(npcs().G1.favor).toBe(0);
  });

  it('外层正文事务失败时同时回滚角色与新宠物', () => {
    const before = current();
    const original = npcs();
    const after = structuredClone(before);
    after.在场NPC.C1.好感度 = 11;
    after.新增宠物.push(fox);
    const apply = planCast(before, after);
    expect(() => runStateTransaction('MVU', () => {
      apply();
      expect(npcs().G2.name).toBe('小白');
      throw Error('其他阶段失败');
    })).toThrow();
    expect(npcs()).toEqual(original);
  });
});
