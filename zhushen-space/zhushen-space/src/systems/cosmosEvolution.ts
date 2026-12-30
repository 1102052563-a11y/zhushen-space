import { reportGenerationFailure } from './generationDiagnostics';
import { buildCosmosSystemPrompt, cleanCosmosName, cosmosNameEq, cosmosPower, COSMOS_NEWS_LIMIT, DEFAULT_COSMOS_ENTRIES, useCosmos, type CosmosEntity } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { serializeErasForEvo } from './eraModel';
import { evolveEras, serializeEraHistory } from './eraEvolution';
import { buildCosmosNews } from './cosmosNews';
import { evolveCosmosEvents, serializeCosmosEvents } from './cosmosEvents';
import { evolveCosmosTraits, serializeCosmosTraits } from './cosmosTraits';
import { intelMentions } from './cosmosIntel';
import { canCosmosInfluence } from './cosmosActions';
import { onStateCommit, runStateTransaction } from './stateTransaction';

interface Guard { turn: number; current(): boolean }

function serializeCosmosSnapshot(focusIds: Set<string>): string {
  const all = useCosmos.getState().entities;
  if (all.length === 0) return '（宇宙棋盘为空，可据正文/设定按需新建实体）';
  const home = (usePlayer.getState().profile.homeParadise || '').trim() || '轮回乐园';
  const detail = all.filter((e) => focusIds.has(e.id)).map((e) => {
    const bits = [
      `「${cleanCosmosName(e.name)}」[${e.category}·优先级${e.priority}]`,
      `状态:${e.status}${e.destroyed ? '(已覆灭)' : ''}`,
      e.rank ? `排名:${e.rank}` : '',
      e.power && `实力:${cosmosPower(e, home)}`,
      e.territory && `疆域:${e.territory}`,
      e.goal && `动向:${e.goal}`,
      e.towardParadise && `对${home}:${e.towardParadise}`,
      e.relations.length ? `关系:${e.relations.map((r) => `${r.target}(${r.relation})`).join('、')}` : '',
      Object.keys(e.extra).length ? `备注:${Object.entries(e.extra).map(([k, v]) => `${k}:${v}`).join('；')}` : '',
      e.deeds.length ? `近期大事记(新→旧，据此延续走向、勿与之矛盾):${e.deeds.slice(0, 6).map((d) => (d.time ? `[${d.time}]` : '') + d.desc).join(' / ')}` : '',
    ].filter(Boolean);
    return '· ' + bits.join('；');
  });
  const others = all.filter((e) => !focusIds.has(e.id)).map((e) => `${cleanCosmosName(e.name)}(${e.status})`);
  return `【焦点实体（本轮重点推演）】\n${detail.join('\n') || '（无）'}\n\n【其余实体名录（一般不动，必要时可微调）】\n${others.join('、') || '（无）'}`;
}

