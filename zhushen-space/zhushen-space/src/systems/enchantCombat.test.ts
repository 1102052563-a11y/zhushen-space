import { afterEach,beforeEach,describe,expect,it } from 'vitest'
import { assembleBattle, buildCombatant, enchantFeedSkill, previewTargets, settleAction } from './combatEngine'
import { ENCHANT_HIT, ENCHANT_FEED, enchantKit, enchantMitigate, enchantOffer } from './enchantCombat'
import { settleEnchantBattle } from './enchantCombatSettlement'
import { deriveBattlefieldAffixes } from './battlefield'
import { useItems, type InventoryItem } from '../store/itemStore'
import { useCharacters, type Skill } from '../store/characterStore'
import { type BattleState, type CombatStatBlock, useCombat } from '../store/combatStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { type EnchantMark } from './enchantTypes'
import { enchantState,saveEnchant,enchantDraft } from './enchant'

const bolt:Skill={addedAt:1,id:'test.bolt',name:'落雷术',skillType:'主动',damage:'法术攻击100%',level:'入门',desc:'雷电攻击',effect:'单体雷击',cost:'8 EP'}
function make(effect:string,over:Partial<EnchantMark>={}):InventoryItem{
  const name='定制·'+effect, id=effect+'-id'
  const mark:EnchantMark={id:effect,effect,name,author:'测试',revision:1,active:true,charges:1,held:0,bound:id,...over}
  const rune=effect.startsWith('q')
  return {addedAt:1,id,name,category:rune&&effect!=='q3'?'防具':'武器',equipped:true,gradeDesc:'传说级',quantity:1,tags:[],effect:'测试',
    enchant:rune?{rune:mark}:{foil:mark}}
}
function battle(items:InventoryItem[],duel=false,weather='晴',area='空地') {
  const block:CombatStatBlock={
    side:'player',name:'试刻师',attrs:{str:10,agi:10,con:10,int:10,cha:10,luck:10},
    tier:'一阶',level:1,bioStrength:'T2',patk:220,matk:100,pdef:30,mdef:20,maxHp:5000,maxEp:80,
  }
  const b=assembleBattle({B1:{...block,...enchantKit(items)},C1:{...block,name:'敌',side:'enemy'},C2:{...block,name:'供雷人'}},
    {reason:'对照',location:area,endConditions:[],rules:duel?'duel-v2':undefined,battlefieldAffixes:deriveBattlefieldAffixes(weather,area)})
  b.order=['B1','C1','C2'];b.turn=0
  return b
}
const strike=(state:BattleState,opt=true,automatic=false)=>settleAction({state,actorId:'B1',kind:'attack',targetIds:['C1'],itemId:opt?ENCHANT_HIT:undefined,automatic})
const supply=(state:BattleState)=>settleAction({state,actorId:'C2',kind:'skill',skillId:bolt.id,itemId:ENCHANT_FEED,targetIds:['B1']})
const against=(state:BattleState,lightning=false)=>settleAction({state,actorId:'C1',kind:lightning?'skill':'attack',skillId:lightning?bolt.id:undefined,targetIds:['B1']})
const initial={bag:useItems.getState(),ch:useCharacters.getState(),tree:useSubProfTree.getState(),combat:useCombat.getState()}
beforeEach(()=>{
  useItems.setState({items:[]})
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]},C1:{id:'C1',skills:[bolt],traits:[]},C2:{id:'C2',skills:[bolt],traits:[]}}})
  useSubProfTree.setState({progress:{}})
})
afterEach(()=>{
  useCharacters.setState(initial.ch,true); useItems.setState(initial.bag,true)
  useSubProfTree.setState(initial.tree,true); useCombat.setState(initial.combat,true)
})

