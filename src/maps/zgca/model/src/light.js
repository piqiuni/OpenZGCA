import {atlas,indirect} from './indirect.js'
import * as T from 'three'
import {V,canvas,model,mats,rnd,pick,decals} from './geometry.js'
import {decoded,surfacesReady,loadDetailSurfaces} from './surfaces.js'
import {worldBoundary} from './region-plan.js'
export {surfacesReady,loadDetailSurfaces}

export const small=matchMedia('(pointer:coarse)').matches||innerWidth<700
// A conventional 24-bit Z buffer with a 10 cm near plane loses centimetres of
// precision across the courtyard. Reverse Z keeps hardware early depth tests
// on supporting devices. Other WebGL 2 devices use logarithmic depth.
import {requestRenderer} from '../../../../view/renderer.js'
export const renderer=requestRenderer()
const reversed=renderer?.capabilities.reversedDepthBuffer
let graphics=''
try {
 const gl=renderer?.getContext(), extension=gl?.getExtension('WEBGL_debug_renderer_info')
 graphics=extension?gl.getParameter(extension.UNMASKED_RENDERER_WEBGL):(gl?.getParameter(gl.RENDERER)||'')
} catch { /* Renderer names are optional diagnostics. */ }
const softwareRenderer=/swiftshader|llvmpipe|software|warp|microsoft basic render|lavapipe|mesa/i.test(graphics)
const lowPower=(navigator.hardwareConcurrency||8)<=2 || (navigator.deviceMemory||8)<=2
const quality=new URLSearchParams(location.search).get('quality')
export const lite=quality==='low' || (quality!=='high' && (small || softwareRenderer || lowPower))
export const cam=new T.PerspectiveCamera(56,1,.105,1900),scene=new T.Scene()
scene.add(model)
scene.background=new T.Color(0xcfdeea)

