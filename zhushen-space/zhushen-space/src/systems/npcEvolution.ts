import type { EvolutionContext as AutoSchedule } from './evolutionSchedule';
import { activeNpcFocus, npcBatchBlocks, npcFocusJobs } from './npcBatch';
import { resolveNpcPresence, type Presence } from './npcPresence';
import { useNpc } from '../store/npcStore';
import { PRIVATE_ARCHIVE_FIELDS } from './privateArchive';
import { setNpcPreferredOwners, isRealNpc } from './stateApply';
import { npcChatCompletion, serializeNpcSnapshot, getNpcApi } from './npcEvolutionHelpers';
import { settleNpcEntry, settleNpcReply, settleNpcRefresh, settleNpcKits } from './npcSettlement';
import { applyNarrativeAttrs, autoGenMissingAttrs, ensureNpcLuck, ensureNpcVitalsCap } from './narrativeVitals';
import { NPC_SINGLE_TARGET_RULES, useNpcEvo } from '../store/npcEvoStore';
import { retryNpcEvolution, runNpcQueue } from './evolutionSafety';
import { apiLogFailure } from './apiLog';
import { runStateTransaction, StateTransactionError } from './stateTransaction';
import { useMisc } from '../store/miscStore';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { AFFIX_EFFECT_RULE } from '../promptRules';
import { reconcileNewNpcNames } from './npcNameGuard';
import { reportGenerationFailure, reportGenerationRepair } from './generationDiagnostics';
import { parseNpcScene, sceneInstruction } from './npcScene';
import { isPetLike } from './petEvolution';
import { readNpcReply, type NpcReplyScope } from './npcReply';
import { bindEvolutionWorld, parseEvolutionJson, type EvolutionContext, type EvolutionGuard } from './evolutionRequest';
import { currentWorldPeakTier } from './evolutionWorldLore';
import { sceneRules, buildGrowthGuardCtx, buildNpcPhaseSystemPrompt, npcPrivateArchivePrompt } from './npcEvolutionPrompts';
import { availableNpc, computeFocusList, gateFocusIds, maybeAskCleanup, maybePurgeDead } from './npcEvolutionRoster';
import type { createNpcShortCommands } from './npcShortCommands';

const firstArchive = '新建女性人形 NPC 时，在本次 <upstore> 的同一编号下填写全部 ' +
  PRIVATE_ARCHIVE_FIELDS.length + ' 项私密档案。逐人核对后再结束回复，缺项会使本次建档失败。';

/* 刷新物品 owner 重定向优先目标：本轮新建 + 在场真实 NPC（最近优先）*/
export function refreshNpcPreferredOwners(created?: Set<string>) {
  const npcSt = useNpc.getState();
  setNpcPreferredOwners([
    ...(created ?? new Set<string>()),
    ...Object.values(npcSt.npcs)
      .filter((r) => r.onScene && isRealNpc(r))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((r) => r.id),
  ]);
}

// 预算用尽不触发重试或错误告警。队列仍要区分“没有执行”和“明确无变化”。
class NpcBudgetStop extends Error {}
function reserve(schedule: AutoSchedule | undefined, purpose: string) {
  if (schedule && !schedule.take('npc', purpose)) throw new NpcBudgetStop();
}

interface NpcContext extends EvolutionContext {
  eventBook?(turn?: number): import('./turnSettlement').TurnSettlement;
  setNpcPhaseLog(message: string): void;
  setNpcPhaseRunning(value: boolean): void;
  setCleanupNpcs(rows: { id: string; name: string }[]): void;
  applyNpcShortCommands: ReturnType<typeof createNpcShortCommands>['applyNpcShortCommands'];
}

