import { parseAllItemCommands } from './stateParser';

// 一些模型将 createItem 的 JSON 对象写成逐项命名参数。
// 只接受结算发奖所需的简单字段和 JSON 字面量，禁止函数、嵌套指令和指定他人归属。
function rewardItem(args: string) {
  const invalid = () => { throw Error('世界结算物品参数有误，未发放奖励。请使用 createItem 的 JSON 对象格式。'); };
  const result: Record<string, string | number> = {};
  const field = /\s*(name|category|gradeDesc|count|quantity|status|desc|effect|origin|remark)\s*=\s*("(?:[^"\\\r\n]|\\.)*"|[1-9]\d*)\s*(,|$)/y;
  while (field.lastIndex < args.length) {
    const match = field.exec(args);
    if (!match) return invalid();
    const key = match[1] === 'count' ? 'quantity' : match[1];
    if (Object.hasOwn(result, key) || (match[3] && field.lastIndex === args.length)) return invalid();
    let value: unknown;
    try { value = JSON.parse(match[2]); } catch { return invalid(); }
    if (key === 'quantity') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return invalid();
    } else if (typeof value !== 'string' || /[\p{Cc}<>]|\}\)|\b\w+\s*\(\s*\{/u.test(value)) return invalid();
    result[key] = value;
  }
  if (!String(result.name ?? '').trim() || !String(result.category ?? '').trim() ||
      (result.status && result.status !== '未开启')) return invalid();
  if (result.status) {
    result.desc = [result.status, result.desc].filter(Boolean).join('，');
    delete result.status;
  }
  return 'createItem(' + JSON.stringify(result) + ')';
}

/** 只在结算卡的物品块内转换。任一发奖指令丢失时保留检查点，不能仅发货币就离场。 */
export function normalizeSettlementItems(text: string) {
  return text.replace(/<upstore>([\s\S]*?)<\/upstore>/gi, (block: string) => {
    const result = block.replace(/^[ \t]*createItem[ \t]*\([ \t]*([a-zA-Z_]\w*[ \t]*=[^\r\n]*)\)[ \t]*;?[ \t]*$/gm,
      (_, args: string) => rewardItem(args));
    const expected = result.match(/\bcreateItem\s*\(/g)?.length ?? 0;
    const actual = parseAllItemCommands(result).filter(c => c.type === 'createItem').length;
    if (actual !== expected) throw Error('世界结算有未识别的物品奖励，本轮未入账。');
    return result;
  });
}
