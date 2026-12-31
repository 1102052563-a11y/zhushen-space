import { looksDead } from '../store/npcStore';
import type { captureTurnValues } from './turnChanges';
import { sameWorld } from './worldScope';
import type { SourceChange } from './worldSource';
import { observedImpact, unconfirmedImpact } from './worldImpactEvidence';

type Snapshot = ReturnType<typeof captureTurnValues>;
const inactive = /计划|准备|预计|如果|假如|假设|传闻|传言|听说|据说|上次|曾经|此前|尚未|未能|未曾|未被|没有|并非|无法|失败|取消|放弃|预告|可能|打算|据称|想要|[？?]/;
const compact = (value: string) => value.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
const discovery = /发现(?:了)?(?:隐藏|古代|失落|地下|远古|秘密|秘境|遗迹)|重大发现|揭开|查明|揭露|破解|证实|还原真相/;
const changed = /改变(?:了)?(?:世界|战局|格局)|推翻(?:了)?(?:王朝|帝国|统治|政权)|终结(?:了)?战争|阻止(?:了)?(?:灭世|世界毁灭)|改写(?:了)?(?:历史|世界线)/;
const destiny = /(?:改写|改变|扭转)(?:了)?(?:世界(?:的)?命运|世界线)|(?:阻止|终止|挫败)(?:了)?(?:灭世|世界毁灭|世界崩灭)|(?:拯救|挽救)(?:了)?(?:整个)?世界/;
const opening = /解锁(?:了)?(?:新区域|新地图|新区|区域)|首次(?:进入|抵达|开启)|新区域(?:开启|解锁)|关键剧情(?:推进|道具)|关键道具/;
const split = (s: string) => (s.match(/[^。\n！!？?；;]+[。！!？?；;]?/g) ?? []).map(l => l.trim()).filter(l => l && !unconfirmedImpact(l, inactive));

