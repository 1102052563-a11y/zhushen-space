import { PanelMark } from './PanelChrome';
import { SkillNumbers, TalentNumbers, useSkillOwner } from './SkillNumbers';
import { getMvuNumbers } from '../systems/mvu/abilityNumbers';
import type { CombatStatBlock } from '../store/combatStore';
import { ForgeEmpty, ForgeSearch } from './ForgeKit';
import GameGlyph from './GameGlyph';
import { useState } from 'react';
import {
  useCharacters,
  type Skill, type Trait,
  RARITY_CLS, RARITY_DOT, ELEMENT_CLS,
  SKILL_TIER_CLS, normSkillTier,
} from '../store/characterStore';
import { usePlayer } from '../store/playerStore';
import { asText } from '../store/itemStore';
import { useNpc } from '../store/npcStore';
import { DeedTimeline, CharMemoryView } from './CharacterHistory';
import { SkillEditForm, TraitEditForm } from './CharEditForms';

/* 把长描述按句末标点（。；！？）/换行断成多行，避免挤成一坨；短句原样返回 */
const breakSentences = (s: string) => s.replace(/\r?\n/g, '\n').replace(/([。；！？])(?=[^\s）)」』】])/g, '$1\n');

/* ════════════════════════════════════════════
   技能卡片
════════════════════════════════════════════ */
function SkillCard({ skill, charId, onDelete, owner }: { skill: Skill; owner?: CombatStatBlock; charId: string; onDelete: () => void }) {
  const [expand, setExpand] = useState(false);
  const [editing, setEditing] = useState(false);
  const sTier   = normSkillTier(skill.rarity);                       // 7 档品级：普通→极境
  const tierCls = SKILL_TIER_CLS[sTier] ?? 'border-edge text-dim';
  const tierText = tierCls.match(/text-\S+/)?.[0] ?? 'text-dim';     // 提取文字色（值里有对齐空格，不能用 split[1]）
  const element = skill.numeric?.element ?? 'none';
  const elemCls = ELEMENT_CLS[element] ?? 'text-dim';
  const numbers = getMvuNumbers(skill.numeric);

  return (
    <div className={`forge-ability rounded-xl border p-3 bg-panel ${tierCls}`}>
      <button type="button" className="forge-ability-head" aria-expanded={expand} onClick={() => setExpand(v => !v)}>
        <span className="flex-1 min-w-0">
          <span className="font-semibold text-sm text-slate-100">{skill.name}</span>
          {skill.level && (
            <span className="ml-2 text-[12px] font-mono text-dim">{skill.level}</span>
          )}
        </span>
        <span className="flex items-center gap-1.5">
          {element !== 'none' && (
            <span className={`text-[12px] font-mono ${elemCls}`}>{element}</span>
          )}
          <span className={`text-[12px] font-mono font-bold ${tierText}`}>{sTier}</span>
        </span>
        <GameGlyph name="down" size={16} />
      </button>
      {numbers && <SkillNumbers skill={skill} owner={owner} data={numbers} expanded={expand} />}
      {skill.desc && <p className="forge-blurb">{breakSentences(skill.desc)}</p>}
      {typeof skill.effectDetail === 'string' && skill.effectDetail && <p className="forge-blurb"><span className="text-god">补充说明 · </span>{breakSentences(skill.effectDetail)}</p>}

      {/* 展开：当前效果 + 冷却 + 消耗 */}
      {expand && (
        <div className="forge-ability-detail">
          {skill.effect && (
            <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap"><span className="text-god/50 font-mono">效果·</span>{breakSentences(skill.effect)}</p>
          )}
          <div className="forge-metadata">
            {skill.skillType   && <span>类型: {skill.skillType}</span>}
            {!numbers && skill.cooldown    && <span>冷却: {skill.cooldown}</span>}
            {!numbers && skill.cost        && <span>消耗: {skill.cost}</span>}
            {!numbers && skill.target      && <span>目标: {skill.target}</span>}
            {!numbers && skill.damage      && <span className="text-blood/70">伤害: {asText(skill.damage)}</span>}
            {skill.layers      && <span>层数: {skill.layers}</span>}
            {skill.layerProgress && <span>进度: {skill.layerProgress}</span>}
            {!numbers && skill.attrBonus   && <span className="text-emerald-300/70">属性加成: {skill.attrBonus}</span>}
          </div>
          {skill.tags && skill.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {skill.tags.map((t) => <span key={t} className="text-[11px] font-mono px-1 py-0.5 bg-void border border-edge/50 text-dim/50 rounded">{t}</span>)}
            </div>
          )}
          {skill.layerEffects && (
            <p className="text-[12px] text-dim/50 leading-snug">{skill.layerEffects}</p>
          )}
          {skill.note && (
            <p className="text-[12px] text-amber-200/60 italic leading-snug border-l-2 border-amber-700/40 pl-2">备注·{skill.note}</p>
          )}
          <div className="flex items-center justify-between mt-1">
            <span className="text-[11px] font-mono text-dim/30">{skill.id}</span>
            <div className="flex items-center gap-3">
              <button
                onClick={(e) => { e.stopPropagation(); setEditing((v) => !v); }}
                className="text-[12px] font-mono text-god/60 hover:text-god transition-colors"
              >
                {editing ? '取消编辑' : '✎ 编辑'}
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (!window.confirm(`删除技能「${skill.name}」？删除后无法撤销。`)) return;
                  onDelete();
                }}
                className="text-[12px] font-mono text-blood/60 hover:text-blood transition-colors"
              >
                删除
              </button>
            </div>
          </div>
        </div>
      )}
      {editing && <SkillEditForm charId={charId} skill={skill} onClose={() => setEditing(false)} />}
    </div>
  );
}

