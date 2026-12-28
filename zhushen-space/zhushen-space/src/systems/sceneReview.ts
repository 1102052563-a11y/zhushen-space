import { useNpc, type NpcRecord } from '../store/npcStore';
import { useTeam } from '../store/adventureTeamStore';
import { useMisc } from '../store/miscStore';
import { extractDndChoices } from './dndChoices';
import { canCorrectScene, correctScene } from './partyRoster';

const remote = /回忆|曾经|如果|假如|听说|提(?:起|到)|记得|传闻|来信|通信|远程|电话|频道|耳机|对讲|录音|留(?:言|信)|传音|话筒|屏幕/;
const apart = /没(?:有)?跟|未跟|留守|留在原地|离开了|独自回|留在门|没有同行|独自离|退回了/;

function visibleScene(text:string) {
  return extractDndChoices(text).text
    .replace(/<(think(?:ing)?|analysis|UpdateVariable|state|upstore|世界结算|选项|候选行动|statusbar|script|style)(?=\s|>)[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '')
    .replace(/<[^>]+>|^\s*>[^\n]+|[\x60*]/gm, '')
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/g, ' ')
    .split(/[。！？\r\n；]/).map(s => s.trim()).filter(Boolean).reverse();
}

/** 只补本轮漏写的位置信息。同名、转述、假设、随后又有变动或暂不可用均交给原战前名单。 */
export function reconcileScene(text: string, world: string, turn: number, hero: string,
  prior: Record<string,NpcRecord>, action='') {
  const state=useMisc.getState();
  if (state.turnCount!==turn || (state.worldName||'')!==world || !text.trim()) return [];
  const people=Object.values(useNpc.getState().npcs);
  const real=(n:NpcRecord)=>n.name?.split('|')[0]?.trim() ?? '';
  const names=new Map<string,number>();
  for (const n of people) names.set(real(n),(names.get(real(n))??0)+1);
  const sentences=visibleScene(text);
  const notes:string[]=[];
  for (const n of people) {
    const name=real(n), old=prior[n.id];
    if (name.length<2 || name===hero || names.get(name)!==1 || !old ||
        old.name!==n.name || !!old.onScene!==!!n.onScene || n.hp!=null && n.hp<=0 ||
        !canCorrectScene(n,world,useTeam.getState().dispatchActive?.memberIds)) continue;
    const companion=n.partyMember || (action.length>0 && (action.includes(name) ||
      (name.length>=3 && action.includes(name.slice(-2)) && people.filter(p=>real(p).endsWith(name.slice(-2))).length===1)) &&
      /同行|一起|一同|配合|并肩|结伴|随行|跟着|互保/.test(action));
    let here:boolean|undefined;
    for (const line of sentences) {
      if (!line.includes(name) || remote.test(line) ||
          /原先|上次|曾说|上一回|据说|想起|想象|打算|准备|计划|或许|可能|要是|等到|明天|稍后|将要|可以|希望|要求|嘱咐|提醒|命令|劝|喊话|[？?]/.test(line)) continue;
      const pos=line.lastIndexOf(name);
      if (pos>0 && !/(?:[，,：:]|随后|此时|这时|与此同时|紧接着|很快|终于)$/.test(line.slice(0,pos))) continue;
      const tail=line.slice(pos+name.length);
      if (/^(?:也|却|仍|并|还|并没|独自|依然|随后|只|最终|已经|便|转身)*(?:没有?跟(?:出来|上来|过来|着走|上队伍)|未跟(?:上来|出来|着走|过来)|没有同行|没有随行|留守(?:在|于)|留在(?:了)?(?:原地|后方|门内|站内|营地|哨站|门口)|独自离开|离开了(?:队伍|房间|现场)|返回了?原地)/.test(tail)) here=false;
      else if (/^(?:也|已经|随后|很快|终于|紧接着|再次|又|一同)*(?:赶到(?:了)?(?:你|我)(?:身边|身旁|面前)|跟(?:上|了上|了过)来|追了上来|走到(?:了)?(?:你|我)(?:的)?(?:身边|身侧|面前)|和(?:你|我)会合|与(?:你|我)汇合|来到(?:了)?(?:你|我)身边|站在(?:你|我)身旁)/.test(tail) ||
               (companion && /^(?:也|随后|紧跟着)?(?:落到(?:了)?底|跳了下来|爬了上来|下到.{1,8}底)[，,](?:两人|二人|你们|我们).{0,15}(?:挤在|一起|并肩|一同|汇合|会合|站在)/.test(tail))) here=true;
      else if (/离开|跟上|不见|回来|返回|到达|走远|追上|道别|告别|受命|殿后|留在|退回|被带走|独自|消失/.test(tail)) break;
      if (here!==undefined) break;
    }
    if (here!==undefined && correctScene(n.id,n.name,here,world,turn))
      notes.push(name+' · 按本轮明确的去向补记'+(here?'在场':'离场')+'，队伍归属不变。');
  }
  return notes;
}

/** 战前核对只读取文本，不改变名单。 */
export function sceneReview(npcs: NpcRecord[], text: string, world: string, turn: number, away?: readonly string[]) {
  const prose=visibleScene(text);
  return npcs.flatMap(n => {
    if (!canCorrectScene(n, world, away)) return [];
    const name = n.name.split('|')[0].trim();
    const line = name.length >= 2 && prose.find(s => s.includes(name) && !remote.test(s));
    const recent = n.lastSeenTurn != null && turn >= n.lastSeenTurn && turn - n.lastSeenTurn <= 3;
    if (!n.onScene && !n.partyMember && !line && !recent) return [];
    const at = line ? line.indexOf(name) : 0;
    const excerpt = line ? line.slice(Math.max(0, at - 11), at + name.length + 46).trim() : '';
    const check = !!line && !!n.onScene === apart.test(line.slice(at + name.length, at + name.length + 10));
    return [{ n, excerpt, check }];
  }).sort((a, b) => Number(b.check) - Number(a.check) || Number(!!b.excerpt) - Number(!!a.excerpt) ||
    Number(!!b.n.onScene) - Number(!!a.n.onScene));
}
