import { compile, mipmap, projection, frameHeight, width, height } from './camera.js';

// Pencil lines, then ever finer brushstrokes. All times are in seconds, all lengths in pixels of the painting.
const layers = [
  { count: 26000, reach: 11, wide: 2, scale: 4 },
  { count: 1150, reach: 75, steps: 2, wide: 40, scale: 16, start: 0 },
  { count: 5200, reach: 32, steps: 1, wide: 17, scale: 9, start: 0.22 },
  { count: 12500, reach: 20, steps: 1, wide: 12, scale: 6, start: 0.44 }
];
// How long the pencil draws, and how long the colors take from the drop to the farthest corner.
const sketch = 2.2, paint = 1.75;
// How many lines are drawn at once.
const hands = 3;
// The middle and radii of the cat's head. Its short lines would come late, but they make the outline a cat.
const head = [1225, 480, 85, 75];
// When the drop touches the water.
const splash = 2.55;
// When the name may begin. By then, the last corner is filled.
const calm = splash + 2.25;
const gravity = 3750;
// From finish to end, the picture itself covers the strokes. uneven roughens their fronts.
const finish = 0.8, end = 1.13, uneven = 0.22;
// How much the rings and colors slow down on their way. 1 would keep their speed.
const slow = 1.3;
// The water lies flat, so its rings look this much lower than wide.
const tilt = 0.55;

// Where the drop lands, how far its rings run to fill the frame, and the height where it begins to fall.
// hang is that height as a part of the frame, or 0 for a drop from above the frame.
export function aim([sx, sy, x, y], hang = 0) {
  const left = -x / sx, right = (1 - x) / sx, top = -y / sy, bottom = (1 - y) / sy;
  // On a narrow screen, only the sea next to the cat is in sight.
  const drop = [Math.max(770, left + 0.15 * (right - left)), 625];
  const across = Math.max(drop[0] - left, right - drop[0]);
  const down = Math.max(drop[1] - top, bottom - drop[1]) / tilt;
  return [...drop, Math.hypot(across, down), hang ? top + hang * (bottom - top) : top - 50];
}

// The pencil presses harder where the contrast is stronger.
const pressure = ([, , contrast]) => Math.min(1, 5 * contrast - 0.2);

// Draws the lines in the order of a hand: long, clear outlines first, then whatever is close by.
// Adds to each point of a line the time when the pencil passes it.
function compose(lines, [left, top, right, bottom]) {
  const seen = ([x, y]) => x > left && x < right && y > top && y < bottom;
  const clocks = Array(hands).fill(0), places = Array(hands).fill(null);
  const sorted = [];
  for (const points of lines) {
    let length = 0;
    const along = points.map(([x, y], i) => (length += i ? Math.hypot(x - points[i - 1][0], y - points[i - 1][1]) : 0));
    const clear = points.reduce((sum, point) => sum + pressure(point), 0) / points.length;
    const [x, y] = points[0], [u, v] = points[points.length - 1];
    const [a, b] = points[points.length >> 1];
    const early = Math.hypot((a - head[0]) / head[2], (b - head[1]) / head[3]) < 1 ? 400 * clear : 0;
    // Lines out of sight take no time.
    if (points.some(seen)) sorted.push({ points, along, length, x, y, u, v, worth: 4 * length * clear + early });
    else points.forEach(point => point.push(0));
  }
  sorted.sort((a, b) => b.worth - a.worth);
  // Comparing all lines would take too long, so each hand chooses among the best ones left.
  let taken = 120;
  const rest = sorted.slice(0, taken);
  while (rest.length) {
    const hand = clocks.indexOf(Math.min(...clocks)), from = places[hand];
    let best = Infinity, next = 0, turned = false;
    for (let i = 0; i < rest.length; i++) {
      const { x, y, u, v, worth } = rest[i];
      const start = from ? Math.sqrt((x - from[0]) ** 2 + (y - from[1]) ** 2) : 0;
      const end = from ? Math.sqrt((u - from[0]) ** 2 + (v - from[1]) ** 2) : 0;
      const cost = Math.min(start, end) - worth;
      if (cost < best) {
        best = cost;
        next = i;
        turned = end < start;
      }
    }
    const line = rest[next], { points, length } = line;
    rest[next] = sorted[taken++] ?? rest[rest.length - 1];
    if (taken > sorted.length) rest.pop();
    if (turned) {
      points.reverse();
      line.along = line.along.map(at => length - at).reverse();
    }
    if (from) clocks[hand] += 30 + 0.3 * Math.hypot(points[0][0] - from[0], points[0][1] - from[1]);
    line.start = clocks[hand];
    clocks[hand] += length;
    places[hand] = points[points.length - 1];
  }
  const total = Math.max(...clocks);
  for (const { points, along, length, start } of sorted) {
    points.forEach((point, i) => {
      // Both a single line and the whole sketch begin and end slowly.
      const part = Math.min(1, along[i] / length), eased = 0.5 * part + 0.5 * Math.acos(1 - 2 * part) / Math.PI;
      const done = Math.min(1, (start + eased * length) / total);
      point.push(sketch * Math.acos(1 - 2 * done ** 0.7) / Math.PI);
    });
  }
}

