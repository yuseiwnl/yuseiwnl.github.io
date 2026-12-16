import { mipmap, projection, width, height } from './camera.js';

const common = `#version 300 es
precision highp float;
precision highp int;

uniform int layer;
uniform float time;
uniform sampler2D art, plate;

const int SKY = 0, SEA = 1, HILL = 2, GRASS = 3;
const vec2 size = vec2(${width}, ${height});

float sq(float x) { return x*x; }
float ridge(float x) {
  return 843. - .1*x - .000012*x*x - 13.*smoothstep(1380.,1672.,x);
}

float noise(vec2 a) {
  vec3 h = fract(a.xyx*vec3(.1031,.103,.0973));
  h += dot(h,h.yzx+33.33);
  return fract((h.x+h.y)*h.z);
}

// The mipmap of the paintings to read, set in the fragment shader.
float detail = 0.;
vec3 original(vec2 p) { return textureLod(art,p/size,detail).rgb; }
`;

export const vertex = common + projection + `
layout(location=0) in vec3 pos;
layout(location=1) in vec4 info;
out vec2 p;
out vec4 v;
out vec3 tint;

vec3 blade() {
  float s = info.z;
  float g = gust(info.xy) + .12*sin(4.1*time+info.x);
  float z = clamp(650./(info.y-507.+.087*(info.x-900.)),1.08,3.8);
  vec3 root = vec3((info.xy-center)*z/lens,z);
  float angle = info.w + g*.27 + .68*s;
  root.xy += pos.z*s*vec2(sin(angle),-cos(angle));
  root.xy += pos.x*vec2(cos(angle),sin(angle))*(1.-s*.93);
  root.z -= .26*pos.z*s*s;
  vec3 grass = original(info.xy);
  tint = mix(.89*grass,vec3(.96,1.,.67),(.08+.78*s*s)*pos.y);
  return root;
}

void main() {
  p = pos.xy;
  v = info;
  tint = vec3(1);
  vec3 world = vec3((p-center)*pos.z/lens,pos.z);
  if (layer == SEA) {
    vec2 xz = world.xz;
    float phase = dot(xz,vec2(.098,.308)) + 1.78*time;
    float swell = sin(phase) + .48*sin(dot(xz,vec2(-.251,.517))+2.38*time)
      + .25*sin(dot(xz,vec2(.54,.65))+2.88*time);
    float k = info.x*smoothstep(512.,605.,p.y);
    world.y -= swell*.25*k;
    world.x += cos(phase)*.12*k;
    v.y = swell;
  } else if (layer == HILL) {
    float tip = max(ridge(p.x)-p.y,0.);
    float g = gust(p+vec2(-tip,tip));
    float bend = (.0045+.003*smoothstep(0.,36.,tip))*g;
    world.x += bend;
    world.y += bend*.34;
    world.z += bend*.35;
    v.z = g;
  } else if (layer == GRASS) {
    world = blade();
  }

  gl_Position = project(world);
}
`;

