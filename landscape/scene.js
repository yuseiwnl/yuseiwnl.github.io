import { framing } from './camera.js';
import { loadScene, makeRenderer } from './renderer.js';

export function createScene(hero) {
  const canvas = hero.querySelector('canvas');
  const still = hero.querySelector('.landscape img');
  const toggle = hero.querySelector('.motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: true, powerPreference: 'low-power' });
  if (!gl) return showStill();

  let renderer,
    loading = false,
    failed = false;
  let visible = false,
    paused = reduced.matches;
  let seconds = 0,
    frame = 0,
    previous = 0;
  let crop,
    targetX = 0,
    targetY = 0;
  const eye = [0, 0];

  function showStill() {
    canvas.hidden = true;
  }

  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas.parentElement;
    if (!w || !h) return;
    const ratio = Math.min(devicePixelRatio, Math.sqrt((3840 * 2160) / (w * h)));
    const width = Math.round(w * ratio);
    const height = Math.round(h * ratio);
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    gl.viewport(0, 0, canvas.width, canvas.height);
    const style = getComputedStyle(still);
    const [x, y] = style.objectPosition.split(' ').map(parseFloat);
    crop = framing(w, h, x / 100, y / 100, parseFloat(style.getPropertyValue('--zoom')));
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
    animate(dt);
    render();
    canvas.hidden = false;
    frame = requestAnimationFrame(tick);
  }

  function animate(dt) {
    seconds += dt;
    const ease = 1 - Math.exp(-4 * dt);
    eye[0] += (targetX - eye[0]) * ease;
    eye[1] += (targetY - eye[1]) * ease;
  }

  function render() {
    renderer.draw(seconds, eye, crop);
  }

  async function start() {
    loading = true;
    try {
      const assets = await loadScene(gl);
      if (!gl.isContextLost()) {
        renderer = makeRenderer(gl, assets);
        resize();
        render();
        if (gl.getError() !== gl.NO_ERROR) throw new Error('Scene rendering failed');
      }
    } catch (error) {
      failed = true;
      renderer = null;
      showStill();
      console.warn('Using still artwork', error);
    } finally {
      loading = false;
      sync();
    }
  }

  function sync() {
    toggle.hidden = failed || gl.isContextLost();
    toggle.classList.toggle('paused', paused);
    toggle.title = paused ? '風景を再生する' : '風景の動きを止める';
    toggle.setAttribute('aria-label', toggle.title);
    if (toggle.hidden || paused || !visible || document.hidden) {
      cancelAnimationFrame(frame);
      previous = frame = 0;
    } else if (renderer && !frame) {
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
    if (!renderer) return;
    resize();
    // Resizing clears the canvas right before it is shown, so draw it again now.
    if (!canvas.hidden) render();
  }).observe(canvas.parentElement);

  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showStill();
    renderer = null;
    sync();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    failed = false;
    sync();
  });

  hero.addEventListener('pointermove', event => {
    if (!renderer || paused || event.pointerType !== 'mouse') return;
    const bounds = hero.getBoundingClientRect();
    targetX = 0.028 * ((2 * (event.clientX - bounds.left)) / bounds.width - 1);
    targetY = 0.01 * ((2 * (event.clientY - bounds.top)) / bounds.height - 1);
  });
  hero.addEventListener('pointerleave', () => {
    targetX = targetY = 0;
  });
}
