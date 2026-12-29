import type { NpcRecord } from '../store/npcStore';

// 数量只用于展示，编辑、搜索、私信和战斗仍使用原姓名及编号。
function countSuffix({ enemyCount }: NpcRecord) {
  return enemyCount != null && Number.isSafeInteger(enemyCount) && enemyCount > 1 ? ' ×' + enemyCount : '';
}

export function npcLabel(npc: NpcRecord) {
  return (npc.name || npc.id) + countSuffix(npc);
}

export function NpcName({ npc }: { npc: NpcRecord }) {
  const count = countSuffix(npc);
  const name = npc.name || npc.id;
  if (!count) return <>{name}</>;
  // 窄屏只省略长名称，数量始终可见。
  return <span className="flex min-w-0" title={name + count}>
    <span className="truncate">{name}</span><span className="shrink-0 whitespace-pre">{count}</span>
  </span>;
}
