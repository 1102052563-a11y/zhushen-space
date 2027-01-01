import { usePlayer } from '../store/playerStore';
import { attrCapForTier } from './derivedStats';
import { normalizeWalletItem, parseAllItemCommands, parseStateNumber, playerCurrencyGrantAmount } from './stateParser';
import { transferCurrencyType } from './transferCurrency';

// 必须是结算结论。单项为零、持有余额为零、评分明细或 E 级奖励表都不是全局零收益。
export function noSettlementRewards(panel: string) {
  const grade = /(?:综合评价|综合评级)\s*[:：]\s*([A-Z]+)(?![A-Za-z/])/.exec(panel)
    ?? /^[ \t>·-]*评级\s*[:：]\s*([A-Z]+)(?![A-Za-z/])/m.exec(panel);
  return grade?.[1] === 'E' || /(?:本次|本轮|结算)(?:无奖励|不发放奖励)|(?:全部|结算|本次)奖励\s*[:：]\s*(?:无|0)(?![\d.,])|^\s*(?:无奖励|零收益|E级.{0,12}(?:无奖|不发放奖励))[。！]?\s*$/m.test(panel);
}

const zeroField = /(?:^|[\s，,；;｜|·【>])(?:获得)?(货币|乐园币|灵魂钱币|魂币|自由属性点|普通属性点|真实属性点|属性点|黄金技能点|技能点|潜能点)\s*[:：]\s*(?:[+＋]?0+(?:\.0+)?|无|不发放)(?=$|[\s，,；;。｜|（(】]|乐园币|灵魂钱币|魂币|点)/g;
const point = /(\bcharacter\.B1\.(?:realAttrPoints|attrPoints)|黄金技能点|技能点|\bpp(?:\.B1)?)\s*\+=\s*(\d+)/g;

/** 只处理正式结算的入账副本。零收益不清空旧余额，也不更动扣款、消费和普通回合。 */
export function settlementRewards(text: string) {
  const card = /<世界结算>([\s\S]+?)<\/世界结算>/.exec(text);
  if (!card || /<system-warning\b/i.test(text)) return text;
  // 仅在结算卡内归一同义字段，再走原有币种、冲突和零收益核对。正文和玩家存档保留原文。
  const canonical = card[1].replace(/获得货币(?:总计|合计)(?=\s*\*{0,2}\s*[:：])/g, '获得货币');
  // 让“乐园币 +4,600 点”和“4,600 乐园币”共用同一套去重、币种与零收益保护。
  text = text.replace(card[0], () => ('<世界结算>' + canonical + '</世界结算>').replace(/(获得货币\s*\**\s*[:：]\s*\**\s*)(乐园币|灵魂钱币|魂币)\s*\+?\s*((?:\d{1,3}(?:,\d{3})+|\d+))(?![\d.,])\s*点?/g,
    (_, prefix, unit, n) => prefix + n + ' ' + unit));
  const panel = canonical.replace(/\*/g, '');
  const none = noSettlementRewards(panel);
  const final = panel.split('【最终清算】').at(-1)!;
  const zero = new Set(Array.from(final.matchAll(zeroField), m => m[1] === '魂币' ? '灵魂钱币' : m[1]));
  const noMoney = (key: string) => none || zero.has('货币') || zero.has(key === '魂币' ? '灵魂钱币' : key);
  // 货币面板可单独触发补发。若展示数据本身互相矛盾，无法判定最终金额，保留原回合。
  for (const [, amount, currency] of panel.matchAll(/获得货币\s*[:：]\s*([\d,]+)\s*(乐园币|灵魂钱币|魂币)/g))
    if (noMoney(currency) && Number(amount.replace(/,/g, '')) > 0)
      throw Error('世界结算同时声明零收益和正数货币，未发放奖励。');

  const profile = usePlayer.getState().profile;
  const low = attrCapForTier(profile.tier, profile.level) < 150 &&
    !Array.from(text.matchAll(/\bcharacter\.B1\.level\s*=\s*(\d+)/g)).some(m => Number(m[1]) >= 31);
  // 四阶前真实点会落入普通点余额。只有同额的同义授予才合并，不同金额及四阶后的独立余额各自保留。
  const seen = new Set<string>();
  const points = (row: string, key: string, value: string) => {
    if (Number(value) === 0) return row;
    const real = key === 'character.B1.realAttrPoints';
    const field = real ? '真实属性点' : key === 'character.B1.attrPoints' ? '普通属性点'
      : key.startsWith('pp') ? '潜能点' : key;
    if (none || zero.has(field) || (low && real && zero.has('普通属性点')) ||
        (field.endsWith('属性点') && (zero.has('属性点') || zero.has('自由属性点')))) return '';
    const id = (low && real ? '普通属性点' : field) + ':' + Number(value);
    if (seen.has(id)) return '';
    seen.add(id);
    return row;
  };
  // 旧版点数和升级解析器也会扫描清算面板里的算式。先核对 state，再清掉展示区的矛盾或重复算式。
  // 不对物品 JSON 的名称、备注等字符串做正则改写。
  const grants = (s: string) => s.replace(point, points).replace(/\bcharacter\.B1\.level\s*=\s*(\d+)/g,
    (row, n) => none && Number(n) > profile.level ? '' : row);
  const normalized = text.replace(/<state>([\s\S]*?)<\/state>/gi, (_, body: string) =>
    '<state>' + grants(body).replace(/^[ \t]*(?:currency\.)?(乐园币|灵魂钱币|魂币)[ \t]*\+=([^\r\n]+)/gm,
      (row, key, amount) => noMoney(key) && (parseStateNumber(amount) ?? 0) > 0 ? '' : row) + '</state>');
  return normalized.split(/(<state>[\s\S]*?<\/state>|<upstore>[\s\S]*?<\/upstore>|<edit>[\s\S]*?<\/edit>)/gi)
    .map((block, i) => {
      if (!(i % 2)) return grants(block);
      if (/^<state>/i.test(block) || (!none && !zero.size)) return block;
      for (const cmd of parseAllItemCommands(block).map(normalizeWalletItem)) {
        if (playerCurrencyGrantAmount(cmd) == null) continue;
        const type = transferCurrencyType(cmd.data.type, cmd.data.grade);
        if (type && type !== '当地货币' && noMoney(type)) block = block.replace(cmd.raw, '');
      }
      return block;
    }).join('');
}
