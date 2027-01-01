import {clamp,smooth} from './terrain.js';
import {hash} from './noise.js';

// Value noise wrapped in both directions. Wind stretches the deposited flakes
// along the ridge. Uneven accumulation leaves a steep rim and a rounded tail.
function tile(x,y,w,h){
  const i=Math.floor(x),j=Math.floor(y);
  const left=(i+w*2)%w,right=(left+1)%w,top=(j+h*2)%h,bottom=(top+1)%h;
  let u=x-i,v=y-j;
  u=u*u*(3-2*u);
  v=v*v*(3-2*v);
  return (hash(left,top)*(1-u)+hash(right,top)*u)*(1-v)+
         (hash(left,bottom)*(1-u)+hash(right,bottom)*u)*v;
}
export function driftPixels(n=512){
  const relief=new Float32Array(n*n),buf=new Uint8Array(n*n*4);
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=i+j*n, x=i/n, y=j/n;
    const a=tile(x*6,y*6,6,6),b=tile(x*14+3.8,y*14,14,14);
    const c=tile(x*37,y*37+6.2,37,37),d=tile(x*87,y*87,87,87);
    const e=tile(181*x,181*y,181,181),r=hash(i,j);
    const u=x+.025*a+.007*b+.0022*c+.0016*d+.0008*e;
    const f=tile(u*27,8*y+.23*b,27,8);
    const g=tile(u*60+.2*b,y*18+.28*a,60,18);
    const h=tile(u*119+.13*c,y*46,119,46);
    const ridge=smooth(-.41,.06,f+.15*g)*smooth(.8,-.25,f);
    const chips=smooth(-.32,.45,.8*c+.55*d+.41*e+.16*r);
    const smoothBed=.25+.95*smooth(-.4,.55,b+.13*c);
    relief[p]=.46*a+.38*b+.16*c+.07*d+.048*e+.035*r+
      (ridge*1.46+.46*g+.21*h+.19*chips)*smoothBed;
    buf[p*4+2]=clamp(.5+.31*a+.205*b+.16*c+.11*d+.083*e+.038*r)*255;
    buf[p*4+3]=(r+1)*127.5;
  }
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=i+j*n;
    const dx=relief[(i+1)%n+j*n]-relief[(i+n-1)%n+j*n];
    const dy=relief[i+((j+1)%n)*n]-relief[i+((j+n-1)%n)*n];
    buf[p*4]=clamp(.5+dx*.58)*255;
    buf[p*4+1]=clamp(.5+dy*.75)*255;
  }
  return buf;
}

// Concavity at three scales. Hemispherical skylight reaches a wind lip from
// more directions than the foot of a rock step. Store separately from sun.
export function shelterPixels({W,H,heights:h}){
  const out=new Uint8Array(W*H*4);
  const curve=(p,r)=>((h[p-r]+h[p+r]+h[p-W*r]+h[p+W*r])*.25-h[p])/r;
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const p=i+j*W;
    const edge=Math.min(i,j,W-i-1,H-j-1);
    const fine=edge>=2?curve(p,2):0;
    const medium=edge>=9?curve(p,9):0;
    const broad=edge>=32?curve(p,32):0;
    out[p*4]=255*clamp(.87-.38*fine-.34*medium-.23*broad);
    out[p*4+1]=255*clamp(.46+fine*.72+medium*1.22);
    out[p*4+2]=255*clamp(.48+broad*1.3);
    out[p*4+3]=255;
  }
  return out;
}

