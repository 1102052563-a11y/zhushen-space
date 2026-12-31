import { reviewEffects, type Reviews } from './settlementReview';
import { applyDoses, checkDoseLock, configuredDose, unpairedDose, type Dose } from './doseEffect';
import { isLockedKey, lkItemField, useLocks } from '../store/lockStore';
import { confirmConsumption } from './mvu/itemLifecycle';
import { repairEvolutionText } from './standardRepair';
import type { settlementReturns } from './settlementReturns';
import { replayedSettlementGrant } from './settlementReplay';
import { isMvuMode } from '../store/variableMode';
import { finishPowerAction, onlinePowerBlocked, powerProtectedResource } from './powerSystem';
import { applyNarrativeVitals } from './narrativeVitals';
import { useGame } from '../store/gameStore';
import { panelGuard } from './panelGuard';
import { panelSummary } from './panelHistory';
import { autoCompleteMvuProfiles } from './mvu/autoProfiles';
import { syncEnemyInfo } from './mvu/enemySync';
import { mvuReceipt } from './mvu/receipt';
import { reconcileScene } from './sceneReview';
import { applyActionCost, checkSource } from './mvu/actionAudit';
import { settleWorldSource } from './worldSource';
import { recordVisitAttributes } from './settlementHonors';
import { useTurnChanges } from '../store/turnChangesStore';
import { useItems } from '../store/itemStore';
import { useResource } from '../store/resourceStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useVariables } from '../store/variableStore';
import { applyAllUpdates, scanCjkCurrencyUpdates } from './stateApply';
import { transferCurrencyType } from './transferCurrency';
import { extractStateBlocks, normalizeWalletItem, playerCurrencyGrantAmount, stripPreviewRewardCurrency, type ItemCommand, type StateUpdate } from './stateParser';
import { applyPlayerProfileCommands } from './statusCommands';
import { digestOf, refOf } from './ledger/itemLedger';
import { captureTurnValues, recordTurnChanges, recordTurnNotice } from './turnChanges';
import { exactSource } from './ownedTransfer';
import { turnPlan } from './turnPlan';
import { useCharacters } from '../store/characterStore';
import { incompleteOpeningTalent } from './playerTalentReview';
import type { MvuPlan, MvuSettlement } from './mvu/narrative';
import { MvuValidationError } from './mvu/validation';
import { onStateRollback, runStateTransaction } from './stateTransaction';
import { useMisc } from '../store/miscStore';
import { isHomeWorld } from './worldScope';
import { fixedActionClock, type ActionClock } from './worldClock';
import { statusClockMinutes, statusClockShift } from './gameClock';
import { expireStatuses } from './statusCommands';
import { displayNarrative } from './narrativeOutput';

type Source = 'narrative' | 'player-phase' | 'item-phase' | 'item-phase-retry';
type Options = { storyAction?: boolean; playerAction?: string; narrative?: string; latest?: string; deferItemCreate?: boolean; suppressCreateNames?: string[];
  mvu?: MvuSettlement; returning?: boolean; returns?: ReturnType<typeof settlementReturns>;
  settlementChests?: ReadonlyMap<string,string> };
type Claim = { key: string; reason: string; label: string; source: Source; id: string; external?: string; returnItem?: string };
const isWallet = (k: string) => /^(乐园币|灵魂钱币)$/.test(k);
const itemPhase = (s: Source) => s === 'item-phase' || s === 'item-phase-retry';
const reasonOf = (s: unknown) => String(s ?? '').replace(/[\s()（）。，]/g, '').slice(0, 100);
const moneyType = (s: unknown) => /魂|上品|极品/.test(String(s ?? '')) ? '灵魂钱币' : '乐园币';
const walletKey = (k: string, n: number) => 'money|' + k + '|' + n;
function isPlayerKey(key: string) {
  return /^(?:hp|mp|san|maxHp|maxMp|maxSan)(?:\.B1)?$|^(?:character|characters|ca|rc|eq)\.B1\.?|^res\.(?:B1\.)?[\w-]+$/.test(key)
    && !/^[^.]+\.B1\d/.test(key);
}
function canonicalKey(key: string) {
  return key.replace(/^(hp|mp|san)\.B1$/, '$1').replace(/^res\.B1\./, 'res.');
}
function stateKey(u: StateUpdate) {
  if (isWallet(u.key) && u.op !== '=') return walletKey(u.key, Number(u.value) * (u.op === '-=' ? -1 : 1));
  return 'state|' + canonicalKey(u.key) + '|' + u.op + '|' + String(u.value);
}

