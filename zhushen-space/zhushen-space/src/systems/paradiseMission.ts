import { usePlayer } from '../store/playerStore';
import type { MiscTask } from '../store/miscStore';

// 按原著各方的侧重设计本作委托。战场特例、违规者赎罪与普通世界任务分开。
export const missionStyles = {
  轮回乐园: ['高危、少援、允许独行破局。限时夺取关键物、猎杀强敌或逆转失控局势，用情报和战果解锁更危险的目标。强制主线通常失败即强行处决（抹杀）。', '强行处决（抹杀）'],
  天启乐园: ['资源勘探、矿区经营与协作护送。先定位资源，再争夺开采权并安全交付。常规失败偏向属性或能力损失、强制采矿，特殊战争才考虑处决。', '强制无偿采矿'],
  死亡乐园: ['高强度猎杀和战场攻坚。追踪目标、切断退路、限时斩首并带回凭证。惩罚严厉，关键战争任务失败可直接处决。', '剥离一项战斗能力'],
  圣域乐园: ['围绕信仰、神性和教团协作。通过仪式资格争夺圣物，选择效忠或揭破异端。失败可削弱能力，战争升级须事先公示处决条款。', '剥离一项能力'],
  圣光乐园: ['治疗、救援和团队协防。先查明伤源，再净化、护送并核验幸存者。重视团队纪律，常规失败以属性损失为主，不套用伤害队友的专门处分。', '全属性永久下降1点'],
  守望乐园: ['阵地防御、抗击侵蚀和掩护撤退。先稳固屏障，再调配稀缺补给并坚守关键节点。失守重罚，重大防线崩溃可约定处决。', '全属性永久下降2点'],
  曙光乐园: ['隐蔽渗透、争夺公证权与阵营博弈。查明阵营、取得印记、选择合作或反制。按具体契约公示失败代价，不假定角色是违规者。', '取消本次任务报酬'],
} as const;

function style(home: string) {
  const name = home.trim().replace(/乐园$/, '') + '乐园';
  return Object.hasOwn(missionStyles, name) ? missionStyles[name as keyof typeof missionStyles] : undefined;
}

export function missionGuide(home = usePlayer.getState().profile.homeParadise) {
  const name = home?.trim() || '轮回乐园';
  const direction = style(name)?.[0] ?? '遵守自定义乐园的设定和本世界契约。';
  return '所属乐园·' + name + '。' + direction +
    '新主线发布时明示风险、验收、奖励及失败惩罚。既有契约、特殊身份及明确豁免优先。支线、隐藏任务按委托另定，拒绝或放弃可选环不触发主线处决。';
}

// 只用于新发布的普通世界主线。不得回填旧存档、改写已公示条款或给可选环补处决。
export function newMissionPenalty(task: MiscTask, world?: string) {
  const { homeParadise, identity } = usePlayer.getState().profile;
  if (!world || /乐园$/.test(world) || !homeParadise || task.kind !== '主线' || task.prof || task.locked ||
      task.penalty?.trim() || /职工者|裁决者|豁免/.test(identity) || task.rings?.some(r => !r.optional && r.penalty?.trim()) ||
      (task.rings?.length && task.rings.every(r => r.optional))) return;
  task.penalty = style(homeParadise)?.[1] ?? task.penalty;
}
