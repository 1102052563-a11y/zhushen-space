import {useWorldRecord} from '../store/worldRecordStore';
import {useMisc} from '../store/miscStore';
import {narrativeEventView} from './worldEvent';
import {sameWorld} from './worldScope';
import type {captureTurnValues} from './turnChanges';
import type {SourceChange} from './worldSource';
import {observedImpact,unconfirmedImpact} from './worldImpactEvidence';

export type Cause = {key:string;turn:number;label:string;change:number;alarm:number;identified:boolean;total:number;};
export type Will = {stability:number;alert:number;identified:boolean;seen:string[];history:Cause[]};
type Snap = ReturnType<typeof captureTurnValues>;
export function peaceful():Will {return {stability:100,alert:0,identified:false,seen:[],history:[]};}
export function stage(value:number) {
  return value>100?'世界眷顾':value>=90?'平衡':value>=75?'意志侧目':value>=55?'定向排异':
    value>=35?'强敌围猎':value>=15?'免疫风暴':'位面坍缩';
}

const clamp=(n:number,max:number)=>Math.min(max,Math.max(0,n));
export function advance(w:Will, f:Omit<Cause,'total'>):Will {
  if(w.seen.includes(f.key))return w;
  const stability=clamp(w.stability+f.change,120);
  const alert=clamp(w.alert+f.alarm,100);
  const identified=f.identified || w.identified;
  const entry={...f,change:stability-w.stability,alarm:alert-w.alert,total:stability};
  return {stability,alert,identified,seen:[...w.seen,f.key],history:[...w.history,entry].slice(-32)};
}
export function loadWill(visit:string):Will|undefined {
  if(!visit)return;
  const record=useWorldRecord.getState().getById(visit);
  if(/休闲/.test(record?.cardSnapshot?.worldType ?? ''))return;
  const old=useMisc.getState().unboundWill;
  return record?.will ?? (old?.visit===visit ? old.state : peaceful());
}

const compact=(s:string)=>s.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu,'');
const doubtful=/传闻|听说|假如|如果|曾经|此前|尚未|阻止.{0,6}(?:斩杀|暗杀)|打算|尝试|演练|计划|模拟|准备|没有|未能|失败|拒绝|可能|[?？]/;
const repair=/(?:净化|肃清|清除|清理|封闭|封印|根除|消灭).{0,16}(?:污染|古神|侵蚀|裂隙|灾源|深渊)|(?:恢复|重建|修复|平息).{0,12}(?:航道|秩序|生机|动乱|地脉)|阻止.{0,6}(?:灭世|世界毁灭)|拯救.{0,5}世界/;
const topple=/(?:颠覆|推翻|摧毁|瓦解|覆灭|毁掉|摧垮|终结).{0,14}(?:帝国|政权|王朝|统治|核心阵营|议会|守护结界|世界支柱|王国|主线)|(?:释放|散播|引爆).{0,10}(?:古神|污染|灾源|深渊)/;
const crime=/(?:目击者|守卫|证人|卫兵|监控|巡卫|警卫|守军|执法者|当局)[^，,。]{0,10}?(?:亲眼目睹|亲眼看到|认出|目击|拍下|指认|(?:确认|锁定)了?(?:身份|(?=[^，,。]{1,12}身份)))|(?:实名|公开).{0,4}(?:宣称负责|承认|认领)/;
const masked=/未被|没能|无人|无目击|没有|不知|匿名|伪装|蒙面|替罪|假扮|未能|未看清|未认出|未目击|未拍到|未指认/;
const labelFor=(s:string)=>/污染|古神|侵蚀|裂隙|灾源|深渊/.test(s)?'净化灾源':/秩序|航道|动乱/.test(s)?'恢复秩序':'修复世界';
function hasProof(line:string,player:string) {
  if(masked.test(line) || !crime.test(line)) return false;
  const testimony=line.match(crime);
  if(!testimony)return false;
  const start=testimony.index??0;
  if(/^(?:公开|实名)/.test(testimony[0])){
    const subject=line.slice(0,start).split(/[，,。]/).at(-1)!.trim();
    return /^(?:你|我|本人|主角)(?:已|亲自|当场)?$/.test(subject) || !!player && subject===player;
  }
  // “认出你的同伴”“指认那位商人是你的同伙”都没有直接辨认出玩家本人。
  const target=line.slice(start+testimony[0].length).replace(/^[了\s：:]+/,'');
  const who=player&&target.startsWith(player)?player:target.match(/^(?:你|我|本人|主角)/)?.[0];
  return !!who&&!/^(?:们|方|身旁|身边|附近|旁边|背后|面前|同行|同伴|同伙|的(?!身份|姓名|真名|真容|脸|长相|相貌))/.test(target.slice(who.length));
}

