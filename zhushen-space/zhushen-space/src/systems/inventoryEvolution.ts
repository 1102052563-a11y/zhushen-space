import { generationLog, generationScope, reportGenerationFailure } from './generationDiagnostics';
import {
  NARRATIVE_FIRST_RULE, ITEM_FIXED_FORMAT_RULE, ITEM_GRADE_TABLE_RULE, EQUIP_CODEX,
  ITEM_ACQUIRE_RULE, ITEM_DESTROY_GUARD_RULE, ITEM_COT_RULE, ITEM_EVOLUTION_CODEX, ITEM_EXACT_REF_RULE,
  ITEM_UPDATE_RULE, ITEM_STABLE_ON_MENTION_RULE,
  EVO_REGISTER_GAINS_RULE,
} from '../promptRules';
import { useGame } from '../store/gameStore';
import { useSettings } from '../store/settingsStore';
import { apiChatFallback } from './apiChat';
import { requestEvolutionCommands } from './requestEvolutionCommands';
import {
  parseAllStateUpdates, parseAllItemCommands, buildItemFeedback, detectUnregisteredCurrencyGains, stripStateBlocks,
} from './stateParser';
import { exactSource } from './ownedTransfer';
import { refOf } from './ledger/itemLedger';
import { useLedger } from './ledger/ledgerStore';
import { scanCjkCurrencyUpdates } from './stateApply';
import { useTerritory } from '../store/territoryStore';
import { useAccountVault } from '../store/accountVaultStore';
import { effectiveResource } from './derivedStats';
import { currentPlayerStats } from './playerVitals';
import { StateTransactionError } from './stateTransaction';
import { settleItemReply } from './evolutionSettlement';
import { withoutReviewedGrant } from './settlementReplay';
import { recordTurnNotice } from './turnChanges';
import { useTurnChanges } from '../store/turnChangesStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { contextBudget, readMvuContext } from './mvu/contextOptions';
import { combatScene } from './mvu/castLoadoutView';
import { visibleFacilityGrants } from './vaultVisibility';
import { useItems, formatItemLine, isResourcePseudoItem } from '../store/itemStore';
import type { ItemPresetEntry } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { isCompanionTag, ownerOf } from './petEvolution';
import { useNpc } from '../store/npcStore';
import { useMisc } from '../store/miscStore';
import { isHomeWorld } from './worldScope';
import { getPrompt } from '../store/promptOverrideStore';
import { evolutionDue, evolutionHeading, type EvolutionContext as Schedule } from './evolutionSchedule';
import { settledLocally } from './settledEvolution';
import type { TurnSettlement } from './turnSettlement';
import { blockedOutput, lengthLimit, variableTiming } from './completionStatus';
import { jsonMode, standardBatch, variableFormat } from './variableBatch';
import { completeEvolutionCommands, evolutionRoute, evolutionSampling, type EvolutionContext } from './evolutionRequest';

