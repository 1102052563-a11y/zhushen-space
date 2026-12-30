import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CosmosEntity } from '../store/cosmosStore';
import { evolveCosmosTraits } from '../systems/cosmosTraits';
import { CosmosTraits } from './CosmosTraits';

const entity: CosmosEntity = {
  id: 'sky', name: '羽族', category: '种族', priority: 1, status: '稳固', lastEvolvedTurn: 1,
  power: '', territory: '', resources: '', goal: '', towardParadise: '', relations: [], extra: {},
  deeds: [], era: '', destroyed: false, isPlayerKnown: true,
};
const render = (record: CosmosEntity) => renderToStaticMarkup(createElement(CosmosTraits, { entity: record }));

it('档案只显示既有种族规则和可核对的最后一次变化，普通自定义种族不显示', () => {
  expect(render({ ...entity, name: '新羽族' })).toBe('');
  expect(render(entity)).toContain('未触发');
  const first = evolveCosmosTraits([entity], [{ ...entity, territory: '羽族掌握制空权' }], [], 2);
  const awake = evolveCosmosTraits(first, [{ ...first[0], deeds: [{ desc: '羽族完成空中侦察' }] }], [], 4);
  const html = render(awake[0]);
  expect(html).toContain('aria-label="种族特性"');
  expect(html).toContain('aria-valuenow="3"');
  expect(html).toContain('已觉醒');
  expect(html).toContain('第 4 回合 +1');
  expect(html).toContain('羽族完成空中侦察');
  expect(html).toContain('当前优势');
  const lost = evolveCosmosTraits(awake, [{ ...awake[0], territory: '羽族失去制空权' }], [], 6);
  expect(render(lost[0])).toContain('第 6 回合 -2');
  expect(render(lost[0])).toContain('优先另寻低风险航线');
  expect(render(lost[0])).not.toContain('当前优势');
});
