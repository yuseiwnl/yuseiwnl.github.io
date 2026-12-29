import { cx, horizon, lens } from './camera.js';
import { createPicker } from './pick.js';

const { sin, cos, exp, max, min } = Math;
const clamp = t => min(1, max(0, t));
const bell = x => exp(-x * x);

function ease(t) {
  const u = clamp(t);
  return u * u * (3 - 2 * u);
}

// A critically damped spring that moves the same at any frame rate.
function spring() {
  let value = 0,
    velocity = 0;
  return (target, rate, dt) => {
    const offset = value - target;
    const step = (velocity + rate * offset) * dt;
    const falloff = exp(-rate * dt);
    value += (offset + step) * falloff - offset;
    velocity = (velocity - rate * step) * falloff;
    return value;
  };
}

// Times are scene seconds, so hidden tabs and pauses don't use up a gesture.
function idleMotion(random) {
  const next = { flick: 2 + 3 * random(), stretch: 8 + 6 * random(), swish: 16 + 10 * random() };
  let motion = null;
  return (time, busy) => {
    if (busy) {
      // Ease out of an ongoing gesture.
      if (motion) motion.end = min(motion.end, time + 0.55);
      next.flick = max(next.flick, time + 2.5);
      next.stretch = max(next.stretch, time + 4);
      next.swish = max(next.swish, time + 4);
    }
    const kind = Object.keys(next).reduce((a, b) => (next[b] < next[a] ? b : a));
    const due = next[kind];
    if (time >= due) {
      const twice = kind === 'flick' && random() < 0.4;
      const duration =
        kind === 'stretch'
          ? 3.5 + 1.3 * random()
          : kind === 'swish'
            ? 4.2 + 1.2 * random()
            : (twice ? 1.5 : 0.9) + 0.3 * random();
      // A restored WebGL context can start well into the scene.
      const start = time >= due + duration ? time : due;
      const end = start + duration;
      const strength = kind === 'stretch' ? 0.75 + 0.25 * random() : 0.7 + 0.3 * random();
      motion = { kind, start, duration, end, twice, strength };
      // Keep a quiet gap even if another gesture is due.
      for (const other in next) next[other] = max(next[other], end + (kind === 'flick' ? 0.8 : 2));
      const pause = kind === 'flick' ? 3 + 5 * random() : kind === 'swish' ? 20 + 20 * random() : 18 + 18 * random();
      next[kind] = end + pause;
    }
    if (motion && time >= motion.end) motion = null;
    return motion;
  };
}

// The root: the cat at pixel (x, y) of the hill, facing out to sea.
function placement(x, y, scale, yaw) {
  const z = 650 / (y - horizon + 0.087 * (x - 900));
  const c = scale * cos(yaw),
    s = scale * sin(yaw);
  // prettier-ignore
  return new Float32Array([
    -c, 0, -s, 0,
     0, -scale, 0, 0,
    -s, 0, c, 0,
    (x-cx)*z/lens, (y-horizon)*z/lens, z, 1
  ]);
}

// Turns m about an axis through (x, y, z), a point in bind space.
function rotate(m, x, y, z, axis, angle) {
  const i = ((axis + 1) % 3) * 4,
    j = ((axis + 2) % 3) * 4;
  const a = [x, y, z][i / 4],
    b = [x, y, z][j / 4];
  const c = cos(angle),
    s = sin(angle);
  for (let k = 0; k < 3; k++) {
    const u = m[i + k],
      v = m[j + k];
    m[i + k] = c * u + s * v;
    m[j + k] = c * v - s * u;
    m[12 + k] += (u - m[i + k]) * a + (v - m[j + k]) * b;
  }
}

