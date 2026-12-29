/** 只看与本方有关的动作。配方名本身可能含「制作」「鉴定」等动词。 */
export function practicedRecipe(story: string, name: string, profession: string, onlyRecipe = false) {
  if (!name || !story.trim()) return false;
  const clauses = story.split(/[。！？；\n]/);
  const named = clauses.filter(c => c.includes(name));
  // 续写可能只说「又做好了一份」。仅允许本轮可用配方唯一时承接省略的名称。
  const relevant = named.length ? named : onlyRecipe ? clauses.filter(c =>
    (profession && c.includes(profession)) || /(?:又|再|继续)(?:做好|做完|做了|制成|完成了|炼制|调配|冲泡).{0,3}(?:份|瓶|炉|杯|次|遍)/.test(c)) : [];
  return relevant.some(c => {
    const part = c.replaceAll(name, '「本方」').replaceAll(profession, '');
    return part.split(/[，,]/).some(action => {
      if (/没有|并未|尚未|不曾|未能|计划|打算|准备|想要|听说|据说|如果|提到|回忆|回顾|已经入库|已入库|刚在工坊|上次|先前|此前/.test(action)) return false;
      if (/买了|买下|买到|购入|购买|售出|卖掉|出售|赠送|递给|交给|交付|拿到图纸/.test(action)) return false;
      if (/[泡煮熬制炼调做烤煎练用施画酿](?:了|出|好|成|上)?(?:一[次份碗锅瓶炉杯遍])?[「“《]?「本方」/.test(action)) return true;
      return /制作|制成|制出|做好|做完|做了|完成了|炼制|试制|复现|合成|练习|实操|训练|施展|使用|运用|检定|医治|急救|救治|施救|包扎|辨识|鉴定了|追踪了|侦查了|钻研|研制|研究|改良|冲泡|泡一|调制|调配|酿造|配制|打造|锻造|锻打|烹饪|烹制|熬制|煎煮|绘制|刻画|炼成|炼出/.test(action);
    });
  });
}
