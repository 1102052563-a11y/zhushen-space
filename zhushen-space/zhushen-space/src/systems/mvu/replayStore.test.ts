import { afterEach, expect, it } from 'vitest';
import { gameStorage } from '../../platform/gameStorage';
import { useMisc } from '../../store/miscStore';
import type { ChatMessage } from '../chatMessage';
import { compressWithMark, decompressMaybe } from '../compressedStorage';
import { createNarrativeState } from '../narrativeState';
import { captureMvuOpening, MVU_REPLAY_KEY } from '../saveManager';
import { captureContext } from './context';
import { buildMvuSnapshot } from './snapshot';
import { clearMvuReplay, rerollPolicy, resumeMvuReplay, saveMvuReplay } from './replayStore';
import { readRecalculation } from '../turnReplay';
import { replayNarrative } from '../replayNarrative';

const first = useMisc.getState();
const point = { id: 'slot-a', before: 110 };
const code = '<UpdateVariable><Analysis>ok</Analysis><JSONPatch>[]</JSONPatch></UpdateVariable>';
function create(opening = false, separate = true) {
  const src = createNarrativeState();
  const input = '经过检定的原行动', displayed = '药效生效了。';
  const turn = opening ? 1 : 111;
  useMisc.setState({ turnCount: 0 });
  const base = opening ? captureMvuOpening(input) : undefined;
  useMisc.setState({ turnCount: turn });
  const rows: ChatMessage[] = [
    { id: 1, role: 'user', raw: '我服药', content: '服药', inputImages: ['data:image/png;base64,AA=='] },
    { id: 2, role: 'assistant', content: displayed, mvu: { replayId: crypto.randomUUID(), code, separate } },
  ];
  const { data, rules } = buildMvuSnapshot(input);
  src.turnCountRef.current = turn;
  src.lastRawNarrativeRef.current = displayed + (separate ? '' : code);
  src.lastUserInputRef.current = input;
  src.savedDrops.current = [{ name: '凝霜石', quantity: 1, category: '宝石', gradeDesc: '白色', tags: [], equipped: false, effect: '防御' }];
  src.replayAnchor.current = {
    input, displayed, id: 2, turn, opening: base, point: opening ? undefined : point, mvu: {},
    mvuBefore: { data, rules, worldBookText: '这轮命中的世界书', context: captureContext(data), facilityGranted: ['止血药'] },
  };
  expect(saveMvuReplay(src, rows[0], rows[1].mvu)).toBe(true);
  const target = createNarrativeState();
  target.turnCountRef.current = turn;
  return { rows, src, target, input };
}
afterEach(() => {
  clearMvuReplay();
  useMisc.setState(first, true);
});

it.each([true, false])('重新加载后原行动、掉落和世界书只读恢复，独立更新 %s', separate => {
  const { target, rows, src, input } = create(false, separate);
  rows[0].inputImages = ['lunhui-img:v1:01234567890123456789012345678901'];
  expect(resumeMvuReplay(target, rows, point)).toBe(true);
  expect(target.replayAnchor.current?.mvuBefore).toEqual(src.replayAnchor.current?.mvuBefore);
  expect(target.lastRawNarrativeRef.current).toBe(src.lastRawNarrativeRef.current);
  expect(target.lastUserInputRef.current).toBe(input);
  expect(target.savedDrops.current).toEqual(src.savedDrops.current);
  expect(target.replayAnchor.current?.mvu?.update).toBe(separate ? code : undefined);
  expect(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))).not.toContain('data:image/png');
});

it.each([undefined, false, true])('历史快照缺少场景开关时沿用旧规则，存在时保留原值 %s', sceneRules => {
  const { rows, target } = create();
  const replay = JSON.parse(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))!);
  const options = replay.before.context.options;
  if (sceneRules === undefined) delete options.sceneRules;
  else options.sceneRules = sceneRules;
  options.compactProtocol = false;
  options.npcDetail = 0;
  const stored = compressWithMark(JSON.stringify(replay));
  gameStorage.setItem(MVU_REPLAY_KEY, stored);
  expect(resumeMvuReplay(target, rows, point)).toBe(true);
  expect(target.replayAnchor.current?.mvuBefore?.context?.options).toEqual({ ...options, sceneRules: sceneRules ?? false });
  expect(gameStorage.getItem(MVU_REPLAY_KEY)).toBe(stored);
  expect(captureContext(replay.before.data).options.sceneRules).toBe(true);
});

it('冒险团指令只归属当前回退点，存档中损坏的指令不能恢复', () => {
  const { rows, src, target } = create();
  const reply = '<state>team.exp += 5</state>';
  src.replayAnchor.current!.mvu!.teamReply = reply;
  expect(saveMvuReplay(src, rows[0], rows[1].mvu)).toBe(true);
  expect(resumeMvuReplay(target, rows, { ...point, id: 'slot-b' })).toBe(false);
  expect(target.replayAnchor.current).toBeNull();
  expect(resumeMvuReplay(target, rows, point)).toBe(true);
  const anchor = target.replayAnchor.current;
  expect(anchor?.mvu?.teamReply).toBe(reply);
  const snapshot = JSON.parse(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))!);
  snapshot.teamReply = '<state>team.exp += 8';
  gameStorage.setItem(MVU_REPLAY_KEY, compressWithMark(JSON.stringify(snapshot)));
  expect(resumeMvuReplay(target, rows, point)).toBe(false);
  expect(target.replayAnchor.current).toBe(anchor);
});

