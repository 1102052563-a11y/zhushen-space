import { usePlayer } from '../store/playerStore';
import { unmetRequirements } from './attrBonus';
import { playerEffectiveAttrs } from './playerVitals';
import { nominalTierNum } from './bioStrength';

/** 装备门槛按面板封顶后的有效六维判定，四阶起仍用未放大到战斗量级的点数。 */
export function getPlayerEffectiveAttrs() { return playerEffectiveAttrs(); }

/* 主角是否已进入「真实属性阶段」（四阶起）。真实属性玩家自动满足普通尺度装备需求。 */
export function isPlayerRealTier(): boolean {
  const p = usePlayer.getState().profile;
  return nominalTierNum(p.tier, p.level) >= 4;
}

/* 主角对某装备需求文本的未达标项（空数组＝可穿戴）。封装「有效六维 + 真实属性阶段」两个上下文，供装备面板/指令解析统一调用。 */
export function playerUnmetRequirements(reqText: string | undefined) {
  return unmetRequirements(reqText, getPlayerEffectiveAttrs(), isPlayerRealTier());
}
