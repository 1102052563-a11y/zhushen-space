import type { MiscTask } from '../store/miscStore';
import type { RealmIdentity } from './realmIdentity';
import type { WorldSourceEntry } from './worldSource';
import { cnNum } from './calendar';

// 同环可以改道完成。否定只影响相关行动，不能让“未能夺回圣物，转而揭穿伪造神谕”失去后半条战果。
const unrealized = /未能|未曾|尚未|并未|未遂|未达|未完成|未获|未成功|尚无|没有|没能|不曾|不能|不可|禁止|拒绝|放弃|失败|作废|无果|落空|受阻|中断|仍在|正在|尚待|跳过|待定|待办|待验|待确认|未验收|进行中|取消|作罢|搁置|被驳回|被否决|被撤销|目标逃脱/;
const intentions = /准备|打算|原定|计划|尝试|拟定|拟于|意图|企图|想要|希望|即将|将要|将会|将于|接下来|需要|必须|如果|倘若|一旦|以便|据说|听说|据称|传闻|谣言|目睹|声称|建议|要求|预定|预备|预计|目标是|目标为|任务是|奖励|惩罚|二选一|或是|或者|接到|接取|领到任务|[?？]/;
const indirect = /(?:未|没|不|无须|无需|避免|阻止|防止|被|遭|若|待|拟|欲|可选择|可以|试图|请|命令|让|派遣|委托|目击|^(?:敌人|敌军|敌方|队友|同伴|他人)).{0,10}(?:击|杀|猎|守|护|救|采|交付|矿|潜入|取证|回收|夺|仪式|净化|撤离|追踪|伏击|截|证据|情报|治疗|封锁|调查|搜集|收集|封存|移交|核验|验明)/;
const futureAction = /将(?:在|去|继续|前往|击|杀|猎|守|护|救|采|交付|潜入|取证|回收|夺|净化|撤离|截杀|追踪|调查|封锁)/;
const deniedResult = /^(?:但|然而|却|仍|最终|实际|结果|行动|任务|本环|已)*(?:未能完成|未成功|未完成|未达成|失败|跳过|取消|作废|无果|落空|待定|被驳回)$/;
function outcomes(text:string) {
  return String(text || '').normalize('NFKC').split(/[。;!\n]/).flatMap(sentence => {
    const parts = sentence.split(/,|而是|转而|改为|随后|但/).map(s => s.trim()).filter(Boolean);
    return parts.filter((part,i) => {
      // 同句“夺回圣物，未成功”否决前文；“未完成下一环”不否决上一项。
      if (deniedResult.test(part) || deniedResult.test(parts[i+1] ?? '')) return false;
      if (i && /(?:接到命令|收到命令|接取任务|任务要求|计划如下)$/.test(parts[i-1])) return false;
      // 将字句和无伤亡等成功限定不是意向或否定。仅用于筛选，公示仍引用原文。
      const check = part.replace(/按(?:原)?计划|(?:没有|未有|无)伤亡|(?:并|已)?领取奖励|阻止(?=.{0,10}(?:仪式|祭祀))/g,'');
      return !!check && !unrealized.test(check) && !intentions.test(check) &&
        !indirect.test(check) && !futureAction.test(check);
    });
  });
}

type Goal = Pick<MiscTask, 'name'|'kind'|'hiddenQuest'|'rings'|'mvuChain'|'miscCreatedTurn'>;
type Report = { text:string; proof:string; summary?:boolean; titleOnly?:boolean };