function itemClaim(cmd: ItemCommand) {
  const d = cmd.data ?? {};
  const reason = reasonOf(d.reason ?? d.note);
  const external = typeof d.eventId === 'string' && /^[\w.:-]{1,64}$/.test(d.eventId) ? d.eventId : undefined;
  if (cmd.type === 'transferCurrency' || cmd.type === 'transferSpiritStones') {
    const currency = transferCurrencyType(d.type, d.grade);
    if (!currency) return { key: digestOf(cmd), reason, external, label: '币种未识别' };
    const n = Number(d.amount) * (d.from === 'B1' ? -1 : 1);
    return { key: walletKey(currency, n), reason, external, label: currency + (n > 0 ? ' +' : ' ') + n };
  }
  const owner = d.from ?? d.owner ?? 'B1';
  const bag = owner === 'B1' ? useItems.getState().items : useNpc.getState().npcs[owner]?.items ?? [];
  const item = exactSource<{ id: string; name: string }>(bag, d);
  const ref = item?.id || d.itemId || refOf(cmd);
  const key = cmd.type === 'consumeItem' || cmd.type === 'transferItem'
    ? [cmd.type, owner, d.to ?? '', ref, d.quantity ?? 1].join('|')
    : digestOf(cmd);
  return { key, reason, external, label: cmd.type + ' ' + String(item?.name || refOf(cmd)).slice(0, 48)
    + (d.quantity ? ' ×' + d.quantity : '') };
}

// 上次有效回复的收据只属于一次回合实例。未成功、被延后或被拦截的指令不占用收据。
export class TurnSettlement {
  // 回合数和凭据编号都可能在重生成时复用，只有本次账本创建后的流水能确认实际变动。
  readonly narrativeStart = useTurnChanges.getState().records[0]?.id ?? 0;
  private readonly receipts: Claim[] = [];
  private appliedFields = new Set<string>();
  private rejected = new Set<string>();
  private next = 0;
  private preview = '';
  private panel = useItems.getState().panelEvents ?? [];
  private input = '';
  stagePanelHistory(input: string) {
    if (this.narrativeDone) return;
    this.input = input;
    this.panel = useItems.getState().panelEvents ?? [];
  }
  panelGuard(story = this.preview) { return panelGuard(this.panel, this.input, story); }
  private panelPaid = false;
  private narrativeDone = false;
  private managedSource = false;
  actionClock?: ActionClock;
  private powerResult = '';
  powerVitals: readonly ('hp'|'mp')[] = [];
  plan?: ReturnType<typeof turnPlan>;
  // 世界清算卡独立记账。即便该轮没有 MVU 补丁，也不能再调一套常规演化。
  readonly mvuMode = isMvuMode();
  mvu?: MvuPlan;
  // 重算从行动前恢复。即使旧档没有团队指令，也不能再请求一次冒险团演化。
  replayTeam?: boolean;
  teamReply?: string;
  // 领地提案只跟随这次正式正文，原楼重算时不再调用接口。
  replayLand?: boolean;
  landReceipt?: import('./landProposal').LandReceipt;
  deferred: ItemCommand[] = [];
  constructor(readonly turn: number) {}

  private id() { return this.turn + '-' + String(++this.next).padStart(3, '0'); }
  get needsReview() { return !!this.rejected.size; }
  get narrativeReceipts(): ReadonlyArray<Readonly<Claim>> { return this.receipts.filter(c => c.source === 'narrative'); }
  get settledPoints() {
    return this.narrativeReceipts.filter(c => c.key.startsWith('settlement-point|')).map(c => c.key.slice('settlement-point|'.length));
  }
  get rawNarrative() { return this.preview; }
  get narrativeCommitted() { return this.narrativeDone; }
  paid(currency: string) { return this.receipts.some(c => c.key.startsWith('money|' + currency + '|') && Number(c.key.split('|')[2]) > 0); }
  brief() {
    const facts = this.receipts.slice(-24).map(c => c.id + ' ' + c.label);
    // 流水可供玩家查看，含未注入资源时不把它传给后续演化。
    if (this.powerResult && !useResource.getState().resources.some(r => r.inject === false))
      facts.push('力量体系已结算 · ' + this.powerResult.slice(0, 260));
    if (this.deferred.length) facts.push('待补充物品详情 ' + this.deferred.map(refOf).slice(0, 12).join('、'));
    const errors = [...this.rejected].slice(-8);
    if (errors.length) facts.push('需核实 ' + errors.join('、'));
    const panel = this.panel.length ? '\n\n' + panelSummary(this.panel) : '';
    if (!facts.length) return panel;
    return panel + '\n\n【本回合结算凭据】已有编号的变化已经写入，仅补漏，不重复扣除、发放或重写。相同金额的不同交易请分别写清缘由。遇到假设、承诺、预告不提前入账。\n' + facts.join('\n').slice(0, 1100);
  }
  private match(c: Claim, receipts = this.receipts) {
    return receipts.find(old => {
      if (c.external && (c.external === old.external || c.external === old.id)) return true;
      if (old.key !== c.key) return false;
      if (old.external && c.external) return false;
      if (c.key.startsWith('money|') && old.reason && c.reason && old.reason !== c.reason) {
        // 同额不同凭据是两笔交易。旧版没有原因时则由下一阶段补充说明，不再加一次。
        return false;
      }
      return true;
    });
  }

