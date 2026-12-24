import { ATTRS, ATTR_MAX, DIFFICULTIES, creationBudget, type CreationDraft } from '../../systems/characterCreation';
import { Heading, hint, panel } from './controls';

type Props = {
  draft: CreationDraft;
  onDifficulty: (difficulty: string) => void;
  onAttribute: (key: keyof CreationDraft['attrs'], points: number) => void;
};

export default function AttributePanel({ draft, onDifficulty, onAttribute }: Props) {
  const { total, remaining } = creationBudget(draft);
  const active = DIFFICULTIES.find(d => d.key === draft.difficulty);
  const step = 'min-h-11 text-lg font-mono hover:bg-god/10 text-god disabled:text-dim/40 disabled:bg-transparent touch-manipulation';
  return <section id="creation-attributes" className={panel}>
    <Heading n={1} title="游戏难度">决定起始属性点</Heading>
    <div className="grid grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.18fr)] min-[390px]:grid-cols-5 gap-1 sm:gap-2" role="group" aria-label="游戏难度">
      {DIFFICULTIES.map(({ key, points, desc }) => {
        const selected = key === draft.difficulty;
        return <button type="button" key={key} onClick={() => onDifficulty(key)} aria-pressed={selected} title={desc}
          className={'flex min-w-0 flex-col items-center gap-1 rounded-lg border py-2 text-xs min-[375px]:text-[13px] transition-colors ' +
            (selected ? 'bg-god/10 border-god/70 text-god font-bold' : 'border-edge hover:border-god/50 text-slate-200')}>
          <span>{key}</span>
          <span className={'font-mono text-base leading-5 ' + (selected ? 'text-god' : 'text-dim')}>{points}<span className="text-[11px] ml-0.5">点</span></span>
        </button>;
      })}
    </div>
    <p className={hint + ' !mt-2'}>{active?.desc}</p>
    <div className="border-t border-edge pt-4">
      <Heading n={2} title="属性分配">
        <span aria-live="polite" className={'text-sm tabular-nums ' + (remaining < 0 ? 'text-blood' : 'text-god')}>
          {remaining < 0 ? '超出 ' + -remaining + ' 点' : '剩余 ' + remaining + ' / ' + total}
        </span>
      </Heading>
      <p className={hint + ' mt-1'}>{remaining < 0 ? '请减少属性点，或重新选择难度。' : '每项最多 ' + ATTR_MAX + ' 点，可直接输入数值。'}</p>
    </div>
    <div className="grid grid-cols-2 min-[520px]:grid-cols-3 gap-2 !mt-3">
      {ATTRS.map(({ key, label }) => {
        const value = draft.attrs[key];
        return <div key={key} role="group" aria-label={label}
          className="grid grid-cols-[44px_minmax(0,1fr)_44px] items-center overflow-hidden rounded-lg border border-edge bg-void/50">
          <span className="pt-2 pb-1 pl-2.5 text-sm text-slate-200">{label}</span>
          <span className="col-span-2 flex gap-0.5 mx-2.5 pt-1" aria-hidden>
            {Array.from({ length: ATTR_MAX }, (_, i) =>
              <i key={i} className={'flex-1 h-1 rounded-sm ' + (i < value ? 'bg-god' : 'bg-edge')} />)}
          </span>
          <button type="button" className={step} disabled={value === 0} title={'减少' + label}
            onClick={() => onAttribute(key, value - 1)}>−</button>
          <input aria-label={label + '点数'} inputMode="numeric" autoComplete="off" value={value}
            onFocus={e => e.currentTarget.select()}
            onChange={e => onAttribute(key, Number(e.target.value))}
            className="w-full min-w-0 h-10 rounded-md bg-panel2/80 text-center text-base tabular-nums font-mono text-slate-100 outline-none focus:ring-1 focus:ring-god/60" />
          <button type="button" className={step} disabled={value === ATTR_MAX || remaining <= 0} title={'增加' + label}
            onClick={() => onAttribute(key, value + 1)}>＋</button>
        </div>;
      })}
    </div>
  </section>;
}
