// 仅迁移游戏本地状态。不可按 drpg- 前缀扫描，云端登录和聊天身份也使用该前缀。
export const gameStorageKeys: readonly string[] = [
  // saveManager.STORES 中的进度与配置，不含三个已单独存放的事件核心。
  'zhushen-save-v1', 'drpg-settings', 'drpg-items', 'drpg-ledger',
  'drpg-locks', 'drpg-field-history', 'drpg-player-evo', 'drpg-npc',
  'drpg-npc-chat', 'drpg-npc-evo', 'drpg-pet-evo', 'drpg-faction',
  'drpg-faction-evo', 'drpg-territory', 'drpg-team', 'drpg-image-gen',
  'drpg-comic', 'drpg-outfit', 'drpg-turn-insight', 'drpg-worldnews',
  'drpg-dbadvance', 'drpg-agentrun', 'drpg-agentskills', 'drpg-characters',
  'drpg-memory', 'drpg-misc', 'drpg-calendar', 'drpg-locations',
  'drpg-map', 'drpg-interviews', 'drpg-biocycle', 'drpg-training',
  'drpg-advisor', 'drpg-arc', 'drpg-bookmarks', 'drpg-theater',
  'drpg-stickers', 'drpg-row-scope', 'drpg-channel', 'drpg-cosmos',
  'drpg-world-codex', 'drpg-dm', 'drpg-fanfic', 'drpg-fact',
  'drpg-combat', 'drpg-arena', 'drpg-resource', 'drpg-variables',
  'drpg-tables', 'drpg-table-journal', 'drpg-trade-escrow', 'drpg-trade-coin-escrow',
  'drpg-skilltree', 'drpg-subproftree', 'drpg-casino', 'drpg-craft',
  'drpg-equipsets', 'drpg-equipcraft', 'drpg-abyss', 'drpg-worldrecord',
  'drpg-chronicle', 'drpg-loadout', 'drpg-shop', 'drpg-canon-route',

  // 其他持久化游戏状态。account-vault 与 monument 分别保存跨档道具和英灵。
  'drpg-account-vault', 'drpg-chaos', 'drpg-creation-content', 'drpg-creation-templates',
  'drpg-dice', 'drpg-enhance', 'drpg-entry-judge', 'drpg-evosnap',
  'drpg-gemsets', 'drpg-guild', 'drpg-joy', 'drpg-monument',
  'drpg-novelvec', 'drpg-outfit-tpl', 'drpg-prompt-override', 'drpg-raid-boss-img',
  'drpg-snippets', 'drpg-tts', 'drpg-workshop', 'drpg-worldedit',
];
