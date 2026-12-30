import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { artworkWidth, artworkHeight, framing, width, height } from '../landscape/camera.js';
import { readRagdoll } from '../landscape/model.js';
import { createSound, seaLoop } from '../landscape/sound.js';
import { createRig } from '../landscape/rig.js';

function read(file) {
  return readFileSync(new URL('../' + file, import.meta.url));
}
const packed = read('assets/cat.glb.gz');
const file = gunzipSync(packed);
const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength);
const model = readRagdoll(bytes);
const eye = [0, 0];
const near = (a, b, tolerance = 1e-5) => assert.ok(Math.abs(a - b) < tolerance, a + ' ≠ ' + b);

test('the published primitive matches the skinning, UV and morph bindings', () => {
  const { bones, P, N, color, J, W, coat, flow, uv, indices, blink, inhale } = model;
  assert.equal(bones.length, 32);
  assert.equal(bones.filter(b => b.name.startsWith('Tail.')).length, 8);
  assert.ok(bones.every((b, i) => b.parent < i && b.center.every(Number.isFinite)));
  assert.ok(indices instanceof Uint16Array);
  assert.equal(indices.length % 3, 0);
  const count = P.length / 3;
  assert.ok(indices.every(i => i < count));
  for (const array of [P, N, coat, flow, blink, inhale]) {
    assert.equal(array.length, count * 3);
    assert.ok(array.every(Number.isFinite));
  }
  for (const array of [color, J, W]) assert.equal(array.length, count * 4);
  assert.equal(uv.length, count * 2);
  assert.ok(uv.every(v => v >= 0 && v <= 1));
  assert.ok(model.albedo instanceof Uint8Array);
  assert.deepEqual([...model.albedo.subarray(0, 3)], [255, 216, 255]);
  assert.deepEqual([...model.albedo.subarray(-2)], [255, 217]);
  // Chrome's new JPEG decoder rejects the color profile that Blender writes.
  assert.ok(!Buffer.from(model.albedo).includes('ICC_PROFILE'));
  assert.ok(color.some((c, i) => i % 4 === 3 && !c) && color.some((c, i) => i % 4 === 3 && c > 0));
  assert.ok(blink.some(x => x !== 0) && inhale.some(x => x !== 0));
  for (let i = 0; i < count; i++) {
    near(W[4 * i] + W[4 * i + 1] + W[4 * i + 2] + W[4 * i + 3], 1);
    near(Math.hypot(N[3 * i], N[3 * i + 1], N[3 * i + 2]), 1, 0.012);
    assert.ok(coat[3 * i] >= 0 && coat[3 * i + 1] >= 0 && coat[3 * i + 1] <= 1);
    assert.ok(Number.isInteger(coat[3 * i + 2]));
  }
  assert.ok(J.every(index => index < bones.length));
  assert.throws(() => readRagdoll(bytes.slice(0, -64)), /GLB/);
});

test('the independent eyes use the original iris paintings behind the moving lids', () => {
  const { bones, P, J, W, coat, uv, indices, blink, arc } = model;
  const count = P.length / 3;
  assert.equal(arc.length, count * 2);
  assert.ok(arc.every(Number.isFinite));
  const head = bones.findIndex(b => b.name === 'Head');
  // glTF duplicates vertices along the UV seam below the left iris.
  const sides = [new Set(), new Set()];
  let line = 0;
  for (let i = 0; i < count; i++) {
    if (coat[3 * i + 2] !== 8) {
      // Whiskers and everything away from the eyes are far from the line.
      if (arc[2 * i + 1] < 1.14) line++;
      else assert.ok(arc[2 * i + 1] <= 3 && (coat[3 * i + 2] === 5 || arc[2 * i + 1] === 3));
      continue;
    }
    const left = P[3 * i] > 0;
    sides[left ? 0 : 1].add(P.subarray(3 * i, 3 * i + 3).join());
    assert.deepEqual([J[4 * i], W[4 * i]], [head, 1]);
    assert.deepEqual([...blink.subarray(3 * i, 3 * i + 3), ...arc.subarray(2 * i, 2 * i + 2)], [0, 0, 0, 0, 3]);
    // The two eyes occupy three separate regions in Meshy's 2K atlas.
    const u = uv[2 * i] * 2048,
      v = uv[2 * i + 1] * 2048;
    const nearPatch = (x, y) => Math.hypot(u - x, v - y) < 65;
    assert.ok(left ? nearPatch(431, 1833) || nearPatch(979, 1034) : nearPatch(1301, 1018));
  }
  for (let i = 0; i < indices.length; i += 3) {
    if (coat[3 * indices[i] + 2] !== 8) continue;
    const [a, b, c] = indices.subarray(i, i + 3);
    // No triangle may interpolate between islands, even at the lower lid.
    for (const v of [b, c]) {
      assert.ok(Math.hypot(uv[2 * a] - uv[2 * v], uv[2 * a + 1] - uv[2 * v + 1]) < 0.012);
    }
  }
  assert.ok(sides[0].size > 100 && sides[0].size === sides[1].size);
  assert.ok(line > 600 && line < 1400, line);
});

