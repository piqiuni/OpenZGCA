import * as T from 'three';
import {setAir,airShader} from './atmosphere.js';
import {terrainData,smooth} from './terrain.js';
import {driftPixels,shelterPixels,snowLight} from './snowlight.js';
import {choppedPixels} from './chop.js';
import {flutes} from './sastrugi.js';
import {faultTexture,rockShader} from './bedrock.js';
import {trackShader} from './tracks.js';
import {pocketMap,breakShader,crownShader} from './fracture.js';
import {lines,lineX} from './course.js';

// Sweep both sun directions across the snowfield in one pass per column.
// Each ray projects the horizon of the last rib onto the snow behind it.
function lighting({W,H,heights}){
  const tex=new Uint8Array(W*H*4);
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const p=j*W+i;
    const dx=(heights[p-(i>0?1:0)]-heights[p+(i<W-1?1:0)])*.5;
    const dz=(heights[p+(j<H-1?W:0)]-heights[p-(j>0?W:0)])*.5;
    const length=Math.sqrt(1+dx*dx+dz*dz);
    // Round to nearest by offsetting .5 before positive byte truncation.
    tex[4*p]=128+127.5*dx/length;
    tex[4*p+1]=128+127.5*dz/length;
  }

  // Project both low suns while each strided column is hot in cache.
  const day=.56/.8, dawn=.36/.83;
  const left=new Float64Array(H),right=new Float64Array(H);
  for(let j=0;j<H;j++){
    left[j]=Math.max(0,j-.285/.8)-Math.max(0,j-1);
    right[j]=Math.min(H-1.0001,j+.06/.83)-Math.min(H-2,j);
  }
  let a=new Float32Array(H).fill(-9999),b=new Float32Array(H);
  let c=new Float32Array(H).fill(-9999),d=new Float32Array(H);
  for(let i=0;i<W;i++){
    for(let j=0,p=i;j<H;j++,p+=W){
      const h=heights[p];
      const u=Math.max(0,j-1),v=Math.min(j,H-2);
      const first=a[u]+(a[u+1]-a[u])*left[j]-day;
      const second=c[v]+(c[v+1]-c[v])*right[j]-dawn;
      tex[p*4+2]=255*smooth(-.55,.12,h-first);
      tex[p*4+3]=255*smooth(-.55,.12,h-second);
      b[j]=Math.max(first,h);d[j]=Math.max(second,h);
    }
    let q=a;a=b;b=q;
    q=c;c=d;d=q;
  }
  return tex;
}
function field(array,w,h,isHeight=false) {
  const t=new T.DataTexture(array,w,h,isHeight?T.RedFormat:T.RGBAFormat,isHeight?T.FloatType:T.UnsignedByteType);
  if(!isHeight) {
    t.generateMipmaps=true;
    t.magFilter=T.LinearFilter;
    t.minFilter=T.LinearMipmapLinearFilter;
  }
  t.needsUpdate=true;
  return t;
}

// Derivatives of a wind-scoured relief, cloudy low frequencies, loose crystals.
function driftMap(pixels=driftPixels){
  const n=512,t=field(pixels(n),n,n);
  t.wrapS=t.wrapT=T.RepeatWrapping;
  t.anisotropy=4;
  return t;
}

const span=48, nx=24,nz=34;
function tiles(step,material,scene,close=false) {
  const geo=new T.InstancedBufferGeometry();
  const n=(close?26:span)/step,pos=[],idx=[];
  for(let j=0;j<=n;j++)for(let i=0;i<=n;i++){
    const k=pos.length/3;
    pos.push(i*step,close?1:0,j*step);
    if(i<n&&j<n)idx.push(k,k+1,k+n+1,k+n+1,k+1,k+n+2);
  }
  // Thin skirt on the outer four edges only.
  for(let side=0;!close&&side<4;side++){
    const begin=pos.length/3;
    for(let j=0;j<=n;j++){
      const a=side===0?j:side===1?n+j*(n+1):side===2?n*(n+1)+n-j:(n-j)*(n+1);
      const b=begin+j;
      pos.push(pos[a*3],-1,pos[a*3+2]);
      const next=side===0?a+1:side===1?a+n+1:side===2?a-1:a-n-1;
      if(j<n)idx.push(a,b,next,b,b+1,next);
    }
  }
  geo.setAttribute('position',new T.Float32BufferAttribute(pos,3));
  geo.setIndex(idx);
  const origin=new T.InstancedBufferAttribute(new Float32Array(nx*nz*2),2).setUsage(T.DynamicDrawUsage);
  const edges=new T.InstancedBufferAttribute(new Float32Array(nx*nz*4),4).setUsage(T.DynamicDrawUsage);
  geo.setAttribute('origin',origin);
  geo.setAttribute('edges',edges);
  geo.instanceCount=0;
  const mesh=new T.Mesh(geo,material);
  mesh.frustumCulled=false;
  mesh.receiveShadow=true;
  mesh.renderOrder=-5;
  scene.add(mesh);
  return {geo,origin,edges,mesh};
}

