import { expect, it } from 'vitest';
import { lookupNote, addLookupNote } from './lookup';

const view = { 主角档案:{_技能点:6}, 技能:{ S1:{名称:'听潮',等级:'Lv.10',效果:'旧效果\n【Lv.10】【频段锁源】作用'} },
  背包:{ I_1:{名称:'渡口宝箱',数量:1}, I_2:{名称:'渡口宝箱',数量:1}, I_3:{名称:'行囊',数量:1} } };
it('仅为明确查验的可见信息标注当前余额、点名技能和独立同名箱', () => {
  const skills=lookupNote(view,'查看听潮的技能和剩余点数');
  expect(skills).toContain('听潮 = Lv.10');
  expect(skills).toContain('频段锁源');
  expect(skills).toContain('实余技能点 6');
  expect(skills).not.toContain('渡口宝箱');
  const items=lookupNote(view,'清点两个箱子');
  expect(items).toContain('I_1、I_2');
  expect(items).not.toMatch(/听潮|技能点|行囊/);
  expect(lookupNote(view,'观察风向')).toBe('');
  expect(lookupNote({},'查看技能和宝箱')).toBe('');
  expect(lookupNote({背包:{I_1:view.背包.I_1}},'清点两个箱子')).toBe('');
});

it('清点时按可见的实际表名、原编号和堆叠余量列出同名宝箱', () => {
  const box = { 名称: '溃兵木箱', 细分类型: '宝箱', 类型: '特殊物品', 数量: 3 };
  const result = lookupNote({ 背包: { I_B1_11: { ...box, 类型: '消耗品', 数量: 2 } },
    装备: { I_B1_12: box, I_B1_13: { ...box, 名称: '旧剑', 类型: '武器' } } }, '清点宝箱');
  expect(result).toContain('/物品/I_B1_11 溃兵木箱 ×2');
  expect(result).toContain('/装备/I_B1_12 溃兵木箱 ×3');
  expect(result).not.toContain('旧剑');
});

it('明确查阅的面板读数只附在当次请求，保留原文、旧楼与预填', () => {
  const input='查看听潮的技能等级';
  const messages=[{role:'user' as const,content:'旧楼'},{role:'system' as const,content:'【MVU · 剧情边界】规则'},
    {role:'user' as const,content:input},{role:'assistant' as const,content:'预填'}];
  const out=addLookupNote(messages,view,input);
  expect(out[2].content).toContain('听潮 = Lv.10');
  expect(out[0]).toBe(messages[0]);
  expect(out[3]).toBe(messages[3]);
  expect(messages[2].content).toBe(input);
  expect(addLookupNote(messages,view,'看看窗外')).toBe(messages);
});

it('区分本轮已开箱和仍在包内的同名箱，只复用实际发给正文的回执', () => {
  const state={背包:{I_1:view.背包.I_1},_面板已结算:'P1 开箱入库 「渡口宝箱」I_2 -1（余0）、「铁块」I_3 +1（余1）\nP2 技能升级 其他变化'};
  const input='核对刚刚的开箱和入库回执';
  const result=addLookupNote([{role:'system',content:'【MVU · 剧情边界】'},{role:'user',content:input}],state,input);
  expect(result[1].content).toContain('I_2 -1');
  expect(result[1].content).toContain('铁块');
  expect(result[1].content).toContain('仍在包内的编号 I_1');
  expect(result[1].content).not.toContain('其他变化');
});