test('the model stays within budget, with long fur reserved for the ruff and plume', () => {
  assert.ok(model.indices.length / 3 >= 27000 && model.indices.length / 3 <= 31000);
  assert.ok(packed.length < 1.9e6, packed.length + ' bytes');
  const height = Array.from({ length: 10 }, () => []);
  for (let i = 0; i < model.P.length; i += 3) {
    const part = model.coat[i + 2];
    height[part].push(model.coat[i]);
    if (part >= 8) {
      near(model.coat[i], 0);
      near(Math.hypot(...model.flow.subarray(i, i + 3)), 0);
    }
  }
  const mean = height.map(list => list.reduce((a, b) => a + b, 0) / list.length);
  assert.ok(mean.every(Number.isFinite));
  assert.ok(mean[1] > mean[0] && mean[4] > mean[0]);
  assert.ok(mean[0] > mean[2] && mean[2] > mean[3]);
  assert.ok(mean[6] > mean[5]);
  // Longer fibers would break the outline of the ears.
  assert.ok(height[7].every(h => h > 0 && h < 0.005));
});

test('every lock carries a root, a unit normal, four offsets and normalized bone weights', () => {
  const { guides } = model;
  const data = new DataView(guides.buffer, guides.byteOffset, guides.byteLength);
  assert.equal(data.byteLength % 64, 0);
  const parts = new Set();
  for (let i = 0; i < data.byteLength; i += 64) {
    for (const k of [0, 4, 8, 52, 56, 60]) assert.ok(Number.isFinite(data.getFloat32(i + k, true)));
    near(Math.hypot(...[36, 37, 38].map(k => data.getInt8(i + k))) / 127, 1, 0.012);
    parts.add(guides[i + 39]);
    let total = 0;
    for (let j = 0; j < 4; j++) {
      total += guides[i + 48 + j];
      assert.ok(guides[i + 44 + j] < 32);
    }
    assert.equal(total, 255);
    assert.ok(guides.subarray(i + 12, i + 36).some(x => x !== 0));
  }
  assert.deepEqual([...parts].sort(), [0, 1, 2, 3, 4, 5, 6, 7]);
});

function readLocks(...parts) {
  const { guides } = model;
  const data = new DataView(guides.buffer, guides.byteOffset, guides.byteLength);
  const locks = [];
  for (let i = 0; i < guides.length; i += 64) {
    if (!parts.includes(guides[i + 39])) continue;
    const vector = offset => [0, 4, 8].map(k => data.getFloat32(i + offset + k, true));
    locks.push({
      part: guides[i + 39],
      root: vector(0),
      normal: [36, 37, 38].map(k => data.getInt8(i + k)),
      tip: [30, 32, 34].map(k => data.getInt16(i + k, true) / 32767),
      travel: vector(52)
    });
  }
  return locks;
}

// The nearest lock to a vertex, on the same side of the skin.
function nearestLock(locks, i) {
  const { P, N } = model;
  let gap = Infinity;
  let nearest;
  for (const lock of locks) {
    const distance = Math.hypot(...lock.root.map((x, k) => x - P[i + k]));
    if (distance < gap && lock.normal.reduce((sum, x, k) => sum + x * N[i + k], 0) > 0) {
      gap = distance;
      nearest = lock;
    }
  }
  return { gap, nearest };
}

test('fur covers the face and both sides of the ears, and follows the lids', () => {
  const { P, coat, blink } = model;
  const locks = readLocks(5, 6, 7);
  const gaps = { 5: [], 7: [] };
  let lids = 0;
  for (let i = 0; i < P.length; i += 3) {
    const part = coat[i + 2];
    if (part !== 5 && part !== 7) continue;
    const { gap, nearest } = nearestLock(locks, i);
    gaps[part].push(gap);
    if (gap > 0.003 || Math.hypot(...blink.subarray(i, i + 3)) < 0.01) continue;
    assert.ok(Math.hypot(...nearest.travel.map((x, k) => x - blink[i + k])) < 0.006);
    lids++;
  }
  assert.ok(lids > 20);
  assert.ok(Math.max(...gaps[7]) < 0.012, 'bare ears');
  // Only the nose, the mouth and the edges of the lids are bare.
  assert.ok(gaps[5].filter(gap => gap < 0.015).length > 0.9 * gaps[5].length, 'bare face');
});

