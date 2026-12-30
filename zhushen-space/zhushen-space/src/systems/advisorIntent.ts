import type { Beat } from './advisorDraft';

// 生成前允许让路。永久跳过需要另外确认是玩家在拒绝当前目标。
const detour = /暂(?:时|且|缓)|先不|这(?:一)?(?:次|轮|回合|段时间)[^。！？]{0,12}不|眼下不|等[^。！？]{0,22}再(?:说|决定|处理|考虑)|回头再|稍后|改天|以后再|待会|一会儿再|晚点再/;
const decline = /拒绝|放弃|作罢|不(?!是|得不|能不|可不|妨|论|仅|但|如|知|停地|小心|错|断)(?:打算再|再|愿|会|要|想|肯|打算|准备)?/;
const hypothetical = /如果|万一|假如|倘若|要是|是否|假设|若是|要不要|会不会|[?？]/;
const explicit = /(?:放弃|跳过|取消|拒绝)(?:掉)?(?:这|当前|本)(?:一)?幕/;
const normalize = (s: string) => s.replace(/[\s“”「」"'‘’]/g, '').replace(/盘问|审问|拷问/g, '质问')
  .replace(/[这那]?([一二两三四五六七八九十几])(?:个|名|位)/g, '$1');

export function avoidsDirection(input: string) {
  return decline.test(input) || detour.test(input) || explicit.test(input) || /撇下|搁置|避开|绕开|另走|改走|改主意|只(?:想|做|管|接|和|听|求|找)|专心|休息|睡觉|歇息/.test(input);
}

// 只把与本次行动直接有关的走向交给正文。未匹配的幕保持原状，后续仍可自然接回。
export function relevantBeat(input: string, beat: Beat) {
  const words = normalize(input).match(/[\p{L}\p{N}]{2,}/gu) ?? [];
  const pairs = new Set<string>();
  for (const word of words) {
    for (let i = 1; i < word.length; i++) {
      const pair = word.slice(i - 1, i + 1);
      if (!/^(?:我[想要去把在]|玩家|自己|然后|准备|继续|如果|可以|有人|选择|决定|开始|现在|已经|时候|之后|一个|他们|这里|那里)$/.test(pair))
        pairs.add(pair);
    }
  }
  const matches = (part: string) => {
    const text = normalize(part);
    for (let i = 1; i < text.length; i++) if (pairs.has(text.slice(i - 1, i + 1))) return true;
    return false;
  };
  const goals = beat.goal.split(/[。；;]|[，,](?=并|再|且|同时|顺便)/).filter(Boolean);
  const focus = goals.filter(matches);
  if (!focus.length && !matches(beat.title) && !matches(beat.condition)) return;
  return { 参考条件: beat.condition, 可能走向: focus.join('；') || goals[0] };
}

// 只用当前行动中的明确措辞作本地兜底。模型独立处理近义、情节变化等情形。
// 拒绝某个对象或手段，未必拒绝整幕。短动作还须在同一句找到匹配的对象。
export function playerRefusal(input: string, beat: Beat) {
  const title = normalize(beat.title), goal = normalize(beat.goal);
  for (const part of input.split(/(?<=[。！？!?；;\n])/)) {
    const sentence = normalize(part);
    if (temporaryDetour(sentence) || hypothetical.test(sentence) || /并非|不是不|不得不|不能不|不拒绝|不放弃/.test(sentence)) continue;
    if (/(?:他|她|他们|对方|[^我]说|[^我]表示)(?:明确|坚决)?(?:拒绝|放弃|不)/.test(sentence)) continue;
    if (explicit.test(sentence)) return part.trim();
    for (const clause of sentence.split(/[，,、。！？]|(?=也不|更不)/)) {
      const negative = decline.exec(clause);
      if (!negative) continue;
      const actor = clause.slice(0, negative.index);
      if (actor && !/我(?:也|既|就|绝|坚决|明确|决定|选择)?$/.test(actor) &&
          !/^(?:也|既|更|并|坚决|决定|明确|绝|这次|就)$/.test(actor)) continue;
      const target = clause.slice(negative.index + negative[0].length).replace(/(?:了|啦|吧)$/, '');
      if (!target) continue;
      for (const verb of [target, target.replace(/^去/, '')]) {
        if (!verb) continue;
        // “我放弃核查旧料”与“西棚问旧料”有相同对象，具体动词未必逐字相同。
        if (/拒绝|放弃/.test(negative[0]) && /^(?:去)?(?:核查|查验|核实|调查|检查|追问|询问|质问|查问|验证)/.test(verb) &&
            /核|查|问|验/.test(title + goal)) {
          const object = verb.replace(/^(?:去)?(?:核查|查验|核实|调查|检查|追问|询问|质问|查问|验证)/, '');
          if (object.length >= 2 && title.includes(object) && goal.includes(object)) return part.trim();
        }
        if (verb.length >= 2 && [title, goal].some(t => t.length >= 2 && (verb === t ||
          (t.length >= 4 && verb.startsWith(t.slice(0, 2)) && verb.endsWith(t.slice(-2)))))) return part.trim();
        if (!title.startsWith(verb) && !(verb.length >= 2 && goal.includes(verb))) continue;
        // 例如「那两人我不盘问」「底单我不借」。不能用“我不问别的事”跳过当前幕。
        const subject = title.replace(verb, '');
        const context = sentence.replace(clause, '') + actor;
        for (let i = 1; i < subject.length; i++) {
          if (context.includes(subject.slice(i - 1, i + 1))) return part.trim();
        }
      }
    }
  }
}

export function temporaryDetour(input: string) {
  return detour.test(input) && !/彻底放弃|永远不|再也不|从此不|明确拒绝|改了?主意/.test(input);
}
