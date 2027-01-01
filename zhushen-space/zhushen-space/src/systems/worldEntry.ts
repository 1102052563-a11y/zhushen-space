import { closeStoryWorld } from './storyMemory/actions';
import { realmIdentity } from './realmIdentity';
import { missionApproach } from './paradiseMission';
import { cosmosWorldContext } from './cosmosConsequences';
import { entryCorrections, revisedCardFields, snapshotWorldCard } from './worldCardSnapshot';
import { drawDescription } from './worldShuffle';
import { bindPreparedParty, preparedTeammates, eligibleHere, leavePreviousScene } from './partyRoster';
import { useNpc } from '../store/npcStore';
import { captureBackground } from './backgroundTasks';
import { bumpEvoEpoch } from './evoGuard';
import { isHomeWorld } from './playerVitals';
import { expireStatuses } from './statusCommands';
import { statusClockMinutes } from './gameClock';
import { clearDepartureStatus, departureTimer } from './statusText';
import { freezeWorld, thawWorld, reconcileWorldScope as reconcileWorldScopeCore, sameWorld } from './worldScope';
import { seedRumorsFromWorldCard } from './rumor';
import { summarizeRepute } from './reputation';
import { parseLegacyRelations, formatEdges, forceSettle } from './diplomacy';
import { seedEconomy } from './economy';
import { runStateTransaction, onStateCommit, onStateRollback } from './stateTransaction';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord, formatWorldviewForInjection, formatInheritAnchors, normWorldName } from '../store/worldRecordStore';
import { useFaction } from '../store/factionStore';
import { vaultEntryWarning } from './personalVault';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { mpClient } from './mpClient';
import type { RoomLock } from './mpReceipts';
import { sameRoomTurn } from './mpSession';
import { buildWorldSnapshot } from './mpSnapshot';
import { TurnManager } from './turnManager';
import type { WorldOption } from '../components/WorldSelector';
import type { ChatMessage } from './chatMessage';
import { flushKey } from './compressedStorage';
import { stageStateWrite } from './stateTransactionCore';

export interface EntryQuests {
  profQuests?: string;
  profTasks?: { name: string; desc?: string; reward?: string }[];
}

export function buildWorldviewInjection(mvu = false): { role: 'system'; content: string }[] {
  try {
    const rec = useWorldRecord.getState().getActive();
    const { worldName, settings } = useMisc.getState();
    if (!rec || isHomeWorld(worldName) || (mvu && !sameWorld(rec.name, worldName))) return [];
    const parts: string[] = [];
    const wvText = rec.worldviewText ?? (rec.worldview ? formatWorldviewForInjection(rec.worldview) : '');   // 手动编辑覆盖优先
    if (wvText.trim()) parts.push('<本世界·世界观骨架（就近·最高优先·据此演绎本世界的剧情走向/势力/人物；剧情走向是骨架非剧本，勿替玩家决定）>\n' + wvText);
    const correction = entryCorrections(rec.cardSnapshot, rec.entryChanges);
    if (wvText.trim() && correction && rec.worldviewText == null) parts.push(correction);
    // 仅供正文编排。入场消息、世界志展示和任务栏都不能提前公布隐秘委托。
    if (mvu && settings.questInjectEnabled !== false && rec.worldviewText == null) {
      const seeds = rec.worldview?.任务预埋;
      const hooks = Array.isArray(seeds) ? seeds.filter(s => s?.名称 && !rec.entryChanges?.includes(
        s.类型 === '主线' ? 'mainMission' : 'sideMission',
      )).slice(0, 8).map(s => [s.类型, s.名称, s.评级线索].filter(Boolean).join(' · ').slice(0, 180)) : [];
      if (hooks.length) parts.push('任务预埋（仅供构思，以本次入场和现有任务为准。未触发不公开、不登记，不重发已结束的任务）\n' + hooks.join('\n'));
    }
    const anchorText = rec.inheritAnchorsText ?? (rec.inheritAnchors ? formatInheritAnchors(rec.inheritAnchors) : '');
    if (anchorText.trim()) parts.push('<本世界·上次进度（继承·主角曾来过此世界！据此续写，勿当作首次进入、勿推翻这些既成事实）>\n' + anchorText);
    if (!parts.length) return [];
    return [{ role: 'system', content: parts.join('\n\n') }];
  } catch { return []; }
}
export function reconcileWorldScope(): void {
  try {
    const M = useMisc.getState();
    const r = reconcileWorldScopeCore(M.worldName || '', M.turnCount);
    if (r.npcFrozen.length) console.log(`[worldScope] 🧊 兜底冻结 ${r.npcFrozen.length} 名往世土著（当前世界：${M.worldName || '—'}）`);
  } catch (e) { console.warn('[worldScope] 兜底失败（跳过）:', e); }
}

