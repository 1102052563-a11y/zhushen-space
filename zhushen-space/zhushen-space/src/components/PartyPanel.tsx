import './AtlasViews.css';
import { PanelMark } from './PanelChrome';
import { AtlasEmpty, ContactSearch } from './AtlasViews';
import { useState } from 'react';
import { useNpc, type NpcRecord } from '../store/npcStore';
import { isDmableTag } from '../store/dmStore';
import { lvFromRealm } from '../systems/derivedStats';
import { TierBadge } from './resonance/RankBadge';
import BioBadge from './BioBadge';
import { useHoloViewer } from '../store/holoViewerStore';
import { useMisc } from '../store/miscStore';
import { useTeam } from '../store/adventureTeamStore';
import { partyCandidate, registerPartyMember } from '../systems/partyRoster';
import { isHomeWorld } from '../systems/worldScope';

/* 临时队伍：本世界临时组队的同伴（主角是队长），与「冒险团」不同——世界结束即自动解散。
   - 来源：📡 公共频道·组队帖「＋加入」/「邀请入队」，或剧情中招募
   - 点击某人 → 跳转 NPC 详情面板
   - 「移出队伍」= 退队（仍保留为 NPC 档案，只是不再随队行动） */

function PartyCard({ npc, onOpen, onLeave, onKick, onDm }: { npc: NpcRecord; onOpen: () => void; onLeave: () => void; onKick: () => void; onDm?: () => void }) {
  const lv = lvFromRealm(npc.realm);
  const tier = (npc.realm || '').split(/[·|]/)[0] || '';
  const role = npc.partyRole || (npc.realm || '').split('|')[1]?.trim() || npc.profession || '队友';
  return (
    <div
      onClick={onOpen}
      className="atlas-contact group flex gap-2.5 p-2 rounded-xl border border-edge bg-panel/70 hover:border-sky-400/40 hover:bg-sky-400/5 transition-colors cursor-pointer"
    >
      <div className="atlas-avatar relative shrink-0 w-12 h-12 rounded-lg overflow-hidden border border-edge/60 bg-void/60">
        {npc.avatar ? (
          <img src={npc.avatar} alt={npc.name}
            onClick={(e) => { e.stopPropagation(); useHoloViewer.getState().showNpc(npc); }}
            title="点击查看大图" className="w-full h-full object-cover cursor-zoom-in" />
        ) : (
          <div className="atlas-monogram">{Array.from(npc.name || npc.id)[0]}</div>
        )}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-1.5">
          <button type="button" className="atlas-person-name" title={npc.name || npc.id} onClick={e => { e.stopPropagation(); onOpen(); }}>{npc.name || npc.id}</button>
          <span className="text-[10px] font-mono px-1 py-0.5 rounded border border-sky-500/50 text-sky-300/80 bg-sky-900/20 shrink-0" title="临时队友">{npc.partyNextWorld ? '下趟同行' : '队友'}</span>
          <span className={`text-[10px] font-mono px-1 py-0.5 rounded border shrink-0 ${npc.onScene ? 'border-emerald-600/40 text-emerald-300/70' : 'border-edge text-dim/40'}`}>{npc.onScene ? '在场' : '离场'}</span>
        </div>
        <div className="text-[11px] font-mono text-dim/60 truncate mt-0.5">
          {tier && <TierBadge tier={tier} />}
          {lv > 0 && <span className="text-dim/50"> Lv.{lv}</span>}
          {role && <span className="text-sky-300/55"> · {role}</span>}
        </div>
        <div className="flex items-center gap-2 text-[10px] font-mono mt-0.5 text-dim/45 truncate">
          {npc.profession && <span className="text-violet-300/60">{npc.profession}</span>}
          {npc.bioStrength && <BioBadge text={npc.bioStrength} size="xs" className="shrink-0" title="生物强度" />}
          {npc.personality && <span className="truncate">{npc.personality}</span>}
        </div>
      </div>
      <div className="atlas-contact-actions shrink-0 self-start flex flex-col items-end gap-1">
        {onDm && (
          <button onClick={(e) => { e.stopPropagation(); onDm(); }} title={`私信 ${npc.name || npc.id}`}
            className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-cyan-500/40 text-cyan-300/80 hover:bg-cyan-900/25 transition-colors">私信</button>
        )}
        <button onClick={(e) => { e.stopPropagation(); if (confirm(`让 ${npc.name || npc.id} 退出临时队伍？\n仅离队，仍保留其 NPC 档案。`)) onLeave(); }} title="退出队伍（保留 NPC 档案）"
          className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-edge text-dim/45 hover:text-slate-200 hover:border-dim/40 transition-colors">移出队伍</button>
        <button onClick={(e) => { e.stopPropagation(); if (confirm(`踢出并彻底删除「${npc.name || npc.id}」？\n将一并移除其 NPC 档案与技能数据，不可恢复。`)) onKick(); }} title="踢出并彻底删除该 NPC（不可恢复）"
          className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-blood/50 text-blood/80 hover:bg-blood/15 transition-colors">踢出并删除</button>
      </div>
    </div>
  );
}

