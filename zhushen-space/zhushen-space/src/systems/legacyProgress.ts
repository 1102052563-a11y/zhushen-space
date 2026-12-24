import { useCharacters } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { restoreB1IfWiped } from './b1Mirror';
import { ensureNpcLuck, ensureNpcVitalsCap, npcSanitySweep } from './narrativeVitals';
import { reconcilePlayerVitals, syncPlayerVitalsMax } from './playerVitals';

/** 完整读回用户资料、行为记录和角色数据后，按域兼容旧档。各域独立修复。 */
export function restoreLegacyProgress(notice: (text: string) => void) {
  function repair(name: string, run: () => void) {
    try { run(); } catch (error) { console.warn('[旧档兼容] ' + name, error); }
  }
  repair('技能', () => useCharacters.getState().dedupeIds());
  repair('配方', () => useCharacters.getState().dedupeRecipes());
  repair('装备槽', () => useItems.getState().normalizeEquipSlots());
  repair('背包品级', () => useItems.getState().normalizeGrades());
  repair('角色物品品级', () => useNpc.getState().normalizeItemGrades());
  repair('角色编号', () => useNpc.getState().normalizeNpcIds());
  repair('主角旧版默认值', reconcilePlayerVitals);
  repair('主角生命上限', syncPlayerVitalsMax);
  repair('角色幸运', ensureNpcLuck);
  repair('角色生命上限', ensureNpcVitalsCap);
  repair('角色属性', npcSanitySweep);
  repair('主角档案', () => {
    const restored = restoreB1IfWiped();
    if (!restored) return;
    const { skills, traits, subProfessions } = restored.counts;
    notice(`检测到主角技能、天赋异常丢失，已从备份恢复技能 ${skills} 项、天赋 ${traits} 项、副职业 ${subProfessions} 项。`);
  });
}
