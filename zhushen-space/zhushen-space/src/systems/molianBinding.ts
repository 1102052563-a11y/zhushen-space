/** 只有传承亲自发放或认可的实物才绑定。职业栏、物品名和文本标签都不是凭据。 */
export const SCYTHE_LOCK='魔镰传承绑定的武器只供本人使用，不能解锁、转出或消耗。';
export const isBoundScythe=(it?:{molianBinding?:string})=>
  it?.molianBinding==='practice' || it?.molianBinding==='relic';
