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
export function FineGlyph({mark,label}:{mark:string;label?:string}){
 const panel=label&&navTarget(label)
 const path=panel&&navigationGlyphs[panel]||drawing[mark]||'M12 2 3 12l9 10 9-10ZM12 8l4 4-4 4-4-4Z'
 return <span className="fine-glyph" data-shape={label?'nav':mark}><span>{mark}</span><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={path}/></svg></span>
}
