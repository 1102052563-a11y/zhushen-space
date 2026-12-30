import type { CosmosEntity } from '../store/cosmosStore';
import { cosmosTraitView, TRAIT_MAX } from '../systems/cosmosTraits';
import './CosmosTraits.css';

export function CosmosTraits({ entity }: { entity: CosmosEntity }) {
  const view = cosmosTraitView(entity);
  if (!view) return null;
  const { rule, trait } = view;
  const progress = trait?.progress ?? 0;
  const awakened = progress === TRAIT_MAX;
  const setback = trait && (trait.delta < 0 || !progress);
  const state = awakened ? '已觉醒' : setback ? '受挫' : trait ? '积累中' : '未触发';
  const change = trait?.delta ? (trait.delta > 0 ? '+' : '') + trait.delta : '';
  return (
    <section className="cs-trait" aria-label="种族特性" data-awakened={awakened} data-setback={!!setback}>
      <div className="cs-trait-title">
        <strong>{rule.name}</strong>
        <span>{state} · {progress}/{TRAIT_MAX}</span>
      </div>
      <div role="progressbar" aria-label={rule.name} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={TRAIT_MAX}>
        {Array.from({ length: TRAIT_MAX }, (_, i) => <i key={i} data-filled={i < progress} />)}
      </div>
      {trait && <p><b>第 {trait.lastTurn} 回合{change && ' ' + change}</b>{trait.reason}</p>}
      {setback && <p><b>休整</b>{rule.recovery}</p>}
      <p><b>{awakened ? '当前优势' : '觉醒后'}</b>{rule.effect}</p>
      <p className="cs-trait-rule">{rule.condition}</p>
    </section>
  );
}
