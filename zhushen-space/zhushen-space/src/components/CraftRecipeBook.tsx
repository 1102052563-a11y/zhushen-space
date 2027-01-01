import { useMemo, useState } from 'react';
import { useCraft } from '../store/craftStore';
import { useItems } from '../store/itemStore';
import { CRAFT_MODES } from '../systems/craftEngine';
import { materialLabel, matchCraftRecipe } from '../systems/craftRecipes';
import { useLocks } from '../store/lockStore';
import { useCharacters } from '../store/characterStore';
import { inspectLearnedRecipe, learnedMode, productOf } from '../systems/craftLearned';
import { useSubProfTree } from '../store/subProfTreeStore';
import { openGrowthPanel } from '../systems/growthLinks';
import { ForgeEmpty, ForgeSearch } from './ForgeKit';

export default function CraftRecipeBook({ onStage, onLearned }: {
  onStage: (key: string) => void; onLearned: (profession: string, recipeId: string) => void;
}) {
  const discovered = useCraft(s => s.discovered);
  const enabledModes = useCraft(s => s.config.enabledModes);
  const trees = useSubProfTree(s => s.trees);
  const routes = useMemo(() => Object.values(trees).map(tree =>
    ({ tree, modeId: learnedMode(tree.profession) })).filter(row => row.modeId), [trees]);
  const replacing = useCraft(s => !!(s.session.inputs.length || s.session.tendency));
  const items = useItems(s => s.items);
  const locks = useLocks(s => s.locks);
  const stock = useMemo(() => ({ items, locks }), [items, locks]);
  const subs = useCharacters(s => s.characters.B1?.subProfessions);
  const learned = useMemo(() => (subs ?? []).flatMap(sp => (sp.recipes ?? []).map(recipe => {
    const view = inspectLearnedRecipe(sp.name, recipe, stock.items, enabledModes);
    const parts = view.materials.map(part => materialLabel(part) + ' ×' + part.qty).join('、') || recipe.materials;
    return { profession: sp.name, recipe, view, parts };
  })).filter(entry => entry.view.modeId), [subs, stock, enabledModes]);
  const [byRecipe, setByRecipe] = useState(() => !!learned.length);
  const [query, setQuery] = useState('');
  const [readyOnly, setReadyOnly] = useState(false);
  const records = useMemo(() => Object.entries(discovered).sort(([, a], [, b]) => b.at - a.at)
    .map(([key, entry]) => {
      const { recipe } = entry;
      const mode = CRAFT_MODES.find(m => m.id === (recipe?.modeId ?? key.split('|')[0]));
      const parts = recipe?.inputs.map(p => materialLabel(p) + ' ×' + p.qty).join('、')
        ?? key.slice(key.indexOf('|') + 1);
      const match = recipe && matchCraftRecipe(recipe, stock.items, enabledModes);
      return { key, entry, mode, parts, match };
    }), [discovered, stock, enabledModes]);
  const term = query.trim().toLowerCase();
  const visible = records.filter(({ entry, mode, parts, match }) => (!readyOnly || match?.ok) &&
    [entry.name, mode?.name, parts, entry.recipe?.tendency].some(text => text?.toLowerCase().includes(term)));
  const known = learned.filter(({ profession, recipe, parts, view }) => (!readyOnly || view.ok) &&
    [profession, recipe.name, recipe.output, parts].some(text => String(text ?? '').toLowerCase().includes(term)));

  return (
    <section className="h-full flex flex-col p-4 gap-3" aria-label="配方簿">
      <div className="forge-caption flex-wrap">
        <h3>配方簿</h3>
        <button className="craft-book-button" aria-pressed={byRecipe} onClick={() => setByRecipe(true)}>已学配方 {learned.length}</button>
        <button className="craft-book-button" aria-pressed={!byRecipe} onClick={() => setByRecipe(false)}>历史配比 {records.length}</button>
      </div>
      <div className="forge-tools">
        <ForgeSearch label="搜索产物、材料或门类" value={query} onChange={setQuery} />
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={readyOnly} onChange={e => setReadyOnly(e.target.checked)} />只看可用
        </label>
      </div>
      <p className="forge-note">{byRecipe ? '按图备料不扣费。成功或完美入库后提升该配方熟练度。' :
        '套用只会填入材料和倾向。自由合成重新判定品质，不授予配方或增加熟练度。'}</p>
      {byRecipe ? <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
        {!known.length && <ForgeEmpty id="craft" heading={learned.length ? '没有符合条件的配方' : '暂无已学制作配方'}>
          {learned.length ? <button className="text-god" onClick={() => { setQuery(''); setReadyOnly(false); }}>清除筛选</button>
            : '在副职业中点亮配方后可在此备料。'}
        </ForgeEmpty>}
        {known.map(({ profession, recipe, view, parts }) => <article key={JSON.stringify([profession, recipe.id])} className="craft-recipe">
          <div className="space-y-1 min-w-0">
            <div className="flex items-baseline flex-wrap gap-x-2">
              <span className="text-god">{profession}</span><strong className="text-sm">{recipe.name}</strong>
              <span>熟练度 {recipe.progress ?? 0}/100</span>
            </div>
            <p>{parts || '未记录材料用量'}</p>
            <p className="text-dim">目标 · {productOf(recipe)}</p>
            {view.ok ? <p className="text-emerald-300">材料可做 {view.batches} 炉</p> : <p className="text-amber-300">{view.reason}</p>}
          </div>
          <button className="craft-book-button" disabled={!view.modeId || enabledModes[view.modeId] === false}
            onClick={() => onLearned(profession, recipe.id)}>{replacing ? '替换当前投料' : view.ok ? '按图备料' : '查看用料'}</button>
        </article>)}
      </div> : <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
        {!visible.length && <ForgeEmpty id="craft" heading={records.length ? '没有符合条件的配方' : '还没有配方'}>
          {records.length ? <button className="text-god" onClick={() => { setQuery(''); setReadyOnly(false); }}>清除筛选</button>
            : '确认合成后，工坊会自动记下这次的配比。'}
        </ForgeEmpty>}
        {visible.map(({ key, entry, mode, parts, match }) => (
          <article key={key} className="craft-recipe">
            <div className="space-y-1 min-w-0">
              <div className="flex items-baseline flex-wrap gap-x-2">
                <span className="text-god">{mode?.name ?? '旧配方'}{entry.recipe?.suitPieces && ` · ${entry.recipe.suitPieces} 件套`}</span>
                <strong className="text-sm">{entry.name}</strong>
                <span className="text-dim">{new Date(entry.at).toLocaleDateString()}</span>
              </div>
              <p>{parts}</p>
              {entry.recipe?.tendency && <p className="text-dim">倾向 · {entry.recipe.tendency}</p>}
              {!match ? <p className="text-dim">旧记录未保存用量，仅供查看。</p>
                : !match.ok && <p className="text-amber-300">{match.reason}</p>}
              {routes.filter(row => row.modeId === mode?.id).map(({ tree }) =>
                <button key={tree.id} className="craft-book-button mr-2"
                  onClick={() => openGrowthPanel('subProf', { treeId: tree.id })}>查看{tree.profession}路线</button>)}
            </div>
            {match && <button className="craft-book-button" disabled={!match.ok} onClick={() => onStage(key)}>
              {replacing ? '替换当前投料' : '套用配方'}
            </button>}
          </article>
        ))}
      </div>}
    </section>
  );
}
