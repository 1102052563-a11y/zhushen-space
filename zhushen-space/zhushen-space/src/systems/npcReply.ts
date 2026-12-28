import type { NpcRecord } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { completeEvolutionCommands, evolutionReply } from './evolutionRequest';
import { availableNpc } from './npcEvolutionRoster';
import { npcProfessionLine } from './npcProfession';
import { verifyNpcBlocks } from './npcScene';
import { repairEvolutionText, type RepairReporter } from './standardRepair';

export interface NpcReplyScope {
  before: Record<string, NpcRecord>;
  narrative: string;
  scene?: boolean;
  /** undefined 为整体演化，空串为只建新档。 */
  target?: string;
  batch?: readonly string[];
}

const call = /^(?:add(?:Skill|Trait|Talent|Deed|Memory|Title|Achievement)?|de(?:Skill|Trait|Talent|Title|Achievement)?|equipTitle)\s*[(（]/i;
const assignment = /^(?:scene|deed|npc|character|loc|hp|mp|cr)\.[CG]\d+(?:\.[\w一-鿿]+)*\s*[＋－+-]?[＝=]/;
const state = /^(?:partyLeave|leaveParty)\s*[(（]/;
const header = /^【(?:人物|角色|NPC)(?:变化|状态|更新|档案)?】[：:]?$/i;
const empty = /^(?:本轮)?(?:人物|NPC|角色)?(?:无变化|无变动|无需更新|没有变化)[。.]?$/i;
const unsafe = /[<>=＝{}"\\]|[A-Za-z_][\w.]*\s*[(（]|(?:示例|例如|假设|仅供参考|请勿执行|不要执行|禁止执行|example)/i;
const clean = (line: string) => line.trim().replace(/^(?:\\?[-*•]|\d+[.、])\s*/, '').trim();
const rank = /^(?:[一二三四五六七八九]阶|绝强|至强|巅峰至强|无上之境)$/;
const level = /^Lv\.?\s*(\d+)$/i;

// 只把带完整列的姓名卡或明确标注的状态行视为数据，不扫描正文中零散出现的人名、数字和伤势。
function tableRow(line: string) {
  const field = /^(?:(?:character|npc)\.)?([CG]\d+)\.(?:状态|status)\s*[:：=＝]\s*(.+)$/i.exec(line);
  if (field && !/^character\.[CG]\d+\.status\s*=\s*"/.test(line)) {
    const status = field[2].replace(/^["“‘'](.*)["”’']$/, '$1');
    if (status && !unsafe.test(status)) return { id: field[1].toUpperCase(), name: undefined, status };
  }
  if (unsafe.test(line)) return;
  const parts = line.replace(/^\||\|$/g, '').split(/[|｜]/).map(s => s.trim());
  const id = /^[CG]\d+$/.test(parts[0]) ? parts.shift()! : '';
  if (parts.length === 4 || parts.length === 5) {
    const [name, a, b, last, tail] = parts;
    const tier = rank.test(a) ? a : b;
    const lv = level.exec(tier === a ? b : a)?.[1];
    const pair = tail === undefined ? /^([^：:]+)[：:]\s*(.+)$/.exec(last) : ['', last, tail];
    if (/^[\p{Script=Han}·•]{2,24}$/u.test(name) && lv && rank.test(tier) && pair?.[1]?.trim() && pair[2]?.trim())
      return { id, name, realm: tier + '·Lv.' + lv + '|' + pair[1].trim(), status: pair[2].trim() };
  }
  const status = /^(?:NPC\s+)?(?:([CG]\d+)[\s:：|｜.]+)?(?:([\p{Script=Han}·•]{2,24})[\s:：|｜]+)?(?:当前)?状态\s*[：:|｜]\s*(.+)$/u.exec(line);
  if (status) return { id: status[1], name: status[2], status: status[3] };
}

// 只在一条独立 add 中转换无歧义的别名，不改动已有列或内嵌文本。
const aliases = new Map(Object.entries({
  姓名: '1', 性格: '3', 状态: '4', 当前状态: '4', status: '4', 对主角称呼: '7', 背景: '10', 内心想法: '12',
  关系: '13', 生图标签: '19', 当前动机: '27', 短期目标: '28', 长期目标: '29', 外观详情: '34',
}));
function columns(line: string, scope: NpcReplyScope, notes: Set<string>) {
  const match = /^add\(\s*"([CG]\d+)"\s*,\s*(\{.*\})\s*\)$/.exec(line);
  if (!match) return line;
  const [, id, source] = match;
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(source); } catch { return line; }
  const mapped = Object.keys(payload).filter(k => aliases.has(k));
  if (!mapped.length) return line;
  const name = String(payload.姓名 ?? payload['1'] ?? payload.name ?? '').split(/[|｜]/)[0].trim();
  if (name && scope.before[id]?.name && scope.before[id].name !== name) throw Error('NPC 姓名与原编号不符，未覆盖原档案');
  for (const k of mapped) {
    const key = aliases.get(k)!;
    if (typeof payload[k] !== 'string' || (key in payload && payload[key] !== payload[k]))
      throw Error('NPC 的 ' + k + ' 不是单一明确的文本列');
    payload[key] = payload[k];
    delete payload[k];
  }
  notes.add('已转换 ' + id + ' 的档案列名');
  return 'add("' + id + '",' + JSON.stringify(payload) + ')';
}

function translate(text: string, scope: NpcReplyScope, notes: Set<string>) {
  const { before, target, narrative } = scope;
  const roster = Object.values(before);
  const used = new Set([...Object.keys(before), ...(text.match(/\bC\d+\b/g) ?? [])]);
  let next = 1 + Math.max(0, ...Object.keys(before).filter(id => /^C\d{1,12}$/.test(id)).map(id => Number(id.slice(1))));
  const claims = new Map<string, string>();
  function convert(card: NonNullable<ReturnType<typeof tableRow>>) {
    const { name, status, realm } = card;
    if (name && (name === usePlayer.getState().profile.name || /^(?:主角|玩家|契约者|未知|姓名|路人|本人)$/.test(name))) return;
    const matches = name ? roster.filter(r => r.name === name) : [];
    if (matches.length > 1 && !card.id) return;
    let id = card.id || (name ? matches[0]?.id : target);
    const existing = id && before[id];
    if (existing) {
      if (!availableNpc(existing) || existing.isDead || (name && existing.name !== name) || (target !== undefined && id !== target)) return;
    } else {
      // 缺编号的新档只允许在有场景权限、正文点名的情况下建立。编号避让同一回复的正式指令。
      if (!scope.scene || !name || !realm || matches.length || !narrative.includes(name)) return;
      if (!id) {
        while (used.has('C' + next)) next++;
        id = 'C' + next++;
      }
      if (id.startsWith('G')) return;
      used.add(id);
    }
    if (!id) return;
    if (claims.has(id) || (name && [...claims.values()].includes(name))) throw Error('NPC 简表中同一人物有多条记录，无法确定目标');
    claims.set(id, name ?? '');
    // 既有角色的等级和身份只是列表展示，不能据此升级、改名或强制返场。
    const fields = existing ? { '4': status } : { '1': name, '2': realm, '4': status };
    notes.add('已将人物简表转为 ' + id + (existing ? ' 的状态更新' : ' 的姓名、身份和状态档案'));
    return 'add("' + id + '",' + JSON.stringify(fields) + ')';
  }

  const tagged = /<\/?(?:state|upstore|edit)\b/i.test(text);
  const wrapped = tagged ? text : '<upstore>' + text + '</upstore>';
  let skipped = 0, recognized = 0, skippedProfession = false;
  const normalized = wrapped.replace(/<(state|upstore)\s*>([^<>]*)<\/(state|upstore)\s*>/gi,
    (block, start: string, body: string, end: string) => {
      const tag = start.toLowerCase();
      const stay: string[] = [], moved: string[] = [], profiles: string[] = [], misc: string[] = [];
      let section = '', changed = false;
      const lines = body.split(/\r?\n/);
      // 保持完整的多行参数交给常规 JSON 解析器，不能把字符串片段转成指令。
      for (const raw of lines) {
        const line = clean(raw);
        if (!line) continue;
        if (empty.test(line)) { notes.add('已识别 NPC 无变化说明'); changed = true; recognized++; continue; }
        if (/^【[^】]+】[：:]?$/.test(line)) {
          section = header.test(line) ? 'npc' : 'other';
          misc.push(raw);
          continue;
        }
        const card = section !== 'other' && tableRow(line);
        if (card) {
          const command = convert(card);
          if (command) { profiles.push(command); recognized++; }
          else skipped++;
          changed = true;
          continue;
        }
        const profession = npcProfessionLine(line);
        if (/^ca\./.test(line)) {
          const id = profession?.id;
          if (!id || (before[id] ? (target !== undefined && id !== target) || !availableNpc(before[id]) || before[id].isDead : !scope.scene)) {
            if (/[<>{}()"\\]|[;；]\s*\S/.test(line)) throw Error('NPC 副职业指令混入其他内容，请逐行赋值');
            notes.add('未写入 ' + (id ? id + ' 的副职业，超出本次人物范围' : '副职业，ca 指令的角色、档位或进度无效') + '，原文见生成记录');
            skippedProfession = changed = true;
            continue;
          }
        }
        if (profession || call.test(line) || assignment.test(line) || state.test(line)) {
          const destination = call.test(line) ? 'upstore' : 'state';
          const updated = columns(line, scope, notes);
          if (updated !== line) changed = true;
          if (tag === destination) stay.push(updated === line ? raw : updated);
          else {
            moved.push(updated);
            changed = true;
            notes.add('已将 NPC 指令移回 <' + destination + '> 标签');
          }
          recognized++;
          continue;
        }
        misc.push(raw);
      }
      if (!changed && tag === end.toLowerCase() && !profiles.length) return block;
      if (misc.some(s => unsafe.test(s))) throw Error('NPC 更新中有不明确的指令、示例或未闭合参数');
      skipped += misc.filter(s => !header.test(clean(s))).length;
      if (tag !== end.toLowerCase()) {
        if (!stay.length && !moved.length && !profiles.length) return block;
        notes.add('已对齐 NPC 指令的起止标签');
      }
      const other = tag === 'state' ? 'upstore' : 'state';
      const emit = (key: string, values: string[]) => '<' + key + '>' + values.join('\n') + '</' + key + '>';
      return emit(tag, stay) + (moved.length ? emit(other, moved) : '') + (profiles.length ? emit('upstore', profiles) : '');
    });
  if (!recognized && skippedProfession) throw Error('NPC 副职业没有可写入的指令，请核对角色编号、档位及 0–99 的进度');
  if (!recognized && (skipped || !tagged)) throw Error('NPC 简表无法确定角色，请提供原编号、姓名及明确的状态');
  if (skipped) notes.add('有 ' + skipped + ' 行非人物资料或未匹配的摘要未写入，原文见生成记录');
  // 主角与 NPC 混合摘要中不执行装备、主角状态、时间等旁支信息。
  if (claims.size && tagged) return normalized.replace(/<(state|upstore)\s*>([^<>]+)<\/\1>/gi, (block, tag, body: string) => {
    if (!body.trim() || unsafe.test(body) || !body.split(/\r?\n/).every(s => !s.trim() ||
        /^(?:时间结算|任务期限|当前位置|身份伪装|语言载入|体力状态|精神能量|天赋|异常状态|主线任务|世界之源|【获得】|【转移】|【情报】)/.test(clean(s)))) return block;
    notes.add('NPC 阶段只处理人物资料，保留原始主角摘要供查看');
    return '<' + tag + '/>';
  });
  return normalized;
}

export function readNpcReply(reply: string, label: string, scope: NpcReplyScope, report: RepairReporter) {
  const formal = evolutionReply(reply, label, false);
  if (/<\/?(?:UpdateVariable|JSONPatch)\b/i.test(formal)) throw Error(label + '返回了 MVU 指令，常规模式不能混用');
  const notes = new Set<string>();
  const text = repairEvolutionText(formal, label, report);
  let normalized = scope.batch ? text.replace(/<npc\s+id\s*=\s*["']?([CG]\d+)["']?\s*>([\s\S]*?)<\/npc>/gi,
    (_, id, body) => '<npc id="' + id + '">' + translate(body, { ...scope, target: id }, notes) + '</npc>')
    : translate(text, scope, notes);
  if (scope.batch) {
    const start = normalized.search(/<npc\s/i), end = normalized.toLowerCase().lastIndexOf('</npc>');
    if (start >= 0 && end > start) {
      const outside = normalized.slice(0, start) + normalized.slice(end + 6);
      if (outside.trim() && !unsafe.test(outside) && !/\b[CG]\d+\b|\bNPC\s*[：:]/i.test(outside)) {
        notes.add('已分离 NPC 分段外的说明文字');
        normalized = normalized.slice(start, end + 6);
      }
    }
  }
  const result = completeEvolutionCommands(normalized, label, false, report);
  verifyNpcBlocks(result);
  if (notes.size) report([...notes]);
  return result;
}
