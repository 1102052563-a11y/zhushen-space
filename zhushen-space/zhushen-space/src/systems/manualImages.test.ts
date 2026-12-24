import { afterEach, describe, expect, it, vi } from 'vitest';
import { cancelBackground, pauseBackground } from './backgroundTasks';
import * as image from './imageGen';
import { manualImageTask, uploadManualImage } from './manualImages';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cancelBackground();
});

describe('面板手动生成和上传图片', () => {
  it('停止后立即释放按钮，旧翻译、错误和收尾回调不会污染新生成', async () => {
    const busy = vi.fn();
    const errors = vi.fn();
    const store = vi.fn();
    const old = manualImageTask(busy, errors, () => true, async current => {
      await Promise.resolve();
      if (current()) store('旧翻译');
      throw new Error('迟到的失败');
    });
    cancelBackground();
    expect(busy.mock.calls).toEqual([[true], [false]]);
    const fresh = manualImageTask(busy, errors, () => true, async current => {
      if (current()) store('新图');
    });
    await Promise.all([old, fresh]);
    expect(busy.mock.calls).toEqual([[true], [false], [true], [false]]);
    expect(errors.mock.calls).toEqual([[''], ['']]);
    expect(store.mock.calls).toEqual([['新图']]);
  });

  it('暂停期间、目标已删除时均不启动；更换图片后不覆盖玩家操作', async () => {
    const work = vi.fn();
    const busy = vi.fn();
    const errors = vi.fn();
    const resume = pauseBackground();
    await manualImageTask(busy, errors, () => true, work);
    resume();
    await manualImageTask(busy, errors, () => false, work);
    let sameImage = true;
    const task = manualImageTask(busy, errors, () => sameImage, async current => {
      await Promise.resolve();
      if (current()) work();
    });
    sameImage = false;
    await task;
    expect(work).not.toHaveBeenCalled();
    expect(busy.mock.calls).toEqual([[true], [false]]);
  });

  it('取消未读完的上传，且已读取但尚未缩放完的图片不会回填', async () => {
    const abort = vi.fn();
    const save = vi.fn();
    const error = vi.fn();
    const file = { size: 42 } as File;
    let complete!: () => Promise<void>;
    vi.stubGlobal('FileReader', class {
      result = '图片';
      onload!: () => Promise<void>;
      onloadend!: () => void;
      readAsDataURL() {
        complete = () => {
          const done = this.onload();
          this.onloadend();
          return done;
        };
      }
      abort() { abort(); this.onloadend(); }
    });
    const shrink = vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('缩图');
    uploadManualImage(file, () => true, save, error);
    cancelBackground();
    expect(abort).toHaveBeenCalledTimes(1);
    expect(shrink).not.toHaveBeenCalled();
    uploadManualImage(file, () => true, save, error, 768);
    const resizing = complete();
    cancelBackground();
    await resizing;
    expect(save).not.toHaveBeenCalled();
    expect(shrink).toHaveBeenCalledWith('图片', 768);
    uploadManualImage(file, () => true, save, error);
    await complete();
    expect(save.mock.calls).toEqual([['缩图']]);
    expect(error).not.toHaveBeenCalled();
    expect(abort).toHaveBeenCalledTimes(1);
  });
});
