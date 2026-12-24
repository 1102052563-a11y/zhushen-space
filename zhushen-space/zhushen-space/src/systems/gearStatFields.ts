/** 攻防和强化共用同一批数值区间。允许旧档的纯数字和范围，不把百分比、六维、耐久等当攻防。 */
export type GearStatField = {
  key: 'patk' | 'matk' | 'pdef' | 'mdef';
  offset: number;
  raw: string;
  lo: number;
  hi: number;
};

const numberRange = /(\d+(?:\.\d+)?)(?:\s*[-~～至—–]\s*(\d+(?:\.\d+)?))?/g;
const statLabel = /(?:攻击力?|物攻|法攻|魔攻|术攻|物伤|法伤|物理伤害|法术伤害|魔法伤害|防御力?|护甲值?|防护值?|抗性|法抗|魔抗|物抗|物防|法防|魔防|术防|物理防|法术防|攻|防|[mp]?(?:atk|def))(?:[（(](?:物理|法术|魔法)[）)])?(?:加成|增加|提升|提高|数值|范围|值|上限|下限)?$/i;

export function gearStatFields(text: string): GearStatField[] {
  const fields: GearStatField[] = [];
  let previous = 0;
  for (const match of text.matchAll(numberRange)) {
    const offset = match.index!;
    const end = offset + match[0].length;
    const label = text.slice(previous, offset).split(/[，,、；;|/\n]/).pop()!
      .replace(/[\s:：+＋=【】\[\]]/g, '');
    previous = end;
    if (/^\s*[%％]/.test(text.slice(end))) continue;
    // 纯数字的旧格式只接受字段开头，避免把“持续3回合/5层”里的数字当成额外攻击。
    if (!label) {
      if (offset && !/^[\s+＋]*$/.test(text.slice(0, offset))) continue;
    } else if (!statLabel.test(label) || /无视|穿透|忽略|降低|削减|减少|破甲|暴击|反击率/.test(label)) {
      continue;
    }
    const magic = /法|术|魔|奥|m(?:atk|def)/i.test(label);
    const defense = /防|护甲|抗|def/i.test(label);
    const key = defense ? (magic ? 'mdef' : 'pdef') : (magic ? 'matk' : 'patk');
    const lo = Number(match[1]), hi = Number(match[2] ?? match[1]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) fields.push({ key, offset, raw: match[0], lo, hi });
  }
  return fields;
}

export function scaleGearStats(text: string, factor: number): string | undefined {
  const fields = gearStatFields(text);
  if (!fields.length) return undefined;
  let result = '', cursor = 0;
  for (const { offset, raw } of fields) {
    result += text.slice(cursor, offset);
    result += raw.replace(/\d+(?:\.\d+)?/g, value => String(Math.round(Number(value) * factor)));
    cursor = offset + raw.length;
  }
  return result + text.slice(cursor);
}