const vertexShader=/*glsl*/`
#include <common>
#include <shadowmap_pars_vertex>
attribute vec2 origin;
attribute vec4 edges;
uniform sampler2D elevation,drift,mantle,pageMap,chips;
uniform highp sampler2DArray skiRelief;
uniform vec2 nearCentre;
uniform vec3 riderPos;
uniform vec2 direction;
varying vec3 vWorld;
varying float vHeight;
float heightAt(ivec2 xy){return texelFetch(elevation,xy,0).r;}
// A fixed grid in world coordinates within 13 m of the eye. Bilinear
// contact at the skis, the original triangles along the outer metre.
// Snow collects on top and is pushed aside where a ski has passed.
float detail(vec2 p,vec2 a,out float raised){
  ivec2 cell=ivec2(floor(a));
  vec2 t=fract(a);
  float h=heightAt(cell),hx=heightAt(cell+ivec2(1,0));
  float hy=heightAt(cell+ivec2(0,1)),hxy=heightAt(cell+ivec2(1));
  float linear=mix(mix(h,hx,t.x),mix(hy,hxy,t.x),t.y);
  float facet=h+(hx-h)*t.x+(hy-h)*t.y+max(0.,t.x+t.y-1.)*(h+hxy-hx-hy);
  vec2 eyeDist=abs(p-cameraPosition.xz*vec2(1.,-1.));
  float fade=1.-smoothstep(8.,12.35,max(eyeDist.x,eyeDist.y));
  vec4 cover=textureLod(mantle,(a+.5)/vec2(1153.,1633.),0.);
  vec2 g=a/24.;
  float page=floor(.5+255.*texelFetch(pageMap,ivec2(g),0).r);
  float tracks=0.;
  if(page>.5){
    vec3 st=vec3((fract(g)*336.+2.)/340.,page);
    tracks=textureLod(skiRelief,st,0.).r-128./255.;
  }
  vec2 q=p+linear*vec2(.06,-.45);
  float bed=textureLod(drift,q*.119,1.).b-.5;
  float clump=textureLod(drift,q*.4,2.).b-.5;
  float chop=1.+cover.a*.97+cover.g*.45;
  float bits=textureLod(chips,p*.098,1.).b;
  raised=fade*((bed*.048+clump*.033)*chop*(1.-cover.r)*(1.-cover.b)+tracks*.18+
    bits*cover.a*.076+max(0.,tracks)*bits*.21);
  float bootpack=(1.-smoothstep(5.,13.,abs(p.y-2.)))*(1.-smoothstep(2.8,7.,abs(p.x)));
  if(bootpack>0.){
    float lumps=textureLod(chips,p*.063+vec2(.36,.11),1.).b;
    raised+=fade*bootpack*(.113*lumps+.069*bits+.129*clump+tracks*.076);
  }
  // A loaded edge compresses the packed bed before the next track update.
  vec2 feet=p*vec2(1.,-1.)-riderPos.xz;
  float side=abs(dot(feet,vec2(-direction.y,direction.x)));
  float weight=(1.-smoothstep(.82,1.25,abs(dot(feet,direction))))*
    (1.-smoothstep(.22,.53,side))*(1.-smoothstep(.08,.76,abs(linear-riderPos.y)));
  raised-=weight*max(raised+.018,0.)*mix(.33,1.,cover.a);
  return mix(facet,linear,fade)+raised;
}
void main(){
  vec2 p=position.xz;
  if(position.y>0.) {
    // Only integer vertices touch the normal resolution tiles.
    if(p.x==0.||p.x==26.||p.y==0.||p.y==26.)p=floor(p);
    p+=nearCentre-13.;
  }else{
    float u=(p.y==0.)?edges.x:((p.y==48.)?edges.z:1.);
    float v=(p.x==0.)?edges.w:((p.x==48.)?edges.y:1.);
    p=origin+floor(p/vec2(u,v))*vec2(u,v);
  }
  vec2 a=p+vec2(576.,192.);
  vec2 box=abs(p-nearCentre);
  float r=max(box.x,box.y);
  float y;
  vHeight=0.;
  if(position.y>0.)y=detail(p,a,vHeight);
  else y=heightAt(ivec2(a))-(r<12.5?1.8:0.);
  if(position.y<0.&&(a.x==0.||a.x==1152.||a.y==0.||a.y==1632.))y-=100.;
  vWorld=vec3(p.x,y,-p.y);
  vec4 worldPosition=vec4(vWorld,1.);
  gl_Position=projectionMatrix*viewMatrix*worldPosition;
  vec3 transformedNormal=vec3(0.,1.,0.);
  #include <shadowmap_vertex>
}
`;

