import { initialItemDetails } from './loadoutItemDetails';
import { generatedCombatStat } from './combatEquipment';
import { normalizeTier, realmFromLevel } from './derivedStats';
import type { ItemCategory } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { transferCurrencyType } from './transferCurrency';
import { useItems, normalizeGradeLabel, isResourcePseudoItem } from '../store/itemStore';
import { nameEq, useCharacters } from '../store/characterStore';
import { useNpc, defaultNpcRecord, isNpcId } from '../store/npcStore';
import { useFaction } from '../store/factionStore';
import { useTerritory } from '../store/territoryStore';
import { useTeam, type TeamRank } from '../store/adventureTeamStore';
import { usePlayer } from '../store/playerStore';
import { useSettings } from '../store/settingsStore';
import { resolveEquipSlot, isRetiredSlot } from './equipSlots';
import { transferOwnedItem, TransferRejected } from './ownedTransfer';
import { rethrowInStateTransaction } from './stateTransactionCore';
import { itemCreate, receivedItemEvent } from './ledger/itemCore';
import { playerUnmetRequirements } from './playerAttrs';
import { opOf, refOf, isBatchDup, newBatch, recordItem, currencyDupKey, isCurrencyApplied, itemPhaseRefsOfTurn, type ItemOp, type ItemEditResult, type LedgerCtx } from './ledger/itemLedger';

import { recordEvo, charRef, npcRef, charDigest, npcDigest, type EvoCtx, type EvoResult } from './ledger/evoLedger';
import { parseEditItems, parseEditChars, parseEditNpcs, parseEditFactions } from './editParser';
import { shouldBlockItemGrantedSkill } from './itemGrantedSkill';
import { normalizeSkillLevel } from './skillLevelNorm';

// 演化账本闸门相关件 re-export（App / stateApply 从 stateParser 统一拿，避免到处 import 子路径）
export { buildItemFeedback, purgeItemPhaseCurrency, detectUnregisteredCurrencyGains } from './ledger/itemLedger';
export { buildEvoFeedback, recordEvo } from './ledger/evoLedger';
export type { ItemEditResult, LedgerCtx } from './ledger/itemLedger';
export type { EvoResult, EvoCtx } from './ledger/evoLedger';
export { editToTerritoryText, editToTeamText } from './editParser';   // <edit> → 领地/团 透传合成 <upstore>

/* ════════════════════════════════════════════
   <state> 块 — 通用 key=value 变量更新
════════════════════════════════════════════ */

export interface StateUpdate {
  key: string;
  op: '=' | '+=' | '-=';
  value: string | number | boolean;
  raw: string;
}

export function extractStateBlocks(text: string): string[] {
  const re = /<state\b[^>]*>([\s\S]*?)<\/state>/gi;
  const blocks: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) blocks.push(m[1]);
  return blocks;
}

export function stripStateBlocks(text: string): string {
  return text
    .replace(/<state\b[^>]*>[\s\S]*?<\/state>/gi, '')
    .replace(/<state\b[^>]*>[\s\S]*$/i, '')
    .replace(/<upstore\b[^>]*>[\s\S]*?<\/upstore>/gi, '')
    .replace(/<upstore\b[^>]*>[\s\S]*$/i, '')
    .replace(/<edit\b[^>]*>[\s\S]*?<\/edit>/gi, '')
    .replace(/<edit\b[^>]*>[\s\S]*$/i, '')
    .replace(/<battle\b[^>]*\/>/gi, '')
    .replace(/<battle\b[^>]*>[\s\S]*?<\/battle>/gi, '')
    .replace(/<battle\b[^>]*>[\s\S]*$/i, '')
    .replace(/<tableEdit\b[^>]*>[\s\S]*?<\/tableEdit>/gi, '')   // 兼容旧对话，仅隐藏遗留指令
    .replace(/<tableEdit\b[^>]*>[\s\S]*$/i, '')                 // 截断流未闭合形态
    .replace(/<通讯[^>]*>[\s\S]*?<\/通讯>/gi, '')               // 📨 NPC主动来讯·意图块（inlineComm 阶段从 lastRawNarrative 消费；⚠中文标签不能用 \b——CJK 后词边界不成立）
    .replace(/<通讯[^>]*>[\s\S]*$/i, '')
    .trimEnd();
}

function parseLine(line: string): StateUpdate | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('#')) return null;

  const itemMatch = trimmed.match(/^item\.(add|remove|create|consume|equip|unequip|destroy)\s*=\s*(.+)$/i);
  if (itemMatch) {
    return { key: `item.${itemMatch[1].toLowerCase()}`, op: '=', value: itemMatch[2].trim(), raw: line };
  }

  // 支持中文变量、副职业和配方名。惰性匹配避免把无空格的 -= 吃进键名。
  const match = trimmed.match(/^([\w.\p{Script=Han}-]+?(?:::[\w.\p{Script=Han}-]+?)?)\s*([-+]?=)\s*([\s\S]*)$/u);
  if (!match) return null;

  const [, key, op, rawVal] = match;
  // 这些保留键由结算/货币专用通道处理，不能再经通用变量写一次。
  if (/^(?:(?:currency\.)?(?:乐园币|灵魂钱币|魂币|技能点|黄金技能点)|(?:当地|本地)货币(?:名称?)?|pp(?:\.B1)?)$/.test(key)) return null;
  const value = parseValue(rawVal.trim());
  if (value === undefined) return null;
  return { key, op: op as StateUpdate['op'], value, raw: line };
}

