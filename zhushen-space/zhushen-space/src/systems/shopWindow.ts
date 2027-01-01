import { useItems, type ShopBuyback } from '../store/itemStore';
import { datedMinutes, statusClockMinutes } from './gameClock';

interface TimeAxis { worldName: string; worldTime: string; paradiseTime: string }

// 只消耗游戏里经过的分钟。公历月末、中文第六日、无日期跨午夜都走已有的游戏时钟。
function elapsed(from: string, to: string) {
  if (!from || !to || from === to) return 0;
  const diff = datedMinutes(from, to);
  if (diff != null) return Math.max(0, diff);
  const start = statusClockMinutes(from), end = statusClockMinutes(to);
  if (start == null || end == null) return 0;
  if (start < 1440 && start - end > 720) return 1440 - start + end;
  return Math.max(0, end - start);
}

export function shopMinutesLeft(entry: ShopBuyback, now: TimeAxis, cross = false) {
  const world = !cross && entry.world === now.worldName ? elapsed(entry.worldTime, now.worldTime) : 0;
  const paradise = elapsed(entry.paradiseTime, now.paradiseTime);
  return Math.max(0, entry.remaining - Math.max(world, paradise));
}

// 世界切换时先结清旧钟，再改用新钟为起点，避免比较两个世界的不同纪年。
// 当地货币钱包随本次任务关闭，旧收据不能使用下次访问的同名货币。
export function advanceShopWindow(before: TimeAxis, patch: Partial<TimeAxis>, cross: boolean) {
  const pending = useItems.getState().shopBuybacks;
  if (!pending?.length) return;
  const next = { worldName: patch.worldName ?? before.worldName, worldTime: patch.worldTime ?? before.worldTime,
    paradiseTime: patch.paradiseTime ?? before.paradiseTime };
  if (!cross && before.worldName === next.worldName && before.worldTime === next.worldTime && before.paradiseTime === next.paradiseTime) return;
  const shopBuybacks = pending.flatMap(entry => {
    if (cross) {
      if (entry.local) return [];
      const remaining = shopMinutesLeft({ ...entry, remaining: shopMinutesLeft(entry, before),
        paradiseTime: before.paradiseTime }, next, true);
      return remaining ? [{ ...entry, remaining, world: next.worldName, worldTime: patch.worldTime ?? '',
        paradiseTime: next.paradiseTime }] : [];
    }
    // 同一世界内始终从进场或交易时刻比较。两座钟分两次写入也只扣一次，
    // 子地点更名仍计时。进场第一楼尚无当地时间时，等实际收到时钟再设起点。
    const worldTime = statusClockMinutes(entry.worldTime) == null ? patch.worldTime ?? entry.worldTime : entry.worldTime;
    const paradiseTime = statusClockMinutes(entry.paradiseTime) == null ? patch.paradiseTime ?? entry.paradiseTime : entry.paradiseTime;
    const row = entry.world === next.worldName && worldTime === entry.worldTime && paradiseTime === entry.paradiseTime
      ? entry : { ...entry, world: next.worldName, worldTime, paradiseTime };
    return shopMinutesLeft(row, next) > 0 ? [row] : [];
  });
  if (shopBuybacks.length !== pending.length || shopBuybacks.some((row, i) => row !== pending[i])) useItems.setState({ shopBuybacks });
}
