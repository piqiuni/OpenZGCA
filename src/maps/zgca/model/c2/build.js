import * as T from 'three'
import {registered} from '../src/registration.js'
import * as g from '../src/geometry.js'
export const { at, span, to } = g
export const PI = Math.PI,
  A = [...registered('c2',[130.8,-142.3]), 0.15175],
  B = [...registered('c2',[80.9,-124.1]), 1.2]
export const height = (n) => (n === 1 ? 0.082 : 4.6 + (n - 2) * 3.66)
export const world = ([u, v, a], x, z) => [
  u + x * Math.cos(a) - z * Math.sin(a),
  v + x * Math.sin(a) + z * Math.cos(a),
]
export function local([u, v, a], x, z) {
  return [(x - u) * Math.cos(a) + (z - v) * Math.sin(a), (z - v) * Math.cos(a) - (x - u) * Math.sin(a)]
}
export let base, H
export function level(n) {
  base = height(n)
  H = n === 1 ? 3.18 : 2.6
  g.section('C2 interior ' + n)
}
export const box = (x, y, z, w, h, d, c, k = 'c2paint', ao = 0.8) =>
  g.box(x, base + y, z, w, h, d, c, k, ao)
export const plane = (x, y, z, w, h, c, k = 'c2paint') => g.plane(x, base + y, z, w, h, c, k)
export const pole = (x, y, z, r, h, c, rt = r) => g.pole(x, base + y, z, r, h, c, 20, rt, 'c2paint')
export const beam = (a, b, r, c) =>
  g.beam([a[0], a[1] + base, a[2]], [b[0], b[1] + base, b[2]], r, c, 'c2paint')
export const stop = (x, z, w, d, h = 2.6) => g.block(x, z, w, d, base + h, base, false)
export const slab = (x, y, z, w, d, c, k = 'c2paint') => g.slab(x, base + y, z, w, d, c, k)
export const room = (l, t, r, b, mat = 'c2tile', color = 'bbb8b1') => {
  const x = (l + r) / 2,
    z = (b + t) / 2,
    w = r - l,
    d = b - t
  slab(x, 0, z, w, d, color, mat)
  slab(x, H, z, w, d, 'f1efeb')
  g.path(x, z, w, d, base)
}
export function wall(x, z, u, v, c = 'f2f0eb') {
  span([x, z], [u, v], (w) => {
    box(0, -0.012, 0, w + 0.08, H + 0.027, 0.108, c, 'c2paint', 0.91)
    box(0, 0, 0, w + 0.075, 0.054, 0.13, '514840')
    stop(0, 0, w, 0.09, H)
    for (let i = 0; i <= Math.ceil(w * 4); i++) shade(-w * 0.5 + i * 0.25, 0, 0.38, 0.125)
  })
}
export function sign(x, y, z, w, h, str, c = '#fff', bg = '', weight = 500) {
  const key = 'c2print' + str + bg + c
  if (!g.mats[key]) {
    const map = g.canvas(
      Math.max(96, Math.round(w * 225)),
      Math.max(80, Math.round(h * 225)),
      (ctx, W, H) => {
        if (bg) {
          ctx.fillStyle = bg
          ctx.fillRect(0, 0, W, H)
        }
        g.text(
          ctx,
          str,
          W / 2,
          H * 0.54,
          H * 0.78,
          c,
          'Arial, "PingFang SC",sans-serif',
          weight,
          W * 0.96,
        )
      },
    )
    g.mats[key] = new T.MeshBasicMaterial({ map, alphaTest: 0.31, toneMapped: false })
  }
  plane(x, y, z, w, h, 'ffffff', key)
}

// Small baked light field in campus coordinates, shared by matching apartment levels.
// Two channels store ceiling pools and contact shadows. No per-lamp draw calls.
const N = 512,
  scale = N / 128
