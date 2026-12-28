import { combatScene } from './castLoadoutView';
import type { CastIndex } from './contextCast';
import { entries, matcher, object, selectKeys, type Row } from './contextRows';
import { fullNpcTier, npcTier, taskInvolvement } from './npcTier';

const overview = ['姓名','身份','类别','职业','性别','年龄','私密档案','在场','状态','关系','好感度','对主角称呼','外观','常驻外貌',
  'HP','EP','_HP上限','_EP上限','战斗中','限时状态','_原卡编号','_锁定','_属性锁定','_已初始化空栏','_已发初始装备',
  '背包','技能','天赋','称号','新增物品','新增技能','新增天赋','新增称号','新增限时状态','新增经历','新增记忆'];
const goals = ['性格','当前动机','短期目标','长期目标'];
const inspect = /补档|建档|(?:查看|看看|了解|打听|询问|深挖|追问|查阅|显示|调出|打开|核对|调查|补充|完善|补齐|列出|检查).{0,32}(?:档案|资料|经历|履历|背景|来历|身世|过去|过往|记忆|能力|属性|目标|动机|性格|心声|好感|关系|面板|详情|人物卡)/;

// 分级只影响本轮副本。保留原档内的身份标记，以免没公开队伍信息的队友被当成店员。
export function npcProfilePlan(base: Row, index: CastIndex, input: string, story: string, recent: string) {
  const roster = entries(base.在场NPC);
  const involved = taskInvolvement(base.任务, String(object(base.世界).名称 ?? ''));
  const light = new Set<string>();
  const ordinary = new Set<string>();
  const expand = new Set<string>();
  const combat = combatScene(input, story, recent);
  const text = input + '\n' + story;
  const hit = matcher(text);
  const named = (id: string, row: Row) => hit(id, row.姓名) || index[id]?.names.some(name => hit('', name));
  const detailed = inspect.test(text);
  const generic = detailed && !roster.some(([id, row]) => named(id, row)) &&
    /NPC|在场人物|所有人|大家|对方|他[的们]|她[的们]/i.test(text);
  for (const [id, row] of roster) {
    if (detailed && (generic || named(id, row))) expand.add(id);
    const tier = npcTier(row, involved(id, row.姓名) || index[id]?.names.some(name => involved(id, name)));
    if (fullNpcTier(tier) || index[id]?.tier === 'core') continue;
    light.add(id);
    if (tier === 'ordinary') ordinary.add(id);
  }
  function apply(view: Row): Row {
    if (!Object.hasOwn(view, '在场NPC') || (!light.size && !expand.size)) return view;
    const source = object(base.在场NPC);
    const actors: Row = {};
    for (const [id, row] of entries(view.在场NPC)) {
      const original = object(source[id]);
      if (expand.has(id)) {
        // 保持原有预算对子表的控制，精简开关单独决定哪些条目恢复详细效果。
        actors[id] = { ...original, ...selectKeys(row, '背包','技能','天赋','称号') };
      } else if (light.has(id) && !(combat && row.在场 !== false)) {
        actors[id] = {
          ...selectKeys(original, ...overview, '信任','尊重','情欲','沉沦', ...(ordinary.has(id) ? goals : [])),
          ...(original.附加信息 ? { 附加信息: selectKeys(object(original.附加信息), '位置','立场','所属势力','胸牌','化名','别名','昵称') } : {}),
          ...selectKeys(row, '背包','技能','天赋','称号'),
        };
      } else actors[id] = row;
    }
    return { ...view, 在场NPC: actors };
  }
  return { light, apply };
}
