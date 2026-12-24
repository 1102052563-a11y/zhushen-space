import { RankSelector } from './RankEffects';
import type { Field } from './ranks';
import { memo, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { FigureArt } from './FigureArt';
import { looks, costume, variants, palettes, readAppearance, rememberAppearance, type Appearance, type Profession, type Variant, type Look } from './types';

function colors(pair: { color: string; flare: string; trim?: string; fabric?: string }) {
  return { '--eq-aura':pair.color, '--eq-flare':pair.flare, '--eq-trim':pair.trim, '--eq-fabric':pair.fabric } as CSSProperties;
}
const StylePortrait = memo(function StylePortrait({ job, variant }: { job: Profession; variant: Variant }) {
  return <FigureArt look={costume(job, variant)} portrait/>;
});

function Arrow({ back }: { back?: boolean }) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d={back ? 'm12.5 4-6 6 6 6' : 'm7.5 4 6 6-6 6'}/>
  </svg>;
}

export function AppearanceStage({ owner, peak, count, children }: { owner:string; peak:number; count:number; children:(look:Look, field:Field) => ReactNode }) {
  const [pref, setPref] = useState(() => readAppearance(owner));
  const [tray, setTray] = useState<'gallery'|'lights'>();
  const picker = useRef<HTMLButtonElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const fx = useRef<HTMLButtonElement>(null);
  const section = useId();
  const index = looks.findIndex(row => row.id === pref.look);
  const job = looks[index];
  const look = costume(job, pref.variants[job.id]);
  const lighting = palettes.find(p => p.id === pref.palette) ?? look;
  const gallery = tray === 'gallery';
  const lights = tray === 'lights';
  function apply(patch: Partial<Appearance>) {
    const next = { ...pref, ...patch };
    setPref(next);
    rememberAppearance(owner, next);
  }
  function cycle(direction:number) {
    apply({ look:looks[(index+direction+looks.length)%looks.length].id });
    if (gallery) setTray(undefined);
  }
  function close() {
    setTray(undefined);
    (gallery ? picker : fx).current?.focus({ preventScroll:true });
  }
  useLayoutEffect(() => {
    if (gallery) grid.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({preventScroll:true});
  }, [gallery]);

  return <div className="eq-look" data-look={look.id} data-variant={look.variant} data-motion={pref.motion} style={colors({ ...look, color:lighting.color, flare:lighting.flare })}
    onKeyDown={e => {
      if (tray && e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    }}>
    <div className="eq-look-bar">
      <button type="button" className="eq-look-toggle" aria-expanded={gallery} aria-controls={section}
        ref={picker} onClick={()=>setTray(gallery ? undefined : 'gallery')}>
        <svg aria-hidden="true" width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.3">
          <path d="m10 1 3.5 3.5L10 8 6.5 4.5ZM4.5 6.5 8 10l-3.5 3.5L1 10Zm11 0L19 10l-3.5 3.5L12 10ZM10 12l3.5 3.5L10 19l-3.5-3.5Z"/>
          <path fill="currentColor" d="m10 1 3.5 3.5L10 8 6.5 4.5Z"/>
        </svg>
        {gallery ? '收起' : <><span className="eq-long">选择</span>外观</>}
      </button>
      <div className="eq-nav">
        <button type="button" aria-label="上一个外观" onClick={()=>cycle(-1)}><Arrow back/></button>
        <button type="button" className="eq-look-name" onClick={()=>setTray(gallery ? undefined : 'gallery')}
          aria-expanded={gallery} aria-controls={section} aria-label={'当前外观，'+look.name+'，共'+looks.length+'种'} title="选择外观，不会变更角色职业或装备">
          <span aria-live="polite">{look.name}</span>
        </button>
        <button type="button" aria-label="下一个外观" onClick={()=>cycle(1)}><Arrow/></button>
      </div>
      <button type="button" className="eq-fx-toggle" ref={fx} aria-controls={section} aria-expanded={lights}
        onClick={()=>setTray(lights ? undefined : 'lights')}><i aria-hidden="true"/>光效</button>
    </div>
    <div id={section}>
      {!gallery && <div className="eq-styles" role="group" aria-label={job.name+'的四种风格'}>
        {variants.map(variant=>{
          const style = job.styles[variant];
          return <button key={variant} type="button" data-style-option={variant}
            aria-pressed={look.variant===variant} style={colors(style)}
            onClick={()=>apply({ variants:{ ...pref.variants,[job.id]:variant } })}>
            <StylePortrait job={job} variant={variant}/>
            <span>{style.name}</span>
          </button>;
        })}
      </div>}
      {lights && <div className="eq-lights" role="group" aria-label="光效设置">
        <RankSelector grade={peak} count={count} field={pref.field} select={field=>apply({field})}/>
        <div className="eq-palette">
          {[{...look,id:'auto' as const,name:'随外观'},...palettes].map(p=>
            <button type="button" key={p.id} data-palette={p.id} aria-pressed={pref.palette===p.id}
              style={colors(p)} onClick={()=>apply({palette:p.id})}>
              <i aria-hidden="true"/>{p.name}
            </button>)}
        </div>
        <div className="eq-fx-info">
          <span>职业光色与装备品质色独立</span>
          <button type="button" role="switch" aria-checked={pref.motion} onClick={()=>apply({motion:!pref.motion})}>
            动态光效<i aria-hidden="true"/>
          </button>
        </div>
      </div>}
      {gallery ? <div className="eq-gallery-pane">
        <div className="eq-gallery" role="group" aria-label="选择装备外观" ref={grid}>
          {looks.map(profession => costume(profession, pref.variants[profession.id])).map(item => <button type="button" key={item.id} data-look-option={item.id} style={colors(item)}
            aria-pressed={item.id===look.id} onClick={()=>{apply({ look:item.id });close();}}>
            <FigureArt look={item} />
            <span>{item.name}</span>
            {item.id===look.id && <svg aria-hidden="true" className="eq-chosen" width="18" height="18" viewBox="0 0 20 20">
              <path fill="currentColor" d="m10 0 10 10-10 10L0 10Z"/><path stroke="#0c1421" strokeWidth="2" fill="none" d="m5.5 10 3 3 6-6"/>
            </svg>}
          </button>)}
        </div>
        <p>选择职业外观后可切换四种风格，不影响属性</p>
      </div> : children(look,pref.field)}
    </div>
  </div>;
}
