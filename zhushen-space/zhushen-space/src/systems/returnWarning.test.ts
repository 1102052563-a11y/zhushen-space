import { expect, it } from 'vitest';
import type { MiscTask } from '../store/miscStore';
import { normalizeReturnWarning, isSettlementCard } from './settlementCard';
const task: MiscTask = {id:'T_15',name:'运药',desc:'交付药箱',kind:'主线',status:'进行中',reward:'',penalty:'',addedAt:1,startTime:'',endTime:''};
const action = '【结算任务】';
const message = '**未完成主线** 交付药箱。主线失败将按 E 级清算，请明确回复 **「确认强制回归」**。';
it('普通回归请求的明确风险提示只展示，不结算，不受理危险混合回复', () => {
  const normalized = normalizeReturnWarning(action,message,[task]);
  expect(normalized).toContain('回复“确认回归”');
  expect(isSettlementCard(action,normalized)).toBe(false);
  for (const suffix of ['<state>奖励</state>','<世界结算>','传送完成','获得货币'])
    expect(normalizeReturnWarning(action,message+suffix,[task])).toBe(message+suffix);
  expect(normalizeReturnWarning('确认回归',message,[task])).toBe(message);
  expect(normalizeReturnWarning(action,message,[])).toBe(message);
  expect(normalizeReturnWarning(action,message,[{...task,frozenAt:33}])).toBe(message);
});

it('原著首站主线尚未完结且请确认是否执行时也只显示风险提示', () => {
  const text='主线任务尚未完结，直接按 **E 级失败规则** 进行结算处理。请明确确认是否执行「强制回归」，或返回当前场景继续推进。';
  expect(normalizeReturnWarning(action,text,[task])).toContain('请单独回复');
  expect(normalizeReturnWarning(action,text.replace('请明确确认','未确认'),[task])).toBe(text.replace('请明确确认','未确认'));
});
