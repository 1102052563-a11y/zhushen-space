import { expect, it } from 'vitest';
import { promptCatalog } from '../systems/modelPrompts';
import { ensureViDict, hasCJK, translateToEn, translateToVi } from './translate';

it('模型适配的功能下拉列表可离线显示英文和越南文', async () => {
  await ensureViDict();
  for (const translate of [translateToEn, translateToVi]) {
    const titles = Object.values(promptCatalog).map(entry => translate(entry.title));
    expect(titles.filter(hasCJK)).toEqual([]);
  }
});