export default function PartyPanel({ onClose, onOpenNpc, onDm, blocked }: { onClose: () => void; onOpenNpc: (id: string) => void; onDm?: (id: string) => void; blocked?: string }) {
  const npcs = useNpc((s) => s.npcs);
  const leaveParty = useNpc((s) => s.leaveParty);
  const hardRemoveNpc = useNpc((s) => s.hardRemoveNpc);
  const currentWorld = useMisc(s => s.worldName?.trim() || '');
  const away = useTeam(s => s.dispatchActive?.memberIds);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');
  const options = Object.values(npcs).filter(n => partyCandidate(n, currentWorld, away))
    .sort((a, b) => Number(!!b.isFriend) - Number(!!a.isFriend) || (b.lastSeenTurn ?? 0) - (a.lastSeenTurn ?? 0));
  const candidate = options.find(n => n.id === selected);

  function confirmParty() {
    if (!candidate || blocked) return;
    if (!registerPartyMember(candidate.id, currentWorld, candidate.name)) {
      setNotice('人物状态已变化，请重新选择。');
      setSelected('');
      return;
    }
    setQuery('');
    setSelected('');
    setAdding(false);
    setNotice(candidate.name + ' 已登记。' + (isHomeWorld(currentWorld) ? '下次进入任务世界时同行。' : '本次任务结束后解散。'));
  }

  const list = Object.values(npcs)
    .filter((r) => r.partyMember && !r.isDead)
    .sort((a, b) => (a.onScene === b.onScene ? (b.updatedAt ?? 0) - (a.updatedAt ?? 0) : a.onScene ? -1 : 1));

  const world = list.find((r) => r.partyWorld)?.partyWorld || '';
  const [query, setQuery] = useState('');
  const match = query.trim().toLowerCase();
  const shown = match ? list.filter(r => [r.name, r.id, r.npcTag, r.realm, r.profession, r.partyRole, r.title].some(value => String(value ?? '').toLowerCase().includes(match))) : list;


  return (
    <div data-sheet-veil="" className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div data-sheet="Party" data-escape-layer="" role="dialog" aria-label="临时队伍" aria-modal="true" className="atlas-view atlas-party w-full max-w-3xl h-[82dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
          <PanelMark id="party" />
          <div className="flex-1 min-w-0">
            <div data-sheet-title="" className="text-base font-bold text-slate-100">临时队伍 <span className="text-[12px] font-mono text-dim/50">{list.length}</span></div>
            <div className="text-[12px] font-mono text-dim/60 truncate">主角是队长·随队行动{world ? ` · 当前世界：${world}` : ''}</div>
          </div>
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg transition-colors">✕</button>
        </header>

        <div className="shrink-0 max-h-[52%] overflow-auto px-5 py-3 border-b border-edge bg-panel/50 text-xs text-dim leading-relaxed">
          <div className="flex items-center flex-wrap gap-2">
            <button type="button" className="px-3 py-2 rounded border border-god/50 text-god hover:bg-god/10 disabled:opacity-50"
              disabled={!!blocked && !adding} aria-expanded={adding}
              onClick={() => { setAdding(!adding); setSelected(''); setNotice(''); }}>
              {adding ? '取消登记' : '登记剧情队友'}
            </button>
            <span>{blocked || '回到乐园后解散，保留人物档案。有冒险团可申请转正。'}</span>
          </div>
          {adding && <div className="space-y-2 mt-3">
            <p>只登记已经在剧情中同意组队的人。{isHomeWorld(currentWorld) ? '下次进入任务世界时同行。' : '仅在当前世界组队。'}登记会影响随队和同伴结算，不代签契约、不扣费。</p>
            {options.length ? <div className="flex flex-wrap gap-2 items-center">
              <select aria-label="选择已同意组队的人" value={selected} onChange={e => setSelected(e.target.value)}
                className="min-w-0 flex-1 basis-52 max-w-full rounded border border-edge bg-void text-slate-100 text-sm px-2 py-2">
                <option value="">选择在场人物</option>
                {options.map(n => <option key={n.id} value={n.id}>{n.name} · {n.id}{n.isFriend ? ' · 好友' : ''}{n.profession ? ' · ' + n.profession : ''}</option>)}
              </select>
              <button type="button" onClick={confirmParty} disabled={!candidate || !!blocked}
                className="px-3 py-2 border border-emerald-500/50 text-emerald-300 rounded disabled:opacity-40 hover:enabled:bg-emerald-600/10">已同意，确认入队</button>
            </div> : <p>当前没有可登记的在场人物。请先在剧情中会合，或通过频道邀请。</p>}
          </div>}
          {notice && <p className="mt-2 text-sky-300" role="status">{notice}</p>}
        </div>

        {(list.length > 3 || query) && <ContactSearch query={query} onChange={setQuery} onScene={list.filter(r => r.onScene).length} count={list.length} />}
        <div className="atlas-contacts flex-1 overflow-y-auto">
          {list.length === 0 ? (
            <AtlasEmpty id="party" title="还没有临时队友">已在剧情中组队可直接登记，也可从频道的组队帖邀请同行。</AtlasEmpty>
          ) : shown.length === 0 ? (
            <AtlasEmpty id="party" title="没有找到匹配的角色" action={<button onClick={() => setQuery('')}>清除搜索</button>} />
          ) : (
            shown.map((r) => (
              <PartyCard key={r.id} npc={r}
                onOpen={() => onOpenNpc(r.id)}
                onLeave={() => { leaveParty(r.id); setNotice(r.name + ' 已离队，档案已保留。'); }}
                onKick={() => { hardRemoveNpc(r.id); setNotice(''); }}
                onDm={onDm && isDmableTag(r.npcTag) ? () => onDm(r.id) : undefined} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
