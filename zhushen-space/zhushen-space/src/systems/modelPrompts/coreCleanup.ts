import { WORLD_SETTLEMENT_COT_RULE } from '../../promptRules';

// 只转换内置模板中的已知措辞。不能按 <…> 跨段删除，段内包含人物属性和校验规则。
const actorPhases = new Set(['playerEvolution', 'itemEvolution', 'itemRepair', 'faction', 'team', 'territory']);
const checkList = '【提交前核对】以下清单仅用于核实事实。只交最终指令，省略核对过程。';

export function cleanCoreInstructions(task: string, text: string, role: string) {
  if (role !== 'user' && role !== 'system') return text;
  const system = role === 'system';
  if (task === 'settlement' && system) {
    // 原有数值核验和模板仍生效，只收起内置的额外草稿格式。
    return text.replace(WORLD_SETTLEMENT_COT_RULE.trim(), () =>
      '【结算核验】逐项核对以下条件，最终只交约定的结算卡和触发模块。\n'
      + WORLD_SETTLEMENT_COT_RULE.replace(/^[\s\S]*?(?=^0\. \*\*回归校验)/m, ''))
      .replace('、且须在 <settle_cot> 写明原因，绝不无故上调**（与思维链步骤3口径一致）', '，绝不无故上调**');
  }
  const world = task === 'worldEvolution' || task === 'worldWithSummary';
  if (world && system) {
    text = text.replace(/^【杂项演化·强制思维链\(CoT\)铁则[^\n]*\n+<misc_cot> 必须按下列顺序推演[^\n]*/m, checkList)
      .replace(/^铁律：\*\*宁缺毋滥\*\*——把"为什么合理"的推演写在 <misc_cot> 里[^\n]*/m,
        '只结算本轮确证的变化，独立天气特效块按需保留。');
  }
  if (!actorPhases.has(task) && !world) return text;
  if (!system) {
    // 玩家原文在前，前端生成的阶段指令在末尾。历史 assistant 与示例不参与。
    const last = text.lastIndexOf('**先输出一个 <think>…</think> 思考块**，按');
    if (last < 0) return text;
    return text.slice(0, last) + text.slice(last)
      .replace(/^\*\*先输出一个 <think>…<\/think> 思考块\*\*，按(?:系统提示里的)?「(?:物品|主角|领地|冒险团|势力)演化思维链」[^。\n]*?；\*\*随后\*\*/, '')
      .replace('除 <think> / <state> / <upstore> 外', '除 <state> / <upstore> 外');
  }
  text = text.replace(/^【先想清楚再动手·(?:物品|主角|领地|冒险团|势力)演化思维链（强制）】输出任何 [^\n]*?先输出一个 <think>…<\/think> 块[^\n]*/gm, checkList);
  if (!world && task !== 'playerEvolution' && task !== 'itemEvolution' && task !== 'itemRepair') return text;
  return text
    .replace('1. 【强制】必须输出完整思维链<thinking>…</thinking>，不输出思维链的响应视为无效。', '1. 仅返回本阶段的结算指令。')
    .replace('先 `<think>` 自检再出指令块', '只交指令块')
    .replace('漏处理自检（必做，写入<thinking>）', '漏处理核对')
    .replaceAll('必须写入物品管理<thinking>', '仅作内部校验')
    .replace(/^- 在<thinking>(?:中必须显式输出一行|明确输出)“(?:出生年|标签分工)[^\n]*/gm, '')
    .replace(/^必须输出完整 .<thinking>\.\.\.<\/thinking>.，并按以下顺序写清楚：/gm, checkList)
    .replace(/^按上述九步思考后再输出指令；其中“数据完整性自检”[^\n]*/gm, '仅按规定的输出范围交付已核实的指令。')
    .replace(/^(?:以下是你必须遵循的思考步骤：|你必须执行以下思考步骤，不得遗漏：|<thinking>|<\/thinking>|------cot结束------)\s*$/gm, checkList)
    .replaceAll(checkList + '\n' + checkList, checkList);
}
