import { useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { PARADISE_THEMES, selectedParadise, type ParadiseTheme } from '../systems/paradiseThemes';
import ParadiseSeal from './ParadiseSeal';
import './ParadiseDesign.css';

export function useParadiseSkin() {
  const home = usePlayer(s => s.profile.homeParadise);
  const theme = useSettings(s => s.uiTheme);
  return selectedParadise(theme, home);
}

// 各乐园的角饰以相同的基准线衔接四边，镜像复用。自定义乐园采用星图。
const corners = {
  reincarnation: 'M1 44V1H22L28 5H62L32 7 20 3H4L1 32M4 29 13 4 7 12ZM9 21 21 5',
  death: 'M1 35V10L10 1H77M6 36V12L12 6H32M38 5H41M44 5H46M49 5H59M63 5H66M69 5H76M10 18V24M10 26V27M10 30V34',
  sanctuary: 'M1 44V1H85M6 38V28Q6 6 33 6H59M1 28 6 20 11 28 6 36ZM28 1 36 6 28 11 20 6ZM4 4Q10 20 19 19Q20 10 4 4ZM24 16Q21 23 14 24M48 6 55 3 62 6 55 9Z',
  apocalypse: 'M1 43V23L23 1H82M1 1H21L4 16ZM6 36 36 6H50L16 15 6 36ZM1 43 20 24 28 23 40 11 65 6',
  light: 'M1 44Q1 1 49 1H85M1 2Q11 4 14 15Q4 12 1 2ZM7 38Q7 8 48 7M11 30Q12 18 25 17Q24 27 11 30ZM28 14Q34 9 47 12Q39 19 28 14ZM50 7Q67 2 79 6Q66 11 50 7Z',
  dawn: 'M1 40V19L11 11 4 14 16 1H38M41 1H80M4 1H9L1 10M3 40 9 20 6 32M16 7H43M46 5H65M14 12H34M13 17H29',
  watch: 'M1 46V1H85M1 33A32 32 0 0 0 33 1M1 39A38 38 0 0 0 39 1M7 32V27M17 29 14 24M23 23 19 19M29 17 24 14M32 7H27M12 5 19 12 12 19 5 12ZM39 6H76M47 3V9M53 4V8M59 3V9M65 4V8M71 3V9',
  custom: 'M1 44V1H85M4 21 18 18 21 4 24 18 38 21 24 24 21 38 18 24Z',
};

export function ParadiseBanner({ p, name }: { p: ParadiseTheme; name?: string }) {
  const customName = p.id === 'custom' && name?.trim() && name !== '自定义' ? name.trim() : '';
  return <div className="realm-banner" data-kind={p.id}>
    {['nw', 'ne', 'sw', 'se'].map(corner => <svg key={corner} aria-hidden="true" className={'realm-corner ' + corner}
      viewBox="0 0 86 46" stroke="currentColor" fill="none" strokeWidth="1.2">
      <path d={corners[p.id]} />
    </svg>)}
    <ParadiseSeal id={p.id} className="realm-insignia" />
    <div className="realm-legend">
      <div className="realm-motif"><ParadiseSeal id={p.id} />{p.motif}</div>
      <h2 title={customName || p.label}>{customName || p.label}</h2>
      <p>{customName ? '契约者专属烙印' : p.inscription}</p>
    </div>
  </div>;
}

export function ParadisePalette({ theme, choose }: { theme: string; choose: (key: string) => void }) {
  const home = usePlayer(s => s.profile.homeParadise);
  return <div className="aps-card">
    <h3>乐园风格</h3>
    <p className="realm-help">主界面与功能内页同步换装。下方「默认·青光」可恢复经典界面。</p>
    <div className="realm-presets">
      <button type="button" className="realm-follow" aria-pressed={theme === 'paradise'} onClick={() => choose('paradise')}>
        <span>跟随所属乐园</span>
        {home && <small title={home}>{home}</small>}
      </button>
      {PARADISE_THEMES.map(p => <button type="button" key={p.key} aria-label={p.label}
        aria-pressed={theme === p.key} onClick={() => choose(p.key)}
        style={{ backgroundImage: 'linear-gradient(90deg,#060910ef,#06091087 58%,#06091012),url("' + p.art + '")',
          backgroundPosition: p.focal, color: p.foil }}>
        <ParadiseSeal id={p.id} />
        <span>{p.label}</span>
      </button>)}
    </div>
  </div>;
}
