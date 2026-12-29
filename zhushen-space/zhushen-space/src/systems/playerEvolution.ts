import { generationLog, generationScope, reportGenerationFailure } from './generationDiagnostics';
import {
  NARRATIVE_FIRST_RULE, EVO_VERIFY_RULE, BUFF_AS_STATUS_RULE, STATUS_COUNTDOWN_TURN_RULE, PLAYER_COT_RULE,
  PARADISE_RULES_RULE, REPUTATION_RULE, EVO_EXACT_REF_RULE, SUBPROF_RULE, PLAYER_SKILL_KEEP_RULE,
  ITEM_GRANTED_SKILL_RULE, SKILL_STABILITY_RULE, SKILL_COMBAT_TAG_RULE, TIER_RULE, SKILL_TALENT_NOTE_RULE,
  SKILL_TIER_RULE, SKILL_TALENT_GUIDE, IMAGE_TAGS_RULE, FIRST_UPDATE_COMPLETE_RULE, HPEP_NARRATIVE_ONLY_RULE,
  WORLDSOURCE_RULE, POINTS_NARRATIVE_RULE, ATTR_SANITY_RULE, ATTR_CAP_RULE, PLAYER_ATTR_LOCK_RULE,
  APPEARANCE_UPDATE_RULE,
} from '../promptRules';
import { requestEvolutionCommands, requestTalentSupplement } from './requestEvolutionCommands';
import { incompleteOpeningTalent, missingTalents, talentHints } from './playerTalentReview';
import { recordTurnNotice } from './turnChanges';
import { isHomeWorld, currentPlayerStats } from './playerVitals';
import { defaultRepute, formatRepute } from './reputation';
import { bioInnate } from './bioStrength';
import { StateTransactionError } from './stateTransaction';
import { settlePlayerReply } from './evolutionSettlement';
import { usePlayer, buildPlayerSystemPrompt } from '../store/playerStore';
import { withoutAbilityRules } from './playerPresetRules';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { getPrompt } from '../store/promptOverrideStore';
import { evolutionHeading, type EvolutionContext as Schedule } from './evolutionSchedule';
import { settledLocally } from './settledEvolution';
import type { TurnSettlement } from './turnSettlement';
import { evolutionRoute, type EvolutionContext } from './evolutionRequest';
import {
  STATUS_FORMAT_RULE, TALENT_NO_CAP_RULE, TITLE_DIVERSITY_RULE, SKILL_TALENT_ATTR_CAP_RULE,
} from './characterEvolutionRules';

interface PlayerContext extends EvolutionContext {
  eventBook(turn?: number): TurnSettlement;
  setPlayerPhaseRunning(value: boolean): void;
  setPlayerPhaseLog(value: string): void;
}

