import { generationScope } from './generationDiagnostics';
import { reviewProduct, trackProduct } from './manufacturingReview';
import { EQUIP_CODEX, ITEM_EXACT_REF_RULE, EQUIP_ASCEND_RULE, EQUIP_CRAFT_RULE, CRAFT_PROCESS_GEN_RULE } from '../promptRules';
import { runStateTransaction } from './stateTransaction';
import { apiChatFallback } from './apiChat';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { useItems, splitAffixEntries, gradeToNum, type InventoryItem } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { pushSceneNotice } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { nextGradeOf, ascendCost, targetScoreFor, planAscendPayment, type AscendPreview, type NameChoice } from './equipAscend';
import { itemCommit, itemSig } from './ledger/itemCore';
import { refreshEquipment } from './mvu/abilityNumbers';
import { checkForgeBonus, ascendedAffixes, ascendedBase, ascendedName, bindsTrueName, chosenName, forgeGuide, nameProposal, validateForge } from './forgeRules';
import { useEquipCraft } from '../store/equipCraftStore';
import { resolveCraft, canCraft, craftCost, craftPatch, planCraftPayment, isPreviewMode, craftStateOf, historyLine, pushHistory, canInfuse, OUTCOME_LABEL, type CraftPreview, type CraftProcessDef } from './equipCraft';
import { formatPark } from './itemPricing';
import { manufacturingChain, commitProduction, manufacturingError, payManufacturing, productObject, type Receipt } from './manufacturingCommon';
import { stripGemEffect } from './gemEngine';
import { canSelectEquipment } from './enhanceAttempt';
import { destroyEquipmentUnit, equipmentEffect, isEquipmentCurrent } from './equipmentSettlement';

type Pending<T> = { preview: T; current: () => boolean };
const expired = { ok: false, error: '装备、配方或进度已变化，请重新生成预览。' } as const;

// 校验当前对象和预览时的实物内容。读档复用编号、原位换宝石和临时加锁均不应沿用旧预览。
function watchEquipment(it: InventoryItem) {
  const stamp = JSON.stringify(it);
  return () => it.quantity === 1 && canSelectEquipment(it) && isEquipmentCurrent(it) && JSON.stringify(it) === stamp;
}

function checkReplyTarget(j: Record<string, unknown>, it: InventoryItem) {
  if ([j.itemId, j.id, j._编号, j.编号, j.装备编号].some(id => id != null && id !== it.id) ||
      (j.itemName != null && j.itemName !== it.name))
    throw Error('回复指向其他装备，请重新生成。');
}

