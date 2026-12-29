// Seconds for the whole name.
const duration = 1.8;
// How finely the letters are sampled and how far the pen looks ahead, in units of the SVG.
const grid = 1.5, reach = 6;

const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const far = (a, b) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const angle = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);

function least(list, cost) {
  let best, lowest = Infinity;
  for (const item of list) {
    const value = cost(item);
    if (value < lowest) [best, lowest] = [item, value];
  }
  return best;
}

function bezier(points, t) {
  if (points.length === 1) return points[0];
  return bezier(points.slice(1).map((p, i) => mix(points[i], p, t)), t);
}

// Turns a path into points along its outlines. Each knows its ring and its place there.
function outline(d) {
  if (/[^MLQCZ\d\s.,-]/.test(d)) throw new Error('The signature may only use M, L, Q, C and Z');
  const edge = [];
  let ring, at;
  for (const [, command, values] of d.matchAll(/([MLQCZ])([^MLQCZ]*)/g)) {
    const pairs = [...values.matchAll(/(-?[\d.]+)[\s,]*(-?[\d.]+)/g)];
    const points = pairs.map(([, x, y]) => ({ x: +x, y: +y }));
    if (command === 'M') {
      ring = [];
      at = points.shift();
    }
    if (command === 'Z') points.push(ring[0]);
    const size = { Q: 2, C: 3 }[command] ?? 1;
    for (let i = 0; i < points.length; i += size) {
      const curve = [at, ...points.slice(i, i + size)];
      const length = curve.slice(1).reduce((sum, p, k) => sum + far(p, curve[k]), 0);
      for (let s = 0, steps = Math.ceil(length / grid); s < steps; s++) {
        ring.push({ ...bezier(curve, s / steps), ring, i: ring.length });
      }
      at = curve.at(-1);
    }
    if (command === 'Z') edge.push(...ring);
  }
  return edge;
}

// Where a line across the letter enters and leaves the ink.
function cuts(edge, u, v, line) {
  const list = [];
  for (const a of edge) {
    const b = next(a, 1);
    if (a[v] > line !== b[v] > line) list.push(a[u] + ((b[u] - a[u]) * (line - a[v])) / (b[v] - a[v]));
  }
  return list.sort((a, b) => a - b);
}

// The distance between two points along the outline.
function along(a, b) {
  const apart = Math.abs(a.i - b.i);
  return a.ring === b.ring ? grid * Math.min(apart, a.ring.length - apart) : Infinity;
}

// The next point of the outline (step = 1) or the one before (step = -1).
const next = (e, step) => e.ring.at((e.i + step) % e.ring.length);
// Whether the outline leads from one point straight to another.
const beside = (a, b) => along(a, b) < 2 * far(a, b) + 4;
const inked = (edge, p) => cuts(edge, 'x', 'y', p.y).filter(x => x < p.x).length % 2 === 1;

// Collects the middle of the ink, where the edges on both sides are equally near.
function middle(edge) {
  const xs = Float64Array.from(edge, p => p.x), ys = Float64Array.from(edge, p => p.y);
  const known = new Map(), points = [];
  function place(column, row) {
    const key = 1024 * row + column, x = column * grid, y = row * grid;
    if (!known.has(key)) {
      let nearest, lowest = Infinity;
      for (let i = 0; i < xs.length; i++) {
        const dx = xs[i] - x, dy = ys[i] - y, d = dx * dx + dy * dy;
        if (d < lowest) [nearest, lowest] = [i, d];
      }
      known.set(key, { edge: edge[nearest], r: Math.sqrt(lowest) });
    }
    return known.get(key);
  }

  // Neighbors have the middle between them if their nearest edges are far apart.
  function join(p, q) {
    const a = p.edge, b = q.edge, n = a.ring.length, around = along(a, b);
    if (around < 4 * grid || far(a, b) < 0.75 * (p.r + q.r)) return;
    const half = (a.i + b.i + (2 * Math.abs(a.i - b.i) > n ? n : 0)) / 2;
    const tip = { ...a.ring[Math.round(half) % n], r: 0, near: [] };
    // The stroke runs like its edges do, which point in opposite directions.
    const [u, v] = [a, b].map(e => angle(next(e, -1), next(e, 1)));
    const axis = Math.atan2(Math.sin(u) - Math.sin(v), Math.cos(u) - Math.cos(v));
    points.push({ ...mix(a, b, 0.5), r: far(a, b) / 2, sides: [a, b], axis, around, tip });
  }

  for (const [u, v] of ['xy', 'yx']) {
    const all = edge.map(p => p[v] / grid), end = Math.max(...all);
    for (let line = Math.ceil(Math.min(...all)); line < end; line++) {
      const list = cuts(edge, u, v, line * grid);
      for (let k = 0; k < list.length; k += 2) {
        let p;
        for (let at = Math.ceil(list[k] / grid); at * grid < list[k + 1]; at++) {
          const q = u === 'x' ? place(at, line) : place(line, at);
          if (p) join(p, q);
          p = q;
        }
      }
    }
  }
  for (const p of points) p.near = points.filter(q => far(p, q) < p.r + reach);
  // At the end of a stroke, the way around it is shorter than anywhere near.
  for (const p of points) {
    p.end = p.around < 6 * p.r + 20 && p.near.every(q => q.around >= p.around || far(p, q) > 3 * grid);
  }
  return points;
}

