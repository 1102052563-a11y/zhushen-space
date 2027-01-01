import { afterEach, beforeEach, expect, it } from 'vitest';
import { emptyBattle, useCombat, type BattleState } from '../../store/combatStore';
import { defaultNpcRecord, useNpc } from '../../store/npcStore';
import { combatEvidence, isFighting } from './combat';
import type { Scene } from './types';

const previous = useCombat.getState().battle;
const npcs = useNpc.getState().npcs;
beforeEach(() => {
  useCombat.setState({ battle: emptyBattle() });
  useNpc.setState({ npcs: {} });
});
afterEach(() => {
  useCombat.setState({ battle: previous });
  useNpc.setState({ npcs });
});

const fight = (...rows: string[]): Scene => ({
  world: '石桥关', location: '石桥', input: '继续交战，侧身格挡。', recent: rows.at(-1) ?? '',
  turn: 73, history: rows.map((text, i) => ({ text, turn: 74 - rows.length + i })), fighting: true, sealed: [],
});
const prose = (scene: Scene) => combatEvidence(scene).map(v => v.text).join('\n');

function liveFight(): BattleState {
  const b = emptyBattle();
  b.battleId = 'battle_1';
  b.stage = 'awaiting_player';
  b.round = 3;
  b.active = true;
  b.order = ['B1', 'C6'];
  b.context = { reason: '敌人隐藏弱点是墓火', location: '石桥', endConditions: [], playerTeam: ['B1'], enemyTeam: ['C6'] };
  for (const id of b.order) {
    const side = id === 'B1' ? 'player' : 'enemy';
    b.participants[id] = { id, side, curHp: id === 'B1' ? 100 : 35, curEp: 0, curShield: 0, maxShield: 0,
      initiative: 1, status: [], exposed: side === 'enemy', cooldowns: { 隐藏绝技: 4 } };
    b.initialState[id] = { side, name: id === 'B1' ? '江渡' : '守桥人', maxHp: 100,
      pendingRules: ['尚未解锁的秘传'], miefaLootSkill: '内置技能' } as BattleState['initialState'][string];
  }
  b.activeArrays.push({ id: 'A1', ownerId: 'C6', ownerName: '守桥人', side: 'enemy', emoji: '',
    name: '封河阵', profile: 'damage', affects: 'enemy', amountPerRound: 20, roundsLeft: 2, effectDesc: '隐藏说明' });
  b.battlefieldAffixes = [{ id: 'rain', name: '雨幕', emoji: '', desc: '内部乘区' }];
  b.log.push({ id: 'L1', round: 2, type: 'action', actorId: 'C6', timestamp: 1, text: '守桥人 「霜刺」 命中 江渡，造成 12 点伤害。',
    narration: '神秘的幕后细节', dialogue: '这不是公开事实' });
  return b;
}

it('战斗识别延续已有判定，明确日常、回顾、整理、脱战不召回', () => {
  const last = '敌方挥刀攻击，你举盾迎击。';
  expect(isFighting('继续', last)).toBe(true);
  expect(isFighting('我侧身，趁机冲上去。', last)).toBe(true);
  for (const input of ['我在房间里喝水休息。', '复盘上一次交战。', '战斗结束，清点战利品。', '查看全部背包', '和朋友闲聊。'])
    expect(isFighting(input, last)).toBe(false);
  expect(isFighting('继续', last + '战斗结束。')).toBe(false);
  expect(isFighting('继续', '他在厨房开火，锅里炖着鱼。')).toBe(false);
});

it('已确认的弱点、出招、伤势、战术与地形均有可见楼层来源，不把玩家的计划当战果', () => {
  const scene = fight('战斗开始。敌人的弱点是左肋。敌人使出「擒龙手」。',
    '敌人绕后包抄。你的左臂受伤。桥面坍塌，退路已断。');
  scene.input = '继续交战，尝试用未证实的黑炎弱点打倒他。';
  const facts = combatEvidence(scene);
  expect(facts.every(e => e.scope === 'combat' && e.score >= 65 && e.score <= 100 &&
    e.text.length <= 100 && e.source.includes(String(e.turn)))).toBe(true);
  const text = prose(scene);
  for (const found of ['左肋', '擒龙手', '包抄', '左臂', '桥面坍塌']) expect(text).toContain(found);
  expect(text).not.toContain('黑炎');
});

