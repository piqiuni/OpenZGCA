import {a,start,teaDeck,cheek} from './teaDeck.js'
import {at,section,subpart,box,plane,poly,pole,span,face,beam,slab,block,label,text,PI,tau,path} from './geometry.js'
const gold='c29860',cedar='684330',lamp='ffe6b1'
const script='"STKaiti","Kaiti SC",KaiTi,"Songti SC",serif'
const frame='242629',rust='874a38'
function nameplate(w,h){
 label(0,6.43,.129,w,h,(c,W,H)=>{
  const paint='#eee9e3'
  c.shadowColor='#210f06';c.shadowBlur=5;c.shadowOffsetY=6
  c.strokeStyle=paint;c.lineWidth=6;c.beginPath()
  c.arc(.079*W,H*.47,H*.345,0,tau);c.stroke()
  text(c,'HH',.079*W,H*.47,H*.414,paint,undefined,500)
  for(const [i,ch] of Array.from('抱朴诚之茶舍').entries())text(c,ch,W*(.236+i*.127),H*.411,H*.727,paint,script,540)
  text(c,'Tea House',W*.809,H*.861,H*.211,paint,'Georgia,serif',500)
  text(c,'名',W*.96,H*.33,H*.26,paint,script)
  text(c,'茶',W*.96,H*.63,H*.26,paint,script)
 },1280,204)
}
function fascia(w){
 box(0,6.12,0,w,2.2,.18,rust)
 box(0,7.349,.094,w,.014,.01,'613a32')
 box(0,6.106,.069,w,.05,.102,frame)
 for(let i=1;i<w/1.6;i++)box(i*1.6-w/2,6.17,.091,.012,2.14,.007,'613a32')
}
// The shop photos show two top-hung leaves on the return facing the lift.
// Replace just the middle pane so there is no reflected "second window"
// under the open sash. The sill is below the lettering strip.
function awning(w){
 const l=w/2-.043,hinge=3.06,sill=1.127
 const corner=(s,t)=>[s*l,sill+t*(hinge-sill),.566-.496*t]
 const glass=[corner(-1,0),corner(1,0),corner(1,1),corner(-1,1)]
 face(glass,'567381','glass')
 face([...glass].reverse(),'53666a','rail')
 for(let i=0;i<4;i++)beam(glass[i],glass[(i+1)%4],.041,frame)
 for(const s of [-1,1]){
  beam([s*l,1.51,.044],corner(s,.32),.022,'948e84')
  box(s*(l-.126),3.031,.074,.17,.056,.064,'736e65')
 }
 block(0,.279,w,.51,2.13,.98,false)
}
function windowBay(w,curtain,words,open=false){
 box(0,.062,0,w,.112,.136,frame)
 for(let y of [1,3.085,3.456,4.785])box(0,y,0,w,.049,.117,frame)
 if(open){
  plane(0,.161,0,w,.857,'4c606a','rail')
  plane(0,3.11,0,w,3.012,'526974','rail')
  awning(w)
 }else plane(0,.161,0,w,5.961,'526974','rail')
 box(-w*.5,.132,0,.057,6,.135,frame)
 box(0,3.12,.01,w,.331,.075,'75372c')
 if(words)ribbonText(w,words)
 if(curtain){
  const n=Math.ceil(w/.123)
  for(let i=0;i<n;i++){
   const x=i*w/n-w/2
   const f=(j)=>-.238+.042*Math.cos(j*2.01)
   face([[x,.19,f(i)],[x+w/n,.19,f(i+1)],[x+w/n,6.12,f(i+1)],[x,6.12,f(i)]],
    i%3?'acb4ab':'959c95','solid',undefined,null,[.69,.69,1,1])
  }
 }
 block(0,0,w,.14,8.29,0,false)
}
function ribbonText(w,words){
 label(0,3.137,.064,w*.86,.29,(c,W,H)=>text(c,words,W/2,H/2,H*.86,'#f3e7dc',script,540,W*.91),256,56)
}
function windows(w,words,liftSide=false){
 const n=words.length
 for(let i=0;i<n;i++)at((i+.5-n/2)*w/n,0,0,()=>{
  const open=liftSide&&(i===1||i===n-1)
  windowBay(w/n,!open&&(i===0||i===n-1||i===1),words[i],open)
 })
}
// Each return has three broad panes of bent glass. The reveal, dark
// sill and burgundy band follow the same radius, with no stacked boxes.
function roundedShop(side){
 const center=6.37,depth=2.37
 const xyz=(a,r,h)=>[side*(center+r*Math.sin(a)),h,depth+r*Math.cos(a)]
 const normal=a=>[side*Math.sin(a),0,Math.cos(a)]
 const atArc=(a,fn)=>{
  const [x,,z]=xyz(a,1.63,0)
  at(x,z,-side*a,fn)
 }
 for(let i=0;i<21;i++){
  const a=i*PI/42,b=(i+1)*PI/42
  const [p,q]=side>0?[a,b]:[b,a]
  const shell=(r,lo,hi,color,k='solid')=>face([
   xyz(p,r,lo),xyz(q,r,lo),xyz(q,r,hi),xyz(p,r,hi)
  ],color,k,undefined,[...normal(p),...normal(q),...normal(q),...normal(p)])
  shell(1.63,.16,6.12,'526974','rail')
  const dr=(i%2?.035:-.035)*side
  face([xyz(p,1.4+dr,.175),xyz(q,1.4-dr,.175),xyz(q,1.4-dr,6.12),xyz(p,1.4+dr,6.12)],
   i%2?'acb4ab':'959c95')
  shell(1.72,6.12,8.32,rust)
  shell(1.73,7.349,7.363,'5a352f')
  shell(1.678,3.12,3.451,'75372c')
  for(const h of [.1,1,3.085,3.456,4.785,6.09])shell(1.69,h,h+.05,frame)
 }
 const words=side>0?['水果','饮品','水果']:['名酒','烟酒','名茶']
 for(let i=0;i<3;i++){
  atArc((i+.5)*PI/6,()=>ribbonText(.85,words[i]))
  atArc(i*PI/6,()=>box(0,.109,0,.048,6.02,.142,frame))
  atArc((i+.5)*PI/6,()=>block(0,0,.88,.19,8.29,0,false))
 }
 atArc(PI/2,()=>box(0,.109,0,.048,6.02,.142,frame))
}
function entrance(){
 plane(0,2.99,0,2.42,3.13,'394851','glass')
 for(const y of [2.97,4.79])box(0,y,0,2.43,.059,.124,frame)
 // Three separate glass lights between the canopy ribs.
 for(let j=-1;j<=1;j++)slab(j*1.04,3.162,.671,.996,1.278,'6c818d','rail')
 for(let j=-1.5;j<=1.5;j++)box(j*1.04,3.09,.67,.054,.098,1.357,frame)
 for(const z of [.036,1.33])box(0,3.068,z,3.21,.139,.079,'202024')
 for(const s of [-1,1]){
  box(s*1.21,.099,0,.092,6.025,.164,frame)
  box(s*1.318,.098,1.067,.07,3,.07,frame)
  block(s*1.318,1.067,.07,.07,3.098,.098,false)
  slab(s*1.318,.102,1.067,.19,.19,'56534f')
  at(s*1.152,.007,s*1.425,()=>{
   const x=-.572*s
   for(let i of [0,2])box(i*x,.117,0,.052,2.844,.066,frame)
   for(let y of [.11,2.92])box(x,y,0,1.19,.076,.074,frame)
   plane(x,.19,0,1.09,2.732,'769fb0','rail')
   for(let z of [-.086,.086])pole(s*-.974,.827,z,.021,1.07,gold,7)
   for(let y of [.916,1.791])box(s*-.974,y,0,.033,.031,.19,gold)
   block(x,0,1.197,.115,2.97,.06,false)
  })
 }
 box(0,3.049,.059,1.63,.022,.045,lamp,'lit')
 slab(0,.102,1.206,2.337,2.375,'812829')
}
function storefront(){
 at(0,4,0,()=>{
  fascia(12.74);nameplate(10.12,1.566);entrance()
 })
 for(const side of [-1,1]){
  at(3.79*side,4,0,()=>windows(5.16,side<0?['品茶','茶礼','茶具','茶叶']:['品茗','体验','茶文化','饮品']))
  roundedShop(side)
  at(8*side,-.815,-side*PI/2,()=>{
   fascia(6.37)
   windows(6.37,['名茶','茶器','茶礼','名酒','饮品'],side>0)
   // Secondary shop lettering on the stair and elevator returns.
   label(0,6.659,.119,5.04,.794,(c,W,H)=>{
    text(c,'抱朴诚之茶舍',W*.55,H*.53,H*.78,'#e6ddd5',script,530,W*.85)
    c.strokeStyle='#e6ddd5';c.lineWidth=4;c.beginPath();c.arc(.071*W,H*.5,H*.32,0,tau);c.stroke()
    text(c,'HH',.071*W,H*.51,H*.33,'#e6ddd5',undefined,500)
   },768,124)
  })
 }
}