test('short fur covers the paws down to their soles', () => {
  const { P, N, coat } = model;
  const locks = readLocks(2, 3);
  const gaps = [];
  for (let i = 0; i < P.length; i += 3) {
    if (coat[i + 2] === 3 && N[i + 1] > -0.4) gaps.push(nearestLock(locks, i).gap);
  }
  assert.ok(gaps.length > 1000);
  assert.ok(gaps.filter(gap => gap < 0.012).length > 0.98 * gaps.length, 'bare paws');
  // Longer fur would hide the toes.
  const [leg, paw] = [2, 3].map(part => {
    const lengths = locks.filter(lock => lock.part === part).map(lock => Math.hypot(...lock.tip));
    return lengths.sort((a, b) => a - b)[lengths.length >> 1];
  });
  assert.ok(paw < 0.8 * leg, `${paw} on the paws, ${leg} on the legs`);
});

function boneMatrix(pose, name) {
  const offset = 16 * model.bones.findIndex(bone => bone.name === name);
  assert.ok(offset >= 0, name);
  return pose.matrices.slice(offset, offset + 16);
}

function playUntil(rig, from, to) {
  let pose;
  for (let i = Math.round(from * 30) + 1; i <= Math.round(to * 30); i++) pose = rig.pose(i / 30, 1 / 30);
  return pose;
}

// A new rig shows the cat before any gesture, only breathing and drifting.
function resting(time) {
  return createRig(model, () => 0.999).pose(time);
}

// Radians between the same bone in two poses.
function turn(pose, rest, name) {
  const [a, b] = [pose, rest].map(p => boneMatrix(p, name));
  return Math.acos(Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / Math.hypot(b[0], b[1], b[2]) ** 2));
}

// Pixels of the painting between the shadows of Tail.08 in two poses.
function reach(pose, rest) {
  return Math.hypot(pose.shadow[6] - rest.shadow[6], pose.shadow[7] - rest.shadow[7]);
}

test('idle flicks open the end of the tail once or twice and leave the root alone', () => {
  for (const [sample, beats] of [
    [0.5, 1],
    [0, 2]
  ]) {
    const cat = createRig(model, () => sample);
    let count = 0,
      open = false,
      furthest = 0;
    for (let i = 1; i <= 4.9 * 30; i++) {
      const pose = cat.pose(i / 30, 1 / 30);
      const rest = resting(i / 30);
      for (const name of ['Pelvis', 'Chest']) assert.deepEqual(boneMatrix(pose, name), boneMatrix(rest, name));
      assert.ok(turn(pose, rest, 'Tail.04') < 0.02);
      const bend = turn(pose, rest, 'Tail.07');
      if (bend > 0.25 && !open) count++;
      if (bend > 0.25) open = true;
      else if (bend < 0.1) open = false;
      furthest = Math.max(furthest, reach(pose, rest));
    }
    assert.equal(count, beats);
    assert.ok(furthest > 15 && furthest < 40, 'Tail.08 moved ' + furthest);
  }
});

test('slow swishes start at the tail root and keep the plume beside the left haunch', () => {
  const cat = createRig(model, () => 0.5);
  let root = 0,
    furthest = 0;
  for (let i = 1; i <= 26 * 30; i++) {
    const pose = cat.pose(i / 30, 1 / 30);
    assert.ok(pose.shadow[6] > 1100 && pose.shadow[6] < 1200, 'Tail.08 at ' + pose.shadow[6]);
    if (i <= 21 * 30) continue;
    const rest = resting(i / 30);
    root = Math.max(root, turn(pose, rest, 'Tail.02'));
    furthest = Math.max(furthest, reach(pose, rest));
  }
  assert.ok(root > 0.15 && root < 0.4, 'Tail.02 turned ' + root);
  assert.ok(furthest > 15 && furthest < 60, 'Tail.08 moved ' + furthest);
});

test('the end of the tail can be stroked where a flick carries it', () => {
  const cat = createRig(model, () => 0.5);
  playUntil(cat, 0, 3.3);
  assert.equal(cat.pick(1135, 724, eye), null);
  playUntil(cat, 3.3, 3.8);
  assert.equal(cat.pick(1135, 724, eye)?.part, 4);
  playUntil(cat, 3.8, 4.5);
  assert.equal(cat.pick(1135, 724, eye), null);
});

test('seated stretches leave the feet, pelvis and tail where they were', () => {
  const cat = createRig(model, () => 0.5);
  const stretch = playUntil(cat, 0, 14.1);
  const upright = resting(14.1);
  for (const name of ['Pelvis', 'FrontPaw.L', 'FrontPaw.R', 'HindPaw.L', 'HindPaw.R', 'Tail.08']) {
    assert.deepEqual(boneMatrix(stretch, name), boneMatrix(upright, name));
  }
  assert.notDeepEqual(boneMatrix(stretch, 'Chest'), boneMatrix(upright, 'Chest'));
  assert.ok(stretch.blink > 0.6 && stretch.breath > upright.breath);
  assert.deepEqual(boneMatrix(playUntil(cat, 14.1, 17), 'Chest'), boneMatrix(upright, 'Chest'));
});

