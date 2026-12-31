import { useMisc, type MiscTask } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { extractStateBlocks, normalizeWalletItem, parseAllItemCommands, parseStateNumber, playerCurrencyDirection, playerCurrencyGrantAmount } from './stateParser';
import { scanCjkCurrencyUpdates } from './stateApply';
import { settlementComplete } from './settlementPlan';
import { isHomeWorld } from './worldScope';
import { requestsSettlement, validateSettlementChoice } from './settlementIntent';
import { normalizeSettlementItems } from './settlementItems';
import { normalizeSettlementState } from './settlementState';
import { noSettlementRewards, settlementRewards } from './settlementRewards';

export function settlementCommands(text: string) {
  return settlementRewards(normalizeSettlementItems(normalizeSettlementState(text)));
}

// 这里只校验结算渠道。常规回合仍可使用支出、纠正余额等指令。
function checkOutcome(card: string, text: string) {
  const panel = card.replace(/\*/g, '');
  const state = extractStateBlocks(text).join('\n');
  if (/[{｛](?:总额|总货币|总灵魂钱币|乐园币\/灵魂钱币|数值(?:或无)?|S\/A\/B\/C\/D\/E)[}｝]/.test(text))
    throw Error('世界结算仍有未填写的奖励占位符，未发放奖励。');
  const money = /获得货币\s*\*{0,2}\s*[:：]\s*\*{0,2}\s*([\d,]+)\s*\*{0,2}\s*(乐园币|灵魂钱币|魂币)/.exec(card);
  const total = money && parseStateNumber(money[1]);
  if ((money && !Number.isSafeInteger(total)) || /获得货币\s*[:：]\s*[-−－]\s*\d/.test(panel))
    throw Error('世界结算的获得货币应为非负整数，未发放奖励。');
  const invalid = /((?:currency\.)?(?:乐园币|灵魂钱币|魂币|黄金技能点|技能点)|\bcharacter\.B1\.(?:realAttrPoints|attrPoints)|\bpp(?:\.B1)?)\s*(?:-?=(?!=)|\+=\s*['"]?[-−－])/.exec(text);
  if (invalid) throw Error('世界结算的「' + invalid[1] + '」只允许 += 非负奖励，不能覆盖或扣减原余额。');
  let paid = !!total || scanCjkCurrencyUpdates(text).some(u => Number(u.value) > 0) ||
    /(?:黄金技能点|技能点|\bcharacter\.B1\.(?:realAttrPoints|attrPoints)|\bpp(?:\.B1)?)\s*\+=\s*0*[1-9]\d*\b/.test(state);
  const level = /\bcharacter\.B1\.level\s*=\s*(\d+)/.exec(state);
  if (level && Number(level[1]) > usePlayer.getState().profile.level) paid = true;
  for (const cmd of parseAllItemCommands(text).map(normalizeWalletItem)) {
    if (!cmd.data) continue;
    if (cmd.type === 'transferCurrency' || cmd.type === 'transferSpiritStones') {
      if (playerCurrencyDirection(cmd.data) < 0 || (parseStateNumber(cmd.data.amount) ?? 0) < 0)
        throw Error('世界结算不能用转账指令扣减奖励。');
      if (playerCurrencyGrantAmount(cmd) != null) paid = true;
    }
    if (cmd.type !== 'createItem') continue;
    const item = cmd.data.item ?? cmd.data;
    const name = item.name ?? item['1'];
    const qty = parseStateNumber(item.quantity ?? item['5'] ?? 1);
    if (typeof name === 'string' && name.trim() && !/[{}｛｝]/.test(name) && qty && qty > 0 && Number.isSafeInteger(qty)) paid = true;
  }
  // E 级结算按模板可没有 state。只有清算标题、世界之源归零或奖励预告都不算发奖结果。
  const zero = total === 0 || noSettlementRewards(panel);
  if (!paid && !zero) throw Error('世界结算缺少实际奖励或明确的零收益结果，未回归。');
}

// 正文请求在消费桌面检查点前校验一次。重算与正式写入还要按当时的世界重验。
// 部分接口用 Markdown 回复离场提示。仅接受首次询问，将无指令的风险提示换成本地固定文案。
// 是否可以强行离开和能否发奖仍由下一轮单独确认及结算账单判定。
export function normalizeReturnWarning(action: string, text: string, tasks: MiscTask[]) {
  if (action.trim() !== '【结算任务】' || /[<>]|最终清算|结算完毕|传送完成|已回归|已返回|获得货币|发放奖励/.test(text) ||
      !/(?:未完成主线|主线(?:任务)?尚?未完[成结])/.test(text) || !/(?:主线失败|任务失败|失败清算|E\s*级失败规则)/i.test(text) ||
      !/(?:请|需)(?:明确)?(?:回复[\s*“「『"]*确认(?:强制|强行)?回归|确认是否执行[\s*“「『"]*强制回归)/.test(text) ||
      !tasks.some(t => t.kind === '主线' && !t.frozenAt && !t.frozenByRecord && !settlementComplete(t))) return text;
  return '<system-warning>【警告】主线任务未完成。强行回归将按 E 级失败处理，不发放通关奖励，按任务公示条款和豁免核验。请单独回复“确认回归”或继续完成主线。</system-warning>';
}

export function isSettlementCard(input: string, text: string) {
  const requested = requestsSettlement(input);
  if (requested) validateSettlementChoice(input);
  const tags = text.match(/<\/?世界结算>/g);
  if (!tags && !requested) return false;
  // 只有明确的主线未完成警告可以不带结算卡。普通叙事和 Markdown 奖励列表不能作为已完成的回合发布。
  if (!tags && !/<(?:state|upstore|edit)\b/i.test(text) &&
      /<system-warning\b[^>]*>[^<]*(?:未完成|未达成|确认回归)[^<]*<\/system-warning>/i.test(text)) return false;
  if (!requested) throw Error('本轮未请求结算，未接受世界结算卡。');
  const world = useMisc.getState().worldName;
  if (!world.trim() || isHomeWorld(world)) throw Error('当前没有待结算的任务世界，未发放奖励。');
  const card = text.match(/<世界结算>([\s\S]*?)<\/世界结算>/)?.[1];
  if (tags?.length !== 2 || !card?.trim() || /<system-warning\b/i.test(text) ||
      !/传送完成|已回归|已返回|结算完毕|最终清算|获得货币|综合评价|综合评级|E级/.test(card)) {
    throw Error('未收到完整的世界结算卡，原世界与奖励未变。');
  }
  // 防止面板已闭合，但后面的发奖指令被截断或重复粘贴。
  for (const key of ['state', 'upstore']) {
    const blocks = text.match(new RegExp('</?' + key + '>', 'gi'));
    if (blocks && (blocks.length !== 2 || blocks[0][1] === '/' || blocks[1][1] !== '/'))
      throw Error('世界结算的 ' + key + ' 指令不完整或重复，未发放奖励。');
  }
  const commands = settlementCommands(text);
  checkOutcome(/<世界结算>([\s\S]+?)<\/世界结算>/.exec(commands)?.[1] ?? card, commands);
  return true;
}
