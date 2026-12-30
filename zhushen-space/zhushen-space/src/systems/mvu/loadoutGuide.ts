import { detailSamples, turnNumberRule } from './loadoutDetails';

export type LoadoutNeeds = { item: boolean; gear: boolean; skill: boolean; honors: boolean; npc?: boolean; wear?: boolean };

const acquire = /获得|得到|获取|收到|收下|拾取|捡到|捡起|拿到|入手|入库|掉落|掉出|爆出|搜出|搜刮|战利品|新添|新增|发放|奖励|领奖|领取|开出|赠予|赠送|送给|交给|递给|送了|给了|获赠|买(?!家|卖|方|价|得起)|购入|换到|兑换|购得|换来/;
const craft = /制作|制成|制出|制造|合成|炼制|炼成|炼出|打造|缝制|加工/;
const forge = /重铸|重锻|附魔|洗练|锻造(?!师|铺|台|术|图)|锻出|铸造|铸成|淬炼|新增词缀/;
const wear = /穿戴|换装|配装|换上|戴上|佩戴|装上|穿上|卸下|脱下|取下|换下|换成|更换|槽位|主手|副手|装备(?:到|在|上|这|那|一|武器|防具|饰品)|把.{1,12}装备/;
const equipAction = /(?:^|我要|立刻|再次|重新|先|然后|直接|帮我)装备(?!栏|面板|已|磨损|损坏|耐久|强化|升级|分解|出售)/;
const equip = /装备|武器|防具|兵器|饰品|首饰|法宝|载具|机甲|护具|护符|护腕|戒指|指环|项链|护手|手套|披风|耳环|腰带|匕首|战靴|[刀剑枪盾弓弩铠甲盔杖斧锤矛刃]/;
const items = /物品|道具|工具|消耗品|材料|药剂|药水|丹药|草药|药草|药品|补给|食物|食材|矿石|宝石|晶石|碎片|钥匙|凭证|图纸|符箓|卷轴|技能书|弹药|子弹|礼盒/;
const ability = /技能(?!书|卷轴)|招式|招数|招法|被动技|主动技|战技|绝技|法术|法诀|剑术|刀法|剑法|魔法|术式|身法|心法|[\u4e00-\u9fff]{2}术/;
const honor = /天赋|称号|头衔|勋号/;
const grow = /升级|升至|升到|升为|升了|升一|升阶|升品|进阶|突破|进化|蜕变|晋升|提升|强化|改良|解锁|觉醒|领悟|学会|习得|掌握/;
const learn = /学会|习得|学到|领悟|学得|传授|教授|教我|教会|悟出|自创|研习|学习|解锁/;
const resource = /乐园币|灵魂钱币|金币|银币|铜币|当地货币|奖励点|经验|属性点|技能点|世界之源|好感|声望|信任|许可|情报|消息|答复|线索|任务|资格|记忆|同意|帮助|认可|胜利/;

// 复用相同的动作和品类边界。场景补选不修改原有的选择结果。
export const loadoutCues = { acquire, craft, grow, learn, wear, items, equip, ability, honor };

