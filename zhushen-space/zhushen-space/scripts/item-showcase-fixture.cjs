'use strict';
// 本地装备样本，含内嵌 SVG 头冠，不请求外部配图。
const art = 'data:image/svg+xml;base64,' + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="360" height="504" viewBox="0 0 360 504">
  <defs>
    <radialGradient id="sky" cy=".38" r=".76">
      <stop stop-color="#c06870"/><stop offset=".33" stop-color="#633455"/><stop offset=".7" stop-color="#241d3d"/><stop offset="1" stop-color="#0a0c24"/>
    </radialGradient>
    <linearGradient id="gold" x1=".4" y1="0" x2=".7" y2="1">
      <stop stop-color="#ffffd6"/><stop offset=".29" stop-color="#fcd479"/><stop offset=".41" stop-color="#b06335"/>
      <stop offset=".47" stop-color="#ffefac"/><stop offset="1" stop-color="#cf8153"/>
    </linearGradient>
    <g id="wing" stroke="#ffdb83" stroke-width="2">
      <path fill="url(#gold)" d="M181 100L156 166 82 124 113 193 25 140Q31 227 119 251L105 274 140 316 182 340Z"/>
      <path fill="#201936" d="M175 160L165 211 106 158 139 219 43 168Q86 229 138 230L121 246 168 305 180 276Z"/>
      <path fill="#7e3d54" d="M37 217Q91 256 127 249L146 291 84 307 104 268 67 272Z"/>
      <path fill="url(#gold)" d="M157 226L44 175 67 207 151 244 123 266 180 326 180 295 149 269 170 233Z"/>
      <path fill="#010826" d="M111 227L158 244 167 266 135 250Z"/>
      <path fill="#ff406a" stroke="#ffac9c" d="M123 234L157 245 162 256 148 250Z"/>
    </g>
  </defs>
  <rect width="360" height="504" fill="url(#sky)" />
  <g fill="none" stroke="#fdc577"><circle cx="180" cy="220" r="136" stroke-width="2"/><circle cx="180" cy="220" r="150" stroke-dasharray="2 8" stroke-width="6"/>
    <path d="M180 41L340 220 180 405 20 220Z M180 41V406M20 220H340" opacity=".5"/></g>
  <use href="#wing"/><use href="#wing" transform="translate(360 0) scale(-1 1)"/>
  <path d="M180 126L149 201 180 291 211 201Z" stroke="#fff2bf" stroke-width="4" fill="url(#gold)"/>
  <path d="M180 162L162 200 180 248 198 200Z" fill="#b90d4d"/>
  <path d="M180 172L173 205 180 222 190 200Z" fill="#ff9962"/>
  <path d="M180 59L184 87 212 91 184 95 180 131 176 95 148 91 176 87Z M180 328L186 361 205 367 186 371 180 399 174 371 155 367 174 361Z" fill="#fff1ae"/>
</svg>`).toString('base64');
const items = [
  { id:'I_B1_1',name:'熔星长剑',category:'武器',gradeDesc:'史诗级',equipSlot:'weapon:main',
    effect:'命中后留下火印。三层火印引发一次爆裂。',combatStat:'攻击力 +36',intro:'熔铁出炉时，还能看见群星落下。' },
  { id:'I_B1_2',name:'暮光神冠',category:'防具',gradeDesc:'创世',equipSlot:'armor:head',image:art,
    effect:'生命值低于 30% 时，展开护盾，持续 6 秒。',combatStat:'防御力 +48',intro:'黎明升起之前，仍有一缕光守在冠冕之中。' },
].map(item=>({...item,equipped:true,quantity:1,updatedAt:1}));

module.exports = { items };
