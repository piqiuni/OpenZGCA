import {a,start} from './teaDeck.js'
import {at,section,box,plane,pole,face,beam,slab,block,label,text,PI} from './geometry.js'
import {shade} from './garden.js'
const bronze='866343',gold='c29860',ink='393633',cedar='684330'
const porcelain='dadfd4',walnut='4d3329',lamp='ffe6b1'
const script='"STKaiti","Kaiti SC",KaiTi,"Songti SC",serif'
function plant(x,y,z,h){
 for(let i=0;i<4;i++){
  const t=i*2.31+z*.78,w=h*.91,dx=Math.cos(t)*w,dz=Math.sin(t)*w
  face([[x-dx,y,z-dz],[x+dx,y,z+dz],[x+dx,y+h,z+dz],[x-dx,y+h,z-dz]],
   i%2?'697e3d':'869e5c','leaf',undefined,[0,.91,.25],[.55,.55,1,1])
 }
}
function vase(x,z){
 const c='3f5650'
 pole(x,.072,z,.198,.45,c,14,.328)
 pole(x,.522,z,.328,.118,c,14,.29)
 pole(x,.64,z,.307,.044,'566c62',14)
 pole(x,.682,z,.257,.014,'605140',12)
 for(let i=-2;i<=2;i++){
  const a=i*2.68,dx=Math.cos(a)*.293,dz=Math.sin(a)*.293,h=1.05+i*.176
  beam([x,.671,z],[x+dx,h+.23,z+dz],.018,'6a6337','solid',.012)
  plant(x+dx,h,z+dz,.562)
 }
 block(x,z,.655,.655,1.53,.001,false)
 shade(x,z,1.55,.052)
}

