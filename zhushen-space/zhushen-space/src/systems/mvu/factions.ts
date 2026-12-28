import { looksDestroyed, useFaction, type FactionRecord } from '../../store/factionStore';
import { isLockedKey, lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { DIPLO_LEVELS, parseLegacyRelations } from '../diplomacy';
import { sameWorld, scopeOfNpc } from '../worldScope';
import { indexFactionAliases } from './contextFactions';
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
  '      - 可 insert /势力/编号/大事/-，必填描述，可填时间、地点。重大变动才记，勿复述旧记录。状态仅在正文明确该组织已覆灭或正式解散时写已覆灭或已解散，传闻、危机、宣战都不算。',
  '      - 对主角态度为 -100 到 100 整数。势力关系可按目标名称加冒号和档位，多个用中文分号隔开。按实际变化直接写最终档位。档位依次为' + DIPLO_LEVELS.join('、') + '。',
  '      - 仅为本世界本轮正文首次点名的真实组织 insert /势力/势力名 一次。value 为单个对象，名称与路径一致。先核对全称、别名、首领和地盘。未展示的旧档、归档禁止重建，编号和世界由前端填。',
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

function plan(before: Data, after: Data, narrative: string, targetWorld?: string): Apply {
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
  const story = relaxed ? '' : narrative.replace(/<(state|upstore|think|analysis|edit|updatevariable)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  const mentioned = key(story);
  const visible = targetWorld && !sameWorld(targetWorld, world) ? {} : current.势力;
  const names = new Set(all.filter(f => belongs(f, targetWorld ?? world)).flatMap(f => [f.name, ...(f.extra?.别名 ?? '').split(/[、，,|]/)]).map(key));
  let seq = Object.keys(api.factions).reduce((max, id) => /^F\d+$/.test(id) ? Math.max(max, Number(id.slice(1))) : max, 0);
  const steps: Apply[] = [];
  const checks: Apply[] = [];
  function prepare(id: string, name: string, diff: Data, old?: FactionRecord) {
    const patch: Partial<FactionRecord> = old ? {} : { name, inCurrentWorld: true };
    if (!old?.worldName) patch.worldName = old ? world : targetWorld ?? world;
    for (const label of labels) {
      if (!Object.hasOwn(diff, label)) continue;
      if (label === '对主角态度') {
        patch.favorToPlayer = int(diff[label], -100, 100, name + '对主角态度');
        continue;
      }
      const value = text(diff[label], label === '背景' ? 1024 : 512, true);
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
  for (const [id, entry] of Object.entries(current.势力)) {
    const diff = change(entry, updated[id], writable);
    if (!Object.keys(diff).length) continue;
    check(!targetWorld || sameWorld(targetWorld, world), '入场回合不能修改原世界的势力档案');
    prepare(id, entry.名称, diff, api.factions[id]);
  }
  for (const row of list(next.新增势力)) {
    const value = record(row, ['名称'], writable);
    const name = text(value.名称, 64);
    check(!names.has(key(name)), name + ' 已有同名势力，请复用原编号');
    check(key(name) && !placeholder.test(name) && !/^[FCG]\d+$/i.test(name) && (relaxed || mentioned.includes(key(name))),
      relaxed ? '势力名称不能是编号或占位词' : '正文未点名该势力或名称为占位词');
    names.add(key(name));
    do { seq++; check(Number.isSafeInteger(seq), '势力编号超出范围'); }
    while (useLocks.getState().locksWithPrefix(lkFactionField('F' + seq, '')).length);
    prepare('F' + seq, name, value);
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
export function planFactions(before: Data, after: Data, narrative: string, targetWorld?: string): Apply {
  try {
    return plan(before, after, narrative, targetWorld);
  } catch (error) {
    if (error instanceof MvuValidationError && error.message.startsWith('MVU 杂项更新失败')) {
      throw new MvuValidationError(error.message.replace('MVU 杂项更新失败', 'MVU 势力更新失败'));
    }
    throw error;
  }
}
