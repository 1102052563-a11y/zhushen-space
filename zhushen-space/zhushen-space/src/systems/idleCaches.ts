// 业务模块在实际载入时登记。封面调用回收入口不会提前导入向量、世界资料或游戏 store。
const release = new Set<() => void>();

export function registerIdleCache(trim: () => void) {
  release.add(trim);
  return () => { release.delete(trim); };
}

export function trimIdleCaches(): void {
  for (const trim of release) {
    try { trim(); } catch { /* 一个可选模块不可用时仍继续回收其他缓存 */ }
  }
}
