import { useItems } from '../../store/itemStore';
import { lkItemField, useLocks } from '../../store/lockStore';
import { useMisc } from '../../store/miscStore';
import { useNpc } from '../../store/npcStore';
import { itemKey, ordinaryAdd } from './inventory';
import { MvuValidationError } from './validation';
import { isLoanItem } from '../mpExchangeGuard';
import { usesMainBudget } from '../worldSource';
import { cnNum } from '../calendar';
import { namedReceipts } from './questChain';
import { object, type Row } from './contextRows';
import { MissingConsumptionEvidence } from './itemLifecycle';

// 临时支撑、包裹和牵引并不自动证明把整份器材用完。只暂缓独立的无凭证删除。
// 交付、消耗门槛、兑换、药效、制作和新增资产均保持原来的整组约束。
const plain = /^(?:备用|普通|粗|细|短|长|破|旧|随身|干净|结实的?)?(麻绳|牵索|绳索|缆绳|拉绳|草绳|引绳|布条|麻布|棉布|帆布|油布|布巾|布片|木板|木棍|木楔|木杆|撑杆|竹竿|铁楔|铁丝|皮带|麻袋|草席)(?:一[条根块卷捆件只张段])?$/u;
const payment = /交付|递交|送交|交予|交到|交托|转让|献给|上交|交出|交货|交还|缴付|缴纳|交纳|交给|递给|出让|献上|献祭|供奉|捐出|捐献|捐赠|换取|以物换|抵押|抵扣|交易|兑换|购买|卖给|出售|支付|转赠|赠予|赠送|送给|归还|移交|转交|交割|分解|制作成|合成|炼制|熔炼|祭品|祭祀|换来|交回/u;
const paidMaterial = /消耗|耗尽|耗掉|扣除|用光|用掉|用完|用尽|耗光|耗费|花费|花掉|拆解|交齐|凑齐|回收|捐|献祭|作为代价|付出|换取|销毁|献出|上缴|收缴|丢弃|舍弃|遗失|失去|留给|没收|拆掉|烧掉|烧尽|烧毁|剪断|撕碎|撕成|撕下|剪下|剪碎|全部用去|整件用去|切断|切下|折断|报废|断裂|毁掉|毁坏|取走|拿走|收走|抵价|抵债|卖出|赠与/u;
const tool = /加固|固定|支撑|包裹|包扎|御寒|保暖|垫住|堵住|牵引|并股|捆箍|捆扎|捆住|绑|缠|铺|拴|搭在|系在|裹住|裹上|套稳|拉紧|勒紧|裹紧|护住|挂好|牵住|拖住|挡风|擦拭|擦干|临时|借用|借助|取回|收回/u;
const aid = /救援|营救|救回|救出|脱困|脱险|撤离|撤回|接应|受困|被困|归途|归塔|引航|安置|接回|离险/u;
const safe = /(?:核实|确认)(?:外廊|避沙廊|站台|船舱|通道|车厢|营地|避难区)(?:已经?|全数|全部)清空|安全(?:归|到|撤|安置|返回|过夜|回|转移|抵达)|平安(?:返回|归|回)|归塔|回到塔内|全部获救|全员到齐|全数脱险|全部脱险|无人滞留|再无滞留|无人被困|无一滞留|无一遗漏|全员撤离|全部撤离|人已到齐|全部救回/u;
const tail = /^(?:完成本环|本环总结|后续达成|进度|状态|分环\/\d+\/(?:状态|总结))$/;
const npcNote = /^\/NPC\/C\d+\/(?:好感度|信任|尊重|关系|状态|外观|当前动机|短期目标|附加信息\/位置|物品\/I_C\d+_\d+\/备注)$/;

