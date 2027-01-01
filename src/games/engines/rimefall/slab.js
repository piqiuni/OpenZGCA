import { clamp, smooth, height } from './terrain.js';
import { hash } from './noise.js';

// Wind deposits a pocket of snow on the lee shoulder above The Octave.
// All dimensions refer to horizontal map metres. x,d mark the middle
// of the crown and slope is the offset in x per metre down the face.
export const SLAB = Object.freeze({ x: -130, d: 678, width: 32, length: 33, slope: -.20 });
export const PACKET_LIMIT = 100;
const { abs, sin, min, max } = Math;
const half = SLAB.width / 2;
const crown = q => 2.8 * q + 2.6 * q * q + .60 * sin(7 * q) + .21 * sin(27 * q) + .13 * sin(57 * q);
const toe = q => SLAB.length + 1.5 * q - 4.5 * q * q + .6 * sin(12 * q) + .28 * sin(38 * q);
const flank = v => half * (1 - .24 * v + .042 * sin(14 * v) * sin(Math.PI * v));

// The map, fracture decal and physical trigger use the same perimeter.
// u runs left to right from -1 to +1 and v from the crown (0) to the toe (1).
export function slabPoint(u, v) {
  const dx = u * flank(v), q = dx / half;
  const along = crown(q) * (1 - v) + toe(q) * v;
  return { x: SLAB.x + dx + along * SLAB.slope, d: SLAB.d + along };
}

// Positive inside. Evaluate the warped top and bottom first so their
// longitudinal fraction recovers the flank width without a search.
export function slabSign(x, d) {
  const along = d - SLAB.d;
  const dx = x - SLAB.x - along * SLAB.slope;
  const q = clamp(dx / half, -1.25, 1.25);
  const top = crown(q), bottom = toe(q);
  const v = clamp((along - top) / (bottom - top));
  return min(along - top, bottom - along, flank(v) - abs(dx));
}

function warning(x, d, vx, vd) {
  const along = d - SLAB.d;
  if (along < -68 || along > SLAB.length + 6) return 0;
  const dx = x - SLAB.x - max(0, along) * SLAB.slope;
  const ahead = clamp(vx / max(vd, 3), -.64, .64) * clamp(-along, 0, 36);
  const miss = min(abs(dx), abs(dx + ahead));
  return smooth(-68, -35, along) * smooth(SLAB.length + 6, SLAB.length, along)
    * smooth(34, 16, miss) * smooth(42, 29, abs(dx));
}

export function newSlab(x, d) {
  return { warning: warning(x, d, 0, 0), load: 0, released: false, age: 0,
    _notice: 0, _warned: false, _front: 0, _focus: 0, _rows: 0 };
}

// The shear travels uphill to the crown. Each row breaks away in turn
// and then follows the same local terrain and gravity as normal sluff.
function fracture(s, row) {
  const n = min(18, PACKET_LIMIT - s.sluff.length);
  for (let i = 0; i < n; i++) {
    const variation = hash(i, row + 471);
    const u = 2 * (i + .5 + .35 * variation) / n - 1;
    // A heavier core breaks free first and carries more speed. Thin
    // margins peel away laterally, then the relief channels the flow.
    const across = u - s.slab._focus;
    const core = clamp(1 - 1.1 * across * across);
    const lobe = .55 * sin(10 * u + .81) + .45 * hash(i, row + 130);
    const v = s.slab._front * (1 - .43 * row) * (.12 + .88 * core)
      + .036 * hash(i + 9, row) + .048 * core * lobe;
    const { x, d } = slabPoint(u, max(.004, v));
    const vd = max(.5, (.81 + 3.87 * core) * (1 - .16 * row) + 1.21 * lobe);
    const vx = vd * SLAB.slope + 2.24 * u + 1.02 * variation;
    s.sluff.push({ x, d, y: height(x, d), vx, vd, vy: -.64 * vd, slab: true, slabIndex: 18 * row + i,
      mass: .63 + .91 * core + .32 * variation, age: 0, radius: 1.16, _sample: 0, _g: {} });
  }
}

export function updateSlab(s, dt) {
  const bank = s.slab;
  if (bank.released) {
    bank.age += dt;
    if (bank._rows < 3 && bank.age >= .16 * bank._rows) fracture(s, bank._rows++);
    return;
  }
  bank.warning = warning(s.x, s.d, s.vx, s.vd);
  if (bank.warning > .16) bank._notice += dt;
  if (s.crashed) return;
  if (bank.warning > .32 && !bank._warned) {
    bank._warned = true;
    return 'slab-warning';
  }
  if (!s.grounded || !bank.warning || slabSign(s.x, s.d) <= 0) {
    bank.load = max(0, bank.load - dt * .52);
    return;
  }

  // A quiet traverse is safe. A sustained slash, a hard stop or a heavy
  // landing followed by another turn can overload the weak layer.
  const shear = 1.6 * smooth(.22, .83, s.brake) + .98 * smooth(.52, .94, abs(s.edge));
  const pressure = shear * smooth(1.5, 8, s.speed);
  const shock = s.timeSinceLand === 0 ? .86 * smooth(4, 11, s.lastLanding.impact) : 0;
  bank.load = clamp(bank.load + shock + (pressure - .11) * dt);
  if (bank.load < 1 || bank._notice < .7) return;
  bank.released = true;
  bank.warning = 0;
  bank._front = clamp((s.d - SLAB.d - 8) / SLAB.length, .08, .43);
  bank._focus = clamp((s.x - SLAB.x - (s.d - SLAB.d) * SLAB.slope) / half, -.8, .8) * .35;
  fracture(s, bank._rows++);
  return 'slab';
}
