import type { CosmosEntity, useCosmos } from '../store/cosmosStore';

type State = ReturnType<typeof useCosmos.getState>;
type Board = Pick<State, 'entities' | 'news' | 'events' | 'tracked'>;
type Source = '宇宙快讯' | '大事记' | '公开进展' | '事件结局' | '正文接触' | '委托实录';
export interface CosmosClue {
  id: string;
  names: string[];
  event?: { id: string; name: string };
  text: string;
  source: Source;
  confidence: '传闻' | '佐证' | '已确认';
  turn?: number;
  date?: string;
  worlds: string[];
  personal: boolean;
  followed: boolean;
  archived: boolean;
}

const key = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}]/gu, '').toLowerCase();
const plain = (s: unknown) => typeof s === 'string' && !/[<>]/.test(s) ? s.replace(/\s+/g, ' ').trim() : '';
const uncertain = /传闻|听说|据说|据传|消息称|据称|谣言|传言|流言|声称|可能|疑似|或许|也许|似乎|尚未|无法证实|未经证实|待核实|预计|或将|有望|计划|准备/;
const contact = /^(?:已(?:经)?|亲自|亲眼|当面)?(?:(?:会见|面见|拜访|接见|见到|遇到|遇见|接触|救下)了?|与|跟|同|和)/;
const representative = /^(?:的)?(?:来使|使者|代表|使团|商人|卫队|使节|成员|首领|特使|长老|代表团)$/;
const exchange = /(?:当面)?(?:进行了会谈|进行了交谈|完成了交易|达成了协议|见了面|交过手|交换了情报|会面了|见面了|碰了面|当面交谈|当面会谈)$/;

/** 只存第一手接触的最短动宾片段。对白、姓名、后续私事、前几楼和模型思考都不进快讯。 */
export function intelMentions(entities: CosmosEntity[], narrative: string, player = '') {
  const mentions: { name: string; text: string }[] = [];
  if (/【前\d+回合正文】/.test(narrative) && !narrative.includes('【本回合正文】')) return mentions;
  const body = narrative.split('【本回合正文】').pop()!
    .replace(/<((?:\w+_)?(?:think|thinking|reasoning|analysis|cot)|state|upstore|edit|UpdateVariable|JSONPatch|choices|options|思考|通讯|选项)(?=[\s>])[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, '\n')
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)|<!--[\s\S]*?(?:-->|$)/g, '\n')
    .replace(/“[^”]*(?:”|$)|"[^"]*(?:"|$)|‘[^’]*(?:’|$)|「[^」]*[。\n][^」]*(?:」|$)|『[^』]*[。\n][^』]*(?:』|$)/g, '引语');
  const actors = [player, '你', '我', '主角'].filter(Boolean);
  const names = entities.map(e => e.name).filter(n => n.length >= 2 && n.length <= 48 && plain(n) === n && body.includes(n))
    .sort((a, b) => b.length - a.length);
  if (!names.length) return mentions;
  const sentences = body.match(/[^。！？!?\r\n]+[。！？!?]*/g) ?? [];
  for (const [i, sentence] of sentences.entries()) {
    const line = sentence.trim();
    if (uncertain.test(line) || /[?？]|如果|一旦|打算|假如|曾经|上次|回忆|梦中|模拟|假装|误认|并非|没能|假冒|被骗|引语|示例|冒充|假的|幻觉/.test(line)) continue;
    if (/[：:]\s*$/.test(sentences[i - 1] || '') || /^(?:但|其实|然而|可惜|这|更正|如果).*(?:误报|假的|不实|假冒|冒充|误认|传闻|梦|幻觉|属实)/.test(sentences[i + 1]?.trim() || '')) continue;
    const actor = actors.find(a => line.startsWith(a));
    if (!actor) continue;
    const part = line.slice(actor.length).split(/[，,。；;！!]/, 1)[0].replace(/[「」『』]/g, '');
    const verb = part.match(contact)?.[0];
    if (!verb) continue;
    const object = part.slice(verb.length);
    const name = names.find(n => object.startsWith(n));
    if (!name || mentions.some(m => m.name === name)) continue;
    const tail = object.slice(name.length);
    if (/[与跟同和]$/.test(verb) ? !exchange.test(tail) : !/已|了/.test(verb)) continue;
    const who = tail.replace(exchange, '');
    if (who && !representative.test(who)) continue;
    mentions.push({ name, text: '你' + part });
    if (mentions.length >= 4) break;
  }
  return mentions;
}

/** 记录时间不明或已经超过十二回合的内容只入旧闻，不能拿最后一次推演时间给旧事续期。 */
export const INTEL_WINDOW = 12;

