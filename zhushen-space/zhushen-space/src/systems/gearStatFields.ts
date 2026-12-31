/** 攻防和强化共用同一批数值区间。允许旧档的纯数字和范围，不把百分比、六维、耐久等当攻防。 */
export type GearStatField = {
  key: 'patk' | 'matk' | 'pdef' | 'mdef';
  offset: number;
  raw: string;
  lo: number;
  hi: number;
  percent?: boolean;
};

const numberRange = /(\d+(?:\.\d+)?)(?:\s*[-~～至—–]\s*(\d+(?:\.\d+)?))?/g;
const statLabel = /(?:物理|法术|魔法|奥术)?(?:攻击力?|物攻|法攻|魔攻|术攻|法术强度|法强|物伤|法伤|物理伤害|法术伤害|魔法伤害|防御力?|护甲值?|防护值?|抗性|法抗|魔抗|物抗|物防|法防|魔防|术防|物理防|法术防|攻|防|[mp]?(?:atk|def))(?:[（(](?:物理|法术|魔法)[）)])?(?:加成|增加|提升|提高|降低|减少|下降|数值|范围|值|上限|下限)?$/i;

export function gearStatFields(text: string, mode: 'flat' | 'equipment' | 'bonus' = 'flat'): GearStatField[] {
  const fields: GearStatField[] = [];
  let previous = 0;
  for (const match of text.matchAll(numberRange)) {
    const offset = match.index!;
    const end = offset + match[0].length;
    const prefix = text.slice(previous, offset).split(/[，,。、；;|/\n]/).pop()!;
    const label = prefix.replace(/【[^】]*】/g, '').replace(/[\s:：+＋=【】\[\]−－-]/g, '');
    previous = end;
    const percent = /^\s*[%％]/.test(text.slice(end));
    const negative = /[-−－]\s*$|降低|减少|下降/.test(prefix);
    const modified = negative || /[+＋]\s*$|提升|增加|提高|加成/.test(prefix);
    if (mode === 'flat' && (percent || negative)) continue;
    if (percent && !modified) continue; // 「造成物理攻击180%伤害」是招式倍率
    if (!label) {
      if (mode === 'bonus' || !/^[\s+＋]*$/.test(text.slice(0, offset))) continue;
    } else if (!statLabel.test(label) || /无视|穿透|忽略|削减|破甲|暴击|反击率|敌人|敌方|目标|对方|每次|造成|抵消|吸收|格挡|减免/.test(label)) {
      continue;
    }
    if (mode === 'bonus' && (/伤|抗性|真实防御|反攻|进攻|普攻|反击/.test(label) ||
        !modified && !/[:：=]/.test(prefix) && !/^(?:基础|物理|法术|魔法)?(?:攻击力?|防御力?|物攻|物防|法攻|法防|护甲|法抗|[mp]?(?:atk|def))$/i.test(label))) continue;
    if (/^\s*点?(?:伤害|次|秒|层|回合|倍)/.test(text.slice(end))) continue;
    const stat = label.match(statLabel)?.[0] ?? '';
    const magic = /法|术|魔|奥|m(?:atk|def)/i.test(stat);
    const defense = /防|护甲|抗|def/i.test(stat);
    const key = defense ? (magic ? 'mdef' : 'pdef') : (magic ? 'matk' : 'patk');
    const sign = negative ? -1 : 1;
    const lo = sign * Number(match[1]), hi = sign * Number(match[2] ?? match[1]);
    if (Number.isFinite(lo) && Number.isFinite(hi)) fields.push({ key, offset, raw: match[0], lo, hi, ...(percent && { percent }) });
  }
  return fields;
}

export function scaleGearStats(text: string, factor: number): string | undefined {
  // 锋利度与坚韧度沿用装备倍率，但不能在衍生攻击、防御中当作第二份攻防。
  const fields: Pick<GearStatField,'offset'|'raw'>[] = gearStatFields(text);
  for (const m of text.matchAll(/(?:^|[\s，,。、；;|/])(?:武器|护甲)?(?:锋利度|坚韧度)\s*[:：+＋=]?\s*(\d+(?:\.\d+)?)(?![.\d]|\s*[%％])/g))
    fields.push({offset:m.index! + m[0].length - m[1].length, raw:m[1]});
  fields.sort((a,b)=>a.offset-b.offset);
  if (!fields.length) return undefined;
  let result = '', cursor = 0;
  for (const { offset, raw } of fields) {
    result += text.slice(cursor, offset);
    result += raw.replace(/\d+(?:\.\d+)?/g, value => String(Math.round(Number(value) * factor)));
    cursor = offset + raw.length;
  }
  return result + text.slice(cursor);
}
