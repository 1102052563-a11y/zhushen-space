import { getMvuNumbers, type MvuNumbers } from '../systems/mvu/abilityNumbers';
import './AbilityNumbers.css';

const sourceLabels = { explicit: '原始数值', mixed: '部分本地补齐', local: '本地计算' };
const scopeLabels = { combat: '战斗', attribute: '常驻属性', field: '场外' };

type Metric = { label: string; value: string };
type Props = {
  data: MvuNumbers;
  extra?: Metric[];
  context?: Metric[];
  preview?: Metric[];
};

// 列表只呈现已入档的量化规则。场外能力没有战斗预估，不把叙事中的数字伪装成伤害。
export function AbilityNumbers({ data, extra = [], context = [], preview = [] }: Props) {
  const metrics = [...data.metrics, ...extra].filter((m, i, all) => m.value &&
    all.findIndex(x => x.value === m.value && x.label === m.label) === i);
  const estimates = data.scope === 'combat' ? preview : [];
  return <section className="ability-values" data-scope={data.scope} aria-label={data.profile + '数值'}>
    <div className="ability-values-head">
      <strong>{data.profile}</strong>
      {data.profile !== scopeLabels[data.scope] && <span>{scopeLabels[data.scope]}</span>}
      <small>{sourceLabels[data.source]}</small>
    </div>
    {!!metrics.length && <dl className="ability-values-grid">{metrics.map(({ label, value }, index) =>
      <div key={index}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>}
    {!!context.length && <dl className="ability-values-context">{context.map(({ label, value }) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
    {!!estimates.length && <div className="ability-values-preview">
      <dl>{estimates.map(({ label, value }) =>
        <div key={label}><dt>{label}</dt><dd>≈ {value}</dd></div>)}
      </dl>
      <small>{estimates.some(m => m.label === '命中总伤害')
        ? '按普通战斗的单个目标估算，未计敌方防御、暴击与临时状态。'
        : '以自身为目标估算，实际效果受目标属性与战斗状态影响。'}</small>
    </div>}
    {data.scope === 'field' && <small>用于剧情判断，不参与战斗结算。</small>}
  </section>;
}

export function GearNumbers({ numeric }: { numeric?: unknown }) {
  const data = getMvuNumbers(numeric);
  if (!data) return null;
  if (!data.metrics.length) return <small className="ability-values-origin">装备数值 · {sourceLabels[data.source]}</small>;
  return <AbilityNumbers data={data} />;
}