// The direction of the pen at one of its places.
function ahead(pen, k) {
  const way = angle(pen[Math.max(0, k - 2)], pen[k]), { axis = way } = pen[k];
  return Math.cos(axis - way) < 0 ? axis + Math.PI : axis;
}

// Leads the pen along the middle: straight on at a crossing, back from a dead end.
function follow(points, edge, start) {
  const pen = [start.tip, start], starts = [0], left = new Set(points);
  let detour = 0;
  for (let k = 1; k > 0; ) {
    const from = pen[k], last = k === pen.length - 1, heading = ahead(pen, k);
    const here = from.near.filter(p => far(p, from) <= from.r + grid);
    if (last) here.forEach(p => left.delete(p));
    const cost = p => 0.03 * far(p, from) - Math.cos(angle(from, p) - heading);
    const near = from.near.filter(p => left.has(p)).sort((p, q) => cost(p) - cost(q));
    const next = near.find(p => inked(edge, mix(p, from, 0.5)));
    const around = next && !last ? next.near.filter(p => left.has(p) && far(p, next) < reach) : [];
    if (next && !last && around.length < 5) {
      // Going back isn't worth it for the few points beside a crossing.
      around.forEach(p => left.delete(p));
    } else if (next) {
      if (!last) {
        detour += far(from, pen.at(-1));
        starts.push(turnBack(pen, k));
      }
      pen.push(next);
      k = pen.length - 1;
    } else {
      const end = last && here.find(p => p.end);
      if (end) pen.push(end.tip);
      k--;
    }
  }
  return { strokes: starts.map((k, i) => pen.slice(k, starts[i + 1])), left, detour };
}

// Brings the pen back to a crossing. In a straight end, it goes up along the edge, as thin as it
// came, and down again at full width. Otherwise it leaves the paper.
function turnBack(pen, k) {
  const back = pen.slice(k).reverse(), end = back[0];
  const length = back.slice(1).reduce((sum, p, i) => sum + far(p, back[i]), 0);
  if (!end.ring || length > 1.5 * far(end, pen[k])) return pen.push(pen[k]) - 1;
  const thin = least(pen.slice(Math.max(1, k - 6), k + 1).filter(p => p.sides), p => p.r);
  const outer = least(thin.sides, e => along(e, end));
  let own = pen.lastIndexOf(thin, k);
  while (own < k && pen[own + 1].sides?.every(e => pen[own].sides.some(q => beside(q, e)))) own++;
  for (const p of pen.splice(own + 1)) {
    const side = p.sides && least(p.sides, e => along(e, outer));
    if (!side || along(side, outer) > 2 * far(side, outer)) continue;
    const inner = mix(side, p, 2 * Math.min(1, thin.r / p.r));
    pen.push({ ...p, ...mix(side, inner, 0.5), sides: p.sides.map(e => (e === side ? e : inner)) });
  }
  return pen.push(end, ...back) - back.length;
}

// Finds the strokes of a letter, each a list of places between the edges.
function write(edge) {
  const letter = [];
  for (let left = middle(edge); left.length; ) {
    // Coming from the left, begin where the pen has the shortest detours.
    const ends = left.filter(p => p.end).sort((p, q) => p.x - q.x);
    let best;
    for (const end of ends.length ? ends : left.slice(0, 1)) {
      if (best && end.x > best.way) break;
      const way = follow(left, edge, end);
      way.way = end.x + way.detour + 3 * way.left.size;
      if (!best || way.way < best.way) best = way;
    }
    const { strokes } = best;
    left = [...best.left];
    if (strokes.flat().length < 5) continue;
    if (strokes.length === 1 && strokes[0].at(-1).x < strokes[0][0].x) strokes[0].reverse();
    letter.push(strokes);
  }
  // Dots come last.
  return letter.sort((a, b) => b.flat().length - a.flat().length).flat();
}

