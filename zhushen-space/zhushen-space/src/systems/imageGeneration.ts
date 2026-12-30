import { useState, useEffect } from 'react';
import { useImageGen, effectiveEquipService, requireImageService } from '../store/imageGenStore';
import { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { portraitJobs, equipmentJobs } from './imageJobs';
import { dismissStoryShot, drawStoryShot, generateEquipment, generatePortrait, replaceStoryImage, type StoryTarget } from './imagePhases';
import { pendingShots, sameShot, type StoryImageAction } from './storyImagePlan';
import { createImageProgress, type ImageStatus } from './imageProgress';
import { generateStoryImages } from './storyImagePrompts';
import type { StoryImage } from './narrativeHtml';

type Current = ReturnType<typeof captureBackground>;
type ImageContext = {
  rows(): ChatMessage[];
  updateFloor: StoryTarget['updateFloor'];
};
interface PromptEdit { msgId: number; idx: number; prompt: string; original: StoryImage }
interface ImageUI extends ImageStatus {
  manual(id: number | null): void;
  editing(edit: PromptEdit | null): void;
  submitting(busy: boolean): void;
}

function imageCount() {
  const count = Number(useImageGen.getState().storyImageCount);
  return Number.isFinite(count) ? Math.max(1, Math.min(9, Math.floor(count) || 4)) : 4;
}

function sameImage(a: StoryImage | undefined, b: StoryImage) {
  return !!a && a.ts === b.ts && a.prompt === b.prompt && a.anchor === b.anchor && a.nsfw === b.nsfw;
}

async function generateBatch<T>(jobs: T[], current: Current, progress: (text: string) => void, generate: (job: T) => Promise<boolean>) {
  let ok = 0;
  for (const [i, job] of jobs.entries()) {
    if (!current()) break;
    progress(`生成中（${i}/${jobs.length}）`);
    try { if (await generate(job)) ok++; }
    catch (error) { if (current()) console.warn('[Image] 单张生成失败', error); }
  }
  return { ok, total: jobs.length };
}

export function createImageGeneration(ctx: ImageContext, ui: ImageUI) {
  const tasks = createImageProgress(ui);
  let progressive: { id: number; offset: number; pending: Promise<boolean>[] } | undefined;
  let manual: object | undefined;
  let editing: PromptEdit | null = null;
  let submitting: PromptEdit | undefined;

  async function runPortraitPhase() {
    const ig = useImageGen.getState();
    const jobs = portraitJobs(ig);
    if (!jobs.length) return;
    await tasks.run('portrait', '肖像', (current, progress) => {
      requireImageService(ig.portraitService);
      return generateBatch(jobs, current, progress, job => generatePortrait(job, ig.portraitService, ig.portraitNegative, current));
    });
  }

  async function runEquipImagePhase() {
    const ig = useImageGen.getState();
    const jobs = equipmentJobs(ig);
    if (!jobs.length) return;
    const service = effectiveEquipService(ig);
    await tasks.run('equipment', '装备图', (current, progress) => {
      requireImageService(service);
      return generateBatch(jobs, current, progress, job => generateEquipment(job, service, ig.equipNegative, current));
    });
  }

  function rerunImages() {
    if (!tasks.idle()) return;
    void runPortraitPhase();
    void runEquipImagePhase();
    if (tasks.idle()) void tasks.run('empty', '肖像和装备图', async () => ({ ok: 0, total: 0, error: '暂无可补图目标，请检查自动生图开关。' }));
  }

  function storyTarget(id: number, source: Current, accepts?: StoryTarget['accepts']): StoryTarget {
    // 长档翻页后可能暂时看不到目标。此时由 updateFloor 展开对话，并在真正写入时再次校验。
    const valid = () => {
      if (!source()) return false;
      if (!accepts) return true;
      const row = ctx.rows().find(r => r.id === id);
      return !row || accepts(row);
    };
    return { id, updateFloor: ctx.updateFloor, accepts, current: Object.assign(valid, { signal: source.signal }) };
  }

  async function runStoryImagePhase(narrative: string, id: number, raw?: string) {
    if (progressive?.id === id && progressive.pending.length) {
      const running = progressive;
      await Promise.all(running.pending);
      if (progressive === running) progressive = undefined;
      return;
    }
    if (!useImageGen.getState().autoStory) return;
    const floor = ctx.rows().find(row => row.id === id && row.role === 'assistant');
    await tasks.run('story:' + id, '正文配图', current =>
      generateStoryImages(narrative, imageCount(), storyTarget(id, current, row => row.role === 'assistant'), floor, raw), undefined, id);
  }

  function maybeDispatchProgressiveImages(text: string, id: number, source: Current) {
    const ig = useImageGen.getState();
    // 本机标签可能分布在最后一段。等完整正文后统一取图，避免流式提词和标签各画一遍。
    if (!ig.autoStory || !ig.storyProgressive || ig.storyService === 'metheus' || !source()) return;
    if (progressive?.id !== id) progressive = { id, offset: 0, pending: [] };
    const batch = progressive;
    const count = imageCount();
    if (batch.pending.length >= count) return;
    const lastBreak = text.lastIndexOf('\n\n');
    if (lastBreak <= batch.offset) return;
    const fresh = text.slice(batch.offset, lastBreak);
    batch.offset = lastBreak;
    const paras = fresh.split(/\n\s*\n/).map(p => p.trim())
      .filter(p => p.length >= 60 && !/^[<【]|<state|<upstore|<状态结算|<世界|<击杀|<battle/i.test(p));
    for (const para of paras) {
      if (batch.pending.length >= count || !source()) break;
      const key = `progressive:${id}:${batch.pending.length}`;
      batch.pending.push(tasks.run(key, '逐段配图', current =>
        generateStoryImages(para, 1, storyTarget(id, current, row => row.role === 'assistant')), source, id));
    }
  }

  async function manualStoryImagesForMsg(id: number, action?: StoryImageAction) {
    if (manual || tasks.hasFloor(id)) return;
    const msg = ctx.rows().find(row => row.id === id);
    if (msg?.role !== 'assistant' || (!msg.content.trim() && !msg.raw?.includes('local_img'))) return;
    const { role, content, raw } = msg;
    const unchanged = (row: ChatMessage) => row.role === role && row.content === content && row.raw === raw;
    if (action?.kind === 'dismiss') {
      const shot = pendingShots(msg).find(p => p.id === action.id);
      if (shot) dismissStoryShot(storyTarget(id, captureBackground(), unchanged), shot);
      return;
    }
    const retry = action && pendingShots(msg).filter(shot => action.ids.includes(shot.id));
    if (retry && !retry.length) return;
    const token = manual = {};
    ui.manual(id);
    try {
      await tasks.run('story:' + id, retry ? '补画缺图' : '手动正文配图', (current, progress) => {
        if (!retry) return generateStoryImages(content, imageCount(), storyTarget(id, current, unchanged), msg);
        const ig = useImageGen.getState();
        requireImageService(ig.storyService);
        const size = ig.storySize && ig.storySize !== 'inherit' ? ig.storySize : undefined;
        return generateBatch(retry, current, progress, shot => {
          const target = storyTarget(id, current, row => unchanged(row) && pendingShots(row).some(p => sameShot(p, shot)));
          return drawStoryShot(target, shot, ig.storyService, size);
        });
      }, undefined, id);
    } finally {
      if (manual === token) { manual = undefined; ui.manual(null); }
    }
  }

  function imageAt(id: number, idx: number) {
    return ctx.rows().find(row => row.id === id && row.role === 'assistant')?.images?.[idx];
  }

  async function regenerateStoryImage(id: number, idx: number, override?: string, original = imageAt(id, idx)) {
    if (tasks.has('story:' + id)) return false;
    if (!Number.isInteger(idx) || idx < 0 || !original || !sameImage(imageAt(id, idx), original)) return false;
    const ig = useImageGen.getState();
    const size = ig.storySize && ig.storySize !== 'inherit' ? ig.storySize : undefined;
    const prompt = override?.trim() || original.prompt;
    return tasks.run(`replace:${id}:${idx}`, '配图重绘', async current => {
      const target = storyTarget(id, current, row => row.role === 'assistant' && sameImage(row.images?.[idx], original));
      const ok = await replaceStoryImage(target, idx, original, prompt, ig.storyService, size);
      return { ok: Number(ok), total: 1, error: ok ? undefined : '原图已改变或被移除。' };
    }, undefined, id);
  }

  function openStoryPromptEdit(msgId: number, idx: number, prompt: string) {
    const original = imageAt(msgId, idx);
    if (submitting || !original || prompt !== original.prompt) return;
    ui.editing(editing = { msgId, idx, prompt, original: { ...original } });
  }
  function closeStoryPromptEdit() {
    if (!submitting) ui.editing(editing = null);
  }
  async function submitStoryPromptEdit(prompt: string) {
    if (!editing || submitting) return;
    const edit = submitting = editing;
    ui.submitting(true);
    try {
      const ok = await regenerateStoryImage(edit.msgId, edit.idx, prompt, edit.original);
      if (ok && editing === edit) ui.editing(editing = null);
    } finally {
      if (submitting === edit) { submitting = undefined; ui.submitting(false); }
    }
  }
  function resetImagePhases(silent = false) {
    tasks.reset(silent);
    progressive = undefined;
    manual = undefined;
    editing = null;
    submitting = undefined;
    if (!silent) { ui.manual(null); ui.submitting(false); ui.editing(null); }
  }

  return {
    runPortraitPhase, runEquipImagePhase, rerunImages, resetImagePhases, runStoryImagePhase,
    resetProgressiveImages: () => { progressive = undefined; },
    maybeDispatchProgressiveImages, manualStoryImagesForMsg, regenerateStoryImage,
    openStoryPromptEdit, closeStoryPromptEdit, submitStoryPromptEdit,
  };
}

export function useImageGeneration(ctx: ImageContext, status: Pick<ImageStatus, 'busy' | 'failed'>) {
  const [imagePhaseLog, log] = useState('');
  const [busyStoryIds, stories] = useState<ReadonlySet<number>>(() => new Set());
  const [storyImgBusyId, manual] = useState<number | null>(null);
  const [storyPromptBusy, submitting] = useState(false);
  const [storyPromptEdit, editing] = useState<PromptEdit | null>(null);
  // ctx 仅包含读取实时引用的函数，避免每次流式更新更换历史楼层按钮的回调。
  const [actions] = useState(() => createImageGeneration(ctx, { ...status, log, manual, submitting, editing, stories }));
  useEffect(() => () => actions.resetImagePhases(true), [actions]);
  return { ...actions, imagePhaseLog, storyImgBusyId, busyStoryIds, storyPromptBusy, storyPromptEdit };
}