export function tea(){
 section('C4 · Tea house and glass lift')
 at(...start,a,()=>{
  subpart('c4_tea_forecourt',()=>{
   slab(11.5,.067,-11,25,24,'e0dcd6','pave',4.48)
   path(11.5,-11,25,24,.067)
   // Broad bands of grey setts in the forecourt. Match the running bond
   // of the adjacent pavers and stop at the sill rather than inside the room.
   for(let j=0;j<5;j++){
    const z=-10+4.25*(j-2)
    const start=j===0||j===4?-.98:8.09,end=23.98
    slab((start+end)/2,.074,z,end-start,1.12,'898b8c','pave',4.48)
    for(let k=0;k<14;k++){
     const x=start+.56+k*1.68
     if(x>end-.36)break
     slab(x,.08,z+(k%2?.28:-.28),.542,.271,k%3?'b4b3ac':'a5a2a2')
    }
   }
  })
  subpart('c4_tea_deck',teaDeck)
  // Continue the two stair-side windows to the curved shop corners.
  // There is no exposed blank wall between the shop and the rear door.
  subpart('c4_tea_shop',()=>{
   const right=cheek(-5.85),left=cheek(5.85)
   const returns=[left,[0,-2],[0,-18],right]
   poly(returns,.084,'d0bda3','pave')
   for(const [a,b,n] of [[left,returns[1],1],[returns[2],right,5]]){
    span(a,b,w=>{
     fascia(w)
     for(let i=0;i<n;i++)at(w*((i+.5)/n-.5),0,0,()=>windowBay(w/n,true,'品茗'))
    })
   }
   for(let s of [-1,1])span(s===1?[0,-2]:[0,-18],s===1?[0,-4]:[0,-16],w=>block(0,0,w,.21,8,0,false))
   at(4,-10,-PI/2,()=>{
    box(0,.033,0,15.82,.05,7.97,'77746e')
    slab(0,.088,-.58,15.885,6.82,'ccba9e','pave',4.64)
    slab(0,.088,3.42,13.81,1.18,'ccba9e','pave',4.64)
    path(0,0,15.89,8,.088)
    storefront()
    for(const s of [-1,1]){
     box(6.77*s,.085,-3.92,2.43,6.05,.192,'815548')
     box(s*7.53,5.91,0,.28,.055,5.26,'d4b382','lit')
    }
    box(0,6.11,-.78,15.85,.175,6.38,'bda484')
    box(0,6.11,3.22,13.09,.175,1.62,'bda484')
    box(0,4.161,-3.965,15.88,4.16,.184,cedar)
    for(let i=-23;i<=23;i++)box(i*.294,6.048,0,.055,.067,7.84,'8c6444')
   })
  })
 })
}