// Joints as dual quaternions, which blend without thinning a twisted neck. The
// scale, which only the root has, is left out.
export function toDuals(matrices, size, duals) {
  for (let m = 0, d = 0; m < matrices.length; m += 16, d += 8) {
    const r = k => matrices[m + k] / size;
    const a = r(0),
      b = r(5),
      c = r(10);
    // Divide by the largest component. The root alone turns half a circle.
    let q;
    if (a + b + c > 0) q = [r(6) - r(9), r(8) - r(2), r(1) - r(4), 1 + a + b + c];
    else if (a > b && a > c) q = [1 + a - b - c, r(1) + r(4), r(2) + r(8), r(6) - r(9)];
    else if (b > c) q = [r(1) + r(4), 1 + b - a - c, r(6) + r(9), r(8) - r(2)];
    else q = [r(2) + r(8), r(6) + r(9), 1 + c - a - b, r(1) - r(4)];
    const length = Math.hypot(...q);
    const [x, y, z, w] = q.map(v => v / length);
    const tx = matrices[m + 12] / 2,
      ty = matrices[m + 13] / 2,
      tz = matrices[m + 14] / 2;
    duals.set([x, y, z, w], d);
    duals.set(
      [tx * w + ty * z - tz * y, ty * w + tz * x - tx * z, tz * w + tx * y - ty * x, -tx * x - ty * y - tz * z],
      d + 4
    );
  }
}

