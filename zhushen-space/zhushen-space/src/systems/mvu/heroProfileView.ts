import { object, type Row } from './contextRows';
import { heroReviewGaps } from './profileReview';

const optionalInfo = [
  '_已通关', '_生命名称', '_法力名称', '_血条样式', '_生命系数', '_法力系数',
  '_立绘标签', '_立绘提示词', '_立绘外观', '_形象特征',
];

function empty(value: unknown) {
  return value == null || (typeof value === 'string' && !value.trim()) ||
    (typeof value === 'object' && !Object.keys(value).length);
}

/** 仅处理发送副本。主角的动态外观与状态保留原入口，不能用稳定外貌或立绘替代。 */
export function compactHeroProfile(view: Row): Row {
  const source = object(view.主角档案);
  const pins = source._锁定;
  const locked = new Set(Array.isArray(pins) ? pins : typeof pins === 'string' ? pins.split(/[,，、;；|]/).map(s => s.trim()) : []);
  let profile: Row | undefined;
  function omit(key: string) {
    if (locked.has(key) || !Object.hasOwn(source, key)) return;
    profile ??= { ...source };
    delete profile[key];
  }
  // 与缺项提醒共用字段范围。未列为缺项的头衔、竞技场排名即便为空也保留。
  for (const key of heroReviewGaps(view).missing) omit(key);
  // 只判断顶层是否为空。形象特征内的空字符串可能是玩家主动留空的形态设定。
  for (const key of optionalInfo) if (empty(source[key])) omit(key);

  function repeated(key: string, value: unknown) {
    if (typeof value === 'string' && value.trim() && value === source[key]) omit(key);
  }
  repeated('种族详情', source.种族);
  repeated('性格详情', source.性格);
  repeated('_立绘标签', source.生图提示词);
  repeated('_立绘提示词', source.生图提示词);
  repeated('_立绘提示词', source._立绘标签);
  repeated('_立绘外观', object(view.主角).外观);
  return profile ? { ...view, 主角档案: profile } : view;
}
