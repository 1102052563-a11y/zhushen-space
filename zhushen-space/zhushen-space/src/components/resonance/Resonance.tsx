import { lazy, Suspense } from 'react';
import { useSettings } from '../../store/settingsStore';
import type { ForgeItem } from './catalog';

export type Subject =
  | { kind:'gear'; item:ForgeItem; level?:number }
  | { kind:'tier'|'bio'; level:number; item?:never };
export type SceneProps = Subject & { paused?:boolean; preview?:boolean };
const Scene=lazy(()=>import('./Scene'));

export function Resonance(props:SceneProps) {
  const enabled=useSettings(s=>s.holoCardFx);
  if(!props.preview&&(!enabled||(props.kind==='gear'&&!(Number(props.level??props.item.enhanceLevel)>0))))return null;
  return <Suspense fallback={<div role="status" className="text-xs text-dim">载入特效…</div>}>
    <Scene {...props} paused={!enabled||props.paused}/>
  </Suspense>;
}