it('新遭遇、离开和断档切断旧战斗，回退不留后续记录', () => {
  const scene = fight('敌人的弱点是毒液。', '战斗结束。', '遭遇了新敌人。敌方发动「烈焰」。', '敌人正从侧翼包抄。');
  expect(prose(scene)).not.toContain('毒液');
  expect(prose(scene)).toContain('烈焰');
  const earlier = { ...scene, history: scene.history.slice(0, -1), turn: 72 };
  expect(prose(earlier)).not.toContain('包抄');
  expect(prose({ ...scene, turn: 71 })).not.toContain('烈焰');
  expect(prose({ ...scene, input: '战斗结束，返回营地。' })).toBe('');
  expect(prose({ ...scene, input: '我遭遇了新的敌人，拔剑迎击。' })).toBe('');
  expect(prose({ ...scene, fighting: false })).toBe('');
  expect(prose({ ...scene, history: [{ turn: 12, text: '前次敌人的弱点是后心。' }, scene.history.at(-1)!] })).not.toContain('后心');
  expect(prose(fight('上一场交锋敌人露出破绽。', '你吃了一顿早饭。'))).toBe('');
});

it('回合历史只取已发生的可见事实，排除假设、未出手、对话、思考、隐藏角色与封箱', () => {
  useNpc.setState({ npcs: {
    C4: { ...defaultNpcRecord('C4'), name: '未归者', onScene: false, inCombat: true, innerVoice: '秘密招式' },
    C5: { ...defaultNpcRecord('C5'), name: '已冻者', onScene: true, frozenAt: 71 },
    C6: { ...defaultNpcRecord('C6'), name: '守桥人', onScene: true, inCombat: true, innerThought: '暗算主角' },
  } });
  const scene = fight('<think>敌人施展血祭。</think>', '守桥人施展了冰刺。未归者发动踢击。已冻者释放了斩波。' +
    '守桥人可能畏火。守桥人准备使出重锤。他未能施展天罚。敌人说“我的弱点是光”。' +
    '若使用「备 用 麻 布」能释放火球。敌人发动了「箱内试验品」。');
  scene.sealed = ['备用麻布', '箱内试验品'];
  expect(prose(scene)).toBe('已见能力：守桥人施展了冰刺');
});

it('短暂交锋不把上一楼的普通天气、日常伤势或此前的战报带进来', () => {
  expect(prose(fight('暴雨将至，河边水位已经上升。', '敌人挥刀反击。'))).not.toContain('水位');
  expect(prose(fight('昨天旧伤愈合。', '敌袭！敌人使用新招使出飞针。'))).not.toContain('旧伤');
  expect(prose(fight('战报：敌人使出冰弓。', '敌人挥刀反击。'))).not.toContain('冰弓');
});

it('同类现态采用最新事实，重复招式与长篇战斗仍受条数限制', () => {
  const text = prose(fight('敌人的伤口持续流血。', '敌人的伤口已经愈合。'));
  expect(text).toContain('愈合');
  expect(text).not.toContain('持续流血');
  const repeated = fight('敌人施展了雷击。', '敌人施展了雷击。');
  expect(combatEvidence(repeated)).toHaveLength(1);
  const long = fight(...Array.from({ length: 20 }, (_, i) => '敌方施展招式第' + i + '式。'));
  expect(combatEvidence(long)).toHaveLength(8);
  expect(prose(long)).not.toContain('第0式');
});