const fragmentShader=/*glsl*/`
#include <common>
#include <packing>
#include <shadowmap_pars_fragment>
uniform bool receiveShadow;
#include <shadowmask_pars_fragment>
#define SNOW_CHIPS
uniform sampler2D mantle,horizon,drift,shelter,chips,rills;
uniform int suggested,diagnostic;
uniform sampler2D routes,corral;
uniform mat4 corralView;
uniform vec3 sunDir;
uniform float dawn,storm,board;
uniform vec3 riderPos;
uniform vec2 direction;
uniform float lensScale;
${airShader}
${trackShader}
${rockShader}
${breakShader}
varying vec3 vWorld;
varying float vHeight;
void main(){
  vec2 p=vec2(vWorld.x,-vWorld.z);
  if(vWorld.y<-0.22)discard;
  vec2 uv=(p+vec2(576.5,192.5))/vec2(1153.,1633.);
  vec4 light=texture2D(horizon,uv);
  vec4 cover=texture2D(mantle,uv);
  vec3 view=cameraPosition-vWorld;
  float d=length(view);
  view/=d;
  vec2 n=light.rg*2.-1.;
  vec3 N=vec3(n.x,sqrt(max(.01,1.-dot(n,n))),n.y);
${snowLight}
  float steep=max(1.-N.y,cover.r*.68);
  float stone=0.;
  if(steep>.216){
    vec4 rock=bedrock(vWorld,N,steep,shade,lee.r,snow);
    stone=rock.a;
    snow=mix(snow,rock.rgb,stone);
  }
  vec3 overcast=vec3(.838,.872,.923)*(.68+.29*normal.y+.12*sun+.05*(rough-.5));
  overcast+=vec3(cut.z*.211-ice*.086)-vec3(.069,.024,.0)*ice;
  snow=mix(snow,mix(overcast,snow*.87,stone),storm*.91);
  snow+=vec3(.93,.97,1.)*clamp(vHeight*1.33,-.098,.063)*(1.-stone);
${crownShader}
  vec3 diff=vWorld-riderPos;
  vec2 feet=vec2(dot(diff.xz,direction),dot(diff.xz,vec2(-direction.y,direction.x)));
  float under=length(vec2(feet.x*(.65+.144*board),(abs(feet.y)-.18+.148*board)*3.));
  snow*=1.-.36*(1.-smoothstep(.03,.75,under))*(1.-smoothstep(.02,.8,abs(dot(diff,N))));
  if(suggested>=0&&p.y>=0.&&p.y<1100.&&d<97.){
    int k=int(p.y);
    float a=texelFetch(routes,ivec2(k,suggested),0).r;
    float b=texelFetch(routes,ivec2(k+1,suggested),0).r;
    float away=abs(p.x-mix(a,b,fract(p.y)));
    float width=.083+d*.004;
    float fade=(1.-smoothstep(49.,97.,d))*smoothstep(4.,13.,d);
    float dash=smoothstep(.17,.29,abs(fract(p.y/4.5)-.5));
    float marker=abs(mod(p.y,18.)-9.+away*.91);
    float mask=max(dash*(1.-smoothstep(width*.62,width*1.27,away)),
      (1.-smoothstep(.16,.43,marker))*(1.-smoothstep(.74,1.04,away)));
      vec3 ink=suggested==0?vec3(.015,.37,.29):suggested==1?vec3(.014,.32,.61):
        suggested==2?vec3(.85,.18,.026):vec3(.57,.24,.018);
    float shadeInk=1.-smoothstep(.46,.82,snow.g);
    // A thin light margin keeps the broken line readable in blue shade.
    float rim=max(dash*(1.-smoothstep(width*1.08,width*1.93,away)),
      (1.-smoothstep(.33,.55,marker))*(1.-smoothstep(.89,1.17,away)));
    snow=mix(snow,vec3(.91,.963,1.),fade*rim*shadeInk*.46);
    snow=mix(snow,ink*(1.-.43*shadeInk),fade*mask*(.56+.16*shadeInk));
  }
  vec3 colour=throughAir(snow,d);
  if(diagnostic==1)colour=vec3(.47)+cut*1.47;
  if(diagnostic==2)colour=mix(mix(vec3(.94),vec3(.88,.77,.41),crust),vec3(.1,.39,.74),ice)*(1.-stone);
  if(diagnostic==3)colour=vec3(.5+vHeight*8.);
  if(diagnostic==4)colour=vec3(shade,dayShadow,lee.r);
  gl_FragColor=sRGBTransferEOTF(vec4(max(colour,vec3(0.)),1.));
  #include <colorspace_fragment>
}`;

