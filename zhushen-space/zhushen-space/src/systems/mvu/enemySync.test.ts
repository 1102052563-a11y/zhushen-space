import { beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { npcCombatStats } from '../combatStats';
import { ensureNpcVitalsCap } from '../narrativeVitals';
import { runStateTransaction } from '../stateTransaction';
import { TurnSettlement } from '../turnSettlement';
import { prepareMvuSettlement } from './narrative';
import { previewLocalRepair } from './localRepair';

const name = '饥饿的面具灵体';
const traits = '惨白骨面具护住头脸，四肢伏地扑击，前爪可抓裂常规金属';
const dogs = '**【敌方信息】**\n' +
  '1\\. 畸变丧尸犬（领头）×1｜阶位：一阶·Lv.4｜生物强度：T1·兵卒｜HP：80/80｜弱点：头颅、颈侧与暴露肌群｜状态：嗜血扑袭（高速逼近列车车门）\n' +
  '2\\. 畸变丧尸犬 ×2｜阶位：一阶·Lv.3｜生物强度：T0·杂鱼｜HP：65/65｜弱点：头颅与咽喉｜状态：包抄突进（扑向站台中央小队）';
const story = '**【敌方信息】**\n名称：' + name + '｜阶位：一阶·Lv.5｜生物强度：T1·兵卒｜HP：140/140｜EP：40/40｜攻击：22｜防御：6｜特征：' + traits;
const live = () => useNpc.getState().npcs;
const settle = (body: string, ops: unknown[] = [], turn = 3) => {
  const update = '<UpdateVariable><Analysis>test.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(body, { update }, '我观察前方。', [], { separate: true, relaxed: true });
  expect(mvu.plan.pending).toBeFalsy();
  new TurnSettlement(turn).apply(body, 'narrative', { mvu, storyAction: true });
  return mvu;
};
beforeEach(() => {
  useMisc.setState({ turnCount: 3, worldName: '山城', worldTime: '山城·第1日 09:30', tasks: [] });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.setState({ locks: {} });
  usePlayer.getState().setProfile({ name: '林源' });
});

it('独立更新只有时间也建正式面板，读档重算后保持正文攻防与上限', () => {
  const mvu = settle(story, [{ op: 'replace', path: '/世界/时间', value: '山城·第1日 09:31' }]);
  expect(mvu.receipt?.repairs?.join()).toContain('敌方信息自动建档');
  expect(Object.keys(live())).toEqual(['C1']);
  expect(live().C1).toMatchObject({ name, worldName: '山城', npcTag: '土著', realm: '一阶·Lv.5|敌对生物',
    onScene: true, inCombat: true, bioStrength: 'T1·兵卒', appearanceDetail: traits, lastSeenTurn: 3 });
  expect(live().C1.attrs).toBeTruthy();
  useNpc.setState({ npcs: JSON.parse(JSON.stringify(live())) });
  ensureNpcVitalsCap();
  expect(live().C1).toMatchObject({ hp: 140, maxHp: 140, mp: 40, maxMp: 40 });
  expect(npcCombatStats(live().C1)).toMatchObject({ maxHp: 140, maxEp: 40, derived: { patk: 22, pdef: 6 } });
});

it('编号列表里领头单列，同类两只共用一个编号，重复播报不累加，重遇从二减为一', () => {
  settle(dogs + '\n' + dogs);
  expect(Object.keys(live())).toEqual(['C1', 'C2']);
  expect(live().C1).toMatchObject({ name: '畸变丧尸犬（领头）', enemyCount: 1, hp: 80, maxHp: 80,
    realm: '一阶·Lv.4|敌对生物', bioStrength: 'T1·兵卒', status: '嗜血扑袭（高速逼近列车车门）',
    extra: { 弱点: '头颅、颈侧与暴露肌群' } });
  expect(live().C2).toMatchObject({ name: '畸变丧尸犬', enemyCount: 2, hp: 65, maxHp: 65,
    realm: '一阶·Lv.3|敌对生物', bioStrength: 'T0·杂鱼', status: '包抄突进（扑向站台中央小队）',
    extra: { 弱点: '头颅与咽喉' } });
  useNpc.setState({ npcs: JSON.parse(JSON.stringify(live())) });
  settle('【敌方信息】\n1. 畸变丧尸犬 x1｜HP：31/65｜状态：撤退', [], 4);
  expect(Object.keys(live())).toEqual(['C1', 'C2']);
  expect(live().C1.hp).toBe(80);
  expect(live().C2).toMatchObject({ name: '畸变丧尸犬', enemyCount: 1, hp: 31, maxHp: 65, status: '撤退', extra: { 弱点: '头颅与咽喉' } });
});

it('同楼重复、空补丁、别名重遇和离场回归只更新原编号，保留背包、关系及未报字段', () => {
  settle(story + '\n' + story.replace('140/140', '105/140'));
  const original = live().C1;
  expect(original.hp).toBe(105);
  useNpc.getState().upsertNpc('C1', { onScene: false, relations: 'B1:旧敌', extra: { 化名: '白面', 标识: '旧' } });
  const again = settle('【敌方信息】名称：白面｜HP：93/140｜EP：25/40\n名称：' + name + '｜防御：0', [], 4);
  expect(again.receipt?.repairs?.join()).toContain('敌方信息同步');
  expect(Object.keys(live())).toEqual(['C1']);
  expect(live().C1).toMatchObject({ name, onScene: true, hp: 93, mp: 25, lastSeenTurn: 4, relations: 'B1:旧敌',
    extra: { 标识: '旧' }, appearanceDetail: traits, items: original.items, enemyStats: { patk: 22, pdef: 0 } });
});

it('独立更新断开仍建档，本地修复可核对原楼，后续手改仍受保护', () => {
  useVariableMode.setState({ mode: 'mvu' });
  const pending = '独立 MVU 接口未返回有效内容';
  const mvu = prepareMvuSettlement(story, { pending });
  new TurnSettlement(3).apply(story, 'narrative', { mvu });
  expect(live().C1.hp).toBe(140);
  const row: ChatMessage = { id: 44, role: 'assistant', content: story, mvu: {
    code: '', pending, separate: true, issues: [{ code: 'MVU-101', level: '拦截', module: '变量接口', reason: '接口中断' }],
  } };
  const code = '<UpdateVariable><Analysis>Time passed.</Analysis><JSONPatch>[{"op":"replace","path":"/世界/时间","value":"山城·第1日 09:31"}]</JSONPatch></UpdateVariable>';
  const args = { row, turn: 3, input: '', anchor: mvu.before, code };
  expect(previewLocalRepair(args).sameBaseline).toBe(true);
  useNpc.getState().upsertNpc('C1', { hp: 10 }, { manual: true });
  expect(() => previewLocalRepair(args)).toThrow(/快照/);
  expect(live().C1.hp).toBe(10);
});

it('同轮 MVU 显式新建和后续伤害优先，不重复建档或回满', () => {
  const first = settle(story, [{ op: 'insert', path: '/NPC/' + name, value: {
    姓名: name, 身份: '敌对灵体', 类别: '土著', 形态: '非人形', 在场: true, 战斗中: true, 阶位: '一阶·Lv.5',
    生物强度: 'T1·兵卒', 状态: '四肢伏地，准备扑击', 外观: traits,
  } }]);
  expect(first.issues ?? []).toEqual([]);
  expect(live().C1).toMatchObject({ profession: '敌对灵体', hp: 140, mp: 40 });
  settle(story, [{ op: 'replace', path: '/NPC/C1/HP', value: 56 }], 4);
  expect(Object.keys(live())).toEqual(['C1']);
  expect(live().C1.hp).toBe(56);
});

it('同楼敌方播报不覆盖 MVU 刚补的强度和阶位，后续重遇按原有强度窗口更新', () => {
  settle(story.replace('｜生物强度：T1·兵卒', ''));
  const result = settle(story, [
    { op: 'replace', path: '/NPC/C1/阶位', value: '一阶·Lv.6' },
    { op: 'insert', path: '/NPC/C1/生物强度', value: 'T0·杂鱼' },
  ], 4);
  expect(result.issues ?? []).toEqual([]);
  expect(live().C1).toMatchObject({ realm: '一阶·Lv.6|敌对生物', bioStrength: 'T0·杂鱼' });
  settle(story.replace('T1·兵卒', 'T99·无上'), [], 5);
  expect(live().C1).toMatchObject({ realm: '一阶·Lv.5|敌对生物', bioStrength: 'T1·兵卒' });
  useLocks.getState().lock(lkNpcField('C1', 'bioStrength'));
  settle(story.replace('T1·兵卒', 'T2·精英'), [], 6);
  expect(live().C1.bioStrength).toBe('T1·兵卒');
});

it('普通正文一次处理多只，避开占用编号，事务失败时不留半份档案', () => {
  useLocks.getState().lock(lkNpcField('C1', 'name'), '保留');
  const book = new TurnSettlement(3);
  const apply = () => book.apply(story + '\n名称：黑蛛｜EP：0/0', 'narrative');
  expect(() => runStateTransaction('故障', () => { apply(); throw Error('中断'); })).toThrow();
  expect(live()).toEqual({});
  apply();
  apply();
  expect(Object.keys(live())).toEqual(['C2', 'C3']);
  expect(live().C3).toMatchObject({ name: '黑蛛', mp: 0, maxMp: 0 });
});

it('锁定字段、同名歧义、死亡、宠物、玩家和异世界保护', () => {
  const guarded = ['青甲', '赤甲', '灰狼', '霜虎', '白鹿'].map((label, i) =>
    ({ ...defaultNpcRecord('C' + (i + 1)), name: label, ...(i < 2 ? { extra: { 化名: '旧名' } } : {}), hp: 20, maxHp: 30 }));
  const npcs = { C1: guarded[0], C2: guarded[1], C3: { ...guarded[2], isDead: true },
    C4: { ...guarded[3], npcTag: '宠物' }, C5: { ...guarded[4], npcTag: '土著', worldName: '海岛' },
    C6: { ...defaultNpcRecord('C6'), name, hp: 13, maxHp: 50, attrsLocked: true } };
  useNpc.setState({ npcs });
  useLocks.getState().lock(lkNpcField('C6', 'hp'), 13);
  new TurnSettlement(3).apply(story + ['旧名', '灰狼', '霜虎', '白鹿', '林源'].map(x => '\n名称：' + x + '｜HP：1/10').join(''), 'narrative');
  expect(Object.keys(live())).toEqual(Object.keys(npcs));
  for (const n of guarded) expect(live()[n.id].hp).toBe(20);
  expect(live().C6).toMatchObject({ hp: 13, maxHp: 50 });
});
