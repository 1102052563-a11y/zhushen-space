import { looksDestroyed, useFaction, type FactionRecord } from '../../store/factionStore';
import { isLockedKey, lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { DIPLO_LEVELS, parseLegacyRelations } from '../diplomacy';
import { sameWorld, scopeOfNpc } from '../worldScope';
import { factionWords, indexFactionAliases } from './contextFactions';
import { entries, object } from './contextRows';
import { factionRegistration } from './protocolGuide';
import { factionFacts, factionIdentity, mentionsFaction } from './factionLore';
import { isRelaxedMvu } from './relaxed';
import { MvuValidationError } from './validation';
import { change, int, list, record, same, show, text, type Apply, type Data } from './worldValidation';

const columns = {
  类型: 'type', 规模: 'scale', 实力等级: 'powerLevel', 地盘: 'territory', 首领: 'leader', 核心成员: 'members',
  势力关系: 'relations', 对主角态度: 'favorToPlayer', 目标: 'goal', 资源: 'resources', 状态: 'status', 背景: 'background', 资产: 'assets',
} as const satisfies Record<string, keyof FactionRecord>;
const labels = Object.keys(columns) as (keyof typeof columns)[];
const writable = [...labels, '新增大事'];
const rules = [
  '  势力:', '    type: object', '    check:',
  '      - 按本轮正文点名的组织逐一核对，含旗号、据点、成员报出的归属。已有档案按编号仅改变化和已查明的缺项，例如 replace /势力/编号/目标。未涉及则不动。名称、世界、旧大事、锁定项和归档只读。不可改名重建或跨世界调用。',
  '      - _近期大事只供查重。重大变动用 insert /势力/编号/大事/- 追加，必填描述，可填时间、地点。状态仅在正文明确该组织已覆灭或正式解散时写已覆灭或已解散，传闻、危机、宣战都不算。',
  '      - 对主角态度为 -100 到 100 整数。势力关系可按目标名称加冒号和档位，多个用中文分号隔开。按实际变化直接写最终档位。档位依次为' + DIPLO_LEVELS.join('、') + '。',
  '      - ' + factionRegistration + '先核对全称、别名、首领和地盘。编号和世界由前端填。',
  '      - 建档必填名称，按已知信息填写' + labels.join('、') + '。未接触时态度为 0，禁止编造、占位或猜编号。',
  '  _势力归档:', '    type: object', '    check:', '      - 同世界已移出、冻结或覆灭的势力仅供查重，禁止重新建档、召回或改写。',
].join('\n');

function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 势力更新失败：' + reason);
}

const key = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const currentWorld = () => useMisc.getState().worldName.trim() || '轮回乐园';
const locked = (id: string, k: string) => isLockedKey(lkFactionField(id, k));
const inactive = (f: FactionRecord) => !f.inCurrentWorld || !!f.frozenByRecord || f.isDestroyed || looksDestroyed(f.status);
const belongs = (f: FactionRecord, world: string) => !f.worldName || sameWorld(f.worldName, world);

function view(f: FactionRecord) {
  return {
    名称: show(f.name), _世界: show(f.worldName),
    ...Object.fromEntries(labels.map(label => [label, label === '对主角态度' ? f.favorToPlayer : show(f[columns[label]])])),
    _锁定字段: writable.filter(k => locked(f.id, k === '新增大事' ? 'deeds' : columns[k as keyof typeof columns])),
    _近期大事: (f.deeds ?? []).slice(-3).map(d => ({ 时间: show(d.time), 地点: show(d.location), 描述: show(d.description) })),
    新增大事: [],
  };
}

function dataView() {
  const world = currentWorld();
  const all = Object.entries(useFaction.getState().factions).filter(([id, f]) => /^F\d+$/.test(id) && f.id === id && belongs(f, world));
  const data = {
    势力: Object.fromEntries(all.filter(([, f]) => !inactive(f)).map(([id, f]) => [id, view(f)])),
    _势力归档: Object.fromEntries(all.filter(([, f]) => inactive(f)).map(([id, f]) => [id, show(f.name)])),
    新增势力: [],
  };
  indexFactionAliases(data.势力, all);
  return data;
}

