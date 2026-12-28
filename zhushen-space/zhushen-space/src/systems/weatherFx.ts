/** 天气保留原文，按现象而非单字匹配。复合词优先，如「流星雨」「血雨」「沙尘暴」。 */
export const WEATHER_PRESETS = [
  { kind: 'halo', label: '日晕', example: '晴空 · 金色日晕', pattern: /日晕|日暈|晴|阳光|陽光|太阳|太陽|朝阳|夕阳|斜阳|骄阳|艳阳|烈日|日照|霞光|酷暑|日出|日落|日丽|万里无云/ },
  { kind: 'cloud', label: '流云', example: '多云 · 山风渐起', pattern: /多云|阴|陰|云|雲|风|風|飓|天色沉/ },
  { kind: 'shower', label: '斜雨', example: '阴冷 · 细雨斜落', pattern: /雨|霖|淅沥/ },
  { kind: 'tempest', label: '雷暴', example: '雷暴 · 电闪雷鸣', pattern: /雷|闪电|閃電|霹雳|霹靂|电闪|紫电|电光交/ },
  { kind: 'frost', label: '风雪', example: '凛冬 · 风雪交加', pattern: /雪|霰|冰雹|冰晶|霜冻|霜降|雾凇/ },
  { kind: 'mist', label: '雾海', example: '山谷 · 浓雾弥漫', pattern: /雾|霧|霾|霭|靄|烟尘|烟气|烟幕|烟笼|瘴气/ },
  { kind: 'sand', label: '沙暴', example: '黄沙漫天 · 沙尘暴', pattern: /沙暴|砂暴|沙尘|沙塵|风沙|風沙|扬沙|飞沙|黄沙|沙风|尘暴|沙漠风暴/ },
  { kind: 'blood', label: '血雨', example: '异象 · 猩红血雨', pattern: /血(?:色|红色?|腥|之)?(?:暴|大|小|细)?雨|(?:红|赤|猩红)雨|雨(?:水)?如血/ },
  { kind: 'meteor', label: '星陨', example: '星夜 · 流星雨', pattern: /星陨|星隕|流星|陨星|陨石雨|星雨|星落|星辰坠落/ },
  { kind: 'aurora', label: '极光', example: '极夜 · 极光涌动', pattern: /极光|極光|极夜光幕/ },
] as const;

export type WeatherKind = typeof WEATHER_PRESETS[number]['kind'] | 'none';
export type WeatherIntensity = 'light' | 'mid' | 'heavy';
export interface WeatherParse {
  kind: WeatherKind;
  intensity: WeatherIntensity;
  tone: '' | 'cold' | 'warm';
}

const priority: WeatherKind[] = ['aurora', 'meteor', 'blood', 'sand', 'tempest', 'frost', 'shower', 'mist', 'cloud', 'halo'];
const byPriority = priority.map(kind => WEATHER_PRESETS.find(p => p.kind === kind)!);
export function parseWeather(raw = ''): WeatherParse {
  const text = ((raw || '').trim().split(/(?:转为|转成|转|轉|渐变为|→)/).at(-1) ?? '')
    .replace(/雨过天晴|万里无云|风和日丽/g, '晴')
    .replace(/(?:无|無|没有|不下|未见)(?:风|風|雨|雪|雾|雲|云)|雨已?停/g, '');
  const match = byPriority.find(p => p.pattern.test(text));
  const night = /星夜|夜空|夜晴|晴夜|月光|月夜|星空|星河|繁星|夜间晴|夜晚晴/.test(text);
  const kind = night && (!match || match.kind === 'halo') ? 'meteor' : (match?.kind ?? 'none');
  const intensity = /大雨|大雪|大雾|大风|暴|狂|倾盆|鹅毛|滂沱|弥漫|交加|呼啸|漫天|强烈/.test(text)
    ? 'heavy' : /微|细|小|薄|轻|零星|和煦/.test(text) ? 'light' : 'mid';
  const tone = /烈日|炎|酷|暖|和煦/.test(text) ? 'warm' : /冷|寒|凛|冰/.test(text) ? 'cold' : '';
  return { kind, intensity, tone };
}

export function extractWeatherFxCss(text?: string): string {
  return /<weatherfx\s*>([\s\S]*?)<\/weatherfx\s*>/i.exec(text || '')?.[1].trim() ?? '';
}

/** 存档与演化共用的第一道检查。保留旧存档长度，拒绝截断、外部资源与转义。
 *  选择器和有效的绘制属性在渲染前按浏览器解析结果再次检查。 */
export function sanitizeWeatherCss(raw?: string): string {
  const css = (raw || '').trim();
  if (!css || css.length > 4000 || /[<\\'"\x00-\x08\x0b\x0c\x0e-\x1f]|\/\*|@(?!keyframes\b)|(?:url|image|image-set|cross-fade|element|paint|expression|var|attr)\s*\(|(?:javascript|behavior|-moz-binding)\s*:/i.test(css)) return '';
  let depth = 0;
  for (const ch of css) {
    if (ch === '{' && ++depth > 2) return '';
    if (ch === '}' && --depth < 0) return '';
  }
  return !depth && css.endsWith('}') ? css : '';
}
