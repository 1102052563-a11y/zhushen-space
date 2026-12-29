import { useFaction } from '../store/factionStore';
import { useGame } from '../store/gameStore';
import { useItems, type CurrencyWallet, type InventoryItem } from '../store/itemStore';
import { useVariables } from '../store/variableStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { useResource } from '../store/resourceStore';
import { useSkillTree } from '../store/skillTreeStore';
import { useOutfits } from '../store/outfitStore';
import {
  CHANGE_DETAIL_CAP, useTurnChanges, type TurnChange, type TurnChangeMeta,
  type ChangeTarget, type TurnValue,
} from '../store/turnChangesStore';
import { itemConsume, itemCoreQ, itemCreate, itemSig, itemsToSigMap } from './ledger/itemCore';
import { isRestoringState, isStateTransactionActive, onStateRollback } from './stateTransactionCore';

export type { TurnChangeMeta } from '../store/turnChangesStore';

const currencies: (keyof CurrencyWallet)[] = ['乐园币', '灵魂钱币', '技能点', '黄金技能点'];
const sensitive = /(?:<\/?(?:think\w*|thought|reasoning|思考|思维链)|reasoning_content|(?:api|secret|private)[_ -]?key|(?:access[_ -]?)?token\b|authorization|bearer\s|(?:sk|rk|pk)-[\w-]{8,}|AIza[\w-]{20,}|密钥|密码|[a-z\d_-]{48,})/i;
const safe = (s: string, n = 160) => sensitive.test(s) ? '（内容已隐藏）' : s.length > n ? s.slice(0, n) + '…' : s;
const shown = (v: TurnValue) => typeof v === 'string' ? safe(v) : v;
const transaction = /交易|买卖|购买|卖出|出售|转移|转账|兑换|世界结算|任务结算|战斗结算|合成|拍卖|赠送|转赠|transaction|trade|shop|purchase|exchange|settlement|transferItem|item\.move|auction/i;
const attributes = { str: '力量', agi: '敏捷', con: '体质', int: '智力', cha: '魅力', luck: '幸运' };
const attrKeys = Object.keys(attributes) as (keyof typeof attributes)[];

let session = 0;
let version = 0;
let subscribed: (() => void)[] = [];
const revisions: Record<string, number> = {};
const identities = new WeakMap<object, number>();
function identity(row: object) {
  if (!identities.has(row)) {
    if (isStateTransactionActive()) onStateRollback(() => identities.delete(row));
    identities.set(row, ++version);
  }
  return identities.get(row)!;
}

// 回滚不能让上一笔原本可撤销的记录失效。版本号始终向前，只还原字段与版本的关联。
function touch(key: string) {
  if (isRestoringState()) return;
  if (isStateTransactionActive()) {
    const previous = revisions[key];
    onStateRollback(() => {
      if (previous === undefined) delete revisions[key];
      else revisions[key] = previous;
    });
  }
  revisions[key] = ++version;
}

// 重建同一 id 或恢复旧数组时，不复用已脱离过当前集合的对象版本。
function invalidateRemoved<T extends object>(before: T[], after: T[]) {
  if (before === after || isRestoringState()) return;
  let next: Set<T> | undefined;
  before.forEach((row, index) => {
    if (row === after[index]) return;
    const previous = identities.get(row);
    if (previous === undefined || (next ??= new Set(after)).has(row)) return;
    if (isStateTransactionActive()) onStateRollback(() => identities.set(row, previous));
    identities.delete(row);
  });
}

// 数值改走又改回仍然是后续操作。物品和自定义变量用不可变条目身份，血蓝及钱包分字段计数。
function trackWrites() {
  if (subscribed.length) return;
  subscribed = [
    useGame.subscribe(({ player: a }, { player: b }) => {
      if (a.hp !== b.hp || a.maxHp !== b.maxHp) touch('hp');
      if (a.mp !== b.mp || a.maxMp !== b.maxMp) touch('mp');
    }),
    useItems.subscribe((a, b) => {
      if (a.currency !== b.currency) for (const key of currencies) if (a.currency[key] !== b.currency[key]) touch(key);
      invalidateRemoved(b.items, a.items);
    }),
    useVariables.subscribe((a, b) => invalidateRemoved(b.variables, a.variables)),
  ];
}

export function clearTurnChanges() {
  session++;
  for (const unsubscribe of subscribed) unsubscribe();
  subscribed = [];
  useTurnChanges.getState().clear();
}

