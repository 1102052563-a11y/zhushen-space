import { generationScope } from './generationDiagnostics';
import { EQUIP_CODEX, ARENA_REWARD_RULE } from '../promptRules';
import { useSettings, resolveApiChain } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { lenientJsonParse } from './stateParser';
import { flattenAiText } from './flattenAiText';
import { captureBackground } from './backgroundTasks';
import { useCombat, type BattleState, type Side } from '../store/combatStore';
import { runStateTransaction, onStateCommit } from './stateTransaction';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useNpc } from '../store/npcStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { rethrowInStateTransaction } from './stateTransactionCore';
import { useCharacters } from '../store/characterStore';
import { reportFacilityOutcome } from './facilityBridge';
import { getPrompt } from '../store/promptOverrideStore';
import { useArena } from '../store/arenaStore';
import { rewardTierFor, REWARD_BANDS, streakBonusMul, pickInt as arenaPickInt, effectiveTier as arenaEffectiveTier } from './arena';
import { parseEntryJson } from './evolutionRequest';

/** 本地竞技场有时直接借用常驻人物，不能把这些档案当作临时对手清除。 */
export function discardArenaFoe(cid: string): void {
  const foe = useNpc.getState().npcs[cid];
  if (foe?.npcTag !== '竞技对手' || foe.isCanonLocked || foe.keepForever || foe.partyMember ||
      foe.isFriend || foe.isBond || useCanonRoute.getState().suxiao.npcId === cid) return;
  // hardRemoveNpc 负责先归档、再清技能，不要提前删除角色数据。
  try { useNpc.getState().hardRemoveNpc(cid); }
  catch (error) { rethrowInStateTransaction(error); console.warn('[竞技场] 临时对手清理失败', error); }
}

type Challenge = NonNullable<ReturnType<typeof useArena.getState>['pendingChallenge']>;
export function arenaChain() {
  const ss = useSettings.getState();
  const A = useArena.getState();
  const legacy = A.arenaUseSharedApi ? (ss.textUseSharedApi ? ss.api : ss.textApi) : A.arenaApi;
  return resolveApiChain('arena', legacy);
}

async function generateReward(pending: Challenge, rank: number, signal: AbortSignal) {
  const tier = rewardTierFor(rank);
  if (tier === 'none') return {};
  const band = REWARD_BANDS[tier];
  const prof = usePlayer.getState().profile;
  const user = `# 奖励档位\n${band.label}（名次 #${rank}）\n允许品级：${band.grades}\n物品件数：${band.itemCount[0]}~${band.itemCount[1]} 件\n是否附唯一称号：${band.giveTitle ? '是' : '否'}\n说明：${band.note}\n\n# 主角阶位\n${arenaEffectiveTier(prof.tier, prof.level)}\n竞技场：${pending.arenaName}`;

  const responseCheck = generationScope();
  try {
    const { content } = responseCheck.watch(await apiChatFallback(arenaChain(), [{ role: 'system', content: getPrompt('ARENA_REWARD_RULE', ARENA_REWARD_RULE) + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX) }, { role: 'user', content: user }], { promptTask: 'arenaReward', timeoutMs: 60000, signal }));
    return parseEntryJson(content) || lenientJsonParse(content) || {};
  } catch (e) {
    responseCheck.fail(e); if (!signal.aborted) console.warn('[Arena] 奖励生成失败:', e); }
  return {};
}

