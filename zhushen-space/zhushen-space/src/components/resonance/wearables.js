import { TAU, cos, sin, pow, abs, floor, PI, clamp, rng, alpha, dim, silk, paintLayer, layer, group, both, path, poly, line, arc, orb, ring, grad, glow, beam, gem, ticks } from './brush.js'
import { garmentMark, garmentMarks } from './motifs'
export function gearFx(part,index,n,h,hot){
  if(!n)return ()=>{}
  const p=n/16,e=Math.ceil(n/3)
  const pale=silk(hot,.85),gold=silk(hot,.32),shade=dim(h,.21)
  const f=.25+p*.6,j=index,count=2+e+(j%3)
  const crest=garmentMark(part,index)
  const metal=()=>grad(60,-85,142,80,h,pale,hot,shade,h,pale)
  function seal(x,y,r,a=0){
    group(x,y,a,()=>{
      glow(0,0,28,h,.55)
      orb(0,0,15,shade,gold,.94)
      if(e>=3)ring(18,alpha(h,.85),1)
      path(crest,null,pale,1.55)
    },r)
  }
  function blade(x,y,a,l,w){
    group(x,y,a,()=>{
      const shape=grad(0,0,0,-l,shade,h,hot,pale)
      poly([0,7,-w,-l*.35,0,-l,w,-l*.35],shape,gold,.6)
      poly([0,4,0,-l,w,-l*.35],grad(0,-l,0,4,hot,shade))
      line([0,5,0,-l],pale,.82)
    })
  }
  const level=clamp((n-1)/15),rx=97+level*16,ry=60+j*4
  // Each body part uses its own outside silhouette, leaving the wearable's art clear.
  const base=paintLayer(()=>both(()=>{
    const M=metal(),tint=alpha(h,.19),edge=alpha(gold,.68)
    if(part==='upper'){
      const lift=[85,67,74,93,100,65,61,80,97,86][j]
      const shield=[0,-106,53,-lift,124,-lift+8,116,22,87,73,0,123]
      poly(shield,tint,M,2.3)
      line([0,-100,53,7-lift,117,15-lift,109,19,82,68,0,116],pale)
      for(let i=0;i<count;i++){
        const u=lift-24-i*104/count,v=124-i*4
        blade(v,-u,.59+j*.036,17+e*3.6-i,5)
      }
      seal(114,1,1.1)
    }else if(part==='inner'){
      for(let i=0;i<count;i++){
        const points=[]
        for(let y=-115;y<=115;y+=4){
          const a=y*(.022+j*.0025)+i*TAU/count
          points.push(93+sin(a)*(13+e*4)*cos(y/89),y)
        }
        line(points,M,i%2?.68:1.5)
      }
      for(let i=-1;i<=1;i++)seal(95,i*75,.75)
    }else if(part==='lower'){
      for(let i=0;i<count;i++){
        const x=56+i*10,y=94-(i%3)*11,fold=[29,23,22,39,41,48,21,11,36,26][j]
        poly([x,-84+i*8,x+4,4,x+fold,y,x+14,54,x-1,66],tint,M,.9)
        gem(x+fold,y,2.4,hot,2.6)
      }
      seal(128,33,1)
    }else if(part==='head'){
      for(let i=0;i<count;i++){
        const u=(i+.5)*1.2/count,l=29+25*abs(sin(i*1.6+j))
        group(0,-2,u,()=>blade(0,-74,0,l,11))
      }
      path('M0-86Q93-98 139-14L103 61 84 71 95 17Q87-41 0-86Z',tint,M,1.65)
      path('M0-92Q95-104 147-14L120 50',null,pale)
      seal(123,-20,1.13)
    }else if(part==='shoulder'){
      const spread=[.5,.76,.91,.55,.47,.77,.48,.27,.32,.62][j]
      for(let i=0;i<count;i++){
        const x=162-i*4,y=-spread*100+i*154/count
        path('M31 23Q99 '+(y*.36)+' '+x+' '+y+'Q'+(x-22)+' '+(y+46)+' 47 '+(40+i*4)+'Z',grad(48,36,x,y,shade,h,shade,hot),gold,1.12)
        path('M47 23Q113 '+(y*.19)+' '+x+' '+y,null,pale,.89)
      }
      seal(99,6,1.06)
    }else if(part==='hands'){
      for(let i=0;i<count;i++){
        const a=i*1.9/count-.83+j*.018
        group(0,0,a,()=>blade(71,0,PI*.5,33+e*6+15*cos(j+i*5),6))
      }
      arc(0,0,94,-1.3,1.3,M,2)
      seal(101,0,1.1)
    }else if(part==='arms'){
      for(let i=0;i<e;i++){
        const x=87+i*9
        poly([x-15,-86+j*2,x+12,-45,x+14,41,x-11,88,x-14,67,x+4,34,x+1,-31],tint,M,1.25)
      }
      seal(111,0,1.44)
    }else if(part==='belt'){
      for(let i=0;i<e;i++){
        const a=i*.08-.15
        orb(0,0,122+i*7,null,M,1.3,35+j*2,a)
        blade(95,55+i*7,PI*.43,31+i*4,3)
      }
      line([64,0,166,0],gold,2)
      seal(126,0,1.2)
    }else if(part==='feet'){
      for(let i=0;i<count;i++){
        const x=164-i*7,y=26-j*9+i*17
        path('M26 84Q87 '+(77+i*6)+' '+x+' '+y+'Q110 '+(93+i*5)+' 26 84Z',M,edge)
      }
      orb(0,84,107,null,gold,1.22,24)
      seal(108,66,1)
    }else if(part==='accessory'){
      for(let i=0;i<e;i++){
        const a=i*.17-.5+j*.05
        orb(0,0,116+i*5,null,M,1,64,a)
        gem(109*cos(a),109*sin(a),4,hot,1.4)
      }
      seal(102,-12,1.24)
    }else if(part==='vehicle'){
      for(let i=0;i<count;i++){
        const x=68+i*8,y=103-i*4
        poly([x,-67,x+15,29,x+26,y,x+8,59],grad(x,-67,x+26,y,alpha(h,0),hot,h,alpha(h,0)))
        line([x,-67,x+15,29,x+26,y],M)
      }
      seal(107,-49,1.13)
    }
  }))
  const motif=garmentMarks[part][1][index]
  // A second motion is tied to the individual object's motif, independently of the slot.
  function accent(t){
    const r=rng(341+j)
    if(motif==='时'){
      group(0,0,-t*.14,()=>{
        ticks(119,60,hot,14,5)
        ring(120,alpha(h,.64))
        for(let v=0;v<12;v++) group(0,0,v*TAU/12,()=>gem(0,-133,2.2,hot,1.3))
      })
      for(const a of [-t*1.55,-t*.14]) group(0,0,a,()=>{blade(0,-54,0,74,4);beam(0,-128,8,gold)})
    }else if(motif==='机'||motif==='准'){
      both(()=>group(117,-23,t*(motif==='机'?.47:.19),()=>{
        const w=motif==='机'
        ring(34,hot,1.3);ring(41,h,w?3:1);ticks(39,w?14:32,gold,8,w?1:8)
        for(let u=0;u<(w?14:4);u++)group(0,0,u*TAU/(w?14:4),()=>{
          if(w)poly([-5,-39,-4,-47,4,-47,5,-39],gold)
          else line([0,-51,0,-22],hot,2.2)
        })
      }))
    }else if(motif==='羽'||motif==='风'||motif==='云'){
      both(()=>{for(let i=0;i<4;i++){
        const q=(t*.21+i*.25)%1
        const k=sin(q*PI),v=12+q*87
        path('M40 35Q127 '+v+' 167 '+(-110+v)+'Q128 '+(v+13)+' 40 35',grad(49,0,164,50,alpha(h,0),alpha(hot,k),alpha(h,0)))
        if(motif==='羽')group(52+99*q,43-q*q*134,1.3-q,()=>path(crest,null,alpha(pale,k),1.6),.94)
      }})
    }else if(motif==='月'||motif==='目'){
      group(0,-8,sin(t*.78)*.13,()=>{
        both(()=>path('M22-115Q190-59 86 88Q218-64 22-115Z',metal(),hot))
        if(motif==='目')both(()=>group(124,3,0,()=>{orb(0,0,11,h,pale,1.3,26);orb(0,0,4,shade,gold,.8,19)},1,.7+.25*cos(t*1.25)))
      })
    }else if(motif==='链'||motif==='环'){
      both(()=>{for(let u=0;u<13;u++){
        const a=(u/13+t*.09)%1,x=76+62*sin(PI*a),y=208*a-104
        const k=sin(PI*a)
        orb(x,y,3+3*abs(cos(8*a*PI)),null,alpha(pale,k),1.5,12,a-.5)
      }})
    }else if(motif==='爪'||motif==='电'){
      both(()=>{
        if(motif==='电'){
          const R=rng(21+floor(t*6)),pts=[]
          for(let i=0;i<11;i++)pts.push(77+R()*53+i*2,-106+21*i)
          line(pts,alpha(h,.34),6);line(pts,pale,1)
        }else for(let i=0;i<3;i++)group(21*i-23,0,.14,()=>path('M74 110Q134-8 130-96Q153-4 74 110Z',metal(),pale,.55))
      })
    }else if(motif==='峰'||motif==='堡'||motif==='冠'){
      both(()=>{for(let i=0;i<5;i++){
        const x=83+17*i,y=20+i*10-21*cos(i*2.8+t)
        const h1=motif==='峰'?88+r()*65:123-i*15
        const shape=motif==='堡'?[-7,1,-7,-h1,-3,-h1,-3,-h1+6,3,-h1+6,3,-h1,7,-h1,7,1]:[-12,0,0,-h1,12,0]
        group(x,y,0,()=>{
          poly(shape,grad(0,0,0,-h1,alpha(h,0),alpha(h,.34),hot),alpha(gold,.65),.8)
          if(motif==='冠')gem(0,-h1,4,hot,2)
        })
      }})
    }else{
      for(let i=0;i<20;i++) {
        const u=(t*(.08+r()*.11)+r())%1,k=sin(PI*u)
        const x=(i%2?1:-1)*(65+r()*86+sin(7*u)*11),fall='雪水花'.includes(motif),y=(u-.5)*(fall?217:-217)
        const a='箭火'.includes(motif)?0:(.5-u)*2.4
        group(x,y,a,()=>{
          glow(0,0,18,h,k*.84)
          path(crest,alpha(h,.35*k),alpha(pale,k),1.65)
          if('星箭火'.includes(motif))line([0,9,0,39],grad(0,9,0,39,hot,alpha(h,0)),1.3)
        },.38+r()*.43)
      }
    }
  }
  return t=>{
    const pulse=sin(t*1.66+j),air=part==='shoulder'||part==='feet'
    if(n>=7)group(0,0,0,()=>accent(t),1,1,.24+(n-7)*.064)
    group(0,0,0,()=>layer(base),.87+.13*p+.015*pulse,.84+.16*p+(air?.047:.009)*pulse,f*.88)
    both(()=>{
      for(let i=0;i<e;i++){
        const u=(i/e+t*(.16+.012*j))%1,a=PI*u,k=sin(a)
        let x=rx,y=110-u*220
        if(part==='upper'){x=119-38*pow(abs(cos(a)),4);y=90-179*u}
        if(part==='inner')x=95+sin(y*(.022+j*.0025)+t*2)*(12+e*4)
        if(part==='lower'){y=-94+204*u;x=70+j*2+u*u*51}
        if(part==='head'){x=136*cos(a*.52);y=-112*sin(a*.6)}
        if(part==='shoulder'){x=60+105*u;y=34+(-90+20*sin(j+i))*u*u}
        if(part==='hands'){x=77+u*76;y=(55+i*6)*cos(i*3.9+t*.87)*u}
        if(part==='arms'){x=104+31*sin(a*2);y=ry*cos(a*2)}
        if(part==='belt'){x=145*abs(cos(a));y=46*sin(a*2+t*.33)}
        if(part==='feet'){x=48+113*u;y=93-(35+j*6)*u*u}
        if(part==='accessory'){x=137*cos(a*2);y=ry*sin(a*2)}
        if(part==='vehicle'){x=75+67*u;y=u*215-103}
        beam(x,y,3+k*9,hot,k*f,1.2)
        if(e>=3)group(x,y,a*.7,()=>path(crest,null,alpha(pale,k),2),.3+.13*k)
      }
      if(n>=13){
        const a=t*.49+j
        for(let i=0;i<n-12;i++){
          const x=135+16*cos(a+i),y=103*sin(a+1.65*i)
          gem(x,y,2+p,hot,2.1)
          if(n===16)beam(x,y,9,hot,.8,.53)
        }
      }
    })
  }
}
