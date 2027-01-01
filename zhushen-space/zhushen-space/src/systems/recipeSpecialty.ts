import { type Recipe, useCharacters } from '../store/characterStore';
import { learnedMode, ownedRecipe, recipeParts } from './craftLearned';
import { recordPanelFact } from './panelHistory';
import { runStateTransaction } from './stateTransaction';
import { potencyAllowed } from './alchemyCraft';

export type Specialty = NonNullable<Recipe['specialty']>;
export const specialties = {
  potency: ['增效', '按图制作时强化成品用途，仍遵守本炉品级上限。'],
  economy: ['节材', '首种用量至少 2 件的材料少用 1 件，至少保留 1 件。'],
  stability: ['稳定复现', '同品质、同品级的成功品沿用上次效果，改动配方后重新记录。'],
} as const;
export function chooseSpecialty(profession: string, recipe: Recipe, specialty: Specialty) {
  return runStateTransaction('配方专精', () => {
    if (!learnedMode(profession) || !Object.hasOwn(specialties, specialty) ||
      !recipe.id || ownedRecipe(profession, recipe.id) !== recipe || recipe.specialty ||
      !Number.isFinite(recipe.progress) || (recipe.progress ?? 0) < 100 ||
      (specialty === 'potency' && recipe.alchemyId && !potencyAllowed(recipe.alchemyId)) ||
      (specialty === 'economy' && !recipeParts(recipe).some(p => p.qty >= 2))) return false;
    useCharacters.getState().addRecipe('B1', profession, { ...recipe, specialty });
    if (ownedRecipe(profession, recipe.id)?.specialty !== specialty) throw Error('专精未写入');
    recordPanelFact('配方专精', '「' + profession + '」的「' + recipe.name + '」已选择' + specialties[specialty][0],
      { owner:'B1', kind:'配方', profession, name:recipe.name });
    return true;
  });
}
