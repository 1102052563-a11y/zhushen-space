import { afterEach, expect, it } from 'vitest';
import { useCharacters } from '../store/characterStore';
import { useCombat } from '../store/combatStore';
import { useGame } from '../store/gameStore';
import { useMisc } from '../store/miscStore';
import { useMp } from '../store/multiplayerStore';
import { usePlayer } from '../store/playerStore';
import { useResource } from '../store/resourceStore';
import { blankForm, emptyPower, type PowerForm } from './powerRules';
import {
  changePowerForm, finishPowerAction, powerCombat, powerContext, powerEditorDraft, powerProtectedResource, savePowerDraft,
} from './powerSystem';

const row = () => useResource.getState().resources[0];
const power = () => useResource.getState().power!;
const profile = () => usePlayer.getState().profile;
const skill = () => useCharacters.getState().characters.B1.skills[0];
const alive = { hp: 50, maxHp: 100 };
function ready(override: Partial<PowerForm> = {}, cur = 40) {
  const form = { ...blankForm('fire'), id: 'f', name: '焰铠', cost: 6, upkeep: 4, cooldown: 2, ...override };
  useResource.setState({
    resources: [{ id: 'fire', name: '焰能', cur, max: 50 }],
    power: { ...emptyPower(), forms: [form] },
  });
}
function addSkill() {
  useCharacters.getState().addSkill('B1', {
    id: 'S_B1_01', name: '煌斩', skillType: '主动', level: 'Lv.1', desc: '近身', effect: '斩击',
    numeric: { kind: 'skill', grade: 3, resCost: { id: 'fire', amount: 5 }, resGate: { id: 'fire', amount: 20 } },
  });
}

