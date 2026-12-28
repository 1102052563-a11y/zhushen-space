// 旧档重算、宏和模块重试可能携带旧表。仅匹配协议位置，保留同名的自定义变量和自由文本。
const removed = new Set(['万族', '领地', '冒险团', '剧情弧', '原著路线', '经济', '传闻', '世界事件', '世界历', '穿搭', '世界声誉', '成就']);
export const retiredRoot = (name: string) => removed.has(name.replace(/^新增/, ''));
export const retiredActorField = (name: string) => ['_队友', '_队伍世界', '_纪念英灵', '_旧版近况'].includes(name);

export function retiredPath(path: string) {
  const [, root = '', , child] = path.replace(/^\/stat_data\//, '/').split('/');
  return retiredRoot(root) || (/^(NPC|在场NPC|人物档案库|宠物)$/.test(root) && retiredActorField(child));
}

export function trimReplayRules(rules: string) {
  return rules.replace(/\r\n/g, '\n').split(/\n(?=  [^\s:]+:)/u)
    .filter(part => {
      const name = /^  ([^\s:]+):/u.exec(part)?.[1] ?? '';
      return name !== '返场NPC' && !retiredRoot(name);
    })
    .map(part => part.replace('只读的场外人物编号与姓名，供核对身份。不得据此安排登场、泄露信息或补写场外经历。',
      '离场索引只读。确认原人物回到现场时，用 replace /NPC/原编号/在场 写 true，不能另建档。')
      .replace('历史经历只读。仅记下本轮重要的个人经历，不重复旧事。', '历史经历只读。每轮最多追加一条有长期影响的重要经历，省略日常琐事。'))
    .map(part => /^  (?:新增)?任务:/u.test(part) ? part
      .replace(/, 来源事件\?: W_编号/g, '')
      .replace(/来源事件仅填[^。\n]*。/g, '') : part)
    .join('\n');
}
