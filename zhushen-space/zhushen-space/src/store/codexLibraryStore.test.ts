import { beforeEach, expect, it } from 'vitest';
import { editionKey, exportBook, importBook, LIBRARY_KEY, safeCitations, useCodexLibrary, versioned } from './codexLibraryStore';
import { blankJournal, resolveCodexEntry, useWorldCodex } from './worldCodexStore';
import { gameStorageKeys } from '../platform/storageKeys';
import { flushPersistWrites, lzLocalStorage } from '../systems/compressedStorage';

const page = { content:'原著资料', updatedAt:1 };
const book = { ipName:'最终幻想1',edition:'游戏版',sections:{ world_summary:page } };
const id = editionKey(book.ipName,book.edition);
beforeEach(()=>{
  useWorldCodex.getState().clearAll();
  useCodexLibrary.setState({ books:{}, web:false });
});

it('数字续作和多版本分开，失焦、模糊名和空名不会指向已有书',()=>{
  const {save}=useCodexLibrary.getState();
  save(book);
  save({...book,ipName:'最终幻想10'});
  save({...book,edition:'漫画版'});
  expect(Object.keys(useCodexLibrary.getState().books)).toHaveLength(3);
  const old = { 最终幻想1:book };
  expect(resolveCodexEntry(old,'最终幻想1')).toBe(book);
  for(const name of ['','最终幻想10','最终幻想','最终幻想1·城镇'])expect(resolveCodexEntry(old,name)).toBeUndefined();
  const mixed = {海贼王:{...book,ipName:'火影忍者'}};
  expect(resolveCodexEntry(mixed,'海贼王')).toBeUndefined();
});
it('书架单独压缩持久化，清档后不会把标记与问答带入另一档',async()=>{
  expect(gameStorageKeys).toContain(LIBRARY_KEY);
  useCodexLibrary.getState().save(book);
  const state=useWorldCodex.getState();
  state.bind('A',book.ipName,book.edition);
  state.edit('A',()=>({notes:{q:{...page,content:'仅此档可见'}},stars:['abc'],recent:['x']}));
  expect(useWorldCodex.getState().journals.B).toBeUndefined();
  flushPersistWrites();
  await useCodexLibrary.persist.rehydrate();
  await useWorldCodex.persist.rehydrate();
  expect(useWorldCodex.getState().journals.A.notes.q.content).toBe('仅此档可见');
  useWorldCodex.getState().clearAll();
  expect(useWorldCodex.getState().journals).toEqual({});
  expect(useWorldCodex.getState().bindings).toEqual({});
  expect(useCodexLibrary.getState().books[id].sections.world_summary.content).toBe('原著资料');
});
it.each(['full','current','light','manual'])('读取旧版 %s 偏好，保留书架、联网设置和随档阅读位置',async mode=>{
  const journal={...blankJournal(), page:'key_plot_points', last:'chapter-2', scroll:256, query:'归途', filter:'终章',
    searches:['归途'], recent:['chapter-2'], stars:['chapter-2'], notes:{q:page}, marks:{x:{state:'尚未发生', evidence:'尚未入港'}}};
  const key=useWorldCodex.persist.getOptions().name!;
  await lzLocalStorage.setItem(LIBRARY_KEY,JSON.stringify({state:{mode,books:{[id]:book},web:true},version:0}));
  await lzLocalStorage.setItem(key,JSON.stringify({state:{journals:{A:{...journal,through:'chapter-1'}}},version:0}));
  flushPersistWrites();
  await useCodexLibrary.persist.rehydrate();
  await useWorldCodex.persist.rehydrate();
  const library=useCodexLibrary.getState();
  expect(library).not.toHaveProperty('mode');
  expect(library.web).toBe(true);
  expect(library.books[id]).toEqual(book);
  expect(useWorldCodex.getState().journals).toEqual({A:journal});
  library.prefs({web:false});
  useWorldCodex.getState().edit('A',()=>({scroll:260}));
  flushPersistWrites();
  expect(JSON.parse((await lzLocalStorage.getItem(LIBRARY_KEY))!).state).not.toHaveProperty('mode');
  expect(JSON.parse((await lzLocalStorage.getItem(key))!).state.journals.A).not.toHaveProperty('through');
});
it('切换到旧存档清空上一个存档的进度和作品绑定，并保留旧版资料',()=>{
  const s=useWorldCodex.getState();
  s.edit('a',()=>({last:'secret'}));s.bind('a','A','漫画');
  const next=useWorldCodex.persist.getOptions().merge!({byWorld:{a:book},activeKey:'a',enabled:false},useWorldCodex.getState());
  expect(next.journals).toEqual({});expect(next.bindings).toEqual({});
  expect(next.byWorld.a.ipName).toBe(book.ipName);
  expect(next.enabled).toBe(false);
});
it('只覆盖成功栏目，上一版可恢复，不递归备份',()=>{
  const {save}=useCodexLibrary.getState();
  save(book);
  save({...book,sections:{unique_assets:{...page,content:'物品'}}});
  save({...book,sections:{world_summary:{...page,content:'修订'}}});
  const b=useCodexLibrary.getState().books[id];
  expect(b.sections.world_summary.previous).toEqual(page);
  expect(b.sections.unique_assets.content).toBe('物品');
  const restored=versioned(page,b.sections.world_summary);
  expect(restored.previous?.content).toBe('修订');
  expect(restored.previous).not.toHaveProperty('previous');
});
it('导出只带当前作品，忽略历史和无关字段，导入保留其他栏目并拒绝未知键',()=>{
  const text=exportBook({...book,sections:{world_summary:{...page,previous:{...page,content:'旧内容不导出'}}}});
  expect(text).not.toContain('旧内容不导出');
  const parsed=importBook(text);
  expect(parsed.sections.world_summary.author).toBe('import');
  expect(parsed.sections.world_summary.content).toBe(page.content);
  for(const invalid of ['__proto__','constructor','run','notes','question'])expect(()=>importBook(text.replace('world_summary',invalid))).toThrow();
  expect(()=>importBook('{}')).toThrow();
  expect(()=>importBook(text.replace('原著资料',' '))).toThrow();
});
it('仅显示安全的链接，剔除凭据和重复来源',()=>{
  expect(safeCitations(['javascript:alert(1)','http://example.org','https://name:pass@example.org/',
    'https://example.org/?api_key=a','https://example.org/a','https://example.org/a',null])).toEqual(['https://example.org/a']);
});