// 完成结算后没有活动副本，仍允许下一次选卡时生成刚离开那一趟的总结。
function previousVisit() {
  const records = useWorldRecord.getState();
  const current = records.getActive();
  if (current || !isHomeWorld(useMisc.getState().worldName)) return current;
  return records.records.filter(r => r.status === 'left' && r.departureMessageId != null)
    .sort((a, b) => (b.departureTimestamp ?? 0) - (a.departureTimestamp ?? 0))[0];
}

export function worldEntryText(world: WorldOption, opts?: EntryQuests, inherited = false): string {
  const lines: string[] = [`【进入世界：${world.name}】`];
  lines.push('【入场范围】按本次世界卡确定身份、地点和主线。旧世界的临时职业、伪装和已结束的主线只作经历，不延续、不再发奖。仅续接本次明确继承的未完任务。保留正式职业和实际持有的装备、补给及奖励。已卸下仍在背包的装备随身带入。上个世界的寄存或遗留叙述与持有清单冲突时以当前清单为准，禁止跨世界补删、补发或追扣。旧世界的过期凭证与当地钥匙在此无通行或开锁效力，不据此删除背包实物。');
  if (world.worldType)   lines.push(`类型：${world.worldType}`);
  const direction = drawDescription(world);
  if (direction) lines.push('【本局安排】' + direction + '。融入本次任务的线索与可选路径，不另立任务或发奖，不替玩家行动。本地人只知其所见。');
  if (world.worldType !== '休闲世界' && !isHomeWorld(world.name)) {
    const prepared = preparedTeammates(world.name)
      .map(n => n.name + '（' + n.id + '）');
    if (prepared.length) lines.push('已在乐园约定同行的临时队友：' + prepared.join('、') + '。沿用原档，与主角同批入场，不重复扣已支付的组队费。');
  }
  if (world.tier)        lines.push(`阶位：${world.tier}`);
  if (world.dangerLevel) lines.push(`难度：${world.dangerLevel}`);
  if (world.desc)        lines.push(`\n世界简介：\n${world.desc}`);
  if (world.peakPower)   lines.push(`\n巅峰战力：${world.peakPower}`);
  if (world.worldType === '休闲世界') lines.push('本局只有主角一名契约者，其他参与者均为本地居民。只安排和平日常，不设置生存压力。');
  else if (world.contractorDist) lines.push(`\n契约者分布（本世界还有哪些契约者 / 重要人物——据此让相应角色适时登场、参与剧情，别让世界空无一人；玩家在卡片里补的人物一并当真登场）：\n${world.contractorDist}`);
  if (world.plotDrift)   lines.push(`\n剧情偏移（★本世界已被前任契约者改写·相对原著已偏移成如下现状，据此展开·别回退成原著初始态）：\n${world.plotDrift}`);
  if (world.priorLegacy) lines.push(`\n前人遗产（★主角会遇到前任契约者留下的遗物 / 组织 / 传说 / 改变的人物 / 烂摊子——让这些在正文里真实出现）：\n${world.priorLegacy}`);
  if (world.entryPoint)  lines.push(`\n切入点：\n${world.entryPoint}\n从这一个现场开始，按当时可到场的人物、已发生的事件和当前身份展开。其他篇章只作背景，不跳到后续结果，保留玩家的第一步选择。`);
  if (world.identity)    lines.push(`\n主角身份：${world.identity}`);
  if (world.mainMission) lines.push(`\n主线任务：\n${world.mainMission}`);
  const home = usePlayer.getState().profile.homeParadise;
  if (home && !inherited && !isHomeWorld(world.name) && !/^休闲世界/.test(world.name) &&
      !/休闲/.test(world.worldType || '') && useMisc.getState().settings.questInjectEnabled !== false) {
    const approach = missionApproach(home,world.mainMission);
    if (approach) lines.push('\n【' + realmIdentity(home).notice + '·行动建议】' + approach +
      '按现场条件择用。保留本次主线、期限和约定，不增加通关门槛。');
  }
  if (world.sideMission) lines.push(`\n支线任务：\n${world.sideMission}`);
  if (world.warning)     lines.push(`\n警告：\n${world.warning}`);
  if (world.reward)      lines.push(`\n奖励预览：${world.reward}`);
  if (world.region)      lines.push(`\n任务区域：${world.region}`);
  const legacy = cosmosWorldContext([world.name], world.worldType);
  if (legacy) lines.push('\n' + legacy);
  const _pq = (opts?.profQuests ?? '').trim();
  if (_pq) lines.push(`\n【职业专属任务（据主角职业树/副职业生成·完成即经正文与演化即时发放奖励·不计入世界结算）】\n${_pq}`);

  // 在切换世界前读取上一份离世总结，避免沿用当前世界的记录。
  try {
    const prev = previousVisit();
    const summary = prev?.summary;
    if (prev && summary && normWorldName(prev.name) !== normWorldName(world.name || '')) {
      const details = [
        summary.状态,
        summary.综合评价 && `评价 ${summary.综合评价}`,
        summary.经历概述?.slice(0, 3).join('；'),
        summary.世界线偏转 && `世界线偏转：${summary.世界线偏转}`,
      ].filter(Boolean).join('。');
      if (details) lines.push(`\n前尘提要（主角此前的轮回足迹·背景记忆——心境/名声/习惯可自然延续，勿重播旧事件、勿把旧世界人物搬进本世界）：\n${`【${prev.name}】${details}`.slice(0, 400)}`);
    }
  } catch { /* 无前尘则跳过 */ }
  return lines.join('\n');
}

