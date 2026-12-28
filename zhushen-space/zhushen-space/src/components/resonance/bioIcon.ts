export function bioIcon(n: number): string {
  const path = (d: string, a = 1) => `<path d="${d}" opacity="${a}"/>`;
  const pair = (d: string, a?: number) => path(d, a) + `<g transform="translate(32 0) scale(-1 1)">${path(d, a)}</g>`;
  const line = (d: string, w = 2, a = 1) => `<path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" opacity="${a}"/>`;
  const dot = (x: number, y: number, r: number) => `<circle cx="${x}" cy="${y}" r="${r}"/>`;
  const marks = [
    // 杂鱼
    () => path('M8 16Q20 1 31 16Q20 31 8 16Z M20 9Q15 16 20 23Q18 16 20 9Z M22 14a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0')
      + path('M1 9L8 16L1 23Q4 16 1 9M11 10L15 5L21 7Q16 7 11 10', .72),
    // 兵卒
    () => path('M16 1L20 9L17.4 8V23L16 25L14.6 23V8L12 9Z')
      + pair('M4 9L12 11V14L7 13Q7 22 15 27V31Q3 25 4 9Z')
      + pair('M9 15L12 16V22Z', .65),
    // 精英
    () => path('M16 2L22 8L16 14L10 8Z M16 6L14 8L16 10L18 8Z')
      + pair('M2 9L15 17V22L5 16Z') + path('M6 20L16 25L26 20L23 26L16 30L9 26', .78),
    // 勇士
    () => path('M5 17V14Q5 5 14 4L16 13L18 4Q27 5 27 14V17L18 14L18 19L20 20L18 21L16 30L14 21L12 20L14 19L14 14Z')
      + pair('M5 19L9 22L12 23L13 30L5 25Z', .8) + path('M13 1H19L16 9Z'),
    // 英雄
    () => pair('M1 5L8 9L9 14L3 11Z M3 13L9 16L10 20L5 17Z M6 20L11 22L13 26L8 23Z', .82)
      + path('M16 4L23 8L21 20L16 28L11 20L9 8Z M16 8L13 12L16 21L19 12Z'),
    // 领主
    () => path('M4 29L5 18L2 15V9H5V12H8V9H11V15L9 18H23L21 15V9H24V12H27V9H30V15L27 18L28 29H19V25A3 3 0 0 0 13 25V29Z')
      + path('M11 7L16 1L21 7H19V16H13V7Z M15 9V13H17V9Z', .8),
    // 王者
    () => path('M2 9L10 15L16 4L22 15L30 9L26 23H6Z M16 13L13 17L16 21L19 17Z M6 25H26L25 28H7Z')
      + pair('M5 5L10 9L9 12Z', .64),
    // 半神
    () => path('M21 2A14 14 0 1 0 30 20A12 12 0 1 1 21 2Z')
      + path('M9 15Q19 4 30 14Q19 24 9 15Z M16 13Q19 22 23 13Q20 10 16 13Z')
      + path('M25 2L26 5L29 6L26 7L25 10L24 7L21 6L24 5Z', .78),
    // 真神
    () => path('M1 16Q16 -1 31 16Q16 33 1 16Z M6 16Q16 5 26 16Q16 27 6 16Z M16 11Q10 16 16 21Q22 16 16 11Z')
      + path('M13 7L16 1L19 7Z M13 25L16 31L19 25Z') + pair('M5 5L11 8L8 10Z M5 27L11 24L8 22Z', .72),
    // 源初
    () => line('M8 2C8 15 24 17 24 30M24 2C24 15 8 17 8 30', 3)
      + line('M9 5H23M12 10H20M12 22H20M9 27H23', 2, .72) + pair('M3 11L6 16L3 21L1 16Z', .65),
    // 界主
    () => pair('M2 2H13L10 5H5V10L2 13Z M2 30V19L5 22V27H10L13 30Z')
      + path('M7 16A9 9 0 1 1 25 16A9 9 0 1 1 7 16 M16 9Q6 15 15 23Q10 16 16 9')
      + path('M5 15L7 17L5 19L3 17Z M27 13L29 15L27 17L25 15Z', .76),
    // 永恒
    () => line('M10 10C0 8 0 26 10 22C15 20 18 10 24 10C32 10 31 24 23 22C19 21 15 13 11 11', 3.4)
      + path('M6 7L13 8L17 13L10 14L6 10Z M10 10L13 11L10 12Z M5 9L2 6L7 8Z')
      + path('M16 2L18 6L16 9L14 6Z M16 30L14 26L16 23L18 26Z', .65),
    // 至尊
    () => path('M2 14L11 21L16 15L21 21L30 14L25 26L16 30L7 26Z M16 21L12 24L16 27L20 24Z')
      + pair('M2 6L9 11L9 15L5 12Z M7 2L12 6L10 9Z', .78)
      + path('M16 0L18 5L16 6L14 5Z') + dot(16, 10, 3.6),
    // 主宰
    () => path('M3 7L16 2L29 7L28 10L16 6L4 10Z M16 15L18 21L23 23L18 25L16 31L14 25L9 23L14 21Z')
      + line('M6 9V18M16 5V18M26 9V18', 1.7, .72) + pair('M6 15L10 19L6 24L2 19Z'),
    // 寰宇
    () => `<g transform="rotate(-26 16 16)">` + path('M5 15A11 11 0 0 1 27 15L23 16A7 7 0 0 0 9 16Z M5 20Q16 24 27 20A12 12 0 0 1 5 20Z')
      + line('M4 14C-8 22 40 22 28 14', 2.3) + '</g>' + dot(5, 5, 1.5) + dot(26, 27, 1.2),
    // 创世
    () => path('M16 1L20 6L16 12L12 6Z M16 15L23 9L21 15L28 12L24 18L18 19L19 24L27 29L18 27L16 31L14 27L5 29L13 24L14 19L8 18L4 12L11 15L9 9Z')
      + pair('M2 11L4 6L11 3L9 7L6 7L8 12Z M1 13L7 20L11 21L5 23L2 20Z', .77),
    // 无上
    () => pair('M1 5L10 10L6 14L2 11Z M1 13L5 16L8 19L4 20Z M6 22L10 21L13 23L8 26Z', .82)
      + path('M6 16Q16 3 26 16Q16 29 6 16Z M9 16Q16 8 23 16Q16 24 9 16Z M16 1L20 6L16 9L12 6Z M13 24H19L16 31Z') + dot(16, 16, 2.8),
  ];
  return `<g fill="currentColor" fill-rule="evenodd" stroke="none">${marks[n]?.() ?? ''}</g>`;
}
