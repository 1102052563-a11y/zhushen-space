import { checkVaultGains } from '../vaultVisibility';
import { battleView } from './battleView';
import { checkContextAccess } from './contextAccess';
import type { MvuBaseline, MvuSettlement } from './narrative';
import type { PatchContext } from './protocol';
import { checkAction, preserveInquiryJob } from './actionBoundary';
import { filterQuestReceipts } from './questReceipts';
import { nativePatch, readNativePatch, row } from './nativePatch';
import { mergeCreationBackground } from './hero';
import { applyNativeHero, nativeEntry } from './nativeHero';
import { applyNativeAssets, previewTradeAssets } from './nativeAssets';
import { applyNativeCast, nativeCastData, validateNativeArchives } from './nativeCast';
import { applyNativeWorld } from './nativeWorld';
import { addNativeFields, saveNativeFields } from './nativeFields';
import { useMisc } from '../../store/miscStore';
import { useItems } from '../../store/itemStore';
import { panelGuard } from '../panelGuard';
import type { PanelEntry } from '../panelHistory';
import { syncDerivedVitals, vitalsBaseline } from '../playerVitals';
import { statusClockMinutes, statusClockShift } from '../gameClock';
import { expireStatuses } from '../statusCommands';
import { isMvuOpening, prepareOpeningProfile } from './openingProfile';
import { repairOpeningClock } from './openingClock';
import { validateInitialNpcs } from './npcInitial';
import { prepareCompanions } from './companionIntake';

// 不调用业务规划器。私有工作副本可按编号寻址未出场的对象，不把隐藏档案放回模型请求或回放锚点。
export function nativeSettlement(before: MvuBaseline, code: string, separate: boolean,
  preview: PatchContext['preview'], facts?: {input:string;story:string}): MvuSettlement {
  const raw = readNativePatch(code, separate);
  const data = structuredClone(before.data);
  nativeCastData(data);
  addNativeFields(data);
  const events = useItems.getState().panelEvents;
  const guard = events.length ? panelGuard(events, facts?.input, facts?.story) : undefined;
  const { after, patch, errors } = nativePatch(data, raw, guard?.debitEcho);
  checkVaultGains(after,facts?.story ?? '');
  const policy = before.context;
  if (policy?.budget && policy.options.battleFocus && facts) {
    const focus = battleView(data,facts.input,separate ? facts.story : '',policy.recent,policy.participants);
    if (focus) for (const op of patch.operations) checkContextAccess(data,focus.view,op);
  }
  // 原生仍直接落盘。仅对能对应到本次行动前真实面板收据的重复记账做去重。
  const panelTrades: PanelEntry[] = [];
  const panelSkips = guard?.stripMvu(data, after, panelTrades, true) ?? [];
  const capture = prepareCompanions(data, after, facts?.story ?? '', errors, true);
  validateNativeArchives(data, after);
  const paths = patch.operations.flatMap(op => op.op === 'move' ? [op.from, op.to] : [op.path]);
  if (facts) checkAction(facts.input, facts.story, data, previewTradeAssets(data, after, paths), patch);
  const opening = isMvuOpening(before.data, facts?.input);
  const repairs: string[] = [];
  filterQuestReceipts(data, after, facts?.input ?? '', facts?.story ?? '', repairs);
  if (!opening && facts) preserveInquiryJob(facts.input, facts.story, data, after, repairs);
  if (opening) {
    repairOpeningClock(before.data, after, patch, repairs);
    prepareOpeningProfile(before.data, after, patch, repairs);
    validateInitialNpcs(data, after, before.data);
    const previous = row(data.主角档案).背景, profile = row(after.主角档案);
    if (typeof previous === 'string' && typeof profile.背景 === 'string' && previous !== profile.背景)
      profile.背景 = mergeCreationBackground(previous, profile.背景.trim());
  }
  const entryWorld = nativeEntry(data, after, paths);
  preview?.(patch);
  return {
    native: true, opening, before, commands: '', plan: { native: true }, entryWorld, energyWritten: paths.includes('/主角/法力值'), sourceWritten: paths.includes('/主角/世界之源'),
    panelSkips, panelTrades,
    receipt: { changes: ['原生模式 · ' + patch.operations.length + ' 条变量指令'], checks: [...errors, ...repairs], gaps: [] },
    apply() {
      const old = useMisc.getState();
      const stats = vitalsBaseline();
      applyNativeHero(data, after, paths, entryWorld);
      applyNativeWorld(data, after);
      applyNativeAssets(data, after, paths);
      applyNativeCast(data, after);
      capture();
      saveNativeFields(data, after);
      const live = useMisc.getState();
      if (old.worldTime !== live.worldTime || old.paradiseTime !== live.paradiseTime) {
        const start = statusClockMinutes(old.worldTime, old.paradiseTime);
        const end = statusClockMinutes(live.worldTime, live.paradiseTime);
        // 原生写入顺序是时钟在前、状态在后，无需再把旧状态改成本轮重新计时。
        expireStatuses(undefined, undefined, entryWorld && start != null && end != null ? end - start : statusClockShift(old, live));
      }
      syncDerivedVitals(stats, paths);
    },
  };
}