function leaveWorld(prevWorldForScope: string, turnNow: number) {
  const rep = usePlayer.getState().profile.repute;
  if (rep) {
    const line = summarizeRepute(rep);
    const WR = useWorldRecord.getState();
    const prev = WR.getActive() ?? [...WR.records].reverse().find((r) => sameWorld(r.name, prevWorldForScope) && r.status !== 'draft');
    if (prev) WR.updateRecord(prev.id, { summary: { ...(prev.summary ?? {}), 继承要点: { ...(prev.summary?.继承要点 ?? {}), 主角名声: line } } });
    usePlayer.getState().setProfile({ repute: undefined });
    console.log(`[声誉] 离开【${prevWorldForScope}】→ 折算「${line}」并重置四维`);
  }
  // 已开始的外交事件按已完成的阶段折算。
  const F = useFaction.getState();
  const evs = useMisc.getState().worldEvents;
  for (const f of Object.values(F.factions)) {
    if (!f.inCurrentWorld || !sameWorld(f.worldName, prevWorldForScope)) continue;
    const edges = parseLegacyRelations(f.relations);
    if (!edges.length) continue;
    let touched = false;
    const next = edges.map((e) => {
      // 找该势力对该目标、尚未结算的外交事件链，用其脉络节点数当"已完成阶段"
      const chainEv = evs.find((x) => !x.settledAt && (!x.worldName || sameWorld(x.worldName, prevWorldForScope))
        && x.name && x.name.includes(f.name) && x.name.includes(e.target));
      if (!chainEv) return e;
      const done = (chainEv.chain ?? []).length;
      if (done <= 0 || done >= 3) return e;   // 没走 / 已走完 → 不必折算
      const s = forceSettle(e.level, e.level, done);
      if (s.level !== e.level) { touched = true; console.log(`[外交] 🏁 离世折算 ${f.name}→${e.target}：${s.note}`); }
      return { ...e, level: s.level };
    });
    if (touched) F.upsertFaction(f.id, { relations: formatEdges(next) });
  }
  const active = useWorldRecord.getState().getActive();
  const recordId = sameWorld(active?.name, prevWorldForScope) ? active?.id : undefined;
  if (recordId && active?.cardSnapshot?.worldType === '休闲世界') {
    // 沿用原有“下趟同行”标志。已退队、死亡和归档的人物不恢复。
    const roster = useNpc.getState();
    for (const n of Object.values(roster.npcs)) {
      if (!n.partyMember && n.partyNextWorld && isHomeWorld(n.partyWorld) && eligibleHere(n, n.partyWorld!))
        roster.upsertNpc(n.id, { partyMember: true });
    }
  }
  if (recordId) useWorldRecord.getState().updateRecord(recordId, { departureEconomy: useMisc.getState().economy ?? undefined });
  freezeWorld(prevWorldForScope, turnNow, recordId);
  useMisc.getState().freezeTasksOfWorld(prevWorldForScope, turnNow, recordId);
}

