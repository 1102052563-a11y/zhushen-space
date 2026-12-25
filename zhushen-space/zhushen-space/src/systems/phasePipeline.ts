// ─────────────────────────────────────────────────────────────────────────────
// 演化阶段·声明式调度器
//
// 背景：回合后的各「演化阶段」(物品/主角/NPC/势力/领地/万族/杂项/记忆/生图…)原本是
//   手写并发 + 散在 App.runPostNarrativePhases 里(谁等谁、谁进快照全靠人肉编排)。
//   这里抽成「一张阶段表 Phase[] + 一个调度器」：加阶段/调顺序/开关 gate/依赖都只改数据。
//
// 语义（与原手写编排一致）：
//   - enabled=false 的阶段：跳过 run，但其 promise 仍 resolve，好让依赖它的阶段照常继续。
//   - deps：列出的阶段(无论启用与否)都 settle 后，本阶段才开始。
//   - onDone：run 成功后的钩子（如战斗回合跑完某阶段要把 HP 压回战斗结算值）。
//   - awaitForSnapshot：纳入「抓回合洞察快照前要等」的集合（只等会改快照变量的阶段）。
//   - delayMs：延后启动（生图阶段要等演化先写档）。
//   假定阶段图无环；遇环则忽略成环的那条依赖边以防死循环。
// ─────────────────────────────────────────────────────────────────────────────

import { beginBackgroundGeneration } from '../platform/backgroundGeneration';

export interface Phase {
  key: string;
  enabled: boolean;
  deps?: string[];
  run: () => void | Promise<void>;
  onDone?: () => void | Promise<void>;
  awaitForSnapshot?: boolean;
  /** 纳入「发送前一致性屏障」等待集：会写下一轮 prompt 要读的 store 的关键阶段（生图/记忆等慢活别标） */
  barrier?: boolean;
  delayMs?: number;
}

export interface PipelineHandle {
  /** awaitForSnapshot 的阶段全部 settle —— 调用方据此在抓快照前等待 */
  snapshotReady: Promise<void>;
  /** barrier 的阶段全部 settle —— 下一回合发送前的一致性屏障据此等待（P0·借鉴世界背面） */
  barrierReady: Promise<void>;
  /** barrierReady 结束后可读取。只包含未处理异常，不把关闭的阶段或非关键任务视为结算失败。 */
  barrierFailures: readonly string[];
  barrierErrors: readonly unknown[];
  /** 全部阶段（含 delay）settle */
  allDone: Promise<void>;
}

// 结算屏障不含延迟生图等慢任务，全部阶段结束后才能释放保护。
async function waitForAll(phases: Promise<void>[]) {
  const release = beginBackgroundGeneration();
  try { await Promise.allSettled(phases); }
  finally { release(); }
}

export function runPhasePipeline(phases: Phase[]): PipelineHandle {
  // 按首次声明确定执行体，依赖先启动和直接启动必须选中同一个阶段。等待条件按键合并。
  const byKey = new Map<string, Phase>();
  const snapshot = new Set<string>();
  const barrier = new Set<string>();
  for (const phase of phases) {
    if (!byKey.has(phase.key)) byKey.set(phase.key, phase);
    if (phase.awaitForSnapshot) snapshot.add(phase.key);
    if (phase.barrier) barrier.add(phase.key);
  }
  const started = new Map<string, Promise<void>>();

  const start = (p: Phase, stack: Set<string>): Promise<void> => {
    const cached = started.get(p.key);
    if (cached) return cached;
    if (stack.has(p.key)) return Promise.resolve();   // 成环：忽略该依赖边，避免死循环
    const here = new Set(stack).add(p.key);
    const depPromises = (p.deps ?? []).map((k) => {
      const d = byKey.get(k);
      return d ? start(d, here) : Promise.resolve();
    });
    const body = Promise.allSettled(depPromises).then(async () => {
      if (!p.enabled) return;
      if (p.delayMs && p.delayMs > 0) await new Promise((r) => setTimeout(r, p.delayMs));
      await p.run();
      if (p.onDone) await p.onDone();
    });
    started.set(p.key, body);
    return body;
  };

  const all = Array.from(byKey.values(), p => start(p, new Set()));
  const snapWaiters = Array.from(snapshot, key => started.get(key)!);
  const critical = [...barrier];
  const barrierFailures: string[] = [];
  const barrierErrors: unknown[] = [];
  return {
    snapshotReady: Promise.allSettled(snapWaiters).then(() => undefined),
    barrierFailures, barrierErrors,
    barrierReady: Promise.allSettled(critical.map(key => started.get(key)!)).then(results => {
      results.forEach((result, index) => {
        if (result.status === 'rejected') {
          barrierFailures.push(critical[index]);
          barrierErrors.push(result.reason);
        }
      });
    }),
    allDone: waitForAll(all),
  };
}
