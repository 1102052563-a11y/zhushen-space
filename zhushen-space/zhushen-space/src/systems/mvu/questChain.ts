import type { MiscTask, QuestRing } from '../../store/miscStore';
import { cnNum } from '../calendar';
import { sameWorld } from '../worldScope';

export function hiddenQuestType(kind: unknown) {
  return kind === '隐藏' || kind === '隐藏任务';
}

export const questNameKey = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function sideQuestNames(world: string, boundary: number, tasks: MiscTask[],
  archive: (MiscTask & {settledAt: number})[]) {
  const local = (t: MiscTask) => t.kind !== '主线' && !t.prof && !t.frozenAt && !t.frozenByRecord &&
    (!t.worldName || sameWorld(t.worldName, world));
  return new Set([...tasks.filter(local), ...archive.filter(t => local(t) &&
    (!boundary || Math.max(t.settledAt, t.addedAt) > boundary))].map(t => questNameKey(t.name)));
}

// 只补写本次提交明确交接的相邻一环。单独的「已完成」、目标预告和旧进度都不算回执。
const hypothetical = /尚未|仍未|未能|未完成|未达成|未通过|未验收|并未|没有|未获|失败|一半|部分完成|示例|举例|例如|譬如|假设|如果|若|一旦|打算|预计|计划|预告|准备|将会|[?？]/;

// 同一份正式进展卡、已登记的三环、变量交接三者必须吻合。总进度或「后续达成」不能单独开环。
export function pairedReceipt(task: MiscTask, story: string, progress: string, summary: string) {
  if (!task.mvuChain || task.locked || task.prof || task.awaitingNextRing || !summary || !progress ||
      hypothetical.test(progress + summary)) return;
  const seq = /^第([一二两三四五六七八九十\d]+)环[与和、及]第([一二两三四五六七八九十\d]+)环(?:均|都)?已(?:完成|达成)[，,](?:已)?(?:进入|转入)第([一二两三四五六七八九十\d]+)环[：:](.+)$/.exec(progress.trim());
  if (!seq) return;
  const i = cnNum(seq[1]), route = task.rings ?? [];
  if (task.currentRing !== i || cnNum(seq[2]) !== i+1 || cnNum(seq[3]) !== i+2 || i < 1 ||
      route.slice(0,i-1).some(r => r.status !== 'done') || route[i-1]?.status !== 'active' ||
      route[i]?.status !== 'planned' || route[i+1]?.status !== 'planned' ||
      route.slice(i-1,i+2).some((r,k) => r.optional || r.idx !== i+k)) return;
  const lines = story.split(/\r?\n/).map(s => s.replace(/\*\*/g, '').replace(/^[>\s]+/, '').replace(/^-\s+/, '').trim()).filter(Boolean);
  const titles = lines.filter(s => /^【(?:📌)?主线进展[｜|：:]/u.test(s));
  const title = titles[0]?.match(/^【(?:📌)?主线进展[｜|：:]\s*(.+?)\s*】$/u);
  if (titles.length !== 1 || !title || title[1] !== task.name) return;
  const at = lines.indexOf(titles[0]);
  if (hypothetical.test(lines[at-1] ?? '') || /模拟|演示|假如|虚构|回忆|范例/.test(lines[at-1] ?? '')) return;
  const done = /^第([一二两三四五六七八九十\d]+)环[（(]已(?:完成|达成)[）)][：:]\s*(.+)$/;
  const a = done.exec(lines[at+1] ?? ''), b = done.exec(lines[at+2] ?? '');
  const next = /^当前(?:转向|进入|转入)第([一二两三四五六七八九十\d]+)环[：:]\s*(.+)$/.exec(lines[at+3] ?? '');
  if (!a || !b || !next || cnNum(a[1]) !== i || cnNum(b[1]) !== i+1 || cnNum(next[1]) !== i+2 ||
      a[2] === b[2] || hypothetical.test(a[2] + b[2] + next[2])) return;
  // 正文两条独立实绩均须能对上原目标和本轮变量总结，不把目标复述、模糊「已达成」当实绩。
  const matches = (s:string, target:string) => s.match(/[\p{L}\p{N}]{3,}/gu)?.some(word => {
    for (let k = 0; k <= word.length - 3; k++) if (target.includes(word.slice(k, k+3))) return true;
    return false;
  });
  if (![a[2], b[2]].every((s,k) => s.length >= 10 && s.length <= 512 && /^(?:已|成功)/.test(s) &&
      !/未|疑似|拟定|伪造回执|尚待|待确认|待核|暂定|推测|据说/.test(s) &&
      !route[i-1+k].goal.includes(s.replace(/^(?:已|成功)/, '').replace(/。$/, '')) &&
      matches(s, route[i-1+k].goal) && matches(s,summary)) ||
      !matches(next[2],route[i+1].goal) || !matches(seq[4],route[i+1].goal)) return;
  return [a[2], b[2]] as const;
}

