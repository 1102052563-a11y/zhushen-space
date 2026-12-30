import { generationScope } from './generationDiagnostics';
import { reviewProduct } from './manufacturingReview';
import { EQUIP_CODEX, ITEM_EXACT_REF_RULE, ENHANCE_FINALIZE_RULE, ENHANCE_BANTER_RULE } from '../promptRules';
import { apiChatFallback } from './apiChat';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { splitAffixEntries, useItems, type InventoryItem } from '../store/itemStore';
import { canSelectEquipment } from './enhanceAttempt';
import { getPrompt } from '../store/promptOverrideStore';
import { useEnhance } from '../store/enhanceStore';
import { PITY_THRESHOLD, stageFromLevel, growthCoef } from './enhanceEngine';
import type { Dispatch, SetStateAction } from 'react';
import { manufacturingChain, manufacturingError, productReply } from './manufacturingCommon';
import { runStateTransaction } from './stateTransaction';
import { applyGemsToEffect } from './gemEngine';
import { stripConditionalAttrSegments } from './statSources';
import { parseAllItemCommands } from './stateParser';

// 历史峰值每跨三级只兑现一条。模型漏写旧词缀时原样保留，超量和同名重复不占额。
function settleAffixes(previous: string, reply: unknown, due: number) {
  const entries = splitAffixEntries(previous);
  const keyOf = (line: string) => line.match(/^[【\[]([^】\]]+)[】\]]/)?.[1] ?? line.split(/[:：]/, 1)[0];
  const key = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
  const slots = new Map(entries.map((s, i) => [key(keyOf(s)), i]));
  const additions = new Map<string, string>();
  for (const raw of splitAffixEntries(reply)) {
    const line = raw.replace(/[；，;,\s]+$/u, '');
    const match = line.match(/^(?:[【\[]([^】\]\n]+)[】\]]\s*[:：]?|([^:：\n]+)[:：])\s*(.+)$/s);
    if (!match) continue;
    const name = (match[1] || match[2]).trim();
    const detail = match[3].trim();
    if (!name || !/[\p{L}\p{N}]/u.test(detail) || /^(无|暂无|略|待定|null|undefined)$/i.test(detail)) continue;
    const id = key(name), index = slots.get(id);
    const text = '【' + name + '】：' + detail;
    if (index !== undefined) entries[index] = text;
    else if (!additions.has(id) && additions.size < due) additions.set(id, text);
  }
  if (additions.size < due) throw Error('本次应新增 ' + due + ' 条词缀，仅收到 ' + additions.size + ' 条有效新词缀。进度已保留，可重试。');
  return [...entries, ...additions.values()].join('\n');
}

// 旧装备可能把常驻数值直接附在 effect 末尾。强化只刷新描述，数值始终来自原件。
// 沿用属性面板的条件分段边界，不能把“触发后；智力+6”拆成常驻加成。
function settleEffect(item: InventoryItem, proposed: string) {
  const gems = /【镶嵌加成[：:][^】]*】/gu;
  const original = String(item.effect ?? '');
  const cached = original.match(gems) ?? [];
  const old = original.replace(gems, '').trim();
  const next = proposed.replace(gems, '').trim();
  const numeric = (s: string) => /\p{Nd}/u.test(s.normalize('NFKC'));
  const preserved = old.split(/\n+|(?<=。)|(?=【)/u).map(s => s.trim()).filter(numeric).map(line => {
    if (stripConditionalAttrSegments(line) !== line) return line;
    // 只移除数值前可替换的独立描述。连写的数值串和有条件的旧句整体保留。
    const first = line.search(/\p{Nd}/u);
    const prefix = line.slice(0, first);
    const start = Math.max(prefix.lastIndexOf('；'), prefix.lastIndexOf(';'));
    return start < 0 ? line : line.slice(start + 1).trim();
  });
  const blocked = numeric(next);
  const prose = !blocked ? next : next.split(/[；;，,、。\n]/u)
    .map(s => s.trim()).filter(s => s && !numeric(s)).join('；');
  // 换行隔开新描述与原有效果，避免“触发”等词将下一行原有常驻属性变为条件属性。
  const base = prose ? [prose, ...preserved].join('\n') : old;
  const legacy = !Array.isArray(item.gems) && cached.length > 0;
  const effect = !proposed ? item.effect : legacy
    ? [base, ...cached].filter(Boolean).join(' ') : applyGemsToEffect(base, item.gems ?? []);
  return { effect, kept: preserved.length > 0, blocked, legacy };
}

