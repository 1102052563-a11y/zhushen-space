import { useLayoutEffect, useState } from 'react';
import { onCancelBackground } from './backgroundTasks';
import { shrinkDataUrl } from './imageGen';
import { createInputImages, type InputImages } from './inputImages';

async function prepareImage(file: File) {
  const raw = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = reader.onabort = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(file);
  });
  return shrinkDataUrl(raw, 1280, 0.85);
}

export function useInputImages() {
  const [view, show] = useState<InputImages>({ items: [], reading: false, notice: '' });
  const [queue] = useState(() => createInputImages(show, prepareImage));
  useLayoutEffect(() => {
    const off = onCancelBackground(queue.cancel);
    return () => { off(); queue.cancel(); };
  }, [queue]);
  return { view, queue };
}
