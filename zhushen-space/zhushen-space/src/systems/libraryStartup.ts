import { restoreSettingsLibrary, useSettings } from '../store/settingsStore';
import { currentPresets, forgetObsoleteStorage } from './retiredConfig';
import { markWbRestored } from './builtinPresets';
import { loadWb, migrateWebLibrary, personalLibrary, scheduleWb } from './wbDb';

function sameItems(left: unknown[], right: unknown[]) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

/** 先读个人库，缺失时才迁移旧设置。失败时不启用镜像和内置补种，重试会从头读取。 */
export async function hydrateLibrary(active: () => boolean): Promise<(() => void) | undefined> {
  if (!active()) return;
  try {
    forgetObsoleteStorage();
    const library = await loadWb();
    if (!active()) return;
    if (library) {
      const textPresets = currentPresets(library.textPresets);
      const next = textPresets === library.textPresets ? library : { ...library, textPresets };
      restoreSettingsLibrary(next);
      if (next !== library) scheduleWb(personalLibrary(next));
    } else {
      const state = useSettings.getState();
      if (state.worldBooks.length || state.textWorldBooks.length || state.textPresets.length) {
        const legacy = personalLibrary(state);
        if (legacy.worldBooks.length || legacy.textWorldBooks.length || legacy.textPresets.length) {
          await migrateWebLibrary(legacy);
        }
        if (!active()) return;
        restoreSettingsLibrary(legacy);
      }
    }
  } catch (error) {
    if (active()) throw error;
    return;
  }

  if (!active()) return;
  // 只比较个人条目的对象与次序。无需序列化整库，纯内置更新也不会排队写盘。
  let last = personalLibrary(useSettings.getState());
  const unsubscribe = useSettings.subscribe((state, previous) => {
    if (!active() || (state.worldBooks === previous.worldBooks && state.textWorldBooks === previous.textWorldBooks &&
        state.textPresets === previous.textPresets)) return;
    const next = personalLibrary(state);
    if (sameItems(last.worldBooks, next.worldBooks) && sameItems(last.textWorldBooks, next.textWorldBooks) &&
        sameItems(last.textPresets, next.textPresets)) return;
    last = next;
    scheduleWb(next);
  });
  markWbRestored();
  return unsubscribe;
}
