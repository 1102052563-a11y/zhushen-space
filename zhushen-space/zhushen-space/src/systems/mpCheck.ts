import { ATTR_KEYS, type Advantage, type DiceAttrs } from './diceEngine';
import type { StoryActor, StoryFeature, StoryIntent } from './storyTypes';
import { TABLE_ABILITIES, TABLE_SKILLS, previewTable, type Ability } from './tableRules';

export type MpCheckSpec = {
  id: string;
  action: string;
  skill: string;
  dc: number;
  lead: string;
  leadName: string;
  modifier: number;
  edge: Advantage;
  helpEdge: Advantage;
};
export type MpCheck = MpCheckSpec & {
  turnId?: number;
  choices: Record<string, 'lead' | 'help' | 'solo'>;
  result?: {
    dice: number[];
    chosen: number;
    edge: Advantage;
    total: number;
    success: boolean;
    helpers: string[];
  };
};

const abilities = new Map<string, Ability>(Object.entries(TABLE_SKILLS));
for (const key of Object.keys(TABLE_ABILITIES) as Ability[]) {
  if (key !== 'luck') abilities.set(TABLE_ABILITIES[key], key);
}
export const checkSkills = [...abilities.keys()];

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function hasAttrs(value: unknown): value is DiceAttrs {
  return record(value) && ATTR_KEYS.every(key => Number.isFinite(value[key]));
}

// 只映射卡上的技能、天赋和已装备物品。面板已经计入装备属性，背包物品不提供检定加值。
function actorFromCard(card: unknown): StoryActor | null {
  if (!record(card) || !hasAttrs(card.attrs)) return null;
  const features: StoryFeature[] = [];
  function add(rows: unknown, type: StoryFeature['type']) {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!record(row) || typeof row.name !== 'string' || !row.name.trim()) continue;
      features.push({
        type, name: row.name.trim(),
        effect: typeof row.effect === 'string' ? row.effect : undefined,
        level: type === 'skill' && typeof row.level === 'string' ? row.level : undefined,
      });
    }
  }
  add(card.skills, 'skill');
  add(card.traits, 'talent');
  add(card.equipment, 'equipment');
  return {
    attrs: card.attrs,
    level: typeof card.level === 'number' && Number.isFinite(card.level) ? card.level : undefined,
    tier: typeof card.tier === 'string' ? card.tier : '',
    features,
  };
}

// 房主只预览两种情况。最终按已确认的协助人数由房间选用其中一种，队友同意协助即有优势。
export function previewMpCheck(snapshot: unknown, skill: string, dc: number) {
  const ability = abilities.get(skill);
  if (!ability || !Number.isInteger(dc) || dc < 5 || dc > 30) return null;
  const actor = actorFromCard(snapshot);
  if (!actor) return null;
  const intent: StoryIntent = {
    kind: 'check', skill, attr: ability === 'dex' ? 'agi' : ability === 'wis' ? 'int' : ability,
    difficulty: '普通', dcOverride: dc, action: '', reason: '', good: '', bad: '',
  };
  const base = previewTable(intent, actor, { social: 'none' });
  const helped = previewTable(intent, actor, { social: 'none', help: true });
  return {
    modifier: base.modifier, edge: base.edge, helpEdge: helped.edge,
    chance: base.chance, helpChance: helped.chance,
    breakdown: base.breakdown.map(b => b.label + (b.value >= 0 ? ' +' : ' ') + b.value).join(' · '),
  };
}

const edgeLabel = { norm: '普通', adv: '优势', dis: '劣势' };
const plain = (s: string) => s.replace(/[<>→\r\n]/g, ' ').trim();

/** 普通正文与分头大纲共用服务端裁决。不给生成器未决的目标，也不在本机补掷。 */
export function mpCheckVerdict(check?: MpCheck): string {
  if (!check?.result) return '';
  const { chosen, dice, total, helpers, edge, success } = check.result;
  const outcome = chosen === 20 ? '自然20，大成功' : chosen === 1 ? '自然1，大失败' : success ? '成功' : '失败';
  const team = helpers.length ? '，由' + helpers.map(plain).join('、') + '协助' : '，独自检定';
  const mod = check.modifier < 0 ? ' − ' + Math.abs(check.modifier) : ' + ' + check.modifier;
  const formula = `${plain(check.skill)} · DC ${check.dc} · ${edgeLabel[edge]} D20 [${dice.join('、')}] 取 ${chosen}${mod} = ${total}`;
  return [
    '<检定结果>',
    // 主聊以首行的「标题 → 成败（算式）」构建检定卡，后续指令仅供正文模型。
    `【联合检定】${plain(check.leadName)}主判${team} · ${plain(check.action)} → ${outcome}（${formula}）`,
    success ? '写明目标如何达成与参与者的贡献。' : '本次目标未达成。写明失败的具体代价，不得给予折中收益。',
    '本轮所有视角共享这次裁决，不得重掷、改判或重复结算。只按参与者各自的行动和可见信息叙述，独自行动的队友不自动参与。',
    '</检定结果>',
  ].join('\n');
}
