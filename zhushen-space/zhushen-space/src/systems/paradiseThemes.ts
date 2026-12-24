import { realmPattern } from './realmPattern';
import type { CSSProperties } from 'react';
import type { UiTheme } from './uiThemes';
import reincarnation from '../assets/paradise/reincarnation.webp';
import death from '../assets/paradise/death.webp';
import sanctuary from '../assets/paradise/sanctuary.webp';
import apocalypse from '../assets/paradise/apocalypse.webp';
import light from '../assets/paradise/light.webp';
import dawn from '../assets/paradise/dawn.webp';
import watch from '../assets/paradise/watch.webp';

export type ParadiseId = 'reincarnation' | 'death' | 'sanctuary' | 'apocalypse' | 'light' | 'dawn' | 'watch' | 'custom';
export interface ParadiseTheme extends UiTheme {
  id: ParadiseId;
  art: string;
  focal: string;
  foil: string;
  inscription: string;
  motif: string;
}

const rgb = (hex: string) => (hex.match(/[\da-f]{2}/gi) ?? []).map(c => parseInt(c, 16)).join(' ');

// 纹章箔色用于画面暗部，与面板的文字强调色分开。保留状态条原有的语义色。
function realm(id: ParadiseId, label: string, motif: string, inscription: string, art: string, focal: string,
  [bg, panel, raised, edge, accent, gold, dim, ink, foil]: string[]): ParadiseTheme {
  const light = id === 'light';
  return {
    id, key: 'paradise-' + id, label, motif, desc: motif, inscription, art, focal, foil,
    ink: true, light, swatch: { bg, panel, accent, ink },
    vars: {
      void: rgb(bg), panel: rgb(panel), panel2: rgb(raised), edge: rgb(edge),
      god: rgb(accent), gold: rgb(gold), ink: rgb(ink), dim: rgb(dim), 'ink-dim': rgb(dim),
      blood: light ? '164 36 53' : '255 104 119', san: light ? '105 68 146' : '184 152 248',
    },
  };
}

export const PARADISE_THEMES: readonly ParadiseTheme[] = [
  realm('reincarnation', '轮回乐园', '血色烙印', '刃锋穿过血环。活下来，才有资格选择。', reincarnation, '69% 7%',
    ['#100D10','#1A1519','#291E22','#493237','#FF7166','#E9C18C','#BEA8A6','#F4E6DF','#FF6E59']),
  realm('death', '死亡乐园', '灰钢战线', '炮声停了。游侠的准星还在移动。', death, '71% 21%',
    ['#0B1015','#151C24','#222B35','#3E4C5A','#CCD9E6','#F2B661','#9FADBC','#E9EFF5','#DFEAFA']),
  realm('sanctuary', '圣域乐园', '暗金圣堂', '千盏烛火，千种信仰。你向谁立誓？', sanctuary, '72% 24%',
    ['#170E12','#24151B','#361F24','#583837','#ECC06C','#FFDA97','#C4A89A','#F6E8D2','#FFCA69']),
  realm('apocalypse', '天启乐园', '天蓝晶脉', '穿过云海，新的矿脉正在发光。', apocalypse, '71% 26%',
    ['#071322','#0E2034','#142F49','#27516B','#67D8FF','#EBC681','#98B6CD','#DFF4FF','#84E4FF']),
  realm('light', '圣光乐园', '金羽圣泉', '羽翼拢住余烬。下一次心跳，如期而至。', light, '71% 46%',
    ['#F0EADA','#FFFDF4','#F6EFDC','#D7C8A8','#845A1D','#805417','#726449','#382D20','#FFE1A1']),
  realm('dawn', '曙光乐园', '黑雷遗迹', '黑雷撕开天幕，废墟深处仍有回应。', dawn, '68% 20%',
    ['#100D1B','#1B1629','#2B213F','#493961','#C5A1FF','#EAAECA','#B4A5C7','#F0E7FF','#D6ADFF']),
  realm('watch', '守望乐园', '长阶钟塔', '长阶尽头，钟声越过最后一道防线。', watch, '69% 28%',
    ['#091616','#102325','#193234','#30504E','#82DCCA','#E2BD81','#9DBBB9','#E1F1EB','#91E6D7']),
];

export const CUSTOM_THEME = realm('custom', '自定义乐园', '无名星图', '写下这座乐园的名字。', '', 'center',
  ['#090F1A','#111B2C','#202C45','#354665','#9BBEFF','#F0CF98','#AAB8CF','#E4EEFF','#B4CBFF']);

export function paradiseForName(name?: string) {
  const value = name?.trim();
  return PARADISE_THEMES.find(p => p.label === value || p.label.slice(0, -2) === value) ?? CUSTOM_THEME;
}

export function selectedParadise(key: string, name?: string) {
  if (key === 'paradise') return name?.trim() ? paradiseForName(name) : undefined;
  return PARADISE_THEMES.find(p => p.key === key);
}

export function paradiseStyle(p: ParadiseTheme): CSSProperties {
  return {
    ...Object.fromEntries(Object.entries(p.vars).map(([k, value]) => ['--c-' + k, value])),
    '--realm-insignia': realmPattern(p),
    '--realm-art': p.art ? 'url("' + p.art + '")' : 'none',
    '--realm-focus': p.focal, '--realm-foil': p.foil,
  } as CSSProperties;
}
