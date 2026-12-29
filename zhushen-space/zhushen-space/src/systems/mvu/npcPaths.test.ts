import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { useVariableMode } from '../../store/variableMode';
import { buildCast, planCast } from './cast';
import { sceneFacts } from './castScene';
import { previewLocalRepair } from './localRepair';
import { buildMvuPrompt, formatMvuVariable, parseMvuReply } from './protocol';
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
