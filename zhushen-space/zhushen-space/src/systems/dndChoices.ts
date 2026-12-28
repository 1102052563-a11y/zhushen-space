import type { DiceSettings } from '../store/diceStore';
import type { ChatMessage } from './chatMessage';
import type { AttrKey, Difficulty } from './diceEngine';
import type { StoryIntent } from './storyTypes';
import { detectStoryIntents } from './storyIntent';
import { readMvuEnvelope } from './mvu/envelope';
import { TABLE_SKILLS, TABLE_ABILITIES, type Ability } from './tableRules';

type Switches = Pick<DiceSettings, 'enabled' | 'tabletop' | 'autoMode' | 'mode'>;
export function dndChoicesEnabled(settings: Switches, battleActive: boolean, connection: string): boolean {
  return !!(settings.enabled && settings.autoMode && settings.tabletop && settings.mode === 'd20' &&
    !battleActive && connection !== 'connected' && connection !== 'connecting');
}

export const DND_CHOICES_RULE = [
  '【下一步行动 · 非战斗抉择】只写本轮已经发生的事。候选只用玩家确有的装备和物资，缺装备可以借用，不要声称已经带齐。候选要接上结尾，已经收工、归还的工具、明确拒绝的邀请或已经解除的阻碍都不要原样再提。若接下来有玩家可选择的行动，且其中至少一种既有失败风险、又有实际失败代价，请在正文之后、任何状态或变量更新块之前，另附一个 <dnd-check> 块。它只列候选方案，不执行、不提前掷骰、不更新变量。本轮已有的前端裁决必须照实执行，不得重投、改判或把失败改写成成功。',
  '不要列队内记名、分账、分成、费用与战利品分配或继续磋商的选项，优先给推进目标的具体行动。',
  '战斗中、纯日常、休整、全部路线都无风险时省略整块。已有此块时不要另写其他选项。每个行动独占一行，字段间用半角竖线，最多八项。用主角或可控在场队友的真实姓名。各行行动简述必须不同，不写选项编号、结局、骰点、加值或标签。',
  '检定行格式为 角色名 | 技能名或属性名或属性豁免 | DC 目标数 | 普通或优势或劣势 | 行动简述。DC 用 5 至 30 的整数，根据阻碍事先确定。按实际条件选择优劣势，不叠加。可单列检定，也可混入自然可行的免检路线。免检行的第二段写行动或对话，第三段写无。只有即将交战且尚未开打时才可附直接开战。格式示例仅供参考：',
  '技能从以下列表选取：' + Object.keys(TABLE_SKILLS).join('、') + '。属性与豁免可指定力量、敏捷、体质、智力、感知或魅力。',
  '<dnd-check>',
  '主角 | 隐匿 | DC 14 | 优势 | 借雨声沿货车后方穿过岗哨',
  '主角 | 体质豁免 | DC 15 | 普通 | 屏住呼吸穿过浮桥上的毒雾',
  '主角 | 对话 | 无 | 普通 | 询问下一班渡船的时间',
  '主角 | 直接开战 | 战斗 | 普通 | 向封锁桥头的敌军发起突袭',
  '</dnd-check>',
].join('\n');

export function dndChoicePrompt(settings: Switches, battleActive: boolean, connection: string,
  narrateOnly: boolean, userText: string) {
  return !narrateOnly && dndChoicesEnabled(settings, battleActive, connection) &&
    !/【(?:战斗结果|回归乐园|结算任务|结束世界)|已结算并写入面板/.test(userText)
    ? [{ role: 'system' as const, content: DND_CHOICES_RULE }] : [];
}

// 技能与点数栏共用一份词表。主卡的敏捷键是 agi，感知借用智力值，检定名称保留感知。
const sheetAttr = (ability: Ability): AttrKey => ability === 'dex' ? 'agi' : ability === 'wis' ? 'int' : ability;
const abilityIndex = new Map<string, Ability>((Object.entries(TABLE_ABILITIES) as [Ability, string][])
  .flatMap(([key, name]) => [[name, key], [key.toUpperCase(), key]]));
