import { beforeEach, it, expect } from 'vitest';
import { prepareMvuSettlement } from './mvu/narrative';
import { finalizeNarrative, parseNarrativeReply } from './narrativeOutput';
import { usePlayer } from '../store/playerStore';
import { useMisc } from '../store/miscStore';
import { useVariableMode } from '../store/variableMode';
import { standardBatch } from './variableBatch';
import { completeEvolutionCommands } from './evolutionRequest';
import { settlePlayerReply } from './evolutionSettlement';
import { TurnSettlement } from './turnSettlement';

const story = '> 🌍世界之源：本回合完成主线任务第二环获得 +15.0%\n> 🌍世界之源：本回合获得 +0%（新环刚开启，尚未达成结算节点）\n> 🌍世界之源：本回合击杀获得 +0.3%（击杀一阶普通杂兵×1=+0.3%；连同本回合主线任务第二环完成+15.0%，本回合合计获得 +15.3%）';
const raw = '<state>\ncharacter.B1.location = "雾港"\ncharacter.B1.appearance = "深色外套"\ncharacter.B1.identity.role = "旅人"\ncharacter.B1.worldSource = 30.9\nhp.B1 = 192\nmp.B1 = 134\n</state>\n<upstore>\naddStatus("B1",{"name":"疲惫","effect":"奔跑后喘息","duration":"1回合"})\naddAchievement("B1",{"name":"击杀","description":"击杀杂兵"})\naddDeed("B1",{"description":"完成了第二环任务"})\naddMemory("B1",{"content":"已到雾港"})\n</upstore>';
const hidden = '<世界之源>本回合获得：主线环完成×1=+15.0%、击杀杂兵×1=+0.3%（合计+15.3%）｜当前世界之源：30.9%（= 上回合累计15.6% + 本回合获得15.3%，…）</世界之源>';
const source = () => usePlayer.getState().profile.worldSource;
beforeEach(() => {
  useVariableMode.setState({ mode: 'standard' });
  useMisc.setState({ worldName: '雾港', turnCount: 10 });
  usePlayer.getState().setProfile({ worldSource: 15.6 });
});

it('实测多行报告和完整主角状态块，十五点六加十五点三应为三十点九', () => {
  const book = new TurnSettlement(10);
  book.apply(story, 'narrative');
  const cleanReply = completeEvolutionCommands(standardBatch(raw, '主角'), '主角');
  expect(cleanReply).toContain('character.B1.worldSource = 30.9');
  settlePlayerReply(book, cleanReply, story, story);
  expect(source()).toBe(30.9);
});

function replay(text: string, reply = raw) {
  const book = new TurnSettlement(10);
  const { content, evolution } = finalizeNarrative(parseNarrativeReply(text), t => t, t => {
    book.apply(t, 'narrative');
    return '';
  });
  const clean = completeEvolutionCommands(standardBatch(reply, '主角'), '主角');
  settlePlayerReply(book, clean, evolution, evolution);
  return { book, clean, content, evolution };
}

it('自动演化读取隐藏公式中的当前总量，重算按同一绝对值写入一次', () => {
  const { book, clean, content, evolution } = replay(story + '\n' + hidden);
  expect(evolution).toContain(hidden);
  expect(content).not.toContain(hidden);
  expect(source()).toBe(30.9);
  settlePlayerReply(book, clean, content, content);
  expect(source()).toBe(30.9);
});

it.each([
  '世界之源：本回合合计 15.3%',
  '世界之源：上回合累计 15.6%，本回合获得 15.3%',
  '世界之源本次获得 15.3%\n命中率累计 41%',
  '上个世界的世界之源累计 92%',
  '预计世界之源总计 45%',
])('不会把分项、旧值或其他百分比当作当前总量 %s', line => {
  replay(line);
  expect(source()).toBe(30.9);
});

it('同楼有多个累计提示，采用最后一条明确可见的当前累计，优先于隐藏块', () => {
  replay('世界之源 15%（当前总计 30.6%）\n世界之源 0.3%（当前总计 30.9%）\n' +
    '<世界之源>当前世界之源：31.2%</世界之源>', '<state>character.B1.worldSource = 31.2</state>');
  expect(source()).toBe(30.9);
});

it('回归后不带入旧世界结算数字，新世界可从零开始累积', () => {
  useMisc.setState({ worldName: '轮回乐园' });
  replay(story + '\n' + hidden);
  expect(source()).toBe(0);
  useMisc.setState({ worldName: '新世界' });
  replay('上个世界的世界之源累计 30.9%\n世界之源：本回合获得 +0.3%', '<state>character.B1.worldSource = 0.3</state>');
  expect(source()).toBe(0.3);
});

it.each([false, true])('MVU 只执行补丁一次，不把隐藏计算式的上回合累计作为当前值，原生 %s', native => {
  useVariableMode.setState({ mode: 'mvu' });
  const reply = story + '\n' + hidden + '<UpdateVariable><Analysis>Completed a task.</Analysis><JSONPatch>' +
    '[{"op":"delta","path":"/主角/世界之源","value":15.3}]</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(reply, {}, '', [], { native });
  expect(mvu.plan.pending).toBeUndefined();
  const book = new TurnSettlement(10);
  book.apply(reply, 'narrative', { mvu });
  book.apply(reply, 'narrative', { mvu });
  expect(source()).toBe(30.9);
});
