import { create } from 'zustand';
import { useSettings } from './settingsStore';

export interface MvuContextStats {
  turn: number;
  sceneMode?: '日常简写' | '补充示例';
  phase: '随正文' | '正文参考' | '独立更新' | '重算';
  full: boolean;
  original: number;
  sent: number;
  budget: number;
  sections: Record<string, number>;
  sleeping: number;
  awakened: number;
  battle?: import('../systems/mvu/battleView').BattleStats;
  retained?: Record<string, number>;
}

// 仅保留最近一次实际请求的统计，不保存变量、正文或用户输入，也不随存档和设置导出。
export const useMvuContextStats = create<{
  latest?: MvuContextStats;
  /** 只记本次会话切换试用前的阈值，其他偏好各自保留。 */
  previous?: number;
}>(() => ({}));

/** 只恢复本次会话首次试用前的阈值，不覆盖期间单独调整的预算、开关或角色详情人数。 */
export function trialMvuFullTurns(value?: 100 | 3 | 0) {
  const { previous } = useMvuContextStats.getState();
  const { mvuContext, setMvuContext } = useSettings.getState();
  if (value === undefined) {
    if (previous === undefined) return;
    setMvuContext({ fullTurns: previous });
    useMvuContextStats.setState({ previous: undefined });
  } else if (value !== mvuContext.fullTurns) {
    useMvuContextStats.setState({ previous: previous ?? mvuContext.fullTurns });
    setMvuContext({ fullTurns: value });
  }
}

export function recordMvuContext(stats: MvuContextStats) {
  const { turn, phase, full, original, sent, budget, sections, sleeping, awakened } = stats;
  useMvuContextStats.setState({ latest: {
    turn, phase, full, original, sent, budget, sections: { ...sections }, sleeping, awakened,
    ...(stats.battle ? { battle: { ...stats.battle } } : {}),
    ...(stats.sceneMode ? { sceneMode: stats.sceneMode } : {}),
    ...(stats.retained ? { retained: { ...stats.retained } } : {}),
  } });
}
