import { compile, mipmap, projection, frameHeight, width, height } from './camera.js';

// Pencil lines, then ever finer brushstrokes, in pixels of the artwork and seconds.
const layers = [
  { count: 26000, reach: 34, steps: 3, wide: 1.8, scale: 4, start: -0.2 },
  { count: 1150, reach: 75, steps: 2, wide: 40, scale: 16, start: 0.22 },
  { count: 5200, reach: 32, steps: 1, wide: 17, scale: 9, start: 0.44 },
  { count: 12500, reach: 20, steps: 1, wide: 12, scale: 6, start: 0.66 }
];
// How long the pencil and the brush take from the top to the bottom.
const sketch = 1.05, paint = 1.5;
// From finish to end, the picture itself covers the strokes. ripple makes their fronts uneven.
const finish = 1.02, end = 1.35, ripple = 0.22;

// Follows the contours. A stroke has a start, middle, end, width, layer, starting time and tone.
export function trace(pixels, w, h, random = Math.random) {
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
        tone = Math.min(1, 5 * tone - 0.2);
      } else {
        angle += 0.5 * random() - 0.25;
      }
      const size = 0.7 + 0.6 * random(), step = (reach * size) / steps, ends = [];
      for (const turn of [Math.PI, 0]) {
        let a = x, b = y, way = angle + turn;
        for (let i = 0; i < steps; i++) {
          let u = a + Math.cos(way) * step, v = b + Math.sin(way) * step, edge;
          const [next, contrast] = contour(u, v, scale, bias), bend = Math.cos(next - way);
          if (pencil) {
            [u, v, edge] = snap(u, v, next);
            if (contrast < 0.006 || edge < 0.03 || Math.abs(bend) < 0.8) break;
            drawn[cell(u, v)]++;
          }
          [a, b] = [u, v];
          way = bend < 0 ? next + Math.PI : next;
        }
        ends.push([a, b]);
      }
      strokes.push(...ends[0], x, y, ...ends[1], wide * size, layer, start + 0.1 * random(), tone);
    }
  });
  return new Float32Array(strokes);
}

const common = `#version 300 es
precision highp float;
precision highp int;
uniform float time;
uniform sampler2D still, grain;
${projection}
const float sketch = float(${sketch}), paint = float(${paint});
const float finish = float(${finish}), end = float(${end});
vec3 painted(vec2 p, float lod) {
  p.y -= float(${(height - frameHeight) / 2});
  return textureLod(still,p/vec2(${width},${frameHeight}),lod).rgb;
}
float rough(vec2 p) { return textureLod(grain,p/64.,0.).r; }
// When the front of the pencil or the brush reaches p.
float due(vec2 p, float sweep) {
  return (p.y*frame.y+frame.w)*sweep+float(${ripple})*rough(vec2(p.x*.0065,3.5));
}
vec4 place(vec2 p) { return project(vec3((p-center)/lens,1)); }
`;

const brushVertex = common + `
layout(location=0) in vec4 a;
layout(location=1) in vec4 b;
layout(location=2) in vec2 c;
out vec2 p, uv;
flat out vec3 color;
flat out float grown, tone, ratio;
flat out int layer;
void main() {
  layer = int(b.w);
  tone = c.y;
  ratio = length(b.xy-a.xy)/b.z;
  grown = min((time-due(a.zw,layer == 0 ? sketch : paint)-c.x)/(layer == 0 ? .35 : .22),1.);
  gl_Position = vec4(2);
  if (grown <= 0. || ratio < .5 || time > due(a.zw,paint)+end) return;
  // A curve through the start, the middle and the end.
  uv = vec2(float(gl_VertexID>>1)/6.,(gl_VertexID&1)*2-1);
  vec2 bow = 2.*a.zw-.5*(a.xy+b.xy), along = mix(bow-a.xy,b.xy-bow,uv.x);
  p = mix(mix(a.xy,bow,uv.x),mix(bow,b.xy,uv.x),uv.x)+normalize(vec2(-along.y,along.x))*uv.y*.5*b.z;
  gl_Position = place(p);
  color = painted(a.zw,float(6-layer))*(.92+.16*fract(tone*37.));
}
`;

const brushFragment = common + mipmap + `
in vec2 p, uv;
flat in vec3 color;
flat in float grown, tone, ratio;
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
  outColor = vec4(layer == 3 ? painted(p,mipmap(still,p)) : color*(.935+.13*bristle),alpha);
}
`;

const sheetVertex = common + `
uniform vec2 rows;
out vec2 p;
void main() {
  p = (vec2(gl_VertexID&1,clamp(rows[gl_VertexID>>1],0.,1.))-frame.zw)/frame.xy;
  gl_Position = place(p);
}
`;

const sheetFragment = common + mipmap + `
in vec2 p;
uniform bool paper;
out vec4 outColor;
void main() {
  if (paper) {
    // The background color of the page.
    outColor = vec4(vec3(4,73,168)/255.*(.95+.05*(rough(1.4*p)+rough(p*vec2(.5,2.7)))),1);
    return;
  }
  float ragged = rough(vec2(.8*p.x-.6*p.y,.6*p.x+.8*p.y)*vec2(.02,.12));
  float alpha = smoothstep(0.,.18,time-due(p,paint)-finish-.15*ragged);
  outColor = vec4(painted(p,mipmap(still,p)),alpha);
}
`;

// Draws the still from top to bottom and calls done once it is all there.
export function createDrawing(gl, still, done) {
  const { naturalWidth: w, naturalHeight: h } = still;
  if (!w || w > gl.getParameter(gl.MAX_TEXTURE_SIZE)) {
    throw new Error('The still is missing or too large');
  }
  const brush = compile(gl, brushVertex, brushFragment);
  const sheet = compile(gl, sheetVertex, sheetFragment);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  const noise = new Uint8Array(64 * 64).map(() => 256 * Math.random());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 64, 64, 0, gl.RED, gl.UNSIGNED_BYTE, noise);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  for (const { program, uniform } of [brush, sheet]) {
    gl.useProgram(program);
    gl.uniform1i(uniform('grain'), 1);
  }
  const picture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, picture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, still);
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
  const data = trace(pixels, w >> 2, h >> 2);
  const strokes = gl.createVertexArray(), corners = gl.createVertexArray();
  const buffer = gl.createBuffer();
  gl.bindVertexArray(strokes);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  [4, 4, 2].forEach((size, i) => {
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, size, gl.FLOAT, false, 40, 16 * i);
    gl.vertexAttribDivisor(i, 1);
  });
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  let time = 0;
  function draw(dt, frame) {
    time += dt;
    const cover = (paper, top, bottom) => {
      sheet.use(time, [0, 0], frame);
      gl.uniform1i(sheet.uniform('paper'), paper);
      gl.uniform2f(sheet.uniform('rows'), top, bottom);
      gl.bindVertexArray(corners);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };
    cover(1, (time - end - ripple) / paint, 1);
    brush.use(time, [0, 0], frame);
    gl.bindVertexArray(strokes);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 14, data.length / 10);
    cover(0, 0, (time - finish) / paint);
    if (time > paint + end + ripple) done();
  }
  function remove() {
    gl.deleteTexture(picture);
    gl.deleteBuffer(buffer);
    done();
  }
  return { draw, remove };
}
