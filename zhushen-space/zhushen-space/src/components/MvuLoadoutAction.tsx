import { useState } from 'react';
import { useTeam } from '../store/adventureTeamStore';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { useNpc } from '../store/npcStore';
import { availableMvuNpc } from '../systems/mvu/cast';
import { castName } from '../systems/mvu/castScene';
import { loadoutCounts, MINIMUM } from '../systems/mvu/loadoutMinimum';
import { isPetLike } from '../systems/petEvolution';

const categories = [['gear', '装备'], ['skills', '技能'], ['traits', '天赋']] as const;

export default function MvuLoadoutAction({ onFill }: { onFill: (npcId: string) => void }) {
  const [selected, select] = useState('');
  const npcs = useNpc(s => s.npcs);
  const characters = useCharacters(s => s.characters);
  // 与本轮能参与演化的成员范围一致。切换世界、派遣队伍时也要刷新名单。
  useMisc(s => s.worldName);
  useTeam(s => s.dispatchActive);
  const list = Object.values(npcs).filter(n => n.onScene && !isPetLike(n) && availableMvuNpc(n)).map(n => {
    const ch = characters[n.id];
    const counts = loadoutCounts(n.items, ch?.skills, ch?.traits);
    const missing = categories.reduce((sum, [key]) => sum + Math.max(0, MINIMUM[key] - counts[key]), 0);
    return { npc: n, counts, missing };
  });
  const active = list.find(row => row.npc.id === selected) ?? (list.length === 1 ? list[0] : undefined);
  const items = active?.npc.items ?? [];
  if (!list.length) return <p className="pt-2 text-dim">当前没有可补录的在场 NPC。</p>;
  return <div className="mt-2 space-y-2 rounded-md border border-edge bg-void/40 p-3">
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="选择补录人物" className="min-h-10 min-w-0 max-w-full flex-[1_1_12rem] rounded-md border border-edge bg-panel px-2"
        value={active?.npc.id ?? ''} onChange={e => select(e.target.value)}>
        {!active && <option value="" disabled>选择在场 NPC</option>}
        {list.map(({ npc, missing }) => <option key={npc.id} value={npc.id}>
          {castName(npc)} · {npc.id} · {missing ? '缺 ' + missing + ' 项' : '已达标'}
        </option>)}
      </select>
      <button type="button" disabled={!active} onClick={() => active && onFill(active.npc.id)}
        className="min-h-10 flex-auto rounded-md border border-god/40 bg-god/5 px-3 py-2 text-god hover:bg-god/10 disabled:opacity-40">
        补录所选人物
      </button>
    </div>
    {active && <div aria-live="polite" className="space-y-1.5">
      <div className="grid grid-cols-3 gap-1.5">
        {categories.map(([key, label]) => {
          const have = active.counts[key], need = MINIMUM[key] - have;
          return <div key={key} className="min-w-0 rounded-md bg-panel/60 px-2 py-1.5">
            <div>{label} <span className="font-mono">{have}/{MINIMUM[key]}</span></div>
            <span className={need > 0 ? 'text-gold' : 'text-god'}>{need > 0 ? '还缺 ' + need : '已达标'}</span>
          </div>;
        })}
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-dim">
        <span>已穿戴 {items.filter(item => item.equipped).length}</span>
        <span>随身物品 {items.filter(item => !item.equipped).length}</span>
        <span>称号 {characters[active.npc.id]?.titles?.length ?? 0}</span>
      </div>
    </div>}
    <p className="leading-relaxed text-dim">未穿戴的装备也计入。已达标仍可追加。装备、技能、天赋效果分别至少 30、40、30 字，过短条目会跳过并提示。确认后单独请求一次，只给所选人物补录，保留已有条目，主角不获得物品。</p>
  </div>;
}
