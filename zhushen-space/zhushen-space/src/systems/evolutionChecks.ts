import { parseWorldTime } from './evoGuard';

export function worldReviewPrompt(world: boolean, tasks: boolean, shared: boolean, advanced: boolean) {
  return [
    '【本轮结算核对】',
    world && (advanced ? '系统已推进本轮时钟，禁止重复累计。' :
      '时间维护开启时先核对本轮已实际过去且尚未推进的时间，依次发生相加、同时发生取一次，排除计划、时限和倒计时。有实际耗时就先单列 timeLocation.worldTime 的绝对终点，完整保留世界前缀、历法与日期格式，跨午夜进日，乐园也照写。'),
    tasks && '按每条新事实所支持的目标分配给已有任务，检查遗漏的支线。只写本轮新增的事实，保持原有证据强弱，听闻线索不等于拿到实物。未满足全部条件仅记实际进度。',
    shared && '归档用的历史材料不参与本轮记账。独立总结保持原定位置，检查它与指令中的归属及完成状态一致。',
    '分别核对已启用的项目，均无变化才交空块。函数指令独占一行，行末停在右括号，不附标点。不附核对过程或额外字段。',
  ].filter(Boolean).join('');
}

type Deed = { time?: string; description: string };
type Author = { name: string; gender?: string; age?: string; deedLog?: readonly Deed[] };
const calendar = (s: string) => s.match(/[\u4e00-\u9fa5]+历(?=\d+年)/)?.[0];
function dayLabel(clock: string, time: string) {
  if (!time || /至|到|～|~|昨日|昨天|明日|次日|翌日/.test(time)) return '日期待核';
  const a = parseWorldTime(clock), b = parseWorldTime(time);
  if (calendar(clock) && calendar(time) && calendar(clock) !== calendar(time)) return '日期待核';
  if (time.includes('·') && clock.includes('·') && time.split('·')[0] !== clock.split('·')[0]) return '日期待核';
  let match = '';
  if (a.md && b.md) {
    if (a.md.month === b.md.month && a.md.day === b.md.day + 1 &&
        (a.year === b.year || b.year === null)) return '前一日';
    if (a.md.month !== b.md.month || a.md.day !== b.md.day ||
      (a.year !== null && b.year !== null && a.year !== b.year)) return '非当日';
    match = a.year !== null && b.year !== null ? '当日' : '同月日，未标全年份';
  } else if (!a.md && !b.md && a.seq !== null && b.seq !== null) {
    if (a.seq === b.seq + 1) return '前一日';
    if (a.seq !== b.seq) return '非当日';
    match = '当日';
  }
  if (!match) return '日期待核';
  return a.clockMin !== null && b.clockMin !== null && b.clockMin > a.clockMin ? '晚于当前时刻，勿作已发生事件' : match;
}

export function diaryContext(clock: string, author: Author) {
  const now = parseWorldTime(clock);
  const date = (now.md || now.seq !== null) && !/[\r\n<>]/.test(clock) ? clock : '';
  const records = (author.deedLog ?? []).slice(-4).map(d => ({ ...d, day: dayLabel(clock,d.time ?? '') }));
  const today = (day: string) => day === '当日' || day.startsWith('同月日');
  const deeds = records.map(d => {
    const when = today(d.day) ? '今天' : d.day === '前一日' ? '昨天' : d.day;
    return '〔' + when + ' · ' + (d.time || '时刻未记') + '〕' + d.description;
  }).join('\n');
  const identity = [author.name,author.gender,author.age].filter(Boolean).join(' · ');
  const prompt = [
    '【日记核对】作者是' + identity + '。用与本人身份相符的第一人称，不给自己另编身份。',
    date && '第一行按原样写「日期: ' + date + '」。文内时刻照原文写或省略，不换算时辰，不在当前时刻之后补记。',
    '严格沿用每件事括号内的时间词。先写今天，昨天的回忆另起一段。不要把跨日的事件放在同一句。没有给日期的事不补日期。',
    '用自己的口气写各件实事和感受，不添人物履历、物品来历、次数或新事件。保留消息来源、原话的褒贬与尚未兑现的约定。',
    '分别写清我把什么给了谁，谁又把什么给我。旧物、送出、借还、代管、公物、承诺都不能列为纪念品。只交日记。',
    records.some(d => today(d.day) && /(?:送|赠|递|塞|交)(?:了)?(?:给)?我|收到|收下|拾到|捡到|获赠/.test(d.description) &&
      !/还没|未收到|答应|承诺|代管|暂存|借|归还/.test(d.description))
      ? '若有今天明确实收且仍归我私人的新物，正文写清来源，再以“纪念品: 原物名——为何留着”收尾。'
      : '今天没有明确新收的私人物品，正文写完即停止。省去整行纪念品栏，连标题也不要写。',
    records.length && '【写作时沿用的日期与事件】\n' + deeds,
  ].filter(Boolean).join('\n');
  return { date, records, deeds, prompt };
}

// 没有结构化所有权凭证，不能将仅仅出现过的物名一律当作新礼物。
function supportedItem(item: string, records: ReturnType<typeof diaryContext>['records']) {
  const name = item.split(/——|—|--|[：:]/)[0].replace(/^[《「“【]|[》」”】]$/g,'').trim();
  if (!name || /^(?:无|没有|暂无|无纪念品|无物品|空|none|null)[。.!！]?$/i.test(name)) return false;
  const relevant = records.filter(d => d.description.includes(name));
  const last = relevant.at(-1);
  if (!last || (last.day !== '当日' && !last.day.startsWith('同月日'))) return false;
  const clauses = last.description.split(/[。；！\n]/).filter(s => s.includes(name));
  const text = clauses.at(-1) ?? '';
  if (/尚未|还没|未收到|没收到|并未|没有收到|没给|没有给|没有送|不曾|打算|答应|承诺|代管|暂存|借|归还|还给|公用|我(?:把|将).{0,30}(?:送给|交给|转送|递给)/.test(text)) return false;
  const i = text.indexOf(name);
  const lead = text.slice(Math.max(0,i-22),i);
  return /(?:送|递|塞|赠|交)(?:了)?(?:给)?我|我.{0,10}(?:收到|收下|捡到|拾到|得到|接过|获赠)|^(?:收到|收下|捡到|拾到|获赠)/.test(lead)
    || /我(?:亲手)?(?:收下|接过|捡起|拾起)/.test(text.slice(i+name.length));
}

export function diaryResult(context: ReturnType<typeof diaryContext>, raw: {date?: string; collection?: string}) {
  const date = context.date || raw.date;
  const collection = raw.collection && supportedItem(raw.collection,context.records) ? raw.collection : undefined;
  const notes = [
    context.date ? '日记采用请求时的世界时间 ' + date + (date === raw.date ? '，与落款一致。' : '，已按存档补正落款。') : '世界日期未定，沿用原落款或存档时间。',
    '核对最近 ' + context.records.length + ' 条经历，其中明确非当日 ' + context.records.filter(d => d.day === '非当日' || d.day === '前一日').length + ' 条。',
    collection ? '纪念品有当日收取记录，已保留。' : raw.collection ? '未找到相符的当日实收记录，已省略纪念品。' : '未填写纪念品。',
  ];
  return { date, collection, notes };
}