  apply(text: string, source: Source, opts: Options = {}): ReturnType<typeof applyAllUpdates> {
    return runStateTransaction(`第${this.turn}回合 · ${source}`, () => {
      // 收据只追加，计划和延后清单整份替换。外层结算失败时也要还原本阶段的去重依据。
      const { next, preview, panelPaid, powerResult, powerVitals, narrativeDone, plan, deferred, mvu, actionClock } = this;
      const count = this.receipts.length;
      const managedSource = this.managedSource;
      const appliedFields = new Set(this.appliedFields);
      const rejected = new Set(this.rejected);
      onStateRollback(() => {
        this.receipts.length = count;
        this.appliedFields = appliedFields;
        this.rejected = rejected;
        this.next = next;
        this.preview = preview;
        this.panelPaid = panelPaid;
        this.powerResult = powerResult;
        this.powerVitals = powerVitals;
        this.narrativeDone = narrativeDone;
        this.managedSource = managedSource;
        this.actionClock = actionClock;
        this.plan = plan;
        this.mvu = mvu;
        this.deferred = deferred;
      });
      return this.applyCommands(text, source, opts);
    });
  }

  private applyCommands(text: string, source: Source, opts: Options): ReturnType<typeof applyAllUpdates> {
    const turn = this.turn;
    const main = source === 'narrative';
    const player = source === 'player-phase';
    const eventId = this.id();
    let rejectedMvu: string | undefined;
    const report = (reason: string, status: 'skipped' | 'rejected' | 'pending' = 'skipped', id = eventId) => {
      if (main && opts.mvu && status === 'rejected') rejectedMvu ??= reason;
      if (status !== 'skipped') this.rejected.add(reason);
      recordTurnNotice({ turn, source, eventId: id, reason, status });
    };
    if (main && this.narrativeDone) {
      report('本轮正文已结算，忽略重复回调');
      return { itemResults: [], deferredCreates: [] };
    }
    const before = captureTurnValues();
    // MVU 正文只用于对账与奖励预告判断。变量解析器只接收通过白名单的转换结果，
    // 防止模型夹带另一份旧指令，或对话里的裸 character.B1.xxx 被误执行。
    let raw = main && opts.mvu ? opts.mvu.commands : text;
    let returns = main && !opts.mvu ? opts.returns : undefined;
    if (main && !opts.mvu && !this.mvuMode && /[<＜]\s*(?:state|upstore)\b/i.test(text)) {
      try {
        raw = repairEvolutionText(text, '正文', notes => report('正文变量已本地修复 · ' + notes.join('、')));
      } catch (error) {
        // 正文仍可阅读。整组格式有歧义时，不先执行其中的扣款或发货。
        raw = text.replace(/<(state|upstore|edit)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
        returns = undefined;
        report('正文变量未结算 · ' + (error instanceof Error ? error.message : '格式有误'), 'pending');
      }
    }
    if (main) {
      this.preview = text;
      this.mvu = opts.mvu?.plan;
      if (this.mvu?.pending) report('MVU 待核对 · ' + this.mvu.pending, 'pending');
      if (!this.mvu?.pending) for (const entry of opts.mvu?.issues ?? [])
        report(entry.code + ' · ' + entry.module + ' · ' + entry.reason, 'pending');
      this.plan = this.mvu ? undefined : turnPlan(raw);
      // 创角时已选定名称、但缺效果的天赋需要首轮登记，即使正文未复述创角面板。
      if (this.turn === 1 && this.plan && useCharacters.getState().characters.B1?.traits?.some(incompleteOpeningTalent))
        this.plan.add('player');
      this.panelPaid = !this.mvu && /<世界结算>/.test(text) && /获得货币\s*\**\s*[:：]\s*\**\s*[\d,]+\s*\**\s*(乐园币|灵魂钱币|魂币)/.test(text);
    } else {
      raw = raw.replace(/<\/?世界结算>/g, '');
    }
    const guard = this.panel.length && !this.mvu ? this.panelGuard() : undefined;
    const pending = new Map<ItemCommand, Claim>();
    const story = this.preview.replace(/<(think|state|upstore|edit|analysis|UpdateVariable)\b[^>]*>[\s\S]*?<\/\1>/gi, '').trim();
    const medicines = new Map<ItemCommand, Dose>();
    const lockedEffects = new Set<Dose['key']>();
    const doses: Dose[] = [];
    const reviews: Reviews = new Map();
    const missingItems: import('./ledger/itemLedger').ItemEditResult[] = [];
    const reserved = new Map<string, number>();
    const seenEventIds = new Set<string>();
    const pendingState: Claim[] = [];
    const successful: string[] = [];
    const accept = (c: Claim) => {
      this.receipts.push(c);
      successful.push(c.id + ' ' + c.label);
    };
    const check = (c: Claim) => {
      const other = this.match(c);
      if (!other) return true;
      report('已处理同一事件，未重复执行 · ' + c.label, 'skipped', other.id);
      return false;
    };
    // 常规旧卡先执行背包、后执行 state。先排除无法支付的购买，关联商品不能提前入库。
    const unavailable = new Set<string>();
    if (!opts.mvu && !player && !opts.returning && /买|购|支付|交费|付款|交易/.test(story)) {
      const balances = { ...before.currency };
      for (const row of scanCjkCurrencyUpdates(raw)) {
        const key = row.key as keyof typeof balances;
        if (guard?.state(row, balances[key])) continue;
        const amount = Number(row.value);
        balances[key] = row.op === '=' ? amount : balances[key] + (row.op === '+=' ? amount : -amount);
        if (balances[key] < 0 || !Number.isSafeInteger(balances[key])) unavailable.add(key);
      }
    }
    const result = applyAllUpdates(raw, { source, turn }, {
      onInsufficientCurrency(key) { unavailable.add(key); report(key + '余额不足或越界，保留原余额', 'pending'); },
      deferItemCreate: opts.deferItemCreate, suppressCreateNames: opts.suppressCreateNames,
      allowSpecial: main,
      onLocalCurrency: delta => accept({ source, id: this.id(), reason: '', key: walletKey('当地货币', delta),
        label: '当地货币 ' + (delta > 0 ? '+' : '') + delta }),
      filterItemCommands: commands => {
        if (player) {
          if (commands.length) report('主角演化无权操作背包和钱包，已忽略 ' + commands.length + ' 条');
          return [];
        }
        if (returns) commands = returns.supplement(commands);
        const candidates = main || !this.preview ? commands : stripPreviewRewardCurrency(this.preview, commands).cmds;
        // 同批指令筛选完才执行。先核对待入账的收入，兼容转账省略收款人、货币物品省略缘由。
        const grants: Claim[] = [];
        return candidates.map(normalizeWalletItem).filter(cmd => {
          const c: Claim = { ...itemClaim(cmd), source, id: this.id() };
          // 只接受本地结算计划签出的编号，模型字符串只能进入 cmd.data，不能指定本次入库事件。
          if (main && opts.returning && !opts.mvu && opts.settlementChests && cmd.type === 'createItem' &&
              cmd.data?.category === '重要物品' && !cmd.data.item && !cmd.data.owner && !cmd.data.id && !cmd.data['0']) {
            const id = opts.settlementChests.get(cmd.data.name);
            if (id?.startsWith('settlement:chest:') && cmd.data.quantity === 1 &&
                Array.isArray(cmd.data.tags) && cmd.data.tags.includes('宝箱')) cmd.settlementChestId = id;
            if (id?.startsWith('settlement:stack:') &&
                cmd.data.quantity === (cmd.data.name === '世界钥匙' ? 3 : 1)) cmd.settlementStackId = id;
          }
          // 回归实物已按清单发放，演化复述时可能改写效果或漏掉专属宝箱的品质前缀。只核对本楼主角的成功收据。
          if (cmd.type === 'createItem' && this.panelPaid && !this.mvuMode && !this.mvu &&
              (cmd.data?.owner ?? cmd.data?.item?.owner ?? 'B1') === 'B1') {
            const name = refOf(cmd).normalize('NFKC').replace(/\s+/g, '')
              .replace(/^(?:残缺|寻常|精良|稀有|史诗|传说)级·(?=.+专属宝箱$)/, '');
            if (main && opts.returning) c.returnItem = name;
            if (itemPhase(source) && this.receipts.some(r => r.returnItem === name)) {
              report('世界结算实物已入账，跳过重复发放 · ' + name);
              return false;
            }
          }
          if (unavailable.size && (cmd.type === 'createItem' || cmd.type === 'updateItemQuantity')) {
            report('付款余额不足，关联物品待核对 · ' + c.label, 'pending', c.id);
            return false;
          }
          const local = c.key.startsWith('money|当地货币|');
          if (!local && guard?.blocked(cmd)) { report('面板已结算，跳过重复指令 · ' + c.label); return false; }
          if (!this.mvuMode && !this.mvu && !opts.returning && replayedSettlementGrant(cmd, this.preview, turn)) {
            report('上次世界结算已到账，跳过查账时重复发放的 ' + c.label);
            return false;
          }
          if (!local && c.key.startsWith('money|') && this.panelPaid && Number(c.key.split('|')[2]) > 0) {
            report('结算货币由最终清算面板统一发放');
            return false;
          }
          if (!check(c)) return false;
          if (c.external && seenEventIds.has(c.external)) {
            report('同一批重复的事件编号 · ' + c.external);
            return false;
          }
          if (local || (c.key.startsWith('money|') && playerCurrencyGrantAmount(cmd) !== null)) {
            if (this.match(c, grants)) {
              report('同一批重复的收入 · ' + c.label);
              return false;
            }
            grants.push(c);
          }
          if (cmd.type === 'consumeItem') {
            const d = cmd.data;
            const owner = d.owner ?? 'B1';
            const bag = owner === 'B1' ? useItems.getState().items : useNpc.getState().npcs[owner]?.items ?? [];
            const row = exactSource<{id: string; name: string; quantity: number; locked?: boolean}>(bag, d);
            const qty = Number(d.quantity ?? 1);
            if (owner === 'B1' && !this.mvu && !opts.returning) {
              const items = useItems.getState().items;
              const item = exactSource(items, d);
              const dose = item && configuredDose(item, qty);
              if (dose) lockedEffects.add(dose.key);
              if (!item && (source === 'item-phase' || source === 'item-phase-retry')) {
                // 严格匹配在执行器之前拦截，仍须把原有的找不到物品结果交还给补漏流程。
                missingItems.push({ op: 'consume', ok: false, reason: 'not_found', ref: String(d.name || d.itemId || '').slice(0, 96) });
              }
              if (!item || item.equipped || item.locked || item.archived ||
                  d.itemId && d.itemId !== item.id && d.itemId !== item.name ||
                  isLockedKey(lkItemField(item.id, 'quantity')) ||
                  (qty === item.quantity && useLocks.getState().locksWithPrefix(lkItemField(item.id, '')).length)) {
                report('消耗目标不明确、不可用或已锁定 · ' + c.label, 'rejected', c.id);
                return false;
              }
              const total = (reserved.get(item.id) ?? 0) + qty;
              if (!Number.isSafeInteger(qty) || qty <= 0 || total > item.quantity) {
                report('消耗数量非法、超出库存或已锁定 · ' + c.label, 'rejected', c.id);
                return false;
              }
              try {
                if (story && (dose || opts.storyAction || this.input) &&
                    confirmConsumption(item, items, story, opts.playerAction ?? this.input, total, before.profile.name) && dose) {
                  checkDoseLock(dose.key);
                  medicines.set(cmd, dose);
                }
              } catch (error) {
                report(error instanceof Error ? error.message : '消耗待核对', 'pending', c.id);
                return false;
              }
              reserved.set(item.id, total);
              reviews.set('item:' + item.id, { proposal: item.quantity - total });
            }
            if (!Number.isSafeInteger(qty) || qty <= 0 || (row && (row.locked || qty > row.quantity))) {
              report('消耗数量非法、超出库存或已锁定 · ' + c.label, 'rejected', c.id);
              return false;
            }
          }
          if (c.external) seenEventIds.add(c.external);
          pending.set(cmd, c);
          return true;
        });
      },
      onItemResult: (cmd, outcome) => {
        const claim = pending.get(cmd);
        if (!claim) return;
        if (outcome.ok && !outcome.skipped) {
          accept(claim);
          const dose = medicines.get(cmd);
          if (dose) doses.push(dose);
        }
        else report(claim.label + ' · ' + (outcome.detail ?? outcome.reason ?? '未写入'), outcome.ok ? 'skipped' : 'rejected', claim.id);
      },
      filterStateUpdates: updates => {
        // 旧式 transferCurrency 会让原面板补发逻辑判断为已发，此处已统一拦住，故补回唯一面板奖励。
        if (main && this.panelPaid && !updates.some(u => isWallet(u.key))) {
          const m = raw.match(/获得货币\s*\**\s*[:：]\s*\**\s*([\d,]+)\s*\**\s*(乐园币|灵魂钱币|魂币)/);
          const amount = m && Number(m[1].replace(/,/g, ''));
          if (m && amount && Number.isSafeInteger(amount)) updates.push({ key: moneyType(m[2]), op: '+=', value: amount, raw: m[0] });
        }
        return updates.filter(u => {
          if ((u.key === 'evolve' || u.key === 'presence') && !useVariables.getState().variables.some(v => v.key === u.key)) return false;
          if ((player && !isPlayerKey(u.key)) || (itemPhase(source) && !isWallet(u.key) && !/^eq\./.test(u.key))) {
            report('本阶段无权写入 ' + u.key);
            return false;
          }
          if (!main && isWallet(u.key) && this.panelPaid) { report('结算货币已锁定到面板'); return false; }
          if (!opts.mvu && isWallet(u.key) && u.op === '+=' && this.preview &&
              stripPreviewRewardCurrency(this.preview, [{ type: 'transferCurrency', data: { amount: u.value, to: 'B1' }, raw: '' }]).blocked) {
            report('仅为奖励预告，未入账');
            return false;
          }
          if (guard && isWallet(u.key) && guard.state(u, useItems.getState().currency[u.key as '乐园币' | '灵魂钱币'])) {
            report('面板已结算，跳过重复收支 · ' + u.key);
            return false;
          }
          if (unavailable.has(u.key.replace(/^currency\./, ''))) {
            report('购买余额不足，未结算 · ' + u.key, 'pending');
            return false;
          }
          const key = stateKey(u);
          const id = this.id();
          const c = { key, source, id, reason: '', label: u.key + ' ' + u.op + (typeof u.value === 'number' ? ' ' + u.value : '') };
          const canonical = canonicalKey(u.key);
          if (!opts.mvu && !this.mvu && (canonical === 'hp' || canonical === 'mp') && !lockedEffects.has(canonical) &&
              u.op !== '-=' && (u.op === '+=' ? Number(u.value) > 0 : Number(u.value) > before.player[canonical]) &&
              unpairedDose(before.items, canonical, opts.playerAction ?? this.input, story)) {
            const reason = '未核实药剂消耗，未单独回复';
            reviews.set(canonical, { proposal: u.op === '+=' ? before.player[canonical] + Number(u.value) : Number(u.value), rule: reason });
            report(reason, 'pending');
            return false;
          }
          if ((canonical === 'hp' || canonical === 'mp') && lockedEffects.has(canonical) && u.op !== '-=' &&
              (u.op === '+=' ? Number(u.value) > 0 : Number(u.value) > before.player[canonical])) {
            if (typeof u.value === 'number') reviews.set(canonical, { proposal: u.op === '+=' ? before.player[canonical] + u.value : u.value });
            report('药效与实际消耗一同核对，忽略重复回复 · ' + c.label);
            return false;
          }
          if (player && this.appliedFields.has(canonical) && /^(?:hp|mp|san|res\.)/.test(canonical)) {
            report('正文已结算 ' + canonical + '，跳过重复处理');
            return false;
          }
          if (!check(c)) return false;
          if (pendingState.some(prev => prev.key === key)) {
            report('同一批变量里出现了重复指令 · ' + c.label);
            return false;
          }
          if (!opts.mvu && !this.panelPaid && typeof u.value === 'number' && Number.isFinite(u.value)) {
            const base = canonical === 'hp' || canonical === 'mp' ? before.player[canonical]
              : isWallet(canonical) ? before.currency[canonical as keyof typeof before.currency] : undefined;
            if (base !== undefined && (u.op === '+=' || u.op === '-=' || u.op === '=')) {
              const previous = reviews.get(canonical)?.proposal;
              const start = typeof previous === 'number' ? previous : base;
              reviews.set(canonical, { proposal: u.op === '=' ? u.value : start + (u.op === '+=' ? u.value : -u.value) });
            }
          }
          pendingState.push(c);
          return true;
        });
      },
      onStateResult: r => {
        const c = pendingState.shift();
        if (!c) return;
        if (r.status === 'applied') {
          this.appliedFields.add(canonicalKey(r.key));
          accept(c);
        } else if (r.status !== 'delegated') report(r.key + ' · ' + (r.reason || '未修改'), r.status, c.id);
      },
    });
    if (main) {
      this.deferred = result.deferredCreates;
      this.narrativeDone = true;
    }
    if (main || player) {
      // 主角档案有独立解析器，避免 B2 的列写法误命中当前玩家。
      let profile = raw.replace(/\bcharacter\.B(?!1\.)\d+\.[^\n<]*/g, '').replace(/\badd\(\s*"B(?!1")\d+"/g, 'ignored(');
      profile = profile.replace(/\bcharacter\.B1\.(attrs\.\w+|worldSource)\s*([+-]=)\s*[\d.]+/g, (line, field: string) => {
        if (player && this.appliedFields.has('profile.' + field)) { report('正文已处理 ' + field); return ''; }
        this.appliedFields.add('profile.' + field);
        return line;
      });
      applyPlayerProfileCommands(profile, opts.narrative || '', turn, opts.latest);
      // 属性点由档案通道入账。升级赠点与结算指令在同一批执行，先剔除实际升级赠点，再核对本楼的单笔指令。
      if (main && opts.returning && !opts.mvu && !this.mvuMode && /<世界结算>[\s\S]+?<\/世界结算>/.test(profile)) {
        const lines = extractStateBlocks(profile).flatMap(body => body.split(/\r?\n/).map(line => line.replace(/[ \t]/g, '')));
        const after = usePlayer.getState().profile;
        const growth = Math.max(0, after.level - before.profile.level) * 3;
        const growthField = after.level >= 31 ? 'realAttrPoints' : 'attrPoints';
        for (const key of ['attrPoints', 'realAttrPoints'] as const) {
          const delta = (after[key] ?? 0) - (before.profile[key] ?? 0) - (key === growthField ? growth : 0);
          const field = 'character.B1.' + key;
          const rows = lines.filter(line => line.startsWith(field));
          if (Number.isSafeInteger(delta) && delta > 0 && rows.length === 1 && rows[0] === field + '+=' + delta)
            accept({ source, id: this.id(), key: 'settlement-point|' + rows[0], label: field + ' += ' + delta, reason: '世界结算' });
        }
      }
    }
    result.itemResults.push(...missingItems);
    const pendingDoses = doses.filter(dose => main || !this.appliedFields.has(dose.key));
    if (pendingDoses.length) {
      applyDoses(pendingDoses, successful);
      for (const dose of pendingDoses) this.appliedFields.add(dose.key);
    }
    if (rejectedMvu) throw new MvuValidationError(rejectedMvu);
    if (main) opts.mvu?.apply?.();
    // 把维持消耗、冷却和自动切换放在与正文相同的事务，回滚时恢复进度和去重依据。
    if (main && opts.storyAction && !this.mvu?.pending) {
      // 常规路径即使本轮不调杂项演化，也在同一个正文事务中核算明确执行的时长。
      if (!opts.mvu && !this.mvuMode && !opts.returning && opts.playerAction) {
        const m = useMisc.getState();
        this.actionClock = fixedActionClock(m, opts.playerAction, displayNarrative(text, t => t));
        if (this.actionClock) {
          const { end, reason } = this.actionClock;
          m.setTime({ worldTime: end, ...(isHomeWorld(m.worldName) ? { paradiseTime: end } : {}) });
          expireStatuses(undefined, statusClockMinutes(m.worldTime, m.paradiseTime), statusClockShift(m, useMisc.getState()));
          successful.unshift(reason + '，终点 ' + end);
        }
      }
      // 本次扣完维持费可能刚好解除形态。即使此后不再只读，主角演化也不能重扣。
      for (const resource of before.resources) {
        if (powerProtectedResource(resource.id)) this.appliedFields.add('res.' + resource.id);
      }
      // 先采信本轮正文中主角明确报出的生命、蓝量，再检查阈值与扣费。
      // 后续两次正文对齐及主角演化，只跳过已经由形态实际扣过的字段。
      const power = useResource.getState().power;
      if (!opts.mvu && !this.mvuMode && power?.enabled && !onlinePowerBlocked() &&
          power.forms.some(f=>f.fuel==='@hp'||f.fuel==='@ep'||f.trigger==='injury')) {
        applyNarrativeVitals(text);
      }
      const start = useGame.getState().player;
      this.powerResult = finishPowerAction('story');
      const settled = useGame.getState().player;
      this.powerVitals = (['hp','mp'] as const).filter(key=>start[key]!==settled[key]);
      for (const key of this.powerVitals) this.appliedFields.add(key);
      if (this.powerResult) successful.unshift(this.powerResult);
    }
    if (main && !opts.returning && !opts.mvu?.issues?.some(i => i.code === 'MVU-120')) {
      // 先提交本楼人物操作，再按最终姓名表处理正文。演化回调不重复结算。
      const enemies = syncEnemyInfo(story, this.turn, before.npcs, opts.mvu, opts.playerAction ?? this.input);
      if (enemies.length) {
        successful.push(...enemies);
        if (opts.mvu) (opts.mvu.repairs ??= []).push(...enemies);
      }
    }
    // 正式回合和从任务快照修复的旧回合共用同一笔流水。无行动上下文、无任务的旧版裸指令回放仍按原档绝对值处理。
    if (main) this.managedSource = opts.storyAction !== undefined || !!before.tasks.length ||
      before.archivedTasks !== useMisc.getState().archivedTasks || !!before.profile.sourceJournal?.length;
    if (!opts.returning && !opts.mvu && !this.mvuMode &&
        (this.managedSource || before.profile.sourceJournal?.length || before.tasks.length)) {
      const actual = settleWorldSource(before, turn, main ? text : opts.latest ?? opts.narrative ?? this.preview,
        main ? 'story' : player ? 'player' : 'item');
      if (actual.warning) report(actual.warning);
    }
    if (main && opts.mvu?.before && !opts.mvu.plan.pending) {
      if (opts.storyAction && opts.mvu.apply && !opts.mvu.entryWorld && !opts.mvu.issues?.length && !opts.returning) {
        const sceneChanges=reconcileScene(text,before.worldName || '',this.turn,before.profile.name,before.npcs,opts.playerAction);
        if (sceneChanges.length) (opts.mvu.repairs??=[]).push(...sceneChanges);
      }
      const local = opts.mvu.apply && autoCompleteMvuProfiles(before, text, opts.mvu);
      if (opts.storyAction && opts.playerAction && opts.mvu.apply && !this.powerResult && !this.powerVitals?.includes('mp'))
        applyActionCost(before,captureTurnValues(),opts.playerAction,text,opts.mvu);
      const sourceCheck = this.managedSource && opts.mvu.apply && checkSource(before, captureTurnValues(), text, opts.mvu, turn);
      // 回执只反映成功提交的变更，不记录原始档案。展示异常不能影响已通过的结算。
      try {
        const actual = mvuReceipt(before, captureTurnValues(), opts.mvu.before.data, text, opts.mvu.trades, opts.mvu.panelTrades);
        if (!opts.mvu.native) opts.mvu.receipt = actual;
        else if (actual) {
          const old = opts.mvu.receipt;
          opts.mvu.receipt = { changes: [...actual.changes, ...(old?.changes ?? [])],
            checks: [...(old?.checks ?? []), ...actual.checks], gaps: [] };
        }
        if (sourceCheck) (opts.mvu.receipt ??= { changes: [], gaps: [], checks: [] }).checks.unshift(sourceCheck);
      } catch { console.warn('[MVU] 本回合无法生成变更摘要'); }
      if (local && (local.changes.length || local.checks.length)) {
        const receipt = opts.mvu.receipt ??= { changes: [], gaps: [], checks: [] };
        receipt.changes = [...local.changes, ...receipt.changes].slice(0, 20);
        receipt.checks = [...local.checks, ...receipt.checks].slice(0, 8);
      }
    }
    if (main && opts.mvu && !this.mvu?.pending && (this.powerResult || opts.mvu.powerSkips?.length)) {
      const receipt = opts.mvu.receipt ??= { changes: [], gaps: [], checks: [] };
      if (this.powerResult) receipt.changes.unshift(this.powerResult);
      const skips = opts.mvu.powerSkips ?? [];
      for (const reason of skips) report(reason);
      receipt.checks = [...skips, ...receipt.checks].slice(0, 8);
    }
    if (main && !this.mvu?.pending && opts.mvu?.repairs?.length) {
      const receipt = opts.mvu.receipt ??= { changes: [], gaps: [], checks: [] };
      const notes = opts.mvu.repairs;
      receipt.repairs = notes;
      report('MVU 本地修正 ' + notes.length + ' 处 · ' + notes[0]);
    }
    if (main && !this.mvu?.pending && this.panel.length) {
      const seen = new Set(this.panel.map(e => e.id));
      useItems.setState(s => ({ panelEvents: s.panelEvents.filter(e => !seen.has(e.id)) }));
    }
    // 查阅跨回合的已发奖励时，本回合的面板队列可能早已消费，仍要显示跳过原因。
    if (main && !this.mvu?.pending && opts.mvu?.panelSkips?.length) {
      for (const reason of opts.mvu.panelSkips) report(reason);
      const receipt = opts.mvu.receipt ??= { changes: [], gaps: [], checks: [] };
      receipt.checks = [...opts.mvu.panelSkips, ...receipt.checks].slice(0, 8);
    }
    if (main && opts.mvu?.reviews && !this.mvu?.pending) {
      for (const [key, decision] of opts.mvu.reviews) reviews.set(key, decision);
    } else reviewEffects(reviews, pendingDoses, successful, main ? this.actionClock?.reason : undefined);
    if (!opts.returning && !this.panelPaid && !this.mvu?.pending) recordVisitAttributes(before, captureTurnValues());
    recordTurnChanges(before, { turn, source, eventId, reason: main && opts.mvu ? (opts.mvu.separate ? 'MVU 独立更新' : 'MVU 随正文更新') : this.panelPaid ? '世界结算' :
      /transferItem\(|item\.(move|give)|交易|购买|出售|赠送/.test(raw) ? '交易或移交' : '本轮指令',
      evidence: successful.slice(0, 10).join('，') }, reviews);
    return result;
  }
}
