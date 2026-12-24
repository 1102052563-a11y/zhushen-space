import { reportGenerationFailure } from './generationDiagnostics';
import { buildCosmosSystemPrompt, cleanCosmosName, cosmosNameEq, useCosmos, type CosmosEntity } from '../store/cosmosStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import {
  serializeErasForEvo, stepProgress, phaseOf, needsCriticalEvent, defaultCriticalName,
  planMerges, applyMerge, normDirection, normIntensity, type PotentialEra,
} from './eraModel';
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
      e.power && `实力:${e.power}`,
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
    if (!C.seeded && C.settings.seedMode === 'canon') C.seedFromCanon();
    const seeded = useCosmos.getState();
    if (seeded.entities.length === 0) { console.warn('[Cosmos] 棋盘为空，跳过（请在万族演化里选种子模式/生成）'); return; }
    const hp = (profile.homeParadise || '').trim();
    if (hp) {
      const found = seeded.entities.find(e => cosmosNameEq(e.name, hp));
      if (!found) {
        seeded.upsertEntity({ name: hp, category: '乐园', priority: 0, status: '稳固', power: '主角所属乐园', towardParadise: '主角所属母园', isPlayerKnown: true });
      } else if (!found.isPlayerKnown || !/母园/.test(found.towardParadise)) {
        seeded.upsertEntity({ name: found.name, towardParadise: '主角所属母园', isPlayerKnown: true });
      }
    }
    if (!configured) { reportGenerationFailure({ label: '万族演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Cosmos] API 未配置，跳过万族演化'); return; }
    const settings = seeded.settings;
    if (!settings.entries?.some(e => e.enabled)) { console.warn('[Cosmos] 无启用预设条目，跳过'); return; }
    const auto = settings.participationGate === 'auto' && ((profile.level ?? 1) >= 61 || turn >= 50);
    const unlocked = settings.participationGate !== 'off' && (settings.participationUnlocked || auto);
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
  const focusIds = new Set(focus.keys());
  const focusList = [...focus.values()].map((e) => e.name).join('、') || '（无）';

  const participation = unlocked
    ? '【参与状态】已解锁（中后期）：主角已有资格搅动宇宙格局，可把其世界级战功/重大事件顺着因果反馈到宏观层（需正文有相应分量）。'
    : '【参与状态】未解锁（前期）：主角还没资格影响宏观大势，本轮只推演宇宙自身运转，不要因主角行为去改乐园排行/大阵营态度。';

  return buildCosmosSystemPrompt(seededC.settings.entries)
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
    + `\n\n【当前潜在时代（进度与净干预由前端算·你只给方向与命名）】\n${serializeErasForEvo(useCosmos.getState().eras ?? [])}`;
}

/* 🕰 时代演化·应用 AI 产出 + 前端确定性推进（见 systems/eraModel）。
   AI 只给：名称/描述/因子/本期新增的一节脉络（方向+强度）/临界事件命名。
   前端算死：进度推进（单向不回退）、净干预、临界派生、逻辑合并、数量上限。 */
function applyEraUpdates(raw: unknown[]): void {
  const C = useCosmos.getState();
  let list: PotentialEra[] = [...(C.eras ?? [])];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const name = String(r.name ?? r['名称'] ?? '').trim();
    if (!name) continue;
    if (r.remove || r['移除']) { list = list.filter((e) => e.name !== name); continue; }
    const idx = list.findIndex((e) => e.name === name);
    const prev: PotentialEra = idx >= 0 ? list[idx] : {
      name, pct: 0, phase: '萌芽', drivers: '', blockers: '', desc: '', chain: [],
      startDate: useMisc.getState().paradiseTime || undefined,
    };
    const nodeRaw = (r.node ?? r['脉络'] ?? r['本期进展']) as Record<string, unknown> | undefined;
    const newNodes = nodeRaw && typeof nodeRaw === 'object'
      ? [{
        date: useMisc.getState().paradiseTime || '',
        direction: normDirection(String(nodeRaw.direction ?? nodeRaw['干预方向'] ?? '')),
        intensity: normIntensity(String(nodeRaw.intensity ?? nodeRaw['干预强度'] ?? '')),
        desc: String(nodeRaw.desc ?? nodeRaw['描述'] ?? '').slice(0, 80),
      }]
      : [];
    const next: PotentialEra = {
      ...prev,
      desc: String(r.desc ?? r['描述'] ?? prev.desc).slice(0, 120),
      drivers: String(r.drivers ?? r['推动因子'] ?? prev.drivers).slice(0, 60),
      blockers: String(r.blockers ?? r['抑止因子'] ?? prev.blockers).slice(0, 60),
      chain: [...prev.chain, ...newNodes],
      // ⚠ 进度只由前端按净干预推进——AI 写的百分比一律忽略（写了也不采信）
      pct: newNodes.length ? stepProgress(prev.pct, newNodes) : prev.pct,
    };
    next.phase = phaseOf(next.pct);
    // 达临界且尚无关联临界事件 → 采用 AI 给的名字，没给就用确定性默认名
    if (needsCriticalEvent(next)) {
      next.criticalEvent = String(r.criticalEvent ?? r['临界事件'] ?? '').trim() || defaultCriticalName(next);
      onStateCommit(() => console.log(`[时代] ⚡「${next.name}」达临界(${next.pct}%) → 派生临界事件「${next.criticalEvent}」`));
    }
    if (idx >= 0) list[idx] = next; else list.push(next);
  }
  // 逻辑关联合并（保守判据：≥2 个公共词）
  for (const plan of planMerges(list)) {
    list = applyMerge(list, plan);
    onStateCommit(() => console.log(`[时代] 🔗 合并「${plan.absorb.join('、')}」→「${plan.keep}」`));
  }
  // 数量上限：宇宙层同时酝酿太多时代等于没有重点，保留进度最高的 5 条
  if (list.length > 5) list = [...list].sort((a, b) => b.pct - a.pct).slice(0, 5);
  useCosmos.getState().setEras(list);
}

interface CosmosReply {
  entities?: (Partial<CosmosEntity> & { name: string })[];
  eras?: unknown[];
  digest?: string;
}

export function settleCosmosEvolution(guard: Guard, data: CosmosReply | null) {
  if (!guard.current()) return;
  return runStateTransaction('万族演化', () => {
    applyEraUpdates(Array.isArray(data?.eras) ? data.eras : []);
    const entities = Array.isArray(data?.entities) ? data.entities.filter(e => e?.name) : [];
    const cosmos = useCosmos.getState();
    for (const entity of entities) {
      cosmos.upsertEntity(entity);
      cosmos.markEvolved(String(entity.name), guard.turn);
    }
    cosmos.dedupeEntities();
    const digest = typeof data?.digest === 'string' ? data.digest : '';
    const safeStr = (v: unknown) => typeof v === 'string' ? v : '';
    const detail = entities.map(e => {
      const d = safeStr(Array.isArray(e.deeds) && e.deeds[0] ? e.deeds[0].desc : '') || safeStr(e.status);
      return d ? `${safeStr(e.name) || '某势力'}（${d}）` : safeStr(e.name);
    }).filter(Boolean).slice(0, 12);
    return { n: entities.length, digest, ticker: [digest, ...detail].filter(Boolean).join('　•　') };
  });
}
