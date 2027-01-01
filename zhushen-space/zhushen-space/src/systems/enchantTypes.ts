export type EnchantBranch='q'|'n'|'f'
export type EnchantWeather='rain'|'snow'|'scorch'|'storm'|'fog'
export type EnchantSlot='武器'|'防具'|'饰品'
export interface EnchantPlan{
 id:string
 name:string
 tier:number // 0-4
 effect:string // verified q1..q5 n1..n5 f1..f5 with optional b suffix
 slot:EnchantSlot
 materials:{name:string;qty:number}[]
 description:string
 weather?:EnchantWeather
 reserve?:number
 target?:'burn'|'poison'|'shield'
}
export interface EnchantPrint extends EnchantPlan{
 author:string
 source:'custom'|'ai'|'manual'
 intent?:string
 parent?:string
 version:number
}
export interface EnchantMark{
 id:string // plan.id
 name:string
 effect:string
 author:string
 revision:number
 active:boolean
 weather?:EnchantWeather
 target?:'burn'|'poison'|'shield'
 mode?:'guard'|'rain'|'rescue'|'ice'|'fire'
 charges:number // n/f usable charges left
 held:number // reserved for story
 delegate?:string
 stored?:'ice'|'fire'
 preset?:number
 originId?:string
 bound?:string // attached item id
 used?:boolean
}
export interface EnchantGear{
 rune?:EnchantMark // q
 foil?:EnchantMark // n
 seal?:EnchantMark // f
 period?:string
 inspection?:string
 packet?:EnchantMark // loose n/f consumable
}
export interface EnchantState{
 version:1
 revision:number
 pause:boolean
 notes:string[]
 flags:string[]
 receipts:string[]
 exams:number[] // 0..9
 mentors:Record<string,number>
 masters:EnchantBranch[]
 prints:EnchantPrint[]
 known:string[] // granted research rights
 learned:Record<string,number> // certified plan id -> progress
 made:Record<string,number> // counts by canonical effect and also custom id
 clock:{world:string;turn:number;day:number|null}
 slots:number
 research?:{id:string;step:number}
 practice?:Record<string,string>
 quest?:number
 career?:import('./enchantCareer').EnchantCourse
}