// Turns the contours into strokes: start, middle, end, width, layer, starting time, tone and duration.
// view is the part of the painting in sight, and drop the place where it lands.
export function trace(pixels, w, h, random = Math.random, view = [0, 0, width, height], drop = [770, 625]) {
  const light = new Float32Array(w * h);
  for (let i = 0; i < light.length; i++) {
    light[i] = (0.3 * pixels[4 * i] + 0.6 * pixels[4 * i + 1] + 0.1 * pixels[4 * i + 2]) / 255;
  }
  function value(x, y) {
    x = Math.min(w - 1.001, Math.max(0, (x * w) / width - 0.5));
    y = Math.min(h - 1.001, Math.max(0, (y * w) / width - 0.5));
    const column = Math.floor(x), row = Math.floor(y), i = row * w + column;
    x -= column;
    y -= row;
    const above = light[i] + (light[i + 1] - light[i]) * x;
    const below = light[i + w] + (light[i + w + 1] - light[i + w]) * x;
    return above + (below - above) * y;
  }

  const near = new Float32Array(9);
  function contour(x, y, scale, bias) {
    for (let k = 0; k < 9; k++) {
      near[k] = value(x + ((k % 3) - 1) * scale, y + (Math.floor(k / 3) - 1) * scale);
    }
    // Doubled angles, so that the two sides of a line don't cancel out.
    let c = -0.887 * bias, s = 0.462 * bias;
    for (const k of [0, 1, 3, 4]) {
      const across = near[k + 1] - near[k] + near[k + 4] - near[k + 3];
      const down = near[k + 3] - near[k] + near[k + 4] - near[k + 1];
      c += across * across - down * down;
      s += 2 * across * down;
    }
    const slope = Math.atan2(s, c) / 2;
    return [slope > 0 ? slope - Math.PI / 2 : slope + Math.PI / 2, Math.hypot(c, s)];
  }

  function snap(x, y, angle) {
    const dx = -Math.sin(angle), dy = Math.cos(angle);
    let shift = 0, best = 0;
    for (let d = -4.8; d < 5; d += 1.2) {
      const a = d + 1.6, b = d - 1.6;
      const step = value(x + a * dx, y + a * dy) - value(x + b * dx, y + b * dy);
      const contrast = Math.abs(step) * (1 - 0.025 * Math.abs(d));
      if (contrast > best) {
        best = contrast;
        shift = d;
      }
    }
    return [x + shift * dx, y + shift * dy, best];
  }

  const strokes = [], drawn = new Uint8Array(256 * 256);
  const cell = (x, y) => (Math.floor(y / 7 + 8) << 8) + Math.floor(x / 7 + 8);
  // Goes along the contour from (x, y). move may shift each point, or end the line.
  function follow(x, y, way, step, steps, scale, bias, move) {
    const points = [];
    for (let i = 0; i < steps; i++) {
      let u = x + Math.cos(way) * step, v = y + Math.sin(way) * step;
      const [next, contrast] = contour(u, v, scale, bias), bend = Math.cos(next - way);
      const point = move ? move(u, v, next, contrast, bend) : [u, v];
      if (!point) break;
      points.push(point);
      [x, y] = point;
      way = bend < 0 ? next + Math.PI : next;
    }
    return points;
  }

  const lines = [];
  layers.forEach(({ count, reach, steps, wide, scale, start }, layer) => {
    // Away from any contour, the brush rises to the right like the painted streaks.
    const pencil = !layer, bias = pencil ? 0 : 0.016;
    let spread = random();
    for (let n = 0; n < count; n++) {
      // The golden ratio spreads the strokes evenly over the width.
      spread = (spread + 0.618034) % 1;
      let x = (1.06 * spread - 0.03) * width;
      let y = ((1.06 * (n + random())) / count - 0.03) * height;
      let [angle, contrast] = contour(x, y, scale, bias), tone = random();
      if (pencil) {
        if (contrast < 0.01) continue;
        [x, y, tone] = snap(x, y, angle);
        if (tone < 0.05 || drawn[cell(x, y)] > 1) continue;
        drawn[cell(x, y)]++;
        const move = (u, v, next, contrast, bend) => {
          const point = snap(u, v, next);
          if (contrast < 0.006 || point[2] < 0.03 || Math.abs(bend) < 0.8) return null;
          // A line goes on until it meets others.
          return drawn[cell(point[0], point[1])]++ > 2 ? null : point;
        };
        const [back, forth] = [Math.PI, 0].map(turn => follow(x, y, angle + turn, reach, 60, scale, bias, move));
        const points = [...back.reverse(), [x, y, tone], ...forth];
        if (points.length > 1) lines.push(points);
        continue;
      }
      angle += 0.5 * random() - 0.25;
      const size = 0.7 + 0.6 * random();
      const [a, b] = [Math.PI, 0].map(turn => follow(x, y, angle + turn, (reach * size) / steps, steps, scale, bias).pop());
      strokes.push(...a, x, y, ...b, wide * size, layer, start + 0.1 * random(), tone, 0.26);
    }
  });

  compose(lines, view);
  const pencil = [];
  for (const points of lines) {
    const last = points.length - 1, size = 0.7 + 0.6 * random();
    // The pieces of a line overlap, as both ends of a stroke are faint.
    for (let i = 0; i < last; i += 3) {
      const from = Math.max(0, Math.min(i, last - 6)), to = Math.min(last, from + 6);
      const [a, m, b] = [from, (from + to) >> 1, to].map(k => points[k]);
      pencil.push(a[0], a[1], m[0], m[1], b[0], b[1], layers[0].wide * size, 0, a[3], pressure(m), b[3] - a[3] + 0.01);
      if (to === last) break;
    }
  }
  // The first dabs, right where the drop lands.
  const burst = [0.3, 1.5, 2.7, 3.5, 4.7, 5.9].flatMap(turn => {
    const at = far => [drop[0] + far * Math.cos(turn), drop[1] + far * Math.sin(turn) * tilt];
    return [...at(-14), ...at(16), ...at(46), 36, 1, -0.05, random(), 0.12];
  });
  // In drawing order: the brush covers the pencil.
  return new Float32Array(pencil.concat(burst, strokes));
}

