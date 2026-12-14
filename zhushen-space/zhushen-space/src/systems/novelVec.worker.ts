import { createNovelWorkerHandler, type NovelWorkerRequest } from './novelVecSearch';

const handle = createNovelWorkerHandler();
self.onmessage = ({ data }: MessageEvent<NovelWorkerRequest>) => {
  const reply = handle(data);
  if (reply) self.postMessage(reply);
};
