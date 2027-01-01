import type { RoamLessonsState } from './roamLessons'
import type { RoamJourney } from './roamJourney'

export const ROAM_TREE_ID='tree_roam_v1'
export type RoamRoute='trace'|'snare'|'dive'|'balance'
export interface RoamState {
  version:1
  revision:number
  enrolled:boolean
  eligible:boolean
  nodes:string[]
  route?:RoamRoute
  stage:number
  done:string[]
  evidence:string[]
  log:string[]
  reports:string[]
  battles:string[]
  busy?:string
  lastBattle?:string
  lessons?:RoamLessonsState
  journey?:RoamJourney
}
export function newRoam():RoamState {
  return {version:1,revision:0,enrolled:false,eligible:false,nodes:[],stage:0,done:[],evidence:[],log:[],reports:[],battles:[]}
}
export function hasRoam(s:RoamState|undefined,id:string):boolean {
  return !!s?.enrolled && s.eligible && s.nodes.includes(id.replace(/^roam\./,''))
}
export function roamEvidence(s:RoamState,key:string) {
  if(key&&!s.evidence.includes(key)){s.evidence.push(key);return true}
  return false
}
export const roamNode=(id:string)=>'roam.'+id
export function roamStage(s:RoamState) {
  if(!hasRoam(s,'A0')) return 0
  const path=s.route
  let n=1
  for (const key of ['B3','C3','D3',path+'.E',path+'.F',path+'.G']) {
    if(!hasRoam(s,key))break
    n++
  }
  while(n>=7&&n<14&&path&&s.done.includes(path+'.'+(n+1)))n++
  return n
}
export function roamTrials(s:RoamState){
  return ['trace','snare','dive','balance'].filter(id=>s.done.includes('trial.'+id)).length
}
