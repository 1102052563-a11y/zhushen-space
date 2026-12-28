import { ATTRS, displayAge, startingQuantity, type CreationData } from '../../systems/characterCreation';
import { formatCreationTalent } from '../../systems/creationTalent';
import { useMp } from '../../store/multiplayerStore';
import { useSettings } from '../../store/settingsStore';
import { supportsVariableMode, useNextGameVariableMode } from '../../store/variableMode';

function names(entries: unknown[] | undefined, fallback: string) {
  return entries?.map(entry => entry && typeof entry === 'object' && 'name' in entry && typeof entry.name === 'string'
    ? entry.name + (fallback === '物品' ? ' ×' + startingQuantity('quantity' in entry ? entry.quantity : 1) : '') : fallback).join('、') || '（无）';
}

// 与封面共用“下次新游戏”。返回修改时保留，确认开始时由 beginGameVariableMode 消耗。
function NewGameMode({ busy }: { busy: boolean }) {
  const single = useMp(s => supportsVariableMode(s.status));
  const separate = useSettings(s => s.mvuSeparate);
  const { mode, setMode } = useNextGameVariableMode();
  return <CreationModeSelector {...{ busy, single, separate, mode, setMode }} />;
}

type CreationModeProps = ReturnType<typeof useNextGameVariableMode.getState> & {
  busy: boolean; single: boolean; separate: boolean;
};

export function CreationModeSelector({ busy, single, separate, mode, setMode }: CreationModeProps) {
  const current = single ? mode : 'standard';
  return <section className="rounded-xl border border-edge bg-panel px-3 py-3 sm:px-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-sm text-slate-100">本局变量模式</span>
      <div role="group" aria-label="本局变量模式" className="flex flex-wrap gap-1.5">
        {(['standard', 'mvu'] as const).map(value => <button key={value} type="button"
          aria-pressed={current === value} disabled={busy || !single} onClick={() => setMode(value)}
          className={'min-h-10 rounded-lg border px-3 text-[13px] disabled:opacity-60 ' +
            (current === value ? 'border-god/70 bg-god/10 font-bold text-god' : 'border-edge text-slate-300 hover:border-god/40')}>
          {value === 'standard' ? '常规演化' : 'MVU 同步更新'}
        </button>)}
      </div>
    </div>
    <p role="status" className="mt-2 text-xs leading-5 text-slate-300">
      {!single ? '联机时使用常规演化。' : current === 'standard'
        ? '按演化调度分别更新人物、物品和世界等资料。'
        : separate ? '正文完成后单独请求一次变量更新，可能增加接口费用。'
        : '同一次请求生成正文和变量。'}
      {single && '只影响下一次新游戏，已有存档不变。'}
    </p>
  </section>;
}

export default function CreationSummary({ data, used, busy = false }: { data: CreationData; used: number; busy?: boolean }) {
  const rows: [string, string][] = [
    ['游戏难度', data.difficulty + '（' + data.points + ' 属性点）'],
    ['所属乐园', data.paradise],
    ['原著路线', data.canonRoute ? '开启 · 首站海贼王·哥亚王都，苏晓同行' : '关闭 · 自由选择世界'],
    ['姓名', data.name],
    ['年龄', displayAge(data.age)],
    ['性别', data.gender],
    ['种族', data.race],
    ['种族详情', data.raceDetail],
    ['性格', data.personality],
    ['性格描述', data.personalityDetail],
    ['主角背景', data.prevProfession],
    ['基底外观', data.appearance],
    ['契约者ID', data.contractId || '随机分配'],
    ['六维属性', ATTRS.map(a => a.label + data.attrs[a.key]).join(' / ') + '（已用 ' + used + '/' + data.points + '）'],
    ['天赋', formatCreationTalent(data) || '（无）'],
    ['携带物品', names(data.startItems, '物品')],
    ['随行人物', names(data.companions, '随从')],
  ];
  return <div className="mx-auto max-w-2xl space-y-4">
    <NewGameMode busy={busy} />
    {used < data.points && <p className="rounded-lg border border-gold/30 bg-gold/5 px-3 py-2.5 text-sm text-gold">
      还有 {data.points - used} 点未分配。可返回修改，也可按当前属性进入乐园。
    </p>}
    <dl className="divide-y divide-edge rounded-xl border border-edge bg-panel px-3 sm:px-5">
      {rows.map(([key, value]) => <div className="grid grid-cols-[5rem_minmax(0,1fr)] sm:grid-cols-[7rem_minmax(0,1fr)] gap-2 py-3" key={key}>
        <dt className="text-[13px] leading-relaxed text-dim">{key}</dt>
        <dd className="text-sm leading-relaxed text-slate-100 whitespace-pre-line [overflow-wrap:anywhere]">{value || '—'}</dd>
      </div>)}
    </dl>
  </div>;
}
