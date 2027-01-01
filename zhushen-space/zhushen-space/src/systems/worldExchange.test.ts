import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SettlementExchange, ExchangeArchive } from '../components/WorldExchange';
import { useItems, type InventoryItem } from '../store/itemStore';
import { useWorldRecord } from '../store/worldRecordStore';
import { useLocks, lkItemField } from '../store/lockStore';
import { usePlayer } from '../store/playerStore';
import type { CombatStatBlock } from '../store/combatStore';
import { type MiscTask, useMisc } from '../store/miscStore';
import { calculateSettlementPlan, type PlanFacts } from './settlementPlan';
import { buildWorldExchange, postWorldExchange, redeemWorldOffer } from './worldExchange';
import { exchangeReturn, restoredExchanges, validExchange } from './worldExchangeData';
import { TIERS } from './derivedStats';
import { flushPersistWrites } from './compressedStorage';
import { buyShopItems, canSellItem, exchangeResale, redeemShopItem, sellShopItems, shopScope,
  tradeShopItems, validSaleQuote } from './shopSettlement';
import { advanceTurn, assembleBattle, inferItemEffect, settleAction } from './combatEngine';
import { attributeBonus } from './attrBonus';
import { configuredDose } from './doseEffect';
import { runStateTransaction } from './stateTransaction';
import { resetItemMemory, seedItemsIfEmpty, reconcileItems } from './ledger/itemCore';
import { resetWalletMemory, seedWalletIfEmpty } from './ledger/walletCore';
import { pauseBackground } from './backgroundTasks';

// 服务端渲染默认取初始值，让两处面板像客户端一样读取结算后的库存。
vi.mock('../store/worldRecordStore', async original => {
  const m = await original<typeof import('../store/worldRecordStore')>();
  const live = (pick:(s: ReturnType<typeof m.useWorldRecord.getState>) => unknown) => pick(m.useWorldRecord.getState());
  return { ...m, useWorldRecord: Object.assign(live, m.useWorldRecord) };
});

const main: MiscTask = { id:'T1', name:'守住南堤', kind:'主线', status:'已完成', desc:'', reward:'', penalty:'',
  startTime:'', endTime:'', addedAt:12 };
const side: MiscTask = { ...main, id:'T2', name:'护送伤员撤离', kind:'支线' };
const facts: PlanFacts = { worldName:'烽火渡口', worldTier:'一阶', playerTier:'一阶', worldSource:150, tasks:[main,side] };
const build = (home = '轮回乐园', changes: Partial<PlanFacts>={}, visit='wr_1') =>
  buildWorldExchange(calculateSettlementPlan({...facts,...changes}), changes.journal ?? [], visit, home, 24)!;
const shelf = () => useWorldRecord.getState().exchanges[0];
const bag = useItems.getState;
function battle(rules?:'duel-v2') {
  const unit = (name:string, side:'player'|'enemy'): CombatStatBlock => ({
    name,side,level:1,tier:'一阶',bioStrength:'T1',maxHp:500,maxEp:250,patk:80,matk:70,pdef:20,mdef:20,
    attrs:{str:10,agi:10,con:10,int:10,cha:10,luck:10},
  });
  const state=assembleBattle({B1:unit('主角','player'),C1:unit('同伴','player'),E1:unit('对手','enemy')},
    {reason:'配给验证',location:'渡口',endConditions:[],rules});
  state.order=['B1','C1','E1'];
  state.turn=0;
  for (const p of Object.values(state.participants)) { p.curHp=200; p.curEp=40; }
  return state;
}
const medal: InventoryItem = {name:'通关勋章',id:'I_B1_33',category:'重要物品',gradeDesc:'',effect:'',
  tags:[],quantity:1,addedAt:1,equipped:false};
beforeEach(() => {
  useMisc.setState({worldName:'轮回乐园'});
  useWorldRecord.getState().clearAll();
  useItems.setState({items:[medal],currency:{乐园币:5000,灵魂钱币:200,技能点:4,黄金技能点:0},panelEvents:[]});
  seedItemsIfEmpty(bag().items);
  seedWalletIfEmpty({...bag().currency});
});
afterEach(() => {
  resetWalletMemory(); resetItemMemory();
  useItems.setState(useItems.getInitialState());
  useMisc.setState(useMisc.getInitialState());
  usePlayer.setState(usePlayer.getInitialState());
  useLocks.getState().clearLocks();
  useWorldRecord.getState().clearAll();
  localStorage.clear();
});

