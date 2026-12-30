import * as T from 'three'
import concrete from './concrete_wall_007_diff_1k.jpg'
import relief from './concrete_wall_007_nor_gl_1k.jpg'
import finish from './concrete_wall_007_arm_1k.jpg'
export const wallMaps=[concrete,relief,finish]

const point = `varying vec3 walkWorld;
float cellHash(vec2 p) {
  vec3 h=fract(p.xyx*vec3(.1031,.1030,.0973));
  h+=dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}
`

// The campus batches stone, anodised fins, plaster and frames by vertex colour.
// Orient the grain on each face in metres, including the rotated wings.
export function cladding(texture) {
  const arm = texture(finish)
  const material = new T.MeshStandardMaterial({
    vertexColors:true,map:texture(concrete,true),normalMap:texture(relief),
    normalScale:new T.Vector2(.48,.48),roughnessMap:arm,aoMap:arm,aoMapIntensity:.55,
  })
  material.customProgramCacheKey = ()=>'walk-cladding'
  material.onBeforeCompile = s=>{
    s.vertexShader = 'varying vec3 walkWorld;\n' + s.vertexShader.replace('#include <uv_vertex>',`
      walkWorld=(modelMatrix*vec4(position,1.)).xyz;
      vec3 N=normalize(mat3(modelMatrix)*normal);
      vec2 plane=abs(N.y)>.7 ? walkWorld.xz*vec2(1.,-1.) :
        vec2(dot(walkWorld.xz,normalize(vec2(N.z,-N.x))),walkWorld.y);
      vMapUv=plane/3.75;
      vNormalMapUv=vMapUv;
      vAoMapUv=vMapUv;
      vRoughnessMapUv=vMapUv;
    `)
    s.fragmentShader = point+s.fragmentShader.replace('#include <map_fragment>',`
      float bronze=smoothstep(.09,.26,vColor.r-vColor.b);
      float frame=1.-smoothstep(.024,.14,max(max(vColor.r,vColor.g),vColor.b));
      float metal=max(bronze,frame);
      vec2 panel=vMapUv*vec2(3.,4.);
      vec2 edge=abs(fract(panel+.5)-.5);
      vec2 aa=max(fwidth(panel),vec2(.0001));
      vec2 joint=(1.-smoothstep(vec2(.001),.004+aa,edge))*min(vec2(1.),.009/aa);
      float seam=max(joint.x,joint.y)*(1.-metal);
      float grain=texture2D(map,vMapUv).g;
      float runoff=texture2D(map,vMapUv*vec2(3.4,.26)).r;
      float splash=exp(-abs(walkWorld.y)*3.5);
      float finishNoise=clamp((grain-.224)*1.8,-.37,.28);
      diffuseColor.rgb*=1.+finishNoise*(.77-.55*metal)-.38*seam;
      diffuseColor.rgb*=1.-splash*clamp(.26+1.2*(runoff-.25),.06,.49);
      diffuseColor.rgb*=1.+(.075+.07*bronze)*(cellHash(floor(panel))-.5);
      diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.84,.96,1.15),bronze);
    `).replace('#include <roughnessmap_fragment>',`
      #include <roughnessmap_fragment>
      roughnessFactor=mix(roughnessFactor,.34+.16*runoff,metal);
    `).replace('#include <metalnessmap_fragment>',`
      float metalnessFactor=.52*bronze+.28*frame;
    `).replace('#include <normal_fragment_maps>',`
      vec3 faceNormal=normal;
      #include <normal_fragment_maps>
      normal=normalize(mix(normal,faceNormal,metal*.83));
    `)
  }
  return material
}

