/** 独立战斗只执行白名单内的数值规则。旧档自由文案仅识别明确的效果，名称和种族不参与推断。 */
import { statusScope, describeStatusRule, hasDamageField, normalizeStatusRule, parseStatusText, type StatusRule } from './statusRuleParser';
export { parseStatusText };
export type Rule =
  | StatusRule
  | { kind: 'exchange'; hpRate?: number; epRate?: number; hpFlat?: number; epFlat?: number; cooldown?: number }
  | { kind: 'deathWard'; uses: number; turns: number }
  | { kind: 'revive'; uses: number; hpRate: number }
  | { kind: 'convert'; rate: number }
  | { kind: 'manaShield'; rate: number }
  | { kind: 'lock' | 'undying'; turns: number; cooldown?: number }
  | { kind: 'antiRevive' | 'ignoreWard' | 'healBlock'; turns: number; cooldown?: number; target?: 'enemy' | 'allEnemy' }
  | { kind: 'suppressRevive' | 'bypassWard' };

type Mode = 'active' | 'passive' | 'auto';
type Parsed = { rules: Rule[]; pending?: string };
type Obj = Record<string, unknown>;
const record = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (v: Obj, k: string) => Object.prototype.hasOwnProperty.call(v, k);
const pending = (reason: string): Parsed => ({ rules: [], pending: reason });
const rate = (v: unknown): v is number => typeof v === 'number' && v > 0 && v <= 1;
const integer = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const only = (obj: Obj, keys: string[]) => Object.keys(obj).every(k => keys.includes(k));
const amount = (r: Obj, key: 'hp' | 'ep') => {
  const pct = key + 'Rate', flat = key + 'Flat';
  if (own(r, pct) === own(r, flat)) return false;
  return own(r, pct) ? rate(r[pct]) : integer(r[flat], 1, 1_000_000);
};

export function isActiveRule(rule: Rule): boolean {
  if (rule.kind === 'status') return !rule.trigger;
  return ['exchange', 'lock', 'undying', 'antiRevive', 'ignoreWard', 'healBlock'].includes(rule.kind);
}

function normalizeRule(value: unknown, fallback?: unknown): Rule | undefined {
  if (!record(value) || !own(value, 'kind')) return;
  const { kind, cooldown } = value;
  const uses = own(value, 'uses') ? value.uses : 1;
  if (own(value, 'cooldown') && !integer(cooldown, 0, 9)) return;
  const cd = typeof cooldown === 'number' ? { cooldown } : {};
  switch (kind) {
    case 'status': return normalizeStatusRule(value, fallback);
    case 'exchange': {
      if (!only(value, ['kind','hpRate','hpFlat','epRate','epFlat','cooldown']) || !amount(value, 'hp') || !amount(value, 'ep')) return;
      return { kind, ...cd,
        ...(rate(value.hpRate) ? { hpRate: value.hpRate } : { hpFlat: value.hpFlat as number }),
        ...(rate(value.epRate) ? { epRate: value.epRate } : { epFlat: value.epFlat as number }),
      };
    }
    case 'deathWard': {
      const turns = own(value, 'turns') ? value.turns : 0;
      if (only(value, ['kind','uses','turns']) && integer(uses, 1, 3) && integer(turns, 0, 9)) return { kind, uses, turns };
      break;
    }
    case 'revive':
      if (only(value, ['kind','uses','hpRate']) && integer(uses, 1, 3) && rate(value.hpRate)) return { kind, uses, hpRate: value.hpRate };
      break;
    case 'convert': case 'manaShield':
      if (only(value, ['kind','rate']) && rate(value.rate)) return { kind, rate: value.rate };
      break;
    case 'suppressRevive': case 'bypassWard':
      if (only(value, ['kind'])) return { kind };
      break;
    case 'antiRevive': case 'ignoreWard': case 'healBlock': {
      if (!only(value, ['kind','turns','cooldown','target']) || !integer(value.turns,1,9)) return;
      const target = own(value,'target') ? value.target : fallback === 'allEnemy' ? fallback : undefined;
      if (target !== undefined && target !== 'enemy' && target !== 'allEnemy') return;
      return {kind, turns:value.turns, ...cd, ...(target ? {target} : {})};
    }
    case 'lock': case 'undying':
      if (only(value, ['kind','turns','cooldown']) && integer(value.turns, 1, 9)) return { kind, turns: value.turns, ...cd };
      break;
  }
}

