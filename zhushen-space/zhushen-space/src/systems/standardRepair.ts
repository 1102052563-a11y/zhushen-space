/** 仅用于常规变量。只解释完整的数据，不推断收支、目标、任务进度或角色关系。 */
import { profileTextField } from './playerCommandFields';
import { isVariableRefusal, variableRefusalReason } from './mvu/refusal';
import { transferCurrencyType } from './transferCurrency';

export type RepairReporter = (notes: string[]) => void;

const punctuation: Record<string, string> = {
  '（': '(', '）': ')', '｛': '{', '｝': '}', '［': '[', '］': ']', '：': ':', '，': ',', '；': ';',
};
const quotes: Record<string, string> = { '"': '"', "'": "'", '“': '”', '‘': '’', '＂': '＂' };
const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// 标点只在字符串之外转换。禁止补全未闭合的引号、数组、对象或缺值，也不执行 JS。
function decode(input: string, onObjectSemicolon?: () => void): unknown {
  let output = '', quote = '', start = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) {
        const body = input.slice(start, i);
        output += '"' + (quote === '"' ? body : body.replace(/\\.|"/g, v => v === '"' ? '\\"' : v === "\\'" ? "'" : v)) + '"';
        quote = '';
      }
    } else if (quotes[c]) {
      quote = quotes[c]; start = i + 1;
    } else {
      const ch = punctuation[c] ?? c;
      // 只认对象最后一个值与右花括号之间的单个分号，字段分隔、数组末尾和字符串内容不动。
      if (ch === ';' && onObjectSemicolon && /^\s*[}｝]/.test(input.slice(i + 1)) &&
          /(?:["\d}\]]|true|false|null)$/.test(output.trimEnd())) {
        onObjectSemicolon();
        continue;
      }
      if (ch === ',' && /^\s*[}\]｝］]/.test(input.slice(i + 1)) && !/[[{,]\s*$/.test(output)) continue;
      if (/[{\[,]/.test(ch)) {
        const key = /^\s*([\w$\p{Script=Han}-]+)\s*[:：]/u.exec(input.slice(i + 1));
        if (key) { output += ch + JSON.stringify(key[1]) + ':'; i += key[0].length; continue; }
      }
      output += ch;
    }
  }
  if (quote) throw Error('字符串未闭合');
  // 重复字段不能靠 JSON.parse 的“最后一个值覆盖”来决定数量与目标。
  const objects: Set<string>[] = [];
  for (const [token, key] of output.matchAll(/"((?:[^"\\]|\\.)*)"\s*:?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const field = JSON.parse('"' + key + '"');
      const scope = objects[objects.length - 1];
      if (!scope || unsafe.has(field) || scope.has(field)) throw Error('字段重复或受保护');
      scope.add(field);
    }
  }
  return JSON.parse(output, (_, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) throw Error('数值超出范围');
    return v;
  });
}

export function evolutionObject(text: string, report?: RepairReporter) {
  const data = decode(text);
  if (!plain(data)) throw Error('需要完整的 JSON 对象');
  try { JSON.parse(text); } catch { report?.(['规范 JSON 的键名、引号、全角标点或尾逗号']); }
  return data;
}

