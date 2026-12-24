import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { captureBackground, cancelBackground, pauseBackground } from './backgroundTasks';
import type { ChatMessage } from './chatMessage';
import * as image from './imageGen';
import { appendStoryImages, generateEquipment, generatePortrait, replaceStoryImage, type PortraitJob } from './imagePhases';
import * as tags from './imageTags';
import * as outfit from './outfit';

const portrait: PortraitJob = { kind: 'npc', id: 'C2', name: '守卫', fields: {}, descForTags: '灰发' };
const item: InventoryItem = {
  id: 'I1', name: '长剑', category: '武器', gradeDesc: '白', effect: '锋利',
  equipped: true, quantity: 1, tags: [], addedAt: 1,
};
const equipment = { id: item.id, name: item.name, fields: item, descForTags: item.name };
const scene = { anchor: '雨中', nsfw: 'sfw', prompt: 'rain' };
const original = { ...scene, ts: 42, url: 'data:image/png;base64,AA' };
const npc = () => useNpc.getState().npcs.C2;
const initialPlayer = usePlayer.getState();
const initialNpc = useNpc.getState();
const initialItems = useItems.getState();

beforeEach(() => {
  usePlayer.getState().setProfile({ avatar: undefined, imageTags: undefined });
  useItems.setState({ items: [item] });
  useNpc.getState().upsertNpc('C2', { name: portrait.name, items: [item], onScene: true });
  vi.spyOn(tags, 'genPortraitTags').mockResolvedValue('gray hair');
  vi.spyOn(tags, 'genEquipTags').mockResolvedValue('sword');
  vi.spyOn(outfit, 'outfitRefImages').mockResolvedValue([]);
  vi.spyOn(image, 'generateImage').mockResolvedValue('原图');
  vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('缩略图');
});
afterEach(() => {
  vi.restoreAllMocks();
  cancelBackground();
  usePlayer.setState(initialPlayer, true);
  useNpc.setState(initialNpc, true);
  useItems.setState(initialItems, true);
});

describe('肖像和装备的后台生命周期', () => {
  it('自然语言模型和已锁定标签不额外请求标签翻译', async () => {
    expect(await generatePortrait(portrait, 'openai', '', captureBackground())).toBe(true);
    useNpc.getState().upsertNpc('C2', { imageDna: { forms: { 默认: { imageTags: 'teal hair' } } } });
    expect(await generatePortrait({ ...portrait, avatar: '缩略图' }, 'nai', '', captureBackground())).toBe(true);
    expect(tags.genPortraitTags).not.toHaveBeenCalled();
    expect(npc().avatarTags).toBe('teal hair');
  });

  it('肖像生成途中修改了角色形态，旧造型不会覆盖新档案', async () => {
    vi.mocked(image.generateImage).mockImplementationOnce(async () => {
      useNpc.getState().upsertNpc('C2', { imageDna: { active: '兽形' } });
      return '旧造型';
    });
    expect(await generatePortrait(portrait, 'openai', '', captureBackground())).toBe(false);
    expect(npc().avatar).toBeUndefined();
  });

  it('翻译尚未回来就停止，恢复后旧任务也不会写回标签、触发出图', async () => {
    const current = captureBackground();
    const player = generatePortrait({ ...portrait, kind: 'player', id: 'B1' }, 'nai', '', current);
    const other = generatePortrait(portrait, 'nai', '', current);
    const equip = generateEquipment(equipment, 'nai', '', current);
    cancelBackground();
    expect(captureBackground()()).toBe(true);
    expect(await Promise.all([player, other, equip])).toEqual([false, false, false]);
    expect(usePlayer.getState().profile.imageTags).toBeUndefined();
    expect(npc().imageTags).toBeUndefined();
    expect(image.generateImage).not.toHaveBeenCalled();
  });

  it('衣柜参考图读取期间切世界，不再发出肖像请求', async () => {
    vi.mocked(outfit.outfitRefImages).mockImplementationOnce(async () => {
      cancelBackground();
      return ['旧参考图'];
    });
    expect(await generatePortrait(portrait, 'chatimg', '', captureBackground())).toBe(false);
    expect(image.generateImage).not.toHaveBeenCalled();
    expect(npc().avatar).toBeUndefined();
  });

  it('图片解码间回退，旧头像和装备图不能写到同编号角色和物品上', async () => {
    vi.mocked(image.shrinkDataUrl).mockImplementation(async () => {
      cancelBackground();
      return '旧缩略图';
    });
    expect(await generatePortrait(portrait, 'openai', '', captureBackground())).toBe(false);
    expect(await generateEquipment(equipment, 'openai', '', captureBackground())).toBe(false);
    expect(await generateEquipment({ ...equipment, npcId: 'C2' }, 'openai', '', captureBackground())).toBe(false);
    expect(npc().avatar).toBeUndefined();
    expect(npc().items[0].image).toBeUndefined();
    expect(useItems.getState().items[0].image).toBeUndefined();
  });

  it('同世界跨回合仍补图，保留新属性、已手动上传的图和已删除的 NPC', async () => {
    const current = captureBackground();
    const pending = generatePortrait(portrait, 'nai', '', current);
    useNpc.getState().upsertNpc('C2', { favor: 8 });
    expect(await pending).toBe(true);
    expect(npc()).toMatchObject({ favor: 8, avatarTags: 'gray hair', avatar: '缩略图' });
    expect(await generateEquipment({ ...equipment, npcId: 'C2' }, 'openai', '', current)).toBe(true);
    expect(npc().items[0].image).toBe('缩略图');
    const updating = generateEquipment(equipment, 'openai', '', current);
    useItems.getState().updateItem(item.id, { image: '上传' });
    expect(await updating).toBe(false);
    expect(useItems.getState().items[0].image).toBe('上传');
    const deleted = generatePortrait({ ...portrait, avatar: '缩略图', imageTags: 'gray hair' }, 'nai', '', current);
    useNpc.setState({ npcs: {} });
    expect(await deleted).toBe(false);
    expect(npc()).toBeUndefined();
  });
});

