/** 仅依赖类型，标签推断也可调用本模块。状态规则只读取技能效果，不按技能名猜测。 */
import type { CombatEffect, TargetMode, TriggerEvent } from './combatTags';

export type StatusRule = { kind:'status'; effect:CombatEffect; trigger?:TriggerEvent; cooldown?:number };
type Mode = 'active' | 'passive' | 'auto';
type Result = { rules: StatusRule[]; pending?: string };
type Obj = Record<string, unknown>;
const record = (v:unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (v:Obj, keys:string[]) => Object.keys(v).every(key => keys.includes(key));
const integer = (v:unknown, min:number, max:number) => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
const ratio = (v:unknown) => typeof v === 'number' && v > 0 && v <= 1;
const pending = (msg:string):Result => ({rules:[], pending:msg});
const labels = {
  atkDown:'攻击力降低', defDown:'防御力降低', atkUp:'攻击力提升', defUp:'防御力提升', wound:'受到的治疗降低',
  weak:'虚弱', vulnerable:'易伤', poison:'中毒', corrosion:'腐败', bleed:'流血', burn:'燃烧',
  stun:'眩晕', silence:'沉默', taunt:'嘲讽', sunder:'碎甲',
  regen:'再生', strength:'力量', dexterity:'敏捷', thorns:'荆棘',
} as const;
type Tag = keyof typeof labels;
const buffs = new Set<Tag>(['atkUp','defUp','regen','strength','dexterity','thorns']);
const scaled = new Set<Tag>(['atkDown','defDown','atkUp','defUp','wound']);
const triggers:Record<TriggerEvent,string> = {onHit:'命中时',onHurt:'受击时',turnStart:'回合开始时',onKill:'击杀时',onDefend:'防御时'};
const targets:Record<TargetMode,string> = {enemy:'目标',allEnemy:'敌方全体',self:'自身',ally:'单名友方',allAlly:'我方全体',all:'全场'};
const modes = {stack:'叠加',refresh:'刷新',strongest:'保留最强',independent:'独立计时'};
const resists = {none:'不可抵抗', physical:'物理',poison:'毒素',mental:'精神',element:'元素',curse:'诅咒'};
const known = <T extends object>(v:unknown, map:T): v is Extract<keyof T,string> =>
  typeof v === 'string' && Object.prototype.hasOwnProperty.call(map, v);

/** 规则比普通技能标签更严格，禁止把错误的目标、概率或触发条件静默改成有效值。 */
export function normalizeStatusRule(value:unknown, fallback?:unknown):StatusRule | undefined {
  if (!record(value) || value.kind !== 'status' || !only(value,['kind','trigger','cooldown','effect'])) return;
  const { trigger, cooldown, effect:e } = value;
  if (trigger !== undefined && !known(trigger,triggers)) return;
  if (cooldown !== undefined && (trigger || !integer(cooldown,0,9))) return;
  if (!record(e) || !known(e.tag,labels) ||
      !only(e,['tag','target','rate','stacks','maxStacks','stackMode','turns','chance','flat','resistType','removable'])) return;
  const tag = e.tag;
  const buff = buffs.has(tag);
  const target = e.target === undefined ? (fallback ?? (buff ? 'self' : 'enemy')) : e.target;
  if (!known(target,targets) || (buff ? !['self','ally','allAlly'].includes(target) : !['enemy','allEnemy'].includes(target))) return;
  if (trigger && target === 'ally') return;
  if (e.chance !== undefined && !ratio(e.chance)) return;
  if (e.turns !== undefined && !integer(e.turns,1,tag === 'stun' ? 2 : 9)) return;
  if (e.stacks !== undefined && !integer(e.stacks,1,99)) return;
  if (e.maxStacks !== undefined && (!integer(e.maxStacks,1,99) || Number(e.maxStacks) < Number(e.stacks ?? 1))) return;
  if (e.rate !== undefined && (!ratio(e.rate) || (!scaled.has(tag) && tag !== 'bleed'))) return;
  if (scaled.has(tag) && !ratio(e.rate)) return;
  if (e.flat !== undefined && (tag !== 'burn' || !integer(e.flat,1,1_000_000))) return;
  if (e.stackMode !== undefined && !known(e.stackMode,modes)) return;
  if (['weak','vulnerable','stun','silence','taunt'].includes(tag) &&
      ((e.stackMode !== undefined && e.stackMode !== 'refresh') || Number(e.stacks) > 1 || Number(e.maxStacks) > 1)) return;
  if (e.resistType !== undefined && !known(e.resistType,resists)) return;
  if (e.removable !== undefined && typeof e.removable !== 'boolean') return;
  if (tag === 'corrosion' && (e.rate !== undefined || e.turns !== undefined ||
      e.maxStacks !== undefined || e.stackMode !== undefined || Number(e.stacks) > 5 || e.removable === false)) return;
  const effect:CombatEffect = { ...e, tag, target };
  if (!effect.turns && tag !== 'poison' && tag !== 'corrosion') effect.turns = 2;
  const rule:StatusRule = {kind:'status', effect};
  if (trigger) rule.trigger = trigger;
  if (typeof cooldown === 'number') rule.cooldown = cooldown;
  return rule;
}

const pct = (n:number) => Number((n*100).toFixed(3)) + '%';
export function describeStatusRule(r:StatusRule):string {
  const e = r.effect, tag = e.tag as Tag;
  const parts = [
    (r.trigger ? triggers[r.trigger] : '') + (e.chance !== undefined && e.chance < 1 ? '有'+pct(e.chance)+'概率使' : '使')
      + (r.trigger === 'onHurt' && e.target === 'enemy' ? '攻击者' : targets[e.target ?? 'enemy'])
      + labels[tag] + (tag === 'bleed' && e.rate ? '，每层每轮损失施放者攻击力的 '+pct(e.rate) : e.rate ? pct(e.rate) : '') + (e.stacks ? ' '+e.stacks+' 层' : ''),
  ];
  if (tag === 'corrosion') parts.push('每层降低 8% 防御，3 层受治疗减半，5 层引爆并清空，造成最大生命 12% 的真实伤害');
  if (e.turns) parts.push('持续 '+e.turns+' 回合');
  if (tag === 'bleed' && !e.rate) parts.push('每层每轮损失施放者攻击力的 8%');
  if (e.flat) parts.push('每回合 '+e.flat+' 点');
  if (e.maxStacks) parts.push('最多 '+e.maxStacks+' 层');
  if (e.stackMode) parts.push(modes[e.stackMode]);
  if (e.resistType) parts.push(resists[e.resistType] + (e.resistType === 'none' ? '' : '抗性判定'));
  if (e.removable === false) parts.push(buffs.has(tag)?'不可驱散':'不可净化');
  if (r.cooldown) parts.push('冷却 '+r.cooldown+' 回合');
  return parts.join('，');
}

const triggerText:[TriggerEvent,RegExp][] = [
  ['onHurt', /受到(?:敌方|敌人|对手)?(?:攻击|伤害|打击)|被(?:攻击|击中|命中)|受击(?:时|后)|挨打|受伤(?:时|后)/],
  ['onKill', /击杀(?:敌人|敌方|目标)?(?:时|后)|每次击杀/],
  ['turnStart', /(?:每|自身|自己)?回合(?:开始|初)|行动开始/],
  ['onDefend', /(?:成功)?(?:防御|格挡)(?:时|后)|每次防御/],
  ['onHit', /(?:攻击|普攻|技能|每次)?命中(?:敌人|目标|敌方)?(?:时|后)?(?!率)|每次(?:普通)?攻击|(?:普攻|攻击)(?:敌人|目标)?(?:时|后)/],
];
const words:[Tag,RegExp][] = [
  ['weak',/虚弱/], ['vulnerable',/易伤/], ['poison',/中毒|毒素层数/], ['bleed',/流血/],
  ['burn',/燃烧|灼烧|点燃/], ['stun',/眩晕|晕眩/], ['silence',/沉默/], ['taunt',/嘲讽/],
  ['sunder',/碎甲/], ['strength',/力量/], ['dexterity',/敏捷/], ['regen',/再生/], ['thorns',/荆棘/],
];
export function hasDamageField(value:unknown) {
  if (typeof value === 'number') return value > 0;
  if (typeof value !== 'string') return false;
  const text = normalize(value);
  return !!text.match(/\d+(?:\.\d+)?/g)?.some(v => Number(v) > 0) || /^(?:物理|法术|真实|魔法)(?:伤害|攻击)$/.test(text);
}
const directHit = /造成[^,。;]{0,14}(?:伤害|攻击力)|(?:物理|法术|魔法)攻击\d|伤害倍率|额外伤害|同时攻击|攻击造成/;
const amount = String.raw`(\d+(?:\.\d+)?)%`;
const statWord = '(攻击力?|防御力?|护甲|受治疗量?|治疗效果|治疗量|受到的治疗(?:效果|量)?)';
const change = '(降低|下降|削弱|减少|削减|减低|减弱|下调|提升|提高|增强|增加|上升|强化|上调|[+\\-])';
const subject = '(?:(?:敌方|友方|我方)?(?:攻击者|施法者|友军|友方|敌人|对手|目标|自身|自己|全体|队友|同伴|我方|敌方|对方|所有|全部|单体|所有人|队伍|队员|的)){0,4}';
const statFirst = new RegExp(statWord+'(?:被|会)?'+change+'(?:了)?'+amount);
const changeFirst = new RegExp(change+subject+statWord+'(?:的|:)?'+amount);
const rateFirst = new RegExp(change+subject+amount+'(?:的)?'+statWord);
function readStat(text:string) {
  const a = statFirst.exec(text), b = changeFirst.exec(text), c = rateFirst.exec(text);
  if (!a && !b && !c) return;
  const stat = a?.[1] ?? b?.[2] ?? c![3];
  const down = /降|减|削|下调|-/.test(a?.[2] ?? b?.[1] ?? c![1]);
  const tag:Tag | undefined = /治疗/.test(stat) ? (down ? 'wound' : undefined)
    : /攻击/.test(stat) ? (down ? 'atkDown' : 'atkUp') : down ? 'defDown' : 'defUp';
  return {tag, rate:Number(a?.[3] ?? b?.[3] ?? c![2])/100};
}

function normalize(text:string) {
  return text.slice(0,4096).normalize('NFKC').toLowerCase().replace(/\s+/g,'')
    .replace(/[一二两三四五六七八九十](?=(?:个)?(?:层|次|回合|轮|行动))/g,
      d => d === '两' ? '2' : String('零一二三四五六七八九十'.indexOf(d)))
    .replace(/【[^】]{1,32}】(?=:)/g,'').replace(/[−－]/g,'-');
}
// 文案中省略阵营或范围时，也读取角色卡单独保存的目标栏。
export function statusScope(current:TargetMode,field:unknown):TargetMode|undefined{
  if(typeof field!=='string' || !field.trim())return current;
  const group=/全体|全员|群体|所有|全部|allEnemy|allAlly/.test(field);
  const friendly=/我方|友方|友军|队友|自己|自身|self|allAlly|ally/.test(field);
  const enemy=/敌|对手|对方|enemy|allEnemy/.test(field);
  if(current==='enemy'||current==='allEnemy'){
    if(friendly)return;
    return group?'allEnemy':current;
  }
  if(enemy)return;
  if(group)return 'allAlly';
  if(current==='self' && /友方|友军|队友|ally/.test(field))return 'ally';
  return current;
}
function targetOf(text:string, tag:Tag):TargetMode {
  const group = /全体|全员|群体|(?:所有|全部)(?:的)?(?:敌|目标|队|友|我方|对手)|全队|整队/.test(text);
  if (buffs.has(tag)) {
    if (group) return 'allAlly';
    return /友方|友军|队友|队员|同伴|盟友/.test(text) ? 'ally' : 'self';
  }
  return group ? 'allEnemy' : 'enemy';
}

// “腐败”的多段效果是固定规则，不能将其中的 8%、50%、12% 拆为三个新状态。
function fixedCorrosion(text:string):boolean {
  return !/回合|消耗|冷却|段攻击/.test(text) &&
    !/(?:达到|叠至|叠加至|叠到)(?![35]层)\d+层/.test(text) &&
    !/(?:最多|至多|上限)(?:为|叠加|是)?(?!5层)\d+层/.test(text) &&
    (!/防御|护甲/.test(text) || /(?:^|\D)8%/.test(text)) &&
    (!/治疗/.test(text) || /(?:^|\D)50%|减半/.test(text)) &&
    (!/引爆|真实伤害/.test(text) || /(?:^|\D)12%/.test(text)) &&
    !/(?:^|\D)(?!(?:8|50|12)%)(?:\d+(?:\.\d+)?)%/.test(text);
}

/**
 * 同时有直接伤害和状态的普通攻击仍由原标签系统结算。
 * 只有标签推断调用 includeDamage，提取附加状态，避免把攻击替换为纯减益。
 */
export function parseStatusText(input:unknown, mode:Mode = 'auto', options:{includeDamage?:boolean}={}):Result {
  const empty:Result = {rules:[]};
  const source:Obj = typeof input === 'string' ? {effect:input} : record(input) ? input : {};
  const numeric = record(source.numeric) ? source.numeric : {};
  const specs = [numeric.combat,source.combat,source].filter(record);
  if (specs.some(s => [s.rules,s.effects,s.triggers].some(v => Array.isArray(v) && v.length))) return empty;
  const origin = [source.effect,source.desc].find(v => typeof v === 'string' && v.trim());
  if (typeof origin !== 'string') return empty;
  let text = normalize(origin);
  const corrosion = /腐败/.test(text) && /层|施加|叠加|引爆|附加/.test(text);
  const hitText = text.replace(/每(?:轮|回合)(?:受到|造成|损失)[^,。;]{1,18}?伤害/g,'');
  const mixed = !corrosion && (directHit.test(hitText) || hasDamageField(source.damage));
  if (mixed) {
    if (!options.includeDamage) return empty;
    text = text.replace(/(?:造成|打出)[^,。;]{0,18}?伤害/g,'');
  }
  if (!text || /净化|驱散(?!不了)|清除|免疫|解除|无视|对(?:已|处于)?(?:中毒|燃烧|流血|虚弱|眩晕|沉默)(?:状态)?(?:的)?目标|抗性(?:提升|增加|\+)|无法施加/.test(text.replace(/不可(?:被)?(?:驱散|净化)/g,''))) return empty;
  const kind = [source.type,source.skillType,numeric.kind].filter(v=>typeof v==='string').join(' ');
  if (mode === 'auto') mode = /被动|passive|talent|trait|天赋/i.test(kind) ? 'passive' : /主动|active/i.test(kind) ? 'active' : mode;
  // “受到攻击时”里的“攻击时”不能再触发 onHit。
  const events = triggerText.filter(([event,rx])=>rx.test(event === 'onHit'
    ? text.replace(/(?:受到|被)(?:敌方|敌人|对手)?(?:攻击|命中|击中)/g,'') : text));
  const trigger = events[0]?.[0];
  const cooldown = text.match(/(?:冷却|cd)[:为]?(\d+)(?:回合|轮)/);
  if (cooldown) text = text.replace(cooldown[0],'');
  const duration = text.match(/(\d+)(?:个)?(?:回合|轮|次行动)/);
  const scene = /目标|敌人|敌方|对手|攻击者|队友|友方|所有|全体|自身|自己|施加|附加|令|使|持续|获得|每层/.test(text);
  // 常驻“攻击 +10%”和“力量 +2”留在人物面板，不能凭属性词条创建主动技能。
  if (!trigger && !duration && !scene && !corrosion && (mode === 'passive' || /[+-]\d/.test(text))) return empty;
  const chance = text.match(/(\d+(?:\.\d+)?)%(?:的)?(?:概率|几率|机率|机会)|(?:概率|几率|机率|机会)(?:是|为|:)?(\d+(?:\.\d+)?)%/);
  if (chance) text = text.replace(chance[0],'');
  const max = text.match(/(?:最多|至多|上限)(?:可|为|是|叠加|叠至|叠加至){0,3}(\d+)层/);
  const base = (max ? text.replace(max[0],'') : text);
  const layers = base.match(/(\d+)层/);
  const stat = corrosion ? undefined : readStat(text);
  const names = corrosion ? [] : words.filter(([tag,rx])=>rx.test(text) &&
    (!['strength','dexterity','thorns','regen'].includes(tag) || !!layers || !!duration || /获得|施加|赋予|附加/.test(text)));
  const tag = corrosion ? 'corrosion' : stat?.tag ?? names[0]?.[0];
  if (!tag) {
    if (/施加重伤|重伤状态|减疗|减少治疗/.test(text)) return pending('请写明受到的治疗降低百分比');
    if (/(?:攻击力?|防御力?|治疗效果)(?:降低|提高|提升|下降|削弱|减少)|(?:降低|提高|提升|削弱)[^,。;]{0,8}(?:攻击力|防御力)/.test(text))
      return pending('请写明攻击力、防御力或治疗量的变化比例');
    return empty;
  }
  if (!stat && !corrosion && !scene && !trigger && !duration && !layers && !chance) return empty;
  if (tag === 'corrosion' && !fixedCorrosion(text)) return pending('腐败使用固定的减防、重伤与五层引爆规则');
  if (events.length > 1 || /概率|几率|机率|机会|随机|低于|高于|首次|仅限|仅能|每秒|每场|若|尚未|待适配|未解锁|无法触发|不能触发|不会触发|免受|无效|仅当|始终|永久/.test(text))
    return pending('请核对触发事件、条件与概率');
  if (mode === 'passive' && !trigger) return pending('被动状态需要命中、受击、防御、击杀或回合开始事件');
  if (mode === 'active' && trigger && !mixed) return pending('事件触发的状态应作为被动能力');
  if (names.length > 1 || (!!stat && names.length) || /禁疗|复活|免死|不死|锁血|时间回溯|时停|禁止治疗/.test(text))
    return pending('请将复合状态分开配置');
  if (!corrosion && (text.match(/%/g)?.length ?? 0) > (stat || tag === 'bleed' ? 1 : 0))
    return pending('比例未对应到明确的状态，请拆分效果');
  const buff = buffs.has(tag);
  if ((!buff && /使自身|令自身|使自己|友方|队友|我方全体/.test(text)) ||
      (buff && /使敌人|令敌人|使敌方|敌方全体/.test(text))) return pending('状态与指定的阵营冲突');
  const target = statusScope(targetOf(text,tag),specs.find(spec=>spec.target)?.target);
  if(!target)return pending('规则与作用对象冲突');
  const effect:CombatEffect = { tag, target };
  if (stat) effect.rate = stat.rate;
  if (tag === 'burn') {
    const loss = text.match(/每(?:轮|回合)(?:受到|造成|损失)?(\d+)点?(?:伤害|生命|hp)/);
    if (loss) effect.flat = Number(loss[1]);
  }
  if (tag === 'bleed' && /%/.test(text)) {
    const scalar = text.match(/(?:攻击力?|物攻)(?:的)?(\d+(?:\.\d+)?)%|(\d+(?:\.\d+)?)%(?:的)?(?:攻击力?|物攻)/);
    if (!scalar) return pending('流血伤害应按施放者攻击力折算');
    effect.rate = Number(scalar[1] ?? scalar[2])/100;
  }
  if (chance) effect.chance = Number(chance[1] ?? chance[2])/100;
  if (duration) effect.turns = Number(duration[1]);
  if (layers) effect.stacks = Number(layers[1]);
  if (corrosion) effect.stacks ??= 1;
  if (!corrosion && max) effect.maxStacks = Number(max[1]);
  if (!corrosion) {
    if (/不(?:可|能)?叠加|刷新/.test(text)) effect.stackMode = 'refresh';
    else if (/独立计时/.test(text)) effect.stackMode = 'independent';
    else if (/取最强|保留最强/.test(text)) effect.stackMode = 'strongest';
    else if (/叠加|叠至|每层|最多/.test(text)) effect.stackMode = 'stack';
  }
  if (/不可(?:被)?(?:驱散|净化)/.test(text)) effect.removable = false;
  if (/不可(?:被)?抵抗/.test(text)) effect.resistType = 'none';
  else for (const school of Object.keys(resists) as (keyof typeof resists)[]) {
    if (text.includes(resists[school]+'抗性')) effect.resistType = school;
  }
  const parsed = normalizeStatusRule({kind:'status', effect,
    ...(trigger && !mixed ? {trigger} : {}),
    ...(cooldown ? {cooldown:Number(cooldown[1])} : {})});
  return parsed ? {rules:[parsed]} : pending('状态的比例、概率、层数、时长、冷却或目标不受支持');
}
