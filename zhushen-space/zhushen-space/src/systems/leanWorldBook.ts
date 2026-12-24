import { sigOfEntry, type WorldBook, type WorldBookEntry } from '../store/settingsStore';
import { hasPromptConditions } from './promptConditions';
import { textHash } from './turnFingerprint';
import { canLean, estimatePromptTokens, usesBudget, type LeanScene } from './promptBudget';

// 只为已审阅的 novel.json 条目提供短版。数字为原始 uid，指纹为 sigOfEntry 的长度和 textHash。
// 上游修订或玩家改动时，旧短版失效，直接发送新版原文。不要按标题匹配同名自定义书。
const summaries = new Map<number, { fingerprint: string; text: string }>([
  [300, {
    fingerprint: '2681:59f8d30e',
    text: '角色定阶依实际表现，宁低勿高，等级落在该阶对应区间。阶位、生物强度、装备和战绩须一致，NPC 不得超过世界巅峰，越阶表现须有明证。已有角色沿用档案。',
  }],
  [178, {
    fingerprint: '970:676ca75a',
    text: '无实际掉落或开箱不发物品。掉落用 createItem 发未开启宝箱（category=重要物品，注明来源世界）。开箱限来源世界产物，品质取宝箱和世界阶上限中的较低者。用 createItem 入账并 consumeItem 消耗宝箱，禁止与击杀或世界结算重复发放。',
  }],
  [252, {
    fingerprint: '678:526aff78',
    text: '获取物品的品质不得超过世界阶上限，世界阶不明按主角阶位。一至九阶上限依次为紫、暗紫、淡金、金、暗金、传说、史诗、圣灵、不朽，绝强、至强、无上之境分别为起源、永恒、创世。普通遭遇取低档，七阶以下无世界级宝箱。',
  }],
  [253, {
    fingerprint: '1370:238402cc',
    text: '装备裸值受品级限制，评分只在档内微调，强化、镶嵌、词缀另计。沿用已有数值，不因人物阶位改变装备数值。',
  }],
  [22, {
    fingerprint: '1091:45a2544e',
    text: '物品沿用档案中的品级与评分，同品级高分更优，套装效果须集齐相应件数。恢复品受冷却和抗性限制。',
  }],
  [23, {
    fingerprint: '561:16731ff8',
    text: '装备词缀与来源和评分相符，已有词缀按档案生效，诅咒增益须付代价。',
  }],
]);

// 旧档可能还带有改名前的出厂战力表。两版只改了标题中的阶段名称，正文和结论完全相同。
// 保留两版整条签名，不替换标题或忽略玩家编辑。
function matchesReviewedEntry(entry: WorldBookEntry, expected?: string) {
  const sig = sigOfEntry(entry);
  const actual = sig.length + ':' + textHash(sig);
  return actual === expected || (entry.uid === 300 && actual === '2684:b414c9ce');
}

/** 在关键词与条件匹配结束后处理本回合副本，保留命中顺序、深度和注入身份。 */
export function leanWorldEntries(
  books: readonly WorldBook[], hits: readonly WorldBookEntry[], scene: LeanScene,
): WorldBookEntry[] {
  if (!canLean(scene)) return [...hits];

  const book = books.find(b => b.builtinKey === 'twb-novel' && b.builtin && b.enabled);
  if (!book) return [...hits];
  const originals = new Set(book.entries);
  return hits.map(entry => {
    const summary = summaries.get(entry.uid);
    if (!summary || !originals.has(entry) || entry.userEdited || entry.userAdded || entry.baseSig) return entry;
    // 沉浸模式保留完整战力表现及关键词命中的资料，仅缩写闲时的掉落与装备表。
    if (scene.mode === 'immersive' && (entry.uid === 300 || !entry.constant)) return entry;
    if (!matchesReviewedEntry(entry, summary.fingerprint)) return entry;
    return { ...entry, content: summary.text };
  });
}

// 常驻规则的短版只用于受预算约束的正文。任务、身份与战力底线始终保留，
// 背景词表和重复的属性说明可整条让位给当前话题。指纹包含位置、关键词和启用状态。
const standard = new Map([
  ...summaries,
  [2, {
    fingerprint: '1984:ec0d8224',
    text: '虚空之树公证，七乐园竞争。契约者半数据化，在不同时间流速的世界限时执行任务，遵循原作法则。禁止同园互杀、安全区动武、向土著泄密。超时重罚或处决，死亡通常不可逆。改写关键剧情可获世界之源，也会招致排斥。',
  }],
  [25, {
    fingerprint: '470:8e268770',
    text: '主线强制，失败抹杀或重罚。猎杀针对违规者，晋升须试炼，战争争夺世界之核，隐藏任务无提示但高回报。评级看完成度、世界之源、探索度与击杀质量。',
  }],
  [157, {
    fingerprint: '460:c696f940',
    text: '四阶起经属性觉醒方有真实属性，判定优先。此前任何来源仅给普通属性，禁止出现真实属性或真实属性点。基础和叠加后有效值均受本阶单项上限约束。',
  }],
  [176, {
    fingerprint: '722:712eed38',
    text: '仅玩家本回合输入【结算任务】进入<世界结算>时，按注入清单逐环核算、一次发放全部任务奖励。其余回合只推进任务或预告，不写入账数值，禁用<state>、<upstore>等提前发币、点数、道具或其他任务奖励。',
  }],
  [177, {
    fingerprint: '384:9d2d46d8',
    text: '主角默认是所属乐园普通契约者，组织、设施和称谓遵循该园体系。猎杀者、战斗天使、裁决者等特殊身份须有档案明证。',
  }],
  [179, {
    fingerprint: '434:3b84b370',
    text: '基础属性及加成仅限力量、敏捷、体质、智力、魅力、幸运。精神感知归智力，意志坚韧归体质，攻防、抗性、HP/EP 等保留为衍生数值。',
  }],
  [251, {
    fingerprint: '430:dd35d8f8',
    text: '四阶以下世界任何任务均不得列出、许诺或发放灵魂钱币，只给乐园币等低中阶资源。四阶起按难度和任务规模克制给量。',
  }],
  [254, {
    fingerprint: '498:ad10c054',
    text: '每世界只有一条主线，完成后不可另起主线。按任务世界时间三天内收尾回归，引导玩家输入【结算任务】，超期按违约处理。',
  }],
]);

