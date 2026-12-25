import { artworkWidth, artworkHeight } from './camera.js';

// From the least work to the sharpest picture. quality picks a coat of fur.js.
const levels = [
  { pixels: 950000, quality: 0 },
  { pixels: 1600000, quality: 1 },
  { pixels: 2300000, quality: 2 },
  { pixels: artworkWidth * artworkHeight, quality: 2 }
];

export function createPace(coarse) {
  const best = coarse ? 1 : 3;
  let level = best,
    first,
    settled = false,
    elapsed = 0;
  // Skip the first second, while the page is still loading.
  let samples = -60;
  // Good runs of 90 frames before the next step up.
  let wait = 3,
    good = 0,
    raised = false;

  // Motion looks smooth from about 50 frames a second. A busy computer gets its
  // sharp picture back soon, and a slow one settles at the level it can hold.
  function step(dt, drawn) {
    if (!dt || settled || ++samples <= 0) return false;
    elapsed += dt;
    if (samples < 90) return false;
    const pace = elapsed / samples;
    const before = level;
    elapsed = samples = 0;
    if (level && pace > (levels[level].quality === 2 ? 0.02 : 0.025)) {
      first ??= pace;
      // Both upper levels look the same on a small display.
      level -= level === 3 && drawn <= levels[2].pixels ? 2 : 1;
      if (raised) wait *= 4;
      raised = false;
      good = 0;
    } else if (first && pace > 0.9 * first) {
      // Nothing helped, so the display or a power saver sets the pace.
      level = best;
      settled = true;
    } else if (++good === wait) {
      good = 0;
      raised = level < best;
      if (raised) level++;
      else {
        wait = 3;
        first = undefined;
      }
    }
    return level !== before;
  }
  return {
    step,
    get level() {
      return levels[level];
    }
  };
}
