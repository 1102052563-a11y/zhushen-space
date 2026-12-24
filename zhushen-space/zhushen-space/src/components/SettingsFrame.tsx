import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { describePage, groups, homeLink, searchSettings, sections, type SettingLink, type SettingsRoute } from './settingsCatalog';
import { isManagerPage } from './SettingsManagerPage';
import Icon from './SettingsIcon';
import SettingsOverview from './SettingsOverview';
import './settingsFrame.css';

type Choose = (link: Pick<SettingLink, 'page' | 'tab'>) => void;

function SettingsSearch({ choose, close }: { choose: Choose; close(): void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const results = searchSettings(query);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    input.current?.focus();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    modal.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [index, query]);
  return <dialog aria-label="搜索系统设置" className="pref-finder" ref={modal}
    onCancel={close} onClick={event => { if (event.target === modal.current) close(); }}>
    <div className="pref-query">
      <Icon name="search" size={20}/>
      <input ref={input} role="combobox" aria-label="搜索设置" aria-expanded aria-controls="pref-matches"
        aria-activedescendant={results.length ? 'pref-match-' + index : undefined}
        value={query} placeholder="搜索设置、功能或关键词" autoComplete="off" spellCheck={false}
        onChange={e => { setQuery(e.target.value); setIndex(0); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || !results.length) return;
          if (e.key === 'Enter') { e.preventDefault(); choose(results[index]); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
          }
        }}/>
      <button type="button" aria-label="关闭搜索" onClick={close}><Icon name="close"/></button>
    </div>
    <div role="listbox" aria-label="设置搜索结果" id="pref-matches">
      {results.map((item, i) => {
        const owner = item.tab && item.page !== 'save' ? describePage(item.page).name :
          isManagerPage(item.page) && item.page !== 'image-gen' ? '变量管理' : '';
        return <button key={item.page + '-' + item.tab} id={'pref-match-' + i} role="option" type="button"
          aria-selected={i === index} tabIndex={-1} onClick={() => choose(item)}>
          <Icon name={item.icon}/><span>{item.name}</span><small>{owner}</small><Icon name="right" size={14}/>
        </button>;
      })}
      {!results.length && <p role="status">没有找到相关设置，试试“字体”或“API”。</p>}
    </div>
  </dialog>;
}

export default function SettingsFrame({ route, navigate, onClose, onSave, children }: {
  route: SettingsRoute; navigate(route: SettingsRoute): void;
  onClose(): void; onSave(): void; children: ReactNode;
}) {
  const { page, tab } = route;
  const home = page === 'home';
  const { name, back, parent } = describePage(page);
  const active = parent === 'variables' ? parent : page;
  const [search, setSearch] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const nav = useRef<HTMLElement>(null);
  const scroll = useRef(new Map<string, number>());
  const tabs = sections[page];
  const selected = tab ?? tabs?.[0].id;
  const choose: Choose = target => {
    // 已在长页面底部时，搜索同一标签也应回到首屏。
    if (target.page === page && target.tab === selected && selected && viewport.current) viewport.current.scrollTop = 0;
    setSearch(false);
    if (target.page === 'save') onSave();
    else navigate({ page: target.page, tab: target.tab });
  };
  useEffect(() => {
    const show = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key !== '/' || event.metaKey || event.altKey || event.ctrlKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], dialog')) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      setSearch(true);
    };
    window.addEventListener('keydown', show);
    return () => window.removeEventListener('keydown', show);
  }, []);
  // 离开长列表时子树已被替换，读取 scrollTop 会被短页面的高度截断。
  const remember = page === 'variables' || home;
  useLayoutEffect(() => {
    const el = viewport.current!;
    el.scrollTop = remember ? scroll.current.get(page) ?? 0 : 0;
    const rail = nav.current!;
    if (rail.clientHeight && rail.scrollHeight > rail.clientHeight) {
      rail.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' });
    }
  }, [page, selected, remember]);

  const entry = (item: SettingLink) => <button key={item.page} type="button"
    aria-current={active === item.page ? 'page' : undefined} onClick={() => choose(item)}>
    <Icon name={item.icon} /><span>{item.name}</span><Icon name="right" size={13}/>
  </button>;
  return <div className={'pref-frame bg-void text-slate-300' + (home ? ' pref-home' : '')}>
    <header className="pref-mast">
      <button className="pref-brand" type="button" onClick={() => choose(homeLink)} aria-label="回到设置总览">
        <svg width="32" height="32" viewBox="0 0 40 40" fill="none" aria-hidden="true">
          <path d="M20 1 36 10v20l-16 9L4 30V10Z" stroke="currentColor"/>
          <circle cx="20" cy="20" r="12" stroke="currentColor" strokeDasharray="1.2 2"/>
          <path d="m20 4 4 12 11 4-11 4-4 12-4-12-11-4 11-4Z" fill="currentColor"/>
          <path d="m20 14 5 6-5 6-5-6Z" fill="rgb(var(--c-panel))"/>
        </svg>
        <span>系统设置</span>
      </button>
      <button className="pref-search" type="button" aria-label="搜索设置" onClick={() => setSearch(true)}>
        <Icon name="search" size={17}/><span>搜索设置</span><kbd>/</kbd>
      </button>
      <button className="pref-exit" type="button" aria-label={page === 'model-tasks' ? '返回游戏' : '← 返回主界面'} onClick={onClose}>
        <Icon name="left" size={16}/><span>{page === 'model-tasks' ? '返回游戏' : '返回主界面'}</span>
      </button>
    </header>
    <div className="pref-layout" ref={viewport}
      onScroll={remember ? e => scroll.current.set(page, e.currentTarget.scrollTop) : undefined}>
      <nav aria-label="设置栏目" className="pref-nav" ref={nav}>
        {entry(homeLink)}
        {groups.map(group => <section key={group.name}><h2>{group.name}</h2>
          <div>{group.links.map(entry)}</div>
        </section>)}
      </nav>
      {home ? <SettingsOverview open={navigate}/> :
        <div className="pref-page" data-page={page} key={page}>
          <header className="pref-crumb">
            <button type="button" aria-label={'← ' + back} onClick={() => navigate({ page: parent })}>
              <Icon name="left" size={17}/>{back}
            </button>
            <span aria-hidden="true">/</span><h1>{name}</h1>
          </header>
          {tabs && <nav aria-label={name + '分类'} className="pref-tabs">
            {tabs.map(t => <button key={t.id} type="button" aria-pressed={selected === t.id}
              onClick={() => navigate({ page, tab: t.id })}><Icon name={t.icon} size={16}/><span>{t.name}</span></button>)}
          </nav>}
          <div className="pref-body" data-manager-page={isManagerPage(page) || undefined}>{children}</div>
        </div>}
    </div>
    {search && <SettingsSearch choose={choose} close={() => setSearch(false)}/>}
  </div>;
}