// Finds the outline on the left of a stroke (way = 1), which runs with the pen, or on the right
// (way = -1), which runs against it. seen gets the pieces that it passes, by their first points.
function side(stroke, way, seen) {
  const stops = [];
  stroke.forEach((p, k) => {
    const heading = angle(stroke[Math.max(0, k - 2)], stroke[Math.min(stroke.length - 1, k + 2)]);
    const e = p.sides ? p.sides[way * Math.cos(p.axis - heading) > 0 ? 0 : 1] : p.ring[p.i];
    const from = stops.at(-1)?.e, between = [];
    let jump = true;
    if (e.ring) {
      if (p.sides && way * Math.cos(angle(next(e, -1), next(e, 1)) - heading) < 0.3) return;
      if (from?.ring === e.ring) {
        const steps = (way * (e.i - from.i) + e.ring.length) % e.ring.length;
        if (!steps || steps > e.ring.length - 6) return;
        jump = steps * grid > 2 * far(from, e) + 4;
        for (let q = next(from, way); !jump && q !== e; q = next(q, way)) between.push(q);
      }
      if (jump && from?.ring && Math.cos(angle(from, e) - heading) < 0.3) return;
      if (!jump) (way > 0 ? [from, ...between] : [...between, e]).forEach(q => seen.add(q));
    }
    stops.push({ e, between, jump, time: p.time, tip: !p.sides });
  });
  return stops;
}

// Finds the corners where one stroke meets another, in the pieces that no stroke runs along.
function corners(edge, seen) {
  const found = new Set();
  const turn = e => Math.cos(angle(next(e, -1), e) - angle(e, next(e, 1)));
  for (const e of edge) {
    if (seen.has(e) || !seen.has(next(e, -1))) continue;
    const rest = [e];
    while (!seen.has(rest.at(-1))) rest.push(next(rest.at(-1), 1));
    found.add(least(rest, turn));
  }
  return found;
}

// Adds all points of the outline up to the corners. Across another stroke, a side runs straight.
function complete(stops, way, seen, corner, older) {
  const points = [];
  let run;
  // The outline from a point to where another stroke runs, or up to the corner.
  function rest(e, step) {
    const list = [e], open = p => !corner.has(p) && !seen.has(step > 0 ? p : next(p, -1));
    while (list.length < e.ring?.length && open(list.at(-1))) list.push(next(list.at(-1), step));
    return list;
  }
  // Next to older ink, a stroke begins inside it.
  function begin({ e, tip }) {
    const list = rest(e, -way), last = list.at(-1), more = [last];
    while (!tip && more.length < e.ring?.length && far(more.at(-1), last) < reach) {
      if (older.some(({ edge }) => inked(edge, more.at(-1)))) return [...list, ...more.slice(1)];
      more.push(next(more.at(-1), -way));
    }
    return list;
  }

  stops.forEach((stop, k) => {
    const from = stops[k - 1];
    let list = [...stop.between, stop.e], cut;
    if (!from) list = begin(stop).reverse();
    else if (stop.jump) {
      const a = rest(from.e, way), b = rest(stop.e, -way).reverse();
      if (a.at(-1) !== b[0]) cut = b[0];
      list = [...a, ...b.slice(cut ? 0 : 1)].slice(1);
    }
    const lengths = list.map((p, i) => (from ? far(p, list[i - 1] ?? from.e) : 0));
    const length = lengths.reduce((sum, value) => sum + value, 0);
    let gone = 0;
    list.forEach((e, i) => {
      gone += lengths[i];
      const time = length ? from.time + ((stop.time - from.time) * gone) / length : stop.time;
      if (!run || e === cut) run = { way };
      points.push({ x: e.x, y: e.y, time, e, run });
    });
  });
  const { e, time } = stops.at(-1);
  points.push(...rest(e, way).slice(1).map(e => ({ x: e.x, y: e.y, time, e, run })));
  points.forEach((p, i) => {
    const [into, on] = [points[i - 1], points[i + 1]].map(q => q?.run === p.run);
    p.out = outward(p.e, way, into, on);
  });
  return points;
}

