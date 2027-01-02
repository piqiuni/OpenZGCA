// Car visuals v2: spec-driven exterior (color/wing/profile), detailed cockpit
// (layered dash, center stack, bolstered seats, visors, paddles), gloved hands
// on a wheel that now turns with the real steering angle, working mirror.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { buildRoadBody } from './carbody.js';

let _gltfLoader = null;
const _glbCache = new Map();
function gltfLoader() {
  if (!_gltfLoader) {
    const draco = new DRACOLoader();
    draco.setDecoderPath('/games-assets/drive/draco/');
    _gltfLoader = new GLTFLoader();
    _gltfLoader.setDRACOLoader(draco);
  }
  return _gltfLoader;
}
function loadGlbCached(src, cb, onErr) {
  if (_glbCache.has(src)) {
    const cached = _glbCache.get(src);
    if (cached.scene) { cb({ scene: cached.scene.clone(true) }); return; }
    cached.waiters.push(cb);
    if (onErr) cached.errors.push(onErr);
    return;
  }
  const entry = { scene: null, waiters: [cb], errors: onErr ? [onErr] : [] };
  _glbCache.set(src, entry);
  gltfLoader().load(src, g => {
    entry.scene = g.scene;
    for (const fn of entry.waiters) fn({ scene: g.scene.clone(true) });
    entry.waiters.length = 0;
    entry.errors.length = 0;
  }, undefined, err => {
    _glbCache.delete(src);
    for (const fn of entry.errors) fn?.(err);
    entry.waiters.length = 0;
    entry.errors.length = 0;
  });
}

// split a mesh into the half whose triangles lie on one side of x=0 (world),
// baked into world space and re-centred on `centre` — used to separate the
// left/right wheels that ship as a single axle mesh in the 911 model.
function halfMeshGeometry(mesh, sgn, centre, qFix) {
  const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
  const p = src.attributes.position, n = src.attributes.normal;
  const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  const pos = [], nor = [];
  for (let t = 0; t < p.count; t += 3) {
    let cx = 0;
    for (let k = 0; k < 3; k++) cx += v.fromBufferAttribute(p, t + k).applyMatrix4(mesh.matrixWorld).x;
    if ((cx / 3) * sgn <= 0.02) continue;
    for (let k = 0; k < 3; k++) {
      v.fromBufferAttribute(p, t + k).applyMatrix4(mesh.matrixWorld).sub(centre);
      if (qFix) v.applyQuaternion(qFix);
      pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, t + k).applyMatrix3(nm).normalize();
      if (qFix) v.applyQuaternion(qFix);
      nor.push(v.x, v.y, v.z);
    }
  }
  if (!pos.length) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return geo;
}

// true spin axis of a (possibly cambered/toed) wheel: the direction of least
// variance of the rim's vertices — smallest-eigenvector of their covariance,
// found by power-iterating (trace·I − C).
function wheelAxis(meshes, sgn, centre) {
  const v = new THREE.Vector3();
  const C = [0, 0, 0, 0, 0, 0];                      // xx, yy, zz, xy, xz, yz
  let cnt = 0;
  for (const mesh of meshes) {
    const p = mesh.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 3) {
      v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
      if (v.x * sgn <= 0.02) continue;
      v.sub(centre);
      C[0] += v.x * v.x; C[1] += v.y * v.y; C[2] += v.z * v.z;
      C[3] += v.x * v.y; C[4] += v.x * v.z; C[5] += v.y * v.z;
      cnt++;
    }
  }
  if (cnt < 24) return null;
  for (let i = 0; i < 6; i++) C[i] /= cnt;
  const tr = C[0] + C[1] + C[2];
  const B = [tr - C[0], -C[3], -C[4], -C[3], tr - C[1], -C[5], -C[4], -C[5], tr - C[2]];
  let a = new THREE.Vector3(1, 0.1, 0.1).normalize();
  for (let it = 0; it < 40; it++) {
    a.set(B[0] * a.x + B[1] * a.y + B[2] * a.z,
          B[3] * a.x + B[4] * a.y + B[5] * a.z,
          B[6] * a.x + B[7] * a.y + B[8] * a.z).normalize();
  }
  if (a.x < 0) a.negate();
  return a;
}

// ---- shared GLB exterior kit -------------------------------------------------
// Loads spec.visual.model and builds a DETACHED, physics-free kit:
//   { wrap, wheels: [4 × Group with userData.spin], wheelXFix, headlightMat }
// The wrap is pre-positioned so that a wheel group placed at the physics rest
// pose (attachY - restLen + 0.08) lines up with the model's arches. Used by
// CarVisual (mounted into the physics wheel groups) and by the multiplayer
// remote cars (mounted statically, spun from the network state).
export function buildExteriorKit(spec, cb, onErr) {
  const V = spec.visual, M = V.model, W = spec.wheels;
  const staticWheelY = W.attachY - W.restLen + 0.08;
  loadGlbCached(M.src, g => {
    const root = g.scene;
    const junk = [];
    root.traverse(o => { if (o.isLight || /^Hemi/.test(o.name || '')) junk.push(o); });
    junk.forEach(o => o.parent && o.parent.remove(o));

    // materials: paint recolour + headlight emissive hook + brake-light material + PBR interior tuning.
    let headlightMat = null, tailMat = null, shiftLedMat = null;
    const cTex = M.ferrariPBR ? carbonTexture() : null;
    const trimAccent = M.trimAccent ?? V.accent;
    root.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.userData.sharedGlb = true;
      const m = o.material;
      if (!m) return;
      const mn = m.name || '';
      const on = (o.name || '').toLowerCase();

      if (M.ferrariPBR) {
        if (mn === 'Body_Color') {
          o.material = new THREE.MeshPhysicalMaterial({
            name: mn, color: V.color, metalness: 0.42, roughness: 0.22,
            clearcoat: 1.0, clearcoatRoughness: 0.05, envMapIntensity: 1.15,
          });
          return;
        }
        if (mn === 'Glass_Gray') {
          o.material = new THREE.MeshPhysicalMaterial({
            name: mn, color: 0xa2c8e0, transparent: true, opacity: 0.085,
            roughness: 0.06, metalness: 0.12, depthWrite: false, side: THREE.DoubleSide,
          });
          return;
        }
        if (mn === 'Leather') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x1a1d24, roughness: 0.80, metalness: 0.05 });
          return;
        }
        if (mn === 'Leather_red') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: trimAccent, roughness: 0.62, metalness: 0.08 });
          return;
        }
        if (mn === 'Interior_dark') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x15181f, roughness: 0.86, metalness: 0.08 });
          return;
        }
        if (mn === 'Interior_light') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x262b34, roughness: 0.72, metalness: 0.14 });
          return;
        }
        if (mn === 'Carbon_Fiber') {
          o.material = new THREE.MeshStandardMaterial({
            name: mn, map: cTex, color: 0x525b68, roughness: 0.36, metalness: 0.38,
          });
          return;
        }
        if (mn === 'Carpet') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x101216, roughness: 0.95 });
          return;
        }
        if (mn === 'plastic_gray') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x20242c, roughness: 0.56, metalness: 0.22 });
          return;
        }
        if (mn === 'metal_gray') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x9aa4b2, roughness: 0.28, metalness: 0.86 });
          return;
        }
        if (mn === 'metal_chrome') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0xd4dce6, roughness: 0.16, metalness: 0.94 });
          return;
        }
        if (mn === 'Ferrari_Yellow') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0xf4c414, roughness: 0.32, metalness: 0.16 });
          return;
        }
        if (mn === 'Tires') {
          o.material = new THREE.MeshStandardMaterial({ name: mn, color: 0x15171b, roughness: 0.90 });
          return;
        }
        if (mn === 'Taillight_Glass') {
          const tm = new THREE.MeshStandardMaterial({
            name: mn, color: 0x8b0c12, emissive: 0xff1a1a, emissiveIntensity: 0.25, roughness: 0.22,
          });
          o.material = tm; tailMat = tm;
          return;
        }
        if (mn === 'Projector_Glass') {
          const hm = new THREE.MeshStandardMaterial({
            name: mn, color: 0xe8eef6, emissive: 0xdbeafe, emissiveIntensity: 0.55, roughness: 0.18,
          });
          o.material = hm; headlightMat = hm;
          return;
        }
        if (mn === 'Turn_Signal_LED') {
          const lm = new THREE.MeshStandardMaterial({
            name: mn, color: 0xef4444, emissive: 0xef4444, emissiveIntensity: 0.45, roughness: 0.28,
          });
          o.material = lm;
          if (on.includes('steering')) shiftLedMat = lm;
          return;
        }
        return;
      }

      if (M.tail && mn === M.tail) {
        m.transparent = false;            // solid lens (transmission would drop it below)
        m.transmission = 0;
        m.emissive = new THREE.Color(0xff1a1a);
        m.emissiveIntensity = 0.12;
        tailMat = m;
        return;
      }
      if (M.tailNode && o.name.includes(M.tailNode) && !tailMat) {
        const c = m.clone();
        c.emissive = new THREE.Color(0xffffff);
        c.emissiveMap = c.map || null;    // lens pixels are red in the map
        c.emissiveIntensity = 0;
        o.material = c;
        tailMat = c;
        return;
      }
      // Fix z-fighting on coplanar glowing digital dash/HVAC screens (e.g., Elantra N)
      if (M.emissiveFix && on.includes('emmessive')) {
        m.polygonOffset = true;
        m.polygonOffsetFactor = -4;
        m.polygonOffsetUnits = -4;
        o.renderOrder = 2;
        o.position.z -= 0.00008; // 8mm toward driver in 1/100 FBX model space clears dash bezel cleanly
      }
      // Real-interior cars keep windshield/windows crystal clear so you see cleanly from driver seat
      if (m.transmission > 0 || (M.hasRealInterior && mn.toLowerCase().includes('window') && !mn.toLowerCase().includes('red'))) {
        if (M.hasRealInterior) {
          o.material = new THREE.MeshPhysicalMaterial({
            name: mn, color: 0x9ec4de, transparent: true, opacity: 0.08,
            roughness: 0.06, metalness: 0.12, depthWrite: false, side: THREE.DoubleSide,
          });
        } else {
          o.material = new THREE.MeshStandardMaterial({
            name: mn, color: 0x10151c, metalness: 0.5, roughness: 0.12,
            envMapIntensity: 1.2,
          });
        }
        return;
      }
      if (mn === M.paint) {
        m.color.set(V.color);
        m.clearcoat = 1.0; m.clearcoatRoughness = 0.06; m.envMapIntensity = 1.1;
      }
      if (mn === (M.lights || 'lights')) {
        headlightMat = m;
        m.emissiveIntensity = 0.5;
      }
    });

    const wrap = new THREE.Group();
    if (M.flipY !== false) wrap.rotation.y = Math.PI; // model +z forward -> game -z forward
    if (M.scale) wrap.scale.setScalar(M.scale);  // fbx exports often land at 1/100
    wrap.add(root);
    wrap.updateWorldMatrix(true, true);

    const wheels = [null, null, null, null];     // FL, FR, RL, RR
    const wheelXFix = [];
    const wheelScale = W.radius / (M.wheelR || W.radius);
    const newWheel = (wi) => {
      const wg = new THREE.Group();
      const spin = new THREE.Group();
      wg.add(spin);
      wg.userData.spin = spin;
      wg.scale.setScalar(wheelScale);
      wheels[wi] = wg;
      return { wg, spin };
    };

    if (M.wheelList) {
      // Clean per-wheel Group nodes (e.g., Ferrari 458 wheel_fl/fr/rl/rr):
      // tire/rim/nuts/centre spin while brake caliper remains stationary!
      M.wheelList.forEach((wName, wi) => {
        const wNode = root.getObjectByName(wName);
        if (!wNode) return;
        const pivot = wNode.getWorldPosition(new THREE.Vector3());
        wheelXFix[wi] = pivot.x;
        const { wg, spin } = newWheel(wi);
        wNode.traverse(o => {
          if (!o.isMesh) return;
          const geo = o.geometry.clone();
          geo.applyMatrix4(o.matrixWorld);
          geo.translate(-pivot.x, -pivot.y, -pivot.z);
          const part = new THREE.Mesh(geo, o.material);
          part.castShadow = true;
          const isBrake = (o.name || '').toLowerCase().includes('brake');
          (isBrake ? wg : spin).add(part);
        });
        wNode.visible = false;
      });
    } else if (M.wheelTag) {
      // per-corner wheel nodes: each wheel mesh pivoted at its own centre with
      // the corner placement lost in conversion. Bake the world transform; the
      // whole wheel spins; calipers ride the non-spinning group (their vertices
      // are already wheel-centre-relative).
      const bake = (mesh) => {
        const geo = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone());
        geo.applyMatrix4(mesh.matrixWorld);
        const pivot = mesh.getWorldPosition(new THREE.Vector3());
        geo.translate(-pivot.x, -pivot.y, -pivot.z);
        return geo;
      };
      for (const [tag, wi] of Object.entries(M.wheelNodes || { LF: 0, RF: 1, LR: 2, RR: 3 })) {
        const { wg, spin } = newWheel(wi);
        root.traverse(o => {
          if (!o.isMesh || !o.name) return;
          const isWheel = o.name.includes(M.wheelTag + tag);
          const isCal = M.caliperTag && o.name.includes(M.caliperTag + tag);
          if (!isWheel && !isCal) return;
          const part = new THREE.Mesh(bake(o), o.material);
          part.castShadow = true;
          (isWheel ? spin : wg).add(part);
          o.visible = false;
        });
      }
    } else {
      // axle nodes: each axle ships as ONE mesh containing both wheels — split
      // by world-x sign (model space AFTER the flip), re-centre.
      for (const [nodeName, base] of [[M.axleFront, 0], [M.axleRear, 2]]) {
        const node = root.getObjectByName(nodeName);
        if (!node) continue;
        const parts = node.children.filter(c => c.isMesh);
        for (const sgn of [-1, 1]) {
          // wheel centre from the round parts only (the off-axis caliper would bias it)
          const box = new THREE.Box3(); const v = new THREE.Vector3();
          const roundParts = parts.filter(m => m.material.name !== M.caliper);
          for (const mesh of roundParts) {
            const p = mesh.geometry.attributes.position;
            for (let i = 0; i < p.count; i++) {
              v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
              if (v.x * sgn > 0.02) box.expandByPoint(v);
            }
          }
          if (box.isEmpty()) continue;
          const centre = box.getCenter(new THREE.Vector3());
          // the model bakes camber/toe into the wheels — spinning around raw x
          // wobbles. Fit the TRUE axle axis from the rim and align it to x.
          const rimParts = parts.filter(m => (M.spin || ['silver']).includes(m.material.name));
          const axis = wheelAxis(rimParts.length ? rimParts : roundParts, sgn, centre);
          const qFix = axis ? new THREE.Quaternion().setFromUnitVectors(axis, new THREE.Vector3(1, 0, 0)) : null;
          const wi = base + (sgn < 0 ? 0 : 1);   // wheel order: FL, FR, RL, RR
          // visual wheel x follows the MODEL's fenders (physics track is wider —
          // wheels poking out of the arches read broken; 10 cm is imperceptible)
          wheelXFix[wi] = centre.x;
          const { wg, spin } = newWheel(wi);
          for (const mesh of parts) {
            const geo = halfMeshGeometry(mesh, sgn, centre, qFix);
            if (!geo) continue;
            const part = new THREE.Mesh(geo, mesh.material);
            part.castShadow = true;
            // ONLY the rim spins. The tyre bakes a parked contact flat-spot and
            // the 'plastic' prim has non-round wheel-tub bits — spinning either
            // reads lumpy; symmetric black parts look identical static.
            const spins = (M.spin || ['silver']).includes(mesh.material.name);
            (spins ? spin : wg).add(part);
          }
        }
        node.visible = false;
      }
    }

    // body placement: align wheel centres to the physics rest pose
    wrap.position.set(0, staticWheelY - M.wheelY, M.dz || 0);
    const steeringNode = M.steeringNode ? root.getObjectByName(M.steeringNode) : null;
    if (steeringNode) {
      steeringNode.userData.baseQuat = steeringNode.quaternion.clone();
    }
    cb({ wrap, wheels, wheelXFix, headlightMat, tailMat, shiftLedMat, steeringNode, staticWheelY });
  });
}

