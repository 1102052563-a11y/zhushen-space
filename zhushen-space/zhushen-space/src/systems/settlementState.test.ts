import { afterEach, expect, it } from 'vitest';
import { usePlayer } from '../store/playerStore';
import { useLocks, lkPlayerField } from '../store/lockStore';
import { useMisc } from '../store/miscStore';
import { applyPlayerProfileCommands } from './statusCommands';
import { normalizeSettlementState } from './settlementState';

const card = (lines: string) => '原正文\n<世界结算>【最终清算】\n自由属性点 +5，烙印等级 +2</世界结算>\n<state>\n' +
  lines + '\n</state>\n<upstore>createItem({"name":"宝箱"})</upstore>';
const apply = (lines: string) => {
  const result = normalizeSettlementState(card(lines));
  applyPlayerProfileCommands(result, '', 28);
  return usePlayer.getState().profile;
};

afterEach(() => {
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useLocks.setState(useLocks.getInitialState());
  localStorage.clear();
});

it('第 28 楼中文奖励兼容原始档案解析器，原文、时间、技能点、货币和物品不动', () => {
  usePlayer.getState().setProfile({ attrPoints: 7, brandLevel: '1', worldSource: 28 });
  useMisc.setState({ worldName: '雾港' });
  const lines = '位置: 轮回乐园·专属房间\n时间: 轮回乐园停留期（刚回归）\n外观: 亚麻衬衣\n状态：右手结痂\n' +
    '乐园币 += 6000\n自由属性点 += 5\n技能点 += 2\n烙印等级 += 2\n世界之源 = 0%';
  const expected = card(lines.replace('自由属性点 += 5', 'character.B1.attrPoints += 5')
    .replace('烙印等级 += 2','character.B1.identity.brandLevel = "3"')
    .replace('位置: 轮回乐园·专属房间', 'character.B1.location = "轮回乐园·专属房间"')
    .replace('外观: 亚麻衬衣', 'character.B1.appearance = "亚麻衬衣"')
    .replace('状态：右手结痂', 'character.B1.status = "右手结痂"')
    .replace('世界之源 = 0%', 'character.B1.worldSource = 0'));
  expect(normalizeSettlementState(card(lines))).toBe(expected);
  expect(normalizeSettlementState(expected)).toBe(expected);
  expect(apply(lines)).toMatchObject({ attrPoints:12, brandLevel:'3', worldSource:0, location:'轮回乐园·专属房间',
    appearance:'亚麻衬衣', status:'右手结痂' });
});

it('规范指令优先，重复的别名只转一次', () => {
  const body = '自由属性点 += 5\n普通属性点 += 5\n烙印等级 += 2\n烙印等级 += 2';
  expect(apply(body)).toMatchObject({ attrPoints:5, brandLevel:'3' });
  expect(apply(body + '\ncharacter.B1.attrPoints += 4\ncharacter.B1.identity.brandLevel = "7"'))
    .toMatchObject({ attrPoints:9, brandLevel:'7' });
});

it('四阶自由属性点使用真实点数，烙印只认明确数字', () => {
  usePlayer.getState().setProfile({ level:31, tier:'四阶', brandLevel:'Lv.5' });
  expect(apply('自由属性点 += 4\n烙印等级 += 1')).toMatchObject({ attrPoints:0, realAttrPoints:4, brandLevel:'6' });
  expect(apply('character.B1.brandLevel = "9"').brandLevel).toBe('9');
});

it('不猜测非数字烙印、冲突奖励、无效增量和嵌套指令，不改锁定的文本', () => {
  usePlayer.getState().setProfile({ brandLevel:'未登记', appearance:'旧衣' });
  useLocks.getState().lock(lkPlayerField('appearance'),'旧衣');
  const raw = card('烙印等级 += 1\n自由属性点 += 5\n自由属性点 += 4\n自由属性点 += -2\n外观: 大衣\n' +
    '状态：未知\n位置：某地" character.B1.level = 20\n世界之源 = 50%');
  expect(normalizeSettlementState(raw)).toBe(raw);
});

it('普通回合、警告和不完整的 state 块不转换', () => {
  const raw = card('自由属性点 += 5');
  for (const text of [raw.slice(raw.indexOf('<state>')), raw.replace('</state>', ''), '<system-warning>警告</system-warning>' + raw]) {
    expect(normalizeSettlementState(text)).toBe(text);
  }
});
