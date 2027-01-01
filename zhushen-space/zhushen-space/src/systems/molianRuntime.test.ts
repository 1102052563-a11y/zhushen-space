import { afterEach,beforeEach,describe,expect,it } from 'vitest'
import { useSkillTree,acquiredMolian,migrateSkillTreeProgress } from '../store/skillTreeStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useCharacters } from '../store/characterStore'
import { useItems,type InventoryItem } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useCombat } from '../store/combatStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord } from '../store/worldRecordStore'
import { MOLIAN_TREE_ID,type MolianRoute } from './molian'
import { MOLIAN_STAGES } from './molianCatalog'
import { borrowMolianTrial,molianCombatSnapshot,runMolianAction,acceptMolianStory,applyMolianBattle,molianDesk,molianStory } from './molianRuntime'
import { availableForCraft } from './craftRecipes'
import { moveStorage } from './personalVault'
import { currentGrowthContext } from './growthContext'
import { makeMolianFight,type MolianBattleReport } from './molianCombat'

const restore=[useSkillTree,useItems,useCharacters,usePlayer,useCombat,useMisc,useSubProfTree,useWorldRecord].map(store=>{
  const state=store.getState()
  return ()=>store.setState(state as never,true)
})
const account=useSkillTree.getState
const state=()=>account().progress.B1.molian!
const begin=()=>account().setActiveTree('B1',MOLIAN_TREE_ID)
const run=(id:string,confirmed=true)=>runMolianAction(id,state().revision,confirmed)
const tutor=(id:string)=>molianDesk().actions.find(a=>a.id===id)
const request=()=> '我进行魔镰试炼「'+state().trial!.title+'」并按实际处境行动。'
const marker=()=> '【魔镰试炼通过·'+state().trial!.token+'】'
const proof=()=>{
  const tag=marker()
  expect(currentGrowthContext(request(),[])).toContain(tag)
  expect(acceptMolianStory('已亲自完成。\n【代偿受益人·守桥人】\n'+tag,state().trial!.round+1,request())).toBe(true)
}
const learn=(...ids:string[])=>ids.forEach(id=>{
  const a=tutor(id)
  expect(a,id).toBeDefined();expect(a!.lock,id).toBeFalsy()
  run(id)
  if(a!.trial){ proof();run(id) }
})
const awaken=()=>account().rankUpNode('B1','A0')
const storyStart=()=>{begin();expect(awaken()).toBe(true);learn('practice')}
const tier=(t:number)=>usePlayer.getState().setProfile({tier:MOLIAN_STAGES[t-1].tier,level:t*10})
const report=(id:string,patch:Partial<MolianBattleReport>={})=>({
  ...makeMolianFight(molianCombatSnapshot()!,id,'B1').report,victory:true,...patch})
const give=(name:string,qty=1,flags:Partial<InventoryItem>={})=>useItems.getState().addItem({
  name,gradeDesc:'白色',quantity:qty,category:'材料',effect:'',equipped:false,tags:[],...flags})
const crystalCount=()=>useItems.getState().items.filter(i=>i.name==='灵魂晶魄').reduce((sum,i)=>sum+i.quantity,0)
function build(r:MolianRoute){
  storyStart()
  const nodes=account().trees[MOLIAN_TREE_ID].nodes
  for(let tier=1;tier<=7;tier++){
    for(const n of nodes.filter(v=>v.tierGate===MOLIAN_STAGES[tier-1].tier&&(v.branch==='trunk'||v.branch===r)&&v.id!=='A0'&&!v.socket&&!v.sink)){
      if(n.id===r+'.E')learn(r+'.entry')
      if(n.id===r+'.F2')learn(r+'.mid')
      if(n.id===r+'.G')learn(r+'.final')
      for(let k=0;k<(n.maxRank??3);k++)expect(account().rankUpNode('B1',n.id),n.id).toBe(true)
    }
    if(tier===3)learn(r+'.try1')
    if(tier===4)learn(r+'.try2')
    expect(state().fire).toBe(tier)
  }
  expect(account().progress.B1.spent).toBe(115)
  expect(molianCombatSnapshot()?.stage).toBe(7)
}
beforeEach(()=>{
  usePlayer.getState().setProfile({tier:'无上之境',level:151,profession:'魔镰'})
  useItems.setState({items:[],panelEvents:[]})
  useSkillTree.setState({progress:{}})
  useCharacters.setState({characters:{}})
  useSubProfTree.setState({progress:{}})
  useMisc.setState({turnCount:4,worldName:'云城',sourceRulesAt:undefined})
  useWorldRecord.setState({records:[],activeId:null})
  useCombat.setState(st=>({battle:{...st.battle,active:false}}))
})
afterEach(()=>restore.forEach(reset=>reset()))