// 大档案平时合并写入。世界边界需在发表前发现写入失败，回滚时也要将补偿值刷回。
function flushWorldBoundary() {
  for (const key of ['drpg-misc', 'drpg-npc', 'drpg-faction', 'drpg-player-evo']) {
    let attempted = false;
    onStateRollback(() => { if (attempted) flushKey(key); });
    stageStateWrite('world-entry:' + key, () => { attempted = true; flushKey(key); });
  }
}

/** 清算卡的奖励先按原世界入账。离场与奖励共用同一次正文事务，不依赖额外的杂项请求。 */
export function returnFromWorld(turn: number, messageId: number) {
  const m = useMisc.getState();
  const oldClock = statusClockMinutes(m.worldTime, m.paradiseTime);
  const records = useWorldRecord.getState();
  const visit = records.getActive();
  leaveWorld(m.worldName, turn);
  leavePreviousScene('轮回乐园');
  if (visit) {
    records.updateRecord(visit.id, { departureMessageId: messageId });
    records.leaveActive({ turn, worldTime: m.worldTime });
  }
  const home = realmIdentity(usePlayer.getState().profile.homeParadise);
  m.setTime({ worldName: home.name, worldTime: m.paradiseTime });
  m.setWeather('');
  m.setWeatherFx('', '');
  m.setEconomy(null);
  const p = usePlayer.getState().profile;
  usePlayer.getState().setProfile({ identity: '', location: home.name + '·' + home.room, worldSource: 0, sourceJournal: undefined,
    status: clearDepartureStatus(p.status || ''), statusEffects: (p.statusEffects ?? []).filter(e => !departureTimer(e.name)) });
  const newClock = statusClockMinutes(m.paradiseTime);
  expireStatuses(undefined, oldClock, oldClock != null && newClock != null ? newClock - oldClock : 0, true);
  flushWorldBoundary();
  onStateCommit(() => bumpEvoEpoch('世界结算回归'));
}

function applyWorldScope(world: WorldOption, inheritFrom: string | undefined, turnNow: number) {
  leavePreviousScene(world.name, world.worldType === '休闲世界');
  const economy = inheritFrom ? useWorldRecord.getState().getById(inheritFrom)?.departureEconomy : undefined;
  useMisc.getState().setEconomy(economy ?? seedEconomy({
    worldName: world.name || '', desc: `${world.desc ?? ''} ${world.worldType ?? ''}`, turn: turnNow,
  }));
  if (!inheritFrom) {
    const seeds = seedRumorsFromWorldCard({
      plotDrift: world.plotDrift, priorLegacy: world.priorLegacy,
      worldTime: useMisc.getState().worldTime, turn: turnNow,
    });
    for (const s of seeds) useMisc.getState().addRumor({ name: s.name, impact: s.impact, scope: s.scope, node: s.node });
  } else {
    thawWorld(world.name, inheritFrom);
    useMisc.getState().thawTasksOfWorld(world.name, inheritFrom);
  }
  // 清理旧档里尚在场、但明确属于其他世界的势力。
  const F = useFaction.getState();
  const norm = (s: string) => s.replace(/[\s·•・\-—_,，。、|｜（）()【】]/g, '').toLowerCase();
  const nn = norm((world.name || '').trim());
  if (nn) for (const f of Object.values(F.factions)) {
    if (!f.inCurrentWorld) continue;
    const fw = norm((f.worldName || '').trim());
    if (fw && !fw.includes(nn) && !nn.includes(fw)) F.setWorld(f.id, false);
  }
}

