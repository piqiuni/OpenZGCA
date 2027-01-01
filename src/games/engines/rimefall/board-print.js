import { painted } from './alpine-kit.js';
import { printTools, weatherPrint } from './rider-print.js';

const ink='#101727',ice='#ecffff',sand='#fff1c6';
const signals=['#d3ff34','#ff5d3c','#65f9ee','#ffbb13'];
const names=['SIGNAL','SOUNDING','AFTERGLOW','ZENITH'];

function signal({block,gradient,polygon,line,type}){
  block(gradient(0,0,160,1490,0,'#dcff1e',.24,'#64f49e',.53,'#1cc3cc',
    .82,'#11358a',1,ink),0,0,384,2048);
  const chevron=(y,c,width)=>line(c,width,-15,y-104,192,y,399,y-104);
  chevron(307,ink,39);chevron(349,ink,16);chevron(376,ink,7);
  block(ink,12,402,360,86);type('RIMEFALL',64,192,468,'#67efc8');
  polygon('#ff5634',0,529,384,770,384,886,0,645);
  polygon(ink,0,661,384,902,384,1482,0,1619);
  polygon('#d3ff34',0,1800,384,1553,384,2048,0,2048);
  polygon('#ff5634',0,1678,384,1430,384,1524,0,1772);
  chevron(1845,ink,28);
}

function sounding({ctx,block,line,disc,polygon}){
  const petrol='#093a43',coral=signals[1];
  block(petrol,0,0,384,2048);
  const tones=[petrol,'#005662','#00897c','#0cc0a0','#89e4bb',sand];
  for(const [x0,y0] of [[232,476],[117,1727]]){
    for(let i=22;i>=0;i--){
      ctx.beginPath();
      for(let j=0;j<=84;j++){
        const a=j*Math.PI/42;
        const radius=(20+i*16)*(1+.18*Math.sin(a*3)+.054*Math.cos(a*8+i*.22));
        const x=x0+radius*Math.cos(a)+.43*radius*Math.sin(a);
        const y=y0+1.38*radius*Math.sin(a);
        if(j)ctx.lineTo(x,y);else ctx.moveTo(x,y);
      }
      ctx.closePath();
      ctx.fillStyle=tones[5-Math.floor(i/4)];ctx.fill();
      ctx.strokeStyle=i%4?'#b8ffe999':petrol;ctx.lineWidth=i%4?2:6;ctx.stroke();
    }
    disc(coral,x0,y0,42);disc(sand,x0,y0,27);disc(petrol,x0,y0,11);
  }
  polygon(coral,0,0,384,0,384,207,0,377);
  line(petrol,17,-16,385,400,202);
  line(sand,14,-16,406,400,223);
  polygon(coral,0,1874,384,1659,384,2048,0,2048);
  line(sand,14,-16,1863,400,1632);
  line(sand,5,238,475,128,566,144,691,61,799);
  disc(petrol,128,566,22);disc(sand,128,566,12);
}

function afterglow({block,gradient,polygon,line,disc}){
  const aqua=signals[2],pink='#ff2580',night='#1c0d43';
  block(gradient(0,0,0,763,0,aqua,.28,'#27dfea',.5,'#623cec',.64,pink,.89,'#ff8181',
    1,night),0,0,384,2048);
  const curtain=gradient(0,212,0,518,0,'#75ffff00',.51,'#a4fffde9',.85,'#e682ffdf',1,'#c679ff00');
  for(let i=-20;i<116;i++){
    const x=4*i,y=341+40*Math.sin(x*.014)+29*Math.sin(x*.04)+5*Math.sin(x*3.5);
    line(curtain,4.4,x-19,y-123,x,y,x+49,y+131);
  }
  for(let i=0;i<45;i++)
    disc(ice,(i*23+45)%384,251+(35*i+13*i*i)%240,i%3+1);
  polygon(ice,67,269,74,309,103,316,74,321,67,369,60,321,37,316,60,309);
  polygon(aqua,0,504,155,393,213,451,298,360,384,449,384,642,0,642);
  polygon('#361b90',0,504,119,443,155,393,184,501,230,478,298,360,319,449,384,484,384,643,0,643);
  polygon(night,0,554,87,509,180,551,267,501,384,546,384,1258,0,1258);
  polygon(pink,0,587,87,543,180,585,267,535,384,580,384,622,267,586,180,615,87,574,0,600);
  block(gradient(0,1480,0,2000,0,night,.48,'#6726cc',.7,pink,1,'#ff8384'),0,1390,384,670);
  line(aqua,18,-11,1601,84,1633,166,1712,244,1688,395,1611);
}

