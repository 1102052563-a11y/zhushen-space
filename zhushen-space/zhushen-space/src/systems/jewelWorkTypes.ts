import type { SocketedGem } from '../store/itemStore'

export interface JewelMark {
  uid:string
  kind:'rough'|'stone'|'lens'|'slice'|'rubbing'
  effect:string
  author:string
  plan?:string
  design?:string
  color?:string
  version?:number
  source?:string[]
  margin?:number
  line?:string
  affinity?:'生命'|'火焰'|'幽邃'
  face?:'normal'|'guard'|'pierce'|'lamp'
  facet?:'guard'|'pierce'|'lamp'
  normal?:string
  delta?:number
  restricted?:boolean
  fixed?:boolean
  echo?:string[]
  sealed?:boolean
  uses?:number
  anonymous?:boolean
  apprentice?:string
}

export interface JewelSeat {
  body:string
  uid:string
  slot:number
  label:string
  stamp:string
}
export interface JewelLayout {
  name:string
  author:string
  seats:JewelSeat[]
  student?:string
}
export interface JewelWorkshopState {
  clip?:{body:string;gem:SocketedGem;paid:number}
  travel?:JewelLayout
  shore?:JewelLayout
  order?:JewelLayout
  gift?:JewelLayout
  serial?:number
  artifacts?:string[]
}