// Procedural high-detail carbon-fiber weave & perforated Alcantara textures (cached once)
let _carbonTex = null, _alcantaraTex = null;
function carbonTexture() {
  if (_carbonTex) return _carbonTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#15181e'; g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const even = ((x + y) / 8) % 2 === 0;
      const grad = g.createLinearGradient(x, y, x + 8, y + 8);
      grad.addColorStop(0, even ? '#262b34' : '#181c22');
      grad.addColorStop(0.5, even ? '#363c48' : '#242932');
      grad.addColorStop(1, even ? '#1c2028' : '#13161b');
      g.fillStyle = grad;
      g.fillRect(x, y, 7, 7);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(14, 5);
  return (_carbonTex = t);
}
function alcantaraTexture() {
  if (_alcantaraTex) return _alcantaraTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#1c1f25'; g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 1600; i++) {
    const v = 22 + ((i * 73) % 18);
    g.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    g.fillRect((i * 37) % 128, (i * 59) % 128, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 8);
  return (_alcantaraTex = t);
}

function dialTexture(label, maxVal, major, redFrom) {
  const S = 512;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d');
  const cx = S / 2, cy = S / 2;
  // Brushed dark motorsport dial face
  const bg = g.createRadialGradient(cx, cy, 18, cx, cy, S / 2);
  bg.addColorStop(0, '#1c2028');
  bg.addColorStop(0.75, '#0e1116');
  bg.addColorStop(1, '#080a0e');
  g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, S / 2, 0, 7); g.fill();
  g.strokeStyle = '#3a4250'; g.lineWidth = 10;
  g.beginPath(); g.arc(cx, cy, S / 2 - 7, 0, 7); g.stroke();
  // Subtle inner metallic ring
  g.strokeStyle = 'rgba(255,255,255,0.08)'; g.lineWidth = 3;
  g.beginPath(); g.arc(cx, cy, S / 2 - 86, 0, 7); g.stroke();

  const a0 = Math.PI * 210 / 180, a1 = -Math.PI * 30 / 180;
  const totalTicks = (maxVal / major) * 5;
  for (let i = 0; i <= totalTicks; i++) {
    const f = i / totalTicks;
    const a = a0 + (a1 - a0) * f;
    const val = f * maxVal;
    const isMajor = i % 5 === 0;
    const inRed = redFrom != null && val >= redFrom;
    g.strokeStyle = inRed ? '#ef4444' : isMajor ? '#f1f5f9' : '#64748b';
    g.lineWidth = isMajor ? 7 : 3;
    const r1 = S / 2 - 22, r2 = isMajor ? S / 2 - 58 : S / 2 - 40;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * r1, cy - Math.sin(a) * r1);
    g.lineTo(cx + Math.cos(a) * r2, cy - Math.sin(a) * r2);
    g.stroke();
    if (isMajor) {
      g.fillStyle = inRed ? '#f87171' : '#e2e8f0';
      g.font = 'bold 42px system-ui, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const rt = S / 2 - 96;
      g.fillText(String(Math.round(val)), cx + Math.cos(a) * rt, cy - Math.sin(a) * rt);
    }
  }
  // Redline glow arc
  if (redFrom != null) {
    const fStart = redFrom / maxVal;
    const rA0 = -(a0 + (a1 - a0) * fStart), rA1 = -a1;
    g.strokeStyle = 'rgba(239,68,68,0.65)'; g.lineWidth = 10;
    g.beginPath(); g.arc(cx, cy, S / 2 - 18, rA0, rA1); g.stroke();
  }
  g.fillStyle = '#94a3b8'; g.font = '600 28px system-ui, Arial'; g.textAlign = 'center';
  g.fillText(label, cx, cy + 96);
  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = 4;
  return tex;
}

function screenTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, 256);
  bg.addColorStop(0, '#0b1220'); bg.addColorStop(1, '#060a12');
  g.fillStyle = bg; g.fillRect(0, 0, 512, 256);
  g.strokeStyle = '#1e3a5f'; g.lineWidth = 4; g.strokeRect(6, 6, 500, 244);
  // Header bar
  g.fillStyle = '#101d32'; g.fillRect(8, 8, 496, 42);
  g.fillStyle = '#38bdf8'; g.font = 'bold 20px system-ui, Arial';
  g.fillText('ZGCA GP  ·  中关村学院环校赛道', 20, 35);
  g.fillStyle = '#4ade80'; g.font = 'bold 18px monospace';
  g.fillText('SPORT+', 420, 35);
  // ZGCA circuit silhouette + live telemetry bars
  g.strokeStyle = '#38bdf8'; g.lineWidth = 7;
  g.beginPath();
  g.moveTo(64, 198); g.lineTo(256, 198); g.bezierCurveTo(324, 198, 320, 108, 258, 92);
  g.lineTo(132, 82); g.bezierCurveTo(54, 78, 36, 170, 64, 198);
  g.stroke();
  g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(130, 198, 9, 0, 7); g.fill();
  // Right-hand telemetry widgets
  g.fillStyle = '#94a3b8'; g.font = 'bold 16px monospace';
  g.fillText('TIRE GRIP   100%', 336, 98);
  g.fillText('OIL TEMP    92°C', 336, 134);
  g.fillText('AERO DRS   READY', 336, 170);
  g.fillStyle = '#38bdf8'; g.fillRect(336, 196, 140, 10);
  return new THREE.CanvasTexture(c);
}