function receiptHits(s:string, size:number, target:string, exclude='') {
  const words = new Set<string>();
  for (let n=0; n<=s.length-size; n++) {
    const x = s.slice(n,n+size);
    if (/^[\p{L}\p{N}]+$/u.test(x) && target.includes(x) && !exclude.includes(x)) {
      words.add(x);
      n+=size-1;
    }
  }
  return words.size;
}

// 未另设终局的旧链可能把末环和终局合在同一任务卡。只接受原定末两环、
// 逐字匹配的原目标和相邻的独立实绩，且正文明确写出末环开启及同名正式验收。
function signedClosingPair(t:MiscTask,body:string,progress:string,first:string,last:string) {
  const rings=t.rings, i=t.currentRing;
  body=body.replace(/<(tucao|tips|options|branches|选项)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,'')
    .replace(/\x60{3}[\s\S]*?(?:\x60{3}|$)/g,'');
  if (t.kind!=='主线' || t.finale || !i || !rings || i+1!==rings.length ||
      /样例|演练|伪造|回执作废|撤销验收|取消验收/.test(body) ||
      /示例|预告|假如|假设|模拟|演示|回忆|未完成|未达成|尚未验收|尚未交割|尚未交付|待验收|未结案|仍需/.test(body)) return false;
  const title='主线《'+t.name+'》';
  const claim=/^第([一二两三四五六七八九十\d]+)环与第([一二两三四五六七八九十\d]+)环均已(?:达成|完成)[，,]主线《([^》]+)》全部验收完成(?:[。！,，]|$)/.exec(progress);
  if (!claim || cnNum(claim[1])!==i || cnNum(claim[2])!==i+1 || claim[3]!==t.name) return false;
  const lines=body.split(/\r?\n/).map(s=>s.replace(/^[>\s]+/,'').trim()).filter(Boolean);
  const cards=lines.flatMap((line,index)=>{
    const m=/^【(?:📜)?任务[｜|]主线《([^》]+)》第([一二两三四五六七八九十\d]+)环(已完成|已开启|及终局已完成)】$/u.exec(line);
    return m && m[1]===t.name ? [{index,no:cnNum(m[2]),state:m[3]}] : [];
  });
  if (cards.length!==3 || cards[0].no!==i || cards[0].state!=='已完成' ||
      cards[1].no!==i+1 || cards[1].state!=='已开启' || cards[2].no!==i+1 || cards[2].state!=='及终局已完成') return false;
  const target=(s:string)=>s.trim().replace(/[。.]$/,'');
  for (const [j,card] of cards.entries()) {
    const goal=rings[card.no-1].goal;
    const printed=/^任务目标[：:](.+)$/.exec(lines[card.index+1]??'')?.[1];
    if (!printed || target(printed)!==target(goal)) return false;
    if (j===1) continue;
    const detail=/^任务简介[：:](.+)$/.exec(lines[card.index+2]??'')?.[1];
    const summary=j===0?first:last;
    if (!detail || hypothetical.test(detail) || /未核实|未结案|取消|跳过|待核实|尚需|仍需/.test(detail) ||
        receiptHits(detail,2,goal)<2 || receiptHits(summary,3,detail,goal)<2) return false;
    if (j===2 && !target(detail).endsWith(title+'已全部达标并正式验收')) return false;
  }
  return true;
}

