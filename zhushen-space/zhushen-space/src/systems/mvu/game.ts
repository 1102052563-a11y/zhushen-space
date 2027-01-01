import { applyDoses, checkDoseLock, configuredDose, unpairedDose, type Dose } from '../doseEffect';
import { useGame } from '../../store/gameStore';
import { usePlayer } from '../../store/playerStore';
import { useItems } from '../../store/itemStore';
import { useMisc } from '../../store/miscStore';
import { buildInventory, planInventory } from './inventory';
import { checkPermanentStat } from './hero';
import { isRelaxedMvu } from './relaxed';
import { currencyRule, invalidCurrency, isMvuHub } from './localCurrency';
import { isLockedKey, lkPlayerField } from '../../store/lockStore';
import { DEFAULT_VARIABLES, useVariables, type GameVariable } from '../../store/variableStore';
import { parseWorldTime } from '../evoGuard';
import { clockFormat, validClockParts } from '../gameClock';
import { clockIssue, fixedActionClock, planClocks } from '../worldClock';
import type { VerifiedPatch } from './protocol';
import { boundedNumber } from './limits';
import { MvuValidationError } from './validation';
import { isHomeWorld, playerMaxHp, playerMaxEp } from '../playerVitals';
import { realmProfile } from '../realmIdentity';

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
  const scene = realmProfile(profile.homeParadise, world.worldName, profile.location);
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
      名称: visible(world.worldName ? scene.worldName : ''), 时间: visible(world.worldTime), 天气: visible(world.weather), 地点: visible(scene.location),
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
    '      - 乐园币和灵魂钱币只按实际收支更新为非负整数，不提前发预告奖励。世界之源由系统按入档事件累计，保留一位小数，可超过100%，回归乐园归零。无需写入，不重复累加。',
    '      - 每回合核对外观和状态。外观限 512 字符，只写当前可见的动作、穿着、携带物与伤痕。不列口袋清单或余额。旧外观与钱物表冲突时以本轮实际收支后的钱包、物品和装备为准，不照抄已用尽的物品，不凭旧描述补发。',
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
    '      - 预告、口头约定、未领取的任务奖励不得入账。已发放的物品、装备和技能不得重复发放。所有文本只用单行，避免半角双引号、等号、反斜杠、花括号、尖括号和指令。仅天气特效允许 CSS 所需的花括号及子选择器 >。',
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
  const time = clockFormat(value);
  check(validClockParts(time) && Object.values(parseWorldTime(time)).some(part => part != null), '世界时间格式不正确');
  const issue = clockIssue(previous, time);
  check(!issue, '世界时间' + issue + '，请沿用原日期并填写向前推进的时刻');
}

// 在任务、限时状态读取候选时间前统一处理。显式写回旧值也算一侧声明。
export function repairMvuClocks(before: Data, after: Data, entering: boolean, repairs: string[],
  patch: VerifiedPatch, strict: boolean, input: string, narrative: string) {
  const world = after.世界 as Data, misc = after.杂项 as Data;
  if (typeof world?.时间 !== 'string' || typeof misc?.轮回历 !== 'string') return;
  const worldTime = (before.世界 as Data).时间 as string;
  const paradiseTime = (before.杂项 as Data).轮回历 as string;
  const worldName = (before.世界 as Data).名称 as string;
  const touched = (path: string) => patch.operations.some(op =>
    op.op === 'move' ? op.to === path || op.from === path : op.path === path);
  const proposal = {
    worldTime: world.时间 !== worldTime || touched('/世界/时间') ? world.时间 : undefined,
    paradiseTime: misc.轮回历 !== paradiseTime || touched('/杂项/轮回历') ? misc.轮回历 : undefined,
  };
  const fixed = !entering && input ? fixedActionClock({ worldName, worldTime, paradiseTime }, input, narrative) : undefined;
  const next = planClocks({ worldTime, paradiseTime }, proposal, {
    home: isHomeWorld(worldName), entering, fixed, narrative,
    reject(reason) { check(!strict, reason); repairs.push(reason); },
    note(reason) { repairs.push(reason); },
  });
  world.时间 = next.worldTime;
  misc.轮回历 = next.paradiseTime;
}

