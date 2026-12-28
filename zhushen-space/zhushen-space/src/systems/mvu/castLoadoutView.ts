import { restingPet } from './castPet';
import { entries, matcher, object, selectKeys, type Row } from './contextRows';

const battle = /BATTLE_RECORD|战斗(?!力|经验|经历|故事|往事|技巧|记录|报告|规则|风格|能力|技能|属性|数值|日志|系统|数据)|开战|临战|备战|应战|迎战|交战|接战|激战|开打|切磋|比武|比试|决斗|交手|对战|对练|单挑|打起来|打斗|大打出手|交锋|激斗|正面冲突|兵刃相接|搏斗|厮杀|缠斗/;
const imminent = /剑拔弩张|一触即发|迎敌|接敌|敌袭|遇袭|伏击|突袭|偷袭|袭击|围攻|来袭|攻来|袭来|杀来|杀向|(?:敌人|对手|怪物|魔兽|敌军|敌方).{0,8}(?:逼近|冲来|出现|包围|杀到|冲向|来势汹汹|扑向|扑来)|遭遇(?:敌人|敌军|怪物|魔兽)|准备动手|摆开架势|拉开架势|进入战场/;
const strike = /进攻|反击|还击|出招|开枪|冲锋|格挡|闪避|扑击|刺杀|暗杀|击杀|斩杀|攻击(?!力|技|面板|数值|范围|加成|速度|属性|倍率|效果|距离|类型|方式)|(?:拔|举|挥|抽)(?:出|起)?(?:长|短)?[刀剑枪]|(?:砍|刺|斩|劈|打|射)向/;
const past = /回忆|想起|梦见|谈起|谈论|提起|提到|听说|聊起|聊聊|闲聊|讨论|复盘|回顾|上次|曾经|昨天|假如|如果|假设|改天|日后|(?:没有|没|并未|禁止|拒绝|不打算|不想|不会|避免|取消|放弃|不要).{0,8}(?:战斗|攻击|切磋|开战|交手|冲突|出手|袭击|动手|拔刀|拔剑)/;
const ended = /(?:战斗|切磋|交战|决斗|比武)(?:已经|已|刚刚|终于)?(?:结束|停止|告一段落|落幕|之后|后)|(?:结束|停止|退出|脱离)了?(?:战斗|切磋)|战后|休战|停战|收兵|打完了|回到营地/;
const continuing = /^(?:继续|接着|下一回合|再来|上吧|动手|上|接招|轮到我了)[。！!\s]*$|继续(?:打|上|追|挡|躲)|再来一(?:招|击|次)|下一招|趁机|闪开|躲开|还手|防守|追击|接下这/;
const clauses = (text: string) => text.split(/[。！？!?；;\n]/u).map(s => s.trim()).filter(Boolean);
const statQuery = /(?:查看|查询|检查|了解|学习|介绍|展示|分析|请教).{0,32}(?:属性|效果|技能|天赋|称号|战斗力|攻击力|闪避|格挡|反击)|(?:闪避|格挡|反击)(?:率|值|属性|技能|等级)/;
// “晚灶开火”曾使五名在场人物全部切到战斗详情。只排除明确的做饭用法，保留同句里的武器和交火。
function firing(part: string) {
  if (!part.includes('开火')) return false;
  if (/枪|炮|射击|敌|瞄准|子弹|火力|扫射|朝.{0,12}开火|向.{1,12}开火/.test(part)) return true;
  return part.replace(/(?:早灶|午灶|晚灶|炉灶|灶台|灶房|厨房)(?:才|刚|正|要|重新)?开火|开火(?:做饭|做菜|炒菜|烧菜|烧水|煮饭|煮粥|煮汤|熬汤|熬粥)/g, '').includes('开火');
}

const ongoing = (part: string) => (battle.test(part) || firing(part) || imminent.test(part) || strike.test(part)) &&
  !past.test(part) && !ended.test(part) && !statQuery.test(part);

/** 不让上一场战斗长期占用日常上下文。只有明确接续动作才检查最近一段。 */
export function combatScene(input: string, story: string, recent: string): boolean {
  const now = input + '\n' + story;
  if (clauses(now).some(line => line.split(/[，,]/).some(ongoing))) return true;
  if (!continuing.test(now.trim()) || ended.test(now)) return false;
  for (const part of clauses(recent.slice(-360)).reverse()) {
    if (ended.test(part)) break;
    if (ongoing(part)) return true;
  }
  return false;
}

