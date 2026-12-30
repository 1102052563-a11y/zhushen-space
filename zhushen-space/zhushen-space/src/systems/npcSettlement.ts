import type { Deed } from '../store/characterStore';
import { equipmentGradeNumber, ITEM_GRADES } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { useNpc, type NpcRecord, type NpcOwnedItem } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { noteGeneratedStory } from './mvu/replayProfiles';
import { pickExitReason } from './castHint';
import { withGrowthGuardCtx, type GrowthGuardCtx } from './npcGrowthGuard';
import { contractorBaseline } from './paradiseFame';
import { isHomeWorld } from './playerVitals';
import { reputeSeenBy } from './reputation';
import { sanitizeEntryName } from './stateApply';
import { parseAllCharCommands, applyCharacterCommands, parseAllNpcCommands, applyNpcCommands } from './stateParser';
import { runStateTransaction } from './stateTransaction';
import { captureTurnValues, recordTurnChanges } from './turnChanges';
import { settleWorldSource } from './worldSource';
import { takeRelationshipColumns, unawareOfPrivateEvent, type RelationshipBatch } from './npcRelationship';
import { firstNpcRelations } from './npcCanonRelations';
import { castNames, sceneFacts } from './mvu/castScene';
import { keyOf } from './mvu/castFields';
import { isTransientSummon } from './summonIdentity';
import { isPetLike } from './petEvolution';
import { isLockedKey, lkNpcField } from '../store/lockStore';
import { scopeOfNpc, sameWorld } from './worldScope';
import {
  archiveField, canUsePrivateArchive, ensurePrivateArchive, isPrivateArchiveKey, mergePrivateArchive,
  PRIVATE_ARCHIVE_CONTAINERS, readPrivateArchive, requireInitialPrivateArchive,
} from './privateArchive';
import { PRIVATE_KEYS } from './privateCols';

// 解析 npc.<id> = {n:"..",r:"..",..} 短键骨架
export function parseSkeleton(stateCommands: string): { id: string; short: Record<string, unknown> } | null {
  const m = /npc\.([CG]\d+)\s*=\s*\{([\s\S]*)\}/.exec(stateCommands || '');
  if (!m) return null;
  const short: Record<string, unknown> = {};
  const kv = /"?(\w+)"?\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/g;
  let k: RegExpExecArray | null;
  while ((k = kv.exec(m[2]))) {
    const key = k[1]; const val = k[2];
    short[key] = val.startsWith('"') ? val.slice(1, -1).replace(/\\"/g, '"') : Number(val);
  }
  return { id: m[1], short };
}

type Entry = { id: string; name?: string; type?: string; stateCommands?: string; note?: string; status?: string };
export type EntryResult = { entries?: Entry[]; exits?: { id: string }[]; deedsUpdates?: Record<string, string | Deed> };

// 首建信息可能分散在骨架、编号列和短指令。先筛选再分配编号，避免随后的技能和装备给临时单位建壳。
function selectEntries(entries: Entry[], narrative: string, commands: ReturnType<typeof parseAllNpcCommands>, reply: string) {
  const details = new Map<string, Record<string, unknown>>();
  for (const entry of entries) if (entry?.type === 'new') details.set(entry.id, {});
  if (!details.size) return entries;
  for (const cmd of commands) {
    const fields = details.get(cmd.id);
    if (fields && cmd.type === 'add') details.set(cmd.id, { ...fields, ...cmd.payload });
  }
  for (const [, id, field, value] of reply.matchAll(/\bcharacter\.([CG]\d+)\.(npcTag|owner|status)\s*=\s*"([^"]*)"/g)) {
    const fields = details.get(id);
    if (fields) fields[field] = value;
  }
  const chosen = new Map<string, { entry: Entry; owned: boolean }>();
  for (const entry of entries) {
    if (entry?.type !== 'new') continue;
    const short = parseSkeleton(entry.stateCommands ?? '')?.short ?? {};
    const fields = details.get(entry.id)!;
    const name = sanitizeEntryName(String(entry.name ?? short.n ?? '').split('|')[0]);
    const tag = fields.类别 ?? fields.npcTag ?? fields.tag ?? fields.标签 ?? short.tag;
    const row = { ...short, ...fields, 姓名: name, 类别: tag, 身份: fields.身份 ?? fields['2'],
      状态: fields.状态 ?? fields.status ?? fields['4'] ?? entry.status, 背景: fields.背景 ?? fields['10'] ?? short.bg ?? entry.note };
    if (isTransientSummon(row, narrative)) continue;
    const key = keyOf(name);
    const owned = (tag === '宠物' || tag === '召唤物') && /^(B1|[CG]\d+)$/.test(String(fields.主人 ?? fields.owner ?? short.ow));
    // 同批误建两档时保留明确的归属信息，不把另一编号的技能、状态拼进来。
    if (!chosen.has(key) || (owned && !chosen.get(key)?.owned)) chosen.set(key, { entry, owned });
  }
  const keep = new Set([...chosen.values()].map(v => v.entry));
  return entries.filter(entry => entry?.type !== 'new' || keep.has(entry));
}

