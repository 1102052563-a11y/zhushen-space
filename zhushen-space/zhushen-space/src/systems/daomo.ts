// 只在本人追查后建档。所有永久选择和见证随主角的传承档案一起回滚。
export interface DaomoEscort {
  trialId: string
  targetId: string
  name: string
  signal: string
  secondId?: string
  secondName?: string
}
export interface DaomoReport {
  trialId?: string
  world?: string
  targetId?: string
  signal?: string
  stopped?: boolean
  protected?: string[]
  responded?: boolean
  escaped?: boolean
  alive?: boolean
  safe?: boolean
  solo?: boolean
  crossed?: boolean
  start: number
  actions: {
    step: number
    cost?: number
    name: string
    enemy: string
    before: number
    after: number
    success: boolean
    beneficiary?: string
    authorized?: boolean
  }[]
}
interface Witness {
  battleId: string
  world: string
  fact: string
}
export interface DaomoState {
  revealed: boolean
  awake: boolean
  from?: string
  credits?: [number, number]
  crossed?: boolean
  onceAwake?: boolean
  escort?: DaomoEscort
  signal?: string
  stop?: Witness
  partner?: { id:string; name:string; world:string }
  kept?: Witness
  returned?: Witness
  receipt?: Witness & { token: string; gate?:DaomoState['gate'] }
  last?: string
  soloWorld?: string
  echoWorld?: string
  echoPending?: boolean
  echoTurn?: number
  parting?: boolean
  patrol?: { world:string; result:'收刀入城'|'同伴作证'|'转走城外' }
  bell?: '敲钟人' | '绞盘' | '备用钟'
  gate?: '截闸' | '救援' | '追击' | '失守'
  markLost?: boolean
  ending?: { world: string; turn: number; scene: string }
  research?: { world: string; success?: boolean; failed?: boolean; paid?: boolean }
}
export const daomoSkills = ['承雷反斩', '黑蓝烟幕', '破壁一刀', '合刃·不逐', '返听', '开路·最后一人'] as const
export function daomoStage(corruption:number) {
  return corruption >= 100 ? '完全刀魔化' : corruption >= 90 ? '魔性占优' : corruption > 70 ? '刀魔化不可逆' :
    corruption >= 60 ? '临界' : corruption >= 40 ? '半魔化' : corruption >= 20 ? '显影' : '伏息'
}
