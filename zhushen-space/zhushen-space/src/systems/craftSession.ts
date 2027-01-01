import { reviewProduct, trackProduct, validateProduct } from './manufacturingReview';
import { checkSmithCraft, smithPreview, settleSmithCraft, registerSmithCraft } from './smithCraft';
import { SKILL_TALENT_GUIDE, CRAFT_RULE, EQUIP_SET_RULE } from '../promptRules';
import { apiChatFallback } from './apiChat';
import { keysOf } from './apiUrl';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { realmFromLevel, normalizeTier, lvFromRealm } from './derivedStats';
import { nominalTierNum, tierWindow, BIO_TIER_NAMES } from './bioStrength';
import { generateNpcAttrs } from './npcAttrGen';
import { ITEM_GRADES, clampAffixEntries, splitAffixEntries, useItems, maxAffixEntriesFor, equipmentGradeNumber, isResourcePseudoItem, type InventoryItem } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { pushSceneNotice, pushFacilityGranted } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { useCraft, ensureCraftWbDefaults, type CraftProduct, type CraftPetSkill, type CraftPetTalent } from '../store/craftStore';
import { craftMode, craftOutputSlots, isCraftEquipment, type CraftQuality } from './craftEngine';
import { tiersForPieces, parsePendingSuit } from './equipSets';
import { useEquipSets } from '../store/equipSetStore';
import { targetScoreFor } from './equipAscend';
import { ascendedName, bindsTrueName } from './forgeRules';
import { itemCommit, itemSig } from './ledger/itemCore';
import { buildCraftWbInjection } from './craftWorldBook';
import { generatedCombatStat } from './combatEquipment';
import { jewelRoughReward, protectJewelMaterial } from './jewelReward';
import { generateGem } from './gemEngine';
import { equipmentEffect, returnEquipmentGems } from './equipmentSettlement';
import { materialFingerprint } from './materialStock';
import { manufacturingChain, addProduct, commitProduction, consumeMaterials, isCategory, manufacturingError, parseProductSlots, productScore, payManufacturing, productReply, productSlots, validateMaterials, type Receipt } from './manufacturingCommon';
import type { CraftSession } from '../store/craftStore';
import { learnedEffectKey, learnedIssue, ownedRecipe, productOf } from './craftLearned';
import { craftMaterials } from './craftRecipes';
import { subProfMastery } from '../store/subProfTreeStore';
import { recordPanelFact } from './panelHistory';
import type { GemSlotKind } from '../store/itemStore';
import { alchemyEnergy, alchemyPreview, registerAlchemy, settleAlchemy, validateAlchemy } from './alchemyCraft';

/* 炼晶：把玩家倾向解析成 gemEngine 的 want（指定宝石属性/镶嵌部位；无匹配则返回 undefined 走随机）。
   attr 必须是 gemEngine 里存在的属性名（对不上就 graceful fallback 到 slot / 随机）。 */
function craftGemWant(tendency: string): { attr?: string; slot?: GemSlotKind } | undefined {
  const t = tendency || '';
  let slot: GemSlotKind | undefined;
  if (/武器|兵器|刀|剑|枪|弓|杖/.test(t)) slot = '武器';
  else if (/防具|护甲|盔甲|铠|盾/.test(t)) slot = '防具';
  else if (/饰品|首饰|戒指|项链|护符|吊坠/.test(t)) slot = '饰品';
  const ATTR: [RegExp, string][] = [
    [/暴击伤害|爆伤/, '暴击伤害'], [/暴击|会心/, '暴击率'], [/力量/, '力量'], [/敏捷|速度|迅/, '敏捷'],
    [/体质|坚韧/, '体质'], [/智力|法术/, '智力'], [/魅力/, '魅力'], [/幸运/, '幸运'], [/吸血|嗜血/, '生命吸取'], [/生命|血/, '生命'], [/法力/, '法力'],
    [/火|焰|炎/, '烈焰附魔'], [/冰|霜|寒/, '霜寒附魔'], [/雷|电/, '惊雷附魔'],
    [/穿透|破甲/, '护甲穿透'], [/真伤|真实伤害/, '真实伤害'], [/移速|移动/, '移动速度'], [/招财|财|钱/, '招财'],
    [/寻宝|稀有|掉落/, '魔法寻宝'], [/采矿|采掘|挖矿/, '采掘'],
  ];
  let attr: string | undefined;
  for (const [re, a] of ATTR) if (re.test(t)) { attr = a; break; }
  return slot || attr ? { attr, slot } : undefined;
}

/* ─── 御兽产物 → 宠物规格（前端拍板，AI 只填风味）──────────────────────────────
   阶位/等级 = 主角当前阶位（宠物不越主人）；产出品级只决定它在**本阶窗口内**的生物强度档
   （白色=同阶杂鱼 … 创世=同阶顶尖）——即"阶位=层级、bioT=该阶内强弱"的既有分工。
   提示词(runCraftPhase)与建档(confirmCraft)共用本函数 → 预览里说的和收服到的是同一只。 */
function petSpecOf(q: CraftQuality | null | undefined): { realm: string; level: number; bioT: number; label: string } {
  const pf = usePlayer.getState().profile;
  const level = Math.max(1, pf.level || lvFromRealm(pf.tier));
  const realm = normalizeTier(pf.tier) || realmFromLevel(level);
  const [winLo, winHi] = tierWindow(nominalTierNum(realm, level));
  const grade = Math.max(1, Math.min(ITEM_GRADES.length, q?.ceilingGrade ?? 1));
  const pos = (grade - 1) / (ITEM_GRADES.length - 1);            // 白色=0 … 创世=1
  const bioT = Math.round(winLo + (winHi - winLo) * pos);        // 品级 → 本阶窗口内的档位
  return { realm, level, bioT, label: `T${bioT}·${BIO_TIER_NAMES[bioT]}` };
}

