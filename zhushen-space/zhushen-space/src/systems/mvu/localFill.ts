import { useMvuRollFailure } from '../../store/mvuRollFailure';
import { displayNarrative } from '../narrativeOutput';
import { checkFillSource, type LocalFill } from './fillRepair';
import { planLocalLoadout } from './loadoutFill';
import { planLocalProfiles, planMinimumOnly } from './profileFill';
import { stripMvuUpdates } from './protocol';
import { isMvuStoryRefusal, storyRefusalReason } from './refusal';

export function previewLocalFill(id: number, narrative: string, npcId: string | undefined, local: LocalFill) {
  if (!local.fromFailure && npcId) throw Error('单人补录只能修复对应人物的失败返回。');
  const failure = useMvuRollFailure.getState().failure;
  const original = local.fromFailure ? checkFillSource(failure, id, narrative, npcId) : local.code;
  const story = displayNarrative(stripMvuUpdates(narrative), t => t);
  if (isMvuStoryRefusal(story)) throw Error(storyRefusalReason);
  if (local.minimumOnly) {
    if (local.fromFailure || local.code || npcId) throw Error('基础补齐不能同时应用其他补档代码。');
    const plan = planMinimumOnly(story);
    return { preview: { ...plan.preview, skipped: undefined }, commit: plan.commit };
  }
  const plan = npcId ? planLocalLoadout(local.code, original, story, npcId)
    : planLocalProfiles(local.code, original, story);
  return { preview: plan.preview, commit() {
    if (local.fromFailure) checkFillSource(failure, id, narrative, npcId);
    return plan.commit();
  } };
}
