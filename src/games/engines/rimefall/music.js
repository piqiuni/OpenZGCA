// A 32-bar score at 96 beats per minute. The first phrase climbs in fifths
// then falls back onto the octave. The answer in the second half is lower,
// with more space around the melody. All pitches are semitones from D.
const changes = [
  [ 0, -12, -5,  3], [-4, -16, -4,  3], [ 3, -9, -2,  7], [-2, -14, -7,  2],
  [ 0, -12, -5,  2], [-4, -16, -9,  0], [ 5, -7,  0,  8], [-2, -14, -2,  5],
  [-4, -16, -9,  7], [ 3,  -9, -2,  7], [ 0,-12, -5,  3], [-2, -14, -7,  2],
  [ 5,  -7,  0,  8], [-4, -16, -9,  0], [ 0,-12, -5,  2], [ 7,  -5,  0,  7]
];
const tune = [
  {0: 0, 3: 7, 5:14, 6:12}, {2: 7, 3: 3, 6: 0},
  {0: 3, 3:10, 5: 7, 7: 5}, {1: 2, 4: 5, 7:-5},
  {0: 0, 2: 2, 3: 3, 6: 7}, {1:10, 3: 8, 6: 7},
  {0: 5, 3: 0, 5: 3},       {0: 2, 4:-2, 6:-5},
  {0: 0, 3: 7, 5:14, 6:12}, {2:10, 4: 7, 7: 3},
  {0: 2, 2: 3, 3: 7, 6: 0}, {1:-2, 4: 2},
  {0: 5, 3:12, 5:10, 6: 8}, {1: 7, 3: 3, 6: 0},
  {0: 2, 3: 7, 6:12},       {2: 7, 6: 2}
];

export const transpose = semi => 2 ** (semi / 12);
const eighth = 60 / 96 / 2;
const spread = [-.35, .38, -.07];

// Schedule just ahead of the graphics thread. Neither a dropped frame nor
// replay slow motion bends the tempo of the score.
export function createMusic(harmony, rhythm) {
  let next = null, index = 0;
  return (time, enabled, moving) => {
    if (!enabled) {
      next = null;
      return;
    }
    if (next == null) {
      next = time + .025;
      index = 0;
    }
    if (next < time - .12) next = time + .012;
    while (next <= time + .16) {
      const bar = (index >> 3) % 32, row = bar % 16, beat = index % 8;
      const chord = changes[row], root = chord[0];
      const t = next + (beat % 2 ? .009 : 0);
      if (beat === 0) {
        for (let i = 0; i < 3; i++) {
          const pitch = chord[i + 1] + (bar >= 16 && i === 2 ? -12 : 0);
          harmony('bow', t + i * .033, [.072,.055,.043][i], transpose(pitch),
            { pan: spread[i], attack: .65, duration: 3.42, release: 1.48 });
        }
      }
      const note = tune[row][beat];
      if (note != null && !(bar >= 16 && beat % 2 && bar % 2)) {
        const pitch = note - (bar >= 16 && row < 8 ? 12 : 0);
        const pan = .28 * Math.sin(index * .79);
        const gain = (beat === 0 ? .132 : beat === 3 ? .105 : .085) * (1 - .018 * pitch);
        harmony('glass', t, gain, transpose(pitch), {pan});
        if (beat === 0 || beat === 3)
          harmony('glass', t + eighth * 1.5, .026, transpose(pitch) * .998, { pan: -pan });
      }
      if (moving) {
        const sync = bar % 4 === 3 ? 5 : 3;
        if (beat === 0 || beat === sync || beat === 6)
          rhythm('bass', t, beat === 0 ? .218 : .143, transpose(root + (beat === 6 ? 7 : 0)));
        if (beat === 0 || (beat === 5 && bar % 2 === 0))
          rhythm('impact', t, .16, .88, {duration:.34, release:.14});
        if (beat === 4) {
          rhythm('tap', t, .111, .54);
          rhythm('powder', t + .008, .088, 1.16, {duration:.19, release:.16});
        }
        if (beat % 2 || bar >= 24)
          rhythm('edge', t, .037, 1.19, { offset:.17 * beat, duration:.082, release:.07, pan:.28 });
      }
      next += eighth;
      index++;
    }
  };
}
