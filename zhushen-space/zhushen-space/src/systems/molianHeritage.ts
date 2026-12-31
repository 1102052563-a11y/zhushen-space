import type { InventoryItem } from '../store/itemStore'
import { useItems } from '../store/itemStore'
import { availableForCraft } from './craftRecipes'
import { isBrokenDurability } from './mvu/itemLifecycle'
import { isLoanItem } from './mpExchangeGuard'
import type { MolianState } from './molian'
import { mark, remember, scope, type MolianAction, type MolianContext } from './molianLessons'

const items=()=>useItems.getState().items
const practiceTag='魔镰·绑定练习'
const practiceName='井底练习镰'
const relicName='罪目魔镰'
const relicTag='魔镰·五目认可'
const canHold=(i?:InventoryItem):i is InventoryItem=>
  !!i&&i.category==='武器'&&!i.archived&&i.quantity===1&&!isLoanItem(i)&&!isBrokenDurability(i.durability)

export function allowedWeapon(i:InventoryItem|undefined,s:MolianState):i is InventoryItem{
  if(!canHold(i)||/哈波迪雅|陨落血天使/.test(i.name))return false
  if(i.name===relicName||i.tags?.includes(relicTag)||i.id===s.relic)return i.id===s.relic&&i.molianBinding==='relic'&&i.name===relicName&&!s.refused
  if(i.name===practiceName||i.tags?.includes(practiceTag)||i.id===s.practice)return i.id===s.practice&&i.molianBinding==='practice'
  return /镰|鐮/.test(i.name+' '+(i.subType||''))||!!i.tags?.includes('灵魂武器·镰')
}
const equip=(x:MolianState,id:string)=>{
  const i=items().find(v=>v.id===id)
  if(!allowedWeapon(i,x))throw Error('指定武器不可用，请检查装备与耐久')
  useItems.getState().equipItem(id,'weapon:main')
  if(!items().some(v=>v.id===id&&v.equipped&&v.equipSlot==='weapon:main'))throw Error('指定武器未能装备')
  x.weapon=id
  if(x.relic!==id)x.backup=id
}
function issuePractice(x:MolianState){
  if(x.practice||items().some(i=>i.molianBinding==='practice'))throw Error('练习镰已经领取过，请核对原物')
  useItems.getState().addItem({name:practiceName,category:'武器',subType:'训练长镰',quantity:1,equipped:false,locked:true,molianBinding:'practice',
    gradeDesc:'白色',tags:[practiceTag,'绑定'],effect:'魔镰入门练习用。绑定本人，不可出售、拆解或用于喂养。'})
  const i=items().find(v=>v.molianBinding==='practice')
  if(!i)throw Error('练习镰未能放入背包')
  x.practice=i.id
  equip(x,i.id)
}
export function equipActions(s:MolianState):MolianAction[]{
  const group='入门与装备',a:MolianAction[]=[],awake=s.nodes.includes('A0')
  if(!s.eligible){
    for(const help of [true,false]){
      const title='井底 · '+(help?'先拉人':'先攀回')
      a.push({group,id:help?'well.help':'well.climb',title,
        desc:'用一段演练验证资格，保留原本身世和职业。完成后回来领取资格，再亲手确认免费初醒。',
        trial:'在井底演练中，用训练镰钩住绷紧的绳索。'+(help?'先拉人出井，再自己爬回。':'先自己攀回地面，固定绳索再叫人。')+'确认亲手完成攀回才算通过。此为残影，无装备奖励，不改变原有经历。',
        apply:x=>{ x.eligible=true }})
    }
    return a
  }
  const warning='会将所选实物装备为主武器，先前的主武器退回背包。'+(!awake?'确认后免费点亮挂镰与回镰，不改职业栏。':'')
  const prefix=awake?'装备 · ':'确认初醒并点亮挂镰与回镰（0 点） · '
  for(const i of items()){
    if(!allowedWeapon(i,s)||awake&&i.id===s.weapon&&i.equipped)continue
    a.push({id:'equip.'+i.id,group,title:prefix+i.name,cost:awake?'':'0 潜能',desc:i.gradeDesc+' · '+(i.subType||'镰')+'。仅使用这件实物，进化不复制装备。',
      danger:warning,apply:x=>equip(x,i.id)})
  }
  if(!s.practice)a.push({id:'practice',group,title:prefix+'绑定练习镰',cost:'0 潜能',
    desc:'免费领取一柄锁定的白色训练长镰。本档限领一次，已有自己的镰可直接选择。',
    danger:warning,apply:issuePractice})
  if(!a.length&&(!awake||!items().some(i=>i.id===s.weapon&&allowedWeapon(i,s)&&i.equipped)))
    a.push({id:'missing',group,title:'需要一把可用的镰',desc:'将自己的镰移回背包、修复耐久或另寻一柄实镰，临时借入的装备不能绑定。',lock:'未找到合格实物',apply:()=>{}})
  return a
}