function applyEntryResult(result: EntryResult, turn: number, entryGuardCtx: GrowthGuardCtx,
  commands: ReturnType<typeof parseAllNpcCommands> = [], reply = ''): Set<string> {
  const npc = useNpc.getState();
  const createdIds = new Set<string>();
  if (!result) return createdIds;

  // 已占用 id（含本批次新分配），用于防止"新角色复用已有 id 覆盖旧角色"
  const used = new Set(Object.keys(npc.npcs));
  const isReal = (r: NpcRecord | undefined) =>
    !!(r && r.name && r.name !== r.id && (r.realm || r.personality || r.background));
  const nextFreeCId = () => { let n = 1; while (used.has(`C${n}`)) n++; return `C${n}`; };
  // ── 同名去重：name→id（含已有真实角色 + 本批次新建），避免一次生成两个同名 NPC ──
  const nameToId = new Map<string, string>();
  for (const r of Object.values(npc.npcs)) {
    if (isReal(r)) nameToId.set((r.name as string).split('|')[0].trim(), r.id);
  }

  // 本回合即死亡的角色不建档：登场条目里带死亡关键词的 new 直接跳过
  const DEATH_RE = /(死亡|死了|已死|身亡|毙命|丧命|气绝|阵亡|被杀|被击杀|被斩杀|被击毙|被秒杀|被消灭|被摧毁|灰飞烟灭|化为灰烬|当场死|一击毙命|尸体|尸首|断气)/;
  const narrativeNow = entryGuardCtx.narrative;
  for (const e of selectEntries(Array.isArray(result.entries) ? result.entries : [], narrativeNow, commands, reply)) {
    if (typeof e?.id !== 'string' || !e.id) continue;
    if (e.type === 'new') {
      const skel = parseSkeleton(e.stateCommands ?? '');
      const rawFull = String(e.name ?? skel?.short?.n ?? '').trim();
      const genderSuffix = rawFull.includes('|') ? rawFull.slice(rawFull.indexOf('|')) : '';
      const nameKey = sanitizeEntryName(rawFull.split('|')[0]);   // 去"|性别"后缀 + 剥罗马音注释(ENTRY_NAME_CN护栏)，确保同名能匹配
      const storeName = nameKey ? nameKey + genderSuffix : (e.name ?? '');   // 落档名：清洗后的名 + 保留原"|性别"后缀
      // 本回合即死亡：条目自带死亡关键词，或正文里该角色名紧邻死亡描述 → 不建档
      const blob = `${e.name ?? ''} ${e.status ?? ''} ${e.note ?? ''} ${e.stateCommands ?? ''}`;
      const deadInNarr = !!(nameKey && narrativeNow.includes(nameKey) &&
        DEATH_RE.test(narrativeNow.slice(Math.max(0, narrativeNow.indexOf(nameKey) - 40), narrativeNow.indexOf(nameKey) + 80)));
      if (DEATH_RE.test(blob) || deadInNarr) {
        console.warn(`[NPC] 跳过为本回合即死亡的新角色「${nameKey || e.id}」建档`);
        continue;
      }
      // 【杜绝无名编号NPC·根因】new 角色没有真实姓名（空 / 等于编号ID C\d+·G\d+）→ 一律不建档。
      // 哪怕带了骨架(六维/生物强度/血条)也丢弃：真实角色演化必给中文名(ENTRY_NAME_CN_RULE)，AI 连名都不给＝
      // 当它不存在，等它下次"带名"出现再建——无名骨架正是面板里"凭空冒出来的 C11/C22"。
      const nameReal = !!nameKey && nameKey !== e.id && !/^[CG]\d+$/i.test(nameKey);
      if (!nameReal) {
        console.warn(`[NPC] 丢弃无真实姓名的新角色（id=${e.id}, name=${nameKey || '∅'}${skel ? ' · 有骨架但无名' : ''}）`);
        continue;
      }
      // 纯英文/罗马音名新角色 → 一律不建档（治「同一角色·中文名+罗马音名各建一个」，如 猗窝座 + Akaza 重复两条）：
      //   新角色本就必须中文名(ENTRY_NAME_CN_RULE)；纯拉丁名要么违规、要么是**已有中文角色的罗马音重提**——机器无法跨语言映射到那条中文档案，
      //   下面的同名复用又是按中文名匹配（Akaza≠猗窝座 命中不了）。故此处直接丢弃，等 AI 下轮按规则用中文名登场再建（届时中文名会命中同名复用、并入已有档案）。
      if (nameKey && !/[一-鿿]/.test(nameKey)) {
        console.warn(`[NPC] 丢弃纯英文/罗马音名新角色「${nameKey}」（违反 ENTRY_NAME_CN_RULE·防「中文名+罗马音各建一条」跨语言重复；等 AI 用中文名再登场）`);
        continue;
      }
      // 已存在/本批已建同名真实角色 → 复用其ID当作"重新登场"，不再新建（防重复）
      const dupId = nameKey ? nameToId.get(nameKey) : undefined;
      if (dupId && useNpc.getState().npcs[dupId]) {
        npc.setScene(dupId, true, turn);
        console.warn(`[NPC] 演化出现同名「${nameKey}」，复用已有ID ${dupId}，跳过新建（防重复）`);
        continue;
      }
      let id = skel?.id ?? e.id;
      const exist = useNpc.getState().npcs[id];
      // 该 id 已被"另一个真实角色"占用，而本条是新角色 → 重新分配空闲 id，避免覆盖
      const sameChar = !!(exist && e.name && exist.name === e.name);
      if (exist && (isReal(exist) || createdIds.has(id)) && !sameChar) {
        const fresh = nextFreeCId();
        console.warn(`[NPC] 演化把新角色「${e.name ?? '?'}」分配到已占用ID ${id}（${exist.name}），改用空闲ID ${fresh} 防止覆盖`);
        id = fresh;
      }
      // 非 C/G 编号（AI 自创 P_xxx 等）→ 改用空闲 C 编号，保证后续短指令(均按 C\d+ 匹配)能识别、面板可点开
      if (!/^[CG]\d+$/.test(id) && !useNpc.getState().npcs[id]) {
        const fresh = nextFreeCId();
        console.warn(`[NPC] 登场新角色「${e.name ?? '?'}」使用非法ID ${id}，改用 ${fresh}`);
        id = fresh;
      }
      used.add(id);
      if (nameKey) nameToId.set(nameKey, id);   // 登记新建名字，使本批后续同名条目并入此角色
      if (skel) withGrowthGuardCtx(entryGuardCtx, () => npc.applySkeleton(id, skel.short));
      else npc.upsertNpc(id, { name: storeName || id, onScene: true });
      npc.setScene(id, true, turn);
      // 世界默认标签（演化不产 npcTag）：新 NPC 若还没标签，按当前世界定档——**任务世界=土著(默认)**、乐园/枢纽=契约者。
      // 治"任务世界原住民没标土著 → 轨道A自治把他当契约者、凭空花乐园币逛主神空间/任务世界寻宝"(用户报)。AI 后续可用 character.<id>.npcTag 覆盖(如罕见的外来契约者)。
      // 同时落 worldName（世界作用域·公理1）：土著归属本世界，离世时 freezeWorld 靠它定位该冻谁。
      {
        const curWorld = (useMisc.getState().worldName || '').trim();
        if (!useNpc.getState().npcs[id]?.npcTag) npc.upsertNpc(id, { npcTag: isHomeWorld(curWorld) ? '契约者' : '土著' });
        if (!useNpc.getState().npcs[id]?.worldName && curWorld && !isHomeWorld(curWorld)) npc.upsertNpc(id, { worldName: curWorld });
        // 初始态度基线（而不是恒定 10）。⚠ 两条**互斥**的通道，混起来就破了 NATIVE_UNAWARE_RULE：
        //   · 契约者 → 读「乐园声望」（跨世界名号·土著对此一无所知）
        //   · 土著   → 读「本世界四维声誉」里**他所属圈子看的那一维**（官府看官方、黑道看暗域…）
        // 只在 AI 还没给过态度（仍是默认 10）时铺基线，绝不覆盖演化写入的值。
        const rec0 = useNpc.getState().npcs[id];
        if (rec0 && (rec0.trust ?? 10) === 10 && (rec0.respect ?? 10) === 10) {
          if (rec0.npcTag === '契约者') npc.upsertNpc(id, contractorBaseline());
          else if (rec0.npcTag === '土著') {
            const rep = usePlayer.getState().profile.repute;
            if (rep) {
              const seen = reputeSeenBy(rep, `${rec0.realm ?? ''} ${rec0.profession ?? ''} ${rec0.title ?? ''}`);
              // 六级档 0~5 → 尊重 0~40（默认档 2 → 16，与旧的恒定 10 同量级但有了差异）
              npc.upsertNpc(id, { respect: Math.round(seen.level * 8), trust: 10 + Math.round((seen.level - 2) * 2) });
            }
          }
        }
      }
      createdIds.add(id);
    } else {
      // reentry / 已存在
      let rid = e.id;
      // 重新登场也用了非法ID且该ID不存在 → 先按姓名找回已建档角色，找不到再分配空闲 C 编号，绝不新建非法ID空壳
      if (!/^[CG]\d+$/.test(rid) && !useNpc.getState().npcs[rid]) {
        const byName = e.name ? nameToId.get(String(e.name).split('|')[0].trim()) : undefined;
        rid = byName ?? nextFreeCId();
        used.add(rid);
        console.warn(`[NPC] 重新登场用非法ID ${e.id}，改用 ${rid}`);
      }
      // 防臆造：reentry 指向的角色档案不存在、又没有真实姓名可立档 → 不要凭空 setScene 出一个无名编号空壳
      const reName = String(e.name ?? '').split('|')[0].trim();
      const reReal = !!reName && !/^[CG]\d+$/i.test(reName);
      if (!useNpc.getState().npcs[rid] && !reReal) {
        console.warn(`[NPC] 跳过臆造的重入空壳 ${rid}（无既有档案且无真实姓名）`);
        continue;
      }
      const previous = useNpc.getState().npcs[rid];
      if (previous) {
        const fact = sceneFacts(castNames(previous), narrativeNow, previous.gender);
        if (previous.archived || previous.frozenAt != null || previous.isCanonLocked || isLockedKey(lkNpcField(rid, 'onScene')) ||
          (scopeOfNpc(previous) === 'world' && previous.worldName && !sameWorld(previous.worldName, useMisc.getState().worldName)) ||
          (fact.kind === 'mention' && !fact.local)) continue;
      }
      npc.setScene(rid, true, turn);
      if (typeof e.name === 'string' && e.name) npc.upsertNpc(rid, { name: e.name });
      // 补标签（旧档 / 早期无 npcTag 的 NPC 重新登场时纠正）：只在缺标签时按当前世界补，绝不覆盖已有标签——任务世界=土著、乐园/枢纽=契约者
      // 同时补 worldName（老存档迁移）：能重新登场说明他就在本世界，补上后离世才冻得掉。
      {
        const curWorld = (useMisc.getState().worldName || '').trim();
        if (!useNpc.getState().npcs[rid]?.npcTag) npc.upsertNpc(rid, { npcTag: isHomeWorld(curWorld) ? '契约者' : '土著' });
        if (!useNpc.getState().npcs[rid]?.worldName && curWorld && !isHomeWorld(curWorld)) npc.upsertNpc(rid, { worldName: curWorld });
      }
      const loc = /loc\.[CG]\d+\s*=\s*([^\n]+)/.exec(e.stateCommands ?? '');
      if (loc) npc.upsertNpc(rid, { extra: { ...(useNpc.getState().npcs[rid]?.extra ?? {}), 位置: loc[1].trim() } });
    }
  }
  // 离场：顺手记一句"去向"（systems/castHint.ts），下一轮注入 <角色动向提示> 的「刚刚离场」段——
  // 治"人说走就走、正文里再无交代"。确定性取词，不花 API。
  for (const x of Array.isArray(result.exits) ? result.exits : []) {
    if (!x?.id || !useNpc.getState().npcs[x.id] || isLockedKey(lkNpcField(x.id, 'onScene'))) continue;
    npc.setScene(x.id, false);
    const rec = useNpc.getState().npcs[x.id];
    if (rec) npc.upsertNpc(x.id, { auto: { ...(rec.auto ?? { phase: 'hub', turns: 0 }), exitReason: pickExitReason(rec, turn), readyToEnter: false, enterReason: undefined } });
  }
  for (const [id, deed] of Object.entries(result.deedsUpdates ?? {})) {
    const n = useNpc.getState().npcs[id];
    if (!n || isLockedKey(lkNpcField(id, 'deedLog')) || unawareOfPrivateEvent(n, narrativeNow)) continue;
    if (typeof deed === 'string') npc.appendDeed(id, deed);
    else if (deed && typeof deed === 'object') npc.appendDeed(id, deed); // {time,location,description}
  }
  return createdIds;
}