export function createEquipmentUpgrade(setItemPhaseLog: Dispatch<SetStateAction<string>>) {
  let logSequence = 0;
  /* ─── 装备强化·收尾刷装备（主角停止强化时调一次，仅对净涨了强化等级的那件）───
     读装备整张卡 + 旧→新强化等级，让 AI 每跨 3 级加 1 条词缀、并刷新效果。
     AI 只吐 <upstore> updateItem，复用现有解析；只允许写本件装备的两项字段。*/
  async function runEnhanceFinalizePhase(args: { itemId: string; startLevel: number; newLevel: number; tendency?: string }): Promise<{ ok: boolean; changed: boolean; error?: string }> {
    const it = useItems.getState().items.find((x) => x.id === args.itemId);
    if (!it) return { ok: false, changed: false, error: '物品不存在' };
    const live = captureBackground();
    const session = useEnhance.getState().session;
    const base = it.affixLevel ?? (session?.itemId === it.id ? session.startMax : 0);
    const peak = it.maxEnhanceLevel ?? it.enhanceLevel ?? 0;
    const stale = { ok: false, changed: false, error: '本次强化已失效，请重新检查装备。' };
    if (!live() || !canSelectEquipment(it) || it.quantity !== 1 || args.startLevel !== base || args.newLevel !== peak ||
        Math.floor(peak / 3) <= Math.floor(base / 3)) return stale;
    const lockedLevel = it.enhanceLevel ?? 0;   // 收尾前的"当前实际等级"（可能因降级低于峰值）——词缀按峰值生成，但等级保持此值
    const chain = manufacturingChain('enhance');
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const why = !chain[0]?.baseUrl ? '接口地址(baseUrl)为空' : 'API Key 为空';
      console.warn(`[Enhance] 收尾跳过·未发请求：${why}`);
      return { ok: false, changed: false, error: '未配置接口。请在「变量管理 → 装备强化」选择共享接口，或配置正文接口。' };
    }

    const addAffix = Math.max(0, Math.floor(args.newLevel / 3) - Math.floor(Math.max(0, args.startLevel) / 3));
    const card = [
      `itemId: ${it.id}`,
      `名称: ${it.name}`,
      `分类: ${it.category}${it.subType ? ' / ' + it.subType : ''}`,
      `品质(gradeDesc): ${it.gradeDesc || '—'}`,
      `强化峰值: 历史最高 +${args.startLevel} → +${args.newLevel}（词缀按历史最高等级生成；当前实际等级 +${lockedLevel}，降级不影响已有词缀）`,
      `本次强化档数 N=${addAffix}（每 3 级 1 档）：先把已有词缀威力按 ${addAffix} 档上调变强，再新增 ${addAffix} 条全新词缀（每条「【名】：触发+作用」自带说明，**贴合装备主用途、类型多样不只伤害**）；effect 是**非数值特殊性质描述**(对持有者的定性影响)、不写数值不出现词缀名；数值由系统/combatStat 处理`,
      args.tendency && `★【玩家指定的生成方向·最高优先·务必紧扣】：「${args.tendency}」——本次新增/强化的词缀与效果都要朝这个方向走（例：「攻击类」→给斩击破甲连击增伤系；「辅助类」→给增益光环治疗减控系；「挖矿类/采集类」→给采掘提速·产量·矿脉探测系；「隐匿类」→给潜行·消音·感知规避系）。仍要符合装备本身性质，且 effect 仍只写非数值的特殊性质描述（不写数值/不出现词缀名）。`,
      `装备属性成长系数: ${growthCoef(it.gradeDesc, it.score)}（品级×评分得出；越高 → 新词缀/效果越强、攻防增幅越大、越有传说感）`,
      it.combatStat && `当前攻防(combatStat): ${it.combatStat}`,
      it.requirement && `装备需求: ${it.requirement}`,
      it.affix && `现有词缀(affix): ${it.affix}`,
      it.effect && `现有效果(effect): ${it.effect}`,
      it.appearance && `现有外观(appearance): ${it.appearance}`,
      it.intro && `现有简介(intro): ${it.intro}`,
      it.score && `现有评分(score): ${it.score}`,
    ].filter(Boolean).join('\n');

    const token = ++logSequence;
    let lastMessage = '';
    const report = (message: string) => {
      if (!live() || logSequence !== token) return;
      lastMessage = message;
      setItemPhaseLog(message);
    };
    const clear = () => {
      if (logSequence === token) setItemPhaseLog(previous => previous === lastMessage ? '' : previous);
    };
    live.signal.addEventListener('abort', clear, { once: true });
    report(`✨ 强化收尾：刷新「${it.name}」+${args.newLevel}…`);
    const responseCheck = generationScope();
    let traceId: number | undefined;
    try {
      const system = ENHANCE_FINALIZE_RULE + '\n' + ITEM_EXACT_REF_RULE + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX);
      const user = `# 待刷新的强化装备\n${card}\n\n请按【装备强化·收尾刷新铁则】，输出这件装备强化到 +${args.newLevel} 后的 <upstore> updateItem 指令`
        + `（${addAffix > 0 ? `档数 N=${addAffix}：**先**把已有每条词缀威力按 ${addAffix} 档上调变强，**再**新增 ${addAffix} 条各不相同的全新词缀（每条「【名】：触发+作用+持续」自带说明、**禁止只写词缀名**，**且贴合装备主用途、绝不只给伤害类**）；effect 是**非数值的特殊性质描述**(对持有者的定性影响/特质，数值归 combatStat、**不写数值/不出现词缀名/不复述词缀**)；保留 effect 里的【镶嵌加成】不动` : '本次未跨过 3 级整数倍，可不动词缀/效果（攻防/评分/外观/简介已由系统处理）'}）。只输出这一条 updateItem，只改 affix 和 effect。`;
      const response = responseCheck.watch(await apiChatFallback(chain, [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ], { promptTask: 'equipUpgrade', requireContent: true, timeoutMs: 120000, signal: live.signal }));   // 与 NPC/物品演化一致：用接口自带额度（apiChatFallback 已统一带 stream:true，假流式模型也能用）；2 分钟超时防挂起
      traceId = response.traceId;
      const inventory = useItems.getState().items;
      if (!live() || inventory.find(x => x.id === it.id) !== it) {
        reviewProduct(traceId, '装备或存档已变化，未写入强化结果。');
        return stale;
      }
      // 只收本件装备的词缀与效果，模型额外返回的货币、背包、世界等更新都不执行。
      const commands = parseAllItemCommands(productReply(response.content, '强化收尾')).flatMap(command => {
        if (command.type !== 'updateItem' || !command.data) return [];
        const { data } = command;
        const name = data.name ?? data.itemName ?? data['1'];
        if ((name && name !== it.name) || (data.itemId ? data.itemId !== it.id :
          name !== it.name || inventory.filter(i => i.name === name).length !== 1)) return [];
        const patch = data.patch ?? data;
        const effect = flattenAiText(patch.effect ?? patch['4']).trim();
        if (!patch.affix && !effect) return [];
        return [{ affix: patch.affix, effect }];
      });
      if (commands.length !== 1) throw Error('需返回本件装备的一条强化结果，进度已保留，可重试。');
      const affix = settleAffixes(it.affix ?? '', commands[0].affix, addAffix);
      const { effect, kept, blocked, legacy } = settleEffect(it, commands[0].effect);
      runStateTransaction('强化收尾', () => {
        useItems.getState().updateItem(it.id, { affix, effect, affixLevel: peak });
        const cur = useItems.getState().items.find(x => x.id === it.id);
        if (!cur || cur.affix !== affix || cur.effect !== effect || cur.affixLevel !== peak) {
          throw Error('装备词缀未完成写入，进度已保留，可重试。');
        }
      });
      reviewProduct(traceId,
        `按峰值 +${base} → +${peak} 结算 ${addAffix} 档，装备当前强化等级保留 +${lockedLevel}。`,
        `已核对本件装备的更新，新增 ${addAffix} 条词缀，共 ${splitAffixEntries(affix).length} 条。`,
        kept || blocked ? (kept ? '已保留原有效果中的数值。' : '') + (blocked ? '未采用回复中的数值片段。' : '') : '',
        (legacy ? '已保留旧档镶嵌加成。' : `装备镶嵌 ${it.gems?.length ?? 0} 颗宝石，${commands[0].effect ? '已按原镶嵌重算效果' : '沿用原有效果'}。`) + '词缀和效果已写入。');
      report(`✓ 强化收尾完成：「${it.name}」+${peak}`);
      return { ok: true, changed: true };
    } catch (e) {
      responseCheck.fail(e);
      reviewProduct(traceId, `跨过 ${addAffix} 档，应新增 ${addAffix} 条词缀。此次收尾未完成，进度已保留。`);
      const error = manufacturingError(e);
      report('⚠ 强化收尾失败：' + error);
      return { ok: false, changed: false, error };
    } finally {
      live.signal.removeEventListener('abort', clear);
      if (live()) setTimeout(() => { if (live()) clear(); }, 6000);
    }
  }

  /* ─── 装备强化·老板吐槽（点立绘触发；读会话实况，返回符合性格的一两句话，纯氛围不改状态）─── */
  async function enhanceBanter(): Promise<string> {
    const live = captureBackground();
    if (!live()) return '';
    const E = useEnhance.getState();
    const sess = E.session;
    const boss = E.settings.bosses.find((b) => b.id === E.settings.selectedBossId) ?? E.settings.bosses[0];
    if (!boss) return '';
    const chain = manufacturingChain('enhance');
    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) return '未配置接口。请在「变量管理 → 装备强化」选择共享接口，或配置正文接口。';

    const it = sess ? useItems.getState().items.find((x) => x.id === sess.itemId) : null;
    const lv = it?.enhanceLevel ?? sess?.curLevel ?? 0;
    const stage = stageFromLevel(lv);
    // 分阶段语气：随强化进度逐级升级；女老板走勾引线、男老板走挑衅/劝退线
    const FEMALE_TONE: Record<number, string> = {
      1: '【本阶段·正常交流】礼貌、亲和、专业地正常交流，给点强化建议或打气。',
      2: '【本阶段·诱惑勾引】开始暧昧撩拨：抛媚眼、话里带钩，用亲昵与若有若无的身体暗示，诱导主角继续强化、多花钱。',
      3: '【本阶段·露骨勾引】毫不掩饰地大胆调情：贴近、放浪，把强化的刺激与情欲绑在一起，言语直白挑逗、极力撩拨。',
      4: '【本阶段·放飞自我·成人向】彻底放飞，说露骨、私密、充满性暗示与挑逗的荤话（尺度对标角色私密信息），毫不收敛地勾引调情。',
    };
    const MALE_TONE: Record<number, string> = {
      1: '【本阶段·平常交流】爽朗、平常地交流，偶尔憨厚地祝你好运。',
      2: '【本阶段·挑衅】用激将、轻蔑、嘲讽——看不起主角的手气与胆量，挑衅他敢不敢继续。',
      3: '【本阶段·鼓励并劝收手】语重心长，既鼓励又劝主角见好就收（"这把够了，别再赌了"），怕他血本无归。',
      4: '【本阶段·难以置信】被主角的强化结果彻底震惊——瞠目结舌、连连惊叹、不敢相信。',
    };
    const tone = (boss.gender === '女' ? FEMALE_TONE : MALE_TONE)[stage];
    // 该老板的【独立可编辑对话预设】优先；留空则回退「性格 + 默认阶段语气」
    const preset = (boss.banterPreset || '').trim();
    const styleBlock = preset
      ? `【该强化师·对话预设（设计其说话风格，请严格遵循）】\n${preset}`
      : `性格: ${boss.persona}\n${tone}`;
    const OUT: Record<string, string> = { success: '刚成功', crit: '刚暴击跳级', guaranteed: '刚靠保底必成', fail: '刚失败', downgrade: '刚失败还降了级', reset: '强化刚归零（掉回+0）', destroy: '装备刚分解爆了' };
    const lines = [
      `强化师: ${boss.name}（${boss.gender || '?'}）`,
      `当前阶段: 第 ${stage} 阶段（共 4 阶，随强化等级升级，预设里如有分阶段说明请按此阶段）`,
      it ? `正在强化: ${it.name}（${it.gradeDesc || '—'}），当前强化等级 +${lv}` : '主角还没选要强化的装备',
      sess ? `本轮战况: 成功${sess.success}次 / 失败${sess.fail + sess.downgrade}次 / 爆装${sess.destroy}次，已砸进 ${sess.spent.toLocaleString()} 乐园币` : '',
      sess?.lastOutcome ? `刚刚的结果: ${OUT[sess.lastOutcome] ?? sess.lastOutcome}` : '',
      `垫子计数: ${Math.min(E.pity, PITY_THRESHOLD)}/${PITY_THRESHOLD}（爆装攒满必成，还差 ${Math.max(0, PITY_THRESHOLD - E.pity)} 次爆装触发保底）`,
    ].filter(Boolean).join('\n');

    const { content, traceId } = await apiChatFallback(chain, [
      { role: 'system', content: ENHANCE_BANTER_RULE },
      { role: 'user', content: `【强化实况】\n${lines}\n\n${styleBlock}\n\n以「${boss.name}」本人的身份，**严格按上面的对话预设、并贴合「当前阶段」**，对正在强化的主角说一两句话。` },
    ], { promptTask: 'equipBanter', requireContent: true, timeoutMs: 30000, signal: live.signal });
    if (!live() || useEnhance.getState().session !== sess || useEnhance.getState().settings !== E.settings) {
      reviewProduct(traceId, '强化会话已变化，本次对白已丢弃。');
      return '';
    }
    const line = (content || '').replace(/^[「『"'\s]+|[」』"'\s]+$/g, '').trim();
    reviewProduct(traceId, `强化 +${lv}，第 ${stage} 阶段对白共 ${line.length} 字符，不改变装备或余额。`);
    return line;
  }
  return { runEnhanceFinalizePhase, enhanceBanter };
}
