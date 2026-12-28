import type { FanficEntry } from '../store/fanficStore';
import type { ChatMessage } from './chatMessage';

export interface ChoicesFeatures {
  fanficMode: boolean;
  factCheck: boolean;
  miniTheater: boolean;
}

export function choicesLabels(features: ChoicesFeatures) {
  return [
    features.fanficMode && '同人',
    features.factCheck && '事实', features.miniTheater && '小剧场',
  ].filter(Boolean);
}

type Entry = Omit<FanficEntry, 'updatedAt'>;
type Patch = Pick<ChatMessage, 'fanficNote' | 'factNote' | 'theaterHtml'>;

function parseEntry(inner: string): Entry | undefined {
  const field = (text: string, re: RegExp) => { const m = text.match(re); return m ? m[1].trim().replace(/^（填）$/, '') : ''; };
  const work = field(inner, /角色所属作品[：:][^\S\r\n]*(.+)/);
  const nameAlias = field(inner, /角色名[\/／]?别名[：:][^\S\r\n]*(.+)/);
  const keySettings = field(inner, /(?:本轮参考的)?关键设定[：:][^\S\r\n]*(.+)/);
  const background = field(inner, /(?:补充的)?背景信息[：:][^\S\r\n]*(.+)/);
  if (!nameAlias && !work) return;
  const [name, ...other] = nameAlias.split(/\s*[\/／、,，]\s*/).filter(Boolean);
  return { name: name || work, work, aliases: other.join('、'), keySettings, background };
}

/** 单次分类，避免无外层标签时把同人、事实当作小剧场。 */
export function parseChoicesOutput(raw: string, flags: ChoicesFeatures) {
  const patch: Patch = {};
  const entries: Entry[] = [];
  const notes: string[] = [];
  const facts: string[] = [];
  const anchors: string[] = [];
  const theater: string[] = [];
  const bare: string[] = [];
  const outside = raw.replace(/\x60{3}[a-z]*/gi, '')
    .replace(/<xiaojuchang\b[^>]*>([\s\S]*?)<\/xiaojuchang\s*>/gi, (_, html: string) => {
      if (html.trim()) theater.push(html.trim());
      return '\n';
    })
    .replace(/<xiaojuchang\b[\s\S]*$/i, '');
  const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i;
  for (const [block, body] of outside.matchAll(/<details\b[^>]*>([\s\S]*?)<\/details\s*>/gi)) {
    const title = body.match(summary)?.[1] ?? '';
    const inner = body.replace(summary, '').trim();
    if (/事实查证/.test(title) || /^(?:事实查证|本轮可查证元素)/.test(inner)) {
      const note = inner.replace(/^事实查证\s*/, '').trim();
      if (note) facts.push(note);
      const anchor = note.match(/锚点[：:]\s*([\s\S]*)$/)?.[1] || '';
      anchors.push(...anchor.split(/[\n；;]+/).map(s => s.replace(/^[-·•\s]+/, '').trim())
        .filter(s => s.length > 1 && !/^—+$/.test(s)));
    } else if (/同人搜索内容/.test(title) || /^(?:同人搜索内容|角色所属作品|角色名[\/／]?别名)/.test(inner)) {
      const note = inner.replace(/^同人搜索内容\s*/, '').trim();
      const entry = parseEntry(note);
      if (entry) { notes.push(note); entries.push(entry); }
    } else if (inner) bare.push(block);
  }

  const missing: string[] = [];
  if (flags.miniTheater) {
    const html = (theater.length ? theater : bare).join('\n');
    if (html) patch.theaterHtml = html;
    else missing.push('小剧场');
  }
  // 同人和事实在无相关要素时允许省略。未生成的部分保留原楼层已有内容。
  if (flags.fanficMode && notes.length) patch.fanficNote = notes.join('\n\n');
  if (flags.factCheck && facts.length) patch.factNote = facts.join('\n\n');
  return { patch, missing, entries: flags.fanficMode ? entries : [], anchors: flags.factCheck ? anchors : [] };
}
