import { expect, it } from 'vitest';
import { useTurnInsight } from '../store/turnInsightStore';
import { captureTurnSnapshot } from './captureTurnSnapshot';

it('回合洞察依次保留已完成的回合', () => {
  const previous = useTurnInsight.getState();
  try {
    captureTurnSnapshot(10);
    captureTurnSnapshot(11);
    expect(useTurnInsight.getState().snapshots.slice(-2).map(row => row.turn)).toEqual([10, 11]);
  } finally {
    useTurnInsight.setState(previous);
  }
});