function grantArenaReward(pending: Challenge, rank: number, j: Record<string, any>) {
  const tier = rewardTierFor(rank);
  if (tier === 'none') return '';
  const band = REWARD_BANDS[tier];
  const items = useItems.getState();
  const names: string[] = [];
  const arr = Array.isArray(j.items) ? j.items.slice(0, band.itemCount[1]) : [];
  for (const it of arr) {
    if (!it || !it.name) continue;
    items.addItem({
      name: flattenAiText(it.name).slice(0, 40), category: (String(it.category || '特殊物品')) as any,
      gradeDesc: flattenAiText(it.gradeDesc || it.grade) || band.grades.split('/')[0].trim(), effect: flattenAiText(it.effect),
      quantity: 1, equipped: false, tags: ['竞技奖励'], combatStat: flattenAiText(it.combatStat) || undefined,
      intro: flattenAiText(it.intro) || undefined, acquisition: `${pending.arenaName} 第${rank}名奖励`,
    });
    names.push(flattenAiText(it.name));
  }
  if (names.length === 0) {
    items.addItem({ name: `${band.label}宝箱`, category: '特殊物品' as any, gradeDesc: band.grades.split('/')[0].trim(), effect: '开启获得随机奖励', quantity: 1, equipped: false, tags: ['竞技奖励'], acquisition: `${pending.arenaName} 第${rank}名奖励` });
    names.push(`${band.label}宝箱`);
  }
  const mul = streakBonusMul(useArena.getState().ladders[pending.arenaId]?.streak ?? 1);
  const coin = Math.round(arenaPickInt(band.paradiseCoin) * mul);
  const soul = arenaPickInt(band.soulCoin);
  if (coin > 0) items.adjustCurrency('乐园币', coin, `竞技场·${pending.arenaName} 第${rank}名奖励`);
  if (soul > 0) items.adjustCurrency('灵魂钱币', soul, `竞技场·${pending.arenaName} 第${rank}名奖励`);
  let titleStr = '';
  let grantedTitle = '';
  if (band.giveTitle) {
    const tn = (j.title && j.title.name) ? flattenAiText(j.title.name).slice(0, 24) : '竞技天王';
    useCharacters.getState().addTitle('B1', { name: tn, rarity: flattenAiText(j.title?.rarity) || '暗金', effect: flattenAiText(j.title?.effect) || '竞技场首位专属', desc: flattenAiText(j.title?.desc) || `${pending.arenaName}登顶之证` });
    titleStr = `，获称号「${tn}」`;
    grantedTitle = tn;
  }
  // 场外通报 + 发放登记：奖励物品此前没登记 granted（审计确认）→ 物品阶段可能把同名奖励再 createItem 一遍
  onStateCommit(() => reportFacilityOutcome({
    source: '竞技场',
    summary: `主角在${pending.arenaName}晋升至第 ${rank} 名，领取${band.label}奖励：${names.map((n) => `「${n}」`).join('、')}已入背包${coin > 0 ? `、乐园币+${coin}` : ''}${soul > 0 ? `、灵魂钱币+${soul}` : ''}${titleStr}`,
    granted: names,
    growth: grantedTitle ? `因登顶${pending.arenaName}获得称号「${grantedTitle}」——可自然带过观众席的哗然与名声，不强求成段` : undefined,
  }));
  const parts = [names.join('、')];
  if (coin > 0) parts.push(`乐园币+${coin}`);
  if (soul > 0) parts.push(`灵魂钱币+${soul}`);
  return `${band.label}奖励：${parts.join('，')}${titleStr}`;
}

function applyArenaResult(pending: Challenge, victor: Side | null, rewardData: Record<string, any>): string {
  const A = useArena.getState();
  let note = '';
  if (victor === 'player') {
    const newRank = A.winAtRank(pending.arenaId, pending.targetRank);
    A.setLadder(pending.arenaId, { entries: [], windowKey: '' });   // 名次已变，清缓存榜，下次进面板按新名次重生成
    usePlayer.getState().setProfile({ arenaRank: `${pending.arenaName}·第${newRank}名` });
    const reward = grantArenaReward(pending, newRank, rewardData);
    A.addDefeated({
      arenaId: pending.arenaId, arenaName: pending.arenaName, name: pending.opponent.name, tier: pending.opponent.tier,
      job: pending.opponent.job, strength: pending.opponent.strength, persona: pending.opponent.persona, rank: pending.opponent.rank,
      summary: `在${pending.arenaName}击败第${pending.opponent.rank}名「${pending.opponent.name}」，晋升至第${newRank}名。`,
      reward: reward || undefined,
    });
    note = `【竞技场】晋升至 ${pending.arenaName} 第${newRank}名。${reward}`;
  } else {
    A.setLadder(pending.arenaId, { streak: 0 });
    note = `【竞技场】挑战 ${pending.arenaName} 第${pending.targetRank}名失利，名次未变。`;
  }
  discardArenaFoe(pending.opponentCid);
  A.setPendingChallenge(null);
  return note;
}

/** 在战斗面板内等候定制奖励。提前关闭时同步发保底奖励，不允许回复追写下一场。 */
export function settleArena(state: BattleState, victor: Side | null, done: (note: string, pending: Challenge) => void,
  fail: (error: unknown) => void) {
  const pending = useArena.getState().pendingChallenge;
  if (!pending || !state.initialState[pending.opponentCid]) return;
  const live = captureBackground();
  const request = new AbortController();
  let finished = false;
  function finish(data: Record<string, any>) {
    if (finished) return;
    finished = true;
    unsubscribe();
    live.signal.removeEventListener('abort', close);
    request.abort();
    if (!live() || !pending || useArena.getState().pendingChallenge !== pending) return;
    try {
      const note = runStateTransaction('竞技场结算', () => applyArenaResult(pending, victor, data));
      done(note, pending);
    } catch (error) { fail(error); }
  }
  const close = () => finish({});
  const unsubscribe = useCombat.subscribe(s => { if (s.battle !== state) close(); });
  live.signal.addEventListener('abort', close, { once: true });
  const rank = Math.max(1, Math.min(useArena.getState().ladders[pending.arenaId]?.playerRank ?? pending.targetRank, Math.round(pending.targetRank)));
  if (!live() || victor !== 'player' || rewardTierFor(rank) === 'none') close();
  else void generateReward(pending, rank, request.signal).then(finish, close);
}