const sun=new T.DirectionalLight(0xfff1d8,2.25),amb=new T.HemisphereLight(0xe0efff,0xf4decb,1.78)
sun.castShadow=!lite
sun.target.position.set(0,0,-39);scene.add(amb,sun,sun.target)
if(!lite){
 Object.assign(sun.shadow.camera,{left:-130,right:130,top:130,bottom:-130,near:10,far:590})
 sun.shadow.camera.updateProjectionMatrix()
}
const detailSize=Math.min((renderer?.capabilities.maxTextureSize ?? 0),small?1536:3072)
// Three initializes this state at first draw, after LightShadow has copied
// the projection matrix for the first cascade. Set it before that copy.
if(reversed)sun.shadow.camera._reversedDepth=true
sun.shadow.mapSize.setScalar(detailSize);sun.shadow.bias=reversed?.00009:-.00009;sun.shadow.normalBias=.042
let zone=null
let horizonFog=.0019
const sight=new V()
function shadowAt(x,z,extent){
 if(lite)return
 sun.target.position.set(x,6,z)
 // Snap to whole texels in light space. Moving to the next cached region
 // leaves the same PCF samples on the overlapping windows and railings.
 const dir=shared.sunVec.value,texel=2*extent/sun.shadow.mapSize.x
 const right=new V(dir.z,0,-dir.x).normalize()
 const up=new V().crossVectors(dir,right).normalize()
 for(const axis of [right,up]){
  const p=sun.target.position.dot(axis)
  sun.target.position.addScaledVector(axis,Math.round(p/texel)*texel-p)
 }
 sun.position.copy(sun.target.position).addScaledVector(dir,extent*1.45+140)
 Object.assign(sun.shadow.camera,{left:-extent,right:extent,top:extent,bottom:-extent,near:1,far:extent*3+300})
 sun.shadow.camera.updateProjectionMatrix()
 renderer.shadowMap.needsUpdate=true
}
// Limit shadow redraws to view changes between overlapping local regions.
export function region(camera){
 const pos=camera.position
 scene.fog.density=horizonFog*(1-.69*T.MathUtils.smoothstep(pos.y,9,240))*Math.min(1,300/Math.max(1,pos.y))
 camera.getWorldDirection(sight)
 const step=Math.min(Math.max(pos.y-5,0)/Math.max(.22,-sight.y),Math.min(490,35+pos.y*2.45))
 const x=T.MathUtils.clamp(pos.x+sight.x*step,-1800,1900)
 const z=T.MathUtils.clamp(pos.z+sight.z*step,-1400,2200)
 if(!lite&&mallPending&&broadMap&&(x>244||pos.x>156&&pos.z>57))captureMall()
 const level=pos.y>(zone?.level===2?147:160)?2:pos.y>(zone?.level?44:49)?1:0
 const radius=[110,225,440][level]
 if(zone&&zone.level===level&&Math.abs(zone.x-x)<radius*.54&&Math.abs(zone.z-z)<radius*.54)return
 const q=radius*.64
 zone={x:Math.round(x/q)*q,z:Math.round(z/q)*q,level}
 coverage.detailOn.value=!!broadMap
 shadowAt(zone.x,zone.z,radius)
}
scene.fog=new T.FogExp2(0xd0dfeb,.00186)
const uniform=val=>({value:val})
const shared={sunVec:uniform(new V()),high:uniform(new T.Color()),low:uniform(new T.Color()),warm:uniform(new T.Color()),evening:uniform(0),autumn:uniform(0),snow:uniform(0),lightingMix:uniform(1),hasReflection:uniform(0)}
export const walkSun = { light:sun, direction:shared.sunVec.value }
const cloudMap=new T.Texture()
const regionColorMap=(()=>{
 const fallback=typeof document==='undefined'?null:(()=>{
  const c=document.createElement('canvas');c.width=c.height=1
  const ctx=c.getContext('2d');ctx.fillStyle='#9eb084';ctx.fillRect(0,0,1,1)
  return c
 })()
 const tex=fallback?new T.Texture(fallback):new T.Texture()
 tex.colorSpace=T.SRGBColorSpace
 tex.wrapS=tex.wrapT=T.ClampToEdgeWrapping
 tex.minFilter=T.LinearMipmapLinearFilter
 tex.magFilter=T.LinearFilter
 tex.anisotropy=4
 tex.flipY=true
 if(fallback)tex.needsUpdate=true
 return tex
})()
surfacesReady.then(()=>{
 if(!decoded.regionColor)return
 regionColorMap.image=decoded.regionColor
 regionColorMap.needsUpdate=true
})
cloudMap.colorSpace=T.SRGBColorSpace
cloudMap.wrapS=T.RepeatWrapping
const skyUniforms={...shared,cloudMap:uniform(null),photo:uniform(false),yaw:uniform(0)}
surfacesReady.then(()=>{
 if(!decoded.sky)return
 cloudMap.image=decoded.sky;cloudMap.needsUpdate=true
 skyUniforms.cloudMap.value=cloudMap;skyUniforms.photo.value=true
})
const sky=new T.Mesh(new T.SphereGeometry(1500,lite?24:48,lite?12:24),new T.ShaderMaterial({
 side:T.BackSide,depthWrite:false,uniforms:skyUniforms,
 vertexShader:`varying vec3 ray;void main(){ray=position;gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.);}`,
 fragmentShader:`varying vec3 ray;uniform vec3 sunVec,high,low,warm;uniform float evening;
 uniform sampler2D cloudMap;uniform bool photo;uniform float yaw;
 float hash(vec2 p){vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
 float n(vec2 p){vec2 i=floor(p),u=fract(p);u=u*u*(3.-2.*u);return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1)),u.x),u.y);}
 void main(){
 vec3 d=normalize(ray);float h=max(0.,d.y);float q=max(dot(d,sunVec),0.);
 vec3 col=mix(low,high,1.-exp(-h*4.8));
 if(photo){
  float u=atan(d.z,d.x)*.15915494+yaw;
  float v=asin(min(h,1.))*.63661977;
  vec2 uv=vec2(u,v),dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);dy.x-=round(dy.x);
  vec3 texel=textureGrad(cloudMap,uv,dx,dy).rgb;
  float cloud=smoothstep(.24,.78,texel.r);
  vec3 daylight=pow(texel,vec3(1.25,1.13,1.07))*vec3(.96,1.01,1.13);
  vec3 dusk=mix(col,mix(low,warm,.54),cloud*(.71-.37*evening));
  vec3 map=mix(daylight,dusk,smoothstep(0.,.16,evening));
  col=mix(col,map,smoothstep(.018,.145,h)*.94);
 }else{
  vec2 p=d.xz/(h+.055)*vec2(2.1,4.6)+vec2(51,62);
  float a=n(p)*.48+n(p*2.14)*.25+n(p*4.12)*.14+n(p*8.15)*.08+n(p*17.1)*.05;
  col=mix(col,mix(low,vec3(1.),.46+q*.4),(.5-.34*evening)*smoothstep(.51,.8,a)*smoothstep(.018,.17,h));
 }
 col+=warm*(.16*pow(q,4.)+.5*pow(q,24.)+.82*pow(q,340.)+smoothstep(.99982,.9999,q)*3.);
 gl_FragColor=vec4(col,1.);
 #include <colorspace_fragment>
 }`
}))
sky.frustumCulled=false;sky.renderOrder=-5;scene.add(sky)
const stoneBase={pave:'#888a8b',road:'#666573',lawn:'#819055',roof:'#94938f'}
function paintStone(mode,c,w,h){
 c.fillStyle=stoneBase[mode];c.fillRect(0,0,w,h)
 const photo=decoded[mode]
 if(photo)c.drawImage(photo,0,0,w,h)
 if(mode==='pave'||mode==='roof')for(let y=0;y<16;y++)for(let x=0;x<=(mode==='roof'?16:8);x++){
  let g=(mode==='roof'?149:pick([197,201,204,205,211,215,217,193,192]))+Math.floor(rnd()*6)
  c.fillStyle='rgb('+g+','+(g+1)+','+(g+3)+')'
  let sz=mode==='roof'?64:128,X=sz*x-(y%2)*sz*.5
  c.fillRect(X+1,y*64+1,sz-1,63);c.fillStyle='#ffffff45';c.fillRect(X+1,y*64+1,sz-2,1)
 }
 let im=c.getImageData(0,0,w,h),a=im.data
 const grain={pave:23,lawn:photo?21:64,road:photo?8:37,roof:16}[mode]
 for(let j=0;j<a.length;j+=4){
  const b=(rnd()+rnd()-1)*grain
  if(photo&&mode==='lawn'){
   const dry=a[j]-a[j+1]-14
   a[j]+=16+.47*dry+b;a[j+1]+=47-.67*dry+b;a[j+2]+=27+b
  }else if(photo&&mode==='road'){
   a[j]+=b+8;a[j+1]+=b+5;a[j+2]+=b+6
  }else{a[j]+=b;a[j+1]+=b;a[j+2]+=b}
 }
 c.putImageData(im,0,0)
 if(mode==='lawn'){
  const blades=['#d3d65999','#ffffaaa0','#455b3990','#204b4680']
  for(let b=0;b<4;b++){
   c.fillStyle=blades[b]
   for(let i=0;i<8750;i++){c.fillRect(rnd()*1024,rnd()*1024,1.4,5)}
  }
 }
}
function paintStoneCanvas(mode){
 const im=document.createElement('canvas');im.width=im.height=1024
 paintStone(mode,im.getContext('2d',{willReadFrequently:true}),1024,1024)
 return im
}
function stone(mode){
 return canvas(1024,1024,(c,w,h)=>paintStone(mode,c,w,h),true)
}
function placeholderStone(mode){
 return canvas(1,1,c=>{c.fillStyle=stoneBase[mode];c.fillRect(0,0,1,1)},true)
}
function probe(x,y,z,resolution){
 const cube=new T.WebGLCubeRenderTarget(small?128:resolution,{generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter})
 const camera=new T.CubeCamera(.4,1700,cube)
 camera.position.set(x,y,z)
 return camera
}
let probeA,probeB,probeD
const probes={...shared,courtLight:uniform(atlas),exterior:uniform(null),garden:uniform(null),boulevard:uniform(null),plaza:uniform(null)}
function ensureProbes(){
 if(lite||probeA)return
 probeA=probe(0,7,7,512)
 probeB=probe(-5,7,-54,384)
 probeD=probe(-344.5,7,-61.5,384)
 probes.exterior.value=probes.plaza.value=probeA.renderTarget.texture
 probes.garden.value=probeB.renderTarget.texture
 probes.boulevard.value=probeD.renderTarget.texture
}
let mallPending=true,probeMall,mallCapturing=false
let reflectionsActive=null,reflectionsDirty=false,reflectionsCallbacks=[]
// The guided routes always pass the glazed plaza. Prepare reflections
// during setup so the six cubemap passes don't interrupt the crossing.
export function preparePlaza(){
 if(lite)return
 ensureProbes()
 if(mallPending&&broadMap&&!reflectionsActive)return captureMall()
}
async function captureMall(){
 if(lite)return
 ensureProbes()
 if(mallCapturing||!mallPending||!broadMap||reflectionsActive)return
 mallCapturing=true
 // Reuse the cached distant illumination while capturing the plaza.
 // Only visitors to the north side need this fourth cubemap.
 try{
  probeMall??=probe(489,10,117,384)
  await updateProbe(probeMall,()=>{
   const shadow=sun.shadow,local=shadow.map,localSize=shadow.mapSize.x,matrix=shadow.matrix.clone()
   const dirty=renderer.shadowMap.needsUpdate,density=scene.fog.density
   const hidden=model.children.filter(m=>m.visible&&(['glass','rail','shade'].includes(m.userData.kind)||/^D[1-9 ]/.test(m.userData.group)))
   for(const m of hidden)m.visible=false
   shadow.map=broadMap;shadow.mapSize.setScalar(broadSize);shadow.matrix.copy(coverage.broadMatrix.value)
   renderer.shadowMap.needsUpdate=false;scene.fog.density=horizonFog
   return ()=>{
    shadow.map=local;shadow.mapSize.setScalar(localSize);shadow.matrix.copy(matrix)
    renderer.shadowMap.needsUpdate=dirty;scene.fog.density=density
    for(const m of hidden)m.visible=true
   }
  })
  probes.plaza.value=probeMall.renderTarget.texture
  mallPending=false
 }finally{
  mallCapturing=false
 }
}

