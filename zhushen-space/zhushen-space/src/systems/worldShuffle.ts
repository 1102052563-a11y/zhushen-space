import { upperShelves, upperTier } from './upperWorlds';
import { WORLD_PICK_COUNT, type WorldLib } from './worldLib';

// 归组只用于洗牌。原名、章节、目录编号及档案查找始终逐字沿用。
const families = [
  /生化危机|resident[\s-]*evil|biohazard/i, /鬼灭之刃|鬼滅之刃/, /咒术回战|咒術迴戰/,
  /火影忍者|博人传/, /海贼王|航海王|one piece/i, /龙珠[超改Z]?|dragon ball/i, /高达|鋼彈|机动战士|gundam/i,
  /漫威|复仇者联盟|钢铁侠|蜘蛛侠|雷神[1-4：]|奇异博士|X战警|美国队长|银河护卫队|黑豹[12]?$/i,
  /DC电影宇宙|正义联盟|蝙蝠侠|超人：|神奇女侠|海王[12]?$/i, /宝可梦|精灵宝可梦|口袋妖怪/,
  /哈利[· ]?波特|神奇动物在哪里/, /战锤|warhammer/i, /^fate\b|型月世界/i, /最终幻想|final fantasy/i,
  /星球大战|星战前传/, /圣斗士星矢/, /进击的巨人/, /名侦探柯南/, /斗罗大陆|绝世唐门/,
  /诡秘之主|宿命之环/, /EVA新剧场版|新世[纪紀]福音[战戰]士/, /奥特曼|奥特银河格斗/,
  /文豪野犬/, /银魂/, /约会大作战/, /黑暗塔/, /魔兽世界/, /暮光之城/,
];

