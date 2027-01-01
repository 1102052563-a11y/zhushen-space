export type SealBranch = 'a'|'b'|'c'
export type SealKit = 'standard'|'silent'|'trace'|'bias'|'snap'

export interface SealPlan {
  id:string
  name:string
  effect:string
  branch:SealBranch
  tier:number
  description:string
  materials:string
  limit:string
  use:string
  test:string
  kit?:SealKit
}
export interface SealPrint extends SealPlan {
  source:'manual'|'custom'|'ai'
  author:string
  parent:string
  version:number
  intent:string
  shape:string
}
export interface SealDesign {
  name:string
  effect:string
  shape:string
  kit:SealKit
}

export interface SealDevice {
  uid:string
  plan:string
  effect:string
  branch:SealBranch
  tier:number
  kit:SealKit
  maker:string
  version:number
  charges:number
  damage:number
  hold?:string
  signed?:string
  box:string
  history:string[]
  medium:string
  layers:number
  witness?:string
}

export interface SealState {
  version:1
  enrolled:boolean
  revision:number
  pause:boolean
  strain:number
  flags:string[]
  exams:number[]
  masters:SealBranch[]
  known:string[]
  learned:Record<string,number>
  made:Record<string,number>
  receipts:string[]
  notes:string[]
  slots:number
  clock:{world:string;day:number|null;turn:number}
  prints:SealPrint[]
  drafts?:{design:SealDesign;intent:string;parent?:string;source:SealPrint['source']}[]
  career?:import('./sealCareer').SealCareer
  work?:import('./sealWork').SealWorkState
  story?:import('./sealStory').SealStoryState
  research?:string
  practice?:Record<string,string>
  deployed?:string
}