// Keep the shadow map rendered for the environment probes as a second,
// campus-wide cascade. A local map is redrawn only on region changes.
const broadSize=small?1024:2048
let broadMap=null
const coverage={broadShadow:uniform(null),broadMatrix:uniform(new T.Matrix4()),detailOn:uniform(false)}
const shadows=T.ShaderChunk.lights_fragment_begin.replace('getShadow( directionalShadowMap','campusShadow( directionalShadowMap')
const SDF_SIZE=128,SDF_MIN_X=-3200,SDF_SPAN_X=6200,SDF_MIN_Z=-2600,SDF_SPAN_Z=6200
function createBoundarySdf(){
 const sdfSize=lite?64:SDF_SIZE
 const data=new Uint8Array(sdfSize*sdfSize*4)
 const n=worldBoundary.length
 const edges=new Array(n)
 for(let a=0,b=n-1;a<n;b=a++){
  const [ax,az]=worldBoundary[b],[bx,bz]=worldBoundary[a],dx=bx-ax,dz=bz-az
  edges[a]={ax,az,dx,dz,invLenSq:1/(dx*dx+dz*dz||1)}
 }
 for(let j=0;j<sdfSize;j++){
  const z=SDF_MIN_Z+(j+.5)/sdfSize*SDF_SPAN_Z
  for(let i=0;i<sdfSize;i++){
   const x=SDF_MIN_X+(i+.5)/sdfSize*SDF_SPAN_X
   let inside=false,bestSq=Infinity
   for(let k=0;k<n;k++){
    const e=edges[k],ax=e.ax,az=e.az,dx=e.dx,dz=e.dz
    if((az>z)!==((az+dz)>z)&&x<(dx*(z-az))/(dz||1)+ax)inside=!inside
    let t=((x-ax)*dx+(z-az)*dz)*e.invLenSq
    t=t<0?0:t>1?1:t
    const ex=x-ax-t*dx,ez=z-az-t*dz
    const dSq=ex*ex+ez*ez
    if(dSq<bestSq)bestSq=dSq
   }
   const sd=inside?-Math.sqrt(bestSq):Math.sqrt(bestSq)
   const v=Math.round(T.MathUtils.clamp((sd+600)/1700,0,1)*255)
   const idx=(j*sdfSize+i)*4
   data[idx]=v;data[idx+1]=v;data[idx+2]=v;data[idx+3]=255
  }
 }
 const tex=new T.DataTexture(data,sdfSize,sdfSize,T.RGBAFormat)
 tex.minFilter=tex.magFilter=T.LinearFilter
 tex.wrapS=tex.wrapT=T.ClampToEdgeWrapping
 tex.flipY=false
 tex.needsUpdate=true
 return tex
}
let boundarySdf=null
const mistUniforms={boundarySdf:uniform(null)}
function ensureBoundarySdf(){
 if(!boundarySdf){
  boundarySdf=createBoundarySdf()
  mistUniforms.boundarySdf.value=boundarySdf
 }
 return boundarySdf
}
const mistHeader=`
uniform sampler2D boundarySdf;
float mHash(vec2 p){vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
float mNoise(vec2 p){
 vec2 i=floor(p),f=fract(p);
 f=f*f*(3.0-2.0*f);
 return mix(mix(mHash(i),mHash(i+vec2(1.,0.)),f.x),mix(mHash(i+vec2(0.,1.)),mHash(i+vec2(1.,1.)),f.x),f.y);
}
float mFbm(vec2 p){
 return mNoise(p)*0.55+mNoise(p*2.07+vec2(5.2,1.3))*0.30+mNoise(p*4.13+vec2(9.7,3.8))*0.15;
}
float sampleBoundaryDist(vec2 xz){
 vec2 uv=(xz-vec2(-3200.0,-2600.0))/vec2(6200.0,6200.0);
 if(uv.x<=0.002||uv.x>=0.998||uv.y<=0.002||uv.y>=0.998)return 1100.0;
 return texture2D(boundarySdf,uv).r*1700.0-600.0;
}
float computeBoundaryMist(vec3 wp){
 float d=sampleBoundaryDist(wp.xz);
 if(d<-460.0)return 0.0;
 float wisp=(mFbm(wp.xz*0.0012)-0.5)*260.0+(mNoise(wp.xz*0.0036+3.1)-0.5)*90.0;
 float t=smoothstep(-410.0,190.0,d+wisp);
 t=t*t*(3.0-2.0*t);
 return clamp(t,0.0,1.0);
}
`
const outerPatchColor=`
{
 vec2 q=wp.xz+vec2(mNoise(wp.xz*0.0016)-0.5,mNoise(wp.xz*0.0016+7.4)-0.5)*90.0;
 float dOut=max(0.0,sampleBoundaryDist(wp.xz));
 float macro=mFbm(q*0.0028);
 float parcel=mNoise(q*0.0085+vec2(2.3,9.1));
 float stipple=mNoise(wp.xz*0.032+vec2(4.7,1.9));
 // Linear RGB matching #9eb084 edge base and registered-ground tones.
 vec3 baseSage=vec3(0.342,0.434,0.231);
 vec3 park=vec3(0.242,0.392,0.156);
 vec3 meadow=vec3(0.413,0.480,0.283);
 vec3 earth=vec3(0.515,0.440,0.301);
 vec3 court=vec3(0.546,0.552,0.509);
 vec3 canopy=vec3(0.171,0.275,0.109);
 vec3 col=mix(park,meadow,smoothstep(0.28,0.72,macro));
 col=mix(col,earth,smoothstep(0.62,0.88,parcel)*0.34);
 col=mix(col,court,smoothstep(0.74,0.92,mNoise(q*0.0048+vec2(11.1,3.7)))*0.28);
 col=mix(col,canopy,smoothstep(0.62,0.90,stipple)*0.22);
 diffuseColor.rgb=mix(baseSage,col,smoothstep(0.0,55.0,dOut));
}
`
const mistKinds=new Set(['lawn','solid','road','roof','outerGround','outerContext','regionGround'])
const liteMistKinds=new Set([...mistKinds,'pave','line','paint','lit','signStone','poolWater'])
const fog=T.ShaderChunk.fog_fragment.replace('gl_FragColor.rgb = mix(',`
 float bMist=computeBoundaryMist(wp);
 fogFactor=max(fogFactor,bMist);
 gl_FragColor.rgb = mix(`)
