/** 认定本轮实作时先限定语句，再遮住名称，避免「试制药水」「材质辨识」自己触发练习。 */
const work = /制作|制成|制出|做好|做完|做了|炼制|试制|复现|合成|练习|实操|训练|施展|运用|检定|医治|急救|救治|施救|包扎|辨识|鉴定了|追踪了|侦查了|钻研|研制|研究|改良|冲泡|调制|调配|酿造|配制|打造|锻造|锻打|烹饪|烹制|熬制|煎煮|绘制|刻画|炼成|炼出/;
const shortAction = /[泡煮熬制炼调做烤煎练施画酿](?:了|出|好|成|上)?(?:一[次份碗锅瓶炉杯遍])?[「“《]?「本方」/;
const nextBatch = /(?:又|再|继续)(?:做好|做完|做了|制成|完成了|炼制|调配|冲泡)(?:了)?(?:一|两|几|\d+)?(?:份|瓶|炉|杯)(?:[了啦]|$)/;
const passive = /回忆|回想|回顾|复述|提到|听说|据说|核对|查看|检查成品|清点|上次|先前|此前|已(?:经)?入库|刚在工坊|刚才|已结算|收起|翻出|买了|买下|买到|购入|购买|售出|卖掉|出售|赠送|递给|交给|交付|拿到图纸|喝下|饮用|服用|取出|拿出|(?:制作|炼制|调配|合成|打造)(?:出来|好|完成)?的[「“《]?「本方」/;
const notDone = /没有|并未|尚未|不曾|未能|还没|并不|计划|打算|准备|想要|如果|暂不|不再|尚无|不能|无需|不需要|还未|请教|询问|如何|怎么|讲解|只听|演示给你|尚不|打听/;

// 正文和变量表都需要知道此次施展的技法。这里仅选择上下文，实际成长另查完成证据。
export function usesTechnique(text: string, name: string, profession: string) {
  return !!name && /医术|医师|鉴定|鉴宝|侦查|侦察|勘察/.test(profession) && text.includes(name) &&
    /使用|运用|施展|发动|施用|借助|采用|用[「“《【『]?「本方」/.test(text.replaceAll(name, '「本方」'));
}

export function practicedRecipe(story: string, name: string, profession: string, onlyRecipe = false) {
  if (!name || !story.trim() || (!onlyRecipe && !story.includes(name))) return false;
  // 每个动作单独判断。药品的「使用」指消耗成品，使用配方或技法才是练习。
  const clauses = story.split(/[。！？；，,;\n]|(?:但|然后|随后|接着|转而)(?=又|再|我|你|重新)/);
  return clauses.some(clause => {
    if (!clause.includes(name)) {
      if (!onlyRecipe || notDone.test(clause) || passive.test(clause)) return false;
      // 续写可能只说「又做好了一份」，只在配方唯一时承接。
      return nextBatch.test(clause) || (!!profession && clause.includes(profession) &&
        work.test(clause.replaceAll(profession, '')));
    }
    const action = clause.replaceAll(name, '「本方」').replaceAll(profession, '');
    if (notDone.test(action) || passive.test(action)) return false;
    if (usesTechnique(clause, name, profession)) return true;
    if (/使用(?:了)?(?:一[瓶份颗支杯]|[「“《【『]?「本方」)/.test(action) && !/技法|手法|配方|药方|图纸|食谱/.test(action)) return false;
    if (work.test(action) || shortAction.test(action) || /完成了(?:一[次份瓶炉杯])?[「“《【『]?「本方」/.test(action)) return true;
    if (!/使用|用[「“《]?「本方」/.test(action)) return false;
    return /技法|手法|配方|药方|图纸|食谱/.test(action);
  });
}
