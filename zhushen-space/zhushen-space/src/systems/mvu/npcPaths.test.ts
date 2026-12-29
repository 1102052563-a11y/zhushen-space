import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useVariableMode } from '../../store/variableMode';
import { buildCast, planCast } from './cast';
import { sceneFacts } from './castScene';
import { previewLocalRepair } from './localRepair';
import { applyMvuPatch, buildMvuPrompt, formatMvuVariable, parseMvuReply } from './protocol';
import { withRelaxedMvu } from './relaxed';
import { buildMvuSnapshot } from './snapshot';
import { PRIVATE_ARCHIVE_FIELDS } from '../privateArchive';

const privateArchive = Object.fromEntries(PRIVATE_ARCHIVE_FIELDS.map(k => [k, k === '处女' ? '是' : /次数|人数/.test(k) ? 0 : '叶青的' + k]));
const code = (ops: object[]) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const op = (path: string, value: unknown, op = 'replace') => ({ op, path, value });
function plan(ops: object[], story = '叶青走进大厅。') {
  const before = buildCast('').data;
  return planCast(before, parseMvuReply(code(ops), before), story);
}
beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useMisc.setState({ turnCount: 1, worldName: '轮回乐园', mvuRepaired: undefined });
});
afterEach(() => {
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useVariableMode.setState(useVariableMode.getInitialState());
  useLocks.getState().clearLocks();
  localStorage.clear();
});

it('宽松模式对两人逐条纠正放错层级的外貌和生图标签，保留原文和重算序号', () => {
  useNpc.getState().upsertNpc('C20', { name: '叶青', onScene: true, extra: { 胸牌: '东门' } });
  useNpc.getState().upsertNpc('C21', { name: '林川', onScene: true });
  const ops = ['C20', 'C21'].flatMap(id => [
    op('/NPC/' + id + '/附加信息/外貌详情', id + '短发'),
    op('/NPC/' + id + '/附加信息/生图标签', id + ' short hair'),
  ]);
  const original = structuredClone(ops);
  const before = buildMvuSnapshot().data;
  expect(() => applyMvuPatch(ops, before)).toThrow(/目标路径不存在/);
  withRelaxedMvu(true, () => {
    const notes: string[] = [];
    applyMvuPatch(ops, before, undefined, notes, undefined, [3, 7, 12, 17]);
    expect(ops).toEqual(original);
    expect(notes.map(n => n.split('：')[0])).toEqual(['第4条', '第8条', '第13条', '第18条']);
    plan(ops)();
  });
  expect(useNpc.getState().npcs.C20).toMatchObject({ appearanceDetail: 'C20短发', imageTags: 'C20 short hair', extra: { 胸牌: '东门' } });
  expect(useNpc.getState().npcs.C21).toMatchObject({ appearanceDetail: 'C21短发', imageTags: 'C21 short hair' });
});

it.each([['外貌详情', 'appearanceDetail'], ['生图标签', 'imageTags']])('纠正 %s 保留自定义字段并检查冲突和字段锁', (name, local) => {
  useNpc.getState().upsertNpc('C20', { name: '叶青', onScene: true, extra: { [name]: '自定义' } });
  useNpc.getState().upsertNpc('C21', { name: '林川', onScene: true });
  const nested = op('/NPC/C21/附加信息/' + name, '补充资料');
  const direct = op('/NPC/林川/' + name, '另一段');
  withRelaxedMvu(true, () => {
    plan([op('/NPC/C20/附加信息/' + name, '新内容')])();
    expect(useNpc.getState().npcs.C20.extra?.[name]).toBe('新内容');
    expect(useNpc.getState().npcs.C20).not.toMatchObject({ [local]: '新内容' });
    for (const rows of [[direct, nested], [nested, direct]]) expect(() => plan(rows)).toThrow(/冲突/);
    expect(() => plan([nested, { ...direct, value: nested.value }])).not.toThrow();
    useLocks.getState().lock(lkNpcField('C21', local));
    expect(() => plan([nested])).toThrow(/锁定/);
  });
});

