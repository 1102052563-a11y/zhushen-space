import { expect, it, afterEach } from 'vitest';
import { usePlayer } from '../store/playerStore';
import type { MiscTask } from '../store/miscStore';
import { missionGuide, newMissionPenalty } from './paradiseMission';

const saved = usePlayer.getState();
afterEach(() => usePlayer.setState(saved,true));
const task: MiscTask = { id:'T_1', name:'护航', desc:'回收信标', kind:'主线', status:'进行中',
  penalty:'', reward:'', startTime:'', endTime:'', addedAt:1 };

it.each([['轮回','独行','抹杀'],['天启','勘探','采矿'],['死亡','斩首','战斗'],['圣域','教团','能力'],
  ['圣光','净化','下降1点'],['守望','屏障','下降2点'],['曙光','渗透','报酬']])('%s的主线契约只随所属乐园变化', (home,goal,penalty) => {
  usePlayer.getState().setProfile({homeParadise:home+'乐园',identity:'契约者'});
  expect(missionGuide()).toContain(goal);
  const fresh = {...task};
  newMissionPenalty(fresh,'夜港');
  expect(fresh.penalty).toContain(penalty);
  const existing = {...task, penalty:'豁免一次'};
  newMissionPenalty(existing,'夜港');
  expect(existing.penalty).toBe('豁免一次');
});
it('旧档、职工者、自定义乐园及非必选环不补入强制主线的惩罚', () => {
  usePlayer.getState().setProfile({homeParadise:'轮回乐园',identity:'职工者'});
  const fresh = {...task};
  newMissionPenalty(fresh,'夜港');
  expect(fresh.penalty).toBe('');
  usePlayer.getState().setProfile({identity:'契约者'});
  for (const extra of [{kind:'支线' as const},{prof:true},{locked:true},{rings:[{idx:1,status:'active' as const,goal:'追击',optional:true}]}]) {
    const other = {...task,...extra};
    newMissionPenalty(other,'夜港');
    expect(other.penalty).toBe('');
  }
  for (const homeParadise of ['','自定义乐园']) {
    usePlayer.getState().setProfile({homeParadise});
    newMissionPenalty(fresh,'夜港');
    expect(fresh.penalty).toBe('');
  }
});
