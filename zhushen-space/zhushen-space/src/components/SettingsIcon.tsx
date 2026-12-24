// 设置目录、页签和搜索结果沿用同一套图标。
const shapes = {
  home:'M3 4h7v7H3zM14 4h7v4h-7zM14 12h7v8h-7zM3 15h7v5H3z',
  general:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h3m4 0h11M11 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-7 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  sound:'M3 10v4m4-8v12m5-15v18m5-14v10m4-7v4',
  look:'M12 21a9 9 0 1 1 9-9c0 2-1.4 3-3 3h-3a2 2 0 0 0-1.7 3.1c1.1 1.9.3 2.9-1.3 2.9ZM6.8 12h.3m1.3-4h.3m3.7-1.3h.3m3.7 2.5h.3',
  save:'M4 4h13l3 3v13H4ZM8 4v6h8V4m-8 16v-6h8v6',
  world:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c6 5 6 13 0 18-6-5-6-13 0-18Z',
  book:'M12 6C10 4 6 4 3 5v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-3-1-7-1-9 1v14',
  pen:'m4 16 12-12a3 3 0 0 1 4 4L8 20l-5 1ZM14 6l4 4M4 16l4 4M13 20h8',
  image:'M3 4h18v16H3ZM3 16l5-5 5 5 3-3 5 5M16 8a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
  preset:'M5 3h14v18H5zM3 7h4M3 12h4M3 17h4M10 8h6M10 12h4',
  regex:'M10 4 5 20M17 4l-5 16M4 9h17M3 15h17',
  vars:'m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  memory:'M3 10a9 9 0 1 1 1 7M3 5v5h5m4-3v5l3 2',
  api:'M9 3v5m6-5v5M6 8h12v3a6 6 0 0 1-12 0ZM12 17v4',
  tasks:'M3 12h4l3-9 4 18 3-9h4',
  update:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  box:'m3 7 9-5 9 5v10l-9 5-9-5Zm0 0 9 5 9-5m-9 5v10M8 5l9 5',
  plugins:'M3 6h5a3 3 0 1 1 6 0h5v5a3 3 0 1 1 0 6v4h-5a3 3 0 1 0-6 0H3v-5a3 3 0 1 0 0-6Z',
  arrow:'M5 12h14m-6-6 6 6-6 6',
  left:'M20 12H4l6-6m-6 6 6 6',
  right:'m9 5 7 7-7 7',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  close:'M6 6l12 12M18 6 6 18',
  type:'M4 8V5h16v3m-8-3v14m-4 0h8',
  key:'M3 5h18v14H3zM7 9h.5m4 0h.5m4 0h.5M7 12h.5m4 0h.5m4 0h.5M8 15h8',
  play:'m5 5 10 7-10 7Zm14 0v14',
  time:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 7v5l4 2',
} as const;
export type SettingsIconName = keyof typeof shapes;
export default function SettingsIcon({ name, size = 18 }: { name: SettingsIconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth={1.65} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={shapes[name]}/>
  </svg>;
}
