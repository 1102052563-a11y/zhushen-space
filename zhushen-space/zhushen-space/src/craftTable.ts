import './craftTable.css';
import type { StoryActor } from './systems/storyTypes';
import { actorTier } from './systems/fateBattle';
import { bars, craft, defaultCraft, freshStock, kits, prepareCraft, qualities, trades, types,
  type Craft, type Stock } from './systems/fateCraft';

const summary=(s:Stock)=>bars.map(k=>k+' '+s[k]).join(' · ');
export function mountCraftTable(element:HTMLElement,actor?:StoryActor):()=>void {
  const root=document.createElement('div');
  root.className='fc44';
  element.replaceChildren(root);
  let c:Craft={...defaultCraft,tier:actorTier(actor)};
  let stock=freshStock(c.tier,actor);
  let next:Craft|undefined;
  let log:string[]=[];
  const select=(key:keyof Craft,label:string,list:readonly (string|number)[])=>
    `<label>${label}<select name="${key}">${list.map(v=>`<option${v===c[key]?' selected':''}>${v}</option>`).join('')}</select></label>`;
  const check=(key:keyof Craft,label:string)=>`<label><input type="checkbox" name="${key}"${c[key]?' checked':''}> ${label}</label>`;
  function render(){
    const p=prepareCraft(c,stock,actor);
    root.innerHTML=`<div class="fc-paper">
      <div class="fc-top"><strong>生产工坊</strong><button type="button" data-work="reset">重置演练</button></div>
      <section><b>01　生产准备</b>
        <div class="fc-form">
          ${select('trade','行业',Object.keys(trades))}${select('type','工序',types)}
          ${select('quality','主材品质',qualities)}${select('batch','计划数量',[1,10,20])}
          ${select('tier','生命层级',[1,2,3,4,5,6,7])}${p.raw?'':select('kit','工坊工具',Object.keys(kits))}
        </div>
        <div class="fc-check">
          ${p.raw?'':check('paired','副材同品质')}
          ${p.final?check('blueprint','持有图纸'):''}
          ${p.controlled?check('licensed','持有许可'):''}
        </div>
        <strong>${p.materials.join(' ＋ ')} → ${p.product} ×${p.batch}</strong>
        <p>${qualities[p.q]} · ${p.minutes} 分钟 · ${p.final?c.blueprint?'图纸可批量':'无图纸，按单件制作':'无需图纸'}
          ${p.grade!==p.q?' · 副材低一档，产物降级':''}
          ${p.controlled?c.licensed?' · 可获认证':' · 无许可，不附徽记':''}</p>
        <div class="fc-stock">${bars.map(k=>`<span>${k}　${stock[k]} <em>需 ${p.reserve[k]}</em></span>`).join('')}</div>
      </section>
      <section><b>02　制作检定</b>
        ${p.raw?'<p>基础加工免检，只耗时间。材料的 DC 修正在对应品质区间内另行生成。</p>':`
        <div class="fc-odds"><strong>${p.chance}% 可产出</strong><span>其中精益求精占全部尝试的 ${p.excellent}%</span></div>
        <p>${p.spec.attr} ${p.core} + 工具 ${p.kit.add} + ${p.edge}${p.gap===0?' D20':p.gap>0?' 2D20 取高':' 2D20 取低'}
        <br>DC ${p.base} + 主材 ${p.primary} + 副材 ${p.secondary} − 工具 ${p.kit.less} = ${p.dc} · 精益求精 ≥ ${p.goal}
        ${p.gap>2?' · 层级压制':''}</p>`}
        <div class="fc-actions">
          <button type="button" data-work="make"${p.missing.length?' disabled':''}>${p.missing.length?p.missing.join('/')+' 不足':p.raw?'直接加工':'锁定投入并掷骰'}</button>
          <button type="button" data-work="rest">补满资源</button>
        </div>
      </section>
      <section aria-live="polite"><b>03　制作结算</b>
        ${next?'<button type="button" data-work="carry">沿用产物 DC 进入下一工序 →</button>':''}
        ${log[0]||'<p>尚未开工。每次制作仅检定一次，分数和消耗将保留在这里。</p>'}
        ${log.length>1?`<details><summary>历史批次（${log.length-1}）</summary>${log.slice(1).join('')}</details>`:''}
      </section>
      <details><summary>演练规则与资源说明</summary><p>工坊只使用模拟物资，切换层级时补满资源。${actor?'按当前角色五维比例折算，魅力映射精神。':''}
      两种同品质投入物可保持品质。批量精益求精多产 10%，开工时为可能的增产预留资源，实际按产量付费，失败按开工数量付费。失败损耗 50%，成品选中自然 1 全损。单件精益求精使半成品 DC 修正降一档，成品追加词条。层级高出两层以上时压制成功，成品自然 1 仍优先。经验按单批品质结算，层级压制或满级无经验。</p>
      <p>材料默认取本品质 DC 中值。已加工的主材可带入下一工序，副材由演练台补齐。配方、用时、工具与每份资源为训练配置。无实际物品、命运点或经验入账。</p></details>
    </div>`;
  }
  function make(){
    const p=prepareCraft(c,stock,actor);
    const out=craft(c,stock,actor);
    if(!out.ok)return;
    stock=out.stock;
    const tape=out.draws.map(d=>d.label+'='+d.value+'（'+d.purpose+'）').join('　');
    const checkLine=p.raw?'免检':p.mod+' + '+out.chosen+' = '+(p.mod+out.chosen)+' 对 DC '+p.dc;
    const result=out.loss?'投入物损毁 '+out.loss+'% · 无产出':qualities[p.q]+' · '+p.product+' ×'+out.quantity;
    log.unshift(`<div class="fc-slip"><strong>${out.result}　${result}</strong>
      <p>${c.trade} · ${c.type} ×${p.batch} · ${checkLine}${tape?'<br>'+tape:''}</p>
      ${out.effects.join(' · ')}
      <p>消耗 ${summary(out.paid)} · ${p.minutes} 分钟 · 模拟 EXP +${out.xpGain}</p></div>`);
    next=out.outputDC===undefined?undefined:{...c,quality:qualities[p.q],type:types[p.stage+1],inputDC:out.outputDC};
  }
  function change(e:Event){
    const el=e.target;
    if(!(el instanceof HTMLInputElement||el instanceof HTMLSelectElement))return;
    const value=el instanceof HTMLInputElement?el.checked:['tier','batch'].includes(el.name)?Number(el.value):el.value;
    c={...c,[el.name]:value};
    if(['trade','type','quality'].includes(el.name)) delete c.inputDC;
    if(el.name==='tier')stock=freshStock(c.tier,actor);
    next=undefined;
    render();
    root.querySelector<HTMLElement>('[name="'+el.name+'"]')?.focus({preventScroll:true});
  }
  function click(e:MouseEvent){
    if(!(e.target instanceof HTMLButtonElement))return;
    switch(e.target.dataset.work){
      case 'make':make();break;
      case 'carry':if(next)c=next;next=undefined;break;
      case 'rest':stock=freshStock(c.tier,actor);break;
      case 'reset':c={...defaultCraft,tier:actorTier(actor)};stock=freshStock(c.tier,actor);next=undefined;log=[];break;
      default:return;
    }
    render();
  }
  root.addEventListener('change',change);
  root.addEventListener('click',click);
  render();
  return ()=>{root.removeEventListener('change',change);root.removeEventListener('click',click);root.remove();};
}
