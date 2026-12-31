import { useComposer } from '../store/composerStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { isHomeWorld } from './worldScope';
import { requestsSettlement, canChooseWorldKeys, requestsSeedExchange, requestsWorldKeys, seedExchangeInput, worldKeysInput } from './settlementIntent';
import { buildSettlementPlan } from './settlementPlan';
import { setSettlementWhitelist } from './settlementSelection';
import { sourceVisit } from './worldSource';

const standard = '【结算任务】';

// 已回归后重复点击或手动重发结算，不应消耗一次正文请求或占用一楼。
// 发送前拦截标准控件命令。结算卡入账时仍按最新世界重新校验。
export function settlementUnavailable(input = standard) {
  const text = input.trim();
  if (!requestsSettlement(text) || (text.includes(standard) && text !== standard &&
      !requestsSeedExchange(text) && !requestsWorldKeys(text))) return;
  const world = useMisc.getState().worldName;
  if (!world.trim() || isHomeWorld(world)) return '当前没有待结算的任务世界。请在任务世界中完成目标后再结算。';
}

// 弹窗只提供当前行程的选择。兑换不在这里执行，发送并完成世界结算后才入账。
export function seedOffer() {
  const { worldSource, contractorId } = usePlayer.getState().profile;
  if (!Number.isFinite(worldSource) || worldSource < 100 || useMp.getState().status === 'connected') return;
  const { worldName, lastWorldSettleAt, turnCount } = useMisc.getState();
  const record = useWorldRecord.getState().getActive();
  const visit = sourceVisit(worldName, lastWorldSettleAt, record);
  if (!visit) return;
  const plan = buildSettlementPlan();
  if (!plan.complete || !plan.tasks.some(t => t.kind === '主线' && !t.prof)) return;
  return {
    key: JSON.stringify([visit, record?.entryTimestamp, lastWorldSettleAt, turnCount, contractorId,
      worldSource, plan.grade, plan.amount, plan.currency, plan.worldChest, canChooseWorldKeys(plan)]),
    worldName, worldSource, grade: plan.grade, amount: plan.amount, currency: plan.currency,
    keysAvailable: plan.worldChest === true && canChooseWorldKeys(plan),
  };
}

export type SeedOffer = NonNullable<ReturnType<typeof seedOffer>>;

export function prepareSettlementDraft(ids: string[] | null, choice?: { offer: SeedOffer; kind: 'seed' | 'keys' }) {
  const composer = useComposer.getState();
  if (choice) {
    const current = seedOffer();
    if (!current || current.key !== choice.offer.key || (choice.kind === 'keys' && !current.keysAvailable))
      return '当前行程或奖励已变化，请重新打开结算。';
    const text = composer.value.trim();
    if (text && text !== standard && !requestsSeedExchange(text) && !requestsWorldKeys(text))
      return '结算选项需要单独发送。请先保存或清空输入框中的其他内容。';
    setSettlementWhitelist(choice.kind === 'seed' ? [] : ids);
    composer.fill(choice.kind === 'seed' ? seedExchangeInput : worldKeysInput);
    return;
  }
  setSettlementWhitelist(ids);
  // 玩家重新选择普通结算时，草稿中的旧确认无效，保留其他自行输入的内容。
  for (const action of [seedExchangeInput, worldKeysInput]) {
    const marker = action.slice(standard.length);
    if (marker && useComposer.getState().value.includes(marker)) composer.update(text => text.replaceAll(marker, ''));
  }
  useComposer.getState().appendOnce(standard);
}
