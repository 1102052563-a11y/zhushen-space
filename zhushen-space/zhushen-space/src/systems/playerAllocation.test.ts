import { afterEach, beforeEach, expect, it } from 'vitest';
import { useItems } from '../store/itemStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useVariableMode } from '../store/variableMode';
import { settlePlayerReply } from './evolutionSettlement';
import { insertMvuPrompt, prepareMvuSettlement } from './mvu/narrative';
import { panelEntries, panelSummary, replayedAllocation } from './panelHistory';
import { useCharacters } from '../store/characterStore';
import { claimPlayerTalent, confirmPlayerAllocation } from './playerAllocation';
import { runStateTransaction } from './stateTransaction';
import { TurnSettlement } from './turnSettlement';

it('跨过两个里程碑，读档后分次领取，过期点击、重名和换档均不重复发放', () => {
  const player = usePlayer.getState();
  player.setProfile({ tier: '一阶', attrs: { ...player.profile.attrs, con: 10 }, attrPoints: 30 });
  const old = confirmPlayerAllocation({ con: { ap: 30, rap: 0 } })!;
  expect(old.map(v => v.milestone)).toEqual([20, 40]);
  const first = { name: '临潮', rarity: 'A', desc: '', effect: '听风' };
  player.setProfile(JSON.parse(JSON.stringify(profile())));
  const [a, b] = profile().unclaimedTalents!;
  expect(claimPlayerTalent(old[0], first)).toContain('进度');
  expect(claimPlayerTalent(a, first)).toBeUndefined();
  expect(claimPlayerTalent(a, first)).toContain('进度');
  expect(claimPlayerTalent(b, first)).toContain('已存在');
  expect(profile().unclaimedTalents).toEqual([b]);
  expect(claimPlayerTalent(b, { ...first, name: '追潮' })).toBeUndefined();
  expect(profile().unclaimedTalents).toEqual([]);
  expect(profile().attrPoints).toBe(0);
  expect(useCharacters.getState().characters.B1.traits.slice(-2).map(t => t.name)).toEqual(['临潮', '追潮']);
  expect(events().filter(e => e.source === '主角里程碑天赋')).toHaveLength(2);
});

const profile = () => usePlayer.getState().profile;
const events = () => useItems.getState().panelEvents;
const repeat = '你在属性面板确认加点，力量永久提升了2点。';
const command = '<state>\ncharacter.B1.attrs.str += 2\ncharacter.B1.location = "训练场"\n</state>';
const allocate = () => confirmPlayerAllocation({ str: { ap: 2, rap: 0 } });
const restore = [useCharacters, useMisc, useItems, usePlayer, useVariableMode].map(store => {
  const initial = store.getState();
  return () => store.setState(initial as never, true);
});
beforeEach(() => {
  useVariableMode.setState({ mode: 'standard' });
  useItems.setState({ panelEvents: [] });
  useMisc.setState({ turnCount: 2, worldName: '轮回乐园' });
  usePlayer.getState().setProfile({ attrs: { ...profile().attrs, str: 5, con: 4 }, realAttrs: { str: 1 },
    attrPoints: 3, realAttrPoints: 2 });
});
afterEach(() => restore.forEach(f => f()));

it('普通和真实加点分别扣费，凭据经读档仍供常规和联合、分离 MVU 读取', () => {
  confirmPlayerAllocation({ str: { ap: 2, rap: 1 } });
  expect(profile()).toMatchObject({ attrs: { str: 7 }, realAttrs: { str: 2 }, attrPoints: 1, realAttrPoints: 1 });
  const saved = panelEntries(JSON.parse(JSON.stringify(events())));
  expect(saved).toHaveLength(1);
  expect(saved).toEqual(events());
  useItems.setState({ panelEvents: saved });
  useMisc.getState().setTurnCount(3);
  const book = new TurnSettlement(3);
  book.apply(repeat, 'narrative');
  expect(events()).toEqual([]);
  const expected = ['面板已结算', '基础力量 5→7', '真实直加力量 1→2', '属性点 3→1', '真实属性点 2→1', '不得再次修改六维'];
  for (const detail of expected) expect(book.brief()).toContain(detail);
  useItems.setState({ panelEvents: saved });
  for (const split of [false, true]) {
    const prompt = insertMvuPrompt([{ role: 'system', content: '规则' }, { role: 'user', content: '出门' }], '出门', split);
    for (const detail of expected) expect(prompt.some(row => row.content.includes(detail))).toBe(true);
  }
});

