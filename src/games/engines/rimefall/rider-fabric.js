import * as T from 'three';
import { painted } from './alpine-kit.js';

// Panel cuts share a single texture. V follows the actual pleated surface
// from hem to shoulder. Unprinted parts sample plain white at (0,0).
const size=1024, inset=10;
const cuts={
  sleeve:[0,0,512,384], thigh:[512,0,512,384],
  arm:[0,384,512,384], shin:[512,384,512,384],
  mask:[0,768,128,256], helmet:[128,768,768,256],base:[896,768,128,256]
};

export function wrap(kit,part,rings,steps,fold,square){
  const start=kit.p.length/3,base=kit.i.length;
  kit.loft(0xffffff,rings,steps,fold,square);
  const seam=kit.p.length/3;
  // Split the UV at the rear seam only. Share the normal between its
  // two sides so the sun still sweeps smoothly across the cylinder.
  for(let i=0;i<rings.length;i++){
    const j=(start+i*steps)*3;
    kit.point(kit.p[j],kit.p[j+1],kit.p[j+2],0xffffff,kit.c[j]);
    if(!i)continue;
    const q=base+6*(i*steps-1);
    kit.i[q+1]=kit.i[q+3]=seam+i-1;
    kit.i[q+4]=seam+i;
  }
  kit.panel={part,start,seam,rings,steps};
}

export function tailored(kit){
  const g=kit.geometry();
  const uv=new Float32Array(g.attributes.position.count*2);
  if(kit.panel){
    const {part,start,seam,rings,steps}=kit.panel;
    const [x,y,w,h]=cuts[part];
    const top=rings[rings.length-1][0],bottom=rings[0][0];
    const a=new T.Vector3(),b=new T.Vector3(),normal=g.attributes.normal;
    for(let i=0;i<rings.length;i++){
      const p=start+i*steps,q=seam+i;
      const t=(top-rings[i][0])/(top-bottom);
      for(let j=0;j<=steps;j++){
        const v=2*(j===steps?q:p+j);
        uv[v]=(x+inset+(w-2*inset)*j/steps)/size;
        uv[v+1]=1-(y+inset+(h-2*inset)*t)/size;
      }
      a.fromBufferAttribute(normal,p).add(b.fromBufferAttribute(normal,q)).normalize();
      normal.setXYZ(p,a.x,a.y,a.z);normal.setXYZ(q,a.x,a.y,a.z);
    }
  }
  if(kit.mask){
    const [x,y,w,h]=cuts.mask;
    for(let i=0;i<kit.mask;i++){
      const u=Math.max(0,Math.min(1,.5+kit.p[i*3]/.215));
      const v=Math.max(0,Math.min(1,(-kit.p[i*3+1]-.02)/.16));
      uv[i*2]=(x+inset+u*(w-2*inset))/size;
      uv[i*2+1]=1-(y+inset+v*(h-2*inset))/size;
    }
  }
  if(kit.visor)uv.set(kit.visor.uv,kit.visor.start*2);
  if(kit.baseUV){
    const [x,y,w,h]=cuts.base;
    for(let i=0;i<kit.baseUV.length;i+=2){
      uv[i]=(x+inset+kit.baseUV[i]*(w-2*inset))/size;
      uv[i+1]=1-(y+inset+kit.baseUV[i+1]*(h-2*inset))/size;
    }
  }
  g.setAttribute('uv',new T.BufferAttribute(uv,2));
  return g;
}

const colour=x=>typeof x==='number'?'#'+x.toString(16).padStart(6,'0'):x;
const dark=0x111927,ink=0x08121f,cream=0xfff5e4;
const reflect='#effafbc4',shadow='#060c1744',seam='#0912208f',thread='#d9f2ff6b';

