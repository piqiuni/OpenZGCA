import * as T from 'three';
import {SLAB,slabSign} from './slab.js';
import {noise,hash} from './noise.js';
import {clamp,height,smooth} from './terrain.js';

// Small distance tile local to the lee side. It stores the physical perimeter,
// with a little splintering at the scale of the broken grains.
const originX=SLAB.x-28,originD=SLAB.d-5,span=48;
export function pocketMap(){
  const n=384,data=new Uint8Array(n*n);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const x=originX+span*(i+.5)/n,d=originD+span*(j+.5)/n;
    const signed=slabSign(x,d)+.088*noise(5*x,5*d)+.079*noise(1.7*x,1.7*d);
    data[i+n*j]=Math.round(255*clamp(.5+.125*signed));
  }
  const t=new T.DataTexture(data,n,n,T.RedFormat);
  t.minFilter=t.magFilter=T.LinearFilter;
  t.needsUpdate=true;
  return t;
}

export const breakShader=/*glsl*/`
  uniform sampler2D pocket;
  uniform vec2 slab;
  vec2 localPocket(vec2 p){
    return (p-vec2(${originX.toFixed(3)},${originD.toFixed(3)}))/${span.toFixed(2)};
  }
`;

export const crownShader=/*glsl*/`
  vec2 cell=localPocket(p);
  if(all(greaterThan(cell,vec2(0.)))&&all(lessThan(cell,vec2(1.)))){
    float sdf=8.*texture2D(pocket,cell).r-4.+.12*(C.b-.5);
    // Before failure, wind has hardened the top and banked up a small pillow.
    float fall=cell.y+.062*A.b+.043*macro.b;
    float crown=1.-smoothstep(.27,.74,fall);
    float bank=smoothstep(-3.,3.,sdf+2.*(A.b-.5))*crown;
    snow+=vec3(-.035,-.021,.005)*bank;
    float lip=smoothstep(-2.,.12,sdf)*(1.-smoothstep(.12,1.4,sdf));
    snow+=.063*lip*(rough-.82)*crown;
    float wave=length((cell-vec2(.56,.41))*48.);
    float split=smoothstep(wave,wave+2.,slab.y*82.);
    float shear=split*smoothstep(.08,1.,slab.y+.21*(rough-.5));
    float wide=.047+(.12+.24*A.b+.34*B.b)*shear*crown;
    float edge=1.-smoothstep(wide*.45,wide+.14,abs(sdf-wide*.68));
    float striation=.48*B.b+.32*C.b+.20*D.b;
    float drag=smoothstep(-.3,1.4,sdf-1.7*(striation-.5));
    float faded=1.-smoothstep(.48,.98,fall+.31*(A.b-.5));
    snow-=vec3(.116,.086,.057)*drag*shear*(.74+2.3*(.63-striation))*faded;
    float dark=edge*(.12*slab.x*(1.-split)+(.42+.17*striation)*split)*crown;
    snow=mix(snow,vec3(.153,.269,.382)*(.71+.56*striation),dark);
    float border=smoothstep(-.22,-.075,sdf)*(1.-smoothstep(-.07,.014,sdf));
    snow+=vec3(.15,.15,.09)*border*split*crown;
  }
`;

// A plate starts almost flush with the snow. It rotates and tumbles on
// disintegration. Its translating centre belongs to a physical mass packet.
function plate(){
  const points=[],indices=[];
  const edge=[[.64,.86],[1.,.36],[.76,-.81],[.15,-1.],[-.83,-.79],[-1.,-.31],[-.86,.8]];
  const n=edge.length;
  points.push(0,1.15,0);
  for(let i=0;i<n;i++){
    const [x,z]=edge[i],h=hash(i,5),a=1+i*3,b=1+3*((i+1)%n);
    points.push(x*.74,.97+h*.14,z*.86,x,.7+h*.1,z,x*.84,-.85,z*.94);
    indices.push(0,a,b,a,a+1,b,b,a+1,b+1,a+1,a+2,b+1,b+1,a+2,b+2);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(points,3));
  g.setIndex(indices);
  const out=g.toNonIndexed();out.computeVertexNormals();
  return out;
}
export function slabDebris(scene){
  const surface=new T.MeshLambertMaterial({color:0xd6e7ff,side:T.DoubleSide,flatShading:true});
  const chunks=new T.InstancedMesh(plate(),surface,510);
  chunks.frustumCulled=false;
  chunks.visible=false;
  chunks.castShadow=true;
  chunks.receiveShadow=true;
  chunks.instanceMatrix.setUsage(T.DynamicDrawUsage);
  scene.add(chunks);
  const o=new T.Object3D();
  const up=new T.Vector3(0,1,0),N=new T.Vector3();
  return s=>{
    chunks.visible=false;
    if(!s.slab.released||s.d>850)return;
    let n=0;
    for(const p of s.sluff)if(p.slab){
      const v=p.age,life=smooth(.02,.36,v)*(1-smooth(4.45,7.93,v));
      const crumble=smooth(.53,3.82,v);
      const jump=smooth(.12,2,p.y-p._g.y);
      const {dx,dd}=p._g;
      N.set(-dx,1,dd).normalize();
      for(let k=0;k<5;k++){
        const id=5*p.slabIndex+k,scale=hash(id,8),phase=hash(id,83);
        const growth=k?smooth(.18,.72,v)*(.24+.6*(scale*.5+.5)**2):1-.76*crumble;
        const size=life*growth*(.81+hash(id,51)*.28);
        if(size<.05)continue;
        const x=p.x+hash(id,26)*(k?1.64+.51*crumble:.27);
        const d=p.d+hash(id,18)*(k?2.22+.56*crumble:.4);
        const ground=height(x,d);
        const h=Math.max(ground,Math.min(p.y+dx*(x-p.x)+dd*(d-p.d),ground+.21+jump*9));
        const bounce=Math.max(0,Math.sin(v*(4+scale)+7*phase));
        o.position.set(x,h+life*(.22+.39*crumble*bounce+.18*jump),-d);
        o.scale.set(.83*size,.34*size,(1.33+phase*.34)*size);
        o.quaternion.setFromUnitVectors(up,N);
        o.rotateY(phase*(.46+crumble*v));
        o.rotateX(hash(id,16)*(.16+crumble*.78+jump*v));
        o.rotateZ(hash(id,48)*(.13+.82*crumble+v*jump));
        o.updateMatrix();
        chunks.setMatrixAt(n++,o.matrix);
      }
    }
    // Ragged remnants slowly appear as the leading front clears the crown.
    for(let k=0;k<240;k++){
      const x=SLAB.x+hash(k,15)*18-3;
      const d=SLAB.d+hash(k,18)*19+16;
      const sign=slabSign(x,d);
      if(sign<-.22||sign>5+hash(k,46)*6)continue;
      const f=smooth(.1,1.17,s.slab.age-.06*(d-SLAB.d));
      const size=f*(.067+.31*(.5+.5*hash(k,31))**2);
      o.position.set(x,height(x,d),-d);
      o.rotation.set(hash(k,45),hash(k,63)*2,hash(k,28));
      o.scale.set(size,size*.57,size*1.66);
      o.updateMatrix();
      chunks.setMatrixAt(n++,o.matrix);
    }
    chunks.count=n;
    chunks.visible=n>0;
    if(n>0)chunks.instanceMatrix.needsUpdate=true;
  };
}
