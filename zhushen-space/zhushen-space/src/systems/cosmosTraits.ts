import type { CosmosEntity } from '../store/cosmosStore';
import type { CosmosEvent } from './cosmosEvents';
import { promptSig } from './promptSignature';

export const TRAIT_MAX = 3;
export interface CosmosTrait {
  name: string;
  progress: number;
  awakened: boolean;
  lastTurn: number;
  delta: number;
  reason: string;
  /** 只记已结算事实的短签名。旧事从大事记的 30 条窗口滚出后仍不会重复计分。 */
  seen: string[];
}

interface Rule {
  name: string;
  condition: string;
  effect: string;
  recovery: string;
  gain: RegExp;
  loss: RegExp;
  bonus?: RegExp;
  penalty?: RegExp;
}

/** 仅匹配棋盘里有明确设定的种族。不同种族争夺同一地盘，关心的结果也不同。 */
const rules = new Map<string, Rule>([
  ['星族', {
    name: '星路掌控', condition: '夺取或守住星路、资源点可积累，失守则受挫。星门得失影响加倍。',
    effect: '可沿已控制的星路调兵，争夺相邻资源点。', recovery: '优先保住现有据点，避免远征。',
    gain: /(?:攻占|占领|夺取|夺下|夺回|控制|守住|收复|拿下|开辟|打通|重启).{0,12}(?:星门|星路|星港|星矿|星区|航道|航路|资源点|矿区|矿脉)|(?:接通|修复|修通).{0,10}(?:星门|星路|航道|航路)/,
    loss: /(?:失去|失守|丢失|丧失|撤出|失陷|被夺走).{0,12}(?:星门|星路|星港|星矿|星区|航道|资源点|矿区|矿脉)|(?:星门|星路|星港|星矿|星区|航道|资源点|矿区|矿脉).{0,6}(?:失守|沦陷|被夺|被占|被封锁|中断|陷落)/,
    bonus: /星门/, penalty: /星门/,
  }],
  ['魂族', {
    name: '魂力凝聚', condition: '吸收魂力或完成聚魂仪式可积累，魂力流失则受挫。灵魂反噬损失加倍。',
    effect: '可耗用积存的魂力抵御精神侵蚀，需承担反噬风险。', recovery: '优先修复受损灵魂，暂缓大型仪式。',
    gain: /(?:吸收|回收|凝聚|聚拢|收集|汲取|炼化|恢复|补充).{0,10}(?:魂力|魂能|魂质|灵魂|魂魄|魂晶)|(?:完成|举行了).{0,6}(?:聚魂|魂祭|灵魂仪式)|(?:魂力|魂能).{0,4}(?:增长|增强|充盈|恢复)/,
    loss: /(?:灵魂|魂池|魂力|魂能|魂魄|魂术|聚魂).{0,8}(?:反噬|枯竭|耗尽|流失|崩溃|受损|破碎|失败|遭污染)|(?:损失|耗尽|流失|失去).{0,9}(?:魂力|魂能|魂质|魂晶)/,
    penalty: /反噬/,
  }],
  ['恶魔族', {
    name: '血战之势', condition: '正面取胜可积累，连续获胜时多积一格。战败会打断连胜，溃败则清空。',
    effect: '可乘胜追击敌军，战线过长时易遭反攻。', recovery: '优先收拢残部，重新集结。',
    gain: /击溃|击败|攻克|攻陷|歼灭|战胜|大获全胜|赢下|打赢|击退|突围成功|战斗胜利|取得.{0,6}胜利/,
    loss: /溃败|战败|败北|败退|惨败|伤亡惨重|死伤惨重|损兵折将|被.{0,12}(?:击退|击败|击溃|歼灭|重创)/,
    penalty: /溃败/,
  }],
  ['魔鬼族', {
    name: '契约信誉', condition: '缔约积一格，履约积两格。契约作废则受挫，违约损失加倍。',
    effect: '可凭履约记录换取担保或赊账，受现有契约条款约束。', recovery: '优先清偿欠账，争取对方恢复信用。',
    gain: /(?:签下|签署|签订|达成|缔结|订立|履行|兑现|完成).{0,10}(?:契约|条约|盟约|协定|协议|承诺|诺言)|如约交付|履约成功/,
    loss: /违约|毁约|背约|撕毁.{0,8}(?:契约|盟约|协定)|(?:契约|条约|盟约|协定|协议).{0,6}(?:作废|破裂|失效|被撕毁)/,
    bonus: /履行|兑现|如约交付|履约成功/, penalty: /违约|毁约|背约|撕毁/,
  }],
  ['羽族', {
    name: '空域优势', condition: '开通航线或完成空中护航可积累，封航则受挫。制空权得失影响加倍。',
    effect: '可从空中侦察或为商队护航，受禁飞区与防空火力限制。', recovery: '优先另寻低风险航线。',
    gain: /(?:打通|开辟|开通|恢复|夺回|控制|拿下|掌握|夺取|守住).{0,10}(?:航线|空域|制空权|空中走廊)|(?:空中护航|空中侦察|护航任务).{0,6}(?:完成|成功|告捷)|(?:完成|成功).{0,6}(?:空中护航|空中侦察|护航任务)/,
    loss: /(?:失去|丧失|撤出|丢失).{0,8}(?:空域|航线|制空权)|(?:航线|空域|护航|空中侦察).{0,8}(?:中断|被封锁|遭封锁|遭到封锁|失守|失败|被截断)|被迫停飞|遭到禁飞/,
    bonus: /制空权/, penalty: /制空权/,
  }],
  ['巴纳小人族', {
    name: '矿脉共采', condition: '恢复采矿或安置矿工可积累，与盟友共同采矿多积一格。矿难或矿场失守则受挫。',
    effect: '可邀请可信盟友共同采矿，分享矿脉情报。', recovery: '优先安置矿工，寻找安全矿脉。',
    gain: /(?:开采|挖出|采出|开掘|发现|守住|收复|复工).{0,9}(?:矿|黑碳石)|(?:共同|联手|合力|一起|恢复).{0,6}(?:采矿|挖矿|开矿)|(?:矿场|矿坑|矿区).{0,6}(?:复工|复产)|(?:救出|安置|救下).{0,7}矿工/,
    loss: /(?:遭遇|发生|爆发).{0,6}矿难|(?:矿场|矿坑|矿脉|矿区).{0,6}(?:坍塌|塌方|枯竭|被占|被夺|失守)|(?:失去|撤出|丢失).{0,6}(?:矿场|矿坑|矿脉|矿区)/,
    bonus: /共同|联手|合力|一起/,
  }],
]);