function recognize(x:MolianState,id?:string){
  if(x.relic)throw Error('本世界线已登记真品')
  const matches=items().filter(i=>i.name===relicName)
  if(id){
    const v=matches.find(i=>i.id===id)
    if(!canHold(v))throw Error('待认可的原物已不在背包')
    useItems.getState().updateItem(id,{locked:true,molianBinding:'relic',tags:[...new Set([...v.tags??[],relicTag])]})
    x.relic=id
  }else{
    if(matches.length)throw Error('仅能办理现有实物的认可')
    useItems.getState().addItem({name:relicName,category:'武器',subType:'传承战镰',quantity:1,equipped:false,
      gradeDesc:'特殊',locked:true,molianBinding:'relic',tags:[relicTag,'唯一传承'],effect:'饮血开眼。五目全开时武器苏醒，强求借力可能遭到拒绝。'})
    x.relic=items().find(i=>i.name===relicName&&i.molianBinding==='relic')?.id
  }
  if(!x.relic)throw Error('真品交接未完成')
  x.eyes=1;x.adapt=0;x.refused=false
  remember(x,'罪目已认可，尚须持真品完成两次正式适应。')
}

export function relicActions(s:MolianState,c:MolianContext):MolianAction[]{
  const a:MolianAction[]=[],group='罪目魔镰'
  if(c.tier<9||s.stage<9)return a
  if(!s.ordinary)a.push({id:'ordinary',group,title:'普通镰 · 归鞘',desc:'每战一次主动放弃斩杀后保留原钩。与返还法力、收回余烬三选一。握持真品时停用。',
    trial:'持普通镰完成两次本体辨认并在可斩时主动收势。核对两次不同的证据。',apply:x=>{x.ordinary=true}})
  if(!s.relic){
    if(!s.done.includes('relic.trace'))a.push({id:'relic.trace',group,title:'确认持有者',desc:'追溯独一把罪目的下落。若现实时间线无法取得，只能在残影中复盘。',
      trial:'核实当前时代和罪目实际去向，记录交接线索。修女或其他持有者仍持有时只可观察，不能复制或强取。',apply:()=>{}})
    else if(!s.done.includes('relic.transfer'))a.push({id:'relic.transfer',group,title:'交接见证',desc:'原主需同意交接，或独立完成剧情中有效的争夺。已有同名武器仍须核验来源。',
      trial:'见证真品合法转交，确认原持有者已经解除所有权，记录实际交易或争夺的结果。拒绝、残影、仅有同名物品时无法通过。这里只记见证，不由正文生成装备。',
      apply:x=>remember(x,'已见证真品交接，尚未通过认可。')})
    else {
      const copies=items().filter(i=>i.name===relicName)
      const choices=copies.length?copies.filter(canHold):[undefined]
      for(const i of choices)a.push({id:'relic.accept.'+(i?.id??'new'),group,title:'五眼认可'+(i?' · '+i.gradeDesc:''),
        desc:'接受一次考验。'+(i?'沿用背包中已核验的这件武器，不另生成。':'交付已完成交接的唯一真品。')+'完成后到入门与装备栏手动装备。',
        trial:'面对五眼秃鹫，在能继续借力时主动停止，获得武器明确认可。未经实际交接、所有权有冲突或被拒绝均无效。由传承页登记唯一实物。',
        danger:'将登记并锁定唯一真品，绑定后不再发放第二把。',apply:x=>recognize(x,i?.id)})
      if(!choices.length)a.push({id:'relic.unusable',group,title:'等待原物',desc:'背包已有同名物。需找回未归档、来源明确、耐久正常的唯一实物。',lock:'原物暂不可用',apply:()=>{}})
    }
  } else if(s.refused){
    a.push({group,id:'relic.reconcile',title:'重新取得敬畏',desc:'拒主期间只能用普通镰。归还全部本源，主动撤离一次。',
      trial:'退还原持有者的本源和所有尚在手中的份额，主动放弃一次可利用的机会并撤离。重新得到明确认可。',danger:'将清空本源，保留本世界已经发生的强取记录。',
      apply:x=>{x.origin=0;delete x.source;x.refused=false;remember(x,'归还本源后，真品恢复响应。')}})
  } else if((s.adapt||0)<2){
    a.push({id:'relic.adapt',group,title:'适应真品 '+(s.adapt||0)+'/2',desc:'第一战直击减 10%，至多一眼。第二战上限二眼。完成两场实际持镰的正式战斗后继续控眼。',
      lock:'持真品参与正式战斗，训练不计',apply:()=>{}})
  } else if(s.eyes<5){
    const next=s.eyes+1
    const text=next===3?'携带真品，面对可以斩杀的对手主动停手。':next===4?'完整护送一份封存本源到达目的地，不得以扣除交付物为代价。':'武器五眼苏醒，克制继续强取的冲动，主动闭眼。'
    a.push({id:'relic.eye'+next,group,title:'控眼 · 第'+next+'目',desc:text,trial:text,lock:!s.relicOn?'请先装备认可真品':'',
      proof:next===3?['避免斩杀']:undefined,apply:x=>{x.eyes=next}})
  }
  return a
}
export function refuseRelic(s:MolianState){
  s.refused=true
  if(s.weapon!==s.relic)return
  const backup=items().find(i=>i.id===s.backup&&allowedWeapon(i,s))
  if(backup)equip(s,backup.id)
  else{useItems.getState().unequipItem(s.weapon);s.weapon=s.backup||''}
  remember(s,'罪目已拒主，改用普通镰。恢复认可前禁用五眼。')
}

