import { SheetHeading, SheetEmpty } from './PanelChrome';
import { useMemo, useState } from 'react';
import { useNpc } from '../store/npcStore';
import { usePlayer } from '../store/playerStore';
import { useCombat } from '../store/combatStore';
import { useMisc } from '../store/miscStore';
import { deriveBattlefieldAffixes } from '../systems/battlefield';

/* 外置发起战斗：从当前在场 NPC 里挑选编入战斗（敌方/我方），主角 B1 自动入我方。
   确认后回调 onStart，由 App 的 startCombatWithSelection 直接建战。 */

type Pick = 'none' | 'enemy' | 'ally';

export default function CombatSetup({ onClose, onStart }: {
  onClose: () => void;
  onStart: (picks: { enemyIds: string[]; allyIds: string[] }) => void;
}) {
  const npcs = useNpc((s) => s.npcs);
  const playerName = usePlayer((s) => s.profile.name);
  const onScene = useMemo(() => Object.values(npcs).filter((n) => n.onScene && !n.isDead && (n.hp == null || n.hp > 0)), [npcs]);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  // 战场词缀预览（P1）：由当前天气+地点确定性推导；开关持久在 combat config（开战时 App 按它决定是否烘焙）
  const bfOn = useCombat((s) => s.config.battlefieldOn !== false);
  const setConfig = useCombat((s) => s.setConfig);
  const weather = useMisc((s) => s.weather);
  const location = usePlayer((s) => s.profile.location);
  const bfAffixes = useMemo(() => deriveBattlefieldAffixes(weather, location), [weather, location]);

  const enemyIds = Object.entries(picks).filter(([, v]) => v === 'enemy').map(([k]) => k);
  const allyIds = Object.entries(picks).filter(([, v]) => v === 'ally').map(([k]) => k);
  const set = (id: string, v: Pick) => setPicks((p) => ({ ...p, [id]: p[id] === v ? 'none' : v }));

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[55] flex items-center justify-center">
      <div data-sheet="combatSetup" role="dialog" aria-modal="true" aria-label="发起战斗"
        className="w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden">
        <SheetHeading id="combatSetup" name="发起战斗" subtitle="选择在场角色，分配敌我阵营" onClose={onClose} />
        <div className="pc-sides" aria-live="polite">
          <div><span>我方 · {allyIds.length + 1}</span>
            <p>{[playerName || '主角', ...allyIds.map(id => npcs[id]?.name || id)].join('、')}</p></div>
          <div><span>敌方 · {enemyIds.length}</span>
            <p>{enemyIds.map(id => npcs[id]?.name || id).join('、') || '待选择'}</p></div>
        </div>
        <div className="flex-1 overflow-y-auto px-4">
          {!onScene.length && <SheetEmpty id="npc" name="暂无可参战角色">可选择在场且有行动力的角色，重伤倒地者需要先接受治疗。</SheetEmpty>}
          {onScene.map(n => {
            const v = picks[n.id] ?? 'none';
            return <div key={n.id} className="pc-fighter">
              <div className="flex-1 min-w-0">
                <strong>{n.name || n.id}</strong>
                <p>{[n.realm?.split('|').join(' · '), n.bioStrength, typeof n.favor === 'number' && '好感 ' + n.favor].filter(Boolean).join(' · ')}</p>
              </div>
              <div role="group" aria-label={n.name || n.id}>
                <button aria-pressed={v === 'ally'} onClick={() => set(n.id, 'ally')}>我方</button>
                <button aria-pressed={v === 'enemy'} onClick={() => set(n.id, 'enemy')}>敌方</button>
              </div>
            </div>;
          })}
        </div>
        <div className="pc-battle-weather">
          <label title="按当前天气和地点计算燃烧、回蓝、护盾、先攻等战斗效果">
            <input type="checkbox" checked={bfOn} onChange={e => setConfig({ battlefieldOn: e.target.checked })} />战场词缀
          </label>
          {bfOn ? (bfAffixes.length
            ? bfAffixes.map(a => <span key={a.id} title={a.desc}>{a.emoji}{a.name}</span>)
            : '当前环境没有附加效果') : '环境不影响战斗数值'}
        </div>
        <footer className="pc-footer">
          <span>{enemyIds.length ? '再次点击已选阵营可取消' : '至少选择一名敌人'}</span>
          <button disabled={!enemyIds.length} onClick={() => onStart({ enemyIds, allyIds })}>开始战斗</button>
        </footer>
      </div>
    </div>
  );
}