// “舍弃空筐保人，利用麻绳加固”只弃筐。必须有明确的另一件容器或载具和救援目的；
// “舍弃它”“全部舍弃”及同分句内同时出现本物等情况都不能据此拆分。
function independentLoss(part:string) {
  return /^(?:选择|决定|果断|主动)?舍弃(?:[\u4e00-\u9fff]{0,7})[篓篮箱筐车船艇](?:保住|保全|救回|救出|先救|换得救援)/u.test(part.trim()) &&
    !/物资|补给|装备|器材|工具|材料|所有|全部|连同|及其|一起|其余/.test(part);
}

// 场外反馈可能复述未发生的选择或询问玩家是否接受代价。只去明确标记的作者附言，
// 普通折叠卡、人物对白、任务原文和所有实际扣减指令仍交给原预检。
function rescueFacts(story:string) {
  return story.replace(/<tucao\b[^>]*>[\s\S]*?<\/tucao\s*>/gi,'\n')
    .replace(/<details\b[^>]*>\s*<summary\b[^>]*>\s*(?:<span\b[^>]*>\s*💭\s*<\/span>|💭)\s*<\/summary>(?:(?!<details\b)[\s\S])*?<\/details\s*>/giu,'\n');
}

// 只认同句明确写出两名在场人物、取物动作、交接方向的旁人互递。
// 不处理匿名转交、原物指代、玩家财物或价格；交易补丁仍整笔核对。
function betweenActors(sentence:string,before:Row) {
  const pair=sentence.trim().split('递给');
  if (pair.length!==2 || !/(?:摸出|掏出|取出|拿出|捧出|抽出)[^，,。！？]{1,18}$/.test(pair[0]) ||
      /你|我|玩家|主角|契约者|他人|物资|支付|换取|报酬|作为代价|交接|交还|这件|此物|它/.test(sentence)) return false;
  const hero=object(before.主角).姓名;
  if (typeof hero==='string' && hero && sentence.includes(hero)) return false;
  const names=Object.values(object(before.在场NPC)).map(object).filter(p=>p.在场===true).map(p=>p.姓名)
    .filter((v):v is string=>typeof v==='string' && v.length>=2);
  const giver=names.filter(n=>pair[0].startsWith(n));
  const receiver=names.filter(n=>pair[1].split(/[，,]/)[0].includes(n));
  return giver.length===1 && receiver.length===1 && giver[0]!==receiver[0] &&
    !payment.test(pair.join(''));
}

// 借用现场器具后归还。须有具名、完好归还的验收和正文见证，排除玩家已有物品。
// 不把“归还所有物资”、借物不明或归还作为任务条件的场景视为独立救援。
function returnedLoan(story:string,receipts:string[]) {
  const names=receipts.flatMap(s=>[...s.matchAll(/(?:借来的|所借的?|借用的)([\u4e00-\u9fff]{2,12}?)(?:已经?|现已)?(?:完好|原样|完好无损)归还/gu)].map(m=>m[1]));
  if (new Set(names).size!==1) return;
  const name=names[0];
  if (/物资|物品|装备|器材|工具|东西|材料|全部|所有|它|该物|这些|这件|整批/.test(name)) return;
  const refs=[...story.matchAll(/(?:借来的|所借的?|借用的)([\u4e00-\u9fff]{2,12}?)(?:已经?|现已)?(?:完好|原样|完好无损)归还/gu)]
    .map(m=>m[1]).filter(n=>name.endsWith(n)||n.endsWith(name));
  if (!refs.length) return;
  const alias=[name,...refs].sort((a,b)=>a.length-b.length)[0];
  if (useItems.getState().items.some(it=>it.name.includes(alias)||alias.includes(it.name))) return;
  return alias;
}

