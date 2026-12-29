import type { NpcRecord } from '../store/npcStore';
import { availableNpc } from './npcEvolutionRoster';
import { npcProfessionLine } from './npcProfession';
import { parseSkeleton, type EntryResult } from './npcSettlement';
import { sanitizeEntryName } from './stateApply';
import { parseAllCharCommands, parseAllNpcCommands } from './stateParser';
import { castNames } from './mvu/castScene';
import { keyOf } from './mvu/castFields';
import { isPetLike, ownerOf } from './petEvolution';
import { usePetEvo } from '../store/petEvoStore';

type Roster = Record<string, NpcRecord>;

export function sceneInstruction(roster: Roster, focus?: string) {
  const names = Object.values(roster)
    .filter(r => availableNpc(r) && !r.isDead)
    .map(r => [r.id, r.name, ...(isPetLike(r) ? [r.npcTag, '主人' + ownerOf(r)] : []), r.onScene ? '在场' : '场外'].join(' '));
  const separate = usePetEvo.getState().settings.enabled ? Object.values(roster)
    .filter(r => isPetLike(r) && !r.archived && !r.isDead && r.frozenAt == null)
    .map(r => [r.id, castNames(r).join('/'), r.npcTag, '主人' + ownerOf(r)].join(' ')) : [];
  const next = 1 + Object.keys(roster).reduce((n, id) => /^C\d+$/.test(id) ? Math.max(n, Number(id.slice(1))) : n, 0);
  return [
    '【本次 NPC 演化同时核对场景】只认最新一轮实际发生的事。提及、回忆、通信、假设、预告、路人群像不算登场，未写到不等于离场。别名、外号要复用原编号。',
    '名册：' + (names.join('；') || '暂无') + '。next_available_npc_id=C' + next + '，新人物按此递增。',
    ...(separate.length ? ['独立演化的宠物和召唤物，只读核对，禁止重建或代写：' + separate.join('；') + '。'] : []),
    '同一角色只用一个编号。召唤师是职业，随从归人物。已认主、有名且长期保留的宠物或召唤物按归属登记 tag 和 ow。化形、改名、收服都沿用原编号，收服已有角色用 character.原编号.npcTag 与 character.原编号.owner 更新。临时召唤、一次性分身和无名群体只算技能效果，不建档、不发装备。',
    '在同一个 <state> 内每行一条。已有角色明确返回用 scene.C1 = enter，离开用 scene.C1 = exit。无变动省略。重要事迹可用 deed.C1 = 简短事实。',
    '首次真实在场且值得跟踪者用 npc.C编号 = {n:"中文姓名|性别",r:"阶位·Lv.N|身份",bs:"生物强度档",ty:"类型",tag:"身份标签"}。每人只建一次，在同一回复的 <upstore> 用相同编号补齐档案、技能等。不要编造无名编号或主角。',
    (focus ? '除进出与事迹外，档案和技能仅更新' + (focus === 'new' ? '本轮新人物' : focus + ' 和本轮新人物') + '。' : '') +
      '不另起 JSON，不在正文外添加解释。无变化保留空标签。',
  ].join('\n');
}

