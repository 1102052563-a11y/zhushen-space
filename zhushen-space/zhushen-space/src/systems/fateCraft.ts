import type { StoryActor } from './storyTypes';
import { createPool, type TableDraw } from './tablePool';

export const trades = {
  锻造: { attr: '力量', key: 'str', chain: ['寒铁矿','寒铁锭','寒铁板','霜锋短刀'], extras: ['星砂','淬火钢'], trait: '寒铁 · 锋锐', effect: '物理攻击', bonus: '霜纹 · 额外冰伤' },
  炼金: { attr: '智力', key: 'int', chain: ['月露草','月露粉','澄净药基','凝露药剂'], extras: ['清泉水','薄荷精萃'], trait: '月露 · 回春', effect: '恢复 HP', bonus: '清凉 · 恢复 MP' },
  裁缝: { attr: '敏捷', key: 'agi', chain: ['银丝茧','银丝线','银丝布','银丝披肩'], extras: ['麻纤维','皮革衬里'], trait: '银丝 · 坚韧', effect: '物理防御', bonus: '银纹 · 能量防御' },
  烹饪: { attr: '精神', key: 'cha', chain: ['金麦穗','金麦粉','发酵面团','蜜麦面包'], extras: ['酵母','野蜂蜜'], trait: '金麦 · 饱腹', effect: '恢复 SP', bonus: '蜜香 · 恢复 HP' },
} as const;
export const types = ['基础加工','半成品','成品'] as const;
export const qualities = ['普通','优良','稀有','史诗','传说','神话'] as const;
export const kits = {
  简易: { add: 0, less: 0, refine: 0 },
  稀有: { add: 4, less: 4, refine: 0 },
  史诗: { add: 7, less: 7, refine: 2 },
  神话: { add: 15, less: 8, refine: 10 },
} as const;
export type Craft = {
  trade: keyof typeof trades; type: typeof types[number]; quality: typeof qualities[number];
  tier: number; kit: keyof typeof kits; batch: 1|10|20; licensed: boolean; blueprint: boolean;
  paired: boolean; inputDC?: number;
};
export const defaultCraft: Craft = { trade:'锻造',type:'成品',quality:'稀有',tier:3,kit:'稀有',batch:1,licensed:false,blueprint:false,paired:true };
export type Stock = { HP: number; MP: number; SP: number };
export const bars = ['HP','MP','SP'] as const;
const material = [[0,0],[1,2],[3,5],[6,9],[10,15],[16,25]];
const fixed = [[5,25],[45,85],[120,180],[220,450],[600,1100],[1400,2500]];
const resource = [[45,75],[150,300],[500,800],[1200,2000],[2600,4800],[5900,11000]];
const difficulty = [6,10,16,22,30,40];
const xp = [50,120,400,1200,3000,6000];
const xpLimit = [100,1000,4000,10000,25000,50000,0];
// 训练工坊固定每件工时和资源总量，按行业分摊；材料取各品质中值，可延用上一批的实际 DC。
const jobs = [60,180,600,1200,3000,5000];
const midpoint = (q: number) => Math.round((material[q][0] + material[q][1])/2);
const attr = (tier: number, key: keyof StoryActor['attrs'], actor?: StoryActor) => {
  const a = actor?.attrs;
  const ratio = a ? a[key] * 5 / Math.max(1,a.str+a.agi+a.int+a.con+a.cha) : 1;
  return Math.max(1,Math.min(6+tier*2,Math.round((4+tier*2)*ratio)));
};
export function freshStock(t: number, actor?: StoryActor): Stock {
  const str=attr(t,'str',actor),agi=attr(t,'agi',actor),int=attr(t,'int',actor),cha=attr(t,'cha',actor),con=attr(t,'con',actor);
  const m=[1,2.5,6,15,35,80,160][t-1];
  return {HP:con*100*[1,2,4,10,20,40,100][t-1]+str+agi+int+cha+con, MP:(int+cha)*50*m, SP:(str+agi)*50*m};
}
function multiply(s:Stock,n:number):Stock { return {HP:s.HP*n,MP:s.MP*n,SP:s.SP*n}; }
export function prepareCraft(c:Craft, stock:Stock, actor?: StoryActor) {
  const spec=trades[c.trade],stage=types.indexOf(c.type), grade=qualities.indexOf(c.quality);
  const raw=stage===0, final=stage===2;
  const batch=final&&!c.blueprint?1:c.batch;
  const q=raw||c.paired?grade:Math.max(0,grade-1);
  const controlled=!raw&&grade>=3;
  const base=difficulty[q], kit=kits[c.kit];
  const primary=raw?0:c.inputDC??midpoint(grade);
  const secondary=raw?0:midpoint(q);
  const dc=base+primary+secondary-kit.less;
  const core=attr(c.tier,spec.key,actor), mod=core+kit.add;
  const gap=c.tier-q-1;
  const edge=gap===0?'正常':gap>0?'优势':'劣势';
  const goal=dc+20-kit.refine;
  function gradeFor(face:number){
    if(raw)return '免检';
    if(final&&face===1)return '大失败';
    if(mod+face>=goal)return '精益求精';
    if(mod+face>=dc||gap>2)return '成功';
    return '失败';
  }
  // 直接数面，预览完全不取骰，包含成品自然 1、层级压制以及精益求精。
  let ok=0, excellent=0;
  for(let n=1;n<=20;n++){
    const weight=gap===0?20:gap>0?2*n-1:41-2*n;
    const grade=gradeFor(n);
    if(grade==='精益求精')excellent+=weight;
    if(grade!=='失败'&&grade!=='大失败')ok+=weight;
  }
  const total=raw?0:jobs[q];
  const mp=total*(c.trade==='炼金'?0.8:c.trade==='锻造'?0.1:0.4);
  const per={HP:total/10,MP:Math.round(mp),SP:total-total/10-Math.round(mp)};
  const reserve=multiply(per,batch+(batch>1&&excellent?batch/10:0));
  const missing=bars.filter(k=>stock[k]<reserve[k]);
  const materials=[spec.chain[stage]+' ×'+batch,...(raw?[]:[spec.extras[stage-1]+' ×'+batch])];
  const minutes=(raw?5:[10,20,40,90,180,420][q])*batch;
  return {spec,stage,grade,raw,final,batch,q,controlled,base,kit,primary,secondary,dc,core,mod,edge,gap,goal,gradeFor,
    chance:ok/4,excellent:excellent/4,per,reserve,missing,minutes,materials,product:spec.chain[stage+1]};
}

