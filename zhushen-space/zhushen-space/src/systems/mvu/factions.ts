import { looksDestroyed, useFaction, type FactionRecord } from '../../store/factionStore';
import { isLockedKey, lkFactionField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { canTransition, DIPLO_LEVELS, normException, parseLegacyRelations } from '../diplomacy';
import { sameWorld, scopeOfNpc } from '../worldScope';
import { MvuValidationError } from './validation';
import { change, int, list, record, same, show, text, type Apply, type Data } from './worldValidation';

const columns = {
  类型: 'type', 规模: 'scale', 实力等级: 'powerLevel', 地盘: 'territory', 首领: 'leader', 核心成员: 'members',
  势力关系: 'relations', 对主角态度: 'favorToPlayer', 目标: 'goal', 资源: 'resources', 状态: 'status', 背景: 'background', 资产: 'assets',
} as const satisfies Record<string, keyof FactionRecord>;
const labels = Object.keys(columns) as (keyof typeof columns)[];
const writable = [...labels, '新增大事'];
const required = ['名称', ...labels];
const example = {
  名称: '白塔会', 类型: '法师公会', 规模: '中型', 实力等级: '一阶法师为主', 地盘: '西城白塔', 首领: '罗林',
  核心成员: '三名导师', 势力关系: '巡夜队：友好', 对主角态度: 0, 目标: '守住城门', 资源: '两队卫兵',
  状态: '备战', 背景: '由守塔人组建', 资产: '白塔与药铺',
} satisfies Record<typeof labels[number] | '名称', string | number>;

const rules = [
  '  势力:', '    type: object', '    check:',
  '      - 按本轮正文点名的组织逐一核对，含旗号、据点、成员报出的归属。已有档案按编号仅改变化和已查明的缺项，例如 replace /势力/F1/目标。未涉及则不动。名称、世界、旧大事、锁定项和归档只读。不可改名重建或跨世界调用。',
  '      - 可 insert /势力/F1/新增大事/-，必填描述，可填时间、地点。重大变动才记，勿复述旧记录。状态仅在正文明确该组织已覆灭或正式解散时写已覆灭或已解散，传闻、危机、宣战都不算。',
  '      - 对主角态度为 -100 到 100 整数。势力关系可按目标名称加冒号和档位，多个用中文分号隔开。已有关系每次相邻一档，正文明确宣战、重大背叛或核心人物被杀才可跨档降级。档位依次为' + DIPLO_LEVELS.join('、') + '。',
  '      - 仅本世界本轮正文首次点名的真实组织，每个 insert /势力/势力名 一次，例如 /势力/白塔会。value 为单个组织对象，名称与路径一致。最多 6 个。先核对全称、别名、首领和地盘。无名人群、假设和已覆灭组织不建。编号与世界由前端填。',
  '      - 按下例一次填全所有字段。结合正文与设定写明组织结构、行动能力、目标、资产及背景。姓名未公开可写职务，未接触时态度为 0，禁止空值、占位或捏造交易、奖励。新人物用姓名，勿猜编号。示例 ' + JSON.stringify(example),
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
  return {
    势力: Object.fromEntries(all.filter(([, f]) => !inactive(f)).map(([id, f]) => [id, view(f)])),
    _势力归档: Object.fromEntries(all.filter(([, f]) => inactive(f)).map(([id, f]) => [id, show(f.name)])),
    新增势力: [],
  };
}

const origins = new WeakMap<object, { world: string; boundary: number }>();
export function buildFactions(): { data: Data; rules: string } {
  const data = dataView();
  origins.set(data.势力, { world: currentWorld(), boundary: useMisc.getState().lastWorldSettleAt });
  return { data, rules };
}

const uncertain = /传闻|传言|据说|听说|谣言|回忆|假如|如果|一旦|或许|疑似|可能|计划|准备|即将|险些|濒临|几乎|威胁|避免|拒绝|并未|没有|不会|尚未|否认/;
function confirmedFall(name: string, sentences: string[]) {
  return sentences.some(sentence => {
    if (uncertain.test(sentence)) return false;
    const pos = sentence.indexOf(name);
    if (pos === -1) return false;
    const tail = sentence.slice(pos + name.length).replace(/^[」』”】》\s]*/, '');
    return /^(?:在此|就此|至此|终于|已经|已|当场|宣告|宣布|正式|彻底|全军|被|遭到|遭)*(?:覆灭|覆没|解散|灭亡|瓦解|被消灭|被歼灭|被剿灭|不复存在)(?!危机|边缘|的传闻)/.test(tail) ||
      /(?:彻底消灭|歼灭|剿灭|铲除)了?[「『“【《]?$/.test(sentence.slice(0, pos));
  });
}

// 沿用常规演化的外交档位。按名称和现有编号认同一目标，保留这次未提及的关系。
function relations(value: string, old: FactionRecord | undefined, visible: Data, sentences: string[]) {
  const targetKey = (s: string) => key(Object.hasOwn(visible, s) ? String((visible[s] as Data).名称) : s);
  const next = parseLegacyRelations(value);
  const previous = parseLegacyRelations(old?.relations);
  const seen = new Set<string>();
  for (const edge of next) {
    const target = targetKey(edge.target);
    check(target && !seen.has(target) && (!old || target !== key(old.name)), '外交目标重复或指向自身');
    seen.add(target);
    const from = previous.find(e => targetKey(e.target) === target);
    if (!from) continue;
    const evidence = sentences.find(s => !uncertain.test(s) && key(s).includes(target) && normException(s));
    const verdict = canTransition(from.level, edge.level, { exception: normException(evidence) });
    check(verdict.ok, edge.target + '的外交关系变化过大，' + verdict.reason);
  }
  const keep = previous.filter(edge => !seen.has(targetKey(edge.target)));
  return [value, ...keep.map(e => e.target + '：' + DIPLO_LEVELS[e.level])].join('；');
}

function validateReferences(value: string, visible: Data) {
  for (const [id] of value.matchAll(/(?<![A-Za-z0-9_])[FCG]\d+(?![A-Za-z0-9_])/g)) {
    if (id.startsWith('F')) check(Object.hasOwn(visible, id), id + ' 不是当前世界可用势力');
    else {
      const n = useNpc.getState().npcs[id];
      check(n && !n.frozenAt && !n.archived && (scopeOfNpc(n) !== 'world' || !n.worldName ||
        sameWorld(n.worldName, currentWorld())), id + ' 不是当前世界可用人物');
    }
  }
}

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
  const names = new Set(all.filter(f => belongs(f, targetWorld ?? world)).flatMap(f => [f.name, ...(f.extra?.别名 ?? '').split(/[、，,|]/)]).map(key));
  let seq = Object.keys(api.factions).reduce((max, id) => /^F\d+$/.test(id) ? Math.max(max, Number(id.slice(1))) : max, 0);
  const steps: Apply[] = [];
  const checks: Apply[] = [];
  function prepare(id: string, name: string, diff: Data, old?: FactionRecord) {
    const sentences = narrative.split(/[。！？\n]/).filter(s => key(s).includes(key(name)));
    check(key(name) && sentences.length, name + ' 缺少本轮正文点名依据');
    const patch: Partial<FactionRecord> = old ? {} : { name, inCurrentWorld: true };
    if (!old?.worldName) patch.worldName = old ? world : targetWorld ?? world;
    for (const label of labels) {
      if (!Object.hasOwn(diff, label)) continue;
      if (label === '对主角态度') {
        patch.favorToPlayer = int(diff[label], -100, 100);
        continue;
      }
      const value = text(diff[label], label === '背景' ? 1024 : 512);
      check(!/^(?:未知|不详|待定|待补充|未填写|暂无|无|暂无信息|未命名|N\/A|null|[-—？?]+)$/i.test(value), name + ' 的' + label + '不能是占位');
      validateReferences(value, current.势力);
      patch[columns[label]] = label === '势力关系' ? relations(value, old, current.势力, sentences) : value;
    }
    if (looksDestroyed(patch.status)) {
      check(old && confirmedFall(name, sentences), name + ' 缺少明确覆灭或解散依据');
      patch.isDestroyed = true;
      patch.inCurrentWorld = false;
    }
    const known = new Set((old?.deeds ?? []).map(d => key(d.description)));
    const deeds = list(diff.新增大事 ?? [], 3).map(row => {
      const value = record(row, ['描述'], ['时间', '地点']);
      const description = text(value.描述, 512);
      const k = key(description);
      check(k && !known.has(k), name + ' 的大事已记录或没有内容');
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
  for (const row of list(next.新增势力, 6)) {
    const value = record(row, required, ['新增大事']);
    const name = text(value.名称, 64);
    check(/\p{Script=Han}/u.test(name) && !/^(?:未命名|未知|某势力|某组织|势力[一二三四五六七八九十\d]*|组织|一伙人|一群人)$/.test(name),
      '势力名称必须是有实际含义的中文名');
    check(!names.has(key(name)), name + ' 已有同名势力，请复用原编号');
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
