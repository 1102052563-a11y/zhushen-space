import { useState, type Dispatch, type SetStateAction } from 'react';
import { createWorkshop } from './craftSession';
import { createChestSession } from './chestSession';
import { createEquipmentUpgrade } from './equipmentUpgrade';
import { createEquipmentCraft } from './equipmentCraft';
import { useChest } from '../store/chestStore';
import { useCraft } from '../store/craftStore';
import { useEnhance } from '../store/enhanceStore';

// 换局时丢弃瞬时选择和预览。单击“停止生成”不执行这里，已支付的开炉费仍可沿用。
export function resetManufacturingSessions() {
  useChest.getState().endSession();
  useCraft.getState().endSession();
  useEnhance.getState().endSession();
}

// 预览由发起请求的控制器持有，切换存档时由 captureBackground 同步作废。
export function useManufacturing(setItemPhaseLog: Dispatch<SetStateAction<string>>) {
  const [actions] = useState(() => ({
    ...createWorkshop(),
    ...createChestSession(),
    ...createEquipmentUpgrade(setItemPhaseLog),
    ...createEquipmentCraft(),
  }));
  return actions;
}
