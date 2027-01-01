import { ROUTES, type MiefaAction, type MiefaContext, type MiefaRoute, type MiefaState } from './miefa';
import { CHAPTERS, PATHS } from './miefaCatalog';
import { daomoLessons } from './daomoLessons';

const levels = [10,20,30,40,50,56,60,65,80,85,95,110,185,215];
const challenges = [
  '在传承试炼中主动开启、维持、关闭燃能各一次，完成后用传承晶屑校准输出。',
  '处理一份同阶高等生物样本，滤净污染并构成一面正面护盾。自然能量无效。',
  '用有能量的近战目标验证感电，成功后取同阶样本精炼晶体层。',
  '识破一次蓄力的供能点，完整截获一份同阶样本。观察不能代替打断。',
  '近身布下阻断，令正在施术的敌人中断下一次动作，在场外稳定吸收样本。',
  '以灵影线连接一次远处的引导装置，切断回路并收回可用能量。',
  '剥离能量阻断，用同阶本源重锻一次刃口。先后测试切甲和切断供能。',
  '在法术齐射中守护碑拓，辨别普通施法与元素吞噬，提炼一份有效样本。',
  '在被围攻时完成震爆蓄力，以沉默创造撤退窗口，保住能源样本。',
  '演示一次完整的晶体再生、护盾与进攻循环，确保形态替换时不失控。',
  '找到初代遗骨或完成同等强度的极限承压试炼，将青钢影推进满潜力。',
  '在碑内稳定已选能量核心，证明能控制冲击，不能代替玩家选择路径。',
  '以同阶强敌为考验，将重复增益剥离后并入一次百分比燃能。',
  '用青影王能量代替法力维持青钢影并主动收势，保持自我意识。',
];
const branchKeys = Object.keys(ROUTES) as MiefaRoute[];
export const qingLabels = ['燃能初醒',...CHAPTERS.map(c => c.target)];
export const branchLabel = (s:MiefaState) => s.route === 'daomo' && s.daomo?.awake && s.corruption <= 70 ? '刀魔〔清醒〕' : s.route ? ROUTES[s.route] : '尚未择道';
export function miefaLessons(s:MiefaState, c:MiefaContext):MiefaAction[] {
  const out:MiefaAction[]=[];
  const node=(id:string)=>s.nodes.includes(id);
  const done=(id:string)=>s.done.includes(id);
  const learned=(name:string)=>s.learned.includes(name);
  const need=(n:number)=>c.tier<n?'需达到'+CHAPTERS[n-1].tier:'';
  const row=(a:MiefaAction)=>{out.push(a)};
  const drill=(id:string, group:string, title:string, desc:string, lock='', apply:(v:MiefaState)=>void=()=>{})=>{
    if (!done(id)) row({id,title,group,desc,trial:desc,lock,apply});
  };
  const story='入门与试炼',path='四道择一',power='青钢影',spirit='武器与魔灵';
  if(!node('A0'))return out;
  const next=s.qStage+1;
  if(next<=14) {
    const v=CHAPTERS[next-1];
    const lock=need(next)||(next>1&&!node('B2')?'先学吞噬之核':next===6&&!node('C2')?'需灵影线':next===12&&!s.core?'先选择青钢影核心路径':next===14&&!s.traits['第二心核']?'先凝聚第二心核':'');
    const material=next>1&&next<12&&s.qing<levels[next-1]&&s.traits['同阶样本']>0;
    row({id:'blue.'+next,title:v.target,group:power,desc:v.effect+' 试炼完成保底至Lv.'+levels[next-1]+'，已有更高等级保留。',lock,
      trial:challenges[next-1],cost:material?'库存同阶样本×1':'课题内完成材料采集',
      apply:x=>{
        if(material)x.traits['同阶样本']--;
        x.qStage=next; x.qing=Math.max(x.qing,levels[next-1]);
        if(next===1)x.traits['关停练习']=1;
        if(next===7)x.form='绝影刃';
        if(next===8)x.form='灭法';
        if(next===9)x.form='震爆';
        if(next===11){x.traits['满潜力']=1;x.traits['核心强度']=150}
        if(next===12&&x.core==='无尽')x.form='剧烈沸腾';
        if(next===13)x.traits['完全燃能']=1;
      },danger:next===9&&!s.traits['界雷分离']?'尚未分离灭法形态。震爆会占用同一位置，无法继续获得挨打法抗。':undefined});
  }
  if(node('A3')&&!s.traits['灵影45'])drill('circulate',power,'灵影体质 · 循环','完成一次法力循环承压。生命上限转化从30%提升到45%。',need(4),x=>{x.traits['灵影45']=1});
  if(s.traits['灵影45'])drill('circulate100',power,'灵影体质 · 深度唤醒','证明体魄能承受全量转化，生命上限按常态法力的100%增益。',need(9),x=>{x.traits['灵影100']=1});
  if(s.qStage===8)drill('thunder',power,'界雷分离','承受受控界雷并及时卸力，把灭法形态独立为被动，保留给震爆的空位。','',x=>{x.form='';x.traits['界雷分离']=1});
  if(node('A4'))drill('space',spirit,'空间适性','找到安全的来回落点，再穿过障碍取回训练物。',need(3));
  if(node('C4'))drill('internal',spirit,'龙影闪 · 内化','在安全试炼里脱离本命武器完成一次位移，成功后改由身体承载。',need(5),x=>{x.traits['龙影内化']=1});
  if(node('B2')&&!done('vessel')) {
    for(const v of ['blade','sealed'] as const)row({id:'vessel.'+v,group:spirit,title:v==='blade'?'封入本命兵器':'暂时收束入体',
      desc:v==='blade'?'装备该兵器后能使用魔刃。正式内吞会冻结外放。':'暂不开放独立魔刃，可走回流路线。马文的正式封禁仍需通过导师考核。',
      lock:need(4)||(v==='blade'&&(!s.weapon||!node('A4'))?'先学至尊锋刃并绑定武器':''),
      trial:'在封印装置中稳定控制一次刀魔能量。只确认一个载体，失败不扣任何物品。',
      apply:x=>{x.vessel=v;x.done.push('vessel')}});
  }
  if(s.vessel==='sealed'&&s.route!=='shimo'&&s.choice.seal!=='封禁'&&s.weapon&&node('A4'))row({id:'toBlade',group:spirit,title:'转入本命武器',desc:'将暂存的魔灵转入已绑定武器，开放魔刃的学习条件。休眠和消化期限保留。',apply:x=>{x.vessel='blade'}});
  if(node('D2')){
    drill('control',spirit,'压制魔灵','在外放或内吞状态下抓住魔灵反噬前兆，完成三次释放和收束。',need(5));
    drill('devour',spirit,'承载不灭本源','验证起源级以上武器或等效封印、内吞承载资格。试演吞噬不灭本源并完成消化。',need(7));
  }
  if(node('D3'))drill('blade30',spirit,'魔刃 · 进阶','辨认替身与锁血目标，提升普通斩杀线至30%。',need(9),x=>{x.traits['魔刃提升']=1});
  if(node('G1'))drill('immortal30',spirit,'魔灵唤醒 · 进阶','对付高阶不灭滋生物并守住消化期，门槛提升至低于30%。',need(9),x=>{x.traits['魔灵唤醒提升']=1});
  if(node('B2'))drill('talent',story,'猎影 · 传承殿','找到传承殿并将一份有效能量分成封存或吸收，辨清吞噬之核与断魂魂盘。',need(6));
  if(node('F2')){
    drill('container',spirit,'本源容器 · 回收','寻回遗失的专属容器，接入战场回收。已收本源不能重复发奖。',need(7),x=>{x.traits['容器容量']=80});
    if(s.traits['容器容量'])drill('container2',spirit,'修复本源容器','恢复容器的损毁部分，提升容量到150。',need(10),x=>{x.traits['容器容量']=150});
  }
  out.push(...daomoLessons(s,c));
  for(const r of branchKeys){
    if(r==='daomo'&&s.route!=='daomo')continue;
    const a=PATHS[r],name=a.name;
    if(!s.route){
      if(r==='jizhi'&&s.early&&!done('found'))continue;
      drill('try.'+r,path,name+' · 试道',a.test+' 仅演练，不发放正式招式。',need(3));
      if(!done('try.'+r))continue;
      const lock=need(5)||(!node('D2')?'需刃之魔灵':'');
      let choices=[''];
      if(r==='shimo')choices=['内吞','封禁'];
      if(r==='jizhi')choices=c.skills.filter(l=>/刀|剑|枪|戟|斩|拳|格斗|近战|技法|刺击|棍|弓术/.test(l)&&!['魔刃','至尊锋刃'].includes(l));
      if(!choices.length)choices=[''];
      for(const pick of choices){
        const why=lock||(r==='shimo'&&!done('control')?'先通过压制魔灵试炼':r==='pokong'&&(!node('C4')||!node('D3')||s.vessel!=='blade')?'需龙影闪与已学魔刃、刃内魔灵':
          r==='jizhi'&&!pick?'先掌握一门近战技法':pick==='封禁'&&(!learned('马文封禁资格')||!node('D3'))?'需马文封禁资格与已掌握的魔刃':'');
        row({id:'choose.'+r+'.'+pick,group:path,title:'主修'+name+(pick?' · '+pick:''),lock:why,desc:a.need+' '+a.first,trial:'完成定道仪式。'+a.need,
          danger:'确认后锁定'+name+'，普通洗点不能改道。R1和R2仍需在星图学习。'+(r==='shimo'?'点亮入道主星时'+(pick==='内吞'?'魔刃与分身将转为本体能力。':'封存魔灵，只能开牢出刀。'):''),
          apply:x=>{x.route=r;if(r==='shimo')x.choice.seal=pick;if(r==='jizhi'){x.choice.focus=pick;x.traits['技法初始上限']=(c.skillLevels?.[pick]??1)+10}}});
      }
    }
    if(s.route!==r)continue;
    const entered=node(r+'.R2');
    if(entered)drill(r+'.mid','主道精研',name+' · 应用',r==='daomo'?'连续两次遭挡，抢攻前回鞘。下一轮复演两刀实接、斩压打断蓄力，击杀不能替代。':a.mid,need(6));
    if(node(r+'.R3'))drill(r+'.final','主道精研',name+' · 逆境',a.final,need(7));
    if(r==='shimo'&&node(r+'.R5')&&s.vessel!=='full')
      row({id:'full',group:'主道精研',title:'老灭法 · 完全内吞',desc:'将低线处决提高至15%。保留触碰换位。',danger:'彻底吞噬魔灵，失去封禁、独立魔刃与外放资格，不能靠洗点逆转。',trial:'通过老灭法以身为饵的牢笼试炼。',apply:x=>{x.vessel='full';x.choice.seal='内吞'}});
  }
  if(s.route!=='jizhi'&&s.route!=='daomo'&&(s.early||s.route)&&!done('found')){
    row({id:'found',title:'自创极之影',group:path,cost:'魂能结晶 ×24',desc:'由断魂影独立开创极之影。保留修行档案，旧道能力退出实战，改修核心刀术。',
      lock:need(13)||(s.route!=='duanhun'||!node('duanhun.R5')?'需已成型的断魂影':s.crystals<24?'结晶不足':!node('A1')?'需刀术专精':''),
      trial:'获得无上体质的资格，融合技法并证明能够越过绝对极限。',
      danger:'原断魂影的主道招式及魂盘暂停。保留旧投入记录，极之影需另修。',apply:x=>{
        x.route='jizhi';x.choice.focus=c.skills.find(n=>/^刀术(?:专精|大师|宗师|大宗师)$/.test(n))||'刀术专精'
        x.traits['技法初始上限']=(c.skillLevels?.[x.choice.focus]??1)+10;x.crystals-=24;delete x.choice.soul
      }});
  }
  for(let n=7;n<=14;n++){
    if(done('tier.'+n))continue;
    const t=CHAPTERS[n-1];
    const note=n===7?'取得碑拓线索':n===8?'开启三格拓本':n===9?'完整登碑，获得专属唤醒石与两种开页凭证':n===10?'第二枚复仇之魂和强者之魂':'完成本阶传承';
    row({id:'tier.'+n,title:t.tier+' · '+note,group:'唤醒之碑',desc:t.test+' '+(t.reward?'首次完成得'+t.reward+'个普通碑点。':'可追踪传承殿。'),
      lock:need(n)||(!node('F2')?'先学猎影':!s.route||!node(s.route+'.R5')?'先点亮主道终极':''),
      trial:t.test+' 涉及后续消费、改造和刻碑时只作演练，实际选择留给本人交付后操作。',apply:x=>{
        x.points+=t.reward;
        if(n===9||n===10){x.traits.revenge=(x.traits.revenge||0)+1;x.traits.strong=(x.traits.strong||0)+1}
        if(n===9)x.traits['专属唤醒石']=1;
      }});
    break;
  }
  return out;
}

