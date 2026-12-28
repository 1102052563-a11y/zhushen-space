import { useLayoutEffect, useMemo, useRef } from 'react';
import { parseWeather, sanitizeWeatherCss } from '../systems/weatherFx';
import { WEATHER_STYLES } from '../systems/weatherStyles';
import './WeatherFx.css';

// 先在未挂载的样式表中解析。即使来自旧存档或联机，也不能影响宿主或访问外部资源。
const target = /^\.wfx-ai(?:(?:\s+|\s*>\s*)span(?::(?:nth-child\(\s*[123]\s*\)|first-child|last-child))?)?$/;
const property = /^(?:background(?:-[a-z-]+)?|opacity|translate|scale|rotate|transform(?:-origin)?|animation(?:-[a-z-]+)?|color|filter|mix-blend-mode|box-shadow|border(?:-[a-z-]+)?|clip-path|(?:-webkit-)?mask(?:-[a-z-]+)?|inset|top|left|right|bottom|width|height)$/;
function canPaint(css: string) {
  if (!css) return false;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    let painted = false;
    for (const rule of Array.from(sheet.cssRules)) {
      if (rule instanceof CSSKeyframesRule) {
        for (const step of Array.from(rule.cssRules)) {
          if (!(step instanceof CSSKeyframeRule) || Array.from(step.style).some(p => !property.test(p))) return false;
        }
      } else if (rule instanceof CSSStyleRule) {
        if (rule.cssRules?.length || !rule.selectorText.split(',').every(s => target.test(s.trim()))) return false;
        for (const p of Array.from(rule.style)) {
          if (!property.test(p)) return false;
          if (/^background-(?:color|image)$|^box-shadow$|^border-\w+-style$/.test(p)
            && !/^(?:none|transparent|rgba\(0, 0, 0, 0\))$/.test(rule.style.getPropertyValue(p))) painted = true;
        }
      } else return false;
    }
    return painted;
  } catch {
    return false;
  }
}

/** 只接收与当前天气相符的缓存。代码无法绘制时，按天气原文选择内置样式。 */
export function resolveWeatherEffect(weather?: string, aiCss?: string) {
  const parsed = parseWeather(weather);
  const css = sanitizeWeatherCss(aiCss);
  if (canPaint(css)) return { ...parsed, source: 'code' as const, css };
  if (parsed.kind === 'none') return { ...parsed, source: 'none' as const, css: '' };
  return { ...parsed, source: 'keyword' as const, css: WEATHER_STYLES[parsed.kind] };
}

const frame = ':host{display:block;position:absolute;inset:0;contain:strict;pointer-events:none;overflow:hidden;isolation:isolate}' +
  '.wfx-ai,.wfx-ai>span{position:absolute;inset:0;display:block}.wfx-ai{overflow:hidden}';
const still = '@media(prefers-reduced-motion:reduce){.wfx-ai,.wfx-ai>span:nth-child(n){animation:none!important}}';

export default function WeatherFx({ weather, active, aiCss }: {
  weather?: string; active: boolean; aiCss?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const effect = useMemo(() => active ? resolveWeatherEffect(weather, aiCss) : null, [weather, aiCss, active]);
  const css = effect?.css;
  const rate = effect?.source !== 'keyword' ? 1
    : effect.intensity === 'light' ? .72 : effect.intensity === 'heavy' ? 1.32 : 1;
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || !css) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = frame + css + still;
    const sky = document.createElement('div');
    sky.className = 'wfx-ai';
    sky.append(document.createElement('span'), document.createElement('span'), document.createElement('span'));
    root.replaceChildren(style, sky);
    if (rate !== 1) for (const animation of sky.getAnimations?.({ subtree: true }) ?? []) animation.playbackRate = rate;
    return () => root.replaceChildren();
  }, [css, rate]);

  if (!effect?.css) return null;
  return <div ref={host} className="wfx-bg" aria-hidden="true" data-source={effect.source}
    data-weather={effect.source === 'keyword' ? effect.kind : undefined} />;
}