let texels
export function beginLight() {
  texels = new Uint8Array(N * N * 4)
}
function splat(x, z, r, amount, ch) {
  const [u, v] = to(x, z),
    a = (u - 72) * scale,
    b = (v + 160) * scale,
    R = r * scale
  for (let j = Math.max(0, Math.floor(b - R)); j < Math.min(N, b + R); j++)
    for (let i = Math.max(0, Math.floor(a - R)); i < Math.min(N, a + R); i++) {
      const d = ((i + 0.5 - a) ** 2 + (j + 0.5 - b) ** 2) / (R * R)
      if (d > 1) continue
      const k = 4 * (i + j * N) + ch
      texels[k] = Math.min(255, texels[k] + 255 * amount * (Math.exp(-4 * d) - 0.018))
    }
}
export const shade = (x, z, r, amount = 0.55) => splat(x, z, r, amount, 1)
export function lamp(x, z, energy = 0.86, r = 3.05) {
  splat(x, z, r, energy, 0)
  pole(x, H - 0.018, z, 0.072, 0.015, 'afaba4')
  for (let i = 0; i < 12; i++) {
    const a = (i * PI) / 6,
      b = a + PI / 6
    g.face(
      [
        [x, base + H - 0.022, z],
        [x + 0.059 * Math.cos(a), base + H - 0.022, z + 0.059 * Math.sin(a)],
        [x + 0.059 * Math.cos(b), base + H - 0.022, z + 0.059 * Math.sin(b)],
      ],
      'ffffff',
      'c2lit',
    )
  }
}
export function row(x, z, u, v, spacing = 2.5) {
  const n = Math.ceil(Math.hypot(u - x, v - z) / spacing)
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n
    lamp(x + f * (u - x), z + f * (v - z))
  }
}
export function finishLight() {
  const tex = new T.DataTexture(texels, N, N)
  tex.minFilter = tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return tex
}
export function materials(texture, prefix) {
  for (const kind of ['paint', 'tile', 'oak', 'steel', 'plank', 'lit']) {
    const mat = new T.MeshBasicMaterial({ vertexColors: true, side: T.DoubleSide })
    g.mats['c2' + kind] = mat
    mat.customProgramCacheKey = () => prefix + kind
    mat.onBeforeCompile = (s) => {
      s.uniforms.c2Field = { value: texture }
      s.vertexShader =
        'varying vec3 pointC2; varying vec3 nC2;\n' +
        s.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\npointC2=position; nC2=normal;',
        )
      s.fragmentShader =
        `
    varying vec3 pointC2; varying vec3 nC2;
    uniform sampler2D c2Field;
    float rand2(vec2 p){vec3 v=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z);}
    float noiseC2(vec2 p){
      vec2 a=floor(p),f=fract(p);f=f*f*(3.-2.*f);
      return mix(mix(rand2(a),rand2(a+vec2(1,0)),f.x),mix(rand2(a+vec2(0,1)),rand2(a+1.),f.x),f.y);
    }
    ` +
        s.fragmentShader.replace(
          '#include <color_fragment>',
          `
    #include <color_fragment>
    vec3 p=pointC2;
    vec2 light=texture2D(c2Field,(p.xz-vec2(72.,-160.))/128.).rg;
    vec3 n=normalize(nC2);
    float y=p.y-${(prefix === 'lobby' ? height(1) : height(3)).toFixed(3)};
    vec2 uv=mat2(.9885,-.1512,.1512,.9885)*(p.xz-vec2(${A[0]},${A[1]}));
    if(uv.y>34.+.55*(uv.x-4.) && uv.x<16.) uv=mat2(.362,-.932,.932,.362)*(p.xz-vec2(${B[0]},${B[1]}));
    float soft=.53+.4*light.r+.095*dot(n,vec3(.65,.8,-.4));
    soft*=1.-.24*light.g*(1.-smoothstep(.22,1.3,y));
    soft*=.81+.19*smoothstep(0.,.48,abs(y-2.66));
    soft*=1.-.66*light.g*(1.-smoothstep(.03,.52,y));
    soft*=.82+.18*smoothstep(0.,.24,abs(y));
    vec3 color=diffuseColor.rgb;
    ${
      kind === 'tile'
        ? `
      vec2 q=uv/.85;
      vec2 edge=abs(fract(q)-.5);
      float seam=1.-smoothstep(.001,.001+max(.001,length(fwidth(q))*.52),.5-max(edge.x,edge.y));
      float stone=noiseC2(uv*3.)*.45+noiseC2(uv*9.)*.25+noiseC2(uv*26.)*.18+noiseC2(uv*80.)*.12;
      float grain=noiseC2((uv+stone*.29)*vec2(4.,.9));
      float veins=abs(sin(dot(uv,vec2(4.8,2.8))+stone*9.+grain*3.));
      color*=.53+.22*stone+.16*grain+.06*rand2(floor(q))-.112*seam+.105*pow(veins,14.);
      color+=.087*pow(light.r,4.);
    `
        : kind === 'oak' || kind === 'plank'
          ? `
      vec2 q=${kind === 'oak' ? 'vec2(p.x+p.z*.789,p.y)' : 'uv'};
      color*=.86+.1*noiseC2(q*vec2(65.,1.5))+.11*noiseC2(q*vec2(185.,6.));
      ${kind === 'plank' ? 'color*=.88+.11*rand2(floor(q*vec2(6.,.56)));' : ''}
    `
          : kind === 'steel'
            ? `
      color*=.75+.3*noiseC2(p.xz*1.4)+.1*noiseC2(vec2(p.y*80.,1.));
      color+=.1*pow(1.-abs(dot(n,normalize(cameraPosition-p))),3.);
    `
            : ''
    }
    diffuseColor.rgb=${kind === 'lit' ? 'color*1.27' : 'color*soft*vec3(1.,.989,.97)'};
    `,
        )
    }
  }
}
