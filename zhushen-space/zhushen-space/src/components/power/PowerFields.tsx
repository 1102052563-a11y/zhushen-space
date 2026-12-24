import type { ReactNode } from 'react';
import { useState } from 'react';
import { ATTR_LABEL, ATTR_KEYS } from '../../systems/attrBonus';
import { playerResourceMax } from '../../systems/playerVitals';
import type { PlayerAttrs } from '../../store/playerStore';
import type { CustomResource } from '../../store/resourceStore';
import type { PowerDraft, PowerForm } from '../../systems/powerRules';
import { powerId, blankForm } from '../../systems/powerRules';
import { useCharacters } from '../../store/characterStore';
import { STYLE_NAMES } from './PowerMeter';

export type EditorProps = { draft: PowerDraft; patch:(v: Partial<PowerDraft>)=>void };
type Ratio = Partial<PlayerAttrs>;

function Amount({label, value, change, min=0, max=99999999, hint='0'}:{
  label:string; value?:number; change:(n:number)=>void; min?:number; max?:number; hint?:string;
}) {
  return <label>{label}<input type="number" min={min} max={max} value={value||''} placeholder={hint}
    onChange={e=>change(Math.min(max,Math.max(min,Math.trunc(e.currentTarget.valueAsNumber||0))))}/></label>;
}
function RatioGrid({value,change,kind}:{ value?:Ratio;change:(v?:Ratio)=>void;kind?:'hp'|'ep' }) {
  const empty=!Object.keys(value??{}).length;
  return <div className="pow-ratio">{ATTR_KEYS.map(k=><label key={k}>{ATTR_LABEL[k]}
    <input type="number" min={0} max={100000} step="any" value={value?.[k]??''}
      placeholder={empty&&kind==='hp'&&k==='con'?'20':empty&&kind==='ep'&&k==='int'?'15':'0'}
      onChange={e=>{
        const copy={...value};
        if(!e.target.value)delete copy[k];else copy[k]=Math.min(100000,Math.max(0,e.target.valueAsNumber||0));
        change(Object.keys(copy).length?copy:undefined);
      }}/></label>)}</div>;
}
function Check({value,label,change,disabled}:{value:boolean;label:string;change:(v:boolean)=>void;disabled?:boolean}){
  return <label className="pow-check"><input type="checkbox" checked={value} disabled={disabled}
    onChange={e=>change(e.currentTarget.checked)}/>{label}</label>;
}
function Pools({rows}:{rows:CustomResource[]}) {
  return <>{rows.map((r,i)=><option key={r.id} value={r.id}>{r.name.trim()||'未命名 · '+(i+1)}</option>)}</>;
}
function Remove({label,confirm,reason}:{label:string;confirm:()=>void;reason?:string}) {
  const [ask,setAsk]=useState(false);
  return <div className="pow-row">
    {ask ? <><small>{reason||'保存设置后生效'}</small>
      <button type="button" onClick={()=>setAsk(false)}>取消</button>
      {!reason&&<button type="button" className="pow-danger" onClick={confirm}>确认移除</button>}</>:
      <button type="button" className="pow-quiet" onClick={()=>setAsk(true)}>移除{label}</button>}
  </div>;
}
function Entry({title,sub,children,open}:{title:string;sub:string;children:ReactNode;open:boolean}){
  return <details className="pow-entry" open={open||undefined}>
    <summary><b>{title}</b><small>{sub}</small></summary><div className="pow-inset">{children}</div>
  </details>;
}

