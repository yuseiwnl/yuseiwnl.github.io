import { artworkWidth, artworkHeight, cx, framing, horizon, lens } from '../../landscape/camera.js';
import { coats, compileCat, createCat } from '../../landscape/fur.js';
import { loadCat, loadScene, makeRenderer } from '../../landscape/renderer.js';
import { toDuals } from '../../landscape/rig.js';

const form = document.querySelector('form');
const output = document.querySelector('output');
const status = document.querySelector('#status');
const toggles = Object.fromEntries([...form.querySelectorAll('[data-toggle]')].map(b => [b.dataset.toggle, b]));
const pressed = name => toggles[name].classList.contains('on');
function press(name, on) {
  toggles[name].classList.toggle('on', on);
  toggles[name].setAttribute('aria-pressed', on);
}
const canvas = document.querySelector('canvas');
const gl = canvas.getContext('webgl2', { alpha: false, antialias: true });
const radians = Math.PI / 180;
const eye = [0, 0];
// The middle of the picture, a little towards the tail.
const pivot = [0.03, 0.58, 0.04];
const backdrop = [0.847, 0.867, 0.886];
// x and y move the cat right and down in the picture, in units of the model.
const home = { azimuth: 35, elevation: 12, zoom: 1, x: 0, y: 0 };
const view = { ...home };

// The camera never moves. Turn the posed cat about the pivot instead.
function turn(pose, matrices, duals) {
  const root = pose.matrices;
  const a = pivot[0] * root[0] + pivot[1] * root[4] + pivot[2] * root[8] + root[12],
    b = pivot[0] * root[1] + pivot[1] * root[5] + pivot[2] * root[9] + root[13],
    c = pivot[0] * root[2] + pivot[1] * root[6] + pivot[2] * root[10] + root[14];
  // At azimuth 0 the face looks into the camera.
  const yaw = Math.PI - view.azimuth * radians - Math.atan2(root[8], root[10]),
    pitch = view.elevation * radians;
  const cy = Math.cos(yaw),
    sy = Math.sin(yaw),
    cp = Math.cos(pitch),
    sp = Math.sin(pitch);
  const r = [cy, 0, sy, sp * sy, cp, -sp * cy, -cp * sy, sp, cp * cy];
  for (let m = 0; m < root.length; m += 16) {
    for (let column = 0; column < 4; column++) {
      const x = root[m + 4 * column] - (column === 3 ? a : 0),
        y = root[m + 4 * column + 1] - (column === 3 ? b : 0),
        z = root[m + 4 * column + 2] - (column === 3 ? c : 0);
      matrices[m + 4 * column] = r[0] * x + r[1] * y + r[2] * z;
      matrices[m + 4 * column + 1] = r[3] * x + r[4] * y + r[5] * z;
      matrices[m + 4 * column + 2] = r[6] * x + r[7] * y + r[8] * z + (column === 3 ? c : 0);
      matrices[m + 4 * column + 3] = column === 3 ? 1 : 0;
    }
  }
  toDuals(matrices, pose.size, duals);
  // The floor passes through the root and tilts with the elevation. +y is down.
  const table = [0, cp, sp, cp * matrices[13] + sp * matrices[14]];
  // scale turns units of the model into pixels at the depth of the pivot.
  return { ...pose, matrices, duals, table, scale: (pose.size * lens) / c };
}

// Saves the picture that the stills in assets are made from.
async function saveStill(button) {
  button.disabled = true;
  const still = document.createElement('canvas');
  still.width = artworkWidth;
  still.height = artworkHeight;
  const context = still.getContext('webgl2', { alpha: false, antialias: true });
  try {
    const hill = makeRenderer(context, await loadScene(context));
    context.viewport(0, 0, still.width, still.height);
    hill.draw(0, eye, framing(still.width, still.height, .5, .5), 0, 2);
    if (context.getError() !== context.NO_ERROR) throw new Error('Rendering failed');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await new Promise(resolve => still.toBlob(resolve)));
    link.download = 'still.png';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 5000);
    button.textContent = '静止画を保存 ↓';
  } catch (error) {
    console.warn('Could not save the still', error);
    button.textContent = '保存できませんでした';
  }
  // Too many contexts would cost the viewer its own.
  context?.getExtension('WEBGL_lose_context')?.loseContext();
  button.disabled = false;
}