function pendant(x,z,drop){
 const y=3.62-drop
 pole(x,y+.33,z,.012,drop+2.16,ink,5)
 pole(x,y-.277,z,.114,.046,bronze,10)
 pole(x,y-.232,z,.136,.105,lamp,12,.235,'lit')
 pole(x,y-.127,z,.235,.316,lamp,12,.245,'lit')
 pole(x,y+.189,z,.245,.112,lamp,12,.122,'lit')
 pole(x,y+.297,z,.108,.071,bronze,10)
 for(let j=0;j<4;j++)pole(x,y-.092+.078*j,z,.24+j*.002,.008,'c19b65',12)
}
function teaSet(x,y,z){
 at(x,z,.09,()=>{
  box(0,y,0,.64,.037,.32,'46332a')
  for(let j=-4;j<=4;j++)slab(j*.062,y+.038,0,.033,.274,'a37c53')
  for(const s of [-1,1]){
   pole(s*.224,y+.041,.055,.032,.039,porcelain,9,.048)
   pole(s*.224,y+.081,.055,.043,.002,'985c28',9)
  }
  const clay='955137'
  pole(0,y+.042,-.04,.063,.051,clay,10,.094)
  pole(0,y+.093,-.04,.094,.067,clay,10,.062)
  pole(0,y+.16,-.04,.072,.018,'b26940',10,.024)
  pole(0,y+.178,-.04,.015,.022,clay,7)
  beam([-.065,y+.09,-.04],[-.139,y+.161,-.04],.032,clay,'solid',.013)
  beam([.065,y+.137,-.04],[.126,y+.157,-.04],.012,clay)
  beam([.126,y+.157,-.04],[.139,y+.103,-.04],.012,clay)
  beam([.139,y+.103,-.04],[.069,y+.08,-.04],.012,clay)
 })
}
function chair(){
 for(let s of [-1,1]){
  for(let t of [-1,1])beam([s*.216,.09,t*.214],[s*.197,.514,t*.192],.032,walnut)
  box(s*.197,.238,0,.031,.021,.39,cedar)
  beam([s*.197,.477,-.192],[s*.225,.963,-.262],.026,cedar)
 }
 box(0,.462,0,.514,.065,.492,cedar)
 box(0,.531,.008,.461,.057,.44,'97825f')
 box(0,.739,-.23,.372,.095,.045,walnut)
 box(0,.908,-.27,.582,.083,.079,cedar)
}
function setting(x,z){
 at(x,z,0,()=>{
  box(0,.77,0,1.52,.093,.86,cedar)
  for(let j=-2;j<=2;j++)slab(0,.865,j*.165,1.49,.159,j%2?'95643f':'845338')
  box(0,.663,0,1.394,.111,.73,walnut)
  for(let s of [-1,1]){
   for(let t of [-1,1])box(s*.608,.092,t*.298,.079,.679,.078,walnut)
   at(s*1.105,0,s*PI/2,chair)
  }
  shade(0,0,1.55,.09,3.36)
  block(0,0,2.72,.84,1.03,.04,false)
  teaSet(0,.866,0)
  pendant(0,0,1.095)
 })
}
// The counter photograph shows an ash cabinet, a square framed poem,
// a small pine, and an inclined till. Their exact offsets are inferred.
function reception(){
 box(0,.108,-3.867,3.34,4.011,.11,'e7dbc9')
 box(-.15,1.674,-3.775,.923,.923,.057,'632e24')
 label(-.15,1.703,-3.736,.861,.861,(c,w,h)=>{
  c.fillStyle='#f1eee6';c.fillRect(0,0,w,h)
  c.fillStyle='#c9ab7c';c.fillRect(51,51,w-102,h-102)
  c.fillStyle='#e7d3af';c.fillRect(56,56,w-112,h-112)
  const verse='茶香叶嫩芽慕诗客爱僧家碾雕白玉罗织红纱铫煎黄蕊色碗转曲尘花'
  for(const [i,ch] of Array.from(verse).entries()){
   text(c,ch,390-Math.floor(i/7)*72,111+(i%7)*47,43,'#423329',script,470)
  }
  c.fillStyle='#93402d';c.fillRect(91,341,26,26)
 },512,512)
 box(.45,1.483,-3.77,.154,.134,.039,'dfd5c6')
 plane(.45,1.52,-3.747,.112,.077,'657779')
 box(0,.118,-3.49,3.303,.781,.588,'988476')
 box(0,.899,-3.49,3.34,.046,.658,'d6c0a7')
 for(let i=0;i<6;i++){
  const x=(i-2.5)*.548
  box(x,.163,-3.184,.542,.716,.024,'b8a493')
  box(x+(i%2?-.223:.223),.695,-3.157,.025,.025,.052,'907756')
 }
 // Irregular, flattened clusters on a bent trunk.
 box(.739,.945,-3.458,.41,.143,.294,'55392e')
 slab(.739,1.089,-3.458,.386,.274,'5b4d30')
 beam([.71,1.087,-3.48],[.827,1.388,-3.42],.052,'574334','solid',.04)
 beam([.827,1.388,-3.42],[.752,1.764,-3.49],.04,'4b3729','solid',.015)
 for(let i=0;i<8;i++){
  const x=.76+Math.cos(i*3.72)*(.317-.032*i),y=1.384+i*.069,z=-3.443+Math.sin(i*3.72)*.146
  beam([.786,y-.118,-3.452],[x,y,z],.018,'60422d','solid',.008)
  for(let j=0;j<5;j++){
   const t=j*2.4,X=x+.089*Math.sin(t),Z=z+.078*Math.cos(t)
   pole(X,y-.014+.024*Math.sin(t),Z,.092,.078,j%2?'465434':'5e6c41',6,.037)
  }
 }
 at(1.38,-2.31,-.49,()=>{
  box(0,1.144,0,.34,.132,.273,'817e78')
  box(0,1.27,-.006,.083,.227,.062,'464644')
  const screen=[[-.19,1.314,.1],[.19,1.314,.1],[.19,1.59,-.048],[-.19,1.59,-.048]]
  face(screen,'413f40');face([...screen].reverse(),'464746')
  for(let i=0;i<4;i++)beam(screen[i],screen[(i+1)%4],.014,'262526')
 })
}
// Planting and weathered stone near the foot of the stairs. The photos
// do not establish the full outline of the room behind the shopfront.
function rockGarden(){
 box(0,.089,0,1.794,.253,.867,'987457')
 slab(0,.345,0,1.722,.798,'62584a')
 for(let j=0;j<9;j++){
  const x=(j-4)*.161,z=.096*Math.sin(j*2.14),h=.41+.69*Math.sin((j+1)*.333)+.139*Math.cos(j*2.54)
  pole(x,.346,z,.228,h,'5b4c3b',7,.128)
  for(let k=0;k<4;k++)pole(x+.104*Math.sin(k*2.14),.286+h*.93,z+.112*Math.cos(k*2.14),.124,.132,
   ['646433','75814e','5b6c42','564732'][k],6,.061)
 }
 for(let j=0;j<3;j++){
  const x=-.563+j*.539,h=1.79+j*.204
  beam([x,.32,-.198],[x-.158,h,-.19],.017,'716640')
  for(let k=0;k<4;k++)plant(x-.133+.126*Math.sin(k*2.41+j),h-.55+.14*k,-.172,.27)
 }
 block(0,0,1.79,.856,1.8,.08,false)
}
function bar(){
 box(0,.084,-4.025,11.42,4.12,.186,'ae8561')
 block(0,-4.057,11.46,.26,4.21,.02,false)
 reception()
 at(-6.6,-2.972,-.07,rockGarden)
 for(let s of [-1,1]){
  at(s*3.512,-3.68,0,()=>{
   box(0,.15,0,3.43,.81,.58,cedar)
   for(let j=-2;j<=2;j++)box(j*.667,.22,.303,.656,.693,.034,'936545')
   for(let j=-1;j<=1;j++)box(j*1.66,.978,0,.044,2.58,.49,walnut)
   for(let i=0;i<4;i++){
    const y=.955+.657*i
    box(0,y,0,3.44,.051,.538,walnut)
    box(0,y-.014,.189,3.22,.018,.031,lamp,'lit')
    for(let j=0;j<8;j++){
     const x=(j-3.5)*.386,h=.253+.036*(j%3)
     const c=['859580','6d4440','c39858','506263'][((j>>1)+i)%4]
     pole(x,y+.052,0,.098,h,c,8)
     pole(x,y+.052+h,0,.103,.037,gold,8)
     plane(x,y+.142,.098,.088,.122,'e6d2a5')
    }
   }
  })
  pendant(s*1.383,-2.34,.874)
 }
 box(0,.084,-2.25,4.49,.976,.816,'bbaa94')
 for(let i=-2;i<=2;i++)box(i*.887,.158,-1.825,.88,.87,.048,'c0afa0')
 box(0,.161,-1.794,4.43,.038,.037,'ab9785')
 box(0,1.062,-2.25,4.61,.082,.95,'d5c6ac')
 block(0,-2.25,4.62,.96,1.18,0,false)
 teaSet(-.846,1.144,-2.18)
}
export function teaDetails(){
 section('C4 · Tea house and glass lift')
 at(...start,a,()=>{
  at(4,-10,-PI/2,()=>{
   for(const s of [-1,1]){
    for(const z of [-1.411,1.684])setting(4.23*s,z)
    vase(s*6.49,2.235)
   }
   // Framed tea verse and an ink-red seal, inspired by the photo essay.
   for(const s of [-1,1])for(const i of [0,1]){
    const x=s*(5.99+i*.932)
    box(x,1.157,-3.765,.83,2.41,.068,walnut)
    label(x,1.224,-3.724,.735,2.277,(c,W,H)=>{
     c.fillStyle='#e8dbbf';c.fillRect(0,0,W,H)
     const lines=['茶香叶嫩芽','慕诗客爱僧家','碾雕白玉罗织红纱','铫煎黄蕊色碗转曲尘花']
     const phrase=lines[(s<0?2:0)+i]
     for(const [j,ch] of Array.from(phrase).entries())text(c,ch,W*.5,H*(.11+.758*j/(phrase.length-1)),Math.min(116,H*.71/phrase.length),'#382720',script,500)
     c.fillStyle='#a43229';c.fillRect(W*.18,H*.883,31,31)
    },256,768)
   }
   bar()
  })
 })
}

