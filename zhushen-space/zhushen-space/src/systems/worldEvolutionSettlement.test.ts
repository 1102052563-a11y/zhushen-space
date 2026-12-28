import { createWorldEvolution } from './worldEvolution';
import { prepareStoryTurn } from './storyMemory/actions';
import { emptyStory } from './storyMemory/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCalendar } from '../store/calendarStore';
import { useCanonRoute } from '../store/canonRouteStore';
import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useTurnChanges } from '../store/turnChangesStore';
import * as settings from '../store/settingsStore';
import * as api from './apiChat';
import { useLedger } from './ledger/ledgerStore';
import { runStateTransaction } from './stateTransaction';
import { StateTransactionError } from './stateTransactionCore';
import { settleWorldEvolution } from './worldEvolutionSettlement';

const snapshots = [settings.useSettings, useCalendar, useCanonRoute, useMisc, usePlayer, useLedger, useTurnChanges].map(store => {
  const snapshot = store.getState();
  return () => store.setState(snapshot as never, true);
});
const worldReply = [
  '<upstore>', 'timeLocation.weather = "雪"', 'almanac([{"name":"冰灯节","month":1,"day":2}])',
  'addSmallSummary("路标")', 'addLargeSummary("雪原")', 'set({"0":"T_1","1":"不得创建"})',
  'canonDivergence(50)', '</upstore>',
].join('\n');
function context() {
  return {
    guard: { turn: 7, current: () => true },
    worldName: '雪原', playerTier: '二阶', round: 5,
  };
}

beforeEach(() => {
  useMisc.setState({ worldName: '雪原', turnCount: 7, worldRevision: 4, weather: '晴', worldTier: '' });
  useCanonRoute.setState({ enabled: true });
});
afterEach(() => { vi.restoreAllMocks(); snapshots.forEach(reset => reset()); });

describe('杂项演化的同步结算', () => {
  it('同一份杂项回复独立结算世界与小结，摘要中的演化指令没有副作用', async () => {
    const profile = settings.useSettings.getState();
    const config = { ...profile.api, apiKey:'mock', baseUrl:'mock' };
    vi.spyOn(settings,'resolveApiChain').mockReturnValue([config]);
    settings.useSettings.setState({ nmUseSharedApi:true, apiRoutes:{}, storyConfig:{ ...profile.storyConfig, smallEvery:1 } });
    useMisc.setState({storyMemory:emptyStory(),settings:{...useMisc.getState().settings,enabled:true}});
    const body = JSON.stringify({title:'风雪',text:'路牌上写着 timeLocation.weather = "雨"。'});
    const chat = vi.spyOn(api,'apiChatFallback').mockResolvedValue({
      api:config, content:'<upstore>\ntimeLocation.weather = "雪"\n</upstore>\n<storySummary>'+body+'</storySummary>',
    });
    const current = () => true;
    const job = prepareStoryTurn(7,9,'出发','风雪将至')!;
    const world = createWorldEvolution({currentTurn:()=>7,rows:()=>[],updateFloor:vi.fn(),setMiscPhaseLog:vi.fn(),
      evolutionTurn:()=>({turn:7,current,latest:current})});
    await world.runMiscEvolutionPhase('风雪将至',9,job.shared);
    expect(chat.mock.calls[0][1][0].content).not.toContain('addSmallSummary');
    expect(chat.mock.calls[0][1][1].content).toContain('风雪将至');
    expect(useMisc.getState().storyMemory.small).toHaveLength(0);
    await job.settle(current);
    expect(chat).toHaveBeenCalledOnce();
    expect(useMisc.getState().weather).toBe('雪');
    expect(useMisc.getState().storyMemory.small[0]).toMatchObject({id:'S0001',title:'风雪',rowIds:[9]});
  });

  it('更新世界时忽略任务指令，忽略旧总结指令且不重复推进', () => {
    const request = context();
    runStateTransaction('外层', () => {
      settleWorldEvolution(request, worldReply);
    });
    const M = useMisc.getState();
    expect(M).toMatchObject({ worldRevision: 5, weather: '雪', tasks: [], worldTier: '二阶', storyMemory: {small:[],large:[]} });
    expect(useCalendar.getState().items[0]?.name).toBe('冰灯节');
    expect(useLedger.getState().eventsOfTurn(7)[0]).toMatchObject({ source: 'misc-phase' });
    expect(settleWorldEvolution(request, worldReply)).toBeUndefined();
    expect(useMisc.getState().worldRevision).toBe(5);
  });

  it('下游记账失败回滚天气、历法、原著进度和世界版本，不触发 React 消息更新', () => {
    const request = context();
    const misc = useMisc.getState(), calendar = useCalendar.getState(), canon = useCanonRoute.getState();
    useLedger.setState({ append: () => { throw new Error('写入失败'); } });
    expect(() => settleWorldEvolution(request, worldReply)).toThrow(StateTransactionError);
    expect(useMisc.getState()).toBe(misc);
    expect(useCalendar.getState()).toBe(calendar);
    expect(useCanonRoute.getState()).toBe(canon);
  });

  it('原著成就异常中止事务，先前写入的世界字段也要还原', () => {
    const misc = useMisc.getState(), canon = useCanonRoute.getState();
    usePlayer.setState({ addAchievement: () => { throw new Error('成就异常'); } });
    const reply = 'timeLocation.weather = "阴"\ncanonSuxiao("dead")';
    expect(() => settleWorldEvolution(context(), reply)).toThrow(/成就异常/);
    expect(useMisc.getState()).toBe(misc);
    expect(useCanonRoute.getState()).toBe(canon);
  });

  it('换轮、世界变化和过期的世界版本均无副作用', () => {
    const request = context();
    const snapshot = useMisc.getState();
    settleWorldEvolution({ ...request, guard: { turn: 6, current: () => false } }, worldReply);
    settleWorldEvolution({ ...request, worldName: '旧世界' }, worldReply);
    settleWorldEvolution({ ...request, round: 4 }, worldReply);
    expect(useMisc.getState()).toBe(snapshot);
  });
});
