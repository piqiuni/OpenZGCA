import * as T from 'three'
import { createGame, Direction } from '2048-engine'
import { createIcons, RotateCcw, X } from 'lucide'

const directions = {KeyW:'UP',KeyA:'LEFT',KeyS:'DOWN',KeyD:'RIGHT',ArrowUp:'UP',ArrowDown:'DOWN',ArrowLeft:'LEFT',ArrowRight:'RIGHT'}
const colors = ['#294453','#80e4c4','#82c7ef','#ffc96e','#fa936f','#ee879c','#b9acff']

export function deskGames(scene,redraw,host,onChange) {
  const toolbar = document.createElement('div')
  toolbar.id = 'deskGames'
  toolbar.hidden = true
  toolbar.setAttribute('aria-label','书桌电脑')
  toolbar.innerHTML = `<button data-game="merge">数字叠叠</button><button data-game="mine">星岩采集</button>
    <button title="重新开始" aria-label="重新开始" data-restart><i data-lucide="rotate-ccw"></i></button>
    <button title="退出电脑" aria-label="退出电脑" data-exit><i data-lucide="x"></i></button>`
  host.after(toolbar)
  createIcons({icons:{RotateCcw,X}})
  const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d')
  canvas.width=960
  canvas.height=540
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  const screen = new T.Mesh(new T.PlaneGeometry(.51,.282),new T.MeshBasicMaterial({map:texture}))
  screen.position.set(2.36,1.065,.178)
  screen.userData.action = 'computer'
  scene.add(screen)
  let mode = 'merge', game, mine, frame, last, touch
  function rect(x,y,w,h,r,color) {
    ctx.fillStyle = color
    ctx.beginPath(); ctx.roundRect(x,y,w,h,r); ctx.fill()
  }
  function text(value,x,y,size,color='#fff') {
    ctx.fillStyle = color
    ctx.font = `bold ${size}px "Segoe UI",sans-serif`
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(value,x,y)
  }
  function board() {
    const {board,score,status} = game.currentState
    rect(0,0,960,540,0,'#132f3d')
    text('数字叠叠',217,140,51,'#8de6ca')
    text('得分',217,233,24)
    text(score,217,298,66,'#ffcf85')
    text(status.isWon ? '达成 2048' : status.hasPossibleMoves ? '目标  2048' : '本局结束',217,411,27)
    board.forEach((row,i) => row.forEach((tile,j) => {
      const x = 440+j*124, y = 26+i*124
      rect(x,y,114,114,15,colors[tile ? (Math.log2(tile.value)-1)%6+1 : 0])
      if (tile) text(tile.value,x+57,y+55,tile.value>999 ? 35 : 47,'#102d38')
    }))
  }
  function reset() {
    if (mode === 'merge') game = createGame()
    else mine = {angle:0,time:0,length:40,velocity:0,score:0,tries:12,items:Array.from({length:15},(_,i) => ({
      x:110+(i%5)*180+Math.random()*45,y:200+Math.floor(i/5)*128+Math.random()*40,r:20+Math.random()*14, gem:i%3===0,
    }))}
    paint()
  }
  function quarry(dt) {
    const m = mine
    if (!m.velocity && m.tries) m.angle = Math.sin(m.time+=dt*1.72)*1.24
    m.length += dt*m.velocity
    const x = 480+Math.sin(m.angle)*m.length, y = 68+Math.cos(m.angle)*m.length
    if (m.velocity>0) {
      m.cargo = m.items.find(i => Math.hypot(i.x-x,i.y-y)<i.r+10)
      if (m.cargo || x<12 || x>948 || y>520) m.velocity = m.cargo ? -390 : -720
    }
    if (m.cargo) Object.assign(m.cargo,{x,y})
    if (m.velocity<0 && m.length<=40) {
      if (m.cargo) {
        m.score += m.cargo.gem ? 150 : 60
        m.items.splice(m.items.indexOf(m.cargo),1)
        m.cargo = null
      }
      m.tries--; m.velocity=0; m.length=40
    }
    rect(0,0,960,540,0,'#162638')
    for (let i=0;i<5;i++) {
      ctx.beginPath(); ctx.moveTo(0,540)
      for (let j=0;j<=16;j++) ctx.lineTo(j*60,140+i*96+Math.sin(i+j*3.4)*38)
      ctx.lineTo(960,540);ctx.fillStyle=['#284057','#31465a','#26384f','#1f3146','#192a3c'][i];ctx.fill()
    }
    for (const item of m.items) {
      ctx.save();ctx.translate(item.x,item.y);ctx.rotate(.55)
      const r=item.r
      rect(-r,-r,r*2,r*2,item.gem ? 6 : r*.76,item.gem ? '#69f8dc' : '#fabb51')
      rect(-r*.64,-r*.66,r*.75,r*.32,5,'#ffffffaa');ctx.restore()
    }
    ctx.strokeStyle='#e3f7ff';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(480,68);ctx.lineTo(x,y);ctx.stroke()
    rect(x-16,y-10,32,20,7,'#ff816f');rect(436,43,88,35,11,'#acc4d5')
    text(`得分  ${m.score}`,122,52,30);text(`剩余  ${m.tries}`,835,52,30)
    if (!m.tries) {rect(262,214,436,110,16,'#102634ee');text(m.score>=800?'采集成功':'本局结束',480,270,43)}
  }
  function paint(dt=0) {
    if (mode==='merge') board()
    else quarry(dt)
    texture.needsUpdate = true
    redraw()
  }
  function loop(now) {
    if (toolbar.hidden || mode!=='mine') return
    paint(Math.min(.035,(now-last)/1000));last=now
    if (mine.tries) frame=requestAnimationFrame(loop)
  }
  function select(id,restart=false) {
    cancelAnimationFrame(frame)
    mode=id
    for (const b of toolbar.querySelectorAll('[data-game]')) b.setAttribute('aria-pressed',b.dataset.game===mode)
    if (restart || !(mode==='merge' ? game : mine)) reset()
    else paint()
    last=performance.now()
    if (mode==='mine' && !toolbar.hidden) frame=requestAnimationFrame(loop)
  }
  function play(dir) {
    if (mode==='merge' && dir) {game.move(Direction[dir]);paint()}
    if (mode==='mine' && mine.tries && !mine.velocity) mine.velocity=720
  }
  function keydown(e,key) {
    if (key==='Escape' || key==='KeyG' || key==='KeyE') {
      e.stopPropagation()
      if (!e.repeat) close()
    } else if (directions[key] || key==='Space') {
      e.preventDefault()
      if (!e.repeat) play(directions[key])
    }
  }
  host.addEventListener('pointerdown',e=>{
    if (toolbar.hidden) return
    touch=[e.clientX,e.clientY]
    host.setPointerCapture(e.pointerId)
  })
  host.addEventListener('pointerup',e=>{
    if (!touch || toolbar.hidden) return
    const dx=e.clientX-touch[0],dy=e.clientY-touch[1]
    touch=null
    if (mode==='mine') play()
    else if (Math.hypot(dx,dy)>12) play(Math.abs(dx)>Math.abs(dy) ? (dx>0?'RIGHT':'LEFT') : (dy>0?'DOWN':'UP'))
  })
  function close() {
    if (toolbar.hidden) return
    cancelAnimationFrame(frame)
    toolbar.hidden=true
    touch=null
    onChange()
  }
  for (const b of toolbar.querySelectorAll('[data-game]')) b.onclick=()=>select(b.dataset.game)
  toolbar.querySelector('[data-restart]').onclick=()=>select(mode,true)
  toolbar.querySelector('[data-exit]').onclick=close
  select(mode)
  return {screen,keydown,close,get active(){return !toolbar.hidden},
    open(){toolbar.hidden=false;select(mode);onChange()}}
}
