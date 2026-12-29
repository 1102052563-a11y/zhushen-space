import { expect, it } from 'vitest';
import { practicedRecipe } from './recipePractice';

it.each([
  '你收起刚在工坊制成的初级治疗药剂。',
  '我只核对刚才已按图制作并入库的那一瓶初级治疗药剂，不再炼制，不交付、不使用。',
  '你把制作的初级治疗药剂交给队友。',
  '你使用一瓶初级治疗药剂恢复生命。',
  '你使用一瓶初级治疗药剂救治伤员。',
  '你又完成了一次闪避。',
  '你取出初级治疗药剂，制作了另一份解毒剂。',
  '你向导师请教如何制作初级治疗药剂。',
  '你没有制作初级治疗药剂。',
])('看过、交付或使用成品不会额外练习本方 %s', story => {
  expect(practicedRecipe(story, '初级治疗药剂', '炼金术', true)).toBe(false);
});

it.each([
  '刚才的初级治疗药剂已经入库，你随后又调制了初级治疗药剂。',
  '没有制作初级治疗药剂，但你练习了初级治疗药剂的过滤手法。',
  '你继续使用初级治疗药剂配方练习。',
  '你买下材料，随后炼制了初级治疗药剂。',
])('能辨认本轮实际操作 %s', story => {
  expect(practicedRecipe(story, '初级治疗药剂', '炼金术')).toBe(true);
});

it('技法名称本身不算练习，实际使用技法才成长', () => {
  expect(practicedRecipe('你看见战地包扎的图示。', '战地包扎', '医术')).toBe(false);
  expect(practicedRecipe('你使用战地包扎为队友止血。', '战地包扎', '医术')).toBe(true);
  expect(practicedRecipe('你使用技法材质辨识。', '材质辨识', '鉴定')).toBe(true);
  expect(practicedRecipe('你发动「足迹追踪」。', '足迹追踪', '侦查')).toBe(true);
});