export class CarVisual {
  constructor(scene, renderer, spec) {
    this.scene = scene;
    this.renderer = renderer;
    this.spec = spec;
    this.root = new THREE.Group();
    scene.add(this.root);

    this.cockpit = new THREE.Group();
    this.realCockpit = new THREE.Group(); // holds dedicated GLB interior (e.g. 911 GT3 RS) or live GLB cockpit instruments
    this.exterior = new THREE.Group();
    this.root.add(this.cockpit, this.realCockpit, this.exterior);

    this.type = (spec.visual && spec.visual.type) || 'road';
    const M = spec.visual && spec.visual.model;
    const W = spec.wheels;
    const staticWheelY = W ? (W.attachY - W.restLen + 0.08) : 0;
    const cm = M && (M.hasRealInterior ? M : M.cockpitModel);
    this._usesExteriorAsCockpit = Boolean(M && M.hasRealInterior);
    this._hasSeparateGlbCockpit = Boolean(M && !M.hasRealInterior && M.cockpitModel);
    this._hasRealGlbInterior = this._usesExteriorAsCockpit || this._hasSeparateGlbCockpit;

    // eye position must be known before the cockpit builds (open cars place the
    // wheel/cluster relative to it; real GLB interior cars align to the GLB driver's seat)
    if (cm && cm.interiorEye) {
      const yOff = staticWheelY - cm.wheelY;
      this.eyeLocal = new THREE.Vector3(cm.interiorEye[0], cm.interiorEye[1] + yOff, cm.interiorEye[2] + (cm.dz || 0));
    } else {
      this.eyeLocal = this.type === 'kart' ? new THREE.Vector3(0, 0.52, 0.10)
                    : this.type === 'formula' ? new THREE.Vector3(0, 0.62, 0.30)
                    : new THREE.Vector3(-0.37, 0.855, -0.06);
    }
    this._glbSteeringNode = null;
    this._glbShiftLedMat = null;
    this._glbNeedleTach = null;
    this._glbDigTex = null;
    this._glbDigCanvas = null;

    if (this.type === 'kart') this._buildKart();
    else if (this.type === 'formula') this._buildFormula();
    else this._buildExterior();
    this._buildCockpit();
    if (cm) this._buildRealInteriorInstruments(cm, staticWheelY);
    if (this._hasSeparateGlbCockpit) this._buildSeparateGlbCockpit(M.cockpitModel, staticWheelY);

    this.mirrorRT = new THREE.WebGLRenderTarget(320, 96);
    this.mirrorCam = new THREE.PerspectiveCamera(26, 320 / 96, 0.5, 400);
    this.mirrorMat.map = this.mirrorRT.texture;
    this.mirrorMat.map.repeat.x = -1;
    this.mirrorMat.map.offset.x = 1;
    this.mirrorMat.needsUpdate = true;
    if (this._realMirrorMat) {
      this._realMirrorMat.map = this.mirrorRT.texture;
      this._realMirrorMat.needsUpdate = true;
    }

    this.mode = 0;

    // headlights (night): two spots casting a pool down the road
    this.headlights = [];
    for (const sgn of [-1, 1]) {
      const spot = new THREE.SpotLight(0xfff0d0, 0, 170, 0.46, 0.55, 1.5);
      spot.position.set(sgn * 0.62, 0.05, -2.0);
      spot.target.position.set(sgn * 1.4, -1.6, -42);
      spot.visible = false;
      this.root.add(spot, spot.target);
      this.headlights.push(spot);
    }
    this._headlightMat = null;          // set in _buildExterior
  }

  setHeadlights(on) {
    for (const s of this.headlights) { s.visible = on; s.intensity = on ? 380 : 0; }
    if (this._headlightMat) this._headlightMat.emissiveIntensity = on ? 3.2 : 0.5;
  }

