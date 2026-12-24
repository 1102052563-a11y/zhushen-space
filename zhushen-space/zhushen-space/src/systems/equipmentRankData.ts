// 编号跟随 ITEM_GRADES。0 专用于品级未知的已穿戴物品或空槽，绝不回落到白色。
function rank(tone:string, edge:string, title:string, tilt:number, weight:number, cut:number) {
  return { tone, edge, title, tilt, weight, cut };
}
export const ranks = [
  rank('#a9c7d8','#c3d4dd','未标品级',0,28,0),
  rank('#e2e8f0','#e0e9f5','雾银磨砂',0,33,0),
  rank('#6ee7b7','#d9ffc2','翡翠叶脉',12,38,1),
  rank('#7dd3fc','#ddfaff','水纹钢',-23,43,1),
  rank('#d8b4fe','#f5daff','星砂切面',36,45,2),
  rank('#a78bfa','#eeabff','双生晶棱',-46,48,2),
  rank('#fde68a','#fff2db','金丝镶边',24,50,2),
  rank('#fde047','#fff5be','日轮錾金',-12,54,3),
  rank('#f59e0b','#ffdf8a','黑金蚀刻',53,46,3),
  rank('#fdba74','#fff0ad','流火铭文',-17,56,4),
  rank('#fb7185','#ffc4dc','赤曜裂晶',26,58,4),
  rank('#99f6e4','#dcffec','圣灵羽光',-39,60,4),
  rank('#a5b4fc','#e5deff','不朽星环',14,62,5),
  rank('#f0abfc','#f9e1af','起源星脉',-35,64,5),
  rank('#67e8f9','#e5cdff','永恒极光',21,66,6),
  rank('#fda4af','#ffe399','创世辉冠',-16,69,7),
];

