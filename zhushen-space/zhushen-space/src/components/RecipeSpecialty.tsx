import { useState } from 'react';
import type { Recipe } from '../store/characterStore';
import { chooseSpecialty, specialties, type Specialty } from '../systems/recipeSpecialty';
import { learnedMode, recipeParts } from '../systems/craftLearned';
import { pushToast } from '../store/toastStore';
import { potencyAllowed } from '../systems/alchemyCraft';

export default function RecipeSpecialty({ profession, recipe }: { profession: string; recipe: Recipe }) {
  const [chosen, setChosen] = useState<Specialty>();
  if (!learnedMode(profession)) return null;
  if (recipe.specialty && Object.hasOwn(specialties, recipe.specialty))
    return <p className="text-[12px] text-emerald-400">专精 · {specialties[recipe.specialty].join('　')}</p>;
  if ((recipe.progress ?? 0) < 100) return null;
  const maySave = recipeParts(recipe).some(p => p.qty >= 2);
  const mayBoost = !recipe.alchemyId || potencyAllowed(recipe.alchemyId);
  return <div className="mt-2 flex flex-col gap-2 text-[13px]" onClick={event => event.stopPropagation()}>
    <div>已练满 · 选择一项永久专精</div>
    <div className="flex flex-wrap gap-2">{(Object.keys(specialties) as Specialty[]).map(key =>
      <button key={key} type="button" className="border rounded px-3 py-2 disabled:opacity-50"
        aria-pressed={key === chosen} disabled={(key === 'economy' && !maySave) || (key === 'potency' && !mayBoost)}
        onClick={() => setChosen(key)}>{key === chosen && '✓ '}{specialties[key][0]}</button>)}</div>
    {!maySave && <span>节材需要至少一种材料用量达到 2 件。</span>}
    {!mayBoost && <span>本方不能增效。永久收益、造物与场景道具按原图结算。</span>}
    {recipe.alchemyId && <span>原典同版同品质、品级的成功品稳定复现时，法力消耗减 20%，向上取整。</span>}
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
