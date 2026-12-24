import { useItems, type InventoryItem } from '../store/itemStore';
import { useEnhance } from '../store/enhanceStore';
import {
  MAX_ENHANCE, resolveEnhance, enhanceCost, protectCost, amuletCost, isRiskLevel,
  isEnhanceable, bumpScore, SCORE_PER_LEVEL, withEnhanceNote, type EnhanceOutcome,
} from './enhanceEngine';
import { recordPanelFact } from './panelHistory';
import { pushSceneNotice } from './allocNotice';
import { payManufacturing } from './manufacturingCommon';
import { captureBackground } from './backgroundTasks';
import { runStateTransaction } from './stateTransaction';

export const OUTCOME_TEXT: Record<EnhanceOutcome, string> = {
  success: '强化成功', crit: '★ 暴击！跳级', guaranteed: '保底·必成', fail: '强化失败', downgrade: '失败·降 1 级', reset: '强化归零！', destroy: '装备分解！',
};

export function performEnhancement(it: InventoryItem, useProtect: boolean, useAmulet: boolean) {
  const { session, settings, applyAttempt } = useEnhance.getState();
  const { bosses, tables } = settings;
  const boss = bosses.find(b => b.id === settings.selectedBossId) ?? bosses[0];
  const { items, removeItem, updateItem } = useItems.getState();
  const lv = it.enhanceLevel ?? 0;
  const live = captureBackground();
  if (!live() || !settings.enabled || !boss || !items.includes(it) || it.locked || it.archived || !isEnhanceable(it.category) ||
      lv >= MAX_ENHANCE || session?.itemId !== it.id || session.destroyed || session.curLevel !== lv) {
    throw Error('强化状态已变化，请重新选择装备。');
  }
  return runStateTransaction('装备强化', () => {
    const risk = isRiskLevel(lv, tables);
    const cost = enhanceCost(lv, boss, it.gradeDesc, it.score, tables) + (useProtect && risk ? protectCost(lv, tables) : 0) + (useAmulet ? amuletCost(lv, tables) : 0);
    payManufacturing('乐园币', -cost, `装备强化·${it.name}（+${lv}→+${lv + 1}）`);

    const result = resolveEnhance(lv, boss, { useProtect: useProtect && risk, useAmulet, pity: useEnhance.getState().pity }, tables);

    if (result.outcome === 'destroy') { removeItem(it.id); }
    else if (result.toLevel !== lv) {
      updateItem(it.id, {
        enhanceLevel: result.toLevel,
        maxEnhanceLevel: Math.max(it.maxEnhanceLevel ?? lv, result.toLevel),   // 高水位只升不降：降级保留峰值供词缀判定
        affixLevel: it.affixLevel ?? lv,   // 首次强化时把"已结算基线"钉在强化前等级（持久化）；之后不变，待结算只看峰值是否超过它，退出重开仍在
        score: bumpScore(it.score, (result.toLevel - lv) * SCORE_PER_LEVEL),
        intro: withEnhanceNote(it.intro, result.toLevel, 'intro'),
        appearance: withEnhanceNote(it.appearance, result.toLevel, 'appearance'),
      });   // 词缀/效果由 AI 收尾按高水位生成；攻防/评分/外观随当前等级（降级即降）
    }
    const after = useItems.getState().items.find(x => x.id === it.id);
    if (result.outcome === 'destroy' ? !!after : !after || (after.enhanceLevel ?? 0) !== result.toLevel) {
      throw Error('装备强化未能生效。');
    }
    applyAttempt(result, cost, useProtect && risk, useAmulet);
    // 场外通报：强化「实际结果」（成功/失败/降级/炸裂）→ 让正文按真实等级知晓，勿凭货币里的"尝试等级"误判
    try {
      const outTxt = OUTCOME_TEXT[result.outcome] ?? String(result.outcome);
      const stateTxt = result.outcome === 'destroy' ? '装备已炸裂损毁' : `现为 +${result.toLevel}`;
      recordPanelFact('装备强化', `「${it.name}」${outTxt}，${stateTxt}`);
      pushSceneNotice(`【场外·强化】玩家在强化所对「${it.name}」强化（+${lv}→尝试 +${lv + 1}）：${outTxt}，${stateTxt}。该装备当前强化状态以此为准，勿重复播报或另行结算。`);
    } catch { /* 通报失败不阻断 */ }
    return result;
  });
}