const common = `#version 300 es
precision highp float;
precision highp int;
uniform float time;
uniform sampler2D still, grain;
${projection}
const float finish = float(${finish}), end = float(${end}), splash = float(${splash});
const vec2 tilt = vec2(1,${tilt});
// What aim() returns.
uniform vec4 drop;
vec3 painted(vec2 p, float lod) {
  p.y -= float(${(height - frameHeight) / 2});
  return textureLod(still,p/vec2(${width},${frameHeight}),lod).rgb;
}
float rough(vec2 p) { return textureLod(grain,p/64.,0.).r; }
// When the first ring reaches p, and when the colors do.
float reached(vec2 p) {
  return splash+pow(length((p-drop.xy)/tilt)/drop.z,float(${slow}))*float(${paint});
}
float due(vec2 p) {
  float far = length((p-drop.xy)/tilt)/drop.z;
  return reached(p)+float(${uneven})*smoothstep(.03,.4,far)*rough(p*.0065);
}
vec2 outward(vec2 p) { return normalize((p-drop.xy)/tilt+vec2(0,.01))*tilt; }
// How far the paint at p bobs after the first ring. It stays put where the drop lands.
vec2 swell(vec2 p) {
  float since = time-reached(p)+.1;
  float bob = smoothstep(-.12,.06,since)*exp(-5.*max(since,0.))*cos(13.*max(since,0.));
  return (.7*outward(p)-vec2(0,1))*30.*bob*smoothstep(0.,220.,length(p-drop.xy));
}
vec4 place(vec2 p) { return project(vec3((p-center)/lens,1)); }
`;

