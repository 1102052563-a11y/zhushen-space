import { compactMap, object, relevance, selectKeys, tail, type Row } from './contextRows';
import type { ContextSelection } from './contextTypes';

export function selectWorld(data: Row, rules: string, c: ContextSelection) {
  const { direct, prior, limit } = relevance(c);
  const relevant = (id: string, r: Row) => direct(id, r.名称) || prior(id, r.名称);
  const text = c.input + '\n' + c.story;
  const land = object(data.领地), team = object(data.冒险团), board = object(data.万族);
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
      return ring.序号 === r.当前环 || ring.状态 === 'active' || direct('', ring.目标) ? ring :
        selectKeys(ring, '序号','状态','目标','可选');
    });
    return task;
  });
  view.势力 = compactMap(data.势力, (r, id) => relevant(id, r) ? r :
    selectKeys(r, '名称','类型','实力等级','地盘','首领','状态','对主角态度','目标','_锁定字段'));
  view.世界事件 = compactMap(data.世界事件, (r, id) => relevant(id, r) ? r :
    r._已到期 || r._待派生 || r._显露状态 === 'pending' ? (r.脉络 ? { ...r, 脉络: tail(r.脉络, 3) } : r) :
      selectKeys(r, '名称','可见性','公开痕迹','已显露','地点','参与角色','结算条件','到期','进展','结局','落幕总结'));
  view.传闻 = compactMap(data.传闻, (r, id) => relevant(id, r) ? r :
    { ...r, 历程: tail(r.历程, r._已到期 ? 3 : 1) });
  view.世界历 = compactMap(data.世界历, (r, id) => relevant(id, r) ? r :
    selectKeys(r, '名称','类型','月','日','显示日期','持续天数','移除'));
  if (!/领地|建筑|建设|修建|驻地/.test(text)) view.领地 = {
    ...land, 建筑: compactMap(land.建筑, (r, id) => relevant(id, r) ? r : selectKeys(r, '名称','等级','效果')),
  };
  if (!/万族|虚空|棋盘|种族战争/.test(text)) view.万族 = {
    ...board, 实体: compactMap(board.实体, (r, id) => relevant(id, r) ? r :
      selectKeys(r, '名称','类别','状态','_排名','目标','对乐园态度','新增大事','新增关系')),
  };
  const economy = object(data.经济);
  if (economy.大宗 && !/交易|市场|物价|买|卖|行情|经济/.test(text)) view.经济 = {
    ...economy, 大宗: compactMap(economy.大宗, (r, id) => relevant(id, r) ? r : selectKeys(r, '供需','趋势')),
  };

  // 只略去没有当前对象且与行动无关的可选系统。新增人物、交易、技能、任务等协议始终随请求发送。
  const inactive = new Set<string>();
  const empty = (k: string) => !Object.keys(object(data[k])).length;
  if (c.options.dynamicRules) {
    if (!land._已开辟 && !/领地|封地|开辟|驻地/.test(text)) inactive.add('领地');
    if (!team._已建立 && !/冒险团|建团|组团/.test(text)) inactive.add('冒险团');
    if (!board._已有棋盘 && !/万族|虚空|棋盘/.test(text)) inactive.add('万族');
    for (const k of ['经济','传闻','世界历','副职业','成就','势力','世界事件'])
      if (empty(k) && !text.includes(k)) inactive.add(k);
  }
  const parts = rules.split(/\n(?=  [^\s:]+:)/u);
  const selected = parts.filter(part => !inactive.has(/^  ([^\s:]+):/u.exec(part)?.[1] ?? ''));
  return { view, rules: selected.join('\n') };
}