export function ResourcesEditor({draft:d,patch}:EditorProps) {
  const [newId,focus]=useState('');
  const {bars}=d;
  const editBar=(v:Partial<typeof bars>)=>patch({bars:{...bars,...v}});
  return <>
    <label>体系名称（选填）<input maxLength={24} value={d.name??''} placeholder="由你命名" onChange={e=>patch({name:e.target.value})}/></label>
    <h3>生命和蓝量</h3>
    <div className="pow-grid">{(['hp','ep'] as const).map(k=>
      <label key={k}>{k==='hp'?'血条名称':'蓝条名称'}
        <input maxLength={24} placeholder="留空沿用默认" value={bars[k==='hp'?'hpLabel':'epLabel']??''}
          onChange={e=>editBar(k==='hp'?{hpLabel:e.target.value}:{epLabel:e.target.value})}/>
      </label>)}</div>
    <details className="pow-entry">
      <summary><b>六维转化系数</b><small>上限计算</small></summary>
      <div className="pow-inset">
        <small>每点属性增加的上限。自定义后空格按 0 计算，全部清空恢复默认。真实属性倍率沿用原规则。</small>
        <b>HP</b><RatioGrid kind="hp" value={bars.hpRatio} change={hpRatio=>editBar({hpRatio})}/>
        <b>EP</b><RatioGrid kind="ep" value={bars.epRatio} change={epRatio=>editBar({epRatio})}/>
        <button type="button" onClick={()=>editBar({hpRatio:undefined,epRatio:undefined})}>恢复默认系数</button>
      </div>
    </details>
    <h3>独立能量 <small>{d.resources.length} 条</small></h3>
    {d.resources.map((r,i)=>{
      const edit=(v:Partial<CustomResource>)=>patch({resources:d.resources.map(b=>b.id===r.id?{...b,...v}:b)});
      const linked=d.forms.filter(f=>f.fuel===r.id).length;
      const skills=d.links.filter(l=>l.fuel===r.id).length;
      const max=playerResourceMax(r);
      return <Entry key={r.id} title={r.name||'填写名称 · '+(i+1)} sub={r.cur+' / '+max} open={newId===r.id}>
        <div className="pow-grid">
          <label>能量名称<input maxLength={24} value={r.name} placeholder="由你命名" onChange={e=>edit({name:e.target.value})}/></label>
          <label>颜色<input type="color" value={r.tint??'#2ccab2'} onChange={e=>edit({tint:e.target.value})}/></label>
          <Amount label="当前值" value={r.cur} change={cur=>edit({cur})}/>
          {r.maxFormula?<label>计算上限<output>{max}</output></label>:
            <Amount label="固定上限" value={r.max} change={num=>edit({max:num})}/>}
        </div>
        <Check label="按六维计算上限" value={!!r.maxFormula} change={v=>edit({maxFormula:v?{int:15}:undefined})}/>
        {r.maxFormula&&<RatioGrid value={r.maxFormula} change={v=>edit({maxFormula:v??{}})}/>}
        <label>用途与变化条件<textarea rows={2} maxLength={300} value={r.desc??''} onChange={e=>edit({desc:e.target.value})}/></label>
        <div className="pow-row"><Check label="让正文知道此条" value={r.inject!==false} change={inject=>edit({inject})}/>
        <Check label="仅本地结算" value={!!r.localOnly||!!r.perStory} disabled={!!r.perStory} change={localOnly=>edit({localOnly})}/></div>
        <small>形态使用中的能量和设置了每轮变化的能量自动只读，避免模型重复扣加。负数表示消耗。</small>
        <div className="pow-grid">
          <Amount label="每轮剧情" min={-9999999} value={r.perStory} change={perStory=>edit({perStory})}/>
          {([['onAttack','主动攻击'],['onHitTaken','受到伤害'],['onKill','每次击杀'],['onTurn','每次出手']] as const).map(([key,label])=>
            <Amount key={key} label={label} min={-9999999} value={r.combat?.[key]} change={v=>edit({combat:{...r.combat,[key]:v}})}/>)}
          <Check label="每战归零" value={!!r.combat?.resetEachBattle} change={v=>edit({combat:{...r.combat,resetEachBattle:v}})}/>
        </div>
        <Remove label="能量条" reason={linked||skills?'请先解绑关联的 '+linked+' 个形态和 '+skills+' 个技能。':undefined}
          confirm={()=>patch({resources:d.resources.filter(x=>x.id!==r.id)})}/>
      </Entry>;
    })}
    <button type="button" className="pow-add" onClick={()=>{
      const id=powerId('r');focus(id);
      patch({resources:[...d.resources,{id,name:'',max:100,cur:0,inject:true,localOnly:true}]});
    }}>＋ 添加能量条</button>
  </>;
}

