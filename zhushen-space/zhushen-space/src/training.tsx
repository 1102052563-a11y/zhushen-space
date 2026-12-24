import { useMemo, useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './training.css';
import CombatPanel from './components/CombatPanel';
import { useCombat, type BattleState } from './store/combatStore';
import { useCombatTurns } from './systems/combatTurns';
import { buildCombatResultFallback } from './systems/combatHelpers';
import { arenas, beginTraining, grades, ruleExamples, statusExamples, trainingModes, trainingPlan, trainingStats } from './systems/trainingMatches';
import { TIERS } from './systems/derivedStats';

function Seal({scene}:{scene:number}) {
  const arms=[
    'M49 116 112 37 108 59 56 120 M41 94 74 121 M43 118 31 133 M47 45 105 115 109 115 58 44 43 31Z M87 120 117 95',
    'M81 26C113 70 64 70 96 87Q111 90 114 60C152 134 51 152 49 95Q48 78 61 62Q63 74 70 76Q88 57 81 26Z M77 127Q59 108 83 89Q84 103 95 112L87 128',
    'M43 36Q124 39 128 122L43 36 M70 91 114 48 M89 51 114 48 111 71 M71 91 41 121 M45 104 39 125 62 118',
    'M43 102Q57 96 57 66A25 25 0 1 1 107 66Q106 91 121 102Z M45 111H119 M70 117Q82 139 94 117 M82 40V26 M85 67 74 81 87 87 77 102',
  ];
  return <svg viewBox="0 0 164 164" aria-hidden="true" className="spar-seal" fill="none" stroke="currentColor">
    <circle cx="82" cy="82" r="78" strokeDasharray="1 4"/><circle cx="82" cy="82" r="68" opacity=".4"/>
    <path d="M82 0L164 82 82 164 0 82Z" opacity=".28"/><path d={arms[scene]} strokeWidth="2.1" strokeLinejoin="round" strokeLinecap="round"/>
  </svg>;
}
function Training() {
  const [scene,choose]=useState(0), [stage,setStage]=useState(1), [weapon,setWeapon]=useState('蓝色');
  const [sky,setSky]=useState('晴朗'),[manual,setManual]=useState(false);
  const [warning,report]=useState('');
  const [preset, setPreset] = useState<(typeof trainingModes)[number]>(trainingModes[0]);
  const [custom, setCustom] = useState<string>(ruleExamples[0][1]);
  const [hp, setHp] = useState(100), [ep, setEp] = useState(100);
  const [guaranteed, setGuaranteed] = useState(false);
  const plan = useMemo(() => trainingPlan(preset.id, custom, guaranteed), [preset, custom, guaranteed]);
  const [last,setLast]=useState<BattleState>();
  const battle=useCombat(s=>s.battle);
  const refs=useMemo(()=>({
    raidRef:{current:null},currentEncounterRef:{current:null},combatDrivingRef:{current:false},combatFinishingRef:{current:false},
    raidRollsRef:{current:{}},appliedRewardRef:{current:{}},raidGenerationRef:{current:0},combatSettledRef:{current:null},
    currentTurn:()=>0,setGenError:report,postBattleReportToChannel:()=>{},
  }),[]);
  const api=useCombatTurns(refs);
  useEffect(()=>{if(battle.stage==='ended')setLast(battle);},[battle]);
  const {level,bonus,ref,basic,bare,slash}=trainingStats(stage,weapon);
  const picked=arenas[scene];
  const active=battle.active||battle.stage==='ended';
  return <>
    <main className="spar-bg" hidden={active}>
      <div className="spar-body">
        <header><span>轮回乐园　/　战斗演练</span><small>离线 · 临时角色</small></header>
        <div className="spar-lead"><div><small>场景　0{scene+1}　 /　 04</small>
          <h1>{picked.name}</h1><p>{picked.story}</p></div><Seal scene={scene}/></div>
        <nav aria-label="选择演练场景">{arenas.map((ar,i)=><button key={ar.name} aria-pressed={i===scene} onClick={()=>choose(i)}>
          <span>0{i+1}　{ar.foe}</span><small>{ar.note}</small></button>)}</nav>
        <div className="spar-settings">
          <label>双方阶位<select value={stage} onChange={e=>setStage(+e.target.value)}>
            {TIERS.slice(0,9).map((name,i)=><option key={name} value={i}>{name} · Lv.{5+i*10}</option>)}</select></label>
          <label>主武器<select value={weapon} onChange={e=>setWeapon(e.target.value)}>
            {grades.map(g=><option key={g}>{g}</option>)}</select></label>
          <label>天气<select value={sky} onChange={e=>setSky(e.target.value)}>
            {['晴朗','暴雨','大雪','迷雾','烈日','狂风'].map(s=><option key={s}>{s}</option>)}</select></label>
        </div>
        {scene===2 && <label className="spar-manual"><input type="checkbox" checked={manual} onChange={e=>setManual(e.target.checked)}/> 手动控制闻笛</label>}
        <section className="spar-rules" aria-label="特殊能力">
          <div className="spar-modes" role="group" aria-label="选择能力预设">
            <h2>特殊能力</h2>
            {trainingModes.map(m => <button key={m.id} type="button" aria-pressed={preset.id === m.id}
              onClick={() => { setPreset(m); setHp(m.hp); setEp(m.ep); setGuaranteed(false); report(''); }}>{m.name}</button>)}
          </div>
          {preset.id !== 'plain' && <div className="spar-rule-body">
            {preset.id === 'rot' && <div className="spar-odds" role="group" aria-label="腐败施加概率">
              <span>命中后施加</span>
              <button type="button" aria-pressed={!guaranteed} onClick={() => setGuaranteed(false)}>60% 默认</button>
              <button type="button" aria-pressed={guaranteed} onClick={() => setGuaranteed(true)}>100% 复测</button>
              <small>{guaranteed ? '忽略抗性，便于连续观察叠层' : '实际概率见敌方角色卡'}</small>
            </div>}
            {preset.id === 'custom' && <div className="spar-editor">
              <label htmlFor="ability">能力描述</label>
              <textarea id="ability" rows={2} maxLength={420} value={custom}
                placeholder="例如，死亡后复活，恢复30%最大生命，每场1次。" onChange={e => setCustom(e.target.value)}/>
              <div className="spar-samples"><small>试用示例</small>
                {ruleExamples.map(([name,text]) => <button key={name} type="button" onClick={() => setCustom(text)}>{name}</button>)}
              </div>
              <div className="spar-samples"><small>状态示例</small>
                {statusExamples.map(([name,text]) => <button key={name} type="button" onClick={() => setCustom(text)}>{name}</button>)}
              </div>
            </div>}
            <div aria-live="polite" className="spar-diagnosis">
              {plan.pending && <p className="spar-pending"><strong>待适配</strong>　{plan.pending}</p>}
              {plan.abilities.map(a => <div key={a.name} data-foe={a.opponent}>
                <span>{a.opponent ? picked.foe : '行者'} · {a.active ? '主动' : '被动'}</span>
                <strong>{a.name}</strong><p>{a.effect}</p>
              </div>)}
            </div>
            <p className="spar-tip">{preset.tip}</p>
            {plan.sparring && <div className="spar-dummy">
              <strong>陪练条件</strong>
              <span>敌人生命上限 ×{preset.id === 'status' ? 2 : 4}，入场时剩 90%，每轮基础回复 {Math.round(ref.hp * .04)} HP。除行者外，角色攻击力按 {preset.id === 'status' ? '55%' : '20%'} 计算。
                {scene === 3 && '首领不会切换阶段。'}
                {scene === 2 && preset.id === 'status' && '伏弩手体质、魅力提升 50%，更能抵抗物理和精神减益。'}</span>
            </div>}
            <div className="spar-starting">
              <label><span>初始生命 <b>{Math.max(1,Math.round(ref.hp*hp/100))} / {ref.hp}</b> {hp}%</span>
                <input aria-label="初始生命百分比" type="range" min={1} max={100} value={hp} onChange={e=>setHp(+e.target.value)}/></label>
              <label><span>初始法力 <b>{Math.round(ref.ep*ep/100)} / {ref.ep}</b> {ep}%</span>
                <input aria-label="初始法力百分比" type="range" min={0} max={100} value={ep} onChange={e=>setEp(+e.target.value)}/></label>
            </div>
            <small>行者先手{plan.abilities.some(a=>a.opponent) && ' · ' + picked.foe + ' 以 10% 生命入场'} · 仅本次演练生效</small>
          </div>}
        </section>
        <div className="spar-foot"><div><strong>行者　Lv.{level}　·　{bonus ? '寒鸦长刀 +' + bonus : '徒手'}</strong>
        <p>物攻 {ref.atk+bonus}　物防 {ref.defense}　生命上限 {ref.hp}　法力上限 {ref.ep}</p>
          <p>同阶试算　普攻 {basic}{bonus > 0 && '（比徒手多 ' + (basic - bare) + '）'}　重斩 {slash}　流光三叠合计 {slash}</p></div>
        <button disabled={!!plan.pending} onClick={()=>{report('');beginTraining(scene,stage,weapon,sky,manual,plan,hp,ep);}}>开始演练　→</button></div>
        {warning && <p role="alert">{warning}</p>}
        {last && <article><h2>{last.context.reason}　·　第 {last.round} 回合　·　{last.endReason}</h2>
          <p>{buildCombatResultFallback(last,last.victor)}</p>
          <details><summary>逐手回看</summary>{last.log.map(l=><p key={l.id}><strong>{l.round ? '第 '+l.round+' 回合' : '开场'}　</strong>{l.narration || l.text}
          {l.narration && l.text && l.text!==l.narration && <small>{l.text}</small>}</p>)}</details>
        </article>}
        <details className="spar-help"><summary>演练规则</summary>
          <p>所有场次均使用临时角色，关闭页面即清空。每场按当前设置重置生命、法力和背包。战斗中切到「数值明细」可查减伤和技能结算。</p>
          <p>普通演练按先攻判定行动顺序。特殊能力演练让行者先动。自定义只识别本地规则支持的机制，无法判定时会标为待适配。</p>
          <p>用「状态演练」比较攻击削弱、减防和群体禁疗，或用「腐败之触」观察普攻叠层。自定义支持直接写状态，例如“降低敌人30%攻击力，持续2回合”。</p>
          <p>同阶试算使用标准物防，未计入暴击和临时状态。单次重斩与三段连击的总倍率均为 150%，重斩更容易破韧。</p>
          <p>韧性清零会打断蓄力，下一次直击额外造成 35% 伤害。招架可卸去物理攻击，闪避按敏捷判定，反击需要先扛住来袭。</p>
          <p>点「自动」可以旁观对局。速度键只影响等待时间。演练不会请求文字模型。</p>
        </details>
      </div>
    </main>
    {active && <CombatPanel failure={api.combatFailure} onPlayerAction={api.submitCombatPlayerAction} onUndo={api.undoCombatAction} canUndo={api.combatHasUndo}/>}
  </>;
}
if((window as Window & {duelMemoryOnly?:boolean}).duelMemoryOnly) createRoot(document.getElementById('root')!).render(<Training/>);
