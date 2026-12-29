import { afterEach, expect, it, vi } from 'vitest';
import type { Changes } from '../platform/sqlite';
import { useGame } from '../store/gameStore';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { compressWithMark, persistWritesSuspended, resumePersistWrites, suspendPersistWrites } from './compressedStorage';
import { getImg, getAllImg } from './imageDb';
import { resumeImageSync, suspendImageSync } from './imageSync';
import { itemCreate, receivedItemEvent } from './ledger/itemCore';
import { npcCoreRoster, npcRegister } from './ledger/npcCore';
import { flagCoresReseed } from './ledger/preloadCores';
import { walletAdjust, walletBalances } from './ledger/walletCore';
import { followPlayerVitals, playerMaxHp } from './playerVitals';
import { rehydrateTurn } from './rehydrateTurn';

vi.mock('./ledger/coreKv', () => ({ coreKvPut: vi.fn(), resetEventCoresIdb: vi.fn() }));
vi.mock('./imageDb', () => ({ getImg: vi.fn(), getAllImg: vi.fn() }));

const stores = [
  { key: 'zhushen-save-v1', api: useGame }, { key: 'drpg-misc', api: useMisc },
  { key: 'drpg-items', api: useItems }, { key: 'drpg-player-evo', api: usePlayer }, { key: 'drpg-npc', api: useNpc },
];
const data = (state: object) => JSON.stringify({ state, version: 0 });

async function restore(changes: Changes, images = false) {
  suspendPersistWrites(0);
  suspendImageSync();
  for (const [key, value] of Object.entries(changes)) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  }
  flagCoresReseed();
  await rehydrateTurn(stores, changes, images);
}

afterEach(() => {
  if (!persistWritesSuspended()) suspendPersistWrites(0);
  usePlayer.setState(usePlayer.getInitialState(), true);
  useItems.setState(useItems.getInitialState(), true);
  useGame.setState(useGame.getInitialState(), true);
  useMisc.setState(useMisc.getInitialState(), true);
  useNpc.setState(useNpc.getInitialState(), true);
  vi.useFakeTimers();
  resumeImageSync();
  vi.useRealTimers();
  resumePersistWrites();
  localStorage.clear();
  vi.clearAllMocks();
});

it('仅恢复已提交的域，合并时不继承被撤销的字段，并重建余额和事件去重记录', async () => {
  useMisc.setState({ turnCount: 6, worldName: '新世界' });
  useGame.getState().setPlayerField('hp', 37);
  usePlayer.getState().setProfile({ name: '当前角色' });
  itemCreate('奖励', '', 1, { id: 'turn-6' });
  npcRegister('旅人', 'C1');
  walletAdjust('乐园币', 90);
  await restore({
    'drpg-misc': compressWithMark(data({ turnCount: 5 })),
    'zhushen-save-v1': null,
    'drpg-items': data({ currency: { 乐园币: 72 } }),
  });
  expect(useMisc.getState().turnCount).toBe(5);
  expect(useMisc.getState().worldName).toBe(useMisc.getInitialState().worldName);
  expect(usePlayer.getState().profile.name).toBe('当前角色');
  expect(useGame.getState().player.hp).toBe(100);
  expect(localStorage.getItem('zhushen-save-v1')).toBeNull();
  expect(walletBalances().乐园币).toBe(72);
  expect(npcCoreRoster()).toEqual({});
  expect(receivedItemEvent('turn-6')).toBe(false);
  expect(itemCreate('奖励', '', 1, { id: 'turn-6' }).applied).toBe(1);
});

it('沿用页面已有图片，仅查询回退后重新出现的物品，图片回填不写回进度', async () => {
  const item: InventoryItem = { id: 'I1', name: '短刀', category: '武器', gradeDesc: '普通', effect: '',
    quantity: 1, equipped: false, tags: [], addedAt: 1 };
  useItems.setState({ items: [{ ...item, image: 'blade.png' }] });
  usePlayer.getState().setProfile({ name: '新名字', avatar: 'face.png' });
  vi.mocked(getImg).mockResolvedValue('shield.png');
  const profile = data({ profile: { name: '原名字' } });
  await restore({ 'drpg-player-evo': profile,
    'drpg-items': data({ items: [item, { ...item, id: 'I2', name: '盾' }] }) });
  expect(usePlayer.getState().profile).toMatchObject({ name: '原名字', avatar: 'face.png' });
  expect(localStorage.getItem('drpg-player-evo')).toBe(profile);
  expect(useItems.getState().items.map(i => i.image)).toEqual(['blade.png', 'shield.png']);
  expect(getImg).toHaveBeenCalledExactlyOnceWith('item:I2');
  expect(getAllImg).not.toHaveBeenCalled();
});

it('带独立图库的旧回退点使用恢复后的图片，主角生命与上限沿用启动时的约束', async () => {
  usePlayer.getState().setProfile({ avatar: 'after.png' });
  vi.mocked(getAllImg).mockResolvedValue({ player: 'before.png' });
  const player = { ...useGame.getState().player, hp: 120, maxHp: 84 };
  await restore({ 'drpg-player-evo': data({}), 'zhushen-save-v1': JSON.stringify({ player, version: 1 }) }, true);
  expect(usePlayer.getState().profile.avatar).toBe('before.png');
  expect(useGame.getState().player.hp).toBe(84);
});

it('恢复的角色沿用存档中的生命上限，后续变更从恢复后的属性开始计算', async () => {
  const before = playerMaxHp();
  useGame.getState().refillPlayer(before, 50);
  const stop = followPlayerVitals();
  try {
    const attrs = { ...usePlayer.getState().profile.attrs, con: 33 };
    await restore({ 'drpg-player-evo': data({ profile: { attrs } }) });
    expect(playerMaxHp()).not.toBe(before);
    expect(useGame.getState().player.maxHp).toBe(before);
    resumePersistWrites();
    usePlayer.getState().setAttr('con', 34);
    await Promise.resolve();
    expect(useGame.getState().player.maxHp).toBe(playerMaxHp());
  } finally { stop(); }
});
