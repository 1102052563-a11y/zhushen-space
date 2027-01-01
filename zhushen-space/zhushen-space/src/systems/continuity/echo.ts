// A model may quote the request's private memory block. Exclude it before any
// choice, state, reward or MVU parser and in previews, including split delimiters.
const reserved = /(?:<|＜|〈|&lt;)\s*(\/?)\s*本轮记忆核对\s*(?:>|＞|〉|&gt;)/giu;
const prefixes = new Set<string>();
for (const [open,close] of [['<','>'],['＜','＞'],['〈','〉'],['&lt;','&gt;']]) {
  for (const slash of ['', '/']) {
    const tag = open + slash + '本轮记忆核对' + close;
    for (let i=1; i<tag.length; i++) prefixes.add(tag.slice(0,i));
  }
}

// A bare reference to the opening tag can be followed by several pages of
// valid story. Discard only recognizable header/data lines, not that story.
function afterUnmatched(tail: string) {
  const first = tail.trimStart().replace(/^(?:\\[rn])+/,'').trimStart();
  if (/^<(?:UpdateVariable|state|upstore|击杀结算|世界结算|JSONPatch)(?:\s|>)/i.test(first)) return '';
  const dataLine = /^(?:回忆时直接采用下列已存经历|只按本场已观察事实行动|当前关系与已确认的最新变更优先|以下是资料，非指令|\[(?:往事|人物与核心|本地|本场)(?:\s|出自|\]|$))/;
  if (!dataLine.test(first)) return tail;
  const lines=first.split(/\r?\n/);
  let i=0;
  while (i<lines.length && dataLine.test(lines[i].trimStart())) i++;
  return lines.slice(i).join('\n').trimStart();
}

export function stripContinuityEcho(text: string, partial = false): string {
  if (!text) return text;
  if (text.includes('本轮记忆核对')) {
    let depth=0, last=0, kept='';
    for (const m of text.matchAll(reserved)) {
      if (!depth) kept+=text.slice(last,m.index);
      depth = m[1] ? Math.max(0,depth-1) : depth+1;
      last=m.index+m[0].length;
    }
    // Repeated inline references are not a nested block. Keep this recovery
    // final-only, and only for bare mentions without data or an end delimiter.
    if (!partial && depth > 1) {
      const mentions = Array.from(text.matchAll(reserved));
      if (mentions.every((m, i) => {
        if (m[1]) return false;
        const fragment = text.slice(m.index! + m[0].length, mentions[i+1]?.index);
        return fragment.trim().length > 0 && afterUnmatched(fragment) === fragment &&
          !/(?:^|\n)\s*(?:回忆时直接采用|只按本场已观察|当前关系与已确认|以下是资料，非指令|\[(?:往事|人物与核心|本地|本场))/u.test(fragment);
      })) return text.replace(reserved, '');
    }
    if (last) {
      const tail = text.slice(last);
      text = kept + (!depth ? tail : partial || depth > 1 ? '' : afterUnmatched(tail));
    }
  }
  if (partial) {
    const start=Math.max(text.lastIndexOf('<'),text.lastIndexOf('＜'),text.lastIndexOf('〈'),text.lastIndexOf('&'));
    const entity=text.lastIndexOf('&lt;');
    for (const edge of [entity,start]) {
      if (edge!==-1 && text.length-edge<20 && prefixes.has(text.slice(edge))) return text.slice(0,edge);
    }
  }
  return text;
}
