import { SLOT_DEFS } from '../equipSlots';

export function integerAlias(value: unknown, signed = false) {
  if (typeof value !== 'string' || value.length > 17) return value;
  const s = signed ? value.replace(/^\+(?=\d)/, '') : value;
  return /^-?(?:0|[1-9]\d*)$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : value;
}
export function skillLevelAlias(value: unknown) {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 10000) return 'Lv.' + value;
  const m = typeof value === 'string' && /^(?:Lv\.?\s*([1-9]\d{0,3}|EX)|([1-9]\d{0,3})级?)$/i.exec(value);
  return m ? 'Lv.' + (m[1] ?? m[2]).toUpperCase() : value;
}
const slotLabels = new Map(SLOT_DEFS.map(slot => [slot.label.replaceAll(' ', ''), slot.key]));
export function slotAlias(value: unknown) {
  if (typeof value !== 'string') return value;
  // 不使用按类别选择默认槽位的兜底。副手、饰品必须提供准确编号，绝不替换其他槽位。
  return slotLabels.get(value.replace(/^(饰品|副武器) ?#?(\d)$/, '$1$2')) ??
    value.replace(/^accessory:([1-6])$/, 'accessory:#$1');
}
const gradeNames = new Map([['白', '白色'], ['绿', '绿色'], ['蓝', '蓝色'], ['紫', '紫色'], ['暗紫', '暗紫色'],
  ['金', '金色'], ['淡金色', '淡金'], ['暗金色', '暗金'], ['传说', '传说级'], ['史诗', '史诗级'], ['圣灵', '圣灵级'],
  ['不朽', '不朽级'], ['起源级', '起源'], ['永恒级', '永恒'], ['创世级', '创世']]);
export function itemGradeAlias(value: unknown) {
  return typeof value === 'string' ? gradeNames.get(value) ?? value : value;
}