export function contracts(s:MolianState,c:MolianContext):MolianAction[]{
  const a:MolianAction[]=[],group='因果与委托'
  if(!s.done.includes('mine'))a.push({group,id:'mine',title:'矿井吊索',desc:'调查断绳，保护一名目击者。成功后有机会在黑水桥请求一次援助。',
    trial:'在矿井中调查即将断裂的吊索，亲手保护一名目击者。对方安全脱险并自愿答应以后相助才算完成。',
    apply:x=>{mark(x.favors??=[],'矿井目击者');remember(x,'矿井目击者答应相助一次。')}})
  if(s.nodes.includes('E3')){
    if(!s.origin)a.push({group,id:'origin',title:'封存本源',desc:'追查一份尚未被领取的游离本源。封存后汲血存在失窃风险。',
      trial:'在一次新的正式委托中找到可带走的游离本源并亲自封存。气息、残影、上次交付物不算。本源记在镰中，勿重复发背包物。',
      apply:x=>{x.origin=100;x.source=c.world}})
    else {
      if(s.origin<100)a.push({group,id:'recover',title:'追回被夺的本源',desc:'找回已被取走的 '+(100-s.origin)+' 份。不额外获得另一份本源。',
        trial:'循被夺痕迹找出受益者，追回实际缺额，不能凭空增补。',apply:x=>{x.origin=100}})
      a.push({group,id:'return',title:'交回本源',desc:'交还现有份额，短交仍保留缺额记录。',danger:'交出 '+s.origin+' 份，无法撤销。',apply:x=>{
        remember(x,'向'+(x.source||'原委托方')+'交回本源 '+x.origin+'/100 份。')
        x.origin=0;delete x.source
      }})
    }
  }
  if(s.stage<9)return a
  const help=s.favors?.includes('矿井目击者')
  if(!s.bridge&&s.route) {
    const plans:Record<string,string>={
      blood:'以血样观察守桥人，在第二次汲取前收镰救援，保住证人。',
      dance:'先保住血线，再分辨宿主。命中寄生体外壳，留下守桥人受审。',
      hunt:'核实两份独立线索，主钩留住影子，副钩救人。'
    }
    for(const mode of ['save','pursue',...(help?['favor']:[])]){
      const ending=mode==='save'?'伤员获救，寄生物获得撤逃机会，下次会斩链。':
        mode==='favor'?'矿井目击者兑现人情接住伤员，守桥人愿意提供口供。':'追到寄生物的外壳，错过救援，失去水道向导。'
      a.push({id:'bridge.'+mode,group,title:'黑水桥 · '+(mode==='save'?'救人':mode==='favor'?'请证人相助':'追凶'),
        desc:ending,trial:'黑水桥三轮后断裂。守桥人尚有 84% 生命，影子慢了半拍。'+
          (mode==='save'?plans[s.route]:mode==='favor'?'只有矿井目击者在场且可以行动时，才可请其接住伤员，自己追击寄生者。':'放弃救援，追击影子的本体。')+
          '只有实际达成「'+ending+'」才可通过。不能把击破宿主写成根除。',
        danger:'一次性支线。'+ending,apply:x=>{x.bridge=ending;remember(x,ending);if(mode==='favor')x.favors=x.favors?.filter(f=>f!=='矿井目击者')}})
    }
  }
  if(!s.eyeFate){
    const eye=items().find(i=>i.name==='魔镰之眸'&&availableForCraft(i))
    if(eye)for(const [id,name,ending] of [['return','归还','艾娜可协助辨迹一次'],['study','研究','下一处现场可排除一条假线'],['trade','交易','已按约交出遗物，报酬按交易凭证核对']]){
      a.push({id:'eye.'+id+'.'+eye.id,group,title:'魔镰之眸 · '+name,desc:'第二纪元遗物，与罪目分开。'+ending,trial:'核验第二纪元遗物并完成'+name+'。'+ending+'。只记结果，传承页扣除遗物。',
        danger:'消耗魔镰之眸 1 件，放弃其余选项。',apply:x=>{useItems.getState().consumeItem(eye.id,1);x.eyeFate=ending;remember(x,ending)}})
    }
  }else if(!s.done.includes('eye.use')&&!s.eyeFate.includes('交易凭证'))a.push({id:'eye.use',group,title:'履行遗物约定',desc:s.eyeFate,trial:'在新的追踪现场动用一次此前约定的协助，实际查明一条线索。',apply:x=>{x.eyeFate='一次性辨迹协助已兑现。'}})
  if(s.route==='hunt')for(const [i,wound] of (s.avatars||[]).entries()){
    for(const [part,job,effect] of [
      ['手臂','代挂','自己追击的同时让化身代挂一根绳索，救下一人。'],
      ['腿','代追','派化身复查第二处地点，核对痕迹并带回一条独立线索。'],
    ]){
      const role=job+i
      const used=s.scopes?.[c.key]?.helpers?.includes(role)
      if(wound.includes(part)||used)continue
      a.push({id:'assist.'+role,group,title:'第 '+(i+1)+' 具化身 · '+job,desc:effect+'每个世界限一次。',
        trial:'调用第 '+(i+1)+' 具化身。'+effect+'必须有明确现场对象与真实结果，不凭空创造线索。',apply:x=>{
          mark(scope(x,c.key).helpers??=[],role)
          remember(x,'第 '+(i+1)+' 具化身'+job+' · '+(x.testimony||'完成'))
        }})
    }
    if(wound)continue
    for(const part of ['手臂','腿']){
      const loss=part==='手臂'?'失去代挂能力':'失去代追能力',id='avatar.'+i+'.'+part
      a.push({id,group,title:'第 '+(i+1)+' 具化身 · '+part+'代偿',desc:'将一处可转移的'+part+'旧伤转给化身。不能抵销死亡或转移已承受的代价。',
        trial:'核实名字明确的一位受益人、自愿、'+part+'受损且可转移。先写明代价与受益者，只取得契约见证。回传承页确认后才实际转移。',
        danger:'第 '+(i+1)+' 具化身永久失去'+part+'，'+loss+'。切换分支不会修复。',apply:x=>{
          if(!x.avatars||x.avatars[i]!=='')throw Error('化身已承受过代价')
          if(!x.beneficiary)throw Error('请先核实受益人')
          x.avatars[i]=part+'残缺，'+loss+'（为'+x.beneficiary+'代偿）'
          remember(x,'已履约，'+x.beneficiary+'的'+part+'恢复，第 '+(i+1)+' 具化身永久'+x.avatars[i])
        }})
    }
  }
  return a
}
