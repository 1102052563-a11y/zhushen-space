import { validateGeneration } from './generationDiagnostics';
import { SKILL_TALENT_GUIDE, CRAFT_RULE, EQUIP_SET_RULE } from '../promptRules';
import { apiChatFallback } from './apiChat';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { realmFromLevel, normalizeTier, lvFromRealm } from './derivedStats';
import { nominalTierNum, tierWindow, BIO_TIER_NAMES } from './bioStrength';
import { generateNpcAttrs } from './npcAttrGen';
import { ITEM_GRADES, clampAffixEntries } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useCharacters } from '../store/characterStore';
import { pushSceneNotice, pushFacilityGranted } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { useCraft, ensureCraftWbDefaults, type CraftProduct, type CraftPetSkill, type CraftPetTalent } from '../store/craftStore';
import { craftMode, craftOutputSlots, type CraftQuality } from './craftEngine';
import { tiersForPieces, parsePendingSuit } from './equipSets';
import { useEquipSets } from '../store/equipSetStore';
import { targetScoreFor } from './equipAscend';
import { buildCraftWbInjection } from './craftWorldBook';
import { generateGem } from './gemEngine';
import { manufacturingChain, addProduct, commitProduction, consumeMaterials, isCategory, manufacturingError, parseProductSlots, productScore, payManufacturing, productReply, productSlots, validateMaterials, type Receipt } from './manufacturingCommon';
import type { CraftSession } from '../store/craftStore';
import type { GemSlotKind } from '../store/itemStore';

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
  validateMaterials(C.session.inputs, true);
  if (regen) {
    if (!C.session.quality || !['preview', 'error'].includes(C.session.phase)) throw Error('请重新开炉。');
    C.resetResult();
    return;
  }
  if (C.session.phase !== 'idle') throw Error('请先确认或撤销当前产物。');
  const start = C.startCraft();
  if (!start.ok) throw Error(start.why || '无法合成。');
  const fee = useCraft.getState().session.cost;
  if (fee > 0) payManufacturing('乐园币', -fee, '合成工坊·开炉手工费');
}