it.each(['insert', 'add'])('宽松模式按型号和全名建档，保留技能物品并由本机计算满值 %s', verb => {
  const name = 'K-027 巡逻机';
  useMisc.setState({ worldName: '废城' });
  const raw = op('/NPC/' + name, {
    姓名: name, 身份: '巡逻装置', 类别: '土著', 在场: true, 性别: '无', _锁定: [], _归属世界: '废城',
    HP: 9999, _HP上限: 9999, EP: 8888, _EP上限: 8888, 限时状态: {}, 称号: {},
    基础属性: { 力量: 12, 敏捷: 10, 体质: 15, 智力: 5, 魅力: 1, 幸运: 2 },
    技能: { S_M_01: { 名称: '扫描', 类型: '主动', 品级: '普通', 等级: 'Lv.1', 效果: '辨别目标', 消耗: 3, 遗忘: false } },
    物品: { I_M_01: { 名称: '护板', 类型: '防具', 品级: '白色', 数量: 1, 效果: '防护', 已装备: false, 槽位: '', 已锁定: false } },
    天赋: { 警觉: { 名称: '警觉', 品级: 'D', 类型: '精神类', 等级: '觉醒·Lv.1', 效果: '识别异常', 移除: false } },
  }, verb);
  const input = structuredClone(raw);
  const before = buildMvuSnapshot().data;
  expect(() => applyMvuPatch([raw], before)).toThrow(/只读/);
  withRelaxedMvu(true, () => {
    const notes: string[] = [];
    const next = applyMvuPatch([raw], before, undefined, notes, undefined, [22]);
    expect(raw).toEqual(input);
    expect(notes.join(' ')).toContain('第23条');
    const cast = buildCast('').data;
    planCast(cast, { ...cast, 新增NPC: next.新增NPC }, name + '进入了巡逻区。')();
    const actor = useNpc.getState().npcs.C1;
    expect(actor).toMatchObject({ name, onScene: true, worldName: '废城' });
    expect(actor.hp).toEqual(actor.maxHp);
    expect(actor.mp).toEqual(actor.maxMp);
    expect(actor.maxHp).not.toBe(9999);
    expect(actor.maxMp).not.toBe(8888);
    expect(actor.items).toMatchObject([{ name: '护板' }]);
    expect(useCharacters.getState().characters.C1).toMatchObject({
      skills: [{ name: '扫描' }], traits: [{ name: '警觉' }],
    });
    expect(() => applyMvuPatch([raw], buildMvuSnapshot().data)).toThrow();
    plan([op('/NPC/K-028 巡逻机', { 身份: '巡逻装置' }, 'insert')])();
    plan([op('/NPC/' + name + '/好感度', 5)])();
    expect(useNpc.getState().npcs.C1.favor).toBe(5);
    expect(useNpc.getState().npcs.C2.name).toBe('K-028 巡逻机');
  });
});

it('新建时的只读回显不接受受伤值、非空锁、跨世界、嵌套保留键或已有档案', () => {
  useMisc.setState({ worldName: '废城' });
  useNpc.getState().upsertNpc('C1', { name: '林川', npcTag: '土著', onScene: true, worldName: '废城' });
  const data = buildMvuSnapshot().data;
  withRelaxedMvu(true, () => {
    for (const fields of [{ HP: 4, _HP上限: 5 }, { EP: 1, _EP上限: '1' }, { _HP上限: 1 }, { _锁定: ['好感度'] },
      { _归属世界: '别处' }, { _归属世界: '废城', 类别: '契约者' }, { _未知: [] }, { 附加信息: { _锁定: [] } },
      { 物品: { I_M_01: { _锁定: [] } } }]) {
      const add = op('/NPC/卫兵', { 身份: '警卫', 类别: '土著', ...fields }, 'insert');
      expect(() => applyMvuPatch([add], data)).toThrow(/只读或保留字段/);
    }
    for (const key of ['C1', '林川', 'K-003', 'K-003 未知', 'K-002 test', 'char_22']) {
      const add = op('/NPC/' + key, { 姓名: key, 身份: '警卫', _锁定: [] }, 'insert');
      expect(() => applyMvuPatch([add], data), key).toThrow();
    }
    expect(() => applyMvuPatch([op('/NPC/C1/_锁定', [])], data)).toThrow();
    expect(() => applyMvuPatch([op('/NPC/C1/附加信息', { _锁定: [] })], data)).toThrow();
  });
});

