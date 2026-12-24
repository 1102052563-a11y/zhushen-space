import { useId } from 'react';

const paths = {
  str: 'M5 4h3v16H5z M16 4h3v16h-3z M5 8H2v8h3m14-8h3v8h-3M8 12h8',
  agi: 'M3 8h12a3 3 0 1 0-3-3M2 12h17a2 2 0 1 0-2-2M5 16h9a3 3 0 1 1-3 3',
  con: 'M12 2 3.8 5.5V11q0 6.6 8.2 11 8.2-4.4 8.2-11V5.5z M12 7v8m-4-4h8',
  int: 'M12 2 4 9l8 13 8-13z M4 9h16M12 2 9 9l3 13 3-13z',
  cha: 'M12 20C6 15 2 12 2 8.5 2 3 9 2 12 7c3-5 10-4 10 1.5 0 3.5-4 6.5-10 11.5Z',
  luck: 'M12 12Q-1 7 8 4q2-5 4 5 2-10 4-5 9 3-4 8ZM12 12q-13 4-6 7 4 6 6-7 2 13 6 7 7-3-6-7ZM12 13l1 9',
  spark: 'M10 4q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9Zm8-3v7m-3.5-3.5h7',
  shirt: 'm8 3-6 3 1 5 4-1v11h10V10l4 1 1-5-6-3a4 4 0 0 1-8 0Z',
  gallery: 'M3 4h18v16H3z M3 17l5-5 3 3 5-6 5 6M9 8a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  location: 'M12 22C7 16 4 13 4 10a8 8 0 1 1 16 0c0 3-3 6-8 12ZM15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  up: 'M12 15V3m-5 5 5-5 5 5M3 14v6h18v-6',
  down: 'm6 9 6 6 6-6',
  id: 'M3 5h18v14H3zM5.5 16q3.5-5 7 0M15 10h3m-3 4h3M11 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  status: 'M2 13h5l3-9 4 16 3-7h5',
  battle: 'M3 3l5 1 12 16m-5-1 5-5M21 3l-5 1-2.5 3.5M4 20l6-8m-6 2 5 5',
  stats: 'M4 21v-8h3v8zM11 21V4h3v17zM18 21V9h3v12z',
  locked: 'M5 11h14v10H5zM8 11V7a4 4 0 1 1 8 0v4M12 15v2',
  pen: 'M3 21l5-1L21 7l-4-4L4 16zM14 6l4 4',
} as const;

export function DossierIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width={15} height={15} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

/** 没有立绘时的徽章。颜色跟随界面主题，无需加载图片资源。 */
export function WandererEmblem() {
  const id = useId();
  return (
    <svg aria-hidden="true" viewBox="0 0 84 100" fill="none" width="84" height="100">
      <defs>
        <radialGradient id={id} cx=".43" cy=".42" r=".62">
          <stop stopColor="currentColor" stopOpacity=".26" />
          <stop offset=".9" stopColor="currentColor" stopOpacity=".02" />
        </radialGradient>
      </defs>
      <rect width="84" height="100" fill={`url(#${id})`} />
      <g stroke="rgb(var(--c-gold))" strokeWidth=".75">
        <circle cx="42" cy="46" r="29" opacity=".56" />
        <circle cx="42" cy="46" r="32" opacity=".38" strokeDasharray="2 4" />
        <path d="M8 46h68M42 8v55M19 23l46 46M65 23 19 69" opacity=".4" />
        <path d="m42 6 2 7 5 2-5 2-2 7-2-7-5-2 5-2Z" fill="rgb(var(--c-gold))" />
      </g>
      <g stroke="currentColor" strokeWidth="1" strokeLinejoin="round">
        <path d="m22 62 3-13q1-14 17-22 10 2 17 21l4 14-13 15H33Z" fill="rgb(var(--c-panel))" />
        <path d="m25 51 2-11 9-9 6-4-5 12-7 7-8 16Zm17-24 9 8 8 13 4 14-9-16-4-6Z" fill="currentColor" stroke="none" opacity=".4" />
        <path d="M25 59q1-10 14-15l3-4 13 9 4 10-6 12H32Z" fill="rgb(var(--c-void))" />
        <path d="m37 53 2 3 3 1-3 1-2 3-1-3-4-1 4-1Z" fill="currentColor" stroke="none" />
        <path d="M0 97 8 78l14-9-3-10 14 5 20 2 11-8-1 10 13 10 8 19v6H0Z" fill="rgb(var(--c-panel2))" />
        <path d="m19 59 16 13 22-8-9 7 10-1-28 11 7-6Zm3 10L8 78 2 93l10-11 1 4 8-11 15 14 9-7-8 3Zm41-1 5 7-7-4-28 20 6-7Z" fill="currentColor" stroke="none" opacity=".44" />
        <path d="m64 58-9 12-14 8-20-10m36 5 16 12M16 84l-5 10m52-16 6 13" opacity=".5" />
      </g>
      <path d="m26 74 15 8 18-10M41 82l4 4-4 7-4-7Z" stroke="rgb(var(--c-gold))" strokeWidth="1" />
    </svg>
  );
}