afterEach(() => {
  useResource.setState(useResource.getInitialState());
  useCharacters.setState(useCharacters.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  useGame.setState(useGame.getInitialState());
  useMp.setState(useMp.getInitialState());
  useCombat.setState(useCombat.getInitialState());
  localStorage.clear();
});

it('无配置沿用默认，旧血蓝系数、资源和技能绑定切换后可恢复，未提交的空行不覆盖旧配置', () => {
  expect(powerEditorDraft().enabled).toBe(false);
  const legacy = { hpLabel: '血池', epLabel: '灵息', hpPerCon: 25, epPerInt: 20 };
  usePlayer.getState().setProfile(legacy);
  useResource.setState({ resources: [{ id: 'fire', name: '焰能', cur: 21, max: 50 }] });
  addSkill();
  const original = powerEditorDraft();
  expect(original).toMatchObject({ enabled: true, bars: { hpRatio: { con: 25 }, epRatio: { int: 20 } },
    links: [{ fuel: 'fire', skill: 'S_B1_01', gate: 20, cost: 5 }] });
  const next = structuredClone(original);
  next.resources[0].cur = 0;
  next.forms.push(blankForm());
  next.enabled = false;
  expect(row().cur).toBe(21);
  expect(savePowerDraft(next, original)).toBe('');
  expect(row()).toBeUndefined();
  expect(profile()).toMatchObject({ hpLabel: '', epLabel: '', hpRatio: undefined, epRatio: undefined });
  expect(skill().numeric).toMatchObject({ grade: 3 });
  expect(skill().numeric?.resCost).toBeUndefined();
  expect(skill().numeric?.resGate).toBeUndefined();
  expect(powerContext()).toBe('');
  const off = powerEditorDraft();
  expect(off).toEqual({ ...original, enabled: false });
  expect(savePowerDraft({ ...off, enabled: true }, off)).toBe('');
  expect(profile()).toMatchObject({ hpLabel: '血池', epLabel: '灵息', hpRatio: { con: 25 }, epRatio: { int: 20 } });
  expect(row().cur).toBe(21);
  expect(skill().numeric).toMatchObject({ grade: 3, resCost: { id: 'fire', amount: 5 }, resGate: { id: 'fire', amount: 20 } });
});

it('只绑定门槛不消耗，解除绑定不损失技能原本数值，停用期间遗忘的技能不会重建', () => {
  ready();
  addSkill();
  const original = powerEditorDraft();
  const next = structuredClone(original);
  next.links[0].cost = 0;
  expect(savePowerDraft(next, original)).toBe('');
  expect(skill().numeric?.resCost).toBeUndefined();
  expect(skill().numeric?.resGate?.amount).toBe(20);
  const bound = powerEditorDraft();
  expect(savePowerDraft({ ...bound, links: [] }, bound)).toBe('');
  expect(skill().numeric).toMatchObject({ grade: 3 });
  expect(skill().numeric?.resGate).toBeUndefined();
  expect(savePowerDraft(original, powerEditorDraft())).toBe('');
  expect(savePowerDraft({ ...original, enabled: false }, powerEditorDraft())).toBe('');
  useCharacters.getState().removeSkill('B1', 'S_B1_01');
  const off = powerEditorDraft();
  expect(off.links).toEqual([]);
  expect(savePowerDraft({ ...off, enabled: true }, off)).toBe('');
  expect(skill()).toBeUndefined();
});

it('过期草稿、越界值、战斗中和联机中编辑均不能覆盖当前数据', () => {
  ready();
  const original = powerEditorDraft();
  useResource.getState().setCur('fire', 30);
  expect(savePowerDraft(original, original)).toContain('已变化');
  const fresh = powerEditorDraft();
  const invalid = structuredClone(fresh);
  invalid.resources[0].cur = 51;
  expect(savePowerDraft(invalid, fresh)).not.toBe('');
  useCombat.setState({ battle: { ...useCombat.getState().battle, active: true } });
  expect(savePowerDraft(fresh, fresh)).toContain('战斗');
  useCombat.setState(useCombat.getInitialState());
  useMp.setState({ status: 'connected' });
  expect(savePowerDraft(fresh, fresh)).toContain('联机');
  expect(changePowerForm('f')).not.toBe('');
  expect(powerContext()).toBe('');
  expect(row().cur).toBe(30);
});

it('开启后只解锁绑定形态专属技能，禁止二次扣费和改配置，关闭再恢复保留冷却', () => {
  ready({ skills: ['S_B1_01'], attackPct: 30, defensePct: 20 });
  addSkill();
  expect(powerCombat().locked('S_B1_01')).toBe(true);
  expect(powerCombat().locked('S_B1_02')).toBe(false);
  expect(changePowerForm('f')).toBe('');
  expect(changePowerForm('f')).not.toBe('');
  expect(row().cur).toBe(34);
  expect(powerCombat()).toMatchObject({ attackPct: 30, defensePct: 20 });
  expect(powerCombat().locked('S_B1_01')).toBe(false);
  expect(powerProtectedResource('fire')).toBe(true);
  const original = powerEditorDraft();
  expect(savePowerDraft({ ...original, forms: [] }, original)).toContain('解除');
  expect(savePowerDraft({ ...original, enabled: false }, original)).toBe('');
  expect(power()).toMatchObject({ activeId: '', elapsed: 0, cooldowns: { f: 2 } });
  expect(powerCombat().locked('S_B1_01')).toBe(false);
  const off = powerEditorDraft();
  expect(savePowerDraft({ ...off, enabled: true }, off)).toBe('');
  expect(changePowerForm('f')).toContain('冷却');
  expect(row().cur).toBe(34);
});

it('热量达到上限自动退出并封顶，开启即过热则拒绝', () => {
  ready({ mode: 'heat' }, 44);
  expect(changePowerForm('f')).toContain('容量');
  expect(row().cur).toBe(44);
  useResource.getState().setCur('fire', 41);
  expect(changePowerForm('f')).toBe('');
  expect(row().cur).toBe(47);
  expect(finishPowerAction('combat', alive)).toContain('达到上限');
  expect(row().cur).toBe(50);
  expect(power()).toMatchObject({ activeId: '', cooldowns: { f: 2 } });
});

it('消耗型预留维持余量，扣至零退出，冷却只随指定时钟推进', () => {
  ready({ clock: 'combat' }, 6);
  expect(changePowerForm('f')).not.toBe('');
  useResource.getState().setCur('fire', 8);
  expect(changePowerForm('f')).toBe('');
  expect(finishPowerAction('combat', alive)).toContain('耗尽');
  expect(row().cur).toBe(0);
  expect(powerProtectedResource('fire')).toBe(false);
  useResource.getState().setCur('fire', 20);
  finishPowerAction('story', alive);
  finishPowerAction('check', alive);
  expect(power().cooldowns.f).toBe(2);
  finishPowerAction('combat', alive);
  expect(changePowerForm('f')).toContain('冷却');
  finishPowerAction('combat', alive);
  expect(changePowerForm('f')).toBe('');
  expect(changePowerForm('')).toBe('');
  expect(power().cooldowns.f).toBe(2);
});

it('低血达到阈值才触发，纯检查不扣维持费，生命耗尽强制解除且不会重新开启', () => {
  ready({ trigger: 'injury', hpBelow: 30 });
  finishPowerAction('check', { hp: 31, maxHp: 100 });
  expect(power().activeId).toBe('');
  expect(finishPowerAction('check', { hp: 30, maxHp: 100 })).toContain('自动开启');
  finishPowerAction('check', { hp: 20, maxHp: 100 });
  expect(power()).toMatchObject({ elapsed: 0, activeId: 'f' });
  expect(row().cur).toBe(34);
  expect(finishPowerAction('check', { hp: 0, maxHp: 100 })).toContain('生命耗尽');
  for (let i = 0; i < 3; i++) finishPowerAction('combat', { hp: 0, maxHp: 100 });
  expect(power().activeId).toBe('');
});

it('隐藏资源不注入数值和流水，形态仍能呈现临时外观；联机不触发本地规则', () => {
  ready({ appearance: '覆甲', trigger: 'ready', gate: 40, clock: 'story' });
  useResource.getState().updateResource('fire', { inject: false });
  finishPowerAction('check', alive);
  expect(powerContext()).toBe('');
  finishPowerAction('story', alive);
  expect(powerContext()).toContain('覆甲');
  expect(powerContext()).not.toMatch(/焰能|已结算|40→34/);
  useMp.setState({ status: 'connecting' });
  expect(powerContext()).toBe('');
  expect(powerCombat().activeId).toBe('');
  finishPowerAction('combat', alive);
  expect(row().cur).toBe(34);
});

it('重复形态编号、负数、小数与重复技能绑定整批拒绝，不部分写入', () => {
  ready();
  addSkill();
  const base = powerEditorDraft();
  const link = base.links[0];
  for (const patch of [
    { forms: [...base.forms, { ...base.forms[0], name: '焰盾' }] },
    { links: [link, { ...link, cost: 6 }] }, { links: [{ ...link, cost: -1 }] },
    { links: [{ ...link, cost: 3.5 }] }, { links: [{ ...link, gate: -1 }] },
    { links: [{ ...link, gate: 2.5 }] },
  ]) {
    expect(savePowerDraft({ ...base, ...patch }, base)).not.toBe('');
    expect(powerEditorDraft()).toEqual(base);
  }
});