function relatedPayment(input:string,story:string,receipts:string[],before:Row,specific:(s:string)=>boolean) {
  if (!payment.test([input,story,...receipts].join('\n'))) return false;
  const loan=returnedLoan(story,receipts);
  const request=loan && !specific(input) && /借用现场(?:可用)?的?(?:器具|工具|设备|器材)/.test(input)
    ? input.replace(/能归还的(?:都|尽量|一并)?归还/u,'') : input;
  if (payment.test(request)) return true;
  for (const [i,body] of [story,...receipts].entries()) {
    for (const part of body.split(/[。？！!?；;\n]/u)) {
      if (!payment.test(part)) continue;
      if (specific(part)) return true;
      if (!i && betweenActors(part,before)) continue;
      if (loan && !payment.test(part.replace('归还','')) &&
          !/作为代价|交接|才可|才能|必须|须先|否则|连同|一并|所有|全都|一起|物资|玩家|背包|及其|随身/.test(part)) {
        const left=part.split('归还')[0];
        const afterName=left.slice(left.lastIndexOf(loan)+loan.length);
        if (left.includes(loan) && /^(?:已经?|现已)?(?:完好|原样|完好无损)$/.test(afterName)) continue;
        if (left.includes(loan) && /^[^，。；]{0,8}(?:没裂|完好|无损|无破损|没有损伤)(?:、[^，。；]{1,12})?[，,](?:可以|能够)原样$/.test(afterName)) continue;
      }
      return true;
    }
  }
  return false;
}

function neutralDeadline(value:unknown) {
  const {属性加成:bonus,...v}=object(value);
  if (bonus!==undefined && (!bonus || typeof bonus!=='object' || Array.isArray(bonus) || Object.keys(bonus).length)) return false;
  return (v.类型==='任务' || (v.类型==='誓约' && typeof v.效果==='string' && v.效果.includes('回归'))) &&
    v.倾向==='neutral' && typeof v.名称==='string' && v.名称.includes('回归时限') &&
    Object.keys(v).every(k=>['名称','时长','类型','表情','效果','描述','来源','倾向','标签'].includes(k)) &&
    !/恢复|回复|提升|增加|获得|奖励|增益|加成|赠送|[+＋]/.test(JSON.stringify(v));
}