/** 任务正文、世界之源公示和模型计算式都不能直接制造事件。先找当轮入档的事实，再核对正文。 */
export function worldSourceEvents(before: Snapshot, after: Snapshot, story: string, combatOnly = false, modern = false) {
  const changes: SourceChange[] = [];
  if (!story || combatOnly && before.npcs === after.npcs) return changes;
  const prose = story.replace(/<(UpdateVariable|state|upstore|edit|think|analysis|dnd-check|choices|世界之源)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/^[^\n]{0,24}世界之源[^\n]*$/gm, '');
  const lines = split(prose);
  const actor = (line: string) => /(?:^|[。！\s，,：:])(?:你|我|主角|我方|本人|我队)/.test(line) ||
    !!after.profile.name && line.includes(after.profile.name);
  // 同名敌人用档案 id 去重，重试和重复叙述不重新发放。只依据玩家实际击杀，排除路人、友方、传闻及单纯退场。
  if (before.npcs !== after.npcs) for (const [id, n] of Object.entries(after.npcs)) {
    const old = before.npcs[id];
    if (n === old || n.frozenAt != null || n.partyMember || n.isFriend || n.isBond || n.name.length < 2 ||
        n.worldName && !sameWorld(n.worldName, after.worldName) ||
        !(n.isDead || looksDead(n.status)) || old?.isDead || looksDead(old?.status)) continue;
    const evidence = lines.find(line => {
      const who = line.indexOf(n.name);
      if (who < 0) return false;
      const prefix = line.slice(Math.max(0, who - 40), who).split(/[，,：:]/).at(-1)!;
      return actor(prefix) && /(?:击杀|斩杀|斩首|杀死|消灭|击毙|处决)(?:了)?[^。！？，,]{0,12}$/.test(prefix) &&
        !/(?:不|未|没|拒绝|禁止|阻止|企图|尝试|可以|需要|将要|即将|将会|请求|命令|让|目睹|看见|看到|发现|同伴|队友|声称|被).{0,12}(?:击杀|斩杀|斩首|杀死|消灭|击毙|处决)/.test(prefix);
    });
    if (!evidence) continue;
    const rankText = [n.name, n.realm, n.title, n.profession, evidence.slice(Math.max(0, evidence.indexOf(n.name) - 5), evidence.indexOf(n.name))].join(' ');
    const critical = modern && [n.profession, n.title].some(value => /(?:王储|国王|皇帝|阵营领袖|核心人物|世界之子|剧情核心|主线核心)$/.test(value?.trim() ?? ''));
    const rank = critical || /头目|首领|领主|首脑|BOSS|关键剧情敌/i.test(rankText) ? '头目' : /精英/.test(rankText) ? '精英' : '普通';
    const size = old?.enemyCount ?? n.enemyCount;
    const count = size && Number.isSafeInteger(size) && size > 0 ? Math.min(999, size) : 1;
    const amount = modern
      ? rank === '普通' ? Math.min(1, 0.2 * count) : rank === '精英' ? Math.min(6, 1.5 * count) :
        critical || /世界级|最终首领|世界首领|最终BOSS|世界BOSS|关键剧情敌/i.test(rankText) ? 10 : 4
      : rank === '普通' ? Math.min(2, 0.3 * count) : rank === '精英' ? 2 * count : 8 * count;
    changes.push({ key: 'kill:' + id, kind: '战斗', rank, count, label: '击杀' + n.name.slice(0, 48) + (count > 1 ? ' ×' + count : ''), amount });
  }
  if (combatOnly) return changes;
  const claimed = new Set<string>();
  function log(subject: string, line: string, amount: number, major = false, proof?: string) {
    const name = proof || compact(subject);
    if (name.length < 2 || claimed.has(line)) return;
    claimed.add(line);
    changes.push({ key: 'discovery:' + name.slice(0, 90), kind: '探索', label: subject.slice(0, 64), amount,
      ...(major && { distinction: '改变世界命运' as const }) });
  }
  const location = after.profile.location;
  if (location && location !== before.profile.location) {
    const name = location.split(/[·/／]/).at(-1)!.trim();
    const line = lines.find(l => opening.test(l) && l.includes(name) && (actor(l) || /新区域(?:开启|解锁)/.test(l)));
    if (line) log('新区域 ' + name, line, 3);
  }
  if (after.items !== before.items) for (const item of after.items) {
    if (item.archived || !(item.quantity > 0) || before.items.some(i => i.id === item.id || i.name === item.name)) continue;
    const line = lines.find(l => actor(l) && l.includes(item.name) && /关键(?:剧情)?道具/.test(l) && /获得|取得|拿到|取回/.test(l));
    if (line) log('关键道具 ' + item.name, line, 3);
  }
  // 只取当轮新增的真相、亲历事件及主角经历。背景推演和时局变化不代表玩家改变了世界。
  const facts = [
    ...after.world.truths.filter(t => !before.world.truths.includes(t)),
    ...after.world.worldEvents.filter(e => e.visibility === 'direct' && (!e.worldName || sameWorld(e.worldName, after.worldName)) &&
      !before.world.worldEvents.some(p => p.id === e.id && p.desc === e.desc)).map(e => e.desc),
    ...after.profile.deedLog.filter(d => !before.profile.deedLog.some(p => p.description === d.description)).map(d => d.description),
  ];
  for (const fact of facts) {
    if (!fact || unconfirmedImpact(fact, inactive)) continue;
    const marker = compact(fact).replace(/^(?:你|我|主角)?(?:终于|成功|已)?(?:揭露|查明|证实|揭开|发现|破解|还原真相)(?:了)?/, '').slice(0, 12);
    if (marker.length < 4) continue;
    const line = lines.find(l => compact(l).includes(marker) && (actor(l) || /真相揭晓|调查结果|重大发现/.test(l)));
    if (!line) continue;
    // 地点和物品由各自的变更结算，不在随后写入的经历、真相或事件里再计一次。
    const major = modern && destiny.test(line) && destiny.test(fact);
    const overthrow = modern && /(?:推翻|颠覆|瓦解)(?:了)?[\p{L}]{1,8}(?:帝国|王朝|政权|核心阵营)/u.test(line);
    if ((major || changed.test(line) || overthrow) && observedImpact(line)) continue;
    const amount = major ? 25 : changed.test(line) || overthrow ? (modern ? 10 : 15) : discovery.test(line) ? 5 :
      /关键剧情推进/.test(line) ? (modern ? 6 : 3) : 0;
    if (amount) log(fact, line, amount, major, modern ? marker : undefined);
  }
  return changes;
}
