import { useSettings } from '../store/settingsStore';
import { themeLabel } from '../systems/uiThemes';
import { readingFontStack } from '../systems/readingFonts';
import Icon from './SettingsIcon';
import type { SettingsRoute } from './settingsCatalog';

// 天象与山脊使用当前主题的前景色，切换浅色主题时无需替换背景图。
function Landscape() {
  return <svg aria-hidden="true" className="pref-landscape" viewBox="0 0 640 184" preserveAspectRatio="xMaxYMid slice" fill="none">
    <defs>
      <linearGradient id="pref-ridge" x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".36"/><stop offset="1" stopColor="currentColor" stopOpacity=".02"/>
      </linearGradient>
      <path id="pref-star" d="M0-7 1.45-1.5 5 0 1.45 1.5 0 7-1.45 1.5-5 0-1.45-1.5Z" />
      <g id="pref-tower">
        <path d="M-4 0v-42l-4-3h6l2-21 2 21h6l-4 3V0Zm-6 0v-25l-3-2 5-8 2 8v27Zm16 0v-20l4-10 4 10v20Z" fill="rgb(var(--c-void))" stroke="currentColor" strokeWidth=".7"/>
        <path stroke="rgb(var(--c-gold))" d="M0-38v9M0-25v3m-8 3v4m18 0v6"/>
      </g>
    </defs>
    <g stroke="currentColor" strokeWidth=".7">
      <path d="M40 157Q215 10 640 30M150 177Q340-3 577-7M308 0 570 140M205 105l78-52 26 14 45-25" opacity=".26"/>
      <path d="M400 59h200M460 0v164" opacity=".35"/>
      <circle cx="460" cy="59" r="111" opacity=".29"/><circle cx="460" cy="59" r="95" strokeDasharray="1 5" opacity=".62"/>
      <circle cx="460" cy="59" r="73" opacity=".5"/>
      <ellipse cx="460" cy="59" rx="173" ry="31" transform="rotate(-22 460 59)" opacity=".48"/>
    </g>
    <g fill="rgb(var(--c-gold))">
      <circle cx="460" cy="59" r="46" fillOpacity=".09" stroke="rgb(var(--c-gold))" strokeWidth=".7"/>
      <circle cx="460" cy="59" r="41" fillOpacity=".6"/>
      <circle cx="460" cy="59" r="53" fill="none" stroke="rgb(var(--c-gold))" strokeDasharray="1 4" opacity=".7"/>
      {[[283,53],[198,76],[350,58],[552,29],[576,83],[318,99],[605,15]].map(([x,y]) => <use key={x} href="#pref-star" x={x} y={y}/>)}
    </g>
    <g fill="currentColor">{Array.from({ length: 52 }, (_, i) => <circle key={i}
      cx={80+(i*173)%554} cy={4+(i*67)%127} r={i%7 ? .8 : 1.4} opacity={.28+i%5*.1}/>)}</g>
    <g stroke="currentColor" strokeWidth=".8" strokeLinejoin="round">
      <path fill="url(#pref-ridge)" opacity=".43" d="M0 160 115 120 152 121 207 89 244 100 266 82 311 110 334 95 364 110 420 74 458 101 514 69 561 102 573 92 630 53 650 64V200H0Z"/>
      <path fill="url(#pref-ridge)" opacity=".78" d="M0 182 140 157 214 124 240 127 266 117 297 123 333 105 363 131 404 116 449 142 478 116 498 120 540 98 571 121 611 83 650 92V200H0Z"/>
      <path d="m206 146 64-31 60 22 31-12 47 15 31-24 22-8 36 14 48-12 67-26 33 17m-475 47 90-11 53 18 88-14 51 17 66-25 61 8 99-26" opacity=".53"/>
    </g>
    <use href="#pref-tower" transform="translate(459 112) scale(1.18)"/>
    <use href="#pref-tower" transform="translate(437 119) scale(.74)"/>
    <use href="#pref-tower" transform="translate(480 118) scale(.85)"/>
    <path fill="rgb(var(--c-void))" stroke="currentColor" strokeWidth="1" d="m112 191 82-25 56-5 27-13 53 12 58-18 29-17 14-1 13-12 30-4 23 11 17 4 39 27 38-4 57-22v65Z"/>
    <path d="m340 168 72-31 31-9 15-11-19 24-56 18m77-44-9 24-34 27m54-48 6 11 14 10 11 21m-30-46 37 20 32 25 43-5" stroke="currentColor" opacity=".55"/>
    <path d="M102 172h250m-50-17h-80m111-16H140m363 19h124m-38-8h50M333 79h70m146-11h72m-456 49h142" stroke="currentColor" strokeWidth=".8" opacity=".45"/>
  </svg>;
}