/* 御兽产物里 AI 给的 skills[]/talents[] → 规整条目（容错：非数组→[]、字符串条目→当技能名、无名条目丢弃） */
function parsePetSkills(raw: unknown): CraftPetSkill[] {
  return (Array.isArray(raw) ? raw : []).map((x) => (typeof x === 'string' ? { name: x } : x))
    .filter((x) => x && typeof x === 'object' && flattenAiText(x.name).trim())
    .slice(0, 8)
    .map((x) => ({
      name: flattenAiText(x.name).slice(0, 40),
      level: flattenAiText(x.level).slice(0, 24) || undefined,
      skillType: flattenAiText(x.skillType).slice(0, 12) || undefined,
      rarity: flattenAiText(x.rarity).slice(0, 12) || undefined,
      effect: flattenAiText(x.effect).slice(0, 400) || undefined,
      desc: flattenAiText(x.desc).slice(0, 200) || undefined,
      attrBonus: flattenAiText(x.attrBonus).slice(0, 120) || undefined,
      cost: flattenAiText(x.cost).slice(0, 40) || undefined,
      target: flattenAiText(x.target).slice(0, 24) || undefined,
    }));
}
function parsePetTalents(raw: unknown): CraftPetTalent[] {
  return (Array.isArray(raw) ? raw : []).map((x) => (typeof x === 'string' ? { name: x } : x))
    .filter((x) => x && typeof x === 'object' && flattenAiText(x.name).trim())
    .slice(0, 8)
    .map((x) => ({
      name: flattenAiText(x.name).slice(0, 40),
      rarity: flattenAiText(x.rarity).slice(0, 12) || undefined,
      effect: flattenAiText(x.effect).slice(0, 400) || undefined,
      desc: flattenAiText(x.desc).slice(0, 200) || undefined,
      attrBonus: flattenAiText(x.attrBonus).slice(0, 120) || undefined,
      category: flattenAiText(x.category).slice(0, 20) || undefined,
    }));
}

function openWorkshop(regen: boolean) {
  const C = useCraft.getState();
  if (C.session.phase === 'generating') throw Error('本次合成还在生成中。');
  checkLearned(C.session);
  for (const input of C.session.inputs) {
    const it = useItems.getState().items.find(x => x.id === input.itemId);
    if (it?.seal || it?.sealHold) throw Error('封具与在押物请在封印工坊处理。');
    if (it?.mechanic || it?.mechPart || it?.mechMount) throw Error('机械与配件请在机械工坊处理，外接装备须先卸挂。');
  }
  const quote = validateAlchemy(C.session);
  const stock = validateMaterials(craftMaterials(C.session.inputs), false);
  if ([...stock.keys()].some(protectJewelMaterial))throw Error('宝石工艺品请在宝石工坊处理，装备请先取下工艺石和托座。');
  if ([...stock.keys()].some(it => it.enchant?.rune || it.enchant?.foil || it.enchant?.seal || it.enchant?.packet)) throw Error('请先在附魔工坊卸箔、退纹。成品印箔请在附魔工坊使用。');
  if (C.session.modeId === 'inscribe' && [...stock.keys()].some(it =>
    ['武器', '防具', '饰品'].includes(it.category) && it.quantity !== 1)) {
    throw Error('附魔本体必须是单件装备，请先整理背包。');
  }
  if (regen) {
    if (!C.session.quality || !['preview', 'error'].includes(C.session.phase)) throw Error('请重新开炉。');
  } else {
    if (C.session.phase !== 'idle') throw Error('请先确认或撤销当前产物。');
    if (C.config.enabledModes[C.session.modeId] === false) throw Error('该合成门类已关闭，请选择其他门类。');
  }
  // 先确认本炉的可用路由，避免扣费或清掉仍能确认的预览。炼晶完全在本地完成。
  const local = C.session.modeId === 'crystal' || !!quote || !!checkSmithCraft(C.session);
  const chain = local ? [] : manufacturingChain('craft').filter(api => api.baseUrl?.trim() && keysOf(api).length);
  if (!local && !chain.length) throw Error('合成 AI 接口未配置，请在「变量管理 → 合成工坊」选择共享接口，或配置正文接口。');
  if (regen) {
    C.resetResult();
    return chain;
  }
  const start = C.startCraft(quote);
  if (!start.ok) throw Error(start.why || '无法合成。');
  const fee = useCraft.getState().session.cost;
  if (fee > 0) payManufacturing('乐园币', -fee, '合成工坊·开炉手工费');
  return chain;
}

