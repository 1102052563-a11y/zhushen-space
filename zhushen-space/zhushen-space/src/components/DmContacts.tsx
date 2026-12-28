import { useState } from 'react';
import { useDm, isDmableTag, type DmThread } from '../store/dmStore';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { useSettings } from '../store/settingsStore';
import { AtlasEmpty } from './AtlasViews';
import GameGlyph from './GameGlyph';
import { PanelMark } from './PanelChrome';

export type DmTab = 'dm' | 'group';

function Portrait({ name, avatar, group }: { name: string; avatar?: string; group?: boolean }) {
  return <span className="dm-portrait" aria-hidden="true">
    {group ? <PanelMark id="friends" compact /> : avatar ? <img src={avatar} alt="" /> : Array.from(name)[0]}
  </span>;
}

function Search({ hint, value, onChange }: { hint: string; value: string; onChange: (text: string) => void }) {
  return <label className="dm-search">
    <GameGlyph name="search" size={16} />
    <input className="border-0" type="search" aria-label={hint} placeholder={hint}
      value={value} onChange={e => onChange(e.target.value)} />
  </label>;
}

function contactText(n: NpcRecord) {
  return [n.npcTag, n.profession, n.isFriend && '好友', n.partyMember ? '随行' : n.onScene && '在场']
    .filter(Boolean).join(' · ');
}

/** 发起私信与建群共用一个选人页。联系人只取当前存档中允许通讯的角色。 */
export function DmContactPicker({ tab, onCreated, onOpenChannel }: {
  tab: DmTab; onCreated: (threadId: string) => void; onOpenChannel?: () => void;
}) {
  const npcs = useNpc(s => s.npcs);
  const incoming = useSettings(s => s.inlineComm?.on);
  const threads = useDm(s => s.threads);
  const [query, setQuery] = useState('');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const group = tab === 'group';
  const candidates = Object.values(npcs)
    .filter(n => n.name?.trim() && isDmableTag(n.npcTag) && !n.isDead && !n.archived)
    .sort((a, b) => Number(!!b.partyMember) - Number(!!a.partyMember) ||
      Number(!!b.isFriend) - Number(!!a.isFriend) || (b.favor ?? 0) - (a.favor ?? 0));
  const match = query.trim().toLowerCase();
  const shown = candidates.filter(n => [n.name, n.id, contactText(n)].some(s => s.toLowerCase().includes(match)));
  const members = candidates.filter(n => picked[n.id]).map(n => ({ id: n.id, name: n.name.trim() }));
  const groupName = name.trim() || (members.length ? `${members[0].name}们的小群` : '');
  const existing = threads[`g:${groupName}`];

  function openDm(n: NpcRecord) {
    // 从频道建档的记录仍可能使用原先的 n: 会话键，优先续聊。
    const prior = Object.values(threads).find(t => t.kind !== 'group' && t.targetId === n.id);
    onCreated(useDm.getState().openThread({
      id: prior?.id, targetId: n.id, targetName: n.name, targetTag: n.npcTag,
      targetTier: n.realm?.split(/[·|]/)[0], targetJob: n.profession,
      targetPersona: n.personality, targetStrength: n.bioStrength,
    }));
  }

  if (candidates.length < (group ? 2 : 1)) return <div className="dm-no-contacts overflow-y-auto">
    <AtlasEmpty id={group ? 'friends' : 'dm'} title={group ? '建群还需要更多成员' : '还没有可私信的联系人'}
      action={onOpenChannel && <button onClick={onOpenChannel}>前往公共频道</button>}>
      {group ? `建群至少需要邀请两位已建档的契约者、随从或宠物。当前可邀请 ${candidates.length} 位。` :
        '已建档的契约者、随从和宠物会出现在这里。'}
      <br />也可以在公共频道私信发帖人，再为对方生成档案。
      {!group && <><br />{incoming ? '主动来讯已开启。推进剧情时，陌生契约者也可能找你交易或组队。' :
        '打开右上角的「来讯」，就有机会收到交易或组队邀请。'}</>}
    </AtlasEmpty>
  </div>;

  return <section className="dm-picker" aria-label={group ? '新建群聊' : '发起私信'}>
    <div className="dm-picker-heading">
      <h3>{group ? '新建群聊' : '发起私信'}</h3>
      <span>{group ? '选择至少 2 位成员' : `${candidates.length} 位联系人`}</span>
    </div>
    {group && <input className="dm-group-name" aria-label="群名" value={name}
      onChange={e => setName(e.target.value)} placeholder="群名（留空自动命名）" />}
    <Search hint="搜索姓名、身份或编号" value={query} onChange={setQuery} />
    <div className="dm-contacts overflow-y-auto">
      {shown.map(n => <button className="dm-person" key={n.id}
        aria-pressed={group ? !!picked[n.id] : undefined}
        onClick={() => group ? setPicked(prev => ({ ...prev, [n.id]: !prev[n.id] })) : openDm(n)}>
        <Portrait name={n.name} avatar={n.avatar} />
        <span className="dm-person-text">
          <strong>{n.name}</strong>
          <small>{contactText(n)}</small>
        </span>
        {group ? <span className="dm-check" aria-hidden="true">{picked[n.id] && '✓'}</span> :
          <span className="dm-contact-verb"><GameGlyph name="chat" size={15} />私信</span>}
      </button>)}
      {!shown.length && <div className="dm-no-match">没有找到联系人<button onClick={() => setQuery('')}>清除搜索</button></div>}
    </div>
    {group && <footer className="dm-picker-footer">
      {existing && <p>已有「{groupName}」，确认后会将所选成员加入这个群聊。</p>}
      <div>
        <span>已选 {members.length} 人</span>
        <button className="dm-primary" disabled={members.length < 2}
          onClick={() => onCreated(useDm.getState().createGroupThread(groupName, members))}>
          {existing ? '加入原群' : '创建群聊'}
        </button>
      </div>
    </footer>}
  </section>;
}

