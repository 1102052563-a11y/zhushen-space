import type { NpcRecord } from '../store/npcStore';
import { PRIVATE_COLS } from './privateCols';
import preset from '../data/litePrivatePreset.json';

type Archive = Record<string, string | number>;
type Row = Record<string, unknown>;
type ArchiveActor = Pick<NpcRecord, 'id' | 'name' | 'gender' | 'npcTag' | 'bodyType' | 'privateArchive' | 'extra'>;
export const PRIVATE_ARCHIVE_GROUPS: [string, string[]][] = [
  ['关系与心绪', ['关系定位', '恋爱观', '依恋类型', '对主角期待', '对主角的称呼', '服从度', '依赖度', '专属印记', '当前心事', '私密心声']],
  ['经历与初次', ['性经验', '处女', '初吻', '初体验', '破处对象', '破处时间', '部位初次', '最难忘经历', '最近性行为', '经验人数', '亲密次数', '高潮次数', '内射次数', '侍奉次数', '性爱频率', '常用体位', '常去场所', '私密记录']],
  ['身体与魅力', ['身高', '体重', '三围', '罩杯', '体态', '体香', '胸部特征', '臀腿特征', '私处特征', '名器', '性魅力标签', '吸引力部位', '声音魅力']],
  ['当下状态', ['情欲值', '快感值', '羞耻度', '沦陷度', '沦陷百分比', '当前生理反应', '性器状态', '后庭状态', '泌乳', '特殊刻印']],
  ['偏好与边界', ['性观念', '性取向', '性癖', '性癖倾向', '表性癖', '里性癖', '敏感部位', '偏好体位', '性开放度', '性自信', '羞耻点', '安全词', '红线禁忌']],
  ['穿搭与互动', ['贴身衣物', '丝袜足部', '解锁服装', '独特技巧', '性爱姿势', '开发玩法', '床上淫语风格', 'BDSM倾向', '角色扮演偏好', '圈内代号', '喜欢的动作']],
  ['开发程度', ['调教值', '开发度', '唇舌开发', '胸部开发', '秘处开发', '子宫开发', '后庭开发', '足部开发', '开发·手足', '开发·全身感度']],
  ['生理与生育', ['生理期', '怀孕次数', '生产次数', '流产次数', '子嗣']],
  ['内心与好恶', ['心结软肋', '执念渴望', '雷点禁忌', '喜好', '厌恶', '癖好趣味']],
];
export const PRIVATE_ARCHIVE_FIELDS: readonly string[] = PRIVATE_ARCHIVE_GROUPS.flatMap(([, names]) => names);
export const PRIVATE_ARCHIVE_CONTAINERS: string[] = preset.containers;
const aliases = new Map<string, string>(Object.entries(preset.aliases));
const fields = new Set(PRIVATE_ARCHIVE_FIELDS);
const legacy = new Map<string, string>();
const equivalents: Record<string, string> = {
  贞操状态: '处女', 淫纹: '特殊刻印', 性爱次数: '亲密次数', 性爱人数: '经验人数',
  '开发·口部': '唇舌开发', '开发·乳部': '胸部开发', '开发·下体': '秘处开发', '开发·后庭': '后庭开发',
};
for (const col of PRIVATE_COLS) {
  const canonical = equivalents[col.alias] ?? col.alias;
  legacy.set(col.key, canonical);
  for (const key of [col.key, col.alias, col.label]) if (key !== canonical) aliases.set(key, canonical);
}
const counts = new Set(['经验人数', '亲密次数', '高潮次数', '内射次数', '侍奉次数', '怀孕次数', '生产次数', '流产次数']);
const meters = new Set(['情欲值', '羞耻度', '开发度', '沦陷百分比', '唇舌开发', '胸部开发', '秘处开发', '子宫开发', '后庭开发', '足部开发',
  '开发·手足', '开发·全身感度', '调教值', '服从度', '依赖度', '性开放度', '性自信', '快感值']);