const items = 'createItem consumeItem destroyItem transferSpiritStones transferCurrency equipItem unequipItem updateItem updateItemQuantity transferItem';
const chars = 'addSkill deSkill addTrait deTrait addTalent deTalent addDeed addMemory addTitle deTitle equipTitle addAchievement deAchievement';
const prof = 'addSubProfession deSubProfession addRecipe deRecipe bumpSubProf bumpRecipe';
const quest = 'set add de ringAdvance setTask addTask updateTask';
const world = 'truths almanac almanacRemove canonPhase canonDivergence canonSuxiao canonEncounter canonChecklist contractors addWorldEvent updateWorldEvent deleteWorldEvent newEvent eventChain settleEvent setEvent eventRevealed addRumor rumorNode setRumor deleteRumor setEconomy';
const territory = 'unlockTerritory setTerritory addBuilding upgradeBuilding addTerritoryEffect addMember removeMember storeItem withdrawItem';
const team = 'establishTeam setTeam addTeamMember removeTeamMember addTeamPerk startAssessment resolveAssessment addTeamDeed';
function names(label: string) {
  const verbs = /杂项|世界/.test(label) ? quest + ' ' + world : /任务/.test(label) ? quest
    : /势力/.test(label) ? 'addFaction deFaction addDeed' : /领地/.test(label) ? territory
    : /冒险团/.test(label) ? team : /副职业/.test(label) ? prof : /物品/.test(label) ? items
    : /主角/.test(label) ? 'add addStatus deStatus repute ' + chars + ' ' + prof : /NPC|宠物/i.test(label) ? 'add de ' + chars
    : /正文/.test(label) ? [items, chars, prof, 'add de addFaction deFaction'].join(' ') : '';
  return new Map(verbs.split(' ').filter(Boolean).map(v => [v.toLowerCase(), v]));
}

// 常规主角预设有中英文两套字段说明。无名对象不能当成“未知天赋”写入，更不能让两条不同天赋合并。
function playerTalentFields(args: unknown[], notes: Set<string>) {
  const data = args[1];
  if (args.length !== 2 || args[0] !== 'B1' || !plain(data)) throw Error('主角天赋需要 B1 和一个天赋对象');
  const aliases: Record<string, string> = {
    名称: 'name', 天赋名: 'name', 天赋名称: 'name', 等级: 'level', 品级: 'rarity', 评级: 'rarity',
    类型: 'category', 类别: 'category', 来源: 'source', 效果: 'effect', 属性加成: 'attrBonus',
    描述: 'desc', 简描: 'desc', 备注: 'note',
  };
  for (const [key, field] of Object.entries(aliases)) {
    if (!Object.hasOwn(data, key)) continue;
    if (Object.hasOwn(data, field) && data[field] !== data[key]) throw Error('天赋字段冲突 ' + field);
    data[field] = data[key];
    delete data[key];
    notes.add('规范主角天赋字段 ' + field);
  }
  const name = data.name ?? data['0'];
  if (typeof name !== 'string' || !name.trim()) throw Error('缺少主角天赋名称 name');
  if (typeof data.level === 'number') data.level = String(data.level);
}