// 同场连续验收还可能是按发生顺序散落在正文中的同名公证。
// 必须有原编号的逐环公告、独立实绩和显式后续达成，不能从分环下标或总进度推导。
export function namedReceipts(t:MiscTask, story:string, progress:string, first:string,
  following:{序号?:unknown; 总结?:unknown}[], terminal:boolean, recap?:unknown) {
  const rings = t.rings ?? [], i = t.currentRing;
  if (!t.mvuChain || t.prof || t.locked || t.awaitingNextRing || !i || !following.length ||
      rings.length>12 || !progress || hypothetical.test(progress) ||
      rings.some((r,k) => r.idx!==k+1 || r.optional || r.status!==(k<i-1?'done':k===i-1?'active':'planned')) ||
      following.some((r,k)=>r.序号!==i+1+k || typeof r.总结!=='string')) return;
  const end=i+following.length;
  const finalGoal=rings.at(-1)?.goal || '';
  const body=story.replace(/<(details|planning|thinking|analysis|think)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .split(/候选行动|可选行动|行动选项|<(?:choices|UpdateVariable|upstore|state)\b/i)[0]
    .replace(/\*\*/g,'');
  const signed=terminal && !recap && following.length===1 &&
    signedClosingPair(t,body,progress,first,String(following[0].总结));
  const target = t.finale?.trim() || (signed || (typeof recap==='string' && receiptHits(recap,2,finalGoal)>=2) ? finalGoal : '');
  if (terminal) {
    if (end!==rings.length || !target || /仍需|尚需|尚缺|待验收|待续/.test(progress)) return;
  } else {
    const seq=/^(第[第一二两三四五六七八九十\d环与和、及至到]+环)(?:均|都|全部)?已(?:完成|达成)[，,](?:已)?(?:进入|转入)第([一二两三四五六七八九十\d]+)环[：:](.+)$/.exec(progress);
    if (!seq || !rings[end] || cnNum(seq[2])!==end+1 || receiptHits(seq[3],2,rings[end].goal)<2) return;
    const range=/[至到]/.test(seq[1]);
    const ordered=seq[1].split(/[与和、及至到]/).map(x=>/^第[一二两三四五六七八九十\d]+环$/.test(x)?cnNum(x.slice(1,-1)):-1);
    if (range ? ordered.length!==2 || ordered[0]!==i || ordered[1]!==end
        : ordered.length!==following.length+1 || ordered.some((n,k)=>n!==i+k)) return;
  }
  if (/(?:主线|终局|末环|第.{1,3}环).{0,16}(?:未完成|未达成|待验收|尚未|未通过|尚缺|仍需|未结案)/.test(body)) return;
  const facts = body.split(/[。！？!?\n]/).filter(s=>!hypothetical.test(s) &&
    !/模拟|举例|计划|候选|演示|预览|回忆|推测|假如|据说|尚待|待定|尚缺|未结案/.test(s)).join('\n');
  const announcements = [...facts.matchAll(/主线(?:任务)?[《「【：:]([^》」】（(\n]+)[》」】（(]\s*第([一二两三四五六七八九十\d]+)环([（(]终局[）)]|及终局)?已(?:完成|达成)/g)]
    .filter(m=>m[1].trim()===t.name && (m[3]!=='及终局' || (signed && cnNum(m[2])===end)));
  const notices = announcements.map(m=>cnNum(m[2])).filter((n,k,all)=>!k || n!==all[k-1]);
  if (notices.length!==following.length+1 || notices.some((n,k)=>n!==i+k)) return;
  const namedEnd = signed || facts.includes('主线《'+t.name+'》') && /终局达成|全部目标已(?:达成|完成)|已全部完成并验收|主线任务正式完结|整条主线已达成|主线已完结/.test(facts);
  if (terminal && ((!namedEnd && !/主线验收|主线结案|主线(?:任务)?已(?:全部)?完成|核心(?:任务|目标)已达成|主线全环达成|主线完结|全(?:部|环)验收通过/.test(facts)) ||
      receiptHits(target,2,facts)<3 ||
      (receiptHits(target,2,rings[end-1].goal)<2 && receiptHits(target,2,String(following.at(-1)?.总结))<3))) return;
  const sections=first.split(/[；;]/);
  const records=[first,...following.map(r=>String(r.总结))];
  // 有些首环总结兼述整段过程。只有各段都能逐一映射到已知回执时才拆开，
  // 不按分号数量截断同一环里的代价或后果。
  const heading=/^第[一二两三四五六七八九十\d]+环[：:]/;
  if (sections.length===records.length && sections.slice(1).every((s,j)=>receiptHits(s,2,records[j+1])>=2)) {
    records[0]=sections[0];
  } else if (heading.test(first)) records[0]=first.split(/[。；;]\s*(?=第[一二两三四五六七八九十\d]+环[：:])/)[0];
  records[0]=records[0].replace(heading,'');
  if (records.every((s,k)=>{
    if (s.length<10 || s.length>512 || hypothetical.test(s) || /尚需|尚缺|待核实|尚待|未结案|未交割|仍需/.test(s)) return false;
    const goal=rings[i-1+k].goal;
    const unique=receiptHits(s,3,facts,records.filter((_,j)=>j!==k).join('\n'));
    if (unique<2) return false;
    if (receiptHits(s,2,goal)>=2) return true;
    // 公告写完整目标，变量总结只报清点数时，仅认紧跟本环公告的署名成果。
    // 同行须同时指回目标和该环独有实绩，不能拿其他环或后文的数字补证。
    if (receiptHits(s,2,goal) && announcements.some(m=>{
      if (cnNum(m[2])!==i+k) return false;
      const detail=/^(?:\s*>?\s*(?:具体成果|实际成果|本环成果))?[：:]([^\n]{1,512})(?:\n|$)/.exec(facts.slice(m.index+m[0].length))?.[1];
      return !!detail && !/第.{1,3}环|未达成|未完成|失败|尚未|仍需|取消|跳过/.test(detail) &&
        body.split(m[0]).slice(1).some(x=>/^([。\s]*>?\s*(?:具体成果|实际成果|本环成果))?[：:]/.test(x) &&
          x.replace(/^([。\s]*>?\s*(?:具体成果|实际成果|本环成果))?[：:]/,'').startsWith(detail)) &&
        receiptHits(detail,2,goal)>=3 && receiptHits(s,3,detail,records.filter((_,j)=>j!==k).join('\n'))>=3;
    })) return true;
    // 诊断的原目标往往只说“查明故障”，具体验收写的是部件及损坏原因。
    return !k && terminal && unique>=3 && /查明|查出|找出|定位/.test(goal) &&
      /已(?:查明|查出|找出|定位)/.test(s) && /卡死|损坏|裂|断裂|堵塞|磨损|变形|折断|弯曲|松脱|积沙|渗漏|短路/.test(s);
  })) return records;
}

export function matchesReceiptEcho(echo: string, record: string, story: string) {
  if (echo.length>512 || hypothetical.test(echo) || /待验收|取消|跳过/.test(echo)) return false;
  const facts=story.replace(/<(details|planning|thinking|analysis|think)\b[^>]*>[\s\S]*?<\/\1>/gi,'')
    .split(/候选行动|可选行动|行动选项|<(?:choices|UpdateVariable|upstore|state)\b/i)[0];
  return echo===record || receiptHits(echo,2,record)>=2 || receiptHits(echo,3,facts)>=2;
}

/** 部分模型将末两环分别写在原下标，并用末环小结回显总摘要。须另有同名的逐环公证。 */
export function indexedFinalPair(t:MiscTask,story:string,progress:string,first:string,last:string,summary:string) {
  const i=t.currentRing, rings=t.rings;
  const claim=/^第([一二两三四五六七八九十\d]+)环与第([一二两三四五六七八九十\d]+)环均已(?:完成|达成)[：:]/.exec(progress);
  if (!i || !rings || i+1!==rings.length || !claim || cnNum(claim[1])!==i || cnNum(claim[2])!==i+1 ||
      !/主线终局达成|主线全部完成|主线完结/.test(progress) || !matchesReceiptEcho(summary,last,story) ||
      hypothetical.test(summary) || receiptHits(summary,3,last)<2 || receiptHits(progress,3,first)<2 ||
      receiptHits(progress,3,last)<2 || !story.includes('主线《'+t.name+'》终局达成')) return;
  return namedReceipts(t,story,progress,first,[{序号:i+1,总结:last}],true,rings[i].goal);
}

// 正文偶尔把最后两步合写在倒数第二环的公告里。只有同名的正式全线验收、
// 公告前的实际结果和两个独立回执齐全时，才按原路线的两环分别记实。
export function combinedFinalReceipt(t:MiscTask, story:string, progress:string, first:string, last:string, indexed='', repeated='') {
  const route = t.rings ?? [], i = t.currentRing;
  if (!t.mvuChain || t.kind !== '主线' || t.prof || t.locked || t.awaitingNextRing || !t.finale ||
      !i || i+1 !== route.length || route.length>12 ||
      route.some((r,k)=>r.idx!==k+1 || r.optional || r.status!==(r.idx<i?'done':r.idx===i?'active':'planned')) ||
      hypothetical.test(progress+first+last) || /尚需|尚缺|待核实|尚待|未结案|未交割|仍需|待续|进入.{0,5}环/.test(progress+first+last)) return false;
  const lines = story.split(/候选行动|可选行动|行动选项|<(?:choices|UpdateVariable|upstore|state)\b/i)[0]
    .split(/\r?\n/).map(s=>s.replace(/\*\*/g,'').replace(/^[>\s]+/,'').replace(/^-\s+/,'').trim()).filter(Boolean);
  if (/示例|预告|假如|假设|模拟|演示|回忆|未完成|未达成|尚未验收|尚未交割|尚未交付|待验收|未结案|仍需/.test(lines.join('\n'))) return false;
  // 有的回执按原约列验收项目，不按分环列编号。仅核对唯一主线、明确的连续末两环、
  // 逐项已完成的公告和下标对应的两笔实绩。暂留世界和回归由玩家另行决定。
  if (indexed && /^原约全部主线目标已核清达成[：:]/.test(progress)) {
    const claim = /^第([一二两三四五六七八九十\d]+)环与第([一二两三四五六七八九十\d]+)环均已达成[：:]/.exec(first);
    const start = lines.indexOf('【原约任务核清结算】');
    const end = lines.findIndex(s=>/^\d+[.、]\s*当前状态[：:]原约全部主线目标已核清达成[。！!]/.test(s));
    if (!claim || cnNum(claim[1])!==i || cnNum(claim[2])!==i+1 || start<1 || end<start+3 ||
        lines.lastIndexOf('【原约任务核清结算】')!==start || lines.some(s=>/^主线任务[：:]/.test(s)) ||
        hypothetical.test(indexed) || /尚需|尚缺|待核实|尚待|未结案|未交割|仍需/.test(indexed)) return false;
    const checks = lines.slice(start+1,end);
    if (checks.some((s,k)=>!s.startsWith((k+1)+'.') || !/^[0-9]+\.\s*[^：:]+[：:].+——已完成。?$/.test(s))) return false;
    const facts = lines.slice(0,start).filter(s=>!hypothetical.test(s)).join('\n');
    const notice = checks.join('\n');
    if (receiptHits(route[i].goal,4,t.finale)<2 || receiptHits(first,4,notice)<2 ||
        receiptHits(first,4,facts)<2 || receiptHits(progress,4,notice)<2) return false;
    if (repeated && (repeated.length>512 || hypothetical.test(repeated) ||
        /尚需|尚缺|待核实|尚待|未结案|未交割|仍需/.test(repeated) ||
        receiptHits(repeated,4,last)<3 || receiptHits(repeated,4,facts)<2 ||
        receiptHits(repeated,3,notice)<2 || receiptHits(repeated,2,route[i].goal)<2)) return false;
    return [indexed,last].every((s,k)=>s.length>=12 && s.length<=512 && receiptHits(s,2,route[i-1+k].goal)>=3 &&
      receiptHits(s,3,notice)>=2 && receiptHits(s,3,first)>=2 && receiptHits(s,4,facts,k?indexed:last)>=2)
      ? 'indexed' : false;
  }
  const at = lines.findIndex(s=>/^主线任务[：:]/.test(s));
  const title = lines[at]?.match(/^主线任务[：:]\s*(.+?)[（(]已全部完成\s*·\s*已验收[）)]$/);
  if (repeated || !title || title[1]!==t.name || !/^【[^】]*任务更新】$/.test(lines[at-1] ?? '') ||
      !/^主线核实状态[：:].*全部达标[，,]整条主线完结入档/.test(lines[at+i+1] ?? '') ||
      !/全部达标[，,](?:整条)?主线完结入档/.test(progress)) return false;
  for (let j=1;j<=i;j++) {
    const item = lines[at+j]?.match(/^第([一二两三四五六七八九十\d]+)环[（(]已完成\s*·\s*已验收[）)][：:].+/);
    if (!item || cnNum(item[1])!==j) return false;
  }
  const notice = lines[at+i], facts = lines.slice(0,at-1).filter(s=>!hypothetical.test(s)).join('\n');
  if (receiptHits(route[i].goal,4,t.finale)<2 || receiptHits(notice,3,route[i].goal)<1) return false;
  return [first,last].every((s,k) => s.length>=12 && s.length<=512 && receiptHits(s,2,route[i-1+k].goal)>=2 &&
    receiptHits(s,3,notice)>=2 && receiptHits(s,4,facts,k?first:last)>=2);
}

// 已公布的末几环在同一回合连续结案。必须逐环提交独立实绩，不能用候选行动、
// 单句“全部完成”或末环的部分成果替代原契约。这里只核对已有路线，不增环、不改目标。
export function terminalReceipts(task: MiscTask, story: string, progress: string, summary: string,
  further: {序号?:unknown; 总结?:unknown}[]) {
  const i = task.currentRing, rings = task.rings ?? [];
  if (!task.mvuChain || task.locked || task.prof || task.awaitingNextRing || !i || i < 1 || rings.length > 12 ||
      !further.length || further.length !== rings.length-i || !task.finale ||
      questNameKey(task.finale) !== questNameKey(rings.at(-1)!.goal) ||
      rings.some((r,k) => r.idx !== k+1 || r.optional || r.status !== (r.idx<i?'done':r.idx===i?'active':'planned')) ||
      further.some((r,k) => r.序号 !== i+k+1 || typeof r.总结 !== 'string')) return false;
  const claim = /^第([第环一二两三四五六七八九十\d、与和及]+)环(?:均|都|全部)已(?:完成|达成)[：:]/.exec(progress);
  const ids = claim?.[1].split(/[、与和及]/).map(n => cnNum(n.replace(/^第|环$/g,'')));
  if (!ids || ids.length !== further.length+1 || ids.some((n,k) => n !== i+k) ||
      hypothetical.test(progress) || /进入.{0,5}环|待续|尚需|尚缺|仍需/.test(progress)) return false;
  const body = story.split(/候选行动|可选行动|行动选项|<(?:choices|UpdateVariable|upstore|state)\b/i)[0];
  if (/(?:主线|终局|末环|第.{1,3}环).{0,16}(?:未完成|未达成|待验收|尚未|已开启|未通过|尚缺|仍需|未结案)/.test(body)) return false;
  const facts = body.split(/[。！？!?\n]/).filter(s => !hypothetical.test(s) &&
    !/模拟|举例|尚缺|尚待|待确认|待核实|推测|据说|假如|未结案|未交付|未交割/.test(s)).join('\n');
  const results = [summary,...further.map(r => String(r.总结))];
  const close = /结案告示|结案文书|结案回执|正式结案|验收通过|已交差|终局达成|主线已完成|完成交割|交割完毕|全数签收/g;
  const last = results.at(-1)!;
  if (!last.match(close)?.some(mark => facts.includes(mark))) return false;
  // 每项成果都必须与原目标有对应，并在正文中找到该环独有的细节。共享物证不能重复充当不同环的唯一凭据。
  return results.every((s,k) => {
    const goal = rings[i-1+k].goal;
    if (s.length < 12 || s.length > 512 || hypothetical.test(s) || /尚需|尚缺|待核实|尚待|未结案|未交割|仍需/.test(s)) return false;
    const others = results.filter((_,j) => j !== k).join('\n');
    return receiptHits(s,2,goal) >= 2 && receiptHits(s,4,facts,others) >= 2;
  });
}
const transition = /(?:^|[，,。；;：:])第([零一二两三四五六七八九十\d]+)环(?:已经|已)?(?:(?:点收|验收|审核)通过|完成|达成|通过)[，,。；;]?(?:已)?(?:进入|进|转入|开启|激活|解锁)第([零一二两三四五六七八九十\d]+)环(?=$|[，,。；;：:])/;

// 有的回包只写了当环 done 和总结，必须另有同一环的明确完成进度，不能仅凭一个状态改动验收。
export function confirmsRingSummary(idx: number, progress: string, summary: string) {
  if (summary.trim().length < 4 || hypothetical.test(progress + summary)) return false;
  return [...progress.normalize('NFKC').replace(/\s+/g, '').matchAll(
    /(?:^|[，,。；;：:])第([零一二两三四五六七八九十\d]+)环[^，,。；;：:未]{0,10}?(?:完成|达成|验收通过)(?=$|[，,。；;：:—])/g,
  )].some(match => cnNum(match[1]) === idx);
}

export function confirmsHandoff(current: number, progress: string, summary: string): boolean {
  if (!progress || hypothetical.test(progress + summary)) return false;
  const match = transition.exec(progress.normalize('NFKC').replace(/\s+/g, ''));
  if (!match || cnNum(match[1]) !== current || cnNum(match[2]) !== current + 1) return false;
  return /(?:验收|点收|审核|核验)(?:已)?通过|(?:已|成功)(?:交付|上交|移交|签收|点收|验收|核销|确认交接)/.test(progress + summary) ||
    /^(?:已经|已)(?:完成|达成|通过)[，,。；;：:、].+/.test(summary);
}

// 仅有一个已公开环并不代表有续篇。旧档没有明确待续信号时仍沿用原结算口径。
export function pendingHandoff(progress: string, idx: number): boolean {
  if (hypothetical.test(progress.replace(/(?:下一环|下环)尚未(?:发布|开启|解锁|公布|揭晓)/g, ''))) return false;
  const normalized = progress.normalize('NFKC').replace(/\s+/g, '');
  const match = transition.exec(normalized);
  return !!(match && cnNum(match[1]) === idx && cnNum(match[2]) === idx + 1) ||
    /(?:待|等待|等候)(?:发布|揭晓|开启|解锁|接取|公布)?(?:下一环|下环|后续任务)|(?:下一环|下环)(?:待|尚待|即将|尚未)(?:发布|开启|解锁|公布|揭晓)|主线未完待续/.test(normalized);
}

export function oldFirstRing(task: MiscTask): QuestRing {
  return { idx: 1, status: 'active', goal: task.desc || task.name, reward: task.reward, penalty: task.penalty,
    startTime: task.startTime, endTime: task.endTime };
}

export function mandatoryCleared(rings: QuestRing[]) {
  return rings.some(r => !r.optional) && rings.every(r => r.optional || r.status === 'done' || r.status === 'skipped');
}

// 刚建档就验收首环的回执也可能把末尾的贪婪环一并开启。让玩家先选择，保留已验收的主线。
export function markMainChain(task: MiscTask) {
  if (task.kind !== '主线' || task.prof || !task.rings || task.rings.length < 2) return;
  task.mvuChain = true;
  if (mandatoryCleared(task.rings) && task.rings.some(r => r.optional && r.status === 'active')) {
    task.rings = task.rings.map(r => r.optional && r.status === 'active' ? { ...r, status: 'planned' } : r);
    task.currentRing = undefined;
  }
}
