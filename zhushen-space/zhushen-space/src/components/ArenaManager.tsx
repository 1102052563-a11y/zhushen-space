import { useArena } from '../store/arenaStore';
import { ForgeHead, ForgeSwitch } from './ForgeSettings';
import SharedFeatureApi from './SharedFeatureApi';

export default function ArenaManager() {
  const config = useArena((s) => s.config);
  const setConfig = useArena((s) => s.setConfig);
  const ladders = useArena((s) => s.ladders);
  const defeated = useArena((s) => s.defeated);

  return <div className="forge-settings">
    <ForgeHead id="arena" title="竞技场" action={<ForgeSwitch label="启用竞技场" checked={config.enabled}
      onChange={() => setConfig({ enabled: !config.enabled })} />}>
      仅在乐园内开放。榜单、对手、奖励和排名战战报均使用下方共享接口。
    </ForgeHead>
    <SharedFeatureApi group="forge" />
    <section className="fs-body">
      <div className="fs-line"><h3>挑战规则</h3></div>
      <p>一阶起开放本阶竞技场，五阶起可参加强者争霸战，六阶需取得前 50 名资格。七阶起进入树之竞技场。</p>
      <p>挑战胜利后取代对手名次，前 100 名的奖励会放入背包。</p>
      <div className="fs-result"><span>已缓存榜单 {Object.keys(ladders).length} 个</span><span>击败记录 {defeated.length} 条</span></div>
    </section>
  </div>;
}
