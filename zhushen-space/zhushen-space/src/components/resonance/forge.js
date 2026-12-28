import { TAU, cos, sin, floor, PI, rng, alpha, dim, silk, W, H, cy, c, paintLayer, layer, group, both, poly, line, arc, orb, ring, grad, glow, beam, gem, skyStars, sky, ticks, dust, etch } from './brush.js'
import { weaponFx } from './weapons.js'
import { gearFx } from './wearables.js'
import { forgeTone } from './catalog'
function shieldFx(n,h,hot){
  const plate=paintLayer(()=>{
    for(let i=0;i<6;i++)group(0,0,i*TAU/6,()=>{
      const parts=2+floor(n/4)
      for(let j=0;j<parts;j++){
        const y=72+10*j
        poly([0,-y-17,-y*.49,-y*.86,0,-y-5,y*.49,-y*.86],grad(0,-y-17,0,-y*.86,hot,alpha(h,.23),alpha(h,.03)),alpha(hot,.77),.68)
      }
      gem(0,-83,4.3,hot,2.2)
    })
    if(n>=10)both(()=>{
      for(let j=0;j<3;j++){
        const x=102+j*19
        poly([x,64,x-9,20,x,-68,x+9,20],grad(x-8,0,x+9,0,alpha(h,.1),hot,dim(h,.28)),h,.93)
        line([x,-70,x,66],hot,.88)
      }
    })
  })
  return t=>{
    layer(plate)
    for(let i=0;i<3;i++){
      const q=(t*.41+i/3)%1
      const r=71+q*68
      const points=[]
      for(let j=0;j<6;j++)points.push(sin(j*TAU/6)*r,cos(j*TAU/6)*r)
      poly(points,null,alpha(hot,1-q),2*(1-q))
    }
  }
}
// Limited cache for the painted backdrop, independent of the equipment grade.
const skies=new Map()
function paintedSky(h){
  if(skies.has(h))return skies.get(h)
  const img=paintLayer(()=>{sky(0,12,h,dim(h,.58));skyStars(721,silk(h),364)},1.5)
  if(skies.size>=2)skies.delete(skies.keys().next().value)
  skies.set(h,img)
  return img
}
export function equipmentScene(m,n){
  const h=forgeTone(m,n),hot=silk(h,.67),r=n/16
  const base=paintedSky(h)
  const sigil=n===0?null:!m?()=>{}:m.part==='shield'?shieldFx(n,h,hot):m.part==='weapon'?weaponFx(m.key,n,h,hot):gearFx(m.part,m.index,n,h,hot)
  const dial=n<4?null:paintLayer(()=>{
    const tune=.7+.02*n
    group(0,0,0,()=>{
      ring(94,h,.94);ring(75,alpha(h,.82),.82)
      etch(4+(n-3)*3,h)
      if(n>=7)ticks(96,124,hot,6)
      if(n>=13){
        const R=rng(522+(m?.id??0))
        for(let i=0;i<n;i++)group(0,0,TAU*i/n,()=>{
          arc(0,0,109,-1.58,-1.58+4.5/n,h,1.25)
          gem(0,-109,2.5,hot,2.1)
          line([3,-103,9,-113,16,-123-R()*12],alpha(h,.64),.67)
        })
      }
      if(n===16){
        ticks(116,192,h,5,6)
        ring(115,alpha(hot,.77))
        for(let i=0;i<8;i++)group(0,0,TAU*i/8,()=>{
          poly([0,-135,6,-111,0,-92,-6,-111],grad(0,-135,0,-94,hot,alpha(h,.29),alpha(hot,.13)),alpha(hot,.87),.76)
          gem(0,-111,3,hot,2.1)
        })
      }
    },tune)
  })
  return t=>{
    c.fillStyle='#060811';c.fillRect(-180,-cy,W,H)
    layer(base,.26+.67*r)
    if(!n)return
    const a=sin(1.54*t)
    glow(0,-7,95+47*r,h,.3+.52*r,100+24*r)
    glow(0,83,106,h,.61,12)
    if(dial)group(0,0,t*.099,()=>layer(dial,.28+r*.38))
    if(n>=7){
      for(const side of [-1,1]){
        const q=(t*.42+(side>0?.5:0))%1
        const x=(50+q*62)*side, y=-79+q*144
        beam(x,y,10*sin(q*PI),hot,.86,.94)
      }
    }
    const size=.56+.0275*n
    group(0,0,0,()=>sigil(t),size,size,.38+.62*r)
    if(n>=10){
      const count=n===16?3:2
      for(let i=0;i<count;i++){
        const q=(t*.19+i/count)%1
        orb(0,78,25+q*108,null,alpha(hot,sin(q*PI)*.6),.96,5+q*10)
      }
    }
    if(n>=13) {
      const R=rng(736+(m?.id??0))
      for(let i=0;i<3*(n-10);i++){
        const v=R(),x=(92+R()*70)*(i%2?-1:1)
        const q=(R()+t*(.1+v*.11))%1,y=113-q*234
        group(x,y,t+v*10,()=>gem(0,0,1.3+v*2,h,2.3),1,1,sin(PI*q))
      }
    }
    if(n===16){
      glow(0,85,110,h,.56,5)
      beam(0,84,17+3*a,hot,.95,.74)
    }
    dust(t,hot,9+n*7,0,(m?.id??0)+33)
  }
}
