import type { ImgService } from '../store/imageGenStore';
import { useItems } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import type { captureBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import { buildEquipPrompt, buildPortraitPrompt, generateImage, shrinkDataUrl } from './imageGen';
import { portraitDnaLocks } from './imageDnaProfile';
import { genEquipTags, genPortraitTags, isTagService } from './imageTags';
import type { StoryImage } from './narrativeHtml';
import { finishShot, planShots, type StoryShot, type StorySpec } from './storyImagePlan';
import { outfitRefImages, OUTFIT_REF_HINT } from './outfit';

type Current = ReturnType<typeof captureBackground>;

export type PortraitJob = {
  kind: 'npc' | 'player';
  id: string;
  name: string;
  fields: Parameters<typeof buildPortraitPrompt>[0];
  descForTags: string;
  imageTags?: string;
  avatar?: string;
  forceRetag?: boolean;
  appSig?: string;
  npcLook?: string;
};

// 同一世界内允许跨自然回合补图。期间若删了角色、换了头像或改了标签，旧结果不得覆盖新选择。
export async function generatePortrait(job: PortraitJob, service: ImgService, negative: string, current: Current) {
  let tags = job.imageTags;
  const readDna = () => job.kind === 'player'
    ? usePlayer.getState().profile.imageDna : useNpc.getState().npcs[job.id]?.imageDna;
  const dna = readDna();
  const locks = portraitDnaLocks(job.id);
  const active = () => {
    if (!current() || readDna() !== dna) return false;
    if (job.kind === 'player') {
      const target = usePlayer.getState().profile;
      return target.avatar === job.avatar && target.imageTags === tags &&
        (job.appSig == null || ((target.name || '主角') === job.name && (target.appearance ?? '').trim() === job.appSig
          && target.baseAppearance === job.fields.baseAppearance && target.gender === job.fields.gender));
    }
    const npc = useNpc.getState().npcs[job.id];
    return !!npc && npc.name === job.name && !npc.isDead && !npc.frozenAt && !npc.archived &&
      npc.avatar === job.avatar && npc.imageTags === tags &&
      (job.npcLook == null || (!!npc.onScene && (npc.appearance5 ?? '') === job.npcLook &&
        npc.appearanceDetail === job.fields.appearanceDetails && npc.baseAppearance === job.fields.baseAppearance &&
        npc.gender === job.fields.gender));
  };
  if (!active()) return false;
  if (isTagService(service) && locks.imageTags === undefined && (!tags?.trim() || job.forceRetag)) {
    const translated = await genPortraitTags(job.descForTags, current.signal, service);
    if (!active()) return false;
    if (translated) {
      tags = translated;
      if (job.kind === 'player') usePlayer.getState().setProfile({ imageTags: tags });
      else useNpc.getState().upsertNpc(job.id, { imageTags: tags });
    }
  }
  const base = buildPortraitPrompt({ ...job.fields, imageTags: tags, charId: job.id });
  const refImages = await outfitRefImages(job.id, service);
  if (!active()) return false;
  const prompt = refImages.length ? `${base}\n\n${OUTFIT_REF_HINT}` : base;
  const data = await generateImage(service, { prompt, negative, refImages, label: `自动肖像 · ${job.name}`, signal: current.signal });
  if (!active()) return false;
  const avatar = await shrinkDataUrl(data);
  if (!active()) return false;
  const patch = { avatar, avatarTags: locks.imageTags ?? tags ?? '', avatarPrompt: prompt };
  if (job.kind === 'player') usePlayer.getState().setProfile({ ...patch, avatarAppearance: job.appSig ?? '' });
  else useNpc.getState().upsertNpc(job.id, patch);
  return true;
}

export type EquipImageJob = {
  id: string;
  addedAt?: number;
  npcId?: string;
  name: string;
  fields: Parameters<typeof buildEquipPrompt>[0];
  descForTags: string;
};

export async function generateEquipment(job: EquipImageJob, service: ImgService, negative: string, current: Current) {
  const active = () => {
    if (!current()) return false;
    const owner = job.npcId == null ? undefined : useNpc.getState().npcs[job.npcId];
    if (job.npcId != null && (!owner || owner.frozenAt || owner.archived || owner.isDead)) return false;
    const items = owner ? owner.items : useItems.getState().items;
    const item = items?.find(row => row.id === job.id);
    return !!item && !item.image && item.name === job.fields.name && item.category === job.fields.category &&
      (job.addedAt == null || item.addedAt === job.addedAt) && item.gradeDesc === job.fields.gradeDesc &&
      item.appearance === job.fields.appearance && item.effect === job.fields.effect;
  };
  if (!active()) return false;
  const tags = isTagService(service) ? await genEquipTags(job.descForTags, current.signal, service) : '';
  if (!active()) return false;
  const prompt = tags || buildEquipPrompt(job.fields);
  const data = await generateImage(service, { prompt, negative, label: `自动装备图 · ${job.name}`, signal: current.signal });
  if (!active()) return false;
  const image = await shrinkDataUrl(data, 768);
  if (!active()) return false;
  if (job.npcId == null) useItems.getState().updateItem(job.id, { image });
  else useNpc.getState().updateNpcItem(job.npcId, job.id, { image });
  return true;
}

type UpdateFloor = (id: number, change: (rows: ChatMessage[]) => ChatMessage[]) => void;
export type StoryTarget = {
  id: number;
  current: Current;
  updateFloor: UpdateFloor;
  accepts?: (row: ChatMessage) => boolean;
};

/** 桌面端可能要先等对话展开，React 也可能推迟执行更新。最后一次核验必须放在真正修改楼层的函数里。 */
function writeStoryImage(target: StoryTarget, change: (row: ChatMessage) => ChatMessage) {
  target.updateFloor(target.id, rows => {
    if (!target.current()) return rows;
    const index = rows.findIndex(row => row.id === target.id);
    if (index < 0) return rows;
    const row = rows[index];
    if (target.accepts && !target.accepts(row)) return rows;
    const changed = change(row);
    if (changed === row) return rows;
    const next = rows.slice();
    next[index] = changed;
    return next;
  });
}

function storyPrompt(spec: StorySpec) {
  return spec.nsfw && spec.nsfw !== 'sfw' ? `${spec.prompt}, nsfw` : spec.prompt;
}

export function dismissStoryShot(target: StoryTarget, shot: StoryShot) {
  writeStoryImage(target, row => finishShot(row, shot));
}

export async function drawStoryShot(target: StoryTarget, shot: StoryShot, service: ImgService, size?: string) {
  if (!target.current()) return false;
  const url = await generateImage(service, { prompt: storyPrompt(shot), size, label: '正文配图', signal: target.current.signal });
  if (!target.current() || !url) return false;
  const { prompt, nsfw, anchor } = shot;
  const image = { prompt, nsfw, anchor, url, ts: Date.now() };
  writeStoryImage(target, row => finishShot(row, shot, image));
  return true;
}

export async function appendStoryImages(target: StoryTarget, specs: StorySpec[], service: ImgService, size?: string) {
  if (!target.current() || !specs.length) return 0;
  // 发起首张请求前先记住全部提示词。中途关窗、停止或单张失败都无需重新提词。
  const batch = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  const shots = specs.map(({ prompt, nsfw, anchor }, i) => ({ prompt, nsfw, anchor, id: batch + '-' + i }));
  writeStoryImage(target, row => planShots(row, shots));
  let ok = 0;
  for (const shot of shots) {
    if (!target.current()) break;
    try {
      if (await drawStoryShot(target, shot, service, size)) ok++;
    } catch (error) {
      if (!target.current()) break;
      console.warn('[StoryImg] 生成失败:', error);
    }
  }
  return ok;
}

export async function replaceStoryImage(target: StoryTarget, idx: number, original: StoryImage, prompt: string,
  service: ImgService, size?: string) {
  if (!target.current()) return false;
  const spec = { ...original, prompt };
  const url = await generateImage(service, { prompt: storyPrompt(spec), size, label: '重新生成配图', signal: target.current.signal });
  if (!target.current()) return false;
  const img = { ...spec, url, ts: Date.now() };
  writeStoryImage(target, row => {
    // 保存期间桌面端可能把 data URL 换成引用。用原图时间和描述识别，避免误改已被删除或替换的图。
    const prev = row.images?.[idx];
    if (!prev || prev.ts !== original.ts || prev.prompt !== original.prompt ||
        prev.anchor !== original.anchor || prev.nsfw !== original.nsfw) return row;
    const images = row.images!.slice();
    images[idx] = img;
    return { ...row, images };
  });
  return true;
}
