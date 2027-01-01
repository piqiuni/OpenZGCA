import { painted } from './alpine-kit.js';

// Each pair is printed at full ski length. y=0 is the nose, y=1154
// is the boot centre. The first 650 rows do most of the work in POV.
const {sin,cos,PI}=Math;
const cream='#fff3d7', charcoal='#101821';
export function printTools(ctx){
  function block(colour,x,y,w,h){
    ctx.fillStyle=colour;ctx.fillRect(x,y,w,h);
  }
  function type(text,size,x,y,colour){
    ctx.fillStyle=colour;ctx.font='900 '+size+'px sans-serif';ctx.fillText(text,x,y);
  }
  function polygon(colour,...vertices){
    ctx.fillStyle=colour;ctx.beginPath();
    ctx.moveTo(vertices[0],vertices[1]);
    for(let i=2;i<vertices.length;i+=2)ctx.lineTo(vertices[i],vertices[i+1]);
    ctx.closePath();ctx.fill();
  }
  function line(colour,width,...vertices){
    ctx.strokeStyle=colour;ctx.lineWidth=width;ctx.beginPath();
    ctx.moveTo(vertices[0],vertices[1]);
    for(let i=2;i<vertices.length;i+=2)ctx.lineTo(vertices[i],vertices[i+1]);
    ctx.stroke();
  }
  function disc(colour,x,y,r){
    ctx.fillStyle=colour;ctx.beginPath();ctx.arc(x,y,r,0,2*PI);ctx.fill();
  }
  function gradient(x0,y0,x1,y1,...stops){
    const g=ctx.createLinearGradient(x0,y0,x1,y1);
    for(let j=0;j<stops.length;j+=2)g.addColorStop(stops[j],stops[j+1]);
    return g;
  }
  function mark(text,size,y,colour){
    ctx.save();ctx.translate(96,y);ctx.rotate(-PI*.5);ctx.textAlign='center';
    type(text,size,0,.36*size,colour);ctx.restore();
  }
  return {ctx,block,type,polygon,line,disc,gradient,mark};
}

function signal({ctx,block,type,gradient},side,w,h,bib){
  const ramp=gradient(0,0,0,1500,0,'#d8ff22',.33,'#4ceab7',.6,'#12348b',1,'#18223a');
  block(ramp,0,0,w,h);
  ctx.save();
  ctx.transform(1,-.54*side,0,1,0,55*side);
  block('#0f2133',-20,289,230,17);
  block('#0f2133',-20,314,230,7);
  block('#0f2133',-20,342,230,5);
  block('#ff532c',-20,606,230,95);
  block('#0d1728',-20,706,230,530);
  block('#d4fe42',-20,1711,230,337);
  ctx.restore();
  type(bib,83,37,138,'#0c192d');
  type('V E Y R A',27,30,176,'#0c192d');
  type('26 • 116',22,38,217,'#0c192d');
  type(bib,98,41,1908,'#152149');
  ctx.save();
  ctx.translate(96,490);
  ctx.rotate(-Math.PI*.5);
  ctx.scale(.95,1.3);
  ctx.textAlign='center';
  type('RIMEFALL',48,0,14,'#112034');
  ctx.restore();
  block('#fdfaf5',23,680,70,6);
  block('#fdfaf5',23,691,36,6);
}

function sounding({ctx,block,type,polygon,line,disc,mark},side,w,h,bib){
  const deep='#082e36',coral='#ff593e';
  block(deep,0,0,w,h);
  // Follow a fictional basin across both skis. Each contour is nested
  // inside the next, with the broader bands marking elevation changes.
  const bands=[deep,'#005c60','#00877e','#00bfa5','#8ae2bb',cream];
  const x0=side<0?137:-61;
  for(const y0 of [535,1685]){
    for(let i=20;i>=0;i--){
      ctx.beginPath();
      for(let j=0;j<=80;j++){
        const a=2*PI*j/80;
        const r=(19+i*14)*(1+.17*sin(3*a+1)+.064*sin(5*a+.13*i)+.05*cos(8*a-1));
        const x=x0+r*cos(a)+.46*r*sin(a),y=y0+1.76*r*sin(a);
        if(j)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      }
      ctx.closePath();ctx.fillStyle=bands[5-Math.floor(i/4)];ctx.fill();
      ctx.strokeStyle=i%4?'#caffea87':deep;ctx.lineWidth=i%4?2:6;ctx.stroke();
    }
  }
  ctx.save();
  if(side>0){ctx.translate(w,0);ctx.scale(-1,1);}
  polygon(cream,0,0,w,0,w,258,0,387);
  polygon(deep,0,0,w,0,w,234,0,363);
  polygon(coral,0,0,w,0,w,208,0,337);
  line(cream,5,0,288,w,159);
  polygon(deep,0,1421,w,1540,w,1940,0,1940);
  polygon(cream,0,1660,w,1780,w,h,0,h);
  polygon(coral,0,1717,w,1837,w,h,0,h);
  ctx.restore();
  ctx.textAlign='center';
  type(bib,114,94,155,deep);
  type('V E Y R A',23,96,190,deep);
  if(side<0){
    disc(coral,137,535,44);disc(cream,137,535,24);disc(deep,137,535,12);
  }else{
    line(cream,7,20,384,163,510,50,689,115,770);
    for(const [x,y] of [[163,510],[50,689]]){
      disc(deep,x,y,25);disc(cream,x,y,19);disc(coral,x,y,11);
    }
  }
  block(deep,66,757,60,315);
  mark(side<0?'SOUNDING':'RIMEFALL',41,907,cream);
  mark('VEYRA',40,1580,cream);
  type(bib,105,96,1953,deep);
}

