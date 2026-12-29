import type { ChatMessage } from '../chatMessage';
import { modules, type Group, type MvuIssue } from './settlementGroups';

// 错误可能带有旧回复、私密字段值或接口异常。只发送受控的定位信息和纠错要求。
const advice: [RegExp, string][] = [
  [/_EP上限/, '误填只读字段 _EP上限。上限由本地计算，不得写下划线字段。新 NPC 满能量省略 EP，非满只填当前 EP。'],
  [/_HP上限/, '误填只读字段 _HP上限。上限由本地计算，不得写下划线字段。新 NPC 满血省略 HP，非满只填当前 HP。'],
  [/超出所选范围/, '重算超出所选范围。逐条核对原操作数量、对象、路径和顺序，不得改变范围。'],
  [/已装备|已锁定.*槽位/, '物品误填已装备或锁定标记。只用与物品类型匹配的槽位表示穿戴，未穿戴时省略槽位。'],
  [/性格详情.*冲突|新人物.*性格详情/, '性格详情出现冲突。将有依据的描述合成一段，只写在附加信息的性格详情中，不在顶层重复。'],
  [/缺背景/, '首轮主角档案缺少背景。依正文补全入园来历，保留玩家原有设定。'],
  [/重复字段|字段重复/, '同一对象内出现重复字段。逐项核对，每个键只写一次。'],
  [/insert.*覆盖|已有键/, 'insert 试图覆盖已有字段。修改已有值用 replace，新增条目才用 insert。'],
  [/只读|保留字段|锁定/, '写入了只读、保留或锁定字段。不要回填系统列，不得改动锁定数据。'],
  [/父路径|路径不存在|无法读取字段|路径不正确/, '路径无法定位。对照变量表核实父路径、已有编号与追加位置，不要创建虚构路径。'],
  [/截止时间|开始时间|时限/, '任务时间不符合规则。核对开始时间和截止时间，跨日写明日期，截止时间必须晚于开始时间。'],
  [/世界名|入场|任务区域/, '世界或区域不一致。核对世界时间、地点和任务区域的归属。'],
  [/越界|超出范围|整数|数值范围/, '数值或类型不合规。核实原值、变化量、上限和字段要求。'],
  [/无效字段|缺少字段|缺背景|建档不完整|必填/, '字段缺失或名称不合法。核对该对象的必填项，只填写协议允许的字段。'],
  [/交易|收支|余额/, '交易或收支核对失败。逐项核对交易对象、数量、币种和金额，不能重复结算。'],
  [/截断|输出上限|未返回有效内容|接口.*超时/, '上次没有收到完整的更新。精简说明并确保所有操作和结束标记完整。'],
  [/更新块|不是合法 JSON|JSONPatch 数组|操作数组|结构化变量/, '上次更新结构未通过校验。按当前指定的输出格式返回完整内容，核对数组、引号和括号。'],
];

// 只回传协议内的路径片段，禁止把自由文本、原始报错或自定义键拼入提示。
const address = /^(?:NPC|宠物|世界|主角|主角档案|基础属性|杂项|任务|物品|装备|技能|天赋|经历|称号|势力|限时状态|名称|性别|状态|外观|身份|职业|时间|地点|天气|开始时间|截止时间|进度|记忆|附加信息|性格详情|HP|EP|真相|数量|槽位|[CG]\d{1,12}|T_\d{1,12}|-)$/;
function publicLocation(reason: string) {
  const path = reason.match(/(?:^|第\s*\d+\s*条\s+)(\/[^\s，。·]{1,180})/u)?.[1];
  if (!path) return '';
  const parts = [];
  for (const key of path.slice(1).split('/')) {
    if (!address.test(key)) break;
    parts.push(key);
  }
  return parts.length ? '/' + parts.join('/') : '';
}

type Floor = Pick<NonNullable<ChatMessage['mvu']>, 'pending' | 'issues'>;
function diagnostic(reason: string, issue?: MvuIssue) {
  if (typeof reason !== 'string') reason = '';
  const code = issue?.code ?? '';
  const section = /^MVU-\d{3}$/.test(code) && modules[Number(code.slice(4)) as Group];
  const number = reason.match(/第\s*([1-9]\d{0,5})\s*条/)?.[1];
  const indices = Array.isArray(issue?.indices) ? issue.indices.filter(i => Number.isSafeInteger(i) && i >= 0 && i < 999999).slice(0, 6) : [];
  const position = number || indices.map(i => i + 1).join('、');
  const where = [section ? code + ' ' + section : /NPC|新人物/.test(reason) ? 'NPC' : '',
    position ? '第' + position + '条' : '', publicLocation(reason)].filter(Boolean).join(' ');
  const hint = advice.find(([pattern]) => pattern.test(reason))?.[1] ??
    '上次未通过校验。按变量表和正文核对操作对象、路径、字段与取值。';
  return where ? where + ' · ' + hint : hint;
}

export function rerollFeedback(floor?: Floor, previous?: string, target?: MvuIssue) {
  const lines = new Set<string>();
  if (previous) lines.add(diagnostic(previous));
  if (target) lines.add(diagnostic(target.reason, target));
  else {
    for (const item of floor?.issues ?? []) {
      if (lines.size >= 6) break;
      lines.add(diagnostic(item.reason, item));
    }
    if (floor?.pending && !floor.issues?.length) lines.add(diagnostic(floor.pending));
  }
  if (!lines.size) return;
  return ['【本楼 MVU 重算纠错】上次出现以下错误，本次必须逐项修正，提交前自查，不得重复犯错。',
    ...lines, '序号仅用于定位上次的操作。以本次要求的范围、行动前变量和本轮正文为准，保留应有的更新，不要输出纠错说明。'].join('\n');
}
