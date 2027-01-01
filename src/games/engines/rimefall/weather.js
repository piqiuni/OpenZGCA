import * as T from 'three';
import {stream} from './noise.js';

const flakes = 18240, surfaceGrains = 714, windSheets = 242;

// Wind in world space. The integral drives displacement, while its derivative
// gives the instantaneous speed through the camera shutter.
function gust(t, distance, speed) {
  distance.set(
    5.1*t + 3.2*Math.sin(.72*t) + .65*Math.sin(1.76*t-1.3),
    .52*Math.sin(1.1*t-.8) + .14*Math.sin(2.53*t+1),
    -1.38*t + 2.14*Math.sin(.5*t+1.91) + .42*Math.sin(1.88*t)
  );
  speed.set(
    5.1 + 2.304*Math.cos(.72*t) + 1.144*Math.cos(1.76*t-1.3),
    .572*Math.cos(1.1*t-.8) + .3542*Math.cos(2.53*t+1),
    -1.38 + 1.07*Math.cos(.5*t+1.91) + .7896*Math.cos(1.88*t)
  );
}

const flow = /*glsl*/ `
  uniform vec3 wind, displacement;
  uniform float seconds, storm, dawn;
  uniform sampler2D elevation,horizon,shelter,mantle;
  attribute vec4 seed;
  attribute vec4 flake;

  float heightAt(vec2 xz) {
    vec2 g = clamp(xz,vec2(0.),vec2(1151.999,1631.999));
    vec2 f = fract(g);
    ivec2 i = ivec2(g);
    float a = mix(texelFetch(elevation,i,0).r,texelFetch(elevation,i+ivec2(1,0),0).r,f.x);
    float b = mix(texelFetch(elevation,i+ivec2(0,1),0).r,texelFetch(elevation,i+ivec2(1,1),0).r,f.x);
    return mix(a,b,f.y);
  }
`;