/* ════════════════════════════════════════════
   天赋卡片（评级 D→SSS）
════════════════════════════════════════════ */
function TraitCard({ trait, charId, onDelete }: { trait: Trait; charId: string; onDelete: () => void }) {
  const [expand, setExpand] = useState(false);
  const [editing, setEditing] = useState(false);
  const cls = RARITY_CLS[trait.rarity] ?? RARITY_CLS['C'];
  const dot = RARITY_DOT[trait.rarity] ?? 'bg-slate-400';
  const numbers = getMvuNumbers(trait.numeric);

  return (
    <div className={`forge-ability rounded-xl border p-3 ${cls}`}>
      <button type="button" className="forge-ability-head" aria-expanded={expand} onClick={() => setExpand(v => !v)}>
        <span className={`w-2 h-2 rounded-full shrink-0 ${dot}`} />
        <span className="flex-1 font-semibold text-sm text-slate-100">{trait.name}</span>
        {trait.category && <span className="text-[12px] font-mono shrink-0 text-dim/60">{trait.category}</span>}
        <span className={`text-[12px] font-mono font-bold shrink-0 ${cls.split(' ')[1]}`}>{trait.rarity}级</span>
        <GameGlyph name="down" size={16} />
      </button>
      {numbers && <TalentNumbers trait={trait} data={numbers} />}
      {trait.desc && <p className="forge-blurb">{breakSentences(trait.desc)}</p>}
      {typeof trait.effectDetail === 'string' && trait.effectDetail && <p className="forge-blurb"><span className="text-god">补充说明 · </span>{breakSentences(trait.effectDetail)}</p>}

      {expand && (
        <div className="forge-ability-detail">
          {trait.effect && (
            <p className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap"><span className="text-god/50 font-mono">效果·</span>{breakSentences(trait.effect)}</p>
          )}
          <div className="forge-metadata">
            {!numbers && trait.level && <span>等级: {trait.level}</span>}
            {trait.source && <span>觉醒: {trait.source}</span>}
            {trait.category && <span>类型: {trait.category}</span>}
            {!numbers && trait.attrBonus && <span className="text-emerald-300/70">属性加成: {trait.attrBonus}</span>}
            {trait.numeric?.profile && <span>领域: {trait.numeric.profile}</span>}
          </div>
          {trait.note && (
            <p className="text-[12px] text-amber-200/60 italic leading-snug border-l-2 border-amber-700/40 pl-2">备注·{trait.note}</p>
          )}
          <div className="flex justify-end items-center gap-3 mt-1">
            <button
              onClick={(e) => { e.stopPropagation(); setEditing((v) => !v); }}
              className="text-[12px] font-mono text-god/60 hover:text-god transition-colors"
            >
              {editing ? '取消编辑' : '✎ 编辑'}
            </button>
            <button
              onClick={(e) => { e.stopPropagation(); onDelete(); }}
              className="text-[12px] font-mono text-blood/60 hover:text-blood transition-colors"
            >
              删除
            </button>
          </div>
        </div>
      )}
      {editing && <TraitEditForm charId={charId} trait={trait} onClose={() => setEditing(false)} />}
    </div>
  );
}