// 初始棋盘和参与门槛属于本地进度。先原子化准备它们，再据此生成请求，不跨网络等待持有事务。
export function prepareCosmosEvolution(guard: Guard, narrative: string, eraRule: string, configured: boolean) {
  if (!guard.current()) return;
  const profile = usePlayer.getState().profile;
  const { turn } = guard;
  const board = runStateTransaction('万族演化准备', () => {
    const C = useCosmos.getState();
    if (!C.seeded && !C.entities.length && C.settings.seedMode === 'canon') C.seedFromCanon();
    const seeded = useCosmos.getState();
    if (!seeded.entities.length && seeded.settings.seedMode === 'random') {
      reportGenerationFailure({ label: '万族演化', stage: '配置', error: '请先在万族演化设置中生成随机棋盘。' });
      return;
    }
    const hp = (profile.homeParadise || '').trim() || '轮回乐园';
    const found = seeded.entities.find(e => cosmosNameEq(e.name, hp));
    if (!found) {
      seeded.upsertEntity({ name: hp, category: '乐园', priority: 0, status: '稳固', power: '主角所属乐园', towardParadise: '主角所属母园', isPlayerKnown: true });
    } else if (!found.isPlayerKnown || !/母园/.test(found.towardParadise)) {
      seeded.upsertEntity({ name: found.name, towardParadise: '主角所属母园', isPlayerKnown: true });
    }
    if (!configured) { reportGenerationFailure({ label: '万族演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Cosmos] API 未配置，跳过万族演化'); return; }
    const settings = seeded.settings;
    if (!settings.entries?.some(e => e.enabled)) {
      reportGenerationFailure({ label: '万族演化', stage: '配置', error: '请先启用至少一个万族演化预设条目。' });
      return;
    }
    const unlocked = canCosmosInfluence(settings, turn, profile.level ?? 1);
    if (unlocked && !settings.participationUnlocked) seeded.setSettings({ participationUnlocked: true });
    return { seededC: useCosmos.getState(), unlocked };
  });
  if (!board) return;
  const { seededC, unlocked } = board;

  // 焦点选择：分组轮换——乐园选 paradisePerTurn 个、其他选 otherPerTurn 个；每组从"上回合更新过的"随机保留 continueCount 个做延续，
  // 其余名额轮换给"上回合没更新的"(最久没更新优先)，避免某些势力一直更新、某些一直不更新。当前任务世界相关的势力始终纳入。
  const all = seededC.entities.filter((e) => !e.destroyed);
  const norm = (s: string) => s.replace(/[\s·•・\-—_,，。、|｜()（）【】]/g, '').toLowerCase();
  const nw = norm((useMisc.getState().worldName || '').trim());
  const lastRun = all.reduce((m, e) => Math.max(m, e.lastEvolvedTurn || 0), 0);   // 上一次演化的回合
  const lastFocus = new Set(lastRun > 0 ? all.filter((e) => (e.lastEvolvedTurn || 0) === lastRun).map((e) => e.id) : []);
  const pickRand = (arr: CosmosEntity[], n: number): CosmosEntity[] => { const a = [...arr]; const out: CosmosEntity[] = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(Math.random() * a.length), 1)[0]); return out; };
  const selectGroup = (group: CosmosEntity[], quota: number, cont: number): CosmosEntity[] => {
    const q = Math.min(Math.max(0, quota), group.length);
    if (q === 0) return [];
    const prev = group.filter((e) => lastFocus.has(e.id));                                   // 上回合更新过的(可延续)
    const fresh = group.filter((e) => !lastFocus.has(e.id)).sort((a, b) => (a.lastEvolvedTurn || 0) - (b.lastEvolvedTurn || 0));  // 上回合没更新的，最久优先
    const continued = pickRand(prev, Math.min(cont, q));                                      // 延续：随机保留
    let out = [...continued, ...fresh.slice(0, q - continued.length)];                        // 其余名额给轮换
    if (out.length < q) out = [...out, ...prev.filter((e) => !out.includes(e)).slice(0, q - out.length)];  // fresh 不够则用剩余 prev 补
    return out;
  };
  const cont = Math.max(0, seededC.settings.continueCount ?? 1);
  const focus = new Map<string, CosmosEntity>();
  selectGroup(all.filter((e) => e.category === '乐园'), seededC.settings.paradisePerTurn ?? 3, cont).forEach((e) => focus.set(e.id, e));
  selectGroup(all.filter((e) => e.category !== '乐园'), seededC.settings.otherPerTurn ?? 5, cont).forEach((e) => focus.set(e.id, e));
  if (nw) all.filter((e) => { const n = norm(e.name); return n.length >= 2 && (nw.includes(n) || n.includes(nw)); }).forEach((e) => focus.set(e.id, e));  // 当前世界相关始终纳入
  // 事件参与方优先续写，其他席位照常轮换。
  for (const event of seededC.events) {
    if (event.stage === '已结束') continue;
    for (const e of all) if (event.factions.includes(e.name)) focus.set(e.id, e);
  }
  // 关注改变观察重点，不直接改变局势。给普通轮换保留名额，额外跟进两方。
  all.filter(e => !focus.has(e.id) && seededC.tracked.some(n => cosmosNameEq(n, e.name)))
    .sort((a, b) => a.lastEvolvedTurn - b.lastEvolvedTurn).slice(0, 2).forEach(e => focus.set(e.id, e));
  const focusIds = new Set(focus.keys());
  const focusList = [...focus.values()].map((e) => e.name).join('、') || '（无）';

  const participation = unlocked
    ? '【参与状态】已解锁（中后期）：主角已有资格搅动宇宙格局，可把其世界级战功/重大事件顺着因果反馈到宏观层（需正文有相应分量）。'
    : '【参与状态】未解锁（前期）：主角还没资格影响宏观大势，本轮只推演宇宙自身运转，不要因主角行为去改乐园排行/大阵营态度。';

  const blank = seededC.settings.seedMode === 'blank';
  // 空白棋盘保留自定义提示词，不把内置原著战争、复苏和既定结局当作当前宇宙的事实。
  const entries = seededC.settings.entries.filter(e => !blank ||
    !['cos-mechanics', 'cos-flavor', 'cos-autonomy'].includes(e.identifier) ||
    !DEFAULT_COSMOS_ENTRIES.some(d => d.identifier === e.identifier && d.content === e.content));
  const blankRule = blank
    ? '\n\n【空白起步】仅从已知母园与正文出发。新阵营必须使用正文中实际出现的全名，不凭空补齐七乐园、原著事件或时代。只记录宇宙级势力，排除当地帮派与人物。无依据时返回 {"entities":[],"eras":[],"events":[],"digest":""}。'
    : '';
  return buildCosmosSystemPrompt(entries)
    .replaceAll('${cosmos_snapshot}', serializeCosmosSnapshot(focusIds))
    .replaceAll('${story_text}', narrative)
    .replaceAll('${focus_list}', focusList)
    .replaceAll('${player_name}', profile.name || '主角')
    .replaceAll('${player_tier}', `${profile.tier || '一阶'} Lv.${profile.level ?? 1}`)
    .replaceAll('${home_paradise}', (profile.homeParadise || '').trim() || '轮回乐园')
    .replaceAll('${turn}', String(turn))
    .replaceAll('${participation}', participation)
    // 🕰 时代演化（宇宙层慢变量）：进度/净干预/临界派生/合并全由 eraModel 前端算好后一并喂进去
    + '\n\n' + eraRule
    + `\n\n【当前潜在时代（进度与净干预由前端算·你只给方向与命名）】\n${serializeErasForEvo(seededC.eras)}`
    + '\n\n' + serializeEraHistory(seededC.eraHistory)
    + '\n\n' + serializeCosmosEvents(seededC.events)
    + '\n\n' + serializeCosmosTraits([...focus.values()]) + blankRule;
}

