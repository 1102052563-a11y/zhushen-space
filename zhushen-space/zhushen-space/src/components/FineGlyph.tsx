import {navigationGlyphs} from './navigationGlyphs'
import {navTarget} from '../systems/panelNavigation'
const drawing:Record<string,string>={
 '🕒':'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18ZM12 6v6l4 2',
 '📍':'M5 10a7 7 0 1 1 14 0c0 4-7 11-7 11S5 14 5 10ZM12 7a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z',
 '✍':'M3 21l1-5L17 3l4 4L8 20Zm12-16 4 4m-7 12h9',
 '✨':'M10 4c1 7 2 8 8 9-6 1-7 2-8 8-1-6-2-7-8-8 6-1 7-2 8-9Zm9-2v6m-3-3h6',
 '🔍':'M10 3a7 7 0 1 1 0 14 7 7 0 1 1 0-14Zm5 12 6 6',
 '📢':'M3 9h5l11-5v16L8 15H3zm5 0v6m-3 0 2 5h3l-2-5m13-5v4',
 '🗺':'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15',
 '🔓':'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1ZM8 10V7a4 4 0 0 1 8-1m-4 8v2',
 '🔒':'M6 10h12a1 1 0 0 1 1 1v9H5v-9a1 1 0 0 1 1-1ZM8 10V7a4 4 0 0 1 8 0v3m-4 4v2',
 '📖':'M2 5q5-2 10 1 5-3 10-1v14q-5-2-10 1-5-3-10-1zm10 1v14',
 '🎁':'M12 2 21 9 12 22 3 9Zm-9 7h18M12 2 8 9l4 13 4-13Z',
 '⚠':'M12 2 22 20H2ZM12 8v5m0 3v.2',
 '👤':'M12 1 21 7v10l-9 6-9-6V7zM5 18q1-5 7-5t7 5M12 6a3 3 0 1 0 0 6 3 3 0 1 0 0-6'
}
// 命令面板的快捷操作和重算列表共用导航图标。保留原字符占位，避免改变行高。
const redraw='M20 9A8.5 8.5 0 0 0 5 6L3 9m0-6v6h6M4 15a8.5 8.5 0 0 0 15 3l2-3m0 6v-6h-6'
const commandPaths: Record<string, string | undefined>={
 ...navigationGlyphs,
 selectWorld:'M12 3 2 7l10 4 10-4ZM2 12l10 4 10-4M2 17l10 4 10-4',
 settleModal:'M12 3v17m-5 1h10M3 6h18M6 6l-4 9a5 5 0 0 0 8 0Zm12 0-4 9a5 5 0 0 0 8 0ZM2 15h8m4 0h8',
 skillUp:'M5 12l7-7 7 7M5 19l7-7 7 7', enhance:'M5 21 15 11m1 4 5-5-7-7-5 5z',
 wallet:'M4 5 17 2v4M4 6h16v14H4a2 2 0 0 1-2-2V7q0-2 2-2Zm16 5h-6v4h6',
 joy:'M12 20 4 12C-2 6 6-1 12 6c6-7 14 0 8 6Z',
 revar:redraw,shop:navigationGlyphs.produce,item:navigationGlyphs.backpack,player:'M12 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-8 17a8 6 0 0 1 16 0z',
 pet:navigationGlyphs.petRoster,image:'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',choices:navigationGlyphs.storyThreads
}
export function FineGlyph({mark,label,symbol}:{mark:string;label?:string;symbol?:string}){
 const panel=symbol ?? (label && navTarget(label))
 const path=panel&&commandPaths[panel]||drawing[mark]||'M12 2 3 12l9 10 9-10ZM12 8l4 4-4 4-4-4Z'
 return <span className="fine-glyph" data-shape={panel?'nav':mark}><span>{mark}</span><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={path}/></svg></span>
}
