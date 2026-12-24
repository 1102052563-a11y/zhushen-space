import { checkOddsPct } from '../systems/autoDice';
import { parseCheckTags, stripCheckTags } from '../systems/autoDiceDetect';

/** 同一组剧情选项中，同属性同难度的胜率只需按当前面板计算一次。 */
export function prepareChoices(options: string[], enabled: boolean) {
  const chances = new Map<string, number | null>();
  return options.map(text => {
    const tag = parseCheckTags(text)[0];
    let odds: number | null = null;
    if (tag && enabled) {
      const key = tag.attrKey + '|' + tag.difficulty;
      if (!chances.has(key)) chances.set(key, checkOddsPct(tag.attrKey, tag.difficulty));
      odds = chances.get(key) ?? null;
    }
    const disp = tag ? stripCheckTags(text) : text;
    const ins = (odds != null ? text : disp).trim();
    return { tag, odds, disp, ins };
  });
}

/** 选择状态没变时返回相等的原始值，避免输入的每个字符都重绘整块按钮。 */
export function selectedChoices(options: readonly { ins: string }[], value: string) {
  let marks = '';
  const hasText = !!value.trim();
  for (const option of options) marks += hasText && value.includes(option.ins) ? '1' : '0';
  return marks;
}
