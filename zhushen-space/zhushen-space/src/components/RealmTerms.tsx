import { realmIdentity } from '../systems/realmIdentity';
import './RealmTerms.css';

// 选择时就展示可执行的目标和对应权益。旧档与自定义园不补写未约定的失败条款。
export function RealmTerms({ home }: { home: string }) {
  const r = realmIdentity(home.trim() || '自定义');
  return <div className="realm-terms" aria-live="polite">
    <div className="realm-terms-line">
      <strong>{r.specialty}</strong>
      <span>{r.mission}</span>
    </div>
    <div className="realm-terms-meta">
      {r.builtin && <p>常规主线失败可能受到「{r.penalty}」，以签订的任务为准。</p>}
      <p>正常通关可兑换「{r.supply[0]}」，{r.supply[1].replace(' $ 点', '').replace(' $ ', ' ')}。{r.builtin && '有对应战果时，兑换价按基础奖励的 4% 计算，平时为 8%。'}</p>
    </div>
    <div className="realm-terms-places">
      <span>归宿 <b>{r.room}</b></span>
      <span>补给 <b>{r.shop}</b></span>
      <span>强化 <b>{r.forge}</b></span>
      <span>试炼 <b>{r.trial}</b></span>
    </div>
  </div>;
}
