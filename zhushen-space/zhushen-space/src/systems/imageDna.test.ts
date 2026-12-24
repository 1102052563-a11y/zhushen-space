import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useImageGen } from '../store/imageGenStore';
import { useNpc } from '../store/npcStore';
import { useOutfits } from '../store/outfitStore';
import { usePlayer } from '../store/playerStore';
import { captureBackground } from './backgroundTasks';
import { buildStoryRoster, comicDnaResolver, dnaId } from './imageDna';
import { applyPortraitDna, dnaAliases, dnaLocks, editImageDna, portraitDnaLocks } from './imageDnaProfile';
import { portraitJobs } from './imageJobs';
import { generatePortrait } from './imagePhases';
import * as image from './imageGen';
import * as tags from './imageTags';

const player = usePlayer.getState();
const npcs = useNpc.getState();
const wardrobe = useOutfits.getState();
const settings = useImageGen.getState();
const npc = () => useNpc.getState().npcs.C2;

beforeEach(() => {
  player.setProfile({ name: '旅人', gender: '男', appearance: '灰眸', imageTags: 'gray eyes' });
  npcs.upsertNpc('C2', { name: '明月', onScene: true, gender: '女', baseAppearance: '银发', imageTags: 'silver hair',
    appearance5: '挥手|旧斗篷|门口|修长|红瞳' });
  useImageGen.setState({ autoPortrait: true, refreshOnLook: true, portraitService: 'nai' });
});

afterEach(() => {
  vi.restoreAllMocks();
  usePlayer.setState(player, true);
  useNpc.setState(npcs, true);
  useOutfits.setState(wardrobe, true);
  useImageGen.setState(settings, true);
});

