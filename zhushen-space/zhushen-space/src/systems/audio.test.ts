import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setAmbient, setAudioSettings, stopAmbient } from './audio';

const sounds = vi.hoisted(() => ({
  ready: new Map<string, () => void>(), play: vi.fn(), stop: vi.fn(), fade: vi.fn(),
}));
vi.mock('howler', () => ({
  Howler: { volume: vi.fn() },
  Howl: class {
    constructor(private options: { src: string[]; onload(): void }) {
      sounds.ready.set(options.src[0], options.onload);
    }
    play() { sounds.play(this.options.src[0]); }
    stop() { sounds.stop(this.options.src[0]); }
    fade(from: number, to: number) { sounds.fade(from, to); }
    volume() {}
  },
}));

beforeEach(() => {
  vi.stubGlobal('fetch', async () => new Response('[]'));
  setAudioSettings({ enabled: true, ambient: true });
});
afterEach(() => {
  stopAmbient();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

async function loading(kind: string, sound = kind) {
  const file = '/audio/amb-' + sound + '.mp3';
  setAmbient(kind);
  await vi.waitFor(() => expect(sounds.ready.has(file)).toBe(true));
  return async () => {
    sounds.ready.get(file)!();
    await vi.dynamicImportSettled();
  };
}

it('切换天气后先收到雪声，再收到雨声，迟到的雨声不能打断新天气', async () => {
  const rain = await loading('shower', 'rain');
  const snow = await loading('frost', 'snow');
  await snow();
  await rain();
  setAmbient('frost');
  expect(sounds.play).toHaveBeenCalledExactlyOnceWith('/audio/amb-snow.mp3');
  expect(sounds.stop).not.toHaveBeenCalled();
  setAmbient('none');
  expect(sounds.stop).toHaveBeenCalledExactlyOnceWith('/audio/amb-snow.mp3');
});

it('已经离开任务世界时，未完成的天气加载不能恢复播放', async () => {
  const wind = await loading('sand', 'wind');
  setAmbient('none');
  await wind();
  expect(sounds.play).not.toHaveBeenCalled();
});

it('加载中关掉音效又重新开启，原请求失效；缓存可按新音量复用', async () => {
  const fog = await loading('mist', 'fog');
  setAudioSettings({ enabled: false });
  setAudioSettings({ enabled: true, ambientVolume: 0.25 });
  await fog();
  expect(sounds.play).not.toHaveBeenCalled();
  setAmbient('mist');
  await vi.dynamicImportSettled();
  expect(sounds.play).toHaveBeenCalledExactlyOnceWith('/audio/amb-fog.mp3');
  expect(sounds.fade).toHaveBeenCalledExactlyOnceWith(0, 0.25);
});
