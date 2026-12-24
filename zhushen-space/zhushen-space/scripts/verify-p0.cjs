'use strict';
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

// 顺序执行，避免同时拉起多组浏览器而改变超时和内存压力。每个脚本使用独立的临时存档。
const suites = [
  'creation-mobile', 'creation-session', 'composer', 'turn-reviews', 'turn-confirmation',
  'save-actions', 'story-upgrade', 'memory-turn', 'image-turn', 'advance-turn', 'conversation-notices', 'library-startup', 'startup', 'settings',
  'replay-branch', 'floor-edits', 'manual-evolution', 'evolution-budget',
  'clear-conversation', 'conversation-preview', 'edited-history', 'panel-loading',
  'runtime-panels', 'startup-requests', 'rich-history', 'slot-index',
  ['long-context', '--rows=10000', '--rounds=2', '--direct', '--idle-ms=4000', '--require-paging', '--small-memory', '--require-prepared'],
];
for (const entry of suites) {
  const [suite, ...args] = Array.isArray(entry) ? entry : [entry];
  console.log('\n[回归]', suite, ...args);
  const result = spawnSync(process.execPath, [join(__dirname, 'verify-' + suite + '.cjs'), ...args], {
    stdio: 'inherit', windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}
console.log('通过全部', suites.length, '组回归');