export const snowLight=/*glsl*/`
  // Relief at metre, hand and grain scale. Bend a continuous field in the
  // cross wind, then break up its pattern with finer fragments at an angle.
  vec2 q=p+vWorld.y*vec2(.06,-.45);
  vec3 lee=texture2D(shelter,uv).rgb;
  vec4 macro=texture2D(drift,mat2(.96,-.28,.28,.96)*p*.0093);
  vec2 bed=q+vec2(macro.b*1.7+macro.g*.4,-macro.b*.99);
  vec4 A=texture2D(drift,bed*.038);
  vec4 B=texture2D(drift,bed*.119+vec2(A.b*.033,A.r*.015));
  vec4 C=texture2D(drift,q*.400);
  vec4 D=texture2D(drift,mat2(.84,-.543,.543,.84)*q*.26);
  #ifdef SNOW_CHIPS
    vec2 windUV=vec2(p.x+macro.b*.35+A.b*.041+.021*B.b-.013*p.y,q.y);
    vec4 fluted=texture2D(rills,windUV*vec2(.128,.074));
    vec4 fine=texture2D(rills,(windUV+vec2(.116*q.y,.174*q.x))*vec2(.227,.177));
  #else
    vec4 fluted=vec4(.5,.5,.5,0.);
    vec4 fine=fluted;
  #endif
  float rake=.64*fluted.r+.36*fine.r-.5;
  float rough=A.b*.43+B.b*.33+D.b*.24;
  float wash=0.;
  #ifdef SNOW_CHIPS
    wash=passage(p+(A.bg-.5)*.83+(B.bg-.5)*.52+(C.bg-.5)*.31,d/max(1.,lensScale));
    wash*=clamp(.86+.71*(A.b-.5)+.73*(B.b-.5)+.36*(D.g-.5),.36,1.1);
  #endif
  float scourBed=smoothstep(.042,.59,wash);
  float rubble=smoothstep(.095,.42,wash)*(1.-smoothstep(.49,.98,wash));
  float tracked=smoothstep(.20,.79,cover.a+.3*(rough-.5));
  float ice=smoothstep(.19,.68,cover.b+.4*(A.b-.5))*(1.-tracked);
  float crust=smoothstep(.23,.74,cover.g+.51*(rough-.5))*(1.-tracked);
  float wind=smoothstep(.33,.68,.62*macro.b+.32*A.b+.29*(.76-lee.g));
  float amp=(.125+.34*wind+.4*crust+.48*tracked)*(1.-.87*ice);
  float tongues=smoothstep(.29,.69,.24*A.b+.56*B.b+.20*macro.b+.15*(.5-C.b));
  float flute=(.108+.46*wind+.81*crust+.21*tracked)*(.21+.95*tongues)*(1.-.88*ice);
  // Crests are swept from the side. Wind cuts across the longer grooves
  // here and leaves a band of more compact snow just above each rollover.
  float rim=(1.-smoothstep(.264,.469,lee.g+.057*(B.b-.5)))*(1.-.92*ice);
  flute+=rim*.157;
  amp+=rim*.135;
  vec2 scour=(A.rg-.5)*.69+(B.rg-.5)*.54+(C.rg-.5)*.36;
  scour+=mat2(.84,.543,-.543,.84)*(D.rg-.5)*(.16+.56*tracked);
  vec3 cut=skiMarks(p,d/max(1.,lensScale));
  vec3 offset=vec3(-scour.x,0.,scour.y)*amp+vec3(cut.x,0.,cut.y)*1.08;
  offset+=flute*vec3(-rake,0.,.56*(fluted.g-.5))*.29;
  float localShadow=0.;
  float bootpack=(1.-smoothstep(5.,13.,abs(p.y-2.)))*(1.-smoothstep(2.8,7.,abs(p.x)));
  #ifdef SNOW_CHIPS
    vec2 crossUV=mat2(.843,-.538,.538,.843)*vec2(q.x+.45*macro.b,q.y+.315*A.b-.122*B.b);
    vec4 rolls=texture2D(rills,crossUV*vec2(.085,.103));
    float breaks=rim*(.19+.57*tongues+.13*crust+.14*A.b);
    vec2 comb=mat2(.843,.538,-.538,.843)*(rolls.rg-.5)*vec2(.67,.37);
    offset+=breaks*vec3(-comb.x,0.,comb.y);
    localShadow+=max(0.,.25-rolls.r)*breaks*.28;
    vec4 crumbs=texture2D(chips,p*.098);
    float bank=smoothstep(.041,.16,cut.z+.32*length(cut.xy));
    float bump=clamp(.67*tracked+.82*bank+.31*crust+.17*wind,0.,1.)*
      (1.-ice)*smoothstep(.12,.54,.67*A.b+.33*B.b);
    bump=max(bump,rubble*(.24+.87*B.b)+scourBed*.26);
    offset+=vec3(.5-crumbs.r,0.,crumbs.g-.5)*1.52*bump;
    localShadow=max(localShadow,bump*crumbs.a);
    vec4 fragments=texture2D(chips,p*.208);
    offset+=vec3(.5-fragments.r,0.,fragments.g-.5)*1.47*bank;
    localShadow=max(localShadow,fragments.a*bank);
    // Skis, boots and pole baskets churn the snow on the start shelf.
    if(bootpack>0.){
      vec4 chunks=texture2D(chips,p*.063+vec2(.36,.11));
      vec2 clods=(chunks.rg-.5)*1.53+(fragments.rg-.5)*1.6+(crumbs.rg-.5)*1.13;
      offset+=bootpack*(vec3(-clods.x,0.,clods.y)*.78+vec3(cut.x,0.,cut.y)*.12+
        vec3(-D.r,0.,D.g)*.39+vec3(.195,0.,-.195));
      localShadow=max(localShadow,bootpack*max(chunks.a,max(crumbs.a,.72*fragments.a)));
    }
  #endif
  vec3 normal=normalize(N+offset);
  float dayShadow=mix(light.b,light.a,dawn);
  float sun=max(dot(normal,sunDir),0.);
  float directShade=getShadowMask();
  #ifdef SNOW_CHIPS
    if(abs(p.y-1106.)<51.&&abs(p.x)<52.&&storm<.5){
      vec2 uvSite=(corralView*vec4(vWorld,1.)).xy;
      vec2 nearBox=abs((corralView*vec4(vWorld-riderPos,0.)).xy)*vec2(60.,36.);
      float fade=smoothstep(11.5,13.96,max(nearBox.x,nearBox.y));
      float baked=texture2D(corral,.5+.5*uvSite).r;
      directShade=mix(directShade,1.-.963*baked,fade);
    }
  #endif
  float shade=dayShadow*directShade*(1.-.92*localShadow);
  float direct=smoothstep(-.025,.18,sun)*pow(sun,.44)*shade;
  vec3 lit=mix(vec3(1.,.991,.967),vec3(1.,.815,.635),dawn);
  vec3 blue=mix(vec3(.417,.524,.663),vec3(.443,.434,.568),dawn);
  float bounce=.84+.25*N.y+.055*normal.z+.11*(A.b-.5)+.066*(B.b-.5);
  blue*=bounce*(.53+.54*lee.r)+.25*(dot(normal-N,sunDir));
  // Soft diffuse roll-off on slopes facing the light leaves room for ice
  // reflection and individual flakes at the brightest end of the curve.
  vec3 snow=mix(blue,lit,clamp(direct*1.31,0.,.88));
  snow+=.047*(direct-.78)*shade;
  snow+=.114*shade*clamp(dot(normal-N,sunDir),-.42,.24);
  snow+=vec3((B.b-.5)*.033+(C.b-.5)*.025+(macro.b-.5)*.051);
  snow+=vec3(.05,.044,.026)*(lee.r-.87);
  snow+=vec3(.063,.063,.057)*rubble-scourBed*vec3(.085,.077,.058)*(.55+.53*shade);
  snow+=scourBed*(.12*(B.b-.5)+.087*(C.b-.5)+.17*rake);
  snow-=rim*vec3(.079,.064,.051)*(.72+.49*shade);
  #ifdef SNOW_CHIPS
    snow+=breaks*(.106*(rolls.r-.5)+.053*(rolls.b-.5));
  #endif
  snow+=vec3(-.049,-.051,-.052)*crust;
  snow+=flute*(rake*.084+(fine.b-.5)*.022);
  snow+=cut.z*(.27+.092*D.a)-localShadow*.12;
  snow+=bootpack*(.045*cut.z+.09*(D.b-.5)-.016*localShadow);
  snow-=min(.113,.47*max(0.,-cut.z))*vec3(.81,.65,.49)*(.65+.5*shade);
  snow-=smoothstep(.04,.37,length(cut.xy))*.092*(.48+.6*B.a)*shade;
  snow=max(snow,(vec3(.241,.342,.47)+vec3(.134,.126,.109)*(B.b-.34))*bootpack);
  float sheen=max(dot(normal,normalize(sunDir+view)),0.);
  float grazing=pow(1.-max(dot(view,normal),0.),3.);
  vec3 reflection=mix(vec3(.44,.63,.81),vec3(.89,.957,1.),grazing);
  float opaque=clamp(.54*A.b+.23*fluted.b+.23*rough,0.,1.);
  vec3 deep=(snow*vec3(.671,.817,.89)+reflection*.466)*.71;
  vec3 frost=mix(deep,snow*.97,smoothstep(.18,.85,opaque)*.69);
  snow=mix(snow,frost,ice);
  snow+=shade*(.049+.11*crust+.69*ice)*pow(sheen,22.+ice*38.);
  snow+=vec3(.54,.69,.88)*ice*(.015+grazing*.042+D.b*.048+
    fluted.a*.225+fine.a*.082+(D.g-.5)*.065+rake*.074);
  float spark=smoothstep(.85,.98,C.a)*smoothstep(.47,.77,B.a);
  spark*=smoothstep(.24,.76,fract(C.b*3.42+dot(view,vec3(4.,1.,2.))));
  snow+=spark*shade*(1.+crust)*.54;
`;
