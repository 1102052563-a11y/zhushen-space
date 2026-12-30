import { useState } from 'react';
import {
  DEFAULT_TEMPLATE, changeBeat, undoAdjustment, updateStudio,
  type Beat, type Plan, type Studio, type StudioMode,
} from '../systems/advisorPlan';
import GameGlyph from './GameGlyph';

type Controls = {
  studio: Studio;
  draft: string;
  setDraft(text: string): void;
  confirm(prompt: string, label: string, action: () => void): void;
  commit(action: () => void): void;
  generate(mode: StudioMode): Promise<void>;
};

function Brief({ draft, setDraft, hint }: Pick<Controls, 'draft' | 'setDraft'> & { hint: string }) {
  return <label className="adv-field">给参谋的要求 <small>选填</small>
    <textarea maxLength={2000} rows={2} value={draft} onChange={e => setDraft(e.currentTarget.value)} placeholder={hint} />
  </label>;
}

const paces = [['slow', '慢铺陈'], ['natural', '自然推进'], ['fast', '快节奏']] as const;
export function Direction({ studio, commit, confirm, generate, draft, setDraft }: Controls) {
  const { pace, direction, guiding } = studio;
  const [edit, setEdit] = useState<string>();
  const value = edit ?? direction;
  const dirty = value !== direction;
  const generateDirection = () => void generate('guide');
  return <>
    <section className="adv-story-section">
      <div className="adv-bar">
        <h3>剧情方向</h3>
        <button className={guiding ? 'adv-tool' : 'adv-tool adv-primary'} disabled={!guiding && (dirty || !direction)}
          onClick={() => commit(() => updateStudio({ guiding: !guiding }))}>
          {guiding ? '暂停引导' : '开启引导'}
        </button>
      </div>
      <p className="adv-hint">{guiding ? '正在引导后续正文。改好后点「保存方向」，也可以随时暂停。'
        : direction ? '已保存，尚未影响正文。确认方向和节奏后，点「开启引导」。'
          : '写一句希望故事怎样发展，先保存再开启。也可以让下方的参谋代拟。'}</p>
      <label className="adv-field">引导内容 <small>{value.length} / 800</small>
        <textarea rows={4} maxLength={800} value={value} placeholder="例如，放慢追杀节奏，先让队友间的分歧浮出水面。"
          onChange={e => setEdit(e.currentTarget.value)} />
      </label>
      <div className="adv-actions">
        {!value && <button className="adv-fill-example" onClick={() =>
          setEdit('先让队友有时间商量撤退路线。等我主动追问，再展开他们对这次委托的分歧。')}>
          <GameGlyph name="newline" size={15} />填入示例
        </button>}
        {dirty && <button className="adv-tool" onClick={() => setEdit(undefined)}>撤销编辑</button>}
        <button className="adv-tool adv-primary" disabled={!dirty || !value.trim()} onClick={() => commit(() => {
          updateStudio({ direction: value.trim() });
          setEdit(undefined);
        })}>保存方向</button>
      </div>
      <div className="adv-pace" role="group" aria-label="剧情节奏">
        {paces.map(([key, label]) => <button key={key} aria-pressed={pace === key}
          onClick={() => commit(() => updateStudio({ pace: key }))}>{label}</button>)}
      </div>
      <p className="adv-hint">节奏选择即时保存，对已开启的剧情引导和大纲都生效。</p>
    </section>
    <section className="adv-story-section">
      <h3>让参谋拟定方向</h3>
      <Brief {...{ draft, setDraft }} hint="想突出怎样的气氛或矛盾？留空时按当前局势拟定。" />
      <div className="adv-actions">
        <p className="adv-hint">{dirty ? '请先保存或撤销编辑。' : '调用参谋接口拟定方向，生成后默认暂停。'}</p>
        <button className="adv-tool" disabled={dirty} onClick={() => direction
          ? confirm('重新拟定会替换已保存的方向并暂停引导。', '重新拟定', generateDirection)
          : generateDirection()}><GameGlyph name="compass" />生成引导</button>
      </div>
    </section>
  </>;
}

