import { compile } from './camera.js';
import { createMeshes } from './geometry.js';
import { vertex, fragment } from './shaders.js';
import { readRagdoll } from './model.js';
import { coats, compileCat, createCat } from './fur.js';

export async function download(file, options) {
  const response = await fetch(file, options);
  if (!response.ok) throw new Error('Could not load ' + file);
  return response.blob();
}

// Decodes in the background. An <img> would stop the page while it decodes.
export async function decode(file, maxSize) {
  const image = await createImageBitmap(file);
  if (image.width <= maxSize) return image;
  return createImageBitmap(image, {
    resizeWidth: maxSize,
    resizeHeight: Math.round(maxSize * image.height / image.width),
    resizeQuality: 'high'
  });
}

// If the host marks the file as compressed, the browser has already unpacked it.
async function unpack(file) {
  const [first, second] = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (first !== 0x1f || second !== 0x8b) return file.arrayBuffer();
  return new Response(file.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export async function loadCat() {
  const file = await download(new URL('../assets/cat.glb.gz', import.meta.url));
  const model = readRagdoll(await unpack(file));
  model.texture = await createImageBitmap(new Blob([model.albedo], { type: 'image/jpeg' }));
  return model;
}

export async function loadScene(gl) {
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? Infinity;
  async function loadPainting(name) {
    return decode(await download(new URL(`../assets/${name}.webp`, import.meta.url)), maxSize);
  }
  const files = Promise.all([
    compile(gl, vertex, fragment),
    compileCat(gl),
    loadCat(),
    loadPainting('background'),
    loadPainting('terrain')
  ]);
  // Building these stops the page for a moment, so do it before anything moves.
  const meshes = createMeshes(gl);
  const [landscape, fur, model, ...textures] = await files;
  return { landscape, fur, model, meshes, textures };
}

export function makeRenderer(gl, { landscape, fur, model, meshes, textures }) {
  gl.useProgram(landscape.program);
  const layer = landscape.uniform('layer');
  const tailShadow = landscape.uniform('tailShadow[0]');
  textures.forEach((image, i) => {
    gl.activeTexture(gl.TEXTURE0 + i);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    image.close();
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.uniform1i(landscape.uniform(['art', 'plate'][i]), i);
  });

  const cat = createCat(gl, model, fur, textures.length);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);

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