function itemFields(op: string, args: unknown[], notes: Set<string>) {
  const root = args[0];
  if (!plain(root) || args.length !== 1) throw Error('物品参数必须是单个对象');
  const money = op === 'transferCurrency' || op === 'transferSpiritStones';
  const move = op === 'transferItem';
  const stock = op === 'updateItemQuantity';
  const quantityKey = stock ? 'newQuantity' : 'quantity';
  const aliases: Record<string, string> = {
    持有人: 'owner', 所有者: 'owner', 物品名: 'name', 名称: 'name', 物品ID: 'itemId',
    物品: 'item', 分类: 'category', 类别: 'category', 品级: 'gradeDesc', 效果: 'effect',
    装备槽: 'equipSlot', 来源: 'origin', 数量: quantityKey, qty: quantityKey,
    ...(stock ? { quantity: 'newQuantity', 新数量: 'newQuantity' } : {}),
    ...(money || move ? { 转出: 'from', 转入: 'to', 发送方: 'from', 接收方: 'to', 原因: 'reason' } : {}),
    ...(money ? { 币种: 'type', 货币类型: 'type', currency: 'type', 金额: 'amount' } : {}),
    ...(move || op === 'consumeItem' ? { '5': 'quantity' } : {}),
  };
  for (const obj of [root, root.item ?? root['物品']]) {
    if (obj === undefined) continue;
    if (!plain(obj)) throw Error('物品字段不是对象');
    for (const [key, target] of Object.entries(aliases)) {
      if (!Object.hasOwn(obj, key)) continue;
      if (Object.hasOwn(obj, target) && obj[key] !== obj[target]) throw Error('同一物品字段存在冲突');
      obj[target] = obj[key]; delete obj[key];
      notes.add('将物品字段「' + key + '」统一为 ' + target);
    }
    for (const key of ['quantity', '5', 'newQuantity']) {
      const amount = obj[key];
      if (typeof amount === 'string' && /^\d{1,3}(?:,\d{3})+$/.test(amount)) {
        obj[key] = amount.replaceAll(',', '');
        notes.add('统一数量的千分位写法');
      }
    }
    if (obj.quantity != null && obj['5'] != null && String(obj.quantity) !== String(obj['5'])) throw Error('物品数量冲突');
    const count = obj.quantity ?? obj['5'];
    if ((op === 'createItem' || op === 'consumeItem') && count !== undefined &&
      (!/^\d+$/.test(String(count)) || !Number.isSafeInteger(Number(count)) || Number(count) <= 0)) throw Error('物品数量必须是正整数');
  }
  if (money) {
    if (root.from !== 'B1' && root.to !== 'B1' || root.from === root.to) throw Error('交易方向不明确，需用 from 或 to 指明 B1');
    if (root.type != null && root.grade != null && root.type !== root.grade) throw Error('交易币种冲突');
    if ((root.type ?? root.grade) == null || !transferCurrencyType(root.type, root.grade)) throw Error('币种缺失或无法确定');
    const amount = String(root.amount ?? '');
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(amount) || !Number.isSafeInteger(Number(amount.replaceAll(',', ''))) ||
      Number(amount.replaceAll(',', '')) <= 0 || root.quantity != null) throw Error('交易金额不明确或无效');
    if (Object.keys(root).some(k => !['from','to','type','grade','reason','note','amount'].includes(k))) throw Error('交易含未识别的字段');
    return;
  }
  if (root.owner != null && !/^(?:B1|[CG]\d+)$/.test(String(root.owner))) throw Error('持有人编号不明确');
  if (stock || op === 'updateItem') {
    if (root.owner != null && root.owner !== 'B1') throw Error('不支持通过该指令更新其他人的背包');
    if (stock) {
      const n = root.newQuantity;
      if (!/^\d+$/.test(String(n)) || !Number.isSafeInteger(Number(n)) || Number(n) <= 0 || root.delta != null)
        throw Error('修改库存需要明确给出正整数 newQuantity');
      root.newQuantity = Number(n);
    }
  }
  if (op === 'destroyItem' && (root.quantity != null || root['5'] != null)) throw Error('按数量消耗请用 consumeItem，不能销毁整堆');
  if (op === 'consumeItem' || move) {
    if (root.amount != null || root.count != null || root.newQuantity != null || root.delta != null) throw Error('消耗或移交需指定 quantity');
    if (root.quantity != null) root.quantity = Number(root.quantity);
    if (move && (!root.from || root.to === undefined || root.from === root.to)) throw Error('移交需要明确的 from 和 to');
  }
  if (op !== 'createItem' && ![root.itemId,root.itemName,root.name,root['1']].some(n => typeof n === 'string' && n.trim()))
    throw Error('缺少物品编号或名称');
  if (op === 'createItem') {
    const item = plain(root.item) ? root.item : root;
    if (![item.name,item['1']].some(n => typeof n === 'string' && n.trim())) throw Error('缺少物品名称');
    if (item.owner != null && !/^(?:B1|[CG]\d+)$/.test(String(item.owner))) throw Error('物品持有人编号不明确');
  }
  if (op === 'createItem' && plain(root.item)) {
    if (root.owner && root.item.owner && root.owner !== root.item.owner) throw Error('物品持有人冲突');
    if (root.quantity != null) {
      const n = root.item.quantity ?? root.item['5'];
      if (n != null && String(n) !== String(root.quantity)) throw Error('物品内外数量冲突');
      if (n == null) { root.item.quantity = root.quantity; notes.add('将明确给出的数量移入 item'); }
      delete root.quantity;
    }
  }
}