describe('世界兑换清单来源', () => {
  it('本园核对早期守备，行动物品优先用后续实际交割与结案，不复述预告', () => {
    const rings = ['守住驿道并分派轮替，代价与新线索：渡口已经设卡','当众呈交物证','获商会清白公凭'].map((summary,i)=>({
      idx:i+1,status:'done' as const,goal:'接应',summary,
    }));
    const {slots}=build('守望乐园',{tasks:[{...main,rings}]});
    expect(slots[1].reason).toContain('第3环战果');
    expect(slots[1].name).toContain('澄心滴露');
    expect(slots[2].reason).toContain('第1环战果');
  });
  it('有第二种实绩时避开配给的同类效果，只有守车记录时单体护盾比本园群盾便宜', () => {
    const guard={...side,name:'守住渡口并护送药车'};
    const witness={...side,id:'T3',name:'现场封存物证'};
    const both=build('守望乐园',{tasks:[main,guard,witness]});
    expect(both.slots[1].effect).toContain('EP');
    expect(both.slots[1].reason).toContain(witness.name);
    const one=build('守望乐园',{tasks:[main,guard]});
    expect(one.slots[1].effect).toContain('护盾');
    expect(one.slots[2].effect).toContain('全体');
    expect(one.slots[1].price).toBeLessThan(one.slots[2].price);
  });
  it.each(['原生世界-', '衍生世界—', '休闲世界 - ', '原生世界·', '【原生世界】'])('商品名省略 %s，记录保留全名', prefix => {
    const worldName = prefix + '烽火渡口';
    const shelf = build('天启乐园', {worldName});
    expect(shelf.slots[0].name).toBe('烽火渡口·芦髓止血散');
    expect(shelf.slots[3].name).toBe('系舟·烽火渡口纪念坠饰');
    expect(shelf.world).toBe(worldName);
  });
  it('具体调查、护送优先于无明确行动的任务名', () => {
    const generic = {...side, id:'T3', name:'渡口往事'};
    const investigate = {...side, name:'调查失踪船队去向'};
    const protect = {...side, name:'保护渡口幸存者转移'};
    for (const [task,title,key] of [[investigate,'探灯凝神露','EP'],[protect,'应急屏障','护盾']] as const) {
      const deed = build('天启乐园', {tasks:[main,generic,task]}).slots[1];
      expect(deed.name).toContain(title);
      expect(deed.effect).toContain(key);
      expect(deed.reason).toContain(task.name);
    }
  });
  it('护送与取证分别解锁配给优惠和行动品', () => {
    const tasks = [main,side,{...side,id:'T3',name:'封存证据'}];
    const current = build('圣光乐园', {tasks});
    expect(current.slots[1].reason).toContain('封存证据');
    expect(current.slots[2].reason).toContain(side.name);
    const other = build('曙光乐园', {tasks:[main,side,{...side,id:'T3',name:'封存取证'}]});
    expect(other.slots[1].reason).toContain(side.name);
    expect(other.slots[2].reason).toContain('封存取证');
  });
  it('只按本次已完成目标和已核准的正向探索、战斗生成', () => {
    const current = build('圣光乐园');
    expect(current.slots.map(s => s.id)).toEqual(['local','deed','realm','medal']);
    expect(current.slots[1].reason).toContain(side.name);
    expect(current.slots[2].reason).toContain('净化救援优惠');
    const failed = build('圣光乐园',{worldSource:100,tasks:[main,{...side,status:'失败'}]});
    expect(failed.slots.map(s => s.id)).toEqual(['local','realm']);
    expect(failed.slots[1].price).toBe(current.slots[2].price * 2);
    const event = {key:'a',visit:'wr_1',amount:3,total:6,turn:9,kind:'战斗' as const,label:'击杀守门人'};
    const empty = build('天启乐园',{tasks:[main],journal:[{...event,visit:'wr_2'},{...event,amount:0}]});
    expect(empty.slots.some(s => s.id === 'deed')).toBe(false);
    expect(build('轮回乐园',{tasks:[main],journal:[event]}).slots[1].reason).toContain(event.label);
    expect(build('轮回乐园',{tasks:[main],journal:[event]}).slots[2].price).toBe(400);
    expect(build('守望乐园',{tasks:[{...main,status:'失败'}]})).toBeUndefined();
    expect(build('守望乐园',{tasks:[{...main,status:'失败'}],forced:true})).toBeUndefined();
  });
  it('不读系统日期和模型结果，相同世界不同路线可变，货架隔离', () => {
    const a=build('天启乐园',{worldName:'海风邮局'});
    expect(build('天启乐园',{worldName:'海风邮局'})).toEqual(a);
    const b=build('天启乐园',{worldName:'白雾峡湾',tasks:[main,{...side,name:'击杀首领'}]});
    expect(a.slots[0].name).not.toBe(b.slots[0].name);
    expect(a.slots[1].effect).not.toBe(b.slots[1].effect);
    expect(build('自建乐园',{},'').id).toContain('legacy:24:');
    expect(build('自建乐园').home).toBe('自建乐园');
  });
  it.each([['轮回','damage'],['天启','restoreEp'],['圣光','heal'],['死亡','dot'],['圣域','cleanse'],['守望','shield'],['曙光','buff']])(
    '%s 配给可用于战斗', (home,kind) => {
      const selected=build(home+'乐园');
      postWorldExchange(selected);
      const special=redeemWorldOffer(shelf(),'realm');
      expect(inferItemEffect(special).kind).toBe(kind);
      expect(special.origin).toBe(facts.worldName);
      expect(special.intro).toContain(selected.slots[2].reason);
      const state=battle();
      if(kind==='cleanse') {
        for(const p of Object.values(state.participants)) p.status.push({
          id:'weak',name:'虚弱',startTurn:state.round,addedAt:1,tone:'debuff',combat:{weak:true},
        });
      }
      const targetIds = kind==='damage'||kind==='dot' ? ['E1'] : ['C1'];
      const out = settleAction({state,actorId:'B1',kind:'item',itemId:special.id,targetIds});
      expect(out.consumedItem).toEqual({id:special.id,qty:1});
      const {B1,C1,E1} = out.state.participants;
      if (kind==='damage') expect(E1.curHp).toBeLessThan(200);
      if (kind==='dot') expect(E1.status[0].combat?.poisonStacks).toBeGreaterThan(0);
      if (kind==='restoreEp') expect([B1.curEp,C1.curEp,E1.curEp]).toEqual([40,100,40]);
      if (kind==='heal') expect([B1.curHp,C1.curHp,E1.curHp]).toEqual([260,260,200]);
      if (kind==='shield') expect([B1.curShield,C1.curShield,E1.curShield]).toEqual([60,60,0]);
      if (kind==='cleanse') expect([B1.status.length,C1.status.length,E1.status.length]).toEqual([0,0,1]);
      if (kind==='buff') expect(C1.status[0].combat?.strengthStacks).toBe(3);
    });
  it.each([undefined, 'duel-v2'] as const)('曙光器械仅强化选定友方，含当前轮三轮后移除（%s）', rules => {
    postWorldExchange(build('曙光乐园'));
    const item=redeemWorldOffer(shelf(),'realm');
    for (const who of ['B1','C1']) {
      let {state}=settleAction({state:battle(rules),actorId:'B1',kind:'item',itemId:item.id,targetIds:[who]});
      const start=state.round;
      for (let n=0;n<4;n++) {
        expect(state.round).toBe(start+n);
        for (const p of Object.values(state.participants)) {
          const buff=p.status.find(s => s.name==='力量');
          expect(buff?.combat?.strengthStacks).toBe(p.id===who && n<3 ? 3 : undefined);
        }
        for(let i=0;i<3;i++) state=advanceTurn(state);
      }
    }
  });
  it.each(['死神·护廷十三队','爆裂魔法','火星救援','群岛风暴','蓝色迷雾','雾海','三体'])('世界名 %s 不改变剧情药效和战斗类型', worldName => {
    postWorldExchange(build('轮回乐园',{worldName}));
    const item=redeemWorldOffer(shelf(),'local');
    expect(configuredDose(item,1)).toMatchObject({key:'hp', amount:60});
    expect(inferItemEffect(item)).toMatchObject({kind:'heal',amount:60,aoe:false});
    expect(item.origin).toBe(worldName);
  });
});
describe('本园专长核验', () => {
  const chain = (summary: string, goal: string): MiscTask => ({
    ...main, name:goal, rings:[{idx:1, status:'done', summary, goal}], mvuChain:true,
  });
  it.each([
    ['轮回乐园','击败据点头目','取得击杀凭证'],
    ['天启乐园','交付矿石样本','打听矿区位置'],
    ['圣光乐园','护送伤员撤离','护送药车过河'],
    ['死亡乐园','追踪并截杀目标','击杀门卫'],
    ['圣域乐园','夺回圣物','抵达教团祭坛'],
    ['守望乐园','坚守北岸阵地','途经守卫营地'],
    ['曙光乐园','潜入营区取证','听说库房有密信'],
  ])('%s 仅成功战果打折，任务标题、旧目标、奖励和待办不作凭据', (home, yes, no) => {
    const sheet = build(home,{tasks:[chain('未完成上个目标，随后'+yes,no)]});
    expect(sheet.realmCheck).toMatchObject({matched:true,regularPrice:800,price:400,currency:'乐园币'});
    expect(sheet.realmCheck?.evidence).toContain(yes);
    expect(sheet.realmCheck?.evidence).not.toContain('未完成');
    expect(sheet.slots.find(s => s.id === 'realm')?.price).toBe(sheet.realmCheck?.price);
    for (const summary of [no, '打算'+yes, '没有'+yes, yes+'失败', '准备'+yes, '未能'+yes, '尝试'+yes, '禁止'+yes]) {
      const tasks = [{...chain(summary, yes), reward:yes}, {...side,status:'进行中',name:yes}];
      const full = build(home,{tasks});
      expect(full.realmCheck).toMatchObject({matched:false,regularPrice:800,price:800});
      expect(full.slots.find(s => s.id === 'realm')?.price).toBe(800);
    }
  });
  it.each([
    ['轮回','将敌首击杀','敌军击杀守将','接到击杀头目的委托','可选目标击败头目已跳过','原定击杀头目，实际只完成侦察'],
    ['天启','将矿石样本交付商会','勘探队在南门等候','尚无交付矿石样本的记录','采样任务待定'],
    ['圣光','将伤员救出废墟','跳过救治伤员，先行撤离','护送伤员任务待定','俘虏被队友救下'],
    ['死亡','封死退路并收回击杀凭证','追杀目标逃脱','已取消回收击杀凭证','遭遇刺杀'],
    ['圣域','成功阻止邪教仪式','夺回圣物，未成功','夺回圣物，但最终失败','取得圣物，被驳回'],
    ['守望','守住渡口且没有伤亡','护送商队任务作罢','守卫营地的敌人撤离','将护送商队'],
    ['曙光','密报已经移交','取证还在进行中','收到命令，潜入库房取证','提交证据，但被驳回'],
  ])('%s 不用已完成环中提到的待办、他人战果或失败方案打折', (name,positive,...negative) => {
    const check = (s:string) => build(name+'乐园',{tasks:[chain(s,positive)]}).realmCheck;
    expect(check(positive)).toMatchObject({matched:true,price:400});
    for (const rejected of negative) {
      expect(check(rejected), rejected).toMatchObject({matched:false,price:800});
      const changed = check(rejected+'。随后'+positive);
      expect(changed?.evidence).toContain(positive);
      expect(changed?.evidence).not.toContain(rejected);
    }
  });
  it.each([
    ['天启','按计划成功交付矿石样本'],['轮回','已击杀头目并领取奖励'],
    ['圣光','带领重伤者脱离险区'],['圣域','将圣物交还教会'],
    ['守望','没有伤亡地守住防线'],['守望','防线未破，全员安全撤出'],
  ])('%s 不误删已实现的行为 %s', (name,summary) => {
    expect(build(name+'乐园',{tasks:[chain(summary,'通关')]}).realmCheck?.matched).toBe(true);
  });
  it.each([
    ['轮回','截住欲纵火毁证的杂役','截住路人问来历','负责看守一处有纵火风险的仓库'],
    ['天启','接收错贴红封实样并废旧单重签《联运验货单》','手边有实样和一份空白验货单','留取样本等候货主'],
    ['死亡','绕到侧面截住通往下游的木栈道退路','循靴印追至河滩','两人觉警欲逃'],
    ['圣域','当众揭毁伪封、划杠注销并注改签放行','会同见证人查验封条','查清谁有资格改签授权'],
    ['圣光','移开重袋救出帮工并按住创口止血包扎','移开货袋发现药材','清点接应处的绷带'],
    ['守望','择定窄口布防并分派轮替','发现车队正在交接','盘点交接单副联'],
    ['曙光','隐去消息来源将副本交予接应人','携带一张副本','账房里有两份账簿'],
  ])('%s 依实际结果核验，不凭物品、地点、目标或进度解锁', (name,yes,...no) => {
    const check = (text:string) => build(name+'乐园',{tasks:[{...chain(text,yes),progress:yes}]}).realmCheck!;
    expect(check(yes)).toMatchObject({matched:true,price:400});
    for (const label of [...no,'打算'+yes,yes+'未遂']) {
      expect(check(label),label).toMatchObject({matched:false,price:800});
    }
  });
  it('追猎擒获须有证物交接佐证，不能把拘捕当成击杀', () => {
    const result=(text:string,home='死亡乐园') => build(home,{tasks:[chain(text,'追查失踪嫌犯')]}).realmCheck!;
    const success='两名当事人俱获、物证齐全并由巡哨封存';
    expect(result(success)).toMatchObject({matched:true,price:400});
    expect(result(success,'轮回乐园').matched).toBe(false);
    expect(result(success,'曙光乐园').matched).toBe(false);
    expect(result('同伴封存物证','曙光乐园').matched).toBe(false);
    expect(result('潜入仓库取证；'+success,'曙光乐园').matched).toBe(true);
    expect(result('潜入仓库取证；'+success,'死亡乐园').matched).toBe(true);
    for (const s of ['两名当事人俱获','物证已封存','两名当事人俱获、物证未封存','已确认嫌犯行踪','准备拘捕并移交物证'])
      expect(result(s).matched,s).toBe(false);
  });
  it('过长总结保留实际命中内容作为验收凭据', () => {
    const summary='在无名港湾绕过四道停摆的码头设备'.repeat(5)+'核对底册与原始签单并抄录副本';
    const check=build('曙光乐园',{tasks:[chain(summary,'行动')]}).realmCheck!;
    expect(check.evidence).toContain('核对底册与原始签单并抄录副本');
    expect(check.matched).toBe(true);
  });
  it('改道完成、新区域和关键道具各自区分，不把名称当战果', () => {
    const summary='未能夺回圣物，转而成功揭穿伪造神谕';
    const tasks=[chain(summary,'夺回圣物')];
    expect(build('圣域乐园',{tasks}).realmCheck?.evidence).toBe('第1环战果 · 成功揭穿伪造神谕');
    for (const label of ['新区域 北岸，隐藏取证处','关键道具 信箱，破译密令']) {
      const journal=[{key:label,kind:'探索' as const,visit:'wr_1',label,amount:2,total:5,turn:22}];
      const sheet=build('曙光乐园',{tasks:[main],journal});
      expect(sheet.realmCheck?.matched).toBe(false);
      expect(sheet.slots[1].reason).toContain('探索');
    }
  });
  it('烽火渡口的保车、验货和伪信比对各有依据；没有救人、击杀、圣物及追猎战果', () => {
    const task: MiscTask = {...main, name:'护送药车与阻止嫁祸', mvuChain:true, rings:[
      {idx:1,status:'done',goal:'核验封条',summary:'车底蜡布伪信当众比对坐实，封条异常与保车达成。'},
      {idx:2,status:'done',goal:'护送药车渡河',summary:'复验生药实货分毫不短，签押交接验收单。'},
      {idx:3,status:'done',goal:'查清暗藏密信的幕后黑手',summary:'管事认罪供出同伙。'},
      {idx:4,status:'done',goal:'阻止嫁祸',summary:'撤销全部指控与扣押令，公物证物归官。'},
      {idx:5,status:'skipped',goal:'取回圣物',summary:'夺回圣物'},
    ]};
    const tasks = [task, {...side,name:'采集矿石样本',status:'进行中'}];
    const result = (home:string) => build(home+'乐园',{tasks,worldSource:30}).realmCheck!;
    expect(result('曙光').evidence).toContain('伪信当众比对坐实');
    expect(result('守望').evidence).toContain('保车达成');
    expect(result('天启').evidence).toContain('签押交接验收单');
    for (const home of ['轮回','死亡','圣域','圣光']) expect(result(home).matched).toBe(false);
  });
  it('保留生成时的价格和战果，旧清单及自建乐园不追认，货位与验收价格应一致', () => {
    const sheet=build('圣光乐园',{playerTier:'六阶'});
    expect(sheet.realmCheck).toMatchObject({matched:true,currency:'灵魂钱币',price:4,regularPrice:8});
    const old={...sheet,realmCheck:undefined};
    const custom=build('自建乐园');
    expect(custom.realmCheck).toBeUndefined();
    const mismatch={...sheet,realmCheck:{...sheet.realmCheck!,price:1}};
    expect(restoredExchanges([mismatch])).toEqual([]);
    expect(restoredExchanges([old])).toEqual([old]);
  });
});
describe('跨世界的战斗效果与兑换实收', () => {
  it.each([
    ['轮回','击杀守门人','damage'], ['天启','现场封存物证','restoreEp'], ['圣光','救出伤员','heal'],
    ['死亡','截断敌军退路','dot'], ['圣域','净化污染','cleanse'], ['守望','守住渡口','shield'], ['曙光','调查现场','buff'],
  ])('%s 在所有阶位与三档战果下，货架可重读，回收不跨币种、不高于实付，配给保留独立效用', (home,name,kind) => {
    for (const [i, tier] of TIERS.entries()) {
      for (const worldSource of [10,30,150]) {
        const page=build(home+'乐园',{playerTier:tier,worldTier:tier,worldSource,tasks:[main,{...side,name}]});
        expect(validExchange(page)).toBe(true);
        const [local,deed,realm]=page.slots;
        expect(inferItemEffect(realm).kind).toBe(kind);
        for (const it of [local,deed]) {
          const ordinary=inferItemEffect(it), special=inferItemEffect(realm);
          if (ordinary.kind===special.kind && ordinary.aoe===special.aoe) {
            expect(ordinary.grade).toBeLessThan(special.grade);
            expect(ordinary.amount).toBeLessThan(special.amount);
          }
        }
        for (const item of page.slots) {
          const offer=exchangeReturn(item);
          if (item.id==='medal') {expect(offer).toBeNull();continue;}
          expect(item.currency).toBe(i<5?'乐园币':'灵魂钱币');
          expect(offer?.currency).toBe(item.currency);
          expect(offer?.price).toBeGreaterThan(0);
          expect(offer?.price).toBeLessThan(item.price);
        }
      }
    }
  });
  it('混合同名两种货源只对兑换品使用实付成本，整单与赎回都保留原始凭据', async () => {
    postWorldExchange(build());
    const item=redeemWorldOffer(shelf(),'realm');
    const ordinary={name:item.name,gradeDesc:item.gradeDesc,effect:item.effect,category:'消耗品',price:500,qty:1,currency:'乐园币'};
    buyShopItems([ordinary],shopScope());
    const other=bag().items.find(x=>x.name===item.name && x.id!==item.id)!;
    expect(other.exchangeCost).toBeUndefined();
    const current=shopScope();
    const sales=[{...exchangeResale(item)!,item,qty:1,current},{item:other,qty:1,current,price:37,currency:'灵魂钱币'}];
    tradeShopItems([{name:'路标',price:12,currency:'灵魂钱币'}],sales,current);
    expect(bag().currency.灵魂钱币).toBe(225);
    expect(bag().shopBuybacks.map(t=>t.item.exchangeCost)).toEqual([item.exchangeCost,undefined]);
    flushPersistWrites();
    await useItems.persist.rehydrate();
    for (const ticket of [...bag().shopBuybacks]) redeemShopItem(ticket);
    bag().dedupeByName();
    expect(bag().items.filter(x=>x.name===item.name)).toEqual([item,other]);
    expect(bag().currency.灵魂钱币).toBe(188);
    expect(bag().currency.乐园币).toBe(5000-item.exchangeCost!.price-500);
    expect(reconcileItems(bag().items)).toEqual([]);
  });
  it.each([['天启乐园','现场封存物证','restoreEp'],['轮回乐园','击杀守门人','damage']])(
    '%s 只有一类战果，普通版与配给的实战强度及保底均有差异', (home,name,kind) => {
      const sheet = build(home, {tasks:[main,{...side,name}]});
      postWorldExchange(sheet);
      const light=redeemWorldOffer(shelf(),'deed'), full=redeemWorldOffer(shelf(),'realm');
      expect(light.name).toContain('轻装');
      expect(inferItemEffect(light).kind).toBe(kind);
      expect(inferItemEffect(light).grade).toBeLessThan(inferItemEffect(full).grade);
      expect(inferItemEffect(light).amount).toBe(39);
      expect(inferItemEffect(full).amount).toBe(60);
      expect(sheet.slots[1].price).toBeLessThan(sheet.slots[2].price);
      for (const rules of [undefined,'duel-v2'] as const) {
        const actual = [light,full].map(item => {
          const state=battle(rules);
          const {participants:p}=settleAction({state,kind:'item',actorId:'B1',itemId:item.id,
            targetIds:[kind==='damage'?'E1':'C1']}).state;
          return kind==='damage' ? 200-p.E1.curHp : p.C1.curEp-40;
        });
        expect(actual[0]).toBeGreaterThan(0);
        expect(actual[1]).toBeGreaterThan(actual[0]);
      }
    });
  it('重返同一世界并重新读档，自动整理不合并不同实付凭据、药效和普通同名物', async () => {
    postWorldExchange(build('天启乐园',{worldSource:30}));
    const first=redeemWorldOffer(shelf(),'local');
    postWorldExchange(build('轮回乐园',{},'wr_2'));
    const second=redeemWorldOffer(shelf(),'local');
    expect(first.gradeDesc).toBe(second.gradeDesc);
    expect([first.effect,second.effect]).toEqual(['恢复 50 HP','恢复 60 HP']);
    expect(first.exchangeCost?.purchaseId).not.toBe(second.exchangeCost?.purchaseId);
    buyShopItems([{name:first.name,gradeDesc:first.gradeDesc,effect:first.effect,category:'消耗品',
      price:12,qty:2,currency:'乐园币'}],shopScope());
    bag().dedupeByName();
    flushPersistWrites();
    await useItems.persist.rehydrate();
    await useWorldRecord.persist.rehydrate();
    expect(useWorldRecord.getState().exchanges.map(e=>e.slots[0].redeemed)).toEqual([true,true]);
    bag().dedupeByName();
    const rows=bag().items.filter(x=>x.name===first.name);
    expect(rows.map(x=>x.quantity)).toEqual([1,1,2]);
    expect(rows.map(x=>x.exchangeCost)).toEqual([first.exchangeCost,second.exchangeCost,undefined]);
    expect(rows.map(x=>x.effect)).toEqual([first.effect,second.effect,first.effect]);
    expect(exchangeResale(rows[2])).toBeUndefined();
    expect(validSaleQuote({item:rows[2],qty:2,current:shopScope(),price:360,currency:'乐园币'})).toBe(true);
    expect(reconcileItems(bag().items)).toEqual([]);
  });
  it.each([['一阶','乐园币',300,210],['六阶','灵魂钱币',3,2]] as const)(
    '%s 旧货架按留存成本回收，混单拒绝虚高或换币，读档后可按原售出价赎回',async (playerTier,currency,paid,refund) => {
      const sheet=build('守望乐园',{playerTier});
      postWorldExchange(sheet);
      postWorldExchange(build('轮回乐园',{},'wr_2'));
      const before=bag().currency[currency];
      const item=redeemWorldOffer(sheet,'local');
      expect(bag().currency[currency]).toBe(before-paid);
      const fixed=exchangeResale(item);
      expect(fixed).toEqual({currency,price:refund});
      const quote={item,qty:1,current:shopScope(),...fixed!};
      for(const bad of [{...quote,price:paid+1},{...quote,currency:currency==='乐园币'?'灵魂钱币':'乐园币'}]) {
        expect(validSaleQuote(bad)).toBe(false);
        expect(()=>tradeShopItems([{name:'临时货',price:1}],[bad],shopScope())).toThrow();
        expect(bag().items).toContain(item);
        expect(bag().shopBuybacks).toHaveLength(0);
        expect(bag().currency[currency]).toBe(before-paid);
      }
      sellShopItems([quote]);
      expect(bag().currency[currency]).toBe(before-paid+refund);
      flushPersistWrites();
      await useItems.persist.rehydrate();
      const ticket=bag().shopBuybacks[0];
      expect(ticket).toMatchObject({currency,price:refund,item:{exchangeCost:item.exchangeCost}});
      redeemShopItem(ticket);
      expect(bag().currency[currency]).toBe(before-paid);
      expect(bag().items.find(i=>i.id===item.id)).toEqual(item);
      expect(()=>redeemShopItem(ticket)).toThrow();
      expect(reconcileItems(bag().items)).toEqual([]);
    });
  it('勋章兑换品不能折现，旧物无成本不追价，保留普通实物交易', () => {
    postWorldExchange(build());
    const charm=redeemWorldOffer(shelf(),'medal');
    expect(canSellItem(charm)).toBe(false);
    expect(()=>sellShopItems([{item:charm,qty:1,current:shopScope(),price:100,currency:'乐园币'}])).toThrow();
    const old={...charm,exchangeCost:undefined};
    expect(exchangeResale(old)).toBeUndefined();
    expect(canSellItem(old)).toBe(true);
    const html=renderToStaticMarkup(createElement(ExchangeArchive,{expanded:true}));
    expect(html).toContain('七折回收');
    expect(html).toContain('回收 210 乐园币');
    expect(html).toContain('勋章限定品不回收');
  });
});

