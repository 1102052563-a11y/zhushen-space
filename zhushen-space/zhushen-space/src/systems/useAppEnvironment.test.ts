import { usePlayer } from '../store/playerStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useChatRoom } from '../store/chatRoomStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { playSfx, setAmbient, setAudioSettings } from './audio';
import { chatClient } from './chatClient';
import { isPlaytimeActive } from './playtime';
import { startPresenceHeartbeat, stopPresenceHeartbeat } from './presence';
import { bindAppServices, bindPlaytime, bindPresentation } from './useAppEnvironment';

vi.mock('./audio', () => ({ playSfx: vi.fn(), setAmbient: vi.fn(), setAudioSettings: vi.fn() }));
vi.mock('./presence', () => ({ startPresenceHeartbeat: vi.fn(), stopPresenceHeartbeat: vi.fn() }));
vi.mock('./chatClient', () => ({ chatClient: { ensureConnected: vi.fn(), leave: vi.fn() } }));
vi.mock('./chatIdentity', () => ({
  discordLoggedIn: () => true, chatReady: () => true, chatName: () => '风铃', chatToken: () => 'local',
}));

const player = usePlayer.getState();
const defaults = useSettings.getState();
const world = useMisc.getState();
const attrs = new Map<string, string>();
const styles = new Map<string, string>();
const links: HTMLLinkElement[] = [];
const cleanups: Array<() => void> = [];
beforeEach(() => {
  vi.stubGlobal('window', new EventTarget());
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    visibilityState: 'visible',
    documentElement: { setAttribute: attrs.set.bind(attrs), removeAttribute: attrs.delete.bind(attrs),
      style: { setProperty: styles.set.bind(styles), removeProperty: styles.delete.bind(styles) } },
    createElement: () => ({}), head: { appendChild: (link: HTMLLinkElement) => links.push(link) },
    getElementById: (id: string) => links.find(link => link.id === id),
  }));
  useSettings.setState({ audio: { ...defaults.audio, enabled: true, ambient: true } });
  useMisc.setState({ worldName: '雪谷', weather: '小雨' });
});

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  attrs.clear();
  styles.clear();
  links.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  useSettings.setState(defaults, true);
  usePlayer.setState(player, true);
  useMisc.setState(world, true);
  useChatRoom.getState().reset();
  localStorage.clear();
});

it('挂载时应用现有设置，切换配色、护眼与字体后不重复注入样式', () => {
  cleanups.push(bindPresentation());
  expect(attrs.get('data-ui-theme')).toBe(defaults.uiTheme);
  const color = styles.get('--c-void');
  const kai = { ...defaults.reading, fontFamily: 'kai' as const };
  useSettings.setState({ uiTheme: 'solarized-light', appearance: 'warm', uiVignette: true, uiUnify: false, reading: kai });
  expect(attrs.get('data-ui-light')).toBe('1');
  expect(attrs.get('data-appearance')).toBe('warm');
  expect(attrs.get('data-vignette')).toBe('1');
  expect(attrs.get('data-ui-unify')).toBe('0');
  expect(styles.get('--c-void')).not.toBe(color);
  useSettings.setState({ reading: defaults.reading, uiTheme: 'default' });
  useSettings.setState({ reading: kai });
  expect(attrs.get('data-ui-light')).toBe('0');
  expect(links.map(link => link.id)).toEqual(['lxgw-wenkai-css']);
  expect(setAmbient).toHaveBeenCalledTimes(1);
});

