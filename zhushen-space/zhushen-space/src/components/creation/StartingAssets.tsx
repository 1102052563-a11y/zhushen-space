import { useEffect, useRef, useState } from 'react';
import { resolveCreation, startingQuantity, type CreationData } from '../../systems/characterCreation';
import { accent, action, Field, Heading, hint, input, panel, type DraftFields } from './controls';

export type PreviewGenerator = (prompt: string, context: CreationData, signal?: AbortSignal) => Promise<unknown[]>;
type AssetKind = 'startItems' | 'companions';

function Preview({ value, item }: { value: unknown; item: boolean }) {
  const row = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const text = (key: string) => typeof row[key] === 'string' ? row[key] : '';
  const tags = item ? ['gradeDesc', 'category', 'subType'] : ['realm', 'gender'];
  const details = item ? [text('combatStat'), text('effect').slice(0, 90)]
    : [text('personality').slice(0, 60), text('background').slice(0, 100)];
  return <div className="min-w-0 flex-1 space-y-0.5 [overflow-wrap:anywhere]">
    <div className="text-sm text-slate-100">{text('name') || (item ? '物品' : '随从')}
      {item && <span className="ml-1 font-mono text-sm">×{startingQuantity(row.quantity)}</span>}
      <span className="ml-2 text-xs text-god">{tags.map(text).filter(Boolean).join(' · ')}</span>
    </div>
    {details.map((line, i) => line && <p key={i} className={hint}>{line}</p>)}
  </div>;
}

export default function StartingAssets({ draft, patch, kind, generate, onBusy }: DraftFields & {
  kind: AssetKind;
  onBusy?(kind: AssetKind, pending: boolean): void;
  generate?: PreviewGenerator;
}) {
  const item = kind === 'startItems';
  const label = item ? '携带物品' : '随行人物';
  const promptKey = item ? 'startItemsPrompt' : 'companionsPrompt';
  const entries = draft[kind];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const controller = useRef<AbortController | undefined>(undefined);
  // 换模板、切换至确认页或取消创建时，旧请求不得改写另一份角色草稿。
  useEffect(() => () => { request.current++; controller.current?.abort(); }, []);

  function stop() {
    request.current++;
    controller.current?.abort();
    controller.current = undefined;
    setBusy(false);
    onBusy?.(kind, false);
  }

  async function run() {
    const prompt = draft[promptKey].trim();
    if (!generate || !prompt || busy || controller.current) return;
    const id = ++request.current;
    const ac = controller.current = new AbortController();
    setBusy(true);
    onBusy?.(kind, true);
    setError('');
    try {
      const result = await generate(prompt, resolveCreation(draft), ac.signal);
      if (id !== request.current) return;
      if (result.length) patch({ [kind]: result });
      if (!result.length) setError('未生成' + label + '，请调整提示词后重试。');
    } catch (e) {
      if (id === request.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === request.current) {
        controller.current = undefined;
        setBusy(false);
        onBusy?.(kind, false);
      }
    }
  }

  return <section className={panel}>
    <Heading n={item ? 6 : 7} title={'开局' + label}>{entries.length ? '已选 ' + entries.length : '选填'}</Heading>
    <Field label={label + '提示词'}>
      <textarea className={input} value={draft[promptKey]} rows={2} disabled={busy}
        onChange={e => patch({ [promptKey]: e.target.value })}
        placeholder={item ? '写明物品名称、数量和品质，如三瓶止血药' : '描述同伴的身份、性格和强度，如沉默寡言的一阶护卫'} />
    </Field>
    <div className="flex items-center flex-wrap gap-2">
      <button type="button" className={accent} onClick={run} disabled={busy || !generate || !draft[promptKey].trim()}>
        {busy ? '生成中…' : entries.length ? '重新生成' : '生成' + label}
      </button>
      {busy && <button className={action} type="button" onClick={stop}>取消生成{label}</button>}
      {entries.length > 0 && <button type="button" className={action} disabled={busy} onClick={() => patch({ [kind]: [] })}>清空</button>}
      <span className={hint}>{item ? '使用物品演化 API，开局放入背包' : '使用 NPC 演化 API，开局加入队伍'}</span>
    </div>
    {error && <p role="alert" className="text-sm text-blood [overflow-wrap:anywhere]">{error}</p>}
    {entries.map((entry, index) => <div key={index} className="flex items-center border-t border-edge pt-2">
      <Preview value={entry} item={item} />
      <button type="button" aria-label={'移除第 ' + (index + 1) + ' 项'} disabled={busy}
        className="h-11 w-11 shrink-0 text-dim hover:text-blood" onClick={() => patch({ [kind]: entries.filter((_, i) => i !== index) })}>×</button>
    </div>)}
  </section>;
}