export function createSnowfield(scene,tracks){
  const data=terrainData();
  const {W,H,heights,snow}=data;
  const routes=new Float32Array(1101*(lines.length+1));
  for(const line of lines)for(let d=0;d<=1100;d++)routes[d+line.id*1101]=lineX(line,d);
  const uniforms={
    ...T.UniformsUtils.clone(T.UniformsLib.lights),
    ...tracks.uniforms,
    nearCentre:{value:new T.Vector2(9999,9999)},
    diagnostic:{value:0},
    pocket:{value:pocketMap()},slab:{value:new T.Vector2()},
    lensScale:{value:1},
    mountainAir:{value:new T.Vector4()},
    corral:{value:null},corralView:{value:new T.Matrix4()},
    suggested:{value:-1},routes:{value:field(routes,1101,lines.length+1,true)},
    elevation:{value:field(heights,W,H,true)},
    mantle:{value:field(snow,W,H)},
    horizon:{value:field(lighting(data),W,H)},
    shelter:{value:field(shelterPixels(data),W,H)},
    drift:{value:driftMap()},rills:{value:driftMap(flutes)},chips:{value:driftMap(choppedPixels)},fracture:{value:faultTexture()},
    sunDir:{value:new T.Vector3()},riderPos:{value:new T.Vector3()},
    direction:{value:new T.Vector2()},dawn:{value:0},storm:{value:0},board:{value:0}
  };
  const material=new T.ShaderMaterial({uniforms,lights:true,vertexShader,fragmentShader});
  const batches=[1,2,4,8].map(step=>tiles(step,material,scene));
  const nearby=tiles(1/10,material,scene,true);
  nearby.geo.instanceCount=1;
  nearby.mesh.renderOrder=-6;
  const bounds=[];
  for(let j=0;j<nz;j++)for(let i=0;i<nx;i++){
    const x=i*span-576,d=j*span-192;
    let lo=1e4,hi=-1e4;
    for(let v=0;v<=span;v+=3)for(let u=0;u<=span;u+=3){
      const h=heights[(j*span+v)*W+i*span+u];
      lo=Math.min(lo,h);hi=Math.max(hi,h);
    }
    bounds.push(new T.Box3(new T.Vector3(x,lo-6,-d-span),new T.Vector3(x+span,hi+6,-d)));
  }
  const frustum=new T.Frustum(),view=new T.Matrix4();
  const levels=new Uint8Array(nx*nz);
  let sketch;
  function update(camera,s,sunDir,weather,quality,guideLine=-1){
    if(guideLine?.id===3&&guideLine!==sketch){
      for(let d=0;d<=1100;d++)routes[d+3303]=lineX(guideLine,d);
      uniforms.routes.value.needsUpdate=true;
      sketch=guideLine;
    }
    uniforms.suggested.value=guideLine?.id??guideLine;
    const centre=uniforms.nearCentre.value;
    const eye=camera.position;
    nearby.mesh.visible=quality!=='low'&&Math.hypot(eye.x-s.x,eye.z+s.d,eye.y-s.y)<28;
    if(nearby.mesh.visible)centre.set(Math.round(eye.x),Math.round(-eye.z));
    else centre.set(9999,9999);
    uniforms.slab.value.set(s.slab.load,s.slab.released?s.slab.age:-1);
    uniforms.lensScale.value=camera.projectionMatrix.elements[5];
    setAir(uniforms.mountainAir.value,weather,camera);
    uniforms.sunDir.value.copy(sunDir);
    uniforms.dawn.value=+(weather==='dawn');
    uniforms.board.value=+!!s.board;
    uniforms.storm.value=+(weather==='storm');
    uniforms.riderPos.value.set(s.x,s.y,-s.d);
    const yaw=s.heading+s.skid;
    uniforms.direction.value.set(Math.sin(yaw),-Math.cos(yaw));
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    for(const batch of batches)batch.geo.instanceCount=0;
    const scale=(quality==='low'?1.8:1)*Math.min(1,1.54/camera.projectionMatrix.elements[5]);
    for(let k=0;k<bounds.length;k++){
      const d=bounds[k].distanceToPoint(camera.position)*scale;
      levels[k]=d<116?0:d<294?1:d<788?2:3;
    }
    for(let k=0;k<bounds.length;k++){
      if(!frustum.intersectsBox(bounds[k]))continue;
      const batch=batches[levels[k]];
      const n=batch.geo.instanceCount++;
      batch.origin.setXY(n,bounds[k].min.x,-bounds[k].max.z);
      batch.edges.setXYZW(n,1<<levels[k-nx],1<<levels[k+1],1<<levels[k+nx],1<<levels[k-1]);
    }
    for(const b of batches){
      b.mesh.visible=b.geo.instanceCount!==0;
      b.origin.needsUpdate=b.edges.needsUpdate=true;
    }
  }
  return {update,uniforms};
}