test('petting eases out of a stretch and defers further idle gestures until release', () => {
  const cat = createRig(model, () => 0.5);
  const rest = boneMatrix(cat.pose(0), 'Chest');
  const raised = boneMatrix(playUntil(cat, 0, 14.1), 'Chest');
  cat.touch(cat.pick(1250, 610, eye), 1, true);
  assert.deepEqual(boneMatrix(cat.pose(14.1), 'Chest'), raised);
  assert.notDeepEqual(boneMatrix(playUntil(cat, 14.1, 14.3), 'Chest'), rest);
  playUntil(cat, 14.3, 15);
  for (let i = 16; i <= 50; i++) assert.deepEqual(boneMatrix(playUntil(cat, i - 1, i), 'Chest'), rest);
  cat.release();
  assert.deepEqual(boneMatrix(playUntil(cat, 50, 54), 'Chest'), rest);
  assert.notDeepEqual(boneMatrix(playUntil(cat, 54, 58), 'Chest'), rest);
});

test('idle timing follows scene time across frame rates and paused redraws', () => {
  function play(hz) {
    let seed = 123;
    const rig = createRig(model, () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    });
    const samples = [];
    for (let i = 1; i <= hz * 90; i++) {
      const pose = rig.pose(i / hz, 1 / hz);
      if (i % hz) continue;
      const snapshot = pose.matrices.slice();
      assert.deepEqual(rig.pose(i / hz, 0).matrices, snapshot);
      samples.push(snapshot);
    }
    return samples;
  }
  assert.deepEqual(play(15), play(60));
});

// Moves a point by a unit quaternion and its dual part.
function transform([x, y, z, w, dx, dy, dz, dw], [a, b, c]) {
  const u = [y * c - z * b + w * a, z * a - x * c + w * b, x * b - y * a + w * c];
  return [
    a + 2 * (y * u[2] - z * u[1] + w * dx - dw * x + y * dz - z * dy),
    b + 2 * (z * u[0] - x * u[2] + w * dy - dw * y + z * dx - x * dz),
    c + 2 * (x * u[1] - y * u[0] + w * dz - dw * z + x * dy - y * dx)
  ];
}

test('the quaternions sent to the shader place every joint where its matrix does', () => {
  const rig = createRig(model, () => 0.5);
  rig.touch(rig.pick(1250, 610, eye), 1, true);
  const pose = playUntil(rig, 0, 2);
  assert.equal(pose.duals.length, 8 * model.bones.length);
  model.bones.forEach(({ name, center }, i) => {
    const m = boneMatrix(pose, name),
      dual = pose.duals.subarray(8 * i, 8 * i + 8);
    near(Math.hypot(...dual.subarray(0, 4)), 1);
    const rest = center.map(v => v * pose.size);
    const moved = transform(dual, rest);
    for (let k = 0; k < 3; k++) {
      near(moved[k], m[k] * center[0] + m[4 + k] * center[1] + m[8 + k] * center[2] + m[12 + k]);
    }
  });
});

test('the current pose, camera and frontmost surface determine the part under the finger', () => {
  const rig = createRig(model);
  for (const [x, y, part] of [
    [1210, 460, 7],
    [1230, 480, 5],
    [1237, 499, 5],
    [1225, 545, 1],
    [1250, 610, 0],
    [1180, 756, 4]
  ]) {
    assert.equal(rig.pick(x, y, eye).part, part);
  }
  assert.equal(rig.pick(836, 507, eye), null);
  assert.equal(rig.pick(1233, 610, [0.028, 0]).part, 0);
  const hit = rig.pick(1250, 610, eye);
  rig.touch(hit, 1, true);
  let pose;
  for (let i = 1; i <= 120; i++) pose = rig.pose(i / 60, 1 / 60);
  // The same point on screen now belongs to the cheek as the content cat lowers its head.
  assert.equal(rig.pick(1237, 499, eye).part, 6);
  assert.equal(pose.count, 1);
  assert.equal(pose.marks[3], 1);
  for (let i = 0; i < 3; i++) near(pose.marks[i], hit.p[i]);
  assert.ok(pose.happy > 0.6);
  rig.release();
  for (let i = 1; i <= 360; i++) pose = rig.pose(2 + i / 60, 1 / 60);
  assert.equal(pose.count, 0);
  assert.ok(pose.happy < 0.01);
});

// Measure roll relative to the neck so that nodding doesn't affect the angle.
function headTilt(pose) {
  const head = boneMatrix(pose, 'Head');
  const neck = boneMatrix(pose, 'Neck');
  const up = i => neck[4] * head[i] + neck[5] * head[i + 1] + neck[6] * head[i + 2];
  return Math.atan2(up(0), up(4));
}