// 只处理本次新入档的事实。模型报数、后台演化猜测与旧楼复述不产生后果。
export function accountWill(before:Snap,after:Snap,story:string,visit:string,turn:number,changes:SourceChange[]) {
  const current=loadWill(visit);
  if(!current || !story)return;
  const lines=story.replace(/<(UpdateVariable|state|edit|upstore|analysis|think|choices|世界之源|dnd-check)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,'')
    .split(/(?<=[。！？!?；;])|\n/).filter(s=>s&&!unconfirmedImpact(s,doubtful));
  const player=after.profile.name;
  const acts=(s:string)=>/(?:^|[\s，,：:])(?:你|我|主角|我方|本人|我队)/.test(s)||!!player&&s.includes(player);
  let w=current;
  const add=(key:string,label:string,change:number,alarm:number,line:string)=>{
    w=advance(w,{key,label,turn,change,alarm,identified:hasProof(line,player)});
  };
  for(const change of changes){
    if(!change.key.startsWith('kill:'))continue;
    const actor=after.npcs[change.key.slice(5)];
    if(!actor)continue;
    const line=lines.find(s=>s.includes(actor.name)&&acts(s)&&/击杀|斩杀|处决|击毙|杀死|消灭|斩首/.test(s));
    if(!line) continue;
    const role=[actor.title,actor.profession,actor.name,actor.realm].join(' ');
    if(!/关键剧情|剧情核心|主线核心|世界首领|最终首领|王储|国王|皇帝|阵营领袖|核心人物|世界之子|最终BOSS|世界BOSS/i.test(role))continue;
    const weight=/世界之子|皇帝|世界首领|世界BOSS/i.test(role)?-30:-18;
    const clean=repair.test(line);
    add(change.key,clean?'清除灾源首领':'关键人物身亡',clean?12:weight,clean?0:28,line);
  }
  const facts=[
    ...after.world.truths.filter(s=>!before.world.truths.includes(s)),
    ...after.world.worldEvents.filter(e=>e.visibility==='direct'&&(!e.worldName||sameWorld(e.worldName,after.worldName)) &&
      !before.world.worldEvents.some(old=>old.id===e.id&&old.desc===e.desc)).map(e=>e.desc),
    ...after.profile.deedLog.filter(d=>!before.profile.deedLog.some(p=>p.description===d.description)).map(d=>d.description),
  ];
  for(const fact of new Set(facts)){
    if(!fact || unconfirmedImpact(fact,doubtful))continue;
    const positive=fact.match(repair)?.[0];
    const negative=fact.match(topple)?.[0];
    const testimony=fact.match(crime)?.[0];
    const match=positive||negative||testimony;
    if(!match)continue;
    const line=lines.find(s=>compact(s).includes(compact(match)) && (positive||negative
      ? acts(s) && !observedImpact(s)
      : hasProof(s,player)));
    if(!line)continue;
    const key='fact:'+compact(match).slice(0,75);
    if(positive){
      if(w.history.some(c=>c.turn===turn&&c.label==='清除灾源首领')&&/击杀|消灭|斩杀/.test(line)) continue;
      add(key,labelFor(positive),/污染|古神|深渊|灾源|灭世/.test(positive)?15:10,-8,line);
    }else if(negative) add(key,'核心秩序受损',-25,35,line);
    else if(!w.identified&&w.alert>0&&hasProof(line,player)) add(key,'身份被证实',0,12,line);
  }
  if(w===current)return;
  const records=useWorldRecord.getState();
  if(records.getById(visit))records.updateRecord(visit,{will:w});
  else useMisc.setState({unboundWill:{visit,state:w}});
}

export function responseFor(w:Will) {
  const level=stage(w.stability);
  const situation={
    世界眷顾:'道路和水源逐渐恢复，救援或补给更容易抵达。',
    平衡:'当地秩序正常运转。',
    意志侧目:'要道增设盘查，值守者开始核对往来记录。',
    定向排异:'关键补给受到管制，原有通路可能需要新的凭证。',
    强敌围猎:'当地强者受局势吸引，正前往事发地查明原因。',
    免疫风暴:'多方开始封锁交通、争夺物资，平民撤离，驻守强者出动。',
    位面坍缩:'地貌和通道开始失稳，居民紧急撤离。保留能修复局势或撤出的途径。',
  }[level];
  const suspicion=w.alert===0?'当地没有活跃调查。':!w.identified?
    '调查仅指向事发地和线索，缺乏辨认当事人的证据，禁止精准追踪。':
    w.alert>=50?'掌握证据的一方可以发出通缉并循线追查，其他势力须经消息传播才能知情。':'持证方已确认身份，可在辖区内调查。';
  const action=w.stability<90?'修复秩序、净化灾源或恢复关键交通':w.stability>100?'保护恢复中的区域，利用新开的补给线':'保护关键人物与当地秩序';
  return {level,situation,suspicion,action};
}

export function willNotice(w:Will|undefined,turn:number) {
  if(!w || !w.history.length)return '';
  const {situation,suspicion}=responseFor(w);
  const publicTrace=situation+suspicion;
  const e=narrativeEventView({id:'local',time:'',location:'',desc:'',visibility:'trace',publicTrace});
  const latest=w.history.at(-1)!;
  return e ? '【本土局势】'+e.text+'按当前世界的技术与社会条件演绎。'+
    (turn-latest.turn<=1?'首次出现时可给一处能观察到的征兆。':'延续已出现的后果，勿重复触发。')+
    '当地人只能依据亲历或传来的消息行动，不知道乐园和系统。不要报数、代替玩家行动、直接判死或结算。':'';
}