describe('附魔按佩戴物独立结算，不根据文本猜测触发',()=>{
  it('未启用、错绑、未穿、破损、超额、旧词条及剧情专用格不进战局',()=>{
    const it=make('n1')
    expect(enchantKit([{...it,equipped:false},{...it,durability:'0/10'},make('n1',{active:false}),
      {...it,enchant:undefined,effect:'留霜箔'},make('n1',{bound:'else'}),make('n1',{charges:2,held:1}),
      make('n1b'),make('q3b'),make('q4b'),make('f2')])).toEqual({})
    useItems.setState({items:[it]})
    expect(buildCombatant('B1','player').enchantKit?.foil?.bound).toBe(it.id)
    expect(enchantState()).toBeUndefined()
  })
  it.each([false,true])('入场、预演、JSON 续存、蒸汽、封格与自动授权，决斗 %s',duel=>{
    const b=battle([make('n1',{held:1})],duel,'晴','河畔')
    b.participants.C1.status.push({addedAt:0,startTurn:1,id:'fire',name:'燃烧',tone:'debuff',combat:{dotPerRound:10}})
    const before=structuredClone(b)
    const base=previewTargets(b,'B1','C1')[0],hot=previewTargets(b,'B1','C1',undefined,true)[0]
    expect(hot.total).toBeGreaterThan(base.total)
    expect(b).toEqual(before)
    expect(strike(b,false,true).state.participants.B1.enchant?.remaining).toBe(1)
    b.participants.B1.enchant!.auto=true
    const n=strike(b,false,true).state
    expect(5000-n.participants.C1.curHp).toBe(hot.total)
    expect(n.participants.C1.status.some(s=>s.name==='燃烧')).toBe(false)
    expect(n.participants.B1.curEp).toBe(76)
    expect(n.participants.B1.enchant?.remaining).toBe(0)
    const resume=strike(JSON.parse(JSON.stringify(n))).state
    expect(resume.participants.B1.curEp).toBe(76)
    expect(resume.participants.B1.enchant?.foil?.held).toBe(1)
  })
  it('不满足自创目标、天气或 EP 不支付，折光与多段不重复扣格',()=>{
    const b=battle([make('n3b',{target:'poison'})])
    expect(strike(b).state.participants.B1.curEp).toBe(80)
    b.battlefieldAffixes=deriveBattlefieldAffixes('暴雨')
    expect(strike(b).state.participants.B1.curEp).toBe(80)
    b.participants.C1.status.push({addedAt:0,startTurn:1,id:'tox',name:'中毒',tone:'debuff',combat:{poisonStacks:2}})
    b.initialState.B1.passive={extraHits:2}
    b.participants.B1.curEp=2
    expect(strike(b).state.participants.B1.enchant?.remaining).toBe(1)
    b.participants.B1.curEp=3
    const n=strike(b).state
    expect(n.participants.C1.shockedOnce).toBe(true)
    expect(n.participants.B1.enchant?.hits).toBe(1)
    expect(n.participants.B1.curEp).toBe(0)
    const alt=settleAction({state:b,actorId:'B1',kind:'skill',targetIds:['C1'],itemId:ENCHANT_HIT,skillId:'@smith/折光'})
    expect(alt.state.participants.B1.enchant?.hits).toBe(0)
  })
  it.each([['n2',4,'火'],['n2b',4,'火'],['n3',6,'雷'],['n4',5,'火'],['n4b',4,'水冰']] as const)('按真实工艺 %s 决定通道和消耗',(id,ep,element)=>{
    const b=battle([make(id,{mode:'fire',held:id==='n2b'?1:0})])
    const {B1,C1}=b.participants
    const v=enchantOffer(b,B1,C1)
    expect(v).toMatchObject({element,ep})
    if(id==='n4b')expect(v?.reason).toContain('未燃烧')
    else expect(strike(b).state.participants.B1.curEp).toBe(80-ep)
  })
  it('免疫消耗一格与出手 EP，未命中只扣 EP',()=>{
    const b=battle([make('n2',{charges:2})],true)
    b.participants.C1.status.push({addedAt:0,startTurn:1,id:'res',name:'火属性免疫',tone:'buff'})
    const immune=strike(b).state
    expect(immune.participants.B1.enchant?.remaining).toBe(1)
    expect(immune.participants.C1.curHp).toBe(5000)
    b.participants.C1.stance='dodge'
    for(let i=0;i<100;i++){
      b.battleId='dodge_'+i
      const r=strike(b)
      if(!r.logLines.some(x=>x.includes('闪避成功')))continue
      expect(r.state.participants.B1.curEp).toBe(76)
      expect(r.state.participants.B1.enchant?.remaining).toBe(2)
      return
    }
    throw Error('未模拟到闪避')
  })
  it('让锋线只减剩下的盾，与箔并用时独立结算，不溢出',()=>{
    const b=battle([make('q3'),make('n3')])
    b.participants.C1.curShield=1000
    const n=strike(b).state
    expect(n.participants.B1.enchant?.spent).toBe(true)
    expect(n.participants.B1.enchant?.remaining).toBe(0)
    expect(n.participants.C1.curHp).toBe(5000)
    expect(n.participants.B1.enchant?.facts.some(f=>f.detail.includes('额外削盾 12'))).toBe(true)
  })
  it.each([false,true])('主动防御、护盾全接、直击余伤与每场限次，决斗 %s',duel=>{
    const b=battle([make('q1')],duel)
    const defend=settleAction({state:b,actorId:'B1',kind:'defend',targetIds:[]}).state
    defend.participants.B1.curShield=5000
    expect(against(defend).state.participants.B1.enchant?.spent).toBeUndefined()
    defend.participants.B1.curShield=0
    const n=against(defend).state
    expect(n.participants.B1.enchant?.spent).toBe(true)
    expect(against(n).state.participants.B1.enchant?.facts).toHaveLength(1)
    expect(enchantMitigate(defend,defend.participants.B1,43,0,null,[])).toBe(39)
  })
  it.each([['q1b',4],['q2b',24],['q4',24],['q5',40],['q5b',28]] as const)('护持 %s 遵循各自点数上限',(id,cap)=>{
    const b=battle([make(id,{mode:id==='q4'?'rain':'rescue'})],false,'雨','水域')
    const x=b.participants.B1
    expect(enchantMitigate(b,x,1200,0,id==='q2b'?'水冰':'雷',[])).toBe(1200-cap)
    expect(enchantMitigate(b,x,1200,0,id==='q2b'?'水冰':'雷',[])).toBe(1200)
  })
  it('雨檐扣受天气和攻击属性双重约束',()=>{
    const b=battle([make('q2')])
    expect(against(b,true).state.participants.B1.enchant?.spent).toBeUndefined()
    b.battlefieldAffixes=deriveBattlefieldAffixes('暴雨')
    expect(against(b).state.participants.B1.enchant?.spent).toBeUndefined()
    expect(against(b,true).state.participants.B1.enchant?.spent).toBe(true)
  })
  it('余导须由同伴耗费施法机会，仅接受一次，在本人两手后熄灭',()=>{
    const n=strike(battle([make('n5')])).state
    expect(n.participants.B1.enchant?.window).toBe(2)
    expect(enchantFeedSkill(n,n.participants.B1,bolt)).toBe(false)
    expect(enchantFeedSkill(n,n.participants.C2,bolt)).toBe(true)
    const fed=supply(n).state
    expect(fed.participants.C2.curEp).toBeLessThan(80)
    expect(fed.participants.B1.curHp).toBe(n.participants.B1.curHp)
    expect(supply(fed).skipped).toBe(true)
    const hit=strike(fed).state
    expect(hit.participants.B1.enchant?.remaining).toBe(0)
    expect(hit.participants.B1.enchant?.hits).toBe(2)
    expect(supply(hit).skipped).toBe(true)
    expect(supply(strike(strike(n).state).state).skipped).toBe(true)
  })
  it('未登记玩家能使用合法印箔，演练不落账，换件不触碰新物品，供雷转入机关格',()=>{
    const items=[make('n5b')]
    useItems.setState({items})
    const b=supply(strike(battle(items)).state).state
    expect(settleEnchantBattle({...b,training:true})).toBe('')
    expect(useItems.getState().items[0].enchant?.foil?.held).toBe(0)
    useItems.setState({items:[make('n5b',{revision:2})]})
    expect(settleEnchantBattle(b)).toContain('已变动')
    expect(useItems.getState().items[0].enchant?.foil?.used).toBeUndefined()
    useItems.setState({items})
    settleEnchantBattle(b)
    expect(useItems.getState().items[0].enchant?.foil).toMatchObject({active:false,used:true,charges:0,held:1})
    expect(enchantState()).toBeUndefined()
  })
  it('回执与附魔师实战资格按场次去重，剩余格退场清空',()=>{
    const items=[make('n1',{held:1})]
    useItems.setState({items})
    useCharacters.getState().addSubProfession('B1',{name:'附魔',tier:'新手',category:'制造'})
    saveEnchant(enchantDraft(),'已登记')
    const b=strike(battle(items)).state
    b.retreat=true
    expect(settleEnchantBattle(b)).toContain('封存 1 格')
    expect(enchantState()?.flags).toContain('实战:n1')
    expect(settleEnchantBattle(b)).toBe('')
    expect(enchantState()?.receipts).toEqual([b.battleId])
  })
})
