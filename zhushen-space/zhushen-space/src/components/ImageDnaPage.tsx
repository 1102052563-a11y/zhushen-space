import { useMemo, useRef, useState } from 'react';
import { useNpc } from '../store/npcStore';
import { useOutfits } from '../store/outfitStore';
import { usePlayer } from '../store/playerStore';
import { captureBackground } from '../systems/backgroundTasks';
import { dnaId, dnaName, dnaRosterLine } from '../systems/imageDna';
import {
  dnaAliases, dnaForm, dnaForms, dnaLocks, dnaSource, editImageDna,
  type DnaLocks, type DnaRole,
} from '../systems/imageDnaProfile';
import GameGlyph from './GameGlyph';
import './ImageDnaPage.css';

function caption(role: DnaRole) {
  return 'id' in role ? role.onScene ? '在场' : '离场' : '主角';
}

function DnaPicker({ roles, selected, choose }: { roles: DnaRole[]; selected: DnaRole; choose(id: string): void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const matches = !open ? [] : roles.filter(role =>
    [dnaId(role), dnaName(role), ...dnaAliases(role)].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="dna-picker">
    <button type="button" className="dna-select" aria-expanded={open} onClick={() => setOpen(!open)}>
      {selected.avatar?.startsWith('data:image/')
        ? <img alt="" className="dna-avatar" src={selected.avatar} />
        : <span className="dna-avatar"><GameGlyph name="user" size={22} /></span>}
      <span className="dna-owner"><b>{dnaName(selected)}</b><small>{caption(selected)} · {dnaId(selected)}</small></span>
      <span>切换角色</span><GameGlyph name="down" size={15} />
    </button>
    {open && <div className="dna-options">
      <input type="search" autoFocus aria-label="查找角色" placeholder="输入角色名、编号或别称" value={query}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
        }} />
      <div>
        {matches.map(role => <button type="button" key={dnaId(role)} aria-pressed={role === selected}
          onClick={() => { choose(dnaId(role)); setOpen(false); setQuery(''); }}>
          <span>{dnaName(role)}</span><small>{caption(role)} · {dnaId(role)}</small>
        </button>)}
        {!matches.length && <p>未找到匹配的角色</p>}
      </div>
    </div>}
  </div>;
}

const fields = [
  { key: 'appearance', label: '固定外貌', hint: '脸型、发色、瞳色、体型等辨识特征' },
  { key: 'imageTags', label: '生图标签', hint: '英文标签用逗号分隔，如 silver hair, blue eyes' },
] as const;

function DnaEditor({ role, roles }: { role: DnaRole; roles: DnaRole[] }) {
  const id = dnaId(role);
  const form = dnaForm(role);
  const locks = dnaLocks(role);
  const src = dnaSource(role);
  const aliases = dnaAliases(role);
  const names = [dnaName(role), ...aliases].map(x => x.toLowerCase());
  const conflict = roles.some(r => r !== role &&
    [dnaId(r), dnaName(r), ...dnaAliases(r)].some(s => names.includes(s.toLowerCase())));
  const wardrobe = useOutfits(s => s.byChar[id]);
  const outfit = wardrobe?.outfits.find(o => o.id === wardrobe.activeId);
  // 焦点离开时只写一次，避免输入每个字都持久化整份角色库。
  const editing = useRef<ReturnType<typeof captureBackground>>();
  const props = (key: keyof DnaLocks | 'aliases', value: string) => ({
    defaultValue: value,
    onFocus: () => { editing.current = captureBackground(); },
    onBlur: (e: React.FocusEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = e.currentTarget.value.trim();
      if (editing.current?.() && text !== value) editImageDna(id, { [key]: text });
      editing.current = undefined;
    },
  });
  return <>
    <div className="dna-line">
      <label htmlFor="dna-alias">别称</label>
      <input key={aliases.join('、')} id="dna-alias" placeholder="多个别称用顿号隔开" {...props('aliases', aliases.join('、'))} />
    </div>
    {conflict && <p className="dna-warn">存在重名，配图时会跳过有歧义的名字。请使用独有别称或角色编号。</p>}
    <div className="dna-line">
      <span>形态</span>
      <div className="dna-forms" role="group" aria-label="生图形态">
        {dnaForms.map(item => <button key={item} type="button" aria-pressed={item === form}
          onClick={() => { if (form !== item) editImageDna(id, { active: item }); }}>{item}</button>)}
      </div>
    </div>
    <p>每个形态单独保存外貌和标签。锁定后可编辑，离开输入框时自动保存。解除锁定会恢复档案内容。</p>
    <div className="dna-fields">
      {fields.map(({ key, label, hint }) => {
        const locked = locks[key] !== undefined;
        const text = locks[key] ?? src[key];
        return <div key={key} className="dna-field">
          <div>
            <label htmlFor={`dna-${key}`}>{label}</label>
            <button type="button" aria-pressed={locked} aria-label={`${locked ? '解除锁定' : '锁定'}${label}`}
              onClick={() => editImageDna(id, { [key]: locked ? undefined : text })}>
              <GameGlyph name={locked ? 'shield' : 'pin'} size={14} />{locked ? '已锁定' : '锁定'}
            </button>
          </div>
          <textarea rows={3} id={`dna-${key}`} key={String(locked) + text} readOnly={!locked}
            placeholder={locked ? hint : '暂无资料，锁定后可填写'} {...props(key, text)} />
        </div>;
      })}
    </div>
    <div className="dna-outfit">
      <GameGlyph name="bag" /><span>当前穿搭</span><b>{outfit?.name || '跟随角色设定'}</b>
    </div>
    <details className="dna-preview">
      <summary>查看配图时使用的角色资料</summary>
      <p>{dnaRosterLine(role)}</p>
    </details>
  </>;
}

export default function ImageDnaPage() {
  const player = usePlayer(s => s.profile);
  const npcs = useNpc(s => s.npcs);
  const roles = useMemo(() => [player, ...Object.values(npcs).filter(r => !r.isDead && !r.archived && !r.frozenAt)
    .sort((a, b) => Number(b.onScene) - Number(a.onScene))], [player, npcs]);
  const [id, setId] = useState('B1');
  const role = roles.find(r => dnaId(r) === id) ?? player;
  return <section className="dna-page" aria-label="角色 DNA">
    <div className="dna-title"><h3>角色 DNA</h3><span>随存档保存</span></div>
    <p>肖像、正文配图和漫画共用角色资料。只在本机整理，设置时不调用模型。</p>
    <DnaPicker roles={roles} selected={role} choose={setId} />
    <DnaEditor key={dnaId(role) + dnaForm(role)} role={role} roles={roles} />
  </section>;
}
