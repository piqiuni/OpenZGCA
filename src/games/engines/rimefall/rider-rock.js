import { Vector3 } from 'three';
import { clamp, smooth } from './terrain.js';
import { createState, crash, step, STEP } from './physics.js';
import { groundHeight, snowNormal } from './rider-gear.js';

// The tumble follows the continuous snow surface. A separate, repeatable
// support curve keeps the camera and rig on the exposed facets of a rock.
// Sample it once per impact. A replay can jump directly to any pose.
const paths=new WeakMap();
const stride=3,interval=stride*STEP;
const {min,max}=Math;

function project(p,n){
  let lift=0;
  for(let i=0;i<16;i++){
    const rise=groundHeight(p.x+n.x*lift,p.z+n.z*lift)-p.y-n.y*lift;
    if(rise<.002)break;
    lift+=clamp(rise*n.y,.024,.434);
  }
  return lift;
}
function generate(hit){
  const {x,d,y,vx,vd,vy,speed,heading}=hit;
  const ghost=Object.assign(createState(x,d,speed,heading),{y,vx,vd,vy});
  crash(ghost,'rock');
  const rows=[];
  for(let i=0;i<=Math.ceil(5/interval);i++){
    const p=new Vector3(ghost.x,ghost.y,-ghost.d);
    const n=snowNormal(p.x,p.z,new Vector3());
    rows.push({p,n,h:project(p,n)});
    if(i>48&&ghost.speed<.015)break;
    for(let j=0;j<stride;j++)step(ghost);
  }
  // Bound the rise and fall over a sharp corner. A shoulder-width body
  // bridges small notches, instead of dropping into each crack.
  const last=rows.length-1;
  for(let i=last-1;i>=0;i--)rows[i].h=max(rows[i].h,rows[i+1].h-.227);
  for(let i=1;i<=last;i++)rows[i].h=max(rows[i].h,rows[i-1].h-.186);
  const tmp=new Vector3();
  for(const row of rows){
    const {n,p,h}=row;
    const {x,y,z}=tmp.copy(p).addScaledVector(n,h);
    const normal=new Vector3(groundHeight(x-.46,z)-groundHeight(x+.46,z),.92,
      groundHeight(x,z-.46)-groundHeight(x,z+.46)).normalize();
    row.plane=n.clone().lerp(normal,.721*smooth(1.12,.206,y-groundHeight(x,z))).normalize();
    row.offset=n.clone().multiplyScalar(h);
  }
  return rows.map((row,i)=>{
    const offset=new Vector3(),plane=new Vector3();
    for(let j=-2;j<=2;j++){
      const w=(3-Math.abs(j))/9;
      const a=rows[clamp(i+j,0,last)];
      offset.addScaledVector(a.offset,w);
      plane.addScaledVector(a.plane,w);
    }
    return {offset,plane:plane.normalize()};
  });
}

export function rockSupport(s,point,normal){
  point.set(s.x,s.y,-s.d);
  const hit=s.crashStart;
  if(!hit||s.reason!=='rock'){
    if(normal)snowNormal(s.x,-s.d,normal);
    return point;
  }
  let path=paths.get(hit);
  if(!path){path=generate(hit);paths.set(hit,path);}
  const tick=clamp((s.crashTime||0)/interval,0,path.length-1);
  const i=Math.floor(tick),t=tick-i;
  const a=path[i],b=path[min(path.length-1,i+1)];
  if(normal)normal.copy(a.plane).lerp(b.plane,t).normalize();
  return point.addScaledVector(a.offset,1-t).addScaledVector(b.offset,t);
}
