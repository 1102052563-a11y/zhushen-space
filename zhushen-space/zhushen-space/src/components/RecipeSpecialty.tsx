import { useState } from 'react';
import type { Recipe } from '../store/characterStore';
import { chooseSpecialty, specialties, type Specialty } from '../systems/recipeSpecialty';
import { learnedMode, recipeParts } from '../systems/craftLearned';
import { pushToast } from '../store/toastStore';

export default function RecipeSpecialty({ profession, recipe }: { profession: string; recipe: Recipe }) {
  const [chosen, setChosen] = useState<Specialty>();
  if (!learnedMode(profession)) return null;
  if (recipe.specialty && Object.hasOwn(specialties, recipe.specialty))
    return <p className="text-[12px] text-emerald-400">专精 · {specialties[recipe.specialty].join('　')}</p>;
  if ((recipe.progress ?? 0) < 100) return null;
  const maySave = recipeParts(recipe).some(p => p.qty >= 2);
  return <div className="mt-2 flex flex-col gap-2 text-[13px]" onClick={event => event.stopPropagation()}>
    <div>已练满 · 选择一项永久专精</div>
    <div className="flex flex-wrap gap-2">{(Object.keys(specialties) as Specialty[]).map(key =>
      <button key={key} type="button" className="border rounded px-3 py-2 disabled:opacity-50"
        aria-pressed={key === chosen} disabled={key === 'economy' && !maySave}
        onClick={() => setChosen(key)}>{key === chosen && '✓ '}{specialties[key][0]}</button>)}</div>
    {!maySave && <span>节材需要至少一种材料用量达到 2 件。</span>}
    {chosen && <><p>{specialties[chosen][1]}</p><button type="button" className="self-start text-god border rounded p-2"
      onClick={() => {
        try {
          if (chooseSpecialty(profession, recipe, chosen)) pushToast('ok', '已选择' + specialties[chosen][0]);
          else pushToast('err', '配方已变化，请重新选择');
        } catch { pushToast('err', '专精保存失败，已撤销'); }
      }}>确认专精 · {specialties[chosen][0]}</button></>}
  </div>;
}
export { RecipeSpecialty };
