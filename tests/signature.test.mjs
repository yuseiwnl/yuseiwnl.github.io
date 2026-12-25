import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createSignature, trace, written } from '../landscape/signature.js';

const svg = readFileSync(new URL('../assets/signature.svg', import.meta.url), 'utf8');
const { strokes, ends } = trace(svg);
const letters = [...svg.matchAll(/ d="([^"]+)"/g)].map(([, d]) => d);
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// The straight pieces along the outlines of a path.
function outline(d) {
  const edges = [];
  let first, from;
  for (const [, command, values] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const numbers = (values.match(/-?[\d.]+/g) ?? []).map(Number), points = [];
    while (numbers.length) points.push(numbers.splice(0, 2));
    if (command === 'M') first = from = points.shift();
    if (command === 'Z') points.push(first);
    while (points.length) {
      const size = { Q: 2, C: 3 }[command] ?? 1, curve = [from, ...points.splice(0, size)];
      for (let step = 1, steps = size > 1 ? 20 : 1; step <= steps; step++) {
        let rest = curve;
        while (rest.length > 1) {
          rest = rest.slice(1).map((p, i) => {
            return p.map((v, k) => rest[i][k] + ((v - rest[i][k]) * step) / steps);
          });
        }
        edges.push([from, rest[0]]);
        from = rest[0];
      }
    }
  }
  return edges;
}

// Calls back for every point of a grid that a path covers.
function cover(d, mark) {
  const rows = new Map();
  for (const [[x, y], [u, v]] of outline(d)) {
    for (let row = Math.ceil(Math.min(y, v) - 0.5); row + 0.5 < Math.max(y, v); row++) {
      if (!rows.has(row)) rows.set(row, []);
      rows.get(row).push([x + ((u - x) * (row + 0.5 - y)) / (v - y), Math.sign(v - y)]);
    }
  }
  for (const [row, cuts] of rows) {
    let turns = 0;
    cuts.sort((a, b) => a[0] - b[0]).forEach(([x, turn], i) => {
      turns += turn;
      if (!turns) return;
      for (let column = Math.ceil(x - 0.5); column + 0.5 < cuts[i + 1][0]; column++) {
        mark(1000 * row + column);
      }
    });
  }
}

const ink = letters.map(d => {
  const points = new Set();
  cover(d, point => points.add(point));
  return points;
});

test('the pen covers the whole name', () => {
  assert.equal(ends.length, letters.length);
  const covered = new Set();
  for (const stroke of strokes) cover(written(stroke, Infinity, 1, 1), point => covered.add(point));
  for (const points of ink) {
    assert.ok(points.size > 400);
    assert.deepEqual([...points].filter(point => !covered.has(point)), []);
  }
});

// When every point of the ink shows first, on a screen with pixels of a certain size.
function times(pixel) {
  const step = 10, name = new Set(ink.flatMap(points => [...points])), shown = new Map();
  for (const stroke of strokes) {
    let before = new Set();
    for (let time = stroke.start; time < stroke.end + step; time += step) {
      const now = new Set();
      cover(written(stroke, time, 1, pixel), point => name.has(point) && now.add(point));
      for (const point of now) if (!(shown.get(point) <= time)) shown.set(point, time);
      assert.deepEqual([...before].filter(point => !now.has(point)), [], 'ink disappears');
      before = now;
    }
  }
  return shown;
}

test('the pen leaves no gaps behind and shows nothing early', () => {
  // About three frames, as strokes overlap where one letter runs into the next.
  const slack = 40, shown = times(1), bare = times(0);
  for (const [point, time] of shown) {
    const place = `${point % 1000}, ${Math.floor(point / 1000)}`;
    // An island shows later than all points in a ring around it.
    for (const r of [1, 2, 3]) {
      const ring = [];
      for (let x = -r; x <= r; x++) {
        for (const y of Math.abs(x) === r ? Array(2 * r + 1).keys() : [0, 2 * r]) {
          ring.push(shown.get(point + 1000 * (y - r) + x) ?? -1);
        }
      }
      const latest = Math.max(...ring);
      assert.ok(latest < 0 || time <= latest + slack, `${place} shows too late`);
    }
    // The soft edge of a stroke mustn't uncover another.
    assert.ok(time >= (bare.get(point) ?? 0) - slack, `${place} shows too early`);
  }
});

test('the pen goes from left to right and hardly leaves the paper', () => {
  const middle = ({ left, right }, k) => {
    const [a, b] = [left.at(k), right.at(k)];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  };
  let lifted = 0;
  strokes.slice(1).forEach((stroke, i) => {
    assert.ok(stroke.start >= strokes[i].end && stroke.end > stroke.start);
    lifted += far(middle(strokes[i], -1), middle(stroke, 0));
  });
  assert.ok(lifted < 0.2 * ends.at(-1), `${lifted.toFixed(0)} of ${ends.at(-1).toFixed(0)}`);
  const starts = [0, ...ends.slice(0, -1)].map(end => strokes.find(({ start }) => start >= end));
  starts.slice(1).forEach((stroke, i) => {
    assert.ok(middle(stroke, 0).x > middle(starts[i], 0).x);
  });
  // The dot of the i comes last.
  assert.ok(middle(strokes.at(-1), -1).y < 40);
});

test('the writing is as large as the picture, whatever size the browser reports', async () => {
  const frames = [], file = async () => ({ text: async () => svg }), style = { opacity: '0' };
  style.width = '465.2px';
  Object.assign(globalThis, {
    fetch: file,
    devicePixelRatio: 2,
    getComputedStyle: () => style,
    requestAnimationFrame: frame => frames.push(frame),
  });
  const picture = { clientWidth: 465, naturalWidth: 300, style: {}, decode: file };
  createSignature(picture).begin();
  await new Promise(setImmediate);
  let path, drawn = 0;
  for (let now = 1; frames.length; now += 20) {
    path = picture.style.clipPath;
    // The window gets smaller halfway.
    if (++drawn === 60) style.width = '233.8px';
    frames.shift()(now);
  }
  assert.equal(picture.style.clipPath, '');
  const size = d => {
    const xs = outline(d).map(([[x]]) => x);
    return [Math.min(...xs), Math.max(...xs)].map(x => x.toFixed(1));
  };
  // Browsers draw the picture in whole pixels of the screen, so it is 234 wide.
  const whole = strokes.map(stroke => written(stroke, Infinity, 234 / 407, 0.5));
  assert.deepEqual(size(path.slice(6, -2)), size(whole.join('')));
});

test('other path commands are refused', () => {
  assert.throws(() => trace('<svg><path d="m9 9h50v9z"/></svg>'), /only use/);
});
