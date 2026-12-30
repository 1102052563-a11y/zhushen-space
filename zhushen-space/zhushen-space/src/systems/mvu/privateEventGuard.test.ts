import { afterEach, beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks, lkNpcField } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { runStateTransaction } from '../stateTransaction';
import { prepareMvuSettlement } from './narrative';

const put = useNpc.getState().upsertNpc;
const npc = () => useNpc.getState().npcs.C5;
const code = (ops: object[]) => '<UpdateVariable><Analysis>Scene.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
const set = (key: string, value: unknown) => ({ op: 'replace', path: '/NPC/C5/' + key, value });
const memo = (内容: string) => ({ op: 'insert', path: '/NPC/C5/记忆/-', value: { 内容 } });
const thought = '终端只差最后一根卡簧，二十秒后虫群就压过来，得赶紧用钳子别断，不然只能丢下终端撤向东侧排水沟。';
const own = set('私密档案', { 当前心事: thought, 私密心声: '手臂还在抖，这机身沉得快顶不住……喂，手里那把钳子倒是快动一下，别开那根卡簧。',
  当前生理反应: '双臂发酸发颤，左肩死死抵住终端机身，呼吸粗重，视线盯着他手里的钳子。' });
const seen = memo('艾琳把强光手电卡在肩带扣上，双手硬拽使星图终端滑出一掌宽，只剩右上角弯折铝合金卡簧咬死；她说明硬拽会扯烂背面接口，得用钳子剪断或别开那道弯钩，随后半跪抵住终端，用手电照稳卡簧，等林源下钳。');
const scene = '艾琳半跪在卡车旁，左肩抵住星图终端机身，手臂发颤，手电照住卡簧，等林源下钳。哈克说西侧虫群二十秒就到，得赶紧用钳子别断卡簧。';
const secret = '林源只对哈克耳语：“北门的暗号是白鹿。箱号 8472。”艾琳毫不知情。';
const apply = (ops: object[], narrative = secret + scene, relaxed = true) =>
  prepareMvuSettlement(narrative, { update: code(ops) }, '我举起钳子。', [], { strict: true, relaxed });
beforeEach(() => {
  useMisc.setState({ turnCount: 8, worldName: '塔桑尼斯' });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  put('C5', { name: '艾琳', onScene: true, profession: '维修兵', gender: '女', bodyType: '人形',
    privateArchive: { 当前心事: '扳手快滑脱了。', 关系定位: '同行维修员' } });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

it.each([true, false])('同轮旁人有私话，仍可记录在场本人当场的心事、见闻和经历，宽松=%s', relaxed => {
  const result = apply([set('状态', '左肩抵住终端'), seen, own,
    { op: 'insert', path: '/NPC/C5/经历/-', value: { 描述: '【重要】在卡车旁抢救星图终端。' } }], secret + scene, relaxed);
  expect(result.plan.pending).toBeUndefined();
  expect(npc().privateArchive?.当前心事).toBe('扳手快滑脱了。');
  runStateTransaction('知情范围', result.apply!);
  expect(npc()).toMatchObject({ status: '左肩抵住终端', privateArchive: { 当前心事: thought, 关系定位: '同行维修员' } });
  expect(useCharacters.getState().characters.C5.memory?.shortTerm).toMatchObject([{ content: seen.value.内容 }]);
  expect(npc().deedLog?.at(-1)?.description).toContain('星图终端');
});

it('物理瞄准与效果范围不是私话，即使本人不知道别的事也不冻结正常关系', () => {
  const result = apply([set('好感度', 1), set('信任', 12), set('尊重', 11)],
    '艾琳不知道敌人还有多少。我只对准西侧，武器只对异虫生效。艾琳点头。');
  expect(result.plan.pending).toBeUndefined();
  runStateTransaction('普通互动', result.apply!);
  expect(npc()).toMatchObject({ favor: 1, trust: 12, respect: 11 });
});

it.each([set('好感度', 1), set('信任', 13), set('尊重', 15), set('关系', 'B1:战友'),
  set('私密档案', { 当前心事: '卡簧咬住终端，白鹿。' }), set('私密档案/当前心事', '终端卡簧在发抖，箱号8472。'),
  set('私密档案', { 关系定位: '帮忙爬出卡车救终端的战友。' }), memo('知道了口令。'), memo('抵住终端，北门那边。'),
  memo('终端机身卡死，白 鹿。'), memo('终端机身卡死。下周有一笔交易。'), memo('抵住终端，得 知另有安排。'),
  { ...seen, value: { ...seen.value, 地点: '北门' } },
  { op: 'insert', path: '/NPC/C5/经历/-', value: { 描述: '【重要】在卡车旁抢救星图终端，得知白鹿。' } },
])('不能用现场动作夹带私话、改关系或补写无依据的内容 $path', op => {
  const result = apply([set('状态', '左肩抵住终端'), op]);
  expect(result.plan.pending).toContain('未知情');
  expect(result.apply).toBeUndefined();
  expect(npc().privateArchive?.当前心事).toBe('扳手快滑脱了。');
  expect(useCharacters.getState().characters.C5).toBeUndefined();
});

it.each(['我只对哈克耳语：“狐。”', '我私下告诉哈克，口令是狐。'])('单字口令不可借由公开场景夹带 · %s', intro => {
  const text = intro + '艾琳毫不知情。' + scene;
  expect(apply([own, seen], text).plan.pending).toBeUndefined();
  expect(apply([memo('艾琳抵住终端，记下了狐。')], text).plan.pending).toContain('未知情');
});

it('上一句本人明确在场，下一句可用代词继续记下本人动作', () => {
  const text = secret + '艾琳半跪在卡车旁，左肩抵住星图终端。她用手电照住右上角卡簧，催林源下钳。';
  expect(apply([memo('抵住星图终端；她用手电照住卡簧。')], text).plan.pending).toBeUndefined();
});

it.each(['哈克也到了。', '林源私下交代了撤退时间。', '“别停。”', '她点了点头。'])(
  '换人、插话与连续代词不自动承接本人 · %s', gap => {
    const text = secret + '艾琳半跪在卡车旁。' + gap + '她用手电照住右上角卡簧。';
    expect(apply([memo('她用手电照住卡簧。')], text).plan.pending).toContain('未知情');
  });

it('不能借用别人的现场动作作证', () => {
  const result = apply([memo('半跪在卡车底盘旁边。')], secret + '艾琳负责清点物资。哈克半跪在卡车底盘旁边。');
  expect(result.plan.pending).toContain('未知情');
});

it.each(['回忆', '引语', '不在场', '同名', '仅补丁自述', '锁档', '锁记忆'])('缺乏本人独立的现场依据或已锁定时不放行 · %s', kind => {
  if (kind === '同名') put('C7', { name: '石头', extra: { 化名: '艾琳' }, archived: true });
  if (kind === '不在场') put('C5', { onScene: false });
  if (kind === '锁档' || kind === '锁记忆') useLocks.getState().lock(lkNpcField('C5', kind === '锁档' ? 'privateArchive' : 'memory'));
  const story = kind === '回忆' ? '回忆中' + scene : kind === '引语' ? '“' + scene + '”' : kind === '仅补丁自述' ? '' : scene;
  const result = apply([set('状态', '左肩抵住星图终端，手电照住卡簧'), own, seen], secret + story);
  expect(result.plan.pending).toBeTruthy();
  expect(result.apply).toBeUndefined();
});