// 现场专长必须在同一条完成记录内找到相邻的具体操作与实效，不能拼接不同环。
// 保留数值、否定和角色归属，先排除未执行的方案，再抽取公示的两个原文片段。
const pending = /候选|可选行动|任务目标|行动建议|推测|设想|假设|尚需|仍需|待执行|有望|可能|或许|预计|预期|前提是|可望|等待|届时|将(?:恢复|启动|接走|接应|进行|安排|送达|通过)|未(?:能|遂|做|实现|恢复|送达|接走|启用|投入|抵达|执行|隔离|解决)|仅(?:提出|讨论|拟定)|还没|并非|模拟|示例/;
const otherActor = /^(?:全由|仅由|由|目送|看着|看见|目击|旁观)?(?:队友|同伴|敌方|敌军|他人|其他人|旁人|对方|村民|护卫|工人|当地人|NPC)(?:独自|自行|单独|抢先|已|在|成功|负责|完成|进行|安排|采取|接替|分配|抢修|核算|查明|追踪|定位|强行|修复|先行|协助|代为|帮忙|交叉|轮班|照护)/;
const hypothetical = /(?:将|能|可|待|拟|欲|想|再去|考虑|不必|尚须|只须|以求|争取|才会|尚待)(?:再|先|分批|成功|顺利|实际)?(?:往返|来回|接回|送回|送达|转移|完成|判明|脱险|脱离|安全|按约|照约|依约|交叉|核对|响应)|(?:假如|假使|假定|只要|方案如下|预案如下|可行方案|一经|仅能|顶多能|理论上|最大可|每趟可|预计可)/;
const personalAction = /消耗|用掉|耗去|耗用|动用|用去|拆用|用完|清点|点名|核实|复点|切断|隔离|排除|封堵|清出|清开|打通|开辟|凿出|辟出|冲开|开出/;
const deferredAction = new RegExp('(?:并未|未曾|没有|无法|尚未|不能|不曾|预计|或将|将要|拟|无需|未|没|不|争取|以求|再去|试图|欲|尚须|打算)(?:再|实际|真正|成功)?(?:'+personalAction.source+')');
function fieldEvidence(text:string, rules:NonNullable<RealmIdentity['fieldWork']>) {
  // 同环记录常以分号附记实际消耗。仅把紧接的核销带回上句，不跨句拼接别的行动。
  const sentences = text.normalize('NFKC').replace(/;\s*(?=(?:实际|共|累计)?(?:消耗|用掉|耗去|耗用|动用|用去|拆用|用完))/g,',').split(/[。;!\n]/);
  for (const s of sentences) {
    const check = s.replace(/按(?:原)?计划|(?:没有|未有|无)伤亡|(?:并|已)?领取奖励/g,'');
    if (!check || unrealized.test(check) || intentions.test(check) || pending.test(check) || futureAction.test(check)) continue;
    for (const [method,result] of rules) {
      const a = method.exec(s);
      if (!a) continue;
      const start = s.lastIndexOf(',',a.index)+1;
      const lead = s.slice(start,a.index);
      if (otherActor.test(s.slice(start).trim()) || /(?:未|没|不曾|不要|无需|未经|若|待|拟|欲|将要|只需|可以|试图|让|命令|派遣|委托|安排他人|由他人|旁观|目击|观看|请求|要求|请).{0,10}$/.test(lead)) continue;
      const offset = a.index+a[0].length;
      const b = result.exec(s.slice(offset,offset+110));
      if (!b || /未能|没能|尚未|未曾|没有|并未|尚待|无法|不能|未$|不$|没$|可$|将$|待$|才能$|可望$|预计$/.test(s.slice(offset,offset+b.index))) continue;
      const end = offset+b.index+b[0].length;
      if (hypothetical.test(s.slice(start,end)) || /^(?:的)?(?:方案|条件|可能性|可行性|办法|意向|意图|目标|打算|预案|命令|指令)/.test(s.slice(end))) continue;
      // 接应、履约本就要另一方响应。仅在对方代做了核销、清点或排险时排除此结果。
      if (s.slice(offset,end).split(',').some(part =>
        (otherActor.test(part.trim()) && personalAction.test(part)) || deferredAction.test(part))) continue;
      if (s.slice(a.index,end).split(',').length>4) continue;
      const raw = s.slice(a.index,end)+s.slice(end).split(',')[0].slice(0,10);
      if (raw.length<=38) return raw;
      // 优先省去证据之间的旁枝。核销数量、隔离措施常在后一片段开头。
      const compact = a[0]+'…'+b[0];
      return compact.length<=38 ? compact : a[0].slice(0,18)+'…'+b[0].slice(-18);
    }
  }
}

// 有些回执把几环写进同一条摘要。显式标出的别环不能充当本环证据。
function ringSummary(text:string, idx:number) {
  const parts = text.split(/(?:^|[。;；\n])\s*第([一二两三四五六七八九十\d]+)环\s*[：:]/);
  for (let i=1; i<parts.length; i+=2) {
    if (cnNum(parts[i]) === idx) return parts[i+1].trim();
  }
  return parts[0].trim();
}

/** 提取战果候选。调用方核准本次行程、任务完成状态和结算条件，这里不结算或发奖。 */
export function collectWorldDeeds(goals: readonly Goal[], worldName:string, journal:readonly WorldSourceEntry[], visit:string) {
  // 旧档已验收的扁平目标沿用原判定。新版记录缺少实绩时，标题仍可用于行动品分类，不参与专长。
  const reports:Report[] = [
    ...goals.flatMap(t => {
      const modern = !!t.mvuChain || t.miscCreatedTurn!=null || (t.rings?.length ?? 0)>1;
      if (t.rings?.length) return t.rings.filter(r => r.status === 'done').map(r => {
        const raw = typeof r.summary === 'string' ? r.summary.trim() : '';
        const summary = ringSummary(raw,r.idx);
        return { text:summary || r.goal, proof:'第' + r.idx + '环' + (summary ? '战果' : '已完成'),
          summary:!!summary, titleOnly:!summary && (modern || !!raw) };
      });
      const name = t.name.startsWith(worldName + '·') ? t.name.slice(worldName.length + 1) : t.name;
      return [{ text:name, proof:t.hiddenQuest ? '隐藏任务' : t.kind === '主线' ? '主线' : '支线', titleOnly:modern, summary:false }];
    }),
    ...journal.filter(e => e.visit === visit && e.amount > 0 && (e.kind === '战斗' || e.kind === '探索'))
      .map(e => ({ text:e.label, proof:e.kind })),
  ];
  return reports.flatMap(({text,proof,summary,titleOnly}) => {
    const discovery = proof === '探索' && /^(?:新区域|关键道具)\s/.test(text);
    return outcomes(text).map((label,i) => ({ label, proof, discovery, titleOnly,
      report:summary && !i ? text : undefined }));
  });
}

export function matchRealmDeed(realm:Readonly<RealmIdentity>, deeds:ReturnType<typeof collectWorldDeeds>) {
  // 地名、道具名与被击杀者名字均不是额外事迹。
  if (realm.fieldWork) for (const e of deeds) {
    if (!e.report) continue;
    const label = fieldEvidence(e.report,realm.fieldWork);
    if (label) return {...e,label};
  }
  return deeds.find(e => !e.discovery && !e.titleOnly && !pending.test(e.label) &&
    (e.proof !== '战斗' || realm.name === '轮回乐园') &&
    (realm.affinity.test(e.label) || realm.outcome?.test(e.label)));
}