/* ─── 物品管理阶段：构建注入 system prompt（替换模板变量）─── */
function buildItemPhaseSystemPrompt(entries: ItemPresetEntry[], narrative: string, focus?: string): string {
  const { items: carried, currency } = useItems.getState();
  const options = readMvuContext(useSettings.getState().mvuContext);
  const fight = !!focus && options.battleFocus && contextBudget(options) > 0 && useMisc.getState().turnCount > options.fullTurns &&
    !/脱离战斗|战斗结束|战后清点|整理背包|清点背包|撤离|切换|换装|换上/.test(focus) && combatScene(focus,narrative,'');
  const items = fight ? carried.filter(it=>it.equipped || it.tactical ||
    /重要物品|消耗品|灵药|丹药|阵具|符箓/.test(it.category) || /恢复|解毒|爆炸|手雷|炸弹|急救|弹药|替身/.test(it.name+it.effect) ||
    [narrative,focus].some(text=>text?.includes(it.name)||text?.includes(it.id))) : carried;
  const { player } = useGame.getState();

  // 普通轮次仅压缩未被提及的非装备条目。持有人、编号、名称和数量始终可查，避免漏判重名物品。
  function line(item: { id: string; name: string; quantity?: number; equipped?: boolean; locked?: boolean }) {
    if (!focus || item.equipped || item.locked || focus.includes(item.name) || focus.includes(item.id)) return formatItemLine(item);
    return '[' + item.id + '] ' + item.name + ' ×' + (item.quantity ?? 1) + '（索引）';
  }
  const inventoryText = items.length > 0
    ? items.map(line).join('\n')
    : '（背包为空）';

  // 装备槽
  const equippedItems = items.filter((it) => it.equipped);
  const equipmentText = equippedItems.length > 0
    ? equippedItems.map((it) => `${it.equipSlot ?? '未知槽位'}: ${it.name} [${it.id}]`).join('\n')
    : '（未装备任何物品）';

  // 货币
  const ssText = `乐园币:${currency.乐园币} 灵魂钱币:${currency.灵魂钱币}`;

  // 下一个可用物品 ID
  const maxId = [...carried,...useItems.getState().personalVault].reduce((m, it) => Math.max(m, parseInt(it.id.replace(/^I_B1_/, '')) || 0), 0);
  const nextItemId = `I_B1_${String(maxId + 1).padStart(2, '0')}`;

  // NPC 角色注册表（让物品管理阶段把装备挂到已存在的 NPC ID 上，而非新建）
  const roster = Object.values(useNpc.getState().npcs);
  const npcRecords = fight ? roster.filter(r=>r.onScene || isCompanionTag(r) || focus.includes(r.id) || focus.includes(r.name)) : roster;
  const npcExistingIds = ['B1（玩家）', ...npcRecords.map((r) => `${r.id}(${r.name})${r.onScene ? '·在场' : '·离场'}`)].join(', ');
  const npcCNums = roster.map((r) => r.id.match(/^C(\d+)$/)?.[1]).filter(Boolean).map(Number);
  const npcNextId = `C${npcCNums.length > 0 ? Math.max(...npcCNums) + 1 : 1}`;
  const npcOnscreenText = npcRecords.filter((r) => r.onScene && !r.isDead).length > 0
    ? npcRecords.filter((r) => r.onScene && !r.isDead).map((r) => `[${r.id}] ${r.name} 阶位:${r.realm || '未知'}${r.npcTag ? ' 标签:' + r.npcTag : ''}${isCompanionTag(r) ? ' 主人:' + ownerOf(r) : ''}`).join('\n')
    : '（无在场NPC）';
  // 已持有的 NPC 物品清单（带真实ID + 持有者）——让物品阶段勿对已存在的 NPC 物品重复 createItem。
  // 纳入「在场 NPC」+「随行的随从/宠物（即便离场也跟着主角走）」：否则离场随从的持有物对物品阶段隐身，
  // 会被重复 createItem / updateItem·destroyItem 匹配不到。离场随行者标注「·随行(离场)」。
  const npcItemHolders = npcRecords.filter((r) => !r.isDead && (r.onScene || isCompanionTag(r)));   // 随行=随从/宠物/召唤物（isCompanionTag 统一判定，此前散写漏了召唤物）
  const npcItemsList = npcItemHolders
    .flatMap((r) => (r.items ?? []).map((it) =>
      `${line(it)} —— 持有者 ${r.id}(${r.name || r.id})${r.onScene ? '' : '·随行(离场)'}`));
  const npcItemsText = npcItemsList.length > 0 ? npcItemsList.join('\n') : '（无在场NPC持有物）';

  // 玩家基本状态
  const { maxHp: _pMaxHp, maxEp: _pMaxEp, derived } = currentPlayerStats();
  const playerSnapshot = `B1 玩家 HP:${effectiveResource(player.hp, player.maxHp, _pMaxHp)}/${_pMaxHp} EP:${effectiveResource(player.mp, player.maxMp, _pMaxEp)}/${_pMaxEp} SAN:${player.san}/${player.maxSan} 物攻:${derived.patk} 物防:${derived.pdef} 法攻:${derived.matk} 法防:${derived.mdef} 积分:${player.points}`;

  const vars: Record<string, string> = {
    story_text:             narrative,
    user_input:             '',
    player_items:           inventoryText,
    npc_items:              npcItemsText,
    owner_items:            inventoryText,
    character_items:        inventoryText,
    player_equipment:       equipmentText,
    character_snapshot:     playerSnapshot,
    spirit_stones:          ssText,
    next_available_item_id: nextItemId,
    // NPC 角色注册表（让物品管理阶段复用正确的 NPC ID，避免把装备挂到新 ID 上）
    existing_character_ids: npcExistingIds,
    next_available_npc_id:  npcNextId,
    onscreen_characters:    npcOnscreenText,
    offscreen_biographies:  '',
    beasts_summary:         '',
    focus_list:             '',
    world_factors:          '',
    world_map_pois:         '',
    current_time:           (() => { try { const m = useMisc.getState(); return m.worldTime || m.paradiseTime || ''; } catch { return ''; } })(),
    current_location:       (() => { try { return usePlayer.getState().profile.location || ''; } catch { return ''; } })(),
  };

  return entries
    .filter((e) => e.enabled)
    .map((e) => {
      let content = e.content;
      for (const [k, v] of Object.entries(vars)) {
        // 同时替换 ${key} 和 {{key}} 两种格式
        content = content.replace(new RegExp(`\\$\\{${k}\\}`, 'g'), v);
        content = content.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v);
      }
      return content;
    })
    .join('\n\n');
}

