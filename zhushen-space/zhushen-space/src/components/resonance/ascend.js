import { TAU, cos, sin, abs, max, min, floor, PI, rng, alpha, dim, silk, c, paintLayer, layer, group, both, path, poly, line, arc, orb, ring, grad, rad, glow, beam, gem, skyStars, sky, ticks, dust, strand } from './brush.js'
import { tierColor, tierTrim } from './palette'
export function city(n,h,g){
  const R=rng(300+floor(n/3))
  for(let k=0;k<3;k++){
    const far=dim(h,.21-k*.075)
    for(let x=-193;x<190;x+=R()*14+4){
      const m=abs(x)/170,top=54+25*k-m*(39+R()*66+n*3)
      const w=R()*13+5,v=R()*30+5
      if(m<.22)continue
      poly([x-w,165,x-w,top+v*.9,x-w*.42,top+v*.78,x-w*.3,top+v*.32,x,top,x+w*.25,top+v*.3,x+w*.37,top+v,x+w,top+v*.8,x+w,165],far)
      if(n>3){
        line([x,top-7,x,top+8],alpha(h,.5),.6)
        line([x,top,x+Math.sign(-x)*w*.46,top+v,x+Math.sign(-x)*w*.46,top+v+27],alpha(h,.7),.65)
        for(let j=0;j<7;j++){
          const y=top+v+5+R()*75,x1=x+R()*6-3
          line([x1,y,x1,y+3.2*R()],alpha(R()>.6?g:h,R()*.68),.8)
        }
      }
    }
    if(k<2)glow(0,60,230,h,.29,47)
  }
}
function spire(x,y,w,angle,h,g,variant=0) {
  group(x,y,angle,()=>{
    let width=w*1.6
    const m=grad(-w,0,w,0,g,dim(h,.4),'#0d1327','#01040d',dim(h,.25))
    poly([-w,169,-w,28,-w*.47,15,0,-24,w*.42,11,w,23,w,169],m,alpha(h,.72))
    poly([-w,29,0,-24,-w*.2,38,-w*.56,55],grad(0,-24,0,50,g,dim(h,.24),g))
    line([0,-24,0,-39],alpha(g,.69))
    for(let i=0;i<4;i++){
      const a=width-i*1.3,b=30+i*25
      poly([-a,b-10,-a*.8,b+9,0,b+15,a*.8,b+9,a,b-10,0,b+8],m,g,.54)
      line([-a,b-10,-a,b-24],h,.54)
    }
    line([-w,32,-w,159],g,1.1)
    line([-w*.6,48,-w*.6,169],alpha(g,.58))
    if(variant)beam(0,-23,5,g,.9,2)
    gem(0,24,w*.35,g,2.4)
  })
}
function astralDial(n,h,g){
  let pale=silk(g,.5)
  if(n<=9){
    const size=24+n*5
    for(let i=0;i<n;i++)group(0,0,(i-(n-1)*.5)*TAU/max(9,n),()=>{
      arc(0,0,size,-1.83,-1.31,g,1.45)
      gem(0,-size,3.2,g,2.75)
      line([0,-size-7,0,-size-15],g,.6)
    })
    if(n>2){ring(size-6,alpha(g,.76));ticks(size+2,12*n,h,3)}
    if(n>5){ring(size+9,alpha(g,.6));ticks(size+12,150,g,4)}
    if(n===9)ring(87,h,1.3)
    return
  }
  let count=[0,0,0,0,0,0,0,0,0,0,8,12,6,9,12][n]
  ring(62,g);ring(67,alpha(g,.8),.6)
  ticks(63,count*10,alpha(g,.82),3)
  for(let i=0;i<count;i++)group(0,0,i*TAU/count,()=>{
    const rad=i%2===0?101:89
    arc(0,0,76,-PI*.5-2.82/count,-PI*.5+2.82/count,pale,.65)
    poly([-11,-71,0,-rad,11,-71,0,-78],grad(0,-71,0,-rad,alpha(h,.06),alpha(g,.5)),g,.62)
    line([0,-68,0,-rad-8],pale,.7);gem(0,-76,2.7,g,2)
    if(n>=11){
      orb(0,-rad-9,1.25,g)
      arc(0,0,92,-PI*.5+.06,-PI*.5+TAU/count-.06,g,.86)
    }
    if(n>=12)poly([0,-110,-7,-80,0,-85,7,-80],alpha(g,.23),alpha(g,.64))
  })
  if(n>=13){ticks(98,168,g,4);ring(96,alpha(g,.7))}
  if(n===14){ring(110,alpha(g,.52));ticks(111,360,alpha(g,.78),5,10)}
}
function stairway(n,h,g){
  const R=rng(89)
  const N=n<=9?n:10+(n-10)*2
  // Broken, perspective-cut slabs gain height one tier at a time.
  const height=n<10?n*9.5:103
  const y0=109-height,far=15+(10-min(10,n))*5
  for(let i=0;i<=N;i++){
    const k=i/(N+1),v=(i+1)/(N+1)
    const y=y0+height*(k*.24+.76*k*k),y1=y0+height*(v*.24+.76*v*v)
    const w=far+(104-far)*k,w1=far+(104.4-far)*v
    const top=y+(y1-y)*.42
    poly([-w,y,w,y,w1,top,-w1,top],grad(-w,y,w,top,dim(h,.14),h,silk(g),h,dim(h,.14)))
    poly([-w1,top,w1,top,w1,y1,-w1,y1],grad(0,top,0,y1,dim(h,.43),'#0b1525','#030815'))
    line([-w1,top,w1,top],alpha(g,.65),.8)
    if(i%2===0)both(()=>{gem(w1,top,1.25,g,1.2);glow(w1,top,7,h,.63)})
    for(let j=0;j<18;j++){const x=2*(R()-.5)*w;line([x,top,x+R()*4-2,y1],alpha(h,.38*R()),.7)}
  }
  both(()=>{
    const x=far+8
    for(let i=0;i<=N;i++){
      const a=i/(N+1),u=x+(106-x)*a,b=y0+height*(a*.24+.76*a*a)
      if(i%3===0){
        const v=4+8*a
        poly([u-v*.31,b,u-v*.4,b-v*2.7,u,b-v*4,u+v*.61,b-v*2,u+v*.6,b+v*.3],grad(u-v*.3,b,u+v*.54,b,g,dim(h,.24),'#040813'),alpha(g,.58),.45)
        beam(u,b-v*3,2+v*.29,g,.9,1.65)
      }
      gem(u,b,1.3,g,1.55)
    }
    path('M'+x+' '+y0+'Q'+((x+108)/2)+' '+(y0+height*.12)+' 108 109',null,alpha(g,.8),.94)
  })
  if(n>5) {
    for(let i=0;i<4;i++){
      const u=4+i*11
      glow(0,104+u,168,h,.29,10+i*4)
      both(()=>line([37+u,105,51+u*1.6,128,59+u*2,165],alpha(g,.56),.74))
    }
  }
  return y0
}
function pilgrim(t,y,s,g){
  group(0,y,0,()=>{
    const ink='#050816'
    const k=sin(t*2.7)*3
    path('M-2-30Q-8-26-8-17L-11-8-8-9-10-3-4-6-1-18 1-17 6-5 13-6 11-12 17-9Q12-17 8-25L4-29Z',ink)
    path('M-4-30Q-1-27 4-30L5-21Q11-17 16-8Q12-10 8-8L4-17Z',dim(g,.2))
    path('M3-28Q10-26 16 '+(-28+k)+'Q23 '+(-32+k)+' 30 -28Q21 '+(-30+k)+' 17 -25Q10-21 3-25Z',dim(g,.28),alpha(g,.6),.65)
    path('M-4-28 -6-33 -4-32 -5-36 -2-35 2-38 2-36 5-36 4-32 2-28 7-27 9-22 4-24 3-18 8-1 10 0 5 0 0-13 -4-1 -3 0 -8 0 -7-4 -5-18 -7-23 -9-22 -7-27Z',ink)
    line([-9,-23,-7,-27,-3,-28,-5,-35],g,.8)
    line([-5,-21,-15,1],ink,1.7)
    line([-6,-20,-16,1],g,.56)
  },s)
}
function summit(n,h,g) {
  const R=rng(64)
  both(()=>{
    for(let j=0;j<4;j++) {
      const xy=[]
      let v=33+j*24
      for(let x=31+j*14;x<220;x+=2) {
        v+=R()*11-6.2
        xy.push(x,v-35*abs(sin((x-28-j*16)*.031))-R()*7)
      }
      poly([...xy,222,145,xy[0],145],grad(20,0,162,0,dim(h,.25),'#030615',dim(h,.13)),alpha(g,.42))
      for(let i=0;i<xy.length-2;i+=2)line([xy[i],xy[i+1],xy[i]-R()*12,xy[i+1]+R()*62],alpha(h,R()*.5),.95)
    }
    if(n===13)strand([17,52,69,1,159,-115],h,R,39)
  })
}
function lightning(t,h,g,scale){
  const R=rng(941+floor(t*4))
  for(let j=0;j<6;j++)group(0,-26,TAU*j/6+t*.12,()=>{
    const coords=[]
    for(let i=0;i<12;i++)coords.push(i*11+18,12*sin(i*1.18)+R()*17)
    const k=.48+.42*sin(j+t*4.7)
    line(coords,alpha(h,k*.63),4);line(coords,alpha(g,k),1.22)
    line([...coords.slice(10,12),85,21,101,19,117,44],alpha(g,k),.8)
  },scale)
}
export function ascend(n){
  const h=tierColor[n],g=tierTrim[n],up=n>=10,sz=n<10?n*3+9:41+(n-10)*3
  const Y=n<10?10-n*4:-24
  let y0=0
  const back=paintLayer(()=>{
    sky(1,n,h,n===14?'#ffe5a2':g)
    skyStars(245,h,190+n*33)
    const R=rng(268)
    group(0,Y,0,()=>{
      c.globalCompositeOperation='lighter'
      for(let i=0;i<32+n*6;i++){
        const a=R()*TAU,ww=R()**2*39+1,l=R()*139+70
        group(0,0,a,()=>poly([0,0,-ww*.33,-l,ww*.67,-l],grad(0,0,0,-l,alpha(h,R()*.16+.05),alpha(g,0))))
      }
      glow(0,0,sz*2.65,h,.83,sz*2.5)
      glow(0,0,sz*1.75,g,.78)
    })
    if(n===11||n===13)summit(n,h,g)
    else if(n>=2)city(n,h,g)
    for(let i=0;i<4+n;i++){
      let x=R()*340-170
      if(abs(x)<25)continue
      const y=R()*180-165
      line([x,y,x,y+R()*135+15],grad(x,y,x,y+105,alpha(h,0),alpha(g,.6),alpha(h,0)),R()*.8+.32)
      gem(x,y+45,1+R()*1.5,g,2.3)
    }
  },1.5)
  const dial=paintLayer(()=>astralDial(n,h,g))
  const gate=paintLayer(()=>{
    group(0,Y,0,()=>{
      if(n<4){
        gem(0,0,sz*.45,h,1.75);gem(0,0,sz*.33,g,1.8)
      }else if(n<7){
        orb(0,0,sz,rad(0,0,sz,'#fcffff',silk(h),h),g,1.2)
        if(n<6)orb(8,-5,sz*.94,dim(h,.23))
      }else{
        const dark=n===11||n===9||n===13
        orb(0,0,sz,rad(0,sz*.48,sz*1.5,dark?dim(h,.58):silk(g,.77),dim(h,dark?.11:.54),dim(h,.09)),silk(g),1.8)
        ring(sz+3,g,.7)
        if(n>=10){
          both(()=>{path('M3-48Q28-15 9 28L0 49Z',grad(0,-47,0,32,alpha(g,.09),alpha(g,.88),alpha(h,.17)))})
          if(n===12||n===13){
            both(()=>path('M0-60 14-28 7-22 19-8 3 29 7-5 0-12Z',silk(h,.91)))
          }
        }
      }
      if(n>=5&&![9,10,11,12,13].includes(n))both(()=>{
        const d=sz*.96
        path('M'+d+' 67V-10Q'+d+' -34 0 '+(-sz-15)+'Q'+(d+12)+' -36 '+(d+9)+' -10V53Z',grad(d,0,d+10,0,g,dim(h,.2),'#081322'),g,.9)
      })
      if(n>=10){
        for(let i=0;i<11;i++)group(0,0,TAU*(i-5)/18,()=>{
          gem(0,-sz-5,i===5?5:2.1,g,i===5?4:1.8)
        })
      }
      if(n>=7){
        const f=grad(0,-132,0,80,alpha(g,0),silk(g),silk(g),alpha(g,0))
        poly([0,-152,3,0,0,82,-3,0],f)
        glow(0,0,14,g,.72,141)
      }
    })
    if(n>=3&&![9,10,11,12,13].includes(n))both(()=>{
      for(let i=0;i<min(3,floor((n+1)/3));i++){
        const y=15+2*i*i-9*i-max(0,n-5)*6
        spire(66+30*i,y-abs(sin(i*2))*19,4+2.1*i,n===12||n===13?.18+.035*i:.028*i,h,g,n>=8)
      }
    })
    glow(0,22,188,h,.75,51)
    y0=stairway(n,h,g)
    if(n>3&&![10,11,13].includes(n))both(()=>{
      spire(149,9,10,.08,h,g,true)
      spire(122,45,6,.12,h,g)
    })
    glow(0,y0-3,71,g,.94,39)
  })
  return function(t){
    layer(back)
    const scale=n===10?.83:n===12?1.14:1
    group(0,Y,n<10?0:t*(n===14?.049:.096),()=>layer(dial,.95),scale)
    if(n>=4)both(()=>{
      const R=rng(93)
      for(let i=0;i<n*2;i++){
        let x=42+R()*122,z=R(),y=80-((z+t*(.035+R()*.048))%1)*230
        group(x,y,z*PI+t*.38,()=>{gem(0,0,1+R()*3,dim(h,.42),1.68);line([0,-3,-2,0],g,.72)})
      }
    })
    layer(gate)
    c.save();c.globalCompositeOperation='lighter'
    const pulse=.72+.19*sin(t*1.7)
    if(n===10||n===11) {
      if(n===10)glow(0,Y,83,h,.85)
      for(let j=0;j<40;j++)group(0,Y,j*TAU/40+t*.044,()=>{
        const v=96+cos(j*7.11+t)*46
        poly([-3,-sz,0,-v,3,-sz],grad(0,-sz,0,-v,alpha(g,.75),alpha(g,0)))
      })
    }
    if(n===12||n===13)lightning(t,h,g,n===12?1.12:.87)
    if(n!==9&&n!==11)beam(0,Y,sz*(n===14?.42:.25)+4,g,pulse,1.28)
    if(n>5){
      glow(0,Y,90,g,pulse*.4,3)
      beam(0,Y-sz,n>9?22:13,g,pulse,.54)
      for(let i=0;i<(up?5:2);i++){
        const p=(t*.18+i*.2)%1
        beam((i-2)*6,Y+41-p*115,4+3*sin(p*PI),h,sin(p*PI),2.8)
      }
    }
    const q=(t*.33)%1
    glow(0,107-q*(107-y0),93-62*q,silk(h),sin(q*PI)*.76,4)
    c.restore()
    if(n===9||n===11) {
      orb(0,Y,sz-3,rad(0,Y,sz,'#030511','#060519',dim(h,.13),dim(h,.35)),g,1.2)
      beam(0,Y+sz-4,20,g,.91,.7)
      glow(0,Y+sz-4,95,g,.9,6)
    }
    const height=n<10?y0+6:57
    glow(0,height-16,53,g,.64,31)
    orb(0,height,19,'#03091d99',null,0,1.7)
    pilgrim(t,height,n<10?.98:.99,g)
    dust(t,g,16+n*6,1,21)
  }
}