// 这里只选择示范，不判定实际到账。按分句区分“喝药后学会剑术”和“获得药剂与长剑”。
export function loadoutNeeds(input: string, story: string, recent: string): LoadoutNeeds {
  const need: LoadoutNeeds = { item: false, gear: false, skill: false, honors: false };
  const now = input + '\n' + story;
  for (const clause of now.split(/[，,。！？!?；;\n]/u)) {
    if (!clause.trim()) continue;
    // 只有明确承接上文的指代才借用前文的品类，过往的购买和升级动作本身不续用。
    const context = /(?:这|那|刚才|上次|之前)(?:一)?(?:件|个|把|枚|瓶|本|招|项|份|批|种)|继续(?:制作|学习|打造)|再来一份/.test(clause)
      && ![items, equip, ability, honor].some(re => re.test(clause)) ? recent.slice(-180).trim().split(/[。！？\n]/).filter(Boolean).at(-1) ?? '' : '';
    const subject = clause + '\n' + context;
    const gain = acquire.test(clause), make = craft.test(clause) || !!context && /再来一份/.test(clause);
    const growth = grow.test(clause);
    const isItem = items.test(subject), isGear = equip.test(subject), isHonor = honor.test(subject);
    const profession = /配方|图纸|副职业|炼金术|锻造术|食谱/.test(subject) && !/技能|战技/.test(subject);
    const isSkill = ability.test(subject) && !/技能书|技能卷轴|技能点/.test(subject) && !profession;
    const study = learn.test(clause) && !profession && !/天赋|称号|知识|课程|真相|道理|秘密/.test(clause);
    if (!isHonor && (wear.test(clause) && (!/取下|换成|换下|更换/.test(clause) || isGear) ||
      isGear && equipAction.test(clause.trim()))) need.wear = true;
    need.honors ||= isHonor && (gain || growth || /授予|获封|赐予|荣获|解封/.test(clause));
    need.skill ||= (isSkill && (gain || growth || study || /修炼|修习|传承|传授|练成/.test(clause))) ||
      (study && !isItem && !isHonor && !/锻造|炼金|制作/.test(subject)) ||
      /(?:使用|学习|研读|消耗|学会).{0,10}(?:技能书|技能卷轴)/.test(clause);
    const gearNameOnly = (isSkill || study || /图纸|卷轴|技能书/.test(subject)) && !/装备|武器|防具|饰品/.test(subject);
    need.gear ||= forge.test(clause) || isGear && (make || growth || gain) && !gearNameOnly;
    const supplies = /开箱|(?:打开|开启|拆开).{0,6}(?:宝箱|箱子|礼盒|礼包)|采集|采摘|炼药|炼丹|调配|配制|熬制|烹饪|酿造|分解|拆解/.test(clause);
    need.item ||= supplies || (gain || make) && (isItem || !isGear && !isHonor && !isSkill && !resource.test(subject));
  }
  return need;
}

// 详细版仍使用原规则，便于重算、补录和模型适配器识别。短版同样要求量化。
export const loadoutNumberCue = '装备、技能与天赋的效果要有具体数值';
const conciseNumbers = loadoutNumberCue + '，等级、消耗、冷却不算效果。装备写攻防、耐久（当前/上限）、评分。主动技写目标、消耗、冷却，攻击技加伤害，多段逐段写倍率。被动和天赋写条件及收益或惩罚，常驻六维和上限单列属性加成，D级至多一项+1。触发加成不写基础属性。只用已有中文字段，不另建数值对象。';

const sample = (kind: '技能' | '天赋') => kind + '示例 ' + JSON.stringify(detailSamples[kind]);
const bullet = '\n      - ';

