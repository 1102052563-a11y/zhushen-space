import { compactMap, entries, matcher, object, relevance, selectKeys, type Row } from './contextRows';
import { importantDeeds } from './heroDeeds';
import type { ContextSelection } from './contextTypes';

/** 道具与技能保留原索引和可用数量。优先给出穿戴、点名、刚在面板操作过的物品。 */
export function selectLoadout(data: Row, c: ContextSelection, retained: Record<string, number> = {}): Row {
  const { direct, prior, limit } = relevance(c);
  const settled = matcher(JSON.stringify(data._面板已结算 ?? ''));
  const note = (reason: string) => { retained[reason] = (retained[reason] ?? 0) + 1; };
  function detail(groups: string[], size: number) {
    const ids = new Set<string>();
    const pool = groups.flatMap(k => entries(data[k])).filter(([id, r]) => {
      const reason = r._战术 && data._战斗视野 ? '战术携带' : r.已装备 || r.已佩戴 ? '正在穿戴' : direct(id, r.名称) ? '本轮点名' :
        settled(id, r.名称) ? '面板已结算' : '';
      if (reason) {
        note(reason);
        ids.add(id);
        return false;
      }
      return true;
    });
    const rank = ([id, r]: readonly [string, Row]) => prior(id, r.名称) ? 2 : r._已收纳 ? 0 : 1;
    pool.sort((a, b) => rank(b) - rank(a) || Number(b[1]._加入时间 || 0) - Number(a[1]._加入时间 || 0));
    for (const [id, r] of pool.slice(0, limit(size))) {
      ids.add(id);
      note(prior(id, r.名称) ? '近期提及' : '按详情名额');
    }
    return ids;
  }
  const itemIds = detail(['背包', '装备'], c.options.itemDetail);
  const skillIds = detail(['技能'], c.options.skillDetail);
  const items = (v: unknown) => compactMap(v, (r, id) => itemIds.has(id) ? r :
    selectKeys(r, '名称','类型','品级','数量','槽位','已装备','已锁定','锁定字段','耐久','_强化等级','_破损','_已收纳'));
  const honors = (k: string) => compactMap(data[k], (r, id) =>
    r.已佩戴 || direct(id, r.名称) || prior(id, r.名称) || settled(id, r.名称) ? r :
      selectKeys(r, '名称','品级','已佩戴','_锁定','隐藏','进度','状态','移除'));
  const hero = { ...object(data.主角档案) };
  for (const k of ['_立绘标签', '_立绘提示词', '_立绘外观', '_形象特征']) delete hero[k];
  return {
    主角档案: hero,
    主角经历: importantDeeds(Array.isArray(data.主角经历) ? data.主角经历 : [], limit(c.options.recentDeeds)),
    背包: items(data.背包), 装备: items(data.装备),
    技能: compactMap(data.技能, (r, id) => skillIds.has(id) ? r :
      selectKeys(r, '名称','类型','等级','品级','消耗','冷却','目标','_锁定','锁定字段')),
    称号: honors('称号'),
    ...(data.副职业 ? { 副职业: compactMap(data.副职业, r => {
      let remaining = 8;
      return { ...r, 配方: compactMap(r.配方, (recipe, id) =>
        (r._待全配方质变 && !recipe._本档已质变 && remaining-- > 0) ||
        direct(id, recipe._名称) || settled(id, recipe._名称) ? recipe :
          selectKeys(recipe, '_名称','档位','_熟练度','_配方树节点','_本档已质变','_专精','基础增量')) };
    }) } : {}),
  };
}
