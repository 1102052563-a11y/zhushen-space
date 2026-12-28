import { createRoot } from 'react-dom/client';
import { useLayoutEffect, useState } from 'react';
import WeatherFx, { resolveWeatherEffect } from '../../src/components/WeatherFx';
import { WEATHER_PRESETS, extractWeatherFxCss } from '../../src/systems/weatherFx';
import { WEATHER_STYLES } from '../../src/systems/weatherStyles';
import { generatedWeatherCss } from '../../src/systems/weatherEvolution';
import './preview.css';

const shapes = {
  halo: <><circle cx="12" cy="12" r="5"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2"/></>,
  cloud: <path d="M4 14a4 4 0 0 1 3-7 6 6 0 0 1 11 2 4 4 0 0 1 0 8H8m-6 3h11M5 13h8"/>,
  shower: <path d="M3 13a4 4 0 0 1 3-6 6 6 0 0 1 12 2 4 4 0 0 1 2 7M8 13l-3 6m8-6-4 8m9-8-3 6"/>,
  tempest: <path d="M13 2 4 14h7l-1 8 10-13h-8z"/>,
  frost: <path d="M12 2v20M3.34 7l17.32 10m0-10L3.34 17M9 4l3 3 3-3M9 20l3-3 3 3M4 10l3.7-.5L7 6M17 18l-.7-3.5L20 14M4 14l3.7.5L7 18M17 6l-.7 3.5L20 10"/>,
  mist: <path d="M4 6h6m3 0h6M2 10h15m3 0h2M5 14h14M2 18h6m3 0h10"/>,
  sand: <path d="M3 8h11a3 3 0 1 0-3-3M2 12h17a3 3 0 1 0-1-6M5 16h8a3 3 0 1 1-3 3"/>,
  blood: <path d="M12 2C10 7 5 11 5 15a7 7 0 0 0 14 0c0-4-5-8-7-13ZM9 14a3 3 0 0 0 3 4"/>,
  meteor: <path d="m11 13 9-9m-5 10 6-6M8 9l6-6m-7 9 1.3 3.7L12 17l-3.7 1.3L7 22l-1.3-3.7L2 17l3.7-1.3z"/>,
  aurora: <path d="M3 16C7 1 14 18 21 3M3 20C8 6 16 21 21 9M6 11V6m5 4V3m5 7V6m1 9v4m-6-4v6m-5-6v3"/>,
};
type Preset = typeof WEATHER_PRESETS[number];
function Icon({ kind }: {kind:keyof typeof shapes}) {
  return <svg width="21" height="21" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">{shapes[kind]}</svg>;
}
function textFor(p: Preset, code: boolean) {
  return '<upstore>\ntimeLocation.weather = "' + p.example + '"\n</upstore>' +
    (code ? '\n<weatherfx>\n' + WEATHER_STYLES[p.kind] + '\n</weatherfx>' : '');
}
// 预览仅提取天气字段，不执行用户粘贴的任何指令。
function readInput(raw:string) {
  const patch = /<JSONPatch>\s*([\s\S]+?)\s*<\/JSONPatch>/i.exec(raw)?.[1] ?? (raw.startsWith('[') ? raw : '');
  if (patch) {
    let weather = '', supplied = '';
    try {
      for (const op of JSON.parse(patch)) {
        if (op?.op !== 'replace' || typeof op.value !== 'string') continue;
        if (op.path === '/世界/天气') weather = op.value;
        if (op.path === '/杂项/天气特效') supplied = op.value;
      }
    } catch { return {weather:'', supplied:'', css:'', hasBlock:false}; }
    return {weather, supplied, css:generatedWeatherCss(supplied), hasBlock:!!supplied};
  }
  const body = raw.replace(/<storySummary>[\s\S]*?(?:<\/storySummary>|$)/gi, '')
    .replace(/<(analysis|think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').trim();
  const weather = /timeLocation\.weather\s*=\s*"([^"]*)"/.exec(body)?.[1] ??
    (!/[<>{}]/.test(body) ? body : '');
  const supplied = extractWeatherFxCss(body);
  const blocks = (body.match(/<weatherfx\s*>/ig) || []).length;
  const css = blocks === 1 && /<\/weatherfx\s*>$/i.test(body) ? generatedWeatherCss(supplied, 'attachment') : '';
  return {weather, supplied, css, hasBlock:blocks > 0};
}
function Lab() {
  const [selected, change] = useState<Preset>(WEATHER_PRESETS[3]);
  const [text, setText] = useState(textFor(selected, true));
  const [paused, setPaused] = useState(false);
  const [copied, setCopied] = useState(false);
  const {weather, css, supplied, hasBlock} = readInput(text.trim());
  const effect = resolveWeatherEffect(weather, css);
  function select(p:Preset, code:boolean) {
    change(p); setText(textFor(p, code)); setCopied(false);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(text); }
    catch {
      const source = document.querySelector('textarea')!;
      source.select();
      if (!document.execCommand('copy')) return;
    }
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  }
  useLayoutEffect(() => {
    document.querySelectorAll('.wfx-bg').forEach(el => {
      el.shadowRoot?.querySelector('.wfx-ai')?.getAnimations({subtree:true}).forEach(anim => paused ? anim.pause() : anim.play());
    });
  }, [paused, text]);
  return <main>
    <div className="intro">
      <div className="mark"><svg viewBox="0 0 44 44" width="42" fill="none" stroke="currentColor"><circle cx="22" cy="22" r="16" strokeDasharray="23 2"/><circle cx="22" cy="22" r="12" opacity=".4"/><path d="M22 1l3 17 17 4-17 3-3 18-3-18L2 22l17-4z"/><path d="m22 13 2 7 7 2-7 2-2 7-2-7-7-2 7-2z" fill="currentColor"/></svg></div>
      <h1>杂项演化 <i>/</i> 天气</h1>
      <button type="button" className="pause" onClick={() => setPaused(!paused)}>{paused?'▷ 继续动画':'Ⅱ 暂停动画'}</button>
    </div>
    <header className="game-mast">
      <WeatherFx weather={weather} aiCss={css} active={!!weather}/>
      <div className="game-clock">
        <strong>白雾峡湾<span>{weather || '未指定天气'}</span></strong>
        <small>轮回历　01 月 03 日　08:00　　 当地　18:45</small>
      </div>
    </header>
    <div className="layout">
      <section>
        <div className="title"><h2>关键词效果</h2><small>点选查看对应代码</small></div>
        <div className="list">{WEATHER_PRESETS.map(p =>
          <button type="button" key={p.kind} className="strip" aria-pressed={p.kind===selected.kind} onClick={() => select(p,hasBlock)}>
            <WeatherFx weather={p.example} active />
            <span className="caption"><Icon kind={p.kind}/>{p.label}</span>
          </button>)}</div>
      </section>
      <section className="input">
        <div className="title"><h2>演化输出</h2><button className="copy" type="button" onClick={copy}>{copied ? '已复制' : '复制输出'}</button></div>
        <div className="console">
          <div className="modes">
            <button type="button" aria-pressed={hasBlock} onClick={()=>select(selected, true)}>带特效代码</button>
            <button type="button" aria-pressed={!hasBlock} onClick={()=>select(selected, false)}>仅天气词</button>
          </div>
          <textarea spellCheck={false} aria-label="杂项演化输出" value={text} onChange={e=>setText(e.target.value)} />
          <div className="result" role="status">
            <span>{!weather ? '缺少天气词' : effect.source === 'code' ? '已使用生成代码' : effect.source === 'keyword'
              ? (hasBlock ? '代码不可用，已回退至' : '关键词匹配') + '「' + WEATHER_PRESETS.find(p=>p.kind===effect.kind)?.label + '」'
              : '无匹配，顶栏保持原样'}</span>
            {hasBlock && <small>{supplied.length} 字符</small>}
          </div>
        </div>
        <p>粘贴杂项演化回复、MVU 补丁或天气词，实时查看顶栏效果。这里只做预览，不写入存档。</p>
      </section>
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<Lab/>);
