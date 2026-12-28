import { useState } from 'react';
import { AUTOSAVE_ID, type SlotMeta } from '../systems/saveManager';
import Icon from './SettingsIcon';
import { saveExcerpt } from '../systems/storyExcerpt';

interface EntryProps {
  slots: SlotMeta[];
  disabled: boolean;
  cloudBusy: boolean;
  onRead(id: string): void;
  onDelete(id: string): void;
  onRename(id: string, name: string): void;
  onExport(id: string): void;
  onExtract(id: string): void;
  onUpload(slot: SlotMeta): void;
  onOverwrite(slot: SlotMeta): void;
}

type Pending = { id: string; kind: 'read' | 'delete' | 'extract' | 'rename' | 'overwrite' };

function timestamp(slot: SlotMeta) {
  return new Date(slot.updatedAt).toLocaleString('zh-CN', { hour12: false });
}

// 所有操作只引用槽 ID，列表与搜索均使用轻量元数据，不提前加载正文、插图或历史。
export function SaveEntries(props: EntryProps) {
  const { slots, disabled, onRead, onDelete, onRename, onExport, onExtract, onUpload, onOverwrite } = props;
  const [pending, setPending] = useState<Pending | null>(null);
  const [name, setName] = useState('');
  const cancel = () => setPending(null);
  return <ul className="sv-cards">
    {slots.map(slot => {
      const { id, preview } = slot;
      const auto = id === AUTOSAVE_ID;
      const action = pending?.id === id ? pending.kind : null;
      const prompt = action === 'read' ? '读取将覆盖当前进度？'
        : action === 'delete' ? '确认删除？'
        : action === 'overwrite' ? '用当前进度覆盖「' + slot.name + '」？原存档内容将被替换。'
        : action === 'extract' ? '将技能、天赋、副职业和称号补入当前角色。技能树点位会替换成此档的分配。' : '';
      return <li key={id} className="sv-entry" data-auto={auto}>
        <div className="sv-entry-head">
          <span className="sv-kind">{auto ? '自动' : '本地'}</span>
          {action === 'rename'
            ? <input autoFocus aria-label="存档名称" value={name} disabled={disabled}
                onChange={e => setName(e.target.value)}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Enter') e.currentTarget.blur();
                  if (e.key === 'Escape') { e.preventDefault(); cancel(); }
                }}
                onBlur={() => { cancel(); if (name.trim() && name !== slot.name) onRename(id, name); }} />
            : <h4 title={slot.name}>{slot.name}</h4>}
          <time>{timestamp(slot)}</time>
        </div>
        <div className="sv-meta">
          <span>回合 {preview?.turn ?? 0}</span>
          {preview?.playerName && <span>主角 {preview.playerName}</span>}
          {preview?.location && <span>{preview.location}</span>}
        </div>
        {preview?.lastText && <p className="sv-excerpt">{saveExcerpt(preview.lastText) || '旧档未保存剧情摘要'}</p>}
        <fieldset disabled={disabled} className={prompt ? 'sv-confirm' : 'sv-actions'}>
          {prompt ? <>
            <span>{prompt}</span>
            <button className="sv-btn" onClick={cancel}>取消</button>
            <button className={action === 'delete' ? 'sv-btn sv-danger' : 'sv-btn sv-warn'} onClick={() => {
              cancel();
              if (action === 'read') onRead(id);
              if (action === 'delete') onDelete(id);
              if (action === 'extract') onExtract(id);
              if (action === 'overwrite') onOverwrite(slot);
            }}>{action === 'read' ? '确认读取' : action === 'delete' ? '删除' : action === 'overwrite' ? '确认覆盖' : '确认提取'}</button>
          </> : <>
            <button className="sv-btn sv-accent" onClick={() => setPending({ id, kind: 'read' })}>读取</button>
            <button className="sv-btn" onClick={() => { setName(slot.name); setPending({ id, kind: 'rename' }); }}>改名</button>
            <button className="sv-btn" onClick={() => onExport(id)}>导出</button>
            <button className="sv-btn" disabled={props.cloudBusy} onClick={() => onUpload(slot)} aria-label="☁️上传"
              title="上传含图存档，云端同名存档会被覆盖">上传</button>
            <button className="sv-btn sv-extract" onClick={() => setPending({ id, kind: 'extract' })}
              aria-label="提主角" title="将主角的技能、天赋、副职业和称号合并到当前进度，同步技能树点位，保留当前剧情">提取主角</button>
            <button className="sv-btn sv-replace" onClick={() => setPending({ id, kind: 'overwrite' })} title="用当前进度覆盖此存档">覆盖</button>
            <button className="sv-btn sv-delete" onClick={() => setPending({ id, kind: 'delete' })}>删除</button>
          </>}
        </fieldset>
      </li>;
    })}
  </ul>;
}

