import bioArt from '../assets/land-art/bio.webp';
import techArt from '../assets/land-art/tech.webp';
import magicArt from '../assets/land-art/magic.webp';
import infernoArt from '../assets/land-art/inferno.webp';
import occultArt from '../assets/land-art/occult.webp';
import revelArt from '../assets/land-art/revel.webp';
import xianArt from '../assets/land-art/xian.webp';
import westArt from '../assets/land-art/west.webp';
import oceanArt from '../assets/land-art/ocean.webp';
import wasteArt from '../assets/land-art/waste.webp';
import empireArt from '../assets/land-art/empire.webp';
import faithArt from '../assets/land-art/faith.webp';
import defaultArt from '../assets/paradise/watch.webp';

// 画名只在选图时显示，不能作为领地名称、形态或模型提示。
export const landArt = [
  { key: 'bio', src: bioArt, label: '生物侧·共生母巢' },
  { key: 'tech', src: techArt, label: '科技侧·轨道天港' },
  { key: 'magic', src: magicArt, label: '魔法侧·浮空法庭' },
  { key: 'inferno', src: infernoArt, label: '地狱·熔狱王座' },
  { key: 'occult', src: occultArt, label: '神秘侧·无眠之眼' },
  { key: 'revel', src: revelArt, label: '欢愉侧·假面盛典' },
  { key: 'xian', src: xianArt, label: '东方修仙·云阙仙山' },
  { key: 'west', src: westArt, label: '西方玄幻·龙眠王城' },
  { key: 'ocean', src: oceanArt, label: '深海·沉星海庭' },
  { key: 'waste', src: wasteArt, label: '废土·余晖堡垒' },
  { key: 'empire', src: empireArt, label: '东方帝国侧·万阙朝阳' },
  { key: 'faith', src: faithArt, label: '西方宗教侧·圣辉大堂' },
] as const;

export type Backdrop = typeof landArt[number]['key'] | 'default' | 'custom';
export const originalArt = { key: 'default', label: '默认底图', src: defaultArt } as const;

/** 旧档可能只有上传图。显式恢复默认时应隐藏它，回切时仍能取用。 */
export function resolveBackdrop(key?: Backdrop, panorama?: string) {
  const preset = landArt.find(a => a.key === key);
  if (preset) return preset;
  if ((key === undefined || key === 'custom') && panorama)
    return { key: 'custom', label: '我的全景图', src: panorama } as const;
  return originalArt;
}

export function stepBackdrop(key: Backdrop, direction: 1 | -1) {
  const i = landArt.findIndex(a => a.key === key);
  if (i < 0) return landArt[direction === 1 ? 0 : landArt.length - 1].key;
  return landArt[(i + direction + landArt.length) % landArt.length].key;
}
