import {categories} from './judge.js';
import {number} from './localize.js';
import {icon} from './marks.js';

// The comparison pool contains only completed, published attempts. A crash
// has no official marks and the next round remains private until it ends.
export function comparisons(a){
  if(a.mode!=='comp')return [];
  const result=[];
  for(const rider of a.board){
    rider.cards.forEach((card,attempt)=>{
      if(rider.runs[attempt]>0&&(!rider.player||attempt!==a.review)){
        result.push({rider,attempt,card});
      }
    });
  }
  return result.sort((left,right)=>right.card.total-left.card.total);
}
export function scoreBars(r,lang){
  const {tr,term}=lang;
  return Object.entries(categories).map(([key,n])=>{
    const points=r.dnf?'—':number(r.score[key]);
    const title=tr('Judges’ notes','評審講評')+' · '+term(key);
    return `<button data-do="notes:${key}" title="${title}">
      <span>${term(key)}${icon('right')}</span>
      <b>${points} <small>/ ${n}</small></b>
      <i style="--fill:${r.dnf?0:r.score[key]/n*100}%"></i></button>`;
  }).join('');
}
function assessment(k,j,lang){
  const {tr}=lang;
  const seconds=(n,en,zh)=>tr(number(n)+' s '+en,zh+' '+number(n)+' 秒');
  const inMetres=(n,en,zh)=>tr(number(n)+' m '+en,zh+' '+number(n)+' 公尺');
  switch(k){
    case 'line':return [
      tr('Features ridden','完成地形')+'  '+j.features.length,
      inMetres(j.high,'biggest air','最高騰空'),
      tr('Ride steep snow, spines and narrow gullies. Drops off the suggested lines count too. The guide is optional.',
         '挑戰陡坡、雪脊和狹窄雪溝。地圖上未標記的落差也會計分，可自由選擇路線。')];
    case 'air':return [
      tr('Tricks landed','完成動作')+'  '+j.tricks,
      seconds(j.airTime,'in the air','騰空'),
      tr('Your six best airs count. Carry speed off the lip, combine rotations with grabs and change your trick on the next drop. Repeats earn less.',
         '計入最佳六次騰空。保速起跳，結合轉體與抓板，下一跳試試不同組合。重複動作得分較少。')];
    case 'fluidity':return [
      seconds(j.stalls,'nearly stopped','停滯'),
      seconds(j.slips,'sliding sideways','側滑'),
      tr('Read the next exit before you reach the crest. Keep moving between features and manage speed with the shape of each turn.',
         '登上坡頂前先看好出口，在地形之間持續滑行，以轉彎弧度控制速度。')];
    case 'control':return [
      tr('Clean landings','穩定落地')+'  '+j.stomps+' / '+j.airs,
      tr('Sluff hits','流雪衝擊')+'  '+j.sluffs,
      tr('Release grabs early and match the slope. Heavy or back-seat landings cost points. Each sluff wave counts its strongest hit and 45% of the rest.',
         '提早放開抓板，順坡落地。重落地或重心後傾會扣分。每波流雪最強的衝擊全額扣分，其餘按 45% 計算。')];
    case 'technique':return [
      tr('Linked turns','連續轉彎')+'  '+j.linked,
      tr('Back-seat landings','重心後傾落地')+'  '+j.backseat,
      tr('Hold an edge through an arc, then roll onto the other side. Link turns at speed and absorb landings with your knees.',
         '立刃滑出弧線，再換到另一側雪刃。保持速度連續轉彎，落地時屈膝吸收衝擊。')];
  }
}
export function scoreNotes(a,lang,button,tool){
  const {tr,term}=lang,r=a.lastResult;
  const choices=comparisons(a),other=choices[a.opponent];
  const who=other?.rider;
  const name=who?.player?tr('Your other run','你的另一趟'):who?.name;
  const draw=n=>tr('Run '+(n+1),'第 '+(n+1)+' 趟');
  const left=a.mode==='comp'?draw(a.review):tr('You','你');
  const selected=a.category;
  const [one,two,hint]=assessment(selected,a.run.judge,lang);
  const gap=n=>n>.04?'+'+number(n):n<-.04?'−'+number(-n):'0.0';
  const column=(key,limit)=>{
    const value=r.score[key],compare=other?.card[key];
    return `<span>${term(key)}<small> / ${limit}</small></span><b>${r.dnf?'—':number(value)}</b>
      ${other?`<span>${number(compare)}</span><em class="${value>=compare?'ahead':''}">${r.dnf?'—':gap(value-compare)}</em>`:''}`;
  };
  const replay=other?'watchScore:'+who.number+'/'+other.attempt:'replay';
  const head=other?`<nav class="versus">
    ${tool('versus:-1',tr('Previous run','上一趟'),'left')}
    <div><small>${tr('Compare with','比較對象')}</small>
    <b>${name} &nbsp; / &nbsp; ${draw(other.attempt)}</b></div>
    ${tool('versus:1',tr('Next run','下一趟'),'right')}
  </nav>`:'';
  return `<div class="scroll">
    <div class="card-grid${other?' compare':''}">
      <div><span>${tr('Category','項目')}</span><b>${left}</b>
        ${other?'<span>#'+who.number+'</span><em>'+tr('Gap','差距')+'</em>':''}
      </div>
      ${Object.entries(categories).map(([key,n])=>
        '<button data-do="category:'+key+'" '+(selected===key?'class="selected" data-default':'')+'>'+column(key,n)+'</button>').join('')}
      <div><strong>${tr('Total','總分')}</strong><b>${r.dnf?tr('DNF','未完賽'):number(r.score.total)}</b>
        ${other?'<span>'+number(other.card.total)+'</span><em class="'+(r.score.total>=other.card.total?'ahead':'')+'">'+
          (r.dnf?'—':gap(r.score.total-other.card.total))+'</em>':''}
      </div>
    </div>
    ${head}
    <section class="pointers">
      <h2>${term(selected)}</h2>
      <div>${one} &nbsp; · &nbsp; ${two}</div>
      <p>${hint}</p>
    </section>
  </div>${button(replay,other?tr('Watch ','觀看 ')+name:tr('Replay run','重播本趟'),'plain help','video')}`;
}
export const notesStyle=`
.drawer.notes{width:min(94vw,35rem)}
.notes .scroll{display:flex;flex-direction:column}
.versus{order:-1;display:flex;justify-content:space-between;align-items:center;margin:0 0 1.15rem;gap:.4rem}
.versus div{text-align:center}
.versus small{display:block;font-weight:620;color:var(--muted);margin-bottom:.11rem}
.versus .tool{width:2.4rem}
.card-grid{font-variant-numeric:tabular-nums}
.card-grid>*{width:100%;text-align:right;display:grid;grid-template-columns:1fr 4.5rem;gap:.25rem;
 border-bottom:1px solid #daeaff24;align-items:center;padding-inline:.68rem;min-height:2.35rem}
.card-grid.compare>*{grid-template-columns:1fr repeat(3,4.15rem)}
.card-grid>*:first-child{font-weight:570;font-size:.83rem;color:var(--muted)}
.card-grid>*:last-child{border:0;font-size:1.13rem;font-weight:760;min-height:2.9rem}
.card-grid>*>:first-child{text-align:left}
.card-grid small{font-size:.81em;opacity:.73}
.card-grid em{font-style:normal}
.card-grid>button:is(:hover,.selected){background:#ceeefa18}
.card-grid button.selected{box-shadow:inset .17rem 0 var(--signal)}
.card-grid button:is(.navfocus,:focus-visible){outline-offset:-.16rem}
.card-grid b{color:var(--signal)}
.card-grid .ahead{color:#90eec7}
.pointers{margin-top:.79rem;padding:.96rem .63rem .36rem;background:#9bc8f710}
.pointers div{font-weight:640;font-size:.86rem;margin-top:.4rem;color:var(--signal)}
.pointers p{margin:.64rem 0;font-size:.95rem}
.notes .help{margin-top:.72rem}
@media(min-width:670px) and (max-height:570px){
 .drawer.notes{width:min(94vw,62rem)}
 .notes .scroll{display:grid;grid-template-columns:1.2fr 1fr;grid-template-rows:auto 1fr;gap:.3rem 1rem}
 .notes .versus{margin:0;grid-column:2;grid-row:1}
 .card-grid{grid-row:1/3;grid-column:1}
 .pointers{margin-top:0;grid-column:2;grid-row:2;padding-top:.65rem}
 .pointers p{font-size:.9rem}
 .notes .help{margin-top:.24rem;min-height:2rem}
}
@media(max-width:515px){
 .card-grid.compare>*{grid-template-columns:1fr repeat(3,3.56rem);padding-inline:.39rem;font-size:.88rem}
 .card-grid small{display:none}
 .card-grid.compare>*:last-child{font-size:1rem}
 .pointers div{font-size:.79rem}
}
`;
