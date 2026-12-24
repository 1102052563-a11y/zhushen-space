import { useParadiseSkin } from './ParadiseDesign';
import ParadiseSeal from './ParadiseSeal';
import { useState, useRef, useEffect, memo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { usePlayer, type PlayerAttrs, type PlayerProfile } from '../store/playerStore';
import { useGame } from '../store/gameStore';
import { useItems } from '../store/itemStore';
import { StatusChips, SegmentedText } from './CharacterStatus';
import StatusEffectChips from './StatusEffectChips';
import { realmFromLevel, effectiveResource } from '../systems/derivedStats';
import { playerCombatStats } from '../systems/combatStats';
import { useResource } from '../store/resourceStore';
import { refillAllVitals } from '../systems/playerVitals';
import { useCharacters } from '../store/characterStore';
import { clampedBonus, ATTR_LABEL, ATTR_KEYS, type AttrBreak } from '../systems/attrBonus';
import { activeGemSets } from '../systems/gemSets';
import { useGemSets } from '../store/gemSetStore';
import { activeEquipSets } from '../systems/equipSets';
import { useEquipSets } from '../store/equipSetStore';
import { bioInnate, bioPower, bioStrengthLabel, nominalTierNum } from '../systems/bioStrength';
import BioBadge from './BioBadge';
import HoloCard from './HoloCard';
import HoloInspector from './HoloInspector';
import { useImageGen } from '../store/imageGenStore';
import { generateImage, buildPortraitPrompt, equippedForPrompt, shrinkDataUrl } from '../systems/imageGen';
import { manualImageTask, uploadManualImage } from '../systems/manualImages';
import { PortraitLibraryModal } from './PortraitPicker';
import ImagePromptEditModal from './ImagePromptEditModal';
import { deferredPanel } from './deferredPanel';
import { outfitRefImages, OUTFIT_REF_HINT } from '../systems/outfit';
import { genPortraitTags, isTagService } from '../systems/imageTags';
import { portraitDnaLocks } from '../systems/imageDnaProfile';
import PowerPanel, { PowerStrip, VitalGauge } from './power/PowerPanel';
import AttrTalentPicker from './AttrTalentPicker';
import { milestonesCrossed } from '../systems/attrTalent';
import { pushAllocNotice } from '../systems/allocNotice';
import { DossierIcon, WandererEmblem } from './DossierIcon';
import './PlayerSidebar.css';

const OutfitPanel = deferredPanel(() => import('./OutfitPanel'), {
  label: '衣柜', where: 'overlay', close: props => props.onClose(),
});


/* ── 可编辑文本（点击切换为输入框）；segmented=true 时显示态按分隔符分行排版 ── */
function EditText({
  value, onSave, placeholder, className = '', multiline = false, segmented = false,
}: {
  value: string; onSave: (v: string) => void; placeholder?: string; className?: string; multiline?: boolean; segmented?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [local, setLocal] = useState(value);
  if (!editing && segmented && value) {
    return (
      <div onClick={() => { setLocal(value); setEditing(true); }} className="cursor-text hover:opacity-90 transition-opacity" title="点击编辑">
        <SegmentedText text={value} />
      </div>
    );
  }
  if (editing) {
    const commit = () => { onSave(local.trim()); setEditing(false); };
    return multiline ? (
      <textarea
        autoFocus value={local}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={commit}
        rows={3}
        className="w-full bg-void border border-god/40 rounded px-1.5 py-1 text-[13px] text-slate-200 outline-none leading-relaxed resize-y"
      />
    ) : (
      <input
        autoFocus value={local}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.nativeEvent.isComposing) return; if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-full bg-void border border-god/40 rounded px-1.5 py-0.5 text-[13px] text-slate-200 outline-none"
      />
    );
  }
  return (
    <button
      onClick={() => { setLocal(value); setEditing(true); }}
      title={value || placeholder}
      className={`text-left hover:text-god transition-colors ${value ? 'text-slate-300' : 'text-dim/40'} ${className}`}
    >
      {value || placeholder || '—'}
    </button>
  );
}

/* ── 可编辑数字 ── */
function EditNum({ value, onSave }: { value: number; onSave: (v: number) => void }) {
  const [editing, setEditing] = useState(false);
  const [local, setLocal] = useState(String(value));
  if (editing) {
    const commit = () => { onSave(Math.max(0, Math.round(Number(local) || 0))); setEditing(false); };
    return (
      <input
        autoFocus type="number" value={local}
        onChange={(e) => setLocal(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') setEditing(false); }}
        className="w-12 bg-void border border-god/40 rounded px-1 py-0.5 text-xs font-mono text-god outline-none text-right"
      />
    );
  }
  return (
    <button onClick={() => { setLocal(String(value)); setEditing(true); }} className="font-mono font-bold text-slate-100 hover:text-god transition-colors">
      {value}
    </button>
  );
}

/* ── 一行：标签 + 可编辑值 ── */
function Row({ label, children, wrap }: { label: React.ReactNode; children: React.ReactNode; wrap?: boolean }) {
  return (
    <div className={`dossier-field flex gap-2 text-[13px] ${wrap ? 'items-start' : 'items-center'}`}>
      <span className="w-20 shrink-0 text-dim">{label}</span>
      <span className="flex-1 min-w-0 break-words">{children}</span>
    </div>
  );
}

const profileNotes = [
  ['background', '主角背景', '出身、过往经历和进入乐园的契机'],
  ['raceDetail', '种族详情', '种族特征、天生能力或弱点'],
  ['personalityDetail', '性格详情', '价值观、行为习惯或执念'],
] as const;

export function IdentityDossier({ profile, setProfile, effAttrs }: {
  profile: PlayerProfile;
  setProfile: (patch: Partial<PlayerProfile>) => void;
  effAttrs: PlayerAttrs;
}) {
  const strength = bioStrengthLabel(
    bioInnate(profile.attrs, profile.tier, profile.level),
    bioPower(effAttrs, profile.tier, profile.level),
  );
  return (
    <details className="dossier-info">
      <summary className="dossier-title"><DossierIcon name="id" />身份档案
        <span className="ml-auto min-w-0 truncate text-xs text-dim font-normal">{profile.homeParadise || profile.identity || '查看详情'}</span>
        <DossierIcon name="down" />
      </summary>
      <div className="p-3 pt-0 space-y-1.5">
        <Row label="所属乐园"><EditText value={profile.homeParadise} onSave={(v) => setProfile({ homeParadise: v })} placeholder="（开局选定）" /></Row>
        <Row label="身份"><EditText value={profile.identity} onSave={(v) => setProfile({ identity: v })} placeholder="（无）" /></Row>
        <Row label="称号"><EditText value={profile.title} onSave={(v) => setProfile({ title: v })} placeholder="（无）" /></Row>
        <Row label="当前职业"><EditText value={profile.profession} onSave={(v) => setProfile({ profession: v })} placeholder="填写当前职业" /></Row>
        <Row label="入园前职业"><EditText value={profile.preParadiseJob || ''} onSave={(v) => setProfile({ preParadiseJob: v })} placeholder="填写入园前职业" /></Row>
        <Row label="性别"><EditText value={profile.gender || ''} onSave={(v) => setProfile({ gender: v })} placeholder="填写性别" /></Row>
        <Row label="种族"><EditText value={profile.race || ''} onSave={(v) => setProfile({ race: v })} placeholder="填写种族" /></Row>
        <Row label="性格"><EditText value={profile.personality || ''} onSave={(v) => setProfile({ personality: v })} placeholder="填写性格特质" /></Row>
        <div className="dossier-notes">
          {profileNotes.map(([field, label, placeholder]) => {
            const raw = profile[field];
            const text = typeof raw === 'string' ? raw : '';
            return (
              <details key={field}>
                <summary>
                  <span>{label}</span>
                  <span className="dossier-preview">{text.trim() || '未填写'}</span>
                  <DossierIcon name="down" />
                </summary>
                <textarea aria-label={`编辑${label}`} value={text} placeholder={placeholder}
                  rows={field === 'background' ? 6 : 4}
                  onChange={(e) => setProfile({ [field]: e.target.value })} />
              </details>
            );
          })}
        </div>
        <Row label="竞技场排名"><EditText value={profile.arenaRank} onSave={(v) => setProfile({ arenaRank: v })} placeholder="（未上榜）" /></Row>
        <Row label="烙印等级"><EditText value={profile.brandLevel} onSave={(v) => setProfile({ brandLevel: v })} placeholder="（无）" /></Row>
        <Row label="契约者ID"><EditText value={profile.contractorId} onSave={(v) => setProfile({ contractorId: v })} placeholder="（未分配）" /></Row>
        <Row label={<>生物强度<small className="block text-god">自动计算</small></>} wrap>
          <BioBadge text={strength} fallback="（六维待定）" title="资质按基础六维计算，战力计入装备、技能和天赋加成" />
        </Row>
        <Row label="世界之源"><EditNum value={Math.round((profile.worldSource ?? 0) * 10) / 10} onSave={(v) => setProfile({ worldSource: Math.round(v * 10) / 10 })} /></Row>
      </div>
    </details>
  );
}

/* 主角立绘：图像框 + AI生成/上传/移除（dataURL 存 profile.avatar）*/
function PlayerAvatar() {
  const skin = useParadiseSkin();
  const profile = usePlayer((s) => s.profile);
  const setProfile = usePlayer((s) => s.setProfile);
  const portraitService = useImageGen((s) => s.portraitService);
  const portraitNegative = useImageGen((s) => s.portraitNegative);
  const fileRef = useRef<HTMLInputElement>(null);
  const [gening, setGening] = useState(false);
  const [err, setErr] = useState('');
  const [libOpen, setLibOpen] = useState(false);
  const [inspectOpen, setInspectOpen] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);   // 「编辑提示词」框
  const [wardrobeOpen, setWardrobeOpen] = useState(false);   // 👗 衣柜（钦定穿搭）
  const sameAvatar = () => {
    const current = usePlayer.getState().profile;
    return current.avatar === profile.avatar && current.imageDna === profile.imageDna;
  };
  function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]; e.target.value = '';
    if (!file) return;
    uploadManualImage(file, sameAvatar, avatar => setProfile({ avatar }), setErr);
  }
  async function handleGen() {
    return manualImageTask(setGening, setErr, sameAvatar, async current => {
      // 自然语言模型直接读档案。标签模型仅在未锁定标签时重新翻译。
      const locks = portraitDnaLocks('B1');
      const equip = equippedForPrompt(useItems.getState().items);
      const desc = [profile.gender, profile.race, locks.appearance ?? profile.baseAppearance, locks.appearance === undefined && profile.appearance, equip, profile.profession, realmFromLevel(profile.level), profile.background].filter(Boolean).join('，');
      const gen = isTagService(portraitService) && locks.imageTags === undefined ? await genPortraitTags(desc, current.signal) : '';
      if (!current()) return;
      const tags = locks.imageTags ?? (gen || profile.imageTags);
      if (gen && gen !== profile.imageTags) setProfile({ imageTags: gen });
      const basePrompt = buildPortraitPrompt({ gender: profile.gender, race: profile.race, appearance: profile.appearance, baseAppearance: profile.baseAppearance, bodyType: profile.bodyType, equipment: equip, profession: profile.profession, tier: realmFromLevel(profile.level), imageTags: tags, charId: 'B1' });
      const refImages = await outfitRefImages('B1', portraitService);
      if (!current()) return;
      const prompt = refImages.length ? `${basePrompt}\n\n${OUTFIT_REF_HINT}` : basePrompt;
      const url = await generateImage(portraitService, { prompt, negative: portraitNegative, refImages, label: '生成主角立绘', signal: current.signal });
      if (!current()) return;
      const avatar = await shrinkDataUrl(url);
      if (current()) setProfile({ avatar, avatarTags: tags || '', avatarAppearance: profile.appearance?.trim() || '', avatarPrompt: prompt });
    });
  }
  // 「编辑提示词」框回显：优先用上次生成所存的完整提示词；没有则按当前档案字段实时重建（用现有 imageTags，不重译）
  function currentPortraitPrompt(): string {
    if (profile.avatarPrompt && profile.avatarPrompt.trim()) return profile.avatarPrompt;
    const equip = equippedForPrompt(useItems.getState().items);
    return buildPortraitPrompt({ gender: profile.gender, race: profile.race, appearance: profile.appearance, baseAppearance: profile.baseAppearance, bodyType: profile.bodyType, equipment: equip, profession: profile.profession, tier: realmFromLevel(profile.level), imageTags: profile.imageTags, charId: 'B1' });
  }
  // 「编辑提示词」框点「重新生成」：按改后的提示词重出立绘（不重译标签），并存回 avatarPrompt
  async function handleRegenWithPrompt(prompt: string) {
    return manualImageTask(setGening, setErr, sameAvatar, async current => {
      const refImages = await outfitRefImages('B1', portraitService);
      if (!current()) return;
      const url = await generateImage(portraitService, { prompt, negative: portraitNegative, refImages, label: '按新提示词重生成主角立绘', signal: current.signal });
      if (!current()) return;
      const avatar = await shrinkDataUrl(url);
      if (!current()) return;
      setProfile({ avatar, avatarPrompt: prompt });
      setPromptOpen(false);
    });
  }
  const pTier = realmFromLevel(profile.level);
  const attrRows = profile.attrs ? ATTR_KEYS.map((k) => ({ label: ATTR_LABEL[k], value: String((profile.attrs as any)[k] ?? '—') })) : [];
  const pbio = profile.attrs ? bioStrengthLabel(bioInnate(profile.attrs, profile.tier, profile.level), bioPower(profile.attrs, profile.tier, profile.level)) : '';
  const bioPowerBadge = pbio ? { label: '强度', value: pbio } : undefined;
  return (
    <div className="dossier-hero">
      <div className="dossier-identity">
        {profile.avatar
          ? <button className="dossier-portrait" title="点击放大检视" onClick={() => setInspectOpen(true)}>
              <HoloCard img={profile.avatar} name={profile.name || '主角'} showName={false}
                tier={pTier} width={84} height={100} mode="hover" />
            </button>
          : <button onClick={() => setLibOpen(true)} title="点击从图库选立绘" className="dossier-portrait dossier-emblem">
              {gening ? <span className="text-xs animate-pulse">生成中…</span> : skin ? <ParadiseSeal id={skin.id} className="realm-player-seal" /> : <WandererEmblem />}
            </button>}
        <div className="min-w-0">
          <div className="dossier-level">
            <span className="dossier-rank" title="阶位由等级自动对应">{pTier}</span>
            <span>LV.</span><EditNum value={profile.level} onSave={(v) => setProfile({ level: v })} />
          </div>
          <EditText value={profile.name} onSave={(v) => setProfile({ name: v })}
            placeholder="主角姓名" className="dossier-name" />
          <div className="dossier-class">
            <EditText value={profile.profession} onSave={(v) => setProfile({ profession: v })} placeholder="填写职业" />
            <DossierIcon name="pen" />
          </div>
        </div>
      </div>
      <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleUpload} />
      <PortraitLibraryModal open={libOpen} onClose={() => setLibOpen(false)} onPick={(url) => setProfile({ avatar: url })} />
      <div className="dossier-tools" aria-label="立绘管理" role="group">
        <button onClick={handleGen} disabled={gening} title="生成主角立绘"><DossierIcon name="spark" />生成</button>
        <button onClick={() => fileRef.current?.click()}><DossierIcon name="up" />上传</button>
        <button onClick={() => setLibOpen(true)} title="从内置图库选肖像"><DossierIcon name="gallery" />图库</button>
        <button onClick={() => setWardrobeOpen(true)} title="衣柜·钦定穿搭：激活的穿搭是立绘/正文配图/漫画三条生图线的服装权威源"
          ><DossierIcon name="shirt" />衣柜</button>
      </div>
      {profile.avatar && <div className="dossier-tools">
        <button onClick={() => setPromptOpen(true)} disabled={gening} title="查看/编辑当前立绘的生图提示词后重新生成">
          <DossierIcon name="pen" />编辑提示词
        </button>
        <button onClick={() => setProfile({ avatar: '' })} className="dossier-remove">移除立绘</button>
      </div>}
      {err && <div role="alert" className="text-xs text-blood whitespace-pre-line break-words">{err}</div>}
      <HoloInspector open={inspectOpen} onClose={() => setInspectOpen(false)} img={profile.avatar} name={profile.name || '主角'} badge={pTier || undefined} tier={pTier} power={bioPowerBadge} rows={attrRows} />
      {promptOpen && <ImagePromptEditModal title={`${profile.name || '主角'} · 立绘提示词`} initialPrompt={currentPortraitPrompt()} busy={gening} onClose={() => { if (!gening) setPromptOpen(false); }} onSubmit={handleRegenWithPrompt} />}
      {wardrobeOpen && <OutfitPanel charId="B1" charName={profile.name || '主角'} currentAttire={(profile.appearance || '').trim()} onClose={() => setWardrobeOpen(false)} />}
    </div>
  );
}

