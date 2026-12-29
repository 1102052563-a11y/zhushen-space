import type { Changes } from '../platform/sqlite';
import { readGameProgress, useGame } from '../store/gameStore';
import { captureTurnImages } from './imageSync';
import { reseedEventCores } from './ledger/preloadCores';

type Store = { key: string; api: any };

// persist.rehydrate 默认与当前状态合并。回退时必须以建库初值为底，否则空键和
// 旧档缺失的字段会混入刚刚撤销的回合。沿用各 store 的解压、版本迁移和 merge。
async function hydrate({ key, api }: Store) {
  if (api === useGame) {
    useGame.setState(readGameProgress());
    return;
  }
  const { persist } = api;
  if (!persist) return; // 回放资料、交易托管等由使用方直接读存储。
  const { merge } = persist.getOptions();
  try {
    persist.setOptions({ merge: (saved: unknown) => merge(saved, api.getInitialState()) });
    await persist.rehydrate();
    if (!persist.hasHydrated()) throw Error('回合数据读取失败：' + key);
  } finally {
    persist.setOptions({ merge });
  }
}

/** 存档已提交，持久化、图片同步和旧回合后台任务仍挂起。 */
export async function rehydrateTurn(stores: readonly Store[], changes: Changes, replacedImages = false) {
  const bindImages = captureTurnImages(changes, replacedImages);
  await Promise.all(stores.filter(({ key }) => Object.hasOwn(changes, key)).map(hydrate));
  await bindImages();
  await reseedEventCores();
}
