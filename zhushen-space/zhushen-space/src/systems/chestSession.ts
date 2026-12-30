import { generationScope } from './generationDiagnostics';
import { reviewProduct, trackProduct } from './manufacturingReview';
import { ITEM_FIXED_FORMAT_RULE, EQUIP_CODEX, CHEST_OPEN_RULE } from '../promptRules';
import { apiChatFallback } from './apiChat';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { useItems, clampAffixEntries, isResourcePseudoItem, maxAffixEntriesFor } from '../store/itemStore';
import { generatedCombatStat } from './combatEquipment';
import { targetScoreFor } from './equipAscend';
import { realmFromLevel } from './derivedStats';
import { isChest } from './chestEngine';
import { usePlayer } from '../store/playerStore';
import { pushSceneNotice, pushFacilityGranted } from './allocNotice';
import { getPrompt } from '../store/promptOverrideStore';
import { useChest, chestSource, type ChestJob } from '../store/chestStore';
import { manufacturingChain, addProduct, commitProduction, consumeMaterials, isCategory, manufacturingError, parseProductSlots, productScore, validateMaterials, type Receipt } from './manufacturingCommon';
import type { ChestSession } from '../store/chestStore';

function chestMaterial(job: ChestJob) {
  return { itemId: job.chestId, name: job.chestName, gradeDesc: job.gradeDesc, qty: 1 };
}

function checkChests(jobs: ChestJob[]) {
  const items = validateMaterials(jobs.map(chestMaterial), false);
  for (const item of items.keys()) {
    const source = chestSource(item);
    if (jobs.some(j => j.chestId === item.id && j.source !== source)) {
      throw Error(`「${item.name}」内容或堆叠数已变化，请重新选箱。`);
    }
  }
}

// 全局只存在一份选箱会话。多个入口同时触发也只允许一组请求和一次结算。
const pendingBatches = new WeakSet<ChestSession['selection']>();
const batchLifetime = new WeakMap<ChestJob['plan'], ReturnType<typeof captureBackground>>();
let confirming = false;

