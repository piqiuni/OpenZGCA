import {SLAB,slabPoint} from './slab.js';

// Optional off-line scouting point. It has no feature score of its own.
export const leePocket = {
  ...slabPoint(0,.44),id:'slab',name:'Lee Pocket',zh:'背風窩',kind:'slab',route:1,
  start:[SLAB.x-55*SLAB.slope,SLAB.d-55,18,Math.atan(SLAB.slope)]
};