const brushVertex = common + `
layout(location=0) in vec4 a;
layout(location=1) in vec4 b;
layout(location=2) in vec3 c;
out vec2 p, uv;
flat out vec3 color;
flat out float grown, tone, ratio, wet;
flat out int layer;
void main() {
  layer = int(b.w);
  tone = c.y;
  ratio = length(b.xy-a.xy)/b.z;
  // The random delay would leave gaps next to the drop.
  float wait = layer == 1 && c.x > 0. ? c.x*smoothstep(0.,150.,length(a.zw-drop.xy)) : c.x;
  float age = time-(layer == 0 ? 0. : due(a.zw))-wait;
  grown = min(age/c.z,1.);
  gl_Position = vec4(2);
  if (grown <= 0. || ratio < .5 || time > due(a.zw)+end) return;
  // A curve through the start, the middle and the end.
  uv = vec2(float(gl_VertexID>>1)/6.,(gl_VertexID&1)*2-1);
  // The colors flow away from the drop.
  vec2 way = outward(a.zw);
  bool turned = layer > 0 && dot(b.xy-a.xy,way) < 0.;
  vec2 from = turned ? b.xy : a.xy, to = turned ? a.xy : b.xy;
  vec2 bow = 2.*a.zw-.5*(from+to), along = mix(bow-from,to-bow,uv.x);
  p = mix(mix(from,bow,uv.x),mix(bow,to,uv.x),uv.x)+normalize(vec2(-along.y,along.x))*uv.y*.5*b.z;
  vec2 moved = layer == 0 ? p : p+swell(a.zw)-way*22.*(1.-grown)*(1.-grown);
  // Fresh paint still has the color of the drop.
  wet = .4*(1.-smoothstep(0.,.3,age));
  gl_Position = place(moved);
  color = painted(a.zw,float(6-layer))*(.92+.16*fract(tone*37.));
}
`;

const brushFragment = common + mipmap + `
in vec2 p, uv;
flat in vec3 color;
flat in float grown, tone, ratio, wet;
flat in int layer;
out vec4 outColor;
void main() {
  if (layer == 0) {
    float ends = smoothstep(0.,.25,uv.x)*smoothstep(0.,.25,1.25*grown-uv.x);
    float soft = 1.-smoothstep(.4,1.,abs(uv.y));
    outColor = vec4(vec3(1),(.3+.7*tone)*ends*soft*(.4+.6*rough(1.9*p)));
    return;
  }
  vec2 hair = vec2(uv.x*1.2+tone*37.,uv.y*6.+tone*91.);
  float bristle = .65*rough(hair)+.35*rough(hair*vec2(1.6,3.7));
  float round = .5-.5*sqrt(1.-min(uv.y*uv.y,1.));
  float side = 1.-abs(uv.y)-.3*bristle;
  float tail = uv.x*ratio-round-.35*bristle;
  float head = (1.35*grown-uv.x)*ratio-round-1.3*bristle;
  float alpha = smoothstep(0.,.14,side)*smoothstep(0.,.12,tail)*smoothstep(0.,.12,head);
  // The finest strokes already carry the picture itself.
  vec3 paint = layer == 3 ? painted(p,mipmap(still,p)) : color*(.935+.13*bristle);
  outColor = vec4(mix(paint,vec3(.5,.82,1),wet),alpha);
}
`;