async function generateProducts(sess: CraftSession, signal: AbortSignal): Promise<{ products: CraftProduct[]; suit?: CraftSession['pendingSet'] }> {
  const mode = craftMode(sess.modeId);
  if (!sess.quality) throw Error('本次合成未掷定品质。');
  // 炼晶：确定性走 gemEngine 生成真·可镶嵌宝石（不需 API、不吃倾向；产物带 gemSlot/gemAttr 可镶嵌）
  if (mode.id === 'crystal') {
    const gem = generateGem(sess.quality.ceilingName, Math.random, craftGemWant(sess.tendency)).item;   // 倾向可指定属性/部位
    return { products: [{
      name: gem.name, category: '宝石', gradeDesc: gem.gradeDesc, subType: gem.subType,
      gemSlot: gem.gemSlot, gemAttr: gem.gemAttr, effect: gem.effect, score: gem.score,
      intro: gem.intro, appearance: gem.appearance,
    }] };
  }
  ensureCraftWbDefaults();
  const C = useCraft.getState();
  const chain = manufacturingChain('craft');
  if (!chain[0]?.baseUrl || !chain[0]?.apiKey) throw Error('合成 AI 接口未配置：设置→变量管理→合成工坊→API，或勾「复用正文生成 API」');
  const q = sess.quality;
  const slots = craftOutputSlots(mode, q, sess.suitPieces);
  const inputsText = sess.inputs.map((x, i) => `${i + 1}. ${x.name} ×${x.qty}｜品级 ${x.gradeDesc || '—'}｜类别 ${x.category || '—'}${x.subType ? '/' + x.subType : ''}`).join('\n');
  const slotsText = slots.map((s, i) => `槽${i + 1}：category=${s.category || `（由你判定：${mode.outHint}）`}｜gradeDesc上限=${s.gradeDesc}（不得越级）｜${s.note}`).join('\n');
  const wbCtx = [mode.wbSeed, sess.inputs.map((x) => `${x.name} ${x.category || ''}`).join(' '), sess.tendency].join(' ');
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
      `【词缀预算】全套合计最多 ${q.affixBudget} 条词缀（按整套摊薄，每件至多 1~2 条）${q.affixBudget === 0 ? '（本次为失败档，可不写词缀）' : ''}`,
      ``,
      `请先在 <套装推演> 里按六步推演（≥200字），再紧接着输出**单个 JSON object**（set + pieces；pieces 长度=${n}、slot 从 1 起一一对应；tiers 恰好 ${needs.length} 档、need 照抄档位表）。`,
    ].join('\n');
    const response = await apiChatFallback(chain, [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ], { promptTask: 'craftSuit', requireContent: true, timeoutMs: 150000, signal });
    return validateGeneration(response, content => {
      const parsed = parsePendingSuit(productReply(content, '套装'));
      if (!parsed) throw Error('未返回有效套装，请重新生成。');
      const pieces = productSlots(parsed.pieces, slots.length);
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
          affix: clampAffixEntries(flattenAiText(j.affix).slice(0, 200), 2),   // 套装单件至多 2 条（整套预算摊薄铁则的代码护栏）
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
      return { products, suit: { name: parsed.set.name, emoji: parsed.set.emoji, theme: parsed.set.theme, desc: parsed.set.desc, gradeDesc: q.ceilingName, pieces: n, tiers } };
    });
  }

  // 御兽：产物是活物不是道具 —— 六维走前端机械生成(铁律：AI 不凭空定数值)，AI 只按前端拍板的规格补技能/天赋
  const isTameGen = mode.id === 'tame';
  const spec = isTameGen ? petSpecOf(q) : null;
  const system = getPrompt('CRAFT_RULE', CRAFT_RULE)
    + (isTameGen ? '\n\n' + SKILL_TALENT_GUIDE : '')   // 生成技能/天赋的功能一律注技能天赋世界书 + 合理性 COT
    + (wbInj ? '\n\n' + wbInj : '');
  const user = [
    `【合成门类】${mode.icon} ${mode.name}——${mode.blurb}`,
    `【本门类工艺要点】${mode.cotFocus}`,
    `【投入材料】\n${inputsText}`,
    `【玩家倾向提示】${sess.tendency || '（未填，由你按材料判定方向）'}`,
    `【合成品质档（系统已掷定，据此定档、不得突破）】${q.label}——${q.note}`,
    `【产出槽】\n${slotsText}`,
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
  return validateGeneration(response, content => {
    const arr = parseProductSlots(content, '合成', slots.length);
    const EQUIP = ['武器', '防具', '饰品'];
    const products: CraftProduct[] = slots.map((slot, n) => {
      const j = arr[n];
      // 锁类别：槽指定则强制；槽为空(锻造/融合)则取 AI 的合法类别、否则回退特殊物品
      let cat = slot.category || flattenAiText(j.category).trim();
      if (!isCategory(cat)) cat = slot.category || '特殊物品';
      const isEquip = EQUIP.includes(cat);
      // 御兽产物类别是「特殊物品」，但它是活物：combatStat/affix 得跟装备一样留着（提示词点名要它们填），
      // 否则生成完就被丢掉；而 attrBonus 反过来要丢——六维归前端机械生成，AI 写的六维一律不认。
      const keepFlavor = isEquip || isTameGen;
      return {
        name: flattenAiText(j.name).slice(0, 40) || `${mode.name}产物`,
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
    return { products };
  });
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
  consumeMaterials(sess.inputs, true);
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
    addProduct({
      name: p.name, category: p.category, gradeDesc: p.gradeDesc,
      subType: p.subType, combatStat: p.combatStat, score: p.score,
      affix: p.affix, effect, intro: p.intro, appearance: p.appearance, killCount: p.killCount,
      gemSlot: p.gemSlot as GemSlotKind | undefined, gemAttr: p.gemAttr,   // 炼晶产物带镶嵌部位/属性
      equipSet: suitKey || undefined,   // 套装部件烘焙所属套装 key
      quantity: 1, equipped: false, tags: suitKey ? ['合成工坊', '套装'] : ['合成工坊'], acquisition: `合成工坊·${craftMode(sess.modeId).name}`,
    });
  }
  C.recordDiscovered(sess.pending.map((p) => p.name));
  if (!isTame) pushFacilityGranted(sess.pending.map((p) => p.name));   // 合成产物已入库 → 物品阶段勿再 createItem（同开箱·防重复建档）
  // 场外通报：本次合成产物 → 让正文知晓（防"合成了X正文却不知"）；手工费另有货币通报
  try {
    const names = sess.pending.map((p) => p.name).filter(Boolean).join('、');
    const suitNote = suitKey && sess.pendingSet
      ? `已铸成套装「${sess.pendingSet.name}」（${sess.pendingSet.pieces} 件套：套装效果按已装备件数递进激活——${sess.pendingSet.tiers.map((t) => `${t.need}件:${t.bonus}`).join('；')}）。`
      : '';
    if (names) pushSceneNotice(`【场外·合成】玩家在合成工坊（${craftMode(sess.modeId).name}）合成/炼制出：${names}。${suitNote}${isTame ? '已收服为随从宠物。' : '已入库。'}正文据此知晓即可，勿重复发放。`);
  } catch { /* 通报失败不阻断 */ }
  C.endSession();
}

export function createWorkshop() {
  let approved: { session: CraftSession; live: ReturnType<typeof captureBackground>; pet: ReturnType<typeof petSpecOf> | null } | undefined;
  async function runCraftPhase(regen = false): Promise<Receipt> {
    const live = captureBackground();
    if (!live()) return { ok: false, error: '请等待载入完成。' };
    const opening = commitProduction('合成开炉', () => openWorkshop(regen));
    if (!opening.ok) return opening;
    approved = undefined;
    // 手工费开炉即收，撤销不退。重新生成沿用本炉品质，不再扣费。
    const { session } = useCraft.getState();
    const pet = session.modeId === 'tame' ? petSpecOf(session.quality) : null;
    const cancelled = () => {
      if (session === useCraft.getState().session) useCraft.getState().setError('本次合成已停止，可重新生成。');
    };
    live.signal.addEventListener('abort', cancelled, { once: true });
    try {
      const result = await generateProducts(session, live.signal);
      if (!live() || useCraft.getState().session !== session) return { ok: false, error: '本次合成已结束。' };
      useCraft.setState({ session: {
        ...session, pendingSet: result.suit ?? null, pending: result.products, phase: 'preview', error: undefined,
      } });
      approved = { session: useCraft.getState().session, live, pet };
      return { ok: true };
    } catch (cause) {
      const error = manufacturingError(cause);
      if (live() && useCraft.getState().session === session) useCraft.getState().setError(error);
      return { ok: false, error };
    } finally { live.signal.removeEventListener('abort', cancelled); }
  }

  function confirmCraft(): Receipt {
    const current = approved;
    if (!current?.live()) return { ok: false, error: '合成预览已失效，请重新生成。' };
    const result = commitProduction('合成入库', () => acceptProducts(current.session, current.pet));
    if (result.ok) approved = undefined;
    return result;
  }
  return { runCraftPhase, confirmCraft };
}