// The offsets from the outline to the end of its soft edge. into and on tell whether the pen came
// along the outline and whether it stays on it.
function outward(e, way, into, on) {
  const none = { x: 0, y: 0 };
  if (!e.ring) return [none];
  const a = angle(next(e, -1), e), b = angle(e, next(e, 1));
  if (Math.sin(b - a) < -0.05) {
    // In a hollow, the soft edges of both pieces overlap.
    const [p, q] = (way > 0 ? [a, b] : [b, a]).map(t => ({ x: Math.sin(t), y: -Math.cos(t) }));
    return [...(into ? [p] : []), none, ...(on ? [q] : [])];
  }
  const wide = Math.max(0.15, 1 + Math.cos(b - a));
  const tip = { x: (Math.sin(a) + Math.sin(b)) / wide, y: -(Math.cos(a) + Math.cos(b)) / wide };
  return [...(into ? [] : [none]), tip, ...(on ? [] : [none])];
}

// Finds out how much room the soft edge has at every point until the ink nearby is written.
function measure(letters, strokes) {
  const points = strokes.flatMap(({ left, right }) => [...left, ...right]).filter(p => p.e.ring);
  const line = letters.flatMap(({ edge }) => edge).sort((a, b) => a.x - b.x);
  for (const e of line) e.first = Infinity;
  for (const { e, time, run } of points) if (time < e.first) Object.assign(e, { first: time, run });
  line.forEach((e, k) => {
    e.k = k;
    e.last = least([e, next(e, -1), next(e, 1)], q => -q.first);
  });
  for (const p of points) {
    const { e, time, run } = p, t = angle(next(e, -1), next(e, 1));
    p.room = reach;
    p.free = 0;
    const limit = (room, free) => {
      p.room = Math.min(p.room, room);
      p.free = Math.max(p.free, free);
    };
    for (const step of [-1, 1]) {
      for (let k = e.k; Math.abs(line[k]?.x - e.x) < reach; k += step) {
        const q = line[k], { last } = q;
        if (last.first < time + 10) continue;
        const d = far(q, e), steps = (run.way * (last.i - e.i) + e.ring.length) % e.ring.length;
        // The edge that the pen follows next doesn't matter, nor does ink on the inner side.
        if (d > reach || (last.run === run && steps * grid < 2 * far(e, last) + 1)) continue;
        const outer = (q.x - e.x) * Math.sin(t) - (q.y - e.y) * Math.cos(t);
        if (outer > -0.2 * d - 0.01) limit(d, last.first);
      }
    }
    for (const { edge, start, end, x } of letters) {
      if (start > time && e.x > x && inked(edge, e)) limit(0, end);
    }
  }
}

// Finds out how a pen would write the letters of an SVG, from their outlines alone.
export function trace(svg) {
  const letters = [], strokes = [];
  let time = 0, from;
  for (const [, d] of svg.matchAll(/<path[^>]*?\sd="([^"]+)"/g)) {
    const edge = outline(d), letter = write(edge), way = letter.flat(), seen = new Set();
    let i = 0;
    const sides = letter.map(stroke => {
      const timed = stroke.map((p, k) => {
        // The pen slows down in bends and hurries when it is off the paper.
        const before = way[Math.max(0, i - 4)], after = way[Math.min(way.length - 1, i + 4)];
        const turn = Math.acos(Math.cos(angle(p, after) - angle(before, p)));
        time += (from ? far(from, p) : 0) * (k ? 1 + 0.8 * turn : 0.5);
        from = p;
        i++;
        return { ...p, time };
      });
      const [first, last] = [timed[0], timed.at(-1)].map(p => p.time);
      return { left: side(timed, 1, seen), right: side(timed, -1, seen), start: first, end: last };
    });
    const corner = corners(edge, seen);
    for (const { left, right, start, end } of sides) {
      strokes.push({
        left: complete(left, 1, seen, corner, letters),
        right: complete(right, -1, seen, corner, letters),
        start,
        end,
      });
    }
    letters.push({ edge, start: sides[0].start, end: time, x: Math.min(...edge.map(p => p.x)) });
  }
  measure(letters, strokes);
  return { strokes, ends: letters.map(({ end }) => end) };
}

