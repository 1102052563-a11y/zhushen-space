import { describe, expect, it } from 'vitest';
import { ITEM_GRADES } from '../../store/itemStore';
import { gradeName, quality, ranks } from './ranks';

describe('装备品级特效', () => {
  it('每个标准档位与档名、金属、徽记一一对应', () => {
    expect(ranks).toHaveLength(ITEM_GRADES.length+1);
    expect(new Set(ranks.map(r=>r.title)).size).toBe(ranks.length);
    ITEM_GRADES.forEach((name,i)=>{
      expect(gradeName(i+1)).toBe(name);
      expect(quality({ gradeDesc:name })).toBe(i+1);
      expect(quality({ numeric:{ grade:String(i+1) } })).toBe(i+1);
    });
  });
  it('材料和成长上限不能抬升当前品级', () => {
    expect(quality({ gradeDesc:'蓝色·金属之心' })).toBe(3);
    expect(quality({ gradeDesc:'白色（可成长至永恒）', numeric:{grade:14}, score:99 })).toBe(1);
    expect(quality({ gradeDesc:'【暗金】创世残片' })).toBe(8);
    expect(quality({ gradeDesc:'品级：暗紫色' })).toBe(5);
    expect(quality({ gradeDesc:'15' })).toBe(15);
  });
  it('未标级走已有数值和评分边界，不把未知品级认成白色或创世', () => {
    expect(quality({ score:'28（绿色区间11~30分）' })).toBe(2);
    expect(quality({ numeric:{grade:16}, score:9000 })).toBe(14);
    expect(quality({ numeric:{grade:2.5} })).toBe(0);
    expect(quality({ gradeDesc:'未鉴定' })).toBe(0);
    expect(quality()).toBe(0);
  });
});
