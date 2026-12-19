import { compile } from './camera.js';
import { createMeshes } from './geometry.js';
import { vertex, fragment } from './shaders.js';
import { readRagdoll } from './model.js';
import { coats, createCat } from './fur.js';

async function loadImage(file, maxSize) {
  const image = new Image();
  image.src = new URL('../assets/' + file + '.webp', import.meta.url);
  await image.decode();
  // Some GPUs can't hold a 4K texture.
  if (image.naturalWidth > maxSize) {
    return createImageBitmap(image, {
      resizeWidth: maxSize,
      resizeHeight: Math.round(maxSize * image.naturalHeight / image.naturalWidth),
      resizeQuality: 'high'
    });
  }
  return image;
}

export async function loadCat() {
  const response = await fetch(new URL('../assets/cat.glb', import.meta.url));
  if (!response.ok) throw new Error('Could not load Ragdoll');
  const model = readRagdoll(await response.arrayBuffer());
  model.texture = await createImageBitmap(new Blob([model.albedo], { type: 'image/jpeg' }));
  return model;
}

export async function loadScene(gl) {
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? Infinity;
  const [model, ...textures] = await Promise.all([
    loadCat(),
    loadImage('background', maxSize),
    loadImage('terrain', maxSize)
  ]);
  return { model, textures };
}

export function makeRenderer(gl, { model, textures }) {
  const landscape = compile(gl, vertex, fragment);
  gl.useProgram(landscape.program);
  const layer = landscape.uniform('layer');
  const tailShadow = landscape.uniform('tailShadow[0]');
  textures.forEach((image, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(landscape.uniform(['art', 'plate'][i]), i);
  });

  const meshes = createMeshes(gl);
  const cat = createCat(gl, model, textures.length);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Landscape initialization failed');

  function draw(time, eye, frame, dt, quality) {
    const pose = cat.pose(time, dt);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    landscape.use(time, eye, frame);
    gl.uniform3fv(tailShadow, pose.shadow);
    meshes.forEach(({ vao, count }, i) => {
      if (i === 3) {
        cat.draw(time, eye, frame, pose, coats[quality]);
        gl.useProgram(landscape.program);
      }
      gl.uniform1i(layer, i);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
    });
    return pose.happy;
  }
  return { cat, draw };
}
