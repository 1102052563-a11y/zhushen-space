/* 事件核心的启动载入 / 读档重播编排（阶段1·把 npc-core/items-core/wallet 搬去 IndexedDB 的配套）。
   ─ 续玩（普通 reload/F5/陈旧chunk自愈）：从 IDB 载入三核心，保留审计连续性。
   ─ 读档 / 新游戏：saveManager 先 flagCoresReseed()，本处 preload 时**清 IDB、留空** → 本回合
     seedNpcsIfEmpty/seedItemsIfEmpty/… 从恢复后的现场 store 重播影子基线。
   页内重算先取消旧任务，在仍然挂起写入时重建账本。 */
import { preloadNpcCore, resetNpcMemory } from './npcCore';
import { preloadItemCore, resetItemMemory } from './itemCore';
import { commitRestoredWallet, preloadWalletCore, resetWalletMemory, restoreWalletTrail, seedWalletIfEmpty } from './walletCore';
import { useItems } from '../../store/itemStore';
import { resetEventCoresIdb } from './coreKv';
import { getResumeFlag, clearResumeFlag } from '../resumeFlag';

const RESEED_FLAG = 'drpg-cores-reseed';

/** saveManager 读档/新游戏 reload 前调用：标记"重启后清空三核心、从现场 store 重播"。 */
export function flagCoresReseed(): void {
  // 这是尚未完成的本地清理任务。即使超过续玩标志的 60 秒有效期也必须完成。
  const token = 'reset-' + (globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2));
  try {
    localStorage.setItem(RESEED_FLAG, token);
    try { sessionStorage.removeItem(RESEED_FLAG); } catch { /* */ }
  } catch {
    try { sessionStorage.setItem(RESEED_FLAG, token); } catch { /* 存储不可用 */ }
  }
}

/** 重放可能复用同一楼号和事件编号，内存中的去重记录也须随存档重建。 */
export async function reseedEventCores() {
  const token = getResumeFlag(RESEED_FLAG);
  await resetEventCoresIdb();
  resetNpcMemory();
  resetItemMemory();
  resetWalletMemory();
  const { savedWalletTrail, currency } = useItems.getState();
  if (restoreWalletTrail(savedWalletTrail, { ...currency })) await commitRestoredWallet();
  else seedWalletIfEmpty({ ...currency });
  if (savedWalletTrail) useItems.setState({ savedWalletTrail: undefined });
  if (getResumeFlag(RESEED_FLAG) === token) clearResumeFlag(RESEED_FLAG);
}

/** App 启动 await：正常续玩→从 IDB 载入三核心；带 reseed 标志（刚读档/新游戏）→清 IDB 留空待本回合重播。 */
export async function preloadEventCores(): Promise<void> {
  const token = getResumeFlag(RESEED_FLAG);
  if (token) {
    if (token === '1') flagCoresReseed(); // 兼容上一个版本带有效期的重置标记
    return reseedEventCores();
  }
  await Promise.all([preloadNpcCore(), preloadItemCore(), preloadWalletCore()]);
  seedWalletIfEmpty({ ...useItems.getState().currency });
}
