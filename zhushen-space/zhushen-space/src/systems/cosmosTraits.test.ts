import { expect, it } from 'vitest';
import type { CosmosEntity } from '../store/cosmosStore';
import type { CosmosEvent } from './cosmosEvents';
import { evolveCosmosTraits, serializeCosmosTraits, traitSummary } from './cosmosTraits';

function entity(name: string): CosmosEntity {
  return {
    id: name, name, category: '种族', status: '稳固', priority: 1, power: '', resources: '', territory: '',
    goal: '', towardParadise: '', relations: [], extra: {}, deeds: [], era: '', isPlayerKnown: true,
    destroyed: false, lastEvolvedTurn: 0,
  };
}
function act(e: CosmosEntity, desc: string, turn: number) {
  const next = { ...e, deeds: [{ desc }, ...e.deeds].slice(0, 30), lastEvolvedTurn: turn };
  return evolveCosmosTraits([e], [next], [], turn)[0];
}

it.each([
  ['星族', '星路掌控', '星族夺回北境星门', 2, '星族失去北境星门'],
  ['魂族', '魂力凝聚', '魂族吸收游离魂力', 1, '魂族遭到灵魂反噬'],
  ['恶魔族', '血战之势', '恶魔族击溃叛军', 1, '恶魔族东线战败'],
  ['魔鬼族', '契约信誉', '魔鬼族兑现过境承诺', 2, '魔鬼族毁约'],
  ['羽族', '空域优势', '羽族夺取北岸制空权', 2, '羽族失去制空权'],
  ['巴纳小人族', '矿脉共采', '巴纳小人族与盟友共同开采黑碳石', 2, '巴纳小人族矿坑坍塌'],
] as const)('%s 只根据自己的行动积累、受挫，保留当轮依据', (race, name, positive, progress, negative) => {
  const initial = entity(race);
  expect(traitSummary(initial)).toBe('');
  expect(serializeCosmosTraits([initial])).toContain(name);
  const gained = act(initial, positive, 1);
  expect(gained.trait).toMatchObject({ name, progress, delta: progress, awakened: false, reason: positive });
  const lost = act(gained, negative, 2);
  expect(lost.trait?.progress).toBeLessThan(progress);
  expect(lost.trait?.reason).toBe(negative);
  expect(traitSummary(lost)).toContain('受挫');
  expect(initial.trait).toBeUndefined();
  expect(gained.trait?.progress).toBe(progress);
});

it('积累三格后出现可用优势，失守后立即撤回，原档案和事迹不被改写', () => {
  const facts = ['星族夺取北境资源点', '星族守住北境星港', '星族打通东侧星路'];
  const e = facts.reduce((prev, text, i) => act(prev, text, i + 1), entity('星族'));
  expect(e.trait).toMatchObject({ progress: 3, awakened: true, lastTurn: 3 });
  expect(traitSummary(e)).toContain('已觉醒');
  expect(serializeCosmosTraits([e])).toContain('沿已控制的星路调兵');
  expect(e.deeds.map(d => d.desc)).toEqual([...facts].reverse());
  const lost = act(e, '星族失去北境星港', 4);
  expect(lost.trait).toMatchObject({ progress: 2, delta: -1, awakened: false });
  expect(serializeCosmosTraits([lost])).toContain('避免远征');
  expect(serializeCosmosTraits([lost])).not.toContain('沿已控制的星路调兵');
});

it('本轮明确的制空权战果优先于笼统封锁，传闻、旧正文和对白不能取代推演结果', () => {
  const wing = entity('羽族');
  const next = { ...wing, lastEvolvedTurn: 3, deeds:[{desc:'商船航线被封锁'}] };
  const text = '北境港传来战报。羽族巡逻队夺回北岸制空权，星族修复了跨界星图，在西礁架起新航标。守望乐园的监察队仍在追查泄露源头。';
  const read = (body: string) => evolveCosmosTraits([wing], [next], [], 3, body)[0].trait;
  expect(read(text)).toMatchObject({progress:2, reason:'羽族巡逻队夺回北岸制空权'});
  for (const claim of ['据说羽族巡逻队夺回北岸制空权', '“羽族巡逻队夺回北岸制空权。”',
    '<think>羽族夺回制空权。</think>', '羽族将夺回北岸制空权', text+'【本回合正文】我回到大厅。']) {
    expect(read(claim)?.progress).toBe(0);
  }
  expect(act(wing, '羽族突破空域封锁，夺回制空权', 3).trait?.progress).toBe(2);
  expect(act(entity('星族'), '星族在风海大陆接通东侧航路', 2).trait?.progress).toBe(1);
});

