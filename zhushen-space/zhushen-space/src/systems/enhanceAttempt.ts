import { useItems, equipmentGradeNumber, generateId, isResourcePseudoItem, scoreToGradeNum, type InventoryItem } from '../store/itemStore';
import { useEnhance, type EnhanceSession, type EnhanceSettings } from '../store/enhanceStore';
import {
  MAX_ENHANCE, resolveEnhance, enhanceCost, protectCost, amuletCost, enhancementOdds,
  isEnhanceable, bumpScore, SCORE_PER_LEVEL, withEnhanceNote, type EnhanceOutcome, type EnhanceResult,
} from './enhanceEngine';
import { targetScoreFor } from './equipAscend';
import { itemFromGem, stripGemEffect } from './gemEngine';
import { isLoanItem } from './mpExchangeGuard';
import { isBoundScythe } from './molianBinding';
import { recordPanelFact } from './panelHistory';
import { pushSceneNotice } from './allocNotice';
import { addProduct, payManufacturing } from './manufacturingCommon';
import { captureBackground } from './backgroundTasks';
import { runStateTransaction } from './stateTransaction';

export const OUTCOME_TEXT: Record<EnhanceOutcome, string> = {
  success: '强化成功', crit: '★ 暴击！跳级', guaranteed: '保底·必成', fail: '强化失败', downgrade: '失败·降 1 级', reset: '强化归零！', destroy: '装备分解！',
};

export function canSelectEquipment(it: InventoryItem) {
  const level = it.enhanceLevel ?? 0;
  return isEnhanceable(it.category) && !it.locked && !isBoundScythe(it) && !it.archived && !isLoanItem(it) && !isResourcePseudoItem(it)
    && Number.isSafeInteger(it.quantity) && it.quantity > 0 && Number.isInteger(level) && level >= 0;
}

/** 未填写评分的旧装备按原档中位数补基准，保留已有强化。不能把高阶装备首次强化写成 3 分。 */
export function enhancementBaseScore(it: Pick<InventoryItem, 'score' | 'gradeDesc' | 'numeric' | 'enhanceLevel'>) {
  if (scoreToGradeNum(it.score)) return String(it.score);
  return String(targetScoreFor(equipmentGradeNumber(it)) + (it.enhanceLevel ?? 0) * SCORE_PER_LEVEL);
}

/** 强化所和铁匠铺均在各自的付款事务内调用，原编号始终指向本次锻打的单件。 */
export function applyEnhancementResult(it: InventoryItem, result: EnhanceResult) {
  const { items, removeItem, updateItem } = useItems.getState();
  const lv = it.enhanceLevel ?? 0;
  if (!items.includes(it) || !canSelectEquipment(it) || lv >= MAX_ENHANCE || result.fromLevel !== lv) {
    throw Error('装备已变化，请重新选择。');
  }
  if (result.toLevel === lv) return;

  // 旧档可能把装备叠在一起。只改分组，不产生入库流水，装备槽和宝石都只能有一份。
  if (it.quantity > 1) {
    const rest = { ...it, id: generateId(items), quantity: it.quantity - 1, equipped: false, equipSlot: undefined,
      gems: undefined, effect: it.gems?.length ? stripGemEffect(it.effect) : it.effect };
    useItems.setState({ items: [...items.map(x => x === it ? { ...it, quantity: 1 } : x), rest] });
    const split = useItems.getState().items;
    if (split.find(x => x.id === rest.id)?.quantity !== rest.quantity || split.find(x => x.id === it.id)?.quantity !== 1)
      throw Error('装备拆分未能生效。');
  }
  if (result.destroyed) {
    // 先退宝石再移除，避免背包分配给宝石的编号复用刚销毁的装备编号。
    for (const gem of it.gems ?? []) addProduct({ ...itemFromGem(gem), acquisition: '强化分解返还' });
    removeItem(it.id);
  } else {
    const peak = Math.max(lv, it.maxEnhanceLevel ?? lv);
    updateItem(it.id, {
      enhanceLevel: result.toLevel,
      maxEnhanceLevel: Math.max(peak, result.toLevel),
      affixLevel: it.affixLevel ?? peak,
      score: bumpScore(enhancementBaseScore(it), (result.toLevel - lv) * SCORE_PER_LEVEL),
      intro: withEnhanceNote(it.intro, result.toLevel, 'intro'),
      appearance: withEnhanceNote(it.appearance, result.toLevel, 'appearance'),
    });
  }
  const after = useItems.getState().items.find(x => x.id === it.id);
  if (result.destroyed ? !!after : !after || after.quantity !== 1 || after.enhanceLevel !== result.toLevel) {
    throw Error('装备强化未能生效。');
  }
}