const assign = /^([\w.\p{Script=Han}-]+?(?:::[\w.\p{Script=Han}-]+?)?)\s*([-+＋－]?)\s*[=＝]\s*(.+)$/u;
const call = /^([a-zA-Z]+)\s*[(（]/;
const stripList = (s: string) => s.trim().replace(/^(?:[-*•]|\d+[.、])\s+/, '').replace(/^\x60([^\x60]+)\x60$/, '$1');
const fence = /^\x60{3}(?:json|js|javascript|xml|html|text|plaintext|ts)?\s*\n([\s\S]*?)\n\s*\x60{3}$/i;
const tagRe = /<(\/?)(state|upstore|edit)\b[^<>]*>/gi;
function stateKey(key: string, label: string) {
  if (/杂项|世界/.test(label)) return /^timeLocation\.(?:worldTime|worldName|paradiseTime|weather)$/.test(key);
  if (/任务/.test(label)) return false;
  if (/势力/.test(label)) return /^faction\.F\d+\.\w+$/.test(key);
  if (/NPC|宠物/i.test(label)) return /^(?:npc|character|scene|deed|hp|mp|cr|loc)\.[CG]\d+(?:\.|$)/.test(key);
  if (/主角|物品/.test(label)) return /^(?:hp|mp|ep|exp|level|str|agi|int|cha|con|luck|status|character\.B1|currency|item|乐园币|魂币|灵魂钱币|技能点|黄金技能点)(?:\.|$)/.test(key);
  return false;
}

/** 一个完整调用可以跨行。只在字符串外寻找闭括号，拒绝把下一条指令当作本条的参数。 */
function closingParen(s: string, start: number) {
  let quote = '';
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (quotes[c]) quote = quotes[c];
    else if (c === ')' || c === '）') return i;
    else if (c === '(' || c === '（') return -2;
  }
  return -1;
}