export function createPlayerEvolution(ctx: PlayerContext) {
  const { evolutionTurn, currentTurn, eventBook, setPlayerPhaseRunning, setPlayerPhaseLog } = ctx;

  /* ─── 主角演化核心执行 ─── */
  async function runPlayerEvolutionPhaseCore(narrative: string, schedule?: Schedule): Promise<boolean> {
    const playerState = usePlayer.getState();
    const { settings } = playerState;

    const book = eventBook(currentTurn());
    const opening = book.turn === 1 && useCharacters.getState().characters.B1?.traits?.some(incompleteOpeningTalent);
    if (schedule && !opening && settledLocally(book, schedule)) {
      schedule.skip('player', '本轮数值与已提交的正文变更一致，省去主角演化请求');
      return false;
    }
    const chain = evolutionRoute('player');

    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const guard = evolutionTurn(currentTurn(), 'player');
      reportGenerationFailure({ label: '主角演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Player] API 未配置（设置→主角演化→API设置）');
      setPlayerPhaseRunning(false);
      setPlayerPhaseLog('⚠ 主角演化：API 未配置');
      setTimeout(() => { if (guard.latest()) setPlayerPhaseLog(''); }, 5000);
      return false;
    }

    const allEntries     = settings.entries ?? [];
    const enabledEntries = allEntries.filter((e) => e.enabled);

    console.log('[Player] ========= 主角演化阶段诊断 =========');
    console.log('[Player] 预设名称:', settings.presetName || '（无）');
    console.log('[Player] 总条目数:', allEntries.length, '| 已启用:', enabledEntries.length);

    const { current, latest, signal } = evolutionTurn(currentTurn(), 'player');
    if (schedule && !schedule.take('player', '主角演化')) return false;
    setPlayerPhaseRunning(true);
    setPlayerPhaseLog('主角演化阶段处理中…');

    const responseCheck = generationScope();
    try {
      // 主角演化本应发全部正文；但对超长存档做硬上限兜底，防整请求顶过模型输入上限（如 Gemini 1M token → 400 崩·"主角数据更新"报错）。
      const clampLines = (text: string, budget: number, noun: string): string => {   // 逐行保留到预算内，超出的仅计数省略（治技能/天赋极多或单条效果超长把请求撑爆）
        if (text.length <= budget) return text;
        const lines = text.split('\n'); const kept: string[] = []; let used = 0;
        for (const ln of lines) { if (used + ln.length + 1 > budget) break; kept.push(ln); used += ln.length + 1; }
        const dropped = lines.length - kept.length;
        if (dropped > 0) kept.push(`· …（另有 ${dropped} 条${noun}未列全——为防请求超模型输入上限而省略；若常触发请减少${noun}数量或精简其效果文本）`);
        return kept.join('\n');
      };
      const NARR_BUDGET = 80000;   // 正文只需最近部分即可判定本轮主角变化
      const trimmedNarrative = narrative.length > NARR_BUDGET ? `…（前文过长已截断，仅保留最近约 ${NARR_BUDGET} 字用于本轮判定）…\n` + narrative.slice(-NARR_BUDGET) : narrative;

      // 注入主角当前档案快照，让主角演化看到等级/已有技能天赋（避免重复生成）
      const prof = playerState.profile;
      const b1 = useCharacters.getState().characters['B1'];
      const pSkills = b1?.skills ?? [];
      const pTalents = b1?.traits ?? [];
      // 只有单轮智能调度且无成长、改造信号时才简写无关条目。已点名的技能与天赋始终保留完整效果。
      const compact = schedule?.smart && schedule.plan && !book.needsReview && currentTurn() > 1 &&
        (schedule.pending?.length ?? 1) <= 1 &&
        !/技能|天赋|称号|领悟|学会|习得|掌握|传承|进阶|升级|强化|加点|变异|觉醒|突破|改造|新增|重置|遗忘|attribute|skill|trait|talent|title/i.test(schedule.raw) &&
        !pTalents.some(t => t.name && schedule.raw.includes(t.name));
      const indexNote = compact ? '未列效果的条目仅作索引。本楼没有明确的能力变更，不得因使用、装备或提及而补全、重写或删改技能、天赋和称号。' : '';
      const pSkillsLine = clampLines(pSkills.length ? pSkills.map((s) => {
        const info = `· ${s.id}「${s.name}」${s.level ?? ''}${s.skillType ? `[${s.skillType}]` : ''}${s.rarity ? `·${s.rarity}` : ''}`;
        if (compact && !schedule.raw.includes(s.name) && !(s.id && schedule.raw.includes(s.id))) return info;
        return info + `｜效果:${(s.effect || '（无）').trim()}${s.attrBonus ? `｜加成:${s.attrBonus}` : ''}`;
      }).join('\n') : '（无）', 60000, '技能');
      const pTalentsLine = clampLines(pTalents.length ? pTalents.map((t) => {
        const info = `· 「${t.name}」${t.category ?? ''}｜评级:${t.rarity}｜等级:${t.level || '（未填）'}`;
        if (compact) return info;
        return [info, t.source && '来源:' + t.source, '效果:' + (t.effect || '（未填）'),
          t.attrBonus && '加成:' + t.attrBonus, t.desc && '描述:' + t.desc, t.note && '备注:' + t.note].filter(Boolean).join('｜');
      }).join('\n') : '（无）', 45000, '天赋');
      const talentSnapshot = `已有天赋(${pTalents.length})【${compact ? '索引' : '当前档案'}】同名 addTalent 可补齐首次登记的缺项或更新本轮明确成长。等级、效果和评级分别核对，单纯使用不算成长。\n${pTalentsLine}`;
      const a = prof.attrs;
      const { attrs: effective, derived, maxHp, maxEp } = currentPlayerStats();
      const playerProfileSnapshot = [
        `姓名:${prof.name || '主角'} | 阶位:${prof.tier} Lv.${prof.level} | 世界之源:${prof.worldSource ?? 0} | 属性点:${prof.attrPoints ?? 0} | 真实属性点:${prof.realAttrPoints ?? 0}`,
        prof.homeParadise && `所属乐园:${prof.homeParadise}`,
        prof.preParadiseJob && `主角背景(入园前职业):${prof.preParadiseJob}`,
        prof.contractorId && `契约者ID:${prof.contractorId}`,
        prof.title && `称号:${prof.title}`,
        prof.profession && `职业:${prof.profession}`,
        prof.arenaRank && `竞技场排名:${prof.arenaRank}`,
        a && `生物强度(前端按基础六维机械判定·资质档,勿写): ${bioInnate(a, prof.tier, prof.level)?.label ?? ''}`,
        `六维(基础·默认锁定·非正文逐字写明成长一律别改): 力${a.str} 敏${a.agi} 体${a.con} 智${a.int} 魅${a.cha} 幸${a.luck}`,
        `真实属性口径(重要): 四阶起上方六维数值本身即「真实属性」(勿÷80折算成另一套小数字)，1点真实≈5点普通之效、判定享绝对优先级；一~三阶为「普通属性」(≤99，99=普通绝对极限)。唯有自身锻炼/强化的裸装六维计入单属性极值突破，装备/技能/天赋加成不计极值。`,
        `有效六维（含已生效加成，勿回写基础）力${effective.str} 敏${effective.agi} 体${effective.con} 智${effective.int} 魅${effective.cha} 幸${effective.luck}，物攻${derived.patk} 物防${derived.pdef} 法攻${derived.matk} 法防${derived.mdef}，生命HP上限=${maxHp}，蓝量EP上限=${maxEp}（前端自动换算，勿写maxHp/maxMp；只有受伤/消耗时才用 hp.B1 -=N / mp.B1 -=N 改当前值）`,
        `【⚠当前回合数】${currentTurn()}（每过一回合自动+1。下方「当前状态/Buff」里任何"过 N 回合结束 / 还剩 N 回合 / 持续 N 回合 / 第 N 回合解除"的倒计时，务必以这个回合数为锚逐回合递减或比对，到点的 buff/debuff 必须清除——别原样复述同一句，详见限时状态·回合倒计时铁则）`,
        `当前状态/Buff: ${prof.status || '一切正常'}`,
        (prof.statusEffects?.length ?? 0) > 0 && `限时状态(引擎按回合自动过期,勿重复添加): ${prof.statusEffects.map((e) => { const st = e.startTurn ?? currentTurn(); const rem = e.durationTurns != null ? Math.max(0, e.durationTurns - (currentTurn() - st)) : null; return `${e.name}${e.durationDesc ? `(${e.durationDesc})` : ''}${rem != null ? `[起于第${st}回合·剩${rem}回合]` : ''}`; }).join('；')}`,
        `基底外观(常驻长相·开局设定·最高基准·绝不漂移): ${prof.baseAppearance || '（未设定）'}——身高/发色/瞳色/肤色/体型/标志特征一律以此为准；下面的「当前外观」「生图提示词(列19)」以及生图都【绝不可与之矛盾】：此处写"无肌肉/精瘦"就绝不能写成肌肉发达/肌肉线条紧绷，写明的瞳色/身高不许擅改。只有正文明确发生【改身高/染发/换瞳/肢体改造/异变/整容】才更新基底外观。`,
        `当前外观(即时状态·须与基底外观一致): ${prof.appearance || '（未填写）'}`,
        `当前位置: ${prof.location || '（未填写）'}`,
        `当前生图提示词(列19,有则沿用/仅长期外观变化时更新·须忠实反映上方基底外观,不得编出与之冲突的体型/瞳色/身高): ${prof.imageTags || '（未生成,请生成英文NAI tags）'}`,
        `已有技能(${pSkills.length})【${compact ? '本轮相关档案' : '完整档案'}·本轮正文没有"这一个技能明确升级/突破"就整条原样冻结、绝不重发 addSkill】:\n${pSkillsLine}`,
        talentSnapshot,
        (b1?.subProfessions?.length ?? 0) > 0 && `副职业(勿重复add,按需累加进度): ${b1!.subProfessions!.map((p) => `${p.name}[${p.tier} ${p.progress ?? 0}%]${p.recipes?.length ? `(${p.recipeLabel || '配方'}:${p.recipes.map((r) => r.name).join('、')})` : ''}`).join('；')}`,
      ].filter(Boolean).join('\n');
      const template = buildPlayerSystemPrompt(compact ? withoutAbilityRules(enabledEntries) : enabledEntries)
        || '只核对主角 B1 的档案、状态、技能与天赋。当前档案如下。\n${character_snapshot}';
      // 旧版或自定义预设未启用档案占位符时，也要给出当前天赋，避免将升级误当成初次获取。
      const hasTalents = template.includes('${character_snapshot}') || template.includes('${player_traits}');
      const preset = template
        .replaceAll('${character_snapshot}', () => playerProfileSnapshot)
        .replaceAll('${player_skills}', () => pSkillsLine)
        .replaceAll('${player_traits}', () => pTalentsLine)
        + (hasTalents ? '' : '\n' + talentSnapshot);
      const systemPrompt = [
        preset + '\n', getPrompt('PARADISE_RULES_RULE', PARADISE_RULES_RULE) + '\n',
        NARRATIVE_FIRST_RULE, EVO_VERIFY_RULE, BUFF_AS_STATUS_RULE, SUBPROF_RULE,
        ...(compact ? [] : [TALENT_NO_CAP_RULE, TITLE_DIVERSITY_RULE, SKILL_TALENT_NOTE_RULE, SKILL_TIER_RULE,
          SKILL_TALENT_ATTR_CAP_RULE, PLAYER_SKILL_KEEP_RULE, ITEM_GRANTED_SKILL_RULE, SKILL_STABILITY_RULE, SKILL_COMBAT_TAG_RULE]),
        TIER_RULE, IMAGE_TAGS_RULE, HPEP_NARRATIVE_ONLY_RULE, WORLDSOURCE_RULE, POINTS_NARRATIVE_RULE,
        ATTR_SANITY_RULE, ATTR_CAP_RULE, PLAYER_ATTR_LOCK_RULE, APPEARANCE_UPDATE_RULE, STATUS_FORMAT_RULE,
        STATUS_COUNTDOWN_TURN_RULE, FIRST_UPDATE_COMPLETE_RULE, EVO_EXACT_REF_RULE,
        ...(compact ? [indexNote] : [SKILL_TALENT_GUIDE]), getPrompt('PLAYER_COT_RULE', PLAYER_COT_RULE),
      ].join('\n')
        + (isHomeWorld(useMisc.getState().worldName || '') ? '' : '\n' + getPrompt('REPUTATION_RULE', REPUTATION_RULE)   // 四维声誉是 world 作用域：人在乐园不注入
          + `\n【当前四维声誉】${formatRepute(usePlayer.getState().profile.repute ?? defaultRepute())}`);
      const userContent  = `${evolutionHeading(schedule)}\n${trimmedNarrative}${book.brief()}${schedule ? talentHints(schedule.raw) : ''}\n\n---\n请根据以上正文处理本轮主角属性、状态和能力的变化。逐项核对已处理流水及天赋的首次登记、觉醒与成长，按下方提交格式生成完整结果。`;

      console.log('[Player] 📏 输入体量(字符·若超模型上限，从这几项找膨胀源):', { 系统提示总: systemPrompt.length, 用户内容: userContent.length, 其中正文: trimmedNarrative.length, 技能清单: pSkillsLine.length, 天赋清单: pTalentsLine.length, 档案快照: playerProfileSnapshot.length });
      const result = await requestEvolutionCommands('主角', chain, systemPrompt, userContent,
        { current, signal, settledPoints: book.settledPoints }, responseCheck, schedule);
      if (!result || !current() || signal?.aborted) return false;
      let { cleanReply } = result;
      // 旧楼只作背景，不能借用其中的成长描写。多楼待核对时先读最新楼，避免较早的累计值覆盖当前值。
      const evidence = schedule?.pending?.map(floor => floor.content).join('\n\n');
      const missing = missingTalents(evidence ?? schedule?.latest ?? trimmedNarrative, cleanReply, pTalents, prof.name, book.turn === 1);
      let pending = '';
      if (missing.length) {
        pending = '天赋未核实 · ' + missing.join('、');
        const failure = responseCheck.fail(pending);
        if (!result.corrected && (!schedule || schedule.take('player', '天赋补漏'))) {
          setPlayerPhaseLog('正在核对天赋 · ' + missing.join('、'));
          const extra = await requestTalentSupplement(chain, systemPrompt, userContent, missing, signal);
          if (!current() || signal?.aborted) return false;
          if (extra) {
            cleanReply += '\n' + extra;
            pending = '';
            if (failure) generationLog.recovered([failure]);
          }
        }
      }
      const { attributes: profileCount, skills: commandCount } = settlePlayerReply(book, cleanReply, evidence ?? narrative, evidence ?? trimmedNarrative, schedule?.latest);
      if (pending) {
        recordTurnNotice({ turn: book.turn, source: 'player-phase', eventId: 'talent:' + book.turn,
          status: 'pending', reason: pending + '，可手动重算主角' });
        setPlayerPhaseLog('⚠ ' + pending + '，可手动重算主角');
        return !schedule && !!(profileCount || commandCount);
      }
      schedule?.applied('player');
      const counts = [profileCount && `${profileCount} 条档案指令`, commandCount && `${commandCount} 条角色指令`]
        .filter(Boolean).join('、');
      setPlayerPhaseLog(result.partial ? '主角演化部分应用 · ' + result.partial
        : counts ? '✓ 主角演化 · 已解析 ' + counts : '✓ 主角演化 · 无待处理指令');
      return true;
    } catch (e: any) {
      responseCheck.fail(e);
      if (!current()) {
        if (e instanceof StateTransactionError) throw e;
        return false;
      }
      const msg = e?.message ?? '未知错误';
      console.error('[Player] 主角演化阶段失败:', msg);
      setPlayerPhaseLog(`⚠ 主角更新失败：${msg.slice(0, 60)}`);
      if (e instanceof StateTransactionError) throw e;
      return false;
    } finally {
      if (latest()) {
        setPlayerPhaseRunning(false);
        setTimeout(() => { if (latest()) setPlayerPhaseLog(''); }, 8000);
      }
    }
  }

  /* ─── 主角演化独立阶段（自动，含启用和频率检查）─── */
  async function runPlayerEvolutionPhase(narrative: string, force = false, schedule?: Schedule): Promise<boolean> {
    const { settings } = usePlayer.getState();
    if (!settings.enabled && !force) {
      console.log('[Player] 主角演化阶段未启用');
      return false;
    }
    const freq = settings.frequency || 1;
    if (!schedule && !force && currentTurn() % freq !== 0) {   // force=手动「按楼层更新/重ROLL」→ 无视频率，强制跑
      console.log(`[Player] 回合 ${currentTurn()} 不触发（每 ${freq} 回合一次）`);
      return false;
    }
    return runPlayerEvolutionPhaseCore(narrative, force ? undefined : schedule);
  }

  return runPlayerEvolutionPhase;
}
