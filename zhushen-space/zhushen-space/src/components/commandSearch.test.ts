import { expect, it } from 'vitest';
import { searchCommands } from './commandSearch';

const items = ['剧情记忆', '伏笔设置', '变量模式', 'NPC日记', 'NPC', '技能树', '技能', '设置', '储存空间']
  .map(label => ({ label, icon: '' }));
const results = (q: string) => searchCommands(items, q).map(x => x.label);

it('设置、技能和 NPC 的完整名称都排在别名和其他包含它的入口之前', () => {
  expect(results('设置')).toEqual(['设置', '伏笔设置', '剧情记忆', '变量模式']);
  expect(results('技能')).toEqual(['技能', '技能树']);
  expect(results(' n P c ')).toEqual(['NPC', 'NPC日记']);
});

it('保留关键词、别名与拼音检索，清空后恢复原序', () => {
  expect(results('记忆设置')[0]).toBe('剧情记忆');
  expect(results('背包')[0]).toBe('储存空间');
  expect(results('she zhi')[0]).toBe('设置');
  expect(results('mvu')[0]).toBe('变量模式');
  expect(results('xyzabc')).toEqual([]);
  expect(results('   ')).toEqual(items.map(x => x.label));
  expect(items[0].label).toBe('剧情记忆');
});