export function FormsEditor({draft:d,patch}:EditorProps){
  const [created,focus]=useState('');
  return <>
    <h3>形态与触发 <small>{d.forms.length} 个</small></h3>
    <small>同一时间只能开启一个形态。多个条件同时满足时，按列表顺序开启第一个。自动检查在行动结算后执行。</small>
    {d.forms.map((f,i)=>{
      const heat=f.mode==='heat';
      const edit=(v:Partial<PowerForm>)=>patch({forms:d.forms.map(item=>item.id===f.id?{...item,...v}:item)});
      return <Entry key={f.id} title={f.name||'填写名称 · '+(i+1)} open={created===f.id} sub={(heat?'累积':'消耗')+' · '+(f.trigger==='manual'?'手动':'自动')}>
        <div className="pow-grid">
          <label>形态名称<input maxLength={24} placeholder="由你命名" value={f.name} onChange={e=>edit({name:e.target.value})}/></label>
          <label>使用能量<select value={f.fuel} onChange={e=>edit({fuel:e.target.value,mode:e.target.value.startsWith('@')?'spend':f.mode})}>
            <Pools rows={d.resources}/><option value="@ep">{d.bars.epLabel?.trim()||'蓝量 EP'}</option><option value="@hp">{d.bars.hpLabel?.trim()||'生命 HP'}</option>
          </select></label>
          <label>运行方式<select value={f.mode} onChange={e=>edit({mode:e.target.value as PowerForm['mode'],gate:0,trigger:'manual'})}>
            <option value="spend">{f.fuel==='@hp'?'消耗至 1 解除':'消耗型'}</option>{!f.fuel.startsWith('@')&&<option value="heat">累积至满解除</option>}
          </select></label>
          <label>开启方式<select value={f.trigger} onChange={e=>edit({trigger:e.target.value as PowerForm['trigger']})}>
            <option value="manual">手动</option>{!heat&&<option value="ready">能量达标</option>}<option value="injury">低生命</option>
          </select></label>
          {f.trigger==='injury'&&<Amount label="生命不高于 (%)" max={100} value={f.hpBelow} change={hpBelow=>edit({hpBelow})}/>}
          {!heat&&<Amount label="开启门槛" value={f.gate} change={gate=>edit({gate})}/>}
          <Amount label={heat?'启动增加':'启动消耗'} value={f.cost} change={cost=>edit({cost})}/>
          <Amount label={heat?'每次增加':'每次维持消耗'} value={f.upkeep} change={upkeep=>edit({upkeep})}/>
          <label>计时依据<select value={f.clock} onChange={e=>edit({clock:e.target.value as PowerForm['clock']})}>
            <option value="both">战斗出手及剧情回合</option><option value="combat">仅战斗出手</option><option value="story">仅剧情回合</option>
          </select></label>
          <Amount label="持续次数" value={f.duration} hint="不限" change={duration=>edit({duration})}/>
          <Amount label="解除后冷却次数" value={f.cooldown} change={cooldown=>edit({cooldown})}/>
          <Amount label="攻击加成 (%)" max={300} value={f.attackPct} change={attackPct=>edit({attackPct})}/>
          <Amount label="防御加成 (%)" max={300} value={f.defensePct} change={defensePct=>edit({defensePct})}/>
        </div>
        {f.fuel==='@hp'&&<small>启动和维持最多扣到 1 点生命。受到的伤害正常结算。</small>}
        <small>攻防在单机战斗生效。持续与冷却共用计时依据，持续填 0 可一直维持。</small>
        <label>形态专属条样式<select value={f.styleId??''} onChange={e=>edit({styleId:e.target.value===''?undefined:Number(e.target.value)})}>
          <option value="">跟随当前样式</option>{STYLE_NAMES.map((s,j)=><option key={s} value={j}>{s}</option>)}
        </select></label>
        <label>临时外观与表现<textarea value={f.appearance} rows={2} maxLength={120} placeholder="仅形态启用时提供给正文"
          onChange={e=>edit({appearance:e.target.value})}/></label>
        <div className="pow-row">{i>0&&<button type="button" onClick={()=>{
          const forms=[...d.forms];[forms[i-1],forms[i]]=[forms[i],forms[i-1]];patch({forms});
        }}>上移</button>}
        <Remove label="形态" confirm={()=>patch({forms:d.forms.filter(x=>x.id!==f.id)})}/></div>
      </Entry>;
    })}
    <button type="button" className="pow-add" onClick={()=>{
        const f=blankForm(d.resources[0]?.id??'@ep');focus(f.id);patch({forms:[...d.forms,f]});
      }}>＋ 添加形态</button>
  </>;
}

export function LinksEditor({draft:d,patch}:EditorProps){
  const skills=useCharacters(s=>s.characters.B1?.skills)?.filter(s=>!/被动/.test(s.skillType??''))??[];
  return <>
    <h3>技能关联 <small>{skills.length} 项</small></h3>
    {!skills.length?<div className="pow-note">获得主动技能后，可在这里绑定消耗和限定形态。</div>:
      <small>勾选形态后，技能仅在勾选的形态下可用。全不选则不限形态。战斗门槛只检查，施放时按实际消耗扣除。</small>}
    {skills.map(sk=>{
      const l=d.links.find(item=>item.skill===sk.id);
      const other=d.links.filter(item=>item.skill!==sk.id);
      return <Entry key={sk.id} title={sk.name} open={false} sub={d.resources.find(r=>r.id===l?.fuel)?.name||'无额外消耗'}>
        <label>额外能量<select value={l?.fuel??''} onChange={e=>patch({links:e.target.value?[...other,{skill:sk.id,fuel:e.target.value,cost:0,gate:0}]:other})}>
          <option value="">不绑定</option><Pools rows={d.resources}/>
        </select></label>
        {l&&<div className="pow-grid">
          <Amount label="施放门槛" value={l.gate} change={gate=>patch({links:[...other,{...l,gate}]})}/>
          <Amount label="每次消耗" value={l.cost} change={cost=>patch({links:[...other,{...l,cost}]})}/>
        </div>}
        <div className="pow-row">{d.forms.map((f,i)=><Check key={f.id} label={f.name||'待命名 · '+(i+1)} value={f.skills.includes(sk.id)}
          change={on=>patch({forms:d.forms.map(b=>b.id!==f.id?b:{...b,skills:on?[...b.skills,sk.id]:b.skills.filter(x=>x!==sk.id)})})}/>)}</div>
      </Entry>;
    })}
  </>;
}
