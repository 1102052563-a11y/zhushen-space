import { usePlayer } from '../store/playerStore';
import { useEffect } from 'react';
import { useChatRoom } from '../store/chatRoomStore';
import { useMisc } from '../store/miscStore';
import { useSettings } from '../store/settingsStore';
import { playSfx, setAmbient, setAudioSettings } from './audio';
import { chatClient } from './chatClient';
import { chatName, chatReady, chatToken, discordLoggedIn } from './chatIdentity';
import { startPlaytimeHeartbeat, stopPlaytimeHeartbeat } from './playtime';
import { startPresenceHeartbeat, stopPresenceHeartbeat } from './presence';
import { LXGW_WENKAI_CSS } from './readingFonts';
import { applyUiTheme } from './uiThemes';
import { parseWeather } from './weatherFx';
import { isHomeWorld } from './worldScope';

type Settings = ReturnType<typeof useSettings.getState>;

function updateDisplay(next: Settings, previous?: Settings) {
  const root = document.documentElement;
  if (next.appearance !== previous?.appearance) root.setAttribute('data-appearance', next.appearance || 'classic');
  if (next.uiVignette !== previous?.uiVignette) root.setAttribute('data-vignette', next.uiVignette ? '1' : '0');
  if (next.uiUnify !== previous?.uiUnify) root.setAttribute('data-ui-unify', next.uiUnify ? '1' : '0');
  if (next.uiTheme !== previous?.uiTheme) applyUiTheme(next.uiTheme, usePlayer.getState().profile.homeParadise);

  // 字形按需下载。字体切走后保留同一份样式表，重新选用时不重复加载。
  if (next.reading.fontFamily === 'kai' && previous?.reading.fontFamily !== 'kai' && !document.getElementById('lxgw-wenkai-css')) {
    const link = document.createElement('link');
    link.id = 'lxgw-wenkai-css';
    link.rel = 'stylesheet';
    link.href = LXGW_WENKAI_CSS;
    document.head.appendChild(link);
  }
}

function syncAmbient() {
  const { worldName, weather } = useMisc.getState();
  const kind = weather && !isHomeWorld(worldName) ? parseWeather(weather).kind : 'none';
  setAmbient(kind === 'cloud' && /[风風飓]/.test(weather) ? 'wind' : kind);
}

// 只改根元素和声音引擎。设置变动不需要重绘游戏界面，也不需要反复挂载 BGM 播放器。
export function bindPresentation() {
  const initial = useSettings.getState();
  updateDisplay(initial);
  let audio = initial.audio;
  setAudioSettings(audio);
  syncAmbient();

  let closed = false, queued = false;
  const releaseSettings = useSettings.subscribe((next, previous) => {
    updateDisplay(next, previous);
    if (next.audio === previous.audio || queued) return;
    queued = true;
    // 播放器点歌先写偏好、再选曲。等同一次操作完成才同步引擎，避免主题首曲抢播。
    queueMicrotask(() => {
      queued = false;
      if (closed) return;
      const latest = useSettings.getState().audio;
      setAudioSettings(latest);
      if (latest.enabled !== audio.enabled || latest.ambient !== audio.ambient) syncAmbient();
      audio = latest;
    });
  });
  const releaseParadise = usePlayer.subscribe((next, previous) => {
    if (next.profile.homeParadise !== previous.profile.homeParadise && useSettings.getState().uiTheme === 'paradise')
      applyUiTheme('paradise', next.profile.homeParadise);
  });
  const releaseWeather = useMisc.subscribe((next, previous) => {
    if (next.weather !== previous.weather || next.worldName !== previous.worldName) syncAmbient();
  });
  const releaseUnread = useChatRoom.subscribe((next, previous) => {
    if (next.unread > previous.unread) playSfx('msg');
  });

  return () => {
    closed = true;
    releaseSettings();
    releaseParadise();
    releaseWeather();
    releaseUnread();
    // 只停止当前引擎，不覆盖用户设置；封面与游戏之间的切换不会卸载 App。
    setAudioSettings({ enabled: false });
  };
}

// 聊天连接和在线人数覆盖封面与游戏。游玩时长只在进入游戏后单独累计。
export function bindAppServices() {
  let closed = false, running = false;
  // 跳过开发模式下挂载后立即清理的那一次，防止重复上报、重连。
  queueMicrotask(() => {
    if (closed) return;
    running = true;
    startPresenceHeartbeat();
    if (discordLoggedIn() && chatReady()) chatClient.ensureConnected(chatName() || '道友', chatToken());
  });
  return () => {
    closed = true;
    if (running) {
      stopPresenceHeartbeat();
      chatClient.leave();
    }
  };
}

export function bindPlaytime(started: boolean) {
  if (!started) return;
  startPlaytimeHeartbeat();
  return stopPlaytimeHeartbeat;
}

export function useAppEnvironment(started: boolean) {
  useEffect(bindPresentation, []);
  useEffect(bindAppServices, []);
  useEffect(() => bindPlaytime(started), [started]);
}
