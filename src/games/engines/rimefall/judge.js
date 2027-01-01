import {FINISH,clamp,smooth,height} from './terrain.js';
import {features} from './course.js';

// The outer gullies continue far below the corral. Their finish follows
// the same elevation as the arch, joining its level shelf near the middle.
export const BASE_ELEVATION = height(0, FINISH);
const BASE_ENTRY = FINISH - 40;
export function finishZone(x, d) {
  return d >= BASE_ENTRY && Math.abs(x) >= 60 ? 'open' : 'corral';
}

// The same crossing rule serves the judges and the headless ride probes.
// Even across the base contour an air needs a successful landing.
export function finishAt(s) {
  if (s.crashed || !s.grounded || s.d < BASE_ENTRY) return null;
  if (s.finishSide) return 'side';
  const zone = finishZone(s.x, s.d);
  return s.d >= FINISH || (zone === 'open' && s.y <= BASE_ELEVATION) ? zone : null;
}

// A running scorecard contains only observations. No line id or autopilot
// input is supplied to the judges. One crossed ridge counts once.
export function createJudge() {
  return {
    d:0,start:0,time:0,exposure:0,difficulty:0,style:0,
    lineAirs:[],styleAirs:[],cleanAir:0,
    slips:0,stalls:0,slow:0,shaky:0,hits:0,heavy:0,backseat:0,
    sluffs:0,sluffLoss:0,sluffPeak:0,lastSluff:-10,
    edged:0,turns:0,linked:0,arc:0,side:0,lastTurn:-10,
    airs:0,stomps:0,tricks:0,airTime:0,peak:0,high:0,bestAir:null,
    features:[],seen:{},through:{},moves:{},signature:{},moments:[],credit:null,
    crashed:false,finished:false,finishZone:null,finishSide:0
  };
}

// Only the instantaneous part of an award belongs on its label. Ongoing
// progress, risk, edge work and hesitation keep moving the total in between.
function notice(j,prior,type,t,id=null) {
  const delta=round(scorecard(j).total-prior);
  if(!delta&&!id||type==='link'&&j.credit&&t-j.credit.t<1.86)return;
  j.credit={type,t,delta,id};
}

function recognize(j,f,s,how,weight){
  if(j.seen[f.id])return;
  const prior=how==='ride'?scorecard(j).total:0;
  j.seen[f.id]=how;
  j.features.push(f.id);
  j.difficulty+=weight;
  j.moments.push({type:'feature',id:f.id,t:s.t,how});
  if(how==='ride')notice(j,prior,'ride',s.t,f.id);
}

function routeCredit(j,s,progress) {
  for(const f of features){
    if(j.seen[f.id]||f.kind==='cliff')continue;
    const delta=s.d-f.d;
    if(Math.abs(delta)>26)continue;
    const offset=Math.abs(s.x-f.x-f.slope*delta);
    if(offset>f.width*.5)continue;
    const length=f.drop?5:13;
    // A hop over a rib from another line need not count as riding its spine.
    if(!s.grounded||Math.abs(delta)>length*1.37)continue;
    const meters=(j.through[f.id]||0)+progress;
    j.through[f.id]=meters;
    if(delta<(f.drop?.8:4)||meters<length)continue;
    const points={lip:.74,pillow:.90,bowl:.49,spine:1.5,chute:1.56,couloir:2.06};
    recognize(j,f,s,'ride',points[f.kind]);
  }
}

function flight(j,e){
  if(e.grade==='crash'||e.airTime<.21||e.maxHeight<.17)return;
  const prior=scorecard(j).total;
  const amplitude=Math.sqrt(e.maxHeight);
  for(const f of features){
    if(!f.drop||j.seen[f.id]||e.fromD>f.d+3.4||e.d<f.d+2.5)continue;
    const u=clamp((f.d-e.fromD)/Math.max(.001,e.d-e.fromD));
    if(Math.abs(e.fromX+(e.x-e.fromX)*u-f.x)>f.width*.5)continue;
    if(e.maxHeight<f.drop*(f.kind==='cliff'?.36:.15))continue;
    recognize(j,f,e,'air',f.kind==='cliff'?.96:1.06);
  }
  // Physical size earns the same credit on an unmarked outcrop. Repeat
  // variations have diminishing value, a clean straight air still counts.
  const spin=Math.abs(e.spin)/360, flip=Math.abs(e.flip)/360;
  const moves=e.grabs||[];
  const code=[e.spin,e.flip,...moves].join('/');
  const repeats=j.signature[code]||0;
  // A pop near a standstill can clear a metre vertically on flat snow.
  // Use distance in both axes to preserve full credit on traversing airs.
  const travel=Math.hypot(e.x-e.fromX,e.d-e.fromD);
  const scale=smooth(.86,2.15,e.maxHeight)*smooth(2,8,travel);
  // Transfers add a smaller bonus. They cost only that fraction of a
  // grab's novelty, so adding a transfer won't spoil a later single hold.
  let moveBonus=0,weight=1;
  for(const g of moves){
    const priorWeight=j.moves[g]||0;
    moveBonus+=(1.2-.74*priorWeight)*weight;
    if(scale*weight>priorWeight)j.moves[g]=scale*weight;
    weight*=.30;
  }
  // A low hop spends less novelty than the same trick on a big drop.
  if(scale>0)j.signature[code]=repeats+scale;
  const rotation=Math.sqrt(spin)*1.33+Math.sqrt(flip)*2.32+(flip&&spin?.94:0);
  const time=clamp(e.airTime/1.6);
  const style=(rotation+moveBonus+.58*clamp(e.grabTime))/(1+.55*repeats);
  const factor=e.grade==='stomped'?1:e.grade==='heavy'?.78:.44;
  // Keep the best six airs. Small hops on a straight glide can't replace
  // finding relief, and an extra small air never displaces a stronger one.
  j.style+=topSix(j.styleAirs,(.6*amplitude+time*.7+style)*factor*scale);
  j.difficulty+=topSix(j.lineAirs,Math.min(3.4,.42*amplitude+.087*e.maxHeight)*scale);
  j.airs++;
  j.airTime+=e.airTime;
  j.high=Math.max(j.high,e.maxHeight);
  if(spin||flip||moves.length)j.tricks++;
  if(e.grade==='heavy')j.heavy++;
  if(e.grade==='back-seat')j.backseat++;
  if(e.grade==='stomped'){j.stomps++;j.cleanAir+=scale;}
  const pass=j.moments.at(-1);
  notice(j,prior,'air',e.t,pass?.t===e.t?pass.id:null);
  j.moments.push(e);
  if(!j.bestAir||e.maxHeight>j.bestAir.maxHeight)j.bestAir=e;
}