/** 同步完成离场、入场和职业任务，全部成功才允许发送入场消息。 */
export function activateWorldCard(world: WorldOption, messageId: number, opts?: EntryQuests, inheritFrom?: string) {
  if (!world.name.trim()) throw Error('请先填写世界名称。');
  return runStateTransaction('切换世界', () => {
    const previous = useMisc.getState();
    const turn = previous.turnCount;
    const oldName = previous.worldName?.trim();
    if (oldName && !isHomeWorld(oldName)) leaveWorld(oldName, turn);
    const WR = useWorldRecord.getState();
    const info = { name: world.name, tier: String(world.tier || ''), turn };
    const source = inheritFrom && WR.getById(inheritFrom);
    if (inheritFrom && (!source || source.status === 'draft' || !sameWorld(source.name, world.name))) {
      throw Error('选中的历史记录已改变，请重新选择世界。');
    }
    const id = inheritFrom ? WR.inheritWorld({ ...info, fromId: inheritFrom }) : WR.activateWorld(info);
    const cardSnapshot = snapshotWorldCard(world);
    const oldCard = source ? source.cardSnapshot : WR.getById(id)?.cardSnapshot;
    const changes = revisedCardFields(oldCard, cardSnapshot);
    WR.updateRecord(id, {
      entryMessageId: messageId, cardSnapshot, entrySnapshot: true, entryScoped: true,
      entryProfTasks: opts?.profTasks?.map(({name,desc,reward})=>({name,desc,reward})),
      entryChanges: changes.length ? changes : undefined,
      name: world.name, ...(info.tier ? { tier: info.tier } : {}),
    });
    previous.setTime({ worldName: world.name, worldTime: '' }, true);
    if (world.tier) previous.setWorldTier(String(world.tier));
    // 卡片的切入点可能是一整段故事。首楼只使用已确定的世界名，具体落点和天气由入场正文给出。
    previous.setWeather('');
    previous.setWeatherFx('', '');
    usePlayer.getState().setProfile({
      identity: isHomeWorld(world.name) ? '' : (world.identity || '').trim(),
      location: world.name.trim(),
      worldSource: 0, sourceJournal: undefined,
    });
    if (world.worldType === '休闲世界') {
      // 本次不消耗在乐园约好的同行名额。临时离场，返园时恢复组队。
      for (const n of preparedTeammates(world.name))
        useNpc.getState().upsertNpc(n.id, { partyMember: false, onScene: false });
    } else bindPreparedParty(world.name);
    applyWorldScope(world, inheritFrom, turn);
    if (opts?.profTasks?.length) useMisc.getState().addProfQuests(opts.profTasks);
    flushWorldBoundary();
    return id;
  });
}

export type Departure = { history: ChatMessage[]; misc: ReturnType<typeof useMisc.getState>; profile: ReturnType<typeof usePlayer.getState>['profile'] };
export interface EntrySession {
  turns: TurnManager;
  pending(): boolean;
  ready(): Promise<boolean>;
  beforeTurn(current: () => boolean): Promise<boolean>;
  rows(): ChatMessage[];
  nextId(): number;
  append(row: ChatMessage): void;
  publish(text: string, rows: ChatMessage[], id: number): Promise<string | undefined>;
  onEnter(): void;
  error(text: string): void;
}

