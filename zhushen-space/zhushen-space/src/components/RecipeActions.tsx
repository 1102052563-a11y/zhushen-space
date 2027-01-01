import { useState } from 'react';
import { useItems } from '../store/itemStore';
import { useCraft } from '../store/craftStore';
import { sameProf, type Recipe } from '../store/characterStore';
import { inspectLearnedRecipe, productOf } from '../systems/craftLearned';
import { availableForCraft, materialLabel } from '../systems/craftRecipes';
import { useLocks } from '../store/lockStore';
import { draftGrowth, openGrowthPanel, trackGrowth, useGrowthTarget } from '../systems/growthLinks';
import { RecipeSpecialty } from './RecipeSpecialty';
import { quoteAlchemy } from '../systems/alchemyCraft';

export function RecipeActions({ profession, recipe, close, treeId, nodeId }: {
  profession: string; recipe: Recipe; close: () => void; treeId?: string; nodeId?: string;
}) {
  const items = useItems(s => s.items);
  useLocks(s => s.locks);
  const config = useCraft(s => s.config);
  const target = useGrowthTarget();
  const [error, setError] = useState('');
  const check = inspectLearnedRecipe(profession, recipe, items, config.enabledModes);
  const missing = check.materials.filter(m => m.qty > m.available);
  const product = productOf(recipe);
  const quote = quoteAlchemy({ profession, recipe });
  const stock = items.filter(item => item.name === product && availableForCraft(item) &&
    (!recipe.smithId || item.smith?.blueprintId === recipe.smithId) &&
    (!quote || (item.alchemy?.id === quote.id && item.alchemy.batch))).reduce((n, item) => n + item.quantity, 0);
  const seekCommission = () => {
    const terms = !check.modeId ? '请对方说清需要解决的问题、条件和报酬。'
      : stock ? '已有可用的「' + product + '」' + stock + ' 件。先问清所需数量、品质和报价，接单后才考虑交付现货。'
      : '没有可直接交付的成品。先和对方确认用料、材料由谁提供、成品要求和报价。';
    close();
    draftGrowth('我想凭已掌握的' + profession + '「' + recipe.name + '」打听附近是否有人需要委托。' +
      terms + '这次只询价和了解需求，尚未接单，不交货、不收款。');
  };
  const tracked = target?.materials && target.recipeId === recipe.id && sameProf(target.profession, profession);
  const seek = () => {
    close();
    draftGrowth('我准备按「' + recipe.name + '」配方制作，先打听附近哪里可以获取' +
      missing.map(m => materialLabel(m) + ' ×' + (m.qty - m.available)).join('、') + '，问清条件和价格再决定。');
  };
  return <div className="path-recipe-actions">
    {check.modeId && <>
      {!!check.materials.length && <div className="path-action-row">
        {check.materials.map((m, index) => <button key={index} type="button" data-short={m.qty > m.available}
          aria-label={'在背包查找' + materialLabel(m) + '，可用 ' + m.available + '，需 ' + m.qty}
          onClick={() => { close(); openGrowthPanel('backpack', { itemName: m.name }); }}>
          {materialLabel(m)} {m.available}/{m.qty}{m.qty > m.available ? ' · 缺' + (m.qty-m.available) : ' ✓'}
        </button>)}
      </div>}
      <p>{check.ok ? '可做 ' + check.batches + ' 炉 · 备料不扣除材料' : check.reason}</p>
      {quote && <p className={quote.issue ? 'text-amber-300' : 'text-emerald-300'}>{quote.issue ||
        '确认入库每炉扣 ' + quote.ep + ' EP' + (quote.quick ? ' · 快速制造八折' : '') + ' · 只登记一份实作'}</p>}
      <div className="path-action-row">
        <button type="button" disabled={!config.enabled}
          onClick={() => {
            const why = useCraft.getState().prepareLearned(profession, recipe.id);
            if (why) return setError(why);
            close(); openGrowthPanel('craft', { profession, recipeId: recipe.id });
          }}>{!config.enabled ? '工坊已关闭' : check.ok ? '前往工坊备料' : '去工坊核对'}</button>
        {(!!missing.length || tracked) && <button type="button" aria-pressed={!!tracked}
          onClick={() => trackGrowth(tracked ? undefined : { kind: 'sub', treeId: treeId ?? '', nodeId: nodeId ?? '',
            name: recipe.name, profession, recipeId: recipe.id, materials: true })}>
          {tracked ? '取消备料追踪' : '追踪缺料'}
        </button>}
        {!!missing.length && <button type="button" onClick={seek}>打听材料 · 写入草稿</button>}
      </div>
      {error && <p role="alert" className="path-warning">{error}</p>}
      <RecipeSpecialty profession={profession} recipe={recipe} />
    </>}
    {!check.modeId && <div className="path-action-row">
      <button type="button" onClick={() => {
        close(); draftGrowth('我准备运用' + profession + '的「' + recipe.name + '」，先观察眼下情况，按实际条件尝试。');
      }}>带入行动草稿</button>
      <button type="button" onClick={() => {
        close(); draftGrowth('我用' + profession + '的「' + recipe.name + '」尝试处理眼前难题，按实际能力和难度进行检定。');
      }}>用于检定 · 写入草稿</button>
    </div>}
    <div className="path-action-row"><button type="button" onClick={seekCommission}>寻找委托 · 写入草稿</button></div>
  </div>;
}
