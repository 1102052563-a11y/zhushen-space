import { useRef, useState } from 'react';
import { useCraft } from '../store/craftStore';
import { CRAFT_MODES, craftCost, gradeName } from '../systems/craftEngine';
import SharedFeatureApi from './SharedFeatureApi';
import { coinText, ForgeHead, ForgeNumber } from './ForgeSettings';

function CraftBooks() {
  const books = useCraft(s => s.worldBooks);
  const file = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [edit, setEdit] = useState<{ book: string; uid: number }>();
  const store = useCraft.getState();
  const add = (book: string) => {
    store.addCraftWbEntry(book);
    const uid = useCraft.getState().worldBooks.find(b => b.id === book)?.entries.at(-1)?.uid;
    if (uid !== undefined) { setQuery(''); setEdit({ book, uid }); }
  };
  const match = query.trim().toLowerCase();
  return <section className="fs-body">
    <div className="fs-line">
      <h3>合成图鉴</h3>
      <div className="fs-actions">
        <button type="button" className="fs-btn fs-accent" onClick={() => file.current?.click()}>导入世界书</button>
        <input ref={file} type="file" accept=".json" hidden onChange={async e => {
          const input = e.currentTarget;
          const f = input.files?.[0];
          input.value = '';
          if (!f) return;
          try {
            const result = store.importCraftWorldBook(await f.text(), f.name);
            setNotice(result.message);
            if (result.ok) setQuery('');
          } catch { setNotice('文件读取失败，请选择 JSON 格式的世界书。'); }
        }} />
        <button type="button" className="fs-btn" onClick={() => {
          if (!window.confirm('恢复内置图鉴会覆盖对它的修改，其他导入的图鉴将保留。继续吗？')) return;
          store.resetCraftWorldBooks(); setEdit(undefined); setQuery(''); setNotice('已恢复内置合成图鉴。');
        }}>恢复内置</button>
      </div>
    </div>
    <p>常驻条目每次合成都会发送。关键词条目仅在命中时发送。点击条目前的标记可停用或启用。</p>
    {notice && <div className="fs-line fs-result" role="status">{notice}
      <button className="fs-btn" type="button" onClick={() => setNotice('')}>关闭</button>
    </div>}
    <label className="fs-field"><input type="search" aria-label="搜索图鉴条目" placeholder="搜索标题或关键词"
      value={query} onChange={e => setQuery(e.target.value)} /></label>
    {books.map(b => {
      const entries = b.entries.filter(e => !match || [e.comment, ...e.key].join(' ').toLowerCase().includes(match));
      return <div key={b.id} className="fs-rule">
        <div className="fs-line">
          <h4>{b.name} <small>{b.entries.filter(e => e.enabled).length} / {b.entries.length}{b.builtin && ' · 内置'}</small></h4>
          <div className="fs-actions">
            <button className="fs-btn" type="button" aria-pressed={b.enabled} onClick={() => store.toggleCraftWorldBook(b.id)}>
              {b.enabled ? '已启用' : '已停用'}
            </button>
            <button className="fs-btn" type="button" onClick={() => add(b.id)}>新增条目</button>
            {!b.builtin && <button className="fs-btn fs-danger" type="button" onClick={() => {
              if (window.confirm(`删除「${b.name}」及全部条目？`)) store.removeCraftWorldBook(b.id);
            }}>删除图鉴</button>}
          </div>
        </div>
        {!entries.length && <p>{match ? '此图鉴没有匹配条目。' : '图鉴中还没有条目。'}</p>}
        {entries.map(e => {
          const active = edit?.book === b.id && edit.uid === e.uid;
          const update = (changes: Partial<typeof e>) => store.updateCraftWbEntry(b.id, e.uid, changes);
          return <div key={e.uid} className="fs-entry">
            <div className="fs-entry-row">
              <button type="button" className="fs-btn" data-kind={e.constant ? 'constant' : 'keyword'}
                aria-label={`启用条目 ${e.comment || e.uid}`} aria-pressed={e.enabled}
                onClick={() => store.toggleCraftWbEntry(b.id, e.uid)}>{e.enabled ? e.constant ? '常驻' : '关键词' : '停用'}</button>
              <button type="button" className="fs-entry-title" aria-expanded={active}
                onClick={() => setEdit(active ? undefined : { book: b.id, uid: e.uid })}>
                <span>{e.comment || '无标题'}</span><small>{active ? '收起' : '编辑'}</small>
              </button>
            </div>
            {active && <div className="fs-edit">
              <label className="fs-field">标题<input value={e.comment} onChange={ev => update({ comment: ev.target.value })}/></label>
              <label className="fs-field">关键词（逗号分隔，留空则常驻）
                <input defaultValue={e.key.join(', ')} onChange={ev => {
                  const key = ev.target.value.split(/[,，]/).map(x => x.trim()).filter(Boolean);
                  update({ key, constant: !key.length, selective: !!key.length });
                }}/>
              </label>
              <label className="fs-field">内容<textarea value={e.content} rows={5} onChange={ev => update({ content: ev.target.value })}/></label>
              <div className="fs-line">
                <button type="button" className="fs-btn fs-danger" onClick={() => {
                  if (window.confirm(`删除条目「${e.comment || e.uid}」？`)) {
                    store.removeCraftWbEntry(b.id, e.uid); setEdit(undefined);
                  }
                }}>删除条目</button>
                <button type="button" className="fs-btn fs-accent" onClick={() => setEdit(undefined)}>完成</button>
              </div>
            </div>}
          </div>;
        })}
      </div>;
    })}
  </section>;
}

