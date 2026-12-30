import { mark } from './recordMarks';

// 此层只读分块后的文本。分类决定局部样式，不参与检定、记账或正文识别。
const kinds = [
  [/登场|信息卡/, 'person'], [/离场/, 'exit'], [/时间|期限|时限/, 'clock'],
  [/装备替换|换装/, 'gear'], [/商店|交易|购买|出售/, 'trade'], [/宝箱|开启/, 'chest'],
  [/奖励|掉落|战利品|获得|获取|入手|拾取|物品/, 'loot'], [/成长|升级|强化/, 'growth'],
  [/击杀|战报|战斗/, 'combat'], [/敌方/, 'enemy'], [/环境效果/, 'terrain'],
  [/资源/, 'resource'], [/目标/, 'target'], [/日志/, 'log'],
] as const;

function recordType(title: string) {
  if (!title) return 'quote';
  if (/任务/.test(title)) return 'quest';
  if (/判定/.test(title)) return 'test';
  if (/提示/.test(title)) return 'notice';
  return kinds.find(([re]) => re.test(title))?.[1] ?? 'entry';
}
type Kind = ReturnType<typeof recordType>;

export function escapeText(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
const wrap = (cls: string, html: string) => '<span class="' + cls + '">' + html + '</span>';
const hidden = (text: string) => wrap('rec-bracket', escapeText(text));
export const rule = '<span class="rec-rule" aria-hidden="true"></span>';
const key = (s: string) => wrap('rec-key', escapeText(s));
const labels = /^(?:[\p{L}][\p{L}\d（）()· /]{0,15})[：:]/u;
const verdict = /^(?:判定|检定)结果[：:](\s*)((?:大|碾压|极难|困难)?成功|大?失败)([。.]?\s*)$/u;

function heading(title: string, kind: Kind) {
  const inner = /^【([^】]+)】$/u.exec(title)?.[1];
  if (!inner) return escapeText(title);
  const content = kind === 'quest' ? inner.replace(/^📜/u, '') : inner;
  const parts = /^(.{1,18}?)(\s*[|｜]\s*)(.+)$/u.exec(content);
  const name = parts
    ? wrap('rec-type', escapeText(parts[1])) + wrap('rec-slash', escapeText(parts[2])) + wrap('rec-title', escapeText(parts[3]))
    : escapeText(content);
  return hidden('【') + (inner === content ? '' : hidden('📜')) + name + hidden('】');
}

// 对原文本逐片转义，不对已拼好的 HTML 做正则替换。渲染器占位符必须原样通过，供后续填入朗读和插图。
function scan(text: string, re: RegExp, style: (m: RegExpMatchArray) => string) {
  let from = 0, html = '';
  for (const m of text.matchAll(re)) {
    const at = m.index!;
    html += escapeText(text.slice(from, at));
    html += m[0].startsWith('@@ZS') ? escapeText(m[0]) : style(m);
    from = at + m[0].length;
  }
  return html + escapeText(text.slice(from));
}

function numeric(s: string) {
  return scan(s, /@@ZS\w+@@|[|｜→]|(?:[＋+−×-]\s*)?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*\/\s*\d+|[%％]|:\d{2})?/gu,
    ([value]) => wrap(value === '→' ? 'zs-arrow' : /^[|｜]$/.test(value) ? 'zs-pipe' : 'zs-figure', escapeText(value)));
}

const features = /@@ZS\w+@@|「[^」\n]+」|（幸运判定[^）\n]*）|(\d+(?:,\d{3})*(?:\.\d+)?)日元|(生命值|法力值)(\s*)(\d+)(\/\d+)|🎲/gu;
function checks(text: string, impact: boolean) {
  let balance = false;
  const html = scan(text, features, m => {
    const [value,amount,label,gap,now,max] = m;
    if (label) {
      const icon = label === '生命值' ? 'life' : 'mana';
      return wrap('rec-vital rec-' + icon, mark(icon) + label + gap + wrap('rec-now', now) + wrap('rec-max', max));
    }
    if (amount) {
      const gain = impact && text.slice(Math.max(0, m.index! - 6), m.index).endsWith('获得当地货币');
      const parts = /^\d{4,18}$/.test(amount) ? amount.split(/(?=(?:\d{3})+$)/) : [amount];
      const digits = parts.map(n => wrap('digit-group', n)).join('');
      const money = wrap('rec-money' + (gain ? ' income' : ''), (gain ? mark('funds') : '') + wrap('rec-value', digits) + '日元');
      if (gain && !balance && text.startsWith('（当前合计', m.index! + value.length)) {
        balance = true;
        return money + '<span class="rec-balance">';
      }
      return money;
    }
    if (value === '🎲') return wrap('zs-inline-dice', hidden(value) + mark('dice'));
    return wrap(value.startsWith('「') ? 'rec-trait' : 'rec-sub', escapeText(value));
  });
  return html + (balance ? '</span>' : '');
}

