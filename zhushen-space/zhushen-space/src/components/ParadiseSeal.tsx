import type { ReactNode } from 'react';

// 以 48 为中轴折返左右纹样。主体与刻面分层，单色下仍有可辨认的剪影。
const reflect = (left: ReactNode) => <>{left}<g transform="translate(96 0) scale(-1 1)">{left}</g></>;
const gleam = 'var(--seal-highlight, currentColor)';

const seals: Readonly<Record<string, ReactNode>> = {
  // ф · 穿过环心的双刃
  reincarnation: <>
    {reflect(<>
      <path d="M41 14A34 34 0 0 0 13 44L5 48 21 51C20 35 30 26 40 24ZM14 53C16 68 29 81 43 82L39 73C29 69 24 62 22 55Z"/>
      <path fill={gleam} opacity=".7" d="M39 17C25 22 19 31 16 43 18 29 25 21 39 17ZM13 66 30 85 21 79ZM16 24 25 13 23 19Z"/>
      <path opacity=".6" d="M32 31Q15 49 34 66 19 48 32 31Z"/>
    </>)}
    <path fillRule="evenodd" d="M48 1 55 20 52 38 67 31 54 48 52 78 48 95 44 78 42 48 29 31 44 38 41 20ZM48 12 46 21 48 29 50 21Z"/>
    <path fill={gleam} opacity=".7" d="M48 41 51 48 48 85Z"/>
  </>,
  // ￡ · 榫接战甲
  death: <>
    {reflect(<>
      <path d="M46 3 10 16 10 33 16 38 16 21 46 8ZM10 39 16 45 16 63 30 76 10 65Z"/>
      <path d="M6 23H3V61L6 64ZM20 73 46 93V85Z" opacity=".65"/>
      <path fill={gleam} d="M34 17 20 23V29L25 24ZM20 55V61L28 67Z"/>
      <path d="M20 33H23V36H20ZM20 40H23V43H20Z"/>
    </>)}
    <path d="M70 33 62 38 58 30H46L43 34 45 43H63L56 51H46L43 60H59L68 56 63 69H29L25 65 34 58 36 51H27L26 43H35L32 31 42 20H61Z"/>
    <path fill={gleam} opacity=".7" d="M37 32 43 23H59L45 25ZM32 66 39 63H61L53 66Z"/>
    <path d="M38 73H58L48 81Z"/>
  </>,
  // =) · 拱门、双横和右侧月弧
  sanctuary: <>
    {reflect(<>
      <path d="M47 3C41 16 32 22 20 31L16 18 11 39 21 34V64L16 69 27 75 25 34Q30 28 37 23L33 32 47 16Z"/>
      <path d="M12 43 16 40V65L12 59ZM7 37 4 54 7 61Z" opacity=".68"/>
      <path d="M21 76 41 80 48 93 48 84ZM29 16 26 10 23 23Z"/>
      <path fill={gleam} d="M43 16 31 26 39 18ZM33 75 27 68 40 77Z"/>
    </>)}
    <path d="M48 19 52 27 48 35 44 27ZM48 67 52 76 48 83 44 76Z"/>
    <path d="M29 43 34 39H54L57 43 54 47H34ZM29 58 34 54H54L57 58 54 62H34ZM52 27C75 34 76 67 52 74 64 62 64 39 52 27Z"/>
  </>,
  // € · 矿晶切面与战斗天使的翼
  apocalypse: <>
    {reflect(<>
      <path d="M27 21 17 39 2 11ZM15 42 7 38 14 58 23 66Z" opacity=".55"/>
      <path d="M2 11 17 28 17 39ZM14 45 22 64 15 54ZM30 71 45 81 48 94Z"/>
      <path fill={gleam} d="M16 8 28 16 21 17ZM30 78 39 85 33 84Z"/>
    </>)}
    <path d="M48 2 62 16 48 13 34 16Z"/>
    <path d="M73 30 65 39 55 28 43 30 36 40H62L56 47H33V51H54L48 58H36L43 67 55 69 66 59 73 66 56 78 37 75 26 58H19L17 51H24V47H16L20 40H26L37 22 56 18Z"/>
    <path fill={gleam} opacity=".75" d="M48 2V13L34 16ZM56 18 65 39 73 30ZM26 40 43 30 37 22ZM26 58 43 67 37 75ZM56 78 66 59 73 66Z"/>
  </>,
  // 圣光原文明确了色泽，纹样以温和的光芒和羽翼作演绎。
  light: <>
    {reflect(<>
      <path d="M34 44C29 32 12 34 1 15 3 35 17 39 34 44ZM31 49C19 46 10 43 5 38 12 53 22 54 31 49ZM33 54C26 58 19 58 12 55 21 66 30 61 33 54ZM37 59Q31 67 20 67C32 73 36 66 37 59Z"/>
      <path d="M41 63C37 74 29 76 26 77Q36 77 43 85ZM31 33 19 15 36 35Z" opacity=".65"/>
      <path fill={gleam} d="M42 15Q22 17 28 30 23 20 42 19ZM37 21 34 25 37 29 40 25Z"/>
    </>)}
    <path fillRule="evenodd" d="M48 2C53 37 54 42 73 46 53 50 53 55 48 94 43 55 43 50 23 46 42 42 43 37 48 2ZM48 32 42 46 48 60 54 46Z"/>
    <path fill={gleam} d="M48 39 51 46 48 53 45 46Z"/>
  </>,
  // Ξ · 黑铁横梁与雷隙
  dawn: <>
    <path d="M4 9 24 17H51L45 30H17ZM61 17H72L92 9 79 30H52ZM21 41H38L31 54H23L16 41ZM44 41H80L73 54H54L61 45 38 51ZM17 65H41L32 78H24L4 87ZM49 65H79L92 87 72 78H39Z"/>
    <path d="M64 1 49 34 67 29 48 56 56 54 27 95 45 61 36 64 55 38 39 42Z"/>
    <path opacity=".65" d="M16 5 24 13H39ZM80 5 72 13H67ZM6 31 18 58H12ZM90 31 78 58H84ZM72 83H48L58 91Z"/>
    <path fill={gleam} opacity=".6" d="M12 16 19 26H41L23 24ZM83 17 77 27H59L75 24ZM22 68 27 74H33ZM78 68 70 74H48Z"/>
  </>,
  // Θ · 钟塔刻度
  watch: <>
    {reflect(<>
      <path d="M48 2 35 18 43 16 48 22ZM46 17C3 18 3 79 46 81L42 73C12 65 18 28 41 25ZM48 94 35 79 48 82Z"/>
      <path d="M30 15Q7 28 10 62 1 29 30 15ZM12 68 28 83 17 78ZM6 42 1 49 6 55Z" opacity=".55"/>
      <path fill={gleam} d="M15 28 12 11 21 20ZM29 30 36 23 24 37Z"/>
    </>)}
    <g transform="translate(48 49)">
      {[0, 30, 60, 120, 150, 180, 210, 240, 300, 330].map(a =>
        <path key={a} transform={`rotate(${a})`} d="M-1.5-23H1.5L0-16Z"/>)}
    </g>
    <path fillRule="evenodd" d="M48 39 54 44H65L69 41V57L65 54H54L48 59 42 54H31L27 57V41L31 44H42ZM48 44 44 49 48 54 52 49Z"/>
  </>,
  custom: <>
    <path d="M48 3 56 35 45 25ZM48 93 40 61 51 71ZM3 48 35 40 25 51ZM93 48 61 56 71 45Z"/>
    <path d="M17 17 48 34 79 17 62 48 79 79 48 62 17 79 34 48ZM48 38 38 48 48 58 58 48Z" fillRule="evenodd" opacity=".8"/>
    <path fill={gleam} d="M48 43 53 48 48 53 43 48Z"/>
  </>,
};

export default function ParadiseSeal({ id, className }: { id: string; className?: string }) {
  return <svg className={className} aria-hidden="true" focusable="false" viewBox="0 0 96 96" fill="currentColor">
    {Object.hasOwn(seals, id) ? seals[id] : seals.custom}
  </svg>;
}