const first = new Set(['初吻', '初体验', '破处对象', '破处时间']);
const keys = new Set([...fields, ...aliases.keys(), ...PRIVATE_ARCHIVE_CONTAINERS, 'privateArchive', '私密信息']);
// 这几个词在普通资料中另有用途，仅在明确的私密容器内作为别名。
for (const key of ['关系', '记录', '气息', '衣着状态']) keys.delete(key);
export const isArchiveMeter = (key: string) => meters.has(key);
const placeholder = /^(?:待补(?:录|充|全)?|(?:暂时?|尚)?(?:未知|不详|不明)|未记录|未设定|未填(?:写)?|待定|已记录|同上|略|unknown|null|undefined|[?？.…—-]+)?[。.]?$/i;
export const isArchiveUnknown = (v: unknown) => v == null || placeholder.test(String(v).trim());
export const isPrivateArchiveKey = (key: string) => keys.has(key);
export const archiveField = (key: string) => fields.has(key) ? key : aliases.get(key);
// 描述项需要具体内容，不能把计数的 0 或确实未发生的经历一并判为缺项。
const descriptions = new Set(['关系定位', '恋爱观', '私密心声', '体态', '喜好']);
function needsDetail(key: string, value: unknown) {
  return !storedValue(value) || isArchiveUnknown(value) || (descriptions.has(key) &&
    (typeof value !== 'string' || /^(?:无|暂无|没有|一般|正常|普通|尚未发生|\d+)[。.]?$/.test(value.trim())));
}
export const missingArchiveFields = (archive: Row) => PRIVATE_ARCHIVE_FIELDS.filter(k => needsDetail(k, archive[k]));

export function archiveGapPrompt(missing: readonly string[]) {
  if (!missing.length) return '';
  const keys = missing.length === PRIVATE_ARCHIVE_FIELDS.length ? '全部字段' : missing.join('、');
  return '本轮必须逐项补齐 ' + missing.length + ' 项（' + keys + '）。';
}

function object(value: unknown): value is Row {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

export function canUsePrivateArchive(
  n: Pick<NpcRecord, 'gender' | 'npcTag' | 'bodyType'> & { age?: NpcRecord['age'] },
) {
  if (n.gender !== '女' || n.bodyType === '兽形' || n.bodyType === '非人形' || n.npcTag === '宠物' || n.npcTag === '召唤物') return false;
  return true;
}

function storedValue(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) || typeof v === 'string' && !!v.trim();
}

function purity(v: unknown) {
  const status = String(v ?? '').trim();
  if (/^(?:处女|完璧|未破|未失贞|纯洁|是|true)/i.test(status)) return '是';
  if (/^(?:非处女?|已破|已失贞|否|false)/i.test(status)) return '否';
  return status;
}

// 确定的值优先于占位。只在明确的档案容器内读取「关系」「记录」等多义词。
function addFallback(target: Archive, source: unknown, extra = false) {
  if (!object(source)) return;
  function put(key: string, v: unknown) {
    if (Array.isArray(v) && v.every(x => typeof x === 'string')) v = v.join(key === '私密记录' ? '\n' : '、');
    if (storedValue(v) && (target[key] == null || (isArchiveUnknown(target[key]) && !isArchiveUnknown(v))))
      target[key] = key === '处女' ? purity(v) : v as string | number;
  }
  for (const key of fields) put(key, source[key]);
  for (const [alias, key] of aliases) if (!extra || isPrivateArchiveKey(alias)) put(key, source[alias]);
}
export function readPrivateArchive(n: ArchiveActor): Archive {
  if (!canUsePrivateArchive(n)) return {};
  const target: Archive = {};
  addFallback(target, n.privateArchive);
  const raw = n as unknown as Row;
  for (const key of PRIVATE_ARCHIVE_CONTAINERS) {
    for (let source of [raw[key], n.extra?.[key]]) {
      if (typeof source === 'string' && source.trim().startsWith('{')) {
        try { source = JSON.parse(source); } catch { continue; }
      }
      addFallback(target, source);
    }
  }
  for (const name of preset.top) if (storedValue(raw[name])) target[name] ??= raw[name] as string | number;
  addFallback(target, n.extra, true);
  return target;
}

