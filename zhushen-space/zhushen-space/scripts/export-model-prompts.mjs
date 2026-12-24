// 从正式发送器导出可读清单。运行 node scripts/export-model-prompts.mjs 即可刷新。
import { build } from 'esbuild';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const folder = resolve(root, '../../正文预设/Flash');
const bundle = await build({
  absWorkingDir: root, entryPoints: ['src/systems/modelPrompts/index.ts'],
  bundle: true, platform: 'node', format: 'esm', write: false,
});
const { promptCatalog } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const tasks = Object.entries(promptCatalog);
await mkdir(folder, { recursive: true });
for (const [profile, file, model, id, position] of [
  ['gemini', 'Gemini', 'Gemini 3.8 Flash', 'gemini-3.8-flash', '系统开头放通用约束，资料后放本次任务。'],
  ['deepseek', 'DeepSeek', 'DeepSeek V4.1 Flash', 'deepseek-flash', '系统开头放本功能的判断规则和输出边界，随后拼接原有资料。'],
]) {
  const lines = [
    '# ' + model + ' 功能提示词', '',
    '适配型号为 `' + id + '`。' + position,
    '共 ' + tasks.length + ' 项。每次只选当前任务的一条，游戏会另外提供档案、输入、协议、示例和玩家的自定义要求。整份清单仅供查阅。', '',
    '在「设置 → 预设中心 → 模型适配」切换版本。可单独导入[正文预设](轮回乐园-' + file + '.json)。', '',
  ];
  for (const [key, item] of tasks) {
    lines.push('## ' + item.title + ' · `' + key + '`', '', '```text', item[profile], '```', '');
  }
  await writeFile(resolve(folder, file + '-功能提示词.md'), lines.join('\n'));
  console.log(model, tasks.length);
}
