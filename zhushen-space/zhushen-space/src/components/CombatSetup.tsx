import { SheetHeading, SheetEmpty } from './PanelChrome';
import { useMemo, useState } from 'react';
import { useNpc } from '../store/npcStore';
import { npcLabel } from './NpcName';
import { usePlayer } from '../store/playerStore';
import { useCombat } from '../store/combatStore';
import { useMisc } from '../store/miscStore';
import { deriveBattlefieldAffixes } from '../systems/battlefield';
import { useTeam } from '../store/adventureTeamStore';
import { correctScene, eligibleHere } from '../systems/partyRoster';
import { sceneReview } from '../systems/sceneReview';
import { useGrowthFocus } from '../systems/growthLinks';
import { useCharacters } from '../store/characterStore';
import { useSkillOwner, SkillNumbers } from './SkillNumbers';
import { getMvuNumbers } from '../systems/mvu/abilityNumbers';
import { asText } from '../store/itemStore';

/* 外置发起战斗：从当前在场 NPC 里挑选编入战斗（敌方/我方），主角 B1 自动入我方。
   确认后回调 onStart，由 App 的 startCombatWithSelection 直接建战。 */

type Pick = 'none' | 'enemy' | 'ally';

export default function CombatSetup({ onClose, onStart, sceneText, blocked }: {
  onClose: () => void;
  onStart: (picks: { enemyIds: string[]; allyIds: string[] }) => void;
  sceneText?: string;
  blocked?: string;
}) {
  const npcs = useNpc((s) => s.npcs);
  const focus = useGrowthFocus('combatSetup');
  const skill = useCharacters(s => focus?.skillId ? s.characters.B1?.skills.find(k => k.id === focus.skillId) : undefined);
  const owner = useSkillOwner('B1',skill ? [skill] : []);
  const numbers = getMvuNumbers(skill?.numeric);
  const playerName = usePlayer((s) => s.profile.name);
  const turn = useMisc(s => s.turnCount);
  const world = useMisc(s => s.worldName || '');
  const away = useTeam(s => s.dispatchActive?.memberIds);
  const onScene = useMemo(() => Object.values(npcs).filter(n => n.onScene && eligibleHere(n, world, away) &&
    (n.hp == null || n.hp > 0)), [npcs, world, away]);
  const review = useMemo(() => sceneReview(Object.values(npcs), sceneText || '', world, turn, away),
    [npcs, sceneText, world, turn, away]);
  const suggested = review.filter(r => r.check).length;
  const [reviewing, setReviewing] = useState(suggested > 0);
  const [status, setStatus] = useState('');
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  // 战场词缀预览（P1）：由当前天气+地点确定性推导；开关持久在 combat config（开战时 App 按它决定是否烘焙）
  const bfOn = useCombat((s) => s.config.battlefieldOn !== false);
  const setConfig = useCombat((s) => s.setConfig);
  const weather = useMisc((s) => s.weather);
  const location = usePlayer((s) => s.profile.location);
  const bfAffixes = useMemo(() => deriveBattlefieldAffixes(weather, location), [weather, location]);

  const enemyIds = onScene.filter(n => picks[n.id] === 'enemy').map(n => n.id);
  const allyIds = onScene.filter(n => picks[n.id] === 'ally').map(n => n.id);
  const set = (id: string, v: Pick) => setPicks((p) => ({ ...p, [id]: p[id] === v ? 'none' : v }));

  return (
    <div data-sheet-veil="" className="fixed inset-0 z-[55] flex items-center justify-center">
      <div data-sheet="combatSetup" data-escape-layer="" role="dialog" aria-modal="true" aria-label="发起战斗"
        className="w-full max-w-xl max-h-[90dvh] flex flex-col overflow-hidden">
        <SheetHeading id="combatSetup" name="发起战斗" subtitle="选择在场角色，分配敌我阵营" onClose={onClose} />
        <div className="pc-sides" aria-live="polite">
          <div><span>我方 · {allyIds.length + 1}</span>
            <p>{[playerName || '主角', ...allyIds.map(id => npcs[id] ? npcLabel(npcs[id]) : id)].join('、')}</p></div>
          <div><span>敌方 · {enemyIds.length}</span>
            <p>{enemyIds.map(id => npcs[id] ? npcLabel(npcs[id]) : id).join('、') || '待选择'}</p></div>
        </div>
        <div className="flex-1 overflow-y-auto px-4">
          {skill && <section className="my-2 p-3 bg-panel rounded border border-edge text-[13px]" aria-label="主角参战技能">
            <strong className="text-god">{skill.name}　{skill.level} · {skill.rarity || skill.skillType}</strong>
            <p>{[skill.target,skill.cost && '消耗 ' + asText(skill.cost),skill.cooldown && '冷却 ' + asText(skill.cooldown)].filter(Boolean).join(' · ')}</p>
            <p>{asText(skill.effect)}</p>
            {numbers && <SkillNumbers skill={skill} owner={owner} data={numbers} expanded />}
            <p className="opacity-75">使用当前已学版本，开战后选择技能与目标。</p>
          </section>}
          {!!review.length && <div className="pc-scene-review">
            <button type="button" aria-expanded={reviewing} onClick={() => setReviewing(v => !v)}>
              {reviewing ? '▾' : '▸'} 核对在场名单{suggested ? ' · ' + suggested + ' 人请核对' : ''}
            </button>
            {reviewing && <>
              <p>{blocked || '按正文最后的落点核对。修改立即写入人物档案，可点回原状态，不会自动组队或开战。'}</p>
              <div className="pc-scene-list">
                {review.map(({ n, excerpt, check }) => (
                  <div key={n.id} className="pc-scene-row">
                    <div className="min-w-0">
                      <b>{npcLabel(n)} · {n.id}</b>　{n.onScene ? '在场' : '离场'}{n.partyMember && ' · 队友'}
                      {check && <span className="text-amber-300"> · 请核对</span>}
                      <p>{excerpt || (n.lastSeenTurn ? '上次记录在第 ' + n.lastSeenTurn + ' 回合' : '本轮未找到现场描述')}</p>
                    </div>
                    <button type="button" disabled={!!blocked}
                      aria-label={n.name + (n.onScene ? '标为离场' : '标为在场')}
                      onClick={() => {
                        if (!correctScene(n.id, n.name, !n.onScene, world, turn)) {
                          setStatus('人物或回合状态已变，请重新核对。'); return;
                        }
                        setPicks(p => ({ ...p, [n.id]: 'none' }));
                        setStatus(n.name + (n.onScene ? ' 已离场。' : ' 已在场。') +
                          (!n.onScene && n.hp != null && n.hp <= 0 ? '需要先治疗才能参战。' : ''));
                      }}>{n.onScene ? '标为离场' : '标为在场'}</button>
                  </div>
                ))}
              </div>
            </>}
            {status && <div role="status">{status}</div>}
          </div>}
          {!onScene.length && <SheetEmpty id="npc" name="暂无可参战角色">可选择在场且有行动力的角色，重伤倒地者需要先接受治疗。</SheetEmpty>}
          {onScene.map(n => {
            const v = picks[n.id] ?? 'none';
            return <div key={n.id} className="pc-fighter">
              <div className="flex-1 min-w-0">
                <strong>{npcLabel(n)}</strong>{n.partyMember && <span className="ml-2 text-xs text-sky-300">队友</span>}
                <p>{[n.realm?.split('|').join(' · '), n.bioStrength, typeof n.favor === 'number' && '好感 ' + n.favor].filter(Boolean).join(' · ')}</p>
              </div>
              <div role="group" aria-label={npcLabel(n)}>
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
          <span>{blocked || (enemyIds.length ? '再次点击已选阵营可取消' : '至少选择一名敌人')}</span>
          <button disabled={!!blocked || !enemyIds.length} onClick={() => onStart({ enemyIds, allyIds })}>开始战斗</button>
        </footer>
      </div>
    </div>
  );
}