// Three repeating volumes with overlapping depth ranges. The flake positions
// wrap at the invisible edge of each volume, independent of camera rotation.
const flakeVertex = flow + /*glsl*/ `
  uniform vec3 eyeSpeed, eyeSpin;
  uniform float screenHeight, longLens;
  varying vec4 vLight;
  varying vec3 vShape;
  void main() {
    bool saltation = seed.w >= 1. && longLens < .5;
    float radius = saltation ? 8.7 : seed.w < .42 ? 3.75 : seed.w < .73 ? 11.5 : 35.;
    vec3 speed = vec3(.29*(flake.z-.5), -.71-1.21*flake.x, .53*(flake.y-.5));
    vec3 advected = displacement + speed*seconds;
    vec3 rel = (fract(seed.xyz + (advected-cameraPosition)/(radius*2.)+.5)-.5)*radius*2.;
    if (saltation) rel.y=0.;
    float range = length(rel);
    float alpha = smoothstep(.091*radius,.223*radius,range) *
                  (1.-smoothstep(.729*radius,.986*radius,range));
    if (longLens>.5) {
      // The judges pan across a much narrower cone. Populate slices of air
      // between them and the slope, anchored to the world as the view pans.
      float distanceOut = 38.+241.*seed.z*seed.z;
      vec3 aim = vec3(viewMatrix[0][2],viewMatrix[1][2],viewMatrix[2][2]);
      vec2 center = aim.xy*distanceOut/aim.z;
      vec2 extent = distanceOut*vec2(1.52/projectionMatrix[0][0],1.86/projectionMatrix[1][1]) + 1.7;
      vec2 q = fract(seed.xy+(advected.xy-cameraPosition.xy-center)/(2.*extent)+.5)-.5;
      rel = vec3(center+2.*q*extent,distanceOut);
      range = length(rel);
      alpha = (1.-smoothstep(.39,.5,max(abs(q.x),abs(q.y))))*.48;
    }
    if (alpha <= 0.) { gl_Position=vec4(2.,2.,2.,1.); return; }
    vec3 p = rel + cameraPosition - displacement*.66;
    if (saltation) p.y=seed.y*13.;
    vec3 phase = vec3(.87*p.y+.59*p.z, .944*p.x-.54*p.z, .77*p.y-.62*p.x)
      + vec3(.86,-1.36,1.16)*seconds + seed.w;
    vec3 shear = .34*wind + speed;
    if (saltation) shear.y=0.;
    vec3 rate = vec3(.87*shear.y+.59*shear.z, .944*shear.x-.54*shear.z,
                     .77*shear.y-.62*shear.x) + vec3(.86,-1.36,1.16);
    vec3 eddy = vec3(.44,.37,.41);
    rel += eddy*sin(phase);
    speed += wind + eddy*cos(phase)*rate;
    float sunlight = .5;
    if (saltation) {
      // Wind skips loose ice grains across the snow in short arcs. Their
      // vertical speed follows the grade plus the motion of each hop.
      vec2 xz = rel.xz+cameraPosition.xz;
      vec2 texel = vec2(xz.x+576.,192.-xz.y);
      vec2 uv = (texel+.5)/vec2(1153.,1633.);
      vec4 light = textureLod(horizon,uv,0.);
      vec2 normalXZ = light.rg*2.-1.;
      float normalY = sqrt(max(.075,1.-dot(normalXZ,normalXZ)));
      sunlight = mix(light.b,light.a,dawn);
      float lee = textureLod(shelter,uv,0.).r;
      vec3 cover = textureLod(mantle,uv,0.).rgb;
      float pulse = smoothstep(1.72,7.4,wind.x);
      float hop = .091+.76*seed.y*seed.y;
      float hopRate = 2.3+2.42*flake.y;
      float angle = hopRate*seconds + 19.*seed.x;
      rel.y = heightAt(texel)-cameraPosition.y+.053+hop*abs(sin(angle));
      speed.y = -dot(normalXZ,speed.xz)/normalY + hopRate*hop*cos(angle)*sign(sin(angle));
      range = length(rel);
      float bare = smoothstep(.22,.84,max(cover.r,cover.b));
      alpha *= (1.-bare)*smoothstep(.28,.86,lee) * (.29+.71*pulse);
      alpha *= (1.-smoothstep(10.,19.,range)) * mix(.49,.72,storm);
    }
    vec3 eye = mat3(viewMatrix)*rel;
    if (eye.z > -.14) { gl_Position=vec4(2.,2.,2.,1.); return; }

    // Project the full relative velocity, including the angular velocity
    // of the camera. A falling flake can streak upwards during a steep dive.
    vec3 velocity = mat3(viewMatrix)*(speed-eyeSpeed) - cross(eyeSpin,eye);
    vec2 drift = velocity.xy - velocity.z*eye.xy/eye.z;
    float pixel = -2.*eye.z/(projectionMatrix[1][1]*screenHeight);
    float scale = clamp(screenHeight/1080.,.57,1.6);
    float speedPx = length(drift)/pixel;
    float reach = min((2.11+3.82*flake.z)*scale,speedPx*(.00057+.00118*flake.z));
    float diameter = .0015+.0083*flake.x*flake.x;
    float width = clamp(diameter*.51/pixel,(.78+.53*flake.x)*max(.91,scale),2.76*scale);
    if (saltation) width*=.82;
    float blur = 1.-smoothstep(.28,1.12,range);
    if (longLens>.5) {
      blur=.91*(1.-smoothstep(26.,166.,range));
      reach*=.79;
      width*=.9;
    }
    width += 1.86*blur*scale;
    vec2 dir = (drift + vec2(.00001,0.))/max(.00001,length(drift));
    vec2 q = position.xy*2.;
    eye.xy += pixel * (q.x*dir*(width+reach) + q.y*vec2(-dir.y,dir.x)*width);
    gl_Position = projectionMatrix*vec4(eye,1.);

    float shimmer = .5+.5*sin(7.2*seconds+49.*flake.z);
    float curtain = sin(dot(p,vec3(.424,.16,.183))-seconds*.65)
                  + sin(dot(p,vec3(-.65,.44,.51))+seconds*.6);
    float lit = smoothstep(.192,.432,flake.y+.12*(shimmer-.5));
    vec3 color = mix(vec3(.419,.526,.639),vec3(1.),lit);
    if (saltation) {
      color=mix(vec3(.688,.772,.868),vec3(1.),clamp(sunlight+storm+.38*shimmer,0.,1.));
      lit=1.;
    }
    alpha *= (.61+.36*flake.w) * (.86+.14*shimmer);
    float strength = smoothstep(1.42,7.53,wind.x);
    alpha *= .32+.71*smoothstep(-1.4,.38,curtain+.44*(strength-.5));
    alpha *= .72+.43*strength;
    alpha *= (1.-.83*blur)*smoothstep(.2,.56,range);
    alpha *= mix(.61,1.,lit);
    vLight=vec4(color,min(1.,alpha));
    vShape=vec3(q,reach/width);
  }`;