const pct = (n: number) => Number((n * 100).toFixed(3)) + '%';
const timed = {
  lock: '锁血，伤害不会扣除生命，主动支付生命仍生效',
  undying: '不死，受致命伤时至少保留 1 点生命',
  antiRevive: '禁止目标复活',
  ignoreWard: '突破目标的不死与免死保护',
  healBlock: '禁止目标接受治疗',
};
export function describeRule(r: Rule): string {
  const cd = 'cooldown' in r && r.cooldown ? '，冷却 ' + r.cooldown + ' 回合' : '';
  switch (r.kind) {
    case 'status': return describeStatusRule(r);
    case 'exchange':
      return '消耗' + (r.hpRate ? '最大生命的 ' + pct(r.hpRate) : ' ' + r.hpFlat + ' 点生命')
        + '，恢复' + (r.epRate ? '最大法力的 ' + pct(r.epRate) : ' ' + r.epFlat + ' 点法力') + '，至少保留 1 点生命' + cd;
    case 'deathWard':
      return '致命伤保留 1 点生命' + (r.turns ? '，随后不死 ' + r.turns + ' 回合' : '') + '，每场 ' + r.uses + ' 次';
    case 'revive': return '死亡后立即复活，恢复最大生命的 ' + pct(r.hpRate) + '，每场 ' + r.uses + ' 次';
    case 'convert': return '将实际损失生命的 ' + pct(r.rate) + ' 转化为法力';
    case 'manaShield': return '消耗等量法力，抵消 ' + pct(r.rate) + ' 所受伤害';
    case 'suppressRevive': return '被你击杀的目标无法复活';
    case 'bypassWard': return '攻击突破目标的不死与免死保护';
    default: return ('target' in r && r.target === 'allEnemy' ? timed[r.kind].replace('目标','敌方全体') : timed[r.kind]) + '，持续 ' + r.turns + ' 回合' + cd;
  }
}

function validate(values: unknown, mode: Mode, fallback?:unknown): Parsed {
  if (!Array.isArray(values) || !values.length || values.length > 6) return pending('特殊规则应为 1 至 6 项的数组');
  const rules: Rule[] = [];
  for (const value of values) {
    const rule = normalizeRule(value, fallback);
    if (!rule) return pending('规则未知、参数越界或缺少必要数值');
    if (rules.some(r => r.kind === rule.kind && (rule.kind !== 'status' || (r.kind === 'status' && r.effect.tag === rule.effect.tag && r.trigger === rule.trigger)))) return pending('同一规则重复声明');
    rules.push(rule);
  }
  const active = rules.some(isActiveRule);
  if (active && rules.length !== 1) return pending('主动规则仅支持单独使用');
  if ((active && mode === 'passive') || (!active && mode === 'active')) return pending('规则与主动或被动类型不符');
  return { rules };
}

function readCooldown(value: unknown): number | undefined {
  if (value == null || value === '' || value === '无') return;
  if (typeof value === 'number') return value;
  const m = typeof value === 'string' && value.trim().match(/^(\d+)\s*(?:回合|轮)?$/);
  return m ? Number(m[1]) : NaN;
}

// 兼容旧的生命代价 + 恢复法力对象。不能忽略额外条件、错误基准或夹带的其他效果。
function readPayment(spec: Obj, source: Obj, mode: Mode): Parsed | undefined {
  const cost = spec.cost;
  if (!record(cost) || typeof cost.resource !== 'string' || !/^hp$/i.test(cost.resource)) return;
  const effects = spec.effects;
  const restore = Array.isArray(effects) && effects.length === 1 ? effects[0] : null;
  if (!only(cost, ['resource','basis','ratio','amount','minimumRemaining']) ||
      (own(cost,'minimumRemaining') && cost.minimumRemaining !== 1) ||
      !record(restore) || !only(restore, ['action','resource','basis','ratio','amount','target']) ||
      restore.action !== 'restore' || restore.resource !== 'ep' || (restore.target && restore.target !== 'self') ||
      (spec.target && !['self','自身','自己'].includes(spec.target as string))) return pending('仅支持支付自身生命并恢复自身法力');
  const value: Obj = { kind: 'exchange' };
  for (const [key, field, basis] of [['hp', cost, 'maxHp'], ['ep', restore, 'maxEp']] as const) {
    if (own(field, 'amount')) value[key + 'Flat'] = field.amount;
    if (own(field, 'ratio')) value[key + 'Rate'] = field.ratio;
    if (field.basis !== (own(field,'ratio') ? basis : undefined)) return pending('生命或法力的换算基准不明确');
  }
  const cd = readCooldown(spec.cooldown ?? source.cooldown);
  if (cd !== undefined) value.cooldown = cd;
  return validate([value], mode);
}

