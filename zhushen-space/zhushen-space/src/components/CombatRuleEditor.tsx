import {useEffect,useMemo,useRef,useState} from 'react';
import {useCharacters} from '../store/characterStore';
import {useNpc} from '../store/npcStore';
import {useCombat} from '../store/combatStore';
import {readSpecial, isPassiveAbility} from '../systems/combatSpecial';
import {describeRule} from '../systems/combatRuleParser';
import {checkProposal,saveBinding,ruleRequest,type Binding} from '../systems/combatRuleBinding';
import {combatChain} from '../systems/combatHelpers';
import {apiChatFallback} from '../systems/apiChat';

const control='rounded-md border border-slate-600 bg-slate-950/60 px-2.5 py-2 text-sm text-slate-200 disabled:opacity-50';
function AbilityForm({entry}:{entry:Binding}){
  const {item,mode}=entry;
  const current=readSpecial(item,mode);
  const [draft,edit]=useState('');
  const [note,notify]=useState('');
  const [busy,send]=useState(false);
  const active=useCombat(s=>s.battle.active);
  const proposal=checkProposal(draft,mode);
  const request=useRef<AbortController | null>(null);
  useEffect(()=>()=>{request.current?.abort();},[]);
  function apply(reset=false){
    try{
      saveBinding(entry,reset?undefined:proposal.rules);
      edit(''); notify(reset?'已恢复原规则。':'已保存，下场独立战斗生效。');
    }catch(e){notify(e instanceof Error?e.message:'规则未保存。');}
  }
  async function suggest(){
    const chain=combatChain();
    if(!chain.length){notify('请先配置战斗文字接口，或直接填写规则。');return;}
    const controller=new AbortController();
    request.current=controller;
    send(true);notify('');
    try{
      const payload={name:item.name,mode,effect:item.effect,description:item.desc,
        cost:'cost' in item?item.cost:undefined, cooldown:'cooldown' in item?item.cooldown:undefined,
        damage:'damage' in item?item.damage:undefined, target:'target' in item?item.target:undefined};
      const {content}=await apiChatFallback(chain,[{role:'system',content:ruleRequest},{role:'user',content:JSON.stringify(payload)}],
        {label:'战斗 · 能力规则',reviewTask:'combatBinding',signal:controller.signal,timeoutMs:45000});
      if(controller.signal.aborted)return;
      const result=checkProposal(content,mode,true);
      if(result.pending || !result.rules.length)notify('未得到可用的规则，请手动补充。');
      else{edit(JSON.stringify({rules:result.rules}));notify('已校验建议，请对照原文后再保存。');}
    }catch{if(!controller.signal.aborted)notify('未取得建议，可以手动填写。');}
    finally{send(false);}
  }
  return <div className="space-y-2 text-xs leading-relaxed">
    <p className="text-slate-300">{item.effect || item.desc || '暂无能力描述'}</p>
    {'target' in item && item.target && <p className="text-slate-300">目标　{item.target}</p>}
    {'damage' in item && item.damage && <p className="text-slate-300">伤害　{item.damage}</p>}
    <p className="text-amber-200">{item.duelRules?'手动设置':'当前判定'}　{current.pending ? '待适配 · '+current.pending :
      current.rules.map(describeRule).join('。') || '使用常规战斗效果'}</p>
    <textarea className={control+' w-full'} rows={3} aria-label="新的战斗规则" value={draft} maxLength={4096}
      disabled={active||busy} onChange={e=>{edit(e.target.value);notify('');}}
      placeholder={mode==='active'?'例如，消耗10%最大生命，恢复20%最大法力':'例如，每场战斗首次受到致命伤害时保留1点生命'}/>
    {draft && <p className={proposal.pending?'text-amber-200':'text-cyan-200'}>{proposal.pending||proposal.rules.map(describeRule).join('。')}</p>}
    <p className="text-slate-400">手动填写可离线完成。「AI 解析」会把所选能力的名称、描述、类型、效果、消耗、冷却、目标和伤害发给已配置的战斗文字接口。建议需核对后保存。</p>
    <div className="flex flex-wrap gap-2">
      <button className={control} type="button" onClick={suggest} disabled={active||busy}>{busy?'解析中…':'AI 解析'}</button>
      <button type="button" className={control+' border-cyan-600'} onClick={()=>apply()} disabled={active||busy||!!proposal.pending||!proposal.rules.length}>保存战斗规则</button>
      {item.duelRules && <button className={control} type="button" onClick={()=>apply(true)} disabled={active||busy}>恢复原规则</button>}
    </div>
    {(note || active) && <p role="status" className="text-cyan-200">{active?'战斗进行中，结束后可以编辑。':note}</p>}
  </div>;
}
function Picker(){
  const characters=useCharacters(s=>s.characters);
  const npcs=useNpc(s=>s.npcs);
  const [owner,select]=useState('B1');
  const [index,choose]=useState(0);
  const row=characters[owner];
  const list=useMemo<Binding[]>(()=>[
    ...(row?.skills??[]).map(item=>({owner,item,slot:'skills' as const,mode:isPassiveAbility(item)?'passive' as const:'active' as const})),
    ...(row?.traits??[]).map(item=>({owner,item,slot:'traits' as const,mode:'passive' as const})),
  ],[row,owner]);
  const entry=list[index];
  return <div className="space-y-3 mt-3">
    <p className="text-xs leading-relaxed text-slate-400">为旧档技能和天赋补充特殊规则。手动设置会替代该能力的常规出招效果，原文保留，可随时恢复。</p>
    <select className={control+' w-full'} aria-label="配置角色" value={owner} onChange={e=>{select(e.target.value);choose(0);}}>
      <option value="B1">主角</option>
      {Object.keys(characters).filter(id=>id!=='B1'&&npcs[id]).map(id=><option key={id} value={id}>{npcs[id].name} · {id}</option>)}
    </select>
    {list.length?<select className={control+' w-full'} aria-label="技能或天赋" value={index} onChange={e=>choose(Number(e.target.value))}>
      {list.map(({item,mode,slot},i)=><option key={i} value={i}>{slot==='traits'?'天赋':mode==='active'?'主动':'被动'} · {item.name}
        {item.duelRules?'（已设置）':readSpecial(item,mode).pending?'（待适配）':''}</option>)}
    </select>:<p className="text-xs">该角色暂无技能或天赋，请选择其他角色。</p>}
    {entry && <AbilityForm key={owner+'-'+index+'-'+entry.item.name} entry={entry}/>}
  </div>;
}

export default function CombatRuleEditor(){
  const [open,toggle]=useState(false);
  return <details className="rounded-lg border border-edge bg-panel/60 p-4" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary className="cursor-pointer text-sm text-cyan-200">特殊能力 · 旧档适配</summary>
    {open && <Picker/>}
  </details>;
}
