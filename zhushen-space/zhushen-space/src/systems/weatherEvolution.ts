import { sanitizeWeatherCss, WEATHER_PRESETS } from './weatherFx';

// 普通杂项与 MVU 共用同一份词库、样式约定。两者的输出容器各自沿用原协议。
const keywords = WEATHER_PRESETS.map(item => item.label).join('、');
export const weatherRule = '按任务世界的正文、地点、季节和当地时段写简短天气，初到时补全，未变时沿用。'
  + '可自然写晴空、阴天、小雨、星夜等。内置关键词有' + keywords + '，也可写其他现象。异象须有剧情或设定依据。';
export const weatherCssRule = '优先显示有效代码，否则按天气关键词显示。只在任务世界按需生成纯 CSS，最多 800 字符。'
  + '只用 .wfx-ai 和它的三个 span（可用 .wfx-ai>span 或 .wfx-ai>span:nth-child(1) 至 (3)），均已铺满顶栏。'
  + '可用渐变、clip-path、opacity、transform、background-position 和 @keyframes 动画。'
  + '保持文字清晰，禁止外链、脚本、标签及其他选择器。';

// 普通附件允许 CSS 自然换行，MVU 字段只接受单行。旧存档沿用渲染端兼容检查。
export function generatedWeatherCss(raw: unknown, format: 'mvu' | 'attachment' = 'mvu'): string {
  return typeof raw === 'string' && raw.length <= 800 && (format === 'attachment' || !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(raw))
    ? sanitizeWeatherCss(raw) : '';
}
