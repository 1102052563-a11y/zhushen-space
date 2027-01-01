import { useItems, type InventoryItem, type SocketedGem } from '../store/itemStore'
import { splitEquipmentUnit } from './equipmentSettlement'
import { saveMounts } from './gemSettlement'
import { isMaterialAvailable } from './materialStock'
import { isBrokenDurability } from './mvu/itemLifecycle'

// 在委托或考核的外层事务中调用。只有已穿戴石可获得回声，同一种事实仅记一次。
export function signalJewelEcho(kind:string,uid?:string){
  if(!kind.trim()||kind.length>48)return 0
  let count=0
  for(const item of useItems.getState().items){
    if(!item.equipped||!item.gems?.length||isBrokenDurability(item.durability)||!isMaterialAvailable(item,true))continue
    let changed=false
    const gems=item.gems.map(g=>{
      const z=g.jewel
      if(!z||z.effect!=='s5'||z.sealed||z.kind!=='stone'||(uid&&z.uid!==uid)||
        (z.echo??[]).length>=3||z.echo?.includes(kind))return g
      count++
      changed=true
      return {...g,jewel:{...z,echo:[...(z.echo??[]),kind]}}
    })
    if(changed){
      useItems.getState().updateItem(item.id,{gems})
      if(useItems.getState().items.find(i=>i.id===item.id)?.gems!==gems)throw Error('回声记录失败')
    }
  }
  return count
}

/** 放在委托的事务中，先移交实物再写驻留凭据。归还时用 itemFromGem 回包。 */
export function removeJewelQuick(it:InventoryItem,slot:number):SocketedGem {
  const stone=it.gems?.[slot]
  if(!stone||stone.jewelTray!=='quick'||!Number.isSafeInteger(slot)||!isMaterialAvailable(it))
    throw Error('快拆托已拆或装备状态有变，无法移交')
  saveMounts(splitEquipmentUnit(it), it.gems!.filter((_,i)=>i!==slot))
  return {...stone,jewelTray:undefined,jewelArray:undefined}
}