it('首轮重算保留当前棋盘，但再次生成正文仍可取回开局前的棋盘', () => {
  const key = 'drpg-cosmos';
  const old = '{"state":{"entities":[{"name":"旧势力"}]}}';
  const now = '{"state":{"entities":[{"name":"新势力"}]}}';
  try {
    gameStorage.setItem(key, old);
    const { rows, src, input } = create(true);
    const raw = gameStorage.getItem(MVU_REPLAY_KEY)!;
    const opening = src.replayAnchor.current!.opening!;
    gameStorage.setItem(key, now);
    const replay = readRecalculation(JSON.stringify({
      turn: 1, input, narrative: rows[1].content, mvu: { reroll: { content: rows[1].content, code } },
      originalOpening: { input: '外部值' },
    }), 0);
    expect(replay.originalOpening).toBeUndefined();
    rerollPolicy(raw, replay, 1);
    const state = createNarrativeState();
    useMisc.setState({ turnCount: 0 });
    replayNarrative({
      state, turns: { beginTurn() {} }, saves: { resumeReplay() {} }, msgId: { current: 0 },
      preset: undefined, applyRegex: text => text, prepareTurnState() {}, append() {}, publish: () => '',
    }, replay, () => {});
    expect(state.opening.current?.slot.data.stores).toEqual(opening.slot.data.stores);
    expect(decompressMaybe(state.opening.current?.slot.data.stores[key])).toContain('旧势力');
    expect(gameStorage.getItem(key)).toBe(now);
  } finally {
    gameStorage.removeItem(key);
  }
});

it('没有上下文快照的旧回放不增补当前设置', () => {
  const { rows, target } = create();
  const replay = JSON.parse(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))!);
  delete replay.before.context;
  gameStorage.setItem(MVU_REPLAY_KEY, compressWithMark(JSON.stringify(replay)));
  expect(resumeMvuReplay(target, rows, point)).toBe(true);
  expect(target.replayAnchor.current?.mvuBefore).not.toHaveProperty('context');
});

it('同回合另一分支、换楼、编辑行动或正文、旧存档均不借用新档快照', () => {
  const { rows, target } = create();
  for (const edit of [
    (r: ChatMessage[]) => { r[0].raw = '丢掉'; },
    (r: ChatMessage[]) => { r[0].content = '丢掉'; },
    (r: ChatMessage[]) => { r[0].inputImages = []; },
    (r: ChatMessage[]) => { r[1].id++; },
    (r: ChatMessage[]) => { r[1].content += '编辑'; },
    (r: ChatMessage[]) => { r[1].mvu!.code += '编辑'; },
    (r: ChatMessage[]) => { r[1].mvu!.replayId = 'branch-b'; },
    (r: ChatMessage[]) => { delete r[1].mvu!.replayId; },
  ]) {
    const copy = structuredClone(rows);
    edit(copy);
    expect(resumeMvuReplay(target, copy, point)).toBe(false);
  }
  for (const other of [null, undefined, { ...point, id: 'slot-b' }, { ...point, before: 105 }])
    expect(resumeMvuReplay(target, rows, other)).toBe(false);
  target.turnCountRef.current++;
  expect(resumeMvuReplay(target, rows, point)).toBe(false);
  expect(target.replayAnchor.current).toBeNull();
  expect(target.lastUserInputRef.current).toBe('');
  expect(target.lastRawNarrativeRef.current).toBe('');
});

it('压缩记录丢失、截断或被覆盖时不改变现有进度', () => {
  const { target, rows } = create();
  target.lastRawNarrativeRef.current = '原文';
  create();
  expect(resumeMvuReplay(target, rows, point)).toBe(false);
  for (const bad of ['LZ损坏', '{}', compressWithMark('{"version":1}')]) {
    gameStorage.setItem(MVU_REPLAY_KEY, bad);
    expect(resumeMvuReplay(target, rows, point)).toBe(false);
  }
  clearMvuReplay();
  expect(resumeMvuReplay(target, rows, point)).toBe(false);
  expect(target.lastRawNarrativeRef.current).toBe('原文');
});

it('旧版首轮快照忽略已停用的进度，保留原始回放且不接受其他未知字段', () => {
  const { target, rows } = create(true);
  const replay = JSON.parse(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))!);
  replay.opening.stores['drpg-arc'] = JSON.stringify({ state: { active: true }, version: 0 });
  const legacy = compressWithMark(JSON.stringify(replay));
  gameStorage.setItem(MVU_REPLAY_KEY, legacy);
  expect(resumeMvuReplay(target, rows)).toBe(true);
  expect(target.replayAnchor.current?.opening?.slot.data.stores).not.toHaveProperty('drpg-arc');
  expect(gameStorage.getItem(MVU_REPLAY_KEY)).toBe(legacy);
  replay.opening.stores['drpg-unknown'] = '{}';
  gameStorage.setItem(MVU_REPLAY_KEY, compressWithMark(JSON.stringify(replay)));
  expect(resumeMvuReplay(target, rows)).toBe(false);
});

it('首轮不递归，不能用被篡改的开局快照覆盖当前进度', () => {
  create();
  const { target, rows } = create(true);
  const v = JSON.parse(decompressMaybe(gameStorage.getItem(MVU_REPLAY_KEY))!);
  expect(v.opening.stores).not.toHaveProperty(MVU_REPLAY_KEY);
  expect(resumeMvuReplay(target, rows)).toBe(true);
  v.opening.stores['drpg-settings'] = '{}';
  gameStorage.setItem(MVU_REPLAY_KEY, compressWithMark(JSON.stringify(v)));
  const other = createNarrativeState();
  other.turnCountRef.current = 1;
  expect(resumeMvuReplay(other, rows)).toBe(false);
  expect(other.replayAnchor.current).toBeNull();
});
