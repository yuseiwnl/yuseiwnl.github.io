import { width as WIDTH, height as HEIGHT, horizon as HORIZON, lens as FOCAL_LENGTH } from './camera.js';

const clamp = x => Math.min(1, Math.max(0, x));

// Depths that put each pixel of the painting back on the surface it shows.
function ocean(x, y) {
  const near = y - 714 + .157 * x;
  const far = y - 653 + .128 * x;
  // Lock the two headlands in place. Waves build gradually offshore.
  const shore = Math.max(
    Math.min(near, y - 670 + Math.max(0, x - 323)),
    Math.min(x - 269, far, 635 - y + Math.max(0, x - 277)),
    x - 461
  );
  const depth = FOCAL_LENGTH * 27 / Math.max(4, y - HORIZON);
  return [depth, clamp((shore + 2) / 8), 0, 0, 0];
}

function hillside(x, y) {
  const depth = Math.min(3.8, 650 / (Math.max(640, y) - HORIZON + .087 * (x - 900)));
  return [depth, 0, 0, 0, 0];
}

function grid(columns, rows, top, sample) {
  const vertices = [], indices = [];
  for (let j = 0; j <= rows; j++) {
    const y = top + j * (HEIGHT - top) / rows;
    for (let i = 0; i <= columns; i++) {
      const x = i * WIDTH / columns;
      vertices.push(x, y, ...sample(x, y));
      if (i && j) {
        const a = j * (columns + 1) + i, b = a - columns - 1;
        indices.push(a, b, b - 1, a, b - 1, a - 1);
      }
    }
  }
  return { vertices, indices };
}

function meadow() {
  // A fixed seed grows the same clumps on every visit.
  let seed = 191;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const vertices = [], indices = [];
  for (let n = 0; n < 694; n++) {
    const close = n >= 650;
    const base = close ? 1087+random()*275 : random()*WIDTH;
    // Follow the slope and leave room for the curve of the resting tail.
    const ground = close
      ? 779 - .087 * (base - 1200) + 18 * clamp(1 - Math.abs(base - 1220) / 100) + random() * 18
      : 839 - base * .1 + random() * 279;
    if (ground > 1020 || (!close && base > 1020 && base < 1370 && ground < 832)) continue;
    if ((base > 1360 || base < 290) && random() < .6) continue;
    const glow = .13 + .8 * random() ** 2, length = close ? .052+random()*.048 : .032+random()*.055;
    for (let j = 0; j < 5; j++) {
      const x = base + random() * 23, y = ground + random() * 12;
      const height = length * (.64 + .56 * random());
      const angle = random() * .76 - .29, width = (.0008 + .003 * random()) * (close ? 1.65 : 1);
      for (let i = 0; i <= 5; i++) {
        const a = vertices.length / 7;
        for (const side of [-1, 1]) vertices.push(width * side, glow, height, x, y, i / 5, angle);
        if (i) indices.push(a - 2, a - 1, a, a, a - 1, a + 1);
      }
    }
  }
  return { vertices, indices };
}

export function createMeshes(gl) {
  function upload({ vertices, indices }) {
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(indices), gl.STATIC_DRAW);
    return { vao, count: indices.length };
  }
  return [
    upload(grid(280, 144, HORIZON, ocean)),
    // The sky comes after the sea, so that the part behind the water costs nothing.
    upload(grid(1, 1, 0, () => [10000, 0, 0, 0, 0])),
    upload(grid(418, 90, 581, hillside)),
    upload(meadow())
  ];
}
