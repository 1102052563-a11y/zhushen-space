// Each effect owns a local scene. Its painted layers are baked once, light and motion run separately.
const TAU = 2*Math.PI, {cos,sin,sqrt,pow,abs,exp,atan2,hypot,max,min,floor,PI}=Math
const clamp=(x,a=0,b=1)=>min(b,max(a,x))
function rng(seed=7){return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)}
const noiseGrid=Float32Array.from({length:256*256},rng(43456))
function noise(x,y) {
  const a=floor(x),b=floor(y),u=a&255,v=(a+1)&255,w=(b&255)*256,z=((b+1)&255)*256
  x-=a;y-=b;x=x*x*(3-2*x);y=y*y*(3-2*y)
  return (noiseGrid[w+u]*(1-x)+noiseGrid[w+v]*x)*(1-y)+(noiseGrid[z+u]*(1-x)+noiseGrid[z+v]*x)*y
}
function fbm(x,y) {
  let f=0,k=.51
  for(let i=0;i<7;i++) {
    f+=noise(x,y)*k
    const X=x*1.65-y*1.26+8;y=y*1.65+x*1.26+12;x=X;k*=.495
  }
  return f
}
const blend=(a,b,k)=>'#'+[1,3,5].map(i=>Math.round(parseInt(a.slice(i,i+2),16)*(1-k)+parseInt(b.slice(i,i+2),16)*k).toString(16).padStart(2,'0')).join('')
const alpha=(a,k)=>a.slice(0,7)+Math.round(clamp(k)*255).toString(16).padStart(2,'0')
const dim=(a,k)=>blend('#050710',a,k)
const silk=(a,k=.72)=>blend(a,'#ffffff',k)
const col=(a)=>[1,3,5].map(i=>parseInt(a.slice(i,i+2),16))
const W=360,H=376,cy=173
let c
function paintLayer(fn,res=2){
  const old=c, cvs=document.createElement('canvas')
  cvs.width=W*res;cvs.height=H*res;c=cvs.getContext('2d')
  c.setTransform(res,0,0,res,180*res,cy*res)
  try { fn() } finally { c=old }
  return cvs
}
function layer(image,op=1,x=0,y=0){
  const a=c.globalAlpha;c.globalAlpha*=op;c.drawImage(image,-180+x,-cy+y,W,H);c.globalAlpha=a
}
function group(x,y,angle,fn,sx=1,sy=sx,opacity=1){
  c.save();c.translate(x,y);if(angle)c.rotate(angle);c.scale(sx,sy);c.globalAlpha*=opacity
  fn();c.restore()
}
function both(fn){for(const side of [-1,1])group(0,0,0,()=>fn(side),side,1)}
function finish(path,fill,line,w){
  if(fill){c.fillStyle=fill;c.fill(path)}
  if(line){c.strokeStyle=line;c.lineWidth=w;c.stroke(path)}
}
function path(d,fill,line,w=.8){finish(new Path2D(d),fill,line,w)}
function poly(p,fill,line,w=.7,loop=true){
  const d=new Path2D();d.moveTo(p[0],p[1])
  for(let i=2;i<p.length;i+=2)d.lineTo(p[i],p[i+1])
  if(loop)d.closePath()
  finish(d,fill,line,w)
}
function line(p,s,w=.7){poly(p,null,s,w,false)}
function arc(x,y,r,a,b,s,w=.7){
  c.beginPath();c.arc(x,y,r,a,b);c.strokeStyle=s;c.lineWidth=w;c.stroke()
}
function orb(x,y,r,f,s,w=.7,ry=r,angle=0){
  c.beginPath();c.ellipse(x,y,r,ry,angle,0,TAU)
  if(f){c.fillStyle=f;c.fill()}
  if(s){c.strokeStyle=s;c.lineWidth=w;c.stroke()}
}
function ring(r,s,w=.7){orb(0,0,r,null,s,w)}
function stops(g,colors){colors.forEach((item,i)=>Array.isArray(item)?g.addColorStop(...item):g.addColorStop(i/(colors.length-1),item));return g}
function grad(x,y,u,v,...colors){return stops(c.createLinearGradient(x,y,u,v),colors)}
function rad(x,y,r,...colors){return stops(c.createRadialGradient(x,y,0,x,y,r),colors)}
function glow(x,y,r,h,k=.65,ry=r,tilt=0) {
  group(x,y,tilt,()=>{
    let g=rad(0,0,r,alpha(h,k),[.19,alpha(h,k*.64)],[.5,alpha(h,k*.21)],alpha(h,0))
    c.fillStyle=g;c.fillRect(-r,-r,r*2,r*2)
  },1,ry/r)
}
function beam(x,y,r,h,k=1,ratio=1){
  glow(x,y,r*2.25,h,k*.48,r*1.5)
  glow(x,y,r*1.3,h,k,r*.12)
  group(x,y,0,()=>path('M-1 0Q-.055-.035 0-1Q.05-.04 1 0Q.05.035 0 1Q-.055.04-1 0Z',alpha(silk(h,.85),k)),r,r*ratio)
}
function gem(x,y,r,h,s=1){
  const a=r*s
  poly([x,y-a,x+r,y,x,y+a,x-r,y],h)
  poly([x,y-a,x-r,y,x,y+a],silk(h))
  poly([x,y+a,x+r,y,x,y],dim(h,.42))
}
function skyStars(seed,h,number,radius=180) {
  const R=rng(seed)
  for(let i=0;i<number;i++){
    const x=(R()-.5)*radius*2,y=(R()-.5)*350,d=R()**6
    orb(x,y,.16+d*.75,alpha(R()<.5?h:'#fff9ef',R()*.76+.12))
    if(d>.95)glow(x,y,4+4*R(),h,.4)
  }
}
// Directional turbulent clouds, with index-specific geography and light sources.
function sky(mode,n,h,secondary){
  const a=col(h),b=col(secondary),r=rng(345)
  const w=c.canvas.width,l=c.canvas.height,tx=W/w
  const pixels=c.createImageData(w,l),p=pixels.data
  const power=mode===0?n/16:mode===1?n/14:(n+1)/17
  let off=0
  for(let j=0;j<l;j++)for(let i=0;i<w;i++){
    const x=i*tx-180,y=j*tx-cy,d=sqrt(x*x+y*y)
    const cloud=mode===0 ? fbm(x*.018+3,(y+abs(x)*.95)*.014+1)
      : mode===1 ? fbm(x*.012+17,(y+abs(x)*.22)*.023+8)
      : fbm(x*.013+24,(y+x*.38)*.021+4)
    const u=clamp(1-d/214),m=clamp((cloud-.24)*1.7),grain=r()-.5
    let f,g
    if(mode===0){
      const dx=abs(x),dy=abs(y+dx*.78-32)
      f=.34*exp(-dy/38)*(.35+m*2.4)*u +.15*u*u
      g=.18*u*(1.05-m)+.3*m*m*u
    }else if(mode===1){
      const fog=exp(-abs(y-27+abs(x)*.31)/55)
      f=(.45*m+.08)*fog*(.4+.75*u)+.14*m*u+.08*u
      g=(.6*m*m+.1)*exp(-abs(y-22)/41)*(.45+.75*u)
    }else{
      f=(.18+m*m*1.8)*exp(-abs(y+x*.5)/40)*(.3+u*.85)+m*.08*u
      g=(.24*m+.42*m*m)*u*(.5+clamp(-x*.02))
    }
    const edge=(.36+.64*clamp(1.28-abs(y+4)/130))*(.5+power*.64)
    for(let z=0;z<3;z++)p[off++]=[6,8,15][z]+(a[z]*f+b[z]*g)*edge+grain*(4+u*6)
    p[off++]=255
  }
  c.putImageData(pixels,0,0)
}
function ticks(r,count,h,size,skip=4) {
  for(let i=0;i<count;i++)group(0,0,i*TAU/count,()=>{
    let s=i%skip===0?size:size*.32;line([0,-r,0,-r-s],h,i%skip===0?1:.52)
  })
}
function dust(t,h,n,mode,seed=33){
  let R=rng(seed)
  for(let i=0;i<n;i++){
    const v=R(),p=R(),q=R(),z=R(),e=R(),speed=mode===0?.115:.048
    let a=(z+t*(.23+e)*speed)%1,y=128-a*266,x=300*(p-.5)+sin(t*.8+i)*9
    let k=sin(a*PI)*(.54+.44*sin(q*100+t*(1+v*3)))
    if(mode===0){x*=.46+.81*a;y-=abs(x)*.29}
    if(mode===2){x=(p-.5)*355;y=(q-.5)*278;k=(.51+.47*cos(t*2+z*60))*(1-abs(y)/170)}
    let size=.24+v**3*1.32
    if(e>.91)beam(x,y,size*6,h,k,.9)
    else{
      if(size>1.05)glow(x,y,size*5,h,k*.74)
      orb(x,y,size*.83,alpha(silk(h,.45),k),null,0,size*(mode===0?2.3:.95),mode===0?x*.004:0)
    }
  }
}
function wave(t,n,h){
  if(t>=1.1)return
  const a=t/1.1,k=sin(a*PI)*(1-a)
  ring(20+143*(1-(1-a)**3),alpha(h,k),1.3)
  glow(0,2,158,h,.43*k,34)
  const R=rng(560+n)
  for(let i=0;i<56;i++){
    let ang=TAU*R(),v=24+R()*135,r=v*(1-(1-a)**2),s=v*k*.14
    line([cos(ang)*r,sin(ang)*r,cos(ang)*(r+s),sin(ang)*(r+s)],alpha(silk(h),k),.4+R()*.7)
  }
}
function etch(n,h) {
  const R=rng(149),hot=silk(h,.8)
  for(let i=0;i<n;i++)group(0,0,(i/n)*TAU,()=>{
    const y=-83,w=3.3
    line([-w,y-3,0,y+2,w,y-3,0,y-6,-w,y-3],hot,.72)
    line([0,y-7,0,y+6],h,.85)
    if(R()<.6)line([-4,y,0,y+5,4,y],h,.7)
    else line([-3,y+5,0,y+2,3,y+5],h,.7)
  })
}
function strand(p,h,r,k) {
  const [x,y,u,v,e,f]=p
  for(let j=0;j<k;j++){
    const phase=r()*TAU,m=r()*23
    const coords=[]
    for(let i=0;i<=22;i++){
      const a=i/22,b=1-a,t=(m*sin(phase+a*6)+r()*7)*sin(PI*a)
      coords.push(b*b*x+2*a*b*u+a*a*e+t*.55,b*b*y+2*a*b*v+a*a*f+t)
    }
    line(coords,alpha(h,.09+r()*.35),r()**4*2.5+.2)
  }
}
// A paint callback is synchronous. Restore context after each frame so closed modals can be collected.
export function withBrush(ctx, draw){
  const previous=c
  c=ctx
  ctx.save()
  try { ctx.setTransform(ctx.canvas.width/W,0,0,ctx.canvas.height/H,ctx.canvas.width/2,ctx.canvas.height*cy/H); draw() }
  finally {ctx.restore(); c=previous}
}
export { TAU, cos, sin, sqrt, pow, abs, exp, atan2, hypot, max, min, floor, PI, clamp, rng, noise, fbm, blend, alpha, dim, silk, col, W, H, cy, c, paintLayer, layer, group, both, finish, path, poly, line, arc, orb, ring, stops, grad, rad, glow, beam, gem, skyStars, sky, ticks, dust, wave, etch, strand }
