import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { CombatStatBlock } from '../store/combatStore'
import { useSkillTree } from '../store/skillTreeStore'
import { assembleBattle } from '../systems/combatEngine'
import { newMolian, type MolianRoute } from '../systems/molian'
import { MolianCombatPanel } from './MolianCombatPanel'
import { MolianPanel } from './MolianPanel'

const block = (name:string):CombatStatBlock => ({
  side:name==='B1'?'player':'enemy', name,level:70,tier:'七阶',bioStrength:'',
  patk:20,pdef:0,matk:20,mdef:0,maxHp:1000,maxEp:200,
  attrs:{str:20,agi:20,con:20,int:20,cha:10,luck:0},
})

function build(route?:MolianRoute) {
  const B1 = block('B1')
  if (route) B1.molianInput = {
    ...newMolian(),route,eligible:true,stage:7,fire:7,weaponReady:true,
    nodes:['A0','A3','C3','D3',route+'.E',route+'.F',route+'.G'],
  }
  return assembleBattle({B1, E1:block('守桥人')},{reason:'守桥',location:'河边',endConditions:[]})
}

function combatMarkup(battle:ReturnType<typeof build>) {
  const before = structuredClone(battle), cast = vi.fn()
  const html = renderToStaticMarkup(createElement(MolianCombatPanel,{battle,actor:battle.participants.B1,silenced:false,cast}))
  expect(cast).not.toHaveBeenCalled()
  expect(battle).toEqual(before)
  return html
}

describe('魔镰 · 入口与战斗预览', () => {
  it('浏览技能树只显示未启用，不开引导、不修改进度', () => {
    const p = useSkillTree.getState().progress
    const select = vi.fn(), close = vi.fn()
    const html = renderToStaticMarkup(createElement(MolianPanel,{preview:true,select,close}))
    expect(html).toContain('未启用')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('<dialog')
    expect(useSkillTree.getState().progress).toBe(p)
    expect(select).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })
  it('无职业快照时战斗操作栏为空', () => {
    expect(combatMarkup(build())).toBe('')
  })
  it.each(['blood','dance','hunt'] as const)('只展示已修的 %s 路，渲染不扣费、不提交动作', route => {
    const html = combatMarkup(build(route))
    expect(html).toContain('魔镰招式')
    expect(html).toContain('守桥人')
    for(const [group, name] of Object.entries({blood:'魔镰·命陨', dance:'魔镰之舞·刃吻', hunt:'隔空索命'})){
      expect(html.includes(name)).toBe(group===route)
    }
    expect(html).not.toContain('以血开眼')
  })
  it.each([[799,'低于'],[800,'恰好'],[801,'高于']] as const)('落镰前实际生命 %i，盾值不改变刃吻血线', (hp,label) => {
    const b = build('dance')
    b.participants.E1.curHp=hp
    b.participants.E1.curShield=100
    expect(combatMarkup(b)).toContain(label+' 80%')
  })
})
