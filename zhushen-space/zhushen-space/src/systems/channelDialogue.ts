import type { ChannelItemInfo, ChannelKey, ChannelMessage } from '../store/channelStore';

// 只取公开频道内写在帖面上的消息。保留说话人、对象和货物，不把私信、报价、背包或剧情底稿混进去。
const clip = (s: unknown, size = 72) => typeof s === 'string' || typeof s === 'number'
  ? String(s).replace(/\s+/g, ' ').trim().slice(0, size) : '';

export function offerDetails(o: ChannelItemInfo | undefined) {
  if (!o) return '';
  return [['耐久',o.durability],['门槛',o.requirement],['词缀',o.affix],['效果',o.effect],['攻防',o.combatStat],['评分',o.score]]
    .map(([title, value]) => clip(value, 42) && title + ' ' + clip(value, 42)).filter(Boolean).join('，').slice(0, 160);
}

export function channelContext(messages: ChannelMessage[], keys: ChannelKey[], each?: number) {
  return keys.map(key => {
    const recent = messages.filter(m => m.channel === key).slice(0, each ?? (key === 'general' ? 6 : 3));
    if (!recent.length) return '';
    // 身份只列一次，让同一人的几句原话能连着读，避免模型把职业和脾气写成台词。
    const profiles = new Map<string, string>();
    const lines = recent.map(m => {
      const author = m.byPlayer ? '玩家' : clip(m.authorName, 20);
      if (!m.byPlayer && m.authorTag !== '系统' && !profiles.has(author)) {
        const profile = [m.authorTier, m.authorJob, m.authorPersona, m.authorStrength]
          .map(x => clip(x, 30)).filter(Boolean).join('·');
        if (profile) profiles.set(author, profile);
      }
      const to = m.replyToName ? '→' + clip(m.replyToName, 20) : '';
      const goods = key === 'trade' && m.offer ? [
        clip(m.offer.itemName, 22), clip(m.offer.gradeDesc, 8), clip(m.offer.price, 12) + clip(m.offer.currency, 9),
        m.fulfilled || m.traded ? '已成交，勿再招揽' : offerDetails(m.offer),
      ].filter(Boolean).join(' ') : '';
      return author + to + '「' + clip(m.content, 108) + '」' + goods;
    });
    const roster = Array.from(profiles, ([name, profile]) => name + '（' + profile + '）').join('、');
    return '[' + key + ']' + (roster ? ' 身份备忘 ' + roster : '') + '\n' + lines.reverse().join('\n');
  }).filter(Boolean).join('\n') || '（暂无）';
}

export function quoteContext(m: ChannelMessage) {
  const o = m.offer;
  const item = m.kind === 'sell' && o ? o.bundle?.length
    ? o.bundle.slice(0, 4).map(it => [clip(it.itemName, 24), offerDetails(it)].filter(Boolean).join(' ')).join('；')
    : offerDetails(o) : '';
  const prior = (m.quotes ?? []).map(q => [
    clip(q.fromName, 20), q.barter ? '换物' : '', clip(q.itemName, 18), q.price + clip(q.currency, 8), clip(q.note, 48),
  ].filter(Boolean).join(' '));
  return [
    item && '货况 ' + item,
    prior.length && '本帖已有报价（原价仍有效）' + prior.join('；'),
    '最多再报 ' + Math.max(0, 4 - prior.length) + ' 条',
  ].filter(Boolean).join('。');
}

type AuthorFields = Pick<ChannelMessage,'authorName'|'authorTier'|'authorPersona'|'authorJob'|'authorStrength'>;
export function readAuthorName(value: unknown) {
  return typeof value === 'string' ? value.split('|')[0].trim().slice(0,20) : '';
}
export function isPlayerAuthor(name: unknown, player: string) {
  const author = readAuthorName(name);
  return !!author && [readAuthorName(player),'主角','我','玩家','玩家本人'].includes(author);
}

// 旧 ID 优先使用最近一次在本频道公开过的身份，新发言只补空项。仅跨同一批次或本地记录续用。
export function channelCast(messages: ChannelMessage[]) {
  const cast = new Map<string, AuthorFields>();
  for (const m of messages) {
    if (m.byPlayer || m.channel === 'system') continue;
    const key = m.channel + '/' + readAuthorName(m.authorName);
    if (!cast.has(key)) cast.set(key, m);
  }
  return (channel: ChannelKey, raw: Record<string, unknown>): AuthorFields => {
    const authorName = readAuthorName(raw.author ?? raw.authorName) || '某契约者';
    const key = channel + '/' + authorName;
    const old = cast.get(key);
    const person = {
      authorName,
      authorTier: old?.authorTier || clip(raw.tier ?? raw.authorTier, 24) || undefined,
      authorJob: old?.authorJob || clip(raw.job ?? raw.authorJob, 30) || undefined,
      authorPersona: old?.authorPersona || clip(raw.persona ?? raw.authorPersona, 40) || undefined,
      authorStrength: old?.authorStrength || clip(raw.strength ?? raw.authorStrength, 24) || undefined,
    };
    if (channel !== 'system' && authorName !== '某契约者') cast.set(key, person);
    return person;
  };
}

export function replyPause(content: string) {
  // 两个字的追问先到，长解释多等片刻；总延迟封顶。
  return 290 + Math.min(content.length, 48) * 18 + Math.round(Math.random() * 300);
}

// 为整批被过滤的结果保留各类原因与条数，避免给玩家列出一串猜测。
export function rejectionSummary() {
  const counts = new Map<string, number>();
  return {
    skip(reason: string): false { counts.set(reason, (counts.get(reason) ?? 0) + 1); return false; },
    explain() { return [...counts].map(([reason, count]) => reason + ' ×' + count).join('，') || '返回结果未产生有效内容'; },
  };
}
