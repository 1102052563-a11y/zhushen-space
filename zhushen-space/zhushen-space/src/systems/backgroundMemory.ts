import { generationScope } from './generationDiagnostics';
import { useCharacters, type CharMemory, type MemoryEntry } from '../store/characterStore';
import type { MemorySettings } from '../store/memoryStore';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { parseEntryJson } from './evolutionRequest';
import { TIER_CAP } from './memoryTiers';

type CompressionTarget = CharMemory & { id: string; name: string; bio: string };
type Limits = Pick<MemorySettings, 'shortTermKeep' | 'longTermKeep'>;
type Current = () => boolean;

// 模型返回的是整层替换值。畸形条目不能过滤成空数组后覆盖旧记忆。
function readLayer(entries: unknown, keep: number, original: MemoryEntry[]): MemoryEntry[] | null {
  if (entries === undefined) return original;
  if (!Array.isArray(entries)) return null;
  const layer: MemoryEntry[] = [];
  for (const e of entries.slice(0, keep)) {
    if (typeof e?.content !== 'string' || !e.content.trim()) return null;
    layer.push({ time: String(e.time ?? ''), location: String(e.location ?? ''), content: e.content.trim() });
  }
  return layer;
}

// 正常推进允许新记忆追加在末尾，不能把等待期间删除、手改或已由另一轮压缩的内容写回去。
// appendMemory 保留原条目引用，故可直接核对提交请求时使用的条目。
function sameEntries(previous: MemoryEntry[] = [], now: MemoryEntry[] = []) {
  return previous.length === now.length && previous.every((entry, i) => entry === now[i]);
}

export async function applyMemoryCompression(
  current: Current,
  targets: CompressionTarget[],
  limits: Limits,
  request: () => Promise<{ content: string }>,
) {
  if (!current()) return;
  const responseCheck = generationScope();
  const { content: reply } = responseCheck.watch(await request());
  if (!current()) return;
  const results = parseEntryJson(reply)?.results;
  if (!results || typeof results !== 'object' || Array.isArray(results)) {
    responseCheck.fail('未解析到有效的生平压缩结果，缺少 results 对象');
    console.warn('[Memory] 未解析到有效的压缩结果');
    return;
  }

  // 按请求的角色名单写回，联机来宾的主角压缩绝不能更新房主的 NPC。
  for (const target of targets) {
    if (!current()) return;
    const { id } = target;
    const result = results[id];
    if (!result || typeof result !== 'object' || Array.isArray(result)) continue;
    const chars = useCharacters.getState();
    const memory = chars.characters[id]?.memory;
    if (!memory || !sameEntries(target.longTerm, memory.longTerm) || !sameEntries(target.core, memory.core)) continue;
    const liveShort = memory.shortTerm ?? [];
    if (!target.shortTerm.every((entry, i) => entry === liveShort[i])) continue;
    const player = /^B\d+$/.test(id);
    const npc = useNpc.getState().npcs[id];
    if (!player && (npc?.frozenAt || npc?.archived || (npc?.name ?? id) !== target.name)) continue;

    const shortTerm = readLayer(result.shortTerm, limits.shortTermKeep, target.shortTerm);
    const longTerm = readLayer(result.longTerm, limits.longTermKeep, target.longTerm);
    const core = readLayer(result.core, TIER_CAP.core, target.core ?? []);
    if (!shortTerm || !longTerm || !core) continue;
    if (result.shortTerm !== undefined || result.longTerm !== undefined || result.core !== undefined) {
      chars.setMemory(id, {
        shortTerm: [...shortTerm, ...liveShort.slice(target.shortTerm.length)],
        longTerm, core: core.length ? core : memory.core ?? [],
      });
    }
    if (!current()) return;
    const bio = typeof result.bio === 'string' ? result.bio.trim() : '';
    if (bio && player && usePlayer.getState().profile.background === target.bio) {
      usePlayer.getState().setBackground(bio);
    } else if (bio && !player) {
      const live = useNpc.getState().npcs[id];
      if (live && live.name === target.name && live.background === target.bio) {
        useNpc.getState().upsertNpc(id, { background: bio });
      }
    }
    console.log(`[Memory] ${id} 压缩完成：short ${shortTerm.length} / long ${longTerm.length}`);
  }
}