const sheetVertex = common + `
// How far the sheet reaches from the drop.
uniform float size;
out vec2 p;
void main() {
  vec2 corner = vec2(gl_VertexID&1,gl_VertexID>>1);
  vec2 low = -frame.zw/frame.xy, high = (1.-frame.zw)/frame.xy;
  p = clamp(drop.xy+(corner*2.-1.)*size*tilt,low,high);
  gl_Position = place(p);
}
`;

const sheetFragment = common + mipmap + `
in vec2 p;
uniform int sheet;
uniform bool moving;
uniform sampler2D live;
out vec4 outColor;
// Rings of loose strokes from a dry brush, which run ahead of the colors.
float rings() {
  vec2 q = (p-drop.xy)/tilt;
  float age = (time-splash)/float(${paint}), r = length(q), ink = 0.;
  float front = pow(age,float(${1 / slow}))*drop.z;
  // The grain repeats after 64, so it closes around the ring.
  float turn = atan(q.y,q.x)*float(${32 / Math.PI});
  for (int i = 0; i < 5; i++) {
    // Two loose lines for each ring, and a single one in the middle.
    float k = float(i/2), seed = 13.*float(i)+7.;
    float radius = front*(1.-.17*k)-26.*k;
    if (radius < 6. || abs(r-radius) > .03*radius+16.) continue;
    // A hand neither draws a perfect ellipse nor follows it twice the same way.
    radius += (.05*radius+5.)*(rough(vec2(turn*.125,seed))-.5)-3.*float(i%2);
    // Each stroke swells and thins out, and the brush runs dry on the way.
    float press = rough(vec2(turn*.25,seed+5.))-.27-.8*age*age-.05*k;
    float wide = (i%2 == 0 ? 10.-1.5*k : 4.)*smoothstep(0.,.3,press);
    if (wide < .4) continue;
    float across = (r-radius)/wide;
    float bristle = .55*rough(vec2(turn*2.,across*3.+seed))+.45*rough(vec2(turn*7.,across*7.+seed));
    ink = max(ink,smoothstep(0.,.3,1.-abs(across)-1.1*bristle)*smoothstep(0.,.12,press));
  }
  // The paper shows through like under the pencil.
  return ink*(.5+.5*rough(1.9*p));
}
void main() {
  if (sheet == 0) {
    // The background color of the page.
    outColor = vec4(vec3(4,73,168)/255.*(.95+.05*(rough(1.4*p)+rough(p*vec2(.5,2.7)))),1);
    return;
  }
  if (sheet == 2) {
    outColor = vec4(.93,.98,1,rings());
    return;
  }
  float ragged = rough(vec2(.8*p.x-.6*p.y,.6*p.x+.8*p.y)*vec2(.02,.12));
  float alpha = smoothstep(0.,.18,time-due(p)-finish-.15*ragged);
  outColor = vec4(moving ? texelFetch(live,ivec2(gl_FragCoord.xy),0).rgb : painted(p,mipmap(still,p)),alpha);
}
`;

