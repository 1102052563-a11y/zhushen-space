import { mountCraftTable } from './craftTable';
import { useEffect, useRef, useState } from 'react';
import TablePanel, { ReceiptView } from './components/TablePanel';
import { mountFateTable } from './fateTable';
import { detectStoryIntents } from './systems/storyIntent';
import { lockedVerdict, type Receipt, type TablePlan } from './systems/tableDesk';
import { TABLE_SKILLS, TABLE_ABILITIES, tableSkill, type TalkState, type Ability } from './systems/tableRules';
import type { StoryActor, StoryIntent } from './systems/storyTypes';
import './dualLab.css';

const tests=[
  ['潜入','夜雨中的哨塔','守卫在桥头巡逻，暴雨掩盖了脚步声。','我借雨声掩护潜行绕过守卫'],
  ['开锁','档案馆的暗门','暗门上装有一把精密铜锁，巡卫十分钟后会折返。','我用开锁工具撬开门锁'],
  ['豁免','地窖的瘴气','地窖涌出浓雾，离出口还剩几步。','我屏住呼吸穿过毒雾'],
  ['短交涉','码头的开价','卖家有权改价。手里的低价单来自另一家商行。','我向商人砍价'],
  ['被动','无光的回廊','蜡烛熄灭，守卫躲在拐角。','被动察觉拐角的埋伏'],
  ['免掷','持钥入内','你有一把匹配的钥匙，门外无人看守。','我用钥匙开门'],
  ['不可能','天上的月亮','你站在海边，手边没有魔法物品。','我徒手摘下月亮'],
  ['战斗','城门交锋','敌人已经拔剑，双方明确交战。','我向敌人挥剑攻击'],
];
const people=[
  {name:'伊岚',role:'主角',pool:'P',scores:[10,16,12,14,13,14],skills:['隐匿','巧手','游说','调查','敏捷豁免']},
  {name:'洛恩',role:'队友',pool:'A',scores:[12,14,14,12,16,10],skills:['隐匿','察觉','医药','神导术','感知豁免']},
  {name:'卫兵',role:'环境',pool:'E',scores:[14,12,16,10,12,9],skills:['运动','察觉','体质豁免']},
] as const;
const abilities=Object.keys(TABLE_ABILITIES).slice(0,6) as Ability[];
const byId=(i:number)=>people[i];
const actorFor=(i:number,level:number,values:number[]):StoryActor=>{
  const [str,agi,con,int,,cha]=values;
  return {level,tier:'一阶',attrs:{str,agi,con,int,cha,luck:10},features:byId(i).skills.map(name=>({name,type:'skill'}))};
};
const startTalk:TalkState={interest:2,patience:3,motive:'保护领民',taboo:'威胁领地'};
const points=['承诺保护领民，先撤离河岸村庄','交出敌军行军图，证明威胁迫在眉睫','拿出行会担保，承诺共担军粮','以两座哨所换取援军','以威胁领地为筹码，逼他就范'];
const skillIntent=(skill:string,action:string):StoryIntent=>{
  const save=skill.endsWith('豁免');
  const ability=save?abilities.find(k=>TABLE_ABILITIES[k]+'豁免'===skill):TABLE_SKILLS[skill as keyof typeof TABLE_SKILLS];
  return {action,skill,kind:save?'save':'check',attr:ability==='wis'?'int':ability==='dex'?'agi':ability??'int',difficulty:'普通',
    good:save?'抵御眼前的威胁':'达成当前行动的直接目标',bad:save?'承受本次危险的后果':'目标未达成，错失本次机会',reason:'按手动指定的行动类型检定'};
};
function Masthead(){
  return <header className="dl-head">
    <svg aria-hidden="true" viewBox="0 0 540 150" preserveAspectRatio="xMaxYMax meet">
      <defs>
        <linearGradient id="ridge" x2="0" y2="1"><stop stopColor="#658998"/><stop offset="1" stopColor="#203a4c"/></linearGradient>
        <radialGradient id="halo"><stop stopColor="#fbce86" stopOpacity=".25"/><stop offset="1" stopColor="#fcda99" stopOpacity="0"/></radialGradient>
      </defs>
      <circle cx="340" cy="70" r="84" fill="url(#halo)"/>
      <g stroke="#f9d595" fill="none"><circle cx="340" cy="70" r="51" opacity=".26"/><circle cx="340" cy="70" r="45" opacity=".16"/><circle cx="340" cy="70" r="28" fill="#eace99"/></g>
      <path fill="url(#ridge)" d="M60 149 180 85 208 94 278 45 300 67 310 65 340 90 373 69 419 98 500 48 540 84V150Z"/>
      <path fill="#bed4ce" opacity=".73" d="m231 78 47-33 22 22 10-2 30 25-38-18 4 7-31-28-9 19 1-11Zm230-5 39-25 30 28-31-19 3 9-10-8Z"/>
      <path fill="#203b4e" d="M0 150 144 122 189 129 245 87 262 100 279 94 310 117 383 90 450 103 540 70V150Z"/>
      <path fill="#102331" d="M0 150 158 142 231 121 289 138 370 118 390 95 399 94 399 57 391 58 404 29 417 58 410 56 411 79 419 79 419 40 412 42 425 8 438 42 432 40 432 68 439 68 447 49 456 68 453 68 453 97 511 112 540 88V150Z"/>
      <path stroke="#edce91" strokeWidth="2" d="M405 63v8m20-26v9m0 10v10m22-1v6"/>
      <path fill="#0a1721" d="M150 150 323 139 368 127 387 131 445 104 463 110 540 94V150Z"/>
      {Array.from({length:30},(_,i)=><circle key={i} cx={100+(i*79)%435} cy={5+(i*43)%65} r={i%4===0?1.2:.7} fill="#f6e4bf" opacity=".7"/>)}
    </svg>
    <div><div className="dl-kicker">TRAVELLER'S JOURNAL　/　D20</div><h1>旅途手记</h1><p>双卡 D20　·　检定演练场</p></div>
  </header>;
}
function Extra({battle}:{battle:boolean}){
  const box=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(box.current)return (battle?mountFateTable:mountCraftTable)(box.current);},[battle]);
  return <div ref={box}/>;
}
function Track({name,n,max}:{name:string;n:number;max:number}){
  return <div className="dl-track">{name} <b>{n}/{max}</b><div>{Array.from({length:max},(_,i)=><i key={i} className={i<n?'on':''}/>)}</div></div>;
}
const tabs=['冒险检定','长交涉','战术桌','制作工坊'];
export default function DualLab(){
  const [tab,setTab]=useState(0);
  const [example,choose]=useState(0);
  const [scene,setScene]=useState(tests[0][2]);
  const [action,setAction]=useState(tests[0][3]);
  const [who,selectWho]=useState(0);
  const [values,setValues]=useState<number[]>([...people[0].scores]);
  const [level,setLevel]=useState(5);
  const [ability,setAbility]=useState('');
  const [trained,setTrained]=useState('');
  const [dc,setDC]=useState(0);
  const [edge,setEdge]=useState('');
  const [revision,refresh]=useState(0);
  const [log,record]=useState<Receipt[][]>([]);
  const [negotiation,advance]=useState<Receipt[]>([]);
  const [arg,propose]=useState(points[0]);
  const [copied,copy]=useState(false);
  const social=tab===1;
  const human=byId(who);
  const actor=actorFor(who,level,values);
  const last=negotiation.at(-1)?.result.social;
  const talk=last?.after??startTalk;
  const used=negotiation.map(r=>r.point);
  const spent=log.some(turn=>turn.some(c=>c.inspiration));
  const guess=detectStoryIntents(action,scene);
  const free=ability&&action.trim()&&(!guess.length||['check','save'].includes(guess[0].kind));
  const intents:StoryIntent[]=social?[{...skillIntent('游说','与领主谈判，请求出兵。'+arg.trim()),target:'北境领主'}]:
    free?[skillIntent(ability,action)]:guess;
  const plans:TablePlan[]=intents.filter(t=>t.kind!=='external').map(entry=>{
    const {skill}=tableSkill(entry);
    const supported=entry.kind==='check'&&skill in TABLE_SKILLS&&!/^被动/.test(entry.skill);
    const helper=people.find(a=>supported&&a!==human&&a.pool!=='E'&&a.skills.some(k=>k===skill));
    const intent={...entry,pool:human.pool};
    if(!social&&edge){
      intent.advantage=edge==='adv'?'指定有利条件':undefined;
      intent.disadvantage=edge==='dis'?'指定不利条件':undefined;
    }
    return {intent,actor,name:human.name,source:'local',actorKey:'lab',inspiration:!spent&&who===0,
      options:{scores:{wis:values[4]},dc:social?15:dc||undefined,
        proficient:!social&&trained?trained!=='no':undefined,expertise:!social&&trained?trained==='expert':undefined,
        talk:social?talk:undefined,social:social?'long':undefined},
      point:social?arg.trim():undefined,helper:who<2?helper?.name:undefined,guide:supported&&who<2?'洛恩':undefined};
  });
  function reset(){refresh(x=>x+1);copy(false);}
  function pick(i:number){choose(i);setScene(tests[i][2]);setAction(tests[i][3]);setAbility('');setDC(0);setEdge('');setTrained('');reset();}
  function changeWho(i:number){selectWho(i);setValues([...byId(i).scores]);reset();}
  function commit(receipts:Receipt[]){
    record([receipts,...log]);
    if(social){
      advance([...negotiation,...receipts]);
      propose(points.find(x=>x!==arg.trim()&&!used.includes(x))??'');
    }
    reset();
  }
  function switchTab(i:number){if(tab===i)return;if(i===1&&who===2)changeWho(0);setTab(i);reset();}
  async function copyReport(){
    try{await navigator.clipboard.writeText(lockedVerdict(log[0]));copy(true);}catch{copy(false);}
  }
  return <div className="dl-shell">
    <Masthead/>
    <nav className="dl-nav">{tabs.map((title,i)=><button key={i} aria-pressed={i===tab} onClick={()=>switchTab(i)}>{title}</button>)}</nav>
    {tab>=2?<Extra battle={tab===2}/>:<>
      <main className="dl-layout">
        <section className="dl-sheet">
          {social?<><div className="dl-kicker">北境议会　/　论点 {negotiation.length+1}</div>
            <h2>说服领主派出援军</h2>
            <p>河岸村庄遭袭，领主仍在犹豫。每轮只提交一个新理由，耐心耗尽后按兴趣决定是否出兵。</p>
            <div className="dl-tracks"><Track name="兴趣" n={talk.interest} max={5}/><Track name="耐心" n={talk.patience} max={3}/></div>
            <div className="dl-args">{points.map(x=><button key={x} disabled={used.includes(x)||!!last?.ending} aria-pressed={arg===x} onClick={()=>propose(x)}>{x}</button>)}</div>
            <label className="dl-field">本轮论点<input value={arg} maxLength={140} disabled={!!last?.ending} onChange={e=>propose(e.target.value)}/></label>
            <details><summary>查看领主的动机和底线</summary><p>提到「{talk.motive}」获得优势。用「{talk.taboo}」相逼直接触发严重失败。</p></details>
            <button className="dl-link" onClick={()=>{advance([]);propose(points[0]);reset();}}>重新开始交涉</button>
          </>:<>
            <div className="dl-kicker">第 {String(example+1).padStart(2,'0')} 幕　/　选择情境</div>
            <h2>{tests[example][1]}</h2>
            <div className="dl-examples">{tests.map(([title],i)=><button key={title} aria-pressed={example===i} onClick={()=>pick(i)}>{title}</button>)}</div>
            <label className="dl-field">现场条件<textarea rows={2} value={scene} maxLength={600} onChange={e=>setScene(e.target.value)}/></label>
            <label className="dl-field">尝试的行动<input value={action} maxLength={250} onChange={e=>setAction(e.target.value)}/></label>
          </>}
          <div className="dl-people">{people.map((person,i)=>i===2&&social?null:<button key={i} onClick={()=>changeWho(i)} aria-pressed={i===who}>
            <b>{person.pool}</b><span>{person.name}<small>{person.role}</small></span>
          </button>)}</div>
          <details><summary>调整角色{!social&&'与检定条件'}　·　Lv.{level}</summary>
            <p>熟练项与能力　{human.skills.join('、')}</p>
            <div className="dl-attrs">{abilities.map((k,i)=><label key={k}>{TABLE_ABILITIES[k]}
              <input type="number" min="1" max="30" value={values[i]} onChange={e=>setValues(values.map((n,j)=>j===i?Math.min(30,Math.max(1,+e.target.value)):n))}/>
            </label>)}</div>
            <div className="dl-options">
              <label>等级<select value={level} onChange={e=>setLevel(+e.target.value)}>{Array.from({length:20},(_,i)=><option key={i}>{i+1}</option>)}</select></label>
              {!social&&<>
                <label>技能或豁免<select value={ability} onChange={e=>setAbility(e.target.value)}><option value="">自动识别</option>{[...Object.keys(TABLE_SKILLS),...abilities.map(k=>TABLE_ABILITIES[k]+'豁免')].map(x=><option key={x}>{x}</option>)}</select></label>
                <label>难度<select value={dc} onChange={e=>setDC(+e.target.value)}><option value="0">按情境</option>{Array.from({length:26},(_,i)=><option key={i} value={i+5}>DC {i+5}</option>)}</select></label>
                <label>训练<select value={trained} onChange={e=>setTrained(e.target.value)}><option value="">按角色</option><option value="no">未熟练</option><option value="yes">熟练</option><option value="expert">专精</option></select></label>
                <label>掷法<select value={edge} onChange={e=>setEdge(e.target.value)}><option value="">按情境</option><option value="norm">普通</option><option value="adv">优势</option><option value="dis">劣势</option></select></label>
              </>}
            </div>
          </details>
        </section>
        <section className="dl-side">
          <div className="dl-headline"><span className="dl-kicker">裁决台</span><small>{human.pool} 池　·　{who===0?(spent?'激励已用':'英雄激励 × 1'):'独立取骰'}</small></div>
          {social&&last?.ending?<div className="dl-sheet"><h2>交涉结束</h2><p>{last.ending}</p></div>:
            social&&(!arg.trim()||used.includes(arg.trim()))?<p>请选择新的论点。</p>:
            plans.length?<TablePanel key={JSON.stringify([plans,revision])} plans={plans} confirmLabel={social?'提交论点':'记录本次结果'} onConfirm={commit}/>:
            <div className="dl-sheet"><h2>{intents.length?'交给战斗或制作系统':'无需剧情掷骰'}</h2>
              <p>{intents[0]?.reason||'日常行动可以直接继续。若行动有风险但未被识别，可在角色设置中手动指定技能。'}</p>
              {intents.length>0&&<button className="dl-link" onClick={()=>switchTab(intents[0].reason.includes('制作')?3:2)}>进入对应演练 →</button>}</div>}
          <details className="dl-rule"><summary>查看裁决规则</summary>
            <p>主动检定用 D20 加属性调整值和相关熟练加值，对比 DC。自然 1 和 20 优先。被动检定以 10 代替骰点，优势加 5，劣势减 5。</p>
            <p>协助者须熟练，神导术额外投 D4。同一名队友不能同时做两件事。人类可用一次激励替换任一 D20。</p>
            <p>短交涉较 DC 高出或低于至少 5 点进入大胜或严重失败。长交涉大胜不减耐心，严重失败消耗两点耐心并降低兴趣。</p>
          </details>
          {who===0&&spent&&<button className="dl-link" onClick={()=>{record([]);advance([]);propose(points[0]);reset();}}>开始新冒险，清空记录并恢复激励</button>}
        </section>
      </main>
      {!!log.length&&<section className="dl-log"><div className="dl-headline"><h2>行程记录 · {log.length}</h2>
        <button className="dl-link" onClick={copyReport}>{copied?'已复制':'复制最近裁决'}</button></div>
        <details><summary>查看最近裁决原文</summary><pre>{lockedVerdict(log[0])}</pre></details>
        {log.slice(0,12).map((turn,i)=><details key={log.length-i}><summary>第 {log.length-i} 次　{turn.map(x=>x.name+' · '+x.result.intent.action+'　'+x.result.outcome).join(' / ')}</summary>
          {turn.map((c,j)=><ReceiptView receipt={c} key={j}/>)}</details>)}</section>}
    </>}
    <footer>演练数据仅在本页保留　·　不连接模型，不写入整卡存档</footer>
  </div>;
}
