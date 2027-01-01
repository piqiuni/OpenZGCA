import * as T from 'three';
import {stream} from './noise.js';
import {clamp,height} from './terrain.js';
import {looseSnow} from './loose.js';
import {slabDebris} from './fracture.js';
import {powderShade} from './powder-light.js';

const clouds=1160, flecks=2420;
const vertex=/*glsl*/`
  uniform sampler2D elevation,horizon;
  uniform float clock,dawn,storm;
  uniform vec3 riderPos;
  uniform float followCam;
  attribute vec4 origin;
  attribute vec4 motion;
  attribute vec4 style;
  varying vec2 vUv;
  varying vec4 vParams;
  varying float vSeed;
  varying float vAbove;
  varying float vLong;
  void main(){
    float age=clock-origin.w;
    float t=age/style.y;
    if(t<0.||t>=1.||style.y<.001) {
      gl_Position=vec4(-2.,-2.,-2.,1.);return;
    }
    bool solid=style.w==1.||style.w==4.;
    bool crest=style.w>=3.;
    bool loose=style.w==2.;
    vLong=smoothstep(9.,30.,projectionMatrix[1][1]);
    float size=style.x*mix(crest?.34:.21,1.,sqrt(t));
    if(!solid)size*=1.+vLong*(loose?.59:1.27)*smoothstep(.02,.31,age);
    float drag=crest?2.3:solid?1.6:loose?1.44:3.87;
    vec3 pos=origin.xyz+motion.xyz*((1.-exp(-age*drag))/drag);
    pos.y-=age*age*(solid?3.85:loose?2.63:.56);
    pos.x+=age*age*(solid?.34:.73);
    vec2 ground=vec2(pos.x+576.,192.-pos.z);
    vec2 f=fract(ground);
    ivec2 g=ivec2(clamp(ground,vec2(0.),vec2(1151.,1631.)));
    float a=mix(texelFetch(elevation,g,0).r,texelFetch(elevation,g+ivec2(1,0),0).r,f.x);
    float b=mix(texelFetch(elevation,g+ivec2(0,1),0).r,texelFetch(elevation,g+ivec2(1,1),0).r,f.x);
    float snow=mix(a,b,f.y);
    vec4 horizonAt=textureLod(horizon,(ground+.5)/vec2(1153.,1633.),0.);
    vec2 n=horizonAt.rg*2.-1.;
    vec3 N=vec3(n.x,sqrt(max(.06,1.-dot(n,n))),n.y);
    if(!solid) pos.y=max(snow+(crest?.045:.11)+size*(loose?.13:.19),pos.y);
    float opacity=style.z*(1.-t)*(1.-t*.63);
    opacity*=1.+vLong*(loose?.52:1.31);
    if(solid){
      opacity*=step(snow,pos.y);
      size=style.x;
    }
    vec4 eye=viewMatrix*vec4(pos,1.);
    opacity*=smoothstep(.08,.55,-eye.z);
    if(followCam>0.){
      vec4 target=viewMatrix*vec4(riderPos+vec3(0.,.71,0.),1.);
      float behind=smoothstep(.04,1.6,eye.z-target.z);
      float settled=smoothstep(.09,.48,age);
      opacity*=1.-.97*behind*mix(.35,1.,settled);
      opacity*=1.-settled*.71;
      // Let the following camera see through the near wall of fresh
      // powder above knee height. The far half still silhouettes the rider.
      if(!solid){
        float front=smoothstep(-.28,.39,eye.z-target.z);
        float high=smoothstep(-.69,.07,eye.y-target.y);
        opacity*=1.-front*high*.94;
      }
      if(followCam>1.5)opacity*=1.-.82*behind;
    }
    // A long lens magnifies the trail and individual flecks. Lower bounds
    // are in projected screen units, never a multiple of valley distance.
    float span=-eye.z/projectionMatrix[1][1];
    size=max(size,span*(solid?.00175:.007));
    if(solid)opacity*=1.-smoothstep(11.,29.,span);
    float spin=motion.w+t*1.65;
    vec2 q=mat2(cos(spin),-sin(spin),sin(spin),cos(spin))*position.xy;
    vec3 localN=mat3(viewMatrix)*N;
    vAbove=((pos.y-snow)*N.y+dot(localN.xy,q*size))/max(.12,size);
    eye.xy+=q*size;
    gl_Position=projectionMatrix*eye;
    vUv=uv;
    float sunlight=mix(horizonAt.b,horizonAt.a,dawn);
    vParams=vec4(opacity,t,style.w,mix(sunlight,.54,storm));
    vSeed=motion.w;
  }
`;
const fragment=/*glsl*/`
  uniform sampler2D drift;
  uniform float storm,dawn;
  uniform vec3 powder;
  varying vec2 vUv;
  varying vec4 vParams;
  varying float vSeed;
  varying float vAbove;
  varying float vLong;
  void main(){
    vec2 p=2.*vUv-1.;
    float alpha=vParams.x;
    float sun=vParams.w;
    vec3 sky=mix(vec3(.546,.659,.814),vec3(.574,.558,.721),dawn);
    vec3 col=mix(sky,powder,sun);
    float r=dot(p,p);
    if(vParams.z==4.){
      vec2 uv=vUv*.108+vSeed;
      float cell=texture2D(drift,uv).b;
      alpha*=1.-smoothstep(.22,.75,r+(cell-.5)*.87);
      col*=.94+.18*(cell-.5)-.25*p.y;
    }else if(vParams.z!=1.){
      vec2 uv=vUv*.37+vSeed;
      vec4 cloud=texture2D(drift,uv+vParams.y*.15);
      vec4 fine=texture2D(drift,vUv*.82-cloud.b*.09+vec2(.0,vSeed)+vParams.y*.23);
      float density=clamp(1.-r*(1.03+.43*cloud.b)+.93*(cloud.b-.5)+.64*(fine.b-.5),0.,1.);
      alpha*=density*density*(.68+.55*fine.b)*smoothstep(.01,.18,vAbove);
      float rim=smoothstep(.02,.41,vAbove);
      float shade=(cloud.b-.5)*.23+.16*(fine.b-.5)+.18*(rim-.5)-.082*density;
      col+=vec3(1.,.94,.81)*shade;
      if(vParams.z==3.){
        float compact=1.-smoothstep(.06,.53,vAbove);
        col-=vec3(.24,.19,.118)*compact*sun;
        alpha*=1.32+.34*cloud.r;
      }
      if(vParams.z==2.){
        col-=vec3(.173,.152,.105)*sun*(1.-smoothstep(.009,.36,vAbove));
        col+=.061*smoothstep(.27,.51,vAbove);
      }
      // A distant plume transmits skylight through its upper edge but
      // obscures the sunlit surface at the base. Keep it legible from the
      // opposite ridge even when the slope behind is close to white.
      float under=1.-smoothstep(.018,.43,vAbove);
      col+=vLong*(vec3(.015,.016,.02)-vec3(.36,.319,.25)*under*(.43+.57*sun));
      vec3 mist=mix(vec3(.69,.815,.948),vec3(.78,.716,.771),dawn);
      col=mix(col,mist,.24*vLong);
      // Suspended grains catch warm light above a colder bed. Let the
      // bright upper edge read against the slope even through a long lens.
      float crown=dawn*rim*(.55+.45*sun)*(.75+.25*vLong);
      col+=crown*vec3(.106,.052,.013);
      col=mix(col,vec3(.765,.799,.849)+.09*rim,.41*storm*vLong);
    }else{
      alpha*=1.-smoothstep(.06,.94,r);
      col=mix(col,vec3(1.)-dawn*vec3(0.,.04,.113),(.54+.46*sin(vSeed*133.+vParams.y*16.))*(.62+.38*sun));
    }
    gl_FragColor=sRGBTransferEOTF(vec4(col,clamp(alpha,0.,1.)));
    #include <colorspace_fragment>
  }`;