// The falling drop, and the dabs of paint that it throws up.
const dropVertex = common + `
const float gravity = float(${gravity});
out vec2 uv;
out float under;
flat out float seed;
void main() {
  gl_Position = vec4(2);
  uv = (vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.)*1.2;
  vec2 at = drop.xy, way, size;
  float age = time-splash;
  seed = float(gl_InstanceID);
  if (gl_InstanceID == 0) {
    // It touches the water with its tip, which is 25 below its middle.
    float high = drop.y-25.-drop.w, fallen = age+sqrt(2.*high/gravity);
    float grown = smoothstep(-.15,0.,fallen);
    if (grown <= 0. || age > .05) return;
    // It hangs until it is full, falls, and sinks more slowly than it fell.
    at.y = age < 0. ? drop.w+.5*gravity*pow(max(fallen,0.),2.) : drop.y-25.+1200.*age;
    way = vec2(0,1);
    // It stretches as it speeds up.
    size = vec2(15,25)*mix(vec2(1),vec2(.86,1.2),clamp(fallen/.6,0.,1.))*grown;
    at.y -= 25.*(1.-grown);
  } else {
    float turn = seed*2.4, chance = fract(seed*seed*.37);
    float up = mix(395.,850.,chance);
    if (age <= 0. || age > 2.*up/gravity) return;
    vec2 aside = vec2(cos(turn),sin(turn))*tilt*mix(450.,110.,chance);
    at += aside*age+vec2(0,.5*gravity*age-up)*vec2(0,age);
    way = aside+vec2(0,gravity*age-up);
    size = mix(5.5,10.,fract(seed*.43))*vec2(1,1.2+length(way)/700.);
  }
  vec2 along = normalize(way);
  // The tail points back to where the drop comes from.
  at += uv.x*size.x*vec2(along.y,-along.x)+uv.y*size.y*along;
  under = at.y-drop.y;
  gl_Position = place(at);
}
`;

const dropFragment = common + `
in vec2 uv;
in float under;
flat in float seed;
out vec4 outColor;
void main() {
  // The water hides what has sunk.
  if (seed == 0. && under > 0.) discard;
  // Redrawn twelve times a second, like an animation on paper.
  float sheet = seed*11.+floor(time*12.)*5.3;
  vec2 q = uv+.16*(vec2(rough(uv*1.4+sheet),rough(uv*1.4+sheet+31.))-.5);
  // Round in front and pointed behind.
  float tail = clamp(.45-.55*q.y,0.,1.);
  q.x /= 1.-.8*tail*tail;
  float r = length(q);
  float bristle = .65*rough(vec2(uv.x*7.,uv.y*1.3)+sheet)+.35*rough(uv*vec2(15.,3.)+sheet);
  if (seed > 0.) {
    outColor = vec4(mix(vec3(.93,.98,1),vec3(.45,.78,.96),step(.6,fract(seed*.31))),smoothstep(0.,.2,1.-r-.35*bristle));
    return;
  }
  // A flat dab of the brush that misses its pencil outline a little.
  float fill = smoothstep(0.,.2,.94-length(q-vec2(.14,.04))-.45*bristle);
  float turn = atan(q.y,q.x), line = 0.;
  for (float k = 0.; k < 2.; k++) {
    float loose = rough(vec2(turn*1.5,sheet+17.*k)), radius = .84+.1*k+.2*(loose-.5);
    line = max(line,(1.-smoothstep(.02,.09,abs(r-radius)))*smoothstep(.2,.5,rough(vec2(turn*1.2+9.,sheet+23.*k))));
  }
  line *= .5+.5*rough(uv*9.+sheet);
  outColor = vec4(mix(vec3(.36,.7,.95)*(.9+.2*bristle),vec3(1),line),max(.9*fill,line));
}
`;

export function compileDrawing(gl) {
  return Promise.all([
    compile(gl, brushVertex, brushFragment),
    compile(gl, sheetVertex, sheetFragment),
    compile(gl, dropVertex, dropFragment)
  ]);
}