const flakeFragment = /*glsl*/ `
  varying vec4 vLight;
  varying vec3 vShape;
  void main() {
    float end = max(0.,abs(vShape.x)*(1.+vShape.z)-vShape.z);
    float r = vShape.y*vShape.y + end*end;
    float coverage = (1.-smoothstep(.04,.91,r))*(1.-.51*vShape.x*vShape.x);
    gl_FragColor=sRGBTransferEOTF(vec4(vLight.rgb,vLight.a*coverage));
    #include <colorspace_fragment>
  }`;

// Thin sheets of windblown powder. Each strip follows the actual ground and
// rolls upwards over its downwind edge. High ridges catch more than gullies.
const driftVertex = flow + /*glsl*/ `
  varying vec4 vShade;
  varying vec4 vFlow;

  void main() {
    float airborne = smoothstep(.78,.95,seed.z);
    float radius = seed.z<.54 ? 18. : 51.+63.*airborne;
    float pace = .53+.37*seed.w;
    vec2 relative = (fract(seed.xy + (displacement.xz*pace-cameraPosition.xz)/(2.*radius)+.5)-.5)*2.*radius;
    float distanceOut = length(relative)/radius;
    float gust = smoothstep(1.9,7.8,wind.x);
    float power = smoothstep(.072,.26,distanceOut)*(1.-smoothstep(.74,1.,distanceOut));
    float roll = .89*seconds+43.*flake.w;
    power *= smoothstep(.08,.68,.5+.5*sin(roll));
    if (power < .001) { gl_Position=vec4(2.,2.,2.,1.); return; }

    float breadth = radius*(.197+.254*flake.x);
    float depth = breadth*(.105+.177*flake.y+.093*airborne);
    vec2 heading = normalize(vec2(1.,-.18+.146*sin(roll*.63)));
    vec2 crosswind = vec2(-heading.y,heading.x);
    vec2 xz = cameraPosition.xz+relative+position.x*heading*breadth;
    xz += crosswind*depth*(-position.y+.09*cos(7.*position.x-roll));
    vec2 texel = vec2(xz.x+576.,192.-xz.y);
    power *= 1.-smoothstep(552.,576.,abs(xz.x));
    vec2 uv = (texel+.5)/vec2(1153.,1633.);
    vec4 light = textureLod(horizon,uv,0.);
    vec3 lee = textureLod(shelter,uv,0.).rgb;
    vec3 ground = textureLod(mantle,uv,0.).rgb;
    float crest = smoothstep(.52,1.,lee.r+.26*(.5-lee.g));
    float snow = 1.-smoothstep(.31,.83,max(ground.r,ground.b));
    // Carry the upwind surface height over the crest for a short distance.
    // This lets a gust lift off a lip instead of draping over its cliff.
    float altitude = heightAt(texel);
    float fetchLength = breadth*(.18+.21*flake.w);
    float upwind = heightAt(texel-vec2(heading.x,-heading.y)*fetchLength);
    float carry = clamp(upwind-altitude-.13*fetchLength,0.,fetchLength*1.08);
    float lift = .76+.31*position.x+.18*sin(6.*position.x-roll);
    float up = (.58+position.y+.21*airborne)*depth*lift*(.27+.79*flake.z);
    up += carry*(.32+.49*gust);
    vec3 p = vec3(xz.x,altitude+.045+up,xz.y);
    vec4 eye = viewMatrix*vec4(p,1.);
    gl_Position=projectionMatrix*eye;

    power *= (.42+.58*gust) * (.62+.38*flake.w);
    power *= (.37+.63*crest) * (.21+.79*snow) * smoothstep(.10*radius,.24*radius,-eye.z);
    power *= mix(.21,.59,storm) * (1.+.51*airborne);
    float sun = mix(light.b,light.a,dawn);
    vec3 ambient = mix(vec3(.634,.704,.812), vec3(.731,.671,.75),dawn);
    vec3 bright = mix(vec3(1.,.994,.977), vec3(1.,.887,.784),dawn);
    vec3 col = mix(ambient,bright,sun);
    vShade = vec4(mix(col,vec3(.912,.951,.988),storm),power);
    vFlow = vec4(2.*position.xy,flake.w,seed.w);
  }`;

