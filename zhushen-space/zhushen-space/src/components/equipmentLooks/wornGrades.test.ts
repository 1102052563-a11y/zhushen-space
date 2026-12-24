import { describe, expect, it } from 'vitest';
import { countWornGrades, ringCount } from './wornGrades';

describe('穿戴件数与光环',()=>{
  it('同档件数优先，出现平局时选择更高档，忽略未知品级',()=>{
    const mixed=[8,8,8,8,9,9,15];
    expect(countWornGrades(mixed)).toMatchObject({grade:8,count:4,grades:[8,9,15]});
    expect(countWornGrades([8,9,9,8,15])).toMatchObject({grade:9,count:2});
    expect(countWornGrades([15,8,9])).toMatchObject({grade:15,count:1});
    expect(countWornGrades([0,0,1,0,0])).toMatchObject({grade:1,count:1});
    expect(countWornGrades([0,0,16,-1,NaN])).toMatchObject({grade:0,count:0});
    expect(countWornGrades([])).toMatchObject({grade:0,count:0,grades:[]});
  });
  it('只有同品级装备累积到 3、6、9 件时才增加一重光环',()=>{
    expect([0,1,2,3,5,6,8,9,25].map(ringCount)).toEqual([0,1,1,2,2,3,3,4,4]);
    expect(countWornGrades(Array(25).fill(3))).toMatchObject({grade:3,count:25});
  });
});
