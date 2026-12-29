import { extractStateBlocks, stripStateBlocks } from './stateParser';

// 只接受本轮输出块中的完整行。没有信号、输出截断、混用多个信号时一律沿用原频率。
export const TURN_PLAN_RULE = '写完本轮全部剧情后，在已有 <state> 内另起一行写 evolve = 物品,主角。只列有变化或不确定要核查的类别，无上述变化写 evolve = 无。交付、拾取、领用、消耗或库存数量变化要列物品，主角天赋觉醒、进阶或效果改变要列主角。此行不替代数值、物品和状态指令。相同事件只写一次，不要在多个指令块重复记账。';
export const PRESENCE_RULE = '在同一个 <state> 内另起一行写 presence = C1:enter,C2:exit,C3:stay,C4:mention,C5:remote。只列本轮实际涉及的已有 NPC 编号，依次表示入场、离场、在场、仅提及或回忆、远程联系。无人写 presence = 无，新人物、同名或不确定写 presence = 待判。';

export function presenceSignal(raw: string): string | undefined {
  if ((raw.match(/<state\b/gi)?.length ?? 0) !== 1 || (raw.match(/<\/state>/gi)?.length ?? 0) !== 1) return;
  const blocks = extractStateBlocks(raw);
  if (blocks.length !== 1) return;
  const lines = blocks[0].split(/\r?\n/).filter(line => /^\s*presence\s*=/i.test(line));
  if (lines.length !== 1) return;
  const value = lines[0].slice(lines[0].indexOf('=') + 1).trim();
  return value.length && value.length <= 1024 ? value : undefined;
}

export type ManagedPhase = 'item' | 'player';
const keys: Record<string, ManagedPhase> = { 物品: 'item', 主角: 'player' };
const concerns: Record<ManagedPhase, RegExp> = {
  item: /送给|交付|交给|递给|饮[下用]|赠|消耗|损耗|使用|服下|吃掉|喝[下光掉]|取出|收起|拾|捡[到起走]|缴获|搜刮|领[取用到]|入[手库包]|到手|收入囊中|收进|装入|放入|购[得入]|买[下到]|卖[出掉]|兑换|发放|制成|打造|锻成|合成|开出|战利品|用[掉尽完]|耗尽|服用|吞下|吃下|损毁|上交|转交|交出|拿[走出到]|丢弃|接过|归还|换[装备]|装备|武器|防具|药[剂水]|卷轴|背包|钥匙|奖励|入账|收[获下到]|获得|得到|掉落|开箱|宝箱|材料|交易|金币|乐园币|钱币|魂币|购买|出售|支付|付款|扣除|耐久|(?:item|cur)\.|(?:create|consume|destroy|transfer|update|equip)Item\(|transferCurrency\(|[+-]\s*\d/i,
  player: /战斗|敌人|袭击|攻击|交手|挥[剑刀]|反击|闪避|发动|施法|受伤|伤[口害势]|流血|中毒|诅咒|异常|损失|消耗|死亡|昏迷|睡|休息|治疗|治愈|恢复|回复|增强|觉醒|突破|升级|进阶|升阶|晋级|演化|进化|蜕变|升[至到为]|提高[到至]|提升|(?:Lv\.?\s*\d+|[DSABC]级?)\s*(?:→|->|⇒|➡)\s*(?:Lv\.?\s*\d+|[DSABC])|天赋|技能|属性|称号|习得|学会|体力|血量|眩晕|加成|冷却|削弱|状态改变|技能点|变身|装备|穿上|脱下/i,
};

export function turnPlan(raw: string) {
  const blocks = extractStateBlocks(raw);
  const lines = blocks.flatMap(s => s.split(/\r?\n/)).filter(s => /^\s*evolve\s*=/i.test(s));
  if (lines.length !== 1 || /<世界结算>|<battle\b/i.test(raw) ||
      (raw.match(/<state\b/gi)?.length ?? 0) !== blocks.length) return;
  const value = lines[0].split('=').slice(1).join('=').trim().replace(/^["'](.*)["']$/, '$1');
  // 兼容旧提示词里的任务标记。任务已由杂项一并处理，不再单独排期。
  const names = value === '无' ? [] : value.split(/[,，、]/).map(s => s.trim()).filter(n => n !== '任务');
  if (names.some(n => !Object.hasOwn(keys, n))) return;
  const needed = new Set(names.map(n => keys[n]));
  const prose = stripStateBlocks(raw).replace(/<状态结算>[\s\S]*?<\/状态结算>/g, '');
  for (const k of Object.values(keys)) if (concerns[k].test(prose)) needed.add(k);
  if (/<(?:upstore|edit)\b|(?:currency|eq)\.|(?:乐园币|灵魂钱币|当地货币)\s*[-+]?=/i.test(raw)) needed.add('item');
  if (/(?:^|\s)(?:hp|mp|san|res|ca|rc|character\.B1\.(?:attrs|level|worldSource))\b/im.test(blocks.join('\n')) ||
      /<世界之源>|<击杀结算>|\b(?:add|de)(?:Talent|Trait)\s*\(\s*["']B1["']|\btrait\.(?:add|del)\s+B1\b/i.test(raw)) needed.add('player');
  return needed;
}

export function allowSkip(phase: ManagedPhase, plan: Set<ManagedPhase> | undefined,
  cfg?: { every?: number; read?: number }, frequency = 1) {
  return !!plan && !plan.has(phase) && (cfg?.every ?? 1) === 1 && (cfg?.read ?? 1) === 1 && frequency === 1;
}
