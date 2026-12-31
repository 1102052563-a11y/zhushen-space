import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useSkillTree } from '../store/skillTreeStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { useMisc } from '../store/miscStore'
import { useCombat } from '../store/combatStore'
import { useCharacters } from '../store/characterStore'
import { useItems, type InventoryItem } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { currentGrowthContext } from './growthContext'
import { MIEFA_TREE_ID } from './miefaTree'
import { makeMiefaFight } from './miefaCombat'
import { TIERS } from './derivedStats'
import { acceptMiefaStory, finishMiefaBattle, getMiefaCombat, miefaDesk, miefaStory, runMiefaAction } from './miefaRuntime'

const restore=[useSkillTree,useCharacters,useItems,usePlayer,useSubProfTree,useMisc,useCombat].map(store=>{
  const state=store.getState()
  return ()=>store.setState(state as never,true)
})
const trees=useSkillTree.getState
const state=()=>trees().progress.B1?.miefa
const hero=()=>useCharacters.getState().characters.B1
const blade=(id:string,flags:Partial<InventoryItem>={}):InventoryItem=>({id,name:'长刀'+id,effect:'',tags:[],category:'武器',gradeDesc:'白色',quantity:1,equipped:false,addedAt:1,...flags})
const tier=(n:number)=>usePlayer.getState().setProfile({level:n*10,tier:TIERS[n-1]})
const rank=(...ids:string[])=>ids.forEach(id=>expect(trees().rankUpNode('B1',id),id).toBe(true))
const run=(id:string)=>runMiefaAction(id,state()?.revision??0,true)
const proof=()=>{
  const t=state()!.trial!,input='我继续进行灭法试炼「'+t.title+'」'
  const tag='【试炼通过·'+t.token+'】'
  expect(currentGrowthContext(input,[]),t.title).toContain(tag)
  expect(acceptMiefaStory('试炼完成。\n'+tag,t.round+1,input)).toBe(true)
}
const learn=(...ids:string[])=>ids.forEach(id=>{
  const a=miefaDesk().actions.find(a=>a.id===id)
  expect(a,id).toBeDefined()
  expect(a!.lock,id).toBeFalsy()
  run(id)
  if(a!.trial){proof();run(id)}
})
const micro=(id:string)=>rank(id,id,id)
beforeEach(()=>{
  useCharacters.setState({characters:{}})
  usePlayer.getState().setProfile({profession:'灭法之影',tier:'一阶',level:10})
  useItems.setState({items:[blade('w',{equipped:true})],panelEvents:[]})
  useSubProfTree.setState({progress:{}})
  useSkillTree.setState({progress:{}})
  useMisc.setState({worldTime:'第1天',worldName:'训练场',turnCount:1})
  trees().setActiveTree('B1',MIEFA_TREE_ID)
})
afterEach(()=>restore.forEach(fn=>fn()))
describe('灭法传承 · 真实账户与回合',()=>{
  it('默认关闭。同名职业、预览或只设主修都不触发传承、剧情或法术限制',()=>{
    useSkillTree.setState({progress:{}})
    expect(miefaDesk().blocked).toContain('主修')
    expect(getMiefaCombat()).toBeUndefined()
    expect(miefaStory('使用青钢影')).toBe('')
    expect(()=>run('init')).toThrow()
    expect(trees().progress.B1).toBeUndefined()
    trees().setActiveTree('B1',MIEFA_TREE_ID)
    expect(()=>runMiefaAction('init',0)).toThrow()
    expect(getMiefaCombat()).toBeUndefined()
    expect(miefaStory('灭法')).toBe('')
    useCharacters.getState().addSkill('B1',{id:'fire',name:'火球',skillType:'法术',effect:'',desc:'',level:'Lv.1'})
    expect(hero().skills.map(a=>a.name)).toEqual(['火球'])
    expect(state()).toBeUndefined()
  })
  it('切图不能发放资格。只有本次试炼、后续正式回合与本人行动的凭据可交付一次',()=>{
    usePlayer.getState().setProfile({profession:'猎人'})
    expect(()=>run('init')).toThrow()
    expect(getMiefaCombat()).toBeUndefined()
    run('intro')
    const t=state()!.trial!,marker='【试炼通过·'+t.token+'】'
    expect(()=>run('intro')).toThrow()
    expect(acceptMiefaStory(marker,1,'进行试炼')).toBe(false)
    expect(acceptMiefaStory(marker,2,'去买东西')).toBe(false)
    expect(acceptMiefaStory('引用'+marker,2,'进行试炼')).toBe(false)
    run('cancel');run('intro')
    expect(acceptMiefaStory(marker,2,'进行试炼')).toBe(false)
    proof();run('intro')
    const rev=state()!.revision
    expect(()=>runMiefaAction('init',rev)).toThrow()
    learn('init')
    expect(()=>runMiefaAction('init',rev,true)).toThrow()
    expect(hero().skills.map(a=>a.name)).toEqual(['青钢影'])
    expect(getMiefaCombat()?.nodes).toContain('A0')
    expect(usePlayer.getState().profile.profession).toBe('猎人')
  })
  it('真实法术只封存，战斗限制新学习，洗点切图与序列化不丢初醒',()=>{
    useCharacters.getState().addSkill('B1',{id:'ice',name:'冰枪',skillType:'法术',effect:'',desc:'',level:'Lv.3'})
    learn('init','blue.1')
    const sid=hero().skills.find(s=>s.name==='冰枪')!.id
    expect(getMiefaCombat()?.sealed).toContain(sid)
    useCharacters.getState().addSkill('B1',{id:'fire',name:'火球',skillType:'法术',effect:'',desc:'',level:'Lv.1'})
    expect(hero().skills.some(a=>a.name==='火球')).toBe(false)
    useCharacters.getState().addSkill('N1',{id:'fire',name:'火球',skillType:'法术',effect:'',desc:'',level:'Lv.1'})
    expect(useCharacters.getState().characters.N1.skills.map(a=>a.name)).toContain('火球')
    run('mentor.marvin.meet')
    run('mentor.marvin.lesson')
    const trial=state()!.trial!
    const report=makeMiefaFight(getMiefaCombat()!,'暂停期间的战报',100).report
    const snapshot=JSON.parse(JSON.stringify(trees().progress))
    useSkillTree.setState({progress:snapshot})
    const other=Object.keys(trees().trees).find(k=>!k.includes('miefa'))!
    trees().setActiveTree('B1',other)
    expect(getMiefaCombat()).toBeUndefined()
    expect(miefaStory('继续试炼')).toBe('')
    expect(acceptMiefaStory('【试炼通过·'+trial.token+'】',trial.round+1,'继续试炼')).toBe(false)
    finishMiefaBattle(report)
    expect(state()?.reports).toEqual([])
    expect(state()?.evidence).toEqual([])
    useCharacters.getState().addSkill('B1',{id:'fire',name:'火球',skillType:'法术',effect:'',desc:'',level:'Lv.1'})
    expect(hero().skills.some(a=>a.name==='火球')).toBe(true)
    expect(()=>run('mentor.marvin.meet')).toThrow()
    trees().setActiveTree('B1',MIEFA_TREE_ID)
    expect(getMiefaCombat()?.state.qStage).toBe(1)
    expect(miefaStory('继续试炼')).toContain(trial.token)
    expect(state()?.qing).toBe(10)
    expect(hero().skills.filter(a=>a.name==='青钢影')).toHaveLength(1)
  })
  it('护住已装备、锁定与异种武器，逐件吞噬后仍用原武器升品',()=>{
    useItems.setState({items:[blade('w',{equipped:true}),...['a','b','c','d'].map(v=>blade(v)),blade('l',{locked:true}),blade('e',{equipped:true}),blade('x',{name:'剑'})]})
    learn('init','bind.w');rank('A1','A4')
    for(const id of ['w','l','e','x'])expect(()=>run('feed.'+id)).toThrow()
    learn('feed.a','feed.b','feed.c','feed.d')
    expect(state()?.edge).toBe(100)
    learn('upgrade.1')
    expect(useItems.getState().items.find(i=>i.id==='w')).toMatchObject({gradeDesc:'绿色',equipped:true})
    expect(useItems.getState().items).toHaveLength(4)
    expect(state()?.edge).toBe(0)
  })
  for(const r of ['duanhun','shimo','pokong','jizhi'])it(r+' 从初醒逐阶结算至无上，无重复卡与空付',()=>{
    learn('init','blue.1');rank('A1');micro('A2');rank('A3')
    const qid=hero().skills.find(a=>a.name==='青钢影')!.id
    tier(2);learn('bind.w');rank('A4');micro('B1');rank('B2');learn('blue.2');rank('B3')
    tier(3);learn('blue.3','space','try.'+r);rank('C1','C2');micro('C3');rank('C4')
    tier(4);learn('blue.4','vessel.blade','circulate');micro('D1');rank('D2',r==='shimo'?'D4':'D3')
    tier(5);learn('blue.5','control','choose.'+r+'.'+(r==='shimo'?'内吞':r==='jizhi'?'刀术专精':''))
    rank('E1');micro(r+'.R1');rank(r+'.R2')
    tier(6);learn('blue.6','talent','king.20',r+'.mid');micro('F1');rank('F2',r+'.R3')
    tier(7);learn('blue.7','king.30',r+'.final');micro(r+'.R4');rank(r+'.R5')
    expect(trees().progress.B1.spent).toBe(109)
    expect(getMiefaCombat()?.nodes).toContain('R5')
    expect(getMiefaCombat()?.bladeReady).toBe(r!=='shimo')
    learn('tier.7','container','mentor.marvin.meet','mentor.marvin.lesson')
    const report=makeMiefaFight(getMiefaCombat()!,'正式战斗',100).report
    Object.assign(report,{victory:true,kills:2,loot:[{value:50,name:'首领'},{value:50,name:'首领二',ability:'穿刺'}],sleepDays:5,corruption:36})
    finishMiefaBattle(report);finishMiefaBattle(report)
    expect(state()?.soul).toBe(50)
    expect(state()?.loot).toHaveLength(1)
    learn('absorb','point')
    expect(state()?.points).toBe(1)
    expect(getMiefaCombat()?.bladeReady).toBe(false)
    useMisc.setState({worldTime:'第6天'})
    expect(getMiefaCombat()?.bladeReady).toBe(r!=='shimo')
    tier(8);learn('blue.8','king.40','tier.8','tablet.basic.1')
    expect(state()?.points).toBe(1)
    tier(9);learn('thunder','blue.9','circulate100','tier.9','king.近战')
    tier(10);learn('blue.10','tier.10')
    tier(11);learn('blue.11','tier.11')
    tier(12);learn('tier.12','core.吞噬','blue.12')
    tier(13);learn('blue.13','heart','tier.13','hunt.1','absorb','crystal')
    tier(14);learn('blue.14','tier.14','end')
    expect(state()?.points).toBe(141)
    expect(state()?.traits['剧烈燃烧']).toBe(1)
    expect(hero().skills.filter(a=>a.name==='青钢影').map(a=>a.id)).toEqual([qid])
    expect(hero().skills.find(a=>a.id===qid)?.level).toBe('Lv.215')
    expect(getMiefaCombat()?.skills).toContain('绝魔辨识')
    expect(getMiefaCombat()?.skills).toContain(state()?.slots[0])
  },30000)
})
