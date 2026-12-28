import { TAU, cos, sin, pow, abs, exp, PI, rng, blend, alpha, dim, silk, cy, c, paintLayer, layer, group, both, path, poly, line, arc, orb, ring, grad, rad, glow, beam, gem, skyStars, sky, ticks, dust } from './brush.js'
import { bioIcon } from './bioIcon'
import { city } from './ascend.js'
import { bioColor, bioLight } from './palette'
function planet(x,y,r,h,theta,shine=1){
  group(x,y,theta,()=>{
    glow(0,0,r*1.55,h,.39*shine)
    orb(0,0,r,rad(-r*.47,-r*.47,r*1.1,dim(h,.34),'#0b0a25','#060611'))
    c.save();c.beginPath();c.arc(0,0,r,0,TAU);c.clip()
    const R=rng(328)
    for(let i=0;i<48;i++){
      const v=R()*2-1
      path('M'+(-r)+' '+(v*r)+'q'+r+' '+(r*R()*.24)+' '+2*r+' 0',null,alpha(h,R()*.095),R()*r*.087)
    }
    orb(r*.138,r*.14,r*1.04,rad(0,0,r*1.22,'#020616','#070519e9','#09091fca'))
    c.restore()
    arc(0,0,r,PI*.7,PI*1.84,grad(-r,-r,r,r,silk(h),h,'#06051d','#06051d'),.84)
    glow(-r*.63,-r*.72,r*.68,h,.59*shine,r*.14,-.67)
  })
}
function blackHole(h,b){
  const R=rng(167)
  const x0=0,y0=-2
  group(x0,y0,-.39,()=>{
    const radius=52
    glow(0,0,137,h,.77)
    for(let i=0;i<150;i++) {
      let r=54+R()**1.38*87,start=R()*TAU
      arc(0,0,r,start,start+R()*.72,alpha(R()>.51?h:b,(1-r/153)*R()*.6),R()*.8)
    }
    c.globalCompositeOperation='lighter'
    glow(-57,-5,131,'#a64dff',.7,35,.01);glow(61,4,132,b,.75,41,.05)
    glow(0,0,225,'#dd77ff',.92,13)
    glow(0,-29,78,'#db8eff',.66,69)
    for(let j=0;j<22;j++){
      const r=54+j*.75
      arc(0,0,r,PI+.2,TAU-.2,grad(-r,0,r,0,'#8762fc37','#ffd9ff69','#f77bf93a','#5b50fc00'),R()*1.05)
    }
    c.globalCompositeOperation='source-over'
    orb(0,-1,radius,rad(0,-1,53,'#01020a','#030210','#07061b','#160833','#351766','#9855ff'),'#ffe2ff',2.7)
    c.globalCompositeOperation='lighter'
    for(let i=0;i<17;i++){
      const r=radius-i*.62
      arc(0,-1,r,PI*.28,TAU*1.01,alpha('#974aff',.65*(1-i/17)**4),1.9)
    }
    ring(53,'#ffefff',.85)
    for(let j=0;j<540;j++){
      const r=55+R()**2*148,ry=4.4+r*(.045+R()*.085)
      let start=R()*PI
      if(j%3===0)start=R()>.5?PI-R()*.23:-R()*.11
      const k=R()*(.12+.63*exp(-(r-55)/22))
      c.save();c.scale(1,ry/r)
      arc(0,-1,r,start,start+R()*.72,alpha(R()>.5?'#f683ff':'#8e74ff',k),R()*5.3)
      c.restore()
    }
    const hi=['#ff80d2','#9a53ff','#4855ff','#ffeeff']
    for(let i=0;i<5400;i++){
      const u=R()*PI,a=R(),v=R(),r=53+v**2*146
      const x=cos(u)*r,y=sin(u)*(5+r*(.05+a*.136))+(R()-.5)*v*9
      let k=(1-v)*R()
      orb(x,y,.14+.56*R(),alpha(hi[i%4],k*.91))
    }
    for(let j=0;j<6;j++){
      const e=(2+j)*3.2
      path('M-193 0 Q-90 -2 -55 4 Q2 '+e+' 55 4 Q125 -3 193 0',null,grad(-193,0,193,0,'#8a56ff00','#c97fff','#fff5ff','#ffc4ff','#8baaff','#725fff00'),j===3?1.94:.62)
    }
    glow(0,7,180,'#ed95ff',.96,8)
    glow(-57,2,67,'#fbabff',1,12)
    glow(46,4,51,'#9e80ff',.81,12)
    c.globalCompositeOperation='source-over'
    arc(0,0,radius-7,.34,PI*.96,'#bc79ff8f',.96)
    arc(0,0,radius-11,.5,PI*.8,'#bc79ff47',.61)
  })
  planet(-103,-69,22,'#c597ff',3.45)
  planet(73,65,10,'#90afff',.4)
  planet(117,82,22,'#b69dfd',.08)
  planet(-126,-32,4.5,'#ffc5ff',3)
  planet(114,-110,6,'#8097ff',5)
}
function stream(t,h){
  group(0,-2,-.39,()=>{
    const R=rng(92)
    for(let i=0;i<182;i++){
      const r=56+R()*127,theta=(R()+t*(.1+R()*.15))%1*PI,ry=9+r*.079
      let x=r*cos(theta),y=ry*sin(theta),f=R(),k=R()*sin(theta)
      line([x,y,r*cos(theta+.035),ry*sin(theta+.035)],alpha('#faffff',k*.77),f*.83)
      if(i%13===0)beam(x,y,4+f*4,h,k,.64)
    }
    for(let i=0;i<26;i++){
      const u=(i*2.49+t*.46)%TAU,r=57+i*2.3
      arc(0,0,r,u,u+.29,alpha('#fbb4ff',.46-i*.014),1.1-i*.034)
    }
    beam(-58,4,27+6*sin(t*2.6),'#fba8ff',.95,.48)
    beam(61,2,18+5*sin(t*3.1),'#809cff',.86,.45)
    const a=t*.26
    planet(cos(a)*145,sin(a)*35,7,'#ffbcfb',a-.48)
  })
}
function worldTree(h,g){
  const R=rng(300)
  function branch(x,y,theta,length,size,depth,flip){
    const k=theta+(R()-.5)*.46,u=x+cos(k)*length,v=y+sin(k)*length
    path('M'+x+' '+y+'Q'+(x+length*.61*cos(theta))+' '+(y+sin(theta)*length*.7)+' '+u+' '+v,null,grad(x,y,u,v,alpha(h,.89),silk(h)),size)
    if(depth>0){
      branch(u,v,k-.53,length*(.72+.21*R()),size*.62,depth-1,flip)
      branch(u,v,k+.54,length*(.74+.19*R()),size*.69,depth-1,flip)
      if(R()>.62)branch(u,v,k+.1,length*.64,size*.6,depth-1,flip)
    }else {
      const tone=R()>.58?g:h
      glow(u,v,2+R()*5,tone,.56)
      orb(u,v,.39+R(),silk(tone),null,0,1.6+R()*1.4,k)
    }
  }
  both(()=>{
    for(let i=0;i<5;i++)branch(0,0,-PI/2+i*.29,23+R()*8,4,5,1)
    for(let j=0;j<4;j++)branch(0,52,PI/2-j*.64,14,2.5,3,1)
    path('M-2 65Q6 38 -14-7Q6 25 1 32Q5 5 51-3Q7 17 9 33Q5 51 39 67Q0 56 -2 65Z',grad(0,0,20,66,h,silk(h),g))
  })
  glow(0,38,21,h,1);beam(0,35,11,g,.98)
}
function eye(n,h,g,t){
  const high=n===16,R=rng(23)
  const w=high?93:n===7?59:77
  group(0,0,0,()=>{
    const angle=t*.32
    c.save()
    const slit=new Path2D('M-86 0Q0-76 86 0Q0 76-86 0')
    c.clip(slit)
    orb(0,0,99,rad(0,0,91,'#01020d',dim(h,.21),'#060716'))
    orb(0,0,34,rad(0,0,36,'#fffadd',h,dim(h,.18),h),silk(h),1.2)
    for(let i=0;i<133;i++){
      const a=R()*TAU+angle,r=R()*18+8
      line([cos(a)*r,sin(a)*r,cos(a)*35,sin(a)*35],alpha(g,R()*.9),.86)
    }
    orb(0,0,10+sin(t*1.6)*1.1,'#030514',silk(g),1.1,30)
    beam(-9,-12,10,h,.92,.92)
    c.restore()
    c.strokeStyle=silk(h);c.lineWidth=1.8;c.stroke(slit)
    both(()=>{
      path('M-96-11Q-44-28-18-41L-20-37Q-44-31-86 0Z',g)
      path('M-88-1Q-33 55 0 46Q-43 57-89 7Z',h)
      beam(87,0,9,h,.8)
    })
  },w/86,(n===7?.58:1)*(1-.935*pow((1+cos(t*.96+2))/2,116)))
}
function cosmicFrame(n,h,g) {
  const R=rng(8843)
  glow(0,0,137,h,.46)
  if(n===14){blackHole(h,g);return}
  if(n===0){
    for(let i=1;i<5;i++)orb(0,35+i*5,i*19,null,alpha(h,.54-i*.083),1,i*4)
    return
  }
  if(n<7||n===12) {
    const k=n===12?7:n
    for(let i=0;i<k*2+1;i++){
      group(0,0,(i-k)*.14,()=>{
        poly([0,0,-5,-67,0,-85-k*6-R()*18,5,-67],grad(0,0,0,-122,alpha(g,.06),alpha(h,.6),alpha(g,0)))
        gem(0,-71,1+R()*1.4,g,2.4)
      })
    }
    both(()=>{
      for(let i=0;i<k;i++)group(0,0,-.11*i,()=>{
        path('M39 55Q88 30 85 8Q99 27 39 55Z',grad(39,55,86,8,alpha(h,.12),h,silk(h)))
        path('M56 45Q95 43 97 30',null,g,.66)
      })
    })
    if(n===5)city(5,h,g)
    if(n===6||n===12) {
      ring(82,alpha(g,.67));ticks(83,128,g,5)
      if(n===12){
        glow(0,-61,68,h)
        orb(0,-61,28,rad(0,-60,28,'#fffeee',g,h))
        both(()=>{for(let i=0;i<7;i++)group(0,0,-i*.16,()=>{
          poly([35,-25,41,-56,80,-116,67,-63],grad(38,-30,76,-111,alpha(h,.2),h,g))
        })})
      }
    }
    return
  }
  for(let i=0;i<6;i++){
    const r=67+i*8
    arc(0,0,r,i,i+4,alpha(h,.57-i*.06),.9)
  }
  if([7,8,16].includes(n)){
    if(n===7)path('M6-86A86 86 0 1 0 83 34A77 77 0 1 1 6-86',grad(-76,60,29,-75,g,h,silk(h)))
    if(n>=8){
      for(let i=0;i<28;i++)group(0,0,i*TAU/28,()=>{
        const r=i%7===0?146:i%2===0?113:86
        poly([0,-45,-5,-65,0,-r,5,-65],grad(0,-43,0,-r,h,alpha(g,.11),g),alpha(g,.54),.61)
      })
    }
    if(n===16){
      both(()=>{
        for(let i=0;i<9;i++){
          const y=-107+i*24
          path('M33 0Q88 '+(y*.36)+' 159 '+y+'Q122 '+(y+24)+' 90 '+(y*.34+6)+'Z',grad(36,0,153,y,alpha(g,.1),h,dim(h,.4),silk(g)),g,.65)
        }
      })
      glow(0,0,138,g,.51,51)
    }
  }
  if(n===9){planet(0,0,59,h,2);glow(0,0,84,g,.48)}
  if(n===10)planet(0,0,44,g,3.3)
  if(n===11){ring(67,g,.85);ticks(70,124,h,6);skyStars(882,g,350)}
  if(n===13){
    path('M-99-52 0-103 99-52 0-78Z',grad(-99,0,99,0,h,silk(g),h,'#3f130e',g))
    for(let i=-2;i<=2;i++)gem(i*38,-79+abs(i)*14,5,h,2.3)
  }
  if(n===15){worldTree(h,g);glow(0,62,135,h,.78,5)}
}
function badgeLayer(n,h,g){
  const tree=document.createElementNS('http://www.w3.org/2000/svg','svg')
  tree.innerHTML=bioIcon(n)
  function draw(el){
    c.save()
    if(el.hasAttribute('transform')) c.translate(32,0),c.scale(-1,1)
    if(el.hasAttribute('opacity')) c.globalAlpha*=Number(el.getAttribute('opacity'))
    if(el.localName==='path') {
      const p=new Path2D(el.getAttribute('d'))
      if(el.hasAttribute('stroke-width')){c.lineWidth=Number(el.getAttribute('stroke-width'));c.stroke(p)}
      else {c.fill(p,'evenodd');c.lineWidth=.19;c.stroke(p)}
    }else if(el.localName==='circle')orb(+el.getAttribute('cx'),+el.getAttribute('cy'),+el.getAttribute('r'),g)
    else for(let child of el.children)draw(child)
    c.restore()
  }
  const size=n===0?2.6:n===12?4.9:3.2+n*.25
  group(-16*size,-16*size,0,()=>{
    c.fillStyle=grad(3,3,20,29,g,dim(h,.37),silk(h),h,dim(h,.34),silk(g),h)
    c.shadowBlur=16;c.shadowColor=h
    c.strokeStyle=silk(g);draw(tree)
  },size)
}
export function biology(n) {
  const h=bioColor[n],g=bioLight[n]
  const back=paintLayer(()=>{sky(2,n,h,g);skyStars(48,h,180+69*n);cosmicFrame(n,h,g)},n===14?2:1.5)
  const metal=(n<=6||n===12)?paintLayer(()=>badgeLayer(n,h,g)):null
  return function(t){
    layer(back)
    let pulse=sin(2.3*t)
    if(metal){
      if(n===0)group(11*sin(t*1.5),5*sin(t*3),.11*sin(3*t),()=>layer(metal))
      else{
        group(0,0,t*.15,()=>{
          for(let j=0;j<n+1;j++){
            const a=TAU*j/(n+1)
            arc(0,0,67+n*3,a,a+5.2/(n+1),alpha(h,.64),1)
            if(n>=2)beam(cos(a)*(67+n*3),sin(a)*(67+n*3),5,g,.81)
          }
        })
        layer(metal,1,0,-2+2*pulse)
        beam(0,n===12?-55:-22-n*3,9,h,.7+.28*pulse)
        if(n===5)glow(0,55,111,h,.7,6)
        if(n===6||n===12)glow(0,39,97,g,.72,6)
      }
    }
    if(n>=7&&n!==12&&n!==14){
      group(0,0,-t*.09,()=>{
        ticks(86,120,alpha(h,.61),5,5)
        for(let j=0;j<8;j++)group(0,0,j*TAU/8,()=>gem(0,-90,2,g,1.9))
      })
    }
    if(n===7||n===8||n===16)eye(n,h,g,t)
    if(n===9) {
      for(let j=0;j<42;j++){
        const a=j*.27+t*1.6,y=(j-20.5)*5,x=cos(a)*32,k=sin(a)*.5+.5
        line([-x,y,x,y],alpha(g,.65),.85)
        orb(x,y,1.4+k*3,silk(h,k));orb(-x,y,4.4-k*3,silk(g,1-k))
      }
      beam(0,0,15,g,.96,2)
    }
    if(n===10){
      const points=[]
      for(let i=0;i<8;i++){
        const a=PI/4+i%4*PI/2+t*.36
        points.push([cos(a)*88,sin(a)*31+(i<4?-62:62)])
      }
      for(let i=0;i<8;i++){
        let p=points[i],q=points[(i+1)%4+(i<4?0:4)]
        line([...p,...q],silk(h),1)
        if(i<4)line([...p,...points[i+4]],h,1.25)
        beam(...p,8,h,.9)
      }
      orb(0,0,104,null,h,1.2,14,-.25)
    }
    if(n===11) {
      for(let j=0;j<470;j++){
        const u=j/470,a=u*TAU+t*.63,x=sin(a)*114,y=sin(2*a)*43
        const k=(cos(a*2-t*3)+1)*.5
        orb(x,y,2.1+4.4*k,blend(h,g,k));orb(x,y-1,1.42,silk(h))
        if(j%7===0)glow(x,y,24,h,.41)
      }
      beam(114*sin(t*.63),43*sin(t*1.26),17,g)
    }
    if(n===13)for(let i=-2;i<=2;i++){
      let x=38*i+7*sin(t*2+i),y=72-abs(i)*22+13*cos(t*2+i),u=i*38
      line([u,-79+abs(i)*14,x,y],silk(h),1.1)
      planet(x,y,20-abs(i)*4,h,1.3)
      beam(u,-79+abs(i)*14,9,h)
    }
    if(n===14)stream(t,h)
    if(n===15) {
      for(let i=0;i<14;i++){
        const a=i*2.87+t*.3
        beam(sin(a)*101,cos(a*4)*30-32,7,h,.62+.36*cos(t*3+i))
      }
      beam(0,36,13+3*pulse,g,.91,1.4)
    }
    dust(t,silk(h,.32),18+7*n,2)
  }
}
