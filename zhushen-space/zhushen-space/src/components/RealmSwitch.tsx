import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useSettings } from '../store/settingsStore';
import { usePlayer } from '../store/playerStore';
import { PARADISE_THEMES } from '../systems/paradiseThemes';
import ParadiseSeal from './ParadiseSeal';
import './RealmSurfaces.css';

export function RealmSwitch({ children, title }:{children:ReactNode; title:string}) {
  const ref=useRef<HTMLDialogElement>(null);
  const theme=useSettings(s=>s.uiTheme);
  const home=usePlayer(s=>s.profile.homeParadise);
  const choose=useSettings(s=>s.setUiTheme);
  return <>
    <button type="button" className="game-clock relative z-10" aria-label={'切换界面主题 · '+title}
      aria-haspopup="dialog" title={title+' · 切换界面主题'} onClick={()=>ref.current?.showModal()}>
      {children}
      <span className="realm-caret" aria-hidden="true"/>
    </button>
    {createPortal(<dialog ref={ref} className="realm-picker" aria-label="界面主题"
      onKeyDown={e=>e.stopPropagation()} onClick={e=>{if(e.target===e.currentTarget) ref.current?.close();}}>
      <div className="realm-picker-body">
        <header><h2>界面主题</h2><button type="button" aria-label="关闭主题选择" onClick={()=>ref.current?.close()}>×</button></header>
        <div className="realm-modes">
          <button type="button" aria-pressed={theme==='default'} onClick={()=>choose('default')}>
            <strong>默认 · 青光</strong><small>经典深色界面</small>
          </button>
          <button type="button" aria-pressed={theme==='paradise'} onClick={()=>choose('paradise')}>
            <strong>跟随所属乐园</strong><small>{home || '创角后自动切换'}</small>
          </button>
        </div>
        <h3>固定乐园风格</h3>
        <div className="realm-designs">
          {PARADISE_THEMES.map(p=><button key={p.id} type="button" data-skin={p.id}
            aria-label={p.label} aria-pressed={theme===p.key} onClick={()=>choose(p.key)}
            style={{color:p.foil,backgroundImage:'linear-gradient(90deg,#050912ed 5%,#06091499 60%,#090b1326),url("'+p.art+'")',backgroundPosition:p.focal}}>
            <ParadiseSeal id={p.id}/><span>{p.label}<small>{p.motif}</small></span>
          </button>)}
        </div>
        <p>选择会自动保存，仅改变界面外观。角色所属乐园不变。</p>
      </div>
    </dialog>,document.body)}
  </>;
}
