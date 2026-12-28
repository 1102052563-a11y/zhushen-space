import { useShallow } from 'zustand/react/shallow';
import { useTeam } from '../store/adventureTeamStore';
import { useMp } from '../store/multiplayerStore';
import { activeApiRoute, useSettings } from '../store/settingsStore';
import { supportsVariableMode, useVariableMode } from '../store/variableMode';
import { evolutionInterval } from '../systems/evolutionSchedule';
import { teamApiChain, teamApiReady } from '../systems/teamApi';

/** 游戏面板和设置页共用调度间隔、实际路由与模式判定。 */
export function useTeamEvolutionStatus() {
  const single = useMp(s => supportsVariableMode(s.status));
  const mvu = useVariableMode(s => s.mode === 'mvu') && single;
  const team = useTeam(useShallow(s => ({
    teamApi: s.teamApi, teamUseSharedApi: s.teamUseSharedApi,
    enabled: s.settings.enabled, frequency: s.settings.frequency,
  })));
  const { model, viaRoute, hasRoute, interval } = useSettings(useShallow(s => ({
    model: teamApiChain(team, s)[0]?.modelId,
    viaRoute: activeApiRoute(s, 'team').some(teamApiReady),
    hasRoute: !!s.apiRoutes?.team?.length,
    interval: evolutionInterval(s.phaseSched?.team, team.frequency),
  })));
  const shared = team.teamUseSharedApi;
  const mode = shared ? '仅常规' : '独立 API';
  const frequency = interval === 1 ? '每回合' : `每 ${interval} 回合`;
  const blocked = mvu && shared;
  const active = team.enabled && !blocked && !!model;
  const status = !team.enabled ? '自动演化已关闭'
    : blocked ? 'MVU 下暂停演化，请选择独立 API'
    : !model ? (!shared && hasRoute ? '所选路由均不可用' : '请补全接口配置')
    : `${mvu ? 'MVU' : '常规'} · ${frequency}演化一次`;
  return { shared, mode, mvu, hasRoute, viaRoute, model, frequency, active, status };
}
