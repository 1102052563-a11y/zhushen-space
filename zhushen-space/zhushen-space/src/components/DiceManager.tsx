import DualLab from '../dualLab';
import DiceReviewModal from './DiceReviewModal';
import { createPortal } from 'react-dom';
import { mountCraftTable } from '../craftTable';
import { useEffect, useRef, useState } from 'react';
import { mountFateTable } from '../fateTable';
import { ReceiptView } from './TablePanel';
import { TABLE_ABILITIES, TABLE_SKILLS, previewTable } from '../systems/tableRules';
import { useDice } from '../store/diceStore';
import { DIFFICULTIES, DIFFICULTY_BASE } from '../systems/diceEngine';
import { readStoryActor, runAutoDice, type AutoDiceOut } from '../systems/autoDice';
import ApiRoutePicker from './ApiRoutePicker';
import DiceCard from './DiceCard';

const ghost = 'px-3 py-2 rounded-lg border border-edge text-sm text-slate-200 hover:text-god';
const active = 'px-3 py-2 rounded-lg border border-god/60 text-sm text-god bg-god/10';
const field = 'bg-panel border border-edge rounded-lg px-2 py-2 min-w-0 text-slate-100';
function Options<T extends string>({items,value,change}:{items:readonly (readonly [T,string])[]; value:T; change:(item:T)=>void}){
  return <div className="flex flex-wrap gap-2">{items.map(([key,label])=>
    <button type="button" key={key} aria-pressed={value===key} className={value===key?active:ghost} onClick={()=>change(key)}>{label}</button>)}</div>;
}
function LabLauncher(){
  const ref=useRef<HTMLDialogElement>(null);
  const [open,setOpen]=useState(false);
  return <>
    <button type="button" className={ghost} onClick={()=>{setOpen(true);ref.current?.showModal();}}>打开演练场</button>
    {createPortal(<dialog className="d20-lab" aria-label="双卡检定演练场" ref={ref} onClose={()=>setOpen(false)}
      onKeyDown={e=>{if(e.key==='Escape')e.stopPropagation();}}>
      {open&&<><div className="dl-exit"><button type="button" onClick={()=>ref.current?.close()}>返回检定设置</button></div><DualLab/></>}
    </dialog>,document.body)}
  </>;
}
function Trial(){
  const [text,setText]=useState('我向商人砍价');
  const [context,setContext]=useState('掌柜有权决定售价，你有一张同行的低价单。');
  const [out,setOut]=useState<AutoDiceOut|null>();
  const [busy,setBusy]=useState(false);
  const [err,setErr]=useState('');
  const manual=useDice(v=>v.settings.tabletop&&v.settings.mode==='d20'&&v.settings.tableManual);
  async function test(asTurn=false){
    setErr('');setBusy(true);setOut(undefined);
    try {setOut(await runAutoDice(text,()=>true,context,asTurn?[]:undefined));}
    catch {setErr('无法读取面板或完成本次试算。');}
    finally {setBusy(false);}
  }
  return <div className="grid gap-3">
    <p>使用当前角色和已选规则试掷。智能识别会请求检定接口，试掷不写入对话、历史或角色数值。</p>
    <label className="grid gap-1">场景<input className={field} value={context} maxLength={800} disabled={busy} onChange={e=>{setContext(e.target.value);setOut(undefined);}}/></label>
    <label className="grid gap-1">行动<input className={field} value={text} maxLength={300} disabled={busy} onChange={e=>{setText(e.target.value);setOut(undefined);}}/></label>
    <div className="flex flex-wrap gap-2"><button className={active} disabled={busy||!text.trim()} onClick={()=>test()}>{busy?'识别中…':'试掷一次'}</button>
      {manual&&<button className={ghost} disabled={busy||!text.trim()} onClick={()=>test(true)}>手动演练</button>}</div>
    {out?.plans&&createPortal(<DiceReviewModal trial initial={out} onReroll={async()=>null} onConfirm={setOut} onCancel={()=>setOut(undefined)}/>,document.body)}
    <div aria-live="polite">{err || (out===null?'本次无需剧情检定，或已交给专属系统。':out?.cards.map((data,i)=><DiceCard key={i} data={data}/>))}</div>
  </div>;
}
function TrainingSheet(){
  const actor=readStoryActor();
  const get=(skill:string)=>previewTable({action:'',kind:'check',attr:'int',difficulty:'普通',skill,reason:'',good:'',bad:''},actor);
  const base=get('察觉');
  const skillNames=[...Object.keys(TABLE_SKILLS),...Object.values(TABLE_ABILITIES).slice(0,6).map(v=>v+'豁免')];
  const trained=skillNames.map(skill=>skill.endsWith('豁免')?previewTable({...base.intent,skill,kind:'save'},actor):get(skill))
    .filter(r=>r.proficiency>0).map(r=>r.skill+' +'+r.proficiency);
  return <details className="rounded-lg border border-edge p-3">
    <summary className="text-god cursor-pointer">当前角色　Lv.{base.level}　熟练加值 +{base.proficiencyBonus}</summary>
    <div className="grid grid-cols-3 gap-2 my-3">{Object.values(TABLE_ABILITIES).slice(0,6).map(key=>{
      const r=get(key);
      return <div key={key}>{key} {r.score}（{r.modifier>=0?'+':''}{r.modifier}）</div>;
    })}</div>
    <p>已识别的训练　{trained.join('、')||'暂无'}</p>
    <p className="mt-2">感知默认沿用智力，可在技能或天赋效果中单列「感知值：14」。技能名称或效果可写「游说专精」「敏捷豁免熟练」。</p>
  </details>;
}
function TableFight({craft=false}:{craft?:boolean}){
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(ref.current)return (craft?mountCraftTable:mountFateTable)(ref.current,readStoryActor());},[craft]);
  return <div><p className="mb-2">{craft?'制作工坊':'战术桌'}读取当前角色面板。演练不写入角色存档，切换标签页会重置。</p><div ref={ref}/></div>;
}
export default function DiceManager(){
  const s=useDice(v=>v.settings);
  const history=useDice(v=>v.history);
  const update=useDice(v=>v.setSettings);
  const difficulty=useDice(v=>v.setDiffOverride);
  const [tab,setTab]=useState<'rules'|'trial'|'fight'|'craft'|'log'|'api'>('rules');
  const tabletop=s.tabletop&&s.mode==='d20';
  const enabled=s.enabled && s.autoMode;
  return <section className="space-y-4 text-sm text-slate-300 leading-relaxed">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-semibold text-slate-100 text-base">剧情检定 · 双卡 D20</h2>
      <LabLauncher/>
    </div>
    <Options value={tab} items={[['rules','规则'],['trial','角色试掷'],['fight','战术桌'],['craft','制作工坊'],['log','记录'],['api','接口']]} change={setTab}/>
    {tab==='trial' && (enabled?<Trial/>:<p>当前为纯剧情模式。开启剧情检定后可用当前角色试掷。</p>)}
    {tab==='craft'&&<TableFight craft/>}
    {tab==='fight'&&<TableFight/>}
    {tab==='log' && <div>{!history.length&&'尚无已提交的检定。'}{history.map(h=>h.table?<ReceiptView key={h.id} receipt={h.table}/>:
      <div className="py-2 border-b border-edge break-words" key={h.id}>
        <div className="text-god">{h.story?.outcome??h.level}　{h.dice.length?h.mode.toUpperCase()+' '+h.dice.join(' / '):'免掷'}　{h.actorName}</div>
        <p>{h.actionText}</p><p>{h.story?.consequence}</p>
      </div>)}</div>}
    {tab==='api'&&<><ApiRoutePicker routeKey="dice" fallbackHint="选择接口可启用 AI 行动分类。未配置检定接口时直接在本地识别。"/><p>AI 识别只使用指定的检定接口，不自动借用正文接口。所选接口都未启用或配置不全时，立即用本地规则。旧版单独配置的检定接口在未选择路由时仍生效。骰点和成败一律本地计算。</p></>}
    {tab==='rules'&&<>
      <Options items={[['table','双卡 D20'],['off','纯剧情'],['standard','智能检定'],['strict','严格跑团']] as const} value={!enabled?'off':tabletop?'table':s.strict?'strict':'standard'} change={v=>update({enabled:v!=='off',autoMode:v!=='off',strict:v==='strict',tabletop:v==='table',mode:v==='table'?'d20':s.mode})}/>
      <p>{!enabled?'当前不插入系统检定。要启用新规则，请点「双卡 D20」。':tabletop?'模型可提出行动与难度。选定行动后，前端掷骰并锁定结果。自然 20 大成功，自然 1 大失败，其余按总值达标判断。':s.strict?'未达标即失败。普通检定不把自然 1 和 20 视为必败或必成。':'提前约定了代价时，D20 差 1 至 3 点或百分骰差 1 至 15 点仍可达成目标，同时付出代价。'}</p>
      {enabled&&<>
        <div className="pt-3 border-t border-edge"><h3 className="mb-2 text-slate-100">如何识别事件</h3>
          <Options items={[['ai','AI 识别'],['frontend','本地识别']] as const} value={s.judgeMode==='frontend'?'frontend':'ai'} change={v=>update({judgeMode:v})}/>
          <p className="mt-2">{s.judgeMode==='frontend'?'按常见动作和情境词判断，不调用检定接口。':'在「接口」中指定可用的检定接口后，普通行动可能增加一次模型请求。未配置时直接在本地识别。'}</p>
        </div>
        {tabletop?<div className="grid gap-3 border-t border-edge pt-3">
          <Options items={[['manual','手动掷骰'],['auto','自动掷骰']] as const} value={s.tableManual?'manual':'auto'} change={v=>update({tableManual:v==='manual'})}/>
          <p>{s.tableManual?'先看 DC、成败后果和修正。可主动请求熟练协助或神导术，英雄激励只能替换一枚 D20。':'直接采用面板与情境修正，不自动花费激励或使用协助。'} 自动推进时直接结算。</p>
          <label className="flex items-center gap-2"><input type="checkbox" checked={!!s.luckyPair}
            onChange={e=>update({luckyPair:e.target.checked})}/>幸运护佑 · 双一重掷</label>
          <p>仅限单人剧情。主角幸运达到 15 且优劣势双骰都为 1 时，自动重掷这两枚一次。普通单骰和英雄激励不触发。</p>
          <p>无风险休整和日常互动直接跳过检定。实战的必中只绕过闪避，免疫、替身和免死仍分别判断。</p>
          <TrainingSheet/>
          <p>常规 DC 为 10 / 15 / 20 / 25 / 30。被动检定以 10 为基础，优劣势修正 ±5。长交涉每次只结算一个论点。</p>
          <p>战斗中的攻击和伤害由整卡战斗处理。想体验七档命中和层级压制，可打开战术桌。</p>
        </div>:<>
        <Options items={[['d20','D20 · 加值达标'],['d100','D100 · 低点通过']] as const} value={s.mode} change={v=>update({mode:v})}/>
        <p>只使用相关专长。优势和劣势互相抵消，纯力量对抗相差三阶可免掷。幸运只用于机遇类事件。</p>
        <label className="flex items-center gap-2"><input type="checkbox" checked={s.diceReview} onChange={e=>update({diceReview:e.target.checked})}/>写正文前确认判定结果</label>
        <label className="flex flex-wrap items-center gap-2">骰子动画<input type="range" min={0} max={2400} step={40} value={s.animMs} onChange={e=>update({animMs:Number(e.target.value)})}/>{s.animMs} ms</label>
        <details className="border-t border-edge pt-3">
          <summary className="cursor-pointer text-god">自定义难度</summary>
          <p className="my-2">每档可分别设置 D20 难度和 D100 基础成功率。</p>
          {DIFFICULTIES.map(d=>{
            const v=s.diffOverride?.[d]??DIFFICULTY_BASE[d];
            return <div key={d} className="flex flex-wrap items-center gap-2 py-1">
              <span className="w-20">{d}</span>
              <label>DC <input aria-label={d+' DC'} type="number" className={field+' w-16'} value={v.dc} min="1" max="50" onChange={e=>difficulty(d,{...v,dc:Math.max(1,Math.min(50,Math.round(+e.target.value)))})}/></label>
              <label><input aria-label={d+' 百分率'} type="number" className={field+' w-16'} value={v.rate} min="0" max="100" onChange={e=>difficulty(d,{...v,rate:Math.max(0,Math.min(100,Math.round(+e.target.value)))})}/> %</label>
              {s.diffOverride?.[d]&&<button className={ghost} onClick={()=>difficulty(d,null)}>恢复</button>}
            </div>;
          })}
        </details></> }
      </>}
    </>}
  </section>;
}