const driftFragment = /*glsl*/ `
  uniform sampler2D drift;
  uniform float seconds;
  varying vec4 vShade;
  varying vec4 vFlow;
  void main() {
    vec2 q = vFlow.xy;
    vec2 wind = vec2(-seconds*.093, seconds*.012);
    vec2 uv = q*vec2(.25,.139) + vFlow.zw*13.1 + wind;
    float cloud = texture2D(drift,uv).b-.5;
    float eddy = texture2D(drift,uv*2.3+cloud*.158+wind*.61).b-.5;
    float dust = texture2D(drift,uv*6.8+eddy*.087+wind*.81).b-.5;
    float lumps = cloud+.64*eddy+.51*dust;
    vec2 warp = q+vec2(.34*eddy,.41*cloud);
    float shape = (1.-smoothstep(.16,.944,dot(warp,warp)))*(1.-smoothstep(.57,1.,dot(q,q)));
    float alpha = shape*smoothstep(-.13,.52,lumps+.11*(1.-q.y))*vShade.a;
    vec3 color = vShade.rgb+.25*lumps+.126*q.y-.095*dust;
    gl_FragColor = sRGBTransferEOTF(vec4(color,alpha));
    #include <colorspace_fragment>
  }`;

function particles(scene, uniforms, capacity, vertexShader, fragmentShader, sheet=false) {
  const quad = sheet ? new T.PlaneGeometry(1,1,6,2) : new T.PlaneGeometry(1,1);
  const geometry = new T.InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute('position',quad.attributes.position);
  const random = stream(55141 + capacity);
  for (const name of ['seed','flake']) {
    const data = new Float32Array(capacity*4);
    for (let i=0;i<data.length;i++) data[i]=random();
    // Grains first, so clear days can draw just the spindrift.
    if (name==='seed' && !sheet) for(let i=0;i<surfaceGrains;++i) data[4*i+3]+=1;
    geometry.setAttribute(name,new T.InstancedBufferAttribute(data,4));
  }
  geometry.instanceCount=capacity;
  const material = new T.ShaderMaterial({
    vertexShader,fragmentShader,uniforms,depthWrite:false,transparent:true,
    side:sheet?T.DoubleSide:T.FrontSide,forceSinglePass:true
  });
  const mesh = new T.Mesh(geometry,material);
  mesh.frustumCulled=false;
  mesh.renderOrder=sheet?2:6;
  scene.add(mesh);
  return mesh;
}

export function createWeather(scene, uniforms) {
  const u = {
    seconds:{value:0},storm:uniforms.storm,dawn:uniforms.dawn,
    elevation:uniforms.elevation,drift:uniforms.drift,horizon:uniforms.horizon,
    mantle:uniforms.mantle,shelter:uniforms.shelter,
    wind:{value:new T.Vector3()},displacement:{value:new T.Vector3()},
    eyeSpeed:{value:new T.Vector3()},eyeSpin:{value:new T.Vector3()},
    screenHeight:{value:1080},longLens:{value:0}
  };
  const snow = particles(scene,u,flakes,flakeVertex,flakeFragment);
  const drift = particles(scene,u,windSheets,driftVertex,driftFragment,true);
  const buffer = new T.Vector2();
  snow.onBeforeRender = renderer => {
    u.screenHeight.value = renderer.getRenderTarget()?.height || renderer.getDrawingBufferSize(buffer).y;
  };

  const previous = new T.Vector3(), attitude = new T.Quaternion(), rotation = new T.Quaternion();
  let last = -1, lens = '';
  function update(camera,s,opts,mode) {
    const t=opts.clock, dt=t-last;
    const judges = mode==='judges'||mode==='photo'&&opts.photo.index===4;
    const near = mode!=='map' && !judges, low=opts.quality==='low';
    const squall = opts.weather==='storm';
    u.longLens.value = Number(judges);
    snow.visible = near || (squall && judges);
    snow.geometry.instanceCount = squall ? (low?9200:flakes) : (low?220:462);
    if (judges) snow.geometry.instanceCount = low?620:1320;
    drift.visible = near;
    drift.geometry.instanceCount = squall ? (low?123:windSheets) : (low?38:86);
    u.seconds.value=t;
    gust(t,u.displacement.value,u.wind.value);
    const velocity=u.eyeSpeed.value, spin=u.eyeSpin.value;
    // A still photo has no preceding exposure. Its flakes must look the
    // same whether this frame was reached by nudging forward or backward.
    if (mode==='photo' || mode!==lens || dt<0 || dt>.13) {
      velocity.set(s.vx,s.vy,-s.vd);
      if (judges) velocity.set(0,0,0);
      spin.set(0,0,0);
    } else if (dt>.0001) {
      velocity.subVectors(camera.position,previous).multiplyScalar(1/dt).clampLength(0,43);
      rotation.copy(attitude).invert().multiply(camera.quaternion);
      spin.set(rotation.x,rotation.y,rotation.z).multiplyScalar((rotation.w<0?-2:2)/dt).clampLength(0,6);
    }
    previous.copy(camera.position);
    attitude.copy(camera.quaternion);
    last=t;
    lens=mode;
  }
  return {update};
}
