import type { EvolutionReport } from './evolutionSchedule';
import { useGame } from '../store/gameStore';
import { effectiveResource } from './derivedStats';
import { playerMaxHp, playerMaxEp } from './playerVitals';
import { useItems } from '../store/itemStore';
import { usePlayer } from '../store/playerStore';
import { useFaction } from '../store/factionStore';
import { useTurnInsight } from '../store/turnInsightStore';
import { useNpc } from '../store/npcStore';
import { drainArbitration } from './npcGrowthGuard';
import { useCharacters } from '../store/characterStore';
import { useMisc } from '../store/miscStore';
import { peekFacilityLog } from './facilityBridge';
import type { TurnStatusEffect } from '../store/turnInsightStore';

/** 抓取已发表和结算的回合。 */
export function captureTurnSnapshot(turn: number, evolution?: EvolutionReport) {
  try {
    const prof = usePlayer.getState().profile;
    const game = useGame.getState().player;
    const b1 = useCharacters.getState().characters['B1'];
    const mapSE = (list: TurnStatusEffect[] | undefined) => (list ?? []).map((e) => ({ name: e.name, type: e.type, effect: e.effect, source: e.source, desc: e.desc, durationDesc: e.durationDesc }));
    useTurnInsight.getState().pushSnapshot({
      turn, evolution,
      time: Date.now(),
      worldName: useMisc.getState().worldName || '',
      facilityNotes: peekFacilityLog(),   // P4·设施动态：本窗口场外动作（peek 不清空·新回合发送时清，见 callApi）
      player: (() => {
        // 上限走与面板/钳制一致的真实换算（体质×20 / 智力×15 + 装备/被动平值 + 百分比加成），勿用 gameStore 里滞后的 maxHp
        const maxHp = playerMaxHp(), maxMp = playerMaxEp();
        const it = useItems.getState();
        const equips = it.items.filter((i) => i.equipped).map((i) => ({ name: i.name, grade: i.gradeDesc, plus: i.enhanceLevel || 0 }));
        return {
          level: prof.level, attrs: { ...prof.attrs }, status: prof.status,
          statusEffects: mapSE(prof.statusEffects),
          hp: effectiveResource(game.hp, game.maxHp, maxHp), maxHp,
          mp: effectiveResource(game.mp, game.maxMp, maxMp), maxMp,
          skills: (b1?.skills ?? []).map((s) => s.name),
          titlesEquipped: (b1?.titles ?? []).find((t) => t.equipped)?.name,
          parkCoin: it.currency?.乐园币, soulCoin: it.currency?.灵魂钱币,
          equips,
        };
      })(),
      npcs: Object.fromEntries(Object.values(useNpc.getState().npcs).map((r) => [r.id, {
        name: r.name, favor: r.favor, status: r.status, motiveNow: r.motiveNow, realm: r.realm, onScene: r.onScene, statusEffects: mapSE(r.statusEffects ?? []),
      }])),
      factions: Object.fromEntries(Object.values(useFaction.getState().factions).map((f) => [f.id, {
        name: f.name, favorToPlayer: f.favorToPlayer, status: f.status, inCurrentWorld: f.inCurrentWorld,
        goal: f.goal, territory: f.territory, resources: f.resources, scale: f.scale, powerLevel: f.powerLevel, relations: f.relations, leader: f.leader,
      }])),
      arbitration: drainArbitration(),   // ⚖️ 成长仲裁：本回合被闸门驳回/夹逼的 NPC 数值变更（晚到的进下一回合快照）
    });
  } catch (e) { console.warn('[Insight] 快照失败:', e); }
}
