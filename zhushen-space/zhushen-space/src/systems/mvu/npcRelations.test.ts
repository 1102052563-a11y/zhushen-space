import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NPC_ID_RULE } from '../../promptRules';
import { useCharacters } from '../../store/characterStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { canonTies } from '../npcCanonRelations';
import { settleNpcReply } from '../npcSettlement';
import { npcRelationRule } from '../npcRelationRule';
import { buildNpcPhaseSystemPrompt } from '../npcEvolutionPrompts';
import { buildRelationGraph } from '../relationGraph';
import * as library from '../worldDetail';
import { buildCast, planCast } from './cast';
import { nativeCastData, applyNativeCast } from './nativeCast';
import { nativePatch } from './nativePatch';
import { applyMvuPatch } from './protocol';
import { replayRules } from './replayRules';

const world = '雾海群岛';
const plot = `**【主要人物】**
- **林川**｜人物弧光：与顾北反目｜立场关系：白岚之徒、林秋之兄；将来与顾北成为宿敌。
- **白岚**｜关系：守城。
- **林秋**｜关系：林川之妹。
- **顾北**｜关系：若交战会与林川为敌。
**【隐藏剧情】**
- **辛云**｜关系：林川之父。`;
const story = '城门口，守卫林川向你走来。';
const all = () => useNpc.getState().npcs;
const enter = (关系: string) => ({ op: 'insert' as const, path: '/NPC/林川', value: { 姓名: '林川', 身份: '守卫', 关系 } });

beforeEach(() => {
  useCharacters.setState({ characters: {} });
  useNpc.setState({ npcs: {} });
  useMisc.setState({ turnCount: 4, worldName: world });
  vi.spyOn(library, 'getCachedDetail').mockReturnValue({ name: world, plot });
});
afterEach(() => {
  vi.restoreAllMocks();
  useCharacters.setState(useCharacters.getInitialState());
  useNpc.setState(useNpc.getInitialState());
  useMisc.setState(useMisc.getInitialState());
});

it('建档与旧楼重算都允许原著姓名，只升级旧版内置关系规则', () => {
  expect(NPC_ID_RULE).toContain(npcRelationRule);
  const oldPreset = '更新人物关系时，必须只使用「现有角色ID列表」中已存在的角色ID；禁止输出未出现在列表中的 Bx/Cx/P_xxx ID。\n' +
    '| 13 | 人际关系 | 格式"角色ID:关系"，分号分隔 |';
  const prompt = buildNpcPhaseSystemPrompt([{
    name: 'NPC心理与社交列', identifier: 'test', enabled: true, role: 'system', content: oldPreset,
  }], story);
  expect(prompt).not.toContain('必须只使用「现有角色ID列表」');
  expect(prompt).toContain('禁止输出未出现在列表中的');
  expect(prompt).toContain('未建档姓名:关系');
  const { rules } = buildCast('');
  const old = rules.replace(npcRelationRule + '状态限 512 字符。', '关系用 B1:关系;C2:关系 格式，保留未变化关系。状态限 512 字符，关系限 240 字符。');
  expect(replayRules(old)).toContain(npcRelationRule);
  expect(replayRules('自定义关系规则')).toBe('自定义关系规则');
});

it('只认明确的关系分栏，排除主角、歧义简称、条件句、未来和隐藏剧情', () => {
  expect(canonTies(plot, '林川', '')).toEqual(['白岚:师徒', '林秋:手足']);
  expect(canonTies(plot, '林川|男', '林秋')).toEqual(['白岚:师徒']);
  expect(canonTies(plot.replace('**白岚**', '**云白岚**｜关系：\n- **尹白岚**'), '林川', '')).toEqual(['林秋:手足']);
  expect(canonTies(plot, '辛云', '')).toEqual([]);
  expect(canonTies(plot, '顾北', '')).toEqual([]);
  expect(canonTies(plot.replace('白岚之徒', '白岚／无名客义兄弟'), '林川', '')).toEqual(['白岚:结义兄弟', '林秋:手足']);
});

it.each([true, false])('原生模式 %s 首次只有本人出场，关系中可见未登场主要人物，只有本人建档', native => {
  const before = buildCast('').data;
  const ops = [enter('B1:初识')];
  if (native) {
    nativeCastData(before);
    applyNativeCast(before, nativePatch(before, ops).after);
  } else {
    planCast(before, applyMvuPatch(ops, before), story)();
  }
  expect(Object.keys(all())).toEqual(['C1']);
  expect(all().C1.relations).toBe('B1:初识;白岚:师徒;林秋:手足');
  const graph = buildRelationGraph(Object.values(all()), { playerName: '玩家' });
  expect(graph.nodes.filter(n => n.ghost).map(n => n.name).sort()).toEqual(['林秋', '白岚']);
  expect(graph.edges).toHaveLength(3);
  expect(Object.keys(buildCast('').data._离场NPC as object)).toHaveLength(0);
});

it('传统演化在同轮写入第13列后补上未建档亲友，不覆盖同场师徒的决裂', () => {
  useNpc.getState().upsertNpc('C2', { name: '白岚', worldName: world, npcTag: '土著' });
  settleNpcReply({
    kind: 'all', inScope: () => true, refresh() {}, turn: 4, growth: { narrative: story },
    scene: { entries: [{ type: 'new', name: '林川', id: 'C1' }] },
    reply: '<upstore>add("C1",{"13":"B1:初识;C2:已决裂"})</upstore>', shortCommands: () => 0,
  });
  expect(all().C1.relations).toBe('B1:初识;C2:已决裂;林秋:手足');
  expect(Object.keys(all())).toHaveLength(2);
});

it('以剧情关系为准，登场后按编号更新原来的姓名关系，保留其他未登场关系', () => {
  const before = buildCast('').data;
  const relations = 'B1:初识;白岚:已决裂;陆冬:队友';
  planCast(before, applyMvuPatch([enter(relations)], before), story)();
  expect(all().C1.relations).toBe(relations);
  useNpc.getState().upsertNpc('C2', { name: '白岚|男', worldName: world, npcTag: '土著' });
  const current = buildCast('').data;
  const update = { op: 'replace' as const, path: '/NPC/C1/关系', value: 'C2:和解' };
  planCast(current, applyMvuPatch([update], current), '林川与白岚握手言和。')();
  expect(all().C1.relations).toBe('B1:初识;C2:和解;陆冬:队友');
});