it('扣费失败、越额、非法加点和事务回滚均不留凭据', () => {
  expect(confirmPlayerAllocation({ str: { ap: 4, rap: 0 } })).toBeUndefined();
  expect(confirmPlayerAllocation({ str: { ap: -1, rap: 0 } })).toBeUndefined();
  expect(confirmPlayerAllocation({ luck: { ap: 1, rap: 0 } })).toBeUndefined();
  expect(() => runStateTransaction('撤销', () => { allocate(); throw Error('撤销'); })).toThrow();
  expect(events()).toEqual([]);
  expect(profile()).toMatchObject({ attrs: { str: 5 }, attrPoints: 3 });
});

it.each(['+= 2', '= 9'])('主角演化过滤明确面板回放 %s，其他档案和后续回合可照常更新', op => {
  allocate();
  const book = new TurnSettlement(3);
  useMisc.getState().setTurnCount(3);
  book.apply(repeat, 'narrative');
  settlePlayerReply(book, command.replace('+= 2', op), repeat, repeat);
  expect(profile()).toMatchObject({ attrs: { str: 7 }, location: '训练场', attrPoints: 1 });
  const next = new TurnSettlement(4);
  expect(next.brief()).not.toContain('主角属性分配');
  settlePlayerReply(next, command, repeat, repeat);
  expect(profile().attrs.str).toBe(9);
});

it('主角在常规正文附带的同一条面板指令也不会再加', () => {
  allocate();
  new TurnSettlement(3).apply(repeat + command, 'narrative');
  expect(profile()).toMatchObject({ attrs: { str: 7 }, attrPoints: 1 });
});

it.each(['力量永久提升了2点。', '打开属性面板，训练后力量永久提升2点。', '属性面板尚未加点，力量永久提升2点。',
  '队友在属性面板确认加点，力量永久提升2点。', repeat + '随后服下药剂，又永久提升了2点。',
  repeat + '你又服下药剂，力量永久增加2点。', '属性面板加点，敏捷永久提升2点。', '属性面板加点，力量永久提升12点。'])
('不同来源、独立成长、维度和增量不符均不去重 · %s', story => {
  allocate();
  const book = new TurnSettlement(3);
  book.apply(story, 'narrative');
  settlePlayerReply(book, command, story, story);
  expect(profile().attrs.str).toBe(9);
});

it('积压多楼中较早的面板复述不能冒充最新楼', () => {
  allocate();
  const book = new TurnSettlement(3);
  const story = '你走出大厅。';
  book.apply(story, 'narrative');
  settlePlayerReply(book, command, repeat + '\n' + story, story);
  expect(profile().attrs.str).toBe(9);
});

it('真实直加不进入基础属性，过期收据、不同余额和手工改写不作判重依据', () => {
  confirmPlayerAllocation({ str: { ap: 0, rap: 2 } });
  const story = '属性面板加点，真实力量由1提升到3。';
  expect(replayedAllocation(events(), 3, '力量', 5, 7, story)).toBe(true);
  expect(replayedAllocation(events(), 3, '力量', 5, 7, repeat)).toBe(false);
  expect(replayedAllocation(events(), 4, '力量', 5, 7, story)).toBe(false);
  expect(replayedAllocation(events(), 3, '力量', 6, 8, story)).toBe(false);
  const invalid = structuredClone(events());
  invalid[0].facts![0].allocation!.label = '未知';
  expect(panelEntries(invalid)).toEqual([]);
  expect(panelSummary([])).toBe('');
});

it.each(['strict', 'relaxed', 'native', 'independent'] as const)('MVU %s 保留其他属性成长，原生直通', mode => {
  useVariableMode.setState({ mode: 'mvu' });
  allocate();
  useMisc.getState().setTurnCount(3);
  const story = repeat + '完成训练后，体质永久提升1点。' + (mode === 'independent' ? '药剂让力量额外永久提升2点。' : '');
  const raw = story + '<UpdateVariable><Analysis>Update.</Analysis><JSONPatch>' + JSON.stringify([
    { op: 'delta', path: '/基础属性/力量', value: 2 },
    { op: 'delta', path: '/基础属性/体质', value: 1 },
  ]) + '</JSONPatch></UpdateVariable>';
  const mvu = prepareMvuSettlement(raw, {}, '离开大厅', [], {
    strict: mode === 'strict', relaxed: mode === 'relaxed', native: mode === 'native',
  });
  expect(mvu.plan.pending).toBeUndefined();
  new TurnSettlement(3).apply(story, 'narrative', { mvu });
  const skip = mode === 'strict' || mode === 'relaxed';
  expect(profile()).toMatchObject({ attrs: { str: skip ? 7 : 9, con: 5 }, attrPoints: 1 });
  expect(mvu.panelSkips?.length ?? 0).toBe(skip ? 1 : 0);
  expect(events()).toEqual([]);
});