export async function enterWorld(ctx: EntrySession, world: WorldOption, opts: EntryQuests | undefined,
  afterEntry: () => void, summarize: (id: string, departure: Departure) => Promise<boolean>) {
  const { turns } = ctx;
  if (turns.busy) { ctx.error('正在处理本回合，请稍后再进入世界。'); return; }
  if (!world.name.trim()) { ctx.error('请先填写世界名称。'); return; }
  if (ctx.pending() || (turns.snapshot().unfinished && !turns.isSettling())) {
    ctx.error('请先处理未完成的回合，再进入新世界。');
    return;
  }
  const warning = vaultEntryWarning();
  if (warning && typeof window !== 'undefined' && !window.confirm(warning)) return;
  await turns.run('world', async () => {
    const live = captureBackground();
    const room = useMp.getState();
    let lock: RoomLock | undefined;
    try {
      ctx.error('');
      if (!await ctx.ready() || !live() || !await ctx.beforeTurn(live)) return;
      if (!sameRoomTurn(room) || room.status === 'connecting') { ctx.error('房间状态已变，请稍后重试。'); return; }
      if (room.status === 'connected') {
        if (room.role !== 'host') { ctx.error('请由房主带队进入世界。'); return; }
        if (room.turn?.check) { ctx.error('本轮有联合检定，请先完成回合或取消未掷骰的检定。'); return; }
        if (Object.keys(room.turn?.inputs ?? {}).length) { ctx.error('已有队友提交行动，请先完成当前回合。'); return; }
        lock = await mpClient.lockTurn(room);
        if (!lock || !live()) { ctx.error('当前回合未能锁定，请核对房间进度。'); return; }
      }
      if (!sameWorld(useMisc.getState().worldName || realmIdentity(usePlayer.getState().profile.homeParadise).name, world.name)) {
        await closeStoryWorld();
        if (!live()) return;
      }
      const prevActive = previousVisit();
      const previousMessages = ctx.rows();
      const departure = { history: previousMessages, misc: useMisc.getState(), profile: usePlayer.getState().profile };
      const doSummary = prevActive && !prevActive.summary && normWorldName(prevActive.name) !== normWorldName(world.name)
        && confirm(`离开【${prevActive.name}】——要让 AI 为这一趟生成「离世总结」吗？\n（记录主角的所作所为与收获，供日后回看 / 同名再入继承；会调用一次 AI）\n\n确定 = 生成　取消 = 不生成`);
      const last = sameWorld(prevActive?.name, world.name) ? prevActive : useWorldRecord.getState().priorLeftByName(world.name).at(-1);
      let inheritFrom: string | undefined;
      if (last) {
        const evalStr = last.summary?.综合评价 ? `·上次评价 ${last.summary.综合评价}` : '';
        if (confirm(`【${world.name}】检测到历史记录（第 ${last.instanceId} 次${evalStr}）。\n\n确定 = 继承上次的任务、人物和势力，有总结时一并续写。\n取消 = 从新世界开始，旧记录保留在档案中。`)) inheritFrom = last.id;
      }
      if (!sameRoomTurn(room)) { ctx.error('连接已变化，请重新选择世界。'); return; }
      const contextText = worldEntryText(world, opts, !!inheritFrom);
      const id = ctx.nextId();
      activateWorldCard(world, id, opts, inheritFrom);
      bumpEvoEpoch('切世界 → ' + world.name);
      ctx.onEnter();
      afterEntry();
      if (doSummary) void summarize(prevActive.id, departure);
      const current = captureBackground();
      const hostRoom = useMp.getState().room?.roomId;
      ctx.append({ id, role: 'user', content: contextText });
      const worldNarrative = await ctx.publish(contextText, previousMessages, id);
      if (!current() || !hostRoom || hostRoom !== useMp.getState().room?.roomId) return;
      // 联机·房主进世界 = 共享回合：把入场正文 + 世界态广播给全房（含 povMode——进世界是大家一起进的共享事件，不走分头三段式，跟结算一样）。否则来宾那边没正文、世界也不同步。
      const mpNow = useMp.getState();
      if (mpNow.status === 'connected' && mpNow.role === 'host' && worldNarrative) {
        if (!await lock?.publish({ narrative: worldNarrative, turnUser: contextText, world: buildWorldSnapshot() }))
          ctx.error('入场正文已生成，但房间未确认发布。请核对房间状态。');
        else if (lock) void mpClient.refreshAfterSettlement(lock.requestId, () => turns.waitForSettlement(null));
      }
    } catch (error) {
      ctx.error('进入世界失败。' + (error instanceof Error ? error.message : String(error)));
    } finally { lock?.release(); }
  });
}

// 与正常入场共用本地事务，不再触发选卡、离世总结或其他模型调用。
export function replayWorldEntry(entry: import('./worldEntryReplay').EntryReplay | undefined, id: number) {
  if (!entry) return;
  if (entry.id !== id) throw Error('入场楼层与回退点不一致，已停止重放。');
  activateWorldCard(entry.card as unknown as WorldOption, id, {profTasks:entry.tasks}, entry.from);
}
