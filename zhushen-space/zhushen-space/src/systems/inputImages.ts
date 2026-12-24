export const MAX_INPUT_IMAGES = 6;
type Attachment = { src: string };
export type InputImages = { items: Attachment[]; reading: boolean; notice: string };

/** 先选择的文件先入队。用记录本身区分两次选中的同一张图，提交时按记录扣除。 */
export function createInputImages(show: (view: InputImages) => void, read: (file: File) => Promise<string>) {
  let items: Attachment[] = [];
  let notice = '';
  let queue: File[] = [];
  let reading = false;

  function display() { show({ items, reading, notice }); }
  function cancel() {
    queue = [];
    reading = false;
    notice = '';
    display();
  }
  function append(images: string[]) {
    items = items.concat(images.map(src => ({ src })));
    display();
  }

  async function add(files: FileList | File[]) {
    const images = Array.from(files).filter(file => file.type.startsWith('image/'));
    if (!images.length) return;
    const batch = queue;
    if (!reading) notice = '';
    // 队首在读完后才移除，连续多次粘贴也不会挤掉先选的图片。
    const space = Math.max(0, MAX_INPUT_IMAGES - items.length - batch.length);
    if (images.length > space) notice = '每次最多添加 6 张图片，多出的图片已跳过。';
    batch.push(...images.slice(0, space));
    if (reading || !batch.length) { display(); return; }
    reading = true;
    display();
    while (batch.length) {
      try {
        const src = await read(batch[0]);
        if (batch !== queue) return;
        if (items.length < MAX_INPUT_IMAGES) items = [...items, { src }];
        else notice = '附件已满，未能加入新图片。';
      } catch {
        if (batch !== queue) return;
        notice = '有图片读取失败，请检查附件后重新添加。';
      }
      batch.shift();
      reading = batch.length > 0;
      display();
    }
  }

  function remove(selected: Attachment[]) {
    items = items.filter(item => !selected.includes(item));
    display();
  }

  return {
    add, append, remove, cancel,
    dismiss() { notice = ''; display(); },
    capture() {
      if (reading) return;
      const selected = items;
      return { images: selected.map(item => item.src), consume: () => { if (selected.length) remove(selected); } };
    },
  };
}

export type ImageQueue = ReturnType<typeof createInputImages>;