abilityIndex.set('智慧', 'wis');
type Skill = keyof typeof TABLE_SKILLS;
const aliases: Record<Skill, string> = {
  运动: '攀爬|攀岩|蛮力|角力|破门', 特技: '身法|杂技|体操|平衡|闪避|躲闪',
  隐匿: '潜行|潜伏|隐身', 巧手: '开锁|撬锁|盗贼工具|妙手|扒窃|偷窃|拆陷阱|解除陷阱|拆除陷阱|拆弹',
  奥秘: '奥术|施法|法术', 历史: '学识|知识', 宗教: '神学', 自然: '自然学', 调查: '搜索|搜查|鉴定|解谜|破解',
  驯兽: '驯养动物|驯养|动物驯养', 洞悉: '洞察|察言观色|识谎', 医药: '医学|医疗|急救',
  察觉: '观察|侦察|侦查', 求生: '生存|野外求生|追踪',
  游说: '砍价|谈判|议价|交涉|说服|劝说', 欺瞒: '欺骗|欺诈|唬骗|伪装', 威吓: '威胁|恐吓|威慑', 表演: '演艺',
};
const skillIndex = new Map<string, Skill>((Object.keys(TABLE_SKILLS) as Skill[])
  .flatMap(skill => [skill, ...aliases[skill].split('|')].map(alias => [alias, skill] as const)));

export interface DndChoice {
  actor: string;
  label: string;
  action: string;
  edge: '普通' | '优势' | '劣势';
  kind: 'check' | 'save' | 'pass' | 'external';
  dc?: number;
  attr: AttrKey;
  skill: string;
}

function parseRow(line: unknown): DndChoice | undefined {
  if (typeof line !== 'string' || line.length > 320 || /[<>{}\r\n\x00-\x1f]|🎲|【(?:战斗结果|结算任务|回归乐园|系统盲骰)|已结算并写入面板/.test(line)) return;
  const fields = line.split(/[|｜]/).map(s => s.trim());
  if (fields.length !== 5) return;
  const [actor, label, value, edge, action] = fields;
  if (!actor || actor.length > 32 || /[:：]/.test(actor) || !action || action.length > 180 || !label || label.length > 20 ||
    (edge !== '普通' && edge !== '优势' && edge !== '劣势')) return;
  const common = { actor, label, action, edge } as const;
  if (edge === '普通' && ((value === '无' && /^(行动|对话)$/.test(label)) || (value === '战斗' && label === '直接开战'))) {
    return { ...common, kind: value === '战斗' ? 'external' : 'pass', attr: 'str', skill: '' };
  }
  const target = /^(?:DC\s*[:：]?\s*)?([1-9]\d?)$/i.exec(value);
  if (!target || +target[1] < 5 || +target[1] > 30) return;
  const dc = +target[1];
  const name = label.replace(/(?:属性)?(?:检定|检验)$/, '').trim();
  const save = /豁免$/.test(name);
  const paired = /^([^()（）]+)[(（]([^()（）]+)[)）]$/.exec(name);
  const attrLabel = (paired?.[1] ?? name.replace(/豁免$/, '')).trim().toUpperCase();
  const ability = abilityIndex.get(attrLabel);
  if (ability && !paired) {
    return { ...common, dc, kind: save ? 'save' : 'check', attr: sheetAttr(ability), skill: TABLE_ABILITIES[ability] };
  }
  const skill = skillIndex.get((paired?.[2] ?? name).trim());
  if (!skill || save || (paired && ability !== TABLE_SKILLS[skill])) return;
  return { ...common, dc, kind: 'check', attr: sheetAttr(TABLE_SKILLS[skill]), skill };
}

export const dndDraft = ({ actor, action }: DndChoice) => actor + '：' + action;

/** 省去队内分账和反复磋商的建议。手写行动、普通问路和已完成的结算不经过这里。 */
export function omitPartyBargain(action: string) {
  const s = action.normalize('NFKC').replace(/\s+/g, '');
  // “分成两路”“分成三组”是行动计划，队伍与报酬分开识别。
  const split = /分成(?!为|若干|几(?:组|批|队|路|股|段|块|类)|[一二两三四五六七八九十百\d]+(?:个|份|组|批|队|路|股|段|块|层|类|截|半|小队))|分账|分赃|分摊|分润|分红|分配比例|账.{0,8}怎么分|(?:费用|战利品).{0,9}怎么算|(?:看|问|谈).{0,14}分法|划名后再谈|(?:七三|三七|五五|四六|六四|二八|八二|九一|一九)开/;
  const loot = /(?:分配|瓜分|平分).{0,10}(?:战利品|掉落|任务收益)|(?:战利品|掉落|收益|佣金|酬劳|报酬|费用|路费).{0,10}(?:分法|分配|比例|怎么分|平分|谁出|几成|分给|分一份|均摊|各出|几几开)/;
  const repeat = /(?:继续|再|重开|重启|重提|接着|重新|回去|接续).{0,10}(?:谈判|谈价|讨价还价|谈条件|讨价|议价|磋商|谈下去|压价|还价|谈一谈条件)|(?:谈判|交涉).{0,4}(?:下一轮|继续|第二轮)|(?:谈妥|谈定|谈拢|谈好|商谈).{0,12}记名/;
  // 报一个明码标价或核对已付金额可以保留，来回讨价还价不给快捷建议。
  const haggle = /(?:议价|还价|还个价|砍价|讨价|让价|压价|抬价|杀价|再压一压|谈条件|谈判筹码)|谈.{0,13}(?:价钱|酬劳|价款|佣金|底价|身价|工钱|报酬|价码|条件)|(?:讨|谈|压|商量|协商)(?:个|一口|一下)?价格?|(?:试探|探明).{0,10}(?:底价|能让几成)/;
  return split.test(s) || loot.test(s) || repeat.test(s) || haggle.test(s);
}

