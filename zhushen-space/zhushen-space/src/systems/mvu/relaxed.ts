// 变量预检、分组重算与写入都是同步执行的。每个阶段显式带入同一策略，
// 不让预览、重入调用或失败的事务改变另一轮的校验结果。
let active = false;

export function isRelaxedMvu() {
  return active;
}

export function withRelaxedMvu<T>(enabled: boolean, run: () => T): T {
  const previous = active;
  active = enabled;
  try { return run(); } finally { active = previous; }
}