/* ════════════════════════════════════════════
   经历 tab（主角 = 可编辑背景；NPC = 只读时间线）
════════════════════════════════════════════ */
function HistoryTabView({ charId }: { charId: string }) {
  const isPlayer = /^B\d+$/.test(charId);
  const profile = usePlayer((s) => s.profile);
  const setBackground = usePlayer((s) => s.setBackground);
  const removePlayerDeed = usePlayer((s) => s.removePlayerDeed);
  const npc = useNpc((s) => s.npcs[charId]);
  const removeDeed = useNpc((s) => s.removeDeed);

  if (isPlayer) {
    return (
      <div className="space-y-5">
        <div>
          <h3 className="text-sm font-mono text-god/70 uppercase tracking-widest mb-2">背景 / 出身</h3>
          <textarea
            value={profile.background}
            onChange={(e) => setBackground(e.target.value)}
            placeholder="记录主角的来历、立场、关键设定…"
            className="w-full min-h-[80px] rounded-xl border border-edge bg-panel/60 p-3 text-sm text-slate-200 outline-none focus:border-god leading-relaxed"
          />
        </div>
        <div>
          <h3 className="text-sm font-mono text-god/70 uppercase tracking-widest mb-2">经历时间线</h3>
          <DeedTimeline log={profile.deedLog} onRemove={removePlayerDeed} />
        </div>
        <CharMemoryView charId={charId} />
      </div>
    );
  }

  // NPC：只读背景 + 时间线
  return (
    <div className="space-y-5">
      {npc?.background && (
        <div>
          <h3 className="text-sm font-mono text-god/70 uppercase tracking-widest mb-2">背景 / 简介</h3>
          <div className="text-sm text-slate-300 leading-relaxed whitespace-pre-wrap rounded-xl border border-edge bg-panel/60 p-3">{npc.background}</div>
        </div>
      )}
      <div>
        <h3 className="text-sm font-mono text-god/70 uppercase tracking-widest mb-2">经历时间线</h3>
        <DeedTimeline log={npc?.deedLog} legacy={npc?.deeds} onRemove={(i) => removeDeed(charId, i)} />
      </div>
      <CharMemoryView charId={charId} />
    </div>
  );
}

/* ════════════════════════════════════════════
   主面板
════════════════════════════════════════════ */
type PanelTab = 'skills' | 'traits' | 'history';