export function createRig(model, random = Math.random) {
  const idle = idleMotion(random);
  const root = placement(1278, 763, 0.451, 0.16);
  const size = Math.hypot(root[0], root[1], root[2]);
  const matrices = new Float32Array(16 * model.bones.length),
    duals = new Float32Array(8 * model.bones.length);
  const bones = model.bones.map(({ name, center, parent }, i) => ({
    name,
    center,
    parent,
    matrix: matrices.subarray(16 * i, 16 * i + 16)
  }));
  const hitSurface = createPicker(model, duals, size);
  const pressure = new Float32Array(10),
    response = new Float32Array(10);
  const marks = new Float32Array(8 * 4),
    strokes = new Float32Array(8 * 4);
  const velocity = new Float32Array(8);
  const tailJoints = ['Tail.04', 'Tail.06', 'Tail.08'].map(name => bones.find(b => b.name === name));
  const tail = bones.filter(b => b.name.startsWith('Tail.'));
  // The yaw of each joint in radians, from Tail.01 to the tip.
  const flick = [0, 0, 0, 0, 0.1, 0.24, 0.26, -0.5];
  const swish = [0.06, 0.22, 0.12, 0.05, 0.06, 0.08, 0.06, 0.03];
  // The tail curls round to the paws, so each joint rises along its own heading.
  const headings = tail.map((_, i) => {
    const [a, b] = i + 1 < tail.length ? [tail[i], tail[i + 1]] : [tail[i - 1], tail[i]];
    const x = b.center[0] - a.center[0],
      z = b.center[2] - a.center[2],
      length = Math.hypot(x, z);
    return [x / length, z / length];
  });
  const shadow = new Float32Array(9);
  let count = 0,
    last = null,
    held = false,
    trust = 0;
  let travel = 0,
    heldPart = -1,
    lastContact = -20;
  let time = 0,
    lastPet = -20,
    earTime = -20,
    earSide = 1,
    cheekSide = 0;
  let breath = 0,
    blink = 0;

  const leanTo = spring(),
    nodTo = spring();

  // The head bows to a hand above the chin. It stays down between strokes and under a resting hand.
  let onHead = false,
    lastHead = -20;
  const bowing = () => time - lastHead <= 0.65;

  function touch(hit, force, down = false) {
    const { p, part } = hit;
    const delta = last ? p.map((v, i) => v - last[i]) : [0, 0, 0];
    const length = Math.hypot(...delta);
    if (part === 7 && time - earTime > 0.45) {
      earTime = time;
      earSide = Math.sign(p[0]);
    }
    if (part === 6) cheekSide = Math.sign(p[0]);
    // Bowing slides some of the nape under the hand.
    onHead = p[1] > (bowing() ? 0.78 : 0.85);
    if (onHead) lastHead = time;
    // Crossing from an ear to the back starts a new stroke.
    const connected = last && length < 0.25;
    travel = connected ? travel + length : 0;
    if (!connected || travel >= 0.04) {
      marks.copyWithin(4, 0, 28);
      strokes.copyWithin(4, 0, 28);
      velocity.copyWithin(1, 0, 7);
      count = min(8, count + 1);
      travel = 0;
    }
    marks.set([...p, force]);
    velocity[0] = 0;
    if (!connected) {
      strokes.fill(0, 0, 3);
    } else if (length > 0.0001) {
      const blend = 1 - exp(-length * 43);
      for (let k = 0; k < 3; k++) strokes[k] += (delta[k] / length - strokes[k]) * blend;
      trust = min(1, trust + length * 0.37 * force);
    }
    const r = part === 4 ? 0.14 : part >= 5 ? 0.12 : 0.175;
    strokes[3] = 1 / (r * r);
    if (force > 0.55 && !held) trust = min(1, trust + 0.048);
    last = p;
    lastContact = lastPet = time;
    held = down;
    heldPart = part;
    pressure[part] = max(pressure[part], force);
  }

  function release() {
    last = null;
    if (held) lastContact = time;
    held = onHead = false;
  }

  function pose(seconds, dt = 0) {
    time = seconds;
    const age = time - lastPet;
    if (!held && age > 0.13) last = null;
    // A damped spring in closed form, so the released coat overshoots a little.
    const damping = 6.7,
      frequency = 7.3;
    const decay = exp(-damping * dt);
    const c = decay * cos(frequency * dt),
      s = (decay * sin(frequency * dt)) / frequency;
    for (let i = held ? 1 : 0; i < count; i++) {
      const x = marks[4 * i + 3],
        v = velocity[i];
      marks[4 * i + 3] = x * c + (v + damping * x) * s;
      velocity[i] = v * c - (damping * v + (damping ** 2 + frequency ** 2) * x) * s;
    }
    while (count && Math.abs(marks[4 * count - 1]) < 0.01 && Math.abs(velocity[count - 1]) < 0.08) count--;
    if (held) trust = min(1, trust + dt * 0.21);
    else if (time - lastContact > 0.65) trust *= exp(-dt * 1.45);
    const lean = leanTo(cheekSide * pressure[6], 14, dt);
    if (onHead) lastHead = time;
    const nod = nodTo(bowing() ? 1 : 0, 5, dt);

    for (let i = 0; i < pressure.length; i++) {
      response[i] += (pressure[i] - response[i]) * (1 - exp(-dt * 6.8));
      if (!held || i !== heldPart) pressure[i] *= exp(-dt * 2.55);
    }

    const head = max(response[5], response[8]),
      chin = response[6];
    const back = max(response[0], response[2]),
      stroke = response[4];
    const motion = idle(time, held || onHead || time - lastContact < 1.5);
    const phase = motion ? (time - motion.start) / motion.duration : 0;
    const strength = motion ? motion.strength * ease((motion.end - time) / 0.55) : 0;
    // Settle into the paws, push up from the chest, then tip the chin up.
    const stretch = motion?.kind === 'stretch' ? strength : 0;
    const reach = stretch * (ease((phase - 0.1) / 0.36) - ease((phase - 0.6) / 0.4));
    const arch = reach - 0.2 * stretch * bell((phase - 0.13) / 0.075) * ease(phase / 0.1);
    const chinUp = stretch * (ease((phase - 0.23) / 0.29) - ease((phase - 0.65) / 0.35));
    const inhale = 0.5 + 0.5 * sin(time * 1.87 + 0.19 * sin(time * 0.62));
    const happy = clamp(trust * 1.45);
    breath = inhale * (1 + 0.45 * happy) + back * 0.94 + 0.6 * reach;
    const slowBlink = bell(((time % 7.6) - 2.3) / 0.137) + bell(((time % 13.3) - 6.75) / 0.09);
    const squint = happy * (0.67 + 0.3 * sin(2.18 * time)) + head * 0.53 + chin * 0.45;
    blink = clamp(max(slowBlink, squint, 0.9 * chinUp));
    const turn = 0.38 + 0.064 * sin(0.55 * time);
    const dip = 0.36 * nod + 0.036 * sin(time * 0.99) + 0.077 * happy;
    const twitch = side => {
      const d = (time % (side === 1 ? 11.5 : 8.1)) - (side === 1 ? 4.8 : 1.7);
      const t = side === earSide ? time - earTime : -1;
      return (
        (bell(d / 0.12) - 0.39 * bell((d - 0.19) / 0.12) + 0.55 * bell((d - 0.5) / 0.14)) * 0.27 +
        0.46 * bell((t - 0.1) / 0.085) -
        0.17 * bell((t - 0.26) / 0.106)
      );
    };
    for (const { name, matrix, center, parent } of bones) {
      matrix.set(parent < 0 ? root : bones[parent].matrix);
      if (name === 'Spine') {
        rotate(matrix, ...center, 0, -0.045 * arch);
      } else if (name === 'Chest') {
        rotate(matrix, ...center, 0, -0.045 * arch);
      } else if (name.startsWith('Shoulder.')) {
        // Unfold the elbows as the chest rises. The paws stay planted.
        rotate(matrix, ...center, 0, 0.16 * arch);
      } else if (name.startsWith('UpperArm.')) {
        rotate(matrix, ...center, 0, -(0.27 + 0.025 * arch) * arch);
      } else if (name.startsWith('Forearm.')) {
        rotate(matrix, ...center, 0, (0.22 + 0.055 * arch) * arch);
      } else if (name.startsWith('FrontPaw.')) {
        matrix.set(root);
      } else if (name === 'Neck') {
        rotate(matrix, ...center, 1, turn * 0.34);
        rotate(matrix, ...center, 0, dip * 0.31 - 0.06 * reach);
        matrix[13] += 0.012 * nod - 0.007 * back - 0.0035 * inhale - 0.014 * reach;
      } else if (name === 'Head') {
        rotate(matrix, ...center, 1, turn * 0.66);
        rotate(matrix, ...center, 0, dip * 0.69 - 0.035 - 0.18 * chinUp);
        rotate(matrix, ...center, 2, 0.019 * sin(time * 0.63) - 0.23 * lean);
      } else if (name.startsWith('Ear.')) {
        const sign = name === 'Ear.L' ? 1 : -1;
        const flick = twitch(sign);
        rotate(matrix, ...center, 2, -sign * (flick + 0.12 * happy));
        rotate(matrix, ...center, 1, sign * (-0.29 + 0.08 * sin(time * 0.54) + flick * 0.54));
      } else if (name.startsWith('Tail.')) {
        const i = Number(name.slice(-2)),
          k = i / 8;
        const t = time - 0.052 * i;
        let swing = 0,
          rise = 0;
        if (motion?.kind === 'swish') {
          const across = sin(Math.PI * clamp((phase - 0.012 * (i - 1)) / 0.916)) ** 2;
          swing = strength * swish[i - 1] * across;
          rise = strength * 0.04 * across;
        } else if (motion?.kind === 'flick') {
          const beat = clamp((phase - 0.02 * (i - 1)) / 0.86) * (motion.twice ? 2 : 1);
          const u = beat - min(Math.floor(beat), motion.twice ? 1 : 0);
          const snap = ease(u / 0.22) * (1 - ease((u - 0.22) / 0.78));
          swing = strength * flick[i - 1] * snap;
          rise = strength * 0.06 * snap;
        }
        const drift = 0.029 * sin(1.73 * t);
        const sway = max(drift, 0.3 * drift) + stroke * 0.074 * (1.5 + sin(4.5 * t));
        rotate(matrix, ...center, 1, swing + k * k * sway);
        const lift = k ** 3 * rise + k ** 4 * (0.3 * stroke + 0.045 * sin(t * 2.1));
        const [along, ahead] = headings[i - 1];
        rotate(matrix, ...center, 0, -lift * ahead);
        rotate(matrix, ...center, 2, lift * along);
      }
    }
    // The shadow of the tail on the hill. The shader adds the camera's offset.
    tailJoints.forEach(({ matrix: m, center: [x, y, z] }, i) => {
      const X = m[0] * x + m[4] * y + m[8] * z + m[12];
      const Y = m[1] * x + m[5] * y + m[9] * z + m[13];
      const Z = m[2] * x + m[6] * y + m[10] * z + m[14];
      const u = cx + (lens * X) / Z,
        v = horizon + 650 / Z - 0.087 * (u - 900);
      shadow[3 * i] = u;
      shadow[3 * i + 1] = v;
      shadow[3 * i + 2] = max(0, v - horizon - (lens * Y) / Z - 25);
    });
    toDuals(matrices, size, duals);
    return { matrices, duals, size, blink, breath, marks, strokes, count, happy, shadow };
  }

  function pick(x, y, eye) {
    const hit = hitSurface(x, y, eye, breath, blink);
    // A bowed head can slip out from under the hand, so look lower too.
    return hit || !bowing() ? hit : hitSurface(x, y + 30, eye, breath, blink);
  }

  pose(0);
  return { pose, touch, release, pick };
}