/** 只在回复通过时效校验后进入，登退场、编号修复与正文属性共用一个检查点。 */
export function settleNpcEntry(result: EntryResult, turn: number, growth: GrowthGuardCtx, applyAttrs: () => void) {
  return runStateTransaction('NPC 登场与离场', () => {
    const before = captureTurnValues();
    const created = applyEntryResult(result, turn, growth);
    useNpc.getState().normalizeNpcIds();
    useNpc.getState().dedupeByName();
    useNpc.getState().dedupeAliasNpcs();
    applyAttrs();
    for (const id of created) completeEntryRelations(id);
    if (before.npcs !== useNpc.getState().npcs) settleWorldSource(before, turn, growth.narrative, 'npc');
    recordTurnChanges(before, { turn, source: 'npc-entry', eventId: 'npc-entry:' + turn, reason: 'NPC 登场与离场' });
    return new Set([...created].filter(id => useNpc.getState().npcs[id]));
  });
}

export function settleNpcRefresh(turn: number, stage: 'entry' | 'focus', write: () => void) {
  return runStateTransaction('NPC 属性核对', () => {
    const before = captureTurnValues();
    write();
    if (stage === 'focus') {
      useNpc.getState().dedupeByName();
      useNpc.getState().dedupeAliasNpcs();
    }
    recordTurnChanges(before, stage === 'entry'
      ? { turn, source: 'npc-entry', eventId: 'npc-attrs:' + turn }
      : { turn, source: 'npc-phase', eventId: 'npc-settle:' + turn, reason: '核对 NPC 属性与重复档案' });
  });
}

