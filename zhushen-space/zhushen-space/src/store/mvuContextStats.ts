import { create } from 'zustand';

export interface MvuContextStats {
  turn: number;
  phase: '随正文' | '正文参考' | '独立更新' | '重算';
  full: boolean;
  original: number;
  sent: number;
  budget: number;
  sections: Record<string, number>;
  sleeping: number;
  awakened: number;
}

// 仅保留最近一次实际请求的统计，不保存变量、正文或用户输入，也不随存档和设置导出。
export const useMvuContextStats = create<{ latest?: MvuContextStats }>(() => ({}));

export function recordMvuContext(stats: MvuContextStats) {
  const { turn, phase, full, original, sent, budget, sections, sleeping, awakened } = stats;
  useMvuContextStats.setState({ latest: {
    turn, phase, full, original, sent, budget, sections: { ...sections }, sleeping, awakened,
  } });
}
