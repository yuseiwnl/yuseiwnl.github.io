import { compile, projection } from './camera.js';
import { uploadRagdoll } from './model.js';
import { createRig } from './rig.js';
import { bodyShadow } from './shaders.js';

export const coats = [
  { shells: 3, fraction: 0.42 },
  { shells: 4, fraction: 0.73 },
  { shells: 4, fraction: 1 }
];

// The mean color and normal of the locks around each point at rest. A volume has no UV seams.
const cells = 24, density = 16, origin = [12, 2, 12];
function coatVolume(gl, guides, unit) {
  const data = new DataView(guides.buffer, guides.byteOffset, guides.byteLength);
  const colors = new Float32Array(cells ** 3 * 4);
  const normals = new Float32Array(colors.length);
  // model.js lists the fields. The plume (4) and the ears (7) keep their own markings.
  guidesLoop: for (let i = 0; i < guides.length; i += 64) {
    if (guides[i + 39] === 4 || guides[i + 39] === 7) continue;
    let cell = 0;
    for (let k = 2; k >= 0; k--) {
      const root = data.getFloat32(i + k * 4, true);
      const mid = .4 * data.getInt16(i + 18 + k * 2, true) / 32767;
      const index = Math.floor((root + mid) * density + origin[k]);
      if (index < 0 || index >= cells) continue guidesLoop;
      cell = cell * cells + index;
    }
    const j = 4 * cell;
    for (let k = 0; k < 3; k++) {
      colors[j + k] += guides[i + 40 + k];
      normals[j + k] += 128 + data.getInt8(i + 36 + k);
    }
    colors[j + 3]++;
  }
  for (let i = 0; i < colors.length; i += 4) {
    const count = colors[i + 3];
    if (!count) continue;
    for (let k = 0; k < 3; k++) {
      colors[i + k] /= count;
      normals[i + k] /= count;
    }
    colors[i + 3] = 255;
  }
  for (const values of [colors, normals]) {
    gl.activeTexture(gl.TEXTURE0 + unit++);
    gl.bindTexture(gl.TEXTURE_3D, gl.createTexture());
    const pixels = new Uint8ClampedArray(values);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, cells, cells, cells, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  }
}

// The shadow in shaders.js is drawn for this direction.
const sunlight = `
const vec3 sunDirection = normalize(vec3(-.46,-.70,.64));
const vec3 sunColor = vec3(1.,.955,.86);
`;

const common = `
precision highp float;
precision highp int;
uniform float time;
${sunlight}
float sq(float t) { return t*t; }
float hash(vec2 p) {
  vec3 h = fract(p.xyx*vec3(.1031,.103,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}
`;

