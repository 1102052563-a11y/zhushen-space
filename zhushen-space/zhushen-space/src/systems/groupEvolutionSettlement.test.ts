import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTeam } from '../store/adventureTeamStore';
import { useFaction } from '../store/factionStore';
import { useItems } from '../store/itemStore';
import { useTerritory } from '../store/territoryStore';
import { useTurnChanges } from '../store/turnChangesStore';
import * as aliases from './aliasGuard';
import { reconcileNewFactions } from './factionNameGuard';
import {
  settleFactionEntries, settleFactionReplies, settleTeamEvolution, settleTerritoryEvolution,
} from './groupEvolutionSettlement';
import { useLedger } from './ledger/ledgerStore';
import { StateTransactionError } from './stateTransaction';

const reset = [useFaction, useTeam, useTerritory, useItems, useLedger, useTurnChanges].map(store => {
  const before = store.getState();
  return () => store.setState(before as never, true);
});
afterEach(() => {
  vi.restoreAllMocks();
  reset.forEach(restore => restore());
});

const guard = { turn: 7, current: () => true };
const block = (...lines: string[]) => ['<upstore>', ...lines, '</upstore>'].join('\n');
const territory = block('unlockTerritory({"name":"山城"})', 'addBuilding({"name":"工坊"})',
  'transferCurrency({"to":"B1","amount":12,"type":"乐园币"})');
const team = block('establishTeam({"name":"雪线"})', 'addTeamPerk({"name":"协作"})');

describe('势力出入场与演化', () => {
  it('出场判定避免覆盖同编号的旧势力，按真名去重，短指令只允许改对应势力', () => {
    useFaction.getState().upsertFaction('F1', { name: '旧城' });
    settleFactionEntries(guard, {
      entries: [
        { id: 'F1', type: 'new', name: '新城' },
        { id: 'F3', type: 'new', name: '新城' },
        { id: 'F4', name: '北境', stateCommands: 'faction.F4.goal = "援助"\nfaction.F1.goal = "篡改"' },
      ],
      exits: [{ id: 'F1' }],
    });
    const { factions } = useFaction.getState();
    expect(factions.F1).toMatchObject({ name: '旧城', inCurrentWorld: false });
    expect(factions.F1.goal).not.toBe('篡改');
    expect(factions.F2).toMatchObject({ name: '新城', lastSeenTurn: 7, inCurrentWorld: true });
    expect(factions.F3).toBeUndefined();
    expect(factions.F4.goal).toBe('援助');
  });

  it('出入场任一条写入失败时，恢复新建和离场前的档案', () => {
    useFaction.setState({ setWorld: () => { throw new Error('离场写入失败'); } });
    const before = useFaction.getState();
    expect(() => settleFactionEntries(guard, { entries: [{ id: 'F1', name: '旧城' }] })).toThrow(StateTransactionError);
    expect(useFaction.getState()).toBe(before);
  });

  it('重点模式只接受当前目标的回复，保留重复指令的正常跳过与审计', () => {
    useFaction.getState().upsertFaction('F1', { name: '旧城' });
    const target = useFaction.getState().factions.F1;
    const add = 'addFaction("F1",{"goal":"守城"})';
    const raw = '<think>faction.F1.favorToPlayer += 8</think>' +
      block(add, add, 'addFaction("F2",{"name":"不在目标内"})') + '\nfaction.F1.favorToPlayer += 2';
    expect(settleFactionReplies(guard, [{ target, raw }])).toBe(true);
    expect(useFaction.getState().factions.F1).toMatchObject({ goal: '守城', favorToPlayer: 2, lastEvolvedTurn: 7 });
    expect(useFaction.getState().factions.F2).toBeUndefined();
    expect(useLedger.getState().eventsOfTurn(7)).toHaveLength(2);
    // 原档案已经更新，重复返回的老请求不能再累计好感度。
    expect(settleFactionReplies(guard, [{ target, raw }])).toBe(false);
    expect(useFaction.getState().factions.F1.favorToPlayer).toBe(2);
  });

  it('后一份回复写入失败时，整批的好感度、演化时间和账本一起恢复', () => {
    for (const id of ['F1', 'F2']) useFaction.getState().upsertFaction(id, { name: id });
    const write = useFaction.getState().applyColumns;
    useFaction.setState({ applyColumns: (id, columns) => {
      write(id, columns);
      if (id === 'F2') throw new Error('档案写入失败');
    } });
    const before = useFaction.getState();
    const ledger = useLedger.getState();
    const replies = Object.values(before.factions).map(target => ({
      target, raw: block(`addFaction("${target.id}",{"goal":"守城"})`) + '\nfaction.F1.favorToPlayer += 2',
    }));
    expect(() => settleFactionReplies(guard, replies)).toThrow('档案写入失败');
    expect(useFaction.getState()).toBe(before);
    expect(useLedger.getState()).toBe(ledger);
  });
});