const summary = {
  背包: ['名称', '类型', '品级', '数量', '已装备', '槽位', '耐久', '_强化等级', '_破损'],
  技能: ['名称', '类型', '等级', '品级', '遗忘'],
  天赋: ['名称', '类型', '等级', '品级', '移除'],
  称号: ['名称', '品级', '已佩戴', '移除'],
};
type Group = keyof typeof summary;
const groups = Object.keys(summary) as Group[];
const locks = ['已锁定', '锁定字段', '_锁定', '_锁定字段'];
const gear = /武器|防具|饰品|法宝|载具|护甲|盔甲|装甲|护具|戒指|项链|装备|穿戴|换装|修理|修复|维修|卸下|强化|耐久|词缀/;
const inventory = /背包|库存|行囊|物品|道具|随身|携带|货物|药剂|药水|消耗品|材料|买|卖(?!弄)|交易|交换|转交|转让|递给|交给|交付|赠送|送给|出售|收购|借给|借用|服用|喝下|投喂/;
const skill = /技能|招式|绝技|战技|法术|施放|施展|释放|发动|使出|会什么|能用什么/;
const inspect = /查看|查询|查阅|检查|扫描|鉴定|属性|面板|配装|战力|能力一览|完整档案|全部资料|人物卡|人物信息|战斗力|能力详情/;
const roster = /所有人|所有在场|全体|各自|大家|全队/;
const indirect = /(?:他|她|它|对方|那人|这人|那位|那只)(?:的|有|会|能|用|拿|给|施|展|背|装|身|随)|(?:让|请|查看|看看|给|向|找)(?:他|她|它|对方)/;
const generic = /^(?:未知|匿名|未设定|不详|暂无|技能|装备|天赋|称号|交流|聊天|交谈|对话|休息|观察|行走|说话|阅读|吃饭)$/;

function mentions(hit: ReturnType<typeof matcher>, value: unknown) {
  return typeof value === 'string' && value.trim().length >= 2 && !generic.test(value.trim()) && hit(value.trim());
}
function person(hit: ReturnType<typeof matcher>, id: string, row: Row) {
  if (hit(id) || mentions(hit, row.姓名)) return true;
  const extra = object(row.附加信息);
  return ['化名', '别名', '昵称'].some(key => typeof extra[key] === 'string' &&
    extra[key].split(/[、，,；;|/]/u).some(alias => mentions(hit, alias)));
}

interface Entry { group: Group; id: string; row: Row }
function matchesGroup(group: Group, row: Row, text: string) {
  if (group === '技能') return skill.test(text);
  if (group === '天赋') return text.includes('天赋');
  if (group === '称号') return text.includes('称号');
  if (/药剂|药水|药物|消耗品|材料/.test(text) && !gear.test(text)) return /药剂|药水|材料|消耗品|丹药/.test(String(row.类型) + row.名称);
  if (gear.test(text)) return !!row.已装备 || /武器|防具|饰品|法宝|载具/.test(String(row.类型));
  return inventory.test(text);
}

/** 仅用原快照扩展视图内仍列出的同一个人、同一条记录，不恢复被裁掉的背景、记忆或其他整表。 */
export function selectCastLoadout(base: Row, view: Row, input: string, story: string, recent: string): Row {
  const result = { ...view };
  const combat = combatScene(input, story, recent);
  const actors: { id: string; table: string; actor: Row; original: Row; records: Entry[] }[] = [];
  for (const table of ['在场NPC', '宠物']) {
    if (!Object.hasOwn(view, table)) continue;
    const output: Row = {};
    result[table] = output;
    for (const [id, row] of entries(view[table])) {
      const original = object(object(base[table])[id]);
      const present = row.在场 !== false && original.在场 !== false;
      if (!present && table === '宠物') {
        output[id] = restingPet({ ...row, 在场: false });
        continue;
      }
      const actor = { ...row };
      output[id] = actor;
      const full = present && (combat || row.战斗中 === true || original.战斗中 === true);
      const records: Entry[] = [];
      for (const group of groups) {
        if (!Object.hasOwn(row, group)) continue;
        const source = object(original[group]);
        actor[group] = Object.fromEntries(entries(row[group]).map(([key, value]) => {
          const item = present && Object.hasOwn(source, key) ? object(source[key]) : value;
          if (full) return [key, item];
          if (present) records.push({ group, id: key, row: item });
          return [key, selectKeys(item, ...summary[group], ...locks)];
        }));
      }
      if (present && !combat) actors.push({ id, table, actor, original, records });
    }
  }
  if (!actors.length) return result;

  for (const text of clauses(input + '\n' + story)) {
    const hit = matcher(text);
    let named = actors.filter(a => person(hit, a.id, a.original));
    if (!named.length && indirect.test(text)) {
      const prior = matcher(recent.slice(-240));
      const candidates = actors.filter(a => person(prior, a.id, a.original));
      if (candidates.length === 1) named = candidates;
    }
    for (const a of named.length ? named : actors) {
      const selected = named.length > 0 || roster.test(text) ||
        (a.table === '宠物' ? /宠物|召唤物/.test(text) : /NPC|在场人物/.test(text));
      if (!selected && /(?:我|自己|主角|B1)(?:的|用|使用|喝|服用|穿戴|换上|释放|施放|施展|查看自己)/.test(text)) continue;
      const exact = a.records.filter(r => (!generic.test(r.id) && hit(r.id)) || mentions(hit, r.row.名称));
      // 先认具体条目。“修理林川的短剑”不需要他的整张装备表。
      const detail = exact.length ? exact : selected ? a.records.filter(r => {
        if (matchesGroup(r.group, r.row, text)) return true;
        if (gear.test(text) || inventory.test(text) || skill.test(text) || /天赋|称号/.test(text)) return false;
        return inspect.test(text) && !/背景|经历|身世|来历|性格|心情|关系|位置|伤势|记忆/.test(text);
      }) : [];
      for (const record of detail) object(a.actor[record.group])[record.id] = record.row;
    }
  }
  return result;
}