export function createEquipmentCraft() {
  let ascend: Pending<AscendPreview> | undefined;
  let craft: Pending<CraftPreview> | undefined;
  let ascendSerial = 0, craftSerial = 0, processSerial = 0;

  /* ─── 强化所·品级进阶：AI 生成进阶后的形态（预览，不落库）───
     前端锁死：目标品级（沿 ITEM_GRADES 一次+1档·nextGradeOf）+ 评分（targetScoreFor 落新档区间）+ 费用（ascendCost）。
     AI 只写升华后的词缀/效果/攻防/外观/简介 + 一句正文通报（EQUIP_ASCEND_RULE）；确认才 confirmEquipAscend 扣费落库。 */
  async function runEquipAscendPhase(args: { itemId: string; tendency?: string }): Promise<{ ok: true; preview: AscendPreview } | { ok: false; error: string }> {
    const it = useItems.getState().items.find((x) => x.id === args.itemId);
    if (!it) return { ok: false, error: '物品不存在' };
    const serial = ++ascendSerial;
    ascend = undefined;
    const live = captureBackground();
    const selected = watchEquipment(it);
    const current = () => live() && ascendSerial === serial && selected();
    if (!current()) return expired;
    const step = nextGradeOf(it.gradeDesc);
    if (!step) return { ok: false, error: '该装备已是最高品级（创世），无法再进阶' };
    const chain = manufacturingChain('enhance');
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return { ok: false, error: '未配置接口。请在「变量管理 → 装备强化」选择共享接口，或配置正文接口。' };

    const card = [
      `装备编号(itemId): ${it.id}`,
      `名称: ${it.name}`,
      `分类: ${it.category}${it.subType ? ' / ' + it.subType : ''}`,
      `当前品级: ${it.gradeDesc || '—'}`,
      it.combatStat && `当前攻防(combatStat·+0基础值): ${it.combatStat}`,
      it.affix && `现有词缀(affix): ${it.affix}`,
      it.effect && `现有效果(effect): ${it.effect}`,
      it.appearance && `现有外观(appearance): ${it.appearance}`,
      it.intro && `现有简介(intro): ${it.intro}`,
      it.score && `现有评分(score): ${it.score}`,
      (it.enhanceLevel ?? 0) > 0 && `强化等级: +${it.enhanceLevel}（强化倍率由系统读时另算，你写的攻防是 +0 基础值）`,
      (it.ascendLv ?? 0) > 0 && `已进阶次数: ${it.ascendLv}`,
    ].filter(Boolean).join('\n');
    const user = [
      `# 待进阶的装备完整信息`,
      card,
      forgeGuide(it, step.toNum, true),
      ``,
      `【系统锁定】品级 ${step.from} → ${step.to}（仅此一档；你不得输出 gradeDesc/score，输出也不采信）。`,
      args.tendency ? `【玩家倾向提示（只导方向、不导档次）】「${args.tendency}」` : `【玩家倾向提示】（未填，按装备本源自然升华）`,
      ``,
      `请先在 <进阶推演> 里按六步推演（≥180字），再紧接着输出**单个 JSON object**（name/combatStat/attrBonus/affix/effect/appearance/intro/notice）。`,
    ].join('\n');

    const responseCheck = generationScope();
    let traceId: number | undefined;
    try {
      const system = getPrompt('EQUIP_ASCEND_RULE', EQUIP_ASCEND_RULE) + '\n' + ITEM_EXACT_REF_RULE + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX);
      const response = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ], { promptTask: 'equipAscend', requireContent: true, signal: live.signal, timeoutMs: 150000, label: '品级进阶' }));
      traceId = response.traceId;
      if (!current()) { reviewProduct(traceId, '进阶请求已失效，未采用结果。'); return expired; }
      const j = productObject(response.content, '进阶');
      checkReplyTarget(j, it);
      const names = nameProposal(it, j.name, step.toNum, args.tendency);
      const preview: AscendPreview = {
        itemId: it.id, from: step.from, to: step.to, toNum: step.toNum, cost: ascendCost(step.toNum, it.category),
        ...names,
        combatStat: ascendedBase(it, flattenAiText(j.combatStat).slice(0, 100), step.toNum, usePlayer.getState().profile.tier || '一阶'),
        attrBonus: stripGemEffect(flattenAiText(j.attrBonus)).slice(0, 120) || undefined,
        affix: ascendedAffixes(it, j.affix, step.toNum),
        effect: stripGemEffect(flattenAiText(j.effect)).slice(0, 400) || undefined,
        appearance: flattenAiText(j.appearance).slice(0, 300) || undefined,
        intro: flattenAiText(j.intro).slice(0, 200) || undefined,
        notice: flattenAiText(j.notice).slice(0, 200) || undefined,
      };
      if (!preview.effect && !preview.attrBonus && !flattenAiText(j.combatStat).trim() && !(preview.affix && preview.affix !== it.affix)) {
        reviewProduct(traceId, '未解析到可用属性，未生成进阶预览。');
        { responseCheck.fail('进阶结果没有有效属性，请重新生成。'); return { ok: false, error: '进阶结果没有有效属性，请重新生成。' }; }
      }
      checkForgeBonus(it, {affix:preview.affix, effect:[preview.effect,preview.attrBonus].filter(Boolean).join('；')},step.toNum);
      ascend = { preview: Object.freeze(preview), current };
      trackProduct(preview, traceId);
      reviewProduct(preview,
        `进阶预览按本地档位从${preview.from}升至${preview.to}，${names.locked ? '真名已锁定' : '器名由玩家确认'}。`,
        `预览${preview.affix ? '采用 ' + splitAffixEntries(preview.affix).length + ' 条词缀' : '沿用原词缀'}，原有镶嵌 ${it.gems?.length ?? 0} 颗。确认后才扣费。`);
      return { ok: true, preview };
    } catch (e) {
      reviewProduct(traceId, '本次回复未生成进阶预览，未扣费。');
      responseCheck.fail(e); return { ok: false, error: manufacturingError(e) }; }
  }

  /* 品级进阶：确认落库（扣乐园币 + updateItem 原地升级 + 场外通报正文）。updateItem 是浅合并、不重钳品级。 */
  // 保留旧面板的第三个参数。真名由确认的器名和目标品级决定，旧版传入 false 也不会漏锁。
  function confirmEquipAscend(preview: AscendPreview, choice?: NameChoice, _lockName?: boolean): Receipt {
    if (ascend?.preview !== preview || !ascend.current()) return expired;
    const items = useItems.getState();
    const it = items.items.find((x) => x.id === preview.itemId);
    if (!it) return { ok: false, error: '物品不存在（可能已被消耗）' };
    const name = chosenName(preview, choice);
    if (name !== it.name && items.items.some(x => x.id !== it.id && x.name === name)) return { ok: false, error: '背包里已有同名物品，请保留当前名称或另拟器名。' };
    const forgeName = ascendedName(it, name, preview.toNum);
    // 付款：优先乐园币，缺口按 1:150000 用魂币补（六阶起收入直接发魂币，只收乐园币会逼玩家每次先去背包手动兑换）
    const pay = planAscendPayment(preview.cost, { park: items.currency.乐园币, soul: items.currency.灵魂钱币 });
    if (!pay) return { ok: false, error: `资金不足：本次进阶需 ${formatPark(preview.cost)}` };
    const receipt = commitProduction('品级进阶', () => {
      const payReason = `品级进阶·${it.name}（${preview.from}→${preview.to}）`;
      if (pay.soulDelta) payManufacturing('灵魂钱币', pay.soulDelta, payReason);
      if (pay.parkDelta) payManufacturing('乐园币', pay.parkDelta, pay.soulDelta ? `${payReason}·魂币兑换结余` : payReason);
      const effect = [preview.effect, preview.attrBonus].filter(Boolean).join('；');   // 六维数值折进 effect（同合成惯例，供 effectiveAttrs 读取）
      const nextEffect = equipmentEffect(it, effect);
      items.updateItem(preview.itemId, refreshEquipment(it, {
        name, forgeName,
        gradeDesc: preview.to,
        score: String(targetScoreFor(preview.toNum)),   // 评分前端写死落新档区间，防后续 normalizeGrades/演化按低分钳回
        ascendLv: (it.ascendLv ?? 0) + 1,
        combatStat: preview.combatStat ?? it.combatStat,
        affix: preview.affix ?? it.affix,
        effect: nextEffect,
        appearance: preview.appearance ?? it.appearance,
        intro: preview.intro ?? it.intro,
        numeric: { ...(it.numeric ?? {}), grade: preview.toNum },   // 数值档同步（combatEngine 优先读 numeric.grade）
        notes: [it.notes, `【品级进阶】${preview.from}→${preview.to}`].filter(Boolean).join('\n'),
      }));
      const saved = useItems.getState().items.find(x => x.id === it.id);
      if (saved?.gradeDesc !== preview.to || saved.name !== name || saved.forgeName?.locked !== forgeName.locked ||
          saved.gems !== it.gems || saved.effect !== nextEffect || saved.quantity !== 1) throw Error('进阶未能生效。');
      itemCommit([
        { op:'consume',payload:{sig:itemSig(it.name,it.gradeDesc),delta:1} },
        { op:'create',payload:{sig:itemSig(saved.name,saved.gradeDesc),delta:1} },
      ], {source:'品级进阶'});
      try {
        pushSceneNotice(`【场外·进阶】玩家在乐园强化所将「${it.name}」${name !== it.name ? `进阶并更名为「${name}」` : '完成品级进阶'}：${preview.from} → ${preview.to}。${preview.notice || ''}正文据此知晓即可，勿重复发放。`);
      } catch { /* 通报失败不阻断 */ }
    });
    if (receipt.ok) ascend = undefined;
    reviewProduct(preview, receipt.ok ? `已扣费并写入原装备，复核品级为${preview.to}。` : '本次进阶未结算，装备和费用未变。');
    return receipt;
  }

  /* ═══ 强化所·🔨 工艺（systems/equipCraft.ts）═══════════════════════════════════
     与「⚒ 强化」的赌博式随机正交并存：强化赌等级、工艺改词条。
     前端摇定结果 + 拍板潜力/费用/品级/攻防（resolveCraft），AI 只补写那一条词缀文本（EQUIP_CRAFT_RULE）。
     · 确定性工艺（结果唯一）→ 出预览，玩家确认才扣费落库
     · 赌博工艺（多结果）→ 一次摇定即时落库，不给反悔窗口（腐化的风险感来自不可撤销）*/

  /** 工艺 / 自创工艺共用强化所的接口链（同品级进阶口径，不另开一路）。 */
  function getCraftChain(): { chain: ReturnType<typeof manufacturingChain>; error?: string } {
    const chain = manufacturingChain('enhance');
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      return { chain, error: '未配置接口。请在「变量管理 → 装备强化」选择共享接口，或配置正文接口。' };
    }
    return { chain };
  }

  /** 工艺落库：扣费 + 改装备 + 记履历 + 保留精髓图鉴 + 场外通报。预览确认与赌博工艺即时结算都走这里。 */
  function applyCraftPreview(pv: CraftPreview): Receipt {
    const process = useEquipCraft.getState().settings.processes.find(p => p.id === pv.processId);
    if (!process) return expired;
    const items = useItems.getState();
    const it = items.items.find((x) => x.id === pv.itemId);
    if (!it) return { ok: false, error: '装备不存在（可能已被消耗）' };
    const pay = planCraftPayment(pv.res.cost, { park: items.currency.乐园币, soul: items.currency.灵魂钱币 });
    if (!pay) return { ok: false, error: `资金不足：本次工艺需 ${formatPark(pv.res.cost)}` };
    return commitProduction('装备工艺', () => {
      const payReason = `装备工艺·${pv.processName}（${it.name}）`;
      if (pay.soulDelta) payManufacturing('灵魂钱币', pay.soulDelta, payReason);
      if (pay.parkDelta) payManufacturing('乐园币', pay.parkDelta, pay.soulDelta ? `${payReason}·魂币兑换结余` : payReason);

      const patch = craftPatch(it, pv.res, pv.aiAffix);
      if (pv.res.outcome === 'gradeUp' && pv.res.gradeToNum && bindsTrueName(pv.res.gradeToNum)) {
        patch.forgeName = ascendedName(it, it.name, pv.res.gradeToNum);
      }
      // 腐蚀无论抽到升档、无事或崩毁都封住后续工艺，普通工艺不受影响。
      patch.craft = {
        ...patch.craft,
        ...(process.base === 'corrupt' ? { corrupted: true } : {}),
        history: pushHistory(craftStateOf(it), historyLine(process, pv.res)),
      };
      checkForgeBonus(it,patch,pv.res.gradeToNum);
      items.updateItem(pv.itemId, refreshEquipment(it, patch));
      const saved = useItems.getState().items.find(x => x.id === it.id);
      if (!saved || saved.craft !== patch.craft || (patch.forgeName && !saved.forgeName?.locked) ||
          saved.gems !== it.gems || saved.quantity !== 1 || saved.gradeDesc !== (patch.gradeDesc ?? it.gradeDesc))
        throw Error('装备工艺未能生效。');
      if (patch.gradeDesc && patch.gradeDesc!==it.gradeDesc) itemCommit([
        { op:'consume',payload:{sig:itemSig(it.name,it.gradeDesc),delta:1} },
        { op:'create',payload:{sig:itemSig(it.name,patch.gradeDesc),delta:1} },
      ], {source:'装备工艺'});
      try {
        const what = OUTCOME_LABEL[pv.res.outcome];
        pushSceneNotice(`【场外·工艺】玩家在乐园强化所对「${it.name}」施加了工艺「${pv.processEmoji}${pv.processName}」，结果：${what}。${pv.notice || ''}正文据此知晓即可，勿重复发放。`);
      } catch { /* 通报失败不阻断 */ }
    });
  }

  /** 施加一道工艺：摇结果 →（需要时）AI 补词缀 → 确定性工艺出预览 / 赌博工艺即时落库。 */
  async function runEquipCraftPhase(args: { itemId: string; processId: string; essenceId?: string; tendency?: string }): Promise<{ ok: true; preview: CraftPreview } | { ok: false; error: string }> {
    const it = useItems.getState().items.find((x) => x.id === args.itemId);
    if (!it) return { ok: false, error: '物品不存在' };
    const live = captureBackground();
    const selected = watchEquipment(it);
    if (!live() || !selected()) return expired;
    const serial = ++craftSerial;
    craft = undefined;
    const C = useEquipCraft.getState();
    const proc = C.settings.processes.find((p) => p.id === args.processId);
    if (!proc) return { ok: false, error: '工艺不存在（可能已被删除）' };

    const feas = canCraft(it, proc);
    if (!feas.ok) return { ok: false, error: feas.reason ?? '这件装备无法施加本工艺' };

    // 精髓灌注：必须选一条图鉴精髓，且品级落差不得超过 ESSENCE_GRADE_GAP
    const essence = proc.base === 'essence' ? C.essences.find((e) => e.id === args.essenceId) : undefined;
    if (proc.base === 'essence') {
      if (!essence) return { ok: false, error: '请先在精髓图鉴里选一条要灌注的精髓' };
      if (!canInfuse(essence, it)) return { ok: false, error: `精髓「${essence.name}」出自 ${essence.fromGrade}，灌不进品级低太多的装备（最多相差 2 档）` };
    }

    const cost = craftCost(proc, it);
    const wallet = useItems.getState().currency;
    if (!planCraftPayment(cost, { park: wallet.乐园币, soul: wallet.灵魂钱币 })) {
      return { ok: false, error: `资金不足：本次工艺需 ${formatPark(cost)}` };
    }
    const stamp = JSON.stringify([proc, essence]);
    const current = () => {
      const store = useEquipCraft.getState();
      const matches = store.settings.processes.filter(p => p.id === proc.id);
      const sources = essence && store.essences.filter(e => e.id === essence.id);
      return live() && serial === craftSerial && selected() && matches.length === 1 && matches[0] === proc &&
        (!sources || (sources.length === 1 && sources[0] === essence)) && stamp === JSON.stringify([proc, essence]);
    };
    if (!current()) return expired;

    const res = resolveCraft(it, proc);
    const preview: CraftPreview = {
      itemId: it.id, itemName: it.name,
      processId: proc.id, processName: proc.name, processEmoji: proc.emoji,
      res, essenceId: essence?.id, instant: !isPreviewMode(proc),
    };

    if (res.needsAi) {
      const { chain, error } = getCraftChain();
      if (error) return { ok: false, error };
      const card = [
        `装备编号(itemId): ${it.id}`,
        `名称: ${it.name}`,
        `分类: ${it.category}${it.subType ? ' / ' + it.subType : ''}`,
        `品级: ${it.gradeDesc || '—'}`,
        it.combatStat && `攻防(combatStat·+0基础值): ${it.combatStat}`,
        it.affix && `现有全部词缀(affix): ${it.affix}`,
        it.intro && `简介(intro): ${it.intro}`,
        craftStateOf(it).history?.length && `工艺履历(勿与这些重复): ${craftStateOf(it).history!.join(' ／ ')}`,
      ].filter(Boolean).join('\n');
      const judged = res.outcome === 'addAffix'
        ? '【系统判定】附着**一条全新词缀**（不要动现有词缀）。'
        : res.outcome === 'upgradeAffix'
          ? `【系统判定】把下面这条现有词缀**升华一档**（延续其名与脉络，只调威力/形态）：\n${res.affixTarget}`
          : `【系统判定】把下面这条现有词缀**重铸**成同等强度的另一形态（名可微调、气质延续）：\n${res.affixTarget}`;
      const user = [
        `# 待施加工艺的装备`,
        card,
        ``,
        `# 本次工艺`,
        `名称：${proc.emoji}${proc.name}｜${proc.desc}`,
        proc.flavor && `风味：${proc.flavor}`,
        proc.affixHint && `词缀方向：${proc.affixHint}`,
        essence && `【精髓灌注】本次要复现的精髓（出自「${essence.fromItem}」·${essence.fromGrade}）：\n${essence.text}\n——按其原义复现这条词缀，措辞贴合新宿主。`,
        ``,
        judged,
        forgeGuide(it, res.gradeToNum),
        args.tendency ? `【玩家倾向提示（只导方向、不导强度）】「${args.tendency}」` : '',
        ``,
        `请先在 <工艺推演> 里推演（≥120字），再紧接着输出**单个 JSON object**（affix / notice）。`,
      ].filter(Boolean).join('\n');

      const responseCheck = generationScope();
      try {
        const system = getPrompt('EQUIP_CRAFT_RULE', EQUIP_CRAFT_RULE) + '\n' + ITEM_EXACT_REF_RULE + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX);
        const { content, traceId } = responseCheck.watch(await apiChatFallback(chain, [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ], { promptTask: 'equipCraft', requireContent: true, signal: live.signal, timeoutMs: 150000, label: '装备工艺' }));
        trackProduct(preview, traceId);
        if (!current()) { reviewProduct(preview, '工艺请求已失效，未采用结果。'); return expired; }
        const j = productObject(content, '工艺');
        checkReplyTarget(j, it);
        const affix = flattenAiText(j?.affix).slice(0, 300).trim();
        if (!affix) {
          reviewProduct(preview, '工艺缺少有效词缀，本次未扣费。');
          responseCheck.fail('AI 未返回有效词缀（可查看生成记录），可重试；本次未扣费');
          return { ok: false, error: 'AI 未返回有效词缀（可查看生成记录），可重试；本次未扣费' };
        }
        if (splitAffixEntries(affix).length !== 1) throw Error('每次工艺只允许一条词缀。');
        validateForge(it, affix, res.gradeToNum);
        preview.aiAffix = affix;
        preview.notice = flattenAiText(j?.notice).slice(0, 200) || undefined;
        reviewProduct(preview, `工艺结果由本地判定为${OUTCOME_LABEL[res.outcome]}，${res.affixIndex == null ? '已提取新词缀' : '对应原有第 ' + (res.affixIndex + 1) + ' 条词缀'}。本次${preview.instant ? '即时结算' : '确认预览后扣费'}。`);
      } catch (e) {
        reviewProduct(preview, '未能提取工艺词缀，本次未扣费。');
        responseCheck.fail(e); return { ok: false, error: manufacturingError(e) }; }
    }

    if (!current()) return expired;
    Object.freeze(preview.res);
    Object.freeze(preview);
    // 赌博工艺：一次摇定、当场落库，不给"看到结果再决定"的反悔窗口
    if (preview.instant) {
      const r = applyCraftPreview(preview);
      reviewProduct(preview, r.ok ? '工艺已当场写入，费用已结算。' : '即时结算未完成，装备和费用未变。');
      if (!r.ok) return { ok: false, error: r.error ?? '结算失败' };
    } else craft = { preview, current };
    return { ok: true, preview };
  }

  /** 确定性工艺：玩家确认 → 落库。（赌博工艺已在 runEquipCraftPhase 里即时结算，不走这里）*/
  function confirmEquipCraft(pv: CraftPreview): Receipt {
    if (craft?.preview !== pv || !craft.current()) return expired;
    const receipt = applyCraftPreview(pv);
    if (receipt.ok) craft = undefined;
    reviewProduct(pv, receipt.ok ? '已确认工艺，装备已更新，费用已结算。' : '本次确认未完成，装备和费用未变。');
    return receipt;
  }

  /** 精髓提取（纯前端·无 AI）：拆解一件装备，把它的一条词缀永久录入精髓图鉴。装备本体销毁。 */
  function extractEssence(itemId: string, affixIndex: number, expected?: InventoryItem): { ok: boolean; error?: string; name?: string } {
    const items = useItems.getState();
    const it = items.items.find((x) => x.id === itemId);
    if (!it) return { ok: false, error: '物品不存在' };
    const live = captureBackground();
    if (it.locked) return { ok: false, error: '该装备已锁定，请先在背包解锁再拆解' };
    if (!live() || (expected && it !== expected) || !isEquipmentCurrent(it) || !canSelectEquipment(it) || it.quantity !== 1) {
      return { ok: false, error: '请选择一件可拆解的独立装备。' };
    }
    if (it.equipped) return { ok: false, error: '请先脱下这件装备再拆解' };
    const list = splitAffixEntries(it.affix);
    const text = list[affixIndex];
    if (!Number.isSafeInteger(affixIndex) || !text) return { ok: false, error: '这件装备没有可提取的词缀' };
    if (useEquipCraft.getState().essences.some(e => e.text === text.trim())) {
      return { ok: false, error: '此精髓已在图鉴中，无须再拆解。' };
    }

    let name = '';
    const receipt = commitProduction('精髓提取', () => {
      const entry = useEquipCraft.getState().addEssence({
        text, fromItem: it.name, fromGrade: it.gradeDesc || '—', gradeNum: gradeToNum(it.gradeDesc) || 1,
      });
      if (!entry || !useEquipCraft.getState().essences.includes(entry)) throw Error('精髓录入失败');
      name = entry.name;
      destroyEquipmentUnit(it, '精髓提取返还');
      try {
        pushSceneNotice(`【场外·工艺】玩家在乐园强化所拆解了「${it.name}」〔${it.id}〕，将其词缀【${entry.name}】录入精髓图鉴（装备本体已消耗${it.gems?.length ? '，已返还宝石' + it.gems.length + '颗' : ''}）。正文据此知晓即可，勿重复发放。`);
      } catch { /* 通报失败不阻断 */ }
    });
    return receipt.ok ? { ok: true, name } : receipt;
  }

  /** 自创工艺：玩家写构想 → AI 填受限参数空间 → sanitizeProcess 夹取后入库（upsertProcess 内部已夹）。 */
  async function runCraftProcessGenPhase(prompt: string): Promise<{ ok: true; def: CraftProcessDef } | { ok: false; error: string }> {
    const idea = String(prompt || '').trim();
    if (!idea) return { ok: false, error: '请先写下你想要的工艺构想' };
    const { chain, error } = getCraftChain();
    if (error) return { ok: false, error };
    const live = captureBackground();
    if (!live()) return expired;
    const serial = ++processSerial;
    const responseCheck = generationScope();
    let traceId: number | undefined;
    try {
      const response = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: getPrompt('CRAFT_PROCESS_GEN_RULE', CRAFT_PROCESS_GEN_RULE) },
        { role: 'user', content: `# 契约者的工艺构想\n「${idea.slice(0, 600)}」\n\n请据此输出**一个 JSON object**（工艺定义），无其它文字。` },
      ], { promptTask: 'equipProcess', requireContent: true, signal: live.signal, timeoutMs: 120000, label: '自创工艺' }));
      traceId = response.traceId;
      if (!live() || serial !== processSerial) { reviewProduct(traceId, '工艺设计已过期，未保存。'); return expired; }
      const j = productObject(response.content, '自创工艺');
      if (typeof j.name !== 'string' || !j.name.trim()) {
        reviewProduct(traceId, '工艺名称无效，未新增配方。');
        responseCheck.fail('工艺缺少名称，请重新生成。');
        return { ok: false, error: '工艺缺少名称，请重新生成。' };
      }
      const author = usePlayer.getState().profile?.name || '契约者';   // 上传工坊时 uploadPacked 会用工坊昵称覆盖署名
      const def = runStateTransaction('自创工艺', () =>
        useEquipCraft.getState().upsertProcess({ ...j, id: undefined, builtin: false }, { author }));
      reviewProduct(traceId, `自创工艺已用独立编号保存，包含 ${def.outcomes.length} 种结果，采用${isPreviewMode(def) ? '预览确认' : '即时结算'}模式。此次仅新增工艺，未加工装备。`);
      return { ok: true, def };
    } catch (e) {
      reviewProduct(traceId, '本次设计未能保存为自创工艺。');
      responseCheck.fail(e); return { ok: false, error: manufacturingError(e) }; }
  }

  return { runEquipAscendPhase, confirmEquipAscend, runEquipCraftPhase, confirmEquipCraft, extractEssence, runCraftProcessGenPhase };
}
