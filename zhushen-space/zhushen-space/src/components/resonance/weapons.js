import { TAU, cos, sin, atan2, floor, PI, rng, alpha, dim, silk, c, group, both, path, poly, line, arc, orb, ring, grad, rad, glow, gem, ticks, etch } from './brush.js'

export function weaponFx(key,n,h,hot) {
  if(!n)return ()=>{}
  const u=n/16,k=floor(n/4),e=silk(hot,.84),d=dim(h,.28),f=alpha(h,.36),a=alpha(h,0)
  const each=(m,fn)=>{for(let i=0;i<m;i++)fn(i,i/m)}
  const phase=x=>x-floor(x), pulse=x=>sin(PI*phase(x))
  const alloy=(x,y,v,w)=>grad(x,y,v,w,d,h,hot,e,h,d,hot)
  function flash(x,y,r,b=1){
    if(k>1)glow(x,y,2*r,hot,.56*b)
    group(x,y,0,()=>path('M-1 0L-.12-.11 0-.8 .12-.11 1 0 .12 .11 0 .8 -.12 .11Z',e),r,r,b)
  }
  // A local +X axis lets blades, bolts and trails share an illuminated cutting edge.
  function ray(x,y,l,w,b=1){
    poly([x-l,y,x-l*.18,y-w,x,y,x-l*.18,y+w],grad(x-l,y,x,y,a,h,e))
    line([x-l*.72,y,x,y],alpha(e,.82*b),.5+w*.18)
    if(k>2)glow(x-15,y,26,hot,.34,3)
  }
  function tip(x,y,w=1){
    group(x,y,0,()=>{
      path('M-21-6L0 0 -21 6 -15 0Z',alloy(-14,-6,-14,6),hot)
      line([-26,0,0,0],e,1)
    },w)
  }
  function cut(t,angle,w){
    const s=phase(t),v=pulse(t)**5
    group(0,0,angle,()=>{
      const l=169,b=w*(.44+v)
      glow(0,0,169,h,.54,b*4)
      poly([-l,0,-25,-b,l,0,30,b],grad(-l,0,l,0,h,e,hot,e,h))
      line([-l,0,l,0],e,1)
      if(k)both(()=>line([-66,4+b,155,1+b],alpha(hot,.72),.8))
      if(k>1)both(()=>flash(72+s*96,0,9+k*2,pulse(s)))
    })
  }
  function bolt(x,y,z){
    ray(x,y,68*z,1.8*z)
    tip(x,y,z)
    if(k>1)for(let j=0;j<3;j++)line([x-40-j*4,y-4,x-35-j*4,y,x-40-j*4,y+4],hot)
  }
  function quake(t){
    each(2+k,(_,p)=>{
      let v=phase(t+p)
      orb(0,69,64+106*v,null,alpha(hot,pulse(v)),1.6,8+40*v)
    })
  }
  const effects={
    sword:t=>both(()=>{
      each(3+k,(i,p)=>{
        const b=.5+.5*sin(t*2.2-i),l=117+22*sin(p*PI)+11*b
        group(0,0,-.72+1.39*p,()=>{
          ray(l,0,98,3+k)
          poly([l-55,0,l-22,-4,l,0,l-22,4],alloy(0,-4,0,4),hot)
          if(k)line([l-45,-10,l-49,0,l-45,10],hot,1.5)
          flash(l,0,5+k,b)
        })
      })
    }),
    greatsword:t=>both(()=>{
      let q=phase(t*.74),v=(1-q)**4,R=rng(112)
      group(0,19*v,0,()=>{
        path('M33 30L84-104 107-39 96-20 148-43 127 12 159 46 82 87Z',alloy(60,-40,141,31),hot)
        path('M45 34L84-104 86-8 142-39 95 20 155 43 74 44Z',d,h)
        line([73,58,100,14,112,23,140,-27],e,1.8)
      })
      each(5+3*k,()=>{
        let x=80+R()*73,b=R()*6+2,y=72-(R()*114+69)*pulse(q)
        poly([x,y,x+b,y-b*1.9,x-b,y-4,x-3,y+9],d,hot)
      })
      flash(112,73,10+13*v)
    }),
    katana:t=>{
      const v=phase(t*.55)
      group(0,0,-.47,()=>{
        const y=8+v*32
        path('M-169 8Q-8 '+(-y)+' 173-12Q0 -4 -169 8Z',grad(0,-30,0,10,e,h,a))
        if(k>1)arc(0,0,112,3.2,5.95,alpha(hot,.66))
        if(k>2)arc(0,0,116,.1,2.74,h)
      })
      cut(v,-.47,2+4*u)
      flash(-145+290*v,74-148*v,20,pulse(v))
    },
    scimitar:t=>group(0,0,t*.7,()=>both(()=>{
      path('M7-116C154-109 150 88 1 114C115 65 131-40 7-116Z',alloy(77,-92,100,94),e)
      if(k)arc(0,0,120,-1.23,1.44,hot,1)
      if(k>1)arc(0,0,123,-.86,.8,h,2.6)
      flash(118*cos(t),118*sin(t),7+k)
    })),
    dagger:t=>both(side=>each(3+k,(i,p)=>{
      let v=phase(t*.62+p+side*.14)
      group(83+(i*23)%64,-102+202*v,1.96,()=>{
        ray(0,0,42,3)
        path('M14 0L-8-6 -18-4 -26 0 -18 4 -8 6Z',alloy(0,-6,0,6),e)
        line([-16,-9,-21,0,-16,9],hot,1.3)
        if(k>1)flash(14,0,9)
      },1,1,pulse(v))
    })),
    twin:t=>{
      cut(t*.68,-.64,3+k)
      cut(t*.68+.5,.64,3+k)
      if(k)both(()=>path('M80-85Q194 0 80 85Q224 0 80-85Z',grad(80,0,150,0,a,hot,e)))
    },
    rapier:t=>both(()=>{
      each(4+2*k,(i,p)=>{
        const b=phase(p+t*1.1),x=88+72*b,y=95*cos(i*2.4)
        group(x,y,atan2(y,x),()=>ray(0,0,106,1+k*.24))
        flash(x,y,7,pulse(b))
      })
      group(116,0,-t*.6,()=>each(5+k,(_,p)=>group(0,0,p*TAU,()=>{
        path('M0 0Q-8-19 14-35Q33-6 0 0Z',f,hot)
      })))
    }),
    gunblade:t=>{
      cut(t*.86,-.69,5)
      both(()=>group(0,0,.28,()=>{
        each(3+k,(i,p)=>{
          const v=phase(t*1.5+p)
          ray(89+71*v,-26+47*p,80,2+u)
          if(k>1)flash(89+71*v,-26+47*p,8,pulse(v))
        })
        path('M54-18L115-35 98-9 151 1 96 12 131 35 53 19Z',grad(60,0,155,0,e,hot,h,a))
      }))
    },
    claw:t=>both(()=>each(3,i=>{
      const v=phase(t*.68-i*.09)
      group(19*i-6,9*sin(t*3-i),0,()=>{
        path('M57 100Q144 26 124-116Q120-18 57 100Z',alloy(90,95,116,-91),e)
        path('M58 99Q127 21 124-116Q132-2 58 99Z',d)
        if(k)path('M58 104Q149 24 129-110',null,hot)
        flash(124+7*v-74*v*v,-116+216*v,7+2*k,pulse(v))
      })
    })),
    axe:t=>both(()=>group(0,0,.37*sin(2*t),()=>{
      path('M79-91Q169 0 79 91L139 67Q200 0 139-67Z',alloy(89,-60,147,75),e)
      path('M119-74Q204 0 119 74Q178 0 119-74Z',hot,e)
      if(k)path('M56-45L121 0 56 45 144 0Z',d,hot)
      if(k>1)gem(143,0,6,hot,2.5)
      flash(163,0,11)
    })),
    hammer:t=>{
      quake(t*.69)
      both(()=>{
        const R=rng(34+floor(t*6)),p=[120,-117]
        each(10,i=>p.push(94+R()*55,-98+19*i))
        line(p,f,6+k)
        line(p,e,1+k*.23)
        if(k>1)line([p[8],p[9],158,2,147,26,164,57],hot,1.5)
        flash(p[20],73,11+k*2)
      })
    },
    scythe:t=>both(()=>{
      path('M-9-107C146-126 190-22 95 102C160-26 116-71-9-107Z',alloy(80,-112,114,93),hot)
      each(4+k,(i,p)=>{
        let b=phase(p+t*.29),x=86+66*sin(PI*b),y=99-196*b
        group(x,y,.78-b*1.6,()=>{
          path('M0-6Q15-1 0 26Q2 12-4 6Q-11-3 0-6Z',grad(0,-5,0,23,e,h,a))
          flash(0,-3,7)
        },1,1,pulse(b))
      })
    }),
    lance:t=>group(0,0,-.22,()=>{
      each(3+2*k,(_,p)=>{
        let v=phase(t*.59+p)
        orb(314*v-157,0,8+9*v,null,alpha(hot,pulse(v)),1.5,42+60*v)
      })
      ray(151,0,310,5+k)
      tip(151,0,2)
      flash(151,0,10+7*pulse(t))
      if(k>1)line([-140,-21,150,0,-140,21],hot,1)
    }),
    halberd:t=>both(()=>group(104+sin(t*2)*7,1,0,()=>{
      path('M-3 111L-5-38 -41-71 -44-91 -22-74 -27-73 -6-56 0-122 6-56 27-73 22-74 44-91 41-71 5-38 3 111Z',alloy(-9,0,9,0),hot)
      if(k)gem(0,-45,7,hot,2.2)
      each(2+k,(i,p)=>flash(0,100-212*phase(t*.43+p),10))
    })),
    chain:t=>both(()=>{
      each(14+2*k,(i,p)=>{
        let b=phase(t*.15+p),x=147*cos(PI*b),y=87*sin(PI*b)-53*cos(t*.97)
        orb(x,y,12,null,i%2?hot:h,2.6,i%2?3:7,atan2(87*cos(b*PI),-147*sin(b*PI)))
      })
      group(144,-53*cos(t*.97),t,()=>{
        each(6+k,(_,p)=>group(0,0,p*TAU,()=>tip(24,0,.83)))
        orb(0,0,14,alloy(-8,-8,9,9),e)
        gem(0,0,7,hot,1.5)
      })
    }),
    bow:t=>each(8+3*k,(i,p)=>{
      const b=phase(t*.65+p),x=(i*67)%264-97-61*b
      group(x,b*207-95,1.86,()=>{bolt(0,0,1);flash(0,0,10)},1,1,pulse(b))
    }),
    crossbow:t=>both(()=>{
      path('M81-94L111-48 96-33 96 33 111 48 81 94 124 48 111 29 111-29 124-48Z',alloy(90,-90,119,78),hot)
      each(3+k,(i,p)=>{
        const v=phase(t*1.06+i*.06)
        bolt(93+72*v,(p-.5)*118+5,1.04)
      })
    }),
    gun:t=>each(7+3*k,(i,p)=>{
      const b=phase(t*1.52+p),x=299*b-144,y=(i*43)%150-70-x*.26
      group(x,y,-.255,()=>{ray(0,0,77,1.9);flash(0,0,5)},1,1,pulse(b))
    }),
    pistol:t=>both(side=>{
      const points=[26,77,137,-82,157,37,45,-57]
      line(points,f,2)
      each(3,(i,p)=>{
        let b=phase(t*.78+p+side*.12)*3,j=2*floor(b)
        let x=points[j],y=points[j+1],dx=points[j+2]-x,dy=points[j+3]-y
        group(x+dx*phase(b),y+dy*phase(b),atan2(dy,dx),()=>ray(0,0,44,2+u))
        if(i<2){
          orb(points[2+i*2],points[3+i*2],7+k,null,hot)
          flash(points[2+i*2],points[3+i*2],8+k*pulse(t))
        }
      })
    }),
    revolver:t=>{
      const r=t*.78,b=phase(r)
      group(0,0,(floor(r)+1-(1-b)**7)*PI/3,()=>{
        ring(103,h,2)
        each(6,(_,p)=>group(0,0,p*TAU,()=>{
          orb(103,0,18,d,e,1.3)
          orb(103,0,14,alloy(90,-8,112,7),hot)
          orb(103,0,8,d,e)
          if(k>1)gem(103,0,4,hot,1.4)
        }))
      })
      flash(103,0,16+k*3,pulse(r))
    },
    sniper:t=>{
      const x=107+16*cos(t),y=44*sin(t*.85)
      both(()=>group(x,y,0,()=>{
        line([-57,0,48,0],e);line([0,-58,0,58],e)
        ring(38,hot,1.5);ring(17,h)
        if(k)ticks(40,32,h,7)
        if(k>1)ring(54-15*pulse(t),hot)
        gem(0,0,4,hot)
        flash(0,0,11,pulse(t)**4)
      }))
    },
    shotgun:t=>both(()=>{
      const v=phase(t*.91)
      each(9+4*k,(i,p)=>{
        const b=phase(v+.1*sin(i)),x=65+(93+sin(29*i)*11)*b,y=(p-.5)*215*b
        group(x,y,atan2(y,x-52),()=>{ray(0,0,43,2);orb(0,0,2.3,e)},1,1,pulse(b))
      })
      path('M61 0L146 97 131 0 146-97Z',grad(61,0,146,0,hot,a))
    }),
    heavy:t=>both(()=>{
      const b=pulse(.74*t)**5
      glow(100,0,68,hot,.9,33+b*26)
      ray(164,0,148,9+b*11)
      each(3+k,(_,p)=>{
        let v=phase(t*.74+p)
        orb(74+68*v,0,8+15*v,null,alpha(hot,pulse(v)),4,26+79*v)
      })
      flash(135,0,13+b*16)
    }),
    staff:t=>group(0,0,t*.25,()=>{
      ring(114,hot);ring(109,h,2)
      each(2,i=>group(0,0,i*PI/3,()=>poly([0,-108,93,54,-93,54],alpha(h,.07),e,1.25)))
      each(6,(_,p)=>group(0,0,p*TAU,()=>{
        orb(0,-109,12,d,hot)
        gem(0,-109,5,hot,2)
        flash(0,-109,12,pulse(t*.4+p))
      }))
      if(k>1)group(0,0,-t*.7,()=>{ticks(115,120,h,7);etch(36,hot)})
    }),
    wand:t=>both(side=>{
      let prev
      each(5+2*k,(i,p)=>{
        const x=108+44*sin(i*2.4+side*t*.4),y=103*cos(PI*p)
        if(i)line([...prev,x,y],hot,1)
        prev=[x,y]
        const b=pulse(p+t*.35)**4
        flash(x,y,6+14*b)
        if(k>1)orb(x,y,5+b*9,null,alpha(hot,b))
      })
    }),
    orb:t=>each(2+k,(i,p)=>{
      const r=149-i*4,l=31+7*i,b=p*TAU+t*(.83+i*.07)
      group(0,0,(p-.44)*1.54+.11*cos(t),()=>{
        orb(0,0,r,null,i%2?h:hot,1.15,l)
        const x=r*cos(b),y=l*sin(b)
        orb(x,y,7,rad(x-3,y-3,12,e,hot,h,d),e)
        flash(x-3,y-3,7)
      })
    }),
    chakram:t=>group(0,0,-t*.87,()=>{
      ring(99,e,2);ring(93,h,4)
      const m=8+2*k
      each(m,(i,p)=>group(0,0,TAU*p,()=>{
        path('M0-98Q26-121 61-111Q31-109 23-88Z',alloy(0,-94,35,-114),hot)
        if(k>1&&i%2===0)flash(61,-111,10)
      }))
    }),
    fan:t=>both(()=>{
      const b=.94+.06*sin(t*1.34)
      each(6+k,(i,p)=>{
        const r=145-i*1.33
        group(0,38,(.14+p*1.46)*b,()=>{
          poly([0,0,-11,-r+28,0,-r,11,-r+28],alloy(-12,0,12,0),hot)
          line([0,0,0,-r],e)
          if(k)gem(0,-r+17,4,h,2)
          flash(0,-r,8,pulse(t*.39+p))
        })
      })
    })
  }
  const draw=effects[key]
  return t=>{
    if(!draw)return
    c.save()
    c.beginPath();c.rect(-174,-129,348,258);c.clip()
    group(0,0,0,()=>draw(t*(.77+.23*u)),.85+.15*u,.89+.11*u,.34+.66*u)
    c.restore()
  }
}
