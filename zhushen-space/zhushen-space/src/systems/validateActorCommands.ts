import { profileTextField } from './playerCommandFields';
import { normDim, normLevel } from './reputation';
import { resourceChange, scanCjkCurrencyUpdates } from './stateApply';
import { parseAllCharCommands, parseAllItemCommands, parseAllStateUpdates, parseStateBlock, parseStateNumber } from './stateParser';
import type { RepairReporter } from './standardRepair';

type Claim = (field: string, value: string) => boolean;
const embedded = /\b(?:addStatus|deStatus|add|repute)\s*\(|\bcharacter\.B\d+\.[\w.]+\s*[-+]?=|<\/?(?:(?:state|upstore|edit)\b|世界结算)/i;

// 旧预设把阶位、等级和身份放在同一列。只提取身份，绝不能把展示值当作升级凭据。
function normalizePlayerColumns(text: string, repair?: RepairReporter) {
  const fields = new Map<string, string>();
  for (const { key, value } of parseAllStateUpdates(text)) {
    const field = profileTextField(key);
    if (field) fields.set(field, String(value));
  }
  const notes = new Set<string>(), extra: string[] = [];
  const duplicate = (field: string, value: string) => {
    if (!fields.has(field)) return false;
    if (fields.get(field) !== value) throw Error('主角旧列与 ' + field + ' 赋值冲突，请按正文核对并只写一次');
    notes.add('合并旧列和档案中的相同 ' + field + ' 赋值');
    return true;
  };
  // NPC 的第 31 列只用于标记在战斗中。B1 的战斗由剧情流程管理，不写入档案。
  const combatNote = '忽略主角档案不使用的战斗开关，战斗状态由剧情流程管理';
  text = text.replace(/<state\s*>([\s\S]*?)<\/state>/gi, (block, body: string) => {
    const fixed = body.replace(/^[ \t]*character\.B1\.(?:battleState|inCombat)[ \t]*=[ \t]*(?:true|false)[ \t]*$/gm, () => {
      notes.add(combatNote);
      return '';
    });
    return fixed === body ? block : '<state>' + fixed + '</state>';
  });
  const normalized = text.replace(/<upstore\s*>([\s\S]*?)<\/upstore>/gi, (block, body: string) => {
    const fixed = body.replace(/^[ \t]*add\(([^\r\n]*)\)[ \t]*$/gm, (_raw, args: string) => {
      if (embedded.test(args)) throw Error('主角旧列 add 中混入了其他指令');
      const values = JSON.parse('[' + args + ']');
      const [id, data] = values;
      if (id !== 'B1' || values.length !== 2 || !data || typeof data !== 'object' || Array.isArray(data) || !Object.keys(data).length)
        throw Error('主角旧列需要 add("B1", {列号: "内容"})，只允许更新 B1');
      if (typeof data['31'] === 'boolean') {
        notes.add(combatNote);
        delete data['31'];
      }
      for (const k of Object.keys(data)) {
        if (!['2','4','10','16','19','imageTags','生图提示词'].includes(k))
          throw Error('主角 add 无法识别旧列「' + k.slice(0, 48) + '」。身份请用 character.B1.identity.role，旧列只写 4、10、16、19');
        if (typeof data[k] !== 'string' || k !== '4' && !data[k].trim()) throw Error('主角 add 第 ' + k + ' 列需要有效文本');
      }
      if ('2' in data) {
        const parts = data['2'].split(/[|｜]/).map((s: string) => s.trim());
        if (parts.length !== 2 || !/^(?:[一二三四五六七八九]阶|绝强|至强|巅峰至强|无上之境)(?:[·\s]*Lv\.?\s*\d+)?$/i.test(parts[0])
            || !parts[1] || /["\\\r\n<>]/.test(parts[1]))
          throw Error('主角 add 第 2 列身份不明确，请用 character.B1.identity.role = "当前身份"');
        if (!duplicate('identity', parts[1])) {
          fields.set('identity', parts[1]);
          extra.push('character.B1.identity.role = ' + JSON.stringify(parts[1]));
        }
        notes.add('从主角旧列 2 提取身份，忽略展示的阶位和等级');
        delete data['2'];
      }
      if (data['16'] && /[|｜]/.test(data['16'])) {
        const parts = data['16'].split(/[|｜]/).map((s: string) => s.trim());
        if (parts.length !== 5) throw Error('主角 add 第 16 列请按 动作|穿着|位置|身段|样貌 写五段，或用 character.B1.appearance 和 character.B1.location');
        if (parts[2] && duplicate('location', parts[2])) parts[2] = '';
        if (data['16'].includes('｜')) notes.add('统一第 16 列的全角分隔符');
        data['16'] = parts.join('|');
      }
      if (!Object.keys(data).length) return '';
      return 'add("B1",' + JSON.stringify(data) + ')';
    });
    return fixed === body ? block : '<upstore>' + fixed + '</upstore>';
  });
  if (notes.size) repair?.([...notes]);
  return normalized + (extra.length ? '\n<state>' + extra.join('\n') + '</state>' : '');
}

function playerState(line: string, claim: Claim) {
  const [u] = parseStateBlock(line);
  if (!u) return false;
  const { key, op, value } = u;
  const field = profileTextField(key);
  if (field) {
    if (op !== '=' || typeof value !== 'string' || embedded.test(value)) return false;
    if (!/=\s*"[^"]*"$/.test(line) && !(field === 'status' && /^(?:无状态|一切正常|正常|清空|无)$/.test(value))) return false;
    return claim('profile.' + field, value);
  }
  if (embedded.test(line.replace(/^[\w.]+\s*[-+]?=/, ''))) return false;
  const amount = parseStateNumber(value);
  if (/^(?:hp|mp|san)(?:\.B1)?$|^res\.(?:B1\.)?[\w-]+$/.test(key)) {
    const change = resourceChange(u);
    if (!change || change.full && !/^(?:hp\.B1|mp\.B1|res\.)/.test(key) || !key.includes('.') && amount == null) return false;
    return claim(key.replace(/^(hp|mp|san)\.B1$/, '$1').replace(/^res\.B1\./, 'res.'),
      change.full ? 'full' : change.op + change.amount);
  }
  if (amount == null) return false;
  if (/^rc\.B1\..+::.+$/.test(key)) return claim(key, op + amount);
  // 档案写入仍按行读取原文。拒绝将带单位、带引号或半截的数字按前缀入账。
  const literal = line.slice(line.indexOf('=') + 1).trim().replace(/\s*(?:#|\/\/).*$/, '');
  if (key === 'character.B1.level' && op === '=' && /^\d+$/.test(literal) && amount > 0
      || key === 'character.B1.worldSource' && /^\d+(?:\.\d+)?$/.test(literal)
      || /^character\.B1\.attrs\.(?:str|agi|con|int|cha|luck)$/.test(key) && /^-?\d+$/.test(literal)) {
    return claim(key, op + amount);
  }
  return false;
}

/** 这四类由 applyPlayerProfileCommands 直接消费，不在技能解析器的返回值内。 */
function profileCall(line: string, claim: Claim) {
  const match = /^(add|addStatus|deStatus|repute)\((.*)\)$/.exec(line);
  if (!match || embedded.test(match[2])) return false;
  const args = JSON.parse('[' + match[2] + ']');
  const [id, data, evidence] = args;
  if (match[1] === 'repute') {
    if (args.length !== 3 || !args.every((a: unknown) => typeof a === 'string' && a.trim() && !a.includes('"'))) return false;
    const dim = normDim(id);
    return !!dim && (/^[+-]\d+$/.test(data) || normLevel(data) != null) && claim('repute.' + dim, data + '|' + evidence);
  }
  if (args.length !== 2 || id !== 'B1') return false;
  if (match[1] === 'deStatus') return typeof data === 'string' && !!data.trim() && !data.includes('"') && claim('status.' + data.trim(), 'remove');
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;
  if (match[1] === 'addStatus') return typeof data.name === 'string' && !!data.name.trim() && claim('status.' + data.name.trim(), JSON.stringify(data));

  const keys = Object.keys(data);
  const columns: Record<string, string> = {
    '4': 'status', '10': 'background', '16': 'appearance', '19': 'imageTags', imageTags: 'imageTags', 生图提示词: 'imageTags',
  };
  if (!keys.length || keys.some(k => !Object.hasOwn(columns, k) || typeof data[k] !== 'string' || k !== '4' && !data[k].trim())) return false;
  for (const k of keys) {
    const parts = data[k].split('|').map((s: string) => s.trim());
    if (k === '16' && parts.length >= 5) {
      if (parts[2]) claim('profile.location', parts[2]);
      claim('profile.appearance', [parts[1], parts[3], parts[4]].filter(Boolean).join('；'));
    } else claim('profile.' + columns[k], data[k].trim());
  }
  return true;
}

function playerFunction(line: string, tag: string, claim: Claim) {
  if (tag === 'upstore' && /^(?:add|addStatus|deStatus|repute)\(/.test(line)) return profileCall(line, claim);
  if (embedded.test(line)) return false;
  const commands = parseAllCharCommands('<' + tag + '>' + line + '</' + tag + '>');
  if (commands.length !== 1) return false;
  const [cmd] = commands;
  if (cmd.charId !== 'B1' || cmd.raw.trim() !== line || !cmd.payload) return false;
  if (typeof cmd.payload === 'object' && !Object.keys(cmd.payload).length) return false;
  if (cmd.type === 'addDeed' || cmd.type === 'addMemory') {
    const data = cmd.payload as Record<string, unknown>;
    const value = typeof cmd.payload === 'string' ? cmd.payload
      : (cmd.type === 'addMemory' ? data.content : undefined) ?? data.description ?? data['2'];
    if (typeof value !== 'string' || !value.trim()) throw Error(cmd.type + ' 缺少文本字段 ' + (cmd.type === 'addMemory' ? 'content' : 'description'));
  }
  return claim('command.' + cmd.type + '.' + JSON.stringify(cmd.payload), 'once');
}

/** 返回给结算器的只有通过预检的块。不能让混入的清单、块外文字或另一角色的命令被正则再次执行。 */
export function validateActorCommands(text: string, label: string, repair?: RepairReporter) {
  const player = /主角/.test(label);
  if (player) text = normalizePlayerColumns(text, repair);
  const seen = new Map<string, string>();
  const claim: Claim = (key, value) => {
    if (seen.has(key)) {
      const reason = seen.get(key) === value ? '重复' : '冲突';
      throw Error(label + ' 的 ' + key.split('.{', 1)[0].slice(0, 60) + ' 存在' + reason + '，请合并为一次更新');
    }
    seen.set(key, value);
    return true;
  };
  const pattern = /<(state|upstore|edit)\s*(?:\/>|>([\s\S]*?)<\/\1>)/gi;
  const blocks = [...text.matchAll(pattern)];
  const rest = text.replace(pattern, '').trim();
  if (!blocks.length || rest && !/^(?:无变化[。.]?|(?:`{3}(?:xml|js|text)?\s*)+)$/i.test(rest))
    throw Error(label + ' 的标签外含有无法结算的内容，请只输出完整指令块');
  for (const [, name, body = ''] of blocks) {
    if (!body.trim()) continue;
    const tag = name.toLowerCase();
    // 单独验证跨行 XML，保留混排的物品函数参与逐行校验。
    const rows = !player && tag === 'upstore' ? body.replace(/<updateItem\b[^>]*>[\s\S]*?<\/updateItem>/gi, xml => {
      if (parseAllItemCommands('<upstore>' + xml + '</upstore>').length !== 1) throw Error(label + ' 的 XML 物品更新不完整');
      return '\n';
    }) : body;
    for (const [index, raw] of rows.split(/\r?\n/).entries()) {
      const line = raw.trim();
      if (!line) continue;
      const row = '<' + tag + '>' + line + '</' + tag + '>';
      const valid = tag === 'state'
        ? player ? playerState(line, claim) : scanCjkCurrencyUpdates(row).length === 1 || /^eq\.(?:B1|[CG]\d+)\s*=\s*[^:]+:[^:]+:\S+/.test(line)
        : player ? playerFunction(line, tag, claim) : parseAllItemCommands(row).length === 1;
      if (!valid) {
        const guide = player
          ? '主角只接受 B1 档案赋值和角色函数，位置请写 character.B1.location = "地点"，物品清单交给物品阶段'
          : '请使用物品函数、装备指令或钱包赋值';
        throw Error(label + ' 的 <' + tag + '> 第 ' + (index + 1) + ' 行没有可解析的更新指令。' + guide);
      }
    }
  }
  if (!rest) return text;
  repair?.(['去除指令块外的格式标记']);
  return blocks.map(([block]) => block).join('\n');
}
