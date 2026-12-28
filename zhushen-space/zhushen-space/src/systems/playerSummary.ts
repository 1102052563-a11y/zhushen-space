// 有些接口把几个阶段的内容合成一张状态栏。用世界时刻或跨模块清单识别，单段散文继续按原协议处理。
// 地点与外观已经过 standardRepair 的单行赋值转换，仍交由原来的主角指令校验器处理。
const reportLine = /^(时间结算|任务世界时间|世界时间|任务期限(?:（绝对时刻）|\(绝对时刻\))?|身份伪装|语言载入|体力状态|精神能量|异常状态|世界之源|天赋|主线任务|支线任务)(?:·[^：:|｜]+)?\s*[:：]\s*\S/;
const clock = /(?:^|[｜|])\s*(?:任务世界时间|世界时间)\s*[:：][^|｜]*\b(?:[01]?\d|2[0-3])[:：][0-5]\d(?:\D|$)/;
const unsafe = /[=＝<>\x60]|\b[a-zA-Z_]\w*\s*[(（]|示例|样例|举例|仅供参考|禁止执行|不要执行|抱歉|拒绝|example|sorry/i;

export function playerSummary(text: string) {
  const parts = /^<state\s*>([^<>]*)<\/state>\s*(?:<upstore\s*>([^<>]*)<\/upstore>)?$/i.exec(text);
  if (!parts) return;
  const fields: string[] = [], names: string[] = [];
  const omitted = new Set<string>();
  let absoluteTime = false;
  for (const raw of parts[1].split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const field = /^character\.B1\.(location|appearance)\s*=\s*"([^"\\]+)"$/.exec(line);
    if (field) {
      if (unsafe.test(field[2]) || /[|｜【】]|未知|未定|不详|无变化|待确认|可能|假设|计划前往|拟前往|^无$/.test(field[2])) return;
      fields.push(line);
      names.push(field[1] === 'location' ? '位置' : '外观');
      continue;
    }
    const label = reportLine.exec(line)?.[1];
    if (!label || unsafe.test(line)) return;
    absoluteTime ||= clock.test(line);
    omitted.add(label);
  }
  if (!fields.length) return;
  // 物品必须由物品阶段按编号入账。跨模块清单只标记来源，不拼进主角命令，更不按描述补写。
  let section = '', rows = 0, people = false, items = false;
  for (const raw of (parts[2] ?? '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^【(获得|转移|失去|消耗|装备|情报|人物|NPC)】$/.exec(line);
    if (heading) {
      if (section && !rows) return;
      section = heading[1];
      rows = 0;
      people ||= section === '人物' || section === 'NPC';
      items ||= /获得|转移|消耗|失去|装备/.test(section);
      omitted.add(section);
    } else {
      if (!section || !/^(?:\\?[-*•]|\d+[.、])\s+\S/.test(line) || unsafe.test(line)) return;
      rows++;
    }
  }
  if (section && !rows || !absoluteTime && !(people && items)) return;
  return {
    text: '<state>\n' + fields.join('\n') + '\n</state>',
    note: '从状态摘要提取主角' + names.join('、') + '。本阶段未执行' + [...omitted].join('、') + '，原始清单保留在生成记录中。',
  };
}
