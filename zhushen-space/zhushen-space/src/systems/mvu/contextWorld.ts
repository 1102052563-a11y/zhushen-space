import { selectFactions } from './contextFactions';
import { usesTechnique } from '../recipePractice';
import { compactMap, entries, matcher, object, relevance, selectKeys, type Row } from './contextRows';
import type { ContextSelection } from './contextTypes';

export function selectWorld(data: Row, rules: string, c: ContextSelection) {
  const { direct, prior, limit } = relevance(c);
  const view: Row = {};
  let branches = limit(c.options.sideQuests);
  view.任务 = compactMap(data.任务, (r, id) => {
    if (direct(id, r.名称)) return r;
    const important = /主线|主任务/.test(String(r.类型)) || prior(id, r.名称) || branches-- > 0;
    // 原序号和数组位置不变。完成本环、后续达成等结算入口始终保留。
    const task = important ? { ...r } : selectKeys(r, '名称','类型','进度','状态','截止时间','当前环','_锁定',
      '完成本环','本环评级','本环总结','证据','后续达成');
    if (Array.isArray(r.分环)) task.分环 = r.分环.map(value => {
      const ring = object(value);
      if (ring.序号 === r.当前环 || ring.状态 === 'active' || direct('', ring.目标)) return ring;
      const brief = selectKeys(ring, '序号','状态','目标','可选');
      // 终局可能在同一楼逐项提交。仅保留尚空的总结栏，已有总结和其他隐藏内容不能被回写。
      if (r.类型 === '主线' && ring.状态 === 'planned' && !ring.可选 && ring.总结 === '') brief.总结 = '';
      return brief;
    });
    return task;
  });
  return { view, rules };
}

function withoutRules(rules: string, inactive: Set<string>) {
  if (!inactive.size || !rules) return rules;
  const parts = rules.split(/\n(?=  [^\s:]+:)/u);
  const selected = parts.filter(part => !inactive.has(/^  ([^\s:]+):/u.exec(part)?.[1] ?? ''));
  return selected.join('\n');
}

type Activity = Pick<ContextSelection, 'input' | 'story' | 'recent'>;
const craft = /制作|制备|配方|图纸|药方|食谱|工艺|手艺|技艺|熟练度|学习|学会|练习|研习|钻研|研究|改良|调制|调配|炼制|炼成|合成|加工|打造|锻造|铸造|酿造|烹饪|冲泡|烹制|缝制|绘制|制成|做[一两几\d]/;
const vague = /^(?:副职业|职业|手艺|配方|图纸|熟练度|制作|制造|加工|合成)$/;
const specialties: [RegExp, RegExp][] = [
  [/医术|医师|外科|急救/, /医治|诊断|行医|施救|包扎|手术/],
  [/鉴定|鉴宝/, /鉴定|鉴别|辨伪/],
  [/侦查|侦察|勘察/, /侦查|侦察|追踪足迹|勘察/],
  [/锻造|铁匠|铸造/, /打铁|铸造|锻造|锻打|淬火|打造.{0,8}(?:兵器|武器|防具|刀|剑|铠|甲)/],
  [/炼金/, /炼金(?!师|店|铺)|(?:调配|调制|炼制|配制|制作).{0,8}(?:药剂|试剂|血清)/],
  [/制药|炼药/, /制药|炼药|配药/],
  [/烹饪|厨师|厨艺|料理/, /烹饪|下厨|做饭|做菜|烹调|食谱|菜谱/],
  [/制茶|茶艺/, /制茶|泡茶|茶艺/],
  [/裁缝|缝纫/, /缝制|裁缝|缝纫/],
  [/制符|符箓/, /制符|画符|绘符/],
];

function professionMatches(text: string) {
  const mentions = matcher(text);
  // “卖掉雪茶，再制作药剂”只按制作所在分句识别配方。
  const making = text.split(/[\n。，,！!？?；;]/).filter(s => craft.test(s)).join('\n');
  const inWork = matcher(making);
  const known = (value: unknown, hit = mentions) => typeof value === 'string' && value.length >= 2 && !vague.test(value) && hit(value);
  return (p: Row, key: string) => {
    const name = String(p._名称 ?? p.name ?? key);
    if (known(name) || known(p._配方称呼 ?? p.recipeLabel)) return true;
    if (known(name.replace(/(?:术士|师|术)$/, ''), inWork)) return true;
    if (specialties.some(([job, action]) => job.test(name) && action.test(text))) return true;
    if (entries(p.配方).some(([id, r]) => usesTechnique(text, String(r._名称 ?? id), name))) return true;
    // 商品名和配方常同名。仅购买、出售或携带成品不启用制作规则。
    if (!making) return false;
    if (Array.isArray(p.recipes)) return p.recipes.some(r => known(object(r).name, inWork) || known(object(r).id, inWork));
    return entries(p.配方).some(([id, r]) => known(r._名称 ?? id, inWork) || known(r._编号, inWork));
  };
}

/** 只裁剪发送副本。无论是否开启预算压缩，都不以过往配方、职业树或其它存档补全本轮职业。 */
export function selectActivities(base: Row, view: Row, rules: string, c: Activity) {
  const data = { ...view };
  const inactive = new Set<string>();
  const text = c.input + '\n' + c.story;
  const direct = professionMatches(text);
  // 只有明确延续制作时才用最近一段剧情消解省略的配方名。
  const prior = c.recent && /(?:继续|接着|再次|再来|再做|再制).{0,5}(?:制作|练习|钻研|调配|炼制|一份|一炉|一批|一瓶|一把|做)|(?:这|上|那)(?:一)?(?:份|张|个)配方/.test(text)
    ? professionMatches(c.recent.slice(-450)) : undefined;
  const select = (rows: (readonly [string, Row])[]) => {
    const hit = rows.filter(([id, row]) => direct(row, id));
    return hit.length || !prior ? hit : rows.filter(([id, row]) => prior(row, id));
  };
  const jobs = select(entries(view.副职业));
  if (jobs.length) data.副职业 = Object.fromEntries(jobs);
  else {
    delete data.副职业;
    inactive.add('副职业');
  }
  for (const group of ['在场NPC', 'NPC', '宠物']) {
    if (!view[group]) continue;
    data[group] = compactMap(view[group], row => {
      if (!Object.hasOwn(row, '_副职业')) return row;
      const copy = { ...row };
      const list = Array.isArray(row._副职业) ? row._副职业.map(object) : [];
      const subset = select(list.map(p => [String(p.name ?? ''), p] as const));
      if (subset.length) copy._副职业 = subset.map(([, p]) => p);
      else delete copy._副职业;
      return copy;
    });
  }
  const { live, archive } = selectFactions(base, view, c);
  if (Object.keys(live).length) data.势力 = live;
  else {
    delete data.势力;
    delete data.新增势力;
    inactive.add('势力');
    inactive.add('新增势力');
  }
  if (Object.keys(archive).length) data._势力归档 = archive;
  else {
    delete data._势力归档;
    inactive.add('_势力归档');
  }
  return { data, rules: withoutRules(rules, inactive) };
}