test('a mouse sweep across the head never flips the tilt between cheeks', () => {
  const rig = createRig(model, () => 0.5);
  const camera = [0.014, 0.0004];
  const sweep = [1286, 1286, 1286, 1284, 1279, 1272, 1262, 1246, 1239, 1231, 1219, 1214, 1209];
  let previous = headTilt(rig.pose(0));
  const sides = new Set();
  for (const [i, x] of sweep.entries()) {
    const hit = rig.pick(x, 500, camera);
    if (hit?.part === 6) sides.add(Math.sign(hit.p[0]));
    // Beside the cheek there is no coat to stroke, and scene.js lets go.
    if (hit) rig.touch(hit, 0.5);
    else rig.release();
    const tilt = headTilt(rig.pose((i + 1) / 60, 1 / 60));
    assert.ok(Math.abs(tilt - previous) < 0.025, 'jump at x=' + x);
    previous = tilt;
  }
  assert.equal(sides.size, 2);
});

test('switching cheeks while held eases through neutral at different frame rates', () => {
  const runs = [15, 30, 60, 120].map(hz => {
    const rig = createRig(model, () => 0.5);
    const cheek = x => rig.touch({ part: 6, p: [x, 0.94, 0.25] }, 1, true);
    cheek(-0.12);
    const before = headTilt(playUntil(rig, 0, 1));
    assert.ok(before > 0.2);
    cheek(0.12);
    near(headTilt(rig.pose(1, 0)), before);
    const samples = [];
    for (let i = 1; i <= hz; i++) {
      const tilt = headTilt(rig.pose(1 + i / hz, 1 / hz));
      if (i % (hz / 15) === 0) samples.push(tilt);
    }
    assert.ok(samples[0] > 0 && samples[0] < before);
    assert.ok(samples[2] < 0 && samples.at(-1) < -0.2);
    rig.release();
    near(headTilt(playUntil(rig, 2, 5)), headTilt(resting(5)), 0.002);
    return samples;
  });
  for (const run of runs.slice(1)) run.forEach((value, i) => near(value, runs[0][i]));
});

test('slow strokes leave a continuous, bounded trail and opposite sweeps comb opposite ways', () => {
  for (const sign of [-1, 1]) {
    const rig = createRig(model);
    let pose;
    for (let i = 0; i < 100; i++) {
      rig.touch({ part: 0, p: [0.08, 0.48 + 0.004 * i * sign, 0.03] }, 1, true);
      pose = rig.pose(i / 120, 1 / 120);
    }
    assert.equal(pose.count, 8);
    assert.ok(sign * pose.strokes[1] > 0.9);
    assert.ok(pose.marks[7] > 0 && pose.marks[7] < 1);
    rig.touch({ part: 7, p: [0.15, 1.1, 0.35] }, 1, true);
    assert.deepEqual([...pose.strokes.slice(0, 3)], [0, 0, 0]);
  }
});

test('spring rebound and settling agree across frame rates', () => {
  const results = [15, 30, 60, 120].map(hz => {
    const rig = createRig(model);
    rig.touch(rig.pick(1250, 610, eye), 1, true);
    rig.release();
    const samples = [];
    for (let frame = 1; frame <= hz; frame++) {
      const p = rig.pose(frame / hz, 1 / hz);
      if (frame % (hz / 5) === 0) samples.push(p.count ? p.marks[3] : 0);
    }
    return samples;
  });
  const [base, ...rest] = results;
  assert.ok(base[0] > 0 && base[0] < 1 && base[1] < 0 && base.at(-1) === 0);
  for (const run of rest) run.forEach((value, i) => near(value, base[i]));
});

test('portrait, landscape and wide frames keep the cat visible and round-trip touch coordinates', () => {
  for (const [w, h, x, y] of [
    [320, 471, 0.83, 0.5],
    [360, 740, 0.83, 0.5],
    [390, 701, 0.83, 0.5],
    [740, 370, 0.75, 0.76],
    [1280, 720, 0.75, 0.68],
    [3840, 2160, 0.75, 0.68],
    [1920, 780, 0.75, 0.76],
    [2560, 768, 0.75, 0.76]
  ]) {
    const [sx, sy, dx, dy] = framing(w, h, x, y, 1.05);
    near(sx * w, sy * h);
    for (const [u, v] of [
      [1200, 438],
      [1040, 730],
      [1278, 790],
      [1440, 750]
    ]) {
      const px = sx * u + dx,
        py = sy * v + dy;
      assert.ok(px >= 0 && px <= 1 && py >= 0 && py <= 1);
      near((px - dx) / sx, u);
      near((py - dy) / sy, v);
    }
  }
});