/* 已收纳物品（领地仓库 + 账户仓库）注入规则：告诉物品演化阶段——这些物品是玩家**主动收纳**的、
   不在背包属正常、绝非丢失，别因近几回合正文提过就 createItem 补回背包。
   根治「上回合塞进领地/账户仓库、这回合又被物品阶段当"到手却缺失"补回背包」。空则返回 ''。 */
function stowedItemsRule(cap = 60): string {
  const out: string[] = [];
  try {
    for (const it of useTerritory.getState().storageItems ?? [])
      out.push(`${it.name}${it.gradeDesc ? '·' + it.gradeDesc : ''}${(it.quantity ?? 1) > 1 ? '×' + it.quantity : ''}（领地仓库）`);
  } catch { /* */ }
  try {
    for (const e of Object.values(useAccountVault.getState().entries ?? {})) {
      const it: any = (e as any).item;
      if (it?.name) out.push(`${it.name}${it.gradeDesc ? '·' + it.gradeDesc : ''}${((e as any).quantity ?? 1) > 1 ? '×' + (e as any).quantity : ''}（账户仓库）`);
    }
  } catch { /* */ }
  if (out.length === 0) return '';
  const list = out.slice(0, cap).join('\n') + (out.length > cap ? `\n…（另有 ${out.length - cap} 件已收纳，同理不补回背包）` : '');
  return '\n【已收纳·勿补回背包·铁则（防"存进仓库又被补回来"）】以下物品玩家已**主动存入领地仓库/账户仓库**（这是背包之外的独立存储）——它们**不在背包属正常、绝非丢失**：\n'
    + list
    + '\n即便最近几回合正文写到主角获得/持有过它们，只要**本回合正文没有再次明确新入手**，就**绝不 createItem 把它们补回背包**（它们只是被收起来了、不是丢了）。把它们当作 player_items 之外的合法存在，别当"该有却缺失"去补。';
}

// 无预设条目时的内置兜底提示词
const ITEM_FALLBACK_PROMPT: ItemPresetEntry = {
  identifier: 'builtin-item-fallback', name: '物品管理', enabled: true, role: 'system',
  content: [
    '只记录本轮已经发生、尚未入账的物品和钱款。不因清单空缺补发装备。已有物品只按编号修改实际变化的字段。',
    'B1 背包\n${player_items}\n已穿戴\n${player_equipment}\n钱包\n${spirit_stones}\n在场人物\n${onscreen_characters}\n持有物\n${npc_items}',
    '新物品用 createItem，参数为 owner、完整 item 对象、acquisition。',
    '已有物品修改用 updateItem；使用、销毁、转交、穿脱分别用 consumeItem、destroyItem、transferItem、equipItem、unequipItem，货币用 transferCurrency。',
  ].join('\n'),
};

// 间隔内的旧楼可能已由正文 state 或上一次未全部成功的物品阶段入账。读档后短流水为空，再核对相邻快照。
function previouslyCredited(turn: number, currency: string) {
  if (useTurnChanges.getState().records.some(r => r.turn === turn && r.status === 'applied' &&
    r.changes.some(c => c.target?.kind === 'wallet' && c.target.key === currency &&
      typeof c.after === 'number' && typeof c.before === 'number' && c.after > c.before))) return true;
  const key = currency === '乐园币' ? 'parkCoin' : 'soulCoin';
  const snapshots = useTurnInsight.getState().snapshots;
  const after = snapshots.find(s => s.turn === turn)?.player?.[key];
  const before = snapshots.find(s => s.turn === turn - 1)?.player?.[key];
  return after != null && before != null && after > before;
}