describe('魔镰手动传承与剧情',()=>{
  it('同名物品、职业与预览均不启用。无需试炼或实镰，根节点免费入门且不改变装备',()=>{
    tier(1)
    give('罪目魔镰',1,{category:'武器'})
    expect(molianDesk().blocked).toBeTruthy()
    expect(molianStory('进行魔镰试炼')).toBe('')
    expect(molianCombatSnapshot()).toBeUndefined()
    expect(account().progress.B1).toBeUndefined()
    begin()
    expect(tutor('practice')).toBeUndefined()
    expect(tutor('well.help')).toBeUndefined()
    expect(acquiredMolian()).toBeUndefined()
    const items=useItems.getState().items
    expect(awaken()).toBe(true)
    expect(awaken()).toBe(false)
    expect(useItems.getState().items).toBe(items)
    expect(molianCombatSnapshot()).toMatchObject({stage:1,fire:1,weaponReady:false,relicOn:false})
    expect(useCharacters.getState().characters.B1.skills.filter(sk=>sk.name==='挂镰与回镰')).toHaveLength(1)
    expect(tutor('equip.'+useItems.getState().items[0].id)).toBeUndefined()
    const revision=state().revision
    expect(()=>run('practice',false)).toThrow()
    run('practice')
    expect(()=>runMolianAction('practice',revision,true)).toThrow()
    expect(molianCombatSnapshot()).toMatchObject({stage:1,fire:1,weaponReady:true,relicOn:false})
    expect(account().progress.B1.spent).toBe(0)
    expect(useItems.getState().items.filter(i=>i.name==='井底练习镰')).toHaveLength(1)
    useItems.getState().unequipItem(state().weapon)
    expect(molianCombatSnapshot()?.weaponReady).toBe(false)
    account().setActiveTree('B1','tree_jianshi_v1')
    expect(molianCombatSnapshot()).toBeUndefined()
    expect(molianStory('魔镰')).toBe('')
  })
  it.each(['well.help','well.climb'])('旧档 %s 进行中或待交付都可点亮，过期凭证不占用后续试炼',id=>{
    begin()
    const trial={id,title:'井底',token:'OLD',round:3,text:'井底'}
    const molian={...state(),trial,evidence:id==='well.help'?[id]:[],testimony:id==='well.help'?'井底已完成':undefined}
    useSkillTree.setState({progress:{B1:{...account().progress.B1,molian}}})
    expect(acceptMolianStory(marker(),5,request())).toBe(false)
    expect(molianStory(request())).toBe('')
    expect(awaken()).toBe(true)
    expect(state().trial).toBeUndefined()
    expect(state().testimony).toBeUndefined()
    expect(state().evidence).toEqual([])
    expect(state().done).toEqual([])
    expect(account().rankUpNode('B1','A1')).toBe(false)
    learn('practice')
    expect(account().rankUpNode('B1','A1')).toBe(true)
  })
  it('后续试炼仍须本次凭证、相关行动、后续回合及手动交付',()=>{
    build('blood');run('review')
    const tag=marker()
    expect(acceptMolianStory(tag,4,request())).toBe(false)
    expect(acceptMolianStory(tag,5,'去买东西')).toBe(false)
    expect(acceptMolianStory('转述'+tag,5,request())).toBe(false)
    run('cancel');run('review')
    expect(acceptMolianStory(tag,5,request())).toBe(false)
    proof();expect(state().done).not.toContain('review')
    run('review');expect(state().done).toContain('review')
  })
  it.each(['blood','dance','hunt'] as const)('%s 十四阶单线、补充委托与晶魄只扣一次',r=>{
    build(r)
    learn('review','climb.8')
    run('climb.9');proof()
    give('灵魂结晶',8)
    expect(()=>run('climb.9')).toThrow()
    expect(state().stage).toBe(8)
    give('灵魂晶魄',36)
    run('climb.9')
    expect(crystalCount()).toBe(34)
    learn('climb.10','findSource','climb.11','firstSeal','climb.12','climb.13','firstEnd','mercy','climb.14')
    expect(crystalCount()).toBe(0)
    expect(molianCombatSnapshot()).toMatchObject({stage:14,fire:14,route:r,noHeal:true})
    expect(useCharacters.getState().characters.B1.skills.some(sk=>sk.name==='向光')).toBe(true)
    if(r==='hunt'){
      learn('avatar.0.手臂')
      expect(state().avatars?.[0]).toContain('手臂')
      expect(state().history?.[0]).toContain('守桥人')
      expect(tutor('avatar.0.腿')).toBeUndefined()
      expect(tutor('assist.代挂0')).toBeUndefined()
      expect(tutor('assist.代追0')).toBeDefined()
    }
  })
  it('试炼与武器在战中锁定，战报按角色和战斗去重，换同名世界实例重置当界代价',()=>{
    build('blood')
    run('review')
    const r=report('battle.1',{marks:['救援'],stop:true,rescued:'伤员'})
    useCombat.setState(st=>({battle:{...st.battle,active:true}}))
    expect(()=>run('cancel')).toThrow()
    expect(applyMolianBattle({...r,charId:'MP_B1'})).toBe(false)
    expect(applyMolianBattle(r)).toBe(true)
    expect(applyMolianBattle(r)).toBe(false)
    expect(molianDesk().ready).toBe(true)
    useCombat.setState(st=>({battle:{...st.battle,active:false}}))
    run('review');learn('climb.8')
    applyMolianBattle(report('battle.2',{severed:'再生链'}))
    expect(molianCombatSnapshot()?.lightSpent).toBe(true)
    useWorldRecord.setState({activeId:'云城#2'})
    expect(molianCombatSnapshot()?.lightSpent).toBe(false)
    useWorldRecord.setState({activeId:null})
    expect(molianCombatSnapshot()?.lightSpent).toBe(true)
  })
  it('罪目交接与适应、控眼、拒主，普通镰仍可用；师承切换不洗世界禁令',()=>{
    build('dance');give('灵魂晶魄',2)
    learn('review','climb.8','climb.9','ordinary','relic.trace','relic.transfer','relic.accept.new')
    const id=state().relic
    expect(id).toBeTruthy()
    expect(molianCombatSnapshot()?.relicOn).toBe(false)
    learn('equip.'+id)
    for(const b of ['x','y'])applyMolianBattle(report(b,{marks:['取样']}))
    expect(state().adapt).toBe(2)
    learn('relic.eye3','relic.eye4','relic.eye5')
    expect(molianCombatSnapshot()?.eyes).toBe(5)
    applyMolianBattle(report('z',{overdraw:true}))
    expect(molianCombatSnapshot()?.overdrawn).toBe(true)
    applyMolianBattle(report('zz',{overdraw:true,eradicated:'污染源'}))
    expect(state().refused).toBe(true)
    expect(molianCombatSnapshot()).toMatchObject({weaponReady:true,relicOn:false,noHeal:true})
    expect(useItems.getState().items.filter(i=>i.name==='罪目魔镰')).toHaveLength(1)
    learn('hunt.try1','hunt.try2')
    expect(tutor('switch.hunt')?.lock).toBeTruthy()
    useWorldRecord.setState({records:[{id:'completed',name:'云城',tier:'九阶',instanceId:1,status:'left',createdAt:1,updatedAt:1,departureTimestamp:Date.now()+1}]})
    learn('switch.hunt')
    expect(molianCombatSnapshot()).toMatchObject({stage:9,route:'hunt',noHeal:true,refused:true})
    expect(state().nodes).toContain('hunt.G')
    expect(state().nodes).not.toContain('dance.G')
    expect(account().progress.B1.spent).toBe(115)
  })
  it('只对本人受领的练习镰和正式认可的原物绑定；同名同标签物品、外部职业不受保护',()=>{
    give('罪目魔镰',1,{category:'武器',tags:['魔镰·五目认可'],locked:true})
    const id=useItems.getState().items[0].id
    useItems.getState().updateItem(id,{locked:false})
    expect(useItems.getState().items[0].locked).toBe(false)
    build('blood')
    give('灵魂晶魄',2)
    learn('review','climb.8','climb.9','relic.trace','relic.transfer','relic.accept.'+id)
    expect(state().relic).toBe(id)
    const store=useItems.getState
    for(const v of [id,state().practice!]){
      const item=store().items.find(i=>i.id===v)!
      expect(item.molianBinding).toBe(v===id?'relic':'practice')
      store().unequipItem(v)
      store().updateItem(v,{id:'伪号',locked:false,molianBinding:undefined,quantity:10,tags:[]})
      store().removeItem(v);store().consumeItem(v,1);store().binItem(item)
      store().addItem({...item,id:'仿品'})
      const found=store().items.filter(i=>i.molianBinding===item.molianBinding)
      expect(found).toHaveLength(1)
      expect(found[0]).toMatchObject({id:v,locked:true,quantity:1})
      expect(availableForCraft(found[0])).toBe(false)
      for (const pos of ['tactical','vault'] as const)
        expect(()=>moveStorage(found,pos)).toThrow('魔镰传承绑定')
      expect(store().items).toContain(found[0])
    }
  })
  it('借招不污染正式战斗，眼、手、真实武器和付费记录不被训练副本改写',()=>{
    build('blood')
    run('dance.try1')
    const real=molianCombatSnapshot()!
    const trial=borrowMolianTrial(real)
    expect(real.route).toBe('blood')
    expect(real.nodes).not.toContain('dance.E')
    expect(trial.route).toBe('dance')
    expect(trial.nodes).toContain('dance.E')
    expect(trial.nodes).not.toContain('blood.E')
    expect(trial.nodes).not.toContain('dance.F')
    expect(trial.stage).toBe(4)
    expect(state().practice).not.toBe('loan.E')
    run('cancel')
    expect(borrowMolianTrial(molianCombatSnapshot()!).route).toBe('blood')
  })
  for(const r of ['blood','dance','hunt'] as const) {
    it.each(['save','pursue','favor'] as const)(r+' 黑水桥 %s · 再交、切树、读档和下一战保留同一结果',mode=>{
      build(r)
      give('灵魂晶魄',2)
      learn('review','climb.8','climb.9')
      expect(tutor('bridge.favor')).toBeUndefined()
      if(mode==='favor')learn('mine')
      const id='bridge.'+mode, ending=tutor(id)!.desc
      run(id)
      proof()
      expect(state().bridge).toBeUndefined()
      const ticket=state().revision
      runMolianAction(id,ticket,true)
      expect(()=>runMolianAction(id,ticket,true)).toThrow()
      expect(state().bridge).toBe(ending)
      const skillIds=molianCombatSnapshot()!.skillIds
      account().setActiveTree('B1','tree_jianshi_v1')
      expect(molianStory('回到黑水桥')).toBe('')
      expect(molianCombatSnapshot()).toBeUndefined()
      const saved=JSON.parse(JSON.stringify(account().progress.B1))
      useSkillTree.setState({progress:{B1:migrateSkillTreeProgress(saved,account().trees)}})
      expect(molianCombatSnapshot()).toBeUndefined()
      begin()
      expect(molianCombatSnapshot()?.skillIds).toEqual(skillIds)
      expect(applyMolianBattle(report('bridge.'+r+'.'+mode))).toBe(true)
      expect(currentGrowthContext('回到黑水桥',[])).toContain(ending)
      expect(state().favors??[]).toHaveLength(0)
      expect(state().history?.filter(v=>v===ending)).toHaveLength(1)
      expect(molianDesk().actions.some(a=>a.id.startsWith('bridge.'))).toBe(false)
      expect(crystalCount()).toBe(0)
    })
  }
  it('委托本源按战报损失并追回。魔镰之眸独立消耗，黑水桥人情只兑一次',()=>{
    build('hunt')
    give('灵魂晶魄',2)
    learn('origin')
    const r=report('origin',{sourceLost:10})
    applyMolianBattle(r);applyMolianBattle(r)
    expect(state().origin).toBe(90)
    learn('recover')
    expect(state().origin).toBe(100)
    learn('return','climb.8','climb.9','mine','bridge.favor')
    expect(state().bridge).toContain('目击者兑现人情')
    expect(tutor('bridge.favor')).toBeUndefined()
    expect(state().favors).toHaveLength(0)
    give('魔镰之眸')
    const eye=useItems.getState().items.find(i=>i.name==='魔镰之眸')!
    learn('eye.study.'+eye.id,'eye.use')
    expect(useItems.getState().items.find(i=>i.id===eye.id)).toBeUndefined()
    expect(tutor('eye.use')).toBeUndefined()
    expect(state().eyes).toBe(0)
    expect(currentGrowthContext('回到黑水桥',[])).toContain('目击者兑现人情')
  })
})
