// The size of the still, and of the largest canvas.
export const artworkWidth = 3840, artworkHeight = 2160;
// The camera, an off-center pinhole, in pixels of the original painting.
export const width = 1672,
  height = 941,
  lens = 1330,
  cx = 836,
  horizon = 507;

// The still is 16:9 and leaves out half a pixel of the height.
export const frameHeight = width * artworkHeight / artworkWidth;
// Places the scene like the still: object-fit, object-position and --zoom.
export function framing(w, h, x, y, zoom = 1) {
  const sx = Math.max(1, (h * width) / (w * frameHeight)),
    sy = Math.max(1, (w * frameHeight) / (h * width));
  return [
    (sx * zoom) / width,
    (sy * zoom) / frameHeight,
    ((1 - sx) * x - 0.5) * zoom + 0.5,
    ((1 - sy) * y - 0.5 - sy * (height - frameHeight) / (2 * frameHeight)) * zoom + 0.5
  ];
}

export const projection = `
uniform vec2 eye;
uniform vec4 frame;
const vec2 center = vec2(${cx}, ${horizon});
const float lens = ${lens}.;
vec4 project(vec3 p) {
  vec2 screen = (center + lens * (p.xy-eye) / p.z) * frame.xy + frame.zw;
  vec2 ndc = (screen*2.-1.)*vec2(1.,-1.);
  return vec4(ndc*p.z,p.z-1.,p.z);
}
float gust(vec2 root) {
  float strength = .77 + .23*sin(.57*time) + .16*sin(1.13*time+.8);
  float a = .014*root.x + .021*root.y - 2.45*time;
  return strength * (.29 + .55*sin(a+.66*sin(.005*root.x-time))
    + .23*sin(1.8*a+.035*root.y+time) + .15*sin(.046*root.x-4.4*time));
}
`;

// Smaller mipmaps would only blur the paintings while a pixel covers less than one unit of p.
export const mipmap = `
float mipmap(sampler2D painting, vec2 p) {
  float unit = dFdx(p.x);
  return smoothstep(1.,1.4,unit)*log2(unit*float(textureSize(painting,0).x)/${width}.);
}
`;

const pause = () => new Promise(done => setTimeout(done, 10));

// Compiles in the background. Asking for the result before it is ready would stop the page.
export async function compile(gl, vertex, fragment) {
  const program = gl.createProgram();
  const shaders = [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment]
  ].map(([type, source]) => {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    return shader;
  });
  gl.linkProgram(program);
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  do await pause();
  while (parallel && !gl.isContextLost() && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR));
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const logs = [...shaders.map(shader => gl.getShaderInfoLog(shader)), gl.getProgramInfoLog(program)];
    throw new Error(logs.filter(Boolean).join('\n') || 'Could not compile a shader');
  }
  for (const shader of shaders) gl.deleteShader(shader);
  const locations = new Map();
  function uniform(name) {
    if (!locations.has(name)) locations.set(name, gl.getUniformLocation(program, name));
    return locations.get(name);
  }
  function use(time, eye, frame) {
    gl.useProgram(program);
    gl.uniform1f(uniform('time'), time);
    gl.uniform2fv(uniform('eye'), eye);
    gl.uniform4fv(uniform('frame'), frame);
  }
  return { program, uniform, use };
}

// Waits for the graphics card to finish, without stopping the page.
export async function settle(gl) {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  while (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) await pause();
  gl.deleteSync(fence);
}
