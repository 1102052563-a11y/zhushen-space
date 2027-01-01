import { afterEach,describe,expect,it } from 'vitest'
import { useItems, type InventoryItem } from '../store/itemStore'
import { usePlayer } from '../store/playerStore'
import { useNpc, defaultNpcRecord } from '../store/npcStore'
import { useMisc } from '../store/miscStore'
import { useWorldRecord, type WorldRecord } from '../store/worldRecordStore'
import { newRoam } from './roam'
import { consecutiveWorlds, roamLessonEnv } from './roamLessonsEnv'

const restore=[useItems,usePlayer,useNpc,useMisc,useWorldRecord].map(store=>{
  const state=store.getState()
  return ()=>store.setState(state as never,true)
})
afterEach(()=>restore.forEach(reset=>reset()))

describe('井灯班 · 实物及课表',()=>{
  it('跨堆扣取可用灵魂晶魄，拒收锁定、封存、魂能结晶与灵魂钱币',()=>{
    const seed=(id:string,name='灵魂晶魄',extra:Partial<InventoryItem>={}):InventoryItem=>({
      id,name,gradeDesc:'白色',quantity:2,category:'材料',equipped:false,effect:'',tags:[],addedAt:0,...extra,
    })
    useItems.setState({items:[seed('a'),seed('b'),seed('c',undefined,{locked:true}),
      seed('d','魂能结晶'),seed('e','灵魂钱币'),seed('f',undefined,{archived:true})],panelEvents:[]})
    const e=roamLessonEnv(newRoam())
    expect(e.stock).toBe(4)
    expect(()=>e.pay(5)).toThrow()
    e.pay(3)
    expect(roamLessonEnv(newRoam()).stock).toBe(1)
    expect(useItems.getState().items.map(i=>[i.id,i.quantity])).toEqual([['b',1],['c',2],['d',2],['e',2],['f',2]])
  })
  it('补修只认结课之后连续离开的不同达标实例',()=>{
    const world=(id:string,departureTimestamp:number,tier='九阶'):WorldRecord=>({
      id,name:'盐仓',tier,status:'left',instanceId:1,departureTimestamp,createdAt:0,updatedAt:0,
    })
    const first=world('A',11),second=world('B',14),low=world('X',13,'七阶')
    expect(consecutiveWorlds([first,second],9,10)).toBe(2)
    expect(consecutiveWorlds([first,first],9,10)).toBe(1)
    expect(consecutiveWorlds([first,second],9,12)).toBe(1)
    expect(consecutiveWorlds([low,second,first],9,10)).toBe(1)
    expect(consecutiveWorlds([low,first],9,10)).toBe(0)
  })
  it('只承认当前世界、在场、存活并愿意接触的导师',()=>{
    usePlayer.getState().setProfile({tier:'无上之境',level:151})
    useWorldRecord.setState({records:[],activeId:null})
    useMisc.setState({worldName:'盐仓'})
    const ross={...defaultNpcRecord('C1'),name:'罗斯',profession:'漫游猎人',worldName:'盐仓',hp:10,trust:65,onScene:true}
    const present=(extra:Partial<typeof ross>)=>{
      useNpc.setState({npcs:{C1:{...ross,...extra}}})
      return roamLessonEnv(newRoam()).ross
    }
    expect(present({})).toBe(true)
    expect(present({worldName:'旧仓'})).toBe(false)
    expect(present({onScene:false})).toBe(false)
    expect(present({isDead:true})).toBe(false)
    expect(present({trust:0})).toBe(false)
  })
})