const compact = (text: string) => text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
const ruleFor = (e: CosmosEntity) => e.category === '种族' && !e.destroyed && e.status !== '覆灭'
  ? rules.get(compact(e.name)) : undefined;

/** 供档案和提示词共用的只读状态。旧档首次进面板时不补算种子和旧履历。 */
export function cosmosTraitView(entity: CosmosEntity) {
  const rule = ruleFor(entity);
  if (!rule) return;
  const t = entity.trait;
  const trait = t?.name === rule.name && Number.isInteger(t.progress) && t.progress >= 0 && t.progress <= TRAIT_MAX
    && Number.isInteger(t.lastTurn) && Number.isInteger(t.delta) && typeof t.reason === 'string' && Array.isArray(t.seen)
    ? t : undefined;
  return { rule, trait };
}

const uncertain = /传闻|据说|据传|传言|旧闻|回忆|曾经|上次|计划|目标|筹备|意图|正在|尝试|试图|准备|打算|企图|可能|有望|或将|将要|即将|预计|假如|如果|一旦|能否|希望|未能|未曾|尚未|没有|并未|未获|未完成|差点|险些|避免|阻止|否认|并非|取消|[?？]/;
type Signal = { value: number; reason: string; key: string };

/** 共享事件只有明确指向本族的分句才计分。仅出现在参与名单或作为对手，不算战果。 */
function evidence(text: string, race: string, actors: string[], explicit: boolean, rule: Rule): Signal[] {
  if (!text || /[<>]/.test(text)) return [];
  const out: Signal[] = [];
  for (const sentence of text.split(/[。；;！!\n]/)) {
    if (uncertain.test(sentence)) continue;
    for (const part of sentence.split(/[，,]/)) {
      const clause = compact(part);
      const loss = clause.match(rule.loss);
      const action = loss ?? clause.match(rule.gain);
      if (!action) continue;
      const verb = action.index ?? 0;
      const at = clause.indexOf(race);
      if ((explicit && at < 0) || at > verb || actors.some(a => a !== race && clause.indexOf(a) >= 0
        && clause.indexOf(a) < (at >= 0 ? at : verb))) continue;
      const prefix = clause.slice(0, verb);
      if (/未|不曾|无法|拟|欲|将$|想要|意在/.test(prefix) || (!loss && /被|遭到|遭受/.test(prefix))) continue;
      const value = loss ? (rule.penalty?.test(clause) ? -2 : -1) : rule.bonus?.test(clause) ? 2 : 1;
      const fact = clause.replace(race, '').replace(/^(?:本轮|本期|本次|刚刚|已经|已|成功|再次)+/, '');
      out.push({ value, key: promptSig(fact), reason: part.trim().slice(0, 100) });
    }
  }
  return out;
}

function progressDelta(race: string, value: number, old?: CosmosTrait) {
  if (race !== '恶魔族') return value;
  if (value === -2) return -TRAIT_MAX;
  return value > 0 && (old?.delta ?? 0) > 0 ? 2 : value;
}