async function start() {
  if (!gl) throw new Error('WebGL 2が必要です。');
  status.textContent = 'モデルを読み込んでいます…';
  const [model, fur] = await Promise.all([loadCat(), compileCat(gl, true)]);
  const cat = createCat(gl, model, fur, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  const matrices = new Float32Array(16 * model.bones.length),
    duals = new Float32Array(8 * model.bones.length);
  let time = 0,
    last = 0,
    queued = false;
  // The width and height of the picture in units of the model.
  const span = [1, 1];

  function draw(now) {
    queued = false;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    const moving = pressed('motion'),
      spinning = pressed('spin');
    if (moving) time += dt;
    if (spinning) view.azimuth = (view.azimuth + 24 * dt) % 360;
    const density = Math.min(2, devicePixelRatio);
    const width = Math.round(canvas.clientWidth * density),
      height = Math.round(canvas.clientHeight * density);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(...backdrop, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const pose = turn(cat.pose(time, moving ? dt : 0), matrices, duals);
    // Room for the coat at any angle: 0.86 above and below the pivot, 0.8 beside it.
    const tall = (Math.max(1.72, (1.6 * height) / width) * pose.scale) / view.zoom,
      wide = (tall * width) / height;
    span[0] = wide / pose.scale;
    span[1] = tall / pose.scale;
    const frame = [
      1 / wide,
      1 / tall,
      0.5 - cx / wide + view.x / span[0],
      0.5 - horizon / tall + view.y / span[1]
    ];
    const coat = form.elements.coat.value === 'skin' ? { shells: 0, fraction: 0 } : coats[2];
    cat.draw(time, eye, frame, pose, coat);
    const azimuth = Math.round(view.azimuth),
      side = ['正面', '右', '後ろ', '左'][Math.round(azimuth / 90) % 4];
    output.value = `水平 ${azimuth}°（${side}寄り）\n見下ろす角度 ${Math.round(view.elevation)}°\n倍率 ${view.zoom.toFixed(1)}`;
    if (moving || spinning) request();
    else last = 0;
  }
  function request() {
    if (!queued) requestAnimationFrame(draw);
    queued = true;
  }
  function look(azimuth, elevation, zoom = view.zoom) {
    view.azimuth = ((azimuth % 360) + 360) % 360;
    view.elevation = Math.min(88, Math.max(-20, elevation));
    view.zoom = Math.min(5, Math.max(0.7, zoom));
    request();
  }
  // dx and dy are CSS pixels. The limits keep the cat within reach.
  function shift(dx, dy) {
    view.x = Math.min(0.85, Math.max(-0.85, view.x + (dx / canvas.clientWidth) * span[0]));
    view.y = Math.min(0.9, Math.max(-0.9, view.y + (dy / canvas.clientHeight) * span[1]));
    request();
  }
  function reset() {
    Object.assign(view, home);
    request();
  }

  const pointers = new Map();
  let spread = 0;
  canvas.addEventListener('pointerdown', event => {
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    press('spin', false);
    spread = 0;
  });
  canvas.addEventListener('pointermove', event => {
    const before = pointers.get(event.pointerId);
    if (!before) return;
    pointers.set(event.pointerId, [event.clientX, event.clientY]);
    const dx = event.clientX - before[0],
      dy = event.clientY - before[1];
    if (pointers.size === 1) {
      if (event.shiftKey) shift(dx, dy);
      else look(view.azimuth + dx * 0.45, view.elevation + dy * 0.35);
    } else {
      // The point between two fingers moves half as far as one of them.
      shift(dx / 2, dy / 2);
      const [p, q] = [...pointers.values()];
      const distance = Math.hypot(p[0] - q[0], p[1] - q[1]);
      if (spread) look(view.azimuth, view.elevation, (view.zoom * distance) / spread);
      spread = distance;
    }
  });
  for (const type of ['pointerup', 'pointercancel']) {
    canvas.addEventListener(type, event => {
      pointers.delete(event.pointerId);
      spread = 0;
    });
  }
  canvas.addEventListener(
    'wheel',
    event => {
      event.preventDefault();
      look(view.azimuth, view.elevation, view.zoom * Math.exp(-event.deltaY * 0.0015));
    },
    { passive: false }
  );
  canvas.addEventListener('keydown', event => {
    const step = { ArrowLeft: [-15, 0, 1], ArrowRight: [15, 0, 1], ArrowUp: [0, 10, 1], ArrowDown: [0, -10, 1] };
    const zoom = { '+': 1.2, '=': 1.2, '-': 1 / 1.2 };
    if (step[event.key] && event.shiftKey) shift(step[event.key][0] * 4, step[event.key][1] * -6);
    else if (step[event.key]) look(view.azimuth + step[event.key][0], view.elevation + step[event.key][1]);
    else if (zoom[event.key]) look(view.azimuth, view.elevation, view.zoom * zoom[event.key]);
    else if (event.key === 'Home') reset();
    else return;
    event.preventDefault();
  });
  form.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.name === 'poses') return document.querySelector('dialog').showModal();
    if (button.name === 'still') return saveStill(button);
    if (button.dataset.toggle) {
      press(button.dataset.toggle, !pressed(button.dataset.toggle));
      return request();
    }
    press('spin', false);
    if (button.dataset.zoom) look(view.azimuth, view.elevation, view.zoom * Number(button.dataset.zoom));
    else if (button.dataset.view) look(...button.dataset.view.split(',').map(Number));
    else reset();
  });
  form.addEventListener('change', request);
  new ResizeObserver(request).observe(canvas);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    press('motion', false);
    press('spin', false);
  }
  form.inert = false;
  status.textContent = '';
  request();
}

start().catch(error => {
  status.textContent = '表示できませんでした。' + error.message;
});
