import { daomoStage } from '../systems/daomo'
import type { MiefaState } from '../systems/miefa'
import { PATHS } from '../systems/miefaCatalog'
import { daomoJournal } from '../systems/daomoStory'
import './DaomoStudy.css'

export const daomoChapters = [
  '关停练习 · 灯灭即停下燃能，旧档可以用留影补课。',
  '多出来的一口 · 检查吞噬残留，收住余烟。',
  '无人应答 · 辨出生者，亲手关闭吞噬之核。',
  '留隙试验 · 以本命武器封刃，保留合封的一格青钢影。',
  '听令者 · 通过魔灵压制再定道。点满握刀后学习借刃和回鞘。',
  '应用 · 学习斩压。复演二代刀魔战例，选修错拍回刀。',
  '逆境 · 守心和开路。借刃、斩压、开路成座可得余势。',
  '二代刀魔拓本 · 对照第三刀的节奏。此阶还可做界雷分离。',
  '承雷反斩 · 先耗一层斩势，挡住雷击后才能反削护盾。',
  '黑蓝烟幕 · 两层斩势换一次灵魂领域掩护。',
  '破壁一刀 · 以斩压的断招机会换取额外削盾。',
  '合刃·不逐 · 对手换壳时停刀，留一层势核对原身。',
  '返听与断后收势 · 登记撤离信号，交付见证，选择下一步。',
  '开路·最后一人 · 两人共挡一次拦截。另可立项研究斩压。',
]
const stages = [
  [0, '续刀额外削盾上限为目标生命的 2%。'],
  [20, '续刀额外削盾上限 4%。'],
  [40, '续刀额外削盾上限 6%。'],
  [60, '续刀额外削盾上限 8%。有机会主动停手。'],
  [71, '执念可推迟一次单体恐惧。休整不再降低刀魔化。'],
  [90, '守关可代承一击，此后下一手禁借刃。'],
  [100, '可选独守，护住两次拦截。此后本战禁借刃。'],
] as const

export function DaomoMeter({s}:{s:MiefaState}) {
  const value = s.corruption
  const stage = daomoStage(value)
  return <section className="dm-study" aria-label="刀魔化进度">
    <div className="dm-heading"><h3>{stage} · {value}%</h3>
      <small>{value>70?'已越线 · 不可逆':'距 70% 还有 '+(70-value)+' 点'}</small></div>
    <div className="dm-meter" role="meter" aria-label="刀魔化" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <span style={{width:value+'%'}}/>
    </div>
    <p>{value>70?'仍可继续主线。留守、旧地回声和终章须由本人选择。':
      '完整休整一日可降至 '+Math.max(0,value-20)+'%。一旦超过 70%，休整无法回退，'+(s.daomo?.awake?'清醒能力永久关闭。':'失去长期清醒资格。')}</p>
    <details>
      <summary>查看七档变化与代价</summary>
      <dl className="dm-list">{stages.map(([n,effect])=><div key={n} data-current={stage===daomoStage(n)}>
        <dt>{n}% · {daomoStage(n)}</dt><dd>{effect}</dd>
      </div>)}</dl>
    </details>
  </section>
}

export function DaomoStudy({s, jump, go, trial}:{
  s:MiefaState; jump?:(id:string)=>void; go:(tab:string)=>void; trial:boolean
}) {
  const locked = s.route!=='daomo'
  const side = locked && (!!s.route&&!s.daomoLegacy || s.vessel==='half'||s.vessel==='full'||s.choice.seal==='封禁'||s.form==='致命绽放')
  const route = PATHS.daomo
  return <section className="dm-study" aria-label="刀魔星图">
    <div className="dm-heading">
      <h3>刀魔 · {locked ? side?'战例旁修':s.route?'补选预览':'刀痕显形' : s.daomo?.awake && s.corruption<=70?'清醒':'已定道'}</h3>
      <small>灭法之影·疯狂</small>
    </div>
    <p>{side?'保留原有主道与改造。可在战例中练习借刃与回鞘，力量不带出。':
      locked ? '查看刀痕不改变主道。'+route.need : route.first}</p>
    {jump && <div className="dm-stars" aria-label="前往星图">
      {['握刀','借刃','斩压','守心','开路'].map((name,i)=>{
        const id='daomo.R'+(i+1), known=s.nodes.includes(id)
        return <button type="button" key={id} onClick={()=>jump(id)} data-lit={known} aria-label={'前往'+name+(known?'，已点亮':'')}>
          <span>{known?'◆':'◇'}</span>{name}
        </button>
      })}
    </div>}
    <details>
      <summary>两次实接后的选择</summary>
      <p>{route.mid}</p><p>{route.last}</p>
      <p>也能放弃攻击，回鞘抵消下一次直击的 35%。只有一层时减伤 20%。</p>
    </details>
    {locked && !side && !trial && !s.done.includes('daomo.seal') && <div className="mf-controls">
      <button type="button" onClick={()=>go('武器与魔灵')}>前往留隙试验 ›</button>
    </div>}
  </section>
}

export function DaomoJournal({s}:{s:MiefaState}) {
  const lines=daomoJournal(s)
  if (!lines.length) return null
  const meter=daomoStage(s.corruption)+' · '+s.corruption+'%'
  return <section className="dm-study">
    <h3>{s.corruption>70?'旧地回声':'第三声钟'} · 见证与进度</h3>
    <ul className="dm-journal">{lines.filter(line=>line!==meter).map((line,i)=><li key={i}>{line}</li>)}</ul>
  </section>
}
