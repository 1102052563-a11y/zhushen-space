import { beforeEach, afterEach, describe, expect, it } from 'vitest'
import { useCharacters } from '../store/characterStore'
import { useItems } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useMp } from '../store/multiplayerStore'
import { useCombat } from '../store/combatStore'
import { useSubProfTree } from '../store/subProfTreeStore'
import { acquiredRoam, activeRoamTree, useSkillTree, playerTreeAttrBonus, playerGrowthSummary, skillTreeProgress } from '../store/skillTreeStore'
import { canRankUp, ownedNameSet, expressBranchIds, nodeMaxRank, validateTree, allNonSinkMaxed } from './skillTree'
import { ROAM_TREE_ID as id, roamNode, type RoamRoute } from './roam'
import { buildRoamTree, isRoamSkill } from './roamTree'
import { ROAM_ROUTES, ROAM_STAGES } from './roamCatalog'
import { roamActive, roamHidden, roamRead, roamRun, roamSettle, roamStory, setRoamRoute } from './roamRuntime'
import { actRoamLesson, roamLessonCards, type LessonTab } from './roamLessons'
import { roamLessonEnv } from './roamLessonsEnv'
import { MOLIAN_TREE_ID } from './molian'
import { MIEFA_TREE_ID } from './miefaTree'