// Zustand 的这些集合按不可变方式更新。前后仅比较同一写入区间内的引用，历史中不保存快照。
export function captureTurnValues() {
  trackWrites();
  const { items, currency } = useItems.getState();
  const { tasks, archivedTasks, localCurrency, localCurrencyName, worldName, worldTime, weather } = useMisc.getState();
  return {
    session, items, currency, factions: useFaction.getState().factions, tasks, archivedTasks, localCurrency, localCurrencyName, worldName, worldTime, weather,
    player: useGame.getState().player, profile: usePlayer.getState().profile,
    bonusPP: useSkillTree.getState().progress.B1?.aiBonusPP ?? 0,
    achievements: usePlayer.getState().achievements, resources: useResource.getState().resources,
    power: useResource.getState().power,
    outfits: useOutfits.getState().byChar, world: useMisc.getState(),
    variables: useVariables.getState().variables, npcs: useNpc.getState().npcs, characters: useCharacters.getState().characters,
  };
}
type Snapshot = ReturnType<typeof captureTurnValues>;

function save(meta: TurnChangeMeta, changes: TurnChange[], omitted: number) {
  useTurnChanges.getState().append({
    turn: meta.turn, source: safe(meta.source, 48), eventId: safe(meta.eventId, 100),
    reason: meta.reason && safe(meta.reason), evidence: meta.evidence && safe(meta.evidence),
    status: meta.status ?? 'applied', changes, omitted,
  });
}

/** 仅记调用方已核实的简短理由，不接受整段模型消息作为记录。 */
export function recordTurnNotice(meta: TurnChangeMeta) {
  save(meta, [], 0);
}

function compareRows<T>(old: readonly T[], next: readonly T[], key: (x: T) => string,
  visit: (a: T | undefined, b: T | undefined, id: string) => void) {
  if (old === next) return;
  const prev = new Map(old.map(row => [key(row), row]));
  for (const row of next) {
    const id = key(row);
    if (prev.get(id) !== row) visit(prev.get(id), row, id);
    prev.delete(id);
  }
  for (const [id, row] of prev) visit(row, undefined, id);
}

function onlyFieldChanged<T extends object>(a: T, b: T, field: keyof T) {
  return Object.keys(a).length === Object.keys(b).length &&
    (Object.keys(a) as (keyof T)[]).every(k => k === field || a[k] === b[k]);
}

function quantityTarget(a: InventoryItem | undefined, b: InventoryItem | undefined): ChangeTarget | undefined {
  if (!a || !b || b.equipped || b.locked || b.archived || !onlyFieldChanged(a, b, 'quantity')) return;
  if (!Number.isSafeInteger(a.quantity) || !Number.isSafeInteger(b.quantity) || a.quantity < 1 || b.quantity < 1) return;
  return { kind: 'item', key: b.id, version: identity(b), min: 1 };
}

