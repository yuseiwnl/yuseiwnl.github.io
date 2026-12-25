import assert from 'node:assert/strict';
import test from 'node:test';
import { createPace } from '../landscape/pace.js';

const display = 3024 * 1720;

// Runs the page for some seconds. cost gives the time a frame takes, in seconds.
function run(pace, seconds, cost) {
  const seen = [pace.level];
  for (let t = 0; t < seconds; ) {
    const dt = cost(pace.level, t);
    if (pace.step(dt, Math.min(display, pace.level.pixels))) seen.push(pace.level);
    t += dt;
  }
  return seen.map(({ pixels, quality }) => `${pixels}/${quality}`);
}
const full = '8294400/2';
const standard = '2300000/2';

test('a slow start or a single hitch leaves the picture at full resolution', () => {
  const pace = createPace(false);
  assert.deepEqual(run(pace, 1, () => 1 / 30), [full]);
  assert.deepEqual(run(pace, 60, (_, t) => (Math.floor(t) % 10 === 5 && t % 1 < 0.05 ? 0.08 : 1 / 60)), [full]);
});

test('a computer that was busy for a while gets its full resolution back', () => {
  const pace = createPace(false);
  for (let spell = 0; spell < 5; spell++) {
    run(pace, 30, () => 1 / 60);
    assert.deepEqual(run(pace, 4, () => 1 / 35).slice(0, 2), [full, standard]);
    assert.equal(run(pace, 12, () => 1 / 60).at(-1), full);
  }
});

test('a slow computer settles at the level it can hold', () => {
  const pace = createPace(false);
  const cost = ({ pixels }) => (pixels > 2300000 ? 1 / 30 : 1 / 60);
  const changes = run(pace, 600, cost).length - 1;
  assert.ok(changes < 10, `${changes} changes in ten minutes`);
  assert.deepEqual(run(pace, 60, cost), [standard]);
});

test('a display that sets the pace keeps the best picture', () => {
  for (const coarse of [false, true]) {
    const pace = createPace(coarse);
    const best = pace.level;
    run(pace, 60, () => 1 / 30);
    assert.equal(pace.level, best);
    assert.equal(run(pace, 60, () => 1 / 30).length, 1);
  }
});

test('a small display skips the step that would change nothing', () => {
  const pace = createPace(false);
  while (!pace.step(1 / 30, 1440 * 900));
  assert.equal(pace.level.quality, 1);
});