/** 读档和发送均重验原始行。两个不同的 DC 若对应同一草稿，不能凭文本猜玩家选了哪个。 */
export function readDndChoices(rows?: readonly string[]): DndChoice[] {
  if (!Array.isArray(rows) || rows.length > 24) return [];
  const byText = new Map<string, DndChoice | undefined>();
  for (const row of rows) {
    const choice = parseRow(row);
    if (!choice || omitPartyBargain(choice.action)) continue;
    const key = dndDraft(choice);
    byText.set(key, byText.has(key) ? undefined : choice);
  }
  const valid = Array.from(byText.values()).filter((x): x is DndChoice => !!x).slice(0, 8);
  return valid.some(choice => choice.dc !== undefined) ? valid : [];
}

function canonicalRow(c: DndChoice) {
  return [c.actor, c.label, c.dc ? 'DC ' + c.dc : c.kind === 'external' ? '战斗' : '无', c.edge, c.action].join(' | ');
}

/** 变量重算的本地重放数据。正常提交前仍从正文剥离，不把待选项当作 MVU 事实。 */
export function restoreDndChoices(text: string, rows?: readonly string[]) {
  const list = readDndChoices(rows);
  return list.length ? text + '\n<dnd-check>\n' + list.map(canonicalRow).join('\n') + '\n</dnd-check>' : text;
}

/** 有些回复省略外层标签。只接纳正文结尾整段自洽的候选行，后面的正式结算原样保留。 */
function trailingChoices(raw: string): { text: string; dndChoices?: string[] } {
  if (!/[|｜]\s*DC\s*[:：]?\s*\d/i.test(raw)) return { text: raw };
  const lines = raw.split(/\r?\n/);
  let end = lines.length;
  while (end && !parseRow(lines[end - 1].trim())) end--;
  if (end < 3) return { text: raw };
  let start = end;
  while (start && parseRow(lines[start - 1].trim())) start--;
  const before = lines.slice(0, start).join('\n').trimEnd();
  const after = lines.slice(end).join('\n').trim();
  if (end - start < 2 || end - start > 24 || !before || /[|｜]/.test(lines[start - 1] ?? '') ||
      (before.match(/^\s*\x60{3}/gm)?.length ?? 0) % 2 ||
      after.replace(/<(世界之源|击杀结算|生命与能量|state|UpdateVariable)\s*>[\s\S]*?<\/\1\s*>/gi, '').trim()) return { text: raw };
  const rows = lines.slice(start, end).map(line => line.trim());
  const choices = readDndChoices(rows);
  const eligible = rows.filter(row=>!omitPartyBargain(parseRow(row)!.action));
  if (!eligible.some(row=>parseRow(row)?.dc)) return { text: before + (after ? '\n\n' + after : '') };
  if (choices.length !== eligible.length) return { text: raw };
  return { text: before + (after ? '\n\n' + after : ''), dndChoices: choices.map(canonicalRow) };
}

/** 联合回复偶尔漏写候选结束标签。仅保留有效候选之后独占末段的原始更新块。 */
function jointChoiceTail(raw: string, start: number) {
  const before = raw.slice(0, start);
  if (!/\n[ \t]*$/.test(before) || /[<>]/.test(before.replace(/<世界之源>[^<>]*<\/世界之源>\s*$/, '')) ||
      /\x60{3}|~~~|示例|范例|举例|例如|样例|模板|不要执行|\b(?:example|sample|template|do not apply)\b/i.test(raw)) return;
  const tail = /^<dnd-check>[ \t]*\r?\n([^<>]{1,6000}?)\n[ \t]*(<UpdateVariable>[\s\S]*<\/UpdateVariable>)\s*$/i.exec(raw.slice(start));
  if (!tail) return;
  const rows = tail[1].trim().split(/\r?\n/).map(s => s.trim());
  const choices = readDndChoices(rows);
  if (choices.length !== rows.length) return;
  try {
    if (!Array.isArray(readMvuEnvelope(tail[2], 'strict').patch)) return;
  } catch { return; }
  return { text: before + '\n' + tail[2], dndChoices: choices.map(canonicalRow) };
}

