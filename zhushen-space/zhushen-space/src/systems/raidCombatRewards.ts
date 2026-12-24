import { useCharacters } from '../store/characterStore';
import { useItems, type CurrencyWallet, type ItemCategory } from '../store/itemStore';
import { useMp } from '../store/multiplayerStore';
import { useSkillTree } from '../store/skillTreeStore';
import { reportFacilityOutcome } from './facilityBridge';
import { mpClient } from './mpClient';
import { recordMpReward } from './mpPendingRewards';
import type { RelayedInbound, RaidLootPayload } from './mpProtocol';
import type { RaidCombatContext } from './raidCombat';
import type { BakalReward, RaidLoot } from './raidLoot';
import { onStateCommit, onStateRollback, runStateTransaction } from './stateTransaction';

type RaidMessage = Extract<RelayedInbound, { event: `raid_${string}` }>;
type RaidPick = { type: 'need' | 'greed'; roll: number };
type Winner = RaidPick & { winnerId: string; winnerName: string };
export type RaidVotes = { name: string; picks: Record<string, RaidPick> };
type ActiveLoot = RaidLoot & { results?: Record<string, Winner | { winnerId: null }> | null };

function validPick(value: unknown): value is RaidPick {
  const pick = value as RaidPick | undefined;
  return !!pick && (pick.type === 'need' || pick.type === 'greed') &&
    Number.isInteger(pick.roll) && pick.roll >= 1 && pick.roll <= 100;
}

function inventoryItem({ name, category, gradeDesc, effect, quantity }: RaidLoot['items'][number]) {
  if (!name || !Number.isSafeInteger(quantity) || quantity < 1) throw Error('战利品名称或数量无效');
  return { name, category: category as ItemCategory, gradeDesc, effect, quantity, equipped: false, tags: [] };
}

function announceReward(rw: BakalReward) {
  try {
    const itemNames = (rw.items || []).map(x => x.name).filter(Boolean);
    reportFacilityOutcome({
      source: '联机讨伐',
      summary: `通关「${rw.themeName || '攻坚战'}」（评级 ${rw.rating || '—'}）：豪华奖励已全套入账——${itemNames.slice(0, 6).map((n: string) => `「${n}」`).join('、')}${itemNames.length > 6 ? ' 等' : ''}${rw.title?.name ? `，获称号「${rw.title.name}」` : ''}`,
      granted: itemNames,
      growth: rw.title?.name ? `因通关「${rw.themeName || '攻坚战'}」获得称号「${rw.title.name}」——可自然带过战后授勋的一幕，不强求成段` : undefined,
    });
  } catch { /* 通报失败不阻断入账 */ }
  useMp.getState()._set({ raidReward: rw });
}

