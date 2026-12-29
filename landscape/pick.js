import { cx, horizon, lens } from './camera.js';

// Finds the point of the coat under the pointer, in bind space so that a stroke
// travels with the skin. Posing the mesh here avoids reading back the framebuffer.
export function createPicker({ P, N, J, W, coat, inhale, blink, indices }, duals, size) {
  const surface = P.map((value, i) => value + N[i] * coat[i - (i % 3)] * 0.84);
  const screen = new Float32Array(P.length);

  return function pick(x, y, eye, breath, lids) {
    let nearest = -1,
      limit = 16 * 16;
    for (let v = 0, i = 0; i < P.length; v++, i += 3) {
      if (coat[i + 2] > 8) continue; // Ignore whiskers.
      const a = size * (surface[i] + inhale[i] * breath + blink[i] * lids);
      const b = size * (surface[i + 1] + inhale[i + 1] * breath + blink[i + 1] * lids);
      const c = size * (surface[i + 2] + inhale[i + 2] * breath + blink[i + 2] * lids);
      // Blend the joints like the vertex shader of fur.js. This runs for every vertex in every
      // frame of a stroke, so it spells out the loops over x, y, z and w.
      const first = 8 * J[4 * v];
      let qx = 0,
        qy = 0,
        qz = 0,
        qw = 0;
      let sx = 0,
        sy = 0,
        sz = 0,
        sw = 0;
      for (let k = 4 * v; k < 4 * v + 4; k++) {
        let w = W[k];
        if (!w) continue;
        const j = 8 * J[k];
        const jx = duals[j],
          jy = duals[j + 1],
          jz = duals[j + 2],
          jw = duals[j + 3];
        const same = duals[first] * jx + duals[first + 1] * jy + duals[first + 2] * jz + duals[first + 3] * jw;
        if (same < 0) w = -w;
        qx += w * jx;
        qy += w * jy;
        qz += w * jz;
        qw += w * jw;
        sx += w * duals[j + 4];
        sy += w * duals[j + 5];
        sz += w * duals[j + 6];
        sw += w * duals[j + 7];
      }
      // Turn the point, then add the shift that the dual part holds.
      const twice = 2 / (qx * qx + qy * qy + qz * qz + qw * qw);
      const ux = qy * c - qz * b + qw * a,
        uy = qz * a - qx * c + qw * b,
        uz = qx * b - qy * a + qw * c;
      const X = a + twice * (qy * uz - qz * uy + qw * sx - sw * qx + qy * sz - qz * sy);
      const Y = b + twice * (qz * ux - qx * uz + qw * sy - sw * qy + qz * sx - qx * sz);
      const Z = c + twice * (qx * uy - qy * ux + qw * sz - sw * qz + qx * sy - qy * sx);
      const dx = cx + (lens * (X - eye[0])) / Z - x,
        dy = horizon + (lens * (Y - eye[1])) / Z - y;
      screen[i] = dx;
      screen[i + 1] = dy;
      screen[i + 2] = 1 / Z;
      const d = dx * dx + dy * dy;
      if (d < limit) {
        nearest = i;
        limit = d;
      }
    }

    // The pointer is the origin. Keep the front triangle around it.
    let depth = 0,
      hit = null;
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3,
        b = indices[i + 1] * 3,
        c = indices[i + 2] * 3;
      if (coat[a + 2] > 8) continue;
      const ax = screen[a],
        bx = screen[b],
        cx = screen[c];
      if (ax * bx > 0 && ax * cx > 0) continue;
      const ay = screen[a + 1],
        by = screen[b + 1],
        cy = screen[c + 1];
      const u = bx * cy - cx * by,
        v = cx * ay - ax * cy,
        w = ax * by - bx * ay;
      if (u * v < 0 || u * w < 0 || v * w < 0 || u + v + w === 0) continue;
      const p = u * screen[a + 2],
        q = v * screen[b + 2],
        r = w * screen[c + 2];
      const z = (p + q + r) / (u + v + w);
      if (z <= depth) continue;
      depth = z;
      const dominant = Math.abs(p) > Math.abs(q) ? a : b;
      const id = Math.abs(r) > Math.max(Math.abs(p), Math.abs(q)) ? c : dominant;
      hit = {
        part: coat[id + 2],
        p: [0, 1, 2].map(k => (p * P[a + k] + q * P[b + k] + r * P[c + k]) / (p + q + r))
      };
    }
    // Forgive a near miss at the wispy outline.
    if (hit || nearest < 0) return hit;
    return { part: coat[nearest + 2], p: Array.from(P.subarray(nearest, nearest + 3)) };
  };
}