test('the 4K still and moving scene use the same crop and picking coordinates', () => {
  const [sx, sy, dx, dy] = framing(artworkWidth, artworkHeight, 0.5, 0.5);
  near(sx * width, 1);
  near(sy * height / 2 + dy, 0.5);
  for (const [w, h, x, y] of [[390, 701, 0.83, 0.5], [3840, 2160, 0.75, 0.68], [2560, 900, 0.75, 0.76]]) {
    const [a, b, left, top] = framing(w, h, x, y, 1.05);
    const cover = Math.max(w / artworkWidth, h / artworkHeight);
    const stillX = artworkWidth * cover / w;
    const stillY = artworkHeight * cover / h;
    // Apply the still's CSS object-fit, object-position and centered zoom to the cat.
    near(a * 1230 + left, ((sx * 1230 + dx) * stillX + (1 - stillX) * x - 0.5) * 1.05 + 0.5);
    near(b * 550 + top, ((sy * 550 + dy) * stillY + (1 - stillY) * y - 0.5) * 1.05 + 0.5);
  }
});

test('the still is a 4K WebP, and phones and the scene get smaller pictures', () => {
  assert.deepEqual([artworkWidth, artworkHeight], [3840, 2160]);
  const page = read('index.html').toString();
  for (const [name, width, limit] of [
    ['still', 3840, 0.9e6],
    ['still-phone', 2560, 0.3e6],
    ['background', 2560, 0.35e6],
    ['terrain', 2560, 0.35e6]
  ]) {
    const data = read('assets/' + name + '.webp');
    assert.equal(data.toString('ascii', 8, 16), 'WEBPVP8 ');
    assert.equal(data.readUInt16LE(26) & 16383, width);
    assert.equal(data.readUInt16LE(28) & 16383, (width * artworkHeight) / artworkWidth);
    assert.ok(data.length < limit, name + ' has ' + data.length + ' bytes');
    assert.equal(page.includes(`"assets/${name}.webp"`), name.startsWith('still'));
    if (!name.startsWith('still')) continue;
    const small = read('assets/' + name + '.avif'), size = small.indexOf('ispe');
    assert.equal(small.toString('ascii', 4, 12), 'ftypavif');
    assert.deepEqual([small.readUInt32BE(size + 8), small.readUInt32BE(size + 12)], [width, (width * 9) / 16]);
    assert.ok(small.length < data.length / 1.5);
    assert.ok(page.indexOf(`"assets/${name}.avif"`) < page.indexOf(`"assets/${name}.webp"`));
  }
});

function soundTest(load) {
  const sea = {};
  const audio = { created: 0, waves: 0, starts: 0, stops: 0 };
  class Context {
    constructor() {
      audio.created++;
      audio.context = this;
    }
    sampleRate = 44100;
    currentTime = 0;
    state = 'running';
    async resume() {
      this.state = 'running';
    }
    createBuffer(channels, length) {
      assert.equal(channels, 1);
      audio.samples = new Float32Array(length);
      return { getChannelData: () => audio.samples };
    }
    createBufferSource() {
      return {
        start() {
          assert.equal(this.loop, true);
          if (this.buffer === sea) {
            assert.deepEqual([this.loopStart, this.loopEnd], seaLoop);
            audio.waves++;
          } else audio.starts++;
        },
        stop() {
          if (this.buffer === sea) audio.waves--;
          else audio.stops++;
        },
        connect: dest => dest
      };
    }
    createGain() {
      return {
        gain: {
          setTargetAtTime(v) {
            audio.level = v;
          }
        },
        connect() {}
      };
    }
  }
  const button = {
    addEventListener(_, listener) {
      this.click = listener;
    },
    setAttribute(name, value) {
      this[name] = value;
    }
  };
  const sound = createSound(button, Context, async () => {
    await load?.();
    return sea;
  });
  sound.setVisible(true);
  return { audio, button, sound };
}

test('the recording of the sea goes on at both ends of its loop', () => {
  const data = read('assets/ambience.m4a');
  const header = data.indexOf('mvhd');
  const duration = data.readUInt32BE(header + 20) / data.readUInt32BE(header + 16);
  const [start, end] = seaLoop;
  assert.ok(start >= 0.2 && duration - end >= 0.2, duration + ' seconds');
  assert.ok(data.length < 1.2e6);
});