export function PreferenceSwitch({ title, desc, checked, onChange }: {
  title: string; desc?: string; checked: boolean; onChange(): void;
}) {
  return <button className="pref-switch" type="button" role="switch" aria-checked={checked} aria-label={title} onClick={onChange}>
    <span>{title}{desc && <small>{desc}</small>}</span><i aria-hidden="true"/>
  </button>;
}

export default function SettingsOverview({ open }: { open(route: SettingsRoute): void }) {
  const history = useSettings(s => s.historyLimit);
  const every = useSettings(s => s.autoSaveEnabled ? s.autoSaveEvery : 0);
  const theme = useSettings(s => s.uiTheme);
  const reading = useSettings(s => s.reading);
  const setReading = useSettings(s => s.setReading);
  const enter = useSettings(s => s.disableEnterSend);
  const newline = useSettings(s => s.showNewlineButton);
  const grouped = useSettings(s => s.navGrouped);
  const apis = useSettings(s => s.apiLibrary.length);
  const smart = useSettings(s => s.smartEvolution);
  const limit = useSettings(s => s.evolutionCallLimit);
  const links = [
    { title: 'API 接口库', detail: apis ? '已添加 ' + apis + ' 个接口' : '添加与管理接口', icon: 'api', page: 'general', tab: 'api' },
    { title: '正文预设', detail: '切换与导入预设', icon: 'book', page: 'textgen-detail', tab: 'preset' },
    { title: '演化调度', detail: limit ? '每回合上限 ' + limit + ' 次' : smart ? '按剧情安排' : '按频率执行', icon: 'time', page: 'general', tab: 'schedule' },
    { title: '阅读排版', detail: '字体与段落间距', icon: 'type', page: 'appearance', tab: 'reading' },
  ] as const;
  return <div className="pref-overview">
    <div className="pref-banner">
      <Landscape/>
      <div className="pref-banner-content">
        <span className="pref-kicker">轮回乐园</span>
        <h1>设置总览</h1>
        <div className="pref-status">
          <span><Icon name="look" size={15}/>{themeLabel(theme)}</span>
          <span><Icon name="memory" size={15}/>{history ? '最近 ' + history + ' 楼' : '全部历史'}</span>
          <span><Icon name="save" size={15}/>{every ? every === 1 ? '每回合自动存档' : '每 ' + every + ' 回合存档' : '自动存档已关'}</span>
        </div>
      </div>
    </div>
    <section className="pref-links">
      <h2>常用入口</h2>
      <div>{links.map(({ title, detail, icon, page, tab }) => <button key={title} type="button" onClick={() => open({ page, tab })}>
        <i><Icon name={icon} size={22}/></i>
        <span><b>{title}</b><small>{detail}</small></span>
        <Icon name="right" size={15}/>
      </button>)}</div>
    </section>
    <section className="pref-tuning">
      <h2>快捷调整</h2>
      <div className="pref-pair">
        <div className="pref-card">
          <h3><Icon name="key"/>输入与导航<button type="button" onClick={() => open({ page: 'general' })}>对话设置<Icon name="right" size={12}/></button></h3>
          <PreferenceSwitch title="禁用回车发送" checked={enter} onChange={() => useSettings.getState().setDisableEnterSend(!enter)}/>
          <PreferenceSwitch title="显示换行键" checked={newline} onChange={() => useSettings.getState().setShowNewlineButton(!newline)}/>
          <PreferenceSwitch title="功能导航分组" checked={grouped} onChange={() => useSettings.getState().setNavGrouped(!grouped)}/>
        </div>
        <div className="pref-card">
          <h3><Icon name="book"/>正文预览<button type="button" onClick={() => open({ page: 'appearance', tab: 'reading' })}>更多排版<Icon name="right" size={12}/></button></h3>
          <p className="pref-sample" style={{ fontSize: reading.fontSize, lineHeight: reading.lineHeight, letterSpacing: reading.letterSpacing, fontFamily: readingFontStack(reading.fontFamily) }}>
            雾从长桥下升起，远处的钟声越过海面。<span style={{ display: 'block', marginTop: (reading.paraSpacing ?? .45) + 'em', color: reading.dialogueHl ? 'rgb(var(--c-god))' : undefined }}>“下一站，你打算去哪儿？”</span>
          </p>
          <div className="pref-sizes"><span>字号</span>
            {[15,17,19,22].map(size => <button type="button" key={size} aria-pressed={reading.fontSize === size}
              onClick={() => setReading({ fontSize: size })}>{size} px</button>)}
          </div>
        </div>
      </div>
    </section>
  </div>;
}