const origins = new WeakMap<object, { world: string; boundary: number }>();
export function buildFactions(): { data: Data; rules: string } {
  const data = dataView();
  origins.set(data.势力, { world: currentWorld(), boundary: useMisc.getState().lastWorldSettleAt });
  return { data, rules };
}

// 沿用常规演化的外交档位。按名称和现有编号认同一目标，保留这次未提及的关系。
function relations(value: string, old: FactionRecord | undefined, visible: Data) {
  const targetKey = (s: string) => key(Object.hasOwn(visible, s) ? String((visible[s] as Data).名称) : s);
  const next = parseLegacyRelations(value);
  const previous = parseLegacyRelations(old?.relations);
  const seen = new Set<string>();
  for (const edge of next) {
    const target = targetKey(edge.target);
    check(target && !seen.has(target) && (!old || target !== key(old.name)), '外交目标重复或指向自身');
    seen.add(target);
  }
  const keep = previous.filter(edge => !seen.has(targetKey(edge.target)));
  return [value, ...keep.map(e => e.target + '：' + DIPLO_LEVELS[e.level])].join('；');
}

function validateReferences(value: string, visible: Data, world: string) {
  for (const [id] of value.matchAll(/(?<![A-Za-z0-9_])[FCG]\d+(?![A-Za-z0-9_])/g)) {
    if (id.startsWith('F')) check(Object.hasOwn(visible, id), id + ' 不是当前世界可用势力');
    else {
      const n = useNpc.getState().npcs[id];
      check(n && !n.frozenAt && !n.archived && (scopeOfNpc(n) !== 'world' || !n.worldName ||
        sameWorld(n.worldName, world)), id + ' 不是当前世界可用人物');
    }
  }
}

// 覆灭会把整份档案移出当前世界，须确认消失的是该组织，不能把敌方的结局写给它。
function confirmedEnd(story: string, names: string[]) {
  return story.split(/[。！？!?；;\n]/).some(line => {
    if (/传闻|据说|听说|谣言|可能|即将|尚未|并未|没有|濒临|假如|如果|危机/.test(line)) return false;
    const sentence = key(line);
    return names.some(name => {
      const subject = key(name);
      if (!subject) return false;
      const at = sentence.indexOf(subject);
      return at >= 0 &&
        /^(?:宣布|宣告)?(?:现已|已经|已|彻底|正式|当场|全[军员])*(?:覆灭|覆没|解散|灭亡|瓦解|不复存在|(?:被|遭到?)(?:彻底|全部)?(?:消灭|剿灭|歼灭|铲除|瓦解))/.test(sentence.slice(at + subject.length));
    });
  });
}

const placeholder = /^(?:未知|暂无|不明|未公开|不详|未命名|待定|[-—]+)$/;

type AffiliationCheck = { cast: Data; repairs: string[]; setting?: string; sent?: Data };

// 只认人物档案里的明确归属。正文中的「小队」或人物职业本身不足以确定组织名。
function namedAffiliation(value: unknown, world: string) {
  if (typeof value !== 'string') return;
  const name = value.trim();
  if ((name === '晓' || name === '曉') && factionIdentity(world, name)) return name;
  if (!/^[\p{L}\p{N}][\p{L}\p{N}·.．• -]{1,47}$/u.test(name) ||
      /^(?:无所属|不明|未知|不详|未公开|疑似|可能|暂时|某|当地|敌方|我方|友方|普通|临时|安保小队|调查小队|作战小队|突击小队|特种小队|雇佣兵小队)/.test(name)) return;
  const compact = name.normalize('NFKC').replace(/[·.• ]/g, '');
  if (factionIdentity(world, name)) return name;
  if (/^[A-Z]{3,12}$/.test(compact) && !/^(?:NONE|NULL|UNKNOWN|NPC|NIL|UNAFFILIATED|NAN)$/.test(compact)) return name;
  if (/^.{2,}(?:公司|集团|小队|支队|分队|战队|部队|军团|公会|工会|协会|商会|教会|帮派|联盟|学院|警局|研究所|事务所|王国|帝国|骑士团|佣兵团|宗门|家族|财团|基金会)$/u.test(compact)) return name;
}