// 必须是同一条在途主线的独立救援验收，不能用于其它任务或发奖楼层。
function rescueReceipt(ops:Row[],story:string) {
  if (!usesMainBudget() || !story.trim() || ops.some(o=>typeof o.path!=='string'||o.op==='move')) return;
  const misc=useMisc.getState();
  const done=ops.filter(o=>o.op==='replace'&&o.value===true&&/^\/任务\/T_\d+\/完成本环$/.test(String(o.path)));
  if (done.length!==1) return;
  const id=String(done[0].path).split('/')[2], root='/任务/'+id+'/';
  const tasks=misc.tasks.filter(t=>t.id===id);
  const task=tasks[0];
  if (tasks.length!==1 || !Number.isFinite(task.addedAt) || task.addedAt<=(misc.lastWorldSettleAt??0) ||
      !task.mvuChain || task.status!=='进行中' || task.kind!=='主线' || task.prof ||
      task.locked || task.received || task.receivedGoods || task.worldName!==misc.worldName ||
      !task.rings?.some(r=>r.status==='active') || !ops.some(o=>o.path===root+'状态'&&o.value==='已完成')) return;
  const contract=[task.name,task.desc,task.finale,task.reward,task.penalty,...task.rings.flatMap(r=>[r.goal,r.reward])].join('\n');
  // “失去联系/归途信号”描述受困风险，不是物品移交。物品、条件和实际付出不剔除。
  const cost=contract.replace(/失去(?:了)?(?:联系|联络|音讯|(?:归途|返程|求救|引航|导航|通信|定位|救援)?信号)(?=[。，、；！？\n]|$)/gu,'');
  if (!aid.test(contract) || /提交|捐出|祭献|用作祭|凑足/.test(contract) || paidMaterial.test(cost) || payment.test(contract)) return;
  const prose=story.replace(/[“‘"「『][^”’"」』\n]*[”’"」』]/gu,'')
    .replace(/^\s*(?:>|【任务|\**【候选行动】).*$/gmu,'');
  const parts=prose.split(/[。？！!?；;\n]/u);
  if (!parts.some(s=>safe.test(s)&&!/如若|假如|只要|若能|可能|计划|打算|未能|并未|尚未|仍未|没有|需要|须|还要|等待|即将|准备|打算|预计|目标|才能|确保|失败|无法|禁止|设法/.test(s))) return;
  return {root,parts,contract,task};
}

function plainMaterial(before:Row,key:string) {
  const items=useItems.getState().items;
  const item=items.find(it=>it.id===key), prior=object(object(before.背包)[key]);
  if (!item || item.name!==prior.名称 || prior.数量!==1 || item.quantity!==1 || item.locked || item.archived ||
      item.equipped || item.exchangeCost || isLoanItem(item) || !['工具','材料','凡物'].includes(item.category) ||
      useLocks.getState().locksWithPrefix(lkItemField(item.id,'')).length ||
      item.activeEffect || item.condBonus || /一次性|任务物|交付|消耗后|使用后|服用|治疗|回复|恢复|献祭|技能|增益|附魔/.test([item.effect,...(item.tags??[])].join(''))) return;
  const token=plain.exec(item.name)?.[1];
  if (!token || items.some(it=>it!==item && it.name.includes(token))) return;
  return {item,token};
}

function candidates(ops: Row[], before: Row, story:string, input:string) {
  story=rescueFacts(story);
  const proof=rescueReceipt(ops,story);
  if (!proof) return;
  const {root,parts}=proof;
  const removed=new Map<string,number>(), receipts:string[]=[], castStock:string[]=[];
  const hp=object(before.主角).生命值;
  for (const [i,o] of ops.entries()) {
    const p=String(o.path);
    if (o.op==='remove' && /^\/物品\/I_B1_\d+$/.test(p)) {
      const key=p.split('/')[2];
      if (removed.has(key) || removed.size>=2 || (o.value!=null)) return;
      removed.set(key,i);
    } else if (o.op==='replace'&&p.startsWith(root)&&tail.test(p.slice(root.length))) {
      receipts.push(typeof o.value==='string' ? o.value : JSON.stringify(o.value));
    } else if (o.op==='replace' && /^\/主角\/生命值$/.test(p) && typeof hp==='number' &&
        typeof o.value==='number' && o.value>0 && o.value<=hp) continue;
    else if (o.op==='replace' && (/^\/(?:世界\/(?:时间|天气|地点)|主角\/(?:状态|外观)|装备\/I_B1_\d+\/备注)$/.test(p) || npcNote.test(p))) continue;
    else if (o.op==='insert' && (p==='/经历/-'||/^\/NPC\/C\d+\/记忆\/-$/.test(p))) continue;
    else if (o.op==='replace' && /^\/NPC\/C\d+\/(?:小传|生图标签)$/.test(p) && typeof o.value==='string') continue;
    else if (o.op==='replace' && /^\/NPC\/C\d+\/在场$/.test(p) && o.value===false) continue;
    else if (o.op==='insert' && p==='/限时状态/-' && neutralDeadline(o.value)) continue;
    else if (o.op==='insert' && /^\/NPC\/[^/]+$/.test(p) && object(o.value).姓名===p.slice(5)) {
      const actor=object(o.value);
      castStock.push(JSON.stringify([actor.物品,actor.装备,actor.背包,actor.物品栏,actor.新增物品]));
    } else return;
  }
  const scene=[input,story,...receipts].join('\n');
  if (!removed.size || !safe.test(receipts.join('')) ||
      /(?:须|需要|必须|代价|作为条件|前提|先)[^。！？\n]{0,16}(?:消耗|献出|扣除|耗费|用尽|用掉)|(?:耗尽|消耗|用掉|扣除)[^。！？\n]{0,18}(?:才|方可|才能|换得|作为条件)/.test(scene)) return;
  for (const key of removed.keys()) {
    const token=plainMaterial(before,key)?.token;
    if (!token || castStock.some(x=>x.includes(token)||x.includes(key))) return;
    const specific=(s:string)=>s.includes(token)||s.includes(key);
    if (relatedPayment(input,story,receipts,before,specific)) return;
    const evidence=scene.split(/[。！？!?；;\n]/u).filter(specific);
    // 无法确认归属时也不扣。若正文指明此物，却没有作为临时工具的依据，宁可仍保留整组。
    if (evidence.some(v=>v.split(/[，,]/u).some(part=>
          (specific(part) || !independentLoss(part)) && (paidMaterial.test(part) ||
          /当作报酬|用作代价|付给|交给|割断|一去不回|无法取回|永久留下/.test(part)))) ||
        (parts.some(specific) && !parts.some(s=>specific(s)&&tool.test(s)))) return;
  }
  return removed;
}

// 只能把同一笔“新收到一件白色普通工具”的实物和收据一起挂起。
// 不匹配近似物名、不替人物补货、不规避金额或另一件交割，原始指令仍可核对。
const giftFields=['名称','类型','细分类型','品级','数量','效果','标签','外观','简介','获得途径','备注','产地'];
const tradeCost=/付款|交换|价款|换得|抵债|酬劳|报答|有偿|代缴|作为代价|用作代价|作为条件|作为报酬|当作报酬|任务物|任务道具|收集|持有|提交|领到|领取|凭证|借给|借出|偿还|回收|收取|结清|结账|收购|成交|买下|抵价|消耗/u;
const inventoryGoal=/交接|收货|接收|收到|取回|获得|领用|收下|携带|拿到|接过|拿取|(?:取得|利用|借助|使用|需要|靠|必备|以|凭|先用).{0,12}(?:物件|物品|这件|此物|它|材料|道具|装备|工具|物资|器材|信物)|(?:才可|方可|才能|否则).{0,12}(?:获救|撤离|救人|过关|达成)/u;
const receive=/塞(?:进|到|入|给)|递(?:给|来|到)|交到|送给|赠给|放(?:进|入|到)/u;
function inventoryWear(before:Row, path:string, value:unknown, actor:string) {
  const hit=/^\/NPC\/(C\d+)\/物品\/(I_C\d+_\d+)\/耐久$/.exec(path);
  if (!hit || hit[1]!==actor || !hit[2].startsWith('I_'+actor+'_')) return false;
  const old=object(object(before.背包)[hit[2]]);
  const parse=(v:unknown)=>typeof v==='string' ? /^(\d{1,6})\/(\d{1,6})$/.exec(v) : null;
  const from=parse(old.耐久),to=parse(value);
  return !!(from && to && from[2]===to[2] && Number(to[1])>0 && Number(to[1])<Number(from[1]));
}

export function rescueTransferHold(raw:unknown[],before:Row,story:string,input:string,error:unknown) {
  if (!(error instanceof MvuValidationError) || !error.message.startsWith('MVU 交易未结算，对方没有足够的')) return;
  const ops=raw.map(object);
  const stock=ops.findIndex(o=>o.op==='insert'&&o.path==='/物品/-');
  const trade=ops.findIndex(o=>o.op==='insert'&&o.path==='/交易事件/-');
  if (stock<0 || trade<0) return;
  const item=object(ops[stock].value),deal=object(ops[trade].value);
  const actor=deal.对方, name=item.名称;
  if (typeof name!=='string' || name.trim()!==name || name.length<2 ||
      error.message!=='MVU 交易未结算，对方没有足够的'+name ||
      typeof actor!=='string' || !/^C\d+$/.test(actor) || deal.类型!=='转移' ||
      Object.keys(deal).length!==3 || !Array.isArray(deal.收到) || deal.收到.length!==1) return;
  const receipt=object(deal.收到[0]);
  if (Object.keys(receipt).length!==2 || receipt.编号!=='/物品/0' || receipt.数量!==1 ||
      item.类型!=='工具' || item.品级!=='白色' || item.数量!==1 || !ordinaryAdd.safeParse(item).success ||
      !Object.keys(item).every(k=>giftFields.includes(k)) ||
      tradeCost.test(JSON.stringify(item)) || /任务|奖励|钥匙|信物|通行|治疗|祝福|攻击|增益|技能|一次性|[+＋]/.test(JSON.stringify(item))) return;
  const source=object(object(before.在场NPC)[actor]);
  const who=useNpc.getState().npcs[actor], key=itemKey(name);
  if (!who?.onScene || who.worldName!==useMisc.getState().worldName || source.在场!==true ||
      !source.背包 || !key || who.items.some(i=>itemKey(i.name)===key) ||
      Object.values(object(source.背包)).some(v=>itemKey(String(object(v).名称))===key) ||
      useItems.getState().items.some(i=>itemKey(i.name)===key)) return;

  const proof=rescueReceipt(ops,story);
  if (!proof) return;
  const {root,parts,task,contract}=proof;
  const kind=typeof item.细分类型==='string' && item.细分类型.length>=2 && name.includes(item.细分类型)
    ? item.细分类型 : name;
  const references=(s:string)=>s.includes(kind)||s.includes(name)||s.includes('/物品/0');
  const messages=parts.map(s=>s.trim()).filter(s=>s.startsWith('主线《'+task.name+'》'));
  // 目标、主线回执、其他人物和正文中的交割条件不能依赖这件未核实的物品。
  const hand=parts.filter(s=>references(s) && receive.test(s) && /你(?:的)?(?:手|掌)|递给你|塞给你|送给你/.test(s));
  const independent=[contract,input,...messages].join('\n');
  const notices=messages.flatMap(s=>{
    const done=/^第([一二两三四五六七八九十\d]+)环已(?:完成|达成)/.exec(s.slice(task.name.length+4));
    return done ? [cnNum(done[1])] : [];
  });
  const pending=task.rings!.filter(r=>r.status==='active'||r.status==='planned');
  if (pending.length!==notices.length || pending.some((r,i)=>r.optional||r.idx!==notices[i]) ||
      hand.length!==1 || references(independent) || tradeCost.test(independent) || inventoryGoal.test(independent) ||
      payment.test(hand[0].replace(receive,'')) || tradeCost.test(hand[0]) || paidMaterial.test(hand[0]) ||
      /还未|并未|尚未|不肯|拒绝|若|假如|可能|打算|准备|需要|必须|才能|才可|就能|只要|作为|奖励|报酬|代价|换取/.test(hand[0]) ||
      !messages.some(s=>/第.{1,3}环已(?:完成|达成)/.test(s)&&safe.test(s)) ||
      !messages.some(s=>/终局达成|全部目标已达成|已全部完成/.test(s))) return;
  const other=parts.filter(s=>s!==hand[0]).join('\n').replace(/交易(?:广场|所|大厅|场|区|中心|街|市场)/gu,'');
  if (payment.test(other) || tradeCost.test(other) || payment.test(input) ||
      /(?:必须|须先|需要|前提|靠|凭|利用|用上|先用).{0,12}(?:该物|此物|这件|此物品|这份|此工具|这把|这个工具)|(?:才可|方可|才能|否则).{0,12}(?:获救|撤离|救人|过关|达成)/u.test(other)) return;

  const updates=new Map<string,unknown>(), cast:number[]=[];
  for (const [i,o] of ops.entries()) {
    if (i===stock || i===trade) continue;
    const p=String(o.path), text=JSON.stringify(o);
    if (references(text)||payment.test(text)||tradeCost.test(text)) return;
    if (o.op==='replace' && p.startsWith(root) && tail.test(p.slice(root.length))) {
      const k=p.slice(root.length);
      if (updates.has(k)) return;
      updates.set(k,o.value);
    } else if (o.op==='replace' && (/^\/(?:世界\/(?:时间|天气|地点)|主角\/(?:外观|状态))$/.test(p) ||
        (npcNote.test(p) && !p.includes('/物品/')) || inventoryWear(source,p,o.value,actor))) continue;
    else if (o.op==='insert' && (p==='/经历/-'||/^\/NPC\/C\d+\/记忆\/-$/.test(p))) continue;
    else if (o.op==='replace' && /^\/势力\/F\d+\/(?:资产|资源|对主角态度)$/.test(p)) continue;
    else if (o.op==='insert' && /^\/势力\/F\d+\/大事\/-$/.test(p)) continue;
    else if (o.op==='insert' && /^\/NPC\/[^/]+$/.test(p) && object(o.value).姓名===p.slice(5)) {
      const n=object(o.value);
      if (n.姓名===source.姓名 || n.装备 || n.背包 || n.新增物品 || (n.物品!==undefined &&
          (!Array.isArray(n.物品) || n.物品.some(v=>object(v).类型!=='防具'||object(v).品级!=='白色')))) return;
      cast.push(i);
    } else return;
  }
  const summary=updates.get('本环总结');
  if (inventoryGoal.test(JSON.stringify([...updates])) || typeof summary!=='string' || !/安置|获救|救回|脱险|安全|撤离|(?:全员|全部|全数)撤[入至回]/.test(summary) ||
      /未完成|未达成|尚未|未通过|尚缺|仅计划|预告|待核实|尚需|仍需/.test(JSON.stringify([...updates]))) return;
  return {held:[stock,trade].sort((a,b)=>a-b),cast,name};
}


// 尚未结案的连续分环只接受逐环可核对的交接，不能以现场耗材免除交付或发奖门槛。
// “借来的器材用了大半”与“现场器材耗光”可能同时成立。没有玩家库存归属的证据，
// 只挂起有争议的整件 remove，不替换成部分扣款，也不改写归属或剩余数量。
function borrowedDuringHandoff(ops:Row[],before:Row,story:string,input:string) {
  if (!usesMainBudget() || !story.trim()) return;
  const done=ops.filter(o=>o.op==='replace' && o.value===true && /^\/任务\/T_\d+\/完成本环$/.test(String(o.path)));
  if (done.length!==1) return;
  const id=String(done[0].path).split('/')[2], prefix='/任务/'+id+'/';
  const misc=useMisc.getState(),tasks=misc.tasks.filter(t=>t.id===id),t=tasks[0];
  if (tasks.length!==1 || !t.mvuChain || t.kind!=='主线' || t.status!=='进行中' || t.prof || t.locked ||
      t.received || t.receivedGoods || t.awaitingNextRing || !t.rings || !t.currentRing ||
      !Number.isFinite(t.addedAt) || t.addedAt<=(misc.lastWorldSettleAt??0) || t.worldName!==misc.worldName) return;
  const fields=new Map<string,unknown>(),removed=new Map<string,number>(),side:Row[]=[];
  for (const [i,o] of ops.entries()) {
    if (typeof o.path!=='string') return;
    const p=o.path;
    if (o.op==='remove' && /^\/物品\/I_B1_\d+$/.test(p) && o.value==null && !removed.size) {
      removed.set(p.split('/')[2],i);
    } else if (o.op==='replace' && p.startsWith(prefix) && /^(?:进度|完成本环|本环总结|后续达成)$/.test(p.slice(prefix.length))) {
      const k=p.slice(prefix.length);
      if (fields.has(k)) return;
      fields.set(k,o.value);
    } else if (o.op==='replace' && (/^\/(?:世界\/(?:时间|天气|地点)|主角\/(?:状态|外观))$/.test(p) ||
        (npcNote.test(p) && !p.includes('/物品/')) || /^\/NPC\/C\d+\/私密档案$/.test(p))) continue;
    else if (o.op==='insert' && (p==='/经历/-'||/^\/NPC\/C\d+\/记忆\/-$/.test(p))) continue;
    else if (o.op==='replace' && /^\/物品\/I_B1_\d+\/(?:简介|备注)$/.test(p) && typeof o.value==='string') side.push(o);
    else if (o.op==='insert' && /^\/NPC\/C\d+\/物品\/-$/.test(p)) {
      const v=object(o.value);
      if (v.类型!=='工具'||v.品级!=='白色'||v.数量!==1||!Object.keys(v).every(k=>giftFields.includes(k))) return;
      side.push(o);
    } else if (o.op==='replace' && /^\/势力\/F\d+\/资源$/.test(p) && typeof o.value==='string') side.push(o);
    else if (o.op==='insert' && /^\/势力\/F\d+\/大事\/-$/.test(p)) side.push(o);
    else return;
  }
  const first=fields.get('本环总结'),progress=fields.get('进度'),next=fields.get('后续达成');
  if (removed.size!==1 || typeof first!=='string' || typeof progress!=='string' || !Array.isArray(next) || !next.length ||
      next.some(v=>!Number.isSafeInteger(object(v).序号)||typeof object(v).总结!=='string') ||
      t.currentRing+next.length>=t.rings.length || t.rings.some(r=>r.reward)) return;
  const facts=rescueFacts(story).replace(/[“‘"「『][^”’"」』\n]*[”’"」』]/gu,'');
  if (!namedReceipts(t,facts,progress,first,next,false)) return;
  const key=[...removed.keys()][0], material=plainMaterial(before,key);
  if (!material) return;
  const {token,item}=material;
  const contract=[t.name,t.desc,t.finale,t.reward,t.penalty,...t.rings.flatMap(r=>[r.goal,r.reward])].join('\n');
  const title=JSON.stringify(side), records=[first,JSON.stringify(next),progress].join('\n');
  if (payment.test(contract)||paidMaterial.test(contract)||/捐|提交|交清|核销|收缴|献出|交齐/.test(contract)||
      contract.includes(token)||input.includes(token)||title.includes(token)||title.includes(key)||
      /(?:须|必须|需要|前提|代价)[^。！？\n]{0,14}(?:消耗|交付|献出|耗尽|用完)/.test(input)) return;
  const relevant=[input,facts,records].join('\n').split(/[。？！!?；;\n]/u).filter(s=>s.includes(token)||s.includes(key));
  if (relevant.some(s=>s.includes(key)||s.includes(item.name)||payment.test(s)||
      /背包|行囊|自有|自备|自带|自己|我带|你带|随身|私有|库存|必须|必须先|才能|前提|作为代价|报酬/.test(s))) return;
  const partial=/用去|耗去|消耗|用了/;
  const matches=(s:string)=>s.includes(token)&&partial.test(s)&&/(?:一小半|一大半|大半|一半|部分|半截)/.test(s);
  const sentences=facts.split(/[。？！!?；;\n]/u);
  if (!sentences.some(s=>s.includes(token)&&/(?:借来|借用|借到|所借)/.test(s)&&(tool.test(s)||/(?:绕|兜|捆)(?:紧|了)?[一二三四五六七八九十两\d]+圈/.test(s))) ||
      !sentences.some(matches) || !records.split(/[。？！!?；;\n]/u).some(matches)) return;
  return removed;
}

// 必须每件都实际触发“缺少消耗证据”这一异常。只用未删去的原始指令重新预检，
// 不写快照、不补任务、不发奖励；任何其余错误都退回既有的关联组处理。
export function rescueMaterialHold<T>(ops:unknown[], before:Row, story:string, input:string, error:unknown,
  attempt:(indices:number[])=>T) {
  if (!(error instanceof MissingConsumptionEvidence)) return;
  const rows=ops.map(object);
  const removed=candidates(rows,before,story,input) ?? borrowedDuringHandoff(rows,before,story,input);
  if (!removed) return;
  const held:number[]=[];
  for (let i=0;i<removed.size;i++) {
    if (!(error instanceof MissingConsumptionEvidence) || !error.itemId) return;
    const index=removed.get(error.itemId);
    if (index===undefined||held.includes(index)) return;
    held.push(index);
    held.sort((a,b)=>a-b);
    try {
      const result=attempt(ops.map((_,j)=>j).filter(j=>!held.includes(j)));
      return held.length===removed.size ? {result,held} : undefined;
    } catch(next){error=next;}
  }
}
