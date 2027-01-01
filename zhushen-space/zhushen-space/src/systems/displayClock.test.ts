import { expect, it } from 'vitest';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { compactClock, realmClock, withoutWorldPrefix } from './displayClock';
import { readingScene } from './readingScene';
import { realmProfile } from './realmIdentity';
import { runStateTransaction } from './stateTransaction';
import { stripTime } from './storyStrip';
import { returnFromWorld } from './worldEntry';

const oldClock = '轮回乐园适应期 第六日 08:05';
const day = '适应期 第六日 08:05';

it('第 70 回合带老轮回历从任务世界回圣光，正文两处不重复显示旧园名，时钟原文不变', () => {
  usePlayer.getState().setProfile({ homeParadise: '圣光乐园', location: '雾谷北门' });
  useMisc.setState({ worldName: '雾谷', turnCount: 70, worldTime: '雾谷历十月初一 07:00', paradiseTime: oldClock });
  runStateTransaction('回归', () => returnFromWorld(70, 1));
  const { worldName, worldTime } = useMisc.getState();
  const { location } = usePlayer.getState().profile;
  expect(stripTime(worldName, worldTime, '')).toBe(day + ' · 圣光乐园');
  expect(readingScene(worldName, location, worldTime)).toEqual({ title: '净光静修室', context: day });
  expect(compactClock(realmClock(worldTime))).toBe('08:05');
  expect(useMisc.getState()).toMatchObject({ worldTime: oldClock, paradiseTime: oldClock, turnCount: 70 });
});

it.each(['轮回', '天启', '圣光', '死亡', '圣域', '守望', '曙光'])('保留%s旧时钟的历法、日期与时分', name => {
  const time = name + '乐园·第六日 8：05';
  expect(realmClock('轮回历·' + time)).toBe('轮回历·第六日 8：05');
  expect(realmClock(name + '乐园第六日 8：05')).toBe('第六日 8：05');
  expect(stripTime('天启乐园', time, '')).toBe('第六日 8：05 · 天启乐园');
  expect(withoutWorldPrefix('雾谷', time)).toBe(time);
});

it('自定义枢纽与访问地仍按现址展示，无关历名、地名不改', () => {
  const scene = realmProfile('浮岛站', '轮回乐园', '轮回乐园·专属房间');
  expect(stripTime(scene.worldName, realmClock(oldClock, scene.name), '')).toBe(day + ' · 浮岛站');
  expect(realmClock('浮岛站·第六日 08:05', '浮岛站')).toBe('第六日 08:05');
  expect(stripTime('轮回乐园', '圣光乐园·第六日 08:05', '')).toBe('第六日 08:05 · 轮回乐园');
  expect(realmClock('轮回乐园遗迹 08:05')).toBe('轮回乐园遗迹 08:05');
  expect(realmClock('白塔历 122 年')).toBe('白塔历 122 年');
});