// Drawn three times: the shells of the undercoat, the LOCKS and the BLOOM of the ruff.
const vertex =
  common +
  projection +
  `
layout(location=0) in vec3 root;
layout(location=1) in vec3 normal;
layout(location=2) in vec4 pigment;
layout(location=3) in vec4 joints;
layout(location=4) in vec4 weights;
#ifdef LOCKS
layout(location=5) in vec3 travel;
layout(location=6) in float region;
layout(location=7) in vec3 p1;
layout(location=8) in vec3 p2;
layout(location=9) in vec3 p3;
layout(location=10) in vec3 p4;
#else
layout(location=5) in vec3 inhale;
layout(location=6) in vec3 blink;
layout(location=7) in vec3 coat;
layout(location=8) in vec3 flow;
layout(location=9) in vec2 uv;
layout(location=10) in vec2 arc;
uniform float shells, viewportHeight;
out float lash;
#endif
// A dual quaternion for each joint, see toDuals() in rig.js.
uniform vec4 bone[64];
uniform float size;
uniform highp sampler3D coatColor, coatNormal;
#ifdef TURNTABLE
// The floor of the viewer. A point p is below it where dot(table.xyz,p) > table.w.
uniform vec4 table;
#endif
uniform vec2 expression;
uniform vec4 marks[8], strokes[8];
uniform int count;
out vec3 N, V, R;
out vec4 paint;
out vec4 strand;
// 0 trunk, 1 ruff, 2 leg, 3 paw, 4 tail, 5 head, 6 cheek, 7 ear, 8 eye, 9 whisker.
flat out float partCode;
out vec4 detail;
out vec3 bind;
out float shadowed;
out float clearance;
#ifdef BLOOM
out float radiance;
#endif

${bodyShadow}
// The shadow of the body at the point of the hill under w.
float hill(vec3 w) {
  return bodyShadow(vec2(center.x-1278.+lens*w.x/w.z, 650./w.z-293.9));
}

// The shade of the body on its feet. Spheres stand for trunk, chest and front legs.
float shelter(vec3 p) {
  vec3 q = -bone[0].xyz, sun = sunDirection;
  sun += 2.*cross(q,cross(q,sun)+bone[0].w*sun);
  vec4 forms[3] = vec4[3](vec4(0,.42,-.17,.46),vec4(0,.5,.3,.27),vec4(0,.16,.34,.14));
  float dark = 0.;
  for (int i=0; i<3; ++i) {
    vec3 a = forms[i].xyz-p;
    float along = dot(a,sun), off = length(a-along*sun)/forms[i].w;
    dark = max(dark,smoothstep(-.02,.1,along)*(1.-smoothstep(.75,1.15,off)));
  }
  return dark*(1.-smoothstep(.08,.18,p.y));
}

#ifdef LOCKS
// The middle of the tuft around p, whose locks share one color and one light.
vec3 tuft(vec3 p, float density) {
  vec3 q = p*density, base = floor(q-.5), middle = q;
  float nearest = 9.;
  for (int i=0; i<8; ++i) {
    vec3 cell = base+vec3(i&1,(i>>1)&1,i>>2);
    vec3 center = cell+.15+.7*vec3(hash(cell.xy+cell.z*7.1),hash(cell.yz+cell.x*5.3+31.),hash(cell.zx+cell.y*3.7+67.));
    float gap = dot(center-q,center-q);
    if (gap < nearest) {
      nearest = gap;
      middle = center;
    }
  }
  return middle/density;
}
#endif

// The matrix of a blended dual quaternion.
mat4 rigid(vec4 q, vec4 d) {
  float l = length(q);
  q /= l;
  d /= l;
  vec3 a = q.xyz*q.yzx, b = q.xyz*q.w, c = q.xyz*q.xyz;
  return mat4(
    size*vec4(1.-2.*(c.y+c.z), 2.*(a.x+b.z), 2.*(a.z-b.y), 0),
    size*vec4(2.*(a.x-b.z), 1.-2.*(c.x+c.z), 2.*(a.y+b.x), 0),
    size*vec4(2.*(a.z+b.y), 2.*(a.y-b.x), 1.-2.*(c.x+c.y), 0),
    vec4(2.*(q.w*d.xyz-d.w*q.xyz+cross(q.xyz,d.xyz)), 1));
}

void main() {
#ifdef BLOOM
  // Only the ruff glows. Off a thin ear, the glow would stand in the sky as a halo.
  if (coat.z!=1.) {
    gl_Position = vec4(2,2,2,1);
    gl_PointSize = 1.;
    return;
  }
#endif
  ivec4 j = 2*ivec4(joints);
  // q and -q are the same turn. Blend on the side of the first joint.
  vec4 same = vec4(1,dot(bone[j.x],bone[j.y]),dot(bone[j.x],bone[j.z]),dot(bone[j.x],bone[j.w]));
  vec4 w = weights*mix(vec4(1),vec4(-1),lessThan(same,vec4(0)));
  mat4 skin = rigid(
    bone[j.x]*w.x + bone[j.y]*w.y + bone[j.z]*w.z + bone[j.w]*w.w,
    bone[j.x+1]*w.x + bone[j.y+1]*w.y + bone[j.z+1]*w.z + bone[j.w+1]*w.w);
  vec3 n = normalize(normal);
#ifdef LOCKS
  // The locks of the head follow the lids. All others follow the breath.
  vec3 p = root + (region>4.5 ? expression.y : expression.x) * travel;
  float seed = hash(root.xy*72.+root.z);
  float side = gl_VertexID%2 == 0 ? -1. : 1.;
  int stepIndex = gl_VertexID/2;
  float t = float(stepIndex)*.25;
  vec3 path[5] = vec3[5](vec3(0),p1,p2,p3,p4);
  vec3 delta = .4*path[stepIndex];
  vec3 tangent = path[min(stepIndex+1,4)] - path[max(stepIndex-1,0)];
  float part = region;
  float soft = pigment.a;
  float depth = length(p4)*.4;
  paint = vec4(pigment.rgb, 1.);
#else
  vec3 p = root + expression.x * inhale;
#ifdef BLOOM
  float t = .95;
#else
  float t = float(gl_InstanceID) / shells;
#endif
  float part = coat.z;
  float soft = coat.y;
  float depth = coat.x;
  vec3 direction = vec3(flow.x,flow.z,-flow.y);
  vec3 lay = direction - n*dot(direction,n);
  bind = root;
  vec3 delta = n*(depth*t*(.95-.40*t)) + lay*(.36*t);
  delta.y -= depth*.25*t*t;
  // Halfway through a blink, the lids rise by arc.x to pass over the eyeball.
  p += expression.y * blink;
  p.z -= 4.*expression.y*(1.-expression.y)*arc.x;
  lash = arc.y;
  paint = pigment;
  strand = vec4(uv,t,depth);
#endif

  float brush = 0.;
  vec3 sweep = vec3(0), spread = vec3(0);
  for (int k=0; k<8; ++k) {
    if (k >= count) break;
    vec3 r = root-marks[k].xyz;
    float pressure = marks[k].w*sq(max(0.,1.-dot(r,r)*strokes[k].w));
    if (abs(pressure) > abs(brush)) {
      brush = pressure;
      sweep = strokes[k].xyz;
      // Part the coat on both sides of the finger.
      spread = (r-.82*sweep*dot(r,sweep))*sqrt(strokes[k].w);
    }
  }
  vec3 coatPoint = root+delta;
  float mass = smoothstep(.002,.046,depth);
#ifdef LOCKS
  coatPoint = tuft(root+.4*p2, part>4.5 || part==3. ? 34. : 21.);
  strand = vec4(side,hash(coatPoint.xy*91.+coatPoint.z*37.),t,seed);
  bind = coatPoint;
  // Neither the wind nor a hand moves the fur of an ear past its rim.
  if (part==7.) mass *= .12;
#endif
  vec3 comb = sweep+spread*1.77;
  comb -= n*dot(n,comb);
  float edge = smoothstep(.01,.28,brush)*(1.-smoothstep(.28,.78,brush))*soft*mass;
  brush *= soft;
  delta -= n*max(0.,dot(n,delta))*.82*brush;
  delta += (.055*comb-.008*n)*t*brush*mass + .012*n*t*edge;
  p -= n*(.009*mass*brush);
  vec3 rest = (skin*vec4(p,1)).xyz;
  vec3 tip = mat3(skin)*delta;
  vec3 world = rest+tip;
  vec3 facing = n-brush*(1.48*spread+.17*comb);
  // The patches smooth the normal for the light only. The outline keeps n.
  vec3 lightNormal = n;
  if (part<2. || part==5. || part==6.) {
    vec3 coord = (coatPoint*${density}.+vec3(${origin}))/${cells}.;
    vec4 patchColor = texture(coatColor,coord);
    float amount = smoothstep(.03,.31,patchColor.a)*.85;
    if (part==1.) amount *= .84;
    if (part==5. || part==6.) amount *= 1.-smoothstep(.37,.45,root.z);
    vec3 patchNormal = texture(coatNormal,coord).rgb-.502*patchColor.a;
    lightNormal = normalize(mix(n,patchNormal/max(.001,length(patchNormal)),amount*.82));
    vec3 pigmentMean = patchColor.rgb/max(.001,patchColor.a);
#ifdef LOCKS
    paint.rgb = mix(paint.rgb,pigmentMean,amount*.87);
#else
    // At the nape the atlas is darker than the white locks over it.
    float weight = amount*.87;
    if (part==5. || part==6.) {
      paint.a = mix(paint.a,1.,weight);
      weight /= max(.001,paint.a);
    }
    paint.rgb = mix(paint.rgb,pow(pigmentMean,vec3(2.2)),weight);
#endif
  }
  N = normalize(mat3(skin)*(facing+(lightNormal-n)));
  // Hair from the far side of the plume shows too, so light it as one round form.
  float plume = part == 4. ? 1.-smoothstep(.12,.2,root.y) : 0.;
  R = normalize(mat3(skin)*mix(facing,.05*facing+delta,plume));
  // Darken the plume only where it swings further into the shadow of the body.
#ifdef TURNTABLE
  shadowed = 0.;
#else
  shadowed = part == 4. ? max(0.,hill(world)-hill((rigid(bone[0],bone[1])*vec4(p+delta,1)).xyz)) : 0.;
#endif
  if (part<4.) shadowed = shelter(p);
  V = normalize(vec3(eye,0)-world);
  if (t>0.) {
    float wind = gust(vec2(1278,769)+vec2(-root.x,-root.y)*270.);
    world.x += mass*soft*t*t*(.012*wind+.0021*sin(5.*time+62.*root.y+22.*root.z));
    world.y -= mass*soft*t*t*.003*wind;
  }
#ifdef LOCKS
  vec3 across = cross(mat3(skin)*tangent,V);
  float width = min(.0042+.0058*seed*seed,.09*depth)*smoothstep(-.1,.3,t)*(1.-.97*t*t);
  if (part==7.) {
    // The locks lie flat. The ear is thinner than the lift below, so hide those on its far side.
    across = mat3(skin)*cross(n,tangent);
    width *= smoothstep(.15,.45,dot(normalize(mat3(skin)*n),normalize(vec3(eye,0)-rest)));
  }
  world += side*width*across/max(.001,length(across));
#else
  // A whisker thinner than a pixel would break up into dots.
  if (part==9.) world += N*.34*world.z/(lens*frame.y*viewportHeight);
#endif
#ifdef TURNTABLE
  float sunk = dot(table.xyz,world)-table.w;
  clearance = -sunk/size;
#ifndef LOCKS
  if (t>0. && sunk>0.) strand.w = 0.;
#endif
  world -= table.xyz*max(0.,sunk+.0048);
#else
  // Press the lowest hair onto the slope that the grass grows on.
  float ground = (650.-.087*(lens*world.x-64.*world.z))/lens;
  clearance = (ground-world.y)/size;
#ifndef LOCKS
  // Layers pressed flat on top of each other would only show as stripes.
  if (t>0. && world.y>ground) strand.w = 0.;
#endif
  world.y = min(world.y,ground-.0048);
#endif
  gl_Position = project(world);
#ifdef BLOOM
  float sun = smoothstep(.0,.78,dot(N,sunDirection));
  float edgeLight = 1.-smoothstep(.12,.64,abs(dot(N,V)));
  radiance = .064*sun*edgeLight;
  gl_PointSize = .14*size*lens*frame.y*viewportHeight/world.z;
  // Skip points without light. They add nothing, but large ones are slow to draw.
  if (radiance<=0.) gl_Position = vec4(2,2,2,1);
#endif
  // Lift the locks off the undercoat, which would cut into them, and the whiskers off the locks.
#ifdef LOCKS
  float lift = .006;
#else
  float lift = part==9. ? .01 : 0.;
#endif
  if (lift>0.) {
    vec4 front = project(world+V*lift);
    gl_Position.z = front.z/front.w*gl_Position.w;
  }
  float shade = 1.;
  if (part == 4.) shade = .82+.18*smoothstep(.04,.22,root.x);
  partCode = part;
  detail = vec4(root.y,brush,mass*shade,edge);
}
`;

