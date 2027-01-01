// 只把本轮实际行动交给职业进度规则。原始输入仍用于防止复制回执，
// 也照常参与记忆召回。回忆战斗可能需要深度推演，不能按推理强度判断行动。
export function currentProgressAction(input: string): string {
  const recall = /回忆|回顾|回想|复盘/u.exec(input);
  if (!recall) return input;
  const rest = input.slice(recall.index + recall[0].length);
  // “回忆当时先…随后…，这回不行动”中的时间词仍在往事内部。
  if (/(?:本轮|这次|现在)?不(?:要|再)?(?:行动|推进|走动|进城|入城|交接|进行试炼)(?:剧情|进度|试炼)?[。.!！\s]*$/u.test(rest)) return '';
  const resume = /然后|接下来|接着去|随后|随即|转身|回过神|之后再|[，,。；;\n]\s*(?:我)?(?:现在|这次|此刻|立刻|马上|再去|再来|再收刀|再进行|同时|动身)/u.exec(rest);
  if (resume) return rest.slice(resume.index);
  if (/(?:只|仅|单纯)\s*(?:是|想)?\s*(?:回忆|回顾|回想|复盘)|(?:心里|心中|脑海中)(?:复盘|回顾|回忆|回想)/u.test(input) ||
      /不(?:要|再)?(?:行动|推进|走动|进城|入城|交接|进行试炼)/u.test(input)) return '';
  return input;
}
