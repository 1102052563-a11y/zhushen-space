export type Side='P'|'A'|'E';
export type TableDraw={side:Side;index:number;sides:number;value:number;label:string;purpose:string};

/** 先确定行动再按需取骰，不预览未来点数。按阵营、骰面分别连续编号。 */
export function randomFace(sides:number):number{
  if(!Number.isInteger(sides)||sides<2||sides>1000)throw new RangeError('不支持的骰面');
  const limit=Math.floor(4294967296/sides)*sides, word=new Uint32Array(1);
  do { globalThis.crypto.getRandomValues(word); } while (word[0]>=limit);
  return 1+word[0]%sides;
}
export function createPool(roll:(sides:number)=>number=randomFace,previous:TableDraw[]=[]){
  const draws=[...previous];
  return {draws,take(side:Side,sides:number,purpose='检定'):TableDraw {
    const index=1+draws.filter(x=>x.side===side&&x.sides===sides).length;
    const value=roll(sides);
    if (!Number.isInteger(value)||value<1||value>sides) throw new RangeError('点数超出骰面');
    const label=side+(sides===20?'':'d'+sides+'-')+index;
    const d={side,index,sides,value,label,purpose};
    draws.push(d);
    return d;
  }};
}