async function generateProducts(sess: CraftSession, signal: AbortSignal, chain: ReturnType<typeof manufacturingChain>): Promise<{ products: CraftProduct[]; suit?: CraftSession['pendingSet'] }> {
  const mode = craftMode(sess.modeId);
  if (!sess.quality) throw Error('本次合成未掷定品质。');
  if (sess.alchemyQuote) return { products: [alchemyPreview(sess)] };
  const smith = smithPreview(sess);
  if (smith) return { products: [smith] };
  // 炼晶在本地生成可镶嵌宝石，倾向可指定属性或部位。
  if (mode.id === 'crystal') {
    const gem = jewelRoughReward(generateGem(sess.quality.ceilingName, Math.random, craftGemWant(sess.tendency)).item,'roughCraft');   // 倾向可指定属性/部位
    return { products: [{
      name: gem.name, category: gem.category, ...(gem.jewel?{jewelRough:gem.jewel}:{}), gradeDesc: gem.gradeDesc, subType: gem.subType,
      gemSlot: gem.gemSlot, gemAttr: gem.gemAttr, effect: gem.effect, score: gem.score,
      intro: gem.intro, appearance: gem.appearance,
    }] };
  }
  ensureCraftWbDefaults();
  const C = useCraft.getState();
  const q = sess.quality;
  const foundation = mode.id === 'inscribe' ? sess.inputs.find(isCraftEquipment) : undefined;
  const body = foundation && useItems.getState().items.find(it => it.id === foundation.itemId);
  const slots = craftOutputSlots(mode, q, sess.suitPieces);
  const inputsText = sess.inputs.map((x, i) => `${i + 1}. ${x.name} ×${x.qty}｜品级 ${x.gradeDesc || '—'}｜类别 ${x.category || '—'}${x.subType ? '/' + x.subType : ''}`).join('\n');
  const slotsText = slots.map((s, i) => `槽${i + 1}：category=${s.category || `（由你判定：${mode.outHint}）`}｜gradeDesc上限=${s.gradeDesc}（不得越级）｜${s.note}`).join('\n');
  const wbCtx = [mode.wbSeed, sess.inputs.map((x) => `${x.name} ${x.category || ''}`).join(' '), sess.tendency, sess.learned?.recipe.name].join(' ');
  const wbInj = buildCraftWbInjection(C.worldBooks, wbCtx);

  // 套装锻造：一次生成 套装定义 + N 件部件。品级(全套同档)/件数/效果档位表全部前端锁死（EQUIP_SET_RULE），
  // AI 只写主题/部件风味/每档效果文案；解析为单个 object（set+pieces），非产物数组。
  if (mode.id === 'suit') {
    const n = slots.length;   // craftOutputSlots 已按 suitPieces 钳到 2~6
    const needs = tiersForPieces(n);
    const suitSlotsText = slots.map((s, i) => `槽${i + 1}：category=武器/防具/饰品之一（由你搭配·subType 互不重复）｜gradeDesc=${s.gradeDesc}（系统锁定·全套同档）｜${s.note}`).join('\n');
    const system = getPrompt('EQUIP_SET_RULE', EQUIP_SET_RULE) + (wbInj ? '\n\n' + wbInj : '');
    const user = [
      `【套装件数 N（系统锁定）】${n} 件`,
      `【效果解锁档位表（系统锁定·tiers 的 need 逐档照抄、不得增删改）】${needs.map((x) => `${x}件`).join(' / ')}（共 ${needs.length} 档）`,
      `【投入材料】\n${inputsText}`,
      `【玩家倾向提示】${sess.tendency || '（未填，由你按材料判定主题方向）'}`,
      `【合成品质档（系统已掷定，全套品级据此锁定）】${q.label}——${q.note}`,
      `【产出槽】\n${suitSlotsText}`,
      `【词缀预算】全套合计最多 ${q.affixBudget} 条词缀，每件至多 2 条。${q.affixBudget === 0 ? '本次不写词缀。' : ''}`,
      ``,
      `请先在 <套装推演> 里按六步推演（≥200字），再紧接着输出**单个 JSON object**（set + pieces；pieces 长度=${n}、slot 从 1 起一一对应；tiers 恰好 ${needs.length} 档、need 照抄档位表）。`,
    ].join('\n');
    const response = await apiChatFallback(chain, [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], { promptTask: 'craftSuit', requireContent: true, timeoutMs: 150000, signal });
    return validateProduct(response, `套装需 ${n} 个部件。回复未通过校验，本次未消耗素材。`, content => {
      const parsed = parsePendingSuit(productReply(content, '套装'));
      if (!parsed) throw Error('未返回有效套装，请重新生成。');
      const pieces = productSlots(parsed.pieces, slots.length);
      // 所有部件共享本炉预算。先各留一条，再按槽位顺序分配第二条。
      const affixes = pieces.map(piece => splitAffixEntries(splitAffixEntries(piece.affix).join('\n')).slice(0, 2));
      const keep = pieces.map(() => 0);
      let remaining = q.affixBudget;
      for (let pass = 0; pass < 2 && remaining > 0; pass++) {
        for (let i = 0; i < pieces.length && remaining > 0; i++) {
          if (affixes[i][pass]) { keep[i]++; remaining--; }
        }
      }
      const EQUIP = ['武器', '防具', '饰品'];
      const lockedScore = String(targetScoreFor(q.ceilingGrade));   // 评分前端写死在锁定档区间（防 addItem 的 normalizeGradeLabel 按 AI 低分把品级钳降）
      const products: CraftProduct[] = slots.map((slot, i) => {
        const j = pieces[i];
        let cat = flattenAiText(j.category).trim();
        if (!EQUIP.includes(cat)) cat = i === 0 ? '武器' : i % 2 ? '防具' : '饰品';   // 非法类别按序回退成合法搭配
        return {
          name: flattenAiText(j.name).slice(0, 40) || `${parsed.set.name}·部件${i + 1}`,
          category: cat,
          gradeDesc: slot.gradeDesc,   // 品级锁死（全套同档）
          subType: flattenAiText(j.subType).slice(0, 30) || undefined,
          combatStat: flattenAiText(j.combatStat).slice(0, 50) || undefined,
          attrBonus: flattenAiText(j.attrBonus).slice(0, 120) || undefined,
          score: lockedScore,
          affix: affixes[i].slice(0, keep[i]).join('\n').slice(0, 200) || undefined,
          effect: flattenAiText(j.effect).slice(0, 400) || undefined,
          intro: flattenAiText(j.intro).slice(0, 200) || undefined,
          appearance: flattenAiText(j.appearance).slice(0, 300) || undefined,
          killCount: cat === '武器' ? '0' : undefined,
        };
      });
      // 套装定义：tiers 的 need 以前端档位表逐档覆盖（AI 值不采信）；缺档用末档文案兜底
      const tiers = needs.map((need, ti) => ({
        need,
        bonus: String(parsed.set.tiers[ti]?.bonus ?? parsed.set.tiers[parsed.set.tiers.length - 1]?.bonus ?? '').slice(0, 160) || `集齐 ${need} 件生效`,
      }));
      trackProduct(products, response.traceId);
      return { products, suit: { name: parsed.set.name, emoji: parsed.set.emoji, theme: parsed.set.theme, desc: parsed.set.desc, gradeDesc: q.ceilingName, pieces: n, tiers } };
    });
  }

  // 御兽：产物是活物不是道具 —— 六维走前端机械生成(铁律：AI 不凭空定数值)，AI 只按前端拍板的规格补技能/天赋
  const isTameGen = mode.id === 'tame';
  const learned = sess.learned?.recipe;
  const spec = isTameGen ? petSpecOf(q) : null;
  const system = getPrompt('CRAFT_RULE', CRAFT_RULE)
    + (isTameGen ? '\n\n' + SKILL_TALENT_GUIDE : '')   // 生成技能/天赋的功能一律注技能天赋世界书 + 合理性 COT
    + (wbInj ? '\n\n' + wbInj : '');
  const user = [
    `【合成门类】${mode.icon} ${mode.name}——${mode.blurb}`,
    `【本门类工艺要点】${mode.cotFocus}`,
    `【单件预算】常规基础档为${q.baseGrade}，系统已按投料总值及件数折算，最终品级必须严格使用产出槽的品级，不自行推高或降低。`,
    ...(body ? [`【铭刻本体】${body.name}，保留原类型${body.category}/${body.subType || ''}，原词缀${body.affix || '无'}。仅写新增的词缀，不重复既有词缀。`] : []),
    `【投入材料】\n${inputsText}`,
    `【玩家倾向提示】${sess.tendency || '（未填，由你按材料判定方向）'}`,
    `【合成品质档（系统已掷定，据此定档、不得突破）】${q.label}——${q.note}`,
    `【产出槽】\n${slotsText}`,
    ...(learned && q.tier !== 'fail' ? [
      '【已学配方】' + sess.learned!.profession + ' · ' + learned.name + '，熟练度 ' + (learned.progress ?? 0) + '/100。',
      '【指定成品】name 必须逐字写 ' + JSON.stringify(productOf(learned)) + '。严格按以下用途和本炉品级生成，不能另造同类物品或添加无关能力。',
      '【用途】' + (learned.output || learned.desc || learned.name),
      ...(learned.specialty === 'potency' ? ['已选增效专精，突出原用途的增益体验，保留原有品级与数值上限。'] : []),
    ] : []),
    ...(spec ? [
      `【特别说明·本次产物是一只宠物生灵，不是道具】把 JSON 各字段当一只可随行的活物来填：name=宠物名、subType=种族、intro=性情性格、appearance=外观、effect=核心能力/血脉概述（散文）、affix=可选的额外特性、combatStat=战力概述、gradeDesc=这只宠物的品阶。`,
      `【这只宠物的规格（前端已按主角阶位×产出品级拍板，据此定强弱，不得突破）】`,
      `· 阶位/等级：${spec.realm}·Lv.${spec.level}（与主人同阶——宠物不越主人）`,
      `· 生物强度档：${spec.label}（由产出品级「${q.ceilingName}」决定它在本阶内的档次；照技能天赋世界书第四节按本档给"该配多少技能/天赋、多强"）`,
      `· **六维（力/敏/体/智/魅/幸）由前端按上述规格机械生成，你一个数都不要写**：attrBonus 留空。技能/天赋自带的加成另算，可以写。`,
      `【必须额外输出·同一个 JSON object 内的两个数组（技能/天赋是这只宠物的立身之本，绝不可省略或留空）】`,
      `· "skills": [{ "name", "level", "skillType"(主动/被动/奥义/领域/状态/光环), "rarity"(普通/精良/稀有/史诗/传说/奥义/极境), "effect", "desc", "attrBonus"(可空), "cost"(可空), "target"(可空) }]`,
      `· "talents": [{ "name", "rarity"(D/C/B/A/S/SS/SSS), "effect", "desc", "attrBonus"(可空), "category"(可空) }]`,
      `· 两者都必须**由投入的精魂/材料与它的种族合理推导**（精魂来自什么血脉、媒介是什么属性 → 长出什么能力），不得给与上述规格不符的逆天技能。`,
    ] : []),
    `【词缀预算】每件装备类产物最多 ${q.affixBudget} 条词缀${q.affixBudget === 0 ? '（本次为失败/消耗品，可不写词缀）' : ''}`,
    ``,
    `请先在 <合成推演> 里按六步推演（≥200字），再紧接着输出长度为 ${slots.length} 的 JSON 数组（slot 从 1 起一一对应）。`,
  ].join('\n');
  const response = await apiChatFallback(chain, [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ], { promptTask: isTameGen ? 'craftPet' : 'craftProduct', requireContent: true, timeoutMs: 120000, signal });
  return validateProduct(response, `${mode.name}需 ${slots.length} 个产出槽。回复未通过校验，本次未消耗素材。`, content => {
    const arr = parseProductSlots(content, '合成', slots.length);
    const EQUIP = ['武器', '防具', '饰品'];
    const products: CraftProduct[] = slots.map((slot, n) => {
      const j = arr[n];
      if (learned && q.tier !== 'fail' && flattenAiText(j.name).trim() !== productOf(learned))
        throw Error('生成的成品与配方「' + productOf(learned) + '」不符，请免费重新生成。');
      // 锁类别：槽指定则强制；槽为空(锻造/融合)则取 AI 的合法类别、否则回退特殊物品
      let cat = slot.category || flattenAiText(j.category).trim();
      if (body) cat = body.category;
      else if (learned && mode.id === 'forge' && q.tier !== 'fail' && /^(铁甲胸铠|玄铁重铠|不灭战甲)$/.test(learned.name)) cat = '防具';
      else if (learned && mode.id === 'forge' && q.tier !== 'fail' && /^(精铁长剑|寒锋利刃|屠龙巨刃)$/.test(learned.name)) cat = '武器';
      else if (mode.id === 'forge' && !EQUIP.includes(cat)) cat = '武器';
      else if (mode.id === 'fuse' && !EQUIP.includes(cat)) cat = '特殊物品';
      else if (!isCategory(cat)) cat = slot.category || '特殊物品';
      const isEquip = EQUIP.includes(cat);
      // 御兽产物类别是「特殊物品」，但它是活物：combatStat/affix 得跟装备一样留着（提示词点名要它们填），
      // 否则生成完就被丢掉；而 attrBonus 反过来要丢——六维归前端机械生成，AI 写的六维一律不认。
      const keepFlavor = isEquip || isTameGen;
      return {
        name: learned && q.tier !== 'fail' ? productOf(learned) : flattenAiText(j.name).slice(0, 40) || `${mode.name}产物`,
        category: cat,
        gradeDesc: slot.gradeDesc,   // 品级锁死（前端已按成功度定档，不得越级）
        subType: flattenAiText(j.subType).slice(0, 30) || undefined,
        combatStat: keepFlavor ? (flattenAiText(j.combatStat).slice(0, 50) || undefined) : undefined,
        attrBonus: isTameGen ? undefined : (flattenAiText(j.attrBonus).slice(0, 120) || undefined),
        score: productScore(flattenAiText(j.score), slot.gradeDesc),
        affix: keepFlavor ? clampAffixEntries(flattenAiText(j.affix).slice(0, 200), q.affixBudget) : undefined,   // 条数≤词缀预算（AI 超写的直接夹掉）
        effect: flattenAiText(j.effect).slice(0, 400) || undefined,
        intro: flattenAiText(j.intro).slice(0, 200) || undefined,
        appearance: flattenAiText(j.appearance).slice(0, 300) || undefined,
        killCount: cat === '武器' ? '0' : undefined,
        skills: isTameGen ? parsePetSkills(j.skills) : undefined,
        talents: isTameGen ? parsePetTalents(j.talents ?? j.traits) : undefined,
      };
    });
    if (learned && q.tier !== 'fail') {
      const product = products[0];
      const key = learnedEffectKey(sess);
      const prior = learned.specialty === 'stability' && key ? Object.values(C.discovered)
        .filter(entry => entry.learned?.signature === key).sort((a, b) => b.at - a.at)[0]?.learned?.effect : undefined;
      product.effect = prior || product.effect || learned.output || learned.desc;
      if (learned.specialty === 'potency') {
        product.effect = '【增效】' + (product.effect || learned.name);
        product.intro = '以增效专精强化原有用途。' + (product.intro || '');
      }
    }
    if (body && q.tier !== 'fail') {
      const product = products[0];
      // 铭刻沿用原件，已锁名或本次完美升档将锁名时不能用模型的临时名覆盖它。
      if (body.forgeName?.locked || (q.tier === 'perfect' && bindsTrueName(q.ceilingGrade))) product.name = body.name;
      const prior = splitAffixEntries(body.affix);
      const free = Math.max(0, maxAffixEntriesFor(q.ceilingGrade) - prior.length);
      const additions = splitAffixEntries(product.affix).filter(x => !prior.includes(x)).slice(0, free);
      Object.assign(product, {
        subType: body.subType, killCount: body.killCount, affix: [...prior, ...additions].join('\n') || undefined,
        combatStat: body.combatStat || product.combatStat, effect: body.effect || product.effect,
        attrBonus: body.effect ? undefined : product.attrBonus,
      });
    }
    trackProduct(products, response.traceId);
    return { products };
  });
}

