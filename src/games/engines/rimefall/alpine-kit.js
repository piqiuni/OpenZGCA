import * as T from 'three';

// One indexed, vertex-coloured mesh per moving part. Rings are
// [height, half width, half depth, centre forward/back, lateral offset, dye].
const colour = new T.Color();
const v = new T.Vector3(), n = new T.Vector3();
export class Kit {
  constructor() {
    this.p = []; this.c = []; this.i = [];
  }
  point(x,y,z,col,k=1) {
    colour.set(col);
    this.p.push(x,y,z);
    this.c.push(colour.r*k, colour.g*k, colour.b*k);
    return this.p.length/3 - 1;
  }
  quad(a,b,c,d) {
    this.i.push(a,b,d,b,c,d);
  }
  loft(col,rings,steps=12,fold=0,squareness=1) {
    const offset = this.p.length/3;
    for(let r=0;r<rings.length;r++) {
      const [y,w,h=w,z=0,x=0,dye=col,shade=1] = rings[r];
      for(let j=0;j<steps;j++) {
        const angle = Math.PI*2*j/steps;
        const a=Math.sin(angle), b=Math.cos(angle);
        const pleat = Math.sin(angle*3+r*1.3)*Math.cos(angle-r*.57)*fold;
        const k=1+pleat;
        const i=this.point(x+Math.sign(a)*Math.pow(Math.abs(a),squareness)*w*k,
          y+pleat*w*.89, z+Math.sign(b)*Math.pow(Math.abs(b),squareness)*h*k,
          dye,shade*(1+pleat*2.9));
        const next = j===steps-1 ? i+1-steps : i+1;
        if(r) this.quad(i-steps,next-steps,next,i);
      }
    }
    const top = offset + (rings.length-1)*steps;
    for(let j=1;j<steps-1;j++)
      this.i.push(offset,offset+j+1,offset+j,top,top+j,top+j+1);
    return this;
  }
  oval(col,x,y,z,w,h=w,d=w,steps=10,rows=6) {
    const rings = [];
    for(let j=0;j<=rows;j++) {
      const a=(j/rows-.5)*(Math.PI-.06);
      rings.push([y+Math.sin(a)*h,w*Math.cos(a),d*Math.cos(a),z,x]);
    }
    return this.loft(col,rings,steps);
  }
  bar(col,x,y,z,w,h,d,tilt=0) {
    const base=this.p.length/3;
    for(let k=0;k<3;k++) {
      const c=(k+1)%3, e=(k+2)%3;
      const size=[w*.5,h*.5,d*.5];
      for(const sign of [-1,1]) {
        const i=this.p.length/3;
        for(let j=0;j<4;j++){
          const a=[]; a[k]=size[k]*sign;
          a[c]=(j===0||j===3) ? -size[c] : size[c];
          a[e]=j>=2 ? size[e] : -size[e];
          this.point(x+a[0],y+a[1],z+a[2],col);
        }
        if(sign===1) this.quad(i,i+1,i+2,i+3);
        else this.quad(i,i+3,i+2,i+1);
      }
    }
    if(tilt) this.transform(base,new T.Matrix4().makeTranslation(0,-y,-z)
      .premultiply(new T.Matrix4().makeRotationX(tilt))
      .premultiply(new T.Matrix4().makeTranslation(0,y,z)));
    return this;
  }
  tube(col,a,b,r,end=r,steps=7) {
    n.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]);
    const mat = new T.Matrix4().makeRotationFromQuaternion(
      new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),n.clone().normalize()));
    const offset=this.p.length/3;
    this.loft(col,[[0,r],[n.length(),end]],steps);
    this.transform(offset,mat.setPosition(a[0],a[1],a[2]));
    return this;
  }
  transform(offset,matrix) {
    for(let i=offset*3;i<this.p.length;i+=3)
      v.fromArray(this.p,i).applyMatrix4(matrix).toArray(this.p,i);
    return this;
  }
  geometry() {
    const g=new T.BufferGeometry();
    g.setIndex(this.i);
    g.setAttribute('position',new T.Float32BufferAttribute(this.p,3));
    g.setAttribute('color',new T.Float32BufferAttribute(this.c,3));
    g.computeVertexNormals();
    return g;
  }
  mesh(parent,mat,cast=true) {
    const m=new T.Mesh(this.geometry(),mat);
    m.castShadow=cast;
    m.receiveShadow=true;
    parent.add(m);
    return m;
  }
}

export function painted(width,height,draw) {
  const canvas=document.createElement('canvas');
  canvas.width=width; canvas.height=height;
  draw(canvas.getContext('2d'),width,height);
  const map=new T.CanvasTexture(canvas);
  map.colorSpace=T.SRGBColorSpace;
  map.anisotropy=8;
  return map;
}

let weaveMap;
function weave() {
  if(weaveMap)return weaveMap;
  const n=256,bytes=new Uint8Array(n*n*4),tau=2*Math.PI/n;
  let seed=127;
  const random=()=>(seed=seed*16807%2147483647)/2147483647;
  for(let j=0;j<n;j++)for(let i=0;i<n;i++){
    const p=4*(j*n+i);
    const a=i*tau,b=j*tau;
    // Woven reinforcement, small grain, shallow wrinkles and ice grains.
    const seam=i%13===0||j%13===0;
    bytes[p]=51+145*random()+(seam?56:0);
    bytes[p+1]=127+75*Math.sin(6*b+1.4*Math.sin(a*3)+Math.sin(a-b*4))
      +51*Math.cos(a*8+b*7+Math.sin(a*2));
    bytes[p+2]=random()>.992?255:0;
    bytes[p+3]=255;
  }
  const t=new T.DataTexture(bytes,n,n);
  t.generateMipmaps=true;
  t.minFilter=T.LinearMipmapLinearFilter;
  t.magFilter=T.LinearFilter;
  t.wrapS=t.wrapT=T.RepeatWrapping;
  t.needsUpdate=true;
  return weaveMap=t;
}

// Model-space grain is stable on the sleeves and gloves in the wide lens.
export function clothFinish(mat) {
  const map=weave();
  mat.onBeforeCompile=shader=>{
    shader.uniforms.weave={value:map};
    shader.vertexShader='varying vec2 threadUv;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      threadUv = vec2(position.x + position.z*.571, position.y + position.z*.784) * 3.;
      #include <begin_vertex>
    `);
    shader.fragmentShader='varying vec2 threadUv; uniform sampler2D weave;\n'+
      shader.fragmentShader.replace('#include <color_fragment>',`
        #include <color_fragment>
        vec3 cloth = texture2D(weave,threadUv).rgb;
        diffuseColor.rgb *= 1.+(cloth.r-.5)*.72+(cloth.g-.5)*.27;
        diffuseColor.rgb += vec3(.004,.005,.007)*cloth.r + .29*cloth.b*cloth.b;
      `);
  };
  return mat;
}
