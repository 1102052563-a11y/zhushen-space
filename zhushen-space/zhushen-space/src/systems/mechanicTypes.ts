export type MechBranch='b'|'s'|'r'
export type MechKit='standard'|'battery'|'cooling'

export interface MechMachine {
 uid:string
 plan:string
 effect:string
 branch:MechBranch
 tier:number
 power:number
 condition:number
 kit:MechKit
 maker:string
 mount?:string
 parts?:import('./mechanicWorkParts').MechParts
 history?:string[]
 version?:number
 waiveDiagnosis?:boolean
 stationed?:string
}

export interface MechPlan {
 id:string
 name:string
 tier:number
 branch:MechBranch
 effect:string
 description:string
 materials:string
 limit:string
 cost:number
 heat:number
 kit?:MechKit
 use:string
 test:string
}
export interface MechPrint extends MechPlan {
 source:'manual'|'custom'|'ai'
 author:string
 parent:string
 version:number
 intent:string
 shape:string
}
export interface MechDesign {
 name:string
 effect:string
 shape:string
 kit:MechKit
}
export interface MechState {
 version:1
 enrolled:boolean
 revision:number
 pause:boolean
 heart:boolean
 flags:string[]
 exams:number[]
 masters:MechBranch[]
 known:string[]
 learned:Record<string,number>
 made:Record<string,number>
 receipts:string[]
 notes:string[]
 slots:number
 clock:{world:string;day:number|null;turn:number}
 prints:MechPrint[]
 drafts?:{design:MechDesign;intent:string;parent?:string;source:MechPrint['source']}[]
 career?:import('./mechanicCareer').MechCareer
 work?:import('./mechanicWork').MechWorkState
 research?:string
 practice?:Record<string,string>
 deployed?:string
 stationed:Record<string,string>
}