function checkLearned(session: CraftSession) {
  if (!session.learned) return;
  const config = useCraft.getState().config;
  if (!config.enabled || config.enabledModes[session.modeId] === false) throw Error('配方门类已关闭。');
  const issue = learnedIssue(session, useItems.getState().items);
  if (issue) throw Error(issue);
}

export function learnedPractice(sess: CraftSession) {
  if (!sess.learned || !sess.quality) return;
  const { profession, recipe } = sess.learned;
  const from = recipe.progress ?? 0;
  const success = sess.quality.tier === 'success' || sess.quality.tier === 'perfect';
  const gain = success ? Math.round(5 * subProfMastery(profession).growthMul) : 0;
  return { from, to: Math.min(100, from + gain), success };
}

function acceptProducts(sess: CraftSession, petSpec: ReturnType<typeof petSpecOf> | null) {
  const C = useCraft.getState();
  if (sess !== C.session || !sess.pending?.length || sess.phase !== 'preview') throw Error('合成方案已变化。');
  const isTame = !!petSpec;
  if (petSpec) {
    const now = petSpecOf(sess.quality);
    if (petSpec.realm !== now.realm || petSpec.level !== now.level || petSpec.bioT !== now.bioT) {
      throw Error('主角阶位或等级已改变，请重新生成。');
    }
  }
  if (sess.modeId === 'suit' && !sess.pendingSet) throw Error('套装定义缺失，请重新生成。');
  if (!sess.quality || sess.pending.length !== sess.quality.outputCount) throw Error('产物数量不符，请重新生成。');
  checkLearned(sess);
  for (const input of sess.inputs) {
    const it = useItems.getState().items.find(x => x.id === input.itemId);
    if (it?.seal || it?.sealHold) throw Error('封具与在押物请在封印工坊处理。');
    if (it?.mechanic || it?.mechPart || it?.mechMount) throw Error('机械或外接关系已变化，请重新核对工单。');
  }
  validateAlchemy(sess);
  if (sess.learned && !sess.alchemyQuote && sess.quality.tier !== 'fail' && sess.pending[0]?.name !== productOf(sess.learned.recipe))
    throw Error('配方与成品不符，请重新生成。');
  const base = sess.modeId === 'inscribe' && sess.quality.tier !== 'fail' ? sess.inputs.find(isCraftEquipment) : undefined;
  if (base) {
    validateMaterials(craftMaterials(sess.inputs), false);
    const original = useItems.getState().items.find(it => it.id === base.itemId);
    if (original?.quantity !== 1 || original.subType !== base.subType) throw Error('附魔本体已变化，请重新选取。');
  }
  if(sess.inputs.some(x=>protectJewelMaterial(useItems.getState().items.find(i=>i.id===x.itemId))))throw Error('宝石工艺已变化，请重新核对。');
  if (sess.inputs.some(x=>{const e=useItems.getState().items.find(i=>i.id===x.itemId)?.enchant;return e?.rune||e?.foil||e?.seal||e?.packet}))throw Error('本体已附魔，请重新核对。');
  const consumed = craftMaterials(sess.inputs.filter(x => x !== base));
  const stock = validateMaterials(consumed, false);
  const spentEp = alchemyEnergy(sess);
  const alchemy = settleAlchemy(sess);
  const forging = settleSmithCraft(sess);
  consumeMaterials(consumed, false);
  // 镶嵌只属于原件。旧档堆叠还有剩余时，宝石仍留在原编号上，不能重复返还。
  for (const [it, count] of stock) {
    if (count === it.quantity) returnEquipmentGems(it, '合成消耗装备返还');
  }
  // 套装锻造：先把套装定义入 equipSetStore 拿稳定 key，部件入库时烘焙 equipSet 字段（按已装备同套件数递进激活）
  const suitKey = craftMode(sess.modeId).id === 'suit' && sess.pendingSet ? useEquipSets.getState().addSet(sess.pendingSet) : '';
  if (sess.modeId === 'suit' && !suitKey) throw Error('套装写入失败。');
  for (const p of sess.pending) {
    if (petSpec) {
      // 御兽：产物直接收服成一只宠物 NPC（在场+入队+好友）。六维按 主角阶位×品级档 机械 roll（凶兽形态·跳过凡人档）；
      // ★阶位/等级必须一并写进记录：realm 为空 → lvFromRealm=1 → 全链路当一阶 → 单属性上限 50 把六维夹平（每只宠物都变 50）。
      const attrs = generateNpcAttrs({ tier: petSpec.realm, level: petSpec.level, bioTier: petSpec.bioT, type: '凶兽魔兽', job: p.subType || '凶兽', form: p.subType, seed: p.name, force: true });
      const petId = useNpc.getState().createPet({
        name: p.name, species: p.subType, persona: p.intro, appearance: p.appearance,
        ability: [p.effect, p.affix, p.combatStat].filter(Boolean).join('；'),
        attrs, strength: `T${petSpec.bioT}`, tier: petSpec.realm, level: petSpec.level,
      });
      // 技能/天赋落进 characterStore（NPC 技能天赋的正经落点）——只拼进简介文本的话，面板那两栏是空的
      if (!useNpc.getState().npcs[petId]) throw Error('收服失败。');
      const CH = useCharacters.getState();
      (p.skills ?? []).forEach((s, i) => CH.addSkill(petId, {
        id: `S_${petId}_${(i + 1).toString().padStart(2, '0')}`,
        name: s.name, level: s.level || '入门·Lv.1', desc: s.desc || s.effect || '', effect: s.effect || '',
        skillType: s.skillType, rarity: s.rarity, attrBonus: s.attrBonus, cost: s.cost, target: s.target,
      }));
      (p.talents ?? []).forEach((t) => CH.addTrait(petId, {
        name: t.name, desc: t.desc || t.effect || '', effect: t.effect || '', rarity: t.rarity || 'C',
        attrBonus: t.attrBonus, category: t.category, source: `合成工坊·御兽（${p.name}）`,
      }));
      continue;
    }
    const effect = [p.effect, p.attrBonus].filter(Boolean).join('；') || '';   // 六维/上限数值折进 effect，供 effectiveAttrs 读取
    if (!isCategory(p.category)) throw Error('产物分类无效。');
    if (base) {
      // 成功铭刻直接改本体，强化等级、镶嵌、套装归属和自定义图保持原样。
      const items = useItems.getState();
      const original = items.items.find(it => it.id === base.itemId)!;
      const bind = sess.quality.tier === 'perfect' && bindsTrueName(sess.quality.ceilingGrade);
      const name = bind || original.forgeName?.locked ? original.name : p.name;
      items.updateItem(base.itemId, { name, gradeDesc: p.gradeDesc, combatStat: p.combatStat,
        ...(bind ? { forgeName: ascendedName(original, name, sess.quality.ceilingGrade) } : {}),
        numeric: { ...original.numeric, grade: sess.quality.ceilingGrade },
        score: p.score || String(targetScoreFor(sess.quality.ceilingGrade)), affix: p.affix,
        effect: equipmentEffect(original, effect), intro: p.intro ?? original.intro });
      const updated = useItems.getState().items.find(it => it.id === base.itemId);
      if (!updated || updated.name !== name || (bind && !updated.forgeName?.locked) ||
          updated.gradeDesc !== p.gradeDesc || updated.affix !== p.affix) {
        throw Error('附魔写入失败。');
      }
      if (updated.name !== original.name || updated.gradeDesc !== original.gradeDesc) itemCommit([
        { op:'consume', payload:{ sig:itemSig(original.name, original.gradeDesc), delta:1 } },
        { op:'create', payload:{ sig:itemSig(updated.name, updated.gradeDesc), delta:1 } },
      ], {source:'铭刻附魔'});
      continue;
    }
    addProduct({
      name: p.name, category: p.category, gradeDesc: p.gradeDesc,
      subType: p.subType, combatStat: p.combatStat, score: p.score,
      affix: p.affix, effect, intro: p.intro, appearance: p.appearance, killCount: p.killCount,
      gemSlot: p.gemSlot as GemSlotKind | undefined, gemAttr: p.gemAttr,   // 炼晶产物带镶嵌部位/属性
      equipSet: suitKey || undefined,   // 套装部件烘焙所属套装 key
      quantity: 1, equipped: false, tags: suitKey ? ['合成工坊', '套装'] : sess.learned ? ['合成工坊', '按图制作'] : ['合成工坊'],
      acquisition: `合成工坊·${craftMode(sess.modeId).name}`,
      ...(sess.modeId==='crystal'&&p.jewelRough?.kind==='rough'&&p.category==='材料'
         ? {jewel:p.jewelRough,tags:['合成工坊','宝石原料','待切割']} : {}),
      ...(alchemy ? { alchemy } : {}),
      ...forging,
    });
    if (alchemy) registerAlchemy(alchemy, p.gradeDesc);
    if (forging) registerSmithCraft(forging.smith);
  }
  const practice = learnedPractice(sess);
  if (sess.learned && practice) {
    const { profession, recipe } = sess.learned;
    if (practice.to > practice.from) {
      useCharacters.getState().bumpRecipe('B1', profession, recipe.id, practice.to - practice.from);
      if (ownedRecipe(profession, recipe.id)?.progress !== practice.to) throw Error('配方熟练度更新失败。');
    }
    recordPanelFact('合成入库', '按图制作「' + recipe.name + '」，' + sess.quality.label + '，配方熟练度 ' +
      practice.from + '→' + practice.to, { owner: 'B1', kind: '配方', name: recipe.name, profession });
  }
  C.recordDiscovered(sess.pending.map((p) => p.name));
  if (!isTame) pushFacilityGranted(sess.pending.map((p) => p.name));   // 合成产物已入库 → 物品阶段勿再 createItem（同开箱·防重复建档）
  // 场外通报：本次合成产物 → 让正文知晓（防"合成了X正文却不知"）；手工费另有货币通报
  try {
    const names = sess.pending.map((p) => p.name).filter(Boolean).join('、');
    const suitNote = suitKey && sess.pendingSet
      ? `已铸成套装「${sess.pendingSet.name}」（${sess.pendingSet.pieces} 件套：套装效果按已装备件数递进激活——${sess.pendingSet.tiers.map((t) => `${t.need}件:${t.bonus}`).join('；')}）。`
      : '';
    const lab = sess.alchemyQuote ? '本炉已扣 ' + spentEp + ' EP。' +
      (alchemy ? '已登记炼金作品。' : '未制成合格作品，不可充作交付。') : '';
    if (names) pushSceneNotice(`【场外·合成】玩家在合成工坊（${craftMode(sess.modeId).name}）合成/炼制出：${names}。${suitNote}${isTame ? '已收服为随从宠物。' : '已入库。'}${lab}正文据此知晓即可，勿重复发放。`);
  } catch { /* 通报失败不阻断 */ }
  C.endSession();
}