it('恶魔族只有连续胜利才获得额外战势，溃败会清空累积', () => {
  const first = act(entity('恶魔族'), '击退东岸守军', 11);
  const second = act(first, '恶魔族攻克城堡', 15);
  expect(second.trait?.progress).toBe(3);
  const lost = act(second, '恶魔族溃败', 16);
  expect(lost.trait?.delta).toBe(-3);
  expect(act(lost, '击败山口守军', 17).trait?.progress).toBe(1);
});

it('同轮只结算一次，事迹滚出窗口后再被转述、换标点或改写进资源栏也不重复计分', () => {
  const first = act(entity('星族'), '星族夺回北门资源点。', 1);
  const again = act(first, '星族守住星门', 1);
  expect(again.trait).toBe(first.trait);
  const cleared = { ...again, deeds: [] };
  const repeated = act(cleared, '「星族」再次夺回北门资源点！', 12);
  expect(repeated.trait).toBe(first.trait);
  const rows = [{ ...cleared, resources: '夺回北门资源点' }];
  expect(evolveCosmosTraits([cleared], rows, [], 13)).toBe(rows);
});

it('无新证据、旧档静态描述和计划不触发，未知种族、同名组织和已覆灭者保持原样', () => {
  const old = { ...entity('星族'), deeds: [{ desc: '星族攻占北岸星门' }], territory: '控制南岸星门' };
  const after = [{ ...old, status: '扩张', goal: '占领新的星门', lastEvolvedTurn: 5 }];
  expect(evolveCosmosTraits([old], after, [], 5)).toBe(after);
  const unrelated = [entity('自创星族'), { ...entity('星族'), category: '文明组织' as const },
    { ...entity('羽族'), destroyed: true }, { ...entity('魂族'), status: '覆灭' }];
  expect(serializeCosmosTraits(unrelated)).toBe('');
  expect(evolveCosmosTraits([], unrelated, [], 5)).toBe(unrelated);
  for (const text of ['传闻，星族打通航道', '星族未夺取西城星门', '星族准备夺取星门', '星族未失去星门', '星族能否控制星门？']) {
    expect(act(entity('星族'), text, 7).trait).toBeUndefined();
  }
});

it('实际的新资源变化可计分，同轮事实冲突时不以利好覆盖损失', () => {
  const e = entity('魂族');
  const changed = { ...e, resources: '在白城回收魂晶' };
  const first = evolveCosmosTraits([e], [changed], [], 1)[0];
  expect(first.trait?.progress).toBe(1);
  const clash = { ...first, resources: '回收北侧魂晶', deeds: [{ desc: '魂族魂力流失' }] };
  const next = evolveCosmosTraits([first], [clash], [], 2)[0];
  expect(next.trait).toMatchObject({ progress: 0, reason: '魂族魂力流失' });
});

it('共享事件按公开行动方归因，不将胜利同时记给对手，不采信路线设想、委托完成或旧节点', () => {
  const before = [entity('恶魔族'), entity('羽族'), entity('星族')];
  const event: CosmosEvent = {
    id: 'war', name: '空港之战', summary: '星族和恶魔族争夺北港', lastTurn: 3, createdTurn: 1, stage: '升级',
    factions: before.map(e => e.name), danger: '高', origin: '', worlds: [], progress: 40, lead: 0,
    timeline: [{ turn: 1, world: '', text: '星族守住星门' },
      { turn: 3, world: '', text: '星族夺回星门', personal: true },
      { turn: 3, world: '', text: '恶魔族击败羽族' }],
    paths: [{ title: '未来路线', goal: '羽族夺回制空权', outcome: '星族打通航道' }], taskState: '可接取',
  };
  const result = evolveCosmosTraits(before, before, [event], 3);
  expect(result[0].trait?.progress).toBe(1);
  expect(result[1]).toBe(before[1]);
  expect(result[2]).toBe(before[2]);
  const outcome = '星族夺回星门';
  const after = result.map(e => ({ ...e, deeds: [{ eventId: event.id, desc: '「空港之战」' + outcome }] }));
  const ended = evolveCosmosTraits(result, after, [{ ...event, stage: '已结束', lastTurn: 6, outcome }], 6);
  expect(ended[2].trait?.progress).toBe(2);
  expect(ended[1]).toBe(after[1]);
  expect(ended[0]).toBe(after[0]);
  expect(evolveCosmosTraits(ended, ended, [event], 7)).toBe(ended);
});