export function createChestSession() {
  let preview: { session: ChestSession; live: ReturnType<typeof captureBackground> } | undefined;

  /* ─── 开箱（批量）：为选中的每一只宝箱【独立调一次】装备强化 API，按合理性思维链读该宝箱全部信息 + 物品世界书 +
     正文世界书品级体系，开出与其品级相称之物——故批量里每只开出的物品互不相同（用户要求）。
     前端已按各宝箱品级掷定各自 plan（逐槽品级上限·不越级）；产物落进各 job.loot（预览·未入库·未消耗宝箱）；
     确认才 confirmChestOpen 逐 job 入库 + 按 chestId 汇总消耗 → 撤销/重新生成零副作用。开箱 API 复用「装备强化所」接口。 */
  async function runChestOpenPhase(): Promise<void> {
    const C = useChest.getState();
    const live = captureBackground();
    let expected = C.session;
    const batch = expected.selection;
    if (!live()) {
      if (expected.phase === 'generating') C.setError('正在切换存档，请稍后重新选择宝箱。');
      return;
    }
    if (expected.phase !== 'generating' || pendingBatches.has(batch)) return;
    const previousPreview = preview;
    preview = undefined;
    const current = () => live() && expected === useChest.getState().session && expected.selection === batch && expected.phase === 'generating';
    const update = (change: () => void) => {
      if (!current()) return;
      change();
      expected = useChest.getState().session;
    };
    try {
      const first = expected.jobs[0]?.plan;
      const previous = first && batchLifetime.get(first);
      if (!first || (previous && !previous())) throw Error('原批次已失效，请重新选择宝箱。');
      batchLifetime.set(first, live);
      const total = Object.values(expected.selection).reduce((sum, qty) => sum + qty, 0);
      if (total !== expected.jobs.length) throw Error('所选宝箱不足，请重新选择数量。');
      checkChests(expected.jobs);
    }
    catch (e) { C.setError(manufacturingError(e)); return; }
    const todo = C.session.jobs.filter((j) => j.status === 'pending' || j.status === 'error');   // 待生成 / 失败重试的作业
    const chain = manufacturingChain('enhance');
    if (!chain.some(api => api.baseUrl?.trim() && api.apiKey?.trim() && api.modelId?.trim())) {
      const error = '开箱未配置可用的模型。请在下方选择共享接口，或配置正文接口。';
      if (previousPreview?.live() && previousPreview.session.selection === batch) {
        const session = { ...previousPreview.session, error };
        preview = { session, live };
        useChest.setState({ session });
      } else C.setError(error);
      return;
    }
    const prof = usePlayer.getState().profile;
    const tendency = C.session.tendency.trim();
    const EQUIP = ['武器', '防具', '饰品'];

    // 单只宝箱：独立调一次 AI，产物写回该 job（各 job 各自 plan → 物品互不相同）
    const openOne = async (job: ChestJob): Promise<void> => {
      const responseCheck = generationScope();
      let traceId: number | undefined;
      try {
        const chest = useItems.getState().items.find((x) => x.id === job.chestId);
        const plan = job.plan;
        const chestInfo = JSON.stringify({
          名称: job.chestName, 品级: job.gradeDesc, 类型: chest?.category, 类型细分: chest?.subType,
          来历: chest?.acquisition, 产地: chest?.origin, 简介: chest?.intro, 外观: chest?.appearance,
          效果: chest?.effect, 标签: chest?.tags,
        }, null, 1);
        const slotsText = plan.slots.map((s, i) =>
          (s.locked
            ? `槽${i + 1}：**类别锁定=${s.category}（本宝箱明示只装此类·绝不可改成其它类别）**`
            : `槽${i + 1}：建议类别=${s.category}（可按宝箱主题调成更贴切的合法类别）`)
          + `｜固定品级=${s.gradeDesc}（必须照抄）｜${s.note}`).join('\n');
        const declaredCats = [...new Set(plan.slots.filter((s) => s.locked).map((s) => s.category))];   // 宝箱声明的内含品类
        const system = getPrompt('CHEST_OPEN_RULE', CHEST_OPEN_RULE) + '\n' + ITEM_FIXED_FORMAT_RULE + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX);
        const user = [
          `【开启者】${prof.name || '主角'}　阶位:${prof.tier || '—'}　职业:${prof.identity || '—'}　等级:Lv.${prof.level ?? '—'}`,
          `【本次开启的宝箱·完整信息】\n${chestInfo}`,
          `【本箱品级 → 产出上限】宝箱品级＝${plan.capName}（序号 ${plan.capGrade}/15）——**本箱可开出的最高品级就是 ${plan.capName}**，所有产物一律不得高于此档（这是"不同等级宝箱最高能开出的物品"的硬上限）。`,
          declaredCats.length
            ? `【本宝箱声明的内含品类·铁则】通读宝箱信息后可知本箱明示只装：${declaredCats.join('、')}。**所有开出之物必须属于上述品类，绝不可开出不符品类之物**（例如"消耗品补给箱"绝不开出武器/防具/饰品等装备）。下方各产出槽的"类别锁定"即据此而来，必须照锁定类别生成。`
            : '',
          plan.luckBonus > 0
            ? `【开启者气运】幸运 ${plan.luck}（开箱加成 +${Math.round(plan.luckBonus * 100)}%${plan.luckExtra > 0 ? `·气运额外多开 ${plan.luckExtra} 件` : ''}）——系统已把这份气运折入本次产出的件数与品级档位（产物更贴近品级上限）。你只需按下方【产出槽】给定的品级如实填物，**不必也不要再据幸运额外拔高品级或越过上限**；叙述/命名上可略体现"气运加身、开出之物格外称心"。`
            : '',
          `【产出槽（系统已按宝箱品级逐槽定档，不得越级）·共 ${plan.slots.length} 件】\n${slotsText}`,
          '每槽只出一件实物，不出货币、点数或能再次开启的宝箱。武器防具基础攻防由系统按品级、评分和开启者阶位核算。',
          `【开启者倾向提示】${tendency || '（未填 —— 由你按这只宝箱的品级、来历与主题判定开出什么）'}`,
          `请先在 <开箱推演> 里按六步推演（≥150 字，判断开出之物是否配得上这只宝箱、是否越级、是否契合主题），再紧接着输出长度为 ${plan.slots.length} 的 JSON 数组（slot 从 1 起一一对应）。`,
        ].filter(Boolean).join('\n\n');
        const response = responseCheck.watch(await apiChatFallback(chain, [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ], { promptTask: 'chestOpen', requireContent: true, timeoutMs: 120000, signal: live.signal }));
        traceId = response.traceId;
        if (!current()) { reviewProduct(traceId, '选箱批次已失效，未采用本次产物。'); return; }
        const arr = parseProductSlots(response.content, '开箱', plan.slots.length);
        const products = plan.slots.map((slot, n) => {
          const j = arr[n];
          let cat = flattenAiText(j.category).trim();
          if (slot.locked && isCategory(cat) && cat !== slot.category) throw Error(`第 ${n+1} 件应为${slot.category}，请重试此箱。`);
          if (!isCategory(cat)) cat = String(slot.category);
          if (!isCategory(cat)) throw Error('产出槽类别无效。');
          const name = String(j.name).trim().slice(0, 40);
          const subType = flattenAiText(j.subType).slice(0, 30) || undefined;
          if (isResourcePseudoItem({ name }) || name === job.chestName || /^(?:乐园币|魂币|灵魂钱币)\s*[xX×+]?\s*\d+$/.test(name) ||
              isChest({ name, category: '特殊物品', subType, tags: [], equipped: false })) {
            throw Error(`第 ${n+1} 件不是可领取的实物，请重试此箱。`);
          }
          const score = productScore(flattenAiText(j.score), slot.gradeDesc) ?? String(targetScoreFor(slot.gradeNum));
          const isEquip = EQUIP.includes(cat);
          const stats = flattenAiText(j.combatStat).slice(0, 50);
          const combatStat = generatedCombatStat(prof.tier || realmFromLevel(prof.level), cat, slot.gradeDesc, [name, subType, stats].join(' '), score);
          return {
            name,
            category: cat,
            gradeDesc: slot.gradeDesc,   // 品级锁死（前端已按宝箱品级定档，不得越级）
            subType,
            origin: flattenAiText(j.origin).slice(0, 40) || undefined,                                   // 产地/来历（物品演化固定字段·不遗漏）
            combatStat: combatStat ?? (cat === '饰品' ? stats || undefined : undefined),
            durability: isEquip ? (flattenAiText(j.durability).slice(0, 30) || undefined) : undefined,   // 耐久度（装备类）
            requirement: isEquip ? (flattenAiText(j.requirement).slice(0, 60) || undefined) : undefined, // 装备需求（装备类·六维门槛）
            attrBonus: flattenAiText(j.attrBonus).slice(0, 120) || undefined,
            score,
            affix: isEquip ? clampAffixEntries(flattenAiText(j.affix), maxAffixEntriesFor(slot.gradeNum))?.slice(0, 600) : undefined,
            effect: flattenAiText(j.effect).slice(0, 400) || undefined,
            intro: flattenAiText(j.intro).slice(0, 200) || undefined,
            appearance: flattenAiText(j.appearance).slice(0, 300) || undefined,
            killCount: cat === '武器' ? '0' : undefined,
          };
        });
        update(() => C.setJobLoot(job.jobId, products));
        trackProduct(products, traceId);
        reviewProduct(traceId,
          `本箱 ${products.length} 个槽位已核对，${plan.slots.filter(s => s.locked).length} 个槽位限定类别。品级上限为${plan.capName}。`,
          '预览按槽定档，' + products.map((p, i) => `${i + 1} 号槽 ${p.gradeDesc}·${p.category}`).join('，') + '。确认时才消耗宝箱。');
      } catch (e) {
        responseCheck.fail(e);
        reviewProduct(traceId, `本箱要求 ${job.plan.slots.length} 个产出槽。结果未进入预览，未消耗本箱。`);
        update(() => C.setJobError(job.jobId, manufacturingError(e)));
      }
    };

    const cancelled = () => {
      if (useChest.getState().session === expected) C.setError('开箱已中止，请重新选择宝箱。');
    };
    pendingBatches.add(batch);
    live.signal.addEventListener('abort', cancelled, { once: true });
    try {
      // 并发池（最多 4 只同时开·防 API 轰炸），全部结束后进入预览
      const queue = [...todo];
      const CONC = 4;
      await Promise.all(Array.from({ length: Math.min(CONC, queue.length) }, async () => {
        while (current() && queue.length) { const job = queue.shift(); if (job) await openOne(job); }
      }));
      if (current()) {
        C.toPreview();
        const session = useChest.getState().session;
        if (session.selection === batch && session.phase === 'preview') preview = { session, live };
      }
    } finally {
      pendingBatches.delete(batch);
      live.signal.removeEventListener('abort', cancelled);
    }
  }

  /* 开箱：确认入库（逐 job 产物入库 + 按 chestId 汇总消耗宝箱 + 入戏交代；未确认前不动任何东西）*/
  function confirmChestOpen(): Receipt {
    const C = useChest.getState();
    const done = C.session.jobs.filter((j) => j.status === 'done' && j.loot && j.loot.length);
    if (confirming || !preview?.live() || preview.session !== C.session || C.session.phase !== 'preview' || !done.length) {
      return { ok: false, error: '开箱预览已失效，请重新生成。' };
    }
    confirming = true;
    try { const receipt = commitProduction('开箱入库', () => {
      checkChests(done);
      for (const { loot, plan } of done) {
        if (!loot || loot.length !== plan.count || loot.some((p, i) => {
          const slot = plan.slots[i];
          return !slot || p.gradeDesc !== slot.gradeDesc || (slot.locked && slot.category !== p.category);
        })) throw Error('预览与开箱计划不一致，请重新生成。');
      }
      consumeMaterials(done.map(chestMaterial), false);
      const openedNames: string[] = [];
      for (const job of done) {
        for (const p of job.loot!) {
          const effect = [...new Set([p.effect, p.attrBonus].filter(Boolean))].join('；');
          if (!isCategory(p.category)) throw Error('开箱产物类别无效。');
          addProduct({
            name: p.name, category: p.category, gradeDesc: p.gradeDesc,
            subType: p.subType, origin: p.origin, combatStat: p.combatStat,
            durability: p.durability, requirement: p.requirement, score: p.score,
            affix: p.affix, effect, intro: p.intro, appearance: p.appearance, killCount: p.killCount,
            quantity: 1, equipped: false, tags: ['开箱'], acquisition: `开箱·${job.chestName}`,
          });
          openedNames.push(p.name);
        }
      }
      pushFacilityGranted(openedNames);   // 登记本回合已入库的开箱产物 → 物品阶段绝不可再 createItem（根治"开完箱正文又生成一批"）
      // 场外操作通报（注入正文最深处·<前置须知> 块，与合成/商店/强化同口径）：让正文 AI 权威知晓"主角开了箱、开出了什么"，
      //   治"开完箱下一回合 AI 不知道这些物品"的 OOC；数值已由前端结算，附"勿重复发放/勿改名改数值"守卫；开箱那一幕交由 AI 自然带过、不强求。
      try {
        const nm = openedNames.filter(Boolean).join('、');
        if (nm) pushSceneNotice(`【场外·开箱】主角开启了 ${done.length} 只宝箱，开出：${nm}（已入储存空间、数值已由前端结算）。正文据此知晓即可，勿重复发放/结算，也**勿改写这些物品的名称与效果**；可在正文里自然带过主角开箱取宝的一幕，不强求。`);
      } catch { /* 通报失败不阻断 */ }
      if (!preview?.live() || useChest.getState().session !== C.session) throw Error('预览已失效，开箱已撤销。');
      C.endSession();
    });
      for (const job of done) if (job.loot) reviewProduct(job.loot, receipt.ok
        ? `确认成功，已消耗 1 只宝箱，${job.loot.length} 件产物已入库。`
        : '本次入库未完成，宝箱和奖励均未结算。');
      return receipt;
    } finally { confirming = false; }
  }
  return { runChestOpenPhase, confirmChestOpen };
}
