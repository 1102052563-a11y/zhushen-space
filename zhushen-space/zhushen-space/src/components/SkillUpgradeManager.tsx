import { useState } from 'react';
import { useEnhance } from '../store/enhanceStore';
import { SUBPROF_MASTERY_LADDER, SUBPROF_MASTERY_PER_SKILLPOINT } from '../store/subProfTreeStore';
import {
  crossesWatershed, levelUpCoinCost, masteryCoinCost, rarityUpCoinCost, SKILL_RARITIES, TALENT_RARITIES,
} from '../systems/skillUpgrade';
import SharedFeatureApi from './SharedFeatureApi';
import { coinText, ForgeHead, ForgeNumber, ForgeSwitch } from './ForgeSettings';

function UpgradeEstimate() {
  const [kind, setKind] = useState<'normal' | 'golden' | 'profession'>('normal');
  const [tier, setTier] = useState(0);
  const [level, setLevel] = useState(9);
  const [quantity, setQuantity] = useState(1);
  const [mastery, setMastery] = useState(0);
  const normal = kind === 'normal';
  const golden = kind === 'golden';
  const maxTier = SKILL_RARITIES.length - 1;
  const limit = SUBPROF_MASTERY_LADDER.at(-1)!.min;
  const start = golden ? Math.min(tier, maxTier - 1) : tier;
  const max = golden ? maxTier - start : normal ? 30 :
    Math.min(30, Math.ceil((limit - mastery) / SUBPROF_MASTERY_PER_SKILLPOINT));
  const count = Math.min(quantity, max);
  const cost = normal ? levelUpCoinCost(SKILL_RARITIES[start], level, count)
    : golden ? rarityUpCoinCost(start, count) : masteryCoinCost(mastery, count);
  const grade = (index: number) => SKILL_RARITIES[index] + ' / ' + TALENT_RARITIES[index];
  return <section className="fs-body">
    <div className="fs-line"><h3>费用试算</h3><span>只预览，不扣费</span></div>
    <div className="fs-tabs">
      {(['normal', 'golden', 'profession'] as const).map(k => <button key={k} type="button" aria-pressed={k === kind}
        onClick={() => { setKind(k); setQuantity(1); }}>
        {k === 'normal' ? '普通升级' : k === 'golden' ? '黄金质变' : '副职业进修'}
      </button>)}
    </div>
    <div className="fs-fields">
      {kind !== 'profession' ? <label className="fs-field">
        {normal ? '当前技能品级' : '当前技能 / 天赋品级'}
        <select value={start} onChange={e => { setTier(Number(e.target.value)); setQuantity(1); }}>
          {SKILL_RARITIES.slice(0, golden ? maxTier : undefined).map((name, i) =>
            <option key={name} value={i}>{normal ? name : grade(i)}</option>)}
        </select>
      </label> : <ForgeNumber label="当前熟练度" value={mastery} min={0} max={limit - 1}
        onChange={v => { setMastery(v); setQuantity(1); }} />}
      {normal && <ForgeNumber label="当前等级" value={level} min={1} max={9999} onChange={setLevel} />}
      <ForgeNumber label={golden ? '提升档数' : normal ? '提升等级数' : '进修次数'} value={count}
        min={1} max={max} onChange={setQuantity} />
    </div>
    <div className="fs-result">
      <span>{normal ? 'Lv.' + level + ' → Lv.' + (level + count) : golden ? grade(start) + ' → ' + grade(start + count)
        : '熟练度 ' + mastery + ' → ' + (mastery + count * SUBPROF_MASTERY_PER_SKILLPOINT)}</span>
      <strong>{count} {golden ? '黄金技能点' : '技能点'} <small>或</small> {coinText(cost)} 乐园币</strong>
    </div>
    <p>{normal
      ? (crossesWatershed(level, level + count) ? '本次跨过整十级，可新增效果。' : '本次仅提升数值。到达整十级时可新增效果。')
      : golden ? '主角每投入 1 点黄金技能点提升一档。技能和天赋按目标品级计价。'
      : '每次增加 ' + SUBPROF_MASTERY_PER_SKILLPOINT + ' 熟练度，按每次进修前的档位计费。达到宗师后停止进修。'}</p>
  </section>;
}

export default function SkillUpgradeManager() {
  const { skillPayment, skillStartTab, skillConfirm } = useEnhance(s => s.settings);
  const update = useEnhance(s => s.setSettings);
  return <div className="forge-settings">
    <ForgeHead id="skillUp" title="技能强化">设置技能升级面板的默认选项，提前核对升级与进修的花费。</ForgeHead>
    <SharedFeatureApi group="forge" />
    <section className="fs-body">
      <div className="fs-line"><h3>操作偏好</h3>
        <button type="button" className="fs-btn" onClick={() =>
          update({ skillPayment: 'points', skillStartTab: 'upgrade', skillConfirm: false })}>恢复默认</button>
      </div>
      <div className="fs-fields">
        <label className="fs-field">默认打开
          <select value={skillStartTab === 'fuse' ? 'fuse' : 'upgrade'}
            onChange={e => update({ skillStartTab: e.target.value === 'fuse' ? 'fuse' : 'upgrade' })}>
            <option value="upgrade">技能升级</option><option value="fuse">技能融合</option>
          </select>
        </label>
        <label className="fs-field">默认支付方式
          <select value={skillPayment === 'coin' ? 'coin' : 'points'}
            onChange={e => update({ skillPayment: e.target.value === 'coin' ? 'coin' : 'points' })}>
            <option value="points">技能点 / 黄金技能点</option><option value="coin">乐园币</option>
          </select>
        </label>
      </div>
      <p>可在每次升级前改选支付方式。从技能树或副职业进入时，会直接打开对应的升级页。</p>
      <div className="fs-line fs-rule">
        <div><h4>结算前确认</h4><p>升级、质变和进修前显示目标及花费。取消后不扣费。</p></div>
        <ForgeSwitch checked={skillConfirm === true} label="结算前确认" onChange={() => update({ skillConfirm: !skillConfirm })} />
      </div>
    </section>
    <UpgradeEstimate />
  </div>;
}
