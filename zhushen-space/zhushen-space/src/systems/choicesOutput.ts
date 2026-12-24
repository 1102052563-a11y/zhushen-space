import type { FanficEntry } from '../store/fanficStore';
import type { ChatMessage } from './chatMessage';

export interface ChoicesFeatures {
  plotChoices: boolean;
  fanficMode: boolean;
  factCheck: boolean;
  miniTheater: boolean;
}

export function choicesLabels(features: ChoicesFeatures) {
  return [
    features.plotChoices && '选项', features.fanficMode && '同人',
    features.factCheck && '事实', features.miniTheater && '小剧场',
  ].filter(Boolean);
}

type Entry = Omit<FanficEntry, 'updatedAt'>;
type Patch = Pick<ChatMessage, 'choices' | 'fanficNote' | 'factNote' | 'theaterHtml'>;

function parseChoices(raw: string): string[] {
  const m = raw.match(/<choices\b[^>]*>([\s\S]*?)<\/choices\s*>/i);
  if (!m && /<\/?choices\b/i.test(raw)) return [];
  const body = m ? m[1] : raw;
  // 逐行扫描：遇到 A~H 标记起一个选项；后续不带标记的行并入当前选项（支持长/多行选项），
  // 遇到看似标签行（以 < 开头）则停止并入，避免把别的标签块吞进选项。
  const items: { L: string; text: string }[] = [];
  let cur: { L: string; text: string } | null = null;
  for (const rawLine of body.split(/\r?\n/)) {
    const line = rawLine.trim();
    const lm = /^[\s>*\-—·]*([A-Ha-h])\s*[.、:：)）]\s*(.*)$/.exec(line);
    if (lm) {
      cur = { L: lm[1].toUpperCase(), text: lm[2].trim() };
      items.push(cur);
    } else if (/^</.test(line)) {
      cur = null;
    } else if (cur && line) {
      cur.text += (cur.text ? ' ' : '') + line;   // 续行并入当前选项
    }
  }
  const out: string[] = [];
  const seen = new Set<string>();
  for (const it of items) {
    const t = it.text.trim();
    if (t && !seen.has(it.L)) { seen.add(it.L); out.push(t); }
  }
  return out.slice(0, 8);
}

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

/** 单次分类，避免无外层标签时把同人、事实当作小剧场，或将番外对白识别成选项。 */
export function parseChoicesOutput(raw: string, flags: ChoicesFeatures) {
  const patch: Patch = {};
  const entries: Entry[] = [];
  const notes: string[] = [];
  const facts: string[] = [];
  const anchors: string[] = [];
  const theater: string[] = [];
  const bare: string[] = [];
  const plain = raw.replace(/\x60{3}[a-z]*/gi, '')
    .replace(/<xiaojuchang\b[^>]*>([\s\S]*?)<\/xiaojuchang\s*>/gi, (_, html: string) => {
      if (html.trim()) theater.push(html.trim());
      return '\n';
    })
    .replace(/<xiaojuchang\b[\s\S]*$/i, '')
    .replace(/<details\b[^>]*>([\s\S]*?)<\/details\s*>/gi, (block, body: string) => {
      const summary = /<summary\b[^>]*>([\s\S]*?)<\/summary\s*>/i;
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
      return '\n';
    })
    .replace(/<details\b[\s\S]*$/i, '');

  const missing: string[] = [];
  if (flags.plotChoices) {
    const choices = parseChoices(plain);
    if (choices.length) patch.choices = choices;
    else missing.push('选项');
  }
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
