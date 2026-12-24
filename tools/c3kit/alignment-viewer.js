import {createIcons,Plus,Minus,Maximize,LocateFixed,RotateCcw,RotateCw,Undo2,Download} from 'lucide'

createIcons({icons:{Plus,Minus,Maximize,LocateFixed,RotateCcw,RotateCw,Undo2,Download}})

const $=id=>document.getElementById(id)
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d')
const state=window.OPENZGCA_ALIGNMENT
if (!state || !state.base?.src || !state.subject?.src) throw Error('对齐参考不完整')
const {base,subject,refs,spaceId}=state
const inside=(poly,[x,z])=>{
  let odd=false
  for(const [i,[a,b]] of poly.entries()){
    const [c,d]=poly.at(i-1)
    if((b>z)!==(d>z) && x<(c-a)*(z-b)/(d-b)+a) odd=!odd
  }
  return odd
}
$('title').textContent=spaceId.toUpperCase().replace('-F',' · ')+' 层对齐'
$('summary').textContent=refs.length ? `${refs.length} 份公开参考 · 位置待核准` : '仅有楼层参考轮廓，暂无公开模型'
for(const ref of refs){
  const li=document.createElement('li')
  li.textContent=ref.name+(state.unavailable.includes(ref.id)?'（仅轮廓）':'')
  $('refs').append(li)
}
const background=new Image(),model=new Image()
let x,z,yaw,placed,zoom=1,cx,cz,unit,drag,ready=false
const round=n=>Math.round(n*1000)/1000
function draw(editing){
  for(const [id,n] of Object.entries({x,z,yaw,angle:yaw})) if(id!==editing) $(id).value=n
  const valid=inside(state.polygon,[x,z]) && Math.abs(yaw)<=180
  $('save').disabled=!ready || !valid || !placed
  $('status').className=valid && placed?'':'warn'
  $('status').textContent=!ready?'正在绘制…':!valid?'原点超出楼层或朝向无效':placed?'位置已调整 · 尚未上传':'楼层中心占位 · 待指定位置'
  if(!ready) return
  const w=canvas.clientWidth,h=canvas.clientHeight
  unit=zoom*Math.min(w/(base.w*base.step),Math.max(1,h-92)/(base.h*base.step))
  ctx.setTransform(devicePixelRatio,0,0,devicePixelRatio,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.translate(w/2,h/2)
  ctx.scale(unit,unit)
  ctx.translate(-cx,-cz)
  ctx.drawImage(background,base.x,base.z,base.w*base.step,base.h*base.step)
  ctx.translate(x,z)
  ctx.rotate(-yaw*Math.PI/180)
  ctx.globalAlpha=.85
  ctx.drawImage(model,subject.x,subject.z,subject.w*subject.step,subject.h*subject.step)
  ctx.globalAlpha=1
  ctx.lineWidth=1.7/unit
  ctx.strokeStyle=valid?'#d15b10':'#b82121'
  ctx.strokeRect(subject.x,subject.z,subject.w*subject.step,subject.h*subject.step)
  ctx.beginPath()
  ctx.arc(0,0,5/unit,0,2*Math.PI)
  ctx.moveTo(5/unit,0);ctx.lineTo(18/unit,0)
  ctx.stroke()
}
function fit(){zoom=1;cx=base.x+base.w*base.step/2;cz=base.z+base.h*base.step/2;draw()}
function reset(){[x,z]=state.pose.point;yaw=state.pose.yaw;placed=state.placed;draw()}
function magnify(factor){
  zoom=Math.min(60,Math.max(1,zoom*factor))
  if(zoom===1) fit()
  else draw()
}
$('fit').onclick=fit
$('focus').onclick=()=>{cx=x;cz=z;zoom=1;magnify(Math.max(2,base.w*base.step/(subject.w*subject.step*2.5)))}
$('plus').onclick=()=>magnify(1.5)
$('minus').onclick=()=>magnify(1/1.5)
$('reset').onclick=()=>{reset();fit()}
function turn(angle){yaw=round((yaw+angle+540)%360-180);draw()}
$('left').onclick=()=>turn(90)
$('right').onclick=()=>turn(-90)
for(const id of ['x','z','yaw','angle']){
  $(id).oninput=()=>{
    const n=$(id).valueAsNumber
    if(!Number.isFinite(n)) {$('save').disabled=true;return}
    if(id==='x') {x=round(n);placed=true}
    else if(id==='z') {z=round(n);placed=true}
    else yaw=round(n)
    draw(id)
  }
  $(id).onchange=()=>draw()
}
const point=e=>{
  const r=canvas.getBoundingClientRect()
  return [cx+(e.clientX-r.left-r.width/2)/unit,cz+(e.clientY-r.top-r.height/2)/unit]
}
canvas.onpointerdown=e=>{
  if(!ready || !e.isPrimary || e.button>1) return
  canvas.setPointerCapture(e.pointerId)
  const [u,v]=point(e),a=yaw*Math.PI/180
  const dx=(u-x)*Math.cos(a)-(v-z)*Math.sin(a)-subject.x,dz=(u-x)*Math.sin(a)+(v-z)*Math.cos(a)-subject.z
  const hit=(dx>=0 && dz>=0 && dx<=subject.w*subject.step && dz<=subject.h*subject.step) || Math.hypot(u-x,v-z)*unit<10
  drag={id:e.pointerId,pan:e.button===1 || e.shiftKey,u,v,dx:hit?x-u:0,dz:hit?z-v:0}
  canvas.onpointermove(e)
}
canvas.onpointermove=e=>{
  if(drag?.id!==e.pointerId) return
  const [u,v]=point(e)
  if(drag.pan){cx+=drag.u-u;cz+=drag.v-v}
  else {x=round(u+drag.dx);z=round(v+drag.dz);placed=true}
  draw()
}
canvas.onlostpointercapture=()=>{drag=null}
canvas.onwheel=e=>{
  e.preventDefault()
  const [u,v]=point(e)
  magnify(e.deltaY>0?.8:1.25)
  if(zoom>1){const [a,b]=point(e);cx+=u-a;cz+=v-b;draw()}
}
$('save').onclick=()=>{
  const link=document.createElement('a')
  link.download='placement-'+spaceId+'.json'
  link.href=URL.createObjectURL(new Blob([JSON.stringify({key:state.key,spaceId,point:[x,z],yaw})],{type:'application/json'}))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),10000)
  $('status').textContent='已导出位置 · 尚未上传'
}
new ResizeObserver(()=>{
  canvas.width=canvas.clientWidth*devicePixelRatio
  canvas.height=canvas.clientHeight*devicePixelRatio
  draw()
}).observe(canvas)
reset();fit()
background.src=base.src;model.src=subject.src
Promise.all([background.decode(),model.decode()]).then(()=>{ready=true;draw()}).catch(()=>{$('status').textContent='底图无法读取，请重新生成'})