const fragment =
  common +
  `
in vec3 N, V, R;
in vec4 paint;
#ifndef LOCKS
uniform sampler2D albedo;
in float lash;
#endif
in vec4 strand;
flat in float partCode;
in vec4 detail;
in vec3 bind;
in float shadowed;
in float clearance;
out vec4 outColor;

// A threshold that never gets narrower than a pixel.
float soft(float a, float b, float x) {
  float w = fwidth(x);
  return smoothstep(a-w,b+w,x);
}

float noise(vec2 p) {
  vec2 i=floor(p), f=fract(p);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
             mix(hash(i+vec2(0,1)),hash(i+1.),f.x),f.y);
}

void main() {
  float t = strand.z;
  float part = partCode, height = detail.x, brush = detail.y;
  float alpha = 1., textureLight;
#ifdef LOCKS
  vec3 base = paint.rgb;
  float u = strand.x;
  float bristle = noise(vec2(u*2.6+41.*strand.w,t*2.2+17.*strand.w));
  alpha = 1.-smoothstep(.62,1.,abs(u)+.5*bristle*t*t);
  if (alpha < .15) discard;
  textureLight = .975+.03*t+.08*(strand.y-.5)+.04*(strand.w-.5)+.04*(bristle-.5);
#else
  // The head shows the atlas under the paint from Blender, the body only the paint.
  // The atlas has ridges inside the ears, so blur it there.
  vec3 skin = texture(albedo,strand.xy,part==7. ? 3. : 0.).rgb;
  vec3 base = mix(skin,pow(paint.rgb,vec3(1./2.2)),part<4.5 ? 1. : paint.a);
  // The dark line along the lids is finer than the mesh. lash is 1 at their edge.
  base = mix(vec3(.15,.11,.12),base,soft(.99,1.14,lash));
  vec2 pile = strand.xy * 5.7;
  if (t>0.) {
    if (strand.w<.002) discard;
    float tuft = noise(pile*vec2(61.,21.));
    float density = noise(pile*vec2(76.,25.))+.32*tuft-.41*t-.52;
    // Seen edge-on, the layers would show as wires.
    density -= 1.5*sq(1.-abs(dot(normalize(N),normalize(V))));
    alpha = clamp(.5+density/max(.001,fwidth(density)),0.,1.);
    if (alpha<.09) discard;
    textureLight = .97+.045*t;
  } else {
    textureLight = .965;
  }
#endif
  vec3 n = normalize(N), v = normalize(V), outer = normalize(R);
  float face = clamp(dot(outer,v),0.,1.);
  bool tail = part>3.5 && part<4.5, limb = part>1.5 && part<3.5;
  float plume = tail ? 1.-smoothstep(.07,.26,height) : 0.;
  vec3 surface = mix(n,outer,.62*plume);
  // The light falls in flat planes with ragged edges, like on the painted clouds.
  // The ruff twists with the head and would break up into strips, so soften it.
  float rough = part==1. ? .25 : 1., ease = part==1. ? .11 : 0.;
  float facing = dot(surface,sunDirection)+.15*rough*(noise(vec2(bind.x+bind.z,bind.y*.66)*11.)-.5);
#ifdef LOCKS
  facing += rough*(.05*(strand.y-.5)+.04*(strand.w-.5));
#endif
  if (!tail) facing -= 1.2*shadowed;
  float diffuse = .07*smoothstep(-.48,-.36,facing)+.23*smoothstep(-.13-ease,ease,facing)
    +.50*smoothstep(.02-ease,.15+ease,facing)+.20*smoothstep(.28-ease,.42+ease,facing);
  // The shadow of the stroking hand.
  diffuse *= 1.-.45*max(0.,brush);
  float rim = pow(1.-face,2.4)*(.22+.68*diffuse);
  // Keep gleaming edges off the eye sockets and the inside of the legs.
  if ((part>4.5 && part<5.8) || limb) rim *= .13;
  float scatter = (.5+.5*t)*detail.z*.095*(1.-.8*brush);
  // The long coat darkens toward the ground. The white feet stay bright on it.
  float shade = limb ? .84+.16*smoothstep(.0,.13,height) : .59+.41*smoothstep(.015,.25,height);
  if (tail) {
    // The plume lies on the ground, so darken only the hair that touches it.
    shade = .91+.09*smoothstep(.0,.11,height);
    shade *= .95+.05*detail.z;
    rim *= detail.z*detail.z*.82*smoothstep(.015,.09,height);
    float lit = 1.-min(1.,shadowed/.45);
    diffuse *= lit;
    rim *= lit;
  }
  shade *= 1.-.16*exp(-sq((height-.862)/.069))*(.5+.5*n.y);
  shade *= 1.-.17*brush+.072*detail.w;
  // Skylight from above and blue light off the water soften the shaded flank.
  float sky = .5-.5*surface.y;
  vec3 fill = mix(vec3(.43,.64,.98),vec3(.55,.76,1.09),sky);
  // Darker fur turns bluer, like the painted rocks. The brown parts get less, or they would look gray.
  fill += vec3(-.14,.30,.46)*(1.-base)*(part>3.5 && part<7.5 ? .25 : 1.);
  if (part>4.5 && part<7.5) fill.r += .13*smoothstep(.1,.24,base.r-base.b);
  vec3 color = base*mix(fill,1.12*sunColor,diffuse);
  float low = 1.-smoothstep(.0,.39,clearance);
  float sea = (1.-diffuse)*(1.-.84*low)*(.70+.30*sky);
  color += vec3(.045,.087,.175)*sea;
  color += vec3(.045,.056,.078)*sea*(1.-smoothstep(.35,.78,base.g));
  // Without the deep blue of the painting, the mask looks brown against the sea.
  if (part>4.5 && part<7.5) {
    float cool = .4*sq(1.-diffuse)*(1.-smoothstep(.15,.7,base.g));
#ifdef LOCKS
    cool *= .55+.9*strand.y;
#endif
    color = mix(color,dot(color,vec3(.3,.59,.11))*vec3(.15,.95,2.5),cool);
  }
  // Reflected grass light falls off as the tail lifts.
  float meadow = low*(.66+.34*surface.y);
  color += vec3(.06,.15,.13)*meadow;
  shade *= limb ? .8+.2*smoothstep(.0,.07,clearance) : .66+.34*smoothstep(.0,.13,clearance);
  // The same blue as in the shaded clouds.
  color *= textureLight*pow(vec3(shade),vec3(1.2,.85,.55));
  if (part>8.5) {
    color = sunColor;
    alpha = .82*(1.-smoothstep(.09,.21,abs(bind.x)));
  } else if (part>7.5) {
    // The eyes are painted with their light.
    color = base;
  } else {
    // Let light through the tips without bleaching the sunlit white bib.
    float transmission = 1.-.55*smoothstep(.65,.96,base.g);
    color += sunColor*(rim*(.68+scatter)+scatter*diffuse*.73)*shade*transmission;
    // Backlight spreads inward through the pale ruff and thin ears.
    float wrap = smoothstep(.58,1.,height)*pow(1.-face,1.55)*smoothstep(-.35,.35,facing);
    color += sunColor*wrap*(part==7. ? .29 : .13);
    color += sunColor*.047*detail.w*t;
    color = min(color,1.-.19*exp(-max(color-.81,vec3(0))/.19));
  }
#ifndef MSAA
  // Faint tips still write depth and would punch pinholes through the coat.
  if (part<7.5) {
    if (alpha<.32) discard;
    alpha = max(.91,alpha);
  }
#endif
  outColor = vec4(color,alpha);
}
`;