// 只有带明确字段名的单行文本可以补引号。拒绝将一段状态栏、假设或多字段清单当成地点。
function playerAssignment(line: string, tagged: boolean, notes: Set<string>) {
  const text = line.replace(/^((?:hp|mp|ep|san)\.b1)(?=\s*[-+＋－]?[=＝])/i,
    key => key.toLowerCase().replace(/^ep/, 'mp').replace(/b1$/, 'B1'));
  if (text !== line) notes.add('统一 B1 资源字段');
  const match = /^((?:当前|主角)(?:位置|地点|外观)|character\.B1\.[\w.]+)\s*([:：=＝])\s*(.+)$/.exec(text);
  if (!match) return text;
  const [, key, separator, raw] = match;
  const alias = !key.startsWith('character.');
  if (!tagged && (alias || /[:：]/.test(separator))) return text;
  const field = alias ? 'character.B1.' + (key.endsWith('外观') ? 'appearance' : 'location') : key;
  if (!profileTextField(field)) return text;
  const value = raw.trim();
  let data: unknown;
  if (/^["'“‘＂]/.test(value)) {
    const literal = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|“[^”]*”|‘[^’]*’|＂[^＂]*＂)\s*(?:[;；,，]\s*)?(?:(?:#|\/\/).*)?$/.exec(value);
    if (!literal) throw Error('主角 ' + field + ' 引号未闭合或行尾混入其他内容');
    data = decode(literal[1]);
  } else {
    if (!/\.(?:location|appearance)$/.test(field) || /["'“”‘’＂=＝<>｜|【】\[\]{}#;；]|\/\/|[:：]|(?:未知|未定|不详|无变化|待确认|保持原样|^无$|^null$)/.test(value))
      return text;
    data = value;
  }
  if (typeof data !== 'string' || /["\\\r\n]/.test(data) || alias && (!data.trim() || /[｜|【】]/.test(data)))
    throw Error('主角 ' + field + ' 内容不明确，请逐行赋值');
  if (!alias && separator === '=' && value === JSON.stringify(data)) return text;
  notes.add('规范主角档案字段与字符串引号');
  return field + ' = ' + JSON.stringify(data);
}

function commands(body: string, label: string, tag: string, notes: Set<string>, strict: boolean): string | undefined {
  const allowed = names(label);
  const readArgument = (input: string, op: string, line: number) => decode(input, /主角|NPC|物品/i.test(label)
    ? () => notes.add('第 ' + (line + 1) + ' 行 ' + op + ' 已移除对象末尾多余的分号') : undefined);
  const rows: string[] = [];
  let count = 0;
  const source = tag === 'state' ? body.replace(/npc\.[CG]\d+\s*[=＝]\s*[{｛][^{}｛｝]*[}｝]/g,
    row => row.replace(/\r?\n/g, ' ')) : body;
  if (source !== body) notes.add('合并跨行 NPC 档案');
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const rawLine = stripList(lines[i]);
    const line = tag === 'state' && /主角/.test(label) ? playerAssignment(rawLine, !strict, notes) : rawLine;
    if (!line || /^(?:\/\/|#)/.test(line)) {
      if (strict && line) return;
      rows.push(line ? '' : lines[i]); continue;
    }
    const invoke = call.exec(line);
    const op = invoke && allowed.get(invoke[1].toLowerCase());
    if (op && invoke && tag === 'upstore') {
      const start = invoke[0].length;
      let stmt = line;
      const first = i;
      let close = closingParen(stmt, start);
      if (close === -1) {
        // 只拼接当前调用所需的行，避免对每一条命令反复复制整段回复。
        let last = i;
        while (last + 1 < lines.length && close === -1) {
          const next = lines[++last];
          stmt += '\n' + next;
          if (/[)）]/.test(next)) close = closingParen(stmt, start);
        }
      }
      if (close < 0) throw Error(label + '更新指令不完整，' + op + ' 参数未闭合');
      i += stmt.slice(0, close).split('\n').length - 1;
      const tail = stmt.slice(close + 1).split('\n', 1)[0].trim();
      if (tail && !/^[;；,，]?$/.test(tail)) {
        const more = tail.replace(/^[;；,，]\s*/, '');
        if (allowed.has(call.exec(more)?.[1].toLowerCase() ?? '') || (tag === 'upstore' && assign.test(more))) lines.splice(i + 1, 0, more);
        else if (strict || !/^(?:[;；]\s*)?(?:\/\/|#)/.test(tail)) throw Error(label + ' ' + op + ' 后有无法辨认的内容');
      }
      let args;
      try {
        args = readArgument('[' + stmt.slice(start, close) + ']', op, first);
        if (!Array.isArray(args) || !args.length) throw Error('缺少参数');
        if (/主角/.test(label) && (op === 'addTalent' || op === 'addTrait')) playerTalentFields(args, notes);
        if (items.split(' ').includes(op)) {
          // 正文旧协议允许省略入账方向。原本合法的英文 JSON 交还既有账本处理，修复不重新解释它。
          const legacy = /正文/.test(label) && (op === 'transferCurrency' || op === 'transferSpiritStones')
            && plain(args[0]) && Object.keys(args[0]).every(key => ['from','to','type','grade','amount','note','reason'].includes(key))
            && Object.hasOwn(args[0], 'amount') && !/[，：‘’“”｛｝]/.test(stmt.replace(/"(?:[^"\\]|\\.)*"/g, ''));
          if (!legacy) itemFields(op, args, notes);
        }
      } catch (error) {
        const reason = error instanceof SyntaxError ? 'JSON 不完整或缺值' : (error as Error).message;
        throw Error(label + ' 第 ' + (first + 1) + ' 行 ' + op + ' 没有可解析的参数，' + reason);
      }
      const fixed = op + '(' + args.map(arg => JSON.stringify(arg)).join(',') + ')';
      if (args.some(arg => JSON.stringify(arg).match(/(?:\b(?:de|add|createItem|consumeItem|destroyItem|transferCurrency|transferItem|addSkill|addTalent)\s*\(|<\/?(?:state|upstore|edit)\b)/i)))
        throw Error(label + ' 的 ' + op + ' 参数包含其他指令，请分行输出');
      // 旧解析器对某些拼写很宽松。已经可读的单行标准调用尽量保留原样。
      const original = lines[first].trim();
      let valid = original.startsWith(op + '(') && original.endsWith(')') && first === i && !/\(\s|\s\)$/.test(original);
      try { if (valid) valid = JSON.stringify(JSON.parse('[' + original.slice(op.length + 1, -1) + ']')) === JSON.stringify(args); }
      catch { valid = false; }
      if (!valid) notes.add('规范 ' + op + ' 的参数、标点或分行');
      rows.push(valid ? lines[first] : fixed);
      count++; continue;
    }
    const match = assign.exec(line);
    if (match && (tag === 'state' || (/杂项|世界/.test(label) && tag === 'upstore'))) {
      const [, key, sign, value] = match;
      if (strict && !stateKey(key, label)) return;
      const operator = sign.replace('＋', '+').replace('－', '-') + '=';
      let v = value.trim();
      if (/^scene\.[CG]\d+$/.test(key)) {
        const action = v.replace(/^["“'](.*)["”']$/, '$1');
        if (/^(?:登场|入场|在场|进场|enter)$/i.test(action)) v = 'enter';
        if (/^(?:离开|离场|退场|exit)$/i.test(action)) v = 'exit';
      } else if (/^npc\.[CG]\d+$/.test(key) && /^[{｛]/.test(v)) {
        try { v = JSON.stringify(readArgument(v, key, i)); }
        catch { throw Error(label + ' 的 ' + key + ' 建档对象不完整'); }
      } else if (key.startsWith('timeLocation.') && /^[“‘'＂]/.test(v)) {
        try { v = JSON.stringify(decode(v)); }
        catch { throw Error(label + ' 的 ' + key + ' 引号不完整'); }
      }
      if (strict && (!v || /^["“'‘]/.test(v) && !/["”'’]$/.test(v))) return;
      const changed = line !== lines[i].trim() || v !== value.trim() || !line.slice(key.length).trimStart().startsWith(operator);
      if (changed) notes.add('统一赋值符号、场景动作或档案格式');
      rows.push(changed ? key + ' ' + operator + ' ' + v : lines[i]);
      count++; continue;
    }
    if (strict) return;
    if (/物品/.test(label) && tag === 'upstore' && !/<updateItem\b/i.test(body))
      throw Error(label + ' 第 ' + (i + 1) + ' 行没有可解析的物品指令');
    rows.push(lines[i]);
  }
  return strict && !count ? undefined : rows.join('\n');
}

/** 复制 Markdown 产生的转义只在行边界处理。内容须已构成完整独立的指令块，不能再补缺失的标签。 */
function copiedCommands(source: string, label: string, notes: Set<string>) {
  if (/正文/.test(label) || !/<\/?(?:state|upstore|edit)\b/i.test(source)) return source;
  const clean = source
    .replace(/^[ \t]*(?:&#x20;[ \t]*)+/gmi, indent => indent.replace(/&#x20;/gi, ' '))
    .replace(/^([ \t]*)\\(?=<\/?(?:state|upstore|edit)\s*\/?>)/gmi, '$1')
    .replace(/(?<!\\)\\[ \t]*(?=\r?\n)/g, '')
    .replace(/(>)\\$/, '$1');
  if (clean === source) return source;
  let position = 0, open = '';
  for (const tag of clean.matchAll(/<(\/?)(state|upstore|edit)\s*(\/?)>/gi)) {
    const between = clean.slice(position, tag.index);
    const name = tag[2].toLowerCase();
    if ((!open && between.trim()) || (tag[1] ? open !== name || tag[3] : open)
        || /^\s*(?:(?:\/\/|#)[^\r\n]*)?(?:示例|例如|样例|仅供参考|不要执行|禁止执行|example)/im.test(between))
      throw Error(label + ' 的复制内容包含说明、示例或错位的指令标签');
    open = tag[1] || tag[3] ? '' : name;
    position = tag.index! + tag[0].length;
  }
  if (open || !position || clean.slice(position).trim()) throw Error(label + ' 的复制内容缺少完整标签或包含额外文字');
  notes.add('还原复制时转义的标签、换行或缩进');
  return clean;
}

export function repairEvolutionText(text: string, label: string, report?: RepairReporter): string {
  if (!text || /<\/?(?:think|thought|thinking|analysis|reasoning|\w+_cot|UpdateVariable|JSONPatch)\b/i.test(text)) return text;
  const notes = new Set<string>();
  const source = copiedCommands(text.trim().replace(fence, '$1').trim(), label, notes);
  let result = source.replace(/[<＜]\s*([/／]?)\s*(state|upstore|edit)\s*([/／]?)\s*[>＞]/gi,
    (raw, end, key, slash) => {
      const tag = '<' + (end ? '/' : '') + key + (slash ? '/' : '') + '>';
      if (tag !== raw) notes.add('规范指令标签');
      return tag;
    });
  const tags = Array.from(result.matchAll(tagRe));
  if (!/正文/.test(label)) {
    if (isVariableRefusal(result)) throw Error(variableRefusalReason);
    const before = tags.length && !tags[0][1] ? result.slice(0, tags[0].index).trim() : result.split('\n')[0];
    if (/示例|例子|例如|假设|样例|不要执行|禁止执行|无法|不能确认|拒绝|抱歉|example|sorry|cannot|can't/i.test(before) && !call.test(stripList(before)) && !assign.test(stripList(before)))
      throw Error(label + '回复含有示例或拒答说明，未执行指令');
  }
  if (!tags.length) {
    if (/[<＜][\/／]?[a-z]/i.test(result) || /正文/.test(label)) return text;
    const lines = result.split('\n').map(stripList).filter(Boolean);
    if (/物品/.test(label) && lines.every(s => /^(?:item\.(?:add|set|use|del|equip|unequip|move)|cur\.(?:add|sub))\s+(?![=＝])\S/.test(s))) {
      report?.(['为物品短指令补上 <edit> 标签']);
      return '<edit>' + lines.join('\n') + '</edit>';
    }
    const tag = /杂项|任务|世界/.test(label) || call.test(lines[0] ?? '') ? 'upstore' : 'state';
    const body = commands(result, label, tag, notes, true);
    if (body == null) return text;
    result = '<' + tag + '>' + body + '</' + tag + '>';
    notes.add('为独立指令补上 <' + tag + '> 标签');
  } else if (tags.length === 1 && !/\/>$/.test(tags[0][0]) && !/正文/.test(label)) {
    const [token, end, name] = tags[0];
    const tag = name.toLowerCase();
    // 不依据缺尾的数值猜测是否截断。单组函数调用的右括号可以证明参数已经结束。
    if ((end ? result.endsWith(token) : result.startsWith(token) && tag === 'upstore' && /[)）][;；]?$/.test(result)) && tag !== 'edit') {
      const body = commands(end ? result.slice(0, -token.length) : result.slice(token.length), label, tag, notes, true);
      if (body != null) {
        result = '<' + tag + '>' + body + '</' + tag + '>';
        notes.add('补齐单个缺失的 ' + tag + ' 标签');
      }
    }
  } else {
    result = result.replace(/(<(state|upstore)\b(?![^>]*\/\s*>)[^<>]*>)([\s\S]*?)(<\/\2>)/gi, (raw, open, name, inner, close) => {
      const tag = name.toLowerCase();
      if (/<\/?(?:state|upstore|edit)\b/i.test(inner)) return raw;
      const body = fence.test(inner.trim()) ? inner.trim().replace(fence, '$1') : inner;
      const fixed = commands(body, label, tag, notes, false);
      return open + (fixed ?? body) + close;
    });
  }
  if (result === text) return text;
  if (/\x60{3}/.test(text) && !result.includes('\x60\x60\x60')) notes.add('去掉指令外的 Markdown 围栏');
  if (notes.size) report?.([...notes]);
  return result;
}