// 网络层按空闲时间超时。这里另设整炉时限，接口不响应取消时也能立刻解除面板等待。
async function requestPreview(session: CraftSession, live: ReturnType<typeof captureBackground>, chain: ReturnType<typeof manufacturingChain>) {
  const request = new AbortController();
  const stop = () => request.abort(Error('本次合成已停止，可重新生成。'));
  live.signal.addEventListener('abort', stop, { once: true });
  const unsubscribe = useCraft.subscribe(s => { if (s.session !== session) stop(); });
  const deadline = setTimeout(() => request.abort(Error('本次合成超时，可免费重新生成。')), 300_000);
  try {
    const stopped = new Promise<never>((_, reject) => {
      request.signal.addEventListener('abort', () => reject(request.signal.reason), { once: true });
    });
    if (!live()) stop();
    return await Promise.race([stopped, generateProducts(session, request.signal, chain)]);
  } finally {
    clearTimeout(deadline);
    unsubscribe();
    live.signal.removeEventListener('abort', stop);
  }
}

export function createWorkshop() {
  let approved: { session: CraftSession; stamp: string; live: ReturnType<typeof captureBackground>; pet: ReturnType<typeof petSpecOf> | null; body?: InventoryItem; verifyGear: () => boolean } | undefined;
  async function runCraftPhase(regen = false): Promise<Receipt> {
    const live = captureBackground();
    if (!live()) return { ok: false, error: '请等待载入完成。' };
    let chain: ReturnType<typeof manufacturingChain> = [];
    const previous = regen && approved?.session === useCraft.getState().session ? approved : undefined;
    const opening = commitProduction('合成开炉', () => { chain = openWorkshop(regen); });
    if (!opening.ok) return opening;
    approved = undefined;
    // 手工费开炉即收，撤销不退。重新生成沿用本炉品质，不再扣费。
    const { session } = useCraft.getState();
    const pet = session.modeId === 'tame' ? petSpecOf(session.quality) : null;
    const bodyId = session.modeId === 'inscribe' ? session.inputs.find(isCraftEquipment)?.itemId : undefined;
    const body = bodyId ? useItems.getState().items.find(it => it.id === bodyId) : undefined;
    // 按原编号、加入时间和实际属性复核。临时穿戴后卸回原件仍可继续，不能改扣同名替代品。
    const selected = new Set(craftMaterials(session.inputs).map(p => p.itemId));
    const gear = useItems.getState().items.filter(it => selected.has(it.id) &&
      (session.modeId === 'salvage' || ['武器', '防具', '饰品', '法宝'].includes(it.category) || it.gems?.length))
      .map(it => ({ id: it.id, addedAt: it.addedAt, qty: it.quantity, stamp: materialFingerprint(it) }));
    const verifyGear = () => gear.every(({ id, addedAt, qty, stamp }) => {
      const rows = useItems.getState().items.filter(it => it.id === id);
      return rows.length === 1 && rows[0].addedAt === addedAt && rows[0].quantity === qty && materialFingerprint(rows[0]) === stamp;
    });
    let generated: CraftProduct[] | undefined;
    try {
      const result = await requestPreview(session, live, chain);
      generated = result.products;
      if (!live() || useCraft.getState().session !== session) {
        reviewProduct(generated, '合成会话已结束，本次回复未进入预览。');
        return { ok: false, error: '本次合成已结束。' };
      }
      checkLearned(session);
      validateAlchemy(session);
      if (body && !useItems.getState().items.includes(body)) throw Error('附魔本体已变更，请重新生成。');
      if (!verifyGear()) throw Error('投入的装备或分解目标已变化，请重新选取。');
      const profile = usePlayer.getState().profile;
      for (const p of result.products) {
        if (!pet && isResourcePseudoItem(p)) throw Error('合成结果不能是货币或技能点，请重新生成。');
        // 同档铭刻仅改词缀，不按角色当前阶位重铸原有攻防、强化评分。
        if (body && session.quality?.tier !== 'fail' && equipmentGradeNumber(body) === session.quality?.ceilingGrade) {
          p.score = body.score || p.score;
          if (body.combatStat) { p.combatStat = body.combatStat; continue; }
        }
        if (p.category !== '武器' && p.category !== '防具') continue;
        p.score ??= String(targetScoreFor(session.quality!.ceilingGrade));
        p.combatStat = generatedCombatStat(profile.tier || realmFromLevel(profile.level), p.category,
          p.gradeDesc, [p.name, p.subType, p.combatStat].join(' '), p.score);
      }
      // 炸炉的白色产物保留名称与外观，不能被模型写入高额属性、套装加成或高阶技能。
      if (session.quality?.tier === 'fail' && session.modeId !== 'crystal' && !session.alchemyQuote) {
        for (const p of result.products) {
          if (session.learned && p.name === productOf(session.learned.recipe)) p.name = '失败品·' + p.name;
          p.affix = p.attrBonus = p.combatStat = undefined;
          p.effect = pet ? '契约紊乱，暂时只会跟随主人。' : '炉火失控，未能保留原料特性。';
          if (pet) {
            p.skills = [{ name: '蹒跚跟随', effect: '紧跟主人，偶尔会绊倒。' }];
            p.talents = [];
          }
        }
        if (result.suit) result.suit.tiers.forEach(t => { t.bonus = '锻造失败，套装未能共鸣。'; });
      }
      const preview: CraftSession = {
        ...session, pendingSet: result.suit ?? null, pending: result.products, phase: 'preview', error: undefined,
      };
      useCraft.setState({ session: preview });
      approved = { session: preview, stamp: JSON.stringify(preview), live, pet, body, verifyGear };
      const q = session.quality!;
      const qty = session.inputs.reduce((sum, input) => sum + input.qty, 0);
      const affixes = generated.reduce((n, p) => n + splitAffixEntries(p.affix).length, 0);
      reviewProduct(generated,
        `${craftMode(session.modeId).name}投入 ${qty} 件，${regen ? '沿用上次开炉结果，未重复收取手工费' : '本炉手工费 ' + session.cost + ' 乐园币'}。确认后才消耗材料。`,
        `本炉${q.label}，${generated.length} 个产出槽已核对，品级上限为${q.ceilingName}。` +
          (q.tier === 'fail' ? '炸炉产物已移除词缀和属性加成。' : ''),
        pet ? `宠物强度 T${pet.bioT}，六维由本地生成。预览含 ${generated.reduce((n, p) => n + (p.skills?.length ?? 0), 0)} 个技能、${generated.reduce((n, p) => n + (p.talents?.length ?? 0), 0)} 个天赋。`
          : result.suit ? `全套共 ${affixes} 条词缀，预算 ${q.affixBudget} 条。` + (q.tier === 'fail' ? '套装不共鸣。' : '套装效果按 ' + result.suit.tiers.map(t => t.need).join('、') + ' 件解锁。')
          : `预览类别为${generated.map(p => p.category).join('、')}，共 ${affixes} 条词缀。` + (body && q.tier !== 'fail' ? '铭刻保留原装备本体。' : ''));
      return { ok: true };
    } catch (cause) {
      reviewProduct(generated, '本次结果未通过预览核对，材料未消耗。');
      const error = manufacturingError(cause);
      if (useCraft.getState().session === session) {
        if (previous?.live() && live()) {
          useCraft.setState({ session: previous.session });
          approved = previous;
          return { ok: false, error: error + '（已保留上次预览）' };
        }
        useCraft.getState().setError(error);
      }
      return { ok: false, error };
    }
  }

  function confirmCraft(): Receipt {
    const current = approved;
    if (!current?.live()) return { ok: false, error: '合成预览已失效，请重新生成。' };
    if (current.stamp !== JSON.stringify(current.session)) return { ok: false, error: '材料或成品预览已变化，请重新核对。' };
    if (current.body && !useItems.getState().items.includes(current.body)) return { ok: false, error: '附魔本体已变更，请重新生成。' };
    if (!current.verifyGear()) return { ok: false, error: '投入的装备或分解目标已变化，请重新选取。' };
    approved = undefined;
    const result = commitProduction('合成入库', () => acceptProducts(current.session, current.pet));
    if (!result.ok && current.live() && useCraft.getState().session === current.session) approved = current;
    const { pending, pendingSet, quality } = current.session;
    if (pending) reviewProduct(pending, !result.ok ? '本次确认未完成，材料和产物未结算。'
      : current.pet ? `已结算材料并收服 ${pending.length} 只宠物。`
      : current.body && quality?.tier !== 'fail' ? '已结算辅料并更新原装备，保留强化等级与镶嵌。'
      : `已结算材料，${pending.length} 件${pendingSet ? '套装部件' : '产物'}已入库。`);
    return result;
  }
  return { runCraftPhase, confirmCraft };
}