  dispose() {
    this._modelDead = true;              // late async GLB load must not attach
    this.scene.remove(this.root);
    this.root.traverse(o => {
      if (o.userData && o.userData.sharedGlb) return; // keep cached GLB geometries/materials intact across car switches
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          if (m.map && m.map !== _carbonTex && m.map !== _alcantaraTex && m.map !== this.mirrorRT.texture) m.map.dispose();
          m.dispose();
        }
      }
    });
    this.mirrorRT.dispose();
  }

  // ---------------------------------------------------------------- exterior
  _buildExterior() {
    const V = this.spec.visual;
    if (V.model) { this._buildModelExterior(); return; } // real GLB cars (911.glb / ferrari.glb)
    if (V.body) { this._buildLoftExterior(); return; }   // loft-surfaced cars (carbody.js)
    this._buildProceduralExterior();
  }

  _buildProceduralExterior() {
    const V = this.spec.visual;
    const paint = new THREE.MeshPhysicalMaterial({
      color: V.color, metalness: 0.32, roughness: 0.38,
      clearcoat: 1.0, clearcoatRoughness: 0.1, envMapIntensity: 0.8,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x0c1117, metalness: 0.4, roughness: 0.15,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.6 });

    const roofY = V.roofY, rearY = V.rearY;
    const prof = [
      [-2.15, -0.30], [-2.15, 0.00], [-1.80, 0.09], [-0.90, 0.17],
      [-0.32, roofY - 0.04], [0.50, roofY], [1.20, rearY + 0.08], [1.90, rearY],
      [2.13, rearY - 0.04], [2.13, -0.30],
    ];
    const shape = new THREE.Shape();
    shape.moveTo(prof[0][0], prof[0][1]);
    for (let i = 1; i < prof.length; i++) shape.lineTo(prof[i][0], prof[i][1]);
    shape.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(shape, {
      depth: 1.46, bevelEnabled: true, bevelThickness: 0.07, bevelSize: 0.07, bevelSegments: 2,
    });
    bodyGeo.translate(0, 0, -0.73);
    // Round the flat extruded roof: above the beltline, crown the section into an
    // arch (drop the width edges) and pull the greenhouse in (tumblehome). Done in
    // the extrude frame (x=fore/aft, y=up, z=±half-width) before the rotateY swap.
    const crownRoof = (geo) => {
      const beltline = 0.17, halfW = 0.73, CROWN = 0.12, TUMBLE = 0.18;
      const p = geo.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i), z = p.getZ(i);
        const t = Math.min(1, Math.max(0, (y - beltline) / (roofY - beltline)));
        if (t <= 0) continue;
        const zr = Math.min(1, Math.abs(z) / halfW);
        p.setY(i, y - t * zr * zr * CROWN);   // arch the roof crown
        p.setZ(i, z * (1 - t * TUMBLE));       // narrow the greenhouse toward the top
      }
      geo.computeVertexNormals();
    };
    crownRoof(bodyGeo);
    bodyGeo.rotateY(-Math.PI / 2);
    const body = new THREE.Mesh(bodyGeo, paint);
    body.castShadow = true;
    this.exterior.add(body);

    const gTop = roofY - 0.015;
    const gProf = [[-0.84, 0.18], [-0.30, gTop - 0.04], [0.48, gTop],
      [1.16, rearY + 0.07], [0.9, 0.30], [-0.5, 0.22]];
    const gShape = new THREE.Shape();
    gShape.moveTo(gProf[0][0], gProf[0][1]);
    for (let i = 1; i < gProf.length; i++) gShape.lineTo(gProf[i][0], gProf[i][1]);
    gShape.closePath();
    const glassGeo = new THREE.ExtrudeGeometry(gShape, { depth: 1.40, bevelEnabled: false });
    glassGeo.translate(0, 0.02, -0.70);
    crownRoof(glassGeo);                        // follow the roof crown + tumblehome
    glassGeo.rotateY(-Math.PI / 2);
    this.exterior.add(new THREE.Mesh(glassGeo, glassMat));

    const grille = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.24, 0.06), darkMat);
    grille.position.set(0, -0.10, -2.16);
    this.exterior.add(grille);
    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xdddddd, emissive: 0xb0c4d8, emissiveIntensity: 0.5, roughness: 0.3,
    });
    this._headlightMat = lightMat;
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x55060a, emissive: 0x990a10, emissiveIntensity: 0.7, roughness: 0.3,
    });
    for (const sgn of [-1, 1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.09, 0.05), lightMat);
      hl.position.set(sgn * 0.62, 0.04, -2.17);
      this.exterior.add(hl);
      const mir = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.18), paint);
      mir.position.set(sgn * 0.88, 0.30, -0.62);
      this.exterior.add(mir);
      const accent = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.05, 3.4),
        new THREE.MeshStandardMaterial({ color: V.accent, roughness: 0.4 }));
      accent.position.set(sgn * 0.845, -0.245, 0);
      this.exterior.add(accent);
    }
    const tail = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.07, 0.04), tailMat);
    tail.position.set(0, rearY - 0.20, 2.16);
    this.exterior.add(tail);
    this._tailMat = tailMat; this._tailLo = 0.7; this._tailHi = 2.4;   // brake light

    // ---- completion details: arches, splitter, diffuser, rockers, exhaust, fin
    const W = this.spec.wheels;
    const archGeo = new THREE.TorusGeometry(W.radius + 0.09, 0.045, 6, 10, Math.PI);
    for (const [sx, wz] of [[-1, W.fz], [1, W.fz], [-1, W.rz], [1, W.rz]]) {
      const arch = new THREE.Mesh(archGeo, darkMat);
      arch.position.set(sx * (W.htF + 0.10), -0.06, wz);
      arch.rotation.y = Math.PI / 2;
      this.exterior.add(arch);
    }
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.035, 0.22), darkMat);
    splitter.position.set(0, -0.325, -2.12);
    this.exterior.add(splitter);
    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.09, 0.28), darkMat);
    diffuser.position.set(0, -0.295, 2.04);
    diffuser.rotation.x = -0.18;
    this.exterior.add(diffuser);
    for (const fx of [-0.4, 0, 0.4]) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.10, 0.26), darkMat);
      fin.position.set(fx, -0.30, 2.05);
      fin.rotation.x = -0.18;
      this.exterior.add(fin);
    }
    for (const sgn of [-1, 1]) {
      const rocker = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 2.35), darkMat);
      rocker.position.set(sgn * 0.80, -0.315, 0.05);
      this.exterior.add(rocker);
    }
    // exhaust: GT3 = center dual, hatch = side dual
    const pipeMat = new THREE.MeshStandardMaterial({ color: 0x8a8f96, metalness: 0.9, roughness: 0.3 });
    const pipeGeo = new THREE.CylinderGeometry(0.045, 0.05, 0.10, 10);
    pipeGeo.rotateX(Math.PI / 2);
    const pipeXs = V.wing === 'gt' ? [-0.10, 0.10] : [-0.56, 0.56];
    for (const px of pipeXs) {
      const pipe = new THREE.Mesh(pipeGeo, pipeMat);
      pipe.position.set(px, -0.22, 2.14);
      this.exterior.add(pipe);
    }
    const fin2 = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.055, 0.16), darkMat);
    fin2.position.set(0, roofY + 0.085, 0.85);   // shark-fin antenna
    this.exterior.add(fin2);

    if (V.wing === 'gt') {
      // swan-neck GT wing
      const plank = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.030, 0.34), darkMat);
      plank.position.set(0, rearY + 0.34, 1.90);
      plank.rotation.x = -0.10;
      plank.castShadow = true;
      this.exterior.add(plank);
      for (const sgn of [-1, 1]) {
        const neck = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.30, 0.16), darkMat);
        neck.position.set(sgn * 0.45, rearY + 0.20, 1.84);
        neck.rotation.x = 0.25;
        this.exterior.add(neck);
      }
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.10, 0.015), darkMat);
      plate.position.set(0.71 - 0.0, rearY + 0.30, 1.90);
      // endplates
      for (const sgn of [-1, 1]) {
        const ep = plate.clone();
        ep.position.set(sgn * 0.71, rearY + 0.345, 1.90);
        ep.rotation.x = -0.10;
        ep.scale.set(0.06 / 0.26, 1, 22);
        this.exterior.add(ep);
      }
    } else {
      const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.30, 0.035, 0.30), paint);
      spoiler.position.set(0, rearY + 0.14, 1.95);
      spoiler.castShadow = true;
      this.exterior.add(spoiler);
      for (const sgn of [-1, 1]) {
        const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.16), darkMat);
        strut.position.set(sgn * 0.5, rearY + 0.06, 1.98);
        this.exterior.add(strut);
      }
    }

    this._buildWheels(0.26);
  }

  // ---- real GLB exterior (spec.visual.model) ---------------------------------
  // Loads the kit async (placeholder wheels drive immediately) and mounts the
  // detached wheel groups into the physics wheel groups.
  _buildModelExterior() {
    this._buildWheels(0.30);                       // physics-driven placeholders
    buildExteriorKit(this.spec, kit => {
      if (this._modelDead) return;
      if (kit.wheelXFix.length) this._wheelXFix = kit.wheelXFix;
      if (kit.headlightMat) this._headlightMat = kit.headlightMat;
      if (kit.tailMat) {
        this._tailMat = kit.tailMat;
        this._tailLo = kit.tailMat.emissiveIntensity;   // resting glow set by the kit
        this._tailHi = 2.6;
      }
      kit.wheels.forEach((wg, i) => {
        if (!wg) return;
        const grp = this.wheelMeshes[i];
        grp.clear();
        grp.add(wg);
        grp.userData.spin = wg.userData.spin;      // update() drives the spin sub-group
      });
      if (kit.steeringNode) this._glbSteeringNode = kit.steeringNode;
      if (kit.shiftLedMat) this._glbShiftLedMat = kit.shiftLedMat;
      this.exterior.add(kit.wrap);
      this._model = kit.wrap;
      this.setCameraMode(this.mode);
    }, () => {
      if (this._modelDead) return;
      this.exterior.clear();
      if (this.spec.visual.body) this._buildLoftExterior();
      else this._buildProceduralExterior();
      if (this._usesExteriorAsCockpit) {
        this._usesExteriorAsCockpit = false;
        this._hasRealGlbInterior = false;
        this.eyeLocal.set(-0.37, 0.855, -0.06);
      }
      this.setCameraMode(this.mode);
    });
  }

  // ---- live instruments mounted cleanly onto real GLB interior (mirror + tach/OLED)
  _buildRealInteriorInstruments(cm, staticWheelY) {
    const yOff = staticWheelY - cm.wheelY;
    const zOff = cm.dz || 0;
    this._realMirrorMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    if (cm.liveMirror) {
      const lm = cm.liveMirror;
      const w = lm.size[0], h = lm.size[1], r = Math.min(w, h) * 0.28;
      const hw = w * 0.5, hh = h * 0.5;
      const sh = new THREE.Shape();
      sh.moveTo(-hw + r, -hh); sh.lineTo(hw - r, -hh); sh.quadraticCurveTo(hw, -hh, hw, -hh + r);
      sh.lineTo(hw, hh - r); sh.quadraticCurveTo(hw, hh, hw - r, hh);
      sh.lineTo(-hw + r, hh); sh.quadraticCurveTo(-hw, hh, -hw, hh - r);
      sh.lineTo(-hw, -hh + r); sh.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
      const geo = new THREE.ShapeGeometry(sh, 6);
      // Normalize UVs cleanly to [0..1] so mirrorRT maps full-frame without distortion
      const uv = geo.attributes.uv, pos = geo.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        uv.setXY(i, (pos.getX(i) + hw) / w, (pos.getY(i) + hh) / h);
      }
      const mir = new THREE.Mesh(geo, this._realMirrorMat);
      mir.position.set(lm.pos[0], lm.pos[1] + yOff, lm.pos[2] + zOff);
      mir.rotation.set(lm.rotX || 0, lm.rotY || 0, 0);
      mir.renderOrder = 3;
      this.realCockpit.add(mir);
    }
    // Subtle soft cabin fill light so real leather/carbon/stitched interiors stay crisp in dusk & night lighting
    const cabinLight = new THREE.PointLight(0xeef4ff, 0.35, 2.8, 1.5);
    cabinLight.position.set(-0.18, 1.05 + yOff, -0.08 + zOff);
    this.realCockpit.add(cabinLight);
    this._cabinLight = cabinLight;
    if (cm.liveTach) {
      const lt = cm.liveTach;
      const grp = new THREE.Group();
      grp.position.set(lt.pos[0], lt.pos[1] + yOff, lt.pos[2] + zOff);
      grp.rotation.x = lt.rotX || 0;
      const r = lt.radius;
      // Yellow Ferrari / GT3 center tachometer dial face + live needle + gear readout
      const c = document.createElement('canvas'); c.width = c.height = 256;
      const g = c.getContext('2d');
      const cx = 128, cy = 128;
      const bg = g.createRadialGradient(cx, cy, 10, cx, cy, 126);
      bg.addColorStop(0, '#f9d423'); bg.addColorStop(0.82, '#eab308'); bg.addColorStop(1, '#b45309');
      g.fillStyle = bg; g.beginPath(); g.arc(cx, cy, 124, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#1f2937'; g.lineWidth = 6; g.beginPath(); g.arc(cx, cy, 121, 0, Math.PI * 2); g.stroke();
      const a0 = Math.PI * 210 / 180, a1 = -Math.PI * 30 / 180;
      const maxVal = this.spec.dialMax || 10, redFrom = this.spec.dialRed || 9;
      for (let i = 0; i <= maxVal * 5; i++) {
        const f = i / (maxVal * 5), a = a0 + (a1 - a0) * f, v = f * maxVal, maj = i % 5 === 0;
        const red = v >= redFrom;
        g.strokeStyle = red ? '#dc2626' : '#111827';
        g.lineWidth = maj ? 5 : 2;
        const r1 = 114, r2 = maj ? 94 : 104;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r1, cy - Math.sin(a) * r1);
        g.lineTo(cx + Math.cos(a) * r2, cy - Math.sin(a) * r2);
        g.stroke();
        if (maj) {
          g.fillStyle = red ? '#b91c1c' : '#111827';
          g.font = 'bold 24px system-ui, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
          g.fillText(String(Math.round(v)), cx + Math.cos(a) * 74, cy - Math.sin(a) * 74);
        }
      }
      g.fillStyle = '#111827'; g.font = 'bold 14px system-ui'; g.textAlign = 'center';
      g.fillText('RPM ×1000', cx, cy + 58);
      const faceTex = new THREE.CanvasTexture(c);
      const face = new THREE.Mesh(new THREE.CircleGeometry(r, 32), new THREE.MeshBasicMaterial({ map: faceTex }));
      const needle = new THREE.Mesh(new THREE.BoxGeometry(0.0032, r * 0.84, 0.002), new THREE.MeshBasicMaterial({ color: 0xdc2626 }));
      needle.geometry.translate(0, r * 0.34, 0);
      needle.position.z = 0.002;
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.0085, 16), new THREE.MeshStandardMaterial({ color: 0x181b20, metalness: 0.6, roughness: 0.3 }));
      cap.position.z = 0.003;
      grp.add(face, needle, cap);
      this._glbNeedleTach = needle;
      this.realCockpit.add(grp);
    }
    if (cm.liveOled) {
      const lo = cm.liveOled;
      this._glbDigCanvas = document.createElement('canvas');
      this._glbDigCanvas.width = 160; this._glbDigCanvas.height = 128;
      this._glbDigTex = new THREE.CanvasTexture(this._glbDigCanvas);
      const oled = new THREE.Mesh(new THREE.PlaneGeometry(lo.size[0], lo.size[1]),
        new THREE.MeshBasicMaterial({ map: this._glbDigTex, transparent: true }));
      oled.position.set(lo.pos[0], lo.pos[1] + yOff, lo.pos[2] + zOff);
      oled.rotation.x = lo.rotX || 0;
      oled.renderOrder = 3;
      this.realCockpit.add(oled);
    }
  }

  // ---- dedicated real GLB interior for exterior-only shells (e.g. 911 GT3 RS)
  _buildSeparateGlbCockpit(cm, staticWheelY) {
    const fakeSpec = {
      wheels: this.spec.wheels,
      visual: { color: this.spec.visual.color, accent: cm.trimAccent ?? this.spec.visual.accent, model: cm },
    };
    buildExteriorKit(fakeSpec, kit => {
      if (this._modelDead) return;
      if (kit.steeringNode) this._glbSteeringNode = kit.steeringNode;
      if (kit.shiftLedMat) this._glbShiftLedMat = kit.shiftLedMat;
      // Hide wheels on the cockpit-only shell (wheels are driven on the exterior kit)
      kit.wrap.traverse(o => {
        if (o.name && /^wheel_(fl|fr|rl|rr)$/.test(o.name)) o.visible = false;
      });
      this._separateCockpitWrap = kit.wrap;
      this.realCockpit.add(kit.wrap);
      this.setCameraMode(this.mode);
    }, () => {
      if (this._modelDead) return;
      this._hasSeparateGlbCockpit = false;
      this._hasRealGlbInterior = Boolean(this._usesExteriorAsCockpit);
      if (!this._hasRealGlbInterior) this.eyeLocal.set(-0.37, 0.855, -0.06);
      this.setCameraMode(this.mode);
    });
  }

  // ---- loft-surfaced exterior (carbody.js) — cars with spec.visual.body ------
  _buildLoftExterior() {
    const V = this.spec.visual;
    const B = { ...V.body };
    // fender humps from data -> closure
    if (B.humpsAt) { const H = B.humpsAt; B.humps = z => H.reduce((s, h) => s + h.h * Math.exp(-(((z - h.z) / h.s) ** 2)), 0); }
    const paint = new THREE.MeshPhysicalMaterial({
      color: V.color, metalness: 0.28, roughness: 0.32,
      clearcoat: 1.0, clearcoatRoughness: 0.08, envMapIntensity: 1.0,
    });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x10151c, metalness: 0.55, roughness: 0.12, envMapIntensity: 1.2,
    });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.62 });
    this.exterior.add(buildRoadBody(B, { paint, glass: glassMat, dark: darkMat }));

    // ---- lights -------------------------------------------------------------
    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xe8eef4, emissive: 0xb0c4d8, emissiveIntensity: 0.5, roughness: 0.25,
    });
    this._headlightMat = lightMat;
    for (const sgn of [-1, 1]) {                       // oval lamps on the fender front
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.115, 18, 12), lightMat);
      hl.scale.set(1.0, 0.78, 0.5);
      hl.position.set(sgn * B.lampX, B.lampY, B.z0 + 0.10);
      this.exterior.add(hl);
    }
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x420508, emissive: 0xcc0a12, emissiveIntensity: 0.9, roughness: 0.3,
    });
    const bar = new THREE.Mesh(new THREE.BoxGeometry(B.tailW, 0.045, 0.03), tailMat);   // full-width light bar
    bar.position.set(0, B.tailY, B.z1 - 0.015);
    this.exterior.add(bar);
    this._tailMat = tailMat; this._tailLo = 0.9; this._tailHi = 2.6;   // brake light

    // ---- aero / trim ----------------------------------------------------------
    const splitter = new THREE.Mesh(new THREE.BoxGeometry(V.body.width[0][1] * 2 + 0.1, 0.035, 0.30), darkMat);
    splitter.position.set(0, B.yLow - 0.015, B.z0 + 0.13);
    this.exterior.add(splitter);
    const intake = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.16, 0.06), darkMat);   // front bumper intake
    intake.position.set(0, B.yLow + 0.13, B.z0 + 0.015);
    intake.rotation.x = 0.08;
    this.exterior.add(intake);
    const diff = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.16, 0.24), darkMat);      // rear diffuser
    diff.position.set(0, B.yLow + 0.02, B.z1 - 0.10);
    this.exterior.add(diff);
    for (const sgn of [-1, 1]) {                       // side mirrors on the A-pillar base
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.03, 0.03), paint);
      arm.position.set(sgn * (this._loftW(B, B.cabin[0]) + 0.06), B.mirrorY, B.cabin[0] + 0.10);
      this.exterior.add(arm);
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.11, 0.20), paint);
      head.position.set(sgn * (this._loftW(B, B.cabin[0]) + 0.15), B.mirrorY + 0.02, B.cabin[0] + 0.12);
      this.exterior.add(head);
    }

    // ---- wing --------------------------------------------------------------
    if (V.wing === 'gt') {
      const wingY = B.wingY, wingZ = B.wingZ ?? (B.z1 - 0.55);
      const deckY = B.wingDeckY ?? 0.16;               // where the arms root on the decklid
      const el = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.03, 0.34), darkMat);     // main element
      el.rotation.x = -0.14;
      el.position.set(0, wingY, wingZ);
      el.castShadow = true;
      this.exterior.add(el);
      for (const sgn of [-1, 1]) {
        // swan-neck arms: from the decklid up+forward to the element's top surface
        const len = Math.hypot(wingY - deckY, 0.18);
        const neck = new THREE.Mesh(new THREE.BoxGeometry(0.05, len, 0.09), darkMat);
        neck.rotation.x = 0.32;
        neck.position.set(sgn * 0.42, (wingY + deckY) / 2 + 0.02, wingZ - 0.04);
        this.exterior.add(neck);
        const ep = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.15, 0.40), darkMat);  // endplates
        ep.position.set(sgn * 0.73, wingY - 0.02, wingZ);
        this.exterior.add(ep);
      }
    } else if (V.wing === 'lip') {
      const lip = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.035, 0.20), paint);
      lip.position.set(0, B.tailY + 0.10, B.z1 - 0.10);
      lip.rotation.x = -0.10;
      this.exterior.add(lip);
    }

    // exhaust
    for (const sgn of [-1, 1]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.10, 12), darkMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(sgn * 0.16, B.yLow + 0.06, B.z1 - 0.02);
      this.exterior.add(pipe);
    }

    this._buildWheels(0.30);
  }
  _loftW(B, z) {                                       // body half-width at z (mirror mount)
    const stops = B.width;
    let i = 0; while (i + 1 < stops.length && stops[i + 1][0] < z) i++;
    const [z0, v0] = stops[i], [z1, v1] = stops[Math.min(i + 1, stops.length - 1)];
    const t = z1 === z0 ? 0 : Math.min(1, Math.max(0, (z - z0) / (z1 - z0)));
    return v0 + (v1 - v0) * t * t * (3 - 2 * t);
  }

  // four spinning wheel groups (positioned each frame in update)
  _buildWheels(tireW) {
    this.wheelMeshes = [];
    const R = this.spec.wheels.radius;
    const tireGeo = new THREE.CylinderGeometry(R, R, tireW, 18);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181a, roughness: 0.92 });
    const hubGeo = new THREE.CylinderGeometry(R * 0.55, R * 0.55, tireW + 0.01, 12);
    hubGeo.rotateZ(Math.PI / 2);
    const hubMat = new THREE.MeshStandardMaterial({ color: 0x9aa2ab, metalness: 0.7, roughness: 0.35 });
    for (let i = 0; i < 4; i++) {
      const grp = new THREE.Group();
      const spin = new THREE.Group();
      spin.add(new THREE.Mesh(tireGeo, tireMat), new THREE.Mesh(hubGeo, hubMat));
      grp.add(spin);
      grp.userData.spin = spin;
      this.exterior.add(grp);
      this.wheelMeshes.push(grp);
    }
  }

  // ---------------------------------------------------------------- open-wheel exteriors
  // Go-kart: low flat frame, exposed wheels, seat, sidepods, bumpers.
  _buildKart() {
    const V = this.spec.visual;
    const paint = new THREE.MeshStandardMaterial({ color: V.color, metalness: 0.3, roughness: 0.5 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x14171c, roughness: 0.7 });
    const e = this.exterior;
    const W = this.spec.wheels;
    // chassis floor pan
    const floor = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.05, 1.5), dark);
    floor.position.set(0, -0.16, 0.05); floor.castShadow = true; e.add(floor);
    // front fairing (nose)
    const nose = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.16, 0.36), paint);
    nose.position.set(0, -0.10, -0.95); e.add(nose);
    // side pods
    for (const sgn of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.20, 0.85), paint);
      pod.position.set(sgn * 0.46, -0.08, 0.05); e.add(pod);
    }
    // seat (bucket)
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.40, 0.34, 0.42), dark);
    seat.position.set(0, 0.05, 0.30); e.add(seat);
    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.40, 0.10), dark);
    seatBack.position.set(0, 0.10, 0.52); e.add(seatBack);
    // steering column + small wheel (visible from chase)
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6), dark);
    col.position.set(0, 0.05, -0.30); col.rotation.x = 0.7; e.add(col);
    // rear bumper + engine block on the right
    const eng = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.3), dark);
    eng.position.set(0.34, 0.0, 0.62); e.add(eng);
    const rearBar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.05), dark);
    rearBar.position.set(0, -0.05, 0.86); e.add(rearBar);
    this._buildWheels(0.16);
    this._headlightMat = null;
  }

  // Formula car: long nose, raised airbox, big front+rear wings, halo, exposed wheels.
  _buildFormula() {
    const V = this.spec.visual;
    const paint = new THREE.MeshPhysicalMaterial({ color: V.color, metalness: 0.35, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.1 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x121418, roughness: 0.6 });
    const accent = new THREE.MeshStandardMaterial({ color: V.accent, roughness: 0.5 });
    const e = this.exterior;
    // monocoque tub
    const tub = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.34, 2.6), paint);
    tub.position.set(0, -0.05, 0.2); tub.castShadow = true; e.add(tub);
    // long tapering nose
    const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.22, 1.5, 8), paint);
    nose.rotation.x = Math.PI / 2; nose.position.set(0, -0.12, -1.9); e.add(nose);
    // sidepods
    for (const sgn of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.30, 1.3), paint);
      pod.position.set(sgn * 0.62, -0.04, 0.45); e.add(pod);
    }
    // airbox behind the driver
    const airbox = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.42, 0.7), paint);
    airbox.position.set(0, 0.34, 1.25); airbox.castShadow = true; e.add(airbox);
    // halo
    const halo = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.035, 8, 16, Math.PI), dark);
    halo.rotation.x = -0.5; halo.position.set(0, 0.30, 0.15); e.add(halo);
    const haloPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 6), dark);
    haloPost.position.set(0, 0.18, -0.35); e.add(haloPost);
    // front wing
    const fw = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.04, 0.5), accent);
    fw.position.set(0, -0.28, -2.55); e.add(fw);
    for (const sgn of [-1, 1]) {
      const ep = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.22, 0.5), dark);
      ep.position.set(sgn * 0.86, -0.18, -2.55); e.add(ep);
    }
    // rear wing (tall)
    const rw = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.05, 0.42), accent);
    rw.position.set(0, 0.5, 2.35); rw.castShadow = true; e.add(rw);
    for (const sgn of [-1, 1]) {
      const ep = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.42, 0.42), dark);
      ep.position.set(sgn * 0.52, 0.34, 2.35); e.add(ep);
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.4, 0.1), dark);
      pylon.position.set(sgn * 0.2, 0.3, 2.4); e.add(pylon);
    }
    // diffuser
    const diff = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.12, 0.3), dark);
    diff.position.set(0, -0.26, 2.2); e.add(diff);
    this._buildWheels(0.35);
    this._headlightMat = null;
  }

  // ---------------------------------------------------------------- cockpit
  _buildCockpit() {
    const V = this.spec.visual;
    const cp = this.cockpit;
    const padMat = new THREE.MeshStandardMaterial({ map: alcantaraTexture(), color: 0xd0d4dc, roughness: 0.92, metalness: 0.05 });
    const carbonMat = new THREE.MeshStandardMaterial({ map: carbonTexture(), color: 0xe6eaf0, roughness: 0.38, metalness: 0.42 });
    const aluMat = new THREE.MeshStandardMaterial({ color: 0xb8c0cc, roughness: 0.28, metalness: 0.86 });
    const graphite = new THREE.MeshStandardMaterial({ color: 0x242933, roughness: 0.62, metalness: 0.22 });
    const darker = new THREE.MeshStandardMaterial({ color: 0x12151a, roughness: 0.82 });
    const accentMat = new THREE.MeshStandardMaterial({
      color: V.accent, roughness: 0.4, emissive: V.accent, emissiveIntensity: 0.22,
    });
    const bodyPaint = new THREE.MeshPhysicalMaterial({
      color: V.color, metalness: 0.38, roughness: 0.28, clearcoat: 1.0, clearcoatRoughness: 0.06,
    });

    const open = this.type !== 'road';   // kart / formula = open cockpit (no cabin)
    const drvX = open ? 0 : -0.37;        // centered driver in open-wheel cars

    if (!open) {
      // Sculpted hood with raised 911/sport fender humps & subtle heat extractor vents
      const hoodGeo = new THREE.PlaneGeometry(1.86, 1.48, 18, 8);
      const hp = hoodGeo.attributes.position;
      for (let i = 0; i < hp.count; i++) {
        const x = hp.getX(i), y = hp.getY(i);
        const ax = Math.abs(x);
        const fenderHump = ax > 0.42 ? Math.sin(((ax - 0.42) / 0.51) * Math.PI) * 0.085 : 0;
        const slope = -0.11 * (y + 0.74) - 0.14 * (x * x) / 0.85 + fenderHump;
        hp.setZ(i, slope);
      }
      hoodGeo.computeVertexNormals();
      const hood = new THREE.Mesh(hoodGeo, bodyPaint);
      hood.rotation.x = -Math.PI / 2 + 0.05;
      hood.position.set(0, 0.43, -1.66);
      cp.add(hood);

      // Dual windshield wipers parked cleanly on the cowl base
      for (const wx of [-0.36, 0.18]) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.014, 0.016), darker);
        blade.position.set(wx, 0.548, -1.10);
        blade.rotation.z = 0.05;
        cp.add(blade);
      }

      // Exterior sculpted aerodynamic side wing mirrors (visible out left/right windshield corners!)
      for (const sgn of [-1, 1]) {
        const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.035, 0.06), darker);
        stalk.position.set(sgn * 0.90, 0.58, -0.78);
        stalk.rotation.z = sgn * 0.25;
        const housing = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.10, 6, 12), bodyPaint);
        housing.rotation.z = Math.PI / 2;
        housing.position.set(sgn * 0.98, 0.61, -0.78);
        const glassM = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.085),
          new THREE.MeshStandardMaterial({ color: 0x6b8299, metalness: 0.95, roughness: 0.08 }));
        glassM.position.set(sgn * 0.98, 0.61, -0.722);
        glassM.rotation.y = -sgn * 0.18;
        cp.add(stalk, housing, glassM);
      }

      // Contoured Alcantara upper dashboard + curved carbon-fiber mid fascia + contrast stitch seam
      const dashTop = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.21, 1.72, 16, 1, false, 0, Math.PI), padMat);
      dashTop.rotation.z = Math.PI / 2;
      dashTop.scale.set(0.32, 1, 1.25);
      dashTop.position.set(0, 0.49, -0.97);
      cp.add(dashTop);

      const dashCarbon = new THREE.Mesh(new THREE.BoxGeometry(1.70, 0.135, 0.26), carbonMat);
      dashCarbon.position.set(0, 0.415, -0.93);
      dashCarbon.rotation.x = 0.08;
      cp.add(dashCarbon);

      const dashLow = new THREE.Mesh(new THREE.BoxGeometry(1.70, 0.20, 0.22), darker);
      dashLow.position.set(0, 0.27, -0.90);
      cp.add(dashLow);

      // Contrast motorsport double-stitch accent line & brushed aluminum trim bar
      const stitch = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.008, 0.012), accentMat);
      stitch.position.set(0, 0.486, -0.805);
      const aluBar = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.011, 0.014), aluMat);
      aluBar.position.set(0, 0.352, -0.798);
      cp.add(stitch, aluBar);

      // Sculpted arched instrument binnacle cowl (replaces flat rectangular box!)
      const cowl = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.30, 0.24, 24, 1, true, -Math.PI * 0.44, Math.PI * 0.88), padMat);
      cowl.rotation.x = Math.PI / 2;
      cowl.scale.set(1.18, 1, 0.56);
      cowl.position.set(drvX + 0.05, 0.51, -0.88);
      cp.add(cowl);

      // Brushed-aluminum ringed AC air vents with internal louvers
      for (const vx of [-0.74, -0.02, 0.48, 0.74]) {
        const ring = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 8, 18), aluMat);
        ring.position.set(vx, 0.435, -0.796);
        const hole = new THREE.Mesh(new THREE.CircleGeometry(0.033, 16), darker);
        hole.position.set(vx, 0.435, -0.798);
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.056, 0.005, 0.01), aluMat);
        slat.position.set(vx, 0.435, -0.795);
        cp.add(ring, hole, slat);
      }

      // Angled widescreen ZGCA GP infotainment display + chrome bezel + red Start/Stop button
      const scrBezel = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.19, 0.024), darker);
      scrBezel.position.set(0.16, 0.465, -0.822);
      scrBezel.rotation.set(-0.08, -0.18, 0);
      const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.335, 0.168),
        new THREE.MeshBasicMaterial({ map: screenTexture() }));
      screen.position.set(0.16, 0.465, -0.809);
      screen.rotation.set(-0.08, -0.18, 0);
      const startRing = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.003, 6, 16), aluMat);
      startRing.position.set(-0.09, 0.395, -0.796);
      const startBtn = new THREE.Mesh(new THREE.CircleGeometry(0.014, 14),
        new THREE.MeshStandardMaterial({ color: 0xdc2626, emissive: 0x991b1b, emissiveIntensity: 0.4 }));
      startBtn.position.set(-0.09, 0.395, -0.795);
      cp.add(scrBezel, screen, startRing, startBtn);

      const stack = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.18, 0.08), carbonMat);
      stack.position.set(0.12, 0.28, -0.84);
      stack.rotation.x = -0.18;
      cp.add(stack);
    }

    // gauge cluster — crisp high-res dual analog motorsport dials + OLED gear screen
    const cluster = new THREE.Group();
    if (open) {
      cluster.position.set(drvX, this.eyeLocal.y - 0.20, this.eyeLocal.z - 0.48);
      cluster.scale.setScalar(0.55);
      cluster.rotation.x = -0.5;
    } else {
      cluster.position.set(drvX + 0.02, 0.545, -0.855);
      cluster.rotation.x = -0.22;
    }
    const backing = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.175, 0.024), darker);
    backing.position.set(0.02, -0.01, -0.018);
    cluster.add(backing);

    const D = this.spec;
    const tachTex = dialTexture('RPM ×1000', D.dialMax, 1, D.dialRed);
    const spdTex = dialTexture('KM/H', D.dialSpeed, 50, null);
    const mkDial = (tex, x, r = 0.084) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r + 0.004, 0.0065, 10, 32), aluMat);
      ring.position.set(x, 0, 0.002);
      cluster.add(ring);
      const d = new THREE.Mesh(new THREE.CircleGeometry(r, 36),
        new THREE.MeshBasicMaterial({ map: tex }));
      d.position.set(x, 0, 0);
      cluster.add(d);
      const needle = new THREE.Mesh(new THREE.BoxGeometry(0.006, r * 0.84, 0.004),
        new THREE.MeshBasicMaterial({ color: 0xff3b30 }));
      needle.geometry.translate(0, r * 0.34, 0);
      needle.position.set(x, 0, 0.007);
      cluster.add(needle);
      const cap = new THREE.Mesh(new THREE.CircleGeometry(0.013, 14), aluMat);
      cap.position.set(x, 0, 0.009);
      cluster.add(cap);
      return needle;
    };
    this.needleTach = mkDial(tachTex, -0.095, 0.086);
    this.needleSpd = mkDial(spdTex, 0.098, 0.082);

    // Progressive F1/GT3 shift LED bar integrated above the gauges
    this.shiftLeds = [];
    for (let k = 0; k < 5; k++) {
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.008, 0.004),
        new THREE.MeshBasicMaterial({ color: 0x1c2024 }));
      led.position.set(-0.048 + k * 0.024, 0.104, 0.005);
      led.userData.onColor = k < 2 ? 0x22c55e : k < 4 ? 0xf59e0b : 0xef4444;
      cluster.add(led);
      this.shiftLeds.push(led);
    }
    this.tcLamp = new THREE.Mesh(new THREE.CircleGeometry(0.0085, 12),
      new THREE.MeshBasicMaterial({ color: 0xffaa00 }));
    this.tcLamp.position.set(0.155, 0.092, 0.005);
    this.tcLamp.visible = false;
    cluster.add(this.tcLamp);

    // High-contrast OLED gear & speed display right of the speedometer
    this.digCanvas = document.createElement('canvas');
    this.digCanvas.width = 128; this.digCanvas.height = 128;
    this.digTex = new THREE.CanvasTexture(this.digCanvas);
    const digFrame = new THREE.Mesh(new THREE.BoxGeometry(0.114, 0.114, 0.01), aluMat);
    digFrame.position.set(0.268, 0.012, 0.005);
    digFrame.rotation.y = -0.28;
    const dig = new THREE.Mesh(new THREE.PlaneGeometry(0.102, 0.102),
      new THREE.MeshBasicMaterial({ map: this.digTex }));
    dig.position.set(0.266, 0.012, 0.011);
    dig.rotation.y = -0.28;
    cluster.add(digFrame, dig);
    cp.add(cluster);

    // ---- high-detail Alcantara flat-bottom motorsport steering wheel + aluminum paddles
    this.wheelGroup = new THREE.Group();
    this.wheelGroup.position.set(drvX, open ? this.eyeLocal.y - 0.26 : 0.485, open ? this.eyeLocal.z - 0.50 : -0.66);
    this.wheelGroup.rotation.x = open ? -0.5 : -0.36;
    if (open) this.wheelGroup.scale.setScalar(0.82);
    const rimMat = new THREE.MeshStandardMaterial({ map: alcantaraTexture(), color: 0x9ca3af, roughness: 0.85 });
    this.wheelSpin = new THREE.Group();
    this.handSpin = new THREE.Group();
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.172, 0.020, 14, 48, Math.PI * 1.72), rimMat);
    rim.rotation.z = Math.PI / 2 + (Math.PI * 2 - Math.PI * 1.72) / 2;
    this.wheelSpin.add(rim);
    const flatBar = new THREE.Mesh(new THREE.BoxGeometry(0.150, 0.032, 0.028), carbonMat);
    flatBar.position.set(0, -0.162, 0);
    this.wheelSpin.add(flatBar);
    for (const a of [Math.PI / 2, -Math.PI / 2, Math.PI]) {
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.125, 0.014), aluMat);
      spoke.position.set(Math.sin(a) * 0.090, -Math.cos(a) * 0.090, 0);
      spoke.rotation.z = a;
      this.wheelSpin.add(spoke);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.050, 0.054, 0.044, 24), padMat);
    hub.rotation.x = Math.PI / 2;
    const hubRing = new THREE.Mesh(new THREE.TorusGeometry(0.046, 0.004, 8, 24), aluMat);
    hubRing.position.z = 0.022;
    const modeDial = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.014, 14), accentMat);
    modeDial.rotation.x = Math.PI / 2;
    modeDial.position.set(0.055, -0.048, 0.016);
    this.wheelSpin.add(hub, hubRing, modeDial);
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.032, 0.014), accentMat);
    marker.position.set(0, 0.172, 0.004);
    this.wheelSpin.add(marker);

    // ---- hands: four articulated fingers + thumb wrapping the rim tube.
    // Built in a canonical frame (rim tube along +y, radial-out +x,
    // driver side +z), then mirrored onto the 9 & 3 grip points.
    // The hands ride wheelSpin (correct grip kinematics); the arms are
    // solved separately with 2-bone IK from fixed shoulder anchors.
    const glove = new THREE.MeshStandardMaterial({ color: 0x4a515c, roughness: 0.88 });
    const gloveDark = new THREE.MeshStandardMaterial({ color: 0x343a43, roughness: 0.9 });
    const knuckleMat = new THREE.MeshStandardMaterial({ color: V.accent, roughness: 0.6 });
    this.wristAnchors = [];
    const buildHand = () => {
      const h = new THREE.Group();
      // smooth back-of-hand mass (ellipsoid) hugging the outside of the rim
      const back = new THREE.Mesh(new THREE.SphereGeometry(0.034, 12, 10), glove);
      back.position.set(0.040, 0.002, 0.010);
      back.scale.set(0.80, 1.55, 1.05);
      h.add(back);
      // racing-glove knuckle accent strip
      const knuckle = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.085, 0.022), knuckleMat);
      knuckle.position.set(0.062, 0.006, 0.002);
      knuckle.rotation.y = 0.10;
      h.add(knuckle);
      const heel = new THREE.Mesh(new THREE.SphereGeometry(0.028, 10, 8), glove);
      heel.position.set(0.040, -0.060, 0.018);
      heel.scale.set(0.85, 1.0, 0.95);
      h.add(heel);
      // four fingers: short arcs over the FAR side of the rim only — from the
      // driver seat you see knuckles + fingertips peeking past the tube
      for (let f = 0; f < 4; f++) {
        const r = 0.0290 - f * 0.0010;
        const arc = 2.35;
        const geo = new THREE.TorusGeometry(r, 0.0105, 7, 10, arc);
        geo.rotateZ(0.30);
        geo.rotateX(-Math.PI / 2);               // wrap from knuckles to far side
        const y = 0.043 - f * 0.0215;
        const finger = new THREE.Mesh(geo, glove);
        finger.position.set(0.006, y, 0);
        h.add(finger);
        // rounded fingertip closing the open arc end
        const endA = 0.30 + arc;
        const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0105, 8, 6), glove);
        tip.position.set(0.006 + Math.cos(endA) * r, y, -Math.sin(endA) * r);
        h.add(tip);
      }
      // thumb: lies ALONG the rim on the near side, pointing up the wheel
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.0115, 0.055, 4, 8), gloveDark);
      thumb.position.set(-0.014, -0.018, 0.028);
      thumb.rotation.z = -0.18;
      thumb.rotation.x = 0.25;
      h.add(thumb);
      // wrist: smooth bridge from the heel toward the forearm
      const wrist = new THREE.Mesh(new THREE.CapsuleGeometry(0.026, 0.055, 4, 9), gloveDark);
      wrist.position.set(0.052, -0.052, 0.034);
      wrist.rotation.z = 0.55;
      wrist.rotation.x = -0.65;
      h.add(wrist);
      // IK target: where the forearm meets the hand
      const anchor = new THREE.Object3D();
      anchor.position.set(0.062, -0.055, 0.058);
      h.add(anchor);
      return { h, anchor };
    };
    for (const sgn of [-1, 1]) {
      const { h, anchor } = buildHand();
      // grips slightly above 9-and-3 (more visible from the driver's eye)
      const lift = 0.32;                                        // ~18 deg up
      const ang = sgn === -1 ? Math.PI - lift : lift;
      h.rotation.z = ang;
      h.position.set(Math.cos(ang) * 0.175, Math.sin(ang) * 0.175, 0.014);
      this.handSpin.add(h);
      this.wristAnchors.push(anchor);
    }
    this.wheelGroup.add(this.wheelSpin, this.handSpin);

    // ---- arms: 2-bone IK (shoulder fixed to the seat, elbow via pole)
    const sleeveMat = new THREE.MeshStandardMaterial({ color: 0x23272e, roughness: 0.92 });
    this.arms = [];
    const shY = open ? this.eyeLocal.y - 0.06 : 0.61;
    const shZ = open ? this.eyeLocal.z + 0.16 : -0.07;
    this.shoulders = [
      new THREE.Vector3(drvX - 0.19, shY, shZ),  // left
      new THREE.Vector3(drvX + 0.19, shY, shZ),  // right
    ];
    this.armLen = [0.34, 0.34];                   // upper, forearm
    for (let i = 0; i < 2; i++) {
      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.31, 4, 8), sleeveMat);
      const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.31, 4, 8), sleeveMat);
      const elbow = new THREE.Mesh(new THREE.SphereGeometry(0.044, 10, 8), sleeveMat);
      cp.add(upper, fore, elbow);
      this.arms.push({ upper, fore, elbow });
    }
    this._ikTmp = {
      w: new THREE.Vector3(), d: new THREE.Vector3(), perp: new THREE.Vector3(),
      pole: new THREE.Vector3(), e: new THREE.Vector3(), up: new THREE.Vector3(0, 1, 0),
      q: new THREE.Quaternion(), m: new THREE.Vector3(),
    };

    // paddles
    for (const sgn of [-1, 1]) {
      const paddle = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.10, 0.008), graphite);
      paddle.position.set(sgn * 0.10, 0.01, -0.045);
      this.wheelGroup.add(paddle);
    }
    cp.add(this.wheelGroup);

    // Sleek tapered A-pillars (replaces thick boxy black bars)
    if (!open) {
    const pillarMat = new THREE.MeshStandardMaterial({ map: alcantaraTexture(), color: 0x606875, roughness: 0.85 });
    for (const sgn of [-1, 1]) {
      const pil = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.034, 0.82, 10), pillarMat);
      pil.position.set(sgn * 0.85, 0.81, -0.78);
      pil.rotation.x = 0.44;
      pil.rotation.z = sgn * 0.14;
      cp.add(pil);
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.05, 1.3), pillarMat);
    roof.position.set(0, 1.15, -0.02);
    cp.add(roof);
    const headliner = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.012, 1.26),
      new THREE.MeshStandardMaterial({ color: 0x2b2f36, roughness: 0.95 }));
    headliner.position.set(0, 1.12, -0.02);
    cp.add(headliner);
    for (const x of [-0.40, 0.40]) {
      const visor = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.012, 0.17), padMat);
      visor.position.set(x, 1.075, -0.56);
      visor.rotation.x = 0.30;
      cp.add(visor);
    }

    // windshield
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.62, 0.78),
      new THREE.MeshBasicMaterial({ color: 0x88aabb, transparent: true, opacity: 0.06, depthWrite: false }));
    glass.position.set(0, 0.80, -0.80);
    glass.rotation.x = 0.40;
    cp.add(glass);

    // door cards + armrests
    for (const sgn of [-1, 1]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.46, 1.9), graphite);
      door.position.set(sgn * 0.865, 0.40, 0.05);
      cp.add(door);
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.05, 0.65), padMat);
      arm.position.set(sgn * 0.82, 0.34, -0.05);
      cp.add(arm);
    }

    // bolstered sport seats
    for (const x of [-0.37, 0.37]) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.13, 0.48), darker);
      base.position.set(x, 0.12, 0.25);
      cp.add(base);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.60, 0.11), darker);
      back.position.set(x, 0.44, 0.52);
      back.rotation.x = -0.12;
      cp.add(back);
      for (const sgn of [-1, 1]) {
        const bol = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.52, 0.15), padMat);
        bol.position.set(x + sgn * 0.20, 0.42, 0.50);
        bol.rotation.x = -0.12;
        bol.rotation.z = -sgn * 0.10;
        cp.add(bol);
      }
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.15, 0.09), darker);
      head.position.set(x, 0.82, 0.56);
      cp.add(head);
      const stitch = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.50, 0.115), accentMat);
      stitch.position.set(x, 0.43, 0.523);
      stitch.rotation.x = -0.12;
      cp.add(stitch);
    }

    // center console + rear shelf (closes the cabin)
    const console_ = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.22, 0.9), graphite);
    console_.position.set(0, 0.18, -0.30);
    cp.add(console_);
    const shifter = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.03, 0.12, 8), darker);
    shifter.position.set(0, 0.34, -0.18);
    cp.add(shifter);
    const shelf = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.05, 0.5), darker);
    shelf.position.set(0, 0.55, 0.95);
    cp.add(shelf);
    }

    // rear-view mirror (the road car shows a center mirror; open cars don't,
    // but the material/RT is always created so renderMirror stays valid)
    this.mirrorMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    if (!open) {
      const mirFrame = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.11, 0.025), padMat);
      mirFrame.position.set(0, 1.02, -0.60);
      mirFrame.rotation.x = -0.10;
      cp.add(mirFrame);
      const mir = new THREE.Mesh(new THREE.PlaneGeometry(0.28, 0.088), this.mirrorMat);
      mir.position.set(0, 1.02, -0.586);
      mir.rotation.x = -0.10;
      cp.add(mir);
    }

    if (open) this._buildOpenBodywork(cp, V);
  }

  // What an open-wheel driver actually sees from the seat: the nose/bodywork
  // ahead and below, cockpit sides, and (F1) the halo splitting the view.
  _buildOpenBodywork(cp, V) {
    const ey = this.eyeLocal.y, ez = this.eyeLocal.z;
    const paint = new THREE.MeshStandardMaterial({ color: V.color, metalness: 0.3, roughness: 0.45 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.7 });
    if (this.type === 'formula') {
      // nose deck stretching far ahead and dropping away — well below sightline
      const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.22, 2.2, 10), paint);
      nose.rotation.x = Math.PI / 2;
      nose.position.set(0, ey - 0.62, ez - 1.55);
      cp.add(nose);
      // cockpit coaming (survival-cell rim) low at the driver's sides
      for (const sgn of [-1, 1]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.14, 1.0), paint);
        rail.position.set(sgn * 0.36, ey - 0.24, ez - 0.10);
        cp.add(rail);
      }
      // halo: side mounts + ring arcing overhead (above the sightline, no center bar in view)
      for (const sgn of [-1, 1]) {
        const mnt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.40, 8), dark);
        mnt.position.set(sgn * 0.33, ey + 0.06, ez - 0.30);
        mnt.rotation.x = 0.3;
        cp.add(mnt);
      }
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.028, 8, 20, Math.PI), dark);
      ring.rotation.x = -0.5;
      ring.position.set(0, ey + 0.30, ez - 0.30);
      cp.add(ring);
    } else { // kart
      // front fairing / nose cone ahead and low
      const fairing = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.42), paint);
      fairing.position.set(0, ey - 0.60, ez - 1.0);
      cp.add(fairing);
      const floor = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.04, 1.2), dark);
      floor.position.set(0, ey - 0.6, ez - 0.35);
      cp.add(floor);
      // steering column down to the wheel
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.42, 6), dark);
      col.position.set(0, ey - 0.46, ez - 0.40);
      col.rotation.x = 0.62;
      cp.add(col);
    }
  }

  setCameraMode(mode) {
    this.mode = mode;
    if (this._usesExteriorAsCockpit) {
      // Real GLB car contains BOTH high-detail exterior AND full 3D interior!
      // Keep GLB visible in Cockpit (0) & Chase (2); hide procedural box cockpit once GLB loads!
      const loaded = Boolean(this._model);
      this.cockpit.visible = mode === 0 && !loaded;
      this.realCockpit.visible = mode === 0 && loaded;
      this.exterior.visible = (mode === 0 && loaded) || mode === 2;
    } else if (this._hasSeparateGlbCockpit) {
      // 911 GT3 RS: real 911.glb in Chase (2), real GT3-trimmed GLB cockpit in Cockpit (0)
      const loaded = Boolean(this._separateCockpitWrap);
      this.cockpit.visible = mode === 0 && !loaded;
      this.realCockpit.visible = mode === 0 && loaded;
      this.exterior.visible = mode === 2;
    } else {
      this.cockpit.visible = mode === 0;
      this.realCockpit.visible = false;
      this.exterior.visible = mode === 2;
    }
  }

  // place a capsule (axis +y, native length L) between two cockpit-space points
  _seg(mesh, a, b, baseLen) {
    const T = this._ikTmp;
    T.m.copy(a).add(b).multiplyScalar(0.5);
    mesh.position.copy(T.m);
    T.d.copy(b).sub(a);
    const len = T.d.length();
    mesh.quaternion.setFromUnitVectors(T.up, T.d.normalize());
    mesh.scale.set(1, Math.max(0.3, len / baseLen), 1);
  }

  _solveArms() {
    if (!this.cockpit.visible) return;
    const T = this._ikTmp;
    const [L1, L2] = this.armLen;
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const sgn = i === 0 ? -1 : 1;
      // wrist target: hand anchor -> cockpit-local
      T.w.setFromMatrixPosition(this.wristAnchors[i].matrixWorld);
      this.cockpit.worldToLocal(T.w);
      const sh = this.shoulders[i];
      T.d.copy(T.w).sub(sh);
      // NOTE: T.w (the real wrist) is never moved — if the target is out of
      // reach we solve the elbow at full extension and let the forearm
      // stretch to the hand, so the arm can never visibly detach.
      let dist = Math.min(T.d.length(), L1 + L2 - 0.02);
      T.d.normalize();
      // elbow pole: down and slightly outward (natural driving posture)
      T.pole.set(sgn * 0.45, -1, 0.1).normalize();
      T.perp.copy(T.pole).addScaledVector(T.d, -T.pole.dot(T.d));
      if (T.perp.lengthSq() < 1e-6) T.perp.set(0, -1, 0);
      T.perp.normalize();
      const cosA = THREE.MathUtils.clamp(
        (L1 * L1 + dist * dist - L2 * L2) / (2 * L1 * dist), -1, 1);
      const sinA = Math.sqrt(1 - cosA * cosA);
      T.e.copy(sh).addScaledVector(T.d, cosA * L1).addScaledVector(T.perp, sinA * L1);
      const arm = this.arms[i];
      this._seg(arm.upper, sh, T.e, 0.31 + 0.086);
      arm.elbow.position.copy(T.e);
      this._seg(arm.fore, T.e, T.w, 0.31 + 0.072);
    }
  }

  update(vehicle, dtVis) {
    this.root.position.copy(vehicle.pos);
    this.root.quaternion.copy(vehicle.quat);

    // wheel turns with the ACTUAL steering angle x typical 13:1 column ratio,
    // clamped so the hands never cross over awkwardly
    const realAngle = vehicle.ctrl.steer * vehicle.maxSteerAngle();
    const wheelRot = -realAngle * 13;                  // true 13:1 column ratio, no clip → real lock (~±417° at full)
    this.wheelSpin.rotation.z = wheelRot;
    // Drive real 3D GLB steering wheel rotation smoothly around its tilted column axis (local Y in glTF export)
    if (this._glbSteeringNode && this._glbSteeringNode.userData.baseQuat) {
      if (!this._swAxis) this._swAxis = new THREE.Vector3(0, 1, 0);
      if (!this._swSpinQ) this._swSpinQ = new THREE.Quaternion();
      this._swSpinQ.setFromAxisAngle(this._swAxis, wheelRot * 0.72);
      this._glbSteeringNode.quaternion.copy(this._glbSteeringNode.userData.baseQuat).multiply(this._swSpinQ);
    }
    // hands shuffle: follow the wheel but cap at a natural grip range (~±115°);
    // past that the rim slides under the grip instead of twisting the arms.
    this.handSpin.rotation.z = THREE.MathUtils.clamp(wheelRot, -2.0, 2.0);
    this._solveArms();

    const a0 = Math.PI * 200 / 180, a1 = -Math.PI * 20 / 180;
    const rpmF = Math.min(vehicle.rpm / (this.spec.dialMax * 1000), 1);
    const spdF = Math.min(vehicle.speedKmh / this.spec.dialSpeed, 1);
    const tachAng = (a0 + (a1 - a0) * rpmF) - Math.PI / 2;
    this.needleTach.rotation.z = tachAng;
    if (this._glbNeedleTach) this._glbNeedleTach.rotation.z = tachAng;
    this.needleSpd.rotation.z = (a0 + (a1 - a0) * spdF) - Math.PI / 2;

    for (let i = 0; i < 4; i++) {
      const w = vehicle.wheels[i];
      const g = this.wheelMeshes[i];
      g.position.set(this._wheelXFix ? this._wheelXFix[i] : w.x, w.attachY - w.restLen + w.comp, w.z);
      g.rotation.y = -w.steer;
      g.userData.spin.rotation.x = -w.spinAngle;
    }

    // brake light: lens glow follows the pedal
    if (this._tailMat) {
      this._tailMat.emissiveIntensity = vehicle.ctrl.brake > 0.02 ? this._tailHi : this._tailLo;
    }

    // shift lights scale with the car's redline
    const redline = this.spec.engine.redline;
    const blink = (performance.now() * 0.012 | 0) % 2 === 0;
    // map the 5 lights to END just as the (full-throttle) upshift fires at
    // redline-80, so the last LED lights right before the shift instead of ~800
    // rpm early — no "lights full, still not shifting" dead zone.
    const atLimiter = vehicle.rpm > redline - 80;
    const start = redline * 0.85, step = (redline - 80 - redline * 0.85) / 4;
    for (let k = 0; k < 5; k++) {
      const led = this.shiftLeds[k];
      const on = atLimiter ? blink : vehicle.rpm > start + k * step;
      led.material.color.set(on ? led.userData.onColor : 0x1c2024);
    }
    if (this._glbShiftLedMat) {
      const hotShift = vehicle.rpm > redline * 0.84;
      this._glbShiftLedMat.emissiveIntensity = atLimiter ? (blink ? 3.5 : 0.2) : hotShift ? 2.2 : 0.35;
    }
    this.tcLamp.visible =
      (vehicle.tcCut > 0.04 || (vehicle._absActive && vehicle.ctrl.brake > 0.3)) && blink;

    this._digTimer = (this._digTimer || 0) + dtVis;
    if (this._digTimer > 0.08) {
      this._digTimer = 0;
      const g = this.digCanvas.getContext('2d');
      const rl = vehicle.spec.engine.redline;
      const hot = vehicle.rpm > rl * 0.92;
      const limiter = vehicle.rpm > rl - 150;
      g.fillStyle = '#081a14'; g.fillRect(0, 0, 128, 128);
      g.strokeStyle = '#1d3a30'; g.lineWidth = 3; g.strokeRect(2, 2, 124, 124);
      // gear: huge digit, amber near redline, red flash at the limiter
      g.fillStyle = limiter ? (blink ? '#ff2418' : '#7a1410')
                  : hot ? '#ffb024' : '#5cf0ae';
      g.font = 'bold 96px "Arial Black", Arial';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(vehicle.gearLabel, 64, 56);
      g.fillStyle = '#9fd8c2'; g.font = 'bold 24px monospace';
      g.fillText(String(Math.round(vehicle.speedKmh)), 64, 112);
      this.digTex.needsUpdate = true;

      if (this._glbDigCanvas && this._glbDigTex) {
        const og = this._glbDigCanvas.getContext('2d');
        og.clearRect(0, 0, 160, 128);
        og.fillStyle = 'rgba(6,14,24,0.86)';
        og.beginPath(); og.arc(80, 64, 56, 0, Math.PI * 2); og.fill();
        og.strokeStyle = limiter ? '#ef4444' : '#38bdf8';
        og.lineWidth = 5;
        og.beginPath(); og.arc(80, 64, 53, Math.PI * 0.78, Math.PI * 0.78 + Math.PI * 1.44 * rpmF); og.stroke();
        og.fillStyle = limiter ? (blink ? '#ef4444' : '#7f1d1d') : hot ? '#fbbf24' : '#f8fafc';
        og.font = 'bold 54px system-ui, Arial'; og.textAlign = 'center'; og.textBaseline = 'middle';
        og.fillText(vehicle.gearLabel, 80, 50);
        og.fillStyle = '#38bdf8'; og.font = 'bold 22px monospace';
        og.fillText(`${Math.round(vehicle.speedKmh)}`, 80, 92);
        this._glbDigTex.needsUpdate = true;
      }
    }
  }

  renderMirror(renderer, scene, vehicle) {
    if (this.mode !== 0) return;
    if (!this._mirEye) {
      this._mirEye = new THREE.Vector3();
      this._mirBack = new THREE.Vector3();
      this._mirLook = new THREE.Vector3();
    }
    this._mirEye.copy(this.eyeLocal).applyQuaternion(vehicle.quat).add(vehicle.pos);
    this.mirrorCam.position.copy(this._mirEye);
    this._mirBack.set(0, 0.04, 1).applyQuaternion(vehicle.quat);
    this._mirLook.copy(this._mirEye).add(this._mirBack);
    this.mirrorCam.lookAt(this._mirLook);
    const visCp = this.cockpit.visible;
    const visReal = this.realCockpit.visible;
    const visExt = this.exterior.visible;
    this.cockpit.visible = false;
    this.realCockpit.visible = false;
    this.exterior.visible = false;
    renderer.setRenderTarget(this.mirrorRT);
    renderer.render(scene, this.mirrorCam);
    renderer.setRenderTarget(null);
    this.cockpit.visible = visCp;
    this.realCockpit.visible = visReal;
    this.exterior.visible = visExt;
  }
}