const hp = '(?:生命值?|血量|气血|hp|血)';
const ep = '(?:法力值?|魔法值?|魔力值?|蓝量|能量值?|ep|mp|蓝)';
const number = '(\\d+(?:\\.\\d+)?)';
const isDamage = /造成[^,。;]{0,14}(?:伤害|攻击力)|物理攻击\d|法术攻击\d/;
function resourceAmount(text: string, verb: string, resource: string): { flat?: number; rate?: number } | undefined {
  const prefix = '(?:' + verb + ')(?:自身|自己|自身的|自己的)?';
  const unit = '(?:最大|上限)?' + resource + '(?:上限)?';
  const first = new RegExp(prefix + number + '(%|点)?' + unit).exec(text);
  const last = new RegExp(prefix + unit + '(?:的|为|[:+])?' + number + '(%|点)?').exec(text);
  const match = first ?? last;
  if (!match) return;
  return match[2] === '%' ? { rate: Number(match[1]) / 100 } : { flat: Number(match[1]) };
}

function normalizeText(s: string) {
  return s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
    .replace(/[一二两三四五六七八九十](?=(?:个)?(?:次|点|回合|轮|次行动))/g, d => d === '两' ? '2' : String('零一二三四五六七八九十'.indexOf(d)))
    .replace(/【[^】]{1,32}】(?=[:：])/g, '')
    .replace(/不死(?:族|系|类|鸟|生物|生灵|怪物|种|者|军团|生物体|之身一族)/g, '');
}
function parseText(text: string, mode: Mode, cooldown: unknown, allowStatus = true): Parsed {
  const cd = readCooldown(cooldown);
  const cooldownPart: {cooldown?: number} = cd === undefined ? {} : { cooldown: cd };
  const inlineCD = text.match(/(?:冷却|cd)[:为]?(\d+)(?:回合|轮)/);
  if (inlineCD) {
    text = text.replace(inlineCD[0], '');
    if (cd === undefined) cooldownPart.cooldown = Number(inlineCD[1]);
  }
  const duration = text.match(/(\d+)(?:个)?(?:回合|轮|次自身行动|次行动)/);
  const turns = duration ? Number(duration[1]) : undefined;
  const count = text.match(/(?:每(?:场|战|局)(?:战斗)?|限|可触发|触发|仅能|复活|免死)(?:内|中|至多|最多|仅|触发|生效|限定|可|限|有){0,4}(\d+)次/);
  const uses = count ? Number(count[1]) : 1;
  const rules: Obj[] = [];
  const unsupported = () => pending('需要明确特殊效果的触发条件、数值和持续时间');
  const forbid = /禁止(?:全体|所有|全部)?(?:目标|敌人|对方|敌方)?(?:全体)?复活|(?:无法|不可|不能|不得)复活|禁复活|封锁复活|阻止(?:目标|敌人|对方|敌方)?复活|压制复活/;
  const bypass = /(?:穿透|无视|绕过|突破|破除|破除目标|击穿|忽略)(?:全体|所有|全部)?(?:目标|敌人|敌方|对方|其)?(?:全体)?(?:的)?(?:不死|免死|保命|致死保护)|破免死/;
  const ward = /(?:致命(?:伤害|伤|攻击|一击|时)|濒死|将要死亡|受到致死伤害|受到致死攻击|免死)/;
  const keepOne = /(?:保留|剩余|剩下|降至|维持在|锁定在|锁至|保有|保住)(?:至少|最后)?1点?(?:生命值?|hp|血量|血)/;
  const exchangeHint = /(?:扣血|献血|耗血|血量|生命值?|hp)(?:换|转|回|兑|恢复|补充|回复|转换|转化|兑换)(?:成|为)?(?:法力|能量|蓝|魔力|ep|mp)|以血换蓝|生命献祭|血蓝转换/;
  const convertHint = /(?:实损|实际损失|受到|所受|承受|损失)[^。;]{0,25}(?:转化|转为|转换|化为|等量恢复|等额回复)[^。;]{0,10}(?:法力|能量|蓝|魔力|ep|mp)/;
  const shieldHint = /(?:法力|魔力|蓝量|能量|ep|mp)(?:值)?(?:抵伤|代偿)|(?:法力|蓝量|魔力|ep|mp)[^。;]{0,12}(?:承担|代替|抵消|抵挡|抵扣|吸收|代承|分担)[^。;]{0,10}(?:伤害|受伤)|(?:伤害|受伤)[^。;]{0,12}(?:由|用|以|消耗|扣除)(?:等量)?(?:法力|魔力|蓝量|ep|mp)/;
  const pay = resourceAmount(text, '支付|消耗|扣除|扣减|扣掉|献祭|牺牲|花费|损耗|燃烧|扣|耗费|以', hp);
  const gain = resourceAmount(text, '恢复|回复|获得|回满|回|换取|换回|补充|转化为|转换为', ep);
  const paidLife = !!pay || /(?:消耗|扣除|牺牲|献祭|扣掉|支付)[^,。;]{0,10}(?:生命|血量|hp)/.test(text);
  const payment = paidLife && (!!gain || /回蓝|恢复法力|回复法力|恢复蓝量|获得法力/.test(text));
  const healBlock = /禁疗|禁止(?:全体|所有|全部)?(?:目标|敌人|对方|敌方)?(?:全体)?(?:接受|受到|获得)?(?:治疗|回血|生命恢复)|无法(?:被|接受|受到|获得)?(?:治疗|回血|恢复生命)|阻止治疗|封禁治疗/;
  if (/待适配|尚未适配/.test(text)) return unsupported();
  const unknown = /时停|时间(?:停止|回溯|倒流)|逆转因果|生命互换|交换生命|替死|即死判定|伤害转移|复制(?:敌人|目标|对方)技能/;
  if (unknown.test(text)) return unsupported();
  const shieldName = /^(?:法力|魔力|蓝量|能量|ep|mp)(?:护盾|盾|屏障)$/.test(text);
  const special = shieldName || payment || exchangeHint.test(text) || convertHint.test(text) || shieldHint.test(text) ||
    forbid.test(text) || bypass.test(text) || healBlock.test(text) ||
    /死亡免疫|免疫死亡|免死|不死|锁血|复活|死而复生|重生后|抵挡致命|免疫致死|免疫致命|免疫一切伤害|无敌状态|免疫所有伤害/.test(text) ||
    (ward.test(text) && keepOne.test(text));
  if (!special) {
    if (!allowStatus) return {rules:[]};
    const parsed = parseStatusText(text, mode);
    if (parsed.rules.length && cooldownPart.cooldown !== undefined && !parsed.rules[0].trigger)
      return validate([{...parsed.rules[0], ...cooldownPart}], mode);
    return parsed;
  }
  const scope = /全体|群体|全员|(?:所有|全部)(?:敌人|目标|敌方|对手)/.test(text) ? {target:'allEnemy'} : {};
  if (/%/.test(text) && (forbid.test(text) || healBlock.test(text) || bypass.test(text))) return unsupported();
  if (isDamage.test(text) || /[+-]\d|概率|几率|随机|每秒|无限次|低于|高于|少于|多于|前提|条件为|以外|仅限|同时造成|附带伤害|每回合触发|每轮触发|若仅|未获得|尚未解锁|不可触发|不具备|不会触发|无法触发|没有免死|不再复活|失去不死|无法获得/.test(text)) return unsupported();
  if (/(?:攻击|造成)[^。;]{0,6}伤害后/.test(text) && !/受到|实际损失/.test(text)) return unsupported();
  if (payment || (exchangeHint.test(text) && !convertHint.test(text))) {
    if (!pay || !gain || /当前|已损失|剩余(?:生命|法力)|目标|敌人|敌方|队友|友方/.test(text)) return unsupported();
    rules.push({ kind:'exchange',
      ...(pay.rate != null ? {hpRate:pay.rate} : {hpFlat:pay.flat}),
      ...(gain.rate != null ? {epRate:gain.rate} : {epFlat:gain.flat}), ...cooldownPart });
  } else if (convertHint.test(text)) {
    if (!/(?:实际损失|实损|实际扣除|实际受到|实际承受|受到的?伤害|所受伤害|损失的?生命|掉血)/.test(text) ||
        !/转化|转为|转换|化为|等额回复|等量恢复/.test(text)) return unsupported();
    const ratio = text.match(/(\d+(?:\.\d+)?)%/);
    if (!ratio || /最大法力|最大蓝量|法力上限/.test(text)) return unsupported();
    rules.push({ kind:'convert', rate:Number(ratio[1]) / 100 });
  } else if (shieldHint.test(text)) {
    const ratio = text.match(/(\d+(?:\.\d+)?)%/);
    if (!ratio || !/抵消|抵挡|抵扣|吸收|承担|代替|代承|分担|等量法力/.test(text) ||
        /最大法力|法力上限|获得护盾|生成护盾|附加护盾|点法力抵/.test(text)) return unsupported();
    rules.push({ kind:'manaShield', rate:Number(ratio[1]) / 100 });
  }
  if (forbid.test(text)) {
    if (!/目标|敌人|敌方|对方|击杀|杀死|禁复活|禁止复活|压制复活/.test(text)) return unsupported();
    if (turns) rules.push({ kind:'antiRevive', turns, ...scope, ...cooldownPart });
    else if (/击杀|杀死|击倒|被动|常驻/.test(text)) rules.push({ kind:'suppressRevive' });
    else return unsupported();
  } else if (/复活|死而复生|重生后/.test(text)) {
    if (/队友|友方|同伴|复活目标|复活他人|目标复活|回合后|轮后|延迟|复活敌人/.test(text)) return unsupported();
    const restored = resourceAmount(text, '恢复|回复|回到|复活时拥有|复活后拥有|复活后保留|以', hp);
    if (!restored?.rate || /当前|已损失/.test(text)) return unsupported();
    rules.push({ kind:'revive', hpRate:restored.rate, uses });
  }
  if (bypass.test(text)) {
    if (turns) rules.push({ kind:'ignoreWard', turns, ...scope, ...cooldownPart });
    else if (/攻击|击杀|被动|伤害|常驻/.test(text)) rules.push({ kind:'bypassWard' });
    else return unsupported();
  } else if (!/^不死[,，]/.test(text) && ward.test(text) && (keepOne.test(text) || /免死(?:1次|[23]次)|抵挡(?:1次)?致命伤害/.test(text))) {
    if (/不死/.test(text) && turns === undefined) return unsupported();
    rules.push({ kind:'deathWard', turns:turns ?? 0, uses });
  } else if (/锁血|不死/.test(text)) {
    if (!turns || /目标|队友|友方|敌人|对方|免疫不死|克制不死/.test(text) || (/锁血/.test(text) && /不死/.test(text))) return unsupported();
    rules.push({ kind:/锁血/.test(text) ? 'lock' : 'undying', turns, ...cooldownPart });
  }
  if (healBlock.test(text)) {
    if (!turns || /自身|自己/.test(text)) return unsupported();
    rules.push({ kind:'healBlock', turns, ...scope, ...cooldownPart });
  }
  if (!rules.length) return unsupported();
  if (/永久|每回合|每轮/.test(text) && rules.some(r => r.kind !== 'bypassWard' && r.kind !== 'suppressRevive')) return unsupported();
  if ((text.match(/(?:\d+(?:\.\d+)?%)/g)?.length ?? 0) > (payment ? 2 : 1)) return unsupported();
  return validate(rules, mode);
}

