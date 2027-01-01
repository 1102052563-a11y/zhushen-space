import { useSettings } from '../store/settingsStore';
import Icon from './SettingsIcon';

const field = 'min-w-0 rounded-lg border border-edge bg-void/70 px-3 py-2 text-sm focus:border-god/60';

export function RecipeAiSettingsPanel({ compact = false, jewel = false, seal = false }: { compact?: boolean; jewel?: boolean; seal?: boolean }) {
  const { enabled, count, inventory, instruction } = useSettings(s => s.recipeAi);
  const update = useSettings(s => s.setRecipeAi);

  return <section className={compact ? 'grid min-w-0 gap-3 text-[13px]' : 'tm-templates'} aria-label="AI 配方设置">
    <div>
      <label className="flex items-center gap-2 cursor-pointer py-1">
        {!compact && <span className="text-god"><Icon name="book" size={20} /></span>}
        <strong className="flex-1">{jewel ? 'AI 生成宝石设计图' : 'AI 生成图纸与药剂配方'}</strong>
        <span className={enabled ? 'text-xs text-god' : 'text-xs text-dim'} aria-hidden="true">
          {enabled ? '已开启' : '已关闭'}
        </span>
        <input type="checkbox" role="switch" className="h-4 w-4 shrink-0 accent-god cursor-pointer"
          checked={enabled} onChange={e => update({ enabled: e.target.checked })} />
      </label>
      <p className="mt-1 text-[13px] leading-relaxed text-dim">
        {!compact && '在「副职业 → 已学配方」或「炼金原典 → 实验室」选择研制方向。'}
        点击生成才会调用副职业共用 API，可能产生费用。{seal ? '同时开启角色授权才可生成封印术，验收后仍须独立制造。' : jewel ? '这项设置与配方生成共用。先试验，再署名收录，实物另做。' : '先预览，再选择收录为普通配方。不会开启职业或解锁炼金原典。'}
      </p>
    </div>
    {enabled && <>
      <div className="flex flex-wrap gap-x-6 gap-y-3 items-center text-[13px]">
        <label className="inline-flex items-center gap-2">
          每次生成
          <select className={field} value={count} onChange={e => update({ count: Number(e.target.value) })}>
            {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n} 份</option>)}
          </select>
        </label>
        <label className="flex items-start gap-2 cursor-pointer">
          <input type="checkbox" className="h-4 w-4 shrink-0 mt-0.5 accent-god cursor-pointer"
            checked={inventory} onChange={e => update({ inventory: e.target.checked })} />
          <span>仅用背包可用材料
            <span className="block text-xs text-dim mt-1">{seal ? '封印制图只发送当前勾选的材料类别、品级和数量，最多 24 组。其他配方页按各自范围授权。' : jewel ? '宝石设计只发送你在这里手选的样石摘要和晶脂数量。其他配方页仍使用各自的授权范围。' : '开启后，每次发送背包内前 24 种可用材料或灵药的名称与数量作为选料范围。宝石设计和封印术另行手选。'}</span>
          </span>
        </label>
      </div>
      <label className="grid min-w-0 gap-1.5 text-[13px]">
        <span className="flex items-center justify-between gap-2">
          常用要求（选填，每次发送）
          <span className="shrink-0 text-xs text-dim tabular-nums" aria-hidden="true">{instruction.length}/400</span>
        </span>
        <textarea className={field + ' w-full resize-y'} rows={2} maxLength={400} value={instruction}
          placeholder="例如，优先使用常见材料，写明成品的用途和使用限制。"
          onChange={e => update({ instruction: e.target.value })} />
      </label>
    </>}
  </section>;
}