/** 仅在本轮发送副本中整理内置说明。旧协议、非标准段和额外限制原样保留，不读取当前设置覆盖当时的开关。 */
export function loadoutGuide(part: string, need: LoadoutNeeds): string {
  const [head, ...lines] = part.replaceAll('\r\n', '\n').split(bullet);
  const group = /^  (物品|背包|装备|技能|天赋|称号):\n    type: object\n    check:$/.exec(head)?.[1];
  if (!group || lines.some(line => line.includes('\n'))) return part;
  const has = (start: string) => lines.some(line => line.startsWith(start));
  const render = (map: (line: string) => string, ...extra: string[]) =>
    [head, ...lines.map(map).filter(Boolean), ...extra].join(bullet);

  if (group === '物品' || group === '背包') {
    if (need.item || !has('实际收到时 insert /物品/-。必填') || !has('物品示例 ')) return part;
    return render(line => {
      if (line.startsWith('按编号扣减实际服用')) return '只消耗一份且有剩余对 /物品/编号/数量 用 delta -1，用尽只写 remove /物品/原编号，不带 value。数量为非负整数，不超库存，仅可堆叠物品可增量。';
      if (line.startsWith('仅计划、报价')) return '计划、报价和未消耗的试用不扣。成交按交易记一次，不重复扣减。整件移除不改详情。';
      if (line.startsWith('物品和装备共用详情字段')) return need.gear ? line : '物品与装备不可跨组改类型。锁定物品、已锁定、已装备、锁定字段和下划线字段只读。';
      if (line.startsWith('标签是字符串数组')) return need.gear ? line : '标签用字符串数组，条件加成用布尔值，耐久沿用原上限。';
      if (line.startsWith('数值为对象，可更新 grade')) return need.gear ? line : '';
      if (line.startsWith('强化、觉醒、进阶、工艺')) return '强化、觉醒、进阶、工艺、套装、镶嵌和底层配置由系统维护。';
      if (/^(?:以下首建示例|物品示例 |药品写清每份)/.test(line)) return '';
      return line.replace('药剂归消耗品、兽骨归材料、未分类奇物归凡物，原称写细分类型。按正文补全已知详情。', '');
    });
  }

  if (group === '装备') {
    if (!has('仅在实际获得新装备时向 /装备/- 插入。') || !has('装备示例 ')) return part;
    return render(line => {
      // 原快照把技能示范排在装备段末尾。只在技能段需要时恢复，避免错发两份。
      if (line === sample('技能') || line.startsWith('技能说明触发、动作、结果与限制。')) return '';
      if (need.gear) return line;
      if (line.startsWith('同名字段遵循物品规则。')) return '磨损只改耐久，不扣数量。耐久 0/上限表示破损，自动卸下保留，修好前不可穿戴。锁定装备和槽位不可动。';
      if (line.startsWith('仅已成交交付、明确分解')) return '仅成交交付、分解消耗或报废才减数量，用尽写 0。待售不扣，交易不重复扣。不改已装备字段。';
      if (line.startsWith('仅在实际获得新装备时向')) return '实获新装备 insert /装备/-，必填名称、类型、品级、效果，不填 ID 或数量。仅允许且确实穿戴才写适用槽位，不确定时省略。';
      if (line.startsWith('装备示例 ')) return '';
      if (line.startsWith('攻防只填本体数值')) return '攻防只填本体，加成只记一次，不叠加到基础属性或状态。';
      // 不用实时开关重写存档。实际换装以及 NPC 首建仍需原有槽位全集。
      if (!need.wear && !need.npc) {
        if (line.startsWith('槽位空串表示卸下，换装会卸下同槽旧装。'))
          return '允许自动装备。须满足需求，槽位匹配且不冲突，空串卸下，不确定时省略槽位。';
        if (line.startsWith('主角装备使用 /装备/-') && line.includes('NPC 和宠物'))
          return 'NPC 和宠物装备归本人物品表。' + (line.includes('NPC 和宠物自动装备关闭')
            ? 'NPC 和宠物自动装备关闭，新物品省略槽位。' : '允许穿戴，不确定时省略槽位。');
      }
      return line;
    });
  }

  if (group === '技能') {
    if (!lines.includes(turnNumberRule)) return part;
    const quantified = need.npc || need.gear || need.skill || need.honors;
    return render(line => {
      if (line === turnNumberRule) return quantified ? line : conciseNumbers;
      if (need.skill) return line;
      if (line.startsWith('仅更新主角永久技能')) return '永久技能按原编号更新，名称和锁定字段只读。升级不重复结算。明确失去时只改遗忘为 true。';
      if (line.startsWith('等级写 Lv.1')) return line.replace(/数值字段 grade [^。]+。/, '');
      if (line.startsWith('仅向 /技能/- 插入实际习得')) return '习得才 insert /技能/-，必填名称、等级、品级、类型、效果。新增不写遗忘。使用不新建。';
      if (line.startsWith('不添加任务、配方')) return '任务、配方、装备附带能力和未使用的技能卷轴不记技能。战斗配置和资源绑定只读。';
      return line;
    }, ...(need.skill ? [sample('技能'), '技能说明触发、动作、结果与限制。不分层的省略层数字段，不得提前激活未解锁层。'] : []));
  }

  if (group === '天赋') {
    if (!has('本轮觉醒或获得时 insert /天赋/-')) return part;
    return render(line => {
      if (line.startsWith('天赋必须给出具体收益')) return need.honors ? '天赋写明来源和限制，触发效果含幅度、时限与触发上限。内部配置由前端维护。' : '';
      if (!need.honors && line.startsWith('本轮觉醒或获得时')) return '觉醒或获得才 insert /天赋/-，必填名称、品级、类型、等级、效果。装备效果不记天赋，内部配置只读。';
      return line;
    }, ...(need.honors ? [sample('天赋')] : []));
  }

  if (!has('确实获得才 insert /称号/-') || !has('称号示例 ')) return part;
  return render(line => {
    if (line === sample('天赋') || !need.honors && line.startsWith('称号示例 ')) return '';
    if (line.startsWith('天赋写明来源、量化机制和限制。')) return '称号额外效果不重复基础效果。';
    if (!need.honors && line.startsWith('确实获得才')) return '实际获得才 insert /称号/-，必填名称和品级。';
    return line;
  });
}
