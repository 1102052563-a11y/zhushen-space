import { isGear } from './loadoutMinimum';
import type { Data } from './castFields';

// 前一项是写入下限，后一项是提示词建议上限。超过建议长度不截断事实。
export const effectRanges = { 装备: [30, 65], 技能: [40, 85], 天赋: [30, 65] } as const;
export const profileRanges = {
  性格: [30, 60], 背景: [60, 120], 常驻外貌: [40, 80], 外貌详情: [40, 80], 外观: [30, 70],
  当前动机: [20, 50], 短期目标: [20, 50], 长期目标: [20, 50], 原则底线: [30, 60],
  自述: [40, 90], 范例台词: [20, 60],
} as const;

export function detailReport() {
  return { expanded: 0, skipped: [] as string[], pending: [] as string[] };
}

export type DetailReport = ReturnType<typeof detailReport>;
export function withDetail(report: DetailReport) {
  return report.expanded || report.skipped.length || report.pending.length ? { detail: report } : {};
}

export function effectiveLength(text: string) {
  const body = text.normalize('NFC').replace(/[^\p{L}\p{N}]/gu, '');
  return Array.from(body.replace(/(.{1,24}?)\1{2,}/gu, '$1')).length;
}

export function profileLimit(label: string) {
  return Object.hasOwn(profileRanges, label) ? profileRanges[label as keyof typeof profileRanges][0] : 0;
}

export function shortText(label: string, value: string, min: number) {
  const size = effectiveLength(value);
  if (size < min) return label + ' ' + size + '/' + min + ' 字';
}

export function shortEffect(group: string, row: Data) {
  const kind = group === '新增物品' && isGear(row.类型) ? '装备' :
    group === '新增技能' ? '技能' : group === '新增天赋' ? '天赋' : undefined;
  // 缺字段、错误类型及非法文本仍须交由原有结构校验拒绝。
  if (!kind || typeof row.效果 !== 'string' || !row.效果.trim()) return;
  return shortText(kind + '「' + row.名称 + '」效果', row.效果, effectRanges[kind][0]);
}

function ranges(table: Record<string, readonly number[]>) {
  const groups = new Map<string, string[]>();
  for (const [label, pair] of Object.entries(table)) {
    const range = pair.join('–');
    groups.set(range, [...(groups.get(range) ?? []), label]);
  }
  return [...groups].map(([range, labels]) => labels.join('/') + (labels.length > 1 ? '各' : '') + range + '字').join('，');
}

const counting = '按每个字段单独计数，只计汉字、字母和数字，标点、空白、重复凑字不计。下限必须满足，上限为建议。';
export const loadoutLengthRule = 'NPC 的效果字段字数要求，' + ranges(effectRanges) + '。' + counting +
  '装备写明使用方式、适用场景及局限，技能写清触发、目标、动作、结果与代价或限制，天赋写明触发条件、表现与失效情形。用具体数值说明效果，不得把说明分散到名称或备注里凑数。';
export const profileLengthRule = 'NPC 的文字档案逐字段填写，' + ranges(profileRanges) + '。' +
  '性格用言行表现，背景交代经历和现在的关联，外貌写可辨认的细节，外观保留动作|穿着|位置|体态|特征五段，目标写具体行动与原因。未知就省略，不能编造经历或泄露秘密。姓名、身份、职业、年龄与称呼不用扩写。';