/** 从现有棋盘重建。报道、事迹常同源，重复收录不能提高可信度。 */
export function buildCosmosIntel(board: Board, now?: number): CosmosClue[] {
  const { events, news, entities, tracked = [] } = board;
  const current = now ?? Math.max(0, ...news.map(n => n.turn), ...events.map(e => e.lastTurn),
    ...entities.map(e => Math.max(e.lastEvolvedTurn ?? 0, e.contact?.turn ?? 0)));
  const following = new Set(tracked.map(key));
  const roster = new Map(entities.map(e => [key(e.name), e.name]));
  const hidden = events.flatMap(e => e.paths.flatMap(p => [p.outcome, p.effect]
    .filter((s): s is string => !!s && (e.stage !== '已结束' || (s !== e.outcome && s !== e.consequence))).map(key))).filter(Boolean);
  const rows = new Map<string, CosmosClue>();
  const echoes = new Set<string>();
  function add(row: Pick<CosmosClue, 'names' | 'text' | 'source' | 'confidence' | 'worlds' | 'turn' | 'date' | 'event'>) {
    const text = plain(row.text);
    const normalized = key(text);
    if (!normalized || hidden.some(secret => normalized.includes(secret))) return;
    if (row.turn != null && (!Number.isInteger(row.turn) || row.turn < 0 || row.turn > current)) return;
    const personal = row.source === '正文接触' || row.source === '委托实录';
    const topic = row.event?.id || key(row.names[0]);
    const id = personal ? [topic, '本人', row.turn].join('/') : [topic, '公开', normalized].join('/');
    if (rows.has(id) || (!row.event && !personal && echoes.has(topic + '/' + normalized))) return;
    if (row.source === '正文接触') echoes.add(topic + '/' + normalized);
    rows.set(id, { ...row, id, text: text.slice(0, 220), personal, followed: row.names.some(n => following.has(key(n))),
      archived: row.turn == null || current - row.turn > INTEL_WINDOW });
  }
  for (const e of events) {
    const event = { id: e.id, name: e.name };
    const common = { names: e.factions, event, worlds: e.worlds };
    const nodes = e.timeline.filter(n => !n.personal && !/^(?:已接取|已放弃)委托|^委托「|^局势(?:升级|进入临界阶段)$/.test(n.text));
    // 落幕时同一结果还会抄入多个参与方的事迹和快讯，只保留事件本身。
    const texts = [e.summary, ...nodes.map(n => n.text), e.outcome].filter((s): s is string => !!s);
    for (const name of e.factions) for (const text of texts) {
      echoes.add(key(name) + '/' + key(text));
      echoes.add(key(name) + '/' + key(e.name + text));
    }
    if (e.stage === '已结束') {
      if (e.outcome) add({ ...common, source: '事件结局', confidence: '已确认', text: e.outcome, turn: e.lastTurn });
    } else {
      const node = nodes[nodes.length - 1];
      const text = node?.text || e.summary;
      add({ ...common, source: '公开进展', confidence: uncertain.test(text) ? '传闻' : '佐证', text, turn: node?.turn ?? e.createdTurn });
    }
    if (e.taskState === '已完成' && e.evidence && e.finishedTurn != null && e.selected != null && e.paths[e.selected]) {
      add({ ...common, source: '委托实录', confidence: '已确认', text: '你已完成委托「' + e.paths[e.selected].title + '」。', turn: e.finishedTurn });
    }
  }
  for (const e of entities) {
    const contact = e.contact;
    if (contact && plain(contact.text).includes(e.name)) add({ names: [e.name], source: '正文接触', confidence: '已确认',
      text: contact.text, turn: contact.turn, worlds: contact.world ? [contact.world] : [] });
  }
  for (const issue of news) {
    const when = { turn: issue.turn, date: issue.date, worlds: issue.world ? [issue.world] : [] };
    for (const mention of issue.mentions ?? []) {
      const name = roster.get(key(mention.name));
      if (name && plain(mention.text).includes(name))
        add({ ...when, names: [name], source: '正文接触', confidence: '已确认', text: mention.text });
    }
    for (const item of issue.items) {
      const name = roster.get(key(item.name));
      // relevant 也会因母园或世界名匹配而置真，不能据此证明亲身接触。
      const text = item.text || (item.change || '').split(' · ').filter(s => s !== '首次接触').join(' · ');
      if (name) add({ ...when, names: [name], source: '宇宙快讯', confidence: '传闻', text });
    }
  }
  for (const entity of entities) for (const deed of entity.deeds) {
    if (deed.eventId) continue;
    const turn = deed.time?.match(/^第\s*(\d+)\s*回合$/);
    add({ names: [entity.name], source: '大事记', confidence: '传闻', text: deed.desc, date: turn ? '' : deed.time,
      turn: turn ? Number(turn[1]) : undefined, worlds: [] });
  }
  return [...rows.values()].sort((a, b) => (b.turn ?? -1) - (a.turn ?? -1) || Number(b.followed) - Number(a.followed));
}

/** 快讯的世界仅代表收到消息的位置，不表示事发地。事件只按公开受影响世界精确匹配。 */
export function intelContext(state: State, world: string, turn?: number): string {
  const here = key(world);
  if (!state.settings.enabled || !state.tracked?.length || !here) return '';
  const recent = buildCosmosIntel(state, turn).filter(row => row.followed && !row.archived && row.worlds.some(w => key(w) === here)
    && (turn == null || turn - row.turn! <= Math.max(1, Math.min(6, state.settings.frequency))));
  if (!recent.length) return '';
  const lines = recent.slice(0, 3).map(row => {
    const title = row.event ? row.event.name + '（' + row.names.filter(n => state.tracked.includes(n)).join('、') + '）' : row.names[0];
    return '第' + row.turn + '回合 · ' + row.source + ' · ' + row.confidence + ' · ' + title + ' — ' + row.text.slice(0, 96);
  });
  return '【关注情报】仅在剧情相关时引用。快讯仅在这里收到，未必发生在这里。传闻仍须查证，亲历只证实本人行动，不预判结局。\n' + lines.join('\n');
}

export function intelDraft(row: CosmosClue): string {
  const title = row.event?.name || row.names[0];
  return '我想调查「' + title + '」的' + (row.archived ? '旧闻' : '线索') + '，从「' + row.text.slice(0, 86)
    + '」入手，寻找可靠来源，核实现在的情况。';
}