export function createSpray(scene,field){
  const uniforms={
    elevation:field.uniforms.elevation,drift:field.uniforms.drift,
    horizon:field.uniforms.horizon,dawn:field.uniforms.dawn,storm:field.uniforms.storm,
    riderPos:field.uniforms.riderPos,followCam:{value:0},
    clock:{value:0},powder:{value:new T.Vector3()}
  };
  function particles(capacity){
    const g=new T.InstancedBufferGeometry();
    const quad=new T.PlaneGeometry(1,1);
    g.setIndex(quad.index);g.setAttribute('position',quad.attributes.position);
    g.setAttribute('uv',quad.attributes.uv);
    function data(name){
      const buf=new T.InstancedBufferAttribute(new Float32Array(capacity*4),4);
      buf.setUsage(T.DynamicDrawUsage);g.setAttribute(name,buf);return buf;
    }
    const origin=data('origin'),motion=data('motion'),style=data('style');
    const m=new T.Mesh(g,new T.ShaderMaterial({
      uniforms,transparent:true,depthWrite:false,
      vertexShader:vertex,fragmentShader:fragment
    }));
    g.instanceCount=0;
    m.frustumCulled=false;m.renderOrder=4;scene.add(m);
    let index=0,dirty=false;
    function add(s,x,y,z,vx,vy,vz,size,life,alpha,solid){
      origin.setXYZW(index,x,y,z,s.t);
      motion.setXYZW(index,vx,vy,vz,rnd()*6.283);
      style.setXYZW(index,size,life,alpha,solid);
      index=(index+1)%capacity;
      g.instanceCount=Math.min(capacity,g.instanceCount+1);
      dirty=true;
    }
    function sync(){
      if(!dirty)return;
      origin.needsUpdate=motion.needsUpdate=style.needsUpdate=true;
      dirty=false;
    }
    function anchor(){
      const buffers=[origin,motion,style],saved=buffers.map(b=>b.array.slice());
      const cursor=index,count=g.instanceCount;
      return ()=>{
        index=cursor;g.instanceCount=count;dirty=true;
        buffers.forEach((b,i)=>b.array.set(saved[i]));
      };
    }
    return {add,sync,anchor,mesh:m,reset(){index=g.instanceCount=0;}};
  }
  const mist=particles(clouds),ice=particles(flecks),tip=particles(384);
  const current=looseSnow(scene,field,uniforms.clock);
  const shade=powderShade(scene,field);
  const fragments=slabDebris(scene);
  let rnd=stream(),dust=0,crystals=0,blast=0,lastImpact=-10,lastSlash=-10,jet=0;
  function reset(){
    rnd=stream();mist.reset();ice.reset();tip.reset();dust=crystals=blast=jet=0;
    lastImpact=lastSlash=-10;
    shade.reset();
  }
  // Replay the same particles in the same draw order, including the spray
  // already aloft and the fractional emissions due on the next tick.
  function anchor(){
    const restore=[mist,ice,tip,shade].map(p=>p.anchor()),random=rnd.copy();
    const stats=[dust,crystals,blast,lastImpact,lastSlash,jet];
    return ()=>{
      [dust,crystals,blast,lastImpact,lastSlash,jet]=stats;
      rnd=random.copy();
      for(const copy of restore)copy();
    };
  }
  function emit(s,n,solid,power,burst){
    const sn=Math.sin(s.heading),cs=Math.cos(s.heading);
    const bin=solid?ice:mist;
    const energy=Math.min(1,s.speed/16);
    for(let i=0;i<n;i++){
      const side=rnd()>.5-.41*s.edge? -1:1;
      const offset=side*(.18+.085*rnd());
      const ahead=burst?.9-rnd()*1.2:.72-rnd()*1.34;
      const cross=side*(1.4+rnd()*5.1)*(power+.22);
      const speed=(burst?.46+rnd()*.85:.14+rnd()*.68);
      const y=s.y+ahead*Math.tan(s.pitch)+offset*(s.dx*cs-s.dd*sn)+.08;
      const vy=s.vy*speed+(solid?1.36:1)*(.32+(1.72+rnd()*5.9)*power);
      const scale=(.58+rnd()*.9);
      const size=solid?(.009+rnd()**3*.036):(1.49+power*3.52)*scale;
      bin.add(s,s.x+cs*offset+sn*ahead,y,-s.d+sn*offset-cs*ahead,
        s.vx*speed+cross*cs,vy,-s.vd*speed+cross*sn,
        size,solid?.34+rnd()*.66:1.39+rnd()*2.09,
        (solid?.84:.225+.635*power)*(.58+energy*.42),solid?1:0);
    }
  }
  // The loaded outside edge lifts a short wave. The powder retains some
  // forward speed as it peels away, then the skier outruns the crystals.
  function plough(s,dt){
    const side=s.edge>0?-1:1;
    const force=clamp(s.depth*1.34)*clamp((s.speed-4)/14)*Math.abs(s.edge);
    if(force<.09)return;
    const load=force*(.83+.16*Math.sin(s.t*31)+.12*Math.sin(s.d*2.61));
    const yaw=s.heading+s.skid-.22*side*force;
    const u=Math.sin(yaw),v=Math.cos(yaw);
    jet+=dt*load*825;
    for(;jet>=1;jet--){
      const piece=rnd()<.58;
      const offset=side*((s.board?.147:.21)+.057*rnd());
      const lead=(s.board?.62:.83)-.32*rnd();
      const x=s.x+offset*v+lead*u,d=s.d-offset*u+lead*v;
      const y=height(x,d)+.071;
      const fling=side*(1.92+4.23*rnd())*load;
      const speed=.73+rnd()*.46;
      const lift=(1.76+rnd()*5.16)*(.37+.82*load)*(piece?1.37:1);
      const size=piece?.013+rnd()**3*.069:.71+1.04*rnd();
      tip.add(s,x,y,-d,s.vx*speed+v*fling,s.vy*speed+lift,
        -s.vd*speed+u*fling,size,.22+rnd()*.28,piece?.97:.49+.38*load,piece?4:3);
    }
  }
  function tick(s,dt){
    const power=clamp(s.spray);
    let powder=0;
    if(s.grounded&&s.speed>2.1) {
      dust+=(46+106*power)*dt;
      crystals+=(66+796*power)*dt;
      if(dust>=1){emit(s,Math.floor(dust),false,power,false);dust%=1;}
      if(crystals>=1){emit(s,Math.floor(crystals),true,power,false);crystals%=1;}
      plough(s,dt);
    }
    const impact=s.timeSinceLand<=dt*.6&&s.lastLanding?.airTime>.23;
    // A carve peels away to one side. At takeoff both tails kick a
    // compact fan straight out across the edge which falls into the gap.
    for(const e of s.events)if(e.type==='takeoff'&&s.speed>7){
      powder=clamp(.18+.078*e.pop+.34*s.depth+.24*power);
      const n=Math.floor(48*powder);
      for(let i=0;i<n;i++){
        const spread=(rnd()-.5)*4.2;
        const speed=.21+.56*rnd();
        const lift=1.17+rnd()*3.08;
        mist.add(s,s.x-s.vx*.041,s.y+.11,-s.d+s.vd*.041,
          s.vx*speed+spread,lift+Math.min(0,s.vy)*speed,-s.vd*speed,
          1.25+2.29*rnd(),1.39+1.58*rnd(),.63*powder,2);
      }
    }
    for(const e of s.events)if(e.type==='brush'){
      const y=height(e.treeX,e.treeD);
      for(let k=0;k<14+e.hit*52;k++){
        const solid=k%3!==0;
        (solid?ice:mist).add(s,e.treeX+rnd()*.54-.27,y+Math.min(2.25,e.h)*(.36+rnd()*.61),
          -e.treeD+rnd()*.48-.24,(rnd()-.5)*3-e.side*.67,rnd()*1.83-1.31,-s.vd*rnd()*.36,
          solid?.019+rnd()*.08:.82+rnd()*1.54,.66+rnd()*.89,.41+.42*e.hit,solid?1:0);
      }
    }
    const slash=s.brake>.67&&s.t-lastSlash>1.4&&s.speed>8;
    if((impact||slash||s.crashed&&s.crashTime<dt*.5)&&s.t-lastImpact>.12){
      const force=s.crashed?1.32:slash?.75:clamp(s.lastLanding.impact/11,.23,1);
      emit(s,Math.ceil(force*56),false,force,true);
      emit(s,Math.ceil(force*340),true,force,true);
      powder=force;
      lastImpact=s.t;blast=force;
      if(slash)lastSlash=s.t;
    }
    shade.tick(s,powder);
    for(const e of s.events)if(e.type==='sluff'&&s.t-lastImpact>.39){
      lastImpact=s.t;blast=clamp(.26+.19*e.mass,.31,.55);
    }
    // Sluff packets keep moving even when the skier stops. Bias each puff
    // downhill with a seed velocity before turbulent drag takes over.
    for(const p of s.sluff){
      if(p.age<.19||rnd()>dt*(p.slab?10:15))continue;
      const r=p.radius;
      const wake=rnd()**2*.39;
      mist.add(s,p.x+(rnd()-.5)*1.43*r-p.vx*wake,p.y+.04-p.vy*wake,
        -p.d+(rnd()-.5)*1.37*r+p.vd*wake,
        p.vx*.58,1.6+p.vy*.37,-p.vd*.62,r*(p.slab?3.43:2.66)+.68,.79+rnd()*.93,
        clamp(p.mass*(p.slab?.36:.61)),2);
      // Marble-size pellets bounce and briefly catch the light at the nose.
      if(!p.slab&&p.mass>.24){
        const x=p.x+(rnd()-.5)*1.87*r+p.vx*.067;
        const d=p.d+rnd()*.71*r+p.vd*.077;
        const y=Math.max(height(x,d),p.y+(x-p.x)*p._g.dx+(d-p.d)*p._g.dd);
        ice.add(s,x,y+.19,-d,p.vx+rnd()*2-1,p.vy+1.52+2.9*rnd(),-p.vd,
          .027+.078*rnd(),.41+rnd()*.29,clamp(p.mass+.18),4);
      }
    }
  }
  function update(s,lens,mode,weather,quality){
    uniforms.clock.value=s.t;
    uniforms.followCam.value=mode==='spill'||mode==='photo'&&s.crashed?2:+(mode==='chase'||mode==='pole'||mode==='photo');
    current(s);
    shade.draw(s,quality);
    fragments(s);
    if(weather==='dawn')uniforms.powder.value.set(.991,.857,.766);
    else uniforms.powder.value.set(.933,.961,.992);
    mist.sync();ice.sync();tip.sync();
    tip.mesh.visible=mode!=='judges'&&mode!=='map'&&mode!=='gear';
    ice.mesh.visible=quality!=='low';
    const a=Math.max(0,s.t-lastImpact);
    lens.uniforms.impact.value.set(a,mode==='helmet'?blast:0,Math.floor(lastImpact*61)%117);
    lens.uniforms.snow.value=mode==='helmet'?clamp(blast*(1-Math.exp(-a*69))*Math.exp(-a*5.2)*1.32):0;
  }
  return {tick,reset,update,anchor};
}
