import type { MpSeat, MpSeatCard } from '../store/multiplayerStore';

// 与 buildPlayerSnapshot 的战斗字段一致。空技能栏有效，缺失技能栏表示尚未完整同步。
export function isReadyCard(snapshot: unknown): boolean {
  if (!snapshot || typeof snapshot !== 'object') return false;
  const { name, attrs, maxHp, skills, traits, items } = snapshot as Record<string, unknown>;
  if (typeof name !== 'string' || !name.trim() || !attrs || typeof attrs !== 'object') return false;
  return typeof maxHp === 'number' && Number.isFinite(maxHp) && maxHp > 0 &&
    ['str', 'agi', 'con', 'int', 'cha', 'luck'].every(key => Number.isFinite((attrs as Record<string, unknown>)[key])) &&
    [skills, traits, items].every(list => Array.isArray(list) &&
      list.every(item => item !== null && typeof item === 'object' && !Array.isArray(item)));
}

// 只以房间服务广播的席位为准。倒计时归零后仍要等服务端确认回房或释放席位。
export function battleWaitReason({ seats, cards }: { seats: MpSeat[]; cards: MpSeatCard[] }): string {
  const offline: string[] = [];
  const missing: string[] = [];
  for (const seat of seats) {
    if (seat.offlineUntil) offline.push(seat.name || seat.seatId);
    else if (!isReadyCard(cards.find(c => c.seatId === seat.seatId)?.snapshot)) missing.push(seat.name || seat.seatId);
  }
  return [offline.length ? offline.join('、') + ' 重新连接' : '',
    missing.length ? missing.join('、') + ' 同步角色卡' : ''].filter(Boolean).join('，');
}