// 仅把明确到手的具名实物交给模型复核。名字不能代替物品指令，更不能据此猜数量或创建背包条目。
function gainedItems(story: string): string[] {
  const names = new Set<string>();
  const prose = stripStateBlocks(story).replace(/<(think|thinking|analysis|世界结算)>[\s\S]*?<\/\1>/gi, '');
  for (const sentence of prose.split(/[。；;！!\n]/)) {
    const text = sentence.replace(/[\s*]/g, '');
    if (/预告|预览|假如|如果|假设|回忆|上次|尚未|未到账|未交付|取消|[？?]/.test(text)) continue;
    const gain = /^【?(?:你|玩家|主角|B1)?(?:已经?)?(?:获得|得到|拿到|捡[到起]|拾[取得]|收下|领[到取用]|买下|购得|缴获|收到|接过)了?(物品|道具|装备|材料)?[：:】]*(.+)$/.exec(text);
    if (!gain) continue;
    const [, kind, body] = gain;
    // 只认完整名词，避免把「获得【铜钥匙】的线索」解释为获得钥匙。
    const goods = body.split(/[，,]/, 1)[0];
    if (/线索|机会|资格|消息|许可|情报|承诺|使用权|所有权|制作方法|(?:并|随后|然后|之后)/.test(goods)) continue;
    for (const part of goods.split(/、|[和与及](?=[「【『])/)) {
      const match = /^([一二三四五六七八九十两\d]+[个把件枚瓶支块份卷张盒袋柄本颗根包])?(?:[「【『]([^「【『」】』<>]{2,30})[」】』]|([^「【『」】』×<>：:]{2,24}?))(?:[×xX]\d+)?】?$/.exec(part);
      if (!match) continue;
      const [, unit, quoted, plain] = match;
      const name = quoted || plain;
      if (!kind && !unit && !quoted && !/(?:钥匙|凭证|药剂|药水|绷带|卷轴|宝箱|宝石|矿石|碎片|铁片|石片|[刀剑枪盾弓弩甲盔杖斧锤矛刃])$/.test(name)) continue;
      if (/天赋|称号|技能(?!书|卷轴)|状态|成就|经验|声望|好感|属性点|货币|钱币|乐园币|魂币|金币|银币|铜币|世界之源/.test(name)
        || isResourcePseudoItem({ name }) || name === useMisc.getState().localCurrencyName) continue;
      names.add(name);
    }
  }
  return [...names];
}

// 已保管、同楼已处理（包括随后消耗或转出）、设施发放及待本地补建的物品均不能再次索取。
function missingGains(names: string[], turn: number, book: TurnSettlement, granted: string[]) {
  if (!names.length) return [];
  const handled = new Set([
    ...granted, ...book.deferred.map(refOf),
    ...useItems.getState().items.map(it => it.name),
    ...(useTerritory.getState().storageItems ?? []).map(it => it.name),
    ...Object.values(useAccountVault.getState().entries ?? {}).map(entry => entry.item?.name),
    ...useLedger.getState().eventsOfTurn(turn).filter(e => e.entity === 'item' && e.outcome === 'applied').map(e => e.ref),
  ]);
  return names.filter(name => !handled.has(name));
}

// 单为漏掉的实物发起的复核没有改动其他库存或钱包的权限。整批预检通过后才交给原结算器。
function checkGainReply(text: string, names: string[]) {
  const allowed = new Set(names);
  if (/<(?:state|edit)\b/i.test(text)) throw Error('实物补漏只接受物品调用');
  for (const { type, data } of parseAllItemCommands(text)) {
    const item = data.item ?? data;
    let name: string | undefined;
    if (type === 'createItem' && (data.owner ?? item.owner ?? 'B1') === 'B1') name = item['1'] ?? item.name;
    if (type === 'transferItem' && data.to === 'B1' && data.from !== 'B1')
      name = exactSource(useNpc.getState().npcs[data.from]?.items ?? [], data)?.name;
    if (!name || !allowed.delete(name)) throw Error('实物补漏含未请求的操作或物品，请核对返回内容');
  }
}

interface InventoryContext extends EvolutionContext {
  granted(): string[];
  eventBook(turn?: number): TurnSettlement;
  setItemPhaseRunning(value: boolean): void;
  setItemPhaseLog(value: string | ((old: string) => string)): void;
}

