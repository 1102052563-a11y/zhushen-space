import type { JewelCareer } from './jewelCareer'
import type { JewelWorkshopState } from './jewelWorkTypes'

export type JewelBranch='c'|'s'|'m'
export type JewelFacet='guard'|'pierce'|'lamp'
export interface JewelPlan {
 id:string
 name:string
 tier:number
 effect:string
 description:string
 materials:string
 limit:string
 facet?:JewelFacet
 color?:string
}
export interface JewelPrint extends JewelPlan {
 source:'manual'|'custom'|'ai'
 author:string
 parent:string
 version:number
 intent?:string
}
export interface JewelState {
 version:1
 revision:number
 pause:boolean
 roughDrop?:boolean
 roughCraft?:boolean
 flags:string[]
 exams:number[]
 masters:JewelBranch[]
 mentors:Record<string,number>
 known:string[]
 learned:Record<string,number>
 made:Record<string,number>
 receipts:string[]
 notes:string[]
 slots:number
 clock:{world:string;day:number|null;turn:number}
 prints:JewelPrint[]
 drafts?:{name:string;effect:string;description:string;facet?:JewelFacet;color?:string;parent?:string}[]
 career?:JewelCareer
 work?:JewelWorkshopState
 research?:string
 practice?:Record<string,string>
}
export interface JewelProps {
 s:JewelState
 run:(f:()=>string)=>void
 planId:string
 usePlan:(id:string)=>void
 seed?:string
 tab:string
 close?:()=>void
}
