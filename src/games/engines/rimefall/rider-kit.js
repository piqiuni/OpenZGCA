import * as T from 'three';
import { topSheet } from './rider-print.js';
import { boardPrint } from './board-print.js';
import { fabric, tailored } from './rider-fabric.js';
import { horizon, mirrorMaterial } from './rider-visor.js';

const dark=0x111927,plate=0x28354a,snow=0xf7fffb;

// The bib is event issue. Everything beneath it belongs to the skier.
// Mirrors progress from shaded cheek to the reflected ridge and sky.
const suits=[
  { // Signal
    id:0, shell:0xff421c,light:0xff6231,shade:0xa92824,yoke:0xff421c,
    strip:plate,tape:snow,stitch:0xff8855,edge:0xd33214,
    pants:dark,patch:plate,gaiter:0x16202b,pull:0xff421c,
    helmet:0x1e2f48,trim:0xd3ff34,pack:0xd3ff34,
    lens:[0x6e1640,0xd73727,0xff8831,0xffdf77,0xe34b3b,0xff7845,0xbf1548],
    grip:dark,mitt:plate,fingers:0x354257,knuckle:0x374253,tab:0x515762,
    shaft:0xef9d1d,hardware:0xffba38,boot:0x0d7782,toe:0x17a099,cuff:0x11a396,
    tip:0xd3ff34,base:0x0c857f,tail:0xff421c
  },
  { // Sounding
    id:1, shell:0x00ac9c,light:0x24d2b4,shade:0x006363,yoke:0x02494f,
    strip:0x06393e,tape:0xffedc5,stitch:0xffecbb,edge:0xff502c,
    pants:0xd4a976,patch:0x996945,gaiter:0x12363a,pull:0xff502c,
    helmet:0xffeed0,trim:0xff5834,pack:0xff5031,
    lens:[0x061b28,0x10597b,0x1cb2be,0xffe8a8,0xf14716,0xff9750,0xa82935],
    grip:0x102327,mitt:0x094545,fingers:0xcf9858,knuckle:0xf9c683,tab:0xe55530,
    shaft:0xff512e,hardware:0xffefc8,boot:0x10373d,toe:0x016a69,cuff:0x00ae9d,
    tip:0xff5434,base:0xffdf9a,tail:0x00d0b0
  },
  { // Afterglow
    id:2, shell:0xff287d,light:0xff5293,shade:0x932370,yoke:0x5633b7,
    strip:0x391470,tape:0x5effed,stitch:0x8cfff1,edge:0x56227d,
    pants:0x40217d,patch:0x241452,gaiter:0x1a0d3f,pull:0xff4994,
    helmet:0x361861,trim:0x56fff6,pack:0x4bebee,
    lens:[0x1f1d5c,0x6339d7,0xea40c9,0xffbdff,0x0453b5,0x3ce6ff,0x3965c8],
    grip:0x251542,mitt:0x432479,fingers:0x9145cd,knuckle:0xf12389,tab:0x60ecf5,
    shaft:0xe034b1,hardware:0x80eefa,boot:0x532eac,toe:0xff308a,cuff:0x9a3fcb,
    tip:0x87fff6,base:0x724cfd,tail:0xff298d
  },
  { // Zenith
    id:3, shell:0xffb514,light:0xffda42,shade:0xc6680b,yoke:0x191b22,
    strip:0x171a22,tape:0xfff6e8,stitch:0xfff5c6,edge:0x24222a,
    pants:0x242631,patch:0x11121b,gaiter:0x080d14,pull:0xffb514,
    helmet:0xfffcf1,trim:0xffba17,pack:0xffb600,
    lens:[0x090f22,0x222849,0x58516b,0xffefed,0xd18d0f,0xffdc57,0xc67b09],
    grip:0x1c1920,mitt:0x36353c,fingers:0xf2c281,knuckle:0xffd124,tab:0xfff9de,
    shaft:0xf4bd38,hardware:0xffb515,boot:0x141820,toe:0xf7f2dc,cuff:0xfbb71b,
    tip:0xffb600,base:0xfff1bd,tail:0xffb600
  }
];

// Bind only geometry and prints. Keep the same meshes, pose, shadows,
// camera masks and compiled shader variants when changing clothes. Each
// alternate is made once on first use, with no hidden rigs in the scene.
export function wardrobe(material){
  const changes=[],surfaces=[];
  let current=0,ridingBoard=false,bib=17;
  function bind(make,set){
    const cache=[];
    changes.push(index=>set(cache[index]??=make(suits[index])));
    return cache[current]=make(suits[current]);
  }
  const reflection={value:bind(horizon,map=>{reflection.value=map;})};
  const mirror=mirrorMaterial(material,reflection);
  material.map=mirror.map=bind(fabric,map=>{material.map=mirror.map=map;});
  function piece(parent,shape,finish=tailored){
    const geometry=bind(p=>finish(shape(p)),g=>{mesh.geometry=g;});
    const mesh=new T.Mesh(geometry,material);
    mesh.castShadow=mesh.receiveShadow=true;
    parent.add(mesh);
    return mesh;
  }
  function skiSurface(side){
    // The two ski materials also cover the board's top and base. This
    // keeps the existing ridge lighting and POV clearance on both faces.
    const mat=new T.MeshPhongMaterial({specular:0x2e3640,shininess:36}),maps=[];
    let guest;
    const print=()=>ridingBoard?boardPrint(current,side===1,bib):topSheet(side,current,bib);
    const update=()=>{
      const id=current+(ridingBoard?4:0);
      // Keep one alternate print for competitor replays. Player graphics
      // stay cached when returning from a different bib or discipline.
      if(bib===17)mat.map=maps[id]??=print();
      else{
        guest?.dispose();
        mat.map=guest=print();
      }
    };
    surfaces[side<0?0:1]={mat,update};
    update();
    return mat;
  }
  function wear(index,board=false,number=17){
    if(!Number.isInteger(index)||index<0||index>=suits.length)index=0;
    if(index===current&&board===ridingBoard&&number===bib)return false;
    if(index!==current)for(const set of changes)set(index);
    current=index;ridingBoard=board;bib=number;
    for(const sheet of surfaces)sheet.update();
    return true;
  }
  return {piece,skiSurface,wear,material,mirror,surface:side=>surfaces[side<0?0:1].mat};
}