it.each(['insert', 'add'])('姓名建档后按姓名、编号修改并按原卡字段追加技能 %s', verb => {
  plan([op('/NPC/叶青', { 身份: '医师', 性别: '女', 私密档案: privateArchive }, verb)])();
  const { data, rules } = buildMvuSnapshot();
  const prompt = buildMvuPrompt(data, rules);
  expect(prompt).toContain('/NPC/林川');
  expect(prompt).not.toMatch(/(?:在场NPC|新增NPC):|\/(?:在场NPC|新增NPC)\//);
  expect(formatMvuVariable(data, 'stat_data.NPC.C1.姓名')).toBe('叶青');
  expect(formatMvuVariable(data, 'stat_data.在场NPC.C1.姓名')).toBe('叶青');
  plan([op('/NPC/叶青/好感度', 5), op('/stat_data/NPC/C1/外貌', '站着|便装|大厅|修长|黑发'),
    op('/NPC/叶青/技能/刺击', { 类型: '主动', 等级: 2, 效果: '向敌人突刺。' }, 'add')])();
  expect(useNpc.getState().npcs.C1).toMatchObject({ favor: 5, appearance5: '站着|便装|大厅|修长|黑发' });
  expect(useCharacters.getState().characters.C1.skills).toMatchObject([{ name: '刺击', level: 'Lv.2' }]);
  expect(() => plan([op('/NPC/叶青', { 身份: '医师' }, 'insert')])).toThrow(/已建档/);
  useLocks.getState().lock(lkNpcField('C1', '好感度'));
  useLocks.getState().lock(lkNpcField('C1', 'favor'));
  expect(() => plan([op('/NPC/C1/好感度', 9)])).toThrow();
  expect(useNpc.getState().npcs.C1.favor).toBe(5);
});

it('原卡编号绑定后可修改、离场再返场，不能用后缀或其他 UID 猜测本地编号', () => {
  const path = '/人物档案库/char_987';
  plan([op(path, { 名称: '叶青', 身份: '医师', 人物类型: 'NPC', 技能: { 包扎: '止血' } }, 'add')])();
  expect(useNpc.getState().npcs.C1.mvuUid).toBe('char_987');
  expect(() => plan([op('/NPC/char_1/好感度', 5)])).toThrow(/未找到/);
  plan([op('/NPC/char_987/好感度', 4), op(path + '/是否已离场', '是')], '叶青转身离开大厅。')();
  expect(useNpc.getState().npcs.C1.onScene).toBe(false);
  expect(() => plan([op(path + '/是否已离场', '否')], '你翻看叶青的照片。')).toThrow(/返场依据/);
  plan([op(path + '/是否已离场', '否')])();
  expect(Object.keys(useNpc.getState().npcs)).toEqual(['C1']);
  expect(useNpc.getState().npcs.C1).toMatchObject({ onScene: true, favor: 4 });
  expect(useCharacters.getState().characters.C1.skills).toMatchObject([{ name: '包扎' }]);
});

it('歧义、姓名冲突、跨人物、只读及越权字段仍被拒绝，不会部分写入', () => {
  const raw = { ...buildCast('').data, 在场NPC: { C1: { 姓名: '叶青' }, C2: { 姓名: '叶青' } } };
  expect(() => parseMvuReply(code([op('/NPC/叶青/好感度', 5)]), raw)).toThrow(/姓名对应多个人物/);
  for (const bad of [
    op('/NPC/叶青', { 姓名: '张三', 身份: '医师' }, 'add'),
    op('/NPC/C7', { 姓名: '叶青', 身份: '医师' }, 'insert'),
    op('/NPC/叶青', { 身份: '医师', 外貌: '甲', 外观: '乙' }, 'insert'),
    op('/NPC/叶青', { 身份: '医师', _原卡编号: 'char_7' }, 'insert'),
    op('/NPC/B1/好感度', 50), op('/NPC/叶青', {}, 'replace'),
  ]) expect(() => plan([bad])).toThrow();
  expect(useNpc.getState().npcs).toEqual({});
});

it('旧返回里的外貌、外貌详情和常驻外貌分别保留，连续动作离场可在重启后一次修复', () => {
  const story = '向导林川站在门口。叶青抬起手，接过了药盒。蓝色光芒一闪即逝，她抓起药盒，转身就往街道深处走。守卫周明走进大厅。';
  const raw = code(['林川','叶青','周明'].map((姓名, i) => op('/新增NPC/-', {
    姓名, 身份: '契约者', 性别: i === 1 ? '女' : '男', 外貌: '站立|短衣|门口|修长|黑发',
    常驻外貌: '短发', 外貌详情: '深色短发', ...(i === 1 ? { 在场: false, 私密档案: privateArchive } : {}),
  }, 'insert')));
  const row = { id: 2, role: 'assistant' as const, content: story, mvu: { code: raw, separate: true, pending: 'MVU 人物更新失败：新增NPC的字段或编号不正确' } };
  const action = previewLocalRepair({ turn: 1, row, input: '' });
  expect(action.preview.updates).toHaveLength(3);
  expect(action.commit(row).record.code).toBe(raw);
  expect(useNpc.getState().npcs.C2).toMatchObject({ onScene: false, baseAppearance: '短发',
    appearanceDetail: '深色短发', appearance5: '站立|短衣|门口|修长|黑发' });
  expect(Object.values(useNpc.getState().npcs).map(n => n.onScene)).toEqual([true,false,true]);
  expect(() => action.commit(row)).toThrow();
});

it.each(['他抓起包，转身就往街道深处走。','她拿起行李，目送别人走出大厅。','她抬手示意，林川转身就往街道深处走。',
  '她抓起包，准备转身往街道深处走。','她拿起包，转身就往街道深处走，又折返了。','另一名女子走来。她抓起包，转身就往街道深处走。'])(
  '不同主语、意向或折返不作离场依据 %s', next => {
    expect(sceneFacts(['叶青'], '叶青抬起手。' + next, '女').kind).not.toBe('departure');
  });