describe('角色 DNA 与本地场景筛选', () => {
  it('旧档直接读已有角色资料，不写回，也不把其他在场角色附加到每个段落', () => {
    const line = buildStoryRoster('明月挥手。');
    expect(line).toContain('银发');
    expect(line).toContain('silver hair');
    expect(line).toContain('女 → 1girl');
    expect(line).not.toContain('旅人');
    expect(npc().imageDna).toBeUndefined();
    expect(buildStoryRoster('我看向明月')).toContain('男 → 1boy');
    expect(buildStoryRoster('她望向远方')).toContain('明月');
    expect(buildStoryRoster('风吹过湖面')).not.toContain('银发');
    expect(buildStoryRoster('其他路口也没有行人')).not.toContain('旅人');
    expect(buildStoryRoster('明月说：“你好！”')).not.toContain('旅人');
  });

  it('相同姓名和别称不串脸，按编号精确匹配，长名字不重复注入短名字', () => {
    // 两名同名 NPC 会被游戏合并。用主角与 NPC 同名覆盖真实冲突。
    player.setProfile({ name: '明月' });
    npcs.upsertNpc('C20', { name: '晚霞', onScene: true, baseAppearance: '黑发' });
    npcs.upsertNpc('C3', { name: '明月霜', onScene: true, baseAppearance: '金发' });
    editImageDna('C2', { aliases: '小月、月月，月月' });
    editImageDna('C20', { aliases: '月月' });
    expect(dnaAliases(npc())).toEqual(['小月', '月月']);
    expect(buildStoryRoster('明月和月月')).not.toContain('[C');
    expect(buildStoryRoster('C20')).not.toContain('银发');
    expect(buildStoryRoster('明月霜和小月遇到小月。').match(/\[C2\]/g)).toHaveLength(1);
    expect(buildStoryRoster('明月霜')).toContain('金发');
    expect(comicDnaResolver()('月月')).toBeUndefined();
    expect(dnaId(comicDnaResolver()('小月（侍卫）')!)).toBe('C2');
  });

  it('只为漫画历史场景查找离场角色', () => {
    npcs.upsertNpc('C2', { onScene: false });
    expect(buildStoryRoster('明月')).not.toContain('银发');
    expect(buildStoryRoster('明月', true)).toContain('银发');
  });

  it('独立锁定两项后，动态动作和新衣柜照常更新，解锁后角色原档仍可使用', () => {
    editImageDna('C2', { appearance: '蓝发', imageTags: 'blue hair' });
    npcs.applyColumns('C2', { '16': '跳跃|红裙|林中|修长|白发', '19': 'white hair' });
    const outfit = wardrobe.addOutfit('C2', { name: '常服', imageTags: 'black coat', tags: '', desc: '黑大衣' });
    wardrobe.setActive('C2', outfit);
    const line = buildStoryRoster('明月');
    for (const key of ['跳跃', '蓝发', 'blue hair', '黑大衣', 'black coat']) expect(line).toContain(key);
    expect(line).not.toMatch(/红裙|白发|white hair|银发/);
    const portrait = image.buildPortraitPrompt({ charId: 'C2', imageTags: 'white hair', baseAppearance: '白发', gender: '女' });
    expect(portrait).toContain('blue hair');
    expect(portrait).toContain('black coat');
    expect(portrait).not.toContain('white hair');
    editImageDna('C2', { imageTags: undefined });
    expect(buildStoryRoster('明月')).toContain('white hair');
    expect(buildStoryRoster('明月')).toContain('蓝发');
    editImageDna('C2', { appearance: undefined });
    expect(npc().imageDna).toBeUndefined();
    expect(buildStoryRoster('明月')).toContain('白发');
  });

  it('形态独立保留，切换、读回、手动重置不影响人物其余字段', () => {
    editImageDna('B1', { appearance: '金发', imageTags: 'gold hair' });
    editImageDna('B1', { active: '兽形' });
    expect(buildStoryRoster('旅人')).not.toMatch(/金发|灰眸|1boy/);
    editImageDna('B1', { active: '默认' });
    editImageDna('B1', { active: '兽形', appearance: '白狼', imageTags: 'white wolf' });
    const restored = JSON.parse(JSON.stringify(usePlayer.getState().profile));
    editImageDna('B1', { active: '默认' });
    expect(portraitDnaLocks('B1').appearance).toBe('金发');
    usePlayer.setState({ profile: restored });
    expect(buildStoryRoster('旅人')).toContain('白狼');
    expect(buildStoryRoster('旅人')).not.toMatch(/1boy|gray eyes|金发/);
    expect(image.buildPortraitPrompt({ charId: 'B1', gender: '男', race: '人类', imageTags: '1boy' })).toContain('white wolf');
    expect(usePlayer.getState().profile.appearance).toBe('灰眸');
    expect(applyPortraitDna({ charId: 'C4', imageTags: 'untouched' }).imageTags).toBe('untouched');
  });

  it('删除或切档后不为旧编号凭空建档', () => {
    editImageDna('C2', { appearance: '白发' });
    useNpc.setState({ npcs: {} });
    editImageDna('C2', { appearance: '蓝发' });
    expect(npc()).toBeUndefined();
    npcs.upsertNpc('C2', { name: '新角色' });
    expect(dnaLocks(npc()).appearance).toBeUndefined();
  });

  it.each(['nai', 'openai'] as const)('锁定标签后 %s 不额外翻译、不覆盖原档、不因剧情里未采用的标签反复重绘', async service => {
    editImageDna('C2', { imageTags: 'blue hair', appearance: '蓝发' });
    const translate = vi.spyOn(tags, 'genPortraitTags').mockResolvedValue('wrong');
    vi.spyOn(image, 'generateImage').mockResolvedValue('mock');
    vi.spyOn(image, 'shrinkDataUrl').mockResolvedValue('ok');
    const job = portraitJobs().find(j => j.id === 'C2')!;
    expect(await generatePortrait(job, service, '', captureBackground())).toBe(true);
    expect(translate).not.toHaveBeenCalled();
    expect(npc().imageTags).toBe('silver hair');
    expect(npc().avatarTags).toBe('blue hair');
    npcs.upsertNpc('C2', { imageTags: 'new' });
    expect(portraitJobs().some(j => j.id === 'C2')).toBe(false);
  });

  it('修改锁定外貌后拒绝过期的肖像结果', async () => {
    vi.spyOn(image, 'generateImage').mockImplementation(async () => {
      editImageDna('C2', { appearance: '黑发' });
      return 'old';
    });
    expect(await generatePortrait(portraitJobs().find(j => j.id === 'C2')!, 'openai', '', captureBackground())).toBe(false);
    expect(npc().avatar).toBeFalsy();
  });
});
