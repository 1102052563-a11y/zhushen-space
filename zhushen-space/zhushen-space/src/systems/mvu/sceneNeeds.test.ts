import { describe, expect, it } from 'vitest';
import { sceneNeeds } from './sceneNeeds';

const idle = { item: false, gear: false, skill: false, honors: false, trade: false };

describe('规则层的增量补选', () => {
  it.each([
    ['获得长剑并学会火球术', { gear: true }],
    ['获得长剑和技能卷轴', { gear: true }],
    ['获得一本技能书以及一把短刀', { gear: true }],
    ['捡到技能书并学会火球术', { skill: true }],
    ['获得技能卷轴后领悟拔刀斩', { skill: true }],
    ['换上护甲并佩戴称号', { wear: true }],
    ['佩戴称号然后换上护甲', { wear: true }],
  ] as const)('单句多动作或并列对象「%s」只补漏选组', (text, added) => {
    expect(sceneNeeds(text, '', '')).toEqual({ ...idle, ...added });
    expect(sceneNeeds('', text, '')).toEqual({ ...idle, ...added });
  });

  it.each([
    ['从商人手中接过长剑', { gear: true }],
    ['接过短剑并施放火球术', { gear: true }],
    ['林川递来一把匕首', { trade: true, gear: true }],
    ['从林川手中借来药瓶', { trade: true, item: true }],
    ['用三块铁矿换取一把短刀', { gear: true }],
    ['拿长剑换两瓶药剂', { trade: true, item: true }],
    ['把弓借给阿兰', { trade: true }],
    ['将短刀还给白榆', { trade: true }],
    ['把止血草分给白榆', { trade: true }],
    ['我把短剑塞进林川手里', { trade: true }],
    ['林川将药瓶放到我掌心', { trade: true, item: true }],
    ['白榆把短刀还给我', { trade: true, gear: true }],
    ['林川将长剑塞到你手里', { trade: true, gear: true }],
  ] as const)('隐含交割「%s」只按换入、接收方向补建档', (text, added) => {
    expect(sceneNeeds(text, '', '')).toEqual({ ...idle, ...added });
    expect(sceneNeeds('', text, '')).toEqual({ ...idle, ...added });
  });

  it('上一轮明确报价，当前简短答复可承接商品类别，不复用久远报价', () => {
    const quote = '商人报出价格。这把长剑十金币。';
    expect(sceneNeeds('就要这把。', '', quote)).toEqual({ ...idle, gear: true });
    expect(sceneNeeds('就要这把吧', '', '商人说：“长剑标价十金币。”')).toEqual({ ...idle, gear: true });
    expect(sceneNeeds('都要', '', '这两瓶药剂售价五枚银币。')).toEqual({ ...idle, item: true });
    expect(sceneNeeds('包起来', '', quote)).toEqual({ ...idle, gear: true, trade: true });
    expect(sceneNeeds('继续', '', quote)).toEqual(idle);
    expect(sceneNeeds('就要这把', '', quote + '一阵风吹过。')).toEqual(idle);
    expect(sceneNeeds('就要这把', '', '林川背着一把长剑。')).toEqual(idle);
    expect(sceneNeeds('好', '', '我花十金币买了长剑。')).toEqual(idle);
  });

  it.each([
    '和林川聊天', '喝药剂并使用火球术', '购买长剑', '交给林川一瓶药剂', '把旧剑递给林川',
    '买长剑，捡到药剂，学会火球术。', '佩戴旧称号', '施展剑术与刀法', '挥舞短刀然后举盾',
    '把手放到林川掌心', '林川将药瓶放在桌上', '林川接过话头讲起了长剑的来历',
    '拿着短刀换个姿势', '林川把药剂放在我家', '用盾换个方向', '接下他挥来的长剑',
    '不把弓借给林川', '并没有把药剂分给白榆', '我拒绝用长剑换药剂', '如果获得长剑并学会火球术',
    '回忆林川把短剑塞进我手里的情景', '我不想换上护甲并佩戴称号',
  ])('日常、否定或原模板已覆盖时不追加「%s」', text => {
    expect(sceneNeeds(text, '', '这把短刀只卖五枚银币。')).toEqual(idle);
  });
});
