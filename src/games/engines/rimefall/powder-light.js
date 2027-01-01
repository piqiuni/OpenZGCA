import * as T from 'three';
import {clamp,smooth} from './terrain.js';

// Wind lifts crystals on the bright side of the plume. Their shadow is soft
// and displaced across the fall line, while the dense rolling core leaves a
// shorter, darker print. Draw both onto a small grid that follows the slope.
const vertex=/*glsl*/`
  uniform sampler2D elevation,horizon;
  uniform float dawn,storm;
  uniform vec3 sunDir;
  attribute vec4 puff;
  attribute vec4 current;
  varying vec2 vAt;
  varying vec4 vOptical;
  float surface(vec2 p){
    ivec2 i=ivec2(floor(p));
    vec2 f=fract(p);
    float u=mix(texelFetch(elevation,i,0).r,texelFetch(elevation,i+ivec2(1,0),0).r,f.x);
    float v=mix(texelFetch(elevation,i+ivec2(0,1),0).r,texelFetch(elevation,i+ivec2(1),0).r,f.x);
    return mix(u,v,f.y);
  }
  void main(){
    vec2 ray=vec2(-sunDir.x,sunDir.z);
    vec2 axis=normalize(current.xy+vec2(.0,.003));
    vec2 q=2.*position.xy;
    vec2 delta=q.x*vec2(axis.y,-axis.x)*puff.z+q.y*axis*(puff.z+.18*length(current.xy));
    vec2 p=puff.xy+delta+ray*(current.z/sunDir.y+.19*puff.z);
    vec2 grid=clamp(p+vec2(576.,192.),vec2(.1),vec2(1151.9,1631.9));
    float y=surface(grid);
    vec4 light=textureLod(horizon,(grid+.5)/vec2(1153.,1633.),0.);
    float direct=mix(light.b,light.a,dawn);
    vec2 n=light.rg*2.-1.;
    float facing=dot(sunDir,vec3(n.x,sqrt(max(.04,1.-dot(n,n))),n.y));
    float opacity=puff.w*(.19+.81*direct*smoothstep(-.09,.42,facing))*(1.-.79*storm);
    vOptical=vec4(q,opacity,direct);
    vAt=p*.174+current.w;
    gl_Position=projectionMatrix*viewMatrix*vec4(p.x,y+.068,-p.y,1.);
  }
`;
const fragment=/*glsl*/`
  uniform sampler2D drift;
  uniform float dawn;
  varying vec2 vAt;
  varying vec4 vOptical;
  void main(){
    vec4 v=texture2D(drift,vAt);
    float r=dot(vOptical.xy,vOptical.xy);
    float amount=(1.-smoothstep(.0,.98,r+.37*(v.b-.5)))*vOptical.z;
    vec3 colour=mix(vec3(.396,.51,.665),vec3(.443,.425,.552),dawn);
    gl_FragColor=sRGBTransferEOTF(vec4(colour*(.91+.09*vOptical.w),amount));
    #include <colorspace_fragment>
  }`;

export function powderShade(scene,field){
  const g=new T.InstancedBufferGeometry(),base=new T.PlaneGeometry(1,1,10,14);
  g.setIndex(base.index);
  g.setAttribute('position',base.attributes.position);
  const property=key=>{
    const data=new T.InstancedBufferAttribute(new Float32Array(4*180),4);
    data.setUsage(T.DynamicDrawUsage);
    g.setAttribute(key,data);
    return data;
  };
  const puff=property('puff'),current=property('current');
  const material=new T.ShaderMaterial({uniforms:field.uniforms,vertexShader:vertex,fragmentShader:fragment,
    transparent:true,depthWrite:false,side:T.DoubleSide,forceSinglePass:true});
  const mesh=new T.Mesh(g,material);
  mesh.renderOrder=2;
  mesh.frustumCulled=false;
  scene.add(mesh);
  let last=-2;
  const history=[];
  function tick(s,force){
    if(!force&&(s.t-last<.079||!s.grounded||s.speed<4))return;
    const power=Math.max(force,s.spray+.08*s.depth);
    if(power<.1)return;
    last=s.t;
    if(history.length>=46)history.shift();
    history.push({power,x:s.x,d:s.d,t:s.t,vx:s.vx,vd:s.vd});
  }
  function draw(s,quality){
    if(quality==='low'){mesh.visible=false;return;}
    let n=0;
    for(const b of history){
      const age=s.t-b.t;
      if(age>2.95)continue;
      const carry=.122*(1-Math.exp(-age*4));
      const strength=smooth(0,.11,age)*smooth(2.83,.19,age);
      const width=(.68+1.33*Math.sqrt(age))*(.59+.59*b.power);
      puff.setXYZW(n,b.x+carry*b.vx+.67*age*age,b.d+carry*b.vd,width,.18*strength*b.power);
      current.setXYZW(n++,b.vx*.42,b.vd*.42,.71*strength*b.power,.29*b.t);
    }
    for(const p of s.sluff){
      if(n===180)break;
      const scale=smooth(.1,.43,p.age)*smooth(8,6,p.age)*clamp(p.mass);
      puff.setXYZW(n,p.x-.114*p.vx,p.d-.114*p.vd,1.68*p.radius,.36*scale);
      current.setXYZW(n++,p.vx,p.vd,.46*scale+Math.min(3,p.y-p._g.y),.46*p.age);
    }
    mesh.visible=n>0;
    g.instanceCount=n;
    if(n)current.needsUpdate=puff.needsUpdate=true;
  }
  function anchor(){
    // Emissions are immutable. Only their order and timer need restoring.
    const saved=history.slice(),end=last;
    return ()=>{history.length=0;history.push(...saved);last=end;};
  }
  return {tick,draw,anchor,reset(){history.length=0;last=-2;}};
}
