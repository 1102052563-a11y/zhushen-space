import { useCreationContent, type CustomTalent } from '../../store/creationContentStore';
import { TALENT_CATEGORIES, TALENT_RARITIES } from '../../systems/characterCreation';
import { formatCreationTalent } from '../../systems/creationTalent';
import { accent, Field, Heading, input, LibraryChoice, panel, type DraftFields } from './controls';

export default function TalentFields({ draft, patch }: DraftFields) {
  const talents = useCreationContent(s => s.talents);
  const { addTalent, removeTalent } = useCreationContent.getState();
  const preview = formatCreationTalent(draft);

  function apply(t: CustomTalent) {
    patch({
      talentName: t.name, talentEffect: t.effect ?? '', talentDesc: t.desc ?? '', talentRarity: t.rarity || 'C',
      talentCategory: t.category || '特殊异能类', talentLevel: t.level ?? '', talentSource: t.source || '开局自带',
      talentAttrBonus: t.attrBonus ?? '',
    });
  }

  function save() {
    addTalent({
      name: draft.talentName, effect: draft.talentEffect, desc: draft.talentDesc, rarity: draft.talentRarity,
      category: draft.talentCategory, level: draft.talentLevel, source: draft.talentSource, attrBonus: draft.talentAttrBonus,
    });
  }

  return <section className={panel}>
    <Heading n={5} title="天赋设定">选填</Heading>
    {talents.length > 0 && <div className="flex flex-wrap gap-2">
      {talents.map(t => <LibraryChoice key={t.id} name={t.name} title={t.effect} selected={draft.talentName === t.name}
        choose={() => apply(t)} remove={() => removeTalent(t.id)} />)}
    </div>}
    <div className="grid min-[380px]:grid-cols-2 gap-3">
      <Field label="天赋名称"><input value={draft.talentName} onChange={e => patch({ talentName: e.target.value })} placeholder="如 过目不忘" className={input} /></Field>
      <Field label="评级">
        <select className={input} value={draft.talentRarity} onChange={e => patch({ talentRarity: e.target.value })}>
          {TALENT_RARITIES.map(r => <option key={r} value={r}>{r === '负面' ? r : r + '级'}</option>)}
        </select>
      </Field>
      <Field label="类型">
        <select className={input} value={draft.talentCategory} onChange={e => patch({ talentCategory: e.target.value })}>
          {TALENT_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </Field>
      <Field label="等级"><input value={draft.talentLevel} onChange={e => patch({ talentLevel: e.target.value })} placeholder="如 觉醒·Lv.1" className={input} /></Field>
      <Field label="来源 / 觉醒方式"><input value={draft.talentSource} onChange={e => patch({ talentSource: e.target.value })} placeholder="如 血脉传承" className={input} /></Field>
      <Field label="属性加成"><input value={draft.talentAttrBonus} onChange={e => patch({ talentAttrBonus: e.target.value })} placeholder="如 力量+10" className={input} /></Field>
    </div>
    <Field label="效果"><textarea className={input} value={draft.talentEffect} onChange={e => patch({ talentEffect: e.target.value })} rows={3} placeholder="描述天赋的具体效果、数值或触发条件" /></Field>
    <Field label="简描"><textarea className={input} value={draft.talentDesc} onChange={e => patch({ talentDesc: e.target.value })} rows={2} placeholder="一句话点评或描述" /></Field>
    {preview && <>
      <div className="rounded-lg bg-god/5 p-3 text-sm text-slate-300 leading-relaxed [overflow-wrap:anywhere]">{preview}</div>
      <button type="button" className={accent} onClick={save}>存为自定义天赋</button>
    </>}
  </section>;
}