function zenith({block,gradient,polygon,line,disc}){
  const foil=gradient(10,0,382,0,0,'#ffa915',.26,'#fff3cb',.43,'#ffbe15',.68,'#f48900',1,'#ffdf70');
  block(ink,0,0,384,2048);
  block(foil,0,0,384,43);block('#ffe07c',0,58,384,6);
  for(let i=0;i<56;i++){
    const a=i*Math.PI/28,l=i%2?118:145;
    line(foil,i%2?2:6,192+95*Math.cos(a),381+95*Math.sin(a),
      192+l*Math.cos(a),381+l*Math.sin(a));
  }
  disc(foil,192,381,86);
  polygon(sand,0,556,80,451,110,463,209,327,267,422,298,401,384,534,384,796,0,796);
  polygon(foil,0,576,80,464,107,495,209,327,275,432,298,423,384,536,384,800,0,800);
  polygon(ink,0,628,74,523,116,510,209,327,227,448,248,424,281,527,302,502,384,617,384,846,0,846);
  polygon(ice,0,743,141,518,194,406,176,504,75,659);
  polygon(foil,0,1677,177,1346,69,1627,0,1778);
  polygon(foil,384,1395,187,1786,306,1648,384,1521);
  block(foil,0,1785,384,275);
}

function base({ctx,block,polygon,line,type},index,bib){
  // Bold die-cut blocks remain legible during a Method or an inverted arc.
  const signal=signals[index];
  block(ink,0,0,384,2048);
  polygon(signal,0,0,384,0,384,306,0,521);
  polygon(signal,0,1735,384,1520,384,2048,0,2048);
  line(ice,12,0,562,384,347);
  line(ice,12,0,1694,384,1479);
  type(String(bib),158,192,247,ink);
  ctx.save();ctx.translate(192,1024);ctx.rotate(-Math.PI*.5);ctx.scale(1,1.72);
  type('RIMEFALL',196,0,70,signal);ctx.restore();
  type('V E Y R A',52,192,1884,ink);
}

const prints=[signal,sounding,afterglow,zenith];
export function boardPrint(index,underside=false,bib=17){
  return painted(384,2048,(ctx,w,h)=>{
    ctx.textAlign='center';
    const brush=printTools(ctx);
    const {block,type,line}=brush;
    if(underside)base(brush,index,bib);
    else{
      prints[index](brush);
      const noseInk=index===3?'#ffd338':ink;
      type(String(bib),142,190,178,noseInk);
      type('V E Y R A',28,192,218,index===3?sand:ink);
      block(ink,67,958,250,139);
      type(names[index],31,192,1015,signals[index]);
      type('1 6 6    /    W I D E',17,192,1052,ice);
      type(String(bib),104,192,1964,ink);
      for(const y of [681,1389])for(const x of [80,304]){
        line(ice,2,x-11,y,x+11,y);line(ice,2,x,y-11,x,y+11);
      }
      for(let i=0;i<17;i++){
        const y=930+12*i;
        block('#ffffff8a',30,y,i%4?9:21,2);block('#ffffff8a',354-(i%4?9:21),y,i%4?9:21,2);
      }
      weatherPrint(ctx,w,h,937);
    }
    block(ink,0,0,5,h);block(ink,w-5,0,5,h);
  });
}
