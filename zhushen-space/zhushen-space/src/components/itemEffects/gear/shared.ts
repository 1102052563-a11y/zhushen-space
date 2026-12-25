import type { ReactElement, ReactNode } from 'react';

/** 坐标系 0…160。所有款式借用所在物品的材质和纹章，避免同屏 SVG 引用串色。 */
export interface GearPaint {
  steel: string;
  enamel: string;
  gold: string;
  stone: string;
  body: string;
  ink: string;
  edge: string;
  color: string;
  pearl: string;
  grade: number;
  crest(x: number, y: number, scale?: number): ReactElement;
  shine(x: number, y: number, scale?: number): ReactElement;
  mirror(piece: ReactNode): ReactElement;
}

export interface GearStyle {
  key: string;
  label: string;
  match: RegExp;
  draw(paint: GearPaint): ReactElement;
}

// 第一款同时用作只有部位、没有具体外观描述的默认造型。
export function defineGear<const T extends readonly [GearStyle, ...GearStyle[]]>(styles: T): T {
  return styles;
}
