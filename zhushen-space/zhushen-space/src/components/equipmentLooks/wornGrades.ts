import { ranks } from '../../systems/equipmentRankData';

// 调用方只传入穿戴槽位，每个槽计一件。数量、堆叠数和强化等级不参与竞争。
export function countWornGrades(worn: readonly number[]) {
  const counts = ranks.map(() => 0);
  for (const n of worn) if (Number.isInteger(n) && n>=0 && n<counts.length) counts[n]++;
  // 0 仍可在图例中显示，但不覆盖任何已知品级。件数相同取更高品级。
  let grade=0, count=0;
  const grades:number[]=[];
  counts.forEach((amount,n)=>{
    if (!amount) return;
    grades.push(n);
    if (n && amount>=count) { grade=n; count=amount; }
  });
  return {grade,count,grades,counts};
}
export const ringCount = (count:number)=>count>=9 ? 4 : count>=6 ? 3 : count>=3 ? 2 : count>0 ? 1 : 0;