// 空标签是明确的“本轮无变化”。有内容却没有可识别指令时，不登记本轮已演化。
export function verifyNpcBlocks(reply: string) {
  for (const [block, tag, body] of reply.matchAll(/<(state|upstore|edit)\b(?![^>]*\/\s*>)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = body.trim();
    if (!text) continue;
    if (tag.toLowerCase() === 'state') {
      if (text.split(/\r?\n/).some(npcProfessionLine)) continue;
      if (!/\b(?:scene|deed|npc|character|loc|hp|mp|cr)\.[CG]\d+(?:\.[\w一-鿿]+)*\s*[+-]?=\s*\S|\b(?:partyLeave|leaveParty)\s*\(/.test(text)) {
        throw Error('NPC 的 <state> 中没有可识别的角色编号与赋值指令');
      }
    } else if (!parseAllNpcCommands(block).length && !parseAllCharCommands(block).length) {
      throw Error('NPC 的 <' + tag + '> 中没有可解析的档案或技能指令，请检查编号及 JSON 格式');
    }
  }
}

// 只接受正式指令块中的场景变化。回复期间新增的同号、新归档的角色和独立演化的宠物都不能被旧名单写回。
export function parseNpcScene(reply: string, before: Roster, live: Roster): EntryResult {
  const entries: NonNullable<EntryResult['entries']> = [], exits: { id: string }[] = [];
  const moves = new Map<string, string>(), deeds = new Map<string, string>(), declared = new Map<string, string>();
  const known = (id: string) => availableNpc(before[id]) && availableNpc(live[id]) && !before[id].isDead && !live[id].isDead &&
    before[id].name === live[id].name && before[id].ownerId === live[id].ownerId;
  const move = (id: string, action: string) => {
    if (!known(id) || before[id].onScene !== live[id].onScene) return;
    if (moves.has(id) && moves.get(id) !== action) throw Error(id + ' 的进场和离场指令互相矛盾');
    moves.set(id, action);
  };
  function add(id: string, raw: string, stateCommands?: string) {
    if (before[id] || live[id] || !/^[CG]\d+$/.test(id)) return;
    const name = sanitizeEntryName(raw.split('|')[0]);
    if (!name || !/[一-鿿]/.test(name)) throw Error(id + ' 建档缺少有效中文姓名');
    if (declared.has(id)) {
      if (declared.get(id) !== name) throw Error(id + ' 被分配给多个人物');
      return;
    }
    // 重复骨架后面的 add 仍指向弃用编号，不能让这些补列误触发第二次建档或阻断其他角色。
    declared.set(id, name);
    const key = keyOf(name);
    const matches = Object.values(live).filter(r => castNames(r).some(alias => keyOf(alias) === key));
    if (matches.length > 1) throw Error('同名人物有歧义，须用原编号返场');
    const same = matches[0];
    if (same) { move(same.id, 'enter'); return; }
    entries.push({ id, type: 'new', name: raw, stateCommands });
  }
  for (const [, block] of reply.matchAll(/<state\b(?![^>]*\/\s*>)[^>]*>([\s\S]*?)<\/state>/gi)) {
    const lines = block.replace(/npc\.[CG]\d+\s*=\s*\{[^{}]*\}/g, row => row.replace(/\r?\n/g, ' '));
    for (const raw of lines.split(/\r?\n/)) {
      const line = raw.trim().replace(/[;；]$/, '');
      if (!/^(?:scene|npc|deed)\./.test(line)) continue;
      const movement = /^scene\.([CG]\d+)\s*=\s*["']?(enter|exit)["']?[;；]?$/i.exec(line);
      const deed = /^deed\.([CG]\d+)\s*=\s*(.+)$/.exec(line);
      if (movement) move(movement[1], movement[2].toLowerCase());
      else if (deed) deeds.set(deed[1], deed[2].trim());
      else if (line.startsWith('npc.') && line.endsWith('}')) {
        const skeleton = parseSkeleton(line);
        if (!skeleton) throw Error('无法解析 NPC 新人物档案');
        add(skeleton.id, String(skeleton.short.n ?? ''), line);
      } else throw Error('NPC 场景指令格式有误，请检查编号、进出状态和建档字段');
    }
  }
  // 兼容仅用 add 编号列建档的旧预设。
  for (const cmd of parseAllNpcCommands(reply)) {
    if (cmd.type === 'de') move(cmd.id, 'exit');
    else {
      const name = cmd.payload?.['1'] ?? cmd.payload?.name;
      if (typeof name === 'string') add(cmd.id, name);
      else if (!before[cmd.id] && !live[cmd.id] && !declared.has(cmd.id)) throw Error(cmd.id + ' 没有对应的 NPC 档案或建档姓名');
    }
  }
  for (const [id, action] of moves) {
    if (action === 'enter') entries.push({ id, type: 'reentry' });
    else exits.push({ id });
  }
  const deedsUpdates = Object.fromEntries([...deeds].filter(([id]) => known(id) || entries.some(e => e.id === id)));
  return { entries, exits, deedsUpdates };
}
