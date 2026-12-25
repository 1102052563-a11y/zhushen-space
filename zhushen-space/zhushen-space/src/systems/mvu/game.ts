import { useGame } from '../../store/gameStore';
import { usePlayer } from '../../store/playerStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { buildInventory, planInventory } from './inventory';
import { currencyRule, invalidCurrency, isMvuHub } from './localCurrency';
import { isLockedKey, lkPlayerField } from '../../store/lockStore';
import { DEFAULT_VARIABLES, useVariables, type GameVariable } from '../../store/variableStore';
import { parseWorldTime, compareWorldTimes } from '../evoGuard';
import { applyMiscCommands } from '../miscParser';
import { MvuValidationError } from './validation';
import { playerMaxHp, playerMaxEp } from '../playerVitals';

type Data = Record<string, unknown>;
const reserved = new Set(['constructor', 'prototype', ...DEFAULT_VARIABLES.map(v => v.key)]);
function check(ok: unknown, reason: string): asserts ok {
  if (!ok) throw new MvuValidationError('MVU 游戏变量更新失败：' + reason);
}

// 现有指令解析器按行工作，部分字段还会在整段文本内匹配。禁止嵌入第二条指令。
function safeText(value: string) {
  return !/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>"\\={}]/u.test(value) &&
    !/[A-Za-z_]\w*\s*\(/.test(value);
}
function text(value: unknown, field: string, max: number, empty = false): asserts value is string {
  check(typeof value === 'string' && value.length <= max && (empty || !!value.trim()) && safeText(value),
    field + '必须是安全的单行文本，最多 ' + max + ' 字符');
}
function number(value: unknown, field: string, min = 0, max = Number.MAX_SAFE_INTEGER, integer = true): asserts value is number {
  check(typeof value === 'number' && Number.isFinite(value) && (!integer || Number.isSafeInteger(value)) &&
    Math.abs(value) <= Number.MAX_SAFE_INTEGER && value >= min && value <= max && !/e/i.test(String(value)),
  field + '超出允许范围或数值格式不正确');
}
function visible(value: string | undefined) {
  return String(value ?? '').replace(/[<>\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');
}
function supported(v: GameVariable) {
  // 自定义变量直接按唯一键写回，并不交给旧指令解析器；同名的 hp 等也不会改动角色。
  return !!v.key && !v.key.startsWith('_') && !/[<>\p{Cc}]/u.test(v.key) &&
    !reserved.has(v.key) && !Object.hasOwn(Object.prototype, v.key) && typeof v.value === v.type &&
    (v.type === 'number' ? Number.isFinite(v.value) : v.type === 'boolean' || v.type === 'string');
}
function gameView(input: string) {
  const { player } = useGame.getState();
  const { profile } = usePlayer.getState();
  const { currency } = useItems.getState();
  const world = useMisc.getState();
  const variables = useVariables.getState().variables;
  const counts = new Map<string, number>();
  for (const { key } of variables) counts.set(key, (counts.get(key) ?? 0) + 1);
  const defs = variables.filter(v => supported(v) && counts.get(v.key) === 1);
  // 与 hp.B1、mp.B1 结算时的实时上限一致，旧存档缓存的上限可能已随换装变化。
  const maxHp = playerMaxHp(), maxMp = playerMaxEp();
  const inventory = buildInventory(input);
  const data = {
    主角: {
      姓名: visible(profile.name), 等级: profile.level, 阶位: visible(profile.tier),
      生命值: Math.min(player.hp, maxHp), 生命上限: maxHp, 法力值: Math.min(player.mp, maxMp), 法力上限: maxMp,
      理智上限: player.maxSan, 理智值: player.san, 攻击: player.atk, 防御: player.def, 主神奖励点: player.points,
      世界之源: profile.worldSource ?? 0, 乐园币: currency.乐园币, 灵魂钱币: currency.灵魂钱币,
      外观: visible(profile.appearance), 状态: visible(profile.status || '一切正常'),
    },
    世界: {
      名称: visible(world.worldName), 时间: visible(world.worldTime), 天气: visible(world.weather), 地点: visible(profile.location),
      当地货币名: visible(world.localCurrencyName), 当地货币: world.localCurrency,
    },
    ...inventory.data,
    自定义变量: Object.fromEntries(defs.map(v => [v.key, v.value])),
  };
  return { data, defs, inventory };
}

export function buildMvuGameData(input = ''): { data: Data; rules: string } {
  const { data, defs, inventory } = gameView(input);
  const custom = defs.map(v => {
    const detail = [visible(v.label), visible(v.desc)].filter(Boolean).join('，');
    const range = v.min != null && v.max != null ? '，范围 ' + v.min + ' 至 ' + v.max
      : v.min != null ? '，下限 ' + v.min : v.max != null ? '，上限 ' + v.max : '';
    const rule = v.type === 'number'
      ? '依情节更新数值' + range
      : v.type === 'boolean' ? '只用 true 或 false' : '使用单行字符串，保留原意和必要细节';
    return '    ' + JSON.stringify(v.key) + ':\n      type: ' + v.type +
      '\n      check:\n        - ' + JSON.stringify(detail ? detail + '。' + rule : rule);
  }).join('\n');
  const rules = [
    '变量更新规则:',
    '  主角:',
    '    type: object',
    '    check:',
    '      - 姓名、阶位、生命与法力上限只读。等级仅在主角明确升级时改，阶位和升级奖励由系统结算。血蓝即使改名仍写生命值、法力值，与理智值均为 0 至对应上限的整数。临时增益不回满，不重复结算形态维持费。',
    '      - 仅正文明确永久变化时改基础攻击、防御或理智上限。主神奖励点按实际收支变动，不能代替其他货币或成长点数。均为非负整数。',
    '      - 乐园币和灵魂钱币只按实际收支更新为非负整数，不提前发预告奖励。世界之源非负，至多一位小数，回归乐园归零。',
    '      - 每回合核对外观和状态。外观限 512 字符，写当前动作、穿着和伤痕等变化。',
    '      - 状态限 512 字符。每项写为「状态名:Emoji(效果|激活条件|结束条件|来源)」，使用真实表情，空段保留 |，多项用中文分号连接，无状态写「一切正常」。',
    '  世界:',
    '    type: object',
    '    check:',
    '      - 名称由世界管理维护，即使为空也禁止写入 /世界/名称。玩家主动入场且正文确认传送成功并正式发任务时，世界时间和地点须沿用任务区域的世界名前缀（如“雾海世界·第1天 08:00”“雾海世界·东门”），不要把当地历法写入轮回历。地点按主角当前位置和已知坐标更新，限 160 字符。',
    '      - ' + currencyRule,
    '      - 时间只按情节向前推进，沿用原历法并保留已有日期，含有效的日期或时刻。天气只按本轮实际变化更新。均限 64 字符。',
    inventory.rules,
    '  自定义变量:',
    custom || '    {}',
    '  通用限制:',
    '    check:',
    '      - 每项变化只写一次。只改允许的字段，保留类型和编号。NPC、任务和势力按名称 insert 到对应字典，其他新条目按各组模板插入，禁止自行分配编号或删除已有记录。',
    '      - 预告、口头约定、未领取的任务奖励不得入账。已发放的物品、装备和技能不得重复发放。所有文本只用单行，避免半角双引号、等号、反斜杠、花括号、尖括号和指令。',
  ].filter(Boolean).join('\n');
  return { data, rules };
}

// 只接受 JSON 数据属性。不得通过删除、整体替换或增加字段绕过叶节点权限。
function fields(value: unknown, expected: string[], path: string): Data {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    [null, Object.prototype].includes(Object.getPrototypeOf(value)), path + '必须是对象');
  check(Reflect.ownKeys(value).length === expected.length && expected.every(key => {
    const d = Object.getOwnPropertyDescriptor(value, key);
    return d?.enumerable && 'value' in d;
  }), path + '不允许增删字段');
  return value as Data;
}
function same(expected: unknown, value: unknown, path: string) {
  if (Array.isArray(expected)) {
    check(Array.isArray(value) && value.length === expected.length, path + '已发生变化');
    expected.forEach((v, i) => same(v, value[i], path));
    return;
  }
  if (!expected || typeof expected !== 'object') {
    check(expected === value, path + '只读或已发生变化');
    return;
  }
  const next = fields(value, Object.keys(expected), path);
  for (const [key, child] of Object.entries(expected)) same(child, next[key], path + '/' + key);
}
function changed<T extends Data>(previous: T, value: unknown, path: string, write: (key: string, v: unknown) => void) {
  const next = fields(value, Object.keys(previous), path);
  for (const [key, old] of Object.entries(previous)) {
    if (old !== next[key]) write(key, next[key]);
  }
}

export function checkTime(previous: string, value: unknown): asserts value is string {
  text(value, '世界时间', 64);
  const old = parseWorldTime(previous), parsed = parseWorldTime(value);
  const clocks = [...value.matchAll(/(\d+)\s*[:：]\s*(\d+)/g)];
  check(Object.values(parsed).some(part => part != null) &&
    clocks.every(([, h, m]) => h.length <= 2 && m.length === 2 && +h < 24 && +m < 60) &&
    !/(?:2[4-9]|[3-9]\d|\d{3,})\s*点/.test(value) &&
    (parsed.md || !/\d+\s*(?:月\s*\d+\s*[日号]|[-/]\s*\d+\s*[-/]\s*\d+)/.test(value)), '世界时间格式不正确');
  check((old.md == null || parsed.md) && (old.seq == null || parsed.seq != null) &&
    (old.year == null || parsed.year != null), '世界时间需要保留原日期');
  const order = compareWorldTimes(previous, value);
  check(order !== 'backward' && !(order === 'unknown' && old.clockMin != null && parsed.clockMin != null &&
    parsed.clockMin < old.clockMin), '世界时间不能倒退');
}
function checkStatus(value: unknown): asserts value is string {
  text(value, '主角状态', 512);
  if (value === '一切正常') return;
  for (const part of value.split('；')) {
    const m = /^([^:：|()（）]+)[:：]\s*(\S{1,4})\s*[（(][^|]*\|[^|]*\|[^|]*\|[^|]*[）)]$/.exec(part);
    check(m && m[1].trim() && /^(?:\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*|\p{Regional_Indicator}{2})$/u.test(m[2]),
      '主角状态须包含名称、表情和四段说明，无状态写“一切正常”');
  }
}
function currency(key: string, previous: number, value: unknown) {
  number(value, key);
  return key + (value > previous ? ' += ' : ' -= ') + Math.abs(value - previous);
}

export function planMvuGameChanges(before: Data, after: Data, input = '', narrative = '', soldIds?: ReadonlySet<string>, entryWorld?: string) {
  const entering = !!entryWorld;
  const { data, defs, inventory } = gameView(input);
  same(data, before, '游戏进度');
  const next = fields(after, Object.keys(data), '游戏进度');
  const state: string[] = [], store: string[] = [];
  const current = useMisc.getState();
  const custom: [string, GameVariable['value']][] = [];
  const world = fields(next.世界, Object.keys(data.世界), '世界');
  const hero = data.主角;
  const maxSan = fields(next.主角, Object.keys(hero), '主角').理智上限;
  number(maxSan, '理智上限');
  changed(hero, next.主角, '主角', (key, value) => {
    switch (key) {
      case '等级':
        number(value, key, hero.等级 + 1);
        check(!isLockedKey(lkPlayerField('level')) && !isLockedKey(lkPlayerField('tier')), '主角等级或阶位已锁定');
        check(narrative.split(/[。！？\n]/).some(line => /(?:人物|主角|契约者|烙印|自身|角色|你的?|玩家).{0,12}(?:升至|晋升|升级|等级.{0,5}(?:提升|提高|上升|达到))|(?:等级提升|升至|等级升至).{0,5}(?:Lv\.?|级)/i.test(line) &&
          !/技能|天赋|装备|即将|预计|尚未|宠物/.test(line) && new RegExp('(?:^|\\D)' + value + '(?:\\D|$)').test(line)), '主角升级须在正文明确新等级');
        state.push('character.B1.level = ' + value);
        break;
      case '攻击': case '防御': case '理智上限': case '主神奖励点': {
        number(value, key);
        const field = { 攻击: 'atk', 防御: 'def', 理智上限: 'maxSan', 主神奖励点: 'points' }[key];
        check(narrative.split(/[。！？\n]/).some(s => s.includes(key) &&
          !/暂时|临时|装备|技能|天赋|预计|即将|预告/.test(s) &&
          (key === '主神奖励点' || !/变身|形态|限时|药效|持续\s*\d|加成|[%％]/.test(s)) &&
          /升|降|永久|增强|增加|减少|获得|消耗|[＋+－-]/.test(s)), key + '缺少变化依据');
        state.push(field + ' = ' + value);
        break;
      }
      case '生命值': case '法力值': case '理智值': {
        const [field, max] = { 生命值: ['hp', hero.生命上限], 法力值: ['mp', hero.法力上限], 理智值: ['san', maxSan] }[key] as [string, number];
        number(value, key + '（允许 0 至 ' + max + '）', 0, max);
        state.push(field + '.B1 = ' + value);
        break;
      }
      case '世界之源':
        number(value, key, 0, Number.MAX_SAFE_INTEGER / 10, false);
        check(Math.abs(value * 10 - Math.round(value * 10)) < 1e-8, '世界之源最多一位小数');
        check(entering || !/轮回乐园|专属房间|主神空间/.test(data.世界.名称) || value === 0, '回归乐园后世界之源只能归零');
        state.push('character.B1.worldSource = ' + value);
        break;
      case '乐园币': case '灵魂钱币':
        state.push(currency(key, hero[key], value));
        break;
      case '状态': case '外观':
        check(!isLockedKey(lkPlayerField(key === '状态' ? 'status' : 'appearance')), key + '已锁定');
        if (key === '状态') checkStatus(value);
        else text(value, key, 512);
        state.push('character.B1.' + (key === '状态' ? 'status' : 'appearance') + ' = "' + value + '"');
        break;
      default: throw Error('主角.' + key + '为只读字段');
    }
  });
  // 入场后的钱包属于目的地，切换时由 setTime 清零，之后才写本轮收支。
  const origin = entering ? { ...data.世界, 当地货币名: '', 当地货币: 0 } : data.世界;
  changed(origin, next.世界, '世界', (key, value) => {
    if (key === '地点') {
      check(!isLockedKey(lkPlayerField('location')), '地点已锁定');
      text(value, key, 160);
      state.push('character.B1.location = "' + value + '"');
    } else if (key === '当地货币名') {
      text(value, key, 16);
      check(!origin.当地货币名 && !isMvuHub(entryWorld ?? current.worldName), '当前世界不允许更改当地货币名');
      check(value === value.trim() && !invalidCurrency(value), '请填写有效的当地货币名');
    } else if (key === '当地货币') {
      check(!isMvuHub(entryWorld ?? current.worldName) && world.当地货币名, '本世界还没有指定当地货币');
      number(value, key);
    } else if (key === '时间') {
      checkTime(entering ? '' : data.世界.时间, value);
      if (entering) return;
      store.push('timeLocation.worldTime = "' + value + '"');
    } else if (key === '天气') {
      text(value, '天气', 64);
      store.push('timeLocation.weather = "' + value + '"');
    } else if (key === '名称') {
      throw Error('世界.名称为只读字段，/世界/名称 与当前世界不符。场景移动请更新 /世界/地点，跨世界请通过世界管理切换。');
    } else throw Error('世界.' + key + '为只读字段');
  });
  changed(data.自定义变量, next.自定义变量, '自定义变量', (key, value) => {
    const def = defs.find(v => v.key === key)!;
    if (def.type === 'number') number(value, key, def.min ?? -Number.MAX_SAFE_INTEGER, def.max, false);
    else if (def.type === 'string') check(typeof value === 'string' && !/[<>\p{Cc}]/u.test(value), key + '应为单行文本');
    else check(typeof value === 'boolean', key + '必须是布尔值');
    custom.push([key, value as GameVariable['value']]);
  });
  const part = (source: Data) => Object.fromEntries(Object.keys(inventory.data).map(k => [k, source[k]]));
  const writeInventory = planInventory(part(before), part(next), narrative, soldIds, input);
  function writeCurrency() {
    const live = useMisc.getState();
    if (!entering && world.当地货币名 === origin.当地货币名 && world.当地货币 === origin.当地货币) return;
    check(live.worldName === (entryWorld ?? current.worldName) && live.localCurrencyName === origin.当地货币名 &&
      live.localCurrency === origin.当地货币, '世界或当地货币已改变，请重新核对收支');
    if (world.当地货币名 !== origin.当地货币名) live.setLocalCurrencyName(world.当地货币名 as string);
    if (world.当地货币 !== origin.当地货币) live.setLocalCurrency(world.当地货币 as number);
  }
  return {
    applyEntryCurrency: entering ? writeCurrency : undefined,
    commands: state.length ? '<state>\n' + state.join('\n') + '\n</state>' : '',
    apply() {
      if (entering) {
        const live = useMisc.getState();
        check(live.worldTime === current.worldTime, '入场前的时间已改变');
        check(live.localCurrencyName === current.localCurrencyName && live.localCurrency === current.localCurrency,
          '入场前的当地货币已改变');
        current.setTime({ worldTime: world.时间 as string });
      }
      if (store.length) {
        const live = useMisc.getState();
        check(live.worldTime === (entering ? world.时间 : current.worldTime) && live.weather === current.weather, '世界时间或天气已改变');
        check(applyMiscCommands(store.join('\n'), { domain: 'world' }) === store.length, '未能更新世界时间或天气');
      }
      if (!entering) writeCurrency();
      for (const [key, value] of custom) useVariables.getState().setVariable(key, value);
      writeInventory();
    },
  };
}
