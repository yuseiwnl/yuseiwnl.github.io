import { framing, settle } from './camera.js';
import { decode, download, loadScene, makeRenderer } from './renderer.js';
import { compileDrawing, createDrawing } from './drawing.js';
import { createPace } from './pace.js';
import { createPurr } from './purr.js';
import { createSignature } from './signature.js';

export function createScene(hero) {
  const canvas = hero.querySelector('canvas');
  const still = hero.querySelector('.landscape img');
  const name = createSignature(hero.querySelector('h1 img'));
  const toggle = hero.querySelector('.motion');
  const pet = hero.querySelector('.pet');
  const sound = hero.querySelector('.sound');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power' });
  if (!gl) return showStill();

  if (document.hidden) {
    // A tab in the background saves the drawing for the first look.
    const countdowns = hero.getAnimations({ subtree: true });
    countdowns.forEach(countdown => countdown.pause());
    const resume = () => countdowns.forEach(countdown => countdown.play());
    document.addEventListener('visibilitychange', resume, { once: true });
  }

  const purr = createPurr(sound);
  let renderer,
    drawing,
    loading = false,
    lost = false,
    failed = false;
  let visible = false,
    paused = reduced.matches;
  let seconds = 0,
    awake = 0,
    follow = 0,
    frame = 0,
    previous = 0;
  let crop,
    hang,
    targetX = 0,
    targetY = 0;
  const eye = [0, 0];
  const pace = createPace(matchMedia('(pointer: coarse)').matches);
  let pointer = null,
    pending = null,
    audioActive = false;

  function point(event) {
    // The canvas is hidden, without a size, until the first frame is drawn.
    const bounds = canvas.parentElement.getBoundingClientRect();
    return [
      ((event.clientX - bounds.left) / bounds.width - crop[2]) / crop[0],
      ((event.clientY - bounds.top) / bounds.height - crop[3]) / crop[1]
    ];
  }

  function showStill() {
    canvas.hidden = true;
    hero.classList.add('drawn');
    name.finish();
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, Math.sqrt(pace.level.pixels / (w * h)));
    const width = Math.round(w * ratio);
    const height = Math.round(h * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, canvas.width, canvas.height);
    const style = getComputedStyle(still);
    const [x, y] = style.objectPosition.split(' ').map(parseFloat);
    crop = framing(w, h, x / 100, y / 100, parseFloat(style.getPropertyValue('--zoom')));
    hang = parseFloat(style.getPropertyValue('--hang'));
    // Only this clipped area takes touch drags. The page keeps the rest.
    pet.style.left = (crop[2] + crop[0] * 1030) * 100 + '%';
    pet.style.top = (crop[3] + crop[1] * 402) * 100 + '%';
    pet.style.width = crop[0] * 430 * 100 + '%';
    pet.style.height = crop[1] * 410 * 100 + '%';
  }

  function tick(now) {
    // Draw every other frame at 120 or 144 Hz, but every frame at 90 Hz.
    if (previous && now - previous < 9.5) {
      frame = requestAnimationFrame(tick);
      return;
    }
    frame = 0;
    const dt = previous ? Math.min((now - previous) / 1000, 0.08) : 0;
    previous = now;
    if (renderer) animate(dt);
    const happy = render(dt);
    if (audioActive) purr.update(happy);
    canvas.hidden = false;
    // sync() may already have asked for the next frame.
    frame ||= requestAnimationFrame(tick);
  }

  function animate(dt) {
    if (drawing && !drawing.alive) return;
    // The wind and the sea pick up slowly after a still picture.
    awake = Math.min(1, awake + dt);
    seconds += dt * awake * awake * (3 - 2 * awake);
    // The strokes only match the scene while the camera stays put.
    if (drawing) return;
    if (pending) applyStroke(pending);
    // The mouse may already be far from the middle, so the camera starts gently.
    follow = Math.min(1, follow + dt / 3);
    const ease = 1 - Math.exp(-4 * dt * follow * follow);
    eye[0] += (targetX - eye[0]) * ease;
    eye[1] += (targetY - eye[1]) * ease;
    if (pace.step(dt, canvas.width * canvas.height)) resize();
  }

  function render(dt) {
    const live = () => renderer.draw(seconds, eye, crop, dt, pace.level.quality);
    if (!drawing) return live();
    if (drawing.draw(dt, crop, hang, renderer && live)) name.begin();
    if (renderer && drawing.over) {
      endDrawing();
      sync();
    }
    return 0;
  }

  const shown = () => getComputedStyle(still).opacity === '1';

  // Begins to draw the still, unless it is already visible.
  async function drawStill(programs) {
    if (shown()) return;
    try {
      // The page has just loaded this file, so don't download it again.
      const cached = { cache: 'only-if-cached', mode: 'same-origin' };
      const file = await download(still.currentSrc, cached).catch(() => still);
      const picture = await decode(file, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const brushes = await programs;
      // Preparing the drawing stops the page for a moment, so the pen finishes its letter first.
      await name.lift();
      if (shown()) return;
      resize();
      drawing = createDrawing(gl, picture, brushes, crop);
      name.hold();
      sync();
    } catch (error) {
      showStill();
      console.warn('Showing the still at once', error);
    }
  }

  function endDrawing() {
    if (!drawing) return;
    drawing.remove();
    drawing = null;
    // Tells site.js to skip the drawing next time.
    try {
      sessionStorage.setItem('drawn', '1');
    } catch {}
  }

  async function start() {
    loading = true;
    lost = false;
    try {
      const programs = shown() ? null : compileDrawing(gl);
      // drawStill() reports any error.
      programs?.catch(() => {});
      // The still loads first, so that the drawing can begin. If it is slow, the name fills the wait.
      const slow = setTimeout(name.begin, 1500);
      await still.decode().catch(() => {});
      clearTimeout(slow);
      const [assets] = await Promise.all([loadScene(gl), drawStill(programs)]);
      if (!drawing) name.begin();
      // Preparing the scene stops the page for a moment, too.
      await name.lift();
      if (!lost && !gl.isContextLost()) {
        renderer = makeRenderer(gl, assets);
        resize();
        render(0);
        await settle(gl);
        if (gl.getError() !== gl.NO_ERROR) throw new Error('Scene rendering failed');
      }
    } catch (error) {
      // Losing the context is no failure. The scene starts again once there is a new one.
      failed = !lost && !gl.isContextLost();
      renderer = null;
      endDrawing();
      showStill();
      console.warn('Using still artwork', error);
    } finally {
      loading = false;
      sync();
    }
  }

  function release(event) {
    if (event && pointer !== event.pointerId) return;
    if (pending && event?.type === 'pointerup') applyStroke(pending);
    pending = null;
    if (pointer !== null && pet.hasPointerCapture(pointer)) pet.releasePointerCapture(pointer);
    pointer = null;
    renderer?.cat.release();
  }

  function disengage() {
    release();
    audioActive = false;
    purr.stop();
  }

  function sync() {
    toggle.hidden = failed || gl.isContextLost();
    toggle.classList.toggle('paused', paused);
    toggle.title = paused ? '風景を再生する' : '風景の動きを止める';
    toggle.setAttribute('aria-label', toggle.title);
    const stopped = toggle.hidden || paused || !visible || document.hidden;
    pet.hidden = stopped || !renderer || !!drawing;
    // It keeps its place while there is no cat to hear, so that the other button stays put.
    sound.hidden = toggle.hidden || !purr.supported;
    sound.disabled = pet.hidden;
    if (stopped) {
      disengage();
      cancelAnimationFrame(frame);
      previous = frame = awake = 0;
      // Don't leave the picture or the name half drawn.
      if (paused || toggle.hidden) {
        const unfinished = drawing;
        endDrawing();
        name.finish();
        if (!renderer) showStill();
        else if (unfinished) render(0);
      }
    } else if ((renderer || drawing) && !frame) {
      frame = requestAnimationFrame(tick);
    } else if (!renderer && !loading) {
      start();
    }
  }

  toggle.addEventListener('click', () => {
    paused = !paused;
    sync();
  });
  reduced.addEventListener('change', () => {
    paused = reduced.matches;
    if (paused) showStill();
    sync();
  });
  document.addEventListener('visibilitychange', sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  }).observe(hero);
  new ResizeObserver(() => {
    if (!renderer && !drawing) return;
    resize();
    // Resizing clears the canvas right before it is shown, so draw it again now.
    if (!canvas.hidden) render(0);
  }).observe(canvas.parentElement);

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showStill();
    renderer = null;
    lost = true;
    sync();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    failed = false;
    sync();
  });

  function applyStroke(event) {
    pending = null;
    const [x, y] = point(event);
    const hit = renderer.cat.pick(x, y, eye);
    if (!hit) {
      renderer.cat.release();
      return;
    }
    const held = pointer === event.pointerId;
    const pressure = event.pointerType === 'pen' ? 0.6 + 0.4 * event.pressure : 1;
    renderer.cat.touch(hit, held ? pressure : 0.5, held);
    audioActive = true;
  }
  pet.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || pet.hidden) return;
    // A mouse can already stroke the coat by hovering.
    if (event.pointerType === 'mouse') return;
    pointer = event.pointerId;
    pet.setPointerCapture(pointer);
    applyStroke(event);
  });
  pet.addEventListener('pointermove', event => {
    if (!event.isPrimary || pet.hidden) return;
    // Queued, so that a drag picks at most once a frame.
    if (pointer === event.pointerId || (pointer === null && event.pointerType === 'mouse')) pending = event;
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pet.addEventListener(type, release);
  }
  // A mouse that rests on the cat keeps petting it until it leaves.
  pet.addEventListener('pointerleave', event => {
    if (pointer === null && event.pointerType === 'mouse') release();
  });
  window.addEventListener('blur', disengage);
  sound.addEventListener('click', () => {
    audioActive = false;
  });
  pet.addEventListener('click', event => {
    // Keyboard and assistive technology users get a short stroke.
    if (pet.hidden || event.detail) return;
    audioActive = true;
    for (const [x, y] of [
      [1230, 550],
      [1241, 574],
      [1254, 598],
      [1268, 622]
    ]) {
      const hit = renderer.cat.pick(x, y, eye);
      if (hit) renderer.cat.touch(hit, 1, true);
    }
    release();
  });

  hero.addEventListener('pointermove', event => {
    if (!renderer || paused || pointer !== null || event.pointerType !== 'mouse') return;
    const bounds = hero.getBoundingClientRect();
    targetX = 0.028 * ((2 * (event.clientX - bounds.left)) / bounds.width - 1);
    targetY = 0.01 * ((2 * (event.clientY - bounds.top)) / bounds.height - 1);
  });
  hero.addEventListener('pointerleave', () => {
    targetX = targetY = 0;
  });
}