const ATTR_DEFS: { key: keyof PlayerAttrs; label: string }[] = [
  { key: 'str', label: '力量' },
  { key: 'agi', label: '敏捷' },
  { key: 'con', label: '体质' },
  { key: 'int', label: '智力' },
  { key: 'cha', label: '魅力' },
  { key: 'luck', label: '幸运' },
];

function PlayerSidebar({ onClose, powerBlocked=false }: { onClose?: () => void; powerBlocked?:boolean }) {
  const profile = usePlayer((s) => s.profile);
  const setProfile = usePlayer((s) => s.setProfile);
  const setAttr = usePlayer((s) => s.setAttr);
  const removeStatusEffect = usePlayer((s) => s.removeStatusEffect);
  const p = useGame((s) => s.player);
  // 整个侧栏只拿 items 算这一件事（装备加成），所以只订阅已穿戴的：
  // AI 每回合新建/改数量的那堆非装备物品不再让常驻侧栏白重渲。
  const equippedFull = useItems(useShallow((s) => s.items.filter((it) => it.equipped)));
  const [editStatus, setEditStatus] = useState(false);
  const statusInput = useRef<HTMLTextAreaElement>(null);
  const [powerOpen, setPowerOpen] = useState(false);
  const [refillMsg, setRefillMsg] = useState('');          // 一键回满 HP/EP 的瞬时反馈
  const manyGauges = useResource(s=>s.resources.length>1 || !!(s.power?.enabled&&s.power.forms.length));
  const [showTrueAttr, setShowTrueAttr] = useState(nominalTierNum(profile.tier, profile.level) >= 4);   // 四阶起默认显示真实属性（六维即真实属性）
  const isRealTier = nominalTierNum(profile.tier, profile.level) >= 4;   // 一~三阶=普通属性阶段，没有真实属性（四阶起经觉醒才有）
  useEffect(() => { if (!isRealTier && showTrueAttr) setShowTrueAttr(false); }, [isRealTier, showTrueAttr]);   // 跌回<四阶或本就<四阶 → 强制普通属性视图
  const b1 = useCharacters((s) => s.characters['B1']);
  const gemSetDefs = useGemSets((s) => s.sets);
  const gemSets = activeGemSets(equippedFull, gemSetDefs);
  const equipSetDefs = useEquipSets((s) => s.sets);
  const equipSetsActive = activeEquipSets(equippedFull, equipSetDefs);
  const stats = playerCombatStats(profile, equippedFull, b1?.skills, b1?.traits);
  const breakdown = showTrueAttr ? stats.breakdown : stats.ordinaryBreakdown;
  const { attrs: effAttrs, derived, derivedNoEq, realMult, maxHp, maxEp } = stats;
  const [attrPop, setAttrPop] = useState<keyof PlayerAttrs | null>(null);   // 点击查看属性构成
  const [vitalPop, setVitalPop] = useState<'hp' | 'ep' | null>(null);        // 点击血条查看 HP/EP 上限构成
  const vitals = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 在侧栏深处点开吸顶的血条时，解除吸顶并将展开的内容带回可视区。
    const panel = vitals.current;
    const rail = panel?.parentElement;
    if (vitalPop && panel && rail && rail.scrollTop > panel.offsetTop) {
      rail.scrollTop = panel.offsetTop;
    }
  }, [vitalPop]);
  const [derivedPop, setDerivedPop] = useState<keyof typeof derived | null>(null);
  // 属性加点（待确认 / 结算模型）：普通属性「+」消耗「属性点」(每点 +1 基础 attrs)，真实属性「+」消耗「真实属性点」(每点 +1 真实·直加 realAttrs，**不动基础**，两者独立)。
  // 点「+/−」只暂存待加点；点「✓ 确认加点」才一次性结算：扣点、加属性，并为本次跨过的所有里程碑(密→疏变步长·见 milestonesCrossed)逐个弹四选一逆天天赋。
  const attrPts = profile.attrPoints ?? 0;
  const realPts = profile.realAttrPoints ?? 0;
  const realAttrs = profile.realAttrs ?? {};   // 真实属性·直加分配（与基础独立），与装备加成合并后按阶位封顶
  const [pending, setPending] = useState<Record<string, { ap: number; rap: number }>>({});  // 各属性暂存的 属性点/真实属性点
  const [step, setStep] = useState<number>(1);   // 批量加点步长：每次「+」暂存几点（1/10/100/Infinity=全部）
  const [pickerQueue, setPickerQueue] = useState<{ key: keyof PlayerAttrs; label: string; milestone: number }[]>([]);
  const stagedAp = Object.values(pending).reduce((s, v) => s + (v.ap || 0), 0);
  const stagedRap = Object.values(pending).reduce((s, v) => s + (v.rap || 0), 0);
  const apLeft = attrPts - stagedAp, rapLeft = realPts - stagedRap;
  // 批量加点：一次暂存 n 点（n=Infinity 表示"把剩余点全投入该属性"）。updater 内按最新 pending 算剩余，避免同一渲染内连点超额（attrPts/realPts 在确认前不变）。
  const stageN = (key: keyof PlayerAttrs, n: number) => setPending((p) => {
    if (key === 'luck' || n <= 0) return p;   // 幸运禁止加点（前端机械生成）
    const cur = p[key] ?? { ap: 0, rap: 0 };
    const usedAp = Object.values(p).reduce((s, v) => s + (v.ap || 0), 0);
    const usedRap = Object.values(p).reduce((s, v) => s + (v.rap || 0), 0);
    const add = Math.min(n, showTrueAttr ? realPts - usedRap : attrPts - usedAp);
    if (add <= 0) return p;
    return showTrueAttr ? { ...p, [key]: { ...cur, rap: cur.rap + add } } : { ...p, [key]: { ...cur, ap: cur.ap + add } };
  });
  const unstageN = (key: keyof PlayerAttrs, n: number) => setPending((p) => {
    const cur = p[key]; if (!cur) return p;
    const next = showTrueAttr ? { ...cur, rap: Math.max(0, cur.rap - n) } : { ...cur, ap: Math.max(0, cur.ap - n) };
    const np = { ...p, [key]: next };
    if (next.ap === 0 && next.rap === 0) delete np[key];
    return np;
  });
  // 均分剩余：把当前视图下所有剩余点尽量平均分到 5 个可加属性（余数从前往后各 +1）。
  const stageEven = () => setPending((p) => {
    const keys = ATTR_DEFS.filter((d) => d.key !== 'luck').map((d) => d.key);
    const usedAp = Object.values(p).reduce((s, v) => s + (v.ap || 0), 0);
    const usedRap = Object.values(p).reduce((s, v) => s + (v.rap || 0), 0);
    const avail = showTrueAttr ? realPts - usedRap : attrPts - usedAp;
    if (avail <= 0 || keys.length === 0) return p;
    const per = Math.floor(avail / keys.length);
    let rem = avail - per * keys.length;
    const np = { ...p };
    for (const k of keys) {
      const add = per + (rem-- > 0 ? 1 : 0);
      if (add <= 0) continue;
      const cur = np[k] ?? { ap: 0, rap: 0 };
      np[k] = showTrueAttr ? { ...cur, rap: cur.rap + add } : { ...cur, ap: cur.ap + add };
    }
    return np;
  });
  const cancelAlloc = () => setPending({});
  const confirmAlloc = () => {
    const cur = usePlayer.getState().profile;
    const newAttrs = { ...cur.attrs };
    const newReal: Partial<PlayerAttrs> = { ...(cur.realAttrs ?? {}) };
    const queue: { key: keyof PlayerAttrs; label: string; milestone: number }[] = [];
    const changes: string[] = [];   // 人类可读加点明细 → 注入正文事件，让 AI 知道这次淬炼
    let useAp = 0, useRap = 0;
    for (const def of ATTR_DEFS) {
      const pd = pending[def.key]; if (!pd || (!pd.ap && !pd.rap)) continue;
      const oldBase = cur.attrs[def.key] ?? 0;
      const oldAlloc = (cur.realAttrs?.[def.key]) ?? 0;
      const newBase = oldBase + pd.ap;            // 属性点 → +1 基础
      const newAlloc = oldAlloc + pd.rap;         // 真实属性点 → +1 真实·直加（不动基础）
      newAttrs[def.key] = newBase; newReal[def.key] = newAlloc; useAp += pd.ap; useRap += pd.rap;
      if (pd.ap) changes.push(`${def.label} ${oldBase}→${newBase}（消耗${pd.ap}属性点）`);
      if (pd.rap) changes.push(`真实${def.label}·直加 ${oldAlloc}→${newAlloc}（消耗${pd.rap}真实属性点）`);
      // 里程碑按「真实属性 = 基础六维 + 真实属性点直加」计算（2026-06-24 起不再 ÷80；四阶起六维即真实属性）
      for (const m of milestonesCrossed(oldBase + oldAlloc, newBase + newAlloc)) queue.push({ key: def.key, label: def.label, milestone: m });
    }
    if (!useAp && !useRap) return;
    const remainAp = Math.max(0, (cur.attrPoints ?? 0) - useAp);
    const remainRap = Math.max(0, (cur.realAttrPoints ?? 0) - useRap);
    setProfile({ attrs: newAttrs, realAttrs: newReal, attrPoints: remainAp, realAttrPoints: remainRap });
    // 一次性事件：让下一次主线叙事"知道"这次主动加点（点数已前端结算，余额为最新值）
    pushAllocNotice(`【主角属性分配】${cur.name || '主角'}在属性面板自行加点：${changes.join('；')}。分配后余额——属性点${remainAp}、真实属性点${remainRap}。请在正文中将这次主动淬炼/强化自然带过（可简略），并以此余额为准；点数已由前端确定性结算，勿再提示"有未用点数"或重发点数。`);
    setPending({});
    if (queue.length) setPickerQueue(queue);
  };

  return (
    <>
      <div className="player-dossier relative min-w-0 flex-none lg:flex-1 lg:overflow-y-auto lg:min-h-0">
        {onClose && (
          <button aria-label="关闭角色面板" onClick={onClose}
            className="absolute z-10 top-1 right-1 w-8 h-8 text-dim hover:text-god text-sm">✕</button>
        )}
        <PlayerAvatar />

        {/* 滚动时保留常用数值。展开配置后跟随整个侧栏滚动，避免小屏内容被挡。 */}
        <div ref={vitals} className={`dossier-vitals space-y-2${vitalPop || manyGauges ? '' : ' dossier-pinned'}`}>
          {(() => {
            // 最大HP/EP = (基础六维 + 技能树 + 团队的六维加成) 换算 + 装备/被动里明确写"增加HP/EP上限"的平值 + 百分比加成(如被动"10%生命加成")；与上方属性面板同口径，技能树加的体质/智力同步抬高 HP/EP 上限
            return (
              <>
                <div className="dossier-gauges">
                  <button onClick={() => setVitalPop(vitalPop === 'hp' ? null : 'hp')} aria-expanded={vitalPop === 'hp'} title="点击查看 HP 上限构成（基础六维 + 各效果加成）">
                    <VitalGauge value={effectiveResource(p.hp, p.maxHp, maxHp)} max={maxHp} label={profile.hpLabel || '生命 HP'} legacy={profile.barStyle} kind="hp" />
                  </button>
                  <button onClick={() => setVitalPop(vitalPop === 'ep' ? null : 'ep')} aria-expanded={vitalPop === 'ep'} title="点击查看 EP 上限构成（基础六维 + 各效果加成）">
                    <VitalGauge value={effectiveResource(p.mp, p.maxMp, maxEp)} max={maxEp} label={profile.epLabel || '蓝量 EP'} legacy={profile.barStyle} kind="ep" />
                  </button>
                </div>
                {/* HP/EP 上限构成弹层：基础六维换算 + 各效果(装备/技能/天赋)平值+百分比+跨资源加成，合计=真实上限 */}
                {vitalPop && (() => {
                  const bd = stats.vitalBreakdown(vitalPop);
                  const label = vitalPop === 'hp' ? (profile.hpLabel || '生命 HP') : (profile.epLabel || '蓝量 EP');
                  const color = vitalPop === 'hp' ? 'text-blood' : 'text-sky-400';
                  const has = bd.flatItems.length || bd.pctItems.length || bd.crossItems.length;
                  const nm = (src: string, name: string) => (<span className="truncate mr-2"><span className="text-dim/35">{src}·</span>{name}</span>);
                  return (
                    <div className="rounded-lg border border-god/30 bg-void/50 px-3 py-2 text-[12px] font-mono space-y-1">
                      <div className="flex items-center justify-between">
                        <span className={`${color}/90`}>{label} · 上限构成</span>
                        <button onClick={() => setVitalPop(null)} className="text-dim/40 hover:text-blood">✕</button>
                      </div>
                      <div className="flex justify-between"><span className="text-dim/60">六维换算{bd.realMult > 1 && <span className="text-amber-300/70"> ×{bd.realMult} 真实倍率</span>}</span><span className="text-slate-200">{bd.attrBase}</span></div>
                      {bd.flatItems.map((x, i) => <div key={`f${i}`} className="flex justify-between">{nm(x.source, x.name)}<span className="text-amber-300/80 shrink-0">上限 +{x.amount}</span></div>)}
                      {bd.pctItems.map((x, i) => <div key={`p${i}`} className="flex justify-between">{nm(x.source, x.name)}<span className="text-emerald-300/80 shrink-0">+{x.pct}%</span></div>)}
                      {bd.pctTotal !== 0 && <div className="flex justify-between"><span className="text-dim/45">└ 百分比合计 +{bd.pctTotal}%（作用于六维+平值）</span><span className="text-emerald-300/80">+{bd.pctAdd}</span></div>}
                      {bd.crossItems.map((x, i) => <div key={`c${i}`} className="flex justify-between">{nm(x.source, `${x.name} 跨资源`)}<span className="text-fuchsia-300/80 shrink-0">{x.amount > 0 ? '+' : ''}{x.amount}</span></div>)}
                      <div className="flex justify-between border-t border-edge/40 pt-1"><span className="text-slate-300">合计上限</span><span className={`${color} font-bold`}>{bd.total}</span></div>
                      {!has && <div className="text-dim/40 text-[11px]">暂无装备/技能/天赋的上限加成；上限全部来自六维换算</div>}
                      <div className="text-dim/35 text-[10px] leading-snug">六维换算＝Σ(六维×转化比){bd.realMult > 1 ? '×真实倍率' : ''}；平值/百分比来自装备词缀与技能天赋被动。</div>
                    </div>
                  );
                })()}
                <PowerStrip blocked={powerBlocked}/>
              </>
            );
          })()}
          <div className="dossier-vital-tools">
            <button
              onClick={(e) => { e.stopPropagation(); const r = refillAllVitals(); setRefillMsg(`已回满 · 主角${r.team ? ` + ${r.team} 名队友` : ''}`); setTimeout(() => setRefillMsg(''), 2500); }}
              title="把主角和在场/常驻队友的 HP/EP 一键回满到各自上限（手动，不影响正文驱动）"
            >全队回满</button>
            <button type="button" aria-haspopup="dialog" aria-expanded={powerOpen} onClick={()=>setPowerOpen(true)}>力量体系</button>
          </div>
          {refillMsg && <div role="status" className="text-xs text-god text-center">{refillMsg}</div>}
          {powerOpen && <PowerPanel blocked={powerBlocked} close={()=>setPowerOpen(false)} />}
        </div>

        <IdentityDossier profile={profile} setProfile={setProfile} effAttrs={effAttrs} />

        {/* 基础属性 / 真实属性（切换；四阶起六维即真实属性，真实属性=基础六维+真实属性点直加，不再÷80） */}
        <div className="dossier-attributes p-3 border-b border-edge">
          <div className="dossier-title flex-wrap mb-2">
            <span className="flex items-center gap-2 min-w-0"><DossierIcon name="stats" />{showTrueAttr ? '真实属性' : '基础属性'}
              <span className="text-xs text-gold font-normal truncate" title={showTrueAttr ? '真实属性点：四阶起由任务结算/升级发放；点「+」暂存、确认后消耗（每点真实属性+1）' : '属性点：任务结算/升级发放；点「+」暂存、确认后消耗（每点基础+1）'}>
                {showTrueAttr ? `真实属性点 ${rapLeft}` : `属性点 ${apLeft}`}
                {(showTrueAttr ? stagedRap : stagedAp) > 0 && <span className="text-emerald-400/80"> (待确认 −{showTrueAttr ? stagedRap : stagedAp})</span>}
              </span>
            </span>
            {isRealTier && (
            <button
              onClick={() => setShowTrueAttr((v) => !v)}
              title="四阶起六维即真实属性（不再÷80）；两个视图都可加点（普通属性用属性点，真实属性用真实属性点）"
              className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-edge text-dim/60 hover:border-god/40 hover:text-god transition-colors shrink-0"
            >{showTrueAttr ? '基础属性' : '真实属性'}</button>
            )}
          </div>
          {/* 批量加点：选步长（每次「+」暂存几点）+ 均分剩余——治"一点点点太慢"。全部=一键把剩余点全投入某属性 */}
          {(showTrueAttr ? realPts : attrPts) > 0 && (
            <div className="dossier-step flex items-center gap-1 mb-1.5 text-xs flex-wrap">
              <span className="text-dim">每次+</span>
              {([1, 10, 100, Infinity] as number[]).map((s) => (
                <button key={s} onClick={() => setStep(s)} aria-pressed={step === s}
                  className={`px-1.5 py-0.5 rounded border transition-colors ${step === s ? 'border-god/60 text-god bg-god/10' : 'border-edge text-dim hover:text-god hover:border-god/30'}`}>
                  {s === Infinity ? '全部' : s}
                </button>
              ))}
              <button onClick={stageEven} title="把当前剩余点尽量平均分到 5 个可加属性"
                className="px-1.5 py-0.5 rounded border border-edge text-dim hover:text-god hover:border-god/30 transition-colors">均分剩余</button>
            </div>
          )}
          <div className={`dossier-stats${(showTrueAttr ? realPts : attrPts) > 0 || showTrueAttr ? ' dossier-alloc' : ''}`}>
            {ATTR_DEFS.map(({ key, label }) => {
              const bk = breakdown[key];
              const bonus = bk.total - bk.base;
              const pd = pending[key] ?? { ap: 0, rap: 0 };
              const pendCount = showTrueAttr ? pd.rap : pd.ap;     // 当前视图单位下的待加点数
              const canStage = showTrueAttr ? rapLeft > 0 : apLeft > 0;
              const allocatable = key !== 'luck';                  // 幸运由前端机械生成，禁止手动加点
              return (
                <div key={key} className="dossier-stat">
                  <span><DossierIcon name={key} />{showTrueAttr ? `真实${label}` : label}</span>
                  <span className="flex items-center justify-end gap-1 flex-wrap min-w-0">
                    {showTrueAttr
                      ? <span className="font-mono font-bold text-gold" title="真实属性含直加、装备、技能与天赋，合计受阶位上限约束">{bk.total}{(realAttrs[key] ?? 0) > 0 && <span className="ml-0.5 text-[11px] text-emerald-400/70">(+{realAttrs[key]}直加)</span>}</span>
                      : <button onClick={() => setAttrPop(attrPop === key ? null : key)} title="点击查看属性构成" aria-expanded={attrPop === key} aria-label={`${label} ${bk.total}，查看构成`}
                          className="font-mono font-bold text-slate-100 hover:text-god transition-colors">
                          {bk.total}{bonus !== 0 && <span className={`ml-0.5 text-[11px] ${bonus > 0 ? 'text-emerald-400/70' : 'text-blood/70'}`}>({bonus > 0 ? '+' : ''}{bonus})</span>}
                        </button>}
                    {allocatable && pendCount > 0 && <span className="text-[11px] font-mono text-emerald-400/90" title="待确认的加点">+{pendCount}</span>}
                    {allocatable && pendCount > 0 && <button aria-label={`撤销${label}加点`} onClick={() => unstageN(key, step)} title={`撤销 ${step === Infinity ? '全部' : step} 待加点`}
                      className="w-8 h-8 flex items-center justify-center rounded border border-edge text-dim/60 hover:text-blood hover:border-blood/40 text-[12px] font-bold leading-none">−</button>}
                    {allocatable
                      ? <button aria-label={`增加${label}`} onClick={() => stageN(key, step)} disabled={!canStage}
                          title={!canStage ? (showTrueAttr ? '真实属性点不足' : '属性点不足')
                            : step === Infinity ? `把剩余${showTrueAttr ? '真实属性点' : '属性点'}全投入${showTrueAttr ? '真实' : ''}${label}`
                            : `暂存 ${step} ${showTrueAttr ? `真实属性点：真实${label}` : `属性点：${label}`} +${step}`}
                          className="w-8 h-8 flex items-center justify-center rounded border text-[14px] font-bold leading-none transition-colors border-god/40 text-god hover:bg-god/15 disabled:opacity-25 disabled:cursor-not-allowed">+</button>
                      : <span title="幸运由前端机械生成，不可手动加点" className="dossier-locked text-dim px-1"><DossierIcon name="locked" /></span>}
                  </span>
                </div>
              );
            })}
          </div>
          {/* 宝石套装：集齐已装备装备上的同套装宝石激活阶梯加成（六维已并入上方"装备"来源列，战斗被动进战斗结算） */}
          {gemSets.length > 0 && (
            <div className="mt-2 space-y-1">
              {gemSets.map((s) => (
                <div key={s.key} className="rounded-lg border border-god/25 bg-god/5 px-2 py-1">
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <span>{s.emoji}</span>
                    <span className="font-bold text-god/90">{s.name}</span>
                    <span className="font-mono text-[11px] text-amber-300/80">×{s.count}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                    {s.tiers.map((t) => (
                      <span key={t.need} className={`text-[10.5px] font-mono ${t.active ? 'text-emerald-300/90' : 'text-dim/35'}`}
                        title={t.active ? '已激活' : `再镶嵌 ${t.need - s.count} 件同套装宝石激活`}>
                        {t.active ? '✓' : '○'}{t.need}件·{t.bonus}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* 装备套装（合成工坊·套装锻造）：按已装备的同套件数递进激活（六维已并入"装备"来源列，战斗被动进战斗结算） */}
          {equipSetsActive.length > 0 && (
            <div className="mt-2 space-y-1">
              {equipSetsActive.map((s) => (
                <div key={s.key} className="rounded-lg border border-purple-400/25 bg-purple-500/5 px-2 py-1">
                  <div className="flex items-center gap-1.5 text-[12px]">
                    <span>{s.emoji}</span>
                    <span className="font-bold text-purple-200/90">{s.name}</span>
                    <span className="font-mono text-[11px] text-amber-300/80">{s.count}/{s.pieces}件</span>
                    <span className="text-[10px] text-dim/45">{s.gradeDesc}</span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap gap-x-2 gap-y-0.5">
                    {s.tiers.map((t) => (
                      <span key={t.need} className={`text-[10.5px] font-mono ${t.active ? 'text-emerald-300/90' : 'text-dim/35'}`}
                        title={t.active ? '已激活' : `再装备 ${t.need - s.count} 件同套装部件激活`}>
                        {t.active ? '✓' : '○'}{t.need}件·{t.bonus}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
          {/* 加点确认条：暂存待加点后出现，确认才结算（扣点+加属性+里程碑四选一） */}
          {(stagedAp > 0 || stagedRap > 0) && (
            <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-god/40 bg-god/5 px-2 py-1.5">
              <span className="text-[11px] font-mono text-dim/75 flex-1 min-w-0 truncate">
                待确认：{[stagedAp > 0 && `属性点 −${stagedAp}`, stagedRap > 0 && `真实属性点 −${stagedRap}`].filter(Boolean).join(' · ')}
              </span>
              <button onClick={cancelAlloc} className="text-[11px] font-mono px-1.5 py-0.5 rounded border border-edge text-dim/60 hover:text-blood hover:border-blood/40 transition-colors">取消</button>
              <button onClick={confirmAlloc} className="text-[11px] font-mono px-2 py-0.5 rounded border border-god/50 text-god bg-god/10 hover:bg-god/20 transition-colors font-bold">✓ 确认加点</button>
            </div>
          )}
          {/* 属性构成弹层：原始(可编辑) + 装备/技能/天赋加成 */}
          {attrPop && !showTrueAttr && (() => {
            const bk: AttrBreak = breakdown[attrPop];
            const original = profile.attrs?.[attrPop] ?? 5;
            const other = bk.base - original;
            return (
              <div className="mt-2 rounded-lg border border-god/30 bg-void/50 px-3 py-2 text-[12px] font-mono space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-god/80">{ATTR_LABEL[attrPop]} · 构成</span>
                  <button onClick={() => setAttrPop(null)} className="text-dim/40 hover:text-blood">✕</button>
                </div>
                <div className="flex items-center justify-between"><span className="text-dim/60">原始（点数字可改）</span><EditNum value={original} onSave={(v) => setAttr(attrPop, v)} /></div>
                {other !== 0 && <div className="flex justify-between"><span className="text-dim/60">技能树、团队及状态（封顶后）</span><span>{other > 0 ? '+' : ''}{other}</span></div>}
                {bk.equip !== 0 && <div className="flex justify-between"><span className="text-dim/60">装备加成</span><span className="text-amber-300/80">{bk.equip > 0 ? '+' : ''}{bk.equip}</span></div>}
                {bk.skill !== 0 && <div className="flex justify-between"><span className="text-dim/60">技能加成</span><span className="text-sky-300/80">{bk.skill > 0 ? '+' : ''}{bk.skill}</span></div>}
                {bk.talent !== 0 && <div className="flex justify-between"><span className="text-dim/60">天赋加成</span><span className="text-fuchsia-300/80">{bk.talent > 0 ? '+' : ''}{bk.talent}</span></div>}
                <div className="flex justify-between border-t border-edge/40 pt-1"><span className="text-slate-300">合计</span><span className="text-slate-100 font-bold">{bk.total}</span></div>
                {clampedBonus(bk) > 0 && <div className="text-amber-400/70 text-[11px] leading-snug">⚠ 加成有 +{clampedBonus(bk)} 顶到【本阶单属性极值】上限、超出不生效——四阶起六维即真实属性，真实属性顶格后装备/技能/天赋加不上去（忠于原著·唯升阶提高上限）。</div>}
                {bk.equip === 0 && bk.skill === 0 && bk.talent === 0 && <div className="text-dim/40 text-[11px]">暂无装备/技能/天赋加成</div>}
              </div>
            );
          })()}
        </div>

        {/* 衍生属性（六维+等级+装备换算，随属性/装备变化） */}
        <div className="p-3 border-b border-edge">
          <div className="dossier-title mb-2"><DossierIcon name="battle" />衍生属性</div>
          <div className="dossier-derived">
            {([['patk', '物理攻击'], ['pdef', '物理防御'], ['matk', '法术攻击'], ['mdef', '法术防御']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setDerivedPop(derivedPop === k ? null : k)} title="点击查看构成"
                aria-expanded={derivedPop === k}>
                <span>{label}</span>
                <span className="font-mono">{derived[k]}</span>
              </button>
            ))}
          </div>
          {derivedPop && (() => {
            const k = derivedPop; const total = derived[k]; const eq = total - derivedNoEq[k];
            const label = { patk: '物理攻击', pdef: '物理防御', matk: '法术攻击', mdef: '法术防御' }[k];
            const formula = { patk: 'max(力,敏)×3 + 力 + 等级×2 + 装备', pdef: '体×3 + 等级×2 + 装备', matk: '智×3 + 等级×2 + 装备', mdef: '智×1.6 + 魅×1.4 + 等级×2 + 装备' }[k];
            return (
              <div className="mt-2 rounded-lg border border-god/30 bg-void/50 px-3 py-2 text-[12px] font-mono space-y-1">
                <div className="flex items-center justify-between"><span className="text-god/80">{label} · 公式与构成</span><button onClick={() => setDerivedPop(null)} className="text-dim/40 hover:text-blood">✕</button></div>
                <div className="text-dim/55 text-[11px] leading-snug">公式：{formula}</div>
                <div className="flex justify-between"><span className="text-dim/60">有效属性{realMult > 1 ? ' ×5' : ''} + 等级项</span><span className="text-slate-200">{derivedNoEq[k]}</span></div>
                {eq !== 0 && <div className="flex justify-between"><span className="text-dim/60">装备加成</span><span className="text-amber-300/80">{eq > 0 ? '+' : ''}{eq}</span></div>}
                <div className="flex justify-between border-t border-edge/40 pt-1"><span className="text-slate-300">合计</span><span className="text-slate-100 font-bold">{total}</span></div>
                <div className="text-dim/40 text-[11px]">已按入场数值换算。四阶起，公式中的属性按 5 倍计算，等级和装备攻防按原值相加。</div>
              </div>
            );
          })()}
        </div>

        {/* 当前状态/Buff（受伤/疲惫/增益等，主角演化维护，可手动编辑；分段显示） */}
        <div className="p-3 border-b border-edge">
          <div className="dossier-title mb-2">
            <DossierIcon name="status" />当前状态
            <button onMouseDown={e => { if (editStatus) e.preventDefault(); }}
              onClick={() => { if (editStatus) statusInput.current?.blur(); else setEditStatus(true); }}
              className="ml-auto text-xs font-normal text-dim hover:text-god transition-colors">
              {editStatus ? '完成' : '编辑'}
            </button>
          </div>
          {editStatus ? (
            <textarea
              ref={statusInput} autoFocus defaultValue={profile.status} rows={3}
              onBlur={(e) => { setProfile({ status: e.target.value.trim() }); setEditStatus(false); }}
              placeholder="自由备注状态（可选）。结构化状态由 AI 走 addStatus 生成，点击胶囊看详情。"
              className="w-full bg-void border border-god/40 rounded px-1.5 py-1 text-[13px] text-slate-200 outline-none leading-relaxed resize-y"
            />
          ) : (
            <>
              {/* 结构化状态（固定格式，点击胶囊查看详情；引擎按时效自动过期）*/}
              {(profile.statusEffects?.length ?? 0) > 0
                ? <StatusEffectChips effects={profile.statusEffects} onRemove={(name) => removeStatusEffect(name)} />
                : (!profile.status || profile.status === '一切正常') && <div className="dossier-normal">一切正常</div>}
              {/* 自由文本状态（兼容旧写法）；排除与限时状态重名的，避免上下重复显示 */}
              {profile.status && profile.status !== '一切正常' && (
                <div className="mt-2"><StatusChips status={profile.status} exclude={(profile.statusEffects ?? []).map((e) => e.name)} /></div>
              )}
            </>
          )}
        </div>

        <details className="dossier-info">
          <summary className="dossier-title"><DossierIcon name="shirt" />形态与外观
            <span className="ml-auto text-xs font-normal text-dim">{profile.bodyType || '自动判断'}</span>
            <DossierIcon name="down" />
          </summary>
          <div className="p-3 pt-0 flex items-center gap-2">
            <div className="text-sm text-dim font-mono shrink-0">形态</div>
            <select value={profile.bodyType ?? ''} onChange={(e) => setProfile({ bodyType: e.target.value as any })}
              className="flex-1 min-w-0 bg-void/60 border border-edge/60 rounded px-2 py-1 text-[13px] text-slate-200 focus:border-god/40 outline-none">
              <option value="">自动（按外观判断）</option>
              <option value="人形">人形</option>
              <option value="兽形">兽形（野兽/动物）</option>
              <option value="非人形">非人形（召唤物/怪物/触手）</option>
            </select>
          </div>

          {/* 基底外观（生图基准·可点击编辑）*/}
          <div className="p-3 border-b border-edge">
            <div className="text-sm text-dim font-mono mb-1.5">基底外观 <span className="text-[11px] text-dim">用于立绘生成</span></div>
            <EditText
              value={profile.baseAppearance || ''}
              onSave={(v) => setProfile({ baseAppearance: v })}
              placeholder="点击填写常驻长相（身高 / 脸型 / 瞳色 / 发色发型 / 肤色 / 体型 / 标志特征等不变的长相基准）…"
              multiline
              segmented
              className="text-[13px] leading-relaxed block w-full"
            />
          </div>

          {/* 外观描写 */}
          <div className="p-3 border-b border-edge">
            <div className="text-sm text-dim font-mono mb-1.5">外观描写 <span className="text-[11px] text-dim/40">随剧情演化</span></div>
            <EditText
              value={profile.appearance}
              onSave={(v) => setProfile({ appearance: v })}
              placeholder="点击填写外观…"
              multiline
              segmented
              className="text-[13px] leading-relaxed block w-full"
            />
          </div>

        </details>
        {/* 所处位置 */}
        <div className="p-3">
          <div className="dossier-title mb-1.5"><DossierIcon name="location" />所处位置</div>
          <EditText
            value={profile.location}
            onSave={(v) => setProfile({ location: v })}
            placeholder="点击填写位置…"
            className="text-[13px] block w-full"
          />
        </div>

      </div>

      {/* 属性里程碑·四选一逆天天赋（主角）：一次确认可能跨多个里程碑 → 逐个出列 */}
      {pickerQueue[0] && (
        <AttrTalentPicker
          key={`${pickerQueue[0].key}-${pickerQueue[0].milestone}-${pickerQueue.length}`}
          charId="B1"
          charName={profile.name || '主角'}
          charTier={profile.tier}
          attrLabel={pickerQueue[0].label}
          milestone={pickerQueue[0].milestone}
          trueValue={pickerQueue[0].milestone}
          isPlayer
          moreCount={pickerQueue.length - 1}
          onClose={() => setPickerQueue((q) => q.slice(1))}
        />
      )}
    </>
  );
}

// React.memo：主角侧栏不接收会变的 props（App 里 <PlayerSidebar/> 不传参），包一层 memo 后
//   「打字触发的整 App 重渲染」不再连带重渲染侧栏 + 其中的全息卡（每键重挂指针监听/重绘箔纸层 = 卡顿源之一）；
//   侧栏自身的 store 订阅（usePlayer/useGame/useItems…）变化仍会照常触发它自己的重渲染，数据不会滞后。
export default memo(PlayerSidebar);