const templates = [
  ['默认', DEFAULT_TEMPLATE],
  ['悬疑追查', '以反常细节切入，设计相互印证的证据、合理的误判和能被行动验证的真相。玩家错过线索时保留其他查证途径。'],
  ['势力博弈', '让两股势力围绕同一资源竞争。每幕体现各方筹码、承诺与代价，允许玩家拒绝合作或另找盟友。'],
  ['限时求生', '围绕一项逼近的危险安排侦察、资源取舍与撤离。让危险有清晰的预兆，并为不同选择保留可行的退路。'],
] as const;

const fields = [
  ['title', '幕名'], ['condition', '触发条件'], ['goal', '本幕目标'],
  ['branch', '选择与分支'], ['clue', '线索'], ['secret', '幕后信息'],
] as const;

function BeatEditor({ beat, save, cancel }: {
  beat: Beat; save(changes: Partial<Beat>): void; cancel(): void;
}) {
  const [changes, setChanges] = useState<Partial<Beat>>({});
  const next = { ...beat, ...changes };
  return <div className="adv-editor">
    {fields.map(([key, label]) => <label className="adv-field" key={key}>{label}
      <textarea rows={key === 'title' ? 1 : 2} maxLength={key === 'title' ? 80 : 400}
        value={next[key]} onChange={e => setChanges({ ...changes, [key]: e.currentTarget.value })} />
    </label>)}
    <div className="adv-actions">
      <button className="adv-tool" onClick={cancel}>取消</button>
      <button className="adv-tool adv-primary" disabled={!next.title.trim() || !next.goal.trim() ||
        !fields.some(([key]) => beat[key] !== next[key])} onClick={() => save(changes)}>保存本幕</button>
    </div>
  </div>;
}

function PlanEditor({ plan, save, cancel }: {
  plan: Plan; save(plan: Plan): void; cancel(): void;
}) {
  const [title, setTitle] = useState(plan.title);
  const [hook, setHook] = useState(plan.hook);
  return <div className="adv-editor">
    <label className="adv-field">大纲标题
      <input value={title} maxLength={80} onChange={e => setTitle(e.currentTarget.value)} />
    </label>
    <label className="adv-field">结尾悬念
      <textarea rows={4} value={hook} maxLength={400} onChange={e => setHook(e.currentTarget.value)} />
    </label>
    <div className="adv-actions">
      <button className="adv-tool" onClick={cancel}>取消</button>
      <button className="adv-tool adv-primary" disabled={!title.trim() || (title === plan.title && hook === plan.hook)}
        onClick={() => save({ ...plan, title: title.trim(), hook: hook.trim() })}>保存大纲</button>
    </div>
  </div>;
}

function Sequence({ plan, commit, confirm, editing, setEditing }: Pick<Controls, 'commit' | 'confirm'> & {
  plan: Plan; editing: number | undefined; setEditing(index?: number): void;
}) {
  const pending = plan.beats.map((b, index) => b.status === 'pending' ? index : -1).filter(i => i >= 0);
  return <div className="adv-sequence">
    {plan.beats.map((beat, index) => {
      const current = pending[0] === index;
      const status = current ? '当前幕' : beat.status === 'done' ? '已完成' : beat.status === 'skipped' ? '已跳过' : '待演';
      const number = '第 ' + (index + 1) + ' 幕';
      if (index === editing) return <div key={index} className="adv-beat">
        <h4>编辑{number}</h4>
        <BeatEditor beat={beat} cancel={() => setEditing()} save={changes => commit(() => {
          changeBeat(index, changes);
          setEditing();
        })} />
      </div>;
      return <details className="adv-beat" key={index + beat.title} open={current} data-state={current ? 'current' : beat.status}>
        <summary>
          <span>{number} · {status}</span><b data-no-i18n="">{beat.title}</b><GameGlyph name="down" />
        </summary>
        <dl>{fields.slice(1).map(([key, label]) => beat[key] && <div key={key}>
          <dt>{label}</dt><dd data-no-i18n="">{key === 'secret' ?
            <details><summary>点击查看剧透</summary>{beat[key]}</details> : beat[key]}</dd>
        </div>)}</dl>
        {beat.status === 'pending' && <fieldset className="adv-actions" disabled={editing !== undefined}>
          <button className="adv-tool" onClick={() => setEditing(index)}>编辑</button>
          <button className="adv-tool" disabled={current} onClick={() => commit(() => changeBeat(index, 'up'))}>上移</button>
          <button className="adv-tool" disabled={pending.at(-1) === index} onClick={() => commit(() => changeBeat(index, 'down'))}>下移</button>
          <button className="adv-tool" onClick={() => confirm('跳过' + number + '？这幕将退出后续安排。', '确认跳过',
            () => changeBeat(index, 'skip'))}>跳过</button>
          {current && <button className="adv-tool adv-primary" onClick={() => confirm('将' + number + '标为已完成？此操作只更新序列进度。', '确认完成',
            () => changeBeat(index, 'done'))}>完成</button>}
        </fieldset>}
      </details>;
    })}
  </div>;
}

