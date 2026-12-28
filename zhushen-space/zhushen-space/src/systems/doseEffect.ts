import type { InventoryItem } from '../store/itemStore';
import { useGame } from '../store/gameStore';
import { isLockedKey, lkPlayerField } from '../store/lockStore';
import { inferItemEffect } from './combatEngine';
import { playerMaxHp, playerMaxEp } from './playerVitals';

export type Dose = { key: 'hp' | 'mp'; amount: number; name: string };

// 战斗引擎还提供按品阶估算的威力。剧情仅使用存档明确写出的单次固定值。
export function configuredDose(item: InventoryItem, qty: number): Dose | undefined {
  const text = item.effect.normalize('NFKC').trim();
  const m = /^(?:立即|瞬间|使用后|服用后)?(?:回复|恢复|补充|治疗|回)(?:(\d{1,6})点?(生命值?|血量|HP|法力值?|EP|MP)|(生命值?|血量|HP|法力值?|EP|MP)\+?(\d{1,6})点?)[。.]?$/i.exec(text.replace(/\s/g, ''));
  if (!m) return;
  const amount = Number(m[1] ?? m[4]);
  const key = /生命|血|HP/i.test(m[2] ?? m[3]) ? 'hp' : 'mp';
  const effect = inferItemEffect({ ...item, effect: '恢复' + amount + (key === 'hp' ? 'HP' : 'EP') });
  if (effect.aoe || effect.kind !== (key === 'hp' ? 'heal' : 'restoreEp') || !amount || !Number.isSafeInteger(amount * qty)) return;
  return { key, amount: amount * qty, name: item.name };
}

// 只有已定义的药品和本轮用药提议同时命中，才拒绝脱离库存的单独回复。
// 独立治疗、休整、升级等另有来源，仍由对应结算处理。
export function unpairedDose(items: InventoryItem[], key: Dose['key'], input: string, story: string) {
  if (!/喝|服|注射|吞|饮|用药|涂抹|敷上/.test(story) ||
      /治疗术|治愈|医师|医疗舱|休息|休整|睡眠|升级|吸血|再生|自行恢复|自然回复|技能.{0,12}(?:回复|恢复)/.test(story)) return;
  return items.find(it => it.name && /药|丹|针剂|血瓶|蓝瓶/.test(it.name + (it.subType ?? '')) &&
    (story.includes(it.name) || input.includes(it.name) && /药剂|药水|服药|药丸|一瓶药/.test(story)) &&
    configuredDose(it, 1)?.key === key);
}

export function checkDoseLock(key: Dose['key']) {
  if (isLockedKey(lkPlayerField(key))) throw Error('药效目标已锁定，保留库存');
}

export function applyDoses(doses: Dose[], notes?: string[]) {
  for (const { key, amount, name } of doses) {
    checkDoseLock(key);
    const game = useGame.getState();
    const start = game.player[key];
    const max = key === 'hp' ? playerMaxHp() : playerMaxEp();
    const end = Math.min(max, start + amount);
    game.setPlayerField(key, end);
    if (useGame.getState().player[key] !== end) throw Error('药效写入失败，已撤回消耗');
    notes?.push(name + ' · ' + key.toUpperCase() + ' 药效 +' + amount + (end === max ? '，达到上限' : '') + '，实际 +' + (end - start));
  }
}
