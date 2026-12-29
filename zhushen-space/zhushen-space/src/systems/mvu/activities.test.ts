import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useFaction } from '../../store/factionStore';
import { useMisc } from '../../store/miscStore';
import { selectActivities } from './contextWorld';
import { object, type Row } from './contextRows';
import { buildFactions, planFactions } from './factions';
import { buildProfessions, planProfessions } from './professions';
import { parseMvuReply } from './protocol';
import { publicMvuData } from './publicPaths';

const chars = useCharacters.getState();
const organizations = useFaction.getState();
const misc = useMisc.getState();
beforeEach(() => {
  useMisc.setState({ worldName: '白城' });
  organizations.clearAll();
  useCharacters.setState({ characters: {} });
});
afterEach(() => {
  useCharacters.setState(chars, true);
  useFaction.setState(organizations, true);
  useMisc.setState(misc, true);
});

function setup() {
  chars.addRecipe('B1', '制茶师', { name: '雪茶', id: 'R1', progress: 10 });
  chars.addRecipe('B1', '炼金术', { name: '初级治疗药剂', id: 'R10', progress: 20 });
  chars.addSubProfession('B1', { name: '锻造', tier: '新手' });
  organizations.upsertFaction('F1', { name: '白塔会', extra: { 别名: '法师盟、白塔同盟' }, leader: '罗林', members: 'C1、C9' });
  organizations.upsertFaction('F10', { name: '巡夜队', leader: 'C10', territory: '西城营地' });
  organizations.upsertFaction('F2', { name: '东海商行', territory: '城门', leader: '会长' });
  organizations.upsertFaction('F3', { name: '黑旗军', inCurrentWorld: false, goal: '密令' });
  organizations.upsertFaction('F4', { name: '南山阁', isDestroyed: true });
  organizations.upsertFaction('F5', { name: '银盔军', worldName: '另一个世界' });
}

function snapshot(extra: Row = {}) {
  const p = buildProfessions(), f = buildFactions();
  const data: Row = { ...f.data, ...p.data, ...extra };
  const rules = [f.rules, p.rules, '  交易事件:\n    type: array'].join('\n');
  return {
    data, p, f,
    send: (input = '', story = '', recent = '', view = data) => selectActivities(data, view, rules, { input, story, recent }),
  };
}
const keys = (value: unknown) => Object.keys(object(value));
const patch = (before: Row, ops: object[]) => parseMvuReply('<UpdateVariable><Analysis>Apply changes.</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>', before);