export function createNpcEvolution(ctx: NpcContext) {
  const { currentTurn, evolutionTurn, setNpcPhaseLog, setNpcPhaseRunning, setCleanupNpcs, applyNpcShortCommands } = ctx;

  // 每个请求保留自己的回复编号，避免并发时把甲的报错和乙的原文拼在一起。
  async function requestNpc<T>(
    system: string, user: string, label: string, feature: 'npc' | 'group' | 'gear',
    guard: EvolutionGuard, schedule: AutoSchedule | undefined, apply: (reply: string, repair: (notes: string[]) => void) => T,
    scope?: NpcReplyScope,
  ) {
    let reply: string | undefined, traceId: number | undefined;
    const repair = (notes: string[]) => reportGenerationRepair(traceId, notes);
    const send = async () => {
      reserve(schedule, label);
      reply = await npcChatCompletion(system, user, feature, guard.signal, id => { traceId = id; }, label);
      return scope ? readNpcReply(reply, label, scope, repair) : reply;
    };
    try {
      const text = feature === 'gear' ? await send()
        : await retryNpcEvolution(send, useNpcEvo.getState().settings.scheduling.retryCount ?? 0, guard.current);
      if (!guard.current()) throw new DOMException(label + '已过期', 'AbortError');
      return apply(text, repair);
    } catch (error) {
      if (!(error instanceof NpcBudgetStop) && guard.current() && reply !== undefined) {
        reportGenerationFailure({ label, reply, error, traceId });
      }
      throw error;
    }
  }

  // 正式演化的预设和用户消息使用同一份完整正文，避免漏掉长文开头的登场、交接与伤势。
  /* 手动单人刷新始终锁定原目标。自动调度只让一个任务兼管本轮场景。 */
  async function runNpcEvolutionForTarget(charId: string, narrative: string, createdIds: Set<string>, guard = evolutionTurn(),
    schedule?: AutoSchedule, withScene = false): Promise<number> {
    const { settings } = useNpcEvo.getState();
    const before = useNpc.getState().npcs;
    const recForSelf = before[charId];
    if (!guard.current() || (charId && (!availableNpc(recForSelf) || (recForSelf.isDead && settings.scheduling.skipDead !== false))))
      throw new DOMException('NPC 已离开演化名单', 'AbortError');
    const entries = withScene ? settings.entries.filter(e => !NPC_SINGLE_TARGET_RULES.has(e.name)) : settings.entries;
    const systemPrompt = buildNpcPhaseSystemPrompt(entries, narrative, charId || undefined, createdIds, undefined, undefined, withScene)
      + (withScene ? '\n' + sceneRules() + '\n' + sceneInstruction(before, charId || 'new') : '')
      + npcPrivateArchivePrompt(recForSelf ? [recForSelf] : [], narrative, withScene);
    const needSelf = !!(recForSelf && recForSelf.background && !recForSelf.selfNarration);   // 门控：已有背景但还没自述 → 本轮一并生成
    const needPrinciples = !!(recForSelf && recForSelf.background && !recForSelf.principles); // 门控：缺原则底线 → 一并生成
    const needSample = !!(recForSelf && recForSelf.background && !recForSelf.sampleLines);    // 门控：缺范例台词 → 一并生成
    const needLife = !!(recForSelf && recForSelf.background && recForSelf.selfNarration && !recForSelf.lifeStory);  // 门控：成长小传（错开一回合，见 buildNpcPhaseSystemPrompt）
    const extraGen: string[] = [];
    if (needSelf) extraGen.push(`<自述 id="${charId}">`);
    if (needPrinciples) extraGen.push(`<原则底线 id="${charId}">`);
    if (needSample) extraGen.push(`<范例台词 id="${charId}">`);
    if (needLife) extraGen.push(`<小传 id="${charId}">`);
    const genInstr = extraGen.length ? `，并按系统提示为该角色生成 ${extraGen.join('、')} 块` : '';
    const scope = withScene ? '同时核对进出并建立完整的新人物档案' : '禁止更新其他角色';
    const userContent = '# 本轮正文\n' + narrative + '\n\n---\n' +
      (charId ? '为角色 ' + charId + ' 输出变化，' : '') + scope + genInstr +
      '。只输出 <state> 与 <upstore> 指令及点名的附加块。无变化输出空标签。' + (withScene ? firstArchive : '');
    const label = charId ? 'NPC ' + charId + ' 重点演化' : 'NPC 新人物演化';
    return requestNpc(systemPrompt, userContent, label, 'npc', guard, schedule, reply => {
      const records = useNpc.getState().npcs;
      const live = records[charId];
      if (charId && (!availableNpc(live) || live.name !== recForSelf.name || !!live.isDead !== !!recForSelf.isDead)) {
        throw new DOMException('NPC 更新已过期', 'AbortError');
      }
      const result = settleNpcReply({
        ...(charId ? { kind: 'focus' as const, id: charId } : { kind: 'all' as const, inScope: () => false, refresh: () => {} }),
        turn: guard.turn, reply, observed: before, scene: withScene ? parseNpcScene(reply, before, records) : undefined,
        growth: buildGrowthGuardCtx(reply, narrative), shortCommands: applyNpcShortCommands, panel: ctx.eventBook?.(guard.turn).panelGuard(narrative),
      });
      if (withScene) refreshNpcPreferredOwners(result.created);
      return result.total;
    }, { before, narrative, target: charId, scene: withScene });
  }

  async function runNpcBatch(ids: string[], narrative: string, guard: EvolutionGuard, schedule?: AutoSchedule) {
    const { settings } = useNpcEvo.getState();
    const before = useNpc.getState().npcs;
    const targets = ids.map(id => before[id]);
    const entries = settings.entries.filter(e => !NPC_SINGLE_TARGET_RULES.has(e.name));
    const system = buildNpcPhaseSystemPrompt(entries, narrative, undefined, undefined, undefined, targets)
      + npcPrivateArchivePrompt(targets, narrative, false)
      + '\n【同场分段规则】在一次回复中依次处理 ' + ids.join('、') + '。以上单人规则逐段适用。每个 <npc id="编号"> 段内只可更新对应角色，读该角色现有档案，禁止新建角色、改动主角或其他人。属性与状态赋值放在 <state>，增删指令放在 <upstore>，技能只做有依据的增量更新。每段都要闭合标签。';
    const user = [
      targets.map(serializeNpcSnapshot).join('\n\n'), '# 本轮正文', narrative,
      '仅更新以上在场角色，分开判断其知情范围。每人必须返回一段，段内只写该编号的变化。无变化保留空标签。严格按以下结构输出，不要追加解释。',
      ids.map(id => '<npc id="' + id + '"><state></state><upstore></upstore></npc>').join('\n'),
    ].join('\n');
    await requestNpc(system, user, 'NPC 合并演化', 'group', guard, schedule, reply => {
      const blocks = npcBatchBlocks(reply, ids);
      runStateTransaction('NPC 同场演化', () => {
        for (const id of ids) {
          const block = blocks.get(id)!;
          settleNpcReply({
            kind: 'focus', turn: guard.turn, id, reply: block, observed: before,
            growth: buildGrowthGuardCtx(block, narrative), shortCommands: applyNpcShortCommands, panel: ctx.eventBook?.(guard.turn).panelGuard(narrative),
          });
        }
      });
    }, { before, narrative, batch: ids });
  }

  /* 策略 B 保留逐人预算、并发和可靠名册的批量路径。 */
  async function runNpcFocusEvolution(narrative: string, guard: EvolutionGuard,
    schedule?: AutoSchedule, presence?: Presence) {
    const createdIds = new Set<string>();
    try {
      const { turn, current } = guard;
      const sched = useNpcEvo.getState().settings.scheduling;
      let focusIds = computeFocusList(createdIds, turn, narrative);
      // 演化预筛 Gate（借鉴 SoulLink·默认 off）：先裁掉「在场但本轮无实际变化」的目标，再套每回合上限
      const roster = useNpc.getState().npcs;
      if (presence) {
        focusIds = activeNpcFocus(focusIds, roster, presence, sched, turn);
      } else {
        focusIds = await gateFocusIds(focusIds, narrative, createdIds, turn, current, () => {
          if (!schedule) return true;
          if (schedule.remaining() <= focusIds.length) {
            schedule.skip('npc', '额度优先留给正式演化，跳过额外模型预筛');
            return false;
          }
          return schedule.take('npc', 'NPC 演化预筛');
        });
      }
      if (!current()) return;
      const matches = (id: string) => {
        const live = useNpc.getState().npcs[id];
        return availableNpc(live) && live.name === roster[id]?.name && live.ownerId === roster[id]?.ownerId &&
          (!live.isDead || sched.skipDead === false);
      };
      focusIds = focusIds.filter(matches);
      // 每回合最多演化几个（0=不限）
      if ((sched.modelPerTurnLimit ?? 0) > 0) focusIds = focusIds.slice(0, sched.modelPerTurnLimit);
      console.log('[NPC] 重点演化列表:', focusIds.join(', ') || '（空）');
      if (focusIds.length === 0) {
        if (!presence) {
          const changes = await runNpcEvolutionForTarget('', narrative, createdIds, guard, schedule, true);
          setNpcPhaseLog(changes ? '✓ NPC 演化完成：本轮新增或更新了人物' : '✓ NPC 演化完成：本轮无变化');
          return true;
        }
        setNpcPhaseLog('✓ NPC 演化完成：本轮无目标');
        return false;
      }

      const jobs = npcFocusJobs(focusIds, roster, presence);
      const skipped = new Set<string>();
      let done = 0;
      const conc = Math.max(1, sched.concurrency || 2);
      const { failed } = await runNpcQueue([...jobs.keys()], conc, current, async (id, mayWrite) => {
        const ids = jobs.get(id)!;
        done += ids.length;
        setNpcPhaseLog('NPC 调度中 ' + done + '/' + focusIds.length + '…');
        const live = () => mayWrite() && ids.every(k => matches(k) && (ids.length === 1 || useNpc.getState().npcs[k].onScene));
        if (!live()) throw new DOMException('NPC 已离开演化名单', 'AbortError');
        try {
          if (schedule?.remaining() === 0) reserve(schedule, 'NPC 重点演化');
          if (ids.length > 1) await runNpcBatch(ids, narrative, { ...guard, current: live }, schedule);
          else await runNpcEvolutionForTarget(id, narrative, createdIds, { ...guard, current: live }, schedule, !presence && id === focusIds[0]);
        } catch (e) {
          if (e instanceof NpcBudgetStop) skipped.add(id);
          else if (current()) console.warn('[NPC] ' + ids.join('、') + ' 演化失败', apiLogFailure(e));
          throw e;
        }
      });
      if (!current()) return false;
      const failedIds = failed.filter(id => !skipped.has(id)).flatMap(id => jobs.get(id)!);
      const deferred = [...skipped].reduce((n, id) => n + jobs.get(id)!.length, 0);
      const success = focusIds.length - failedIds.length - deferred;
      const status = [
        failedIds.length && '失败 ' + failedIds.length + ' 人（' + failedIds.slice(0, 4).map(id => roster[id].name || id).join('、') + '）',
        deferred && '额度不足，待核对 ' + deferred + ' 人',
      ].filter(Boolean).join('，');
      setNpcPhaseLog(status ? '⚠ NPC 更新成功 ' + success + '/' + focusIds.length + '，' + status
        : '✓ NPC 演化完成：' + success + ' 个目标');
      runStateTransaction('NPC 延迟清理', () => maybePurgeDead(turn));
      maybeAskCleanup(turn, setCleanupNpcs);
      return !failed.length;
    } catch (e: any) {
      if (e instanceof StateTransactionError) throw e;
      if (!guard.current()) return;
      if (e instanceof NpcBudgetStop) { setNpcPhaseLog('NPC 演化额度已用尽，可手动重算'); return false; }
      console.error('[NPC] 调度演化失败:', e?.message ?? e);
      setNpcPhaseLog(`⚠ NPC 更新失败：${String(e?.message ?? '').slice(0, 60)}`);
    }
  }

  async function runNpcPipelineB(narrative: string, schedule?: AutoSchedule) {
    const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), 'npc'));
    setNpcPhaseRunning(true);
    setNpcPhaseLog('NPC 演化处理中…');
    const roster = useNpc.getState().npcs;
    const sched = useNpcEvo.getState().settings.scheduling;
    const local = schedule?.smart && sched.targetMode === 'auto'
      ? resolveNpcPresence(schedule.presence, schedule.latest, roster) : undefined;
    const presence = local && new Map([...local].filter(([id]) => availableNpc(roster[id]) && !roster[id].isDead));
    try {
      if (!guard.current()) return;
      // 已知人物的正文信号可直接落地，不占演化额度；新人物或不可靠名册由首个演化回复处理。
      if (presence) {
        const entries: { id: string; type: 'reentry' }[] = [], exits: { id: string }[] = [];
        for (const [id, kind] of presence) {
          if (kind === 'enter') entries.push({ id, type: 'reentry' });
          if (kind === 'exit') exits.push({ id });
        }
        if (entries.length || exits.length) {
          settleNpcEntry({ entries, exits }, guard.turn, { narrative, worldPeakTier: currentWorldPeakTier() },
            () => applyNarrativeAttrs(narrative));
          refreshNpcPreferredOwners();
        }
      }
      const complete = await runNpcFocusEvolution(narrative, guard, schedule, presence);
      if (!guard.current()) return;
      settleNpcRefresh(guard.turn, 'focus', () => {
        applyNarrativeAttrs(narrative);
        autoGenMissingAttrs();
        ensureNpcLuck();
        ensureNpcVitalsCap();
      });
      if (complete) schedule?.applied('npc');
      if (complete || presence) await backfillNpcStarterKits(guard, schedule, presence);
      // 逐人事务互相独立。即使某个目标失败，前面已写入的人物也要随手动重算一起保存。
      return guard.current() && useNpc.getState().npcs !== roster;
    } catch (e) {
      if (e instanceof StateTransactionError && guard.current()) setNpcPhaseLog('⚠ ' + e.message);
      throw e;
    } finally {
      if (guard.latest()) {
        setNpcPhaseRunning(false);
        setTimeout(() => { if (guard.latest()) setNpcPhaseLog(''); }, 8000);
      }
    }
  }

  // 初次物资单独按需补给，不再依赖其他演化阶段的先后顺序。
  const NPC_KIT_STORAGE_N = 4;   // 初始储物件数（储存空间，可多给；穿戴装备改按身份强弱在提示词里分档发放）
  /* 给"在场、真实、且尚未发放过家当"的 NPC 由 AI **读其身份/职业/年龄/所处世界后**生成贴合人物的初始装备+储物
     （完整固定格式，与主角同标准）。彻底取代旧的"固定池随机发放"——避免给学生发军刺/战术装备这类离谱情况。
     仅在本轮有效回复落地时标记 kitDone，迟到的请求不能占掉下轮补给。 */
  async function backfillNpcStarterKits(guard: EvolutionGuard, schedule?: AutoSchedule, presence?: Presence) {
    const npc = useNpc.getState();
    const M = useMisc.getState();
    const allowEquip = useSettings.getState().allowAutoEquipNpc;
    const needGear = /装备|交易|武器|护甲|武装|搜身|翻找|行囊|背包|出手|战斗|交手|拔[剑刀]|攻击|开战|交换|购买|出售|随身物品|查看.{0,6}(?:物品|物资)/;
    const relevant = !presence || needGear.test(schedule?.latest ?? '');
    const targets = Object.values(npc.npcs).filter((r) => {
      if (!availableNpc(r) || isPetLike(r) || r.isDead || !r.onScene || !r.name || r.name === r.id || r.kitDone || r.items?.length) return false;
      if (!presence) return true;
      const kind = presence.get(r.id);
      return relevant && (kind === 'stay' || kind === 'enter');
    }).slice(0, 8);
    if (!targets.length) return;
    if (schedule && schedule.remaining() <= 1 && !needGear.test(schedule.latest)) {
      schedule.skip('npc', '额度优先留给正式演化，延后补充初始装备');
      return;
    }
    const eligible = new Map(targets.map(r => [r.id, r.name]));
    const worldName = M.worldName || '轮回乐园';
    const list = targets.map((r) =>
      `${r.id} | 姓名:${r.name} | 性别:${r.gender || '?'} | 阶位等级:${r.realm || '?'} | 身份/职业:${r.profession || r.title || '?'} | 年龄:${r.age || '?'} | 背景:${(r.background || '').replace(/\s+/g, ' ').slice(0, 60)}`,
    ).join('\n');
    const sys = `你是"轮回乐园·NPC 初始物资"生成器。为下列 NPC 各生成**严格贴合其身份/职业/年龄/所处世界**的随身装备与储物。
- **必须先读懂每个 NPC 是什么人，再据此发物**：学生→课本/手机/校服/零食；上班族→公文包/工牌/西装；医生→医疗箱/手术刀/白大褂；士兵/战士→制式武器/战术护甲；街头混混→匕首/香烟；法师→法杖/魔导书；贵族→华服/首饰。**严禁给普通学生、平民、文职这类非战斗人物发军刺、军用武器、战术装备**——那是离谱错误。
- 所处世界=「${worldName}」，物品的风格/科技必须符合该世界（现代/校园/科幻/奇幻/末世等）。
- **可穿戴装备按身份/强弱给、宁少勿多**：平民/学生/杂兵/弱者 0~1 件(且多为日常衣物，绝不塞满身)，普通战斗者 1~2 件，精英 2~3 件，首领/强者/贵族才 3~5 件成套；**严禁给新手/平民/杂兵堆满装备**。每个 NPC 另给约 ${NPC_KIT_STORAGE_N} 件储物(随身杂物/消耗品/纪念品/钱袋等，储存空间可适当多给)。无战斗力的平民：装备位用**日常衣物/便服/制服**充当(category=防具)、武器可省或用日常工具，攻防可低或留空；品质(gradeDesc)按其身份与阶位给(平民多为白/绿色)。
- **完整固定格式、与主角物品同标准、不准偷懒**：每件给 name/category(武器/防具/饰品/消耗品/材料/工具/重要物品/特殊物品/其他物品)/subType(类型细分)/gradeDesc(颜色品质)/combatStat(装备攻防,平民可低/无)/durability(耐久)/requirement(装备需求)/affix(词缀)/score(评分)/effect(效果)/intro(简介)/appearance(**逐部件外观,必填不可空**)；武器另加 killCount。
- equip 每件给 equipSlot：武器→weapon:main，外衣/战甲/外套→armor:upper，**内衬/衬衣/打底→armor:inner**，头→armor:head，下装→armor:lower，鞋→armor:feet，手套→armor:hands，护臂/臂铠/护腕→armor:arms，肩→armor:shoulder，腰带→armor:belt，饰品→accessory:#1 等（按部位对号入座，别都堆 upper）。
只输出 JSON：{"kits":[{"npcId":"C1","equip":[{...固定格式字段, "equipSlot":"..."}],"storage":[{...固定格式字段}]}]}
${AFFIX_EFFECT_RULE}`;
    const user = `世界：${worldName}\nNPC 列表：\n${list}\n\n请为每个 NPC 生成贴合其身份的初始装备+储物（完整固定格式，别给学生/平民发军用装备）。`;
    try {
      await requestNpc(sys, user, 'NPC 初始装备', 'gear', guard, schedule, (reply, repair) => {
        const kits = parseEvolutionJson(reply, repair)?.kits;
        if (!Array.isArray(kits) || !kits.length) throw Error('NPC 初始装备缺少 kits 数组或物品列表为空');
        for (const id of eligible.keys()) if (!availableNpc(useNpc.getState().npcs[id])) eligible.delete(id);
        const cnt = settleNpcKits(kits, eligible, guard.turn, allowEquip);
        if (!cnt && eligible.size) throw Error('NPC 初始装备没有匹配到指定人物及有效物品名称');
        console.log(`[NPC] AI 按身份生成初始家当 ${cnt} 件（${kits.length} 个NPC）`);
      });
    } catch (e) {
      if (e instanceof StateTransactionError) throw e;
      if (e instanceof NpcBudgetStop) return;
      if (guard.current()) console.warn('[NPC] AI 初始家当生成失败，后续回合可补发', apiLogFailure(e));
    }
  }

  /* ─── 策略A 核心：单次合并调用 ─── */
  async function runNpcEvolutionPhaseCoreA(narrative: string, schedule?: AutoSchedule) {
    const { settings } = useNpcEvo.getState();
    const guard = bindEvolutionWorld(evolutionTurn(currentTurn(), 'npc'));
    setNpcPhaseRunning(true);
    setNpcPhaseLog('NPC 演化阶段处理中…');
    try {
      const before = useNpc.getState().npcs;
      const entries = settings.entries.filter(e => !NPC_SINGLE_TARGET_RULES.has(e.name));
      const snapNpcs = Object.values(before).filter(r => availableNpc(r) && r.onScene && !r.isDead && r.name && r.name !== r.id);
      const systemPrompt = buildNpcPhaseSystemPrompt(entries, narrative) + '\n' + sceneRules() + '\n' + sceneInstruction(before)
        + npcPrivateArchivePrompt(snapNpcs, narrative, true);
      const beforeNpcIds = new Set(Object.keys(before));
      const snapBlock = snapNpcs.length
        ? `# 当前在场 NPC 的完整现有档案（据此**查漏补缺 / 修正错误 / 去重 / 别搞混 C 编号**；只更新真有变化的字段，其余原样保留·勿凭空重建）\n`
          + `⚠**骨架补全铁则**：宠物、召唤物只按实际变化更新。其余 NPC 旧档可能仅有"骨架"（姓名/阶位/性格/背景/外观/生物强度）。凡**缺 技能 / 天赋 / 生图提示词(19) / 基底外观 / 目标 等核心字段**的 NPC，本轮一律**按其「阶位×生物强度档」一次性全量补全**这些公开字段（技能/天赋的数量与品级照【档位强制表】配齐）。已有角色的私密档案按专用规则补齐缺项并更新本轮变化。已完整的 NPC 只按正文增量更新、别重复堆叠。\n`
          + `${snapNpcs.map(serializeNpcSnapshot).join('\n\n')}\n\n`
        : '';
      const userContent = snapBlock + '# 本轮正文\n' + narrative +
        '\n\n---\n在同一份 <state> 和 <upstore> 中更新本轮人物、登记进出、建立新档。无变化时保留空标签。' + firstArchive;
      const { total, profiles, skills, sceneChanges, created } = await requestNpc(systemPrompt, userContent,
        'NPC 整体演化', 'npc', guard, schedule, reply => {
          const records = useNpc.getState().npcs;
          return settleNpcReply({
            kind: 'all', turn: guard.turn, reply, observed: before, scene: parseNpcScene(reply, before, records),
            growth: buildGrowthGuardCtx(reply, narrative), shortCommands: applyNpcShortCommands, panel: ctx.eventBook?.(guard.turn).panelGuard(narrative),
            inScope: id => {
              if (!/^[CG]\d+$/.test(id)) return false;
              const old = before[id], live = records[id];
              return availableNpc(old) && availableNpc(live) && old.name === live.name && !live.isDead;
            },
            refresh: () => { applyNarrativeAttrs(narrative); autoGenMissingAttrs(); ensureNpcLuck(); ensureNpcVitalsCap(); },
          });
        }, { before, narrative, scene: true });
      refreshNpcPreferredOwners(created);
      // 名字守卫（约束生成试点·Waidrin 动态 enum）：本回合新冒出的 NPC 裁决是否某现有在场 NPC 的别名/错名，是则改名并入（复用 dedupeByName）
      try {
        const merged = await reconcileNewNpcNames(resolveApiChain('npc', getNpcApi()), beforeNpcIds, snapNpcs.map((r) => r.name), narrative.slice(-800), guard.current, guard.turn,
          schedule ? () => schedule.take('npc', 'NPC 重名核对') : undefined);
        if (merged) console.log(`[NPC名字守卫] 本回合并入 ${merged} 个别名/ghost`);
      } catch (e) {
        if (e instanceof StateTransactionError) throw e;
        console.warn('[NPC名字守卫] 跳过', e);
      }
      if (!guard.current()) return;
      schedule?.applied('npc');
      await backfillNpcStarterKits(guard, schedule);
      if (!guard.current()) return;
      setNpcPhaseLog(total > 0
        ? `✓ NPC 演化完成：${sceneChanges} 条场景变化，${profiles} 条档案更新，${skills} 条技能/天赋指令`
        : '✓ NPC 演化完成：本轮无变化');
      return total > 0 || useNpc.getState().npcs !== before;
    } catch (e: any) {
      if (!guard.current() && !(e instanceof StateTransactionError)) return;
      if (e instanceof NpcBudgetStop) { setNpcPhaseLog('NPC 演化额度已用尽，可手动重算'); return; }
      const msg = e.message ?? '未知错误';
      console.error('[NPC] NPC 演化阶段失败:', msg);
      if (guard.current()) setNpcPhaseLog(`⚠ NPC 更新失败：${msg.slice(0, 60)}`);
      if (e instanceof StateTransactionError) throw e;
    } finally {
      if (guard.latest()) {
        setNpcPhaseRunning(false);
        setTimeout(() => { if (guard.latest()) setNpcPhaseLog(''); }, 8000);
      }
    }
  }

  /* ─── NPC 演化独立阶段（自动，按策略分支 + 频率检查）─── */
  async function runNpcEvolutionPhase(narrative: string, force = false, schedule?: AutoSchedule) {
    if (force) schedule = undefined;
    const { settings } = useNpcEvo.getState();
    if (!settings.enabled) { console.log('[NPC] NPC 演化阶段未启用'); return; }

    if (!settings.entries?.some(e => e.enabled)) { console.log('[NPC] 无已启用的预设条目，跳过'); return; }

    // 用接口路由链判断（中心 API 接口库选了 NPC 路由也算已配置），不只看 NPC 自己的单配置
    const npcChain = resolveApiChain('npc', getNpcApi());
    if (!npcChain[0]?.baseUrl || !npcChain[0]?.apiKey) {
      reportGenerationFailure({ label: 'NPC 演化', stage: '配置', error: 'NPC 演化接口未配置，请在 API 接口库中选择可用的接口或使用共享配置。' });
      console.warn('[NPC] API 未配置（设置→NPC演化→API设置，或综合设置→API 接口库选路由）');
      const guard = evolutionTurn(currentTurn(), 'npc');
      setNpcPhaseRunning(false);
      setNpcPhaseLog('⚠ NPC 演化：API 未配置');
      setTimeout(() => { if (guard.latest()) setNpcPhaseLog(''); }, 5000);
      return;
    }

    if (settings.strategy === 'B') {
      // 策略B：频率由调度层逐目标控制，这里每回合都进入管线
      return runNpcPipelineB(narrative, schedule);
    } else {
      const freq = settings.frequency || 1;
      if (!force && !schedule && currentTurn() % freq !== 0) {   // force=手动「按楼层更新/重ROLL」→ 无视频率，强制跑
        console.log(`[NPC] 回合 ${currentTurn()} 不触发（每 ${freq} 回合一次）`);
        return;
      }
      return runNpcEvolutionPhaseCoreA(narrative, schedule);
    }
  }

  return { runNpcEvolutionPhase, runNpcEvolutionForTarget };
}
