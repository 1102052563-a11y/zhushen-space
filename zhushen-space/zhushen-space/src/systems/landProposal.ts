import type { Blueprint, FacilityKind, TerritoryProposal } from '../store/territoryTypes';

/** 回退点只带已审查的展示和施工字段。原文、接口参数和模型指令不得进入重放。 */
export interface LandReceipt {
  turn: number;
  proposal?: TerritoryProposal;
}
const kinds: FacilityKind[] = ['生产', '研究', '训练', '生态', '剧情'];
function object(value: unknown): Record<string, unknown> {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) throw Error('领地提案格式不完整');
  return value as Record<string, unknown>;
}
function text(value: unknown, limit = 240): string | undefined {
  if (value == null || value === '') return;
  if (typeof value !== 'string' || /<\/?(?:UpdateVariable|JSONPatch|state|edit|upstore|think)\b/i.test(value)) {
    throw Error('领地提案含有不支持的指令或字段');
  }
  return value.replace(/[\r\n<>]/g, ' ').trim().slice(0, limit) || undefined;
}
function required(value: unknown, label: string, limit?: number): string {
  const result = text(value, limit);
  if (!result) throw Error('领地提案缺少' + label);
  return result;
}
function positive(value: unknown, label: string) {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1) throw Error(label + '应为正整数');
  return n;
}

function blueprint(raw: unknown, target?: { id: string; name: string }): Blueprint {
  const data = object(raw);
  const kind = data.kind as FacilityKind;
  if (!kinds.includes(kind)) throw Error('蓝图用途需要选用生产、研究、训练、生态或剧情');
  const result: Blueprint = {
    name: target?.name ?? required(data.name, '建筑名', 64),
    kind,
    appearance: required(data.appearance, '建筑外观', 400),
    effect: required(data.effect, '建筑功能', 400),
    description: text(data.description, 400), reason: text(data.reason),
    cost: positive(data.cost, '造价'), hours: positive(data.hours, '施工小时'),
    material: text(data.material, 80),
    input: text(data.input, 80), output: text(data.output, 100),
    upgradeId: target?.id ?? text(data.upgradeId, 128),
  };
  if (result.upgradeId && data.upgradeFromLevel != null) result.upgradeFromLevel = positive(data.upgradeFromLevel, '升级前等级');
  if (result.material) result.amount = positive(data.amount ?? 1, '材料数量');
  if (kind === '生产' || kind === '研究') {
    if (!result.input || !result.output) throw Error('生产或研究蓝图需要原料和成果');
    result.cycle = positive(data.cycle, '运转周期');
  } else if (result.output && data.cycle != null) {
    result.cycle = positive(data.cycle, '运转周期');
  }
  if (Array.isArray(data.branches)) {
    result.branches = [...new Set(data.branches.slice(0, 4).map(s => required(s, '分支说明', 128)))];
  }
  return result;
}

/** 同一份白名单用于模型回复和读档。提案、回合和指定的升级目标编号由本地分配。 */
export function landProposal(value: unknown, turn: number, id: string,
  target?: { id: string; name: string }): TerritoryProposal {
  const data = object(value);
  if (!Array.isArray(data.blueprints) || data.blueprints.length > 6) throw Error('每份领地提案最多包含 6 个蓝图，请核对返回格式');
  const blueprints = data.blueprints.map(b => blueprint(b, target));
  const result: TerritoryProposal = {
    id, turn, summary: required(data.summary, '摘要', 400),
    name: text(data.name, 80), form: text(data.form, 180), appearance: text(data.appearance, 600),
    event: text(data.event, 400), blueprints,
  };
  if (!blueprints.length && (target || !(result.name || result.form || result.appearance || result.event))) {
    throw Error('领地提案缺少可用蓝图或事件');
  }
  return result;
}

export function readLandReceipt(value: unknown, turn: number): LandReceipt | undefined {
  if (value === undefined) return;
  const data = object(value);
  if (!Number.isSafeInteger(turn) || turn < 1 || data.turn !== turn) throw Error('领地提案与原楼回合不符');
  if (data.proposal === undefined) return { turn };
  const proposal = object(data.proposal);
  if (proposal.turn !== turn) throw Error('领地提案与原楼回合不符');
  return { turn, proposal: landProposal(proposal, turn, required(proposal.id, '提案编号', 128)) };
}
