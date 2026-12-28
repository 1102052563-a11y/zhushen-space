import { useMisc, type ArchivedTask, type MiscTask } from '../store/miscStore';
import type { captureTurnValues } from './turnChanges';
import { sameWorld } from './worldScope';

type Snapshot=ReturnType<typeof captureTurnValues>;
const ignored=/乐园币|灵魂钱币|潜能点|属性点|技能点|经验值|声望|称号|世界之源|成就|熟练度|好感度|强化等级|权限|金币|银币|铜币/;
const unit=/^(?:枚|份|支|瓶|把|件|粒|块|个|袋|张|包|只|卷|组|本|颗|封)/;
const done=(t:MiscTask)=>/^(?:已)?(?:成功|完成|达成)$/.test(t.status);

/** 只提取有明确名称的实物约定。技能、货币、可选奖励和概率掉落不作为交付数。 */
export function deliveryLines(t:MiscTask) {
  const items=new Map<string,number>();
  if (done(t) && typeof t.reward==='string') {
    for (const raw of t.reward.slice(0,3000).normalize('NFKC').replace(/[*]{2}/g,'').split(/[;；。+\n、]/)) {
      const piece=raw.replace(/\([^)]*\)/g,'').trim();
      if (/任选|随机|概率|可能|其中之一|二选一|有机会|最多|至少|视情况|择一/.test(raw) || /或/.test(piece)) continue;
      const marked=[...piece.matchAll(/[「『“【《]([^」』”】》\n]{2,48})[」』”】》](?:\s*(?:×|x|\*|X)\s*(\d{1,4})(?!\d))?/g)];
      const loose=/^(?:(?:奖励|领取|获得|材料|交付|物品|道具|装备|补给)\s*[:：]\s*)?([\p{L}·-]{2,30})\s*[×xX*]\s*(\d{1,4})(?!\d)\s*(?:枚|份|支|瓶|把|件|个|组|块|张)?[,.]?$/u.exec(piece);
      for (const m of marked.length?marked:loose?[loose]:[]) {
        const name=m[1].trim();
        const left=piece.slice(0,m.index), right=piece.slice((m.index??0)+m[0].length);
        if (!name || ignored.test(name) || /^(?:提升|强化|升级|熟练|分支|解锁|学习|捕声|进阶)/.test(right) ||
            /(?:称号|天赋|技能|成就|获得称号|解锁|专精|熟练度)\s*[:：]?$/.test(left)) continue;
        if (!m[2] && !/(?:材料|物品|道具|装备|容器|补给|药剂|换得|交付|发放|交给|领取|赠送)\s*[:：]?$/.test(left)) continue;
        if (m[2] && right && /\d/.test(right.replace(unit,'').split(/[,，\s]/)[0])) continue;
        const expected=Number(m[2]??1);
        if (expected>0 && expected<=9999 && !items.has(name)) items.set(name,expected);
        if (items.size>=12) break;
      }
      if (items.size>=12) break;
    }
  }
  return [...items].map(([name,expected])=>{
    const logged=Array.isArray(t.receivedGoods)?t.receivedGoods.find(g=>g?.name===name)?.qty:undefined;
    const received=logged && Number.isSafeInteger(logged) && logged>0 ? Math.min(logged,expected):0;
    return {name,expected,received,left:expected-received};
  });
}

export function deliveryDraft(t:MiscTask) {
  const rows=deliveryLines(t);
  const list=rows.map(i=>i.name+' 已核实 '+i.received+'/'+i.expected+(i.left?'，尚待核实 '+i.left:'')).join('；');
  return '我拿出「'+t.name+'」（'+t.id+'）的回执核对报酬。'+(list?'本地交接记录为 '+list+'。请只查未核实项和其他未结报酬。':'请列清已交付和待领取的部分。')+
    '说明剩余手续与地点。请核实名称不一致的物品，已领的不重复发放。';
}

function totals(items:Snapshot['items']) {
  const result=new Map<string,number>();
  for (const item of items) result.set(item.name,(result.get(item.name)??0)+item.quantity);
  return result;
}

/** 连续两次实收快照才计数，不把历史存量、购买、移格或其他任务的同名物品记为新到账。 */
export function recordDeliveries(before:Snapshot, after:Snapshot, input:string, text:string):ArchivedTask[] {
  if (!sameWorld(before.worldName,after.worldName) || !after.archivedTasks.length || before.items===after.items) return after.archivedTasks;
  const prev=totals(before.items), next=totals(after.items);
  const story=text.split(/<(?:UpdateVariable|state|dnd-check|choices)\b/i)[0].replace(/[*]/g,'');
  const lines=story.split(/[。\n；;]/).filter(s=>/(?:交付|补发|领取|领到|交给|拿到|拿走|到手|入手|入包|入库|收到|已发放|放进|发到|签收|递给|装进|收下|交接|换得|发给)/.test(s) &&
    !/(?:购买|买下|买入|换购|花掉|自费|待交付|尚未|未发放|没有|未领|预计|拒绝|稍后|计划|可以|若是|捡到|拾取|预告|将会)/.test(s));
  if (!lines.length) return after.archivedTasks;
  const linked=after.archivedTasks.filter(t=>!t.rewardChecked && sameWorld(t.worldName,after.worldName) && done(t) &&
    t.settledAt>(before.world.lastWorldSettleAt??0) &&
    ((t.name?.length>=2 && (story.includes(t.name)||input.includes(t.name))) ||
      (t.id && (story.includes(t.id)||input.includes(t.id)))));
  const matches=linked.flatMap(t=>deliveryLines(t).filter(item=>item.left && lines.some(s=>s.includes(item.name))).map(item=>({t,item})));
  if (!matches.length) return after.archivedTasks;
  let changed=false;
  const updates=after.archivedTasks.map(t=>{
    if (!matches.some(m=>m.t===t)) return t;
    const old=before.archivedTasks.find(x=>x.id===t.id && x.settledAt===t.settledAt);
    const prior=old?deliveryLines(old):[];
    const receivedGoods=deliveryLines(t).flatMap(item=>{
      const eligible=matches.filter(m=>m.item.name===item.name);
      const delta=(next.get(item.name)??0)-(prev.get(item.name)??0);
      const recorded=prior.find(x=>x.name===item.name)?.received??0;
      const add=item.received===recorded && eligible.length===1 && eligible[0].t===t && Number.isSafeInteger(delta) && delta>0 && delta<=item.left ? delta:0;
      return item.received+add>0?[{name:item.name,qty:item.received+add}]:[];
    });
    if (!receivedGoods.length || JSON.stringify(receivedGoods)===JSON.stringify(t.receivedGoods)) return t;
    changed=true;
    return {...t,receivedGoods};
  });
  return changed?updates:after.archivedTasks;
}

export function rememberDeliveries(before: Snapshot, after: Snapshot, input: string, text: string) {
  const next=recordDeliveries(before,after,input,text);
  if (next!==after.archivedTasks && useMisc.getState().archivedTasks===after.archivedTasks)
    useMisc.setState({archivedTasks:next});
}