// The part of a stroke that is written by a given time, as a path. Its growing end is round.
export function written({ left, right, end }, time, scale, pixel) {
  const at = (x, y) => `${(scale * x).toFixed(2)} ${(scale * y).toFixed(2)}`;
  // The soft edge of the picture reaches beyond the outline, but ink to come mustn't show.
  function soft({ x, y, out, room, free }) {
    const most = time < free ? Math.max(0, scale * room - 0.7 * pixel) : Infinity;
    const wide = Math.min(2.2 * pixel, most) / scale;
    return out.map(way => at(x + way.x * wide, y + way.y * wide));
  }
  function place(points, t) {
    const k = points.findIndex(p => p.time > t);
    if (k < 1) return points.at(k);
    const a = points[k - 1], b = points[k];
    return mix(a, b, (t - a.time) / (b.time - a.time));
  }
  const front = [], back = [];
  let sides = time;
  if (time < end) {
    const r = far(place(left, time), place(right, time)) / 2;
    sides = time - r;
    for (let turn = 0; turn < 3.2; turn += Math.PI / 12) {
      const t = time - r * (1 - Math.sin(turn));
      const { x, y } = mix(place(left, t), place(right, t), (1 - Math.cos(turn)) / 2);
      front.push(at(x, y));
    }
  }
  // A stroke that begins inside other ink has a round beginning, too.
  const { x, y } = mix(left[0], right[0], 0.5), r = far(left[0], right[0]) / 2;
  for (let turn = 0; r && turn < 3.2; turn += Math.PI / 12) {
    const t = angle({ x, y }, right[0]) + turn;
    back.push(at(x + r * Math.cos(t), y + r * Math.sin(t)));
  }
  const [a, b] = [left, right].map(points => points.filter(p => p.time <= sides).flatMap(soft));
  return `M${[...a, ...front, ...b.reverse(), ...back].join('L')}Z`;
}

// Writes the name by uncovering its picture wherever the pen has been.
export function createSignature(picture) {
  const shown = () => getComputedStyle(picture).opacity === '1';
  let strokes, ends, width, size, lifted, previous;
  let path, count, time = 0, wanted = false, held = false, writing = false, over = shown();

  async function load() {
    const [svg] = await Promise.all([fetch(picture.src).then(file => file.text()), picture.decode()]);
    if (over) return;
    width = +svg.match(/viewBox="0 0 (\S+)/)[1];
    ({ strokes, ends } = trace(svg));
    if (wanted) begin();
    else if (held) hold();
  }

  // Hides the name until begin(), even after the time limit in style.css.
  function hold() {
    held = true;
    if (over || writing || !strokes || shown()) return;
    picture.style.clipPath = 'path("M0 0")';
    picture.style.animation = 'none';
  }

  function begin() {
    wanted = true;
    if (over || writing || !strokes) return;
    // A clip path means that hold() is hiding it.
    if (!picture.style.clipPath && shown()) return finish();
    writing = true;
    uncover();
    picture.style.animation = 'none';
    requestAnimationFrame(tick);
  }

  function tick(now) {
    if (over) return;
    const next = ends.find(end => end > time), last = ends.at(-1);
    if (previous) time += (Math.min((now - previous) / 1000, 0.05) * last) / duration;
    previous = now;
    if (lifted && time >= next) {
      time = next;
      setTimeout(lifted);
      lifted = null;
    }
    if (time >= last) return finish();
    uncover();
    requestAnimationFrame(tick);
  }

  function uncover() {
    // Browsers draw the picture in whole pixels of the screen.
    const pixel = 1 / devicePixelRatio, wide = parseFloat(getComputedStyle(picture).width);
    const scale = (Math.round(wide / pixel) * pixel) / width;
    const draw = stroke => written(stroke, time, scale, pixel);
    const done = strokes.filter(({ end }) => end <= time), current = strokes[done.length];
    if (size !== scale / pixel || count !== done.length) {
      [size, count] = [scale / pixel, done.length];
      path = ['M0 0', ...done.map(draw)].join('');
    }
    picture.style.clipPath = `path("${path}${current?.start <= time ? draw(current) : ''}")`;
  }

  // Resolves as soon as the pen is between two letters.
  function lift() {
    return new Promise(done => (writing && !over ? (lifted = done) : done()));
  }

  function finish() {
    over = true;
    picture.style.animation = 'none';
    picture.style.clipPath = '';
    lifted?.();
  }

  if (!over) {
    load().catch(error => {
      finish();
      console.warn('Showing the name at once', error);
    });
  }
  return { hold, begin, lift, finish };
}
