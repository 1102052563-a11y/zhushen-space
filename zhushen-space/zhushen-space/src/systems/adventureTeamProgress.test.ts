import { afterEach, expect, it } from 'vitest';
import { useTeam } from '../store/adventureTeamStore';
import { applyTeamCommands } from './stateParser';

const before = useTeam.getState();
afterEach(() => useTeam.setState(before, true));

it('建团试炼开始时省略 isEstablish，失败仍按建团失败处理', () => {
  applyTeamCommands('<upstore>establishTeam({"name":"雪线"})</upstore>');
  applyTeamCommands('<upstore>startAssessment({"targetRank":"E"})</upstore>');
  expect(useTeam.getState().assessment).toMatchObject({ isEstablish: true, status: 'in_progress' });
  applyTeamCommands('<upstore>resolveAssessment({"result":"fail"})</upstore>');
  expect(useTeam.getState()).toMatchObject({ established: false, assessment: { status: 'failed' } });
});

it.each([
  'team.exp += 6\nteam.activity += 18',
  'team.activity += 18\nteam.exp += 6',
])('经验与活跃度在同次演化达标，晋级后保留剩余经验 · %s', lines => {
  useTeam.setState({ established: true, rank: 'E', teamExp: 95, activity: 50 });
  expect(applyTeamCommands(`<state>${lines}</state>`)).toBe(2);
  expect(useTeam.getState()).toMatchObject({ rank: 'D', teamExp: 1, activity: 68 });
});

it('只按同批指令的最终值晋级，满经验后单独补足活跃度也能晋级', () => {
  useTeam.setState({ established: true, rank: 'E', teamExp: 95, activity: 60 });
  applyTeamCommands('<state>team.exp += 5\nteam.activity -= 1</state>');
  expect(useTeam.getState()).toMatchObject({ rank: 'E', teamExp: 100, activity: 59 });
  applyTeamCommands('<state>team.activity = 60</state>');
  expect(useTeam.getState()).toMatchObject({ rank: 'D', teamExp: 0, activity: 60 });
});

it('建团或晋阶试炼尚未完成时，满经验和活跃度不会替代试炼', () => {
  applyTeamCommands('<upstore>establishTeam({"name":"雪线"})</upstore><state>team.exp = 100\nteam.activity = 80</state>');
  expect(useTeam.getState()).toMatchObject({ rank: 'E', assessment: { pending: true, isEstablish: true } });
  useTeam.getState().joinTeam({ name: '山海', rank: 'A', teamExp: 95, activity: 50 });
  applyTeamCommands('<state>team.exp += 10\nteam.activity += 15</state>');
  expect(useTeam.getState()).toMatchObject({ rank: 'A', assessment: { pending: true, targetRank: 'S' } });
  applyTeamCommands('<upstore>startAssessment({"targetRank":"S"})</upstore><state>team.exp += 10\nteam.activity += 15</state>');
  expect(useTeam.getState()).toMatchObject({ rank: 'A', assessment: { status: 'in_progress', isEstablish: false } });
});