const restore=[useItems,useCharacters,useCombat,usePlayer,useSubProfTree,useSkillTree,useMp].map(store=>{
  const p=store.getState();return ()=>store.setState(p as never,true)
})
const db=useSkillTree.getState, tree=()=>db().trees[id],p=()=>db().progress.B1
const actor=()=>useCharacters.getState().characters.B1
const join=()=>db().enrollRoam(p())
const buy=(name:string)=>db().rankUpNode('B1',roamNode(name))
const pick=(path:RoamRoute)=>setRoamRoute(roamRead().revision,path)
const done=(...keys:string[])=>roamRun(roamRead().revision,s=>{s.done.push(...keys);return '教场回执'})
function learn(tier:number,route?:RoamRoute) {
  for(const n of tree().nodes.filter(n=>!n.sink&&!n.socket&&n.tierGate===ROAM_STAGES[tier-1].tier&&(n.branch==='trunk'||n.branch===route))) {
    for(let j=p().ranks[n.id]??0;j<nodeMaxRank(n,tree());j++)expect(db().rankUpNode('B1',n.id),n.id).toBe(true)
  }
}
function firstFour(){
  expect(join()).toBe(true)
  for(let i=1;i<=4;i++)learn(i)
  done('second','trial.trace','trial.snare','trial.dive','trial.balance','fourth')
}
function specialize(route:RoamRoute) {
  pick(route)
  learn(5)
  expect(buy(route+'.E')).toBe(false)
  done('wells',route+'.entry')
  learn(5,route)
  learn(6)
  expect(buy(route+'.F2')).toBe(false)
  done('shears',route+'.mid')
  learn(6,route)
  learn(7)
  expect(buy(route+'.G')).toBe(false)
  done(route+'.final')
  learn(7,route)
}
beforeEach(()=>{
  useCharacters.setState({characters:{B1:{id:'B1',skills:[],traits:[]}}})
  useSkillTree.setState({progress:{}})
  useSubProfTree.setState({progress:{}})
  usePlayer.getState().setProfile({tier:'无上之境',level:151,profession:'漫游猎人'})
  useItems.setState({items:[],currency:{...useItems.getState().currency,乐园币:1000000},panelEvents:[]})
})
afterEach(()=>restore.forEach(fn=>fn()))
describe('漫游猎人独立主修',()=>{
  it('职业名、预览、旧档、导入、NPC 和普通切换接口不能代为启用',()=>{
    expect(isRoamSkill({name:'旧事重演'})).toBe(false)
    expect(validateTree(buildRoamTree()).errors).toEqual([])
    expect(tree().nodes.length).toBe(47)
    expect(skillTreeProgress('B1',id)).toBeUndefined()
    db().setActiveTree('B1',id)
    db().setActiveTree('B2',id)
    expect(db().progress).toEqual({})
    expect(roamStory('漫游猎人、踏线')).toBe('')
    db().upsertTree({...tree(),nodes:[]})
    db().removeTree(id)
    expect(tree().nodes.length).toBe(47)
    const old=useSkillTree.persist.getOptions().merge!({trees:{},progress:{B1:{activeTreeId:id,ranks:{},spent:0}}},db())
    expect(old.trees[id]).toBeDefined()
    expect(old.progress.B1?.activeTreeId).not.toBe(id)
    expect(roamActive()).toBe(false)
  })
  it('踏线可直接免费点亮，不必演练，不自动代选演练答案',()=>{
    const ctx={level:1,tier:'一阶'}
    expect(canRankUp(tree(),'roam.A0',undefined,ctx).ok).toBe(true)
    expect(canRankUp(tree(),'roam.A1',undefined,ctx).ok).toBe(false)
    expect(acquiredRoam()).toBeUndefined()
    expect(join()).toBe(true)
    expect(join()).toBe(false)
    expect(acquiredRoam()?.done).toEqual([])
    expect(p().spent).toBe(0)
    expect(actor().skills.filter(skill=>skill.name==='踏线')).toHaveLength(1)
  })
  it('旧主修潜能、同名外部卡、跨页存档、停用与恢复',()=>{
    db().setActiveTree('B1','tree_jianshi_v1')
    const prev=p()
    expect(prev).toBeDefined()
    const external={name:'踏线',id:'old',desc:'独立',effect:'旧档独立技能',skillType:'主动',level:'Lv.1',addedAt:1}
    useCharacters.getState().addSkill('B1',external)
    const prior=actor().skills[0]
    const spent=p().spent
    expect(skillTreeProgress('B1',id)?.roam).toBeUndefined()
    expect(p()).toBe(prev)
    expect(join()).toBe(true)
    expect(p().spent).toBe(spent)
    expect(acquiredRoam()?.stage).toBe(1)
    expect(buy('A1')).toBe(true)
    const name=actor().skills.find(sk=>sk.name==='错肩')!.id
    expect(roamStory('错肩')).toContain('1.45')
    for(const target of [MIEFA_TREE_ID,MOLIAN_TREE_ID,'tree_jianshi_v1']){
      db().setActiveTree('B1',target)
      expect(activeRoamTree()).toBe(false)
      expect(roamStory('错肩')).toBe('')
      expect(actor().skills.some(sk=>sk.roamGrant)).toBe(false)
      expect(actor().skills).toContainEqual(prior)
      expect(db().enrollRoam(prev,'护身')).toBe(false)
      expect(join()).toBe(true)
      expect(actor().skills.filter(sk=>sk.name==='踏线')).toEqual([prior])
      expect(actor().skills.find(sk=>sk.name==='错肩')?.id).toBe(name)
      expect(p().spent).toBe(spent+4)
    }
  })
  it('低阶、联机、交战、旧快照和双击结算受限，事务失败不扣款',()=>{
    usePlayer.getState().setProfile({tier:'一阶',level:1})
    useMp.setState({status:'connecting'})
    expect(join()).toBe(false)
    useMp.setState({status:'idle'})
    expect(join()).toBe(true)
    expect(roamHidden()).toBe(true)
    expect(roamStory('深渊')).not.toContain('深渊')
    expect(roamStory('深渊')).not.toContain('罗斯')
    expect(buy('B1')).toBe(false)
    usePlayer.getState().setProfile({tier:'一阶',level:151})
    for(let t=1;t<=4;t++)learn(t)
    expect(buy('E1')).toBe(false)
    expect(()=>pick('trace')).toThrow()
    const rev=roamRead().revision, balance=useItems.getState().currency.乐园币
    expect(()=>roamRun(rev,()=>{useItems.getState().adjustCurrency('乐园币',-15);throw Error('撤销')})).toThrow()
    expect(useItems.getState().currency.乐园币).toBe(balance)
    useCombat.setState({battle:{...useCombat.getState().battle,active:true}})
    db().setActiveTree('B1',MOLIAN_TREE_ID)
    expect(roamActive()).toBe(true)
    expect(buy('A2')).toBe(false)
    expect(()=>done('forged')).toThrow()
    expect(roamSettle(rev,'test',()=> '第一战')).toBe('第一战')
    expect(roamSettle(rev,'test',()=> '重复')).toBe('')
    expect(()=>roamSettle(rev,'new',()=> '旧单')).toThrow()
    expect(roamRead().reports).toEqual(['第一战'])
  })
  for(const r of ROAM_ROUTES)for(const limit of [0,1])it(r.name+' · 七阶到无上 · 上限 '+limit,()=>{
    db().setMaxRankOverride(id,limit)
    firstFour();specialize(r.id)
    expect(roamRead().stage).toBe(7)
    expect(p().spent).toBe(limit?101:115)
    expect(allNonSinkMaxed(tree(),p())).toBe(true)
    expect(actor().traits.filter(v=>v.roamGrant)).toHaveLength(2)
    const old=playerTreeAttrBonus('B1')[r.attr]??0
    expect(buy(r.id+'.sink')).toBe(true)
    expect(playerTreeAttrBonus('B1')[r.attr]).toBe(old+1)
    expect(p().spent).toBe(limit?105:119)
    for(let n=8;n<=14;n++)done(r.id+'.'+n)
    expect(roamRead().stage).toBe(14)
    expect(actor().skills.filter(sk=>sk.roamGrant?.includes('lesson.'))).toHaveLength(14)
    expect(expressBranchIds(tree(),ownedNameSet(actor().skills,actor().traits)).size).toBe(0)
    expect(roamStory('归途公证')).toContain('归途公证')
  })
  it('旧档通过真实师承、矿井和七页缴费到无上，重载仍保留手记、卡片和潜能账',()=>{
    useItems.setState({items:[{id:'stock',name:'灵魂晶魄',category:'材料',equipped:false,quantity:36,gradeDesc:'白色',effect:'',tags:[],addedAt:1}]})
    const act=(tab:LessonTab,...ids:string[])=>{
      for(const key of ids)roamRun(roamRead().revision,s=>{
        const env=roamLessonEnv(s)
        const id=key==='pay'?roamLessonCards(s,env,tab).flatMap(v=>v.actions).find(a=>a.id.startsWith('pay.'))?.id:key
        if(!id)throw Error('没有可交的课费')
        return actRoamLesson(s,env,tab,id,env.world)
      })
    }
    db().setActiveTree('B1','tree_jianshi_v1')
    expect(join()).toBe(true)
    for(let t=1;t<=4;t++)learn(t)
    act('师承','second.track','trial.trace.a','trial.dive.a','fourth.a')
    pick('trace')
    learn(5)
    act('师承','wells.a','trace.entry.a')
    learn(5,'trace');learn(6)
    act('师承','shears.a','trace.mid.a')
    learn(6,'trace');learn(7)
    act('矿井','mine.exam','mine.boots','mine.still','mine.alarm','mine.pump','mine.stop')
    learn(7,'trace')
    for(let n=8;n<=14;n++){
      act('手记','notes.'+n+'.a','trace.'+n+'.drill.a','pay')
      expect(roamRead().stage).toBe(n)
    }
    expect(useItems.getState().items.find(i=>i.id==='stock')?.quantity??0).toBe(0)
    expect(actor().skills.some(v=>v.name==='末矢留名')).toBe(true)
    expect(p().spent).toBe(115)
    const saved=JSON.parse(JSON.stringify({progress:db().progress,trees:{}}))
    useSkillTree.setState(useSkillTree.persist.getOptions().merge!(saved,db()))
    expect(roamRead().stage).toBe(14)
    pick('dive')
    expect(roamRead().stage).toBe(4)
    pick('trace')
    expect(actor().skills.filter(v=>v.name==='末矢留名')).toHaveLength(1)
    expect(p().spent).toBe(115)
  })
  it('四路不叠加，回转旧路保留投入和手记；未结委托禁止换道与切主修',()=>{
    firstFour();specialize('trace')
    done('trace.8')
    const spent=p().spent,agi=playerTreeAttrBonus('B1').agi!
    expect(actor().skills.some(v=>v.name==='余痕')).toBe(true)
    pick('snare')
    expect(p().spent).toBe(spent)
    expect(roamRead().stage).toBe(4)
    expect(playerTreeAttrBonus('B1').agi).toBe(agi-3)
    expect(actor().skills.some(v=>v.name==='余痕'||v.name==='旧事重演')).toBe(false)
    expect(actor().traits.filter(v=>v.roamGrant)).toHaveLength(1)
    expect(playerGrowthSummary('B1')).not.toContain('因果猎手')
    expect(buy('trace.sink')).toBe(false)
    pick('trace')
    expect(p().spent).toBe(spent)
    expect(roamRead().stage).toBe(8)
    expect(actor().skills.filter(v=>v.name==='余痕')).toHaveLength(1)
    roamRun(roamRead().revision,s=>{s.lessons={mine:{mode:'field'}} as typeof s.lessons;return '接单'})
    expect(()=>pick('balance')).toThrow()
    db().setActiveTree('B1',MIEFA_TREE_ID)
    expect(roamActive()).toBe(true)
  })
})
