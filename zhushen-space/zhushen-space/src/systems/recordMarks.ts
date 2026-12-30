// 静态线稿。形状不插入任何剧情文本，按主题继承 currentColor。
const shapes = {
  person: '<path d="M16 1.7 29 16 16 30.3 3 16Z" opacity=".52"/><path d="m6 9-4 4m24-4 4 4M5 22l3 3m19-3-3 3"/><circle cx="16" cy="12.7" r="3.35"/><path d="M9.6 21.5c.7-2.6 3.1-4.1 6.4-4.1s5.7 1.5 6.4 4.1M14.5 25.5h3"/>',
  exit: '<path opacity=".55" d="M16 2 3 16l13 14 4-4M20 6l-4-4"/><path d="M18.5 20v3h-7V9h7v3M11.5 9l4.3 2.4v14.1l-4.3-2.4Z"/><path d="M18.5 16H30m-5-5 5 5-5 5M4 9l-2 2M4 23l-2-2"/>',
  test: '<circle cx="16" cy="16" r="11.7" stroke-dasharray="12.4 6" stroke-dashoffset="-3" opacity=".72"/><path d="M8 8 16 4l8 4 4 8-4 8-8 4-8-4-4-8Z" opacity=".25"/><path d="m16 1 2.9 12.1L30 16l-11.1 2.9L16 31l-2.9-12.1L2 16l11.1-2.9Z"/><path d="m16 8 1.8 8-1.8 8-1.8-8Z" fill="currentColor" stroke="none"/><path d="m6 6 4 4m12 12 4 4M6 26l4-4M22 10l4-4"/>',
  yes: '<path d="M16 2 30 16 16 30 2 16Z" stroke-width="1.8" opacity=".65"/><path d="m9.5 16 4.6 4.5 8.6-9.2" stroke-width="2.8"/>',
  no: '<path d="M16 2 30 16 16 30 2 16Z" stroke-width="1.8" opacity=".65"/><path d="m11.5 11.5 9 9m0-9-9 9" stroke-width="2.5"/>',
  funds: '<ellipse cx="16" cy="10" rx="11" ry="5"/><path d="M5 10v12c0 6.6 22 6.6 22 0V10m-22 6c0 6.6 22 6.6 22 0" />',
  life: '<path d="M16 28 5.3 17C-3 7 10 0 16 10 22 0 35 7 26.7 17Z"/><path d="M6 16h6l2-4 4 9 2-5h6"/>',
  mana: '<path d="M16 2C12 9 6 13 6 19a10 10 0 0 0 20 0C26 13 20 9 16 2Z"/><path d="m16 12 3 6-3 6-3-6Z"/>',
  play: '<path d="M4 12h6l7-6v20l-7-6H4Zm18-1q5 5 0 10m4-14q8 9 0 18" stroke-width="2.4"/>',
  quest: '<path d="M16 2 29 16 16 30 3 16Z M16 7l3 9-3 9-3-9Z M2 16h7m14 0h7"/>',
  notice: '<path d="M6 22h20l-3-5v-5a7 7 0 10-14 0v5Z M13 25a3 3 0 006 0 M16 2v3 M4 8l-2 5M28 8l2 5"/>',
  clock: '<path d="M16 3a13 13 0 1 0 .01 0M16 7v9l6 4M6 16h1m18 0h1M16 25v1"/>',
  combat: '<path d="M5 3l5 2 15 17-3 3L5 10Z M3 29l7-7m9 0 4-4m-15 0 6 6M29 29l-6-6M6 22l6-7M17 9l5-5 6-1-1 6-6 6"/>',
  enemy: '<path d="M8 10 3 4l1 12 5 9 7 4 7-4 5-9 1-12-5 6-8-4Z M8 15l5 3m11-3-5 3m-5 4h4l-2 2Z"/>',
  resource: '<path d="M16 2 28 9v14l-12 7-12-7V9Z M4 10l12 7 12-7M16 17v13M10 6l12 7 M11 21l-3-2"/>',
  terrain: '<path d="M2 24 13 6l7 12 4-7 6 13H2Z M9 13l4 2 3-3M7 28h18M20 7h8"/>',
  gear: '<path d="M12 6 5 8l-3 7 6 3v10h16V18l6-3-3-7-7-2-4 6Z M9 9l7 8 7-8M16 17v9M10 22h12"/>',
  trade: '<path d="M3 11h25l-6-6M29 21H4l6 6M8 8V5h6m10 19v3h-6"/>',
  chest: '<path d="M3 13l4-6h18l4 6v13H3Z M3 14h10m6 0h10M8 7v19m16-19v19M13 13h6v6h-6Z"/>',
  loot: '<path d="M3 11l6-6h14l6 6-13 16Z M3 11h26M16 27l-6-16 6-6 6 6Z M2 21l3 3M27 24l3-3"/>',
  growth: '<path d="M16 2v28M7 12l9-9 9 9M5 19l11 7 11-7M7 14l9 6 9-6"/>',
  log: '<path d="M7 3h19v25H7Z M4 8h6M4 16h6M4 23h6M14 10h8m-8 6h8m-8 6h5"/>',
  target: '<path d="M16 5a11 11 0 1 0 11 11M16 11a5 5 0 1 0 5 5M16 16 28 4m-6 6V5l4-3v5h5l-4 4Z"/>',
  entry: '<path d="M16 2 30 16 16 30 2 16Z M11 11h10m-10 5h10m-10 5h6"/>',
  dice: '<path d="M16 2 29 9v14l-13 7-13-7V9Z M3 9l13 7 13-7M16 16v14M15 9h2M8 17l1 1M11 22l1 1M22 20l2-2"/>',
  world: '<path d="M16 2a14 14 0 1 0 .01 0M2 16h28M6 7q10 6 20 0M6 25q10-6 20 0M16 2q-13 14 0 28 13-14 0-28Z"/>',
} as const;

export function mark(name: keyof typeof shapes) {
  return '<svg class="mark mark-' + name + '" viewBox="0 0 32 32" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round" stroke-linecap="round">' + shapes[name] + '</svg>';
}
