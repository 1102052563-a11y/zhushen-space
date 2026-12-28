// 老存档的经历只有时间、地点和描述。只选出可识别的转折，原时间线留在角色面板。
const marked = /^(?:【(?:重要|重大|关键)(?:经历|事件|转折)?】|\[(?:重要|重大|关键)\]|(?:重要|重大|关键)(?:经历|事件|转折)?[:：])\s*(?=\S)/u;
const milestones = [
  /(?:主线|隐藏任务|关键任务|最终任务).{0,12}(?:完成|失败|达成|结算|终结)|(?:完成|达成|接下|接取|失败|放弃|终结).{0,12}(?:主线|隐藏任务|关键任务|最终任务)|通关|首次进入.{0,12}(?:世界|乐园)/u,
  /晋升|晋阶|进阶为|突破(?:了)?(?:瓶颈|境界|极限|第?[一二三四五六七八九十\d]+阶)|觉醒|转职|(?:获得|继承).{0,12}传承|成为.{0,12}(?:契约者|猎杀者|首领|领袖|继承人)|永久(?:失去|获得|损失|改变)/u,
  /(?:签订|解除|缔结|达成).{0,12}(?:契约|盟约|同盟|协议|誓约)|结盟|决裂|背叛|拜师|成婚|结为|牺牲|战死|阵亡|死亡|复活|重生|濒死|舍命|重伤|救下|救出|救回|拯救|解救/u,
  /(?:击败|击杀|斩杀|消灭).{0,14}(?:首领|领主|魁首|仇敌|强敌|首脑|头目|魔王|BOSS)|攻陷|覆灭|摧毁.{0,12}(?:核心|总部|据点|基地)/iu,
  /(?:发现|揭开|揭露|查明|得知|获知).{0,14}(?:真相|身世|身份|阴谋|秘密)|(?:获得|找到|取得|夺得).{0,10}(?:关键|核心)(?:线索|证据|道具|物品)/u,
  /\b(?:rescued|awakened|betrayed|died|resurrected|promoted|milestone)\b/iu,
];

export function isImportantDeed(description: unknown): boolean {
  if (typeof description !== 'string') return false;
  const text = description.trim();
  if (marked.test(text)) return true;
  return text.split(/[。！？；，\n]/u).some(part =>
    !/(?:即将|打算|计划|准备|试图|希望|也许|或许|如果|可能|尚未|并未|没有|差点|尝试)/u.test(part) &&
    milestones.some(pattern => pattern.test(part)));
}

export function deedKey(description: string): string {
  return description.trim().replace(marked, '').normalize('NFKC').replace(/[\s。.!！?？]+/gu, '');
}

/** 同时适用于人物原档、MVU 快照和老档回放。按写入次序去重，最近的版本优先。 */
export function importantDeeds<T>(rows: readonly T[], limit = 3): T[] {
  const chosen: T[] = [];
  const seen = new Set<string>();
  if (!Array.isArray(rows)) return chosen;
  for (let i = rows.length - 1; i >= 0 && chosen.length < Math.min(3, limit); i--) {
    const row = rows[i];
    const description = typeof row === 'string' ? row : row?.描述 ?? row?.description;
    if (typeof description !== 'string' || !isImportantDeed(description)) continue;
    const key = deedKey(description);
    if (seen.has(key)) continue;
    seen.add(key);
    chosen.push(row);
  }
  return chosen.reverse();
}
