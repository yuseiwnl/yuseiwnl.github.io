import assert from 'node:assert/strict';
import test from 'node:test';
import { width, height } from '../landscape/camera.js';
import { trace } from '../landscape/drawing.js';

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
for (let i = 0; i < data.length; i += 10) {
  const [ax, ay, x, y, bx, by, , layer] = data.subarray(i, i + 10);
  layers[layer].push({ x, y, points: [[ax, ay], [x, y], [bx, by]] });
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

test('every layer goes from top to bottom, and the brush covers the whole picture', () => {
  layers.forEach((strokes, layer) => {
    // Pencil lines move up to 5 px onto the outline.
    for (let i = 1; i < strokes.length; i++) assert.ok(strokes[i].y > strokes[i - 1].y - 10);
    if (!layer) return;
    const cell = ({ x, y }) => `${Math.floor((16 * x) / width)} ${Math.floor((9 * y) / height)}`;
    const cells = new Set(strokes.map(cell));
    for (let i = 0; i < 16 * 9; i++) assert.ok(cells.has(`${i % 16} ${Math.floor(i / 16)}`));
  });
});
