import { afterEach, beforeEach, expect, it } from 'vitest';
import { lkNpcField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { runStateTransaction } from '../stateTransaction';
import { prepareMvuSettlement } from './narrative';

const action = '我回到货栈，向韩奎当面销假。';
const ending = '韩奎按着那只钉死在樟木柜顶的黑漆铁皮匣，既未喝令林远退回侧账房，也未松口去取撬锁的铁器，浑浊血红的双眼紧锁着三步外的年轻学徒，只等一个能真正砸碎这死局的章程。';
const status = '已当面收林远买饼销假，推合西扇包铁大门仅留三指宽门缝，手按钉死柜顶的黑漆铁皮凭据匣';
const patch = (key: string, value: unknown) => ({ op: 'replace', path: '/NPC/C1/' + key, value });
const edits = [patch('状态', status), patch('外观', '按住匣子|深蓝坎肩|门廊|高大|方脸'), patch('好感度', 14)];
const current = () => useNpc.getState().npcs.C1;

beforeEach(() => {
  useMisc.setState({ turnCount: 25, worldName: '白雾峡湾' });
  usePlayer.getState().setProfile({ name: '林远' });
  useNpc.setState({ npcs: {} });
  useNpc.getState().upsertNpc('C1', { name: '韩奎', onScene: false, npcTag: '土著', worldName: '白雾峡湾', favor: 10 });
});
afterEach(() => {
  useLocks.getState().clearLocks();
  useNpc.setState(useNpc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  localStorage.clear();
});

function apply(story = ending, ops = edits, strict = false, input = action) {
  const update = '<UpdateVariable><Analysis>At noon.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const m = prepareMvuSettlement(story, { update }, input, [], { strict });
  expect(m.plan.pending).toBeUndefined();
  expect(m.issues?.length || 0).toBe(0);
  expect(current().onScene).toBe(false);
  runStateTransaction('人物返场', () => m.apply!());
  return m;
}

it('主角回来销假，状态和外观已更新且结尾仍在近前，遗漏的返场随原事务提交', () => {
  const m = apply();
  expect(m.repairs?.join('')).toContain('补记返场');
  expect(current()).toMatchObject({ onScene: true, lastSeenTurn: 25, favor: 14, status });
});

it.each(['回忆起当时的情形。' + ending, '正通过电话远程通话。' + ending, '另一边，' + ending,
  '林远的回忆里。\n\n' + ending, '镜头从画面前缓缓移开。\n' + ending,
  '“' + ending + '”', ending + '韩奎随后离去。', ending + '林远独自走出大门。',
  '经过一番交谈，韩奎送林远出门。', '林远听到了韩奎的声音。'])('未证实同处现场则维持场外 %s', story => {
  apply(story);
  expect(current().onScene).toBe(false);
});

it('模型明确保持离场，原值也是 false 时仍尊重指令', () => {
  apply(ending, [...edits, patch('在场', false)]);
  expect(current().onScene).toBe(false);
});

const encounter = '韩奎本人就蹲在柱子根下，盾靠在腿边，拿小本子记账。听见脚步声，他抬了抬下巴。\n韩奎转身离开。';
const left = [patch('在场', false), patch('状态', '正常，盾边已敲平铆实；往街尾散去，明日来划名'),
  patch('外观', '转身往街尾走|工装|街尾|中等|圆脸'), patch('好感度', 2)];
const echo = patch('_最近在场回合', 931);
function meet(story = encounter, ops = [...left, echo], relaxed = true) {
  useNpc.getState().upsertNpc('C1', { lastSeenTurn: 19 });
  const update = '<UpdateVariable><Analysis>At noon.</Analysis><JSONPatch>' + JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';
  const m = prepareMvuSettlement(story, { update }, 'C1 ' + action, [], { relaxed });
  expect(current().lastSeenTurn).toBe(19);
  if (m.apply) runStateTransaction('核对相见', () => m.apply!());
  return m;
}

it.each([true, false])('短暂相见只记客户端回合，保留离场，回填只读数值=%s', withEcho => {
  const m = meet(encounter, withEcho ? [...left, echo] : left);
  expect(m.plan.pending).toBeUndefined();
  expect(m.issues?.length || 0).toBe(0);
  expect(m.repairs?.join('')).toContain('见面后离开');
  if (withEcho) expect(m.repairs?.join('')).toContain('第5条');
  expect(current()).toMatchObject({ lastSeenTurn: 25, onScene: false, favor: 2 });
});

it.each(['电话里，', '看见录像，', '回忆中，', '林远回想那一幕。\n', '手机屏幕上。\n', '如果', '“', '另一边，', '没有见到'])('不把转述、远程和否定误记为相见 %s', prefix => {
  meet(prefix + encounter + (prefix === '“' ? '”' : ''));
  expect(current()).toMatchObject({ lastSeenTurn: 19, onScene: false });
});

it.each(['锁定', '锁场景', '同名', '无离场标记', '无外观', '只有回填'])('短暂相见 %s 不追加见面回合', kind => {
  if (kind === '锁定' || kind === '锁场景')
    useLocks.getState().lock(lkNpcField('C1', kind === '锁定' ? 'lastSeenTurn' : 'onScene'));
  if (kind === '同名') useNpc.getState().upsertNpc('C2', { name: '王五', extra: { 化名: '韩奎' }, onScene: false });
  const ops = kind === '无离场标记' ? left.slice(1) : kind === '无外观' ? left.slice(0, 2) : kind === '只有回填' ? [echo] : left;
  const m = meet(encounter, ops);
  if (kind === '只有回填') expect(m.plan.pending ?? m.issues?.[0]?.reason).toContain('只读');
  expect(current()).toMatchObject({ lastSeenTurn: 19, onScene: false });
});

it('明确的只读字段仍须拒绝。相遇与离场不能借用其他人的操作或接受字符串', () => {
  for (const op of [[left[0], { ...echo, path: '/NPC/C2/_最近在场回合' }], [left[0], { ...echo, value: '99' }],
    [left[0], left[0], echo], [left[0], { ...echo, op: 'delta' }]]) {
    const m = meet(encounter, op);
    expect(m.plan.pending ?? m.issues?.[0]?.reason).toBeTruthy();
    expect(current().lastSeenTurn).toBe(19);
  }
  const m = meet(encounter, [...left, echo], false);
  expect(m.plan.pending ?? m.issues?.[0]?.reason).toContain('只读');
  expect(current().lastSeenTurn).not.toBe(931);
});

it.each(['锁定', '同名', '严格重算', '缺外观', '缺当面状态'])('%s 时不补写', kind => {
  if (kind === '锁定') useLocks.getState().lock(lkNpcField('C1', 'onScene'));
  if (kind === '同名') useNpc.getState().upsertNpc('C2', { name: '王五', extra: { 化名: '韩奎' }, onScene: false });
  apply(ending, kind === '缺外观' ? [edits[0]] : kind === '缺当面状态' ? edits.slice(1) : edits, kind === '严格重算', 'C1 ' + action);
  expect(current().onScene).toBe(false);
});
