import * as T from 'three';
import {clamp,smooth} from './terrain.js';

// A sluff tongue is metres wide. Keep a separate, coarser map so that a
// wave running ahead of the rider never uses the last fine ski-track page.
// Each page covers 48 metres at two samples/m with one texel of overlap.
const side=98,area=side*side,cols=24,rows=34;
export function runnels(){
  const map=new Uint8Array(cols*rows),data=new Uint8Array(256*area);
  const lut=new T.DataTexture(map,cols,rows,T.RedFormat);
  const relief=new T.DataArrayTexture(data,side,side,256);
  relief.format=T.RedFormat;
  relief.minFilter=relief.magFilter=T.LinearFilter;
  lut.needsUpdate=relief.needsUpdate=true;
  let next=1;
  function settle(s){
    if(Math.round(s.t*120)%4||!s.sluff.length)return;
    let changed=false;
    for(const p of s.sluff){
      // Skip the free-falling part of a cascade and the first puff of spray.
      if(p.age<.48||p.mass<.16||p.y-p._g.y>.27||p.vd<2.6||p._g.surface==='rock')continue;
      const width=p.radius*(.79+.1*Math.sin(p.d*1.74+p.x*.33));
      const r=Math.max(1.36,width*2);
      const amount=Math.min(1,p.mass)*smooth(.48,1.36,p.age)*smooth(2,9,p.vd);
      const power=(p.slab?86:121)*amount/r;
      if(power<.45)continue;
      const x=(p.x+576)*2,d=(p.d+192)*2;
      const j0=Math.floor((d-r-1)/96),i0=Math.floor((x-r-1)/96);
      for(let j=Math.max(0,j0);j<=Math.min(rows-1,j0+1);j++){
        const v=d-j*96+1;
        if(v+r<0)continue;
        for(let i=Math.max(0,i0);i<=Math.min(cols-1,i0+1);i++){
          const u=x-i*96+1;
          if(u+r<0)continue;
          const k=i+j*cols;
          let page=map[k];
          if(!page){
            if(next>=256)continue;
            page=map[k]=next++;
            data.fill(0,page*area,(page+1)*area);
            lut.needsUpdate=true;
          }
          for(let b=Math.max(0,Math.floor(v-r));b<Math.min(side,v+r);b++){
            const z=(b+.5-v)/r;
            for(let a=Math.max(0,Math.floor(u-r));a<Math.min(side,u+r);a++){
              const dx=(a+.5-u)/r;
              const weight=clamp(1-dx*dx-z*z);
              if(weight<=0)continue;
              const index=page*area+b*side+a;
              data[index]=Math.min(255,data[index]+power*Math.sqrt(weight));
            }
          }
          changed=true;
          relief.addLayerUpdate(page);
        }
      }
    }
    if(changed)relief.needsUpdate=true;
  }
  function save(fade=false){
    const copy=data.slice(0,next*area);
    if(fade)for(let i=area;i<copy.length;i++)copy[i]*=.78;
    return {map:map.slice(),copy,next};
  }
  function restore(value){
    next=value?.next||1;
    if(value){
      data.set(value.copy);
      map.set(value.map);
      for(let i=1;i<next;i++)relief.addLayerUpdate(i);
      relief.needsUpdate=true;
    }else map.fill(0);
    lut.needsUpdate=true;
  }
  const uniforms={runnelMap:{value:lut},runnelBed:{value:relief}};
  return {uniforms,save,restore,settle,count:()=>next-1};
}

export const runnelShader=/*glsl*/`
uniform sampler2D runnelMap;
uniform highp sampler2DArray runnelBed;
float passage(vec2 p,float dist){
  if(dist>185.)return 0.;
  vec2 place=(p+vec2(576.,192.))/48.;
  float page=floor(.5+255.*texelFetch(runnelMap,ivec2(place),0).r);
  if(page<.5)return 0.;
  vec3 st=vec3((fract(place)*96.+1.)/98.,page);
  return textureLod(runnelBed,st,0.).r*(1.-smoothstep(84.,185.,dist));
}
`;