// 只允许一个完整数值。引号数和带注释的数也保留原操作符，绝不拼接备注里的数字。
export function parseStateNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const m = /^(['"]?)([+-]?(?:(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?|\.\d+))\1\s*(?:(?:#|\/\/).*|（.*）|\(.*\))?$/.exec(value.trim());
  if (!m) return undefined;
  const n = Number(m[2].replace(/,/g, ''));
  return Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER ? n : undefined;
}

function parseValue(s: string): StateUpdate['value'] | undefined {
  if (s === 'null' || s === '') return undefined;
  const quoted = /^(["'])(.*?)\1\s*(?:(?:#|\/\/).*|（.*）|\(.*\))?$/.exec(s);
  if (quoted) return quoted[2]; // 数字和布尔变量在写入时按定义转换，文本保留前导零
  const flag = /^(true|false)\s*(?:(?:#|\/\/).*|（.*）|\(.*\))?$/i.exec(s);
  if (flag) return flag[1].toLowerCase() === 'true';
  return parseStateNumber(s) ?? s;
}

export function parseStateBlock(blockContent: string): StateUpdate[] {
  return blockContent.split('\n').flatMap((line) => { const u = parseLine(line); return u ? [u] : []; });
}

export function parseAllStateUpdates(text: string): StateUpdate[] {
  return extractStateBlocks(text).flatMap(parseStateBlock);
}

/* ════════════════════════════════════════════
   <upstore> 块 — 物品 helper 函数指令
════════════════════════════════════════════ */

export type ItemCommandType =
  | 'createItem'
  | 'consumeItem'
  | 'destroyItem'
  | 'transferSpiritStones'  // 兼容旧预设
  | 'transferCurrency'      // 新货币指令
  | 'equipItem'
  | 'unequipItem'
  | 'updateItem'
  | 'updateItemQuantity'
  | 'transferItem';

export interface ItemCommand {
  type: ItemCommandType;
  data: any;
  raw: string;
  settlementChestId?: string;
  settlementStackId?: string;
}

export function extractUpstoreBlocks(text: string): string[] {
  const re = /<upstore\b[^>]*>([\s\S]*?)<\/upstore>/gi;
  const blocks: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) blocks.push(m[1]);
  return blocks;
}

/* 宽松 JSON 解析：容忍 AI 常见的非标准写法——**裸键(无引号)**、单引号字符串、尾随逗号。
   先按标准 JSON 试，失败再逐步放宽（给裸键补引号 / 单引号转双引号 / 去尾逗号）。都失败返回 undefined。
   注：裸键正则只匹配 { 或 , 之后紧跟的 ASCII 标识符，不会误伤中文字符串值里的全角「：，」。 */
export function lenientJsonParse(s: string): any {
  const quoteKeys = (x: string) => x.replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*):/g, '$1"$2"$3:');
  const stripTrailingCommas = (x: string) => x.replace(/,(\s*[}\]])/g, '$1');
  const candidates = [
    s,
    quoteKeys(s),
    stripTrailingCommas(quoteKeys(s)),
    stripTrailingCommas(quoteKeys(s.replace(/'/g, '"'))),
  ];
  for (const c of candidates) {
    try { return JSON.parse(c); } catch { /* 试下一种放宽方式 */ }
  }
  return undefined;
}

// 从 upstore 块中提取 helper 函数调用
// 格式: createItem({...}) / consumeItem({...}) 等
function parseUpstoreBlock(block: string): ItemCommand[] {
  const commands: ItemCommand[] = [];
  // 匹配 funcName({...}) 格式，支持嵌套大括号
  const re = /\b(createItem|consumeItem|destroyItem|transferSpiritStones|transferCurrency|equipItem|unequipItem|updateItem|updateItemQuantity|transferItem)\s*\((\{[\s\S]*?\})\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) {
    const type = m[1] as ItemCommandType;
    const data = lenientJsonParse(m[2]);
    if (data !== undefined) commands.push({ type, data, raw: m[0] });
    else console.warn('[Upstore] 解析失败:', m[0]);
  }
  // 兼容 AI（尤其轻量模型）把 updateItem 写成 XML 标签的情况：
  // <updateItem itemId="" name=""><affix><item>…</item></affix><effect><item>…</item></effect></updateItem>
  const xmlRe = /<updateItem\b([^>]*)>([\s\S]*?)<\/updateItem>/gi;
  let xm: RegExpExecArray | null;
  while ((xm = xmlRe.exec(block)) !== null) {
    const attrs = xm[1], inner = xm[2];
    const attr = (n: string) => new RegExp(`${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(attrs)?.[1];
    const itemId = attr('itemId'); const name = attr('name');
    const patch: Record<string, string> = {};
    // 每个子标签(affix/effect/combatStat…) → 字段；标签内可有多条 <item>，拼成一段文本
    const fieldRe = /<([a-zA-Z]\w*)>([\s\S]*?)<\/\1>/g;
    let fm: RegExpExecArray | null;
    while ((fm = fieldRe.exec(inner)) !== null) {
      const tag = fm[1]; if (tag === 'item') continue;
      const items = [...fm[2].matchAll(/<item>([\s\S]*?)<\/item>/g)].map((x) => x[1].trim()).filter(Boolean);
      const val = (items.length ? items.join(' ') : fm[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
      if (val) patch[tag] = val;
    }
    if ((itemId || name) && Object.keys(patch).length) commands.push({ type: 'updateItem', data: { itemId, name, patch }, raw: xm[0] });
  }
  return commands;
}

// 跨阶段凭据和批内去重必须看到相同的数值，避免两个带千分位的金额均被当成 NaN。
function normalizeTransferAmount(cmd: ItemCommand): ItemCommand {
  if ((cmd.type !== 'transferCurrency' && cmd.type !== 'transferSpiritStones') || typeof cmd.data?.amount !== 'string') return cmd;
  const amount = parseStateNumber(cmd.data.amount);
  return amount == null ? cmd : { ...cmd, data: { ...cmd.data, amount } };
}

export function parseAllItemCommands(text: string): ItemCommand[] {
  return [...extractUpstoreBlocks(text).flatMap(parseUpstoreBlock), ...parseEditItems(text)].map(normalizeTransferAmount);
}

/* ════════════════════════════════════════════
   将 ItemCommand 应用到 itemStore
════════════════════════════════════════════ */

/* ── NPC 物品 owner 解析器 ──
   物品管理阶段经常给 NPC 物品编一个"幻觉ID"（如 C22），与NPC 演化分配的真实ID（如 C1）对不上，
   导致同一 NPC 分裂成"基础信息"和"装备"两张卡。这里把未知/空壳 owner 重定向到真实在场 NPC。
   由 App 在挂载时注入。 */
let npcOwnerResolver: ((owner: string) => string) | null = null;
export function setNpcOwnerResolver(fn: ((owner: string) => string) | null): void {
  npcOwnerResolver = fn;
}
function resolveOwner(owner: string): string {
  if (owner === 'B1' || !npcOwnerResolver) return owner;
  try { return npcOwnerResolver(owner) || owner; } catch { return owner; }
}

/* 角色成长「点数」（属性点 / 真实属性点 / 技能点 / 黄金技能点 / 潜能点）只能在「世界结算」(玩家输入【结算任务】)
   由结算路径发放：属性点·真实属性点 → 主角演化 applyPlayerProfileCommands；技能点·黄金技能点·潜能点 → <state> 结算门控。
   物品演化阶段的 transferSpiritStones 绝不发放它们——AI 若在此误发，一律忽略（防越过结算门槛、防被错塞进乐园币）。*/
function isProgressionPointGrade(raw: unknown): boolean {
  const s = String(raw ?? '').trim();
  if (!s) return false;
  return s.includes('属性点') || (s.includes('属性') && s.includes('点'))
      || s.includes('技能点')   // 含「黄金技能点」
      || s.includes('潜能');     // 潜能点
}

/* ── 奖励预告守卫（代码护栏·治「正文只是奖励预告、货币却真加了」）─────────────────
   正文里的「🎁奖励预告 / 奖励预览」是任务奖励的**预告、未发放**；AI 却常据此发 transferCurrency 提前入账。
   这里从含"奖励预告/预览"的行抽出货币金额，拦掉与之**金额匹配**的货币指令——结算回合(【结算任务】/世界结算)放行。
   与提示词规则「奖励预告不算入手」双管（用户要求代码可校验，不靠纯提示词）。*/
const REWARD_PREVIEW_LINE = /奖励\s*[预預]\s*(告|览|報|报|覽)/;
// "真到手"语境：击杀奖励/开宝箱/猩红卡片/掉落/成交/领取… 这些是**当场真入账**，绝不能当预告拦。
const REAL_ACQUIRE = /获得|得到|得了|到手|到账|入账|收入囊中|开出|开箱|宝箱|翻开|翻出|抽到|掉落|爆出|缴获|击杀|斩杀|杀死|讨伐|清剿|赏金|悬赏|成交|卖出|卖给|售出|兑换|领取|拿到|捡到|发放|已发|结算|卡片|卡牌|奖励到手|收入/;
const CUR_AMT_RE = /(乐园币|魂币|灵魂钱币|灵魂币|乐园货币)\s*[+＋]?\s*(\d[\d,]*)/g;
function scanCurrencyAmounts(line: string, into: Set<number>): void {
  CUR_AMT_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CUR_AMT_RE.exec(line))) { const n = Number(String(m[2]).replace(/,/g, '')); if (n > 0) into.add(n); }
}
/** 只在"奖励预告/预览"行出现的货币金额（纯预告候选）。 */
export function previewRewardCurrencyAmounts(raw: string): Set<number> {
  const out = new Set<number>();
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) if (REWARD_PREVIEW_LINE.test(line)) scanCurrencyAmounts(line, out);
  return out;
}
/** 出现在"真到手"语境（击杀/开箱/卡片/掉落/成交/领取…·非预告行）的货币金额——这些是当场真入账，放行。 */
export function realAcquiredCurrencyAmounts(raw: string): Set<number> {
  const out = new Set<number>();
  if (!raw) return out;
  for (const line of raw.split(/\r?\n/)) {
    if (REWARD_PREVIEW_LINE.test(line)) continue;   // 预告行不算"真到手"
    if (REAL_ACQUIRE.test(line)) scanCurrencyAmounts(line, out);
  }
  return out;
}
// 开箱等回复会用 createItem 表示一笔收入。预告、收据和最终写入共用同一份币种、持有者与数量。
// 不在 parseAllItemCommands 改类型，保留原始指令给 NPC 归属校验及物品编辑预览。
export function normalizeWalletItem(cmd: ItemCommand): ItemCommand {
  if (cmd.type !== 'createItem') return cmd;
  const data = cmd.data ?? {};
  const item = data.item ?? data;
  const name = String(item['1'] ?? item.name ?? '').trim();
  if (!isResourcePseudoItem({ name }) || /技能点|潜能点|进阶点|属性点/.test(name) ||
      resolveOwner(data.owner ?? item.owner ?? 'B1') !== 'B1') return cmd;
  return { ...cmd, type: 'transferCurrency', data: {
    to: 'B1', type: transferCurrencyType(name) ?? name, amount: parseStateNumber(item['5'] ?? item.quantity),
    reason: data.reason ?? data.note ?? item.reason ?? item.note, eventId: data.eventId ?? item.eventId,
  } };
}
/** 缺省为入账。仅明确从 B1 转出才支出，自己转给自己或他人间往来不影响玩家。 */
export function playerCurrencyDirection(d: { from?: unknown; to?: unknown }) {
  if (d.from == null && d.to == null) return 1;
  return Number(d.to === 'B1') - Number(d.from === 'B1');
}
/** 一条物品指令若是「给主角入账货币」，返回其金额（正数）；否则 null。覆盖全部货币向量：
   transferCurrency / transferSpiritStones / currency 命令，以及 createItem 一个货币名（前端会折算进钱包）。 */
export function playerCurrencyGrantAmount(original: ItemCommand): number | null {
  const cmd = normalizeWalletItem(original);
  const d = (cmd.data ?? {}) as Record<string, unknown>;
  if (cmd.type === 'transferCurrency' || cmd.type === 'transferSpiritStones') {   // 二者 opOf 归一到 'currency' op·是货币入账的唯一命令类型
    const amt = parseStateNumber(d.amount);
    return playerCurrencyDirection(d) === 1 && amt != null && amt > 0 && Number.isSafeInteger(amt) &&
      !isProgressionPointGrade(d.type ?? d.grade) ? amt : null;
  }
  return null;
}
/** 从物品指令里剔除「与奖励预告金额匹配的货币入账」（非结算回合）。返回过滤后指令 + 拦截数。 */
export function stripPreviewRewardCurrency(raw: string, cmds: ItemCommand[]): { cmds: ItemCommand[]; blocked: number } {
  if (!Array.isArray(cmds) || cmds.length === 0) return { cmds, blocked: 0 };
  if (/【结算任务】|世界结算|<世界结算>/.test(raw)) return { cmds, blocked: 0 };   // 结算回合正常发放奖励
  const preview = previewRewardCurrencyAmounts(raw);
  if (preview.size === 0) return { cmds, blocked: 0 };
  const acquired = realAcquiredCurrencyAmounts(raw);
  // 只拦「纯预告」金额：在预告里、但本回合并无"击杀/开箱/卡片/掉落/成交/领取…"真到手语境。
  const blockable = new Set([...preview].filter((n) => !acquired.has(n)));
  if (blockable.size === 0) return { cmds, blocked: 0 };
  let blocked = 0;
  const kept = cmds.filter((cmd) => {
    if (transferCurrencyType(cmd.data?.type, cmd.data?.grade) === '当地货币') return true;
    const amt = playerCurrencyGrantAmount(cmd);
    if (amt != null && blockable.has(amt)) {
      blocked++;
      console.warn(`[货币] 拦截奖励预告的提前发放：+${amt}（本回合仅"奖励预告"、无真到手·任务未结算；指令类型 ${cmd.type}。击杀/开箱/卡片等真入账不受影响）`);
      return false;
    }
    return true;
  });
  return { cmds: kept, blocked };
}

/* 可堆叠分类：同名消耗类物品应累加数量而非生成重复条目（装备/法宝/特殊物等"唯一物"不堆叠，
   它们各自有独立的攻防/耐久/杀敌数等，不能合并）。修复"不同回合获得的同名消耗品堆成一堆重复条目"。*/
const STACKABLE_CATS = new Set<ItemCategory>(['消耗品', '材料', '凡物', '丹药', '灵药', '符箓']);
function isStackableCat(rawCategory?: string): boolean {
  return STACKABLE_CATS.has(normalizeCategory(String(rawCategory ?? '')));
}
/* 在 list 中找到一件「同名 + 同（归一化）分类 + 未装备」的可堆叠物品，用于累加数量去重 */
function findStackTarget(list: any[], name: string, rawCategory: string): any | null {
  if (!isStackableCat(rawCategory)) return null;
  const cat = normalizeCategory(rawCategory);
  const key = normName(name);
  if (!key) return null;
  return (list ?? []).find(
    (it) => !it.equipped && normName(it.name) === key && normalizeCategory(String(it.category)) === cat,
  ) ?? null;
}

/* 外观兜底：AI 没填 appearance(生图依据)时，用已有字段合成一段非空视觉描述，杜绝详情页「外观空白」。
   AI 写了就用 AI 的（提示词已强制逐部件描写）；没写才退化成「品质·类型「名」：简介」基本款，至少给生图一个依据。*/
function synthAppearance(item: any, name: string, category: string, grade: string): string {
  const cur = String(item?.appearance ?? '').trim();
  if (cur) return cur;
  const g = String(grade ?? '').trim();
  const c = (String(category ?? item?.subType ?? '').trim()) || '物品';
  const base = `${g ? g + '品质·' : ''}${c}「${name}」`;
  const intro = String(item?.intro ?? item?.desc ?? '').trim();
  return (intro ? `${base}：${intro}` : base).slice(0, 200);
}

/* 删除原因归类（供「最近删除」展示"为什么删"）：
   - consumeItem 消耗殆尽 → 一律 used（被使用/消耗）
   - destroyItem → 按 AI 给的 reason 关键词分 used / broken，缺省 broken（损坏·丢弃·失去）
   reason 优先用 AI 原话，缺则按类型合成一句。 */
function classifyDeletion(cmd: 'consume' | 'destroy', rawReason?: unknown): { kind: 'used' | 'broken'; reason: string } {
  const r = String(rawReason ?? '').trim();
  if (cmd === 'consume') return { kind: 'used', reason: r || '使用后消耗殆尽' };
  const usedKw = /使用|用掉|用尽|用完|喝|吃|服用|服下|开启|打开|激活|启动|引爆|点燃|消耗|耗尽|释放|投掷|掷出|抛出|扔出/;
  const kind: 'used' | 'broken' = r && usedKw.test(r) ? 'used' : 'broken';
  return { kind, reason: r || (kind === 'used' ? '使用后消失' : '损坏 / 丢弃 / 失去') };
}

/* ── 物品演化底层重构 · 第0期「单一闸门」──
 * 所有物品指令都从这里过：① 同批次精确去重 → ② 闸门预检(解析目标到稳定 id / 拦截重复创建 / 定位失败)
 * → ③ 应用（解析到的 id 已注入指令，applyOneItemCommand 据此确定性命中，不再二次模糊匹配）→ ④ 记账本。
 * 每条返回结构化结果(ItemEditResult)，调用方可据失败项回喂 AI 自纠(buildItemFeedback)。
 * 旧调用方只传 commands 即可（ctx 缺省 auto），返回值可忽略——行为向后兼容。 */
export function applyItemCommands(
  commands: ItemCommand[],
  ctx: LedgerCtx = { source: 'auto', turn: useItems.getState().itemTurn },
): ItemEditResult[] {
  const results: ItemEditResult[] = [];
  if (commands.length === 0) return results;
  // 同一批内：装备类 name|品级 → 首个 NPC 持有者，用于拦截「同一件装备被复制发给多个 NPC」(如玩家给一个队友买套装、AI 却塞进每个人包里)
  const npcEquipDupCtx = new Map<string, string>();
  const batch = newBatch();
  for (const original of commands) {
    const cmd = normalizeWalletItem(normalizeTransferAmount(original));
    const op = opOf(cmd.type);
    const ref = refOf(cmd);
    try {
      // ① 同批次精确重复（解析/复读把同一条逻辑指令出现两次）→ 跳过
      if ((op !== 'currency' || Number.isSafeInteger(cmd.data?.amount)) && isBatchDup(batch, cmd)) {
        recordItem(ctx, op, ref, 'dup', '同批次重复指令');
        results.push({ ok: true, op, ref, skipped: true, reason: 'dup' });
        continue;
      }
      // ② 闸门预检
      const pre = preflightItemEdit(cmd, op, ctx);
      if (pre.decision === 'skip') {
        recordItem(ctx, op, ref, 'dup', pre.detail, pre.uid);
        results.push({ ok: true, op, ref, skipped: true, reason: 'dup', uid: pre.uid, detail: pre.detail });
        continue;
      }
      if (pre.decision === 'fail') {
        recordItem(ctx, op, ref, 'fail', pre.detail);
        results.push({ ok: false, op, ref, reason: op === 'currency' ? 'invalid' : 'not_found', detail: pre.detail, nearest: pre.nearest });
        continue;
      }
      // ③ 应用（每条都取最新状态：否则同一批里第2条 createItem 看不到第1条刚加的物品）
      applyOneItemCommand(pre.cmd ?? cmd, useItems.getState(), npcEquipDupCtx);
      recordItem(ctx, op, ref, 'applied', undefined, pre.uid);
      results.push({ ok: true, op, ref, uid: pre.uid });
    } catch (e) {
      if (!(e instanceof TransferRejected)) rethrowInStateTransaction(e);
      const detail = e instanceof Error ? e.message : String(e);
      recordItem(ctx, op, ref, 'error', detail);
      results.push({ ok: false, op, ref, reason: 'error', detail });
      console.warn('[Item] 应用指令失败:', cmd, e);
    }
  }
  return results;
}

interface Preflight { decision: 'apply' | 'skip' | 'fail'; cmd?: ItemCommand; uid?: string; detail?: string; nearest?: string; }

/** 取某持有者的背包（B1=玩家，其余=对应 NPC 的持有物）。*/
function bagOf(owner: string): any[] {
  if (owner === 'B1') return useItems.getState().items;
  return (useNpc.getState().npcs[owner]?.items as any[]) ?? [];
}

/** 失败反馈用：返回 bag 里"最接近"查询的一个名字（含/被含优先，否则首个），无则 undefined。*/
function nearestItemName(bag: any[], query?: string): string | undefined {
  const q = normName(query);
  if (!q || !bag?.length) return undefined;
  const hit = bag.find((it) => { const k = normName(it.name); return k && (k.includes(q) || q.includes(k)); });
  return (hit ?? bag[0])?.name;
}

/** 非堆叠唯一物近似同物判重（供创建闸门"拦截重复创建"·装备/法宝/重要物品/宝箱/任务物品等）：同名(归一去装饰) + 品级宽松吻合 → 视为重复。
    effect/combatStat 不再作硬性条件——AI 重提同一件物品时描述/效果每次都变，若要求全等会漏判成"新物"→重复生成(治"提一下就多两把·月影残心×3"、"重要物品跨阶段各建一次重复两把")。
    名多为专有名词，同名即同物；品级宽松(任一空或互相包含)区分「金色 vs 金色·顶级」(同物·判重)与「金色 vs 红色」(升级·放行)。
    本判定只用于 skip(不新建·不删物)，非破坏性、误判风险低。*/
function findIdenticalItem(bag: any[], name: string, grade: string, _effect: string, _combatStat: string): any | null {
  const n = normName(name), g = normName(grade);
  if (!n) return null;
  return (bag ?? []).find((it) => {
    if (normName(it.name) !== n) return false;
    const ig = normName(it.gradeDesc);
    return !g || !ig || ig === g || ig.includes(g) || g.includes(ig);   // 品级宽松包含
  }) ?? null;
}

/* 宽松同名（保守版·只到"包含/核心名相等"为止，**不做相似度猜测**）：判断"这件是不是刚才那件"。
   与 fuzzyFindItem 的区别：那里最后一轮用 bigram 相似度兜底（"破损铁剑"≈"破损铁盾" 能到 0.5），
   用在**补建**判定上一旦误判就是**物品凭空少一件**，故这里只认三种确定性关系：
     ① 归一化后全等（"【月影残心】" = "月影残心"）
     ② 一方包含另一方（"暗金·裂空战刃" ⊃ "裂空战刃"、"次级止血喷雾" ⊃ "止血喷雾"）
     ③ 核心名（再去 的/之/型/款/版）全等 */
function looseSameName(a?: string, b?: string): boolean {
  const x = normName(a), y = normName(b);
  if (!x || !y || x.length < 2 || y.length < 2) return false;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  const cx = coreName(a), cy = coreName(b);
  return cx.length >= 2 && cx === cy;
}

/* ── 延后建物对账·补建前的「是不是已经有了」判定（只服务 App.reconcileDeferredCreates，不参与常规创建闸门）──
 * 病根：正文的 createItem 被 deferItemCreate 摘走、交物品阶段独占建；而物品阶段落地的那件**通常被润色过**
 *   （补前缀"暗金·"、品级从"精良"改写成"绿色"、分类从"重要物品"改成"特殊物品"），于是回头补建时
 *   创建闸门的严格判重（findIdenticalItem＝同名 + 品级互相包含）判不出重复 → 按正文原指令又建了一条
 *   **只有名字/分类/品级、没有攻防词缀评分简介的空壳** ⇒ 用户看到的「同一件物品两条，一条有详细信息、一条没有」。
 * 三道判定（命中任一 → 不补建，返回原因串；否则返回 null 照常补建）：
 *   ① 设施已发放物：本回合开箱/合成已确定性入库（物品阶段用 suppressCreateNames 拦过，这里必须**同口径**拦，
 *      否则被拦掉的那条正好由本对账原样补出来，等于绕过护栏）。
 *   ② 账本：本回合物品阶段已对宽松同名的引用 create/入账/改数量过 —— 货币伪物品（乐园币/魂币）靠这道防**重复入账**
 *      （它们走 adjustCurrency，背包里查不到，只有账本看得见）。
 *   ③ 唯一物（非可堆叠）：玩家或**任一 NPC** 身上已有宽松同名的一件 —— 与 itemWatchdog.existsSomewhere 同口径：
 *      东西只要已经在某人身上就是"物品阶段接住了"，绝不再补一份（防刷）。
 *      可堆叠物**不走**这道：它靠数量累加，背包里本来就可能有同名旧存货，误判会吞掉这次真捡到的数量。 */
export function deferredCreateSkipReason(
  cmd: ItemCommand,
  opts?: { suppressNames?: string[]; turn?: number },
): string | null {
  if (cmd.type !== 'createItem') return null;
  const d: any = cmd.data ?? {};
  const item = d.item ?? d;
  const name = String(item['1'] ?? item.name ?? '').trim();
  if (!name) return null;                                   // 无名指令交由 applyOneItemCommand 自行忽略
  // ① 设施已发放物
  for (const raw of opts?.suppressNames ?? []) {
    if (looseSameName(raw, name)) return `本回合已由设施(开箱/合成)确定性发放「${raw}」`;
  }
  // ② 物品阶段本回合已落地过同名引用（货币也走这道）
  if (opts?.turn != null) {
    const hit = itemPhaseRefsOfTurn(opts.turn).find((r) => looseSameName(r, name));
    if (hit) return `物品阶段本回合已处理「${hit}」`;
  }
  // ③ 唯一物已在玩家/任一 NPC 身上
  if (isResourcePseudoItem({ name })) return null;          // 货币伪物品只认账本，查不到就照常入账（宁可漏防、不吞钱）
  if (isStackableCat(String(item['2'] ?? item.category ?? ''))) return null;   // 可堆叠靠数量累加，不在此拦
  const everywhere = [
    ...useItems.getState().items,
    ...Object.values(useNpc.getState().npcs).flatMap((r: any) => r.items ?? []),
  ];
  const exist = everywhere.find((it: any) => looseSameName(it?.name, name));
  if (exist) return `已存在近似同物「${exist.name}」`;
  return null;
}

/** 闸门预检：按操作类型解析目标到稳定 id / 拦截重复创建 / 定位失败。
 *  - apply：可应用（cmd 可能被替换成"已注入解析 id+准确名"的版本，uid=解析到的实例 id）
 *  - skip ：重复创建，跳过（uid=已存在那件的 id）
 *  - fail ：目标定位失败，跳过且回喂 AI（nearest=最接近项） */
function preflightItemEdit(cmd: ItemCommand, op: ItemOp, ctx?: LedgerCtx): Preflight {
  const d: any = cmd.data ?? {};
  switch (op) {
    case 'currency': {
      // 跨阶段双计去重：同回合同 (币种|金额|原因) 已发放过 → 跳过（防正文+物品阶段把同一笔奖励发两遍）。
      const amount = parseStateNumber(d.amount);
      if (amount == null || !Number.isSafeInteger(amount) || amount <= 0) return { decision: 'fail', detail: '转账金额必须为正整数' };
      if (isProgressionPointGrade(d.type ?? d.grade)) return { decision: 'fail', detail: '成长点数只在结算发放' };
      const direction = playerCurrencyDirection(d);
      if (!direction) return { decision: 'fail', detail: '转账未涉及玩家或收付双方相同' };
      const currency = transferCurrencyType(d.type, d.grade);
      if (!currency) return { decision: 'fail', detail: '币种未知或冲突，请写明正确的币种' };
      if (currency === '当地货币') {
        if (d.to !== 'B1' && d.from !== 'B1') return { decision: 'fail', detail: '当地货币需明确主角收付方向' };
        const next = useMisc.getState().localCurrency + direction * amount;
        if (next < 0 || !Number.isSafeInteger(next)) return { decision: 'fail', detail: '当地货币余额不足或金额越界' };
      }
      const key = direction > 0 ? currencyDupKey(currency, amount, d.reason) : null;
      if (key && ctx && isCurrencyApplied(ctx.turn, key)) {
        return { decision: 'skip', uid: key, detail: '本回合已发放同款货币（防跨阶段双计）' };
      }
      return { decision: 'apply', uid: key ?? undefined };
    }
    case 'create': {
      const item = d.item ?? d;
      const owner = resolveOwner(d.owner ?? item.owner ?? 'B1');
      const name = String(item['1'] ?? item.name ?? '').trim();
      if (!name) return { decision: 'apply' };                       // 名缺失交由 applyOneItemCommand 兜底/忽略
      if (cmd.settlementChestId && owner === 'B1') {
        const bag = useItems.getState();
        const prior = [...bag.items, ...bag.personalVault].find(it => it.settlementChestId === cmd.settlementChestId);
        if (prior) return { decision:'skip', uid:prior.id, detail:'本次旅程的宝箱已入库' };
        return { decision:'apply' };
      }
      if (cmd.settlementStackId && owner === 'B1') {
        if (receivedItemEvent(cmd.settlementStackId)) return { decision:'skip', detail:'本次旅程的兑换或勋章已入库' };
        return { decision:'apply' };
      }
      if (owner === 'B1' && useItems.getState().personalVault.some(it=>it.name===name) &&
        !/获得|掉落|奖励|拾取|购买|赠予|新制|缴获/.test(String(item.acquisition ?? d.reason ?? '')))
        return { decision: 'fail', detail: '同名物品已封存，需要本轮新获得的依据' };
      if (isResourcePseudoItem({ name })) return { decision: 'fail', detail: '成长点数与 NPC 货币不能作为玩家物品发放' };
      const cat = String(item['2'] ?? item.category ?? '');
      // 只放行「可堆叠类」（消耗品/材料…靠 store 堆叠累加数量去重）；其余**唯一物**——装备/法宝**以及重要物品/宝箱/任务物品**——一律走判重闸门。
      // 修「重要物品/宝箱跨阶段(正文 upstore + 物品演化阶段)各建一次→重复两把」：旧代码 `!isEquippable` 把非装备的唯一物也漏放行了，与注释本意(仅放行可堆叠)不符。
      if (isStackableCat(cat)) return { decision: 'apply' };
      const grade = String(item['3'] ?? item.grade ?? item.gradeDesc ?? item.quality ?? '');
      const dup = findIdenticalItem(
        bagOf(owner), name, grade,
        String(item['4'] ?? item.effect ?? ''),
        String(item.combatStat ?? item.attack ?? item.defense ?? ''),
      );
      if (dup) return { decision: 'skip', uid: dup.id, detail: `已存在近似同物「${dup.name}」(${owner})，拦截重复创建` };
      return { decision: 'apply' };
    }
    // 持有者相关、apply 阶段支持 NPC 的：consume/destroy/equip/unequip
    case 'consume':
    case 'destroy':
    case 'equip':
    case 'unequip': {
      const owner = resolveOwner(d.owner ?? 'B1');
      const givenName: string | undefined = d.name ?? d['1'] ?? d.itemName;
      const bag = bagOf(owner);
      const found = pickTargetItem(bag, d.itemId, givenName);
      if (!found) {
        return { decision: 'fail', detail: `未在${owner === 'B1' ? '背包' : owner + ' 储存'}定位到目标`, nearest: nearestItemName(bag, givenName ?? d.itemId) };
      }
      if (op === 'consume' || op === 'destroy') {
        if (found.locked) return { decision: 'fail', detail: '目标物品已锁定' };
        const qty = Number(d.quantity ?? 1);
        if (op === 'consume' && (!Number.isSafeInteger(qty) || qty < 1 || qty > (found.quantity ?? 1))) {
          return { decision: 'fail', detail: '消耗数量无效或超过当前库存' };
        }
      }
      return { decision: 'apply', cmd: { ...cmd, data: { ...d, itemId: found.id, name: found.name } }, uid: found.id };
    }
    // apply 阶段仅支持主角(B1)的：updateItem/updateItemQuantity
    case 'update':
    case 'updateQty': {
      const givenName: string | undefined = d.name ?? d['1'] ?? d.itemName;
      const bag = useItems.getState().items;
      const found = pickTargetItem(bag, d.itemId, givenName);
      if (!found) {
        return { decision: 'fail', detail: '背包未定位到要更新的物品', nearest: nearestItemName(bag, givenName ?? d.itemId) };
      }
      return { decision: 'apply', cmd: { ...cmd, data: { ...d, itemId: found.id, name: found.name } }, uid: found.id };
    }
    case 'transfer':
      // 由转移函数严格核对来源、收方及物品，禁止自动重定向、模糊匹配。
      return { decision: 'apply', uid: d.itemId };
    default:
      return { decision: 'apply' };  // currency / other：无目标可解析，直接应用（同批次去重已在上游处理）
  }
}

/** 校验/归一「攻防字段 combatStat」的机器可读性（确定性·无 API）：
 *  ① 全角数字 ０-９ → 半角、全角范围/分隔符归一，让 derivedStats.parseCombatStat 读得出；
 *  ② 装备类给了 combatStat 却不含任何半角数字（中文数字「八十」/纯文字）→ parseCombatStat 读不出、
 *     会静默回退按品级估算（卡面写明的攻防被忽略）→ 打 warn 让 F12 可见。不擅自改写文字、不丢数据。*/
function sanitizeCombatStat(raw: any, ctx: { name?: string; category?: string }): any {
  if (raw == null) return raw;
  const s = String(raw)
    .replace(/[０-９]/g, (d) => '0123456789'['０１２３４５６７８９'.indexOf(d)])
    .replace(/[～〜]/g, '~').replace(/／/g, '/').replace(/　/g, ' ');
  if (s.trim() && isEquippable(ctx.category) && !/\d/.test(s)) {
    console.warn(`[Item] combatStat 机器不可读（无阿拉伯数字，derivedStats 将回退品级估算、卡面攻防被忽略）：「${ctx.name ?? ''}」combatStat="${s}"——应写「攻击力/防御力 + 阿拉伯数字」`);
  }
  return s;
}

function applyOneItemCommand(cmd: ItemCommand, store: any, npcEquipDupCtx?: Map<string, string>): void {
  const { type, data } = cmd;

  switch (type) {
    case 'createItem': {
      // 对账会复用正文延后的原指令。字段清洗只改副本，回滚后仍可按原文重试。
      const item = { ...(data.item ?? data) };
      // 防御：AI 偶把对象塞进本该是字符串的字段（如 effect:{name,effect}），渲染时会触发 React 整页崩。强制字符串化可显示字段。
      for (const k of ['1', '2', '4', 'name', 'gradeDesc', 'quality', 'effect', 'appearance', 'acquisition', 'notes', 'origin', 'subType', 'combatStat', 'attack', 'defense', 'durability', 'requirement', 'affix', 'activeEffect', 'activeDuration', 'score', 'intro', 'killCount', 'category']) {
        const v = (item as any)[k];
        if (v != null && typeof v !== 'string' && typeof v !== 'number') {
          (item as any)[k] = typeof v === 'object' ? String((v as any).name ?? (v as any).text ?? (v as any).desc ?? (v as any).value ?? JSON.stringify(v)) : String(v);
        }
      }
      const owner: string = resolveOwner(data.owner ?? item.owner ?? 'B1');

      if (!item['1'] && !item.name) break;
      const name: string = item['1'] ?? item.name ?? '未知物品';

      // 合法的货币已在预检前转换为转账，字段清洗后也不允许把资源建成物品。
      if (isResourcePseudoItem({ name })) break;

      // 品级收敛（一物一档·纯前端护栏）：剥技能品级词 + 折叠「紫色/史诗」复合品级，评分优先定档
      const rawGrade = item['3'] ?? item.grade ?? item.gradeDesc ?? item.quality ?? '';
      const ng = normalizeGradeLabel(rawGrade, { score: item.score, grade: (item.numeric as any)?.grade });
      if (ng.changed) console.log(`[Item] 品级收敛: 「${rawGrade}」→「${ng.grade}」(${name})`);
      const normGrade = ng.grade;
      // 基值只为新物品补一次。不能因持有者升级或重复下发同 ID 而重算旧装备。
      const combatStatFor = (cat: string) => {
        const supplied = [item.combatStat, item.attack, item.defense].find(v => v != null && String(v).trim());
        if (supplied != null) return sanitizeCombatStat(supplied, { name, category: cat });
        const id = item['0'] ?? item.id;
        if (owner === 'B1' && id) {
          const existing = useItems.getState().items.find(it => it.id === id && it.name === name);
          if (existing) return existing.combatStat;
        }
        if (cat !== '武器' && cat !== '防具') return undefined;
        const prof = usePlayer.getState().profile;
        const tier = owner === 'B1' ? normalizeTier(prof.tier) || realmFromLevel(prof.level)
          : useNpc.getState().npcs[owner]?.realm || '';
        return generatedCombatStat(tier, cat, normGrade || String(item.numeric?.grade ?? ''),
          [name, item.subType ?? item.subtype, item['4'] ?? item.effect].join(' '), item.score);
      };

      // 非玩家物品 → 写入 NPC 持有物而非玩家背包
      if (owner !== 'B1') {
        const npcStore = useNpc.getState();
        // 确保 NPC 记录存在（用于在 NPC 面板显示）
        if (!npcStore.npcs[owner]) {
          npcStore.upsertNpc(owner, defaultNpcRecord(owner));
        }
        const npcQty = parseInt(item['5'] ?? item.quantity ?? '1') || 1;
        const npcRawCat = item['2'] ?? item.category ?? '其他物品';
        // 同名可堆叠消耗品 → 累加数量，避免不同回合重复生成
        const npcStack = findStackTarget(npcStore.npcs[owner]?.items ?? [], name, String(npcRawCat));
        if (npcStack) {
          npcStore.updateNpcItem(owner, npcStack.id, { quantity: (npcStack.quantity || 1) + npcQty });
          console.log(`[Item] NPC ${owner} 堆叠 ${name} +${npcQty} → 共 ${(npcStack.quantity || 1) + npcQty}`);
          break;
        }
        // 跨 NPC 同款装备拦截（仅同一批 createItem 内、仅装备类）：同一件 name+品级 的装备本批已发给别的 NPC → 跳过，
        // 防「给一个队友买/获得一套装备，AI 却把同款复制塞进每个在场 NPC 的包里」。可堆叠消耗品不受限（多人各持同款药剂合理）。
        if (npcEquipDupCtx && isEquippable(String(npcRawCat))) {
          const dupKey = `${name.replace(/\s+/g, '').toLowerCase()}|${normGrade}`;
          const firstOwner = npcEquipDupCtx.get(dupKey);
          if (firstOwner && firstOwner !== owner) {
            console.warn(`[Item] 跨NPC同款装备拦截：「${name}」(${normGrade}) 本轮已归 ${firstOwner}，跳过重复发给 ${owner}`);
            break;
          }
          if (!firstOwner) npcEquipDupCtx.set(dupKey, owner);
        }
        // 同一毫秒内的多条新物品、模型复用旧 ID，均不能让 addNpcItem 按 ID 把异物堆在一起。
        const occupied = new Set(useNpc.getState().npcs[owner]?.items?.map(it => it.id));
        const supplied = item['0'] ?? item.id;
        const prefix = `I_${owner}_${Date.now()}`;
        let nextId = typeof supplied === 'string' && supplied.trim() && !occupied.has(supplied) ? supplied : prefix;
        for (let i = 1; occupied.has(nextId); i++) nextId = prefix + '_' + i;
        npcStore.addNpcItem(owner, {
          id:         nextId,
          name,
          category:   item['2'] ?? item.category ?? '其他物品',
          gradeDesc:  normGrade,
          ...initialItemDetails(item, data, npcRawCat === '宝石'),
          quantity:   parseInt(item['5'] ?? item.quantity ?? '1') || 1,
          equipped:   false,
          appearance: synthAppearance(item, name, String(npcRawCat), normGrade),
          tags:       Array.isArray(item.tags) ? item.tags : undefined,
          origin:      item.origin,
          subType:     item.subType ?? item.subtype,
          combatStat:  combatStatFor(String(npcRawCat)),
          durability:  item.durability,
          requirement: item.requirement ?? item.require,
          affix:       item.affix,
          activeEffect: item.activeEffect ?? item.active ?? item['主动效果'],
          activeDuration: item.activeDuration ?? item.activeDur ?? item['持续时长'] ?? item['持续回合'],
          score:       item.score != null ? String(item.score) : undefined,
          intro:       item.intro ?? item.desc,
          killCount:   item.killCount != null ? String(item.killCount) : (item.kills != null ? String(item.kills) : undefined),
          numeric:    combatPayload(item),
          addedAt:    Date.now(),
        });
        console.log(`[Item] NPC ${owner} 物品: ${name} x${item['5'] ?? 1}（已写入NPC档案）`);
        break;
      }

      // owner === 'B1' → 写入玩家背包（原有逻辑）
      const category = normalizeCategory(item['2'] ?? item.category ?? item.type ?? '其他物品');
      const qty = parseInt(item['5'] ?? item.quantity ?? '1') || 1;
      // 同名可堆叠消耗品 → 累加数量，避免不同回合重复生成同名条目（装备/唯一物不堆叠）
      const stackTarget = findStackTarget(store.items, name, category);
      if (stackTarget) {
        store.updateItem(stackTarget.id, {
          quantity: (stackTarget.quantity || 1) + qty,
          effect: stackTarget.effect || initialItemDetails(item, data, category === '宝石').effect,
          appearance: stackTarget.appearance || synthAppearance(item, name, category, normGrade),
        });
        // 堆叠绕过了 addItem 的影子流水。只登记本次增量，沿用实际保留下来的名称、品级。
        if (qty > 0) itemCreate(stackTarget.name, stackTarget.gradeDesc, qty, { source: 'createItem' });
        console.log(`[Item] 堆叠 ${name} +${qty} → 共 ${(stackTarget.quantity || 1) + qty}`);
        break;
      }
      // 是否重复生成交由 AI 判断（同 id 走更新累加；新 id 同名则按 AI 意图新建，不再机械复用 id 去重）
      const wantId: string | undefined = item['0'] ?? item.id;
      store.addItem({
        id: wantId,
        name,
        category,
        gradeDesc: normGrade,
        numeric: combatPayload(item),
        ...initialItemDetails(item, data, category === '宝石'),
        ...(cmd.settlementChestId ? { settlementChestId:cmd.settlementChestId, acquisition:'世界结算' } : {}),
        quantity: qty,
        equipped: false,
        tags: Array.isArray(item.tags) ? item.tags : [],
        appearance: synthAppearance(item, name, category, normGrade),
        origin:      item.origin,
        subType:     item.subType ?? item.subtype,
        combatStat:  combatStatFor(category),
        durability:  item.durability,
        requirement: item.requirement ?? item.require,
        affix:       item.affix,
        activeEffect: item.activeEffect ?? item.active ?? item['主动效果'],
        activeDuration: item.activeDuration ?? item.activeDur ?? item['持续时长'] ?? item['持续回合'],
        score:       item.score != null ? String(item.score) : undefined,
        intro:       item.intro ?? item.desc,
        killCount:   item.killCount != null ? String(item.killCount) : (item.kills != null ? String(item.kills) : undefined),
      }, cmd.settlementStackId ? 'production' : undefined, cmd.settlementChestId ?? cmd.settlementStackId);
      console.log(`[Item] 创建物品: ${name} x${item['5'] ?? 1}`);
      break;
    }

    case 'consumeItem': {
      const owner: string = resolveOwner(data.owner ?? 'B1');
      const qty = data.quantity ?? 1;
      // ★ 优先按物品名定位（AI 常臆造 itemId，名字更可靠）：name → itemId(按id) → itemId(按名)
      const givenName: string | undefined = data.name ?? data['1'] ?? data.itemName;
      if (owner !== 'B1') {
        const npcStore = useNpc.getState();
        const bag = npcStore.npcs[owner]?.items ?? [];
        const nitem = pickTargetItem(bag, data.itemId, givenName);
        if (!nitem) { console.warn(`[Item] NPC ${owner} 未找到要消耗的物品（name=${givenName} id=${data.itemId}）`); break; }
        if (nitem.locked) { console.warn(`[Item] 拒绝消耗 NPC ${owner} 已锁定物品「${nitem.name}」（玩家锁定·防误删）`); break; }
        if (nitem.equipped) { console.warn(`[Item] 拒绝消耗 NPC ${owner} 已装备物品「${nitem.name}」（需先卸下，防误删穿戴装备）`); break; }
        npcStore.consumeNpcItem(owner, nitem.id, qty);
        console.log(`[Item] NPC ${owner} 消耗 ${nitem.name} x${qty}`);
        break;
      }
      const item = pickTargetItem(store.items, data.itemId, givenName);
      if (item) {
        if (item.locked) { console.warn(`[Item] 拒绝消耗已锁定物品「${item.name}」（玩家锁定·防误删，需先解锁）`); break; }
        // ★ 已装备物品不应被"消耗"（消耗品不会处于装备态）——多为 AI 幻觉，拒绝以防穿戴装备无故消失
        if (item.equipped) { console.warn(`[Item] 拒绝消耗已装备物品「${item.name}」（需先 uneq 卸下）`); break; }
        if ((item.quantity ?? 1) - qty <= 0) { store.binItem(item, classifyDeletion('consume', data.reason)); console.log(`[Item] 消耗 ${item.name} 用尽 → 移入最近删除（可恢复）`); }
        else { store.consumeItem(item.id, qty); console.log(`[Item] 消耗 ${item.name} x${qty}`); }
      } else { console.warn(`[Item] 未找到要消耗的物品（name=${givenName} id=${data.itemId}）`); }
      break;
    }

    case 'destroyItem': {
      const owner: string = resolveOwner(data.owner ?? 'B1');
      const givenName: string | undefined = data.name ?? data['1'] ?? data.itemName;
      if (owner !== 'B1') {
        const npcStore = useNpc.getState();
        const bag = npcStore.npcs[owner]?.items ?? [];
        const nitem = pickTargetItem(bag, data.itemId, givenName);
        if (!nitem) { console.warn(`[Item] NPC ${owner} 未找到要销毁的物品（name=${givenName} id=${data.itemId}）`); break; }
        if (nitem.locked) { console.warn(`[Item] 拒绝销毁 NPC ${owner} 已锁定物品「${nitem.name}」（玩家锁定·防误删）`); break; }
        // 销毁=物品从世界消失（丢弃/卖掉/损毁/被夺走）：已装备也直接移除，装备槽随之清空（移除即等于先卸下）
        npcStore.removeNpcItem(owner, nitem.id);
        console.log(`[Item] NPC ${owner} 销毁 ${nitem.name}${nitem.equipped ? '（已自动从装备栏移除）' : ''}`);
        break;
      }
      const item = pickTargetItem(store.items, data.itemId, givenName);
      if (item) {
        if (item.locked) { console.warn(`[Item] 拒绝销毁已锁定物品「${item.name}」（玩家锁定·防误删，需先解锁）`); break; }
        // 销毁：若正穿戴，先自动卸下；不直接抹掉，改移入「最近删除」回收站（可恢复，满 3 回合自动清除），防 AI 误删
        if (item.equipped) {
          try { store.unequipItem(item.id); }
          catch (e) { rethrowInStateTransaction(e); }
          console.log(`[Item] 销毁前自动卸下已装备物品「${item.name}」`);
        }
        store.binItem(item, classifyDeletion('destroy', data.reason));
        console.log(`[Item] 销毁 ${item.name}（→ 最近删除）`);
      } else { console.warn(`[Item] 未找到要销毁的物品（name=${givenName} id=${data.itemId}）`); }
      break;
    }

    // transferSpiritStones 是预设仍在使用的货币指令（旧名），按 transferCurrency 同样处理，
    // 货币种类由 grade/type 字段判定（缺省=乐园币）。曾被忽略导致乐园币/灵魂钱币不更新。
    case 'transferSpiritStones':
    case 'transferCurrency': {
      const amount: number = data.amount ?? 0;
      // 成长点数（属性点/真实属性点/技能点/黄金技能点/潜能点）只在【结算任务】世界结算时由结算路径发放，物品阶段一律拒发
      if (isProgressionPointGrade(data.type ?? data.grade)) {
        console.warn(`[Item] 忽略物品阶段发放点数「${String(data.type ?? data.grade)}」：属性点/技能点/黄金技能点/潜能点只在【结算任务】世界结算时发放`);
        break;
      }
      const type = transferCurrencyType(data.type, data.grade);
      if (!type) break;
      const rsn = String(data.reason ?? data.note ?? '').trim();   // AI 可在指令里带 reason → 进货币流水
      const direction = playerCurrencyDirection(data);
      if (type === '当地货币') {
        useMisc.getState().adjustLocalCurrency(direction * amount);
        break;
      }
      if (direction > 0) {
        store.adjustCurrency(type, amount, rsn || '正文入账（奖励/交易/掉落）');
        console.log(`[Item] 获得 +${amount} ${type}`);
      } else if (direction < 0) {
        store.adjustCurrency(type, -amount, rsn || '正文支出（消费/给予）');
        console.log(`[Item] 支出 -${amount} ${type}`);
      }
      break;
    }

    case 'equipItem': {
      const requestedSlot = buildSlotString(data);
      if (requestedSlot === null || isRetiredSlot(requestedSlot)) break;
      const owner: string = resolveOwner(data.owner ?? 'B1');
      const givenName: string | undefined = data.name ?? data['1'] ?? data.itemName;
      if (owner !== 'B1') {
        // NPC 自动装备开关：关闭时忽略 AI 对 NPC 的 equipItem（物品留在 NPC 储存空间）
        if (!useSettings.getState().allowAutoEquipNpc) { console.log(`[Item] 已关闭 NPC 自动装备，忽略 ${owner} 装备指令`); break; }
        // NPC 装备 → 标记 NPC 持有物的 equipped 字段
        const npcStore = useNpc.getState();
        const bag = npcStore.npcs[owner]?.items ?? [];
        const nitem = (givenName ? bag.find((x) => x.name === givenName) : undefined)
          ?? bag.find((x) => x.id === data.itemId) ?? bag.find((x) => x.name === data.itemId);
        if (!nitem) { console.warn(`[Item] NPC ${owner} 未找到要装备的物品（name=${givenName} id=${data.itemId}）`); break; }
        if (!isEquippable(nitem.category) || isResourcePseudoItem(nitem)) { console.warn(`[Item] 拒绝装备 NPC ${owner}「${nitem.name}」：${isResourcePseudoItem(nitem) ? '货币/点数类资源，不可装备' : nitem.category + ' 非装备类'}`); break; }
        // 按分类校验槽位：AI 槽位与分类不符（如武器→饰品槽）时自动改到正确槽
        const slot = resolveEquipSlot(nitem as any, bag as any, requestedSlot);
        npcStore.equipNpcItem(owner, nitem.id, slot);
        console.log(`[Item] NPC ${owner} 装备 ${nitem.name} → ${slot}`);
        break;
      }
      // 主角自动装备开关：关闭时忽略 AI 对主角的 equipItem（物品留背包，玩家在装备面板手动穿戴）
      if (!useSettings.getState().allowAutoEquip) { console.log('[Item] 已关闭自动装备，主角装备指令忽略（请在装备面板手动穿戴）'); break; }
      const item = (givenName ? findItemByName(store, givenName) : undefined)
        ?? findItemById(store, data.itemId) ?? findItemByName(store, data.itemId);
      if (item) {
        // ★ 只有装备类可上装备栏：拒绝把 重要物品/消耗品/材料 等装上去
        if (!isEquippable(item.category) || isResourcePseudoItem(item)) { console.warn(`[Item] 拒绝装备「${item.name}」：${isResourcePseudoItem(item) ? '货币/点数类资源，不可装备' : item.category + ' 非装备类'}`); break; }
        // ★ 装备需求门槛：主角有效六维(含真实属性；四阶真实玩家自动满足普通需求)未达 requirement → 拒绝穿戴（与装备面板同规则；物品留背包）
        const unmet = playerUnmetRequirements(item.requirement);
        if (unmet.length) { console.warn(`[Item] 拒绝装备「${item.name}」：属性未达需求 ${unmet.map((u) => `${u.real ? '真实' : ''}${u.label}${u.need}(现${u.have})`).join('、')}`); break; }
        // 按分类校验槽位：AI 槽位与分类不符（如武器→饰品槽）时自动改到正确槽
        const slot = resolveEquipSlot(item, store.items, requestedSlot);
        store.equipItem(item.id, slot);
        console.log(`[Item] 装备 ${item.name} → ${slot}`);
      } else { console.warn(`[Item] 未找到要装备的物品（name=${givenName} id=${data.itemId}）`); }
      break;
    }

    case 'unequipItem': {
      const owner: string = resolveOwner(data.owner ?? 'B1');
      if (owner !== 'B1') {
        const npcStore = useNpc.getState();
        npcStore.unequipNpcItem(owner, data.itemId);
        console.log(`[Item] NPC ${owner} 卸下 ${data.itemId}`);
        break;
      }
      const item = pickTargetItem(store.items, data.itemId, data.name ?? data['1'] ?? data.itemName);
      if (item) {
        store.unequipItem(item.id);
        console.log(`[Item] 卸下 ${item.name}`);
      }
      break;
    }

    case 'updateItemQuantity': {
      // 身份安全：按 name+id 解析到唯一实例（幻觉 id 不再改错隔壁那件）；解析不到就跳过、不误改
      const item = pickTargetItem(store.items, data.itemId, data.name ?? data['1'] ?? data.itemName);
      if (item) store.updateItem(item.id, { quantity: data.newQuantity });
      else console.warn(`[Item] updateItemQuantity 未定位到物品（name=${data.name ?? data['1']} id=${data.itemId}）——跳过，不改错别的物品`);
      break;
    }

    case 'updateItem': {
      // 身份安全：按 name+id 解析（此前只 findItemById 裸按 id，幻觉 id 会把属性/词缀改到错误的另一件上）
      const item = pickTargetItem(store.items, data.itemId, data.name ?? data['1'] ?? data.itemName);
      if (item) {
        // 兼容两种写法：嵌套 updateItem({itemId, patch:{…}}) / 扁平 updateItem({itemId, name, affix:…})
        // 此前只认 data.patch，AI 写成扁平就整条被丢弃（词缀/属性变化不生效的元凶之一）
        const nested = !!(data.patch && typeof data.patch === 'object');
        const p: any = nested ? data.patch : data;
        const patch: any = {};
        // 同时接受列号('1'..'4')与具名字段；name 仅在嵌套 patch 里才当改名（扁平里的 name 是引用名，不可误当改名）
        if (nested && (p['1'] ?? p.name)) patch.name = p['1'] ?? p.name;
        if (p['2'] ?? p.category) patch.category = normalizeCategory(p['2'] ?? p.category);
        // ★品级/评分锁（治"同一件装备品级随受损/演化在 史诗↔绿色 乱跳"）：品级=物品固有稀有度，
        //   只由前端强化/觉醒/宝石(确定性系统·直接 store.updateItem，不走本 AI 指令路径)改；AI 演化绝不改已有物品的品级/评分。
        //   受损/使用只体现在 耐久度/杀敌数/攻防叙述，绝不降/升稀有度。仅当物品【原本缺品级/评分】(异常)时才许 AI 补一次。
        const gradeIn = p['3'] ?? p.gradeDesc ?? p.quality;
        if (gradeIn) {
          const ng = normalizeGradeLabel(gradeIn, { score: item.score ?? p.score, grade: (p.numeric as any)?.grade }).grade;
          if (!item.gradeDesc || !String(item.gradeDesc).trim()) patch.gradeDesc = ng;
          else if (ng !== item.gradeDesc) console.warn(`[Item] 品级锁：忽略把「${item.name}」品级改成「${ng}」，保持固有「${item.gradeDesc}」（受损/使用不改稀有度）`);
        }
        if (p['4'] ?? p.effect) patch.effect = p['4'] ?? p.effect;
        // ↓ 这些具名字段此前被静默丢弃——装备强化收尾刷「词缀(affix)/效果(effect)」全靠它们
        if (p.affix) patch.affix = p.affix;
        if (p.activeEffect ?? p.active ?? p['主动效果']) patch.activeEffect = p.activeEffect ?? p.active ?? p['主动效果'];
        if (p.activeDuration ?? p.activeDur ?? p['持续时长'] ?? p['持续回合']) patch.activeDuration = p.activeDuration ?? p.activeDur ?? p['持续时长'] ?? p['持续回合'];
        if (p.appearance) patch.appearance = p.appearance;
        if (p.intro) patch.intro = p.intro;
        if (p.score && (!item.score || !String(item.score).trim())) patch.score = p.score;   // 评分随品级一起锁（评分决定品级档·改评分=变相改品级）；仅原本缺评分才补
        if (p.combatStat) patch.combatStat = sanitizeCombatStat(p.combatStat, { name: item.name, category: item.category });
        if (p.durability) patch.durability = p.durability;
        if (p.requirement) patch.requirement = p.requirement;
        if (p.subType) patch.subType = p.subType;
        if (p.origin) patch.origin = p.origin;
        if (p.notes) patch.notes = p.notes;
        if (p.acquisition) patch.acquisition = p.acquisition;
        if (p.killCount != null) {
          // 杀敌数支持「+N」/「+=N」增量（AI 不必知道总数，只报本轮击杀）；裸数字则按绝对总数
          const kc = String(p.killCount).trim();
          const rel = kc.match(/^\+\s*=?\s*(\d+)$/);
          patch.killCount = rel
            ? String((parseInt(String(item.killCount ?? '0'), 10) || 0) + parseInt(rel[1], 10))
            : kc;
        }
        // 强制把所有字段转成字符串：AI 偶把 effect/affix 等写成数字或对象，否则渲染时 (x).trim()/.replace() 会整页崩
        for (const k of Object.keys(patch)) {
          const v = patch[k];
          if (v != null && typeof v !== 'string') patch[k] = typeof v === 'object' ? String((v as any).name ?? (v as any).text ?? (v as any).desc ?? (v as any).value ?? JSON.stringify(v)) : String(v);
        }
        if (Object.keys(patch).length) store.updateItem(item.id, patch);
      } else console.warn(`[Item] updateItem 未定位到物品（name=${data.name ?? data['1']} id=${data.itemId}）——跳过，绝不把属性改到错误的另一件物品上`);
      break;
    }

    case 'transferItem':
      transferOwnedItem(data);
      break;
  }
}

function findItemById(store: any, id?: string): any | null {
  if (!id) return null;
  return store.items.find((it: any) => it.id === id) ?? null;
}

/* 名称模糊相等（归一化去标点后 相等 / 互相包含）：用于校验 itemId 指向的物品名字是否对得上 */
function nameLike(a?: string, b?: string): boolean {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}
/* 解析销毁/消耗的目标物品：AI 常臆造 itemId，或把物品名误塞进 itemId 字段（漏填 name）。规则——
   ① itemId 命中、且名字与给定 name 相符（或未给 name）→ 用它；
   ② itemId 没命中（多为幻觉 id 或其实是个名字）→ name 与 itemId 都当作"可能的名字"做模糊匹配兜底；
   ③ 仍找不到 → 返回 null（宁可不删，也不按幻觉 id 删错你的装备/武器）；只有完全没给 name/itemId 时才退回 byId。 */
export function pickTargetItem(items: any[], itemId?: string, name?: string): any | null {
  const byId = itemId ? (items ?? []).find((x: any) => x.id === itemId) : null;
  if (byId && (!name || nameLike(byId.name, name))) return byId;
  // name 与 itemId 双查：AI 常把物品名误写进 itemId 且漏填 name，故 itemId 也当作可能的名字模糊匹配（id 格式串匹配不到中文名，安全）
  const byName = fuzzyFindItem(items, name, itemId);
  if (byName) return byName;
  return (name || itemId) ? null : byId;
}

/* 名称归一化：去空白 + 去常见标点/间隔符，跨回合"荒野行者·战术背心" vs "荒野行者战术背心"也能判为同物去重 */
function normName(s?: string): string {
  // 剥空白/间隔点/标点 + 装饰括号【】〔〕「」『』（）()〈〉 + 结构助词 的之——与 itemStore.dedupeByName 的归一口径一致，
  // 让 AI 重提时给物品名加的装饰（如「【月影残心】」vs「月影残心」）归一后相等，findIdenticalItem 才能判出重复（治"提一下就多两把")。
  return (s ?? '').replace(/[\s·•・\-—_,，.。、|｜【】〔〕「」『』〈〉（）()的之]/g, '').trim().toLowerCase();
}
function findItemByName(store: any, name?: string): any | null {
  if (!name) return null;
  const exact = store.items.find((it: any) => it.name === name);
  if (exact) return exact;
  const key = normName(name);
  if (!key) return null;
  return store.items.find((it: any) => normName(it.name) === key) ?? null;
}

/* 去掉名称里的括注/来源标记：（哥布林掉落）【…】(…)〔…〕[…]，用于消耗/销毁时的宽松匹配 */
function stripAnno(s?: string): string {
  return (s ?? '').replace(/[（(【〔[][^）)】〕\]]*[）)】〕\]]/g, '').trim();
}
/* 更"狠"的核心名：在 normName 基础上再去掉连接性助词（的/之/型/款/版）+ 数量/包装量词，
   用于最后一轮相似度匹配（"劣质的击晕器"→"劣质击晕器"）。不改 normName，避免影响精确去重/堆叠。*/
function coreName(s?: string): string {
  return normName(s).replace(/[的之型款版]/g, '');
}
/* 取字符 bigram 集合（≤1字时退化为单字符集合），用于 Jaccard 相似度 */
function bigrams(s: string): Set<string> {
  const set = new Set<string>();
  if (s.length <= 1) { if (s) set.add(s); return set; }
  for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
  return set;
}
function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}
/* 宽松查找（仅用于 consume/destroy 等"找一件已存在物品来移除"的场景，不用于 createItem 去重，避免误并）：
   精确名 → 归一化名 → 去括注后归一化 → 包含匹配（取最长物品名）。
   解决 AI 把"白色宝箱（哥布林掉落）"当物品名、而背包里存的是"白色宝箱"导致找不到的问题。 */
function fuzzyFindItem(items: any[], ...queries: (string | undefined)[]): any | null {
  const list = items ?? [];
  // 第一轮：每个 query 走 精确 / 归一化
  for (const q of queries) {
    if (!q) continue;
    const exact = list.find((it) => it.name === q);
    if (exact) return exact;
    const key = normName(q);
    if (key) { const n = list.find((it) => normName(it.name) === key); if (n) return n; }
  }
  // 第二轮：去括注后精确 / 包含匹配（要求物品名 ≥2 字，取最长名以防误匹配短名）
  for (const q of queries) {
    if (!q) continue;
    const qb = normName(stripAnno(q));
    if (!qb || qb.length < 2) continue;
    const byBase = list.find((it) => normName(stripAnno(it.name)) === qb);
    if (byBase) return byBase;
    const contains = list
      .filter((it) => { const k = normName(it.name); return k.length >= 2 && (qb.includes(k) || normName(q).includes(k)); })
      .sort((a, b) => (b.name?.length ?? 0) - (a.name?.length ?? 0))[0];
    if (contains) return contains;
  }
  // 第三轮：反向包含（物品名 含 query，如"止血喷雾"→"次级止血喷雾"；AI 常省略品级/前缀词）。取最短匹配名=最贴近 query 的那件。
  for (const q of queries) {
    if (!q) continue;
    const qb = normName(stripAnno(q));
    if (!qb || qb.length < 2) continue;
    const rev = list
      .filter((it) => { const k = normName(it.name); return k.length >= 2 && k.includes(qb); })
      .sort((a, b) => (a.name?.length ?? 0) - (b.name?.length ?? 0))[0];
    if (rev) return rev;
  }
  // 第四轮：字符 bigram 相似度兜底（容忍助词/语序/轻微改写："劣质的击晕器"→"劣质击晕器"）。
  // 取相似度最高且 ≥0.5 的物品；需与次高分拉开差距（≥0.12）或唯一高分，避免在多件相近物品间误删。
  {
    const qsets = queries.filter(Boolean).map((q) => bigrams(coreName(q!))).filter((s) => s.size);
    if (qsets.length) {
      let best: any = null, bestScore = 0, second = 0;
      for (const it of list) {
        const ib = bigrams(coreName(it.name));
        let sc = 0;
        for (const qs of qsets) sc = Math.max(sc, jaccard(qs, ib));
        if (sc > bestScore) { second = bestScore; bestScore = sc; best = it; }
        else if (sc > second) { second = sc; }
      }
      if (best && bestScore >= 0.5 && (bestScore - second >= 0.12 || second === 0)) return best;
    }
  }
  return null;
}

/* 可装备分类白名单：只有装备类（武器/防具/饰品 + 特殊物品/法宝/功法）能上装备栏；
   重要物品/消耗品/材料/工具/凡物/丹药/符箓/灵药/阵具/其他物品 等一律不可装备。 */
const EQUIPPABLE_CATS = new Set(['武器', '防具', '饰品', '特殊物品', '法宝', '功法']);
export function isEquippable(category?: string): boolean {
  return EQUIPPABLE_CATS.has(String(category ?? '').trim());
}

function buildSlotString(data: any): string | null {
  if (data.slot === 'armor' && data.armorPart) return `armor:${data.armorPart}`;
  if (data.slot === 'weapon' && data.weaponHand) return `weapon:${data.weaponHand}`;
  if (data.slot === 'accessory' && data.slotIndex != null) {
    const index = String(data.slotIndex).trim();
    return /^[0-5]$/.test(index) ? 'accessory:#' + (Number(index) + 1) : null;
  }
  if (data.slot === 'technique' && data.slotIndex !== undefined) return `technique:${data.slotIndex}`;
  return data.slot ?? '';
}

// 将各种别名归一化为合法分类
const CATEGORY_MAP: Record<string, ItemCategory> = {
  // 装备类
  '武器': '武器',
  '防具': '防具', '护甲': '防具', '护具': '防具', '盔甲': '防具', '法衣': '防具',
    '内甲': '防具', '披风': '防具', '内衣': '防具', '战甲': '防具',
  '饰品': '饰品',
  // 消耗品 — 轮回乐园新分类（也接收旧丹药/符箓别名）
  '消耗品': '消耗品', '药剂': '消耗品', '药水': '消耗品', '炸弹': '消耗品', '道具卡': '消耗品',
    '丹药': '消耗品', '灵兽丹': '消耗品', '药丸': '消耗品', '灵丹': '消耗品',
    '符箓': '消耗品', '灵符': '消耗品', '符纸': '消耗品', '符宝': '消耗品', '卷轴': '消耗品',
  // 材料
  '材料': '材料', '灵药': '材料', '灵草': '材料', '灵植': '材料', '仙草': '材料',
    '药苗': '材料', '灵种': '材料', '矿石': '材料', '兽皮': '材料', '晶石': '材料',
  // 工具
  '工具': '工具', '炼金锅': '工具', '锻造炉': '工具', '医疗器械': '工具',
    '阵具': '工具', '阵盘': '工具', '阵旗': '工具', '阵图': '工具', '禁制盘': '工具',
  // 重要物品
  '重要物品': '重要物品', '任务物品': '重要物品', '令牌': '重要物品', '契约': '重要物品',
    '通行凭证': '重要物品', '地图': '重要物品', '情报': '重要物品',
  // 特殊物品
  '特殊物品': '特殊物品', '技能书': '特殊物品', '知识卷轴': '特殊物品',
    '图纸': '特殊物品', '配方': '特殊物品', '天赋碎片': '特殊物品',
    '功法': '特殊物品',   // 旧版功法归入特殊物品
  // 旧版法宝 — 无上下文时归其他，保持旧存档可读
  '法宝': '法宝', '法器': '法宝', '灵宝': '法宝', '古宝': '法宝',
  // 凡物
  '凡物': '凡物', '凡俗物品': '凡物',
};

function normalizeCategory(raw: string): ItemCategory {
  const trimmed = raw.trim();
  return (CATEGORY_MAP[trimmed] as ItemCategory) ?? '其他物品';
}

/* ════════════════════════════════════════════
   角色指令（addSkill / deSkill / addTrait / deTrait）
   格式：funcName("charId", payload)
   payload 是 JSON 对象 或 带引号的字符串
════════════════════════════════════════════ */

// 传输允许顶层 combat。指令落盘时与编辑器的 numeric.combat 对齐，保留原有结构供版本迁移。
function combatPayload(d: Record<string, any>, kind?:'skill'|'talent') {
  const old=d.numeric;
  const payment=d.cost && typeof d.cost==='object';
  const raw = old?.combat ?? d.combat ?? (d.rules ? {rules:d.rules} : payment ?
    {cost:d.cost, effects:d.effects, target:d.target, cooldown:d.cooldown} : undefined);
  if(raw==null)return old;
  const conflict=old?.combat && d.combat && JSON.stringify(old.combat)!==JSON.stringify(d.combat);
  return {...old,...(kind?{kind}:{}),combat:conflict ? {pending:true,conflicting:[old.combat,d.combat]} : raw};
}
export type CharCommandType = 'addSkill' | 'deSkill' | 'addTrait' | 'deTrait' | 'addTalent' | 'deTalent' | 'addDeed' | 'addMemory' | 'addTitle' | 'deTitle' | 'equipTitle' | 'addAchievement' | 'deAchievement' | 'addSubProfession' | 'deSubProfession' | 'addRecipe' | 'deRecipe' | 'bumpSubProf' | 'bumpRecipe';

export interface CharCommand {
  type: CharCommandType;
  charId: string;
  payload: unknown;  // Skill 对象 | Trait 对象 | id/name 字符串
  raw: string;
}

// 匹配 funcName("charId", {...}) 或 funcName("charId", "string")
const CHAR_CMD_RE = /\b(addSkill|deSkill|addTrait|deTrait|addTalent|deTalent|addDeed|addMemory|addTitle|deTitle|equipTitle|addAchievement|deAchievement|addSubProfession|deSubProfession|addRecipe|deRecipe|bumpSubProf|bumpRecipe)\s*\(\s*"([^"]+)"\s*,\s*(\{[\s\S]*?\}|"[^"]*")\s*\)/g;

function parseCharBlock(block: string): CharCommand[] {
  const cmds: CharCommand[] = [];
  CHAR_CMD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CHAR_CMD_RE.exec(block)) !== null) {
    const type   = m[1] as CharCommandType;
    const charId = m[2];
    const rawPayload = m[3].trim();
    const payload = rawPayload.startsWith('{')
      ? lenientJsonParse(rawPayload)   // 容忍裸键(name: 而非 "name":)/单引号/尾逗号
      : rawPayload.replace(/^"|"$/g, '');
    if (payload === undefined) { console.warn('[Char] 指令解析失败:', m[0]); continue; }
    cmds.push({ type, charId, payload, raw: m[0] });
  }
  return cmds;
}

export function parseAllCharCommands(text: string): CharCommand[] {
  return [...extractUpstoreBlocks(text).flatMap(parseCharBlock), ...parseEditChars(text)];   // <upstore> 与 <edit> 等效合流
}

/* ════════════════════════════════════════════
   将 CharCommand 应用到 characterStore
════════════════════════════════════════════ */

/* ════════════════════════════════════════════
   NPC 指令（add / de）
   add("C1", {"4":"...", "12":"..."})  — 列覆盖式增量更新
   de("C1")                            — 软删除/离场
   注意：用负向断言避免吞掉 addSkill/addTrait/deSkill/deTrait
════════════════════════════════════════════ */

export type NpcCommandType = 'add' | 'de';

export interface NpcCommand {
  type: NpcCommandType;
  id: string;
  payload?: Record<string, unknown>;
  raw: string;
}

// add(?!…) 确保不匹配 addSkill/addTrait/addTalent/addTitle/addAchievement/addSubProfession/addRecipe
const NPC_ADD_RE = /\badd(?!Skill|Trait|Talent|Title|Achievement|SubProfession|Recipe)\s*\(\s*"([^"]+)"\s*,\s*(\{[\s\S]*?\})\s*\)/g;
// de(?![A-Za-z]) 确保不匹配 deSkill/deTrait（后面必须紧跟非字母）
const NPC_DE_RE  = /\bde(?![A-Za-z])\s*\(\s*"([^"]+)"\s*\)/g;

function parseNpcBlock(block: string): NpcCommand[] {
  const cmds: NpcCommand[] = [];

  NPC_ADD_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = NPC_ADD_RE.exec(block)) !== null) {
    const id = m[1];
    const payload = lenientJsonParse(m[2]);   // 容忍裸键/单引号/尾逗号
    if (payload !== undefined) cmds.push({ type: 'add', id, payload, raw: m[0] });
    else console.warn('[NPC] add 指令 JSON 解析失败:', m[0]);
  }

  NPC_DE_RE.lastIndex = 0;
  while ((m = NPC_DE_RE.exec(block)) !== null) {
    cmds.push({ type: 'de', id: m[1], raw: m[0] });
  }

  return cmds;
}

export function parseAllNpcCommands(text: string): NpcCommand[] {
  return [...extractUpstoreBlocks(text).flatMap(parseNpcBlock), ...parseEditNpcs(text)];   // <upstore> 与 <edit> 等效合流
}

/* 第1期闸门（NPC）：同批次精确去重 + 账本审计 + 结构化结果；身份/重定向仍由 *Raw 内层处理（零侵入）。
 * 旧调用方只传 cmds 即可（ctx 缺省 auto），返回值可忽略——向后兼容。 */
export function applyNpcCommands(
  cmds: NpcCommand[],
  ctx: EvoCtx = { source: 'auto', turn: useItems.getState().itemTurn },
): EvoResult[] {
  const results: EvoResult[] = [];
  if (cmds.length === 0) return results;
  const batch = new Set<string>();
  for (const c of cmds) {
    const op = c.type;
    const ref = npcRef(c.id, c.payload);
    try {
      const key = npcDigest(c.type, c.id, c.payload);
      if (batch.has(key)) {
        recordEvo('npc', ctx, op, ref, 'dup', '同批次重复指令');
        results.push({ ok: true, entity: 'npc', op, ref, skipped: true, reason: 'dup' });
        continue;
      }
      batch.add(key);
      if (op === 'de' && !useNpc.getState().npcs[c.id]) {
        recordEvo('npc', ctx, op, ref, 'fail', '目标不存在，未执行离场');
        results.push({ ok: false, entity: 'npc', op, ref, reason: 'not_found' });
        continue;
      }
      applyNpcCommandsRaw([c]);   // 委托内层（含同名重定向/非法ID规范化/软删），行为不变
      recordEvo('npc', ctx, op, ref, 'applied');
      results.push({ ok: true, entity: 'npc', op, ref });
    } catch (e: any) {
      rethrowInStateTransaction(e);
      recordEvo('npc', ctx, op, ref, 'error', String(e?.message ?? e));
      results.push({ ok: false, entity: 'npc', op, ref, reason: 'error', detail: String(e?.message ?? e) });
    }
  }
  return results;
}

function applyNpcCommandsRaw(cmds: NpcCommand[]): void {
  if (cmds.length === 0) return;
  for (const c of cmds) {
    try {
      const store = useNpc.getState();   // 每条都取最新，能看到同批前面的新建，避免批内重复
      if (c.type === 'add') {
        let id = c.id;
        // 防重复：当本条是"新建"（目标 id 尚不存在）且 payload 里的姓名与某个既有真实角色相同时，
        // 重定向到既有角色（视为重新登场/更新），而不是另建一个同名 NPC。
        const rawName = String((c.payload as any)?.['1'] ?? (c.payload as any)?.['name'] ?? '');
        const nm = rawName.split('|')[0].trim();
        if (nm && !store.npcs[id]) {
          const exist = Object.values(store.npcs).find(
            (r) => !r.isDead && r.name && r.name !== r.id && r.name.trim() === nm && (r.realm || r.personality || r.background),
          );
          if (exist && exist.id !== id) {
            console.warn(`[NPC] add("${id}") 与既有同名角色「${nm}」(${exist.id}) 重复，重定向到 ${exist.id}（防重复建档）`);
            id = exist.id;
          }
        }
        // 规范化：AI 自创的非法 ID（如 P_Aesc）若是全新角色，改用下一个空闲 C 编号——
        // 否则后续所有短指令(character.C\d+ / hp.C\d+ …)都匹配不到它，更新会被静默丢弃。
        if (!isNpcId(id) && !store.npcs[id]) {
          const used = new Set(Object.keys(store.npcs));
          let k = 1; while (used.has(`C${k}`)) k++;
          console.warn(`[NPC] add("${id}") 使用非法ID，改用空闲编号 C${k}`);
          id = `C${k}`;
        }
        store.applyColumns(id, c.payload ?? {});
        console.log(`[NPC] add ${id}:`, c.payload);
      } else {
        store.removeNpc(c.id);
        console.log(`[NPC] de ${c.id} → 离场(B区)`);
      }
    } catch (e) {
      rethrowInStateTransaction(e);
      console.warn('[NPC] 指令应用失败:', c, e);
    }
  }
}

/* ════════════════════════════════════════════
   势力指令：addFaction("F1",{...命名键...}) / deFaction("F1")
════════════════════════════════════════════ */
export interface FactionCommand { type: 'add' | 'de'; id: string; payload?: Record<string, unknown>; raw: string; }
const FAC_ADD_RE = /\baddFaction\s*\(\s*"([^"]+)"\s*,\s*(\{[\s\S]*?\})\s*\)/g;
const FAC_DE_RE  = /\bdeFaction\s*\(\s*"([^"]+)"\s*\)/g;
function parseFactionBlock(block: string): FactionCommand[] {
  const cmds: FactionCommand[] = []; let m: RegExpExecArray | null;
  FAC_ADD_RE.lastIndex = 0;
  while ((m = FAC_ADD_RE.exec(block)) !== null) {
    const payload = lenientJsonParse(m[2]);
    if (payload !== undefined) cmds.push({ type: 'add', id: m[1], payload, raw: m[0] });
    else console.warn('[Faction] add JSON 解析失败:', m[0]);
  }
  FAC_DE_RE.lastIndex = 0;
  while ((m = FAC_DE_RE.exec(block)) !== null) cmds.push({ type: 'de', id: m[1], raw: m[0] });
  return cmds;
}
export function parseAllFactionCommands(text: string): FactionCommand[] {
  return [...extractUpstoreBlocks(text).flatMap(parseFactionBlock), ...parseEditFactions(text)];   // <upstore> 与 <edit> 等效合流
}
/* 第2期闸门（势力）：同批次精确去重 + 账本审计 + 结构化结果。de 为软删(移出当前世界·同 NPC)，故不做 not_found 检测。
 * 旧调用方只传 cmds 即可（ctx 缺省 auto），返回值可忽略——向后兼容。 */
export function applyFactionCommands(
  cmds: FactionCommand[],
  ctx: EvoCtx = { source: 'auto', turn: useItems.getState().itemTurn },
): EvoResult[] {
  const results: EvoResult[] = [];
  if (cmds.length === 0) return results;
  const batch = new Set<string>();
  for (const c of cmds) {
    const op = c.type;
    const ref = npcRef(c.id, c.payload);   // 复用通用 id+名 引用（payload['1']/name）
    try {
      const key = npcDigest(c.type, c.id, c.payload);
      if (batch.has(key)) {
        recordEvo('faction', ctx, op, ref, 'dup', '同批次重复指令');
        results.push({ ok: true, entity: 'faction', op, ref, skipped: true, reason: 'dup' });
        continue;
      }
      batch.add(key);
      applyFactionCommandsRaw([c]);
      recordEvo('faction', ctx, op, ref, 'applied');
      results.push({ ok: true, entity: 'faction', op, ref });
    } catch (e: any) {
      rethrowInStateTransaction(e);
      recordEvo('faction', ctx, op, ref, 'error', String(e?.message ?? e));
      results.push({ ok: false, entity: 'faction', op, ref, reason: 'error', detail: String(e?.message ?? e) });
    }
  }
  return results;
}

function applyFactionCommandsRaw(cmds: FactionCommand[]): void {
  if (cmds.length === 0) return;
  const store = useFaction.getState();
  for (const c of cmds) {
    try {
      if (c.type === 'add') { store.applyColumns(c.id, c.payload ?? {}); console.log(`[Faction] add ${c.id}`); }
      else { store.removeFaction(c.id); console.log(`[Faction] de ${c.id} → 移出当前世界`); }
    } catch (e) { rethrowInStateTransaction(e); console.warn('[Faction] 指令应用失败:', c, e); }
  }
}

/* ════════════════════════════════════════════
   领地指令（单一基地）：
   <upstore> unlockTerritory / setTerritory / addBuilding / upgradeBuilding /
            deBuilding / addTerritoryEffect / deTerritoryEffect /
            addMember / removeMember / storeItem / takeItem
   <state>   territory.progress|level|appearance|name|passiveOutput
   applyTerritoryCommands(text) 一站式解析+应用，返回应用条数
════════════════════════════════════════════ */
const territoryString = (v: unknown) => typeof v === 'string' ? v.trim() : undefined;
function territoryPositive(v: unknown) {
  const n = typeof v === 'string' && /^\d+$/.test(v.trim()) ? Number(v) : v;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

function applyTerritoryCall(fn: string, args: unknown[]) {
  const store = useTerritory.getState();
  const [first, second] = args;
  const ref = territoryString(first);
  if (ref) {
    switch (fn) {
      case 'deBuilding':
      case 'removeBuilding': return store.removeBuilding(ref);
      case 'deTerritoryEffect': return store.removeEffect(ref);
      case 'removeMember': return store.removeMember(ref);
      case 'addMember': {
        const m = (second ?? {}) as Record<string, unknown>;
        return store.addMember(ref, { role: territoryString(m.role), note: territoryString(m.note ?? m.desc) });
      }
      case 'takeItem': {
        if (args.length === 1) return store.takeItem(ref);
        const amount = territoryPositive(second);
        if (amount && args.length === 2) store.takeItem(ref, amount);
        return;
      }
    }
  }
  if (!first || typeof first !== 'object' || Array.isArray(first)) return;
  const d = first as Record<string, unknown>;
  const name = territoryString(d.name);
  const level = territoryPositive(d.level);
  const appearance = territoryString(d.appearance);
  const effect = territoryString(d.effect);
  const description = territoryString(d.description ?? d.desc);
  if (fn === 'unlockTerritory') return store.unlock({ name, appearance });
  if (fn === 'setTerritory') return store.setTerritory({ name, appearance, level, passiveOutput: territoryString(d.passiveOutput) });
  if (!name) return;
  switch (fn) {
    case 'upgradeBuilding':
      if (!level || !store.buildings.some(b => nameEq(b.name, name))) return;
      return store.upsertBuilding({ name, level, effect, appearance, description });
    case 'addBuilding':
      if (d.level !== undefined && !level) return;
      return store.upsertBuilding({ name, level, effect, appearance, description });
    case 'addTerritoryEffect':
      if (description || effect) store.upsertEffect({ name, desc: description || effect || '', source: territoryString(d.source) });
      return;
    case 'storeItem': {
      const quantity = territoryPositive('quantity' in d ? d.quantity : 'qty' in d ? d.qty : 1);
      if (quantity) store.storeItem({ name, quantity, category: territoryString(d.category), appearance,
        effect, desc: description, gradeDesc: territoryString(d.gradeDesc ?? d.quality) });
    }
  }
}

function applyTerritoryState({ key, value, op }: StateUpdate) {
  const store = useTerritory.getState();
  if (key === 'territory.progress' || key === 'territory.level') {
    const number = parseStateNumber(value);
    if (number === undefined) return;
    const delta = op === '-=' ? -number : number;
    if (key === 'territory.level') store.setLevel(op === '=' ? number : store.level + delta);
    else if (op === '=') store.setProgress(number);
    else store.addProgress(delta);
  } else if (typeof value === 'string' && op === '=') {
    if (key === 'territory.name') store.setTerritory({ name: value });
    if (key === 'territory.appearance') store.setTerritory({ appearance: value });
    if (key === 'territory.passiveOutput') store.setTerritory({ passiveOutput: value });
  }
}

export function applyTerritoryCommands(text: string): number {
  let n = 0;
  function countChange(write: () => void) {
    const before = useTerritory.getState();
    write();
    const after = useTerritory.getState();
    if (before === after) return;
    // 同值覆盖、超限拒绝、找不到目标均不计入演化回执。只比较被替换的游戏字段。
    const fields = ['unlocked', 'name', 'level', 'appearance', 'passiveOutput', 'buildProgress',
      'buildings', 'members', 'effects', 'storageItems'] as const;
    if (fields.some(k => before[k] !== after[k] && JSON.stringify(before[k]) !== JSON.stringify(after[k]))) n++;
  }
  try {
    // 按原始次序消费不同块和同一块中的调用。跳过字符串内的右括号和伪指令。
    const blocks = /<(upstore|state)\b[^>]*>([\s\S]*?)<\/\1>/gi;
    const calls = /\b(\w+)\s*\(((?:[^"'()]|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')*)\)/g;
    const state = (body: string) => {
      for (const update of parseStateBlock(body)) countChange(() => applyTerritoryState(update));
    };
    const explicitState = /<state\b/i.test(text);
    let end = 0;
    for (const block of text.matchAll(blocks)) {
      if (!explicitState) state(text.slice(end, block.index));
      end = block.index! + block[0].length;
      if (block[1].toLowerCase() === 'state') state(block[2]);
      else for (const call of block[2].matchAll(calls)) {
        const args = lenientJsonParse('[' + call[2] + ']');
        if (Array.isArray(args)) countChange(() => applyTerritoryCall(call[1], args));
      }
    }
    if (!explicitState) state(text.slice(end));
    const store = useTerritory.getState();
    store.reconcileMembers(useNpc.getState().npcs);
    store.dedupeStorage();
  } catch (e) { rethrowInStateTransaction(e); console.warn('[Territory] 指令应用失败:', e); }
  return n;
}

/* ════════════════════════════════════════════
   冒险团指令（仅主角单一冒险团）：
   <upstore> establishTeam / addTeamMember / removeTeamMember / addTeamPerk /
            deTeamPerk / startAssessment / resolveAssessment / addTeamDeed / setTeam
   <state>   team.exp / team.activity / team.rank / team.name
   applyTeamCommands(text) 一站式解析+应用，返回应用条数
════════════════════════════════════════════ */
const TEAM_RANK_SET = new Set(['E', 'D', 'C', 'B', 'A', 'S', 'SS', 'SSS']);
export function applyTeamCommands(text: string): number {
  const store = useTeam.getState();
  let n = 0;
  const blocks = extractUpstoreBlocks(text).join('\n');
  let m: RegExpExecArray | null;
  const objCall = (fn: string): RegExpExecArray[] => {
    const re = new RegExp(`\\b${fn}\\s*\\(\\s*(\\{[\\s\\S]*?\\})\\s*\\)`, 'g');
    const out: RegExpExecArray[] = []; let mm: RegExpExecArray | null;
    while ((mm = re.exec(blocks)) !== null) out.push(mm); return out;
  };
  const idObjCall = (fn: string): RegExpExecArray[] => {
    const re = new RegExp(`\\b${fn}\\s*\\(\\s*"([^"]+)"\\s*(?:,\\s*(\\{[\\s\\S]*?\\}))?\\s*\\)`, 'g');
    const out: RegExpExecArray[] = []; let mm: RegExpExecArray | null;
    while ((mm = re.exec(blocks)) !== null) out.push(mm); return out;
  };
  const idArgCall = (fn: string): RegExpExecArray[] => {
    const re = new RegExp(`\\b${fn}\\s*\\(\\s*"([^"]+)"\\s*\\)`, 'g');
    const out: RegExpExecArray[] = []; let mm: RegExpExecArray | null;
    while ((mm = re.exec(blocks)) !== null) out.push(mm); return out;
  };
  const pj = (raw: string): any | null => { const v = lenientJsonParse(raw); return v === undefined ? null : v; };

  try {
    for (const mm of objCall('establishTeam')) { const d = pj(mm[1]); store.establish({ name: d?.name }); n++; }
    for (const mm of objCall('setTeam')) { const d = pj(mm[1]); if (d) { store.setTeam({ name: d.name, disbanded: d.disbanded }); n++; } }
    for (const mm of idObjCall('addTeamMember')) { const d = mm[2] ? pj(mm[2]) : {}; store.upsertMember(mm[1], { role: d?.role, note: d?.note }); n++; }
    for (const mm of idArgCall('removeTeamMember')) { store.removeMember(mm[1]); n++; }
    for (const mm of objCall('addTeamPerk')) { const d = pj(mm[1]); if (d?.name) { store.upsertPerk({ name: String(d.name), desc: d.desc ?? d.effect ?? '', source: d.source }); n++; } }
    for (const mm of idArgCall('deTeamPerk')) { store.removePerk(mm[1]); n++; }
    for (const mm of objCall('startAssessment')) {
      const d = pj(mm[1]);
      const tr = String(d?.targetRank ?? '').toUpperCase();
      if (!TEAM_RANK_SET.has(tr)) continue;
      store.startAssessment(tr as TeamRank, typeof d.isEstablish === 'boolean' ? d.isEstablish : undefined);
      n++;
    }
    for (const mm of objCall('resolveAssessment')) { const d = pj(mm[1]); const r = String(d?.result ?? '').toLowerCase(); if (r === 'pass' || r === 'fail' || r === 'disband') { store.resolveAssessment(r); n++; } }
    for (const mm of objCall('addTeamDeed')) {
      const d = pj(mm[1]); if (!d) continue;
      const desc = d.description ?? d.desc ?? (typeof d === 'string' ? d : '');
      if (desc) { store.appendDeed({ time: d.time ?? '', location: d.location ?? '', description: desc }); n++; }
    }
  } catch (e) { rethrowInStateTransaction(e); console.warn('[Team] upstore 指令应用失败:', e); }

  // ── <state> 短指令 ──
  const stateText = extractStateBlocks(text).join('\n') || text;
  // 先读取本批建团或考核后的进度，合并所有数值指令后只判定一次晋级。
  const { teamExp, activity } = useTeam.getState();
  const progress = { exp: teamExp, activity };
  const progressRe = /\bteam\.(exp|activity)\s*(=|\+=|-=)\s*(-?\d+(?:\.\d+)?)/g;
  let progressCount = 0;
  while ((m = progressRe.exec(stateText))) {
    const key = m[1] as keyof typeof progress;
    const v = Number(m[3]);
    progress[key] = m[2] === '=' ? v : progress[key] + (m[2] === '+=' ? v : -v);
    progressCount++;
  }
  if (progressCount) store.setProgress(progress.exp, progress.activity);
  n += progressCount;
  const rankRe = /\bteam\.rank\s*=\s*"?(SSS|SS|S|A|B|C|D|E)"?/g;
  while ((m = rankRe.exec(stateText))) { store.setRank(m[1] as TeamRank); n++; }
  const nmRe = /\bteam\.name\s*=\s*"([^"]*)"/g;
  while ((m = nmRe.exec(stateText))) { store.setTeam({ name: m[1] }); n++; }
  const asRe = /\bteam\.assessment\s*=\s*"?(pass|passed|fail|failed|disband)"?/g;
  while ((m = asRe.exec(stateText))) { const r = m[1].startsWith('pass') ? 'pass' : m[1] === 'disband' ? 'disband' : 'fail'; store.resolveAssessment(r as any); n++; }

  return n;
}

// 注：第二参数 narrative 目前未被函数体使用——原是「全新副职业须正文有明确习得动作才建」的判据，
// 副职业改「配方星图」后只能由树加（已屏蔽正文 addSubProfession），该判据失效；以 _ 前缀标记有意保留入参槽，
// 调用方仍可传（被忽略），将来若要恢复正文级守卫可在此接回。
/** de* 指令的目标集合大小（删除前后比对判定"是否真的删到了东西"）；非可测 de* 返回 null。*/
function charTargetCount(charId: string, type: string): number | null {
  const ch: any = useCharacters.getState().characters[charId];
  switch (type) {
    case 'deSkill':          return ch?.skills?.length ?? 0;
    case 'deTrait':
    case 'deTalent':         return ch?.traits?.length ?? 0;
    case 'deTitle':          return ch?.titles?.length ?? 0;
    case 'deSubProfession':  return ch?.subProfessions?.length ?? 0;
    case 'deRecipe':         return (ch?.subProfessions ?? []).reduce((n: number, p: any) => n + (p.recipes?.length ?? 0), 0);
    case 'deAchievement':    return /^B\d+$/.test(charId) ? (usePlayer.getState().achievements?.length ?? 0) : null;
    default:                 return null;
  }
}

/* 第1期闸门（角色）：同批次精确去重 + 账本审计 + de* 目标不存在检测 + 结构化结果。
 * 内层逻辑(addSkill/deSkill/addTitle/副职业/配方/成就/事迹…)由 *Raw 原样承接，零侵入。
 * 旧调用方传 (cmds[, narrative]) 即可，返回值可忽略——向后兼容。 */
export function applyCharacterCommands(
  commands: CharCommand[],
  _narrative?: string,
  ctx: EvoCtx = { source: 'auto', turn: useItems.getState().itemTurn },
): EvoResult[] {
  const results: EvoResult[] = [];
  if (commands.length === 0) return results;
  const batch = new Set<string>();
  for (const cmd of commands) {
    const op = cmd.type;
    const ref = charRef(cmd.charId, cmd.payload);
    try {
      const key = charDigest(cmd.type, cmd.charId, cmd.payload);
      if (batch.has(key)) {
        recordEvo('char', ctx, op, ref, 'dup', '同批次重复指令');
        results.push({ ok: true, entity: 'char', op, ref, skipped: true, reason: 'dup' });
        continue;
      }
      batch.add(key);
      const isDe = op.startsWith('de');
      const before = isDe ? charTargetCount(cmd.charId, op) : null;
      applyCharacterCommandsRaw([cmd], _narrative);   // 委托内层，行为不变
      if (isDe && before != null) {
        const after = charTargetCount(cmd.charId, op);
        if (after != null && after === before) {   // 删除前后数量不变 = 没删到 = 目标不存在
          recordEvo('char', ctx, op, ref, 'fail', '目标不存在/未移除');
          results.push({ ok: false, entity: 'char', op, ref, reason: 'not_found' });
          continue;
        }
      }
      recordEvo('char', ctx, op, ref, 'applied');
      results.push({ ok: true, entity: 'char', op, ref });
    } catch (e: any) {
      rethrowInStateTransaction(e);
      recordEvo('char', ctx, op, ref, 'error', String(e?.message ?? e));
      results.push({ ok: false, entity: 'char', op, ref, reason: 'error', detail: String(e?.message ?? e) });
    }
  }
  return results;
}

function applyCharacterCommandsRaw(commands: CharCommand[], _narrative?: string): void {
  if (commands.length === 0) return;
  const store = useCharacters.getState();

  for (const cmd of commands) {
    try {
      const { type, charId, payload } = cmd;

      if (type === 'addSkill') {
        const d: any = payload;
        // AI 没给技能名时，从 desc/effect 首句提炼一个像样的名字（治"未知技能"占位·信息不全）；实在提不出用「无名绝学」
        let skName: string = d['1'] ?? d.name;
        if (!skName) {
          const src = String(d['4'] ?? d.desc ?? d.description ?? d['6'] ?? d.effect ?? '').trim();
          const first = (src.split(/[、，。；：,.;!?！？\n]/)[0] ?? '').trim();
          skName = (first && first.length <= 12) ? first : '无名绝学';
        }
        // 护栏：主角"物品附带技能"别漏进技能栏——装备/法宝 effect 里写的「附带【X】」随物品走，
        // AI 常误当角色学会 X。技能名若来自某件已装备物品的附带文本、且正文没写"内化成自身本领"，则不收录。
        if (charId === 'B1' && shouldBlockItemGrantedSkill(skName, _narrative)) {
          console.warn(`[Char] 拦截"物品附带技能"漏进技能栏：${skName}（来自已装备物品的附带能力·随物品走，未收录为主角本人技能。若确已内化成自身本领，请在正文写明或手动添加）`);
          continue;
        }
        // AI 常把品级写进 level（"传说·Lv.1"）→ 面板显示成「传说·传说·Lv.1」，质变后还会跟品级对不上。
        // 在写入边界剥掉；rarity 没给就用剥出来的补上（见 skillLevelNorm）。
        const lv = normalizeSkillLevel(d['2'] ?? d.level, d.rarity ?? d.tier);
        // NPC 技能是否新增/更新交由 AI（演化预设）判断，不再机械拦截
        store.addSkill(charId, {
          id:            d['0'] ?? d.id ?? `S_${charId}_${Date.now()}`,
          name:          skName,
          level:         lv.level,
          cooldown:      d['3'] ?? (typeof d.cooldown==='number'?String(d.cooldown):d.cooldown),
          desc:          d['4'] ?? d.desc ?? d.description ?? '',
          layers:        d['5'] ?? d.layers,
          effect:        d['6'] ?? d.effect ?? '',
          layerProgress: d['7'] ?? d.layerProgress,
          cost:          d['8'] ?? (typeof d.cost==='object'?undefined:d.cost),
          layerEffects:  d['9'] ?? d.layerEffects,
          // 固定格式补充字段（命名键）
          skillType:     d.skillType ?? d.type,
          rarity:        lv.rarity,
          target:        d.target,
          damage:        d.damage,
          attrBonus:     d.attrBonus ?? d.attr,
          tags:          Array.isArray(d.tags) ? d.tags : undefined,
          note:          d.note ?? d.remark ?? d['备注'],
          numeric:       combatPayload(d,'skill'),
        });
        console.log(`[Char] addSkill ${charId}: ${d['1'] ?? d.name}`);
      }

      else if (type === 'deSkill') {
        store.removeSkill(charId, payload as string);
        console.log(`[Char] deSkill ${charId}: ${payload}`);
      }

      // addTalent 为天赋首选指令；addTrait 为向后兼容别名，二者同通道
      else if (type === 'addTrait' || type === 'addTalent') {
        const d: any = payload;
        // 主角同名更新可能只给成长等级。仅新天赋回退 C，不能让缺省值把原来的 D 或负面变成 C。
        const name = d.name ?? d['0'] ?? '未知天赋';
        const previous = charId === 'B1' ? useCharacters.getState().characters.B1?.traits?.find(t => nameEq(t.name, name)) : undefined;
        store.addTrait(charId, {
          name:     previous?.name ?? name,
          desc:     d.desc ?? d.description ?? d['1'] ?? '',
          source:   d.source,
          effect:   d.effect ?? d['2'] ?? '',
          rarity:   d.rarity ?? d.tier ?? d.grade ?? previous?.rarity ?? 'C',
          category: d.category ?? d.type,
          level:    d.level,
          attrBonus: d.attrBonus ?? d.attr,
          note:     d.note ?? d.remark ?? d['备注'],
          numeric:  combatPayload(d,'talent'),
        });
        console.log(`[Char] ${type} ${charId}: ${d.name}`);
      }

      else if (type === 'deTrait' || type === 'deTalent') {
        store.removeTrait(charId, payload as string);
        console.log(`[Char] ${type} ${charId}: ${payload}`);
      }

      else if (type === 'addTitle') {
        const d: any = payload;
        const name = d.name ?? d['0'];
        if (!name) { console.warn('[Char] addTitle 缺少名称，跳过'); continue; }
        const previous = useCharacters.getState().characters[charId]?.titles?.find(t => t.name === name);
        store.addTitle(charId, {
          name,
          obtainedTime: d.obtainedTime ?? d.time ?? previous?.obtainedTime,
          rarity:       d.rarity ?? d.tier ?? previous?.rarity ?? 'C',
          source:       d.source ?? previous?.source,
          effect:       d.effect ?? previous?.effect,
          desc:         d.desc ?? d.description ?? previous?.desc,
          bonusEffect:  typeof d.bonusEffect === 'string' ? d.bonusEffect : previous?.bonusEffect,
          equipped:     d.equipped == null ? !!previous?.equipped : d.equipped === true || d.equipped === 'true',
        });
        console.log(`[Char] addTitle ${charId}: ${name}`);
      }

      else if (type === 'deTitle') {
        store.removeTitle(charId, payload as string);
        console.log(`[Char] deTitle ${charId}: ${payload}`);
      }

      else if (type === 'equipTitle') {
        store.equipTitle(charId, payload as string);
        console.log(`[Char] equipTitle ${charId}: ${payload}`);
      }

      // 成就（仅主角 B*；NPC 不建模成就）
      else if (type === 'addAchievement') {
        if (!/^B\d+$/.test(charId)) { continue; }
        const d: any = payload;
        const id = d.id ?? d['0'] ?? d.name;
        if (!id) { console.warn('[Char] addAchievement 缺少 id/name，跳过'); continue; }
        usePlayer.getState().addAchievement({
          id:        String(id),
          name:      d.name ?? '未命名成就',
          desc:      d.desc ?? d.description ?? '',
          category:  d.category ?? '其他',
          type:      d.type ?? '普通',
          rarity:    d.rarity ?? d.tier ?? '白色',
          hidden:    d.hidden === true || d.hidden === 'true',
          condition: d.condition ?? d.unlock ?? '',
          unlockTime: d.unlockTime ?? d.time,
        });
        console.log(`[Char] addAchievement ${charId}: ${id}`);
      }

      else if (type === 'deAchievement') {
        if (/^B\d+$/.test(charId)) usePlayer.getState().removeAchievement(payload as string);
      }

      else if (type === 'addSubProfession') {
        // 【铁则】副职业只能由主角在「副职业配方树」上点亮该树而获得——绝不由正文/AI 凭空添加。这里一律屏蔽。
        const d: any = payload;
        console.warn(`[Char] 已屏蔽正文/AI 添加副职业（副职业只能经副职业配方树获得）: ${d?.name ?? cmd.raw}`);
        continue;
      }
      else if (type === 'deSubProfession') {
        if (/^B\d+$/.test(charId)) store.removeSubProfession(charId, payload as string);
      }
      else if (type === 'addRecipe') {
        if (!/^B\d+$/.test(charId)) { continue; }   // 副职业仅主角
        const d: any = payload;
        const prof = d.prof ?? d.subProfession ?? d.profession;
        if (!prof || !d.name) { console.warn('[Char] addRecipe 缺少 prof/name'); continue; }
        store.addRecipe(charId, prof, {
          id: d.id ?? `R_${charId}_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
          name: d.name, tier: d.tier, progress: d.progress,
          materials: d.materials, output: d.output, desc: d.desc,
        });
        console.log(`[Char] addRecipe ${charId}/${prof}: ${d.name}`);
      }
      else if (type === 'deRecipe') {
        if (!/^B\d+$/.test(charId)) { continue; }   // 副职业仅主角
        const d: any = payload;
        if (typeof d === 'string') { const [p, nm] = d.split('::'); if (p && nm) store.removeRecipe(charId, p, nm); }
        else if (d.prof && d.name) store.removeRecipe(charId, d.prof, d.name);
      }
      else if (type === 'bumpRecipe') {
        // 练习/制作某配方：仅配方熟练度 += delta（副职业熟练度=树上潜能点，不再随正文 bump）
        if (!/^B\d+$/.test(charId)) { continue; }   // 副职业仅主角
        const d: any = payload;
        const prof = d.prof ?? d.subProfession ?? d.profession;
        const name = d.name ?? d.recipe;
        const delta = Number(d.delta ?? d.progress ?? d.amount);
        if (prof && name && Number.isFinite(delta) && delta !== 0) {
          store.bumpRecipe(charId, prof, name, delta);
          console.log(`[Char] bumpRecipe ${charId}/${prof}/${name}: ${delta > 0 ? '+' : ''}${delta}`);
        } else { console.warn('[Char] bumpRecipe 缺少 prof/name/delta', d); }
      }
      else if (type === 'bumpSubProf') {
        // 【铁则】副职业熟练度 = 在副职业配方树上耗费的潜能点（前端机械派生）——绝不由正文/AI bump。屏蔽。
        console.warn('[Char] 已屏蔽正文/AI 调整副职业总熟练度（副职业熟练度只来自配方树潜能点）');
        continue;
      }

      else if (type === 'addDeed') {
        const d: any = payload;
        const deed = {
          time:        (typeof d === 'object' ? d.time ?? d['0'] : '') ?? '',
          location:    (typeof d === 'object' ? d.location ?? d['1'] : '') ?? '',
          description: typeof d === 'string' ? d : (d.description ?? d['2'] ?? ''),
        };
        if (!deed.description) { console.warn('[Char] addDeed 缺少描述，跳过:', cmd.raw); continue; }
        if (/^[CG]\d+$/.test(charId)) {
          useNpc.getState().appendDeed(charId, deed);          // NPC → npcStore
        } else if (/^F\d+$/.test(charId)) {
          useFaction.getState().appendDeed(charId, deed);       // 势力 → factionStore
        } else {
          usePlayer.getState().appendPlayerDeed(deed);          // 主角(B*) → playerStore
        }
        console.log(`[Char] addDeed ${charId}: ${deed.description}`);
      }

      else if (type === 'addMemory') {
        const d: any = payload;
        const entry = {
          time:     (typeof d === 'object' ? d.time ?? d['0'] : '') ?? '',
          location: (typeof d === 'object' ? d.location ?? d['1'] : '') ?? '',
          content:  typeof d === 'string' ? d : (d.content ?? d.description ?? d['2'] ?? ''),
        };
        if (!entry.content) { console.warn('[Char] addMemory 缺少内容，跳过:', cmd.raw); continue; }
        store.appendMemory(charId, entry);                      // → characterStore.shortTerm
        console.log(`[Char] addMemory ${charId}: ${entry.content}`);
      }

    } catch (e) {
      rethrowInStateTransaction(e);
      console.warn('[Char] 指令应用失败:', cmd, e);
    }
  }
}
