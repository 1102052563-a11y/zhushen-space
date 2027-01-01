import { useWorldRecord, type WorldRecord } from '../../store/worldRecordStore';
import { sameWorld, isHomeWorld } from '../worldScope';
import type { StorySummary, StoryTurn } from '../storyMemory/types';

// The same name can represent several unrelated visits. Follow only the branch that
// was inherited, and do not assume an old visit is still live if its boundaries are missing.
export function visitScope(world:string, turn:number) {
  const records=useWorldRecord.getState();
  const byId=new Map(records.records.map(r=>[r.id,r]));
  const active=records.getActive();
  const home=isHomeWorld(world);
  const visits: WorldRecord[]=[];
  const seen=new Set<string>();
  let node=active;
  while (node && !seen.has(node.id) && sameWorld(node.name,world)) {
    seen.add(node.id);
    visits.push(node);
    node=node.fromInstance ? byId.get(node.fromInstance) : undefined;
  }
  const reentry=!!active && (active.instanceId>1 || records.records.some(r=>r.status==='left' && sameWorld(r.name,world)));
  const start=home ? records.records.reduce((n,r)=>Math.max(n,r.departureMessageId??0),0) : active?.entryMessageId;
  const same=(name:string)=>sameWorld(world,name) || (home && isHomeWorld(name));
  const onBranch=(row:StorySummary) => {
    if (!same(row.world)) return false;
    if (home || !reentry) return true;
    return visits.some(v=>{
      if (v.entryMessageId!=null && row.rowIds.length) {
        const end = v === active ? Infinity : (v.departureMessageId??-1);
        return row.rowIds.every(n=>n>=v.entryMessageId! && n<=end);
      }
      return v.enteredAt?.turn!=null && row.from>v.enteredAt.turn && row.to<=(v===active?turn:v.leftAt?.turn??-1);
    });
  };
  const pending=(row:StoryTurn) => same(row.world) && row.turn<=turn &&
    (start!=null ? row.rowId>start : !reentry || active?.enteredAt?.turn!=null && row.turn>active.enteredAt.turn);
  return {start,onBranch,pending,same,reentry};
}
