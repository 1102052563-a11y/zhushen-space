// 游戏常用操作共用一组单色线图标，跟随主题和按钮状态。
const paths = {
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
  home: 'M3 11 12 3l9 8M5 10v10h5v-6h4v6h5V10',
  save: 'M4 3h12l4 4v14H4zM8 3v6h7V3M8 20v-6h8v6',
  menu: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search: 'M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0ZM16 16l5 5',
  chat: 'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-7l-6 3v-3a3 3 0 0 1-2-3V7a3 3 0 0 1 3-3ZM8 9h8m-8 4h5',
  music: 'M9 17V5l11-2v12M9 17a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0ZM20 15a3 2.5 0 1 1-6 0 3 2.5 0 0 1 6 0ZM9 9l11-2',
  trash: 'M3 6h18M9 6V3h6v3M5 6l1.5 15h11L19 6m-9 4v7m4-7v7',
  photo: 'M3 4h18v16H3zM3 16l5-5 5 5 3-3 5 5M17 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  newline: 'M20 5v9H4m6-6-6 6 6 6',
  advance: 'M3 5l9 7-9 7zM12 5l9 7-9 7z',
  loop: 'M3 11V9a3 3 0 0 1 3-3h15l-3-3m3 3-3 3M21 13v2a3 3 0 0 1-3 3H3l3 3m-3-3 3-3',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16 8l-2.6 5.4L8 16l2.6-5.4z',
  send: 'M21 3 3 10l7 3 4 8zM10 13 21 3',
  pin: 'M9 3h9l-2 4v5l3 4H5l3-4V7L6 3zM12 16v6',
  turn: 'M12 2 3 12l9 10 9-10zM12 8l-3 4 3 4 3-4z',
  book: 'M12 6C9 4 6 4 2 4v15q6 0 10 2 4-2 10-2V4q-6 0-10 2v15',
  down: 'm6 9 6 6 6-6',
  close: 'M6 6l12 12M6 18 18 6',
  tools: 'M3 6h6m4 0h8M3 12h12m4 0h2M3 18h3m4 0h11M9 4v4m6 2v4M6 16v4',
  bag: 'M4 8h16l1 13H3zM8 10V6a4 4 0 0 1 8 0v4',
  shield: 'M12 2 4 5v7q0 5 8 10 8-5 8-10V5z',
  stop: 'M5 5h14v14H5z',
  redo: 'M20 10a8 8 0 1 0-1.8 7.4M20 4v6h-6',
  back: 'M9 5l-6 6 6 6M3 11h10a8 8 0 0 1 8 8',
  polish: 'm4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM13 7l4 4M5 3v6M2 6h6M19 15v6m-3-3h6',
  speak: 'M3 9h4l5-4v14l-5-4H3zM16 8q4 4 0 8M19 5q6 7 0 14',
  voice: 'M4 10v4m4-8v12m4-15v18m4-14v10m4-7v4',
};
export default function GameGlyph({ name, size = 17 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
    <path d={paths[name]} />
  </svg>;
}
