import { expect, it } from 'vitest';
import { extractDndChoices, readDndChoices, restoreDndChoices } from './dndChoices';
import { playerPace } from './narrativePace';
import { prepareDndChoices } from '../components/timelineChoices';

const kept = ['江渡 | 对话 | 无 | 普通 | 到排期处问潮汐港镇三人队还差谁、撤离条款怎么定',
  '江渡 | 调查 | DC 12 | 普通 | 向周素打听压着的复测单还缺哪一路人手'];
const omitted = [
  '江渡 | 洞悉 | DC 13 | 普通 | 在排期预告板前比对几支队的撤离条款与分成写法',
  '江渡 | 游说 | DC 13 | 普通 | 找陆小满把明日辰时截止前的记名与分成谈定',
  '主角 | 洞悉 | DC 12 | 普通 | 不急着指图，先问清她上一趟账是怎么分的，再决定谈不谈',
  '主角 | 游说 | DC 14 | 普通 | 明说手艺要先看，问清她这一趟费用与战利品打算怎么算',
  '主角 | 对话 | 无 | 普通 | 只留速写本上的名目，说看过她的分法再回来',
  '江渡 | 对话 | 无 | 普通 | 继续和小满谈条件',
  '沈砚 | 游说 | DC 13 | 普通 | 和周守诚谈替他修好牵引斗的价钱',
  '沈砚 | 洞悉 | DC 10 | 普通 | 听崔幺娘报的价，判断她还有没有让价的余地',
];
it('旧档、重放与新回复都去掉队内分账和继续磋商', () => {
  expect(readDndChoices(omitted)).toEqual([]);
  const rows = [...kept, ...omitted];
  expect(prepareDndChoices(rows).map(x=>x.action)).toEqual(kept.map(a=>a.split(' | ').at(-1)));
  for (const body of [restoreDndChoices('声响。', rows), '声响。\n'+rows.join('\n'),
    '声响。\n<dnd-check>\n'+rows.join('\n')+'\n</dnd-check>']) {
    expect(extractDndChoices(body)).toEqual({ text:'声响。', dndChoices:kept });
  }
  expect(extractDndChoices('声响。\n'+omitted.join('\n'))).toEqual({ text:'声响。' });
  expect(extractDndChoices('声响。\n<dnd-check>'+omitted.join('\n')+'</dnd-check>')).toEqual({ text:'声响。' });
});
it('不会删除玩家自己写的台词、故事、结算块或正常检定', () => {
  const route = (action:string) => '我 | 调查 | DC 10 | 普通 | ' + action;
  expect(readDndChoices(['队员分成两路搜索','把缆绳分成3段','继续跟他谈失踪案','继续这种谈判','问明费用谁出'].map(route)).map(c=>c.action))
    .toEqual(['队员分成两路搜索','把缆绳分成3段','继续跟他谈失踪案']);
  const original='我问分成。她离开了。\n<UpdateVariable><JSONPatch>[]</JSONPatch></UpdateVariable>';
  expect(extractDndChoices(original)).toEqual({text:original});
  expect(readDndChoices(['我 | 游说 | DC 12 | 普通 | 请守卫放行','我 | 调查 | DC 15 | 普通 | 在记名单上找嫌疑人'])).toHaveLength(2);
});
it('推进到目的地，询问不结算，不借此修改篇幅', () => {
  const rules=playerPace(10,false,'继续坐车去往下一站。只问票价','列车驶离车站。');
  expect(rules).toContain('直接推进到目的地');
  expect(rules).toContain('不代表授权');
  expect(rules).not.toMatch(/字数|[0-9]+ 字/);
  expect(playerPace(8,false,'接受委托','收到来信。')).not.toContain('本轮限制');
});
