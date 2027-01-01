import {hash,stream} from './noise.js';
import {clamp,smooth} from './terrain.js';

// One tile of raked snow. A broad wind tongue has a sharp lip on one side
// and a long tail that rides over older grooves. Use the same channels at
// two scales, so a few centimetres of fluting still reads at speed.
export function flutes(n=512) {
  const random=stream(668412);
  const pixels=new Uint8Array(4*n*n),bed=new Float32Array(n*n);
  const mask=n-1;
  const at=(x,y)=>(x&mask)+n*(y&mask);
  function pass(x,y,r,len,drift,h){
    const wave=(random()-.5)*r,phase=random()*6.28;
    const bank=random()*1.95;
    for(let j=0;j<len;j++){
      const f=j/len;
      const cx=x+(f-.5)*drift+wave*Math.sin(phase+4*f);
      const contour=Math.sin(Math.PI*f);
      const radius=r*(.4+.6*contour);
      const force=h*contour*(.8+.2*Math.sin(13*f+phase));
      for(let i=Math.floor(cx-radius*1.3);i<cx+radius*1.2;i++){
        const dx=(i-cx)/radius;
        const shape=smooth(-1.2,.47,dx)*smooth(1.06,.51,dx)-
                    bank*.35*smooth(.52,1.2,dx);
        bed[at(i,y+j)]+=force*shape;
      }
    }
  }
  for(let i=0;i<465;i++){
    const x=random()*n,y=Math.floor(random()*n);
    const l=19+random()**2*224;
    const wide=i<40;
    const width=wide?4+random()*10:.84+random()**2*2.87;
    const drift=l*((random()-.5)*.073+.008);
    const height=(wide?2.3:.8)*(.44+random()*.85);
    pass(x,y,width,l,drift,height);
    if(wide)for(let j=-1;j<2;j+=2){
      pass(x+j*width,y,2+random()*2,l*.86,drift,.83);
    }
  }
  for(let j=0;j<n;j++){
    let high=0;
    for(let i=-24;i<n;i++){
      const k=at(i,j),v=bed[k];
      high=Math.max(v,high-.43);
      if(i<0)continue;
      const dx=bed[at(i+1,j)]-bed[at(i-1,j)];
      const dy=bed[at(i,j+1)]-bed[at(i,j-1)];
      const shade=smooth(.03,.88,high-v);
      pixels[4*k]=255*clamp(.5+dx*.43-.17*shade);
      pixels[4*k+1]=255*clamp(.5+dy*.76+.08*hash(i,j));
      pixels[4*k+2]=255*clamp(.45+v*.156);
    }
  }

  // Faint, interrupted fracture planes below the polished ice.
  const vein=(x,y,angle,length,power)=>{
    let dx=Math.cos(angle),dy=Math.sin(angle);
    for(let i=0;i<length;i++){
      if(i%11===0){
        const drift=angle+(random()-.5)*.49;
        dx=Math.cos(drift);dy=Math.sin(drift);
      }
      const fade=Math.sin(Math.PI*i/length)*(.46+.54*random());
      for(let yy=-2;yy<=2;yy++)for(let xx=-2;xx<=2;xx++){
        const k=at(Math.round(x)+xx,Math.round(y)+yy)*4+3;
        const d=Math.hypot(Math.round(x)+xx-x,Math.round(y)+yy-y);
        pixels[k]=Math.max(pixels[k],255*power*fade*(1-smooth(.17,1.85,d)));
      }
      if(i>0&&i%66===0&&length>90)vein(x,y,angle+random()+.62,20+random()*68,power*.69);
      x+=dx;y+=dy;
    }
  };
  for(let i=0;i<96;i++)vein(random()*n,random()*n,random()*3.14,18+random()**2*190,.41+random()*.59);
  return pixels;
}
