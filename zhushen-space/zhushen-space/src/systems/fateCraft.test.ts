import { describe, expect, it, vi } from 'vitest';
import { craft, defaultCraft, freshStock, prepareCraft, type Craft } from './fateCraft';

const purse={HP:100000,MP:100000,SP:100000};
const run=(patch:Partial<Craft>,n=10)=>craft({...defaultCraft,...patch},purse,undefined,sides=>Math.min(n,sides));
describe('工坊制作',()=>{
  it('基础加工仅产地修正有浮动时取骰，不耗三项资源与经验',()=>{
    expect(run({type:'基础加工',quality:'普通',batch:10})).toMatchObject({quantity:10,result:'免检',draws:[],stock:purse,xpGain:0});
    expect(run({type:'基础加工'})).toMatchObject({faces:[],draws:[{sides:3}],outputDC:5});
  });
  it('四个行业分别使用对应属性',()=>{
    const attrs=(['锻造','炼金','裁缝','烹饪'] as const).map(trade=>prepareCraft({...defaultCraft,trade},purse).spec.attr);
    expect(attrs).toEqual(['力量','智力','敏捷','精神']);
  });
  it('图纸限制只约束批量成品，按最终数量计算费用',()=>{
    expect(run({batch:10})).toMatchObject({quantity:1,paid:{HP:60,MP:60,SP:480},xpGain:400});
    expect(run({batch:10,blueprint:true})).toMatchObject({quantity:10,paid:{HP:600,MP:600,SP:4800},xpGain:400});
    expect(run({batch:10,type:'半成品'})).toMatchObject({quantity:10,xpGain:200});
  });
  it('投入品质不足降一级，许可影响认证',()=>{
    const c={...defaultCraft,quality:'史诗' as const,paired:false};
    expect(prepareCraft(c,purse)).toMatchObject({q:2,controlled:true});
    const good=run({...c,licensed:true},20), other=run(c,20);
    expect(good.ok&&good.effects).toContain('工坊认证徽记');
    expect(other.ok&&other.effects).not.toContain('工坊认证徽记');
  });
  it('资源不足不取骰，不消耗资源',()=>{
    const roll=vi.fn(()=>12), s=freshStock(1);
    const out=craft({...defaultCraft,quality:'神话'},s,undefined,roll);
    expect(out).toMatchObject({ok:false,stock:s,draws:[]});
    expect(roll).not.toHaveBeenCalled();
  });
  it('劣势同池取低、成品自然一全损，半成品与普通失败损耗一半',()=>{
    const seq=[18,1];
    const out=craft({...defaultCraft,tier:2},purse,undefined,()=>seq.shift()!);
    expect(out).toMatchObject({loss:100,chosen:1,result:'大失败',draws:[{label:'P1'},{label:'P2'}],xpGain:0});
    expect(run({type:'半成品'},1)).toMatchObject({loss:50,result:'失败',quantity:0});
    expect(run({},2)).toMatchObject({loss:50,result:'失败',quantity:0});
  });
  it('精益求精按批量多给10%，单件成品增词条，半成品降低下一工序修正',()=>{
    const best={tier:5,kit:'神话' as const};
    expect(run({...best,batch:10,blueprint:true},20)).toMatchObject({quantity:11,paid:{HP:660},xpGain:400});
    expect(run({...best,type:'半成品'},20)).toMatchObject({result:'精益求精',outputDC:2});
    const out=run(best,20);
    expect(out.ok&&out.effects).toHaveLength(2);
    expect(out.ok&&out.draws.map(d=>d.label)).toEqual(['P1','P2','Pd11-1']);
  });
  it('优势天然一仍有 0.25% 的全损风险，层级压制与满级无经验',()=>{
    const c={...defaultCraft,tier:7};
    expect(prepareCraft(c,purse).chance).toBe(99.75);
    expect(run(c,1)).toMatchObject({result:'大失败',loss:100});
    expect(run(c,15)).toMatchObject({xpGain:0});
  });
});
