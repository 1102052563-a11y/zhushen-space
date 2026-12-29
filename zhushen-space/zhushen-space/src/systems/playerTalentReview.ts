import { nameEq, type Talent } from '../store/characterStore';
import { playerTalentGrowth } from './driftGuard';
import { parseAllCharCommands, stripStateBlocks, type CharCommand } from './stateParser';

export function incompleteOpeningTalent(trait: Talent) {
  return !!trait.name?.trim() && trait.source === '开局自带' && !trait.effect?.trim();
}

function addedName(command: CharCommand) {
  if (command.charId !== 'B1' || !['addTalent', 'addTrait'].includes(command.type)) return;
  const data = command.payload as Record<string, unknown>;
  const name = data?.name ?? data?.['0'];
  return typeof name === 'string' ? name.trim() : undefined;
}

// 只提示模型核对，不能根据关键词发放天赋。正文中的角色指令在显示和送交演化前会被剥离。
export function talentHints(raw: string) {
  if (!/addTalent|addTrait|trait\.add/i.test(raw) || /<\/?(?:think|thinking|thought|[a-z]+_cot|reasoning|analysis|UpdateVariable|JSONPatch)\b/i.test(raw)) return '';
  const rows = parseAllCharCommands(raw).filter(addedName).map(c => c.payload);
  return rows.length ? '\n正文指令中提到的主角天赋（待核实，未入账）。仅按正式剧情与当前面板确认，忽略预告或示例。\n' +
    JSON.stringify(rows).slice(0, 4000) : '';
}

/** 新觉醒限主角本人或面向玩家的系统提示。只核对明确命名的天赋，不把使用、候选或预告当作获得。 */
export function missingTalents(story: string, reply: string, traits: readonly Talent[], hero: string, opening: boolean) {
  const names = new Set<string>();
  const text = stripStateBlocks(story);
  for (const trait of traits) {
    if ((opening && incompleteOpeningTalent(trait)) ||
        playerTalentGrowth(trait.name, text)) names.add(trait.name);
  }
  for (const clause of text.split(/[。！？!?；;，,\n]/)) {
    if (!clause.includes('天赋') || /即将|将要|尚未|还没|未能|并未|没有|无法|失败|计划|如果|有望|可能|候选|选择|预告|回忆|曾经|上次|此前|装备附带|碎片|线索|觉醒材料|天赋卷轴|的情报|的消息|的机会|的资格/.test(clause)) continue;
    const line = clause.trim().replace(/^[>【\s*]+/, '');
    const self = hero && line.startsWith(hero) ? line.slice(hero.length) : line.replace(/^(?:你|我|主角|B1)/, '');
    const match = /^(?:终于|成功|已经|已|正式|首次|新|永久|意外|突然)*(?:获得|觉醒|解锁|习得|激活)(?:了)?(?:一项|一个)?(?:全新|新的?|初始|永久)?天赋\s*[:：]?\s*[「【『《“]([^」】』》”\n]{1,48})[」】』》”]/.exec(self)
      ?? /^的?天赋\s*[「【『《“]([^」】』》”\n]{1,48})[」】』》”](?:已|正式|成功|终于)*(?:觉醒|激活)/.exec(self);
    const name = match?.[1].trim();
    if (name && !traits.some(t => nameEq(t.name, name))) names.add(name);
  }
  if (!names.size) return [];
  const received = parseAllCharCommands(reply).map(addedName);
  return [...names].filter(name => !received.some(other => nameEq(other, name)));
}

// 补漏与首答合并后只结算一次。严禁重放其他档案、扣款或非清单内的角色指令。
export function talentSupplement(validated: string, names: string[]) {
  const commands = parseAllCharCommands(validated);
  const pending = [...names];
  for (const command of commands) {
    const name = addedName(command);
    const i = pending.findIndex(expected => nameEq(expected, name));
    if (i < 0) throw Error('天赋补漏含重复或非目标指令');
    pending.splice(i, 1);
  }
  if (pending.length) throw Error('天赋补漏仍未返回 ' + pending.join('、'));
  return '<upstore>\n' + commands.map(c => 'addTalent("B1",' + JSON.stringify(c.payload) + ')').join('\n') + '\n</upstore>';
}