it('同一天气下重开环境音、主开关均恢复当前天气，调音量不重播，回归乐园后停止', async () => {
  cleanups.push(bindPresentation());
  const audio = useSettings.getState().audio;
  expect(setAmbient).toHaveBeenCalledExactlyOnceWith('shower');
  for (const field of ['ambient', 'enabled'] as const) {
    useSettings.setState({ audio: { ...audio, [field]: false } });
    await Promise.resolve();
    vi.mocked(setAmbient).mockClear();
    useSettings.setState({ audio });
    await Promise.resolve();
    expect(setAmbient).toHaveBeenCalledExactlyOnceWith('shower');
  }
  useSettings.setState({ audio: { ...audio, ambientVolume: 0.2 } });
  await Promise.resolve();
  expect(setAmbient).toHaveBeenCalledTimes(1);
  useMisc.setState({ weather: '大雪' });
  expect(setAmbient).toHaveBeenLastCalledWith('frost');
  useMisc.setState({ weather: '流星雨' });
  expect(setAmbient).toHaveBeenLastCalledWith('meteor');
  useMisc.setState({ weather: '雷雨' });
  expect(setAmbient).toHaveBeenLastCalledWith('tempest');
  useMisc.setState({ worldName: '轮回乐园' });
  expect(setAmbient).toHaveBeenLastCalledWith('none');
});

it('首次挂载和已读不响铃，卸载后取消订阅及尚未同步的音频更新', async () => {
  useChatRoom.setState({ unread: 3 });
  const dispose = bindPresentation();
  useChatRoom.setState({ unread: 0 });
  expect(playSfx).not.toHaveBeenCalled();
  useChatRoom.setState({ unread: 1 });
  expect(playSfx).toHaveBeenCalledExactlyOnceWith('msg');
  useSettings.setState({ audio: { ...defaults.audio, musicVolume: 0.1 } });
  dispose();
  useChatRoom.setState({ unread: 2 });
  useMisc.setState({ weather: '大雪' });
  useSettings.setState({ uiTheme: 'nord' });
  await Promise.resolve();
  expect(attrs.get('data-ui-theme')).toBe(defaults.uiTheme);
  expect(setAudioSettings).toHaveBeenCalledTimes(2);
  expect(setAudioSettings).toHaveBeenLastCalledWith({ enabled: false });
  expect(setAmbient).toHaveBeenCalledOnce();
  expect(playSfx).toHaveBeenCalledOnce();
});

it('重复挂载只启动一组在线服务，离开游戏时仅停止时长累计', async () => {
  bindAppServices()();
  const cleanup = bindAppServices();
  await Promise.resolve();
  expect(chatClient.ensureConnected).toHaveBeenCalledExactlyOnceWith('风铃', 'local');
  expect(startPresenceHeartbeat).toHaveBeenCalledOnce();
  expect(bindPlaytime(false)).toBeUndefined();
  expect(isPlaytimeActive()).toBe(false);
  const stopPlaying = bindPlaytime(true)!;
  cleanups.push(stopPlaying);
  expect(isPlaytimeActive()).toBe(true);
  stopPlaying();
  expect(isPlaytimeActive()).toBe(false);
  expect(stopPresenceHeartbeat).not.toHaveBeenCalled();
  cleanup();
  expect(stopPresenceHeartbeat).toHaveBeenCalledOnce();
  expect(chatClient.leave).toHaveBeenCalledOnce();
});

it('加载角色后跟随所属乐园，固定主题不随换档变化，卸载后解除订阅', () => {
  useSettings.setState({ uiTheme: 'paradise' });
  const stop = bindPresentation();
  cleanups.push(stop);
  usePlayer.getState().setProfile({ homeParadise: '守望乐园' });
  expect(attrs.get('data-paradise')).toBe('watch');
  useSettings.setState({ uiTheme: 'paradise-death' });
  usePlayer.getState().setProfile({ homeParadise: '天启乐园' });
  expect(attrs.get('data-paradise')).toBe('death');
  useSettings.setState({ uiTheme: 'paradise' });
  expect(attrs.get('data-paradise')).toBe('apocalypse');
  usePlayer.getState().setProfile({ homeParadise: '' });
  expect(attrs.has('data-paradise')).toBe(false);
  expect(styles.has('--realm-art')).toBe(false);
  stop();
  usePlayer.getState().setProfile({ homeParadise: '圣光乐园' });
  expect(attrs.has('data-paradise')).toBe(false);
});
