import { beforeEach, expect, it } from 'vitest';
import { useCharacters } from '../../store/characterStore';
import { useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { usePlayer } from '../../store/playerStore';
import { prepareMvuSettlement } from './narrative';

const reply = (ops: object[]) => '柜台小姐迎上前来。<UpdateVariable><Analysis>新人物登场。</Analysis><JSONPatch>' +
  JSON.stringify(ops) + '</JSONPatch></UpdateVariable>';

const npc = (extra: object = {}) => ({
  op: 'insert', path: '/新增NPC/-',
  value: {
    姓名: '柜台小姐', 身份: '柜台接待', 位阶: '一阶', 等级: 1, 生物强度: 'T1',
    基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: 6, 魅力: 8 },
    ...extra,
  },
});

function newNpc(extra: object = {}) {
  const value = { ...npc().value, ...extra };
  return [{ ...npc(), value }];
}

beforeEach(() => {
  useNpc.setState({ npcs: {} });
  useCharacters.setState({ characters: {} });
  useLocks.getState().clearLocks();
  useMisc.setState({ turnCount: 7, worldName: '雪山' });
  usePlayer.getState().setProfile({ name: '阿明' });
});

it('自动夹取先于拦截：保留拦截模式下 11 点的智力会被修正为允许上限', () => {
  const ops = [{ ...npc(), value: { ...npc().value, 生物强度: 'T0',
    基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: 11, 魅力: 8 } } }];
  const mvu = prepareMvuSettlement(reply(ops), {}, '', [], { strict: true });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.repairs?.join('')).toMatch(/智力 11 → 10（上限）/);
  mvu.apply?.();
  expect(useNpc.getState().npcs.C1?.attrs?.int).toBe(10);
});

it('保留拦截模式：自动夹取仍无法修正的非数字属性会拦住整批，并带原始条目序号', () => {
  const ops = newNpc({ 基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: '看不清', 魅力: 8 } });
  const mvu = prepareMvuSettlement(reply(ops), {}, '', [], { strict: true });
  expect(mvu.plan.pending).toBeTruthy();
  expect(mvu.apply).toBeUndefined();
  expect(mvu.issues?.some(item => item.level === '拦截' && item.indices?.includes(0))).toBe(true);
  expect(useNpc.getState().npcs).toEqual({});
});

it('自动放行模式：自动夹取后仍无效的字段只跳过该字段，人物与其余可用更新仍然落盘', () => {
  const ops = newNpc({ 基础属性: { 力量: 6, 敏捷: 6, 体质: 6, 智力: '看不清', 魅力: 8 } });
  const mvu = prepareMvuSettlement(reply(ops), {}, '', [], { strict: false, lenient: true });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.apply).toBeTypeOf('function');
  expect(mvu.issues?.length).toBeGreaterThan(0);
  mvu.apply?.();
  const saved = useNpc.getState().npcs.C1;
  expect(saved?.name).toBe('柜台小姐');
  expect(saved?.attrs?.int).not.toBeNaN();
  expect(Number.isInteger(saved?.attrs?.int)).toBe(true);
});

it('自动放行模式：连一条操作都无法写入时仍结束本次 MVU，不挂起回合或自动推进', () => {
  const ops = [{ op: 'insert', path: '/新增NPC/-', value: { 姓名: '柜台小姐' } }];
  const mvu = prepareMvuSettlement(reply(ops), {}, '', [], { strict: false, lenient: true });
  expect(mvu.plan.pending).toBeUndefined();
  expect(mvu.issues?.length).toBeGreaterThan(0);
  expect(mvu.issues?.every(item => item.level === '跳过')).toBe(true);
  expect(() => mvu.apply?.()).not.toThrow();
});