export function worldSeries(name: string) {
  const text = name.normalize('NFKC').trim();
  const family = families.findIndex(re => re.test(text));
  if (family >= 0) return '#' + family;
  // “原生世界”是分类，短横线后才是不同的世界。
  const base = text.replace(/^原生世界\s*[-·:]\s*/, '').split(/[:(【]|[·•]|\s+-\s+/)[0]
    .replace(/(?:\s*(?:第?[一二三四五六七八九十百\d]+[季部卷篇章]|系列|外传|剧场版|前传|续篇|s\d+|\d+|[IVX]{2,}))+$/i, '')
    .replace(/[\s*°]/g, '').toLowerCase();
  return base.length >= 2 ? base : text.toLowerCase();
}

// 常见系列名单是可维护的本地偏好，不依赖联网热度。其它作品包含冷门、独立和新导入的条目。
const familiar = /^(?:#\d+|遮天|仙逆|我欲封天|完美世界|圣墟|盘龙|星辰变|斗破苍穹|蛊真人|诛仙|一拳超人|死神|吞噬星空|一念永恒|西游记|封神演义|三体|三国演义|水浒传|clannad|白色相簿|命运石之门|你的名字|恋与深空)$/;
const nativeWorlds = new Set(Object.values(upperShelves).flatMap(s => Object.keys(s.native)));
const isNative = (name: string) => /^原生世界/.test(name) || nativeWorlds.has(name);
export type RecentRolls = string[][];
type Random = () => number;

/** 先抽系列再抽篇章；大系列不因编号多而占据更多席位。小池穷尽不同系列后才重复系列。 */
export function drawWorldIds(lib: WorldLib, history: RecentRolls, random: Random = Math.random) {
  const groups = new Map<string, number[]>();
  for (const id of lib.ids) {
    const series = worldSeries(lib.nameById.get(id)!);
    if (!groups.has(series)) groups.set(series, []);
    groups.get(series)!.push(id);
  }
  const recent = history.slice(0, 3).map(batch => new Set(batch.map(worldSeries)));
  const penalty = (series: string) => [0.04, 0.12, 0.35][recent.findIndex(batch => batch.has(series))] ?? 1;
  const result: number[] = [];
  const seen = new Set<string>();
  const limit = Math.min(lib.ids.length, WORLD_PICK_COUNT);
  const hasNative = new Set<string>();
  for (const [series, ids] of groups) if (isNative(lib.nameById.get(ids[0])!)) hasNative.add(series);
  // 大库里原生世界可能只有数张。满批至少留一席，顺序随机，不改玩家点名。
  const slot = hasNative.size && limit > 1 ? Math.floor(random() * limit) : -1;
  let nativeSeen = false;
  while (result.length < limit) {
    let pool = [...groups.keys()].filter(key => !seen.has(key));
    if (!pool.length) { seen.clear(); pool = [...groups.keys()]; }
    if (!pool.length) break;
    if (result.length === slot && !nativeSeen) {
      const native = pool.filter(key => hasNative.has(key));
      if (native.length) pool = native;
    }
    const hot = pool.filter(key => familiar.test(key));
    const rest = pool.filter(key => !familiar.test(key));
    // 约两成常见系列。若这一类仅剩近期见过的系列，保留实际降权幅度。
    const weights = pool.map(key => penalty(key) * (familiar.test(key) ? 0.2 / hot.length : 0.8 / rest.length));
    let target = random() * weights.reduce((total, weight) => total + weight, 0);
    const series = pool.find((_, i) => (target -= weights[i]) < 0) ?? pool.at(-1)!;
    nativeSeen ||= hasNative.has(series);
    const ids = groups.get(series)!;
    const unseen = ids.filter(id => !history.slice(0, 3).some(batch => batch.includes(lib.nameById.get(id)!)));
    const variants = unseen.length ? unseen : ids;
    const id = variants[Math.floor(random() * variants.length)];
    result.push(id);
    ids.splice(ids.indexOf(id), 1);
    seen.add(series);
    if (!ids.length) groups.delete(series);
  }
  return result;
}

// 仅保存设备最近三次随机点名。手动点名、生成、补卡和取消均不推进历史。
export function rollWorldBatch(lib: WorldLib, tier: string, leisure: boolean) {
  const key = 'world-draw-v1:' + (leisure ? '休闲' : tier);
  let history: RecentRolls = [];
  try {
    const data: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(data)) history = data.slice(0, 3).filter(list =>
      Array.isArray(list) && list.length <= WORLD_PICK_COUNT && list.every(name => typeof name === 'string'));
  } catch { /* 无痕窗口 / 旧缓存损坏，仍可点名 */ }
  const picks = drawWorldIds(lib, history);
  if (picks.length) {
    const batch = picks.map(id => lib.nameById.get(id)!);
    try { localStorage.setItem(key, JSON.stringify([batch, ...history.slice(0, 2)])); } catch { /* 存储只读 */ }
  }
  return picks;
}

// 同一生态有两种以上解法。低阶只接触当地能介入的影响，不能凭角色出身直接指派猎杀者。
const missions: [number, string, string[]][] = [
  [1, '异乐园偶遇', ['交换一份可验证的情报', '争取一条双方都能使用的退路', '抢在对方之前完成勘察']],
  [1, '补给争夺', ['护送紧缺物资穿过封锁', '在断供前找到替代来源', '查明物资失踪的环节']],
  [1, '阵营暗战', ['找出双方争夺的关键证人', '取得足以改变谈判的凭证', '阻止一次嫁祸']],
  [1, '违规者猎杀', ['追查违规痕迹并传递可靠坐标', '识别诱饵并带走证人', '截断违规者的补给线']],
  [2, '霸主盘踞', ['避开霸主的巡视路线', '查明领地边界变化的原因', '在霸主回巢前接应失联者']],
  [3, '时空之核争夺', ['截获核心转运路线', '守住通往争夺区的中继点', '识别伪造的核心信号']],
  [4, '深渊侵蚀', ['找出污染的传播媒介', '转移受侵蚀地区的幸存者', '封住扩散路径']],
  [6, '原罪物踪迹', ['追溯异常交易的来源', '隔离接触者留下的危险物证', '切断原罪物的流转链']],
];
const holidays: [number, string, string[]][] = [
  [1, '街巷漫游', ['寻访一处当地人常去的角落', '留下一份沿途见闻']],
  [1, '人情往来', ['牵线一次自愿的会面', '帮新认识的朋友完成一桩心愿']],
  [1, '手作体验', ['和当地人共同完成一件作品', '学会一项日常手艺']],
  [1, '共度闲暇', ['安排一次轻松的出游', '为朋友准备一份贴心的小礼物']],
  [1, '风物收集', ['收集一组当地纪念品', '记录一段口耳相传的往事']],
];

function tones(name: string, leisure: boolean) {
  if (leisure) return ['日常喜剧', '温情相遇', '旅行随笔', '怀旧时光', '生活群像'];
  if (/星际|星空|星河|星核|太空|机动|机械|赛博|科技|高达|科幻|跃迁|战锤|三体/.test(name))
    return ['星际远征', '技术悬疑', '科幻冒险'];
  if (/修仙|仙逆|诛仙|封神|西游|人间道|遮天|我欲封天|莽荒纪|一念永恒|仙侠|神墓/.test(name))
    return ['仙道历险', '宗门博弈', '山海奇闻'];
  if (/鬼灭|咒术|怪谈|诡|灵异|古神|深渊|克苏鲁|幽灵|幽鬼|恐怖/.test(name))
    return ['诡秘调查', '暗夜追踪', '异闻探险'];
  if (/生化危机|废土|末日|末世|丧尸|疫区/.test(name))
    return ['灾变求生', '危机调查', '末世群像'];
  return ['悬疑追踪', '群像冒险', '阵营博弈', '秘密潜入', '远行探索', '极限救援'];
}

export interface WorldDraw {
  worldType: string;
  ecology: string;
  objective: string;
  atmosphere: string;
}
export function planWorldBatch(names: string[], tier: string, leisure: boolean, random: Random = Math.random) {
  const high = upperTier(tier);
  const rank = high ? 10 : Math.max(1, '一二三四五六七八九'.indexOf(tier) + 1, Number(tier) || 0);
  const choices = leisure ? holidays : missions.filter(([from]) => from <= rank);
  const seen = new Set<string>();
  const result = new Map<string, WorldDraw>();
  function pick<T>(list: T[]) { return list[Math.floor(random() * list.length)]; }
  function vary(list: string[]) {
    let options = list.filter(key => !seen.has(key));
    if (!options.length) {
      for (const key of list) seen.delete(key);
      options = list;
    }
    const chosen = pick(options);
    seen.add(chosen);
    return chosen;
  }
  for (const name of new Set(names)) {
    const ecology = vary(choices.map(([, label]) => label));
    const objectives = choices.find(([, label]) => label === ecology)![2];
    const worldType = leisure ? '休闲世界' : isNative(name) ? '原生世界' : '衍生世界';
    result.set(name, { worldType, ecology, objective: vary(objectives), atmosphere: vary(tones(name, leisure)) });
  }
  return result;
}

export function drawDescription(card: Partial<WorldDraw>) {
  return [card.atmosphere && '题材风貌：' + card.atmosphere,
    card.ecology && '本局生态：' + card.ecology,
    card.objective && '行动方向：' + card.objective].filter(Boolean).join('。');
}
