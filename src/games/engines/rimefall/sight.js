import {height} from './terrain.js';
import {stoneHeight} from './outcrops.js';

// Sight line from a long lens on the far ridge. A rib west of The Spindle
// hides several seconds of the line from a more central position.
export const judgeEye=Object.freeze({x:-805,y:-348,d:2740});
export function visibleAcross(s,eye=judgeEye){
  const body=s.y+.73;
  const inv=1/(eye.d-s.d);
  for(let k=.45;k<=1280-s.d;k+=k<35?.48:k<100?1:2){
    const x=s.x+(eye.x-s.x)*k*inv,d=s.d+k;
    const y=body+(eye.y-body)*k*inv;
    if(y<=height(x,d)||k<35&&y<=stoneHeight(x,d))return false;
  }
  return true;
}