function attachMist(mat,kind){
 mat.customProgramCacheKey=()=>kind==='outerGround'?'mist-outerGround':'mist-common'
 mat.onBeforeCompile=s=>{
  Object.assign(s.uniforms,mistUniforms)
  s.vertexShader='varying vec3 wp;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n wp=(modelMatrix*vec4(position,1.0)).xyz;')
  s.fragmentShader='varying vec3 wp;\n'+mistHeader+s.fragmentShader
   .replace('#include <color_fragment>',kind==='outerGround'?'#include <color_fragment>\n'+outerPatchColor:'#include <color_fragment>')
   .replace('#include <fog_fragment>',fog)
 }
 return mat
}
const campusShadow=`
 #include <shadowmap_pars_fragment>
 #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
 uniform sampler2D broadShadow;
 uniform mat4 broadMatrix;
 uniform bool detailOn;
 float campusShadow(sampler2D depthTex,vec2 size,float strength,float bias,float radius,vec4 uv){
  float edge=max(abs(uv.x-.5),abs(uv.y-.5));
  float fine=getShadow(depthTex,size,strength,bias,radius,uv);
  if(!detailOn||edge<.414)return fine;
  vec4 q=broadMatrix*vec4(wp,1.);
  float wide=getShadow(broadShadow,vec2(${broadSize}.),strength,${reversed?'.00017':'-.00017'},radius,q);
  return mix(fine,wide,smoothstep(.414,.493,edge));
 }
 #endif`
