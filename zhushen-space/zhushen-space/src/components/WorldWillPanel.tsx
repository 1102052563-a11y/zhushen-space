import { useMisc } from '../store/miscStore';
import { usePlayer } from '../store/playerStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { currentWorldWill } from '../systems/worldSource';
import { responseFor } from '../systems/worldWill';
import './WorldWillPanel.css';

export default function WorldWillPanel(){
  useMisc(s=>s.worldName);
  useMisc(s=>s.lastWorldSettleAt);
  useMisc(s=>s.unboundWill);
  useWorldRecord(s=>s.records);
  useWorldRecord(s=>s.activeId);
  const source = usePlayer(s=>s.profile.worldSource??0);
  const w=currentWorldWill();
  if(!w)return null;
  const {level,situation,suspicion,action}=responseFor(w);
  const last=w.history.at(-1);
  return <section className="will" aria-label="世界意志与因果监测" data-tone={w.stability>100?'favored':w.stability<55?'alert':w.stability<90?'watch':'quiet'}>
    <header><h3>世界意志与因果监测</h3><b>{level}</b></header>
    <div className="will-instruments">
      <div className="will-source">
        <div className="will-quartz" aria-hidden="true"><i style={{height:Math.min(100,Math.max(0,source/1.5))+'%'}}/></div>
        <div>世界之源<strong>{Number(source.toFixed(1))}%</strong></div>
      </div>
      <div className="will-state">
        <div>稳定度 <strong>{w.stability}%</strong></div>
        <div className="will-bar" role="meter" aria-label="世界稳定度" aria-valuemin={0} aria-valuemax={120} aria-valuenow={w.stability}>
          <i style={{left:(w.stability/1.2)+'%'}}/>
        </div>
        <div className="will-scale"><span>0</span><span>60</span><span>120%</span></div>
        <div className="will-tags"><span>警觉 {w.alert}%</span><span>{w.identified?'身份有证据':'身份未确认'}</span></div>
      </div>
    </div>
    {last && <p className="will-recent">{last.label} <strong>{last.change>0?'+':''}{last.change}%</strong></p>}
    <p>{situation}</p>
    <details><summary>因果记录与干预线索</summary>
      <p>{suspicion}</p><p>可尝试{action}。</p>
      <ol>{w.history.slice().reverse().map(item=><li key={item.key}>
        <span>第 {item.turn} 回合 · {item.label}</span><strong>{item.change>0?'+':''}{item.change}% → {item.total}%</strong>
      </li>)}</ol>
      {!last&&<p>本次行程尚无关键变动。</p>}
      <small>稳定度范围 0–120%。世界之源独立累计。未确认身份时，调查只能从现场线索开始。</small>
    </details>
  </section>;
}
