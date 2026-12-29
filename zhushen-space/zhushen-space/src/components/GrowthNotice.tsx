import { useEffect, useRef } from 'react';
import { useCharacters, sameProf } from '../store/characterStore';
import { useItems } from '../store/itemStore';
import { useCraft } from '../store/craftStore';
import { useGrowthTarget } from '../systems/growthLinks';
import { inspectLearnedRecipe } from '../systems/craftLearned';
import { pushToast } from '../store/toastStore';

export default function GrowthNotice() {
  const target = useGrowthTarget();
  return target?.materials && target.recipeId
    ? <TrackedMaterials key={target.profession + '/' + target.recipeId} profession={target.profession} id={target.recipeId} /> : null;
}

function TrackedMaterials({ profession, id }: { profession:string; id:string }) {
  const recipe = useCharacters(s => s.characters.B1?.subProfessions?.find(p => sameProf(p.name,profession))?.recipes?.find(r => r.id === id));
  const items = useItems(s => s.items);
  const config = useCraft(s => s.config);
  const before = useRef<boolean>();
  useEffect(() => {
    if (!recipe || !config.enabled) { before.current = undefined; return; }
    const view = inspectLearnedRecipe(profession,recipe,items,config.enabledModes);
    if (before.current === false && view.ok)
      pushToast('ok','「' + recipe.name + '」材料已齐，可备料 ' + view.batches + ' 炉。');
    before.current = view.ok;
  }, [recipe,items,profession,config]);
  return null;
}
