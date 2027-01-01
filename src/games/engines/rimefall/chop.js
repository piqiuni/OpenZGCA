import {hash,stream} from './noise.js';
import {clamp,smooth} from './terrain.js';

// A tile of broken snow cut from the tracks. A few large, tilted pieces
// are surrounded by much smaller debris. Emboss the pieces, then sweep a
// low ray from the left to store the little shadows behind them.
export function choppedPixels(n=512){
  const random=stream(70712);
  const h=new Float32Array(n*n),pixels=new Uint8Array(n*n*4);
  const index=(x,y)=>((x+n)%n)+n*((y+n)%n);
  function piece(cx,cy,r){
    const u=random()*6.28,c=Math.cos(u),s=Math.sin(u);
    const squeeze=1+random()*.93,tilt=random()-.5,roll=random()-.5;
    const tall=(.27+.55*random())*r;
    for(let j=Math.floor(cy-r);j<=cy+r;j++){
      for(let i=Math.floor(cx-r);i<=cx+r;i++){
        const px=i-cx,py=j-cy;
        const a=(px*c+py*s)/r,b=(py*c-px*s)/r*squeeze;
        const grain=hash(i,j);
        const d=1-a*a-b*b-.68*Math.abs(.56*a-b)-grain*.22;
        if(d<=0)continue;
        const high=(.74+tilt*a+roll*b+.12*grain)*smooth(0,.63,d)*tall;
        const k=index(i,j);
        h[k]=Math.max(h[k],high);
      }
    }
  }
  for(let i=0;i<660;i++){
    const x=random()*n,y=random()*n,r=1.16+Math.pow(random(),2.73)*9.14;
    piece(x,y,r);
    for(let j=0;j<5;j++)piece(x+(random()-.5)*r*3,y+(random()-.5)*r*4,r*(.18+.44*random()));
  }
  for(let j=0;j<n;j++){
    let obstruction=0;
    for(let i=-24;i<n;i++){
      const v=h[index(i,j)];
      obstruction=Math.max(v,obstruction-.54);
      if(i<0)continue;
      const k=4*(j*n+i);
      const dx=h[index(i+1,j)]-h[index(i-1,j)];
      const dy=h[index(i,j+1)]-h[index(i,j-1)];
      pixels[k]=clamp(.5+dx*.19)*255;
      pixels[k+1]=clamp(.5+dy*.19)*255;
      pixels[k+2]=clamp(v/7)*255;
      pixels[k+3]=smooth(.01,1.7,obstruction-v)*255;
    }
  }
  return pixels;
}
