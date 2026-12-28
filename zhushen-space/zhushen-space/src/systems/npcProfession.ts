import { canonProfName, sameProf, SUBPROF_TIERS, useCharacters } from '../store/characterStore';
import { useNpc } from '../store/npcStore';

// 内置 NPC 预设的短键。其他已知别名沿用角色仓库的归一规则。
const names = new Map(Object.entries({
  lockcraft: '巧手', oratory: '演说', firstaid: '急救', appraisal: '鉴定', stealth: '潜行',
  engineering: '工程学', sailing: '航海术', social: '社交', alchemy_potion: '药剂学', alchemy_bomb: '爆炸物学',
}));

/** 只读完整的一行。主角副职业仍由配方树控制，不能借 NPC 演化创建或修改。 */
export function npcProfessionLine(line: string) {
  const match = /^ca\.([CG]\d+)\.([a-zA-Z一-鿿][\w一-鿿]{0,47})(?:\.([pt]))?\s*([+-]?=)\s*(?:([一-鿿]+)\s*\/\s*)?([一-鿿]+|\d{1,2})\s*[;；]?$/.exec(line.trim());
  if (!match) return;
  const [, id, key, field, op, tier, value] = match;
  const name = names.get(key.toLowerCase()) ?? canonProfName(key);
  if (typeof name !== 'string' || !name) return;
  if (field === 't') {
    if (!tier && op === '=' && SUBPROF_TIERS.some(t => t === value)) return { id, key, name, tier: value, op };
    return;
  }
  if (!/^\d+$/.test(value)) return;
  if (field === 'p' ? !!tier : op !== '=' || !SUBPROF_TIERS.some(t => t === tier)) return;
  return { id, key, name, tier, op, progress: Number(value) };
}

export function applyNpcProfessions(reply: string, inScope: (id: string) => boolean) {
  let count = 0;
  for (const [, body] of reply.matchAll(/<state\b(?![^>]*\/\s*>)[^>]*>([\s\S]*?)<\/state>/gi)) {
    for (const line of body.split(/\r?\n/)) {
      const command = npcProfessionLine(line);
      if (!command || !inScope(command.id)) continue;
      const { id, key, name, tier, op, progress } = command;
      const npc = useNpc.getState().npcs[id];
      if (!npc || npc.isDead || npc.archived || npc.frozenAt != null) continue;
      const store = useCharacters.getState();
      const old = store.characters[id]?.subProfessions?.find(p => sameProf(p.name, name) || sameProf(p.name, key));
      const current = old?.progress ?? 0;
      if (!old && op === '-=') continue;
      // NPC 预设规定 99 为本档圆满，只有显式档位指令才晋级。
      const next = op === '=' ? progress ?? current : current + (op === '+=' ? 1 : -1) * progress!;
      store.addSubProfession(id, { name: old?.name ?? name, tier: tier ?? old?.tier ?? '新手', progress: Math.min(99, Math.max(0, next)) });
      count++;
    }
  }
  return count;
}