// Ray-box intersection behind the curtain wall. Only the interior is virtual:
// reflected sky, trees, balconies and opposite facades come from the local probe.
export function windows(cube, evening, sun) {
  const mat = new T.MeshBasicMaterial()
  mat.customProgramCacheKey = ()=>'walk-interior'
  mat.onBeforeCompile = s=>{
    s.uniforms.campusCube={value:cube}
    s.uniforms.evening=evening
    s.uniforms.keyDir={value:sun}
    s.vertexShader='varying vec3 walkWorld,wallNormal;\n'+s.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      wallNormal=normalize(mat3(modelMatrix)*normal);
      walkWorld=(modelMatrix*vec4(position,1.)).xyz;
    `)
    s.fragmentShader=point+`
      uniform samplerCube campusCube;
      uniform float evening;
      uniform vec3 keyDir;
      varying vec3 wallNormal;
    `+s.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 n=normalize(wallNormal),ray=normalize(walkWorld-cameraPosition);
      vec3 tangent=abs(n.y)<.99 ? normalize(vec3(n.z,0.,-n.x)) : vec3(1.,0.,0.);
      vec3 up=cross(n,tangent);
      vec2 plane=vec2(dot(walkWorld,tangent),dot(walkWorld,up));
      vec2 grid=(plane+vec2(.62,.08))/vec2(4.6,4.38);
      vec2 roomId=floor(grid)+vec2(floor(dot(walkWorld,n)*.2),0.);
      float seed=cellHash(roomId), occupied=step(.42,seed);
      vec3 d=vec3(dot(ray,tangent),dot(ray,up),max(.001,-dot(ray,n)))/vec3(4.6,4.38,5.2);
      vec3 entry=vec3(fract(grid),0.);
      vec3 dist=(step(vec3(0.),d)-entry)/(d+vec3(1.e-7));
      vec3 hit=entry+min(min(dist.x,dist.y),dist.z)*d;
      float ceiling=step(.9999,hit.y);
      float side=1.-step(.9999,hit.z);
      float lamp=ceiling*(1.-smoothstep(.022,.045,abs(fract(hit.x*2.)-.5)))
        *smoothstep(.1,.2,hit.z)*(1.-smoothstep(.73,.8,hit.z));
      vec3 tint=mix(vec3(1.,.64,.34),vec3(.92,.97,1.),smoothstep(.65,.95,seed));
      vec3 room=vec3(.036,.047,.052)*(.4+.7*seed);
      room+=occupied*tint*(.045+.72*evening)*(.32+.68*hit.y);
      room*=.62+.38*smoothstep(0.,.12,min(hit.y,1.-hit.y));
      room*=1.-.39*side;
      room+=lamp*tint*(.7+evening*2.1)*occupied;
      float blind=step(.61,cellHash(roomId+1.7))*smoothstep(.96-seed*.51,.98-seed*.51,entry.y);
      float slats=.5+.5*cos(plane.y*87.)*(1.-smoothstep(.018,.065,fwidth(plane.y)));
      room=mix(room,vec3(.17,.18,.17)*(.64+.36*slats)+tint*evening*occupied*.21,blind*.87);
      vec2 bend=sin(plane*vec2(4.1,1.99)+.6)*.004;
      vec3 r=reflect(ray,normalize(n+bend.x*tangent+bend.y*up));
      vec3 mirror=textureCube(campusCube,r).rgb*vec3(.69,.89,1.);
      float f=pow(1.-clamp(-dot(ray,n),0.,1.),4.);
      float reflectance=.34+.11*seed+.48*f;
      outgoingLight=mix(room,mirror,reflectance);
      // Aluminium glazing beads with a recessed dark gasket. Integrate over
      // the pixel footprint so the narrow edges fade cleanly at a distance.
      vec2 pane=plane/vec2(1.15,2.19);
      vec2 footprint=max(fwidth(pane),vec2(.0001));
      vec2 border=abs(fract(pane+.5)-.5);
      vec2 seal=(1.-smoothstep(vec2(.004),.012+footprint,border))*min(vec2(1.),.018/footprint);
      float seam=max(seal.x,seal.y);
      outgoingLight=mix(outgoingLight,vec3(.021,.027,.032)+mirror*.12,seam*.86);
      outgoingLight+=vec3(2.2,1.87,1.45)*pow(max(dot(r,keyDir),0.),740.)*(1.-evening);
      #include <opaque_fragment>
    `)
  }
  return mat
}