const symbolMarks = { '◈':'target', '🎁':'loot', '🌍':'world', '💡':'notice', '⚠':'enemy', '⚠️':'enemy' } as const;
function recordLine(text: string, kind: Kind, detail: boolean) {
  const prefix = labels.exec(text)?.[0] ?? '';
  const label = prefix.slice(0, -1);
  const content = text.slice(prefix.length);
  let labelHtml = prefix ? key(prefix) : '';
  let css = 'rec-line' + (detail ? ' rec-detail' : '');
  let html = '';
  const result = verdict.exec(text);
  const symbol = /^(◈|🎁|🌍|⚠️?|💡)(\s*[^：:]{1,8}[：:])/u.exec(text);
  if (result) {
    const tone = result[2].endsWith('成功') ? 'yes' : 'no';
    css += ' rec-verdict ' + tone;
    html = result[1] + wrap('rec-result', mark(tone) + result[2]) + result[3];
  } else if (symbol) {
    const icon = symbolMarks[symbol[1] as keyof typeof symbolMarks];
    labelHtml = wrap('zs-symbol-key', hidden(symbol[1]) + mark(icon) + escapeText(symbol[2]));
    html = numeric(text.slice(symbol[0].length));
  } else if (label === '姓名') {
    const end = content.search(/[|｜]/);
    const name = end === -1 ? content : content.slice(0,end);
    html = wrap('rec-name', escapeText(name)) + escapeText(content.slice(name.length));
  } else if (label === '阶位') {
    html = scan(content, /@@ZS\w+@@|[|｜]|Lv\.\s*\d+|等级[：:]/gu,
      ([item]) => wrap(item.startsWith('Lv') ? 'rec-level' : item.startsWith('等级') ? 'rec-key' : 'rec-sep', item));
  } else {
    const impact = label === '消耗与变化';
    if (impact) css += ' rec-impact';
    if (label.length > 6) css += ' zs-long';
    if (kind === 'test') html = checks(content, impact);
    else if (kind === 'person' || kind === 'exit') html = escapeText(content);
    else {
      if (prefix && label.length <= 6) css += ' zs-field';
      html = numeric(content);
    }
    if (label === '结算') html = html.replace(/(成功|失败)([。.]?)$/, (_, value, tail) =>
      wrap(value === '成功' ? 'zs-good' : 'zs-bad', value) + tail);
  }
  // 只写入现有 CSS 使用的固定字段，不把未知文本放进属性。
  const field = ['姓名','身份','离场原因','判定目标','触发条件'].includes(label) ? ' data-field="' + label + '"' : prefix ? ' data-field=""' : '';
  return '<div class="' + css + '"' + field + '>' + labelHtml + html + '</div>';
}

export function renderRecord(sourceTitle: string, title: string, lines: string[]) {
  const kind = recordType(sourceTitle);
  const ruling = kind === 'test' ? 'check' : kind === 'quest' || kind === 'notice' ? kind : 'entry';
  const rows = lines.map((text, i) => recordLine(text, kind, i > 0 && verdict.test(lines[i-1])));
  const short = lines.length > 0 && lines.length <= 2 && title.length < 13 && lines.join('').length < 62
    && ['notice','clock','log','target','loot'].includes(kind) && lines.every(l => !labels.test(l));
  const hasName = /^姓名[：:]/.test(lines[0] ?? '');
  const exit = kind === 'exit' && hasName && lines[0].length < 16;
  if (kind === 'person' && hasName && /^阶位[：:]/.test(lines[1] ?? '')) {
    rows.splice(0,2,'<div class="rec-facts">' + rows[0] + rows[1] + '</div>');
  }
  const head = title ? '<div class="rec-top' + (exit ? ' with-name' : '') + '">' + mark(kind === 'quote' ? 'entry' : kind)
    + wrap('zs-heading', heading(title, kind)) + (exit ? rows.shift() : '') + rule + '</div>' : '';
  return '<div data-zs-box="block" data-zs-kind="' + kind + '" data-ruling="' + ruling + '" class="record is-' + kind +
    (short ? ' is-short' : '') + '">' + head + '<div class="rec-body">' + rows.join('') + '</div></div>';
}
