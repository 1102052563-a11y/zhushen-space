import { expect, it } from 'vitest';
import { parseEnemyInfo } from './enemyInfo';

it('敌方信息保留明确的阶位、强度、当前值、上限和外观描述', () => {
  const story = '**【敌方信息】**\n名称：饥饿的面具灵体｜阶位：一阶·Lv.5｜生物强度：T1·兵卒｜HP：140/140｜EP：40/40｜攻击：22｜防御：6｜特征：惨白骨面具护住头脸，四肢伏地扑击，前爪可抓裂常规金属  ';
  expect(parseEnemyInfo(story)).toEqual([{
    name: '饥饿的面具灵体', tier: '一阶·Lv.5', strength: 'T1·兵卒',
    hp: 140, maxHp: 140, ep: 40, maxEp: 40, attack: 22, defense: 6,
    traits: '惨白骨面具护住头脸，四肢伏地扑击，前爪可抓裂常规金属',
  }]);
});

it('同一标题下按名称分条，支持引文、列表、全角字母数字及标题同行数据', () => {
  const story = [
    '> **【敌方信息】**', '> **名称**：巨狼｜ＨＰ：０／１２０｜ＥＰ：０／０', '> - **攻击**：２０',
    '> 姓名：白雀|HP ：3/4', '### [敌方信息]: 名称:蓝火怪， HP:40 /45, 防御力:0',
    '【敌方信息】名称：巨狼｜HP：23',
  ].join('\n');
  expect(parseEnemyInfo(story)).toEqual([
    { name: '巨狼', hp: 0, maxHp: 120, ep: 0, maxEp: 0, attack: 20 },
    { name: '白雀', hp: 3, maxHp: 4 }, { name: '蓝火怪', hp: 40, maxHp: 45, defense: 0 },
    { name: '巨狼', hp: 23 },
  ]);
});

it('不跨正文段落或其他栏目，缺项不代填，错误数值不写入', () => {
  const story = [
    '他念到【敌方信息】', '名称：路过的旅人', '【敌方信息】', '名称：灰狼|HP：22/9|EP：-1|攻击：未知|防御：6点',
    '【主角信息】', 'HP：80/80', '名称：冒险者', '【敌方信息】', '名称：石魔',
    '它冲了过来。', '名称：木剑', '【敌方信息】', '名称：T-001 原型暴君', '', '名称：刀',
  ].join('\n');
  expect(parseEnemyInfo(story)).toEqual([{ name: '灰狼' }, { name: '石魔' }, { name: 'T-001 原型暴君' }]);
});

it('代码示例、隐藏块、无效名称和指令内容均不能写进档案', () => {
  const fake = '【敌方信息】\n名称：幻影';
  const story = [
    '```json', fake, '```', '<think>', fake, '</think>', '<UpdateVariable>', fake, '</UpdateVariable>',
    '<!--', fake, '-->', '【敌方信息】', '名称：狼/HP', '名称：未知', '名称：C8', '名称：恶狼｜特征：setState(1)',
    '名称：<script>bad</script>', 'HP：90', '<Analysis>', fake,
  ].join('\n');
  expect(parseEnemyInfo(story)).toEqual([{ name: '恶狼' }]);
});

it('标题紧接句末、冒号或同行名称，仍能独立识别', () => {
  const story = '它扑了过来。**【敌方信息】**\n名称：灰狼\n前方出现：【敌方信息】\n名称：赤瞳\n靠近时【敌方信息】名称：白雀';
  expect(parseEnemyInfo(story).map(x => x.name)).toEqual(['灰狼', '赤瞳', '白雀']);
});

it('同类群体数量与名称分开，兼容编号、括号、半角和字段写法，忽略无效数量', () => {
  const text = '【敌方信息】\n１． 灰狼(领头) ×1｜HP:90/90\n\n2. 灰狼 X 2｜HP:40/50\n3、黑狼｜数量：3｜弱点：颈部\n' +
    '名称：白狼×4｜状态：围攻\n5. 幻影×0｜HP：10/10\n【物品】\n1. 战利品 ×2';
  expect(parseEnemyInfo(text)).toEqual([
    { name: '灰狼（领头）', count: 1, hp: 90, maxHp: 90 },
    { name: '灰狼', count: 2, hp: 40, maxHp: 50 },
    { name: '黑狼', count: 3, weakness: '颈部' },
    { name: '白狼', count: 4, status: '围攻' },
  ]);
});