test('the sea starts on opt-in, the cat purrs on contact and mute stops both', async () => {
  const { audio, button, sound } = soundTest();
  sound.updatePurr(1);
  assert.equal(audio.created, 0);
  await button.click();
  assert.equal(button['aria-pressed'], 'true');
  assert.equal(audio.waves, 1);
  assert.equal(audio.level, 0.45);
  sound.updatePurr(0.1);
  assert.equal(audio.starts, 0);
  sound.updatePurr(0.95);
  sound.updatePurr(0.96);
  assert.equal(audio.starts, 1);
  const { samples } = audio;
  assert.ok(audio.level > 0 && audio.level < 0.15 && samples.every(Number.isFinite));
  assert.ok(samples.some(v => v > 0.1));
  near(samples[0], 0);
  near(samples.at(-1), 0);
  sound.updatePurr(0);
  assert.equal(audio.stops, 1);
  assert.equal(audio.level, 0);
  assert.equal(audio.waves, 1);
  sound.updatePurr(0.9);
  await button.click();
  assert.equal(button['aria-pressed'], 'false');
  assert.equal(audio.stops, 2);
  assert.equal(audio.level, 0);
  assert.equal(audio.waves, 0);
});

test('returning to the scene resumes only the waves', async () => {
  const { audio, button, sound } = soundTest();
  await button.click();
  sound.updatePurr(0.9);
  sound.setVisible(false);
  assert.equal(audio.waves, 0);
  assert.equal(audio.stops, 1);
  sound.setVisible(true);
  sound.setVisible(true);
  assert.equal(audio.waves, 1);
  assert.equal(audio.created, 1);
  assert.equal(audio.starts, 1);
});

test('returning to the scene resumes interrupted audio, unless it is muted', async () => {
  const { audio, button, sound } = soundTest();
  await button.click();
  sound.setVisible(false);
  audio.context.state = 'interrupted';
  sound.setVisible(true);
  assert.equal(audio.context.state, 'running');
  await button.click();
  audio.context.state = 'interrupted';
  sound.setVisible(false);
  sound.setVisible(true);
  assert.equal(audio.context.state, 'interrupted');
});

test('muting during the sea download keeps it silent until the next opt-in', async () => {
  let downloads = 0;
  const started = Promise.withResolvers();
  const download = Promise.withResolvers();
  const { audio, button } = soundTest(() => {
    downloads++;
    started.resolve();
    return download.promise;
  });
  assert.equal(downloads, 0);
  const loading = button.click();
  await started.promise;
  await button.click();
  download.resolve();
  await loading;
  assert.equal(audio.waves, 0);
  await button.click();
  assert.equal(audio.waves, 1);
  assert.equal(downloads, 1);
});

// Radians that the head is lower than at rest.
function bow(pose, rest) {
  const [a, b] = [pose, rest].map(p => {
    const head = boneMatrix(p, 'Head');
    return Math.atan2(head[9], Math.hypot(head[8], head[10]));
  });
  return a - b;
}

const crown = { part: 5, p: [0, 1.1, 0.3] };

test('petting the head bows it until the hand is gone, and petting elsewhere leaves it up', () => {
  for (const [x, y, part, bows] of [
    [1210, 460, 7, true],
    [1230, 480, 5, true],
    [1205, 505, 6, true],
    [1225, 545, 1, false],
    [1250, 610, 0, false],
    [1180, 756, 4, false]
  ]) {
    for (const held of [false, true]) {
      const cat = createRig(model, () => 0.999);
      const hit = cat.pick(x, y, eye);
      assert.equal(hit.part, part);
      let pose;
      for (let i = 1; i <= 30; i++) {
        cat.touch(hit, held ? 1 : 0.5, held);
        pose = cat.pose(i / 30, 1 / 30);
      }
      const angle = bow(pose, resting(1));
      assert.ok(
        bows ? angle > 0.3 && angle < 0.45 : Math.abs(angle) < 0.05,
        angle + ' rad with a hand on part ' + part
      );
      cat.release();
      near(bow(playUntil(cat, 1, 4), resting(4)), 0, 0.02);
    }
  }
});

test('the head stays down under a mouse that rests on it, until the mouse leaves', () => {
  const cat = createRig(model, () => 0.999);
  cat.touch(crown, 0.5);
  assert.ok(bow(playUntil(cat, 0, 8), resting(8)) > 0.3);
  cat.release();
  near(bow(playUntil(cat, 8, 11), resting(11)), 0, 0.02);
});

test('the head comes up again under a finger that slides on to the back', () => {
  const cat = createRig(model, () => 0.999);
  cat.touch(crown, 1, true);
  assert.ok(bow(playUntil(cat, 0, 2), resting(2)) > 0.3);
  cat.touch(cat.pick(1250, 610, eye), 1, true);
  assert.ok(bow(playUntil(cat, 2, 5), resting(5)) < 0.1);
});

test('the head stays down under a mouse that moves around its edge', () => {
  for (const path of [
    // To and fro over the ears, between the face and the back of the head.
    t => [1230 - 55 * Math.cos(1.5 * t), 480 - 42 * Math.abs(Math.sin(1.5 * t))],
    // Level with the chin.
    t => [1265 + 6 * Math.cos(6 * t), 523]
  ]) {
    const [cat, untouched] = [0, 1].map(() => createRig(model, () => 0.999));
    for (let i = 1; i <= 120; i++) {
      const [x, y] = path(i / 30);
      const hit = cat.pick(x, y, eye);
      if (hit) cat.touch(hit, 0.5);
      else cat.release();
      const angle = bow(cat.pose(i / 30, 1 / 30), untouched.pose(i / 30, 1 / 30));
      assert.ok(i < 30 || angle > 0.3, angle + ' rad with the mouse at ' + [x, y]);
    }
  }
});

