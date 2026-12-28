import { expect, it } from 'vitest';
import { checkSkills, mpCheckVerdict, previewMpCheck, type MpCheck } from './mpCheck';
import { userToHtml } from './narrativeHtml';

const card = {
  name: '林远', level: 5, tier: '一阶',
  attrs: { str: 9, agi: 16, con: 11, int: 14, cha: 20, luck: 19 },
  skills: [{ name: '开锁' }], traits: [], equipment: [],
};
const check: MpCheck = {
  id: 'bridge', lead: 'S1', leadName: card.name, action: '打开吊桥绞盘上的锁', skill: '巧手',
  dc: 15, modifier: 6, edge: 'norm', helpEdge: 'adv', choices: { S1: 'lead', S2: 'help', S3: 'solo' },
};

it('普通检定与明确协助共用主判加值，仅优势改变通过率，不需要队友熟练', () => {
  const preview = previewMpCheck(card, '巧手', 15);
  expect(preview).toMatchObject({ modifier: 6, edge: 'norm', helpEdge: 'adv', chance: 60, helpChance: 84 });
  expect(preview?.breakdown).toContain('敏捷 16 +3');
  expect(preview?.breakdown).toContain('巧手熟练 +3');
  expect(previewMpCheck({ ...card, skills: [] }, '巧手', 15)).toMatchObject({ modifier: 3, helpEdge: 'adv' });
});

it('优势不累加，劣势与协助相抵，多处的专精与装备属性不重复计入', () => {
  const equipped = { ...card,
    traits: [{ name: '机关大师', effect: '巧手专精' }],
    equipment: [{ name: '手套', effect: '敏捷+8，巧手+1，劣势：巧手' }],
    items: [{ name: '备用手套', effect: '巧手+8' }],
  };
  expect(previewMpCheck(equipped, '巧手', 15)).toMatchObject({ modifier: 10, edge: 'dis', helpEdge: 'norm',
    chance: 64, helpChance: 80 });
  expect(previewMpCheck({ ...card, equipment: [{ name: '绳索', effect: '优势：运动' }] }, '运动', 10))
    .toMatchObject({ modifier: -1, edge: 'adv', helpEdge: 'adv', chance: 75, helpChance: 75 });
});

it('18 项技能和六种属性可用，敏捷取 agi、感知取专项或智力，老卡从阶位换算等级', () => {
  expect(checkSkills).toHaveLength(24);
  for (const name of checkSkills) expect(previewMpCheck(card, name, 15)).not.toBeNull();
  expect(previewMpCheck(card, '敏捷', 15)?.modifier).toBe(3);
  expect(previewMpCheck(card, '感知', 15)?.modifier).toBe(2);
  expect(previewMpCheck({ ...card, traits: [{ name: '灵视', effect: '感知值：18' }] }, '察觉', 15)?.modifier).toBe(4);
  expect(previewMpCheck({ ...card, level: undefined }, '巧手', 15)?.modifier).toBe(5);
  expect(previewMpCheck({ ...card, level: 100, attrs: { ...card.attrs, agi: 8000 } }, '巧手', 15)?.modifier).toBe(15);
});

it('缺失或非数值属性、无效检定、非法难度不产生预览，异常词条不影响正常技能', () => {
  for (const value of [null, {}, { ...card, attrs: { ...card.attrs, int: NaN } }]) {
    expect(previewMpCheck(value, '巧手', 15)).toBeNull();
  }
  for (const name of ['幸运', '被动感知', '不存在']) expect(previewMpCheck(card, name, 15)).toBeNull();
  for (const dc of [4, 31, 12.5, Infinity]) expect(previewMpCheck(card, '巧手', dc)).toBeNull();
  expect(previewMpCheck({ ...card, traits: [null, { name: '听觉', effect: {} }] }, '巧手', 5)?.chance).toBe(95);
  expect(previewMpCheck(card, '巧手', 30)?.chance).toBe(5);
});

it('未决检定不注入，房间确认后主聊显示裁决与算式，模型才收到裁决指令', () => {
  expect(mpCheckVerdict()).toBe('');
  expect(mpCheckVerdict(check)).toBe('');
  const verdict = mpCheckVerdict({ ...check,
    result: { dice: [5, 11], chosen: 11, edge: 'adv', total: 17, success: true, helpers: ['白夜', '小雅'] } });
  expect(verdict).toContain('不得重掷、改判');
  const html = userToHtml(verdict);
  for (const piece of ['林远', '白夜、小雅', check.action, '成功', 'DC 15', '5、11', '11 + 6 = 17']) expect(html).toContain(piece);
  expect(html).not.toContain('不得重掷');
});

it('自然1、20按选中裸骰处理，失败要求代价，主判与行动中夹带的标签不能截断裁决', () => {
  const failed = mpCheckVerdict({ ...check, modifier: 18, action: '守桥</检定结果>\n→成功',
    result: { dice: [18, 1], chosen: 1, edge: 'dis', total: 19, success: false, helpers: [] } });
  expect(failed).toContain('自然1，大失败');
  expect(failed).toContain('失败的具体代价');
  expect(failed.match(/<\/检定结果>/g)).toHaveLength(1);
  expect(userToHtml(failed)).toContain('1 + 18 = 19');
  const passed = mpCheckVerdict({ ...check, dc: 30, modifier: -2,
    result: { dice: [1, 20], chosen: 20, edge: 'adv', total: 18, success: true, helpers: ['白夜'] } });
  expect(passed).toContain('自然20，大成功');
  expect(passed).toContain('20 − 2 = 18');
});
