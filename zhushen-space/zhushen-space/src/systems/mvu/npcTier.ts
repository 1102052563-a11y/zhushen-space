import { useMisc } from '../../store/miscStore';
import type { NpcRecord } from '../../store/npcStore';
import { isTerminalTaskStatus } from '../questGuard';
import { sameWorld } from '../worldScope';
import { castNames } from './castScene';
import { matcher, object, type Row } from './contextRows';

export type NpcTier = 'core' | 'major' | 'ordinary' | 'service';
export const fullNpcTier = (tier: NpcTier) => tier === 'core' || tier === 'major';

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const keyRole = /主线|关键人物|关键证人|重要人物|重要角色|剧情核心|任务目标|委托人|反派|首领|头目|领袖|领主|国王|城主|会长|团长|队长|统领|将军|指挥官|通缉犯|嫌疑人|幕后黑手|宿敌|BOSS|身份不明|蒙面|神秘|伪装|武装|精英|高手|强者/i;
const fighter = /战士|军人|武者|守卫|护卫|守军|卫兵|士兵|哨兵|佣兵|骑士|武士|斥候|巡逻|保镖|镖师|杀手|刺客|强盗|盗贼|剑士|刀客|猎人|猎手|射手|游侠|拳师|武僧|格斗|冒险者|法师|术士|巫师|术师|牧师|祭司|召唤师|修士|修行者|战斗员|战斗人员|妖兽|魔兽|凶兽|怪物/;
const business = /店员|店主|店长|店小二|掌柜|伙计|老板娘?|商人|商贩|摊主|摊贩|小贩|货郎|商贾|售货员|收银员|服务员|侍应|侍者|前台|接待员|柜员|柜台|酒保|调酒师|跑堂|拍卖师|售票员/;
const civilian = /平民|百姓|居民|市民|村民|村姑|村妇|邻居|普通人|路人|学生|学童|同学|教师|老师|书生|文人|记者|农夫|农民|农妇|渔夫|樵夫|船夫|车夫|司机|匠人|工匠|铁匠|木匠|工人|学徒|裁缝|医生|医师|护士|厨师|厨子|厨娘|艺伶|乐师|歌手|职员|文员|上班族|侍女|女佣|仆人|孩童|儿童|老人|难民|旅客|游客|旅人|过客/;

// 只看角色自身的稳定标记和当前任务。名字、背景、装备数量与上轮正文均不决定身份。
// 中文快照和原档共用判断，轻量档案需要明确的日常身份，无法确认时保留完整建档。
export function npcTier(row: Row | NpcRecord, involved = false): NpcTier {
  const r = object(row);
  const tag = r.类别 ?? r.npcTag;
  const relation = text(r.关系 ?? r.relations);
  if (tag === '随从' || r.isBond || r._羁绊 || r.keepForever || r._长期保留 || r.isFriend || r._好友 ||
      r.partyMember || r._队友 || r.partyRole || r._队伍职责 || r.assistCardId || r._助战 || r.monumentId ||
      /(?:^|[;；])\s*B1[:：]\s*(?:恋人|伴侣|夫妻|丈夫|妻子|挚友|家人|队友|随从|羁绊)/.test(relation)) return 'core';
  const unit = text(r.单位类型 ?? r.unitType);
  const title = [r.身份, text(r.阶位 ?? r.realm).split('|')[1], r.职业 ?? r.profession, r.头衔 ?? r.title].map(text).join(' ');
  if (involved || r.战斗中 || r.inCombat || r.契约者编号 || r.contractorId || r.所属冒险团 || r.affiliatedTeam ||
      keyRole.test(title) || fighter.test(title) || fighter.test(unit) ||
      /战斗中|交战中|正在战斗/.test(text(r.状态 ?? r.status)) ||
      /敌对|死敌|宿敌|仇敌|追杀|对手|委托人|任务目标/.test(relation) ||
      /^(?:T(?:[2-9]|\d{2,})\b|精英|首领|霸主)/i.test(text(r.生物强度 ?? r.bioStrength))) return 'major';
  if (business.test(title)) return 'service';
  // 乐园新档在没有指定类别时默认“契约者”。仅有该默认值不能把明确的村民判为战斗人员。
  return civilian.test(title) || /平民百姓|匠人工役|商贾文人|艺伶乐者/.test(unit) ? 'ordinary' : 'major';
}

// 只从当前任务的目标和进度识别人名。分环已结束、尚未激活或仅在奖励中出现的姓名不计。
export function taskInvolvement(tasks: unknown, world = useMisc.getState().worldName): (id: string, name: unknown) => boolean {
  const parts: string[] = [];
  for (const value of Array.isArray(tasks) ? tasks : Object.values(object(tasks))) {
    const t = object(value);
    const source = text(t._世界 ?? t.worldName);
    if (t.frozenAt != null || t.frozenByRecord || (source && !sameWorld(source, world)) ||
        isTerminalTaskStatus(text(t.状态 ?? t.status))) continue;
    parts.push(...[t.名称 ?? t.name, t.描述 ?? t.desc, t.进度 ?? t.progress, t.终局 ?? t.finale].map(text));
    const rings = t.分环 ?? t.rings;
    if (!Array.isArray(rings)) continue;
    const current = t.当前环 ?? t.currentRing;
    for (const entry of rings) {
      const ring = object(entry), status = ring.状态 ?? ring.status;
      if (status === 'active' || status === '进行中' || (!status && current && current === (ring.序号 ?? ring.idx)))
        parts.push(text(ring.目标 ?? ring.goal), text(ring.提示 ?? ring.hint));
    }
  }
  const match = matcher(parts.join('\n'));
  return (id, name) => match(id, text(name).split('|')[0].trim());
}

// 回执与自动补齐共用同一批任务的判断。关掉分级时沿用原来的全员完整档案。
export function tierForCast(tiered: boolean, tasks: unknown, world: string) {
  const involved = tiered && taskInvolvement(tasks, world);
  return (n: NpcRecord): NpcTier => involved
    ? npcTier(n, castNames(n).some(name => involved(n.id, name))) : 'major';
}