function floor() {
  const changes: ((rows: ChatMessage[]) => ChatMessage[])[] = [];
  const target = {
    id: 7, current: captureBackground(),
    updateFloor: (id: number, change: typeof changes[number]) => {
      expect(id).toBe(7);
      changes.push(change);
    },
  };
  const rows: ChatMessage[] = [{ id: 7, role: 'assistant', content: '雨中', images: [original] }];
  return { target, rows, changes };
}

describe('正文配图追加与单张重绘', () => {
  it('服务忽略取消时，丢弃旧响应且停止后续请求', async () => {
    const { target, rows, changes } = floor();
    const batch = appendStoryImages(target, [scene, scene], 'openai');
    const single = replaceStoryImage(target, 0, original, 'sun', 'openai');
    cancelBackground();
    expect(await batch).toBe(0);
    expect(await single).toBe(false);
    expect(changes).toHaveLength(1); // 仅已排队的计划，没有生成结果
    expect(changes[0](rows)).toBe(rows);
    expect(image.generateImage).toHaveBeenCalledTimes(2);
  });

  it('已排入翻页回调的图在读档后无法修改同号楼层，暂停期间也不启动请求', async () => {
    const { target, rows, changes } = floor();
    await appendStoryImages(target, [scene], 'openai');
    await replaceStoryImage(target, 0, original, 'sun', 'openai');
    const resume = pauseBackground();
    const paused = floor();
    resume();
    expect(await appendStoryImages(paused.target, [scene], 'openai')).toBe(0);
    expect(image.generateImage).toHaveBeenCalledTimes(2);
    expect(changes).toHaveLength(3);
    for (const apply of changes) expect(apply(rows)).toBe(rows);
  });

  it('流式补图保留最新正文，手动重绘保留同楼新图且兼容桌面图片引用', async () => {
    const { target, rows, changes } = floor();
    expect(await appendStoryImages(target, [scene], 'openai')).toBe(1);
    expect(await replaceStoryImage(target, 0, original, 'sun', 'openai')).toBe(true);
    rows[0] = { ...rows[0], content: '雨中听风', images: [{ ...original, url: 'lunhui-img:v1:example' }] };
    const next = changes.reduce((result, change) => change(result), rows);
    expect(next[0].content).toBe('雨中听风');
    expect(next[0].images).toMatchObject([{ prompt: 'sun', url: '原图' }, { ...scene, url: '原图' }]);
    expect(changes[1](next)).toBe(next);
    expect(changes[2](next)).toBe(next);
    const removed = [{ ...rows[0], images: [] }];
    expect(changes[1](removed)).toBe(removed);
    expect(changes[2](removed)).toBe(removed);
  });
});