function material(kind,options={},shader='',before=''){
 if (lite) {
  const simple={...options}
  if (kind==='glass') Object.assign(simple,{transparent:true,opacity:.3,depthWrite:false})
  const mat=mats[kind]=new T.MeshLambertMaterial({vertexColors:true,...simple})
  if (liteMistKinds.has(kind)) attachMist(mat,kind)
  return mat
 }
 let mat=mats[kind]=new T.MeshLambertMaterial({vertexColors:true,...options})
 mat.customProgramCacheKey=()=>!shader&&!before&&kind!=='leaf'?'campus-base':kind
 mat.onBeforeCompile=s=>{
  Object.assign(s.uniforms,probes,coverage,mistUniforms)
  s.vertexShader='varying vec3 wp;varying vec2 tex;\n'+s.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n wp=(modelMatrix*vec4(position,1.0)).xyz;tex=uv;')
  s.fragmentShader=`varying vec3 wp;varying vec2 tex;uniform vec3 sunVec,high,low,warm; uniform float evening,autumn,snow,lightingMix,hasReflection;
  uniform sampler2D courtLight;
  uniform samplerCube exterior,garden,boulevard,plaza;`+mistHeader+`
  float hash(vec2 p){vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
  // Average an unresolved procedural detail over the screen pixel's footprint.
  float grainAA(vec2 cell){
   vec2 extent=fwidth(cell);
   float weight=1.-smoothstep(.36,1.55,max(extent.x,extent.y));
   return mix(.5,hash(floor(cell)),weight);
  }
  float periodArea(float t,float fill){return floor(t)*fill+min(fract(t),fill);}
  float band(float t,float start,float width){
   float dx=max(fwidth(t),.00015);
   t-=start;
   return clamp((periodArea(t+.5*dx,width)-periodArea(t-.5*dx,width))/dx,0.,1.);
  }
  `+s.fragmentShader.replace('#include <color_fragment>','#include <color_fragment>\n'+before).replace('#include <opaque_fragment>',shader+'\n#include <opaque_fragment>')
   .replace('#include <shadowmap_pars_fragment>',campusShadow)
   .replace('#include <lights_fragment_begin>',shadows)
   .replace('#include <fog_fragment>',fog)
  // Normals on a leaf card describe the volume of the cluster on both faces.
  if(kind==='leaf')s.fragmentShader=s.fragmentShader.replace('#include <normal_fragment_begin>','#include <normal_fragment_begin>\n normal=normalize(vNormal);')
 }
 return mat
}
export function materials(leaves,prebaked=null,deferStone=false){
 ensureBoundarySdf()
 material('solid',{},`
 vec3 wn=inverseTransformDirection(normal,viewMatrix);
 vec3 ray=normalize(wp-cameraPosition);
 float brushed=smoothstep(.135,.315,diffuseColor.r-diffuseColor.b);
 float vertical=1.-abs(wn.y);
 float glint=pow(1.-abs(dot(ray,wn)),3.);
 float panel=dot(wp.xz,vec2(1.,1.));
 float wear=grainAA(vec2(panel*5.,wp.y*33.));
 float joint=mix(pow(abs(sin(panel*2.47+.14)),93.),.083,smoothstep(.028,.14,fwidth(panel)));
 float edgeDirt=.22*exp(-abs(wp.y+(wp.y<-.1?(wp.x>100.?4.65:5.24):0.))*2.6);
 float bias=dot(diffuseColor.rgb,vec3(.25,.69,.06));
 float grit=grainAA(vec2(panel+wp.y*.15,wp.y+wp.z*.217)*138.);
 float cloud=.032*sin(panel*2.8+.15*wp.y)*sin(wp.y*1.1)+.024*cos(2.3*panel-.5*wp.y);
 outgoingLight*=1.+cloud+.05*(grit-.5)+.035*(wear-.5)-vertical*(.045*joint+edgeDirt);
 outgoingLight+=mix(vec3(.006,.009,.012),vec3(.024,.029,.04),brushed)*glint;
 outgoingLight*=mix(vec3(1.),vec3(.82,.81,.78),brushed);
 outgoingLight+=reflectedLight.directDiffuse*brushed*(glint*.52+.17*sin(wp.y*.55));
 float rim=pow(max(dot(reflect(normalize(wp-cameraPosition),wn),sunVec),0.),24.);
 outgoingLight+=reflectedLight.directDiffuse*rim*(.3+brushed*.8)*lightingMix;
 float railLight=exp(-abs(wp.y-8.74)*3.)*step(abs(wp.x),74.)*step(-42.,wp.z)*step(wp.z,2.);
 vec3 preIndirect=outgoingLight;
 ${indirect}
 outgoingLight=mix(preIndirect,outgoingLight,lightingMix);
 outgoingLight+=evening*railLight*vec3(.68,.34,.087)*lightingMix;
 `,`diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.9,.96,1.),snow*step(-.05,wp.y)*smoothstep(.62,.97,inverseTransformDirection(normalize(vNormal),viewMatrix).y)*.86);`)
 // The six lanes share one plane. Project the strip lights into it in
 // pool-local metres and break up their reflections with short waves.
 material('poolWater',{},`
 vec2 at=(tex-.5)*vec2(14.325,25.1);
 mat2 local=mat2(.3427,-.9394,.9394,.3427);
 vec3 eye=normalize(cameraPosition-wp);
 vec2 e=local*eye.xz;
 float ny=clamp(eye.y,.035,1.);
 float a=sin(dot(at,vec2(7.,13.))+.8*sin(at.x*4.2));
 float b=sin(dot(at,vec2(-9.3,20.1))+.65*sin(at.y*9.));
 float nearWave=1.-smoothstep(.035,.3,fwidth(at.y));
 vec2 slope=vec2(.012*a-.01*b,.016*a+.018*b)*nearWave;
 vec2 p=at+3.72*(2.*slope-e)/max(.027,ny+2.*dot(slope,e));
 float lamp=band((p.y+17.3)/2.3,.96,.08)*smoothstep(.85,1.12,abs(p.x))*(1.-smoothstep(7.3,7.7,abs(p.x)));
 float wall=1.-smoothstep(12.5,13.6,abs(p.y));
 float fresnel=.022+.83*pow(1.-ny,5.);
 float focus=pow(max(0.,1.-abs(a+b)),6.)*nearWave;
 float grout=max(band(at.x*4.,0.,.025),band(at.y*4.,0.,.025));
 vec3 water=vec3(.016,.238,.316)*(.91+.09*a+.18*focus-.13*grout);
 vec3 above=mix(vec3(.116,.173,.205),vec3(.30,.302,.286),wall);
 above+=vec3(2.2,2.09,1.87)*wall*lamp;
 outgoingLight=mix(water,above,fresnel*lightingMix);
 `)
 material('signStone',{},indirect+'outgoingLight+=diffuseColor.rgb*(.09+evening*.39);')
 material('paint')
 material('line')
 material('lit',{},'outgoingLight+=diffuseColor.rgb*((wp.y<0.?1.4:.23)+evening*2.4);')
 material('rail',{transparent:true,opacity:.23,depthWrite:false,side:T.DoubleSide},'outgoingLight+=vec3(.045,.095,.13);')
 material('glass',{},`
 vec3 wn=inverseTransformDirection(normal,viewMatrix);
 vec3 i=normalize(wp-cameraPosition),r=reflect(i,wn);
 float f=1.-max(0.,dot(-i,wn));
 float a=hash(floor(wp.xz*.33)+floor(wp.y/4.3)*11.);
 float bow=.00195*sin(2.8*(wp.x+wp.z)+a*2.)+.00087*cos(wp.y*1.65);
 vec3 rd=normalize(r+vec3(bow,-.028+bow,0.));
 vec3 refl;
 if(wp.x>256.&&wp.z>0.)refl=textureCube(plaza,rd).rgb;
 else if(wp.x<-131.)refl=textureCube(boulevard,rd).rgb;
 else if(wp.z<-28.)refl=textureCube(garden,rd).rgb;
 else refl=textureCube(exterior,rd).rgb;
 vec3 skyRefl=mix(low,high,1.-exp(-max(0.,rd.y)*4.8));
 if(rd.y<0.)skyRefl=mix(low*.65,vec3(.28,.34,.36),clamp(-rd.y*2.5,0.,1.));
 refl=mix(skyRefl,refl,hasReflection);
 float level=(wp.y+.18)/4.38+.17*i.y;
 float y=fract(level);
 float blind=band(level,.84-a*.21,.16+a*.21)*step(.37,a);
 float edge=band(level*6.,.977,.023);
 vec3 room=mix(vec3(.0035,.008,.011),vec3(.032,.043,.058),a);
 vec3 through=wp+i*(2.1/max(.25,abs(dot(i,wn))));
 float depth=(through.x+through.z)*.26;
 float interior=through.y/4.38;
 float frameMask=band(depth,.023,.969);
 room*=.25+.75*frameMask;
 room+=vec3(.13,.142,.145)*band(interior,.74,.031)*frameMask*step(.64,a);
 room*=.46+.54*smoothstep(.0,.28,fract(interior));
 room+=blind*(.023+.012*edge);
 float light=step(.49,a);
 room+=vec3(.85,.57,.27)*light*evening*(.35+.52*y);
 float strip=band(level,.773,.034)*step(.3,a);
 room+=strip*vec3(.07,.08,.084);
 vec3 mirror=refl*vec3(.72,.89,.98)*(.325+f*f*.49+.075*a)*lightingMix;
 outgoingLight=mix(diffuseColor.rgb*.55,outgoingLight*.142+mirror+room*(1.-f*.72)*(.73+evening*.75),lightingMix);
 outgoingLight+=warm*pow(max(dot(r,sunVec),0.),360.)*1.3*lightingMix;
 `)
 mats.bark=mats.solid
 material('far',{},`
 float a=hash(floor(wp.xz*.26)+floor(wp.y*.31)*31.);
 float w=band((wp.x+wp.z)*.31,.21,.79)*band(wp.y*.306,.3,.6);
 outgoingLight=mix(outgoingLight,vec3(.07,.115,.17)*(.25+.86*a)+evening*step(.79,a)*vec3(.8,.51,.27),w*.85);
 `)
 // Distant hills inherit the horizon light and fade away smoothly in high aerial views.
 mats.hill=new T.ShaderMaterial({
  side:T.DoubleSide,
  transparent:true,
  depthWrite:false,
  fog:false,
  uniforms:{low:shared.low,high:shared.high},
  vertexShader:`varying vec3 vWp; void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vWp=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`,
  fragmentShader:`varying vec3 vWp; uniform vec3 low, high;
   void main(){
    float aerial=1.0-smoothstep(120.0,320.0,cameraPosition.y);
    if(aerial<=0.005)discard;
    float depth=smoothstep(2900.0,3800.0,length(vWp.xz));
    float vFade=smoothstep(-8.0,16.0,vWp.y)*(1.0-smoothstep(25.0,75.0,vWp.y)*0.45);
    vec3 ridge=mix(low,high,0.23)*vec3(0.68,0.76,0.86);
    vec3 col=mix(ridge,low,clamp(0.28+0.42*depth,0.0,0.92));
    gl_FragColor=vec4(col,aerial*vFade*0.85);
    #include <colorspace_fragment>
   }`
 })
 mats.outerContext=attachMist(new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide}),'outerContext')
 mats.outerGround=attachMist(new T.MeshLambertMaterial({vertexColors:true}),'outerGround')
 mats.regionGround=attachMist(new T.MeshLambertMaterial({color:0xffffff,map:regionColorMap}),'regionGround')
 material('leaf',{map:leaves,alphaTest:.22,alphaToCoverage:true,side:T.DoubleSide,forceSinglePass:true},`
  float back=pow(max(dot(normalize(wp-cameraPosition),sunVec),0.),4.);
  outgoingLight+=diffuseColor.rgb*((.093+.21*back)*(1.-.76*evening));`,`
 float mixA=autumn*smoothstep(.0,.5,diffuseColor.r*3.);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(diffuseColor.g*1.67,diffuseColor.g*.72,diffuseColor.g*.115),mixA);
 diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.85,.89,.98),snow*smoothstep(.1,.88,tex.y)*.86);
 `)
 const detailPass={
  road:`vec3 grit=texture2D(map,tex*3.83+.37).rgb;
   outgoingLight*=clamp(.65+grit*2.47,.65,1.45);
   float gloss=pow(max(0.,dot(reflect(normalize(wp-cameraPosition),vec3(0.,1.,0.)),sunVec)),14.);
   outgoingLight+=warm*gloss*.041;`,
  lawn:`vec2 soil=wp.xz*mat2(.021,.039,-.039,.021);
   vec3 patchColor=texture2D(map,soil).rgb;
   outgoingLight*=clamp(vec3(.70,.66,.78)+patchColor*vec3(1.51,1.25,2.3),.64,1.48);`,
  pave:indirect+`float fine=grainAA(wp.xz*209.);
   outgoingLight*=1.+(fine-.5)*.09*(1.-smoothstep(4.,14.,distance(wp,cameraPosition)));`
 }
 for(let k of ['pave','road','roof','lawn'])material(k,lite?{}:{map:prebaked?.[k]??(deferStone?placeholderStone(k):stone(k))},detailPass[k]||'',`diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.84,.92,1.),snow*step(-.05,wp.y)*${{pave:'.35',lawn:'.92',roof:'.9',road:'.065'}[k]});`)
 mats.shade=new T.MeshBasicMaterial({transparent:true,depthWrite:false,vertexColors:true,map:canvas(128,128,c=>{
  let g=c.createRadialGradient(64,64,1,64,64,64);g.addColorStop(0,'#151924a0');g.addColorStop(.57,'#20243353');g.addColorStop(1,'#20263300');c.fillStyle=g;c.fillRect(0,0,128,128)
 })})
}
export async function hydrateDetailTextures(){
 if(lite||typeof document==='undefined')return
 await loadDetailSurfaces()
 const yieldFrame=()=>new Promise(r=>setTimeout(r,0))
 for(const k of ['pave','road','roof','lawn']){
  const mat=mats[k]
  if(!mat?.map)continue
  const old=mat.map.image
  mat.map.image=paintStoneCanvas(k)
  mat.map.needsUpdate=true
  // Drop the superseded staging canvas's backing store instead of waiting for GC.
  if(old&&old!==mat.map.image&&old.getContext)old.width=old.height=0
  await yieldFrame()
 }
}
export function setStageVisual(stage){
 if(stage==='white'||stage==='detail'){
  sky.visible=false
  scene.background.setHex(0xdde6ee)
  scene.fog.color.setHex(0xdde6ee)
  scene.fog.density=horizonFog=0.00085
  sun.castShadow=false
  sun.color.setHex(0xfffaf2)
  sun.intensity=1.45
  sun.position.set(-140,180,120)
  sun.target.position.set(12,4,-30)
  amb.color.setHex(0xf4f8fc)
  amb.groundColor.setHex(0xcbd4dc)
  amb.intensity=1.55
  shared.lightingMix.value=0
  return
 }
 if(stage==='material'){
  sky.visible=false
  scene.background.setHex(0xd6e3ec)
  scene.fog.color.setHex(0xd6e3ec)
  scene.fog.density=horizonFog=0.00095
  sun.castShadow=false
  sun.color.setHex(0xfffdf8)
  sun.intensity=1.05
  amb.color.setHex(0xf0f6fc)
  amb.groundColor.setHex(0xd9d4cc)
  amb.intensity=1.72
  shared.lightingMix.value=0
  return
 }
 sky.visible=true
 sun.castShadow=!lite
 shared.lightingMix.value=1
}
export async function materialsAsync(leaves){
 ensureBoundarySdf()
 if(lite){materials(leaves);return}
 const yieldFrame=()=>new Promise(r=>setTimeout(r,0))
 const prebaked={}
 for(const k of ['pave','road','roof','lawn']){
  prebaked[k]=stone(k)
  await yieldFrame()
 }
 materials(leaves,prebaked)
}
const times=[
 [0x294f78,0xd0dce7,0xfff4e7,[-.85,.94,.74],3.42,.94,0xd1e4ff,0xdad1ce,0],
 [0x4a86c1,0xffd2ac,0xffb46e,[-.64,.43,-.69],2.73,1.36,0xc8dfff,0xffd4bb,.15],
 [0x102348,0x708ab0,0xb3ccff,[.24,.61,-.74],.35,.74,0x829fd5,0x84759a,1]
]
// A tiny sky/horizon/ground equirect, prefiltered once, so metallic PBR community GLBs never render pitch black.
let envTex=null
function applyEnvironment(i,season){
 if(lite||!renderer||typeof document==='undefined')return
 if(!envTex){
  const c=document.createElement('canvas');c.width=64;c.height=32
  const g=c.getContext('2d'),f=g.createLinearGradient(0,0,0,32)
  for(const [s,col] of [[0,'#4f7fc4'],[.3,'#9ec2e8'],[.49,'#eef0ee'],[.52,'#b3aa98'],[.72,'#7d7a70'],[1,'#4f4e49']])f.addColorStop(s,col)
  g.fillStyle=f;g.fillRect(0,0,64,32)
  const src=new T.CanvasTexture(c);src.mapping=T.EquirectangularReflectionMapping;src.colorSpace=T.SRGBColorSpace
  const pmrem=new T.PMREMGenerator(renderer)
  try{envTex=pmrem.fromEquirectangular(src).texture}catch{return}finally{pmrem.dispose();src.dispose()}
 }
 if(scene.environment&&scene.environment!==envTex)return // a walk probe owns the environment
 scene.environment=envTex
 scene.environmentIntensity=[.52,.42,.25][i]*(season===2?1.1:1)
}
export function light(i,season=0,deferReflections=false){
 sky.visible=true
 sun.castShadow=!lite
 shared.lightingMix.value=1
 let [hi,lo,w,dir,p,a,top,lower,e]=times[i]
 applyEnvironment(i,season)
 shared.sunVec.value.set(...dir).normalize()
 skyUniforms.yaw.value=1218/2048-Math.atan2(dir[2],dir[0])/(2*Math.PI)
 shared.high.value.set(hi);shared.low.value.set(lo);shared.warm.value.set(w).multiplyScalar(1-e)
 shared.evening.value=e;shared.autumn.value=season===1?1:0;shared.snow.value=season===2?1:0
 scene.background.set(lo);scene.fog.color.set(lo);scene.fog.density=horizonFog=[.00158,.00188,.00225][i]
 sun.color.set(w);sun.intensity=p
 amb.color.set(top);amb.groundColor.set(lower);amb.intensity=a
 for(let k of decals)mats[k].emissive.setScalar(.12+e*.61)
 if(lite){
  for(const k of ['leaf','lawn','roof','pave','solid','outerGround','regionGround','glass','lit','signStone','far']){
   const m=mats[k];if(!m)continue
   m.color.setHex(0xffffff);m.emissive.setHex(0x000000);m.emissiveIntensity=1
  }
  if(season===1){
   if(mats.leaf){mats.leaf.color.setHex(0xffa82e);mats.leaf.emissive.setHex(0x7c3e08);mats.leaf.emissiveIntensity=.72}
   if(mats.lawn){mats.lawn.color.setHex(0xf4cf6a);mats.lawn.emissive.setHex(0x423008);mats.lawn.emissiveIntensity=.45}
   if(mats.outerGround){mats.outerGround.color.setHex(0xe8d09a);mats.outerGround.emissive.setHex(0x261d09);mats.outerGround.emissiveIntensity=.3}
   if(mats.regionGround){mats.regionGround.color.setHex(0xe8d09a);mats.regionGround.emissive.setHex(0x261d09);mats.regionGround.emissiveIntensity=.3}
  }else if(season===2){
   const sb=i===2?.32:i===1?.6:1
   if(mats.roof){mats.roof.color.setHex(0xf8fbff);mats.roof.emissive.setHex(0xaabed2);mats.roof.emissiveIntensity=sb}
   if(mats.lawn){mats.lawn.color.setHex(0xf4f9ff);mats.lawn.emissive.setHex(0x9fb4c8);mats.lawn.emissiveIntensity=sb}
   if(mats.pave){mats.pave.color.setHex(0xedf4fb);mats.pave.emissive.setHex(0x7d92a8);mats.pave.emissiveIntensity=sb}
   if(mats.leaf){mats.leaf.color.setHex(0xeaf2fa);mats.leaf.emissive.setHex(0x8ea3b8);mats.leaf.emissiveIntensity=sb}
   if(mats.outerGround){mats.outerGround.color.setHex(0xeaf2fa);mats.outerGround.emissive.setHex(0x7c90a4);mats.outerGround.emissiveIntensity=sb}
   if(mats.regionGround){mats.regionGround.color.setHex(0xeaf2fa);mats.regionGround.emissive.setHex(0x7c90a4);mats.regionGround.emissiveIntensity=sb}
   if(mats.solid){mats.solid.color.setHex(0xf6f9fc);mats.solid.emissive.setHex(0x222e3c);mats.solid.emissiveIntensity=sb}
   if(i===0){scene.background.setHex(0xe2ebf2);scene.fog.color.setHex(0xe2ebf2)}
  }
  if(mats.glass){
   if(i===2){mats.glass.emissive.setHex(0xffb85c);mats.glass.emissiveIntensity=.65;mats.glass.opacity=.66}
   else if(i===1){mats.glass.emissive.setHex(0xffa652);mats.glass.emissiveIntensity=.22;mats.glass.opacity=.42}
   else mats.glass.opacity=.30
  }
  if(mats.lit){mats.lit.emissive.setHex(0xffe09c);mats.lit.emissiveIntensity=i===2?1.8:i===1?.6:.25}
  if(mats.signStone){mats.signStone.emissive.setHex(0xffebd0);mats.signStone.emissiveIntensity=i===2?.55:i===1?.22:.08}
  if(mats.far){mats.far.emissive.setHex(0x45311e);mats.far.emissiveIntensity=i===2?.45:i===1?.15:0}
 }
 coverage.detailOn.value=false;coverage.broadShadow.value=null
 sun.shadow.mapSize.setScalar(detailSize)
 shadowAt(8,13,606)
 zone=null;region(cam)
 if(!deferReflections)prepareReflections()
}