// 所有展示与模型输入使用同一份档案。仅为仍按列号工作的旧逻辑同步等价键，未知绝不当成零。
// 从旧档载入时不改动原始描述，只有发生真实更新才改写对应的旧值。
export function ensurePrivateArchive(n: NpcRecord, before?: NpcRecord): NpcRecord {
  if (!canUsePrivateArchive(n)) return n;
  if (before?.privateArchive && n.privateArchive === before.privateArchive && before.extra === n.extra &&
      canUsePrivateArchive(before) && Object.keys(n.privateArchive).length === fields.size) return n;
  const values = readPrivateArchive(n);
  const previous = before && canUsePrivateArchive(before) ? readPrivateArchive(before) : {};
  if (before && before.extra !== n.extra) {
    for (const [key, val] of Object.entries(n.extra)) {
      if (val === before.extra?.[key] || !isPrivateArchiveKey(key) || isArchiveUnknown(val)) continue;
      const name = archiveField(key);
      if (!name || (before.privateArchive !== n.privateArchive && n.privateArchive?.[name] !== before.privateArchive?.[name])) continue;
      values[name] = name === '处女' ? purity(val) : val;
    }
  }
  const extra = { ...n.extra };
  for (const [key, name] of legacy) {
    const value = values[name];
    if (isArchiveUnknown(value)) continue;
    const col = PRIVATE_COLS.find(c => c.key === key)!;
    const changed = String(previous[name]) !== String(value);
    if ((extra[key] || extra[col.alias]) && (!before || !changed)) continue;
    if (name === '处女' && extra[key] && purity(extra[key]) === value) continue;
    const text = name === '处女' ? (value === '否' ? '非处女' : value === '是' ? '处女' : String(value)) : String(value);
    extra[key] = text;
    if (Object.hasOwn(extra, col.alias)) extra[col.alias] = text;
  }
  // 旧档保留原有资料，空缺不再填入占位文字。
  const unchanged = before?.privateArchive && PRIVATE_ARCHIVE_FIELDS.every(k => before.privateArchive?.[k] === values[k]);
  return { ...n, extra, privateArchive: unchanged ? before.privateArchive : values };
}

// 只在模型首次提交完整人物时校验。旧档、手动编辑和后续剧情的局部变化不重新建档。
export function requireInitialPrivateArchive(n: ArchiveActor): void {
  if (!canUsePrivateArchive(n)) return;
  const archive = readPrivateArchive(n);
  const missing = missingArchiveFields(archive);
  const name = n.name?.split('|')[0] || n.id || '新人物';
  if (missing.length) {
    const examples = missing.slice(0, 4).join('、') + (missing.length > 4 ? '等' : '');
    throw Error(name + ' 的私密档案首建不完整，缺少 ' + missing.length + ' 项（' + examples + '）。首次生成必须一次提交全部 ' +
      PRIVATE_ARCHIVE_FIELDS.length + ' 项的具体内容，“未知”等占位不算填写。');
  }
  for (const key of PRIVATE_ARCHIVE_FIELDS) checkedArchiveValue(key, archive[key]);
}

// 开局预览和商店生成时就核对随从。模板导入只读取已有值，不对旧模板发起生成。
export function companionProfile(row: Row, generated: boolean): Row {
  const entry = { ...row };
  const bodyType = row.bodyType === '人形' || row.bodyType === '非人形' || row.bodyType === '兽形' ? row.bodyType : '';
  const gender = row.gender === '女' || row.gender === '女性' ? '女' : row.gender === '男' || row.gender === '男性' ? '男' : '';
  const actor: ArchiveActor = { name: String(row.name ?? ''), id: '', gender,
    bodyType, npcTag: String(row.tag || row.npcTag || '随从'), extra: {} };
  if (gender) entry.gender = gender;
  if (bodyType) entry.bodyType = bodyType;
  else delete entry.bodyType;
  let supplied = row.privateArchive;
  delete entry.privateArchive;
  for (const key of PRIVATE_ARCHIVE_CONTAINERS) {
    supplied ??= row[key];
    delete entry[key];
  }
  if (canUsePrivateArchive(actor)) {
    if (supplied != null) {
      actor.privateArchive = mergePrivateArchive(actor, supplied, { manual: !generated });
      entry.privateArchive = actor.privateArchive;
    }
    if (generated) requireInitialPrivateArchive(actor);
  }
  return entry;
}