describe('按剧情发送副职业与势力', () => {
  it('点名施展技法即可发送副职业，使用成品不会带出制作规则', () => {
    setup();
    chars.addRecipe('B1', '鉴定', { name: '材质辨识', id: 'R21', progress: 30 });
    chars.addRecipe('B1', '侦查', { name: '足迹追踪', id: 'R22', progress: 30 });
    const { send } = snapshot();
    expect(keys(send('使用材质辨识').data.副职业)).toEqual(['鉴定']);
    expect(keys(send('', '你发动「足迹追踪」。').data.副职业)).toEqual(['侦查']);
    expect(keys(send('我使用一瓶初级治疗药剂').data.副职业)).toEqual([]);
  });
  it('没有已解锁职业时，提及制作也不发送空组或其规则', () => {
    const { data, rules } = snapshot().send('炼金并学习锻造配方');
    expect(publicMvuData(data)).toEqual({});
    expect(rules).toBe('  交易事件:\n    type: array');
  });
  it('泛词、成品交易和过往的制作不唤醒整表，保留本轮交易所需资料', () => {
    setup();
    const trade = { 收到: [], 交出: [] };
    const { send, data: full } = snapshot({ 交易事件: [trade] });
    const before = structuredClone(full);
    for (const input of ['在城门向会长询问公会、组织和势力', '谈谈副职业和制作配方图纸', '卖出雪茶，购买初级治疗药剂', '从炼金店出来，去找铁匠卖剑']) {
      const { data, rules } = send(input, '', '刚才在锻造铺里钻研制作精铁长剑。');
      expect(publicMvuData(data)).toEqual({ 交易事件: [trade] });
      expect(rules).toBe('  交易事件:\n    type: array');
    }
    expect(full).toEqual(before);
  });
  it('只发对应职业，支持配方、制作动作、正文和明确延续上轮的制作', () => {
    setup();
    const { send } = snapshot();
    expect(keys(send('冲泡雪茶').data.副职业)).toEqual(['制茶师']);
    expect(keys(send('卖掉雪茶，再制作初级治疗药剂').data.副职业)).toEqual(['炼金术']);
    expect(keys(send('制作 R10').data.副职业)).toEqual(['炼金术']);
    expect(keys(send('准备打造一把长剑').data.副职业)).toEqual(['锻造']);
    expect(keys(send('', '你调配了一瓶药剂').data.副职业)).toEqual(['炼金术']);
    expect(keys(send('再做一份', '', '你正在制作雪茶。').data.副职业)).toEqual(['制茶师']);
    expect(keys(send('继续制作雪茶', '', '刚才在练习锻造。').data.副职业)).toEqual(['制茶师']);
    expect(send('研读炼金术').rules).toContain('基础增量');
    expect(send('研读炼金术').rules).not.toContain('  势力:');
  });
  it('筛选人物各自已解锁的职业，不补回已省略的字段', () => {
    const tea = { name: '制茶师', recipes: [{ name: '雪茶' }] };
    const C1 = { 姓名: '阿兰', _副职业: [tea, { name: '医师' }] };
    const { send } = snapshot({ 在场NPC: { C1 }, 宠物: { G1: { _副职业: [] } } });
    expect(send('散步').data).toEqual({ 在场NPC: { C1: { 姓名: '阿兰' } }, 宠物: { G1: {} } });
    expect(send('请阿兰制作雪茶').data).toEqual({ 在场NPC: { C1: { 姓名: '阿兰', _副职业: [tea] } }, 宠物: { G1: {} } });
    const trimmed = { 在场NPC: { C1: { 姓名: '阿兰' } } };
    expect(send('制作雪茶', '', '', trimmed).data).toEqual(trimmed);
    expect(C1._副职业).toHaveLength(2);
  });
  it('势力编号和角色编号精确命中，别名、地盘或首领可唤醒对应记录', () => {
    setup();
    const { send } = snapshot();
    for (const input of ['拜访白塔会', '见罗林', '找法师盟', '联系 C1']) expect(keys(send(input).data.势力)).toEqual(['F1']);
    for (const input of ['找 F10 谈判', '联系 C10', '潜入西城营地']) expect(keys(send(input).data.势力)).toEqual(['F10']);
    expect(keys(send('', '巡夜队赶到', '上回东海商行受袭。').data.势力)).toEqual(['F10', 'F2']);
    expect(keys(send('寻找银盔军', '', '东海商行' + '。'.repeat(1100)).data.势力)).toEqual([]);
    expect(send('找法师盟').rules).toContain('insert /势力/势力名');
    expect(send('找法师盟').rules).not.toContain('_势力归档');
  });
  it('具名势力和别名兼容缩写写法，保留英文词界、世界和归档边界', () => {
    organizations.upsertFaction('F1', { name: 'S.T.A.R.S. 小队', extra: { 别名: 'S.T.A.R.S.' } });
    organizations.upsertFaction('F10', { name: 'star' });
    organizations.upsertFaction('F2', { name: 'stars小队', worldName: '另一个世界' });
    organizations.upsertFaction('F3', { name: 'RPD警局', inCurrentWorld: false, goal: '密令' });
    const { send } = snapshot();
    for (const story of ['联系stars小队', '见到S·T·A·R·S 小队', '联络 S T A R S', '联系 F1']) {
      expect(keys(send('', story).data.势力)).toEqual(['F1']);
    }
    expect(keys(send('找 F10 谈判').data.势力)).toEqual(['F10']);
    expect(keys(send('allstars小队、S.T.A.R.S.X 和 starship').data.势力)).toEqual([]);
    expect(publicMvuData(send('去 r.p.d. 警局').data)).toEqual({ _势力归档: { F3: 'RPD警局' } });
    const 在场NPC = { C1: { 在场: true, 附加信息: { 所属势力: 'STARS小队' } } };
    expect(keys(snapshot({ 在场NPC }).send().data.势力)).toEqual(['F1']);
  });
  it('仅考虑当前任务环、所在地点、实际在场角色及归属', () => {
    setup();
    const 任务 = { T_1: { 当前环: 2, 分环: [
      { 序号: 1, 状态: 'done', 目标: '巡夜队' }, { 序号: 2, 状态: 'active', 目标: '拜访白塔会' },
      { 序号: 3, 状态: 'pending', 目标: '东海商行' },
    ] } };
    expect(keys(snapshot({ 任务 }).send().data.势力)).toEqual(['F1']);
    expect(keys(snapshot({ 世界: { 地点: '西城营地' } }).send().data.势力)).toEqual(['F10']);
    const 在场NPC = { C9: { 在场: true }, C10: { 在场: false }, C2: { 在场: true, 附加信息: { 所属势力: '东海商行' } } };
    expect(keys(snapshot({ 在场NPC }).send().data.势力)).toEqual(['F1', 'F2']);
  });
  it('仅命中归档时发送只读查重名，隐藏详情、其它归档和内部新行队列', () => {
    setup();
    const { data, rules } = snapshot().send('打听黑旗军');
    expect(publicMvuData(data)).toEqual({ _势力归档: { F3: '黑旗军' } });
    expect(rules).toContain('仅供查重');
    expect(rules).not.toContain('  势力:');
  });
  it('按完整行动前快照结算可见职业、可见势力和首次建档，省略的记录原样保留', () => {
    setup();
    const { p, f, send } = snapshot();
    const projected = send('为白塔会制作雪茶。');
    expect(keys(projected.data.副职业)).toEqual(['制茶师']);
    expect(keys(projected.data.势力)).toEqual(['F1']);
    const hidden = omittedRecords();
    planProfessions(p.data, patch(p.data, [{ op: 'replace', path: '/副职业/制茶师/配方/雪茶/基础增量', value: 5 }]))();
    planFactions(f.data, patch(f.data, [
      { op: 'replace', path: '/势力/F1/目标', value: '招待宾客' },
      { op: 'insert', path: '/势力/新月会', value: { 名称: '新月会' } },
    ]), '白塔会招待宾客，新月会首次亮相。')();
    const records = useFaction.getState().factions;
    expect(records.F1.goal).toBe('招待宾客');
    expect(records.F11.name).toBe('新月会');
    expect(useCharacters.getState().characters.B1.subProfessions![0].recipes[0].progress).toBe(15);
    expect(omittedRecords()).toEqual(hidden);
    const next = buildFactions().data;
    expect(() => planFactions(next, patch(next, [{ op: 'insert', path: '/势力/黑旗军', value: { 名称: '黑旗军' } }]), '黑旗军')).toThrow();
  });
});

function omittedRecords() {
  const { F2, F3, F10 } = useFaction.getState().factions;
  return structuredClone({ F2, F3, F10, otherProfessions: useCharacters.getState().characters.B1.subProfessions!.slice(1) });
}
