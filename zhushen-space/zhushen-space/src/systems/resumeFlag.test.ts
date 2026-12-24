import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  clearResumeFlag, getResumeFlag, prepareChunkReload, resumingGame, setGameActive, setResumeFlag,
  PENDING_STARTED_KEY, PENDING_REGEN_KEY, PENDING_REVAR_KEY, stageReplay, clearReplay, claimStartupIntent, PENDING_ROLLBACK_KEY,
} from './resumeFlag';

const KEY = 'drpg-pending-started';

describe('resumeFlag · 续玩标志跨 reload 存活（手机/PWA 修复）', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it('同毫秒写入相同行动，先发起的回调也不能激活后一次操作', () => {
    vi.useFakeTimers();
    const first = stageReplay(PENDING_REGEN_KEY, '原地等候');
    const next = stageReplay(PENDING_REGEN_KEY, '原地等候');
    expect(first).toThrow('恢复记录已变化');
    expect(resumingGame()).toBe(false);
    next();
    expect(resumingGame()).toBe(true);
  });

  it('会话存储后备同样受到有效期约束', () => {
    vi.useFakeTimers();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw Error('存储已满'); });
    setResumeFlag(KEY);
    expect(getResumeFlag(KEY)).toBe('1');
    vi.advanceTimersByTime(60_000);
    expect(getResumeFlag(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it.each([{ ready: null }, { ready: 2 }, { t: Date.now() + 1000000 }, { t: '0' }, { v: 1 }])(
    '损坏或未来的记录不能激活重放 %j', change => {
      localStorage.setItem(KEY, JSON.stringify({ __rf: 1, t: Date.now(), v: '1', ...change }));
      expect(resumingGame()).toBe(false);
      expect(localStorage.getItem(KEY)).toBeNull();
    });

  it('失效的页面不领取，已撤销的行动仅取回一次', async () => {
    setResumeFlag(PENDING_ROLLBACK_KEY, '原始输入');
    expect(resumingGame()).toBe(true);
    expect(await claimStartupIntent(() => false)).toBeUndefined();
    const first = await claimStartupIntent(() => true);
    expect(first?.returned).toBe('原始输入');
    expect((await claimStartupIntent(() => true))?.returned).toBeNull();
    expect(first?.confirm?.()).toBe(true);
    expect(first?.confirm?.()).toBe(false);
    expect(resumingGame()).toBe(false);
  });

  it('读库过程中切换到其他进度，旧页不可再激活或清理新页的重放', async () => {
    stageReplay(PENDING_REGEN_KEY, '走向甲')();
    const first = await claimStartupIntent(() => true);
    stageReplay(PENDING_REGEN_KEY, '走向乙')();
    const second = await claimStartupIntent(() => true);
    expect(first?.confirm?.()).toBe(false);
    expect(second?.confirm?.()).toBe(true);
  });

  it('等待网页锁时发生卸载，保留动作供其他页面恢复', async () => {
    let active = true;
    vi.stubGlobal('navigator', { locks: { request: (_: string, take: () => unknown) => {
      active = false;
      return take();
    } } });
    setResumeFlag(PENDING_REGEN_KEY, '待发');
    expect(await claimStartupIntent(() => active)).toBeUndefined();
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBe('待发');
  });

  it('拒绝加锁只允许取回草稿，不触发自动发送', async () => {
    vi.stubGlobal('navigator', { locks: { request: async () => { throw Error('权限不足'); } } });
    setResumeFlag(PENDING_REGEN_KEY, '原行动');
    expect(await claimStartupIntent(() => true)).toMatchObject({ blocked: true, regen: '原行动' });
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setGameActive(false); });

  it('中断读档不会自动重放，只有成功读档才激活载荷', () => {
    setResumeFlag(PENDING_REGEN_KEY, '旧输入');
    const activate = stageReplay(PENDING_REVAR_KEY, '原正文');
    expect(resumingGame()).toBe(false);
    activate();
    expect(getResumeFlag(PENDING_REVAR_KEY)).toBe('原正文');
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBeNull();
    clearReplay();
    expect(resumingGame()).toBe(false);
  });

  it('过期的读档回调不会复活已取消或被替换的操作', () => {
    const stale = stageReplay(PENDING_REGEN_KEY, '旧输入');
    const latest = stageReplay(PENDING_REGEN_KEY, '新输入');
    expect(stale).toThrow();
    latest();
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBe('新输入');
  });

  it('set→get 往返拿回原值', () => {
    setResumeFlag(KEY);
    expect(getResumeFlag(KEY)).toBe('1');
  });

  it('缺失键返回 null', () => {
    expect(getResumeFlag('drpg-not-set')).toBeNull();
  });

  it('核心保证：标志写进 localStorage（跨 reload 存活），不是只写 sessionStorage（手机会丢）', () => {
    setResumeFlag(KEY);
    // 直接查底层存储：localStorage 有、sessionStorage 无 → 模拟 location.reload() 后仍读得到
    expect(localStorage.getItem(KEY)).not.toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('clear 之后读不到（localStorage 与 sessionStorage 两处都清）', () => {
    setResumeFlag(KEY);
    sessionStorage.setItem(KEY, '1');   // 制造两处残留
    clearResumeFlag(KEY);
    expect(getResumeFlag(KEY)).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('携带任意字符串载荷（如 revar 的 JSON）原样往返', () => {
    const payload = JSON.stringify({ input: '向前走', narrative: '<state>\nhp += 5\n</state> 正文…' });
    setResumeFlag('drpg-pending-revar', payload);
    const got = getResumeFlag('drpg-pending-revar');
    expect(got).toBe(payload);
    expect(JSON.parse(got!).input).toBe('向前走');
  });

  it('TTL：超过有效期（>60s）视为无 → 防陈旧标志导致下次打开 App 误自动续玩', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000));
    setResumeFlag(KEY);
    expect(getResumeFlag(KEY)).toBe('1');           // 刚写：有效
    vi.setSystemTime(new Date(1_000_000 + 61_000)); // 61s 后
    expect(getResumeFlag(KEY)).toBeNull();          // 过期：无效
    expect(localStorage.getItem(KEY)).toBeNull();   // 且顺手清掉（含体积较大的 revar 载荷）
  });

  it('兼容历史遗留在 sessionStorage 的裸值（旧版本写的标志）', () => {
    sessionStorage.setItem(KEY, '1');   // localStorage 为空，仅 sessionStorage 有旧值
    expect(getResumeFlag(KEY)).toBe('1');
  });

  it.each([
    [PENDING_STARTED_KEY, '1'],
    [PENDING_REGEN_KEY, '继续向前'],
    [PENDING_REVAR_KEY, JSON.stringify({ input: '查看', narrative: '已完成的正文' })],
  ])('启动和运行时重复检查 %s 均不消费标志或重置有效期', (key, value) => {
    vi.useFakeTimers();
    expect(resumingGame()).toBe(false);
    setResumeFlag(key, value);
    const saved = localStorage.getItem(key);
    vi.advanceTimersByTime(300);
    expect(resumingGame()).toBe(true);
    expect(resumingGame()).toBe(true);
    expect(localStorage.getItem(key)).toBe(saved);
    expect(getResumeFlag(key)).toBe(value);
    clearResumeFlag(key);
    expect(resumingGame()).toBe(false);
  });

  it('封面检查跳过过期标志，同时保留有效的旧版会话载荷', () => {
    vi.useFakeTimers();
    setResumeFlag(PENDING_STARTED_KEY);
    vi.advanceTimersByTime(60_000);
    expect(resumingGame()).toBe(false);
    sessionStorage.setItem(PENDING_REGEN_KEY, '恢复旧行动');
    expect(resumingGame()).toBe(true);
    expect(sessionStorage.getItem(PENDING_REGEN_KEY)).toBe('恢复旧行动');
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBe('恢复旧行动');
  });

  it('初始封面和退出游戏后的模块刷新都不会新建续玩标志', () => {
    prepareChunkReload();
    expect(resumingGame()).toBe(false);
    setGameActive(true);
    setGameActive(false);
    prepareChunkReload();
    expect(localStorage.getItem(PENDING_STARTED_KEY)).toBeNull();
    expect(sessionStorage.getItem(PENDING_STARTED_KEY)).toBeNull();
  });

  it('首次启动时刷新保留已有读档、重发和重算载荷，且不会延长有效期', () => {
    vi.useFakeTimers();
    const keys = [PENDING_STARTED_KEY, PENDING_REGEN_KEY, PENDING_REVAR_KEY];
    for (const key of keys) setResumeFlag(key, '待处理-' + key);
    const previous = keys.map(key => localStorage.getItem(key));
    vi.advanceTimersByTime(100);
    prepareChunkReload();
    expect(keys.map(key => localStorage.getItem(key))).toEqual(previous);
    expect(resumingGame()).toBe(true);
    vi.advanceTimersByTime(59_900);
    expect(resumingGame()).toBe(false);
  });

  it('游戏中的模块刷新创建续玩标志，不消费重发或重算内容', () => {
    setGameActive(true);
    expect(resumingGame()).toBe(false);
    setResumeFlag(PENDING_REGEN_KEY, '走向北方');
    setResumeFlag(PENDING_REVAR_KEY, '保留的正文');
    prepareChunkReload();
    expect(getResumeFlag(PENDING_STARTED_KEY)).toBe('1');
    expect(getResumeFlag(PENDING_REGEN_KEY)).toBe('走向北方');
    expect(getResumeFlag(PENDING_REVAR_KEY)).toBe('保留的正文');
  });
});