describe('余额、库存和核销', () => {
  it('钱包扣款、面板记账和再入同名世界各自独立，商店与结算卡同步', () => {
    const a=build();
    postWorldExchange(a);
    expect(() => postWorldExchange(a)).toThrow();
    expect(renderToStaticMarkup(createElement(SettlementExchange,{exchangeId:a.id}))).toContain('可兑 4 / 4');
    const item=redeemWorldOffer(a,'local');
    expect(bag().currency.乐园币).toBe(4700);
    expect(bag().panelEvents.at(-1)?.source).toBe('世界专属兑换');
    expect(() => redeemWorldOffer(a,'local')).toThrow();
    expect(() => redeemWorldOffer(shelf(),'local')).toThrow();
    expect(renderToStaticMarkup(createElement(SettlementExchange,{exchangeId:a.id}))).toContain('可兑 3 / 4');
    expect(renderToStaticMarkup(createElement(ExchangeArchive,{expanded:true}))).toContain('已兑换');
    postWorldExchange(build('轮回乐园',{},'wr_2'));
    const second=redeemWorldOffer(shelf(),'local');
    expect(item.name).toEqual(second.name);
    expect(item.id).not.toEqual(second.id);
    expect(bag().currency.乐园币).toBe(4400);
    expect(reconcileItems(bag().items)).toEqual([]);
  });
  it('六阶起按灵魂钱币收款，只扣一种货币，跨阶货品按较低阶位核定', () => {
    postWorldExchange(build('天启乐园',{playerTier:'六阶'}));
    const item=redeemWorldOffer(shelf(),'local');
    expect(item.gradeDesc).toBe(build().slots[0].gradeDesc);
    expect(bag().currency).toMatchObject({乐园币:5000,灵魂钱币:197});
  });
  it('勋章锁定、收纳、缺失均不能换，已有多枚只扣一枚', () => {
    postWorldExchange(build());
    useLocks.getState().lock(lkItemField(medal.id,'quantity'),1);
    expect(() => redeemWorldOffer(shelf(),'medal')).toThrow(/勋章/);
    useLocks.getState().clearLocks();
    for (const items of [[],[{...medal,archived:true}],[{...medal,locked:true}]]) {
      useItems.setState({items});
      expect(() => redeemWorldOffer(shelf(),'medal')).toThrow(/勋章/);
    }
    useItems.setState({items:[{...medal,quantity:2}]});
    const charm=redeemWorldOffer(shelf(),'medal');
    expect(charm.category).toBe('饰品');
    expect(attributeBonus(charm, true).flat.str).toBeGreaterThan(0);
    expect(bag().items.find(i => i.id === medal.id)?.quantity).toBe(1);
    expect(bag().currency.乐园币).toBe(5000);
    expect(() => redeemWorldOffer(shelf(),'medal')).toThrow();
  });
  it('余额不足、任务世界、读档过程中、过期引用、重复点击均不能写入', () => {
    const old=build();
    postWorldExchange(old);
    useItems.setState({currency:{...bag().currency,乐园币:0}});
    expect(() => redeemWorldOffer(old,'local')).toThrow(/不足/);
    useMisc.setState({worldName:'新副本'});
    expect(() => redeemWorldOffer(old,'medal')).toThrow(/乐园/);
    useMisc.setState({worldName:'轮回乐园'});
    const resume=pauseBackground();
    try { expect(() => redeemWorldOffer(old,'medal')).toThrow(); } finally {resume();}
    useWorldRecord.setState({exchanges:[structuredClone(old)]});
    expect(() => redeemWorldOffer(old,'medal')).toThrow();
    expect(bag().items).toEqual([medal]);
    expect(shelf()).toEqual(old);
  });
  it.each(['local','medal'])('在入包之后失败仍整笔回滚，重试一次成功，%s', id => {
    const before=build();
    postWorldExchange(before);
    expect(() => runStateTransaction('模拟后续写入失败', () => {
      redeemWorldOffer(before,id);
      throw Error('主动中断');
    })).toThrow('主动中断');
    expect(shelf()).toBe(before);
    expect(bag().items).toEqual([medal]);
    expect(bag().currency.乐园币).toBe(5000);
    expect(bag().panelEvents).toEqual([]);
    expect(reconcileItems(bag().items)).toEqual([]);
    redeemWorldOffer(before,id);
    expect(shelf().slots.find(s => s.id === id)?.redeemed).toBe(true);
  });
  it('存档重载保留售罄状态，旧档、缺损和新局均无残留', async () => {
    postWorldExchange(build());
    redeemWorldOffer(shelf(),'deed');
    await useWorldRecord.persist.rehydrate();
    expect(shelf().slots[1].redeemed).toBe(true);
    expect(() => redeemWorldOffer(shelf(),'deed')).toThrow();
    expect(restoredExchanges([build(),build()])).toEqual([]);
    expect(restoredExchanges([null,{},false,{...build(),slots:[{price:-1}]}])).toEqual([]);
    localStorage.setItem('drpg-worldrecord',JSON.stringify({state:{records:[],activeId:null},version:0}));
    await useWorldRecord.persist.rehydrate();
    expect(useWorldRecord.getState().exchanges).toEqual([]);
    postWorldExchange(build());
    useWorldRecord.getState().clearAll();
    expect(useWorldRecord.getState().exchanges).toEqual([]);
    expect(renderToStaticMarkup(createElement(ExchangeArchive,{}))).toContain('还没有世界兑换清单');
  });
});