describe('领地与冒险团', () => {
  it('领地、钱包、账本和回合变更一起落地', () => {
    const money = useItems.getState().currency.乐园币;
    expect(settleTerritoryEvolution(guard, territory)).toBe(2);
    expect(useTerritory.getState().name).toBe('山城');
    expect(useItems.getState().currency.乐园币).toBe(money + 12);
    expect(useTurnChanges.getState().records[0]).toMatchObject({ turn: 7, source: 'territory-phase' });
    expect(useLedger.getState().eventsOfTurn(7).length).toBeGreaterThan(0);
  });

  it('产出入账后出现异常时连同建筑一起回滚', () => {
    const write = useItems.getState().adjustCurrency;
    useItems.setState({ adjustCurrency: (...args) => { write(...args); throw new Error('入账失败'); } });
    const before = useTerritory.getState();
    const items = useItems.getState();
    const ledger = useLedger.getState();
    const changes = useTurnChanges.getState();
    expect(() => settleTerritoryEvolution(guard, territory)).toThrow('入账失败');
    expect(useTerritory.getState()).toBe(before);
    expect(useItems.getState()).toBe(items);
    expect(useLedger.getState()).toBe(ledger);
    expect(useTurnChanges.getState()).toBe(changes);
  });

  it('建筑写入异常不再由指令解析层吞掉', () => {
    useTerritory.setState({ upsertBuilding: () => { throw new Error('建筑写入失败'); } });
    const before = useTerritory.getState();
    expect(() => settleTerritoryEvolution(guard, territory)).toThrow(StateTransactionError);
    expect(useTerritory.getState()).toBe(before);
  });

  it('无效的团考核等级仍按规则跳过，正常建团和效果有效', () => {
    expect(settleTeamEvolution(guard, team + block('startAssessment({"targetRank":"无效"})'))).toBe(2);
    expect(useTeam.getState()).toMatchObject({ established: true, name: '雪线', perks: [{ name: '协作' }] });
  });

  it('团队效果写入失败时不留下半个新团', () => {
    useTeam.setState({ upsertPerk: () => { throw new Error('效果写入失败'); } });
    const before = useTeam.getState();
    expect(() => settleTeamEvolution(guard, team)).toThrow(StateTransactionError);
    expect(useTeam.getState()).toBe(before);
  });

  it('同轮重算替换旧请求后，全部旧回复都不写入', () => {
    let run = 1;
    const old = { turn: 7, current: () => run === 1 };
    run++;
    const before = [useTeam.getState(), useTerritory.getState(), useItems.getState(), useFaction.getState(), useLedger.getState()];
    settleTeamEvolution(old, team);
    settleTerritoryEvolution(old, territory);
    settleFactionEntries(old, { entries: [{ id: 'F1', name: '旧城' }] });
    settleFactionReplies(old, [{ raw: block('addFaction("F2",{"name":"新城"})') }]);
    [useTeam, useTerritory, useItems, useFaction, useLedger].forEach((store, i) => expect(store.getState()).toBe(before[i]));
  });
});

describe('势力别名异步裁决', () => {
  function prepareAlias(afterDecision: () => void) {
    useFaction.getState().upsertFaction('F1', { name: '旧城' });
    useFaction.getState().upsertFaction('F2', { name: '旧城别名', leader: '城主', inCurrentWorld: true });
    vi.spyOn(aliases, 'runAliasGuard').mockImplementation(async spec => {
      spec.onAlias(spec.fresh[0], '旧城');
      afterDecision();
      return 1;
    });
  }

  it('等待别名裁决期间被重算替换，旧裁决既不填档也不归档', async () => {
    let current = true;
    prepareAlias(() => { current = false; });
    const before = useFaction.getState();
    expect(await reconcileNewFactions([], new Set(['F1']), ['旧城'], '', () => current)).toBe(0);
    expect(useFaction.getState()).toBe(before);
  });

  it('别名归档出错时恢复补字段之前的老档，并向上报告事务失败', async () => {
    prepareAlias(() => {});
    useFaction.setState({ removeFaction: () => { throw new Error('归档失败'); } });
    const before = useFaction.getState();
    await expect(reconcileNewFactions([], new Set(['F1']), ['旧城'])).rejects.toThrow(StateTransactionError);
    expect(useFaction.getState()).toBe(before);
  });
});
