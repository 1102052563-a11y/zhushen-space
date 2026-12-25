import { beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useItems } from '../../store/itemStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { useVariableMode } from '../../store/variableMode';
import type { ChatMessage } from '../chatMessage';
import { MvuEditError, previewLocalRepair } from './localRepair';

const ops = (int: unknown) => [{
  op: 'insert', path: '/新增NPC/-',
  value: {
    姓名: '柜台小姐', 身份: '柜台接待', 位阶: '一阶', 等级: 1, 生物强度: 'T0',
    基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: int, 魅力: 8 },
  },
}];
const row = (code: string): ChatMessage => ({
  id: 10, role: 'assistant', content: '柜台小姐迎上前来。',
  mvu: { code, separate: true, pending: 'MVU 人物更新失败：新增NPC 第1人（柜台小姐），智力应为 0 至 10 的整数' },
});

beforeEach(() => {
  useVariableMode.setState({ mode: 'mvu' });
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
  useMisc.setState({ turnCount: 1, worldName: '雪山', mvuRepaired: undefined });
  useItems.setState({ panelEvents: [] });
  usePlayer.getState().setProfile({ name: '阿明' });
});

it('人工修改后的有效代码可重新校验、应用，原始代码保留，实际应用代码另存', () => {
  const bad = JSON.stringify(ops('看不清'));
  const good = JSON.stringify(ops(6));
  const pending = row(bad);
  const action = previewLocalRepair({ turn: 1, row: pending, input: '', code: good, strict: true });
  expect(action.sameBaseline).toBe(false);
  expect(action.preview.fixes.join('')).toContain('人工修正');
  expect(useNpc.getState().npcs).toEqual({});
  const { record } = action.commit(pending);
  expect(record.code).toBe(bad);
  expect(record.appliedCode).toBe(good);
  expect(record.edited).toBe(true);
  expect(record.pending).toBeUndefined();
  expect(useNpc.getState().npcs.C1).toMatchObject({ name: '柜台小姐', attrs: { int: 6 } });
});

it('人工修改后的代码仍有错误时保留结构化问题与条目序号，不写入任何人物', () => {
  const bad = JSON.stringify(ops('看不清'));
  let caught: unknown;
  try {
    previewLocalRepair({ turn: 1, row: row(bad), input: '', code: bad, strict: true });
  } catch (error) { caught = error; }
  expect(caught).toBeInstanceOf(MvuEditError);
  expect((caught as MvuEditError).message).toContain('智力');
  expect((caught as MvuEditError).issues?.some(item => item.level === '拦截' && item.indices?.includes(0))).toBe(true);
  expect(useNpc.getState().npcs).toEqual({});
});