it('实体战斗只用其当前面板和已释放招式。未触发能力、计划、档案、过期战报与其他战斗均不进入', () => {
  const b = liveFight();
  b.log.push({ id: 'L2', round: 3, type: 'action', actorId: 'C6', timestamp: 2, text: '守桥人 未能施展「冥火」。' },
    { id: 'L3', round: 4, type: 'action', actorId: 'C6', timestamp: 3, text: '守桥人 施放了「未来之刃」。' });
  useCombat.setState({ battle: b });
  expect(isFighting('我观察对方。', '')).toBe(true);
  const scene = fight('旧敌发动了过去之刃。');
  const before = structuredClone(b);
  const text = prose(scene);
  expect(text).toContain('霜刺');
  expect(text).toContain('露出破绽');
  expect(text).toContain('生命 35/100');
  expect(text).toContain('封河阵');
  expect(text).toContain('雨幕');
  expect(text).not.toMatch(/墓火|冥火|隐藏|内部|秘传|内置|幕后|公开事实|未来|过去/);
  expect(useCombat.getState().battle).toEqual(before);
  expect(prose({ ...scene, sealed: ['霜刺', '封河阵'] })).not.toMatch(/霜刺|封河阵/);
});

it('同场撤销与离场即刻改变现态；新战斗不继承前一战的招式和状态', () => {
  const b = liveFight();
  useCombat.setState({ battle: b });
  const scene = fight();
  expect(prose(scene)).toContain('霜刺');
  useCombat.setState({ battle: { ...b, round: 1, log: [], activeArrays: [] } });
  expect(prose(scene)).not.toMatch(/霜刺|封河阵/);
  useCombat.setState({ battle: { ...b, participants: { ...b.participants, C6: { ...b.participants.C6, left: true } } } });
  expect(prose(scene)).not.toMatch(/守桥人|霜刺|封河阵/);
  useCombat.setState({ battle: { ...b, stage: 'ended', active: false, victor: 'player' } });
  expect(prose(scene)).toBe('');
  useCombat.setState({ battle: { ...liveFight(), battleId: 'second', log: [], activeArrays: [] } });
  expect(prose(scene)).not.toContain('霜刺');
});

it('已见的不同在场者分别保留伤势，异世界与死亡档案不串入，残留的参战位不能单独充当开战依据', () => {
  const npc = (id: string, name: string) => ({ ...defaultNpcRecord(id), name, onScene: true, inCombat: true });
  useNpc.setState({ npcs: {
    C1: npc('C1', '守桥人'), C2: npc('C2', '黑衣人'),
    C3: { ...npc('C3', '旧城卫'), npcTag: '土著', worldName: '雾城' },
    C4: { ...npc('C4', '旧将领'), isDead: true },
  } });
  expect(isFighting('继续', '屋里一片寂静。')).toBe(false);
  expect(isFighting('我侧身躲开。', '守桥人又逼近一步。')).toBe(true);
  const text = prose(fight('遭遇了新敌人。守桥人左臂骨折。黑衣人右肩受伤。旧城卫施展灼心。旧将领使出连斩。'));
  expect(text).toContain('守桥人左臂骨折');
  expect(text).toContain('黑衣人右肩受伤');
  expect(text).not.toMatch(/旧城卫|旧将领/);
});

it('保留刚发生的场地变化，忽略问句、明天的设想与空场天候', () => {
  const scene = fight('敌人在桥头包抄。敌人的弱点是冰吗？他可能怕火。', '桥面塌陷，退路被封。');
  const text = prose(scene);
  expect(text).toContain('桥面塌陷');
  expect(text).toContain('包抄');
  expect(text).not.toMatch(/弱点是冰|怕火/);
  expect(prose(fight('浓雾涌起，视线受阻。'))).toBe('');
});

it('同楼重算只认最后一版，当前楼清除后不重用缓存', () => {
  const scene = fight('敌人发动了「新招」。');
  scene.history = [{ turn: 73, text: '敌人施展「旧招」。' }, ...scene.history];
  expect(prose(scene)).not.toContain('旧招');
  expect(prose(scene)).toContain('新招');
  expect(prose({ ...scene, history: [] })).toBe('');
});
