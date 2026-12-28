import { describe, expect, it } from 'vitest';
import { WEATHER_PRESETS, parseWeather, extractWeatherFxCss, sanitizeWeatherCss } from './weatherFx';
import { WEATHER_STYLES } from './weatherStyles';
import { generatedWeatherCss } from './weatherEvolution';

describe('顶栏天气', () => {
  it.each(WEATHER_PRESETS)('$label 的示例、简称和可生成代码指向同一画面', ({kind, label, example}) => {
    expect(parseWeather(label).kind).toBe(kind);
    expect(parseWeather(example).kind).toBe(kind);
    const css = WEATHER_STYLES[kind];
    const packet = '<upstore>\ntimeLocation.weather = "' + example + '"\n</upstore>\n<weatherfx>\n' + css + '\n</weatherfx>';
    expect(css.length).toBeLessThanOrEqual(800);
    expect(css).not.toMatch(/[\r\n]/);
    expect(generatedWeatherCss(extractWeatherFxCss(packet))).toBe(css);
    expect(css).toMatch(/@keyframes /);
  });

  it.each([
    ['星夜', 'meteor'], ['阴冷微雨', 'shower'], ['小雨转晴', 'halo'], ['大雾转雷阵雨', 'tempest'],
    ['万里无云', 'halo'], ['雨过天晴', 'halo'], ['晴朗无云', 'halo'], ['阴天无雨', 'cloud'], ['无风无雨', 'none'],
    ['暴风雪', 'frost'], ['黄沙漫天，风沙大作', 'sand'], ['黑雾弥漫', 'mist'], ['血色暴雨', 'blood'],
    ['霰雪', 'frost'], ['星夜有雨', 'shower'], ['室内·多云', 'cloud'], ['白昼·电力中断', 'none'],
    ['浓烈腐臭·火花闪烁', 'none'], ['末日第28日', 'none'], ['', 'none'],
  ])('天气自由文本 %s', (text, kind) => {
    expect(parseWeather(text).kind).toBe(kind);
  });

  it.each(['@import "x";.wfx-ai{color:red}', '<script>oops</script>', '.wfx-ai{color:red',
    '.wfx-ai{background:url(https://example.org)}', '.wfx-ai{background:image-set("x" 2x)}',
    '.wfx-ai{background:u\\72l(x)}', '.wfx-ai{background:u/**/rl(x)}', '.wfx-ai{behavior:expression(test)}',
    '.wfx-ai{background:red}garbage', 'a'.repeat(4001),
  ])('拒绝不可用的天气代码 %#', css => {
    expect(sanitizeWeatherCss(css)).toBe('');
  });
});