export function createInventoryEvolution(ctx: InventoryContext) {
  const { currentTurn, granted, evolutionTurn, eventBook,
    setItemPhaseRunning, setItemPhaseLog } = ctx;

  /* ─── 物品管理核心执行（供自动和手动共用）─── */
  async function runItemManagementPhaseCore(narrative: string, schedule?: Schedule) {
    const itemState = useItems.getState();
    const { settings } = itemState;
    const facilityGranted = granted();   // 本回合设施(开箱/合成)已确定性发放并入库之物 → 物品阶段勿再 createItem（防"开完箱正文又生成一批"）

    const book = eventBook(currentTurn());
    if (schedule && settledLocally(book, schedule)) {
      schedule.skip('item', '本轮流水已逐条核实，省去物品演化请求');
      return false;
    }
    // 检查：API 配置
    const chain = evolutionRoute('item');

    if (!chain[0]?.baseUrl || !chain[0]?.apiKey) {
      const guard = evolutionTurn(currentTurn(), 'item');
      reportGenerationFailure({ label: '物品演化', stage: '配置', error: '启用的演化没有可用的接口或密钥，本次没有发出请求。' }); console.warn('[Item] API 未配置（设置→物品管理→API设置）');
      setItemPhaseRunning(false);
      setItemPhaseLog('⚠ 物品阶段：API 未配置');
      setTimeout(() => { if (guard.latest()) setItemPhaseLog(''); }, 5000);
      return;
    }

    // 旧版智能筛选可能只留下场景和原著边界，甚至已经删除停用条目。补齐库存与基本调用说明，不修改存档中的规则。
    const allEntries     = settings.entries ?? [];
    const enabledEntries = allEntries.filter((e) => e.enabled);
    const usingFallback  = !enabledEntries.some(e => /(?:\$\{|\{\{)(?:player|owner|character)_items\}/.test(e.content));

    // ── 诊断日志 ──
    console.log('[Item] ========= 物品阶段诊断 =========');
    console.log('[Item] 预设名称:', settings.presetName || '（无）');
    console.log('[Item] 总条目数:', allEntries.length, '| 已启用:', enabledEntries.length);
    console.log('[Item] 使用兜底:', usingFallback);
    if (enabledEntries.length > 0) {
      console.log('[Item] 已启用条目:', enabledEntries.map((e) => `"${e.name}"(${e.content.length}字)`).join(' / '));
    }

    // ── 本回合快照 / 回退 ──
    // 已确认的货币与消耗保留凭据。手动补跑不可先回滚整包，否则接口失败会丢失当前回合的变化。
    const { turn, current, latest, signal } = evolutionTurn(currentTurn(), 'item');
    if (schedule && !schedule.take('item', '物品演化')) return false;
    setItemPhaseRunning(true);
    setItemPhaseLog('物品管理阶段处理中…');
    console.log(`[Item] API 路由: ${chain.length} 条 | 首选 model: ${chain[0]?.modelId}`);

    const responseCheck = generationScope();
    try {
      // 物品演化发送【全部正文】（不截断），确保整段剧情里的物品/货币变化都能被处理
      const trimmedNarrative = narrative;
      // 注：NPC 初始装备/储物改由码内 backfillNpcStarterKits 在登场时确定性发放（不依赖本阶段时序）；
      //     本阶段对 NPC 物品也只按「明确入手」规则增减（与主角一致），不再强制补全，避免重复/换名生成。

      // system prompt：只放规则，正文放到 user 消息里
      const focus = schedule?.smart && schedule.plan && !book.needsReview && !book.deferred.length &&
        !/装备|升级|强化|词缀|耐久|修理|修复|改造|镶嵌|损毁|替换|鉴定|合成|所有|全部|整包|updateItem|equipItem|destroyItem/i.test(schedule.raw)
        ? schedule.raw : undefined;
      const { allowAutoEquip, allowAutoEquipNpc, variableJson } = useSettings.getState();
      const rules = usingFallback ? [...enabledEntries, ITEM_FALLBACK_PROMPT] : enabledEntries;
      const visibleGranted = visibleFacilityGrants(facilityGranted);
      const systemPrompt = buildItemPhaseSystemPrompt(rules, '', focus)
        + '\n当前自动穿戴开关：主角' + (allowAutoEquip ? '开启' : '关闭') + '，NPC ' + (allowAutoEquipNpc ? '开启' : '关闭') +
          '。关闭的一方新物品只入包，不为其输出穿戴命令。'
        + (focus ? '\n标记「索引」的条目仅用于核对归属、数量和去重，未列出的效果、词缀和评分均须保留，不可补写。' : '')
        + '\n\n' + NARRATIVE_FIRST_RULE + '\n' + ITEM_FIXED_FORMAT_RULE + '\n' + ITEM_GRADE_TABLE_RULE + '\n' + getPrompt('EQUIP_CODEX', EQUIP_CODEX)
        + '\n【穿戴装备处理·换装≠销毁】① **替换/换装**：穿上新装备时只需对**新装备** equipItem（引擎会自动把同槽位的旧装备卸回储存空间）——被换下来的旧装备**只是脱下放回储存空间、并没有消失，绝对不要对它 destroyItem 或 consumeItem**（这是最常见的误删，务必避免）。② 只有正文**明确**把某件装备"丢弃/扔掉/卖掉/损毁/被夺走/送人"时，才对那件 destroyItem（引擎会自动先卸下再销毁）。③ 不要无故销毁正在穿的装备；已装备物品一律不要 consumeItem。'
        + '\n【destroy/consume 必带物品名+原因】destroyItem/consumeItem **必须带 "name" 字段=物品全名**（与背包清单一致），itemId 用清单里的真实 ID；引擎优先按 name 匹配。**严禁臆造 itemId**——若不确定 ID，只写 name。**还必须带 "reason" 字段**＝一句话说明它为何消失，并据正文如实区分「被使用/消耗」(喝下、吃掉、开启、激活、引爆、投掷…) 还是「损坏/丢弃/失去」(碎裂、熔毁、报废、丢弃、卖掉、送人、被夺走…)——这句会原样显示在「最近删除」里给玩家看。例：destroyItem({"name":"白色宝箱","reason":"开启后化作光点消失"})；destroyItem({"name":"精钢长剑","reason":"被酸液彻底腐蚀熔毁"})；consumeItem({"name":"残旧的止血绷带","quantity":1,"reason":"包扎伤口用掉"})。'
        + '\n' + ITEM_ACQUIRE_RULE
        + '\n' + ITEM_DESTROY_GUARD_RULE
        + '\n【勿重复生成·读已有清单】生成前先核对两份"已有清单"：主角背包(player_items) 与 在场NPC持有物(npc_items)。'
        + '只有确认是清单里的同一件物品时才沿用已有 itemId，用 updateItem 修改。清单里已有的实物换了持有人只写 transferItem。'
        + '正文明确新入手的不同物品要逐件 createItem，名称或部位相近不能证明是同一件。同一持有人又获得同名、同品质、同用途的可堆叠物时，用 updateItemQuantity 写入增加后的总量。'
        + '\n【物品归属·唯一持有者铁则（防串包）】每件物品**只属于一个持有者**：createItem 的 owner 必须是该物品**真正拥有者**的确切编号（玩家=B1；某 NPC=其真实 C 编号，见「NPC 角色注册表」），不要用名字或编错的 ID。'
        + '**玩家给某一个队友买的/某个角色获得的装备，就只进那一个角色的包**——严禁因为"队伍/在场多人"就把同一件（或同名同款）装备复制分发给其他 NPC；正文里属于 A 的东西绝不写到 B 名下。'
        + '一件具体装备只 createItem 一次、owner 只填一个；归属拿不准时，宁可只发给最明确的那一个，也不要复制成多份分给多人。'
        + '\n' + ITEM_UPDATE_RULE + '\n' + ITEM_STABLE_ON_MENTION_RULE + '\n' + ITEM_EXACT_REF_RULE
        + '\n' + getPrompt('ITEM_COT_RULE', ITEM_COT_RULE) + '\n' + getPrompt('ITEM_EVOLUTION_CODEX', ITEM_EVOLUTION_CODEX)
        + '\n' + EVO_REGISTER_GAINS_RULE   // 差分对账：所得必登(防漏)、失才删(防误删)、没变就别碰(防漂移)
        + stowedItemsRule()   // 已收纳(领地仓库/账户仓库)清单+勿补回背包铁则：根治"存进仓库又被补回背包"
        + (visibleGranted.length
          ? `\n【设施已发放物·绝不重复建档（最高铁则）】本回合以下物品**已由系统设施（开箱/合成等）确定性发放，并已在上面的背包清单里**：${visibleGranted.join('、')}。即使本轮正文描述主角开启宝箱／取出／获得了它们，那说的就是这几件——它们**已经在背包里了**，**绝对不要对它们 createItem**（否则同一件会变成两条重复条目！）。正文提到这些名字（或其略写／别称）时，一律当作背包里已有的那一条，需要时最多 updateItem，**绝不新建**。`
          : '');

      // 正文和本轮已结算流水只放在用户消息中，模型只返回尚未落地的变化。
      const { localCurrencyName, localCurrency, worldName } = useMisc.getState();
      const localNote = localCurrencyName && !isHomeWorld(worldName)
        ? '\n本世界当地货币为' + JSON.stringify(localCurrencyName) + '，B1 当前余额为 ' + localCurrency +
          '。本楼实际交付且未入账的当地款项用 transferCurrency，type 写“当地货币”。已登记的同笔款项不要再写，不能换算成乐园币。'
        : '';
      const userContent = `${evolutionHeading(schedule)}\n${trimmedNarrative}${book.brief()}${localNote}\n\n---\n请核对持有人、库存、正文与已结算流水。首次入库时填齐该类物品的适用词条；已入账或仅被提及的物品、钱款和 NPC 初始装备不得重复发放。${variableJson ? '仅提交尚未结算的调用。' : '仅在一个 <upstore> 中逐行写尚未结算的调用。'}参数用双引号 JSON。实际使用才消耗，用 consumeItem 的 quantity，定量药效由程序结算，勿重复报回复。变更总量用 updateItemQuantity 的 newQuantity。转账 transferCurrency 给出 from、to、type、amount，玩家固定 B1，金额为正整数。${variableJson ? '' : '无变化返回 <upstore></upstore>。'}不要输出分析过程。`;

      console.log('[Item] system prompt 长度:', systemPrompt.length,
        '| 前200字:', systemPrompt.slice(0, 200).replace(/\n/g, '↵'));
      console.log('[Item] user 消息长度:', userContent.length);

      const response = await requestEvolutionCommands('物品', chain, systemPrompt, userContent, { current, signal }, responseCheck, schedule);
      if (!response || !current() || signal?.aborted) return false;
      const { cleanReply, reply, corrected } = response;
      // 手动重算只在有写入时刷新自动档。分别检查两次同步事务，排除等待补漏期间的无关改动。
      let written = false, itemCount = 0, stateCount = 0;
      const settle = (commands: string, retry = false) => {
        const { items, currency } = useItems.getState();
        const beforeLocal = useMisc.getState().localCurrency;
        const { npcs } = useNpc.getState();
        const result = settleItemReply(book, commands, facilityGranted, retry);
        const after = useItems.getState();
        const changed = items !== after.items || npcs !== useNpc.getState().npcs || beforeLocal !== useMisc.getState().localCurrency ||
          currency.乐园币 !== after.currency.乐园币 || currency.灵魂钱币 !== after.currency.灵魂钱币;
        if (changed) {
          written = true;
          itemCount += result.itemResults.filter(entry => entry.ok && !entry.skipped).length;
          stateCount += parseAllStateUpdates(commands).length + scanCjkCurrencyUpdates(commands).length;
        }
        return { itemResults: result.itemResults, changed };
      };
      const pending = () => {
        const reason = written ? '物品补漏失败，已保留生效的指令，请复核库存和余额' : '物品补漏失败，请复核库存和余额';
        recordTurnNotice({ turn, eventId: 'item-retry:' + turn, source: 'item-phase-retry', status: 'pending', reason });
        setItemPhaseLog('⚠ ' + reason);
        return !schedule && written;
      };

      const { itemResults } = settle(cleanReply);
      const itemFeedback = buildItemFeedback(itemResults);
      // 手动批量的完整选区仍是核对范围。自动跨楼时，按每楼原回合查账，不能把参考历史当成本楼的漏登。
      const pendingFloors = schedule?.pending ?? [{ turn, content: schedule?.latest ?? narrative }];
      const gains = pendingFloors.map(floor => ({ turn: floor.turn, names: gainedItems(floor.content) }));
      const missingItems = () => gains.flatMap(floor => missingGains(floor.names, floor.turn, book, facilityGranted));
      const missingCurrency = () => pendingFloors.map(floor => {
        const story = !book.mvuMode && !book.mvu && floor.turn === turn ? withoutReviewedGrant(floor.content, turn) : floor.content;
        const feedback = detectUnregisteredCurrencyGains(story, floor.turn, k =>
          book.paid(k) || (floor.turn < turn && previouslyCredited(floor.turn, k)));
        return feedback && floor.turn < turn ? '【前' + (turn - floor.turn) + '回合正文】' + feedback : feedback;
      }).filter(Boolean).join('\n');
      const uncredited = missingItems(), currencyFeedback = missingCurrency();
      const gainsOnly = uncredited.length && !itemFeedback && !currencyFeedback;
      const gainFeedback = uncredited.length ? '本次核对范围内有到手记录，但未查到对应实物：' + uncredited.map(n => '「' + n + '」').join('、')
        + '。核对原句和持有人，只补主角实际收到且未登记的物品，名称照抄。新增用 createItem，清单中已有实物的交接用 transferItem。不要为预告、回忆或重复提及补发。' : '';
      const feedback = [itemFeedback, gainFeedback, currencyFeedback].filter(Boolean).join('\n\n');
      if (feedback) {
        const firstFailure = responseCheck.fail('部分物品更新未生效。' + feedback);
        if (corrected || (schedule && !schedule.take('item', '物品补漏'))) return pending();
        console.log('[Item] 检测到未生效指令，回喂自纠：\n' + feedback);
        setItemPhaseLog('物品阶段：修正未生效指令中…');
        const repairCheck = generationScope();
        try {
          const repairFormat = variableJson ? variableFormat('物品') : '只输出修正后的 <upstore> 指令块，不要任何其它文字。';
          const { content: retry, finish } = repairCheck.watch(await apiChatFallback(chain, [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userContent },
            { role: 'assistant', content: reply },
            { role: 'user', content: feedback + '\n\n仅补未生效的变化，不重复上次成功的操作。' + repairFormat
              + (gainsOnly ? '本次只允许补上述实物到 B1，禁止扣款、改动其他库存或重复发放。' : '') },
          ], { ...(variableJson ? { extraForApi: jsonMode, reviewTask: 'itemRepair' as const } : { promptTask: 'itemRepair' as const }),
            extra: evolutionSampling(), signal, timeoutMs: variableTiming.timeoutMs, firstByteTimeoutMs: variableTiming.firstByteTimeoutMs, requireContent: true, label: '物品补漏' }));
          if (!current() || signal?.aborted) return false;
          if (blockedOutput(finish)) throw Error('接口未提供可执行的物品补漏结果');
          if (lengthLimit(finish)) throw Error('物品补漏达到输出上限，未执行可能截断的指令');
          const cleanRetry = completeEvolutionCommands(standardBatch(retry, '物品'), '物品补漏', false, repairCheck.repairs);
          if (gainsOnly) checkGainReply(cleanRetry, missingItems().filter(name => uncredited.includes(name)));
          const result = settle(cleanRetry, true);
          const remaining = buildItemFeedback(result.itemResults) ||
            (missingItems().length && '物品补漏后仍未登记正文中的实物所得') ||
            (missingCurrency() && '物品补漏后仍未登记正文中的货币所得') ||
            (itemFeedback && !result.changed && '物品补漏未产生可核对的变更');
          if (remaining) {
            repairCheck.fail(remaining);
            return pending();
          }
          if (firstFailure) generationLog.recovered([firstFailure]);
        } catch (e: any) {
          if (e instanceof StateTransactionError) throw e;
          if (!current() || signal?.aborted) return false;
          repairCheck.fail(e);
          console.warn('[Item] 回喂自纠失败:', e?.message ?? e);
          return pending();
        }
      }
      if (!current()) return false;
      schedule?.applied('item');
      setItemPhaseLog(
        written
          ? `✓ 物品阶段完成：${itemCount} 条物品指令，${stateCount} 条变量更新`
          : '✓ 物品阶段完成：本轮无变化'
      );
      return !!schedule || written;
    } catch (e: any) {
      responseCheck.fail(e);
      const msg = e?.message ?? '未知错误';
      if (!current()) {
        if (e instanceof StateTransactionError) throw e;
        return false;
      }
      console.error('[Item] 物品管理阶段失败:', msg);
      recordTurnNotice({ turn, eventId: 'item:' + turn, source: 'item-phase', status: 'rejected', reason: '物品阶段未完成，请核对物品和货币' });
      setItemPhaseLog(`⚠ 物品更新失败：${msg.slice(0, 60)}`);
      if (e instanceof StateTransactionError) throw e;
      return false;
    } finally {
      if (latest()) {
        setItemPhaseRunning(false);
        setTimeout(() => { if (latest()) setItemPhaseLog(''); }, 8000);
      }
    }
  }

  // 正文延后建物与自动调度共用间隔，阶段未执行时另有本地补建。
  function itemPhaseWillRunThisTurn(): boolean {
    const s = useItems.getState().settings;
    if (!s.enabled || !evolutionDue(currentTurn(), useSettings.getState().phaseSched?.item, s.frequency)) return false;
    const chain = evolutionRoute('item');
    return !!chain[0]?.baseUrl && !!chain[0]?.apiKey;
  }

  async function runItemManagementPhase(narrative: string, schedule?: Schedule) {
    const { settings } = useItems.getState();

    if (!settings.enabled) {
      console.log('[Item] 物品管理阶段未启用');
      return;
    }
    const freq = settings.frequency || 1;
    if (!schedule && currentTurn() % freq !== 0) {
      console.log(`[Item] 回合 ${currentTurn()} 不触发（每 ${freq} 回合一次）`);
      return;
    }
    return runItemManagementPhaseCore(narrative, schedule);
  }

  return { runItemManagementPhaseCore, itemPhaseWillRunThisTurn, runItemManagementPhase };
}