// 与显式补丁共用同世界查重和编号分配。宽松档还允许同场两人相互印证，供旧存档后续回合补建。
const affiliationKey = (name: string) => key(name).replace(/^([a-z]{3,12})小队$/, '$1');
function missingAffiliations(cast: Data, targetWorld: string | undefined, story: string, relaxed: boolean) {
  const world = targetWorld ?? currentWorld();
  const groups = new Map<string, { name: string; people: Set<string> }>();
  function collect(row: Data) {
    if (row.类别 !== '土著' || row.在场 === false || row.离场 === true || typeof row.姓名 !== 'string') return;
    const name = namedAffiliation(object(row.附加信息).所属势力, world);
    if (!name) return;
    const id = factionIdentity(world, name) ?? affiliationKey(name);
    const group = groups.get(id) ?? { name, people: new Set<string>() };
    group.people.add(key(row.姓名));
    groups.set(id, group);
  }
  if (!targetWorld) for (const [, row] of entries(cast.在场NPC)) {
    if (row.在场 === true && typeof row._归属世界 === 'string' && sameWorld(row._归属世界, currentWorld())) collect(row);
  }
  if (Array.isArray(cast.新增NPC)) for (const row of cast.新增NPC) collect(object(row));
  if (!groups.size) return [];
  const scene = factionWords(story);
  return [...groups.values()].filter(group => (factionIdentity(world, group.name)
    ? mentionsFaction(world, group.name, story) : scene.includes(factionWords(group.name))) || (relaxed && group.people.size >= 2))
    .map(group => group.name);
}