export function craft(c:Craft,stock:Stock,actor?:StoryActor,roll?:(sides:number)=>number){
  const p=prepareCraft(c,stock,actor);
  const pool=createPool(roll);
  const draws:TableDraw[]=pool.draws;
  if(p.missing.length) return {ok:false as const, missing:p.missing,stock,draws};
  const faces:number[]=[];
  if(!p.raw) for(let i=0;i<(p.gap===0?1:2);i++) faces.push(pool.take('P',20,c.trade+'检定').value);
  const chosen=p.raw?0:p.gap<0?Math.min(...faces):Math.max(...faces);
  const result=p.gradeFor(chosen);
  const fine=result==='精益求精';
  const loss=result==='大失败'?100:result==='失败'?50:0;
  const quantity=loss?0:p.batch+(fine&&p.batch>1?p.batch/10:0);
  const paid=multiply(p.per,quantity||p.batch);
  const left={HP:stock.HP-paid.HP,MP:stock.MP-paid.MP,SP:stock.SP-paid.SP};
  const xpGain=loss||p.raw||p.gap>2?0:Math.min(xpLimit[c.tier-1],xp[p.q]*(p.final?1:0.5));
  let outputDC:number|undefined;
  const effects:string[]=[];
  if(!loss&&!p.final){
    const [lo,hi]=material[fine&&p.batch===1?Math.max(0,p.q-1):p.q];
    outputDC=lo===hi?lo:lo+pool.take('P',hi-lo+1,'材料 DC 浮动').value-1;
    effects.push(p.spec.trait,'下道工序 DC +'+outputDC);
  }
  if(!loss&&p.final){
    const [lo,hi]=(c.trade==='锻造'||c.trade==='裁缝'?fixed:resource)[p.q];
    const percent=(fine?90:40)+pool.take('P',fine?11:21,'成品区间').value-1;
    const value=Math.round(lo+(hi-lo)*percent/100);
    effects.push(p.spec.effect+' +'+value+'（品质区间 '+percent+'%）');
    if(fine&&p.batch===1)effects.push(p.spec.bonus+' +'+lo);
  }
  if(!loss&&p.controlled&&c.licensed)effects.push('工坊认证徽记');
  return {ok:true as const,result,faces,chosen,loss,quantity,paid,stock:left,xpGain,outputDC,effects,draws};
}
