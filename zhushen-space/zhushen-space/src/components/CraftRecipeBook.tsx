import { useMemo, useState } from 'react';
import { useCraft } from '../store/craftStore';
import { useItems } from '../store/itemStore';
import { CRAFT_MODES } from '../systems/craftEngine';
import { matchCraftRecipe } from '../systems/craftRecipes';
import { ForgeEmpty, ForgeSearch } from './ForgeKit';

export default function CraftRecipeBook({ onStage }: { onStage: (key: string) => void }) {
  const discovered = useCraft(s => s.discovered);
  const enabledModes = useCraft(s => s.config.enabledModes);
  const replacing = useCraft(s => !!(s.session.inputs.length || s.session.tendency));
  const items = useItems(s => s.items);
  const [query, setQuery] = useState('');
  const [readyOnly, setReadyOnly] = useState(false);
  const records = useMemo(() => Object.entries(discovered).sort(([, a], [, b]) => b.at - a.at)
    .map(([key, entry]) => {
      const { recipe } = entry;
      const mode = CRAFT_MODES.find(m => m.id === (recipe?.modeId ?? key.split('|')[0]));
      const parts = recipe?.inputs.map(p => `${p.name}${p.gradeDesc ? '（' + p.gradeDesc + '）' : ''} ×${p.qty}`).join('、')
        ?? key.slice(key.indexOf('|') + 1);
      const match = recipe && matchCraftRecipe(recipe, items, enabledModes);
      return { key, entry, mode, parts, match };
    }), [discovered, items, enabledModes]);
  const term = query.trim().toLowerCase();
  const visible = records.filter(({ entry, mode, parts, match }) => (!readyOnly || match?.ok) &&
    [entry.name, mode?.name, parts, entry.recipe?.tendency].some(text => text?.toLowerCase().includes(term)));

  return (
    <section className="h-full flex flex-col p-4 gap-3" aria-label="配方簿">
      <div className="forge-caption">
        <h3>配方簿</h3><span>{visible.length} / {records.length} 条</span>
      </div>
      <div className="forge-tools">
        <ForgeSearch label="搜索产物、材料或门类" value={query} onChange={setQuery} />
        <label className="flex items-center gap-1 cursor-pointer">
          <input type="checkbox" checked={readyOnly} onChange={e => setReadyOnly(e.target.checked)} />只看可用
        </label>
      </div>
      <p className="forge-note">套用只会填入材料和倾向。再次开炉时重新判定品质，成品可能不同。</p>
      <div className="flex-1 min-h-0 overflow-y-auto space-y-2">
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
            </div>
            {match && <button className="craft-book-button" disabled={!match.ok} onClick={() => onStage(key)}>
              {replacing ? '替换当前投料' : '套用配方'}
            </button>}
          </article>
        ))}
      </div>
    </section>
  );
}
