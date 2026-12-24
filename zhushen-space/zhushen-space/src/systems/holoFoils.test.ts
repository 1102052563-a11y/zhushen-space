import { describe, expect, it } from 'vitest';
import { equipmentGradeNumber, ITEM_GRADES } from '../store/itemStore';
import { ranks } from './equipmentRankData';
import { foilForGrade, foilForTier, frameSvg, GRADE_FOILS, holoMaterial, itemEtching, shineCss, TIER_FOILS } from './holoFoils';

describe('全息卡独立品级材质', () => {
  it('与 15 档装备共用品级、主色、材质名，且反光与角饰各自独立', () => {
    const textures = new Set<string>();
    const shines = new Set<string>();
    const corners = new Set<string>();
    for (const [i, name] of ITEM_GRADES.entries()) {
      const f = foilForGrade(name);
      expect(f).toBe(GRADE_FOILS[name]);
      expect(f.itemGrade).toBe(i + 1);
      expect(holoMaterial(f)).toBe(ranks[i + 1]);
      const texture = itemEtching(f);
      expect(texture).toContain('data:image/svg+xml');
      textures.add(texture!);
      shines.add(shineCss(f).backgroundImage);
      const svg = frameSvg(f, 'one');
      expect(svg).toContain(ranks[i+1].tone);
      expect(svg).not.toMatch(/NaN|undefined/);
      const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map(m=>m[1]);
      expect(new Set(ids).size).toBe(ids.length);
      for (const ref of svg.matchAll(/(?:href="|url\()#([^")]+)/g)) expect(ids).toContain(ref[1]);
      const corner = svg.match(/id="hfone-corner">([\s\S]*?)<\/g>/)?.[1];
      expect(corner).toBeTruthy();
      corners.add(corner!.replace(/#[0-9a-f]{6}/gi, ''));
    }
    for (const distinct of [textures, shines, corners]) expect(distinct.size).toBe(15);
  });

  it.each(['品质：暗紫色（成长至创世）', '【淡金】材料为暗金', '传说 / 史诗', '12', '未知', '未标品级'])(
    '%s 与当前装备品级判定一致', gradeDesc => {
      expect(foilForGrade(gradeDesc).itemGrade).toBe(equipmentGradeNumber({gradeDesc}));
    },
  );

  it('人物仍走阶位箔纸，无物品角饰或新的金属纹理', () => {
    for (const f of Object.values(TIER_FOILS)) {
      expect(holoMaterial(f)).toBeUndefined();
      expect(itemEtching(f)).toBeUndefined();
      expect(frameSvg(f, 'portrait')).not.toContain('-corner');
      expect(shineCss(f).backgroundImage).toContain('gradient');
    }
    expect(foilForTier('七阶')).toBe(TIER_FOILS.七阶);
  });
});