function afterglow({ctx,block,type,polygon,line,disc,gradient,mark},side,w,h,bib){
  const plum='#261451',night='#130f34',ice='#82fff7',pink='#ff318a';
  block(gradient(0,0,0,963,0,ice,.21,'#23d9f6',.34,'#4741d7',.49,'#db27c1',
    .63,pink,.71,'#ff9874',1,plum),0,0,w,h);
  const glow=gradient(0,212,0,680,0,'#91ffff00',.4,'#63ffffbf',.74,'#ffcbffa1',1,'#ff44c500');
  // Vertical strands drift along two offset waves in the night sky.
  for(let j=-28;j<72;j++){
    const u=4*j+(side===1?w:0);
    const y=366+88*sin(u*.017+.18)+37*sin(u*.039)+9*sin(u*.73);
    const x=j*4;
    line(glow,4.2,x-36*side,y-181,x,y,x+75*side,y+121);
  }
  for(let j=0;j<33;j++){
    const x=(37*j+49*side+96)%w,y=252+(j*j*13+77*j)%345;
    disc('#fdfeff',x,y,j%3+1);
  }
  const x=96+side*25,y=363+side*39;
  polygon(cream,x,y-38,x+7,y-5,x+24,y,x+7,y+6,x,y+37,x-6,y+6,x-24,y,x-6,y-5);
  ctx.save();
  if(side===1){ctx.translate(w,0);ctx.scale(-1,1);}
  polygon(ice,0,609,58,559,89,590,131,496,w,543,w,810,0,810);
  polygon(plum,0,637,45,592,93,621,131,496,153,543,143,589,w,557,w,824,0,824);
  polygon(night,0,634,47,677,101,649,148,696,w,621,w,998,0,998);
  polygon(pink,0,758,68,733,w,792,w,836,63,753,0,776);
  ctx.restore();
  block(night,0,950,w,h);
  block(gradient(0,1590,0,1996,0,night,.42,'#713ad5',.76,pink,1,'#ff7c75'),0,1460,w,h-1460);
  ctx.textAlign='center';
  type(bib,116,94,153,night);
  type('V E Y R A',24,96,192,night);
  mark(side<0?'AFTERGLOW':'RIMEFALL',38,916,ice);
  mark('VEYRA',52,1551,ice);
  type(bib,111,96,1954,night);
}

function zenith({ctx,block,type,polygon,line,disc,gradient,mark},side,w,h,bib){
  const ink='#141a24',bright='#ffe686',gold='#ffb500';
  const foil=gradient(16,0,w,0,0,'#ed870c',.31,'#ffe48d',.48,'#fff4c2',.71,gold,1,'#ff9623');
  block(ink,0,0,w,h);
  block(foil,0,0,w,51);
  block(gold,0,61,w,5);
  for(let i=0;i<48;i++){
    const a=i*PI/24,b=i%3?100:150;
    line(i%3?gold:bright,i%3?2:5,96+72*cos(a),383+72*sin(a),
      96+b*cos(a),383+b*sin(a));
  }
  disc(foil,96,383,68);
  ctx.save();
  if(side>0){ctx.translate(w,0);ctx.scale(-1,1);}
  polygon(cream,0,518,58,443,91,462,133,366,w,448,w,893,0,893);
  polygon(foil,0,528,52,463,90,490,133,366,w,448,w,915,0,915);
  polygon(ink,0,569,38,534,48,567,91,517,109,505,133,366,
    154,455,141,444,164,555,w,503,w,975,0,975);
  polygon(cream,0,801,32,643,124,495,53,650);
  polygon(foil,0,922,111,615,55,862,0,1033);
  polygon(gold,0,1620,71,1500,w,1344,w,1467,86,1588,0,1766);
  polygon(cream,0,1802,43,1732,63,1748,120,1606,w,1554,w,1573,129,1636,69,1783,46,1756,0,1826);
  ctx.restore();
  ctx.textAlign='center';
  type(bib,117,94,183,foil);
  type('V E Y R A',22,96,215,cream);
  mark(side<0?'ZENITH':'RIMEFALL',47,889,bright);
  block(foil,0,1801,w,h-1801);
  type(bib,107,95,1942,charcoal);
}

const designs=[signal,sounding,afterglow,zenith];
export function topSheet(side,index,bib=17){
  return painted(192,2048,(ctx,w,h)=>{
    ctx.save();
    designs[index](printTools(ctx),side,w,h,String(bib));
    ctx.restore();
    const {block}=printTools(ctx);
    block('#111927',0,0,5,h);
    block('#111927',w-5,0,5,h);
    weatherPrint(ctx,w,h,48+side);
  });
}

export function weatherPrint(ctx,w,h,seed){
  const {block}=printTools(ctx);
  function rnd() {
    seed=seed*16807%2147483647;
    return seed/2147483647;
  }
  // Topsheet abrasions and patches of snow on the edges.
  for(let j=0;j<490;j++) {
    const v=rnd()*h;
    const u=rnd()*w;
    ctx.strokeStyle=rnd()<.6 ? '#ffffff32' : '#141d2a33';
    ctx.beginPath(); ctx.moveTo(u,v);
    ctx.lineTo(u+rnd()*17-8,v+16+rnd()*145); ctx.stroke();
  }
  for(let j=0;j<245;j++) {
    const x=rnd()**3*.43*w;
    const u=rnd()<.5?x:w-x, v=rnd()*h;
    for(let k=0;k<18;k++) {
      const s=1+4*rnd();
      block(rnd()<.5?'#f1f8ffb9':'#d4ebff82',u+rnd()*17-10,v+33*rnd(),s,s);
    }
  }
}