export function quoteEnhancement(it: InventoryItem, settings: EnhanceSettings, pity: number, useProtect: boolean, useAmulet: boolean) {
  const { bosses, tables } = settings;
  const boss = bosses.find(b => b.id === settings.selectedBossId) ?? bosses[0];
  const lv = it.enhanceLevel ?? 0;
  if (!boss || lv >= MAX_ENHANCE) return null;
  const odds = enhancementOdds(lv, boss, { useProtect, useAmulet, pity }, tables);
  const baseCost = enhanceCost(lv, boss, it.gradeDesc, enhancementBaseScore(it), tables);
  const protect = protectCost(lv, tables), amulet = amuletCost(lv, tables);
  const cost = baseCost + (odds.useProtect ? protect : 0) + (odds.useAmulet ? amulet : 0);
  if (!Number.isSafeInteger(cost) || !Number.isFinite(odds.rate)) return null;
  return { ...odds, boss, baseCost, protect, amulet, cost };
}

type QuoteSnapshot = { settings: EnhanceSettings; session: EnhanceSession | null; pity: number };
let settling = false;
export function performEnhancement(it: InventoryItem, useProtect: boolean, useAmulet: boolean, expected?: QuoteSnapshot) {
  const { session, settings, pity, applyAttempt } = useEnhance.getState();
  const lv = it.enhanceLevel ?? 0;
  const live = captureBackground();
  const current = (s: QuoteSnapshot) => session === s.session && settings === s.settings && pity === s.pity;
  const quote = quoteEnhancement(it, settings, pity, useProtect, useAmulet);
  if (settling || !live() || !settings.enabled || !quote || !useItems.getState().items.includes(it) || !canSelectEquipment(it)
      || session?.itemId !== it.id || session.destroyed || session.curLevel !== lv || (expected && !current(expected))) {
    throw Error('强化状态已变化，请重新选择装备。');
  }
  const { cost, boss } = quote;
  const settle = () => {
    payManufacturing('乐园币', -cost, `装备强化·${it.name}（+${lv}→+${lv + 1}）`);
    const result = resolveEnhance(lv, boss, quote, settings.tables);
    applyEnhancementResult(it, result);
    if (!live() || !current(useEnhance.getState())) throw Error('强化会话已变化，请重试。');
    applyAttempt(result, cost, quote.useProtect, quote.useAmulet);
    const after = useEnhance.getState();
    if (after.session?.itemId !== it.id || after.session.curLevel !== result.toLevel || after.session === session
        || after.session.spent !== session.spent + cost || after.pity !== result.pityAfter) throw Error('强化记录未能生效。');
    // 场外通报：强化「实际结果」（成功/失败/降级/炸裂）→ 让正文按真实等级知晓，勿凭货币里的"尝试等级"误判
    try {
      const outTxt = OUTCOME_TEXT[result.outcome] ?? String(result.outcome);
      const refund = it.gems?.length ? `，已返还 ${it.gems.length} 颗镶嵌宝石` : '';
      const stateTxt = result.destroyed ? '装备已炸裂损毁' + refund : `现为 +${result.toLevel}`;
      recordPanelFact('装备强化', `「${it.name}」${outTxt}，${stateTxt}`);
      pushSceneNotice(`【场外·强化】玩家在强化所对「${it.name}」强化（+${lv}→尝试 +${lv + 1}）：${outTxt}，${stateTxt}。该装备当前强化状态以此为准，勿重复播报或另行结算。`);
    } catch { /* 通报失败不阻断 */ }
    return result;
  };
  settling = true;
  try { return runStateTransaction('装备强化', settle); }
  finally { settling = false; }
}
