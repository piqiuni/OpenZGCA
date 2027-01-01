import * as T from 'three';
import {stream} from './noise.js';
import {clamp,smooth} from './terrain.js';

// Weathered blocks. In one periodic volume, the closest tilted fracture
// plane supplies a facet, and its distance to the next supplies fissures.
// Normals are the gradient of the same scalar field as the dark seams.
export function faultTexture(){
  const n=64,mask=n-1,cells=8,period=cells-1;
  const rnd=stream(30593),size=n*n*n;
  const sites=new Float32Array(cells**3*7);
  for(let i=0;i<sites.length;i+=7){
    for(let k=0;k<3;k++){
      sites[i+k]=.11+.78*rnd();
      sites[i+3+k]=rnd()-.5;
    }
    sites[i+6]=rnd();
  }
  const relief=new Float32Array(size);
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=x*cells/n,v=y*cells/n,w=z*cells/n;
    const i=u|0,j=v|0,k=w|0;
    let d=9,e=9,plane=0,tone=0;
    for(let c=k-1;c<=k+1;c++)for(let b=j-1;b<=j+1;b++)for(let a=i-1;a<=i+1;a++){
      const q=7*((a & period)+cells*((b & period)+cells*(c & period)));
      const dx=a+sites[q]-u,dy=b+sites[q+1]-v,dz=c+sites[q+2]-w;
      const r=dx*dx+dy*dy+dz*dz;
      if(r<d){
        e=d;d=r;tone=sites[q+6];
        plane=dx*sites[q+3]+dy*sites[q+4]+dz*sites[q+5];
      }else if(r<e)e=r;
    }
    const seam=smooth(0,.205,Math.sqrt(e)-Math.sqrt(d));
    relief[x+n*(y+n*z)]=.15+(.12+.51*tone+.44*plane)*(.4+.6*seam)+.17*seam;
  }
  const pixels=new Uint8Array(size*4);
  const at=(x,y,z)=>relief[(x&mask)+n*((y&mask)+n*(z&mask))];
  for(let z=0;z<n;z++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=4*(x+n*(y+n*z));
    pixels[i]=255*clamp(.5+1.4*(at(x-1,y,z)-at(x+1,y,z)));
    pixels[i+1]=255*clamp(.5+1.4*(at(x,y-1,z)-at(x,y+1,z)));
    pixels[i+2]=255*clamp(.5+1.4*(at(x,y,z-1)-at(x,y,z+1)));
    pixels[i+3]=255*clamp(at(x,y,z));
  }
  const tex=new T.Data3DTexture(pixels,n,n,n);
  tex.format=T.RGBAFormat;
  tex.wrapS=tex.wrapT=tex.wrapR=T.RepeatWrapping;
  tex.magFilter=T.LinearFilter;
  tex.minFilter=T.LinearMipmapLinearFilter;
  tex.generateMipmaps=true;
  tex.needsUpdate=true;
  return tex;
}

export const rockShader=/*glsl*/`
uniform highp sampler3D fracture;
// Shared world-space shading across cut banks and protruding blocks. Inclined
// bedding dips slightly against the fall line. Frost follows upward facets.
vec4 bedrock(vec3 pos,vec3 N,float exposure,float shade,float lee,inout vec3 snow){
  vec4 fold=texture(fracture,pos*vec3(.010,.007,.011));
  // Two joint sets split the long, tipped beds. A third frequency chips
  // the edges, leaving flakes and tiny bright veins across the clefts.
  vec3 p=vec3(pos.x-.23*pos.z+.23*pos.y,pos.y+.48*pos.x-.25*pos.z,pos.z+.29*pos.y);
  p+=vec3(.69,1.58,.46)*fold.w+vec3(.20,.11,.21)*fold.xyz;
  vec4 ledge=texture(fracture,p*vec3(.014,.071,.019));
  vec3 q=p+vec3(.15,.26,.15)*ledge.w;
  vec4 joint=texture(fracture,(q+q.zxy*vec3(.29,.14,.03))*vec3(.107,.029,.089));
  vec4 chip=texture(fracture,(q+.121*joint.rgb)*vec3(.114,.479,.18));
  vec4 grit=texture(fracture,(q.xyz*vec3(.89,1.84,1.06)+chip.bgr*.08));
  vec4 fleck=texture(fracture,pos*5.81);
  vec3 grad=(ledge.xyz-.5)*vec3(.54,1.49,.59)+(joint.xyz-.5)*vec3(.72,.34,.94)
           +(chip.xyz-.5)*vec3(.43,1.31,.61)+(grit.xyz-.5)*.73+(fleck.xyz-.5)*.35;
  vec3 tangent=vec3(grad.x+.48*grad.y,grad.y+.29*grad.z+.23*grad.x,grad.z-.23*grad.x-.25*grad.y);
  vec3 facet=normalize(N+tangent-N*dot(N,tangent));
  float tilt=max(dot(facet,sunDir),0.);
  float albedo=.20*fold.w+.23*ledge.w+.17*joint.w+.24*chip.w+.12*grit.w+.04*fleck.w;
  float cleft=.38+.62*smoothstep(.24,.47,min(ledge.w,joint.w)+.29*(chip.w-.57));
  float grain=.54+.44*grit.w+.41*fleck.w;
  vec3 stone=mix(vec3(.036,.04,.054),vec3(.459,.406,.346),smoothstep(.21,.92,albedo));
  stone*=grain*cleft*(.61+1.06*tilt*shade+.18*lee+.07*facet.y);
  stone+=vec3(.035,.057,.103)*(1.-shade*tilt)*(.68+.32*facet.y);
  float shelf=facet.y+.64*(ledge.w-.53)+.23*(chip.w-.54)+.73*(fold.w-.53)+.21*(grit.w-.54);
  float frost=smoothstep(.57,.81,shelf)*smoothstep(.15,.45,albedo);
  float depth=smoothstep(.42,.54,exposure+(albedo-.57)*.48+.072*(.5-grit.y));
  // Dark occlusion just under the lip of a thin ice crust.
  stone*=.72+.28*smoothstep(.0,.17,abs(shelf-.53));
  float coat=smoothstep(.38,.81,shelf)*.47;
  stone=mix(stone,mix(vec3(.34,.43,.52),snow,.75),coat*coat);
  float ice=.72+.39*smoothstep(.45,1.1,shelf)+.22*(grit.w-.55)+.14*(fleck.w-.55);
  snow*=mix(1.,ice,frost*depth);
  return vec4(stone,depth*(1.-frost));
}
`;