function preview(t: DmThread) {
  const last = t.messages.at(-1);
  if (!last) return t.kind === 'group' ? t.members?.map(m => m.name).join('、') : '还没有消息';
  const who = last.from === 'player' ? '我' : last.senderName;
  return (who ? who + '：' : '') + (last.kind === 'sticker' ? '[表情] ' : '') + last.text;
}

function shortTime(ts?: number) {
  if (!ts) return '';
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
    : `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function DmInbox({ list, selected, tab, onSelect }: {
  list: DmThread[]; selected?: string; tab: DmTab; onSelect: (id: string) => void;
}) {
  const npcs = useNpc(s => s.npcs);
  const [query, setQuery] = useState('');
  const match = query.trim().toLowerCase();
  const shown = list.filter(t => [t.targetName, ...(t.members ?? []).map(m => m.name)]
    .some(name => name.toLowerCase().includes(match)));
  return <aside className="dm-inbox" aria-label="会话列表">
    <Search hint={tab === 'dm' ? '搜索联系人' : '搜索群名或成员'} value={query} onChange={setQuery} />
    <div className="overflow-y-auto">
      {!shown.length && <div className="dm-no-match">未找到会话<button onClick={() => setQuery('')}>清除搜索</button></div>}
      {shown.map(t => <button key={t.id} aria-current={selected === t.id} onClick={() => onSelect(t.id)}
        className="dm-person" title={t.targetName}>
        <Portrait name={t.targetName} avatar={t.targetId ? npcs[t.targetId]?.avatar : undefined} group={t.kind === 'group'} />
        <span className="dm-person-text">
          <strong>{t.targetName}</strong><small>{preview(t)}</small>
        </span>
        <span className="dm-person-status">
          <time>{shortTime(t.messages.at(-1)?.ts)}</time>
          {!!t.unread ? <b className="dm-unread">{t.unread}</b> : t.kind === 'group' ?
            <span>{(t.members?.length ?? 0) + 1} 人</span> : !t.archived && <span>未建档</span>}
        </span>
      </button>)}
    </div>
  </aside>;
}