export function StoryPlan({ mode, studio, commit, confirm, generate, draft, setDraft }: Controls & {
  mode: 'outline' | 'sequence';
}) {
  const { plan, active, dynamic, history, previous } = studio;
  const outline = mode === 'outline';
  const noun = outline ? '大纲' : '序列';
  const [templateDraft, setTemplateDraft] = useState<string>();
  const [editing, setEditing] = useState<number | 'plan'>();
  const template = templateDraft ?? studio.template;
  const dirty = template !== studio.template;
  const current = plan?.beats.find(b => b.status === 'pending');
  const count = plan?.beats.length ?? 0;
  const remaining = plan?.beats.filter(b => b.status === 'pending').length ?? 0;
  const disabled = editing !== undefined;
  const revise = outline ? '动态修订' : '重排后续';
  const create = () => void generate(mode);
  return <>
    <section className="adv-story-section">
      <div className="adv-bar">
        <h3 data-no-i18n="">{plan?.title || (outline ? '构思故事主线' : '安排接下来的几幕')}</h3>
        {plan && <button className={active ? 'adv-tool' : 'adv-tool adv-primary'}
          disabled={disabled || (!active && !current)} onClick={() => commit(() => updateStudio({ active: !active }))}>
          {active ? '暂停大纲' : '启用大纲'}
        </button>}
      </div>
      {!plan ? <>
        <p className="adv-hint">{outline
          ? '选好模板，写下想玩的故事，再点「生成大纲」。先看草案，启用后正文才会参考。'
          : '可以直接生成序列，和「剧情大纲」共用一份计划。比如把追查失踪商队分成三幕。'}</p>
        {!outline && <ol className="adv-forecast" aria-label="三幕示例">
          <li><b>01</b>接委托</li><li><b>02</b>查车辙</li><li><b>03</b>找向导</li>
        </ol>}
      </> : <>
        <div className="adv-meter" aria-hidden="true">
          {plan.beats.map((beat, i) => <span key={i} data-phase={beat === current ? 'current' : beat.status} />)}
        </div>
        <div className="adv-actions">
          <p className="adv-hint">{!current ? '已收束' : active ? '已启用' : '未启用'} · 共 {count} 幕 · {remaining} 幕待演</p>
          {outline && editing !== 'plan' && <button className="adv-tool" onClick={() => setEditing('plan')}>手动修订</button>}
        </div>
        {editing === 'plan' ? <PlanEditor plan={plan} cancel={() => setEditing(undefined)} save={next => commit(() => {
          updateStudio({ plan: next });
          setEditing(undefined);
        })} /> : plan.hook && <details className="adv-fold">
          <summary>结尾悬念 · 含剧透</summary><p className="adv-story-text" data-no-i18n="">{plan.hook}</p>
        </details>}
        {outline && <ol className="adv-synopsis">
          {plan.beats.map((beat, i) => <li key={i} data-phase={beat === current ? 'current' : beat.status}>
            <span>{beat === current ? '当前幕' : beat.status === 'done' ? '已完成' : beat.status === 'skipped' ? '已跳过' : '第 ' + (i + 1) + ' 幕'}</span>
            <div data-no-i18n=""><b>{beat.title}</b><p>{beat.goal}</p></div>
          </li>)}
        </ol>}
      </>}
      <label className="adv-dynamic" htmlFor="adv-auto-adjust">
        <input id="adv-auto-adjust" aria-label="根据实际行动动态调整" type="checkbox" role="switch" checked={dynamic} disabled={disabled}
          onChange={e => commit(() => updateStudio({ dynamic: e.currentTarget.checked }))} />
        <span>根据实际行动动态调整</span>
        <small className="adv-cost" data-on={active && dynamic}>{dynamic
          ? active ? '每回合最多 +1 次' : '启用后按回合核对'
          : '手动推进'}</small>
      </label>
      <p className="adv-hint">{dynamic
        ? '启用大纲后，每个结算成功的剧情回合最多额外调用一次参谋接口，发送本轮行动和正文。可在「剧情大纲」回退最近一次自动修订。'
        : '不再自动调用参谋接口。可在「剧情序列」手动完成、跳过或调整待演内容。'}</p>
      {studio.error && <p className="adv-warning" role="alert">{studio.error}</p>}
    </section>
    {!outline && plan && <Sequence {...{ plan, commit, confirm, setEditing }} editing={typeof editing === 'number' ? editing : undefined} />}
    <fieldset className="adv-story-section" disabled={disabled}>
      {outline ? <details className="adv-fold" open={!plan}>
        <summary>大纲模板</summary>
        <div className="adv-templates">
          {templates.map(([name, text]) => <button key={name} className="adv-tool" aria-pressed={template === text}
            onClick={() => setTemplateDraft(text)}>{name}</button>)}
        </div>
        <label className="adv-field">自定义模板 <small>{template.length} / 1600</small>
          <textarea rows={4} maxLength={1600} value={template} onChange={e => setTemplateDraft(e.currentTarget.value)} />
        </label>
        <div className="adv-actions">
          {dirty && <button className="adv-tool" onClick={() => setTemplateDraft(undefined)}>撤销编辑</button>}
          <button className="adv-tool" disabled={!dirty || !template.trim()} onClick={() => commit(() => {
            updateStudio({ template: template.trim() });
            setTemplateDraft(undefined);
          })}>保存模板</button>
        </div>
      </details> : <p className="adv-hint">生成与重排沿用「剧情大纲」页保存的模板。</p>}
      <Brief {...{ draft, setDraft }} hint={plan ? '例如，玩家已经离开港口，改从沿岸村落追查失踪者。' : '例如，围绕失踪商队设计三幕，保留谈判和潜入两条路。'} />
      {dirty && <p className="adv-hint">请先保存或撤销模板编辑。</p>}
      <div className="adv-actions">
        {!plan && !draft && <button className="adv-fill-example" onClick={() => setDraft(outline
          ? '围绕失踪的商队设计三幕。允许拒绝委托，给调查和谈判各留一条路，真相由我自己发现。'
          : '第一幕决定是否接下委托，第二幕沿车辙调查，第三幕找向导核实。若我不接委托，就让商队自行处理。')}>
          <GameGlyph name="newline" size={15} />填入示例
        </button>}
        <button className={plan ? 'adv-tool' : 'adv-tool adv-primary'} disabled={dirty} onClick={() => plan
          ? confirm('重新生成将替换整份大纲和序列，包括已完成的进度。新大纲默认暂停。', '确认重新生成', create)
          : create()}><GameGlyph name="book" />{plan ? '重新生成' : '生成'}{noun}</button>
        {current && <button className="adv-tool adv-primary" disabled={dirty} onClick={() =>
          confirm('根据最新剧情调整当前幕和待演内容，保留已完成及已跳过的幕。新大纲默认暂停。', '确认' + revise, () => void generate('revise'))}>
          <GameGlyph name="loop" />{revise}
        </button>}
      </div>
    </fieldset>
    {outline && (history.length > 0 || previous) && <section className="adv-story-section">
      {previous && <div className="adv-actions">
        <button className="adv-tool" disabled={disabled} onClick={() =>
          confirm('恢复上次自动调整前的大纲和序列，并暂停大纲？正文与游戏进度不受影响。', '确认回退', undoAdjustment)}>
          <GameGlyph name="back" />回退上次自动修订
        </button>
      </div>}
      <details className="adv-fold">
        <summary>修订记录 · {history.length} 条</summary>
        <ol className="adv-history" data-no-i18n="">{history.map((log, i) => <li key={i}>{log}</li>)}</ol>
      </details>
    </section>}
  </>;
}
