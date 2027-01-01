import { createElement as element } from 'react'
import { renderToStaticMarkup as html } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { useSkillTree } from '../store/skillTreeStore'
import type { CombatStatBlock } from '../store/combatStore'
import { assembleBattle } from '../systems/combatEngine'
import { newMiefa, type MiefaState } from '../systems/miefa'
import { buildMiefaTree, visibleMiefaTree } from '../systems/miefaTree'
import { DaomoJournal, DaomoMeter, DaomoStudy } from './DaomoStudy'
import { DaomoDebrief } from './DaomoCombatPanel'
import { MiefaPanel } from './MiefaPanel'
import { MiefaCombatPanel } from './MiefaCombatPanel'
import TreePaths from './TreePaths'

const revealed = ():MiefaState => ({
  ...newMiefa(), eligible:true, nodes:['A0','B2','D2','D3'], done:['try.daomo'],
  daomo:{revealed:true,awake:false},
})
const block = (name:string):CombatStatBlock => ({
  side:name==='B1'?'player':'enemy', name, level:151, tier:'无上之境', bioStrength:'',
  patk:20,pdef:0,matk:20,mdef:0,maxHp:1000,maxEp:200,
  attrs:{str:20,agi:20,con:20,int:20,cha:10,luck:0},
})
function combat(daomo:boolean,corruption:number) {
  const s:MiefaState={...revealed(),qStage:14,qing:215,route:daomo?'daomo':'pokong',weapon:'w',vessel:'blade',
    traits:{'第二心核':1,'意志试炼':1},heart:60,corruption}
  const b=assembleBattle({
    B1:{...block('B1'),miefaInput:{charId:'B1',state:s,nodes:[...s.nodes,'R1','R2','R3','R5'],day:1,skills:[],bladeReady:true}},
    E1:block('守门人'),E2:block('守门人'),
  },{reason:'开路',location:'城门',endConditions:[]})
  const actor=b.participants.B1, m=actor.miefa!
  Object.assign(m.plan,{heart:'魔影',mode:'常态'})
  if(m.daomo)Object.assign(m.daomo,{target:'E1',layers:2})
  const before=structuredClone(b),cast=vi.fn()
  const markup=html(element(MiefaCombatPanel,{battle:b,actor,cast}))
  expect(cast).not.toHaveBeenCalled()
  expect(b).toEqual(before)
  return markup
}

describe('灭法之影 · 第五道界面',()=>{
  it('预览不建立档案，显形前没有第五条分支、连线和空位',()=>{
    const progress=useSkillTree.getState().progress, select=vi.fn()
    const entry=html(element(MiefaPanel,{preview:true,close:vi.fn(),select}))
    expect(entry).toContain('未启用')
    expect(entry).not.toMatch(/刀魔|刀痕|<dialog/)
    expect(select).not.toHaveBeenCalled()
    expect(useSkillTree.getState().progress).toBe(progress)
    const original=buildMiefaTree()
    const graph=(s?:MiefaState)=>html(element(TreePaths,{tree:visibleMiefaTree(original,s),craft:false}))
    expect(graph()).not.toMatch(/daomo|刀魔|握刀|借刃/)
    expect(graph({...revealed(),daomo:{revealed:false,awake:false}})).toEqual(graph())
    const opened=graph(revealed())
    for(const name of ['断魂影','破空影','噬魔影','极之影','刀魔','握刀','借刃','斩压','守心','开路'])expect(opened).toContain(name)
  })
  it('补选前明确呈现可补选或仅战例的区别，不替本人定道',()=>{
    const s:MiefaState={...revealed(),route:'pokong',daomoLegacy:true}
    const preview=()=>html(element(DaomoStudy,{s,go:vi.fn(),jump:vi.fn(),trial:false}))
    expect(preview()).toContain('补选预览')
    s.vessel='full'
    expect(preview()).toContain('战例旁修')
    expect(s.route).toBe('pokong')
  })
  it.each([[70,'临界','知其止'],[71,'刀魔化不可逆','旧地回声'],[100,'完全刀魔化','旧地回声']] as const)('刀魔化 %i 对应状态与见证', (corruption,stage,goal)=>{
    const s:MiefaState={...revealed(),route:'daomo',corruption}
    expect(html(element(DaomoMeter,{s}))).toContain('<h3>'+stage+' · '+corruption+'%')
    const journal=html(element(DaomoJournal,{s}))
    expect(journal).toContain(goal)
    if(corruption>70)expect(journal).not.toContain('知其止')
  })
  it('旧四道依旧使用旧版魔影同意框',()=>{
    const view=combat(false,66)
    expect(view).toContain('确认本轮越过')
    expect(view).not.toMatch(/刀魔招式|压影出刀|应讯撤离/)
  })
  it('刀魔招式独立试算，回鞘按自身结算，同名敌人按实体区分',()=>{
    const view=combat(true,56)
    expect(view).not.toContain('确认本轮越过')
    expect(view).toContain('刀魔招式')
    expect(view).toContain('越过 70% · 不可逆')
    expect(view).toContain('回鞘 · 主行动')
    expect(view).toContain('守门人 · E1')
    expect(view).toContain('先收魔影')
  })
  it('战报单列实际消耗、授权和护送结果，未生效仍显示代价',()=>{
    const battle=assembleBattle({B1:block('B1'),E1:block('守门人')},{reason:'应讯',location:'城门',endConditions:[]})
    const view=html(element(DaomoDebrief,{battle,report:{
      start:56,crossed:true,targetId:'box-1',actions:[
        {step:3,name:'开路',before:56,after:72,cost:20,authorized:true,success:false,enemy:'E1',beneficiary:'box-1'},
      ],
    }}))
    for(const line of ['未挡拦截','未生效','20 EP','56 → 72%','本人确认越线','守门人'])expect(view).toContain(line)
  })
})
