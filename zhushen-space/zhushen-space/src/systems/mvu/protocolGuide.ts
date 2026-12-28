export const factionRegistration = '仅本世界正文首次点名的新组织可 insert /势力/势力名，value 至少含同名的名称。组织简介写入“背景”，也可按已知信息填类型、地盘、首领、目标，不自创键。未展示的旧档和归档禁止重建。';

// 仅替代完整回合中重复的输出说明。各组规则、缺项核对和可解析的格式示例仍用原件。
export function compactOutputRules(json: boolean, brief: boolean, factionVisible: boolean): string[] {
  const rules = [
    json ? '只给一个 JSON 对象，唯一字段“更新”填 JSONPatch 数组。核实时间、允许的变化和事实。无变更写 {"更新":[]}。'
      : '末尾只给一个完整 UpdateVariable 块，不用代码围栏。Analysis 只写一句结果摘要，不超过 80 个英文单词，随后必须输出完整 JSONPatch 数组。无变更写 No changes. 且 JSONPatch 填 []。',
    'JSONPatch 按顺序执行，严格 JSON 数组，禁注释、重复键、尾逗号和多余键。insert 新增、replace 改已有值、delta 给已有数字加有符号的变化量，均只写 op、path、value。仅规则允许时可 remove 删除（仅 op、path）或 move 移动（仅 op、from、to）。',
    'JSON Pointer 用 / 分段，键内 ~ 转 ~0、/ 转 ~1，父路径须存在。只写允许的差异，锁定、只读、下划线开头字段禁写。遵守类型及上下限，越界会修正。数字用 JSON 数字，布尔用 true 或 false，文字用单行字符串。',
    '首次确认按组模板写全已知字段和子项，/- 每次插入一条完整记录，编号由系统分配。已有条目按原编号或键逐字段更新，如 delta /物品/I_B1_01/数量。勿照抄示例、编造秘密或资产。奖励、设施、交易和转交只结算一次，交易按整笔填写。',
    '主角身份写 /主角档案/身份。人物只用 /NPC，返场只 replace /NPC/原编号/在场 为 true。新人物逐人 insert /NPC/中文姓名，姓名与路径一致，身份用单一称谓，技能、天赋、物品数组均放在本人 value 内。' +
      (brief ? '' : '外观用动作|穿着|位置|身段|样貌，阶位末尾身份一致。等级用 Lv.1 等字符串，数量为正整数，消耗、冷却、伤害、属性加成、攻防、耐久、评分用字符串。'),
    '禁改 /世界/名称、/主角档案/生物强度、/杂项/_世界阶位、主角阶位及生命与法力上限。移动写 /世界/地点。时间推进才写 /世界/时间，沿用历法和日期，时刻为 HH:mm，禁倒退或只写时长。乐园中 /杂项/轮回历 与世界时间一致。',
  ];
  if (!factionVisible) rules.push(factionRegistration);
  return rules;
}
