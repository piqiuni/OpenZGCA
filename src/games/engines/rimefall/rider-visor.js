import * as T from 'three';
import { painted } from './alpine-kit.js';

// The mirror uses a very small, seamless panorama of the surrounding
// ridges. Its azimuth follows the reflection vector, so a photographer
// following the rider sees a different slice of the range on every turn.
const dye=n=>'#'+n.toString(16).padStart(6,'0');
export function horizon({lens}){
  const map=painted(1024,224,(ctx,w,h)=>{
    const gradient=ctx.createLinearGradient(0,0,0,h);
    for(const [v,j] of [[0,6],[.32,5],[.47,3],[.53,2],[.77,1],[1,0]])
      gradient.addColorStop(v,dye(lens[j]));
    ctx.fillStyle=gradient;
    ctx.fillRect(0,0,w,h);
    let seed=62421;
    const random=()=>(seed=seed*16807%2147483647)/2147483647;
    // Midpoint displacement gives the ridges both long spurs and teeth.
    function ridge(y,height,base,snow,shadow){
      const points=[y];
      for(let i=0;i<8;i++)points.push(y+(random()-.5)*height);
      points[8]=points[0];
      for(let scale=64;scale>=1;scale*=.5){
        for(let i=points.length-1;i>0;i--){
          points.splice(i,0,(points[i-1]+points[i])*.5+(random()-.5)*height*Math.pow(scale/70,.815));
        }
      }
      ctx.beginPath();
      ctx.moveTo(0,h);
      for(let i=0;i<=w;i++)ctx.lineTo(i,points[i]);
      ctx.lineTo(w,h);ctx.closePath();
      ctx.fillStyle=base;ctx.fill();
      // Oblique chutes on the near, shaded face.
      ctx.save();ctx.clip();
      for(let i=0;i<w;i++){
        const p=points[(w+i-7)%w]-points[(i+7)%w];
        const length=(.12+.78*random())*height;
        ctx.beginPath();ctx.moveTo(i,points[i]-1);ctx.lineTo(i+length*.57,points[i]+length);
        ctx.lineTo(i+3,points[i]);ctx.closePath();
        ctx.fillStyle=p>0?snow:shadow;ctx.fill();
      }
      ctx.restore();
    }
    ridge(94,36,dye(lens[4])+'9c',dye(lens[3])+'8a','#100d351a');
    ridge(111,48,dye(lens[1]),dye(lens[3])+'a0','#06092438');
    ridge(128,31,dye(lens[2])+'ba','#fffffa86',dye(lens[4])+'70');
    const apron=ctx.createLinearGradient(0,123,0,217);
    apron.addColorStop(0,dye(lens[2])+'00');apron.addColorStop(.29,dye(lens[2])+'e4');
    apron.addColorStop(.67,dye(lens[1]));apron.addColorStop(1,dye(lens[0]));
    ctx.fillStyle=apron;ctx.fillRect(0,123,w,101);
    for(let i=0;i<110;i++){
      ctx.fillStyle=random()>.5?'#ffffff2b':'#26163d26';
      ctx.fillRect(random()*w,136+random()*39,3+random()*18,.7);
    }
  });
  map.wrapS=T.RepeatWrapping;
  return map;
}

export function mirrorMaterial(fabric,reflection){
  const mat=fabric.clone();
  const shade=fabric.onBeforeCompile;
  mat.customProgramCacheKey=()=>'helmet-mirror';
  mat.onBeforeCompile=shader=>{
    shade.call(mat,shader);
    shader.uniforms.ranges=reflection;
    shader.fragmentShader='uniform sampler2D ranges;\n'+shader.fragmentShader
      .replace('#include <opaque_fragment>',`
        // Only the lens uses negative U. The rest of the helmet still
        // samples the same cloth and printed wrap as the jacket.
        if(vMapUv.x < 0.){
          vec3 N=normalize(normal);
          vec3 eye=normalize(vViewPosition);
          vec3 look=reflect(-eye,N);
          vec3 ray=inverseTransformDirection(look,viewMatrix);
          vec2 uv=vec2(-2.*vMapUv.x-3.,2.*vMapUv.y-1.);
          float height=.48+.34*uv.y+.26*ray.y;
          float x=atan(ray.x,-ray.z)*.159155+.5;
          vec3 tint=texture2D(ranges,vec2(x,height)).rgb;
          float bevel=smoothstep(.944,1.,max(abs(uv.x),abs(uv.y)));
          float shine=pow(1.-clamp(dot(N,eye),.0,1.),3.);
          outgoingLight=tint*(1.08-.31*dot(uv,uv)-.32*bevel)
            +vec3(.22,.35,.42)*shine+vec3(.21,.17,.13)*bevel;
          #if NUM_DIR_LIGHTS > 0
            float spec=max(dot(look,directionalLights[0].direction),.0);
            outgoingLight+=directionalLights[0].color*(.06*pow(spec,35.)+.88*pow(spec,1800.));
          #endif
        }
        #include <opaque_fragment>
      `);
  };
  return mat;
}

// Both surfaces follow the brow and pinch upwards over the bridge of
// the nose. The lower foam gasket extends behind the reflective shell.
export function visor(kit){
  const n=40;
  for(let layer=0;layer<2;layer++){
    if(layer)kit.visor={start:kit.p.length/3,uv:[]};
    const rows=layer?8:4;
    for(let r=0;r<=rows;r++)for(let j=0;j<=n;j++){
      const u=2*j/n-1,v=r/rows,theta=u*(layer?1.185:1.265);
      const corner=Math.pow(Math.abs(u),8);
      const bottom=(layer?-.057:-.063)+.028*Math.exp(-u*u*32)+.005*u*u+.01*corner;
      const top=(layer?.035:.042)-.005*corner;
      const y=bottom+(top-bottom)*v;
      const depth=.132+.007*layer-2.5*(y+.009)**2;
      const i=kit.point(.13*Math.sin(theta),y,-.043-depth*Math.cos(theta),
        layer?0xffffff:r?0x0b1421:0x253049);
      if(layer)kit.visor.uv.push(-1-j/n,v);
      if(r&&j)kit.quad(i-n-2,i-1,i,i-n-1);
    }
  }
}