const bloom = `
precision highp float;
${sunlight}
in float radiance;
out vec4 outColor;
void main() {
  vec2 p = gl_PointCoord*2.-1.;
  float falloff = max(0.,1.-dot(p,p));
  outColor = vec4(sunColor*radiance*falloff*falloff*falloff,0.);
}
`;

// turntable swaps the hill and its shadows for the floor of the viewer.
export async function compileCat(gl, turntable = false) {
  const msaa = gl.getParameter(gl.SAMPLES) > 1;
  const header = '#version 300 es\n' + (turntable ? '#define TURNTABLE\n' : '') + (msaa ? '#define MSAA\n' : '');
  const passes = await Promise.all([
    compile(gl, header + vertex, header + fragment),
    compile(gl, header + '#define LOCKS\n' + vertex, header + '#define LOCKS\n' + fragment),
    compile(gl, header + '#define BLOOM\n' + vertex, header + bloom)
  ]);
  return { passes, msaa, turntable };
}

export function createCat(gl, model, { passes, msaa, turntable }, textureUnit) {
  const rig = createRig(model),
    mesh = uploadRagdoll(gl, model);
  coatVolume(gl, model.guides, textureUnit + 1);
  for (const pass of passes) {
    gl.useProgram(pass.program);
    gl.uniform1i(pass.uniform('coatColor'), textureUnit + 1);
    gl.uniform1i(pass.uniform('coatNormal'), textureUnit + 2);
  }
  gl.useProgram(passes[0].program);
  gl.activeTexture(gl.TEXTURE0 + textureUnit);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, model.texture);
  model.texture.close();
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.uniform1i(passes[0].uniform('albedo'), textureUnit);
  function draw(time, eye, frame, pose, { shells, fraction }) {
    if (msaa) {
      gl.disable(gl.BLEND);
      gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    }
    for (const [index, pass] of passes.entries()) {
      if (index && !fraction) break;
      const { use, uniform } = pass;
      use(time, eye, frame);
      gl.uniform4fv(uniform('bone[0]'), pose.duals);
      gl.uniform1f(uniform('size'), pose.size);
      gl.uniform1f(uniform('viewportHeight'), gl.drawingBufferHeight);
      if (turntable) gl.uniform4fv(uniform('table'), pose.table);
      gl.uniform2f(uniform('expression'), pose.breath, pose.blink);
      gl.uniform1i(uniform('count'), pose.count);
      if (pose.count) {
        gl.uniform4fv(uniform('marks[0]'), pose.marks);
        gl.uniform4fv(uniform('strokes[0]'), pose.strokes);
      }
      if (index === 0) {
        gl.uniform1f(uniform('shells'), Math.max(1, shells));
        gl.bindVertexArray(mesh.base);
        gl.enable(gl.CULL_FACE);
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0, shells + 1);
        gl.disable(gl.CULL_FACE);
      } else if (index === 1) {
        gl.bindVertexArray(mesh.cards);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 10, Math.floor(mesh.locks * fraction));
      } else {
        gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE_MINUS_DST_COLOR, gl.ONE);
        gl.depthMask(false);
        gl.bindVertexArray(mesh.base);
        gl.drawArrays(gl.POINTS, 0, model.P.length / 3);
        gl.depthMask(true);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    }
    if (msaa && !fraction) {
      gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
      gl.enable(gl.BLEND);
    }
  }
  return { ...rig, draw };
}