interface CosmosReply {
  entities?: (Partial<CosmosEntity> & { name: string })[];
  eras?: unknown[];
  events?: unknown[];
  digest?: string;
}

function withContacts(entities: CosmosEntity[], mentions: ReturnType<typeof intelMentions>, turn: number, world: string) {
  if (!mentions.length) return entities;
  return entities.map(e => {
    const found = mentions.find(m => m.name === e.name);
    if (!found || (e.contact?.turn ?? -1) >= turn) return e;
    return { ...e, isPlayerKnown: true, contact: { turn, world, text: found.text } };
  });
}

/** 正文逐轮记录最近一次亲历。与模型推演解耦，间隔内的会面也不会漏掉。 */
export function recordCosmosContacts(turn: number, narrative: string, mvu: boolean) {
  const { settings, entities } = useCosmos.getState();
  if (!settings.enabled || (mvu && !settings.mvuEnabled) || !entities.length) return;
  const mentions = intelMentions(entities, narrative, usePlayer.getState().profile.name);
  const world = useMisc.getState().worldName?.trim() || usePlayer.getState().profile.homeParadise?.trim() || '轮回乐园';
  if (mentions.length) useCosmos.setState({ entities: withContacts(entities, mentions, turn, world) });
}

export function settleCosmosEvolution(guard: Guard, data: CosmosReply | null, narrative = '') {
  if (!guard.current() || !data) return;
  return runStateTransaction('万族演化', () => {
    const cosmos = useCosmos.getState();
    const { paradiseTime: date, worldName } = useMisc.getState();
    const home = usePlayer.getState().profile.homeParadise?.trim() || '轮回乐园';
    // 开局尚未进入任务世界时，接引大厅和情报的记录地点都归所属母园。
    const world = worldName?.trim() || home;
    const blank = cosmos.settings.seedMode === 'blank';
    const entities = (Array.isArray(data?.entities) ? data.entities : []).filter(e => {
      const name = typeof e?.name === 'string' ? cleanCosmosName(e.name) : '';
      return !!name && (!blank || narrative.includes(name) || cosmos.entities.some(v => cosmosNameEq(v.name, name)));
    });
    const rows = Array.isArray(data?.eras) ? data.eras : [];
    const waitingForFirstFaction = blank && !entities.length && !cosmos.eras.length && cosmos.entities.every(e => cosmosNameEq(e.name, home));
    const era = evolveEras(cosmos.eras, cosmos.eraHistory, waitingForFirstFaction ? [] : rows,
      { turn: guard.turn, date });
    cosmos.setEras(era.eras);
    for (const update of era.updates) onStateCommit(() => console.log('[时代] ' + update));
    for (const entity of entities) {
      cosmos.upsertEntity(entity);
      cosmos.markEvolved(entity.name, guard.turn);
    }
    cosmos.dedupeEntities();
    const evolution = evolveCosmosEvents(cosmos.events, Array.isArray(data?.events) ? data.events : [], {
      turn: guard.turn, world, entities: useCosmos.getState().entities, narrative, blank,
    });
    for (const event of evolution.ended) {
      for (const name of event.factions) {
        cosmos.appendDeed(name, { eventId: event.id, time: date || '第' + guard.turn + '回合', desc: '「' + event.name + '」' + event.outcome });
        cosmos.markEvolved(name, guard.turn);
      }
    }
    const evolved = evolveCosmosTraits(cosmos.entities, useCosmos.getState().entities, evolution.events, guard.turn, narrative);
    // 首轮铺盘和当轮新建的势力，可能尚未在正文提交时出现。
    const mentions = intelMentions(evolved, narrative, usePlayer.getState().profile.name);
    const after = withContacts(evolved, mentions, guard.turn, world);
    const digest = typeof data?.digest === 'string' && (!blank || entities.length === data.entities?.length)
      ? data.digest.trim().slice(0, 160) : '';
    const news = buildCosmosNews(cosmos.entities, after, { turn: guard.turn, home, date, world,
      digest: evolution.ended.length ? '' : digest, updates: era.updates, events: evolution.updates });
    if (news && mentions.length) news.mentions = mentions;
    useCosmos.setState({
      entities: after,
      seeded: cosmos.seeded || after.length > 0,
      eraHistory: era.history,
      events: evolution.events,
      news: news ? [news, ...cosmos.news].slice(0, COSMOS_NEWS_LIMIT) : cosmos.news,
    });
    return { n: entities.length, digest: news?.digest || (era.eras !== cosmos.eras ? '时代脉络已更新' : '') };
  });
}
