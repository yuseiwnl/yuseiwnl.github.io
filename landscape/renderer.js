import { compile } from './camera.js';
import { createMeshes } from './geometry.js';
import { vertex, fragment } from './shaders.js';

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

export async function loadScene(gl) {
  const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) ?? Infinity;
  const textures = await Promise.all([
    loadImage('background', maxSize),
    loadImage('terrain', maxSize)
  ]);
  return { textures };
}

export function makeRenderer(gl, { textures }) {
  const landscape = compile(gl, vertex, fragment);
  gl.useProgram(landscape.program);
  const layer = landscape.uniform('layer');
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
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  if (gl.getError() !== gl.NO_ERROR) throw new Error('Landscape initialization failed');

  function draw(time, eye, frame) {
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    landscape.use(time, eye, frame);
    meshes.forEach(({ vao, count }, i) => {
      gl.uniform1i(layer, i);
      gl.bindVertexArray(vao);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, 0);
    });
  }
  return { draw };
}