// 常驻资料表和战斗笔法只在相关时参与排序。笔法仅提及 <state>，本身没有数据协议。
const optional = new Map([
  [4, '509:d0352b16'], [10, '534:215dd500'], [11, '373:b3f1dbc0'], [60, '699:f3167826'],
  [174, '1055:d3b831a2'],
]);
const protocol = /\{\{|\$\{|\{\[|<%|⟦TRIG:|<\/?(?:state|edit|upstore|世界之源|状态结算|世界结算|System_Rules|market)[\s>]/i;

/** 先保证不可删条目，再按本轮相关性选择完整条目或把内置短版换回全文。输出保持扫描序。 */
export function selectWorldEntries(
  books: readonly WorldBook[], hits: readonly WorldBookEntry[], scene: LeanScene,
  input: string, limit: number, homeBare: string,
): WorldBookEntry[] {
  if (!usesBudget(scene) || !hits.length) return [...hits];

  // 编辑一本内置书会清掉 builtin，builtinKey 仍在。只信任原条目对象，不用跨书重复的 uid 找书。
  const owners = new Map<WorldBookEntry, string>();
  for (const book of books) {
    if (book.enabled && book.builtinKey) for (const e of book.entries) owners.set(e, book.builtinKey);
  }
  const text = input.toLowerCase();
  const equipment = scene.equipment || scene.loot || scene.trade;
  const compactGear = canLean(scene) && scene.mode !== 'immersive';
  const chosen = new Map<WorldBookEntry, WorldBookEntry>();
  const candidates: { entry: WorldBookEntry; priority: number }[] = [];
  const cost = (e: WorldBookEntry) => estimatePromptTokens('[' + e.comment + ']\n' + e.content + '\n\n');
  let remaining = limit - estimatePromptTokens('<世界书信息>\n\n</世界书信息>');
  function keep(entry: WorldBookEntry, body = entry) {
    chosen.set(entry, body);
    remaining -= cost(body);
  }
  for (const entry of hits) {
    const owner = owners.get(entry);
    const novel = owner === 'twb-novel';
    const direct = entry.key?.some(k => typeof k === 'string' && k && text.includes(k.toLowerCase()));
    if (entry.userEdited || entry.userAdded || entry.baseSig != null || entry.activeWhen ||
        owner === 'twb-modular' || (homeBare && entry.comment?.endsWith(homeBare + '乐园'))) {
      keep(entry);
      continue;
    }
    // 核对整条签名后才允许压缩。只为战斗、装备等本轮需要的数值表争取全文空间。
    const id = entry.uid;
    const idleGear = compactGear && (id === 22 || id === 23);
    const quest = id === 25 && (scene.quest || direct);
    const short = novel && (entry.constant || idleGear || quest) ? standard.get(id) : undefined;
    const table = novel ? optional.get(id) : undefined;
    if (short || table) {
      if (!matchesReviewedEntry(entry, short?.fingerprint ?? table)) {
        keep(entry);
        continue;
      }
      const relevant = direct || (scene.combat && [10, 11, 60, 157, 174, 178, 300].includes(id))
        || (equipment && [178, 252, 253].includes(id)) || (scene.quest && [176, 251, 254].includes(id));
      if (short) {
        if (!relevant && !scene.combat && scene.mode !== 'immersive' && [178, 252, 253].includes(id)) continue;
        keep(entry, { ...entry, content: short.text });
        if (idleGear) continue;
      }
      if (relevant || scene.mode === 'immersive') candidates.push({ entry, priority: direct ? 4 : relevant ? 2 : 0 });
      continue;
    }
    // 未经核对的常驻资料、条件/宏、输出协议、玩家指定的深度与本轮点名不能被历史关键词挤掉。
    if (entry.constant || protocol.test(entry.content) || hasPromptConditions(entry.content) || (!owner && (direct || entry.position === 4))
        || (novel && direct && entry.comment?.includes('人物：'))) {
      keep(entry);
      continue;
    }
    const priority = direct ? 5 : !owner ? 3 : entry.position === 4 ? 2 : 1;
    candidates.push({ entry, priority });
  }

  candidates.sort((a, b) => b.priority - a.priority || b.entry.order - a.entry.order);
  for (const { entry } of candidates) {
    if (remaining <= 0) break;
    const previous = chosen.get(entry);
    const extra = cost(entry) - (previous ? cost(previous) : 0);
    if (extra > remaining) continue;
    remaining -= extra;
    chosen.set(entry, entry);
  }
  return hits.flatMap(entry => chosen.get(entry) ?? []);
}
