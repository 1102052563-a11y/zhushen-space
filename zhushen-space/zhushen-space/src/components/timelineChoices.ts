import { dndDraft, matchDndChoice, readDndChoices } from '../systems/dndChoices';

export function prepareDndChoices(rows?: readonly string[]) {
  return readDndChoices(rows).map(choice => ({ ...choice, ins: dndDraft(choice) }));
}

/** 与发送使用同一个匹配器。玩家扩写后提示重新判断，不根据草稿里的数字声明难度。 */
export function choiceDraftHint(text: string, options: ReturnType<typeof prepareDndChoices>, hero: string) {
  const input = text.trim();
  if (!input) return '';
  const match = matchDndChoice(input, options, hero);
  if (match) {
    const rule = match.dc != null ? match.label + ' · DC ' + match.dc + ' · ' + match.edge
      : match.kind === 'pass' ? '免检定' : '转入战斗';
    return '已选行动 · ' + rule;
  }
  return options.some(o => input.startsWith(o.ins)) ? '已扩写为自由行动，发送时重新判断检定。' : '';
}

/** 每次只选择一个待执行方案。再次点选可恢复之前手写的草稿。 */
export function selectDndDraft(options: readonly { ins: string }[], current: string, next: string, prior: string) {
  const saved = options.some(o => o.ins === current) ? prior : current;
  return { value: current === next ? saved : next, saved };
}