test('the head bows gently and stays down between two strokes at any frame rate', () => {
  for (const hz of [30, 60, 120]) {
    const [cat, untouched] = [0, 1].map(() => createRig(model, () => 0.999));
    const angles = [0];
    for (let i = 1; i <= 5 * hz; i++) {
      // Half a second passes between strokes.
      if (i % hz < hz / 2) cat.touch(crown, 0.5);
      angles.push(bow(cat.pose(i / hz, 1 / hz), untouched.pose(i / hz, 1 / hz)));
    }
    const speeds = angles.slice(1).map((angle, i) => Math.abs(angle - angles[i]) * hz);
    assert.ok(speeds[0] < 0.5 * Math.max(...speeds), 'jerk at ' + hz + ' Hz');
    const down = angles.slice(1.5 * hz);
    assert.ok(Math.max(...down) - Math.min(...down) < 0.05, 'the head bobs at ' + hz + ' Hz');
  }
});

// The quaternion and dual part that the shader blends for a point of the coat.
function blend(duals, joints, weights) {
  const q = new Float64Array(8),
    first = 8 * joints[0];
  joints.forEach((joint, k) => {
    let same = 0;
    for (let n = 0; n < 4; n++) same += duals[first + n] * duals[8 * joint + n];
    for (let n = 0; n < 8; n++) q[n] += (same < 0 ? -1 : 1) * weights[k] * duals[8 * joint + n];
  });
  const length = Math.hypot(...q.subarray(0, 4));
  return q.map(v => v / length);
}

// Counts the locks of the ruff that reach more than limit under the skin.
function sunkenLocks({ duals, size, breath }, limit) {
  const { P, N, J, W, coat, inhale, guides } = model;
  const axes = [0, 1, 2],
    cell = 0.05 * size,
    skin = new Map();
  for (let v = 0, j = 0; v < P.length; v += 3, j += 4) {
    // The legs, the haunches, the eyes and the whiskers are out of reach.
    if (P[v + 1] < 0.4 || coat[v + 2] > 7) continue;
    const q = blend(duals, J.subarray(j, j + 4), W.subarray(j, j + 4));
    const rest = axes.map(k => size * (P[v + k] + breath * inhale[v + k]));
    const p = transform(q, rest),
      n = transform([...q.subarray(0, 4), 0, 0, 0, 0], N.subarray(v, v + 3));
    const key = p.map(x => Math.floor(x / cell)).join();
    if (!skin.has(key)) skin.set(key, []);
    skin.get(key).push([p, n]);
  }
  function depth(p) {
    const [x, y, z] = p.map(v => Math.floor(v / cell) - 1);
    let nearest = Infinity,
      below = 0;
    for (let i = 0; i < 27; i++) {
      const key = [x + (i % 3), y + (Math.floor(i / 3) % 3), z + Math.floor(i / 9)].join();
      for (const [s, n] of skin.get(key) ?? []) {
        const a = s[0] - p[0],
          b = s[1] - p[1],
          c = s[2] - p[2];
        const distance = a * a + b * b + c * c;
        if (distance > nearest) continue;
        nearest = distance;
        below = a * n[0] + b * n[1] + c * n[2];
      }
    }
    return below / size;
  }
  const data = new DataView(guides.buffer, guides.byteOffset, guides.byteLength);
  let count = 0;
  for (let i = 0; i < guides.length; i += 64) {
    if (guides[i + 39] !== 1) continue;
    const q = blend(duals, guides.subarray(i + 44, i + 48), guides.subarray(i + 48, i + 52));
    const root = axes.map(k => data.getFloat32(i + 4 * k, true) + breath * data.getFloat32(i + 52 + 4 * k, true));
    const sunk = [12, 18, 24, 30].some(offset => {
      const p = root.map((v, k) => size * (v + (0.4 * data.getInt16(i + offset + 2 * k, true)) / 32767));
      return depth(transform(q, p)) > limit;
    });
    if (sunk) count++;
  }
  return count;
}

test('the ruff lies on the back while the cat sits still and while it bows', () => {
  for (const petted of [false, true]) {
    const cat = createRig(model, () => 0.999);
    if (petted) cat.touch(crown, 1, true);
    const count = sunkenLocks(playUntil(cat, 0, 2), 0.03);
    assert.ok(count < 5, count + ' locks sink into the skin' + (petted ? ' of the petted cat' : ''));
  }
});
