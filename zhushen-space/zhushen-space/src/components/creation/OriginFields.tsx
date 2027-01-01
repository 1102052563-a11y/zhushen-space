import { paradiseForName } from '../../systems/paradiseThemes';
import { ParadiseBanner } from '../ParadiseDesign';
import { RealmTerms } from '../RealmTerms';
import ParadiseSeal from '../ParadiseSeal';
import { useCreationContent } from '../../store/creationContentStore';
import { GENDERS, PARADISES, RACES } from '../../systems/characterCreation';
import { accent, choice, Field, Heading, hint, input, LibraryChoice, panel, type DraftFields } from './controls';

export function ParadiseFields({ draft, patch }: DraftFields) {
  const paradises = useCreationContent(s => s.paradises);
  const { addParadise, removeParadise } = useCreationContent.getState();
  const skin = paradiseForName(draft.paradise);
  return <section className="realm-origin" aria-label="所属乐园">
    <ParadiseBanner p={skin} name={draft.paradise === '自定义' ? draft.paradiseCustom : draft.paradise} />
    <div className="realm-selector">
      {PARADISES.map(name => {
        const p = paradiseForName(name);
        return <button type="button" key={name} aria-pressed={draft.paradise === name} onClick={() => patch({ paradise: name })}>
          <ParadiseSeal id={p.id} className="realm-mark" />
          <span>{name}</span>
        </button>;
      })}
    </div>
    {paradises.length > 0 && <div className="flex flex-wrap gap-2">
      {paradises.map(p => <LibraryChoice key={p.id} name={p.name} title={p.desc} selected={draft.paradise === p.name}
        choose={() => patch({ paradise: p.name })} remove={() => removeParadise(p.id)} />)}
    </div>}
    {draft.paradise === '自定义' && <div className="flex flex-wrap items-center gap-2">
      <input value={draft.paradiseCustom} onChange={e => patch({ paradiseCustom: e.target.value })}
        aria-label="自定义乐园名称" placeholder="输入自定义乐园名称…" className={input + ' flex-1 basis-36'} />
      {draft.paradiseCustom.trim() && <button type="button" className={accent}
        onClick={() => addParadise({ name: draft.paradiseCustom.trim() })}>存为自定义</button>}
    </div>}
    <RealmTerms home={draft.paradise === '自定义' ? draft.paradiseCustom || '自定义' : draft.paradise} />
  </section>;
}

export function RouteFields({ draft, patch }: DraftFields) {
  return <section className={panel}>
    <Heading n={3} title="世界路线" />
    <div>
      <label className="flex items-center gap-2 min-h-11 text-sm text-slate-100 cursor-pointer">
        <input type="checkbox" className="h-4 w-4 accent-god" checked={draft.canonRoute} onChange={e => patch({ canonRoute: e.target.checked })} />
        原著路线
      </label>
      <p className={hint}>开启后按原著顺序进入任务世界，首站为海贼王·哥亚王都。苏晓会以白夜的身份同行，可结盟或对抗。关闭时可自由选世界。</p>
    </div>
  </section>;
}

export function ProfileFields({ draft, patch }: DraftFields) {
  const races = useCreationContent(s => s.races);
  const { addRace, removeRace } = useCreationContent.getState();
  return <section className={panel}>
    <Heading n={4} title="主角档案" />
    <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3">
      <Field label="姓名"><input className={input} placeholder="主角姓名" value={draft.name} onChange={e => patch({ name: e.target.value })} /></Field>
      <Field label="年龄"><input className={input} placeholder="如 23 岁" value={draft.age} onChange={e => patch({ age: e.target.value })} /></Field>
    </div>
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-[13px] text-slate-300">性别<span className="text-dim">（影响生图）</span></legend>
      <div className="grid grid-cols-3 gap-2">
        {GENDERS.map(g => <button type="button" key={g} className={choice(draft.gender === g)} aria-pressed={draft.gender === g}
          onClick={() => patch({ gender: g })}>{g}</button>)}
      </div>
      {draft.gender === '其他' && <input className={input} aria-label="自定义性别" placeholder="自定义性别…" value={draft.genderCustom} onChange={e => patch({ genderCustom: e.target.value })} />}
    </fieldset>
    <fieldset className="min-w-0 space-y-2">
      <legend className="text-[13px] text-slate-300">种族</legend>
      <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
        {RACES.map(r => <button type="button" key={r} className={choice(draft.race === r)} aria-pressed={draft.race === r}
          onClick={() => patch({ race: r })}>{r}</button>)}
      </div>
      {races.length > 0 && <div className="flex flex-wrap gap-2">
        {races.map(r => <LibraryChoice key={r.id} name={r.name} title={r.detail} selected={draft.race === r.name}
          choose={() => patch({ race: r.name, raceDetail: r.detail || draft.raceDetail })} remove={() => removeRace(r.id)} />)}
      </div>}
      {draft.race === '自定义' && <input className={input} aria-label="自定义种族名称" placeholder="输入自定义种族名称…"
        value={draft.raceCustom} onChange={e => patch({ raceCustom: e.target.value })} />}
      <Field label="种族详情">
        <textarea className={input} rows={2} placeholder="外貌特征、天生能力、弱点或文化" value={draft.raceDetail} onChange={e => patch({ raceDetail: e.target.value })} />
      </Field>
      {draft.race === '自定义' && draft.raceCustom.trim() && <button type="button" className={accent}
        onClick={() => addRace({ name: draft.raceCustom.trim(), detail: draft.raceDetail.trim() })}>存为自定义种族</button>}
    </fieldset>
    <Field label="性格"><input className={input} placeholder="如 冷静、谨慎、重情义" value={draft.personality} onChange={e => patch({ personality: e.target.value })} /></Field>
    <Field label="性格描述">
      <textarea className={input} rows={2} placeholder="成长经历、价值观、行为习惯或执念" value={draft.personalityDetail} onChange={e => patch({ personalityDetail: e.target.value })} />
    </Field>
    <Field label="主角背景"><input className={input} placeholder="进入乐园前的身份或经历" value={draft.prevProfession} onChange={e => patch({ prevProfession: e.target.value })} /></Field>
    <Field label="基底外观（开局后固定，作为生图基准）">
      <textarea className={input} rows={2} placeholder="发型、瞳色、体型或标志性特征" value={draft.appearance} onChange={e => patch({ appearance: e.target.value })} />
    </Field>
    <Field label="契约者ID"><input className={input} placeholder="留空由乐园随机分配" value={draft.contractId} onChange={e => patch({ contractId: e.target.value })} /></Field>
  </section>;
}
