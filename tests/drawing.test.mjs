import assert from 'node:assert/strict';
import test from 'node:test';
import { framing, width, height } from '../landscape/camera.js';
import { aim, trace } from '../landscape/drawing.js';

// A bright sun in a dark sky.
const sun = { x: 900, y: 480, radius: 240 };
const w = 480, h = 270, pixels = new Uint8Array(4 * w * h);
for (let i = 0; i < w * h; i++) {
  const x = ((i % w) + 0.5) * (width / w), y = (Math.floor(i / w) + 0.5) * (width / w);
  const inside = sun.radius - Math.hypot(x - sun.x, y - sun.y);
  pixels.fill(40 + 180 * Math.min(1, Math.max(0, 0.5 + inside / 4)), 4 * i, 4 * i + 4);
}
let seed = 7;
const data = trace(pixels, w, h, () => (seed = (seed * 16807) % 2147483647) / 2147483647);
const layers = [[], [], [], []];
for (let i = 0; i < data.length; i += 11) {
  const [ax, ay, x, y, bx, by, , layer, start, , lasts] = data.subarray(i, i + 11);
  layers[layer].push({ x, y, start, lasts, points: [[ax, ay], [x, y], [bx, by]] });
}

test('the pencil draws the whole outline and nothing else', () => {
  const sectors = new Set();
  for (const { points } of layers[0]) {
    for (const [x, y] of points) {
      const off = Math.hypot(x - sun.x, y - sun.y) - sun.radius;
      assert.ok(Math.abs(off) < 5, `a line runs ${off.toFixed(1)} px beside the outline`);
      sectors.add(Math.floor((Math.atan2(y - sun.y, x - sun.x) / Math.PI + 1) * 18));
    }
  }
  assert.ok(sectors.size >= 36);
});

test('the pencil draws along the outline, a few lines at a time', () => {
  const [strokes] = layers;
  const finish = Math.max(...strokes.map(({ start, lasts }) => start + lasts));
  assert.ok(strokes.every(({ start, lasts }) => start >= 0 && lasts > 0) && finish < 2.5);
  for (let time = 0; time < finish; time += finish / 50) {
    const busy = strokes.filter(({ start, lasts }) => start <= time && time < start + lasts);
    // Three pencils, each with up to four overlapping pieces of a line.
    assert.ok(busy.length <= 12, `${busy.length} pieces are drawn at ${time.toFixed(2)} s`);
  }
});

test('the first color bursts out all around the place where the drop lands', () => {
  // The dabs of the drop come first in the data.
  const dabs = layers[1].slice(0, 6), mean = key => dabs.reduce((sum, dab) => sum + dab[key], 0) / dabs.length;
  assert.ok(dabs.every(({ start }) => start <= 0));
  assert.ok(Math.hypot(mean('x') - 770, mean('y') - 625) < 5);
});

test('the brush covers the whole picture', () => {
  layers.slice(1).forEach(strokes => {
    const cell = ({ x, y }) => `${Math.floor((16 * x) / width)} ${Math.floor((9 * y) / height)}`;
    const cells = new Set(strokes.map(cell));
    for (let i = 0; i < 16 * 9; i++) assert.ok(cells.has(`${i % 16} ${Math.floor(i / 16)}`));
  });
});

test('the drop falls on the sea in sight, and its rings fill the frame', () => {
  // The sizes and the object-position of the still in style.css.
  for (const [w, h, x, y] of [
    [1440, 900, 0.75, 0.68],
    [2560, 1080, 0.75, 0.76],
    [844, 390, 0.75, 0.76],
    [768, 850, 0.75, 0.5],
    [390, 700, 0.83, 0.5],
    [320, 700, 0.83, 0.5]
  ]) {
    const frame = framing(w, h, x, y, 1.05), [dropX, dropY, reach, start] = aim(frame);
    const across = dropX * frame[0] + frame[2], down = dropY * frame[1] + frame[3];
    assert.ok(across > 0.1 && across < 0.9 && down > 0.1 && down < 0.9, `${w}x${h}: out of sight`);
    // Between the headland and the cat, below the horizon and above the grass.
    assert.ok(dropX > 520 && dropX < 1150 && dropY > 507 && dropY < 700, `${w}x${h}: not on the sea`);
    // It comes from above the frame, or forms where the style sheet says.
    assert.ok((start + 25) * frame[1] + frame[3] < 0, `${w}x${h}: begins in sight`);
    assert.ok(Math.abs(aim(frame, 0.22)[3] * frame[1] + frame[3] - 0.22) < 1e-9);
    for (const u of [0, 1]) {
      for (const v of [0, 1]) {
        const far = Math.hypot((u - frame[2]) / frame[0] - dropX, ((v - frame[3]) / frame[1] - dropY) / 0.55);
        assert.ok(far <= reach + 1e-6, `${w}x${h}: a corner stays empty`);
      }
    }
  }
});