export function recordTurnChanges(before: Snapshot, meta: TurnChangeMeta, reviews?: import('./settlementReview').Reviews) {
  if (before.session !== session) return;
  const after = captureTurnValues();
  const changes: TurnChange[] = [];
  let omitted = 0;
  function add(label: string, a: TurnValue | undefined, b: TurnValue | undefined, target?: ChangeTarget, review?: import('./settlementReview').Review) {
    if ((a === b || (a == null && b == null)) && (review?.proposal == null || review.proposal === b)) return;
    if (changes.length >= CHANGE_DETAIL_CAP) { omitted++; return; }
    const prev = shown(a ?? null), next = shown(b ?? null);
    const masked = sensitive.test(label) || (target && safe(target.key, 100) !== target.key);
    const row: TurnChange = { label: safe(label, 90), before: masked ? '（隐藏）' : prev, after: masked ? '（隐藏）' : next };
    if (!masked && review?.proposal != null) row.proposal = typeof review.proposal === 'string' ? safe(review.proposal) : review.proposal;
    if (!masked && review?.rule) row.rule = safe(review.rule);
    if (target && !masked && a === prev && b === next && a !== b && !review?.rule) row.target = target;
    else row.readOnly = '涉及档案、结构变动或受保护字段';
    changes.push(row);
  }

  for (const key of ['hp', 'mp'] as const) {
    const max = key === 'hp' ? 'maxHp' : 'maxMp';
    const label = key === 'hp' ? '主角 HP' : '主角 MP（EP）';
    add(label, before.player[key], after.player[key], after.player[max] === before.player[max]
      ? { kind: 'player', key, version: revisions[key], min: 0, max: after.player[max] } : undefined, reviews?.get(key));
    add(label + '上限', before.player[max], after.player[max]);
  }
  for (const key of currencies) {
    add(key, before.currency[key], after.currency[key], { kind: 'wallet', key, version: revisions[key], min: 0 }, reviews?.get(key));
  }
  add('当地货币 · ' + (after.localCurrencyName || before.localCurrencyName || '余额'), before.localCurrency, after.localCurrency, undefined, reviews?.get('当地货币'));
  add('主角理智', before.player.san, after.player.san);
  add('主角外观', before.profile.appearance, after.profile.appearance);
  add('世界时间', before.worldTime, after.worldTime, undefined, reviews?.get('世界时间'));
  add('天气', before.weather, after.weather);
  add('轮回历', before.world.paradiseTime, after.world.paradiseTime, undefined, reviews?.get('轮回历'));
  add('契约者人数', before.world.contractors.count, after.world.contractors.count);
  add('契约者动向', before.world.contractors.note, after.world.contractors.note);
  add('世界事件条数', before.world.worldEvents.length, after.world.worldEvents.length);
  add('传闻条数', before.world.rumors.length, after.world.rumors.length);
  add('主角攻击', before.player.atk, after.player.atk);
  add('主角防御', before.player.def, after.player.def);
  add('主神奖励点', before.player.points, after.player.points);
  add('主角理智上限', before.player.maxSan, after.player.maxSan);
  const form = (p: Snapshot['power']) => p?.enabled && p.activeId ? p.forms.find(f => f.id === p.activeId)?.name : undefined;
  add('当前形态', form(before.power), form(after.power));
  add('形态已维持回合', before.power?.activeId ? before.power.elapsed : undefined, after.power?.activeId ? after.power.elapsed : undefined);
  compareRows(before.resources, after.resources, r => r.id, (a, b) => {
    add('能量 · ' + (b ?? a)!.name, a?.cur, b?.cur);
  });
  compareRows(before.achievements, after.achievements, a => a.id, (a, b) => {
    add('成就 · ' + (b ?? a)!.name, a?.rarity, b?.rarity);
  });
  if (before.outfits !== after.outfits) {
    for (const id of new Set([...Object.keys(before.outfits), ...Object.keys(after.outfits)])) {
      const active = (s: Snapshot) => s.outfits[id]?.outfits.find(o => o.id === s.outfits[id]?.activeId)?.name;
      add('穿搭 · ' + id, active(before), active(after));
    }
  }
  compareRows(before.items, after.items, x => x.id, (a, b, id) => {
    const name = (b ?? a)!.name + ' · ' + id;
    add(name + ' 数量', a?.quantity, b?.quantity, quantityTarget(a, b), reviews?.get('item:' + id));
    if (a && b) {
      add(name + ' 装备', a.equipped, b.equipped);
      if (a.equipped && b.equipped) add(name + ' 槽位', a.equipSlot, b.equipSlot);
      const fields = { durability: '耐久', effect: '效果', combatStat: '攻防', affix: '词缀', activeEffect: '主动效果', appearance: '外观',
        acquisition: '获得途径', notes: '备注', subType: '细分类型', origin: '产地', category: '类型', intro: '简介',
        requirement: '需求', activeDuration: '持续时长', killCount: '杀敌数', condBonus: '条件加成', score: '评分' };
      for (const key of Object.keys(fields) as (keyof typeof fields)[]) add(name + ' ' + fields[key], a[key], b[key]);
      add(name + ' 品级', a.gradeDesc, b.gradeDesc);
      add(name + ' 名称', a.name, b.name);
    }
  });
  compareRows(before.variables, after.variables, x => x.key, (a, b, key) => {
    const allowed = a && b && typeof b.value === b.type && typeof a.value === b.type && onlyFieldChanged(a, b, 'value');
    add('变量 · ' + key, a?.value, b?.value,
      allowed ? { kind: 'variable', key, version: identity(b), min: b.min, max: b.max } : undefined);
  });
  if (before.profile !== after.profile) {
    const labels = { status: '状态', location: '位置', level: '等级', tier: '阶位', worldSource: '世界之源', attrPoints: '属性点', realAttrPoints: '真实属性点',
      profession: '职业', title: '头衔', race: '种族', identity: '身份', brandLevel: '烙印等级', arenaRank: '竞技场排名' };
    for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
      add('主角 · ' + labels[key], before.profile[key], after.profile[key]);
    }
    for (const k of attrKeys) add('主角 · ' + attributes[k], before.profile.attrs?.[k], after.profile.attrs?.[k]);
    compareRows(before.profile.statusEffects ?? [], after.profile.statusEffects ?? [], s => s.id, (a, b) => {
      add('限时状态 · ' + (b ?? a)!.name, a && (a.durationDesc || '生效'), b && (b.durationDesc || '生效'));
    });
  }
  if (before.characters !== after.characters) {
    for (const id of new Set([...Object.keys(before.characters), ...Object.keys(after.characters)])) {
      const a = before.characters[id], b = after.characters[id];
      if (a === b) continue;
      const label = id === 'B1' ? '主角' : ((after.npcs[id] ?? before.npcs[id])?.name || id).split('|')[0];
      compareRows(a?.skills ?? [], b?.skills ?? [], x => x.id || x.name, (x, y) => {
        const skill = label + ' · 技能 ' + (y ?? x)!.name;
        add(skill, x?.level, y?.level);
        if (!x || !y) return;
        const fields = { rarity: '品级', effect: '效果', cooldown: '冷却', cost: '消耗', target: '目标', damage: '伤害',
          attrBonus: '属性加成', desc: '描述', layerProgress: '层级进度' };
        for (const key of Object.keys(fields) as (keyof typeof fields)[]) add(skill + ' ' + fields[key], x[key], y[key]);
      });
      compareRows(a?.traits ?? [], b?.traits ?? [], x => x.name, (x, y, name) => {
        const field = label + ' · 天赋 ' + name;
        add(field, x?.rarity, y?.rarity);
        if (x && y) {
          add(field + ' 等级', x.level, y.level);
          add(field + ' 效果', x.effect, y.effect);
          add(field + ' 属性加成', x.attrBonus, y.attrBonus);
        }
      });
      compareRows(a?.titles ?? [], b?.titles ?? [], x => x.name, (x, y, name) => {
        add(label + ' · 称号 ' + name, x && (x.equipped ? '佩戴' : '拥有'), y && (y.equipped ? '佩戴' : '拥有'));
        if (x && y) {
          add(label + ' · 称号 ' + name + ' 效果', x.effect, y.effect);
          add(label + ' · 称号 ' + name + ' 额外效果', x.bonusEffect, y.bonusEffect);
        }
      });
    }
  }
  if (before.npcs !== after.npcs) {
    const fields = { favor: '好感', relations: '关系', status: '状态', onScene: '在场', isDead: '死亡', hp: 'HP', mp: 'MP', trust: '信任', respect: '尊重', corruption: '沉沦', lust: '情欲' };
    for (const id of new Set([...Object.keys(before.npcs), ...Object.keys(after.npcs)])) {
      const a = before.npcs[id], b = after.npcs[id];
      if (a === b) continue;
      const title = ((b ?? a).name || id).split('|')[0] + ' · ' + id;
      if (!a || !b) add('人物 · ' + id, a?.name, b?.name);
      else for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
        const axis = b.relationshipTurn?.axis;
        const k = key as keyof NonNullable<typeof axis>;
        const decision = axis?.[k];
        const fresh = decision && decision !== a.relationshipTurn?.axis[k] && decision.actual === b[key];
        add(title + ' ' + fields[key], a[key], b[key], undefined, fresh
          ? { proposal: decision.proposed, rule: decision.reason } : undefined);
      }
      if (a && b && a.attrs !== b.attrs) {
        for (const k of attrKeys) add(title + ' ' + attributes[k], a.attrs?.[k], b.attrs?.[k]);
      }
      if (a && b && a.items !== b.items) {
        compareRows(a.items ?? [], b.items ?? [], x => x.id, (x, y) => {
          const item = title + ' · ' + (y ?? x)!.name;
          add(item + ' 数量', x?.quantity, y?.quantity);
          if (x && y) add(item + ' 装备', x.equipped, y.equipped);
        });
      }
    }
  }
  for (const key of ['tasks', 'archivedTasks'] as const) {
    compareRows(before[key], after[key], x => x.id, (a, b, id) => {
      const title = (key === 'tasks' ? '任务 · ' : '任务归档 · ') + (b ?? a)!.name + ' ' + id;
      add(title, a?.status, b?.status);
      add(title + ' 环节', a?.currentRing, b?.currentRing);
      add(title + ' 进展', a?.progress, b?.progress);
    });
  }

  if (!changes.length && (!meta.status || meta.status === 'applied')) return;
  // 只允许单一对象的独立标量修改。钱包联动、道具交换、跨对象写入都不能只倒回其中一半。
  const multi = changes.length > 1 && !changes.every(row => row.target?.kind === 'player');
  const locked = meta.source === 'panel' || omitted || multi || before.worldName !== after.worldName ||
    transaction.test([meta.source, meta.reason, meta.evidence].join(' ')) ||
    (meta.status && meta.status !== 'applied' && meta.status !== 'corrected');
  if (locked) for (const row of changes) {
    delete row.target;
    row.readOnly = '关联变更、交易或未完成的操作';
  }
  const noChange = !omitted && changes.length && changes.every(row => row.before === row.after);
  save(noChange && !meta.status ? { ...meta, status: 'skipped' } : meta, changes, omitted);
}