export function SnapshotEntries({ slots, disabled, onRead, onDelete }: Pick<EntryProps, 'slots' | 'disabled' | 'onRead' | 'onDelete'>) {
  const [pending, setPending] = useState<Pending | null>(null);
  return <ul className="sv-cards">
    {slots.map(slot => {
      const { id, preview } = slot;
      const action = pending?.id === id ? pending.kind : null;
      return <li key={id} className="sv-snap">
        <div>
          <h4>{slot.name}</h4>
          <div>回合 {preview?.turn ?? 0} · {preview?.location && preview.location + ' · '}{timestamp(slot)}</div>
        </div>
        <fieldset className={action ? 'sv-confirm' : 'sv-snap-buttons'} disabled={disabled}>
          {action ? <>
            <span>{action === 'read' ? '回滚到此备份并覆盖当前进度？' : '确认删除此备份？'}</span>
            <button className="sv-btn" onClick={() => setPending(null)}>取消</button>
            <button className={action === 'read' ? 'sv-btn sv-warn' : 'sv-btn sv-danger'}
              onClick={() => { setPending(null); if (action === 'read') onRead(id); else onDelete(id); }}>
              {action === 'read' ? '确认' : '删'}
            </button>
          </> : <>
            <button className="sv-btn sv-accent" onClick={() => setPending({ id, kind: 'read' })}>回滚</button>
            <button className="sv-btn sv-delete" onClick={() => setPending({ id, kind: 'delete' })}>删</button>
          </>}
        </fieldset>
      </li>;
    })}
  </ul>;
}

// 开卷与悬浮晶石。空档时使用主题色绘制，不读取游戏图片。
export function EmptySaves({ loading, filtered, clear }: { loading: boolean; filtered: boolean; clear(): void }) {
  return <div className="sv-empty">
    {filtered || loading ? <Icon name={loading ? 'time' : 'search'} size={30}/> :
      <svg viewBox="0 0 260 120" width="244" fill="none" aria-hidden="true">
        <g stroke="currentColor">
          <ellipse cx="130" cy="70" rx="107" ry="29" strokeDasharray="2 5" opacity=".45"/>
          <circle cx="130" cy="52" r="47" opacity=".2"/>
          <circle cx="130" cy="52" r="38" opacity=".35" strokeDasharray="1 4"/>
          <path d="M54 74Q90 67 130 85Q165 67 206 74L212 103Q172 95 130 112Q86 95 48 103Z" fill="var(--sv-panel)"/>
          <path d="M64 62Q104 62 130 82Q156 62 196 62L200 95Q165 89 130 108Q95 89 60 95Z" fill="var(--sv-tint)" strokeWidth="1.5"/>
          <path d="M130 82V108M75 73Q101 74 118 84M74 79Q101 80 118 90M73 85Q101 86 118 96M185 73Q159 74 142 84M186 79Q159 80 142 90M187 85Q159 86 142 96" opacity=".6"/>
        </g>
        <g fill="var(--sv-gold)">
          <path d="M130 13L147 40L130 67L113 40Z" opacity=".19"/>
          <path stroke="var(--sv-gold)" fill="none" d="M130 13L147 40L130 67L113 40ZM130 13L124 40L130 67L136 40ZM113 40H147"/>
          <path d="M63 29l2 7 6 2-6 2-2 7-2-7-6-2 6-2ZM187 20l2 8 7 2-7 2-2 8-2-8-7-2 7-2Z"/>
          <circle cx="36" cy="53" r="1.5"/><circle cx="212" cy="44" r="1.5"/><circle cx="95" cy="18" r="1.5"/>
        </g>
      </svg>}
    <h4>{loading ? '正在读取存档…' : filtered ? '没有找到匹配的存档' : '暂无存档'}</h4>
    {!loading && (filtered ? <button onClick={clear} className="sv-btn">清空搜索</button>
      : <p>新建存档保存当前进度，或导入已有存档。</p>)}
  </div>;
}