async function updateProbe(probe, prepareFace) {
 if (probe.coordinateSystem!==renderer.coordinateSystem) {
  probe.coordinateSystem=renderer.coordinateSystem
  probe.updateCoordinateSystem()
 }
 const target=probe.renderTarget, mip=probe.activeMipmapLevel
 const current=renderer.getRenderTarget(), currentFace=renderer.getActiveCubeFace(), currentMip=renderer.getActiveMipmapLevel()
 const xr=renderer.xr.enabled, generate=target.texture.generateMipmaps
 renderer.xr.enabled=false
 for (let face=0;face<6;face++) {
  let cleanup
  try {
   cleanup=prepareFace?.(face)
   target.texture.generateMipmaps=face===5?generate:false
   renderer.setRenderTarget(target,face,mip)
   renderer.render(scene,probe.children[face])
  } finally {
   renderer.setRenderTarget(current,currentFace,currentMip)
   cleanup?.()
  }
  await new Promise(resolve=>requestAnimationFrame(resolve))
 }
 target.texture.generateMipmaps=generate
 target.texture.needsPMREMUpdate=true
 renderer.xr.enabled=xr
}

async function runReflectionPass(onPrimaryReady){
 ensureProbes()
 let broadCaptured=false
 const prepareFace=()=>{
  const shadow=sun.shadow
  const savedMap=shadow.map
  const savedSize=shadow.mapSize.x
  const savedMatrix=shadow.matrix.clone()
  const savedPos=sun.position.clone()
  const savedTarget=sun.target.position.clone()
  const savedCam={
   left:shadow.camera.left,right:shadow.camera.right,
   top:shadow.camera.top,bottom:shadow.camera.bottom,
   near:shadow.camera.near,far:shadow.camera.far,
  }
  const savedFog=scene.fog.density
  const savedDetailOn=coverage.detailOn.value
  const savedBroadShadow=coverage.broadShadow.value
  const savedDirty=renderer.shadowMap.needsUpdate
  const savedShadowEnabled=renderer.shadowMap.enabled
  const hidden=model.children.filter(m=>m.visible&&['glass','rail'].includes(m.userData.kind))
  for(const m of hidden)m.visible=false
  scene.fog.density=horizonFog
  coverage.detailOn.value=false;coverage.broadShadow.value=null
  shadow.map=broadMap
  shadow.mapSize.setScalar(broadSize)
  if(!broadCaptured){
   shadowAt(8,13,606)
   renderer.shadowMap.enabled=true
   renderer.shadowMap.needsUpdate=true
  }else{
   shadow.matrix.copy(coverage.broadMatrix.value)
   renderer.shadowMap.needsUpdate=false
  }
  return ()=>{
   if(!broadCaptured&&shadow.map){
    broadMap=shadow.map
    coverage.broadMatrix.value.copy(shadow.matrix)
    broadCaptured=true
   }
   shadow.map=savedMap
   shadow.mapSize.setScalar(savedSize)
   shadow.matrix.copy(savedMatrix)
   sun.position.copy(savedPos)
   sun.target.position.copy(savedTarget)
   Object.assign(shadow.camera,savedCam)
   shadow.camera.updateProjectionMatrix()
   scene.fog.density=savedFog
   coverage.detailOn.value=savedDetailOn
   coverage.broadShadow.value=savedBroadShadow
   renderer.shadowMap.enabled=savedShadowEnabled
   renderer.shadowMap.needsUpdate=savedMap?savedDirty:true
   for(const m of hidden)m.visible=true
  }
 }
 await updateProbe(probeA,prepareFace)
 const primaryTex=probeA.renderTarget.texture
 probes.exterior.value=primaryTex
 probes.garden.value=primaryTex
 probes.boulevard.value=primaryTex
 probes.plaza.value=primaryTex
 shared.hasReflection.value=1
 if(broadMap){
  coverage.broadShadow.value=broadMap.texture
  coverage.detailOn.value=true
 }
 mallPending=true
 zone=null;region(cam)
 renderer.shadowMap.needsUpdate=true
 performance.mark?.('openzgca:campus:reflections-ready')
 onPrimaryReady?.()
 await updateProbe(probeB,prepareFace)
 probes.garden.value=probeB.renderTarget.texture
 await updateProbe(probeD,prepareFace)
 probes.boulevard.value=probeD.renderTarget.texture
 performance.mark?.('openzgca:campus:reflections-full')
}

// Cubemap probes render the complete campus several times. Spread one face per
// frame and restore glass/shadows between faces so the live canvas never flickers.
export function prepareReflections({onPrimaryReady}={}){
 if (lite) {
  onPrimaryReady?.()
  return Promise.resolve()
 }
 if (onPrimaryReady) reflectionsCallbacks.push(onPrimaryReady)
 if (reflectionsActive) {
  reflectionsDirty=true
  return reflectionsActive
 }
 reflectionsActive=(async()=>{
  do {
   reflectionsDirty=false
   await runReflectionPass(()=>{
    const cbs=reflectionsCallbacks
    reflectionsCallbacks=[]
    for(const cb of cbs)cb()
   })
  } while (reflectionsDirty)
 })().finally(()=>{
  reflectionsActive=null
  const cbs=reflectionsCallbacks
  reflectionsCallbacks=[]
  for(const cb of cbs)cb()
 })
 return reflectionsActive
}
