import { expect, it } from 'vitest';
import type { DmThread } from '../../store/dmStore';
import { compressWithMark, decompressMaybe } from '../compressedStorage';
import { keepContacts } from './keepContacts';

it('重算保留同一好友的聊天，不覆盖同编号新人、不带回重算之后的交易', () => {
  const key = 'drpg-npc';
  const old = { C1: { name:'小满', hp:10 }, C2: { name:'同名', mvuUid:'old' }, C3: { name:'商人' } };
  const changes: Record<string, string> = {
    [key]: compressWithMark(JSON.stringify({ state: { npcs:old } })),
    'drpg-dm': JSON.stringify({ state: { threads:{}, order:[] } }),
  };
  const threads = Object.fromEntries(Object.keys(old).map(id => ['c:' + id, {
    targetId:id, messages:[id === 'C3' ? { deal: { id:'buy' } } : { text:'我请你喝茶' }],
  }])) as Record<string, DmThread>;
  keepContacts(changes, { C1: { name:'小满', isFriend:true }, C2: { name:'同名', mvuUid:'new', isFriend:true },
    C3:{ name:'商人' } }, { threads, order:Object.keys(threads), lastIncomingTurn:3 });
  const npcs = JSON.parse(decompressMaybe(changes[key])!).state.npcs;
  expect(npcs.C1).toMatchObject({ hp:10, isFriend:true });
  expect(npcs.C2.isFriend).toBeUndefined();
  expect(JSON.parse(changes['drpg-dm']).state).toMatchObject({ order:['c:C1'], threads:{ 'c:C1':threads['c:C1'] } });
});
