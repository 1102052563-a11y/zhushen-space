import { expect, it } from 'vitest';
import { clearDepartureStatus, departureTimer, statusFields, statusParts } from './statusText';
import { statusClockMinutes } from './gameClock';

it('保留状态备注中的分号、时分、全角符号和嵌套括号', () => {
  const list = statusParts('资质存疑:📕(等待；暂扣|听证|签字|议会);保钟停摆:⏱(07:55复位（待查；铅印）；**08:00**鸣响｜保钟｜复位｜主塔)');
  expect(list).toHaveLength(2);
  expect(statusFields(list[1])).toEqual({ name:'保钟停摆', emoji:'⏱', effect:'07:55复位（待查；铅印）；08:00鸣响',
    activate:'保钟', end:'复位', source:'主塔' });
  expect(statusFields('左臂旧伤(回归后处理)').name).toBe('左臂旧伤');
  expect(statusFields('08:00换班').name).toBe('08:00换班');
});
it('离场只清理返程专用状态，保留需要治疗的伤势', () => {
  const injury = '手伤:🩹(影响活动|持续；包扎|回归后处理|齿盘)';
  expect(clearDepartureStatus(injury + ';返程待命:⏳(剩25分|待命|传送|烙印)')).toBe(injury);
  expect(departureTimer('返程时限')).toBe(true);
  expect(departureTimer('回归祝福')).toBe(false);
});
it('次日和第三日按乐园适应期的初日时分继续计时', () => {
  const clock = (s: string) => statusClockMinutes('轮回乐园适应期 ' + s)!;
  expect(clock('次日 08:00') - clock('10:44')).toBe(1276);
  expect(clock('第三日 08:00') - clock('次日 08:00')).toBe(1440);
  expect(clock('第1天 08:00')).toBe(clock('08:00'));
  expect(statusClockMinutes('荒野 第2日 08:00')! - statusClockMinutes('荒野 第一日 08:00')!).toBe(1440);
});