function topSix(arr,val){
  if(!val||arr.length===6&&arr[5]>=val)return 0;
  arr.push(val);arr.sort((a,b)=>b-a);
  return val-(arr.length>6?arr.pop():0);
}

export function observe(j,s,dt){
  if(j.finished||j.crashed)return;
  const progress=Math.max(0,Math.min(s.d,FINISH)-j.d);
  j.d+=progress;j.time+=dt;
  j.peak=Math.max(j.peak,s.speed);
  if(!s.crashed){
    routeCredit(j,s,progress);
    const edge=Math.abs(s.edge);
    if(s.grounded&&s.d>12&&s.d<1050){
      const steepness=smooth(.58,1.20,-s.dd);
      const risk=steepness+(s.surface==='ice'?.52:s.surface==='crust'?.12:0)+
        .48*smooth(.3,.85,Math.abs(s.dx));
      j.exposure+=progress*risk;
      j.slips+=dt*smooth(.54,1.21,Math.abs(s.skid))*smooth(2,8,s.speed);
      j.stalls+=dt*(1-smooth(.7,2.8,s.speed));
      j.slow+=dt*(1-smooth(2.8,8,s.speed));
      j.shaky+=dt*s.wobble;
      // Build an arc on one edge. Credit a linked pair only after both
      // have length, avoiding extra points for tapping the keys rapidly.
      if(edge>.13&&s.speed>6&&s.brake<.5){
        const side=Math.sign(s.edge);
        j.edged+=progress*smooth(.10,.51,edge);
        if(j.side!==side){
          j.side=side;
          j.arc=0;
        }
        const old=j.arc;
        j.arc+=dt*s.speed*edge;
        if(old<4.9&&j.arc>=4.9){
          const link=s.t-j.lastTurn<4.9;
          const prior=link?scorecard(j).total:0;
          j.turns++;
          if(link){j.linked++;notice(j,prior,'link',s.t);}
          j.lastTurn=s.t;
        }
      }
    }
  }
  for(const e of s.events){
    if(e.type==='land') flight(j,e);
    else if(e.type==='sluff'){
      const prior=scorecard(j).total;
      // Several contacts can come from the same wave. Count 45% of
      // each hit, topping up the strongest one to full value. A light
      // first brush cannot discount a bigger impact a moment later.
      const loss=1.4*clamp((e.mass??.65)/.65,.30,1);
      const peak=s.t-j.lastSluff<1.15?j.sluffPeak:0;
      j.sluffLoss+=.45*loss+.55*Math.max(0,loss-peak);
      j.sluffPeak=Math.max(peak,loss);
      j.lastSluff=s.t;
      j.sluffs++;
      notice(j,prior,'sluff',s.t);
    }
    else if(e.type==='crash')j.crashed=true;
  }
  const zone=finishAt(s);
  if(zone){
    j.finished=true;
    j.finishSide=s.finishSide||0;
    j.finishZone=zone;
    // The open contour represents a full descent. Stopping at the
    // spectator barrier earns only the distance actually ridden.
    if(zone!=='side')j.d=FINISH;
  }
}

const round=x=>Math.round(x*10)/10;
export const categories={line:25,air:25,fluidity:15,control:20,technique:15};
export function scorecard(j){
  const fraction=clamp((j.d-j.start)/FINISH);
  const score=(n,limit)=>round(clamp(n,0,limit));
  const line=score(4*fraction+Math.min(5,j.exposure*.021)+j.difficulty,25);
  const air=score(j.style*.83,25);
  const fluidity=score(15*fraction-j.stalls*1.63-j.slow*.31-j.slips*.31-j.backseat*.64,15);
  const control=score(16*fraction+Math.min(4,j.edged*.048)-j.shaky*.89-j.heavy*1.08-j.sluffLoss-j.backseat*3.72,20);
  const technique=score(2.5*fraction+Math.min(5,j.edged*.027)+Math.min(5,(j.linked+j.turns*.32)*.38)+
    Math.min(2.5,j.cleanAir*.75)-j.slips*.25-j.backseat*1.4,15);
  const total=j.crashed?0:round(line+air+fluidity+control+technique);
  return {line,air,fluidity,control,technique,total};
}

// For personal records, attribute a route only if most of its features
// were actually visited. Mixed runs still compete and earn overall medals.
export function riddenLine(j){
  const counts=[0,0,0];
  for(const id of j.features)counts[Number(id[0])]++;
  const n=Math.max(...counts);
  return n>=4&&counts.indexOf(n)===counts.lastIndexOf(n)?counts.indexOf(n):-1;
}
