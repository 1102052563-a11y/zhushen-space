import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ITEM_GRADES } from '../../store/itemStore';
import { useSettings } from '../../store/settingsStore';
import { MAX_ENHANCE } from '../../systems/enhanceEngine';
import { TIERS, TIER_LEVEL_RANGE } from '../../systems/derivedStats';
import { BIO_TIER_NAMES, MAX_BIO_NUM } from '../../systems/bioStrength';
import type { Field } from '../equipmentLooks/ranks';
import { ItemIcon } from '../itemEffects/ItemIcon';
import { RelicStage } from '../itemEffects/RelicStage';
import { relicProps } from '../itemEffects/relicProps';
import type { AtlasOrigin } from './AtlasButton';
import { families, forgeLevel, identify, inventory, locations, type Family } from './catalog';
import { bioColor, bioEffect, tierColor, tierEffect } from './palette';
import { Resonance } from './Resonance';
import './Atlas.css';

const tabs = { gear:'装备强化', tier:'人物阶位', bio:'生物强度' };
const limits = { gear:MAX_ENHANCE, tier:TIERS.length, bio:MAX_BIO_NUM };
const byPart = (p: Family) => inventory.filter(m => m.part === p);

export default function Atlas({kind='gear', item, level, close}: AtlasOrigin & {close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, setTab] = useState(kind);
  const [motif, select] = useState(() => (item && identify(item)) || inventory.find(m => m.key === 'scythe')!);
  const [grade, setGrade] = useState(() => (item && relicProps(item).grade) || 12);
  const [field, setField] = useState<Field>('astral');
  const [compare, setCompare] = useState(false);
  const [paused, pause] = useState(false);
  const [playing, play] = useState(false);
  const fx = useSettings(s => s.holoCardFx);
  const [levels, setLevels] = useState(() => ({
    gear:item ? forgeLevel(item.enhanceLevel) : MAX_ENHANCE,
    tier:kind === 'tier' && level ? level : TIERS.length,
    bio:kind === 'bio' && level != null ? level : MAX_BIO_NUM,
  }));
  const low = tab === 'tier' ? 1 : 0;
  const high = limits[tab];
  const n = levels[tab];
  const sample = {...motif.item, gradeDesc:ITEM_GRADES[grade-1], enhanceLevel:levels.gear};
  const gear = tab === 'gear';
  const tier = tab === 'tier';
  const range = TIER_LEVEL_RANGE[TIERS[levels.tier-1]];
  const label = gear ? motif.label : tier ? TIERS[n-1] : 'T'+n+' · '+BIO_TIER_NAMES[n];

  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => {
      setLevels(prev => ({...prev, [tab]:prev[tab] === high ? low : prev[tab]+1}));
    }, 1750);
    return () => window.clearInterval(id);
  }, [playing,tab,low,high]);

  function choose(value:number) {
    play(false);
    setLevels(prev => ({ ...prev, [tab]:value }));
  }
  return <dialog ref={dialog} className="rs-atlas" aria-label="特效图鉴"
    onKeyDown={e => e.stopPropagation()} onCancel={e => e.stopPropagation()} onClose={close}
    onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) dialog.current?.close(); }}>
    <div className="rs-box">
      <header>
        <strong>特效图鉴</strong>
        <nav aria-label="特效分类">
          {(Object.keys(tabs) as typeof tab[]).map(t => <button type="button" key={t}
            aria-pressed={tab === t} onClick={() => { play(false); setTab(t); }}>{tabs[t]}</button>)}
        </nav>
        <button type="button" aria-label="关闭特效图鉴" className="rs-exit" onClick={() => dialog.current?.close()}>×</button>
      </header>
      <div className="rs-body">
        <section className="rs-display">
          <div className="rs-row">
            <strong>{label}</strong>
            <span>{gear ? locations[motif.part] : tier ? 'Lv.'+range[0]+(isFinite(range[1]) ? ' – '+range[1] : '+') : '生物强度'}</span>
            {fx && <button type="button" onClick={() => pause(!paused)}>{paused?'继续动画':'暂停动画'}</button>}
          </div>
          {gear ? <Resonance preview kind="gear" item={sample} paused={paused}/> :
            <Resonance preview kind={tab} level={n} paused={paused}/>}
          <div className="rs-step">
            <button type="button" aria-label="上一级" disabled={n <= low} onClick={() => choose(n-1)}>−</button>
            <input type="range" aria-label={tabs[tab]} min={low} max={high} value={n} onChange={e => choose(+e.target.value)}/>
            <button type="button" aria-label="下一级" disabled={n >= high} onClick={() => choose(n+1)}>＋</button>
            <button type="button" aria-pressed={playing} onClick={() => {
              if (!playing && n === high) choose(low);
              play(!playing);
            }}>{playing?'停止演示':'逐级演示'}</button>
          </div>
        </section>
        {gear ? <section className="rs-picker">
          <div className="rs-row">
            <strong>{locations[motif.part]} · {motif.title}</strong>
            <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare?'返回款式':'品阶对照'}</button>
          </div>
          {compare ? <>
            <label className="rs-grade">物品品阶
              <select value={grade} onChange={e => setGrade(+e.target.value)}>
                {ITEM_GRADES.map((g,i) => <option key={g} value={i+1}>{g}</option>)}
              </select>
            </label>
            <RelicStage {...relicProps(sample)} field={field} motion={!paused && fx} onField={setField}/>
            <p>切换品阶只改变材质与品阶场景，强化纹样和等级独立保留。</p>
          </> : <>
            <div className="rs-parts">
              {families.map(p => <button type="button" key={p} aria-pressed={motif.part === p}
                onClick={() => { if (motif.part !== p) select(byPart(p)[0]); }}>{locations[p]}</button>)}
            </div>
            <div className="rs-options">
              {byPart(motif.part).map(m => <button type="button" key={m.id} title={m.title}
                aria-pressed={m.id === motif.id} onClick={() => select(m)}>
                <ItemIcon item={{ ...m.item, gradeDesc:sample.gradeDesc }} size={35}/>
                <span>{m.label}</span>
              </button>)}
            </div>
          </>}
          {motif.part === 'vehicle' && <p>载具强化仅作概念展示，游戏内的载具无法强化。</p>}
        </section> : <section className="rs-picker">
          <div className="rs-row"><strong>{tabs[tab]}</strong><span>共 {high-low+1} 档</span></div>
          <div className="rs-levels">
            {(tier ? TIERS : BIO_TIER_NAMES).map((name,i) => {
              const value = i+low;
              return <button type="button" key={name} onClick={() => choose(value)} aria-pressed={n === value}>
                <b style={{color:tier?tierColor[value]:bioColor[value]}}>{!tier && 'T'+i+' · '}{name}</b>
                <span>{tier?tierEffect[value]:bioEffect[value]}</span>
              </button>;
            })}
          </div>
        </section>}
      </div>
    </div>
  </dialog>;
}