export default function CharacterPanel({ onClose }: { onClose: () => void }) {
  const characters  = useCharacters((s) => s.characters);
  const removeSkill = useCharacters((s) => s.removeSkill);
  const removeTrait = useCharacters((s) => s.removeTrait);

  // 本面板（右侧「✨ 技能」入口）只展示主角 B 系角色的技能/天赋；NPC(C/G) 的技能天赋走「📇 NPC」页面查看
  const charIds = Array.from(new Set(['B1', ...Object.keys(characters).filter((id) => /^B\d+$/.test(id))]));
  const [activeChar, setActiveChar] = useState(charIds[0] ?? 'B1');
  const [tab, setTab] = useState<PanelTab>('skills');
  const [addingSkill, setAddingSkill] = useState(false);   // 「+ 新增技能」手动添加（不依赖 AI，技能数量无上限）

  const char    = characters[activeChar];
  const skills  = char?.skills  ?? [];
  const traits  = char?.traits  ?? [];
  const owner = useSkillOwner(activeChar, tab === 'skills' ? skills : []);
  const [query, search] = useState('');
  const matches = (...parts: unknown[]) => parts.join(' ').toLowerCase().includes(query.trim().toLowerCase());
  const matchSkill = (sk: Skill) => matches(sk.name, sk.desc, sk.effect, sk.skillType, sk.rarity, sk.tags);
  const matchTrait = (tr: Trait) => matches(tr.name, tr.desc, tr.effect, tr.category, tr.rarity);
  const searchable = (tab === 'skills' ? skills : traits).length > 4 || !!query;
  return (
    <div data-sheet-veil=""
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div data-sheet="Character" className="forge-desk w-full max-w-3xl h-[88dvh] flex flex-col rounded-2xl border border-edge bg-void shadow-[0_0_60px_rgba(0,0,0,0.8)] overflow-hidden">

        {/* 标题栏 */}
        <header data-sheet-head="" className="shrink-0 flex items-center gap-3 px-5 py-3 border-b border-edge bg-panel">
          <PanelMark id="char" />
          <h2 className="flex-1 text-base font-bold text-slate-100">技能 · 天赋</h2>
          {charIds.length > 1 && <select className="forge-who" aria-label="选择角色" value={activeChar}
            onChange={e => { setActiveChar(e.target.value); setAddingSkill(false); search(''); }}>
            {charIds.map(id => <option key={id}>{id}</option>)}
          </select>}
          <button data-sheet-close="" title="关闭" onClick={onClose} className="text-dim/50 hover:text-blood text-lg transition-colors">✕</button>
        </header>

        {/* 角色选择 + Tab */}
        <div className="forge-abilities">
          <div className="forge-strip">
            {(['skills', 'traits', 'history'] as PanelTab[]).map((t) => (
              <button
                key={t}
                aria-pressed={tab === t} onClick={() => { setTab(t); setAddingSkill(false); search(''); }}
                className={`px-3 py-1 rounded text-sm font-mono border transition-colors ${
                  tab === t
                    ? 'border-god/50 text-god bg-god/10'
                    : 'border-edge text-dim hover:text-slate-200'
                }`}
              >
                {t === 'skills' ? `技能 (${skills.length})` : t === 'traits' ? `天赋 (${traits.length})` : '经历'}
              </button>
            ))}
          </div>
        </div>

        {/* 内容区 */}
        <div className="forge-abilities-body flex-1 overflow-y-auto p-4">
          {tab === 'history' ? (
            <HistoryTabView charId={activeChar} />
          ) : (
            <div className="space-y-3">
              <div className="forge-tools">
                {searchable && <ForgeSearch value={query} onChange={search} label={tab === 'skills' ? '搜索技能、效果或标签' : '搜索天赋、效果或类别'} />}
                {tab === 'skills' &&
                <button
                  onClick={() => setAddingSkill((v) => !v)}
                  className="px-3 py-1 rounded border border-god/40 text-god bg-god/10 hover:bg-god/20 text-[13px] font-mono transition-colors"
                >
                  {addingSkill ? '✕ 取消新增' : '+ 新增技能'}
                </button>}
              </div>
              {addingSkill && (
                <div className="rounded-xl border border-god/30 bg-panel/60 p-3">
                  <div className="text-[12px] font-mono text-god/70 mb-1">新增技能（{activeChar}）· 技能数量无上限</div>
                  <SkillEditForm key={activeChar} charId={activeChar} onClose={() => setAddingSkill(false)} />
                </div>
              )}
              {tab === 'skills' ? skills.length === 0 ? (
                !addingSkill && <ForgeEmpty id="char" heading="暂无技能">手动添加技能，或在剧情中领悟后由主角演化记录。</ForgeEmpty>
              ) : !skills.some(matchSkill) ? (
                <ForgeEmpty id="char" heading="没有匹配的技能" />
              ) : (
                <div className="forge-cards">
                  {skills.map((sk, i) => matchSkill(sk) && (
                    <SkillCard
                      key={`${sk.id}-${i}`}
                      skill={sk}
                      owner={owner}
                      charId={activeChar}
                      onDelete={() => removeSkill(activeChar, sk.id)}
                    />
                  ))}
                </div>
              ) : traits.length === 0 ? (
                <ForgeEmpty id="skillTree" heading="暂无天赋">天赋觉醒后，可在这里查看效果与来源。</ForgeEmpty>
              ) : !traits.some(matchTrait) ? (
                <ForgeEmpty id="skillTree" heading="没有匹配的天赋" />
              ) : (
                <div className="forge-cards">
                  {traits.map((tr, i) => matchTrait(tr) && (
                  <TraitCard
                    key={`${tr.name}-${i}`}
                    trait={tr}
                    charId={activeChar}
                    onDelete={() => removeTrait(activeChar, tr.name)}
                  />
                ))}
                </div>
              )}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
