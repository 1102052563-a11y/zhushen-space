import { expect, it, vi } from 'vitest';
import { createInputImages, MAX_INPUT_IMAGES, type InputImages } from './inputImages';

const image = (name: string) => ({ name, type: 'image/png' } as File);
function setup() {
  let view: InputImages;
  const read = vi.fn(async (file: File) => file.name);
  const queue = createInputImages(state => { view = state; }, read);
  return { read, queue, view: () => view };
}

it('多次粘贴按选择顺序读入，读取期间无法提前发出纯文字', async () => {
  const { queue, read, view } = setup();
  let release!: (src: string) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const first = queue.add([image('a'), image('b')]);
  await queue.add([image('c')]);
  expect(view().reading).toBe(true);
  expect(queue.capture()).toBeUndefined();
  expect(read).toHaveBeenCalledTimes(1);
  release('a');
  await first;
  expect(queue.capture()?.images).toEqual(['a', 'b', 'c']);
  expect(view().reading).toBe(false);
});

it('发送等待期间删除后重新添加相同图片，不被上一次的消费移除', () => {
  const { queue, view } = setup();
  queue.append(['a', 'a']);
  const first = queue.capture()!;
  queue.remove([view().items[0]]);
  queue.append(['b', 'a']);
  first.consume();
  first.consume();
  expect(first.images).toEqual(['a', 'a']);
  expect(queue.capture()?.images).toEqual(['b', 'a']);
});

it.each([true, false])('旧批次终止后迟到的结果不能改变新批次，失败=%s', async failed => {
  const { queue, read, view } = setup();
  let release!: () => void;
  read.mockImplementationOnce(() => new Promise((resolve, reject) => {
    release = () => failed ? reject(Error('旧文件损坏')) : resolve('旧图');
  }));
  queue.append(['保留']);
  const obsolete = queue.add([image('旧'), image('旧2')]);
  queue.cancel();
  await queue.add([image('新')]);
  release();
  await obsolete;
  expect(view().notice).toBe('');
  expect(queue.capture()?.images).toEqual(['保留', '新']);
  expect(read).toHaveBeenCalledTimes(2);
});

it('批量上传在读取之前限制数量，忽略非图片并提示多出的文件', async () => {
  const { queue, read, view } = setup();
  await queue.add([{ type: 'text/plain' } as File, ...Array.from({ length: 20 }, (_, n) => image(String(n)))]);
  expect(read).toHaveBeenCalledTimes(MAX_INPUT_IMAGES);
  expect(queue.capture()?.images).toEqual(['0', '1', '2', '3', '4', '5']);
  expect(view().notice).toContain('跳过');
  queue.dismiss();
  expect(view().notice).toBe('');
});

it('损坏图片不阻断后续文件，恢复发送后保留错误提示', async () => {
  const { queue, read, view } = setup();
  read.mockRejectedValueOnce(Error('损坏'));
  await queue.add([image('坏图'), image('正常')]);
  expect(queue.capture()?.images).toEqual(['正常']);
  expect(view().notice).toContain('读取失败');
});
