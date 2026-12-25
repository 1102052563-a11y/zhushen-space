import { useCharacters } from '../../store/characterStore';
import { isLockedKey, lkNpcField, useLocks } from '../../store/lockStore';
import { useNpc, type NpcRecord } from '../../store/npcStore';
import { isPetLike } from '../petEvolution';
import { availableMvuNpc } from './cast';
import { check, type Write } from './castFields';
import { detailReport } from './detailLength';
import { minimumReport, planMinimum } from './profileLoadout';
import { publicMvuText } from './publicPaths';
import { MvuValidationError } from './validation';

function eligible(id: string, n: NpcRecord | undefined) {
  return n?.id === id && n.onScene === true && !isPetLike(n) && availableMvuNpc(n);
}

// 失败返回不参与推断。仅检查入口快照选中的人物，按已有档案补基础条目。
export function planFallbackMinimum(ids: string[], story: string): {
  count: number; loadout: ReturnType<typeof minimumReport>; skipped: string[]; apply?: Write;
} {
  const npcs = useNpc.getState().npcs, characters = useCharacters.getState().characters;
  const locks = useLocks.getState().locks;
  const loadout = minimumReport(), skipped: string[] = [];
  const plans = new Map<string, Write>();
  if (!ids.length) skipped.push('没有可补齐的在场 NPC。');
  for (const id of new Set(ids)) {
    if (typeof id !== 'string' || !/^C\d{1,12}$/.test(id)) {
      skipped.push('仅可补齐已选中的在场 NPC，人物编号无效。');
      continue;
    }
    try {
      if (!eligible(id, npcs[id])) {
        skipped.push(id + ' · 不在可补齐的在场人物名单中');
        continue;
      }
      // 无法记住本次初始化时不能发放，否则日后售出或遗忘还会被反复补回。
      if (isLockedKey(lkNpcField(id, 'mvuLoadoutReady'))) {
        skipped.push(id + ' · 基础装备和能力的补齐标记已锁定');
        continue;
      }
      // planMinimum 会先计候选数，再验证实际编号和字段锁。整人通过后才计入预览。
      const personal = minimumReport();
      const plan = planMinimum(id, {}, story, personal, detailReport());
      if (plan.missing) loadout.missing.push(plan.missing);
      else loadout.completed++;
      if (personal.local) {
        loadout.local += personal.local;
        plans.set(id, plan.apply);
      }
    } catch (error) {
      const reason = error instanceof MvuValidationError ? error.message.replace(/^MVU 人物更新失败：/, '')
        : '已有档案未通过校验，未补齐该人物';
      skipped.push(id + ' · ' + publicMvuText(reason));
    }
  }
  const result = { count: loadout.local, loadout, skipped };
  if (!plans.size) return result;
  let used = false;
  return { ...result, apply() {
    const current = useNpc.getState().npcs, live = useCharacters.getState().characters;
    check(!used && locks === useLocks.getState().locks && [...plans.keys()].every(id =>
      npcs[id] === current[id] && characters[id] === live[id] && eligible(id, current[id])),
    '人物、场景或档案锁已变化，请重新核对。');
    used = true;
    // 调用方持有事务。写入失败必须抛出，由事务回滚已写入的其他人物。
    for (const write of plans.values()) write();
  } };
}