export function extractDndChoices(raw: string, jointMvu = false): { text: string; dndChoices?: string[] } {
  const start = raw.search(/<dnd-check\b/i);
  if (start < 0) return trailingChoices(raw);
  if (jointMvu && !/<\/dnd-check\b/i.test(raw)) {
    const recovered = jointChoiceTail(raw, start);
    if (recovered) return recovered;
  }
  let choices: DndChoice[] = [];
  // 只去掉成对包住行动栏的围栏。相邻账本的结束符和下一段 MVU、状态块的起始符必须原样保留。
  const unwrapped = raw.replace(/^[ \t]{0,3}\x60{3}(?:xml|text|html)?\s*(<dnd-check\s*>[\s\S]*?<\/dnd-check\s*>)\s*\x60{3}[ \t]*\r?$/gim, '$1');
  const text = unwrapped.replace(/<dnd-check\s*>([\s\S]*?)<\/dnd-check\s*>/gi,
    (_, body: string) => {
      if (!choices.length && body.length <= 6000) choices = readDndChoices(body.split(/\r?\n/).map(s => s.trim()).filter(Boolean));
      return '';
    }).replace(/<dnd-check\b[\s\S]*$/i, '').trimEnd();
  if (!choices.length) return { text };
  return { text: text.replace(/<(choices|options|branches)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '').trimEnd(),
    dndChoices: choices.map(canonicalRow) };
}

export function dndStreamText(text: string): string {
  if (!/<dnd-check\b/i.test(text)) return text;
  return text.replace(/(?:\x60{3}(?:xml|text|html)?\s*)?<dnd-check\b[\s\S]*$/i, '').trimEnd();
}

function difficulty(dc: number): Difficulty {
  return dc <= 10 ? '简单' : dc <= 14 ? '普通' : dc <= 19 ? '困难' : dc <= 24 ? '极难' : '几乎不可能';
}

/** 补充同行、简短语气或末尾标点可沿用已有检定。改换动作、拼接选项和免检行均不能借用条件。 */
export function matchDndChoice(text: string, choices: DndChoice[], hero?: string) {
  const input = text.trim();
  const exact = choices.find(c => dndDraft(c) === input);
  if (exact) return exact;
  const matches = choices.filter(c => {
    if (!c.dc) return false;
    const draft = dndDraft(c);
    if (input === c.action && hero && [hero, '主角', '本人', '我', '玩家', '你', 'B1'].includes(c.actor)) return true;
    if (!input.startsWith(draft)) return false;
    const rest = input.slice(draft.length);
    if (!rest || rest.length > 40 || /改为|然后|随后|或者|放弃|取消|转而|攻击|检定|免检|优势|劣势|DC/i.test(rest)) return false;
    return /^(?:[。！.!]|[，,、\s]\s*(?:(?:和|与|跟|同)[\p{L}·]{1,12}(?:一起|同行|一同|协作|配合)|请[\p{L}·]{1,12}(?:协助|帮忙)|小心点|尽量小心|稳一点)[。！.!]?)$/u.test(rest);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/** 只绑定最近正式回复里的候选，不从玩家输入读取任何难度、优势或免检声明。 */
export function selectedDndIntent(text: string, history: readonly ChatMessage[], hero?: string): StoryIntent | undefined {
  const latest = history.at(-1);
  if (!latest || latest.role !== 'assistant' || latest.narrativeDraft || !latest.content.trim()) return;
  const picked = matchDndChoice(text, readDndChoices(latest.dndChoices), hero);
  if (!picked) return;
  const { actor, kind, attr, skill, dc, edge } = picked;
  const action = text.trim().startsWith(actor + '：') ? text.trim().slice(actor.length + 1) : picked.action;
  const actorName = actor === '本人' ? '主角' : actor;
  const base = { actorName, action, kind, attr, skill, difficulty: difficulty(dc ?? 13) };
  if (kind === 'external') return { ...base, reason: '直接进入战斗流程，剧情不重复掷骰', good: '', bad: '' };
  if (kind === 'pass') return { ...base, reason: '当前场景允许直接执行', good: '按所选方案继续，保留约定的支出或条件', bad: '' };
  const local = detectStoryIntents(action).find(x => x.attr === attr && x.kind === kind);
  return {
    ...base, dcOverride: dc,
    reason: '行动前已确定' + picked.label + '检定的难度与条件',
    good: local?.good ?? (kind === 'save' ? '抵御这次危险' : '达成本次行动的直接目标'),
    bad: local?.bad ?? (kind === 'save' ? '未能抵御这次危险，承担现场后果' : '本次行动未达成目标，承担相应后果'),
    advantage: edge === '优势' ? '场景提供优势' : undefined,
    disadvantage: edge === '劣势' ? '场景带来劣势' : undefined,
    target: local?.target,
  };
}