export function planMvuGameChanges(before: Data, after: Data, input = '', narrative = '', soldIds?: ReadonlySet<string>,
  entryWorld?: string, repairs?: string[], purchases?: ReadonlySet<object>) {
  const entering = !!entryWorld;
  const { data, defs, inventory } = gameView(input);
  same(data, before, '游戏进度');
  const next = fields(after, Object.keys(data), '游戏进度');
  const state: string[] = [];
  const updates: { worldTime?: string; weather?: string; status?: string; entrySource?: number } = {};
  const vitals: { hp?: number; mp?: number } = {};
  const current = useMisc.getState();
  const custom: [string, GameVariable['value']][] = [];
  const world = fields(next.世界, Object.keys(data.世界), '世界');
  const hero = data.主角;
  const actor = fields(next.主角, Object.keys(hero), '主角');
  const maxSan = boundedNumber(actor.理智上限, '主角 · 理智上限');
  changed(hero, actor, '主角', (key, value) => {
    const label = '主角 · ' + key;
    switch (key) {
      case '等级': {
        check(!isLockedKey(lkPlayerField('level')) && !isLockedKey(lkPlayerField('tier')), '主角等级或阶位已锁定');
        // 主角按等级差发属性点与技能点，不能降级后重复领取。
        const level = boundedNumber(value, label, Math.max(1, hero.等级), Math.floor(Number.MAX_SAFE_INTEGER / 4));
        if (!isRelaxedMvu() && level !== hero.等级) {
          const upgrades = narrative.split(/[。！？；\n]/u).filter(s => /升级|等级.{0,6}(?:升|提|增)|升至.{0,8}级/.test(s));
          check(!upgrades.length || !upgrades.every(s => /(?:技能|天赋|装备)(?:等级)?(?:已|成功)?(?:升级|提升|升至)/.test(s) &&
            !/(?:你的?|主角|角色|契约者)(?:等级)?(?:已|成功)?(?:升级|提升|升至)/.test(s)), '技能或装备升级不提升主角等级');
        }
        actor.等级 = level;
        if (level !== hero.等级) state.push('character.B1.level = ' + level);
        break;
      }
      case '攻击': case '防御': case '理智上限': case '主神奖励点': {
        if (key !== '主神奖励点') checkPermanentStat(narrative, key);
        const field = { 攻击: 'atk', 防御: 'def', 理智上限: 'maxSan', 主神奖励点: 'points' }[key];
        state.push(field + ' = ' + boundedNumber(value, label));
        break;
      }
      case '生命值': case '法力值':
        // 装备和属性同轮改变时，以实际写入后的上限为准。
        vitals[key === '生命值' ? 'hp' : 'mp'] = boundedNumber(value, label, 0, Number.MAX_SAFE_INTEGER, false);
        break;
      case '理智值':
        state.push('san.B1 = ' + boundedNumber(value, label, 0, maxSan));
        break;
      case '世界之源': {
        const max = !entering && isMvuHub(data.世界.名称) ? 0 : Number.MAX_SAFE_INTEGER / 10;
        const source = boundedNumber(value, label, 0, max, false, 1);
        // 常规档案指令运行时仍在乐园，世界之源会被归零。入场奖励随本轮入场事务写入。
        if (entering) updates.entrySource = source;
        else state.push('character.B1.worldSource = ' + source);
        break;
      }
      case '乐园币': case '灵魂钱币': {
        const delta = boundedNumber(value, label) - hero[key];
        if (delta) state.push(key + (delta > 0 ? ' += ' : ' -= ') + Math.abs(delta));
        break;
      }
      case '状态': case '外观':
        check(!isLockedKey(lkPlayerField(key === '状态' ? 'status' : 'appearance')), key + '已锁定');
        text(value, key, 512, key === '状态');
        if (key === '状态') updates.status = value === '一切正常' ? '' : value;
        else state.push('character.B1.appearance = "' + value + '"');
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
      world.当地货币 = boundedNumber(value, key);
    } else if (key === '时间') {
      checkTime(entering ? '' : data.世界.时间, value);
      if (!entering) updates.worldTime = value;
    } else if (key === '天气') {
      text(value, '天气', 64);
      updates.weather = value;
    } else if (key === '名称') {
      throw Error('世界.名称为只读字段，/世界/名称 与当前世界不符。场景移动请更新 /世界/地点，跨世界请通过世界管理切换。');
    } else throw Error('世界.' + key + '为只读字段');
  });
  changed(data.自定义变量, next.自定义变量, '自定义变量', (key, value) => {
    const def = defs.find(v => v.key === key)!;
    if (def.type === 'number') value = boundedNumber(value, '自定义变量 · ' + key, def.min ?? -Number.MAX_SAFE_INTEGER, def.max, false);
    else if (def.type === 'string') check(typeof value === 'string' && !/[<>\p{Cc}]/u.test(value), key + '应为单行文本');
    else check(typeof value === 'boolean', key + '必须是布尔值');
    custom.push([key, value as GameVariable['value']]);
  });
  const part = (source: Data) => Object.fromEntries(Object.keys(inventory.data).map(k => [k, source[k]]));
  const doses: Dose[] = [];
  const writeInventory = planInventory(part(before), part(next), narrative, soldIds, input, repairs, !narrative.trim() && !repairs ? undefined : (item, qty) => {
    const dose = configuredDose(item, qty);
    if (!dose) return;
    checkDoseLock(dose.key);
    if (vitals[dose.key] !== undefined) {
      repairs?.push(item.name + ' · ' + dose.key.toUpperCase() + ' 提议 ' + vitals[dose.key] + '，按原药效结算一次');
      delete vitals[dose.key];
    }
    doses.push(dose);
  }, purchases);
  if (repairs && !entering) for (const key of ['hp', 'mp'] as const) {
    const value = vitals[key];
    if (value === undefined || value <= (key === 'hp' ? hero.生命值 : hero.法力值)) continue;
    const item = unpairedDose(useItems.getState().items, key, input, narrative);
    if (item) {
      repairs.push(item.name + ' · ' + key.toUpperCase() + ' 未核实消耗，未单独回复');
      delete vitals[key];
    }
  }
  function writeCurrency() {
    const live = useMisc.getState();
    if (!entering && world.当地货币名 === origin.当地货币名 && world.当地货币 === origin.当地货币) return;
    check(live.worldName === (entryWorld ?? current.worldName) && live.localCurrencyName === origin.当地货币名 &&
      live.localCurrency === origin.当地货币, '世界或当地货币已改变，请重新核对收支');
    if (world.当地货币名 !== origin.当地货币名) live.setLocalCurrencyName(world.当地货币名 as string);
    if (world.当地货币 !== origin.当地货币) live.setLocalCurrency(world.当地货币 as number);
  }
  return {
    doses,
    applyVitals() {
      applyDoses(doses, repairs);
      const game = useGame.getState();
      if (vitals.hp !== undefined) game.setPlayerField('hp', boundedNumber(vitals.hp, '主角 · 生命值', 0, playerMaxHp()));
      if (vitals.mp !== undefined) game.setPlayerField('mp', boundedNumber(vitals.mp, '主角 · 法力值', 0, playerMaxEp()));
    },
    applyEntryCurrency: entering ? writeCurrency : undefined,
    commands: state.length ? '<state>\n' + state.join('\n') + '\n</state>' : '',
    apply() {
      if (entering) {
        const live = useMisc.getState();
        check(live.worldTime === current.worldTime, '入场前的时间已改变');
        check(live.localCurrencyName === current.localCurrencyName && live.localCurrency === current.localCurrency,
          '入场前的当地货币已改变');
        current.setTime({ worldTime: world.时间 as string });
        if (updates.entrySource !== undefined) usePlayer.getState().setProfile({ worldSource: updates.entrySource });
      }
      if (updates.status !== undefined) usePlayer.getState().setProfile({ status: updates.status });
      if (updates.worldTime !== undefined || updates.weather !== undefined) {
        const live = useMisc.getState();
        check(live.worldTime === (entering ? world.时间 : current.worldTime) && live.weather === current.weather, '世界时间或天气已改变');
        if (updates.worldTime !== undefined) live.setTime({ worldTime: updates.worldTime });
        if (updates.weather !== undefined) live.setWeather(updates.weather);
      }
      if (!entering) writeCurrency();
      for (const [key, value] of custom) useVariables.getState().setVariable(key, value);
      writeInventory();
    },
  };
}