export function fabric(p){
  return painted(size,size,ctx=>{
    function block(c,x,y,w,h){
      ctx.fillStyle=colour(c);ctx.fillRect(x,y,w,h);
    }
    function path(points){
      ctx.beginPath();ctx.moveTo(points[0],points[1]);
      for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1]);
    }
    function patch(c,...points){
      path(points);ctx.closePath();ctx.fillStyle=colour(c);ctx.fill();
    }
    function line(c,width,...points){
      path(points);ctx.strokeStyle=colour(c);ctx.lineWidth=width;ctx.stroke();
    }
    function stitch(...points){
      line(shadow,4,...points);
      ctx.setLineDash([3,3]);line(thread,1.5,...points);ctx.setLineDash([]);
    }
    function text(c,s,x,y,n,italic=false){
      ctx.fillStyle=colour(c);ctx.textAlign='center';
      ctx.font=(italic?'italic ':'')+'900 '+n+'px sans-serif';ctx.fillText(s,x,y);
    }
    function disc(c,x,y,r){
      ctx.fillStyle=colour(c);ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
    }
    function stripe(c,y,h){block(c,-16,y,832,h);}
    function ground(c){stripe(c,-16,416);}
    function panel(name,paint){
      const [x,y,w,h]=cuts[name];
      ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();
      ctx.translate(x+inset,y+inset);
      ctx.scale((w-2*inset)/w,(h-2*inset)/h);
      paint();ctx.restore();
    }
    function crest(x,y,r){
      ctx.save();ctx.translate(x,y);ctx.scale(r/20,r/20);
      if(p.id===1){
        disc(p.trim,0,0,20);disc(p.tape,0,0,13);disc(p.strip,0,0,7);
        patch(p.strip,1,-4,18,-18,5,1);
        disc(p.tape,0,0,3);
      }else if(p.id===2){
        patch(p.tape,0,-24,6,-6,19,0,6,5,0,24,-6,5,-19,0,-6,-6);
        disc(p.shell,0,0,4);
      }else if(p.id===3){
        disc(p.trim,0,0,20);
        patch(ink,-24,10,-16,4,-9,7,2,-11,6,-1,12,-4,23,9,23,20,-24,20);
        patch(cream,-9,7,2,-11,0,1,-3,0);
      }else{
        for(let i=0;i<3;i++){
          const x=-17+12*i;
          patch(i===2?p.trim:cream,x-3,12,x+4,-12,x+12,-12,x+5,12);
        }
      }
      ctx.restore();
    }
    function zip(x,y,w){
      block(seam,x-2,y-3,w+4,11);block(ink,x,y,w,6);
      ctx.setLineDash([2,2]);line(thread,1,x+4,y+2,x+w-4,y+2);ctx.setLineDash([]);
      block(0x77818b,x+w-10,y-1,10,9);
      line(ink,4,x+w-6,y+4,x+w-4,y+14);
      block(p.pull,x+w-9,y+10,10,17);
    }

    block(0xffffff,0,0,size,size);
    panel('sleeve',()=>{
      ground(p.shell);
      // The overlapping elbow panel and cuff flex with the same mesh as
      // the forearm. No second shell that can poke through a fold.
      stripe(shadow,-12,65);
      patch(p.shade,67,-16,182,-16,157,71,113,104,64,70);
      patch(p.shade,330,-16,445,-16,448,70,399,104,355,71);
      stitch(63,3,64,70,113,104,157,71,182,0);
      stitch(330,0,355,71,399,104,448,70,445,0);
      if(p.id===1){
        stripe(p.yoke,239,72);stripe(p.trim,300,12);stripe(p.tape,286,5);
        for(const x of [110,366]){
          patch(p.yoke,x-62,247,x-24,196,x+35,196,x+79,247);
          crest(x,232,22);
        }
      }else if(p.id===2){
        const wave=(c,y,h)=>{
          const path=[];
          for(let i=-1;i<=33;i++)path.push(16*i,y+30*Math.sin(i*Math.PI/8));
          line(c,h,...path);
        };
        wave(p.strip,238,45);wave(p.tape,247,12);wave(cream,265,4);
        for(const x of [68,324])crest(x,187,24);
      }else if(p.id===3){
        stripe(p.strip,257,44);stripe(p.tape,286,6);
        for(const x of [0,256,512]){
          patch(p.strip,x-68,261,x+43,137,x+26,217,x+51,195,x+44,261);
          patch(cream,x-53,256,x+29,169,x+16,202);
        }
        for(const x of [118,374]){
          disc(ink,x,250,29);crest(x,248,22);
        }
      }else{
        stripe(p.edge,270,8);stripe(p.stitch,286,9);
      }
      for(const x of [48,304]){
        stitch(x,0,x,184,x+21,213,x+21,318);
        line(shadow,7,x+2,0,x+2,184,x+23,213,x+23,318);
      }
      stripe(ink,317,84);stripe(p.shade,313,5);
    });
    panel('arm',()=>{
      ground(p.shell);
      if(p.id===1){
        stripe(p.yoke,-16,152);
        stripe(p.trim,124,23);stripe(p.tape,153,9);
      }else if(p.id===2){
        stripe(p.yoke,-16,121);
        for(const x of [0,256,512]){
          patch(p.yoke,x-122,99,x+114,99,x+53,174,x-36,128,x-83,158);
          line(p.tape,13,x-110,139,x-82,176,x-37,151,x+53,195,x+113,127);
        }
      }else if(p.id===3){
        stripe(p.yoke,-16,180);
        stripe(cream,158,8);stripe(p.shell,137,6);
      }else{
        stripe(p.strip,158,47);stripe(p.tape,188,6);
      }
      for(const x of [126,382]){
        if(p.id){
          block(ink,x-31,59,62,69);crest(x,89,18);
          block(p.trim,x-26,115,52,5);
        }
        stitch(x-61,12,x-76,166,x-64,347);
        line(shadow,7,x-56,12,x-71,166,x-59,347);
      }
      stripe(shadow,298,116);
    });
    panel('thigh',()=>{
      ground(p.pants);
      for(const x of [100,412]){
        patch(p.patch,x-30,-16,x+30,-16,x+20,217,x,280,x-20,217);
        stitch(x-31,0,x-21,217,x,280,x+21,217,x+31,0);
        if(p.id){
          line(p.pull,8,x,0,x,161,x,209);
          line(p.tape,3,x+10,0,x+10,184);
        }
      }
      patch(shadow,164,116,347,116,342,219,310,242,189,242,168,217);
      patch(p.patch,168,110,343,110,338,215,307,236,192,236,173,215);
      stitch(172,111,177,214,193,231,308,231,333,213,339,111);
      zip(175,119,161);
      block(ink,186,174,62,33);
      text(cream,'V E Y R A',217,195,10);
      block(p.pull,186,204,62,5);
      if(p.id===3)line(p.trim,6,264,204,277,190,290,191,315,166);
      // Gusset behind the knee and articulated knee cap.
      patch(p.patch,140,271,167,281,256,295,346,281,372,271,340,320,256,344,173,321);
      stitch(139,271,167,281,256,295,346,281,373,271);
      stitch(176,322,256,345,340,321);
      stripe(p.pants,-16,29);
    });
    panel('shin',()=>{
      ground(p.pants);
      for(const x of [80,432]){
        patch(p.patch,x-38,172,x+29,117,x+56,367,x-47,367);
        line(seam,6,x,138,x+5,346);
        stitch(x-38,172,x+29,117,x+56,367);
      }
      if(p.id===2){stripe(p.yoke,188,65);stripe(p.trim,213,8);}
      if(p.id===3){stripe(p.shell,259,41);stripe(cream,278,4);}
      stripe(p.gaiter,285,140);stripe(seam,282,7);
    });
    panel('mask',()=>{
      ground(0x263349);
      patch(dark,-6,69,29,83,47,157,64,168,81,157,99,83,141,69,138,265,-8,265);
      stitch(2,44,29,72,47,157,64,168,81,157,99,72,126,44);
      patch(ink,41,107,64,99,87,107,83,141,64,153,45,141);
      for(let j=0;j<4;j++)for(let i=0;i<5-(j%2);i++){
        const x=48+8*i+4*(j%2),y=111+j*9;
        block(0x344153,x-2,y-4,4,7);
        block(0x09101d,x-2,y-4,4,5);
      }
      line(seam,3,40,61,58,78,69,78,88,61);
      line(shadow,5,3,125,30,136,34,167,61,179,103,168,138,137);
    });
    panel('helmet',()=>{
      ground(p.helmet);
      if(p.id===1){
        stripe(p.yoke,54,53);stripe(p.trim,68,9);
      }else if(p.id===2){
        stripe(p.shell,70,44);
        for(const x of [0,192,384,576,768]){
          patch(p.yoke,x-96,88,x-35,57,x+9,83,x+61,66,x+96,88,x+96,101,x-96,101);
        }
      }else if(p.id===3){
        for(const x of [0,384,768]){
          patch(ink,x-76,-10,x+76,-10,x+35,93,x-35,93);
          patch(p.trim,x-61,-10,x+61,-10,x+19,93,x-19,93);
        }
      }
      for(const x of [197,571]){
        if(p.id)disc(ink,x,69,27);
        crest(x,69,21);
      }
      for(const x of [92,292,476,676]){
        patch(shadow,x-20,34,x+19,29,x+14,49,x-20,54);
        patch(ink,x-17,36,x+17,32,x+11,46,x-15,49);
        line(reflect,2,x-15,50,x+11,47);
        line(0x3b4b5c,2,x-13,40,x+12,37);
        line(0x3b4b5c,2,x-13,44,x+12,41);
      }
      stripe(ink,168,98);
      stripe(p.helmet,-16,24);
    });
    panel('base',()=>{
      // A vertical die-cut, shared between skis. Its 236 texels down
      // the length carry the large mark through rolls and release shots.
      ground(ink);
      patch(p.tip,-12,-12,142,-12,142,16,-12,42);
      line(p.base,5,-14,52,145,26);
      line(p.tip,2,-14,58,145,32);
      ctx.save();
      ctx.translate(64,127);ctx.rotate(-Math.PI*.5);ctx.scale(1.09,5.5);
      text(p.tip,'RIMEFALL',0,7,22,true);
      ctx.restore();
      patch(p.base,-12,217,142,193,142,268,-12,268);
      patch(p.tail,-12,226,142,202,142,268,-12,268);
      line(ink,3,-12,233,142,209);
      line('#ffffff66',1.2,6,0,6,256);
      line('#ffffff66',1.2,122,0,122,256);
    });
    // Hardware, bindings and unprinted shell pieces sample this corner.
    block(0xffffff,0,size-inset,inset,inset);
  });
}
