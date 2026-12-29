import { CHEST_BATCH_MAX } from '../store/chestStore';
import { ForgeHead } from './ForgeSettings';
import SharedFeatureApi from './SharedFeatureApi';

export default function ChestManager() {
  return <div className="forge-settings">
    <ForgeHead id="chest" title="开启宝箱">每只宝箱单独生成奖励，确认领取后才消耗宝箱。</ForgeHead>
    <SharedFeatureApi group="forge" initiallyOpen />
    <section className="fs-body">
      <div className="fs-line"><h3>批量开箱</h3><span>每批最多 {CHEST_BATCH_MAX} 只</span></div>
      <p>在「开箱」中选好宝箱和数量。开启不扣乐园币，每只宝箱会单独请求一次模型。</p>
      <p>可以先预览奖励。生成失败时，只重试失败的宝箱即可。</p>
    </section>
  </div>;
}