export function createRaidRewards({ raidRollsRef, appliedRewardRef }: Pick<RaidCombatContext, 'raidRollsRef' | 'appliedRewardRef'>, reportError: (message: string) => void) {
  // 先占用编号防本地通知重入，回滚时解除。弹窗和离房补发流水只能在全部写入成功后产生。
  function once(key: string, write: () => void) {
    const applied = appliedRewardRef.current;
    if (applied[key]) return;
    try {
      runStateTransaction('讨伐奖励入账', () => {
        applied[key] = true;
        onStateRollback(() => { delete applied[key]; });
        write();
      });
    } catch (error) { reportError(error instanceof Error ? error.message : String(error)); }
  }

  function applyRaidReward(value: unknown) {
    const rw = value as BakalReward | null;
    if (!rw?.rewardId) return;
    once(rw.rewardId, () => {
      const inventory = useItems.getState();
      for (const [coin, amount] of Object.entries(rw.currency || {})) {
        if (!Object.hasOwn(inventory.currency, coin) || !Number.isSafeInteger(amount) || amount < 0) throw Error('副本奖励货币无效');
        inventory.adjustCurrency(coin as keyof CurrencyWallet, amount, '联机讨伐·副本奖励');
      }
      if (rw.potentialPoints) {
        if (!Number.isSafeInteger(rw.potentialPoints) || rw.potentialPoints < 0) throw Error('副本奖励潜能点无效');
        useSkillTree.getState().grantBonusPP('B1', rw.potentialPoints);
      }
      const items = (rw.items || []).map(inventoryItem);
      for (const item of items) inventory.addItem(item);
      const title = rw.title && { ...rw.title, rarity: rw.title.level };
      if (title) useCharacters.getState().addTitle('B1', title);
      onStateCommit(() => {
        recordMpReward({ id: `raid_${rw.rewardId}`, note: '副本通关豪华奖励', currency: rw.currency, items, potentialPoints: rw.potentialPoints, title });
        announceReward(rw);
      });
    });
  }

  function receiveLoot(loot: RaidLootPayload) {
    const { lootId } = loot;
    if (!lootId) return;
    once('raidloot_' + lootId, () => {
      const amount = Number(loot.currency ?? 0);
      if (!Number.isSafeInteger(amount) || amount < 0) throw Error('战利品货币无效');
      useItems.getState().adjustCurrency('乐园币', amount, '联机讨伐·战利品货币');
      onStateCommit(() => {
        recordMpReward({ id: 'raidloot_' + lootId, note: '讨伐战利货币', currency: { 乐园币: amount } });
        useMp.getState()._set({ raidLoot: { ...loot, results: null } });
      });
    });
  }

  function tallyRaidLoot() {
    const mp = useMp.getState();
    const loot: ActiveLoot | null = mp.raidLoot;
    if (mp.role !== 'host' || !loot || loot.results) return;
    const rolls = raidRollsRef.current[loot.lootId] || {};
    const results: NonNullable<ActiveLoot['results']> = {};
    for (const item of loot.items || []) {
      let best: Winner | undefined;
      for (const [winnerId, { name, picks }] of Object.entries(rolls)) {
        const pick = picks?.[item.id];
        if (!validPick(pick)) continue;
        if (!best || (pick.type === best.type ? pick.roll > best.roll : pick.type === 'need')) {
          best = { winnerId, winnerName: name, roll: pick.roll, type: pick.type };
        }
      }
      results[item.id] = best ?? { winnerId: null };
    }
    mpClient.relay('raid_loot_result', { lootId: loot.lootId, results });
  }

  function handleRaidRelay(m: RaidMessage, myPlayerId: () => string) {
    const mp = useMp.getState();
    const loot: ActiveLoot | null = mp.raidLoot;
    switch (m.event) {
      case 'raid_boss':
        if (mp.role !== 'host') mp._set({ raidBoss: m.payload });
        break;
      case 'raid_dungeon':
        if (mp.role !== 'host') mp._set({ raidDungeon: m.payload });
        break;
      case 'raid_reward': applyRaidReward(m.payload); break;
      case 'raid_loot': receiveLoot(m.payload); break;
      case 'raid_roll': {
        const voter = m.from?.playerId;
        if (mp.role !== 'host' || !voter || !loot || loot.results || m.payload.lootId !== loot.lootId) return;
        const rolls = raidRollsRef.current[loot.lootId] ??= Object.create(null);
        rolls[voter] = { name: m.from.name, picks: m.payload.picks as RaidVotes['picks'] };
        break;
      }
      case 'raid_loot_result': {
        if (!loot || loot.results || m.payload.lootId !== loot.lootId || !m.payload.results) return;
        const { results } = m.payload;
        once('results_' + loot.lootId, () => {
          const me = myPlayerId();
          for (const item of loot.items || []) {
            if (results[item.id]?.winnerId !== me) continue;
            const grant = inventoryItem(item);
            useItems.getState().addItem(grant);
            onStateCommit(() => recordMpReward({ id: `roll_${loot.lootId}_${item.id}`, note: '讨伐战利 ROLL 所得', items: [grant] }));
          }
          onStateCommit(() => {
            delete raidRollsRef.current[loot.lootId];
            mp._set({ raidLoot: { ...loot, results } });
          });
        });
        break;
      }
    }
  }

  return { applyRaidReward, handleRaidRelay, tallyRaidLoot };
}
