import type { TextGenPreset } from '../store/settingsStore';

// 只协调明确的正文篇幅目标。保留预设原件、示例、宏、字数校验及附加模块的独立要求。
const lengthTarget = /^(\s*)每回合小说正文目标\s*\d{3,5}\s*(?:至|到|~|～|—|-)\s*\d{3,5}\s*字[，,。]/;

export function presetForPace(preset: TextGenPreset | undefined, compact: boolean) {
  if (!compact || !preset) return preset;
  return {
    ...preset,
    entries: preset.entries.map(entry => {
      if (!entry.enabled || entry.marker || entry.role !== 'system' || !entry.content) return entry;
      const content = entry.content.replace(lengthTarget, '$1小说篇幅按紧凑叙事要求执行。');
      return content === entry.content ? entry : { ...entry, content };
    }),
  };
}

/** 只指导正文。在单独更新变量、结算或其他检查阶段不截短任何返回值。 */
export function playerPace(turn: number, compact: boolean, input = '', previous = '') {
  const parts = [
    '【行动边界】玩家只做了最后一条输入中明确选择的事。写环境变化、他人反应和检定结果。未经授权，不补写主角的新台词、意愿、出价、消费、抵押、接单、立约、动手或离场。需要下一步选择时停笔，候选不计入正文事实和变量。强制惩罚、战损与已选行动的代价照常生效。',
    '同行直接推进目标，省略队内记名、费用分摊、分成与战利品比例的磋商。商贩给出固定明价即可，省去试底价和讨价还价。不要安排这类对话、待办、检定或后续选项。失败只改变环境或对方的反应，不能倒推主角曾主动提出新条件。',
    '已放行或解决的阻碍不换地点重来。略过例行路程，直接写到行动成果、约定的时段或有新原因的新抉择。失败也要改变处境。',
  ];
  if (turn === 1) parts.push('开局只演到首个可行动场景。保留建角已选内容，不替玩家购置物品、借款、组队、接下可选任务或前往下一地点。');
  else {
    const action = input.split(/\n(?:【(?:检定|本轮判定|骰点|D20|行动检定|场外)|<dice\b)/i)[0].slice(0,1800);
    if (/只(?:是)?(?:问|看看?|听|查|想了解|验|询|确认|核对)|询价|问价|先不|暂不|不(?:同意|签|买|卖|承诺|成交|接单|表态|决定|报价|接下|付款|动手|跟随)|让.{0,10}先(?:报|说)/.test(action)) {
      parts.push('【本轮限制】先回答问题，遵守玩家明示的停止点。询问、观察、试探不代表授权，禁止把未选方案落到账本、任务、队伍或关系中。');
    }
    if (/已放行|放行了|准予通行|检查完毕|核验通过|通过(?:了)?(?:检查|关卡|哨卡|安检)|(?:车|船).{0,8}(?:开动|驶离|出发)|手续(?:已经?)?(?:办完|齐全)|交易完成|钱货两清|已结清/.test(previous.slice(-2200)) &&
        /前往|继续|抵达|出发|上车|登船|赶路|按原|按计划|去往|下一站|赶往|回去|动身|抵达/.test(action))
      parts.push('上一段流程已经结束。本轮直接推进到目的地或具体的新变化，跳过重复盘查、手续与账目。');
  }
  if (compact) parts.push('【紧凑叙事】小说正文目标 800 至 1200 字，简单行动可更短，不必凑字。略去复述、重复盘点和无关视角。篇幅以本回合玩家明示为先，其次为玩家前置提示词，再按本条覆盖预设的篇幅要求。行动选项、数据、判定和结算按当前模式完整输出，均不计入字数。');
  return parts.join('\n');
}