function applyFocusDetails(reply: string, id: string, turn: number) {
  const previous = useNpc.getState().npcs[id];
  const fields = { 自述: 'selfNarration', 原则底线: 'principles', 范例台词: 'sampleLines', 小传: 'lifeStory' };
  const tags = /<(自述|原则底线|范例台词|小传)\s+id\s*=\s*["']?([CG]\d+)["']?\s*>([\s\S]*?)<\/\1>/gi;
  for (const m of reply.matchAll(tags)) {
    if (m[2] !== id || !m[3].trim()) continue;
    useNpc.getState().upsertNpc(id, { [fields[m[1] as keyof typeof fields]]: m[3].trim() });
  }
  useNpc.getState().markEvolved(id, turn);
  noteGeneratedStory(previous);
}

type Scope = (id: string) => boolean;
type ArchiveInput = { columns: Record<string, unknown>; objects: unknown[] };

// 先让新档的全部指令落地，防止覆盖本轮明确给出的剧情关系或误处理宠物。
function completeEntryRelations(id: string) {
  const n = useNpc.getState().npcs[id];
  if (n?.npcTag !== '土著' || !id.startsWith('C') || isLockedKey(lkNpcField(id, 'relations'))) return;
  const relations = firstNpcRelations(n.worldName ?? '', n.name, n.relations);
  if (relations !== n.relations) useNpc.getState().upsertNpc(id, { relations });
}

// 部分旧预设把性别与姓名拆开，或在骨架里用 age。只读取新人物本轮明确提交的资料。
function initialProfile(n: NpcRecord) {
  const extra = n.extra;
  const patch: Partial<NpcRecord> = {};
  const gender = extra.性别 || extra.gender || extra.name?.split('|')[1];
  if (!n.gender && /^(?:男|女)性?$/.test(gender ?? '')) patch.gender = gender === '男' || gender === '男性' ? '男' : '女';
  if (!n.age && extra.age) patch.age = extra.age;
  const shape = extra.bodyType || extra.形态;
  if (!n.bodyType && (shape === '人形' || shape === '兽形' || shape === '非人形')) patch.bodyType = shape;
  if (extra.类别 === '宠物' || extra.类别 === '召唤物') patch.npcTag = extra.类别;
  const owner = extra.主人 || extra.owner;
  if (!n.ownerId && owner && owner !== n.id && /^(B1|[CG]\d+)$/.test(owner) &&
      /^(宠物|召唤物|随从)$/.test(patch.npcTag ?? n.npcTag ?? '')) patch.ownerId = owner;
  // 年龄可能先于最终的宠物标签或非人形声明写入，清除中间骨架暂存的空对象。
  if (n.privateArchive && !canUsePrivateArchive({ ...n, ...patch })) patch.privateArchive = undefined;
  if (Object.keys(patch).length) useNpc.getState().upsertNpc(n.id, patch);
}

// 旧数字列、命名列和整份档案可能分在不同的 add 中。先收齐，再按统一名称排重。
function takeArchiveColumns(payload: Record<string, unknown>, input: ArchiveInput) {
  for (const [key, value] of Object.entries(payload)) {
    if (PRIVATE_ARCHIVE_CONTAINERS.includes(key) || key === 'privateArchive' || key === '私密信息') {
      input.objects.push(value);
    } else if (PRIVATE_KEYS.has(key) || isPrivateArchiveKey(key)) {
      const name = archiveField(key);
      if (name) input.columns[name] = value;
    } else continue;
    delete payload[key];
  }
}

function saveArchive(n: NpcRecord, { columns, objects }: ArchiveInput) {
  // 嵌套对象优先，避免同一条首次记录先由旧列写入，随后被保护规则拒绝。
  for (const patch of objects) {
    if (patch && typeof patch === 'object') for (const key of Object.keys(patch)) {
      const name = archiveField(key);
      if (name) delete columns[name];
    }
  }
  let privateArchive = n.privateArchive;
  if (Object.keys(columns).length) privateArchive = mergePrivateArchive(n, columns);
  for (const patch of objects) privateArchive = mergePrivateArchive({ ...n, privateArchive }, patch);
  const complete = ensurePrivateArchive({ ...n, privateArchive });
  if (complete.privateArchive) useNpc.getState().upsertNpc(n.id, { privateArchive: complete.privateArchive });
}

type NpcReply = {
  turn: number;
  reply: string;
  growth: GrowthGuardCtx;
  observed?: Readonly<Record<string, NpcRecord>>;
  panel?: ReturnType<typeof import('./panelGuard').panelGuard>;
  scene?: EntryResult;
  shortCommands: (reply: string, scope: Scope, narrative: string, batch: RelationshipBatch) => number;
} & ({ kind: 'focus'; id: string } | { kind: 'pet' | 'all'; inScope: Scope; refresh: () => void });

/** 每份模型回复独立结算。焦点队列的其他网络请求不在事务中等待。 */
export function settleNpcReply(opts: NpcReply) {
  const { turn, reply, growth, kind } = opts;
  const reason = kind === 'pet' ? '宠物与召唤物演化' : kind === 'focus' ? '更新角色 ' + opts.id : 'NPC 合并演化';
  const eventId = kind === 'pet' ? 'pet:' + turn : kind === 'focus' ? 'npc:' + turn + ':' + opts.id : 'npc-all:' + turn;
  const ctx = { turn, source: kind === 'pet' ? 'pet-phase' : 'npc-phase' };
  return runStateTransaction(reason, () => {
    const before = captureTurnValues();
    const liveBeforeReply = useNpc.getState().npcs;
    const commands = parseAllNpcCommands(reply);
    const created = opts.scene ? applyEntryResult(opts.scene, turn, growth, commands, reply) : new Set<string>();
    const inScope: Scope = id => created.has(id) || ((!opts.scene || !!liveBeforeReply[id]) &&
      (kind === 'focus' ? id === opts.id : opts.inScope(id)));
    const sceneChanges = created.size + (opts.scene?.entries?.filter(e => e.type === 'reentry').length ?? 0) +
      (opts.scene?.exits?.length ?? 0) + Object.keys(opts.scene?.deedsUpdates ?? {}).length;
    const batch: RelationshipBatch = { turn, eventId, columns: new Map(), observed: opts.observed };
    // add 的普通列会转成字符串。嵌套档案先分离，等姓名、性别、年龄和身份短指令落库后再核对。
    const archives = new Map<string, ArchiveInput>();
    for (const id of created) archives.set(id, { columns: {}, objects: [] });
    const npcCmds = commands.filter(c => inScope(c.id) &&
      !(c.type === 'de' && isLockedKey(lkNpcField(c.id, 'onScene')))).map(c => {
      if (c.type !== 'add' || !c.payload) return c;
      const n = useNpc.getState().npcs[c.id];
      const payload = n && !created.has(c.id)
        ? takeRelationshipColumns(n, c.payload, batch, growth.narrative) : { ...c.payload };
      const input = archives.get(c.id) ?? { columns: {}, objects: [] };
      takeArchiveColumns(payload, input);
      if (input.objects.length || Object.keys(input.columns).length) archives.set(c.id, input);
      return { ...c, payload };
    });
    withGrowthGuardCtx(growth, () => applyNpcCommands(npcCmds, ctx));
    const charCmds = parseAllCharCommands(reply).filter(c => {
      if (!inScope(c.charId) || opts.panel?.character(c)) return false;
      if (c.type !== 'addMemory' && c.type !== 'addDeed') return true;
      const n = useNpc.getState().npcs[c.charId];
      return !!n && !isLockedKey(lkNpcField(c.charId, c.type === 'addMemory' ? 'memory' : 'deedLog')) &&
        !unawareOfPrivateEvent(n, growth.narrative);
    });
    applyCharacterCommands(charCmds, undefined, ctx);
    const shorts = opts.shortCommands(reply, inScope, growth.narrative, batch);
    for (const id of created) {
      const n = useNpc.getState().npcs[id];
      if (n && kind !== 'pet') {
        initialProfile(n);
        completeEntryRelations(id);
      }
    }
    for (const [id, input] of archives) {
      const n = useNpc.getState().npcs[id];
      const observed = opts.observed?.[id];
      const previous = liveBeforeReply[id];
      if (kind === 'pet' || !n || !canUsePrivateArchive(n) || isLockedKey(lkNpcField(id, 'privateArchive'))) continue;
      if (previous && !canUsePrivateArchive(previous) &&
        (previous.gender === '男' || previous.npcTag === '宠物' || previous.npcTag === '召唤物')) continue;
      // 网络请求在途期间玩家已改档，旧回复不能覆盖玩家的修正或恢复被删字段。
      if (observed && previous && observed !== previous &&
        JSON.stringify(readPrivateArchive(observed)) !== JSON.stringify(readPrivateArchive(previous))) continue;
      saveArchive(n, input);
    }
    // 骨架、年龄短指令和档案可分处同一回复的不同位置。只在全部合并后校验本次新人物。
    for (const id of created) {
      const n = useNpc.getState().npcs[id];
      if (n && kind !== 'pet') requireInitialPrivateArchive(n);
      useNpc.getState().markEvolved(id, turn);
    }
    if (kind === 'focus') applyFocusDetails(reply, opts.id, turn);
    else {
      if (kind === 'all') useNpc.getState().dedupeByName();
      opts.refresh();
    }
    if (kind !== 'pet' && before.npcs !== useNpc.getState().npcs) settleWorldSource(before, turn, growth.narrative, 'npc');
    recordTurnChanges(before, { ...ctx, eventId, reason });
    return { profiles: npcCmds.length, skills: charCmds.length, shorts, created, sceneChanges, total: npcCmds.length + charCmds.length + shorts + sceneChanges };
  });
}

type KitItem = Partial<NpcOwnedItem> & { grade?: string; attack?: string; defense?: string };
type Kit = { npcId: string; equip?: KitItem[]; storage?: KitItem[] };

function starterItem(id: string, it: KitItem): NpcOwnedItem {
  const text = String(it.gradeDesc || it.grade || '').trim();
  const grade = equipmentGradeNumber({ ...it, gradeDesc: text });
  const gradeDesc = text && !/^\d+$/.test(text) ? text : ITEM_GRADES[grade - 1] ?? '白色';
  return {
    id: 'I_' + id + '_' + Date.now() + '_' + Math.floor(Math.random() * 1e5),
    name: String(it.name), category: it.category ?? '其他物品',
    gradeDesc, numeric: it.numeric, effect: it.effect ?? '', quantity: 1, equipped: false,
    equipSlot: it.equipSlot, appearance: it.appearance, acquisition: '初始携带', tags: ['初始'],
    origin: it.origin, subType: it.subType, combatStat: it.combatStat ?? it.attack ?? it.defense,
    durability: it.durability, requirement: it.requirement, affix: it.affix,
    score: it.score != null ? String(it.score) : undefined, intro: it.intro,
    killCount: it.killCount != null ? String(it.killCount) : undefined, addedAt: Date.now(),
  };
}

export function settleNpcKits(kits: Kit[], targets: ReadonlyMap<string, string>, turn: number, allowEquip: boolean) {
  return runStateTransaction('NPC 初始家当', () => {
    const before = captureTurnValues();
    let count = 0;
    for (const kit of kits) {
      const id = kit?.npcId;
      const live = useNpc.getState().npcs[id];
      if (!live || isPetLike(live) || !targets.has(id) || targets.get(id) !== live.name || live.isDead || !live.onScene || live.kitDone || live.items?.length) continue;
      const contents = [kit.equip, kit.storage];
      for (const group of contents) {
        if (!Array.isArray(group)) continue;
        for (const raw of group) {
          if (typeof raw?.name !== 'string' || !raw.name.trim()) continue;
          const item = starterItem(id, raw);
          useNpc.getState().addNpcItem(id, item);
          if (group === kit.equip && allowEquip && item.equipSlot) useNpc.getState().equipNpcItem(id, item.id, item.equipSlot);
          count++;
        }
      }
      if (useNpc.getState().npcs[id]?.items?.length) useNpc.getState().upsertNpc(id, { kitDone: true });
    }
    recordTurnChanges(before, { turn, source: 'npc-phase', eventId: 'npc-kit:' + turn, reason: '初始随身物品' });
    return count;
  });
}