export function miefaAwakenings(s:MiefaState,c:MiefaContext):MiefaAction[]{
  const out:MiefaAction[]=[],g='青钢影';
  const need=(tier:number)=>c.tier<tier?'需达到'+CHAPTERS[tier-1].tier:'';
  const addRow=(a:Omit<MiefaAction,'group'>)=>out.push({...a,group:g});
  const tr=s.traits, has=(n:string)=>s.learned.includes(n);
  if(s.nodes.includes('E1')){
    for(const [n,title,level,text] of [[6,'疾影',20,'攒二至五刃，截断敌方反应。'],[7,'凝兵',30,'构造一次性武器，追算已损能量。'],[8,'奥义预演',40,'用同一场战斗对照两套打法。']] as const){
      if(s.king>=level||tr['完全唤醒'])continue;
      addRow({id:'king.'+level,title:'青影王 · '+title,desc:text+' 完成后保底Lv.'+level+'，九阶前可以切换已练形态。',trial:text+'保持青钢影持续运转并安全收招。',lock:need(n),
        apply:x=>{x.king=level;if(level<40)x.ultimate=title}});
      break;
    }
    if(!tr['完全唤醒']){
      for(const [i,mode] of ['影燃','疾影','凝兵'].entries())if(mode!==s.ultimate&&s.king>=(i+1)*10)
        addRow({id:'equip.'+i,title:'启用'+mode,desc:'替换当前奥义，不重复结算旧效果。',apply:x=>{x.ultimate=mode}});
      for(const name of ['近战','远程']) addRow({id:'king.'+name,title:'完全唤醒 · '+name,desc:name==='近战'?'消耗30%法力，近身雷化并向相邻敌人跳链。':'消耗30%法力，晶体投枪攻击远处引导点。',cost:'10 碑点 · 专属唤醒石',
        lock:need(9)||(s.king<40?'青影王需Lv.40':!tr['专属唤醒石']?'先完整登碑':s.points<10?'碑点不足':''),
        trial:'完成力量、速度、承压和能量四项测试，再演练'+name+'奥义。',danger:'青影王的个人方向永久二选一，替换旧主动形态。',
        apply:x=>{x.points-=10;x.traits['专属唤醒石']=0;x.traits['完全唤醒']=1;x.ultimate=name;x.choice.king=name}});
    }
    if(tr['完全唤醒']&&!tr['极限唤醒'])addRow({id:'king.army',title:'极限唤醒 · 对群',desc:'阿卡斯改造。随敌数增益，不再主动放出雷链或投枪。',cost:'20 碑点',
      lock:need(11)||(!has('群战青影王资格')?'完成阿卡斯终课':!s.slots.includes('不灭体质')?'先刻不灭体质':!tr['灵影100']?'先完成灵影深度唤醒':s.points<20?'需20点':''),
      trial:'通过四维、灵魂与吞噬之核的极限承压，验证不屈之影与灵影体质的修习安全性。',danger:'个人主动奥义将永久改为对群被动。',
      apply:x=>{x.points-=20;x.traits['极限唤醒']=1;x.ultimate='对群'}});
    if(tr['极限唤醒']&&!tr['对群EX'])addRow({id:'king.ex',title:'对群 · EX',lock:need(12),desc:'四档围攻增益可累积。',trial:'独自挡住持续四波的追兵。',apply:x=>{x.traits['对群EX']=1}});
    if(!tr['第二心核'])addRow({id:'heart',title:'凝聚第二心核',desc:'青影王能量上限100。开放魔影与绝灭影，久开存在刀魔化风险。',lock:need(13)||(!tr['完全唤醒']?'先完成青影王完全唤醒':''),
      trial:'在撤离战中同时维持两套能量循环，确认能在失控前收势。',apply:x=>{x.traits['第二心核']=1;x.heart=100}});
  }
  if(s.form==='震爆'&&!s.core&&!tr['已重选']){
    for(const [name,desc,lock] of [
      ['青影化身','每具暂占10%法力上限，最多五具。',has('青影化身资格')?'':'需休娜的化身课程'],
      ['致命绽放','真伤减半，五层后引爆或即死。',s.nodes.includes('D3')||c.skills.includes('魔刃')?'需从未掌握魔刃':''],
      ['极限者','提升维持消耗和燃能强度，无法与峰值叠乘。',s.qing<85||!tr['满潜力']?'需青钢影85及满潜力':'']
    ]) addRow({id:'form.'+name,title:name,desc,lock:need(10)||((tr['青钢影·强化Ⅴ']||0)<10?'先练满碑刻强化Ⅴ':lock),danger:'消耗一次性重选机会，替换震爆。',trial:'通过对应形态的承压与控能演练，安全收招。',apply:x=>{x.form=name;x.traits['已重选']=1}});
  }
  if(s.qStage===11&&!s.core){
    const v=tr['核心强度']||0;
    if(v<200)addRow({id:'strength.'+v,title:v<180?'精密控能':'持久燃能',desc:'将核心强度从'+v+'提升至'+(v<180?180:200),trial:v<180?'在不断开傲歌的情况下连续切换耗能三次。':'凭初代遗骨的印证，在持久作战中维持稳定输出。',apply:x=>{x.traits['核心强度']=v<180?180:200}});
    for(const [name,req,desc] of [['吞噬',150,'首个有效燃能返还部分维持费。'],['掌控者',180,'燃能额度转化为晶体防护。'],['无尽',200,'拓展上限，旧战斗形态归档，开放剧烈沸腾。']] as const)
      addRow({id:'core.'+name,title:'核心路径 · '+name,desc,lock:need(12)||(v<req?'核心强度需'+req:''),
        danger:'三条核心路径永久择一。核心定型后无法再用强化Ⅴ更换形态。'+desc,apply:x=>{x.core=name;if(name==='无尽')x.form=''}});
  }
  if(s.qStage>=13&&!tr['意志试炼'])addRow({id:'will',title:'意志试炼',desc:'减缓刀魔化的累积。',trial:'在魔影失控前主动结束一次攻势。',apply:x=>{x.traits['意志试炼']=1}});
  if(s.qStage===14&&!tr['剧烈燃烧'])addRow({id:'end',title:'青钢影 · EX',desc:'傲歌独立，空能后仍可剧烈燃烧。',lock:s.crystals<1?'需要魂能结晶':'',cost:'魂能结晶 ×1',trial:'针对无能量敌人完成青钢影独立燃烧。',apply:x=>{x.crystals--;x.traits['剧烈燃烧']=1}});
  return out;
}
