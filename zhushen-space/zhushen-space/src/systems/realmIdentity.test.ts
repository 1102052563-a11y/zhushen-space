import { beforeEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RealmTerms } from '../components/RealmTerms';
import { useMisc, type MiscTask } from '../store/miscStore';
import { DEFAULT_PLAYER_PROFILE, usePlayer } from '../store/playerStore';
import { createDraft, resolveCreation } from './characterCreation';
import { prepareCreation } from './creationSession';
import { buildNarrativePreset } from './narrativePreset';
import { newMissionPenalty } from './paradiseMission';
import { isRealmOpening, realmBrief, realmIdentity, realmProfile } from './realmIdentity';
import { runStateTransaction } from './stateTransaction';
import { returnFromWorld } from './worldEntry';
import { isHomeWorld } from './worldScope';
import { worldSelectionMessages } from './worldSelectionPrompt';

const rows = [
  ['轮回乐园', '专属房间', '击败目标'],
  ['天启乐园', '个人云端舱', '交付矿石样本'],
  ['圣光乐园', '净光静修室', '救出三人'],
  ['死亡乐园', '冥灯静室', '追踪并截杀目标'],
  ['圣域乐园', '独修礼拜室', '夺回圣物'],
  ['守望乐园', '要塞休息室', '坚守防线'],
  ['曙光乐园', '隐蔽休眠舱', '潜入并取证'],
];

const hero = resolveCreation({ ...createDraft(), name: '青霞' });
const input = { userInput: '问路', worldInfo: '', seedContent: '', questKillTierRule: '' };
const firstTask = (): MiscTask => ({
  id: 'T1', name: '验收', kind: '主线', desc: '', reward: '', penalty: '', status: '进行中',
  addedAt: 1, startTime: '', endTime: '',
});

describe('乐园身份贯穿建档、正文、选世界和结算回归', () => {
  beforeEach(() => {
    usePlayer.setState({ profile: { ...DEFAULT_PLAYER_PROFILE } });
    useMisc.setState(useMisc.getInitialState());
  });

  it.each(rows)('%s 的委托、失败条款、设施和回归点一致', (name, room, proof) => {
    const r = realmIdentity(name);
    const creation = prepareCreation({ ...hero, paradise: name });
    creation.initialize(() => {});
    expect(isRealmOpening(creation.opening)).toBe(true);
    expect(creation.opening).toContain(r.notice);
    expect(usePlayer.getState().profile.location).toBe(name + '·' + r.hall);
    expect(useMisc.getState().worldName).toBe(name);
    expect(isHomeWorld(name)).toBe(true);
    for (const mvu of [true, false]) {
      const prompt = buildNarrativePreset({ ...input, mvu }).sysPrompt;
      for (const text of [r.notice, r.hall, room, r.shop, r.forge, r.trial]) expect(prompt).toContain(text);
    }
    const ctx = { tier: '一', home: name, books: [], systemPrompt: '', leisure: false };
    expect(worldSelectionMessages(ctx, ['雾谷'], [])[1].content).toContain(r.mission);
    expect(worldSelectionMessages({ ...ctx, leisure: true }, ['雾谷'], [])[1].content).not.toContain(r.mission);
    const task = firstTask();
    newMissionPenalty(task, name);
    expect(task.penalty).toBe('');
    newMissionPenalty(task, '雾谷');
    expect(task.penalty).toBe(r.penalty);
    expect(r.affinity.test(proof)).toBe(true);
    expect(r.affinity.lastIndex).toBe(0);
    const terms = renderToStaticMarkup(createElement(RealmTerms, { home: name }));
    for (const text of [r.specialty, r.mission, r.supply[0], r.penalty, room, r.shop, r.forge, r.trial])
      expect(terms).toContain(text);
    expect(terms).not.toContain('$');
    useMisc.setState({ worldName: '雾谷', paradiseTime: '第1日 02:30', turnCount: 7 });
    usePlayer.getState().setProfile({ location: '雾谷北门', worldSource: 22 });
    const result = buildNarrativePreset({ ...input, userInput: '【结算任务】' });
    expect(result.sysPrompt).toContain('你已返回' + name);
    expect(result.sysPrompt).toContain('完成回归后地点为' + name + '·' + room);
    runStateTransaction('回归', () => returnFromWorld(7, 1));
    expect(usePlayer.getState().profile).toMatchObject({ homeParadise: name, location: name + '·' + room, worldSource: 0 });
    expect(useMisc.getState()).toMatchObject({ worldName: name, worldTime: '第1日 02:30' });
  });

  it('各园配给、委托、设施及播报对象一一对应，简称亦可还原', () => {
    const all = rows.map(([name]) => realmIdentity(name.slice(0, -2)));
    expect(all.map(r => r.name)).toEqual(rows.map(([name]) => name));
    for (const key of ['room', 'hall', 'shop', 'forge', 'trial', 'specialty', 'mission', 'notice'] as const)
      expect(new Set(all.map(r => r[key])).size).toBe(rows.length);
    expect(new Set(all.map(r => r.supply[0])).size).toBe(rows.length);
  });

  it('旧档的默认轮回房间按归属解释，访问其他乐园不转换归属或改写访问点', () => {
    expect(realmProfile('天启乐园', '轮回乐园', '轮回乐园·专属房间')).toMatchObject({
      worldName: '天启乐园', location: '天启乐园·个人云端舱', hub: true,
    });
    expect(realmProfile('天启乐园', '轮回乐园', '交易市场')).toMatchObject({
      worldName: '轮回乐园', location: '交易市场', name: '天启乐园', hub: true,
    });
    expect(realmBrief('天启乐园', '圣光乐园', '圣歌广场')).toContain('圣祈恩典殿');
    expect(realmBrief('天启乐园', '圣光乐园', '圣歌广场', true)).toContain('天启乐园·个人云端舱');
    expect(realmProfile('曙光乐园', '奇幻乐园', '入口').hub).toBe(false);
    expect(realmProfile('曙光乐园', '轮回乐园遗迹', '入口').hub).toBe(false);
  });

  it('自定义枢纽不限于乐园后缀，保留自写开场和契约', () => {
    const plan = prepareCreation({ ...hero, paradise: '浮岛站' }, '在桥头等待');
    plan.initialize(() => {});
    expect(plan.opening).toBe('在桥头等待');
    expect(isHomeWorld('浮岛站·市集')).toBe(true);
    expect(isHomeWorld('浮岛站遗迹')).toBe(false);
    const task = firstTask();
    newMissionPenalty(task, '雾谷');
    expect(task.penalty).toBe('');
    useMisc.setState({ worldName: '雾谷' });
    runStateTransaction('自定义回归', () => returnFromWorld(1, 1));
    expect(usePlayer.getState().profile.location).toBe('浮岛站·专属房间');
    expect(useMisc.getState().worldName).toBe('浮岛站');
  });
});
