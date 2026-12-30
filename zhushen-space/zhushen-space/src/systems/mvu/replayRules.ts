import { partyRule, presenceRule } from './castScene';
import { npcRelationRule } from '../npcRelationRule';
import { currencyRule } from './localCurrency';
import { nextRingFieldsRule, questTimeRule } from './questTime';
import { paymentRules } from './tradePayment';
import { transferRule } from './tradeEvidence';
import { trimReplayRules } from './retiredFields';

// 仅转换旧存档自带的规则文本，保留当时的任务上限、锁定策略、世界状态和变量快照。
export function replayRules(rules: string) {
  rules = trimReplayRules(rules);
  // 旧回合按原路径重算时，也能把错误的实物购买改为有用途的服务支出。
  if (!rules.includes('{"类型":"服务支出"')) {
    rules = rules.replace(/(^  交易事件:\r?\n    type: array\r?\n    check:)(?=\r?$)/m, '$1\n' + paymentRules);
  }
  rules = rules.replace('若给截止时间，须为至少七天后的绝对世界时间。', questTimeRule)
    .replace('类型限消耗品、材料、凡物、重要物品、宝石、功法', '类型限消耗品、材料、工具、凡物、重要物品、宝石、功法')
    .replace(/已建档人物的交接由系统同步，勿再修改对方背包。三种均不填金额和货币。(?!\r?\n      - 从在场人物取得实物)/,
      '$&\n      - ' + transferRule)
    .replace('消耗 1 份对 /物品/编号/数量 用 delta -1，用尽 replace 为 0，不移除键。',
      '还有剩余对 /物品/编号/数量 用 delta（如 -1）。最后一件或整堆用尽只写 remove /物品/原编号，不带 value。')
    .replace('可附提示、时限及奖惩，沿用分环字段。', nextRingFieldsRule)
    .replace('关系用 B1:关系;C2:关系 格式，保留未变化关系。状态限 512 字符，关系限 240 字符。', npcRelationRule + '状态限 512 字符。')
    .replace(/在场用布尔值。正文明确本人离场[^\n]*?(?=确认死亡须正文点名)/, presenceRule)
    .replace(/队友不可直接离场。[^\n]*/, partyRule)
    .replace('本轮正文明确写出 _离场NPC 中某人本人重返现场时', '判定 _离场NPC 中某人本轮回到现场时');
  if (!/^  新增(?:任务|势力):$/m.test(rules)) return rules;
  return rules.replace(/\r\n/g, '\n')
    .replace('    type: 以已有 T_编号 为键的对象', '    type: 任务字典，按名称创建，按原编号更新')
    .replace(/\n  新增任务:\n    type: \|-\n      (\{名称: [^\n]+\})\[\]\n    check:/,
      '\n      - |-\n        新任务 value 格式 $1')
    .replace(/(\n  _势力归档:\n(?:    [^\n]+\n)+)  新增势力:\n    type: array\n    check:\n((?:      - [^\n]+\n?)+)/,
      (_, archive, additions) => '\n' + additions.trimEnd() + archive)
    .replaceAll('/新增任务/-', '/任务/任务名').replaceAll('/新增势力/-', '/势力/势力名')
    .replace('新增任务保持 []', '不创建任务').replace('作为新增任务的来源', '作为新任务的来源')
    .replace('新对象按各自规则 insert 到对应新增数组末尾', 'NPC、任务和势力按名称 insert 到对应字典，其他新条目按各组模板插入')
    .replace('进入任务世界首次遇到当地货币时填当地货币名，最多 16 字。只按实际收支更新当地货币为非负整数。', currencyRule);
}