/** 只把本回合明确以种族为行动方的正式叙述用于核对。对白、提议、前文和变量块均不作为依据。 */
function directFacts(narrative: string) {
  return narrative.split('【本回合正文】').pop()!
    .replace(/<([\w\u4e00-\u9fff]+)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|<!--[^]*?(?:-->|$)/g, '\n')
    .replace(/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)/g, '引语')
    .split(/[。；;！!\n]/)
    .filter(s => !uncertain.test(s) && !/引语|据称|听说|如果|假装|演练|模拟|误报|谣言|宣称|声称|命令|要求|能否|企图|建议|据悉|委托|选项|目标|[：:]/.test(s))
    .flatMap(s => s.split(/[，,]/).map(v => v.trim()).filter(v => v.length > 0 && v.length <= 90));
}

export function evolveCosmosTraits(before: CosmosEntity[], after: CosmosEntity[], events: CosmosEvent[], turn: number, narrative = ''): CosmosEntity[] {
  const actors = after.map(e => compact(e.name)).filter(Boolean);
  const facts = directFacts(narrative);
  const previous = new Map(before.map(e => [compact(e.name), e]));
  let changed = false;
  const result = after.map(entity => {
    const rule = ruleFor(entity);
    if (!rule) return entity;
    const race = compact(entity.name);
    const prev = previous.get(race);
    const old = prev && cosmosTraitView(prev)?.trait;
    if (old && old.lastTurn >= turn) return entity;

    const seen = new Set(old?.seen);
    const signals: Signal[] = [];
    const read = (text: string, explicit = false) => evidence(text, race, actors, explicit, rule);
    const prior = new Set((prev?.deeds ?? []).flatMap(d => read(d.desc).map(s => s.key)));
    // 事件自动写给双方的大事记不代表双方都赢。只在事件本身读取一次公开结果。
    for (const event of events) {
      if (event.lastTurn !== turn || !event.factions.some(f => compact(f) === race)) continue;
      if (event.stage === '已结束') signals.push(...read(event.outcome ?? '', true));
      else if (event.createdTurn === turn) signals.push(...read(event.summary, true));
      else for (const node of event.timeline) {
        if (node.turn === turn && !node.personal) signals.push(...read(node.text, true));
      }
    }
    for (const deed of entity.deeds ?? []) {
      if (!deed.eventId) signals.push(...read(deed.desc));
    }
    if (prev) {
      for (const field of ['territory', 'resources'] as const) {
        if (entity[field] && entity[field] !== prev[field]) signals.push(...read(entity[field]));
      }
    }
    // 正文中本族已取得的战果优先于模型对外围封锁等情形的概述。只核对本轮实际更新过的势力。
    const direct = entity.lastEvolvedTurn === turn ? facts.filter(part => part.startsWith(race)
      && !actors.some(a => a !== race && part.includes(a))).flatMap(part => read(part, true)) : [];
    const unseen = (s: Signal) => !seen.has(s.key) && !prior.has(s.key);
    const fresh = [...direct, ...signals].filter(unseen);
    if (!fresh.length) return entity;
    // 同一来源的事实冲突时先计损失，其余事实同时标为已读，不再重复影响下一轮。
    const verified = direct.filter(unseen);
    const best = (verified.length ? verified : fresh).reduce((a, b) => b.value < 0 ? (b.value < a.value ? b : a)
      : a.value > 0 && b.value > a.value ? b : a);
    for (const s of fresh) seen.add(s.key);
    const value = old?.progress ?? 0;
    const progress = Math.max(0, Math.min(TRAIT_MAX, value + progressDelta(race, best.value, old)));
    const trait: CosmosTrait = {
      name: rule.name, progress, awakened: progress === TRAIT_MAX, lastTurn: turn,
      delta: progress - value, reason: best.reason, seen: [...seen],
    };
    changed = true;
    return { ...entity, trait };
  });
  return changed ? result : after;
}

export function traitSummary(entity: CosmosEntity): string {
  const view = cosmosTraitView(entity);
  if (!view?.trait) return '';
  const { rule, trait: t } = view;
  const state = t.progress === TRAIT_MAX ? '已觉醒' : t.delta < 0 || !t.progress ? '受挫' : '积累中';
  return `${rule.name} ${t.progress}/${TRAIT_MAX} · ${state}${t.progress === TRAIT_MAX ? '，' + rule.effect : ''}`;
}

export function serializeCosmosTraits(entities: CosmosEntity[]): string {
  const lines = entities.flatMap(e => {
    const view = cosmosTraitView(e);
    if (!view) return [];
    const { rule, trait } = view;
    const state = traitSummary(e) || rule.name + ' 0/' + TRAIT_MAX;
    const recovery = trait && trait.progress < TRAIT_MAX && (trait.delta < 0 || !trait.progress) ? rule.recovery : '';
    return [`「${e.name}」${state.replace(/。$/, '')}。${recovery}${rule.condition}`];
  });
  return lines.length ? '【种族特性】以下仅影响后续推演倾向，不能当成已发生的事实。按实际因果写清行动方与成败，无据不推进，不输出特性数值。\n' + lines.join('\n') : '';
}
