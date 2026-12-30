import { useTerritory } from '../store/territoryStore';

// 派遣和离场自治只读实际在岗的委托；工期结束后自动解除占用。
export function territoryWorkers() {
  const state = useTerritory.getState();
  const workers = new Set<string>();
  if (state.unlocked) {
    for (const job of state.industry?.jobs ?? []) {
      if (job.workerId) workers.add(job.workerId);
    }
  }
  return workers;
}

// 折扣从已落成的建筑派生，拆除与回退无需反向补偿。预览和扣款共用。
export function territoryCraftDiscount(state = useTerritory.getState()) {
  if (!state.unlocked) return 0;
  const levels = state.buildings.reduce((n, b) =>
    n + (b.plan?.kind === '训练' && Number.isInteger(b.level) && b.level > 0 ? b.level : 0), 0);
  return Math.min(10, levels * 2);
}