export function parseSpecial(input: unknown, mode: Mode = 'auto'): Parsed {
  const source = typeof input === 'string' ? {effect: input} : input;
  if (!record(source)) return { rules: [] };
  const kind = record(source.numeric) ? source.numeric.kind : undefined;
  const type = [source.skillType, source.type, kind].filter(v => typeof v === 'string').join(' ').toLowerCase();
  const declared = /被动|passive|天赋|trait|talent/.test(type) ? 'passive' : /主动|active/.test(type) ? 'active' : undefined;
  // 被动装备扫描不得把主动效果算成天赋，主动技能菜单也不得把被动规则当作普攻。
  if (declared === 'active' && mode === 'passive') return { rules: [] };
  if (mode === 'active' && declared === 'passive') {
    const parsed = parseSpecial(source, 'passive');
    return parsed.rules.length ? pending('被动能力不能作为主动技能施放') : parsed;
  }
  const expected = mode === 'auto' ? declared ?? mode : mode;
  const numeric = record(source.numeric) ? source.numeric.combat : undefined;
  const containers = [numeric, source.combat, source].filter(record);
  const withRules = containers.filter(c => own(c,'rules') && !(Array.isArray(c.rules) && c.rules.length === 0));
  if (containers.some(c => c.pending)) return pending('已有待适配标记，请先核对配置');
  const mixed = containers.some(c => (c.effects != null && (!Array.isArray(c.effects) || c.effects.length > 0)));
  if (withRules.length) {
    if (mixed || containers.some(c => record(c.cost))) return pending('特殊规则不能与其他效果或资源代价混用');
    const result = validate(withRules[0].rules, expected, withRules[0].target);
    if (result.pending) return result;
    for (const other of withRules.slice(1)) {
      const next = validate(other.rules, expected, other.target);
      if (next.pending || JSON.stringify(next.rules) !== JSON.stringify(result.rules)) return pending('存在冲突的特殊规则');
    }
    const rule = result.rules[0];
    const enemy = ['antiRevive','ignoreWard','healBlock'].includes(rule.kind);
    const actualTarget = rule.kind === 'status' ? rule.effect.target : ('target' in rule && rule.target) || (enemy ? 'enemy' : 'self');
    if (isActiveRule(rule) && withRules.some(c => c.target && c.target !== actualTarget)) return pending('规则与作用对象冲突');
    if (rule.kind === 'exchange' && containers.some(c => typeof c.cost === 'number' && c.cost > 0)) return pending('生命换法力不能同时扣除法力');
    return result;
  }
  for (const c of containers) {
    const converted = readPayment(c, source, expected);
    if (converted) {
      if (containers.some(other => other !== c && Array.isArray(other.effects) && other.effects.length)) return pending('生命换法力存在额外战斗效果');
      return converted;
    }
  }
  // 不读名称、称号、种族和背景。装备主动效果不能在被动扫描时常驻。
  const affix = typeof source.affix === 'string' && typeof source.effect === 'string' && source.effect.includes(source.affix) ? '' : source.affix;
  const cost = typeof source.cost === 'string' && /生命|血量|hp/i.test(source.cost) ? '消耗' + source.cost : '';
  // 攻防、属性和普通词条中的百分比不能充当实损回蓝或复活的比例。
  const parts = [source.effect, cost, source.damage,
    ...(expected === 'passive' ? [] : [source.activeEffect])];
  const fields = parts.filter((x): x is string => typeof x === 'string' && x.length > 0);
  const main = normalizeText([...new Set(fields)].map(v => v.slice(0, 2048)).join('。').slice(0, 4096));
  const cooldown = containers.find(c => c.cooldown != null)?.cooldown;
  const explicit = mixed || hasDamageField(source.damage) || containers.some(c => (Array.isArray(c.triggers) && c.triggers.length) || record(c.passive));
  let result = parseText(main, expected, cooldown, !explicit);
  if (typeof affix === 'string' && affix && !result.pending) {
    const extras: Rule[] = [];
    for (const line of affix.slice(0, 2048).split(/[；;\n]/)) {
      const next = parseText(normalizeText(line), expected, cooldown, !explicit);
      if (next.pending) return next;
      extras.push(...next.rules);
    }
    if (extras.length) result = validate([...result.rules, ...extras], expected);
  }
  if (!result.rules.length && !result.pending && typeof source.desc === 'string') {
    const desc = normalizeText(source.desc.slice(0, 2048));
    if (!mixed && !isDamage.test(main)) result = parseText(desc, expected, cooldown, !explicit);
  }
  if (result.rules.length && mixed) return pending('特殊规则与普通战斗效果需分别配置');
  const active=result.rules[0];
  if(active && isActiveRule(active)){
    const field=containers.find(c=>c.target)?.target;
    if(active.kind==='status'){
      const target=statusScope(active.effect.target??'enemy',field);
      if(!target)return pending('规则与作用对象冲突');
      active.effect.target=target;
    }else if(active.kind==='healBlock'||active.kind==='ignoreWard'||active.kind==='antiRevive'){
      const target=statusScope(active.target??'enemy',field);
      if(!target)return pending('规则与作用对象冲突');
      if(target==='allEnemy')active.target=target;
    }
  }
  return result;
}