function current(target: ChangeTarget): TurnValue {
  const { key, kind } = target;
  if (kind === 'player' || kind === 'wallet') {
    if (revisions[key] !== target.version) return null;
    return kind === 'player' ? useGame.getState().player[key] : useItems.getState().currency[key];
  }
  if (kind === 'item') {
    const matches = useItems.getState().items.filter(x => x.id === key);
    return matches.length === 1 && identity(matches[0]) === target.version ? matches[0].quantity : null;
  }
  const matches = useVariables.getState().variables.filter(x => x.key === key);
  return matches.length === 1 && identity(matches[0]) === target.version ? matches[0].value : null;
}

/** 只接受来自有界记录中现存的目标，校验和落地之间没有异步操作。 */
export function correctTurnChange(id: number, index: number, value?: TurnValue) {
  const rec = useTurnChanges.getState().records.find(x => x.id === id);
  const change = rec?.changes[index];
  const target = change?.target;
  const fail = (message: string) => ({ ok: false, message });
  if (!rec || !change || !target) return fail('记录已失效或该项仅供查看。');
  const next = value === undefined ? change.before : value;
  if (next === null || typeof next !== typeof change.after || next === change.after) return fail('请填写与当前值不同的有效值。');
  if (typeof next === 'number' && (!Number.isFinite(next) ||
      (target.kind !== 'variable' && !Number.isSafeInteger(next)) ||
      (target.min != null && next < target.min) || (target.max != null && next > target.max))) {
    return fail('数值超出允许范围。生命、能量、货币与物品数量须为整数。');
  }
  if (typeof next === 'string' && safe(next) !== next) return fail('文本过长或包含敏感信息。');
  if (current(target) !== change.after) return fail('该项已被改动、移除或替换，已停止写入。请核对最新记录。');
  const before = captureTurnValues();
  const reason = (value === undefined ? '撤销' : '修正') + '记录 #' + rec.id + ' 中的「' + change.label + '」';
  if (target.kind === 'player') useGame.getState().setPlayerField(target.key, Number(next));
  if (target.kind === 'wallet') useItems.getState().adjustCurrency(target.key, Number(next) - Number(change.after), reason);
  if (target.kind === 'variable') useVariables.getState().setVariable(target.key, next);
  if (target.kind === 'item') {
    const item = before.items.find(x => x.id === target.key)!;
    const delta = Number(next) - item.quantity;
    const sig = itemSig(item.name, item.gradeDesc);
    let synced = false;
    try { synced = itemCoreQ()[sig] === itemsToSigMap(before.items)[sig]; } catch { /* 影子不可用时只改权威背包 */ }
    useItems.getState().updateItem(item.id, { quantity: Number(next) });
    // 已同步的影子账本跟随修正；不对整本背包重新播种，避免掩盖已有漂移。
    if (synced) {
      try { (delta > 0 ? itemCreate : itemConsume)(item.name, item.gradeDesc, Math.abs(delta), { source: 'manual' }); }
      catch { /* 跟随 itemStore 的旁路记账方式，不妨碍显示本次实际变更 */ }
    }
  }
  recordTurnChanges(before, { turn: useMisc.getState().turnCount, source: 'manual', eventId: rec.eventId, status: 'corrected', reason });
  return { ok: true, message: value === undefined ? '已恢复该项原值。' : '已修正该项。' };
}