export const fragment = common + mipmap + `
in vec2 p;
in vec4 v;
in vec3 tint;
out vec4 outColor;

vec3 background(vec2 q) { return textureLod(plate,q/size,detail).rgb; }

// The sky just above and below the painted bird. The plate's different blue would leave a halo.
vec3 clearSky(vec2 q) {
  return mix(original(vec2(q.x,201.)),original(vec2(q.x,218.)),
             clamp((q.y-201.)/17.,0.,1.));
}

float birdMask(vec2 q) {
  vec2 edge = smoothstep(vec2(19.,6.),vec2(22.,8.),abs(q-vec2(1096,210)));
  return (1.-edge.x)*(1.-edge.y);
}

vec3 sky() {
  vec3 c = mix(original(p),background(p),smoothstep(318.,373.,p.y));
  if (abs(p.x-1096.) < 105. && abs(p.y-210.) < 38.) {
    vec2 bird = p - vec2(65.*sin(time*.21),9.*sin(time*.39));
    c = mix(c,clearSky(p),birdMask(p));
    c += max(vec3(0),original(bird)-clearSky(bird))*birdMask(bird);
  }
  return c;
}

// Foam where the waves break along the painted coast.
float breakers(float wave) {
  float a = length((p-vec2(294,663))*vec2(.235,1.))-7.;
  float b = length((p-vec2(420,590))*vec2(.17,1.))-5.;
  float near = min(a,mix(p.y-714.+.157*p.x,a,smoothstep(227.,304.,p.x)));
  float far = min(b,mix(p.y-653.+.128*p.x,b,smoothstep(365.,430.,p.x)));
  float shore = p.y < 636. ? far : near;
  float chop = noise(floor(p*vec2(.27,.86)));
  float phase = shore*.54 + time*1.65 + wave*.69 + .4*chop;
  float foam = smoothstep(.71,.992,sin(phase))*(.25+.75*chop);
  float extent = (1.-smoothstep(3.,24.,shore))*smoothstep(-3.,3.,shore);
  extent *= p.y < 636. ? smoothstep(265.,295.,p.x)*(1.-smoothstep(470.,530.,p.x)) : 1.-smoothstep(356.,415.,p.x);
  return foam*extent;
}

vec3 sea() {
  float d = max(0.,p.y-507.);
  float wet = v.x*smoothstep(0.,13.,d);
  float wave = sin(p.x*.042+p.y*.27-time*2.7+sin(p.x*.012+time))
    + .63*sin(p.y*.67+p.x*.092+3.7*time) + .36*sin(p.x*.16+p.y*1.29-time*4.2);
  vec2 q = p + vec2(1.3*wave,wave*.78)*wet*smoothstep(0.,100.,d);
  if (p.x < 410. && p.y < 695.) {
    // The distant trees stir by less than a pixel.
    vec3 hill = background(p);
    float canopy = smoothstep(.08,.27,hill.g-hill.b)*(1.-wet);
    q.x += canopy*(.54*sin(time*2.-p.x*.036)+.24*sin(p.y*.16-time*3.));
  }
  vec3 water = background(q);
  float beam = exp(-sq((p.x-1074.)/(90.+d*.47)));
  float bright = smoothstep(.49,.96,water.r+water.g*.34);
  vec2 cells = floor((p+vec2(wave*.65,.36*wave))*vec2(.29,.92));
  float seed = noise(cells);
  float lit = sin(seed*6.283+time*(2.8+noise(cells+13.)*3.)+wave);
  float sparkle = smoothstep(.82,1.,lit)*smoothstep(.45,.88,seed);
  water *= 1.+wet*(.016*v.y+.012*wave+bright*beam*.08*lit);
  water += wet*(beam*.46+.02)*sparkle*smoothstep(-.55,1.55,wave);

  if (p.x < 560. && d > 40.) water = mix(water,vec3(1),wet*breakers(wave));
  if (abs(p.x-723.) < 65. && abs(p.y-554.) < 32.) {
    vec2 sail = p - vec2(17.*sin(.17*time),.85*sin(time*2.2));
    vec2 dist = abs(sail-vec2(723.,554.));
    float hull = (1.-smoothstep(8.,15.,dist.x))*(1.-smoothstep(22.,26.,dist.y));
    float wake = (1.-smoothstep(21.,40.,dist.x))*(1.-smoothstep(1.,4.,abs(sail.y-556.)));
    water = mix(water,original(sail),max(wake,hull));
  }
  return water;
}

vec4 foreground() {
  vec3 c = original(p);
  vec3 m = textureLod(art,p/size,0.).rgb;
  float leaf = smoothstep(-.125,.025,m.g-m.b)*smoothstep(.11,.40,m.r);
  leaf = max(leaf,smoothstep(-.005,.18,m.g-m.b)*smoothstep(.18,.42,m.g));
  // Only the fringe of short grass overlaps the water.
  float depth = p.y-ridge(p.x);
  float alpha = max(smoothstep(0.,12.,depth),leaf*smoothstep(-44.,-26.,depth));
  if (alpha < .025) discard;
  c *= 1.+v.z*.055;
  return vec4(c,alpha);
}

void main() {
  detail = mipmap(art,p);
  if (layer == SKY) outColor = vec4(sky(),1);
  if (layer == SEA) outColor = vec4(sea(),1);
  if (layer == HILL) outColor = foreground();
  if (layer == GRASS) outColor = vec4(tint,.34*smoothstep(0.,.36,v.z));
}
`;