// Sketches the still, then spreads its colors from a falling drop. Wherever they are finished, the live
// scene shows instead of the still, so that the motion spreads along with them.
export function createDrawing(gl, still, [brush, sheet, water], frame) {
  const { width: w, height: h } = still;
  // The scene keeps its own paintings in the first texture units.
  gl.activeTexture(gl.TEXTURE9);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  const noise = new Uint8Array(64 * 64).map(() => 256 * Math.random());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const { program, uniform } of [brush, sheet, water]) {
    gl.useProgram(program);
    gl.uniform1i(uniform('still'), 8);
    gl.uniform1i(uniform('grain'), 9);
    gl.uniform1i(uniform('live'), 10);
  }
  const copy = gl.createTexture();
  gl.activeTexture(gl.TEXTURE10);
  gl.bindTexture(gl.TEXTURE_2D, copy);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  const picture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE8);
  gl.bindTexture(gl.TEXTURE_2D, picture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, still);
  still.close();
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);

  // Read back the second mipmap, as a quarter of the size is enough to trace.
  const pixels = new Uint8Array(4 * (w >> 2) * (h >> 2)), reader = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, reader);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, picture, 2);
  gl.readPixels(0, 0, w >> 2, h >> 2, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  gl.deleteFramebuffer(reader);
  const [sx, sy, x, y] = frame, view = [-x / sx, -y / sy, (1 - x) / sx, (1 - y) / sy];
  const data = trace(pixels, w >> 2, h >> 2, Math.random, view, aim(frame));
  const strokes = gl.createVertexArray(), corners = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(strokes);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  [4, 4, 3].forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 44, 16 * i);
    gl.vertexAttribDivisor(i, 1);
  });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  let time = 0;
  let copied = '';
  // scene draws the live scene, once it is loaded. Returns whether the name may begin.
  function draw(dt, frame, hang, scene) {
    time += dt;
    const drop = aim(frame, hang);
    const spread = since => Math.max(0, (time - since) / paint) ** (1 / slow) * drop[2];
    const finished = spread(splash + finish), moving = !!scene && finished > 0;
    if (moving) film(scene, frame, drop, finished);
    const use = program => {
      program.use(time, [0, 0], frame);
      gl.uniform4fv(program.uniform('drop'), drop);
    };
    // 0 is the paper, 1 the picture and 2 the rings.
    const cover = (kind, size) => {
      if (!size) return;
      use(sheet);
      gl.uniform1i(sheet.uniform('sheet'), kind);
      gl.uniform1i(sheet.uniform('moving'), moving ? 1 : 0);
      gl.uniform1f(sheet.uniform('size'), size);
      gl.bindVertexArray(corners);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    cover(0, drop[2]);
    // The paint covers the rings, too. By the end, they have run dry.
    if (time < splash + 0.9 * paint) cover(2, 1.1 * spread(splash));
    use(brush);
    gl.bindVertexArray(strokes);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, data.length / 11);
    cover(1, finished);
    use(water);
    gl.bindVertexArray(corners);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 9);
    if (moving) gl.enable(gl.DEPTH_TEST);
    return time > calm;
  }

  // Copies the live scene to a texture, only as far as the finished colors reach.
  function film(scene, [sx, sy, x, y], drop, size) {
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const edge = (at, scale, shift, full) => Math.min(full, Math.max(0, Math.round((at * scale + shift) * full)));
    const left = edge(drop[0] - size, sx, x, w - 2), right = edge(drop[0] + size, sx, x, w - 2) + 2;
    const top = edge(drop[1] - size * tilt, sy, y, h - 2), bottom = edge(drop[1] + size * tilt, sy, y, h - 2) + 2;
    const box = [left, h - bottom, right - left, bottom - top];
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(...box);
    scene();
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE10);
    if (copied !== (copied = `${w} ${h}`)) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, w, h, 0, gl.RGB, gl.UNSIGNED_BYTE, null);
    }
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, box[0], box[1], ...box);
  }
  function remove() {
    gl.deleteTexture(picture);
    gl.deleteTexture(copy);
    gl.deleteBuffer(buffer);
  }
  return {
    draw,
    remove,
    // Whether the scene should move. It starts a little before its first part shows.
    get alive() {
      return time > splash + finish - 0.3;
    },
    // Whether the live scene can take over. The last strokes already look like it.
    get over() {
      return time > splash + paint + finish;
    }
  };
}