function plan(before: Data, after: Data, narrative: string, targetWorld?: string, support?: AffiliationCheck): Apply {
  const m = useMisc.getState();
  const world = currentWorld();
  const origin = before.势力 && typeof before.势力 === 'object' ? origins.get(before.势力) : undefined;
  check(!origin || (origin.world === world && origin.boundary === m.lastWorldSettleAt), '所属世界已变化');
  const current = dataView();
  same(current, before);
  const next = record(after, Object.keys(current));
  same(current._势力归档, next._势力归档);
  const updated = record(next.势力, Object.keys(current.势力));
  const api = useFaction.getState();
  const all = Object.values(api.factions);
  const relaxed = isRelaxedMvu();
  const story = narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const mentioned = key(story);
  const visible = targetWorld && !sameWorld(targetWorld, world) ? {} : current.势力;
  const scope = targetWorld ?? world;
  const identity = (name: string) => factionIdentity(scope, name) ?? key(name);
  // 归档与别名也占名。一个标识命中不同档案时标为歧义，不能将新建请求认作原档复述。
  const registered = new Map<string, FactionRecord | null>();
  for (const f of all) if (belongs(f, scope)) {
    for (const name of [f.name, ...(f.extra?.别名 ?? '').split(/[、，,|]/)]) {
      const k = identity(name);
      registered.set(k, registered.has(k) && registered.get(k) !== f ? null : f);
    }
  }
  const names = new Set(registered.keys());
  const candidates = support ? missingAffiliations(support.cast, targetWorld, story, relaxed) : [];
  const setting = [support?.setting ?? (targetWorld ? '' : m.worldTime), story].join('\n');
  // 本地参考只能补静态空栏。保留本档的改写、玩家锁和模型有依据的更新，不产生新 NPC 或外交事件。
  function supplement(name: string, diff: Data, old?: FactionRecord) {
    if (!support || looksDestroyed(String(diff.状态 ?? ''))) return diff;
    if (old && (targetWorld || (support.sent && !Object.hasOwn(object(support.sent.势力), old.id)) ||
        (!mentionsFaction(scope, name, story) && !candidates.some(n => identity(n) === identity(name))))) return diff;
    const facts = factionFacts(scope, setting, name);
    const added: string[] = [];
    const out = { ...diff };
    for (const label of Object.keys(facts) as (keyof typeof facts)[]) {
      const col = columns[label];
      if (old && (old[col]?.trim() || locked(old.id, col))) continue;
      if (Object.hasOwn(diff, label) && (old || typeof diff[label] !== 'string' ||
          (diff[label].trim() && !placeholder.test(diff[label].trim())))) continue;
      out[label] = facts[label];
      added.push(label);
    }
    if (added.length) support.repairs.push('按本世界设定补全' + name + '的' + added.join('、'));
    return out;
  }
  let seq = Object.keys(api.factions).reduce((max, id) => /^F\d+$/.test(id) ? Math.max(max, Number(id.slice(1))) : max, 0);
  const steps: Apply[] = [];
  const checks: Apply[] = [];
  function readFields(name: string, diff: Data, old?: FactionRecord, repairs?: string[]) {
    const patch: Partial<FactionRecord> = old ? {} : { name, inCurrentWorld: true };
    if (!old?.worldName) patch.worldName = old ? world : targetWorld ?? world;
    // 旧世界书把种族生态写入“备注”。只在首建兼容，合并后仍走背景的长度、引用与锁校验。
    if (relaxed && !old && Object.hasOwn(diff, '备注')) {
      const note = text(diff.备注, 1024, true);
      const background = text(diff.背景, 1024, true);
      if (note && !placeholder.test(note) && !background.includes(note)) {
        diff = { ...diff, 背景: background && !placeholder.test(background) ? background + ' ' + note : note };
        repairs?.push('已将' + name + '的势力备注并入背景');
      }
    }
    for (const label of labels) {
      if (!Object.hasOwn(diff, label)) continue;
      if (label === '对主角态度') {
        patch.favorToPlayer = int(diff[label], -100, 100, name + '对主角态度');
        continue;
      }
      let raw = diff[label];
      if (relaxed && label === '核心成员' && Array.isArray(raw)) {
        const members = list(raw, 512).map(member => text(member, 512));
        check(!old || members.length, '不能用空列表清除已有核心成员');
        check(members.every(member => !placeholder.test(member)), '核心成员不能填占位词');
        raw = members.join('、');
        repairs?.push('已将' + name + '的核心成员名单转为单行文本');
      }
      const value = text(raw, label === '背景' ? 1024 : 512, true);
      // 新建档案的未查明文本按省略处理，避免一个空首领让整份势力和同批大事丢失。
      if (!old && (!value || placeholder.test(value))) continue;
      check(!placeholder.test(value), label + '不能填占位词，未知字段请省略');
      validateReferences(value, visible, targetWorld ?? world);
      patch[columns[label]] = label === '势力关系' ? relations(value, old, visible) : value;
    }
    if (looksDestroyed(patch.status)) {
      if (!relaxed) check(confirmedEnd(story, [name, ...(old?.extra?.别名 ?? '').split(/[、，,|]/)]), name + ' 未明确覆灭或解散');
      patch.isDestroyed = true;
      patch.inCurrentWorld = false;
    }
    const known = new Set((old?.deeds ?? []).map(d => key(d.description)));
    const deeds = list(diff.新增大事 ?? []).flatMap(row => {
      const value = record(row, ['描述'], ['时间', '地点']);
      const description = text(value.描述, 512);
      const k = key(description);
      if (known.has(k)) return [];
      known.add(k);
      return { description, time: text(value.时间, 64, true), location: text(value.地点, 160, true) };
    });
    return { patch, deeds };
  }
  function prepare(id: string, name: string, diff: Data, old?: FactionRecord) {
    const { patch, deeds } = readFields(name, diff, old, support?.repairs);
    const fields = [...Object.keys(patch), 'lastSeenTurn', 'lastEvolvedTurn', ...(deeds.length ? ['deeds'] : [])];
    const checkLocks = () => check(fields.every(k => !locked(id, k)), id + ' 的势力字段已锁定');
    checkLocks();
    checks.push(checkLocks);
    steps.push(() => {
      const now = useMisc.getState();
      api.upsertFaction(id, { ...patch, lastSeenTurn: now.turnCount, lastEvolvedTurn: now.turnCount });
      for (const deed of deeds) api.appendDeed(id, { ...deed, time: deed.time || now.worldTime });
    });
  }
  const additions = list(next.新增势力).map(row => record(row, ['名称'], relaxed ? [...writable, '备注'] : writable));
  // 复述不能顺带触发静态档案补全。同批按原编号明确写入的字段仍单独校验和变更。
  const attempted = new Set(additions.map(row => row.名称));
  for (const [id, entry] of Object.entries(current.势力)) {
    const changed = change(entry, updated[id], writable);
    const diff = relaxed && attempted.has(entry.名称) ? changed : supplement(entry.名称, changed, api.factions[id]);
    if (!Object.keys(diff).length) continue;
    check(!targetWorld || sameWorld(targetWorld, world), '入场回合不能修改原世界的势力档案');
    prepare(id, entry.名称, diff, api.factions[id]);
  }
  function register(name: string, value: Data) {
    names.add(identity(name));
    do { seq++; check(Number.isSafeInteger(seq), '势力编号超出范围'); }
    while (useLocks.getState().locksWithPrefix(lkFactionField('F' + seq, '')).length);
    prepare('F' + seq, name, supplement(name, value));
  }
  for (const value of additions) {
    const name = text(value.名称, 64, false, true);
    const k = identity(name);
    const validName = key(name) && !placeholder.test(name) && !/^[FCG]\d+$/i.test(name);
    if (names.has(k)) {
      // 继承世界可能重发首建模板。只校验，绝不把模板的初始态度或背景覆盖到原档。
      const old = registered.get(k);
      check(relaxed && validName && old && old.name === value.名称 && sameWorld(old.worldName, scope) &&
        Object.hasOwn(visible, old.id) && api.factions[old.id] === old, name + ' 已有同名势力，请复用原编号');
      const { patch, deeds } = readFields(name, value);
      check(!patch.isDestroyed && !deeds.length, name + ' 已有档案，覆灭或新增大事请使用原编号');
      registered.delete(k); // 同一份补丁再建同名组织仍按重复处理。
      support?.repairs.push(name + '已登记，忽略重复建档，保留原有档案');
      continue;
    }
    check(validName && (relaxed ||
      (factionIdentity(scope, name) ? mentionsFaction(scope, name, story) : mentioned.includes(key(name)))),
      relaxed ? '势力名称不能是编号或占位词' : '正文未点名该势力或名称为占位词');
    register(name, value);
  }
  if (support) {
    const known = candidates.length ? new Set([...names].map(affiliationKey)) : undefined;
    for (const name of candidates) {
      if (names.has(identity(name)) || known?.has(affiliationKey(name))) continue;
      register(name, {});
      support.repairs.push('按在场人物的所属势力补建档案 · ' + name);
    }
  }
  return () => {
    if (!steps.length) return;
    const now = useMisc.getState();
    check(currentWorld() === world && now.lastWorldSettleAt === m.lastWorldSettleAt && now.turnCount === m.turnCount &&
      useFaction.getState().factions === api.factions, '势力档案或所属回合已变化');
    checks.forEach(verify => verify());
    steps.forEach(apply => apply());
  };
}

/** 复用世界字段的严格校验，提示定位到势力模块。由 MVU 正文事务统一执行，不发起请求。 */
export function planFactions(before: Data, after: Data, narrative: string, targetWorld?: string, support?: AffiliationCheck): Apply {
  try {
    return plan(before, after, narrative, targetWorld, support);
  } catch (error) {
    if (error instanceof MvuValidationError && error.message.startsWith('MVU 杂项更新失败')) {
      throw new MvuValidationError(error.message.replace('MVU 杂项更新失败', 'MVU 势力更新失败'));
    }
    throw error;
  }
}
