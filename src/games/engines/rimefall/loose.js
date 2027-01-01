import * as T from 'three';
import {airShader} from './atmosphere.js';

// The low moving core of each sluff packet. The centre follows the simulated
// mass, the edges sample the hill independently. At a cliff the bed drops out
// from under the centre and the clumps below it stretch into the fall.
const vertex=/*glsl*/`
  uniform sampler2D elevation,drift,horizon;
  uniform float dawn,storm,clock;
  attribute vec4 source,flow,bank;
  varying vec3 vWorld,vSlope;
  varying vec4 vTint;
  varying vec2 vFlow;
  float land(vec2 ground){
    vec2 f=fract(ground);
    ivec2 g=ivec2(clamp(ground,vec2(0.),vec2(1151.,1631.)));
    float a=mix(texelFetch(elevation,g,0).r,texelFetch(elevation,g+ivec2(1,0),0).r,f.x);
    float b=mix(texelFetch(elevation,g+ivec2(0,1),0).r,texelFetch(elevation,g+ivec2(1,1),0).r,f.x);
    return mix(a,b,f.y);
  }
  void main(){
    float age=flow.z;
    float live=smoothstep(.11,.49,age)*(1.-smoothstep(6.,8.,age));
    float radius=source.w*live;
    vec2 d=normalize(vec2(flow.x,flow.y+.001));
    float speed=length(flow.xy);
    vec2 q=position.xy;
    float seed=bank.z;
    vFlow=vec2(1.41,.92)*q+vec2(seed,seed*.672+age*.642);
    vec4 noise=textureLod(drift,vFlow*.316,1.2);
    float rough=textureLod(drift,vec2(q.x,q.y+age*.79)*.147+seed,1.).b;
    float cover=1.-dot(q,q);
    vec2 local=q*(.89+.3*rough);
    // The nose moves with the flow. Snow stretched out behind the front
    // settles in ragged strands, especially on fast, steep pitches.
    float tail=smoothstep(-.17,.89,-local.y);
    float lengthwise=(radius*1.14+(.105+.46*tail)*speed*live)*local.y;
    float width=(1.08+.41*local.y)*local.x*radius*1.28;
    width+=radius*tail*.61*(noise.b-.5);
    vec2 offset=lengthwise*d+vec2(d.y,-d.x)*width;
    // Keep the surface clumps the size of a glove even when the tail
    // stretches many metres behind the packet on a steep pitch.
    vFlow+=vec2(width,lengthwise)*vec2(.59,.79);
    vec2 p=source.xy+offset;
    vec2 grid=p+vec2(576.,192.);
    float h=land(grid);
    vec4 lit=textureLod(horizon,(grid+.5)/vec2(1153.,1633.),0.);
    float direct=mix(lit.b,lit.a,dawn);
    float dense=live*sqrt(clamp(flow.w,0.,1.))*(1.-.67*tail);
    float crest=max(.08,.4+rough*.64+.23*(noise.b-.5));
    float thick=(.43+.48*local.y)*dense*sqrt(max(0.,cover))*crest;
    float slip=dot(clamp(bank.xy,vec2(-1.5),vec2(1.5)),offset);
    float chute=source.z+slip;
    float y=max(h,min(chute,h+bank.w+.18));
    vWorld=vec3(p.x,y+thick+.045,-p.y);
    vec2 normals=lit.rg*2.-1.;
    vSlope=vec3(normals.x,sqrt(max(.06,1.-dot(normals,normals))),normals.y);
    vSlope+=vec3(offset.x,0.,-offset.y)*(.17+.14*local.y)/(.3+radius);
    vTint=vec4(cover,dense,mix(direct,.55,storm),rough);
    gl_Position=projectionMatrix*viewMatrix*vec4(vWorld,1.);
  }
`;
const fragment=/*glsl*/`
  uniform sampler2D drift,chips;
  uniform vec3 sunDir;
  ${airShader}
  uniform float dawn,storm;
  varying vec3 vWorld,vSlope;
  varying vec4 vTint;
  varying vec2 vFlow;
  void main(){
    vec4 fine=texture2D(drift,vFlow*.85);
    vec4 bumps=texture2D(drift,vFlow*.216);
    vec4 clods=texture2D(chips,vFlow*.127);
    float density=vTint.x+.46*(bumps.b-.52)+.28*(fine.b-.5);
    float alpha=smoothstep(.06,.82,density)*vTint.y;
    vec3 N=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
    N*=sign(N.y);
    N=normalize(.36*N+vSlope+vec3(.5-bumps.r,0.,bumps.g-.5)*1.34+
      vec3(.5-fine.r,0.,fine.g-.5)*.67+vec3(.5-clods.r,0.,clods.g-.5)*2.);
    float sun=dot(N,sunDir);
    float direct=.065+.89*smoothstep(-.25,.54,sun)*vTint.z*(1.-.79*clods.a);
    vec3 blue=mix(vec3(.391,.49,.63),vec3(.465,.432,.548),dawn);
    vec3 white=mix(vec3(.99,.986,.979),vec3(1.,.836,.662),dawn);
    vec3 layer=mix(blue,white,direct);
    layer=mix(layer,vec3(.664,.741,.82),.75*storm);
    layer+=.27*(vTint.w-.5)+.21*(fine.b-.5)+.164*(bumps.b-.5);
    layer*=.81+.19*smoothstep(.14,.84,density);
    layer=throughAir(layer,length(cameraPosition-vWorld));
    gl_FragColor=sRGBTransferEOTF(vec4(max(layer,vec3(0.)),.91*alpha));
    #include <colorspace_fragment>
  }
`;

export function looseSnow(scene,field,clock){
  const rings=10,segments=24;
  const positions=[0,0,0],indices=[];
  for(let row=1;row<=rings;row++)for(let k=0;k<segments;k++){
    const a=Math.PI*2*k/segments,r=row/rings;
    const i=1+(row-1)*segments+k,next=k===segments-1?i-k:i+1;
    positions.push(r*Math.cos(a),r*Math.sin(a),0);
    if(row===1)indices.push(0,i,next);
    else indices.push(i-segments,i,next,i-segments,next,next-segments);
  }
  const g=new T.InstancedBufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  g.setIndex(indices);
  function property(name){
    const b=new T.InstancedBufferAttribute(new Float32Array(128*4),4);
    b.setUsage(T.DynamicDrawUsage);g.setAttribute(name,b);return b;
  }
  const source=property('source'),flow=property('flow'),bank=property('bank');
  const material=new T.ShaderMaterial({
    vertexShader:vertex,fragmentShader:fragment,transparent:true,
    depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    uniforms:{clock,...Object.fromEntries(['elevation','drift','chips','horizon','dawn','storm','sunDir','mountainAir'].map(k=>[k,field.uniforms[k]]))}
  });
  const obj=new T.Mesh(g,material);
  obj.frustumCulled=false;
  obj.renderOrder=3;
  scene.add(obj);
  return s=>{
    const n=g.instanceCount=Math.min(128,s.sluff.length);
    obj.visible=n>0;
    for(let i=0;i<n;i++){
      const p=s.sluff[i];
      source.setXYZW(i,p.x,p.d,p.y,p.radius);
      flow.setXYZW(i,p.vx,p.vd,p.age,p.mass);
      const seed=((s.t-p.age)*13.73+(p.slabIndex||0)*.618)%1;
      bank.setXYZW(i,p._g.dx,p._g.dd,seed,Math.max(0,p.y-p._g.y));
    }
    source.needsUpdate=flow.needsUpdate=bank.needsUpdate=true;
  };
}