export function checkedArchiveValue(key: string, input: unknown): string | number {
  if (Array.isArray(input) && input.every(x => typeof x === 'string'))
    input = input.join(key === '私密记录' ? '\n' : '、');
  if (typeof input === 'number' && Number.isFinite(input)) {
    if (meters.has(key) && (input < 0 || input > 100)) throw Error('私密档案的百分比须在 0 至 100 之间');
    if (counts.has(key) && (!Number.isSafeInteger(input) || input < 0)) throw Error('私密档案的计数须为非负整数');
    if (key === '处女') throw Error('二元状态须填是或否');
    return input;
  }
  if (typeof input !== 'string') throw Error('私密档案值须为文本或数字');
  const v = input.trim().replace(/\r\n?/g, '\n');
  if (v.length > (key === '私密记录' ? 32768 : 2048) || /[<>{}\p{Cf}\u2028\u2029]/u.test(v) ||
    /\p{Cc}/u.test(v.replace(/\n/g, '')) || /[A-Za-z_]\w*\s*\(/.test(v)) throw Error('私密档案内容过长或含控制指令');
  if (!v) return '';
  if (key === '处女') {
    if (/^(是|纯洁|处女|完璧|true)$/i.test(v)) return '是';
    if (/^(否|非处女?|已破|已失贞|false)$/i.test(v)) return '否';
    if (!/^(未知|不详|未记录)$/.test(v)) throw Error('二元状态须填是或否');
  }
  if (counts.has(key) && /^[+-]?[\d.]+(?:次|人)?$/.test(v)) return checkedArchiveValue(key, Number(v.replace(/[次人]$/, '')));
  if (meters.has(key) && /^[+-]?[\d.]+[%％]?$/.test(v)) return checkedArchiveValue(key, Number(v.replace(/[%％]$/, '')));
  // 原卡状态栏也接受 Lv.N、MAX、带说明的度量和文字计数。原样保存，以免损失描述。
  return v;
}
const known = (v: unknown) => !isArchiveUnknown(v) && storedValue(v) && !/^(?:无|否|未|尚未|保留|未知|暂无|不详|没有|待定|不明)/.test(String(v));

function historyConflict(key: string, old: unknown, next: string | number) {
  if (counts.has(key) && old != null && Number.isFinite(Number(old)) &&
      (!Number.isFinite(Number(next)) || Number(next) < Number(old))) return '私密档案累计值不能倒退';
  if (key === '处女' && old === '否' && next !== '否') return '私密档案不能重置已记录状态';
  if (first.has(key) && known(old)) return '首次记录已有内容，不能覆盖';
}

// 完整旧快照若与不可回退的历史冲突，不能把整份重写当作本轮变化。只取缺项。
// 非完整对象、局部更新、别名冲突和不合法的值仍交由原有校验处理。
export function staleArchiveFill(prior: Row, incoming: Row): Row | undefined {
  if (Object.keys(incoming).length !== PRIVATE_ARCHIVE_FIELDS.length ||
      !PRIVATE_ARCHIVE_FIELDS.every(k => Object.hasOwn(incoming, k))) return;
  let stale = false;
  const fill: Row = {};
  for (const key of PRIVATE_ARCHIVE_FIELDS) {
    const old = prior[key];
    if (old === incoming[key] && old != null) continue;
    const next = checkedArchiveValue(key, incoming[key]);
    if (next === '' || needsDetail(key, next) || String(old) === String(next)) continue;
    if (historyConflict(key, old, next)) stale = true;
    else if (isArchiveUnknown(old)) fill[key] = next;
  }
  if (stale) return fill;
}

// 整对象 replace 和逐项修改都按增量合并。先完整校验副本，任何错误都不写入原记录。
export function mergePrivateArchive(n: ArchiveActor, patch: unknown, options: { manual?: boolean } = {}): Archive {
  if (!canUsePrivateArchive(n)) throw Error('私密档案只适用于女性人形 NPC');
  if (!object(patch)) throw Error('私密档案必须为对象');
  const prior = readPrivateArchive(n);
  const result = { ...prior };
  const changes: Archive = {};
  for (const [raw, input] of Object.entries(patch)) {
    const key = archiveField(raw);
    if (!key) throw Error('私密档案包含未定义字段');
    if (raw === key && input === prior[key] && input != null) continue;
    const value = checkedArchiveValue(key, key === '处女' && typeof input === 'string' ? purity(input) : input);
    if (value === '') continue;
    if (Object.hasOwn(changes, key) && changes[key] !== value) throw Error('私密档案中同名字段的值不一致');
    changes[key] = value;
  }
  for (const [key, next] of Object.entries(changes)) {
    let value = next;
    const old = prior[key];
    if (options.manual) { result[key] = value; continue; }
    // “未设定”在此字段明确表示尚未约定，不生成实际词语，也不允许清除已有约定。
    if (key === '安全词' && /^(?:尚)?未设定[。.]?$/.test(String(value)) && isArchiveUnknown(old))
      value = '尚未约定安全词';
    if (needsDetail(key, value)) continue;
    if (String(old) === String(value) && old !== undefined) { result[key] = value; continue; }
    const conflict = historyConflict(key, old, value);
    if (conflict) throw Error(conflict);
    if (key === '私密记录' && !isArchiveUnknown(old)) {
      const entries = [String(old), String(value)].flatMap(text => text.split(/\r?\n/).map(line => line.trim()).filter(Boolean));
      value = checkedArchiveValue(key, [...new Set(entries)].join('\n'));
    }
    result[key] = value;
  }
  return result;
}

// 同名去重时按字段合并，不能让一份未补完的档案遮住另一份已经记录的值。
export function mergeArchiveRecords(keeper: NpcRecord, dup: NpcRecord): NpcRecord {
  if (!canUsePrivateArchive(keeper) || !canUsePrivateArchive(dup)) return keeper;
  const merged = readPrivateArchive(keeper);
  for (const [key, v] of Object.entries(readPrivateArchive(dup))) {
    if (isArchiveUnknown(v)) continue;
    if (isArchiveUnknown(merged[key]) || (counts.has(key) && Number(v) > Number(merged[key]))) merged[key] = v;
    else if (key === '私密记录') merged[key] = [...new Set([merged[key], v].join('\n').split(/\r?\n/))].join('\n');
  }
  return ensurePrivateArchive({ ...keeper, privateArchive: merged }, keeper);
}

export const privateDrafts = (name: string) =>
  preset.drafts.map(d => d.text.replace('$' + '{safeNameAttr}', () => name));

export function highArchiveRule(text: string) {
  return preset.high.keys.some(k => text.includes(k)) ? preset.high.text : '';
}

// 原卡完整原文保存在独立目录「原卡私密预设.json」。运行时以首次完整建档取代按重要性延后。
export function privateArchiveRule(mode: 'regular' | 'mvu' | 'companion', text = '') {
  const definitions = preset.policy.find(s => s.includes('7. 私密档案'))!.split('{ ')[1].split(' }')[0];
  const original = new Set(preset.names);
  return [
    '【人物私密档案 · 首次建档必填】仅为女性人形 NPC 生成和更新，不限制年龄。性别必须和设定一致，不可以为建档篡改性别。男性、宠物、召唤物和非人形角色均省略整项。',
    '首次登场无论人物重要性、是否短暂出场、是否已离场、是否发生亲密互动，都必须在建档时生成同一个完整的私密档案对象。商人、路人、普通和次要人物同样执行，其他面板的精简规则不适用于本项。',
    '首次生成必须在同一份回复内完整提交，不分轮、不拆成后续请求。缺任意一项整份人物建档会被拒绝。以下是每人必须逐一填写的扁平对象键名，不能用分组名代替字段。' + JSON.stringify(PRIVATE_ARCHIVE_FIELDS),
    '请逐人核对全部 ' + PRIVATE_ARCHIVE_FIELDS.length + ' 个不同键，原卡字段与说明如下。' + definitions + '。',
    '其余字段同样必填。' + PRIVATE_ARCHIVE_GROUPS.map(([label, group]) => {
      const rest = group.filter(k => !original.has(k));
      return rest.length ? label + '（' + rest.join('、') + '）' : '';
    }).filter(Boolean).join('，') + '。',
    '每项必须给出符合本人设定的具体内容。关系定位写明态度及缘由，恋爱观写明看重什么，体态写明姿态特征，私密心声用本人语气说出具体想法，喜好写明事物及表现。这五项不能只写“无”“正常”或 0。经历写明时间、对象、经过和影响。称呼、数值和是非项按原格式填写。禁止留空、照抄模板或用“未知”“不详”“待补录”“已记录”等占位。',
    '正文未展开的个人特征结合原著、身份、性格和生活背景合理补全。既往事件只写有依据的事实，初次、对象、时间与计数须自洽。确实尚未发生写“尚未发生”，确认没有才填“无”或 0，不得批量套用或虚构经历。只作为本人隐私，其他角色不自动知情。',
    '每次更新都要逐人核对' + (mode === 'mvu' ? '在场人物' : '本次目标') + '的全部 ' + PRIVATE_ARCHIVE_FIELDS.length + ' 项。旧档的缺键、空值和占位均为缺项，即使本轮剧情没有变化也必须在本次回复中全部补齐。补齐缺项也算本轮变化。已有具体内容只按本轮事实更新，以玩家修正为准，锁定时不更新。次数和人数为非负整数，开发和强度读数为 0 至 100。处女用“是”或“否”。不用 null 或布尔值，提交绝对值，首次记录不可覆盖，累计值不倒退，私密记录按行追加。',
    mode === 'companion'
      ? '人物仍须如实填写 gender（男或女）、age（实际年龄）、bodyType（人形、兽形或非人形）；私密档案不限制年龄。仅符合条件者在同一个人物 JSON 对象中加入 privateArchive 字段，值为完整中文键名对象。'
      : mode === 'regular'
      ? '使用 add("C1",{"私密档案":{...}})，C1 换本人编号。建档同条填写姓名性别、年龄与全部私密键，不要拆到旧列或转成字符串。'
      : '新建时在该 NPC 的 value 内同时填写性别、年龄、私密档案。已建档用 replace /NPC/C1/私密档案，C1 换原编号，value 包含全部待补字段和本轮变化的字段，按键合并。不得放入附加信息。',
    highArchiveRule(text),
  ].filter(Boolean).join(' ');
}
