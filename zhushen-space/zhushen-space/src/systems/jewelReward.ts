import type { InventoryItem } from '../store/itemStore'
import { jewelActive, jewelState } from './jewel'
import { canJewelRough, convertJewelRough } from './jewelRough'

type Product=Omit<InventoryItem,'id'|'addedAt'>
export function jewelRoughReward(item:Product,channel:'roughDrop'|'roughCraft'):Product{
 const s=jewelState()
 return s?.[channel]&&!s.pause&&jewelActive()&&canJewelRough(item)?convertJewelRough(item):item
}
export function protectJewelMaterial(it?:Product){
 return !!(it?.jewel||it?.gems?.some(g=>g.jewel||g.jewelTray||g.jewelArray))
}