export default function CraftManager() {
  const config = useCraft(s => s.config);
  const { setConfig, toggleMode } = useCraft.getState();
  const count = CRAFT_MODES.filter(m => config.enabledModes[m.id] !== false).length;
  return <div className="forge-settings">
    <ForgeHead id="craft" title="合成工坊">在任意世界合成。开炉时收取手工费，确认产物后才扣除材料。</ForgeHead>
    <SharedFeatureApi group="forge" />
    <section className="fs-body">
      <div className="fs-line">
        <h3>开放门类 <small>{count} / {CRAFT_MODES.length}</small></h3>
        <button type="button" className="fs-btn" disabled={count === CRAFT_MODES.length}
          onClick={() => setConfig({ enabledModes: Object.fromEntries(CRAFT_MODES.map(m => [m.id, true])) })}>全部开启</button>
      </div>
      <p>{count ? '关闭的门类将从工坊隐藏。' : '所有门类均已关闭，请至少开启一项才能合成。'}</p>
      <div className="fs-modes">
        {CRAFT_MODES.map(m => <button type="button" key={m.id} aria-pressed={config.enabledModes[m.id] !== false}
          title={m.blurb} onClick={() => toggleMode(m.id)}><i />{m.name}</button>)}
      </div>
    </section>
    <section className="fs-body">
      <h3>开炉费用</h3>
      <div className="fs-fields">
        <ForgeNumber label="手工费倍率" value={config.costMul} min={0} max={10} step={0.1} unit="×"
          onChange={costMul => setConfig({ costMul })} />
        <label className="fs-field">匠灵名<input value={config.craftsmanName} onChange={e => setConfig({ craftsmanName: e.target.value })} /></label>
      </div>
      <p>手工费按投入材料的最高品级计算。倍率设为 0 可免费开炉，撤销合成不退费。</p>
      <div className="fs-stats">
        {[1, 4, 8].map(i => {
          const gradeDesc = gradeName(i);
          const fee = craftCost([{ itemId: 'preview', name: '', qty: 1, gradeDesc }], config.costMul);
          return <div key={i}><span>{gradeDesc} · 乐园币</span><strong>{coinText(fee)}</strong></div>;
        })}
      </div>
    </section>
    <CraftBooks />
  </div>;
}
