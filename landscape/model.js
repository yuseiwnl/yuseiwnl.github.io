// Reads only what docs/cat/export.py writes.
const types = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5126: Float32Array
};
const peaks = { 5120: 127, 5121: 255, 5123: 65535 };
const sizes = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function readRagdoll(bytes) {
  if (bytes.byteLength < 28) throw new Error('Incomplete Ragdoll GLB');
  const header = new DataView(bytes);
  const size = header.getUint32(12, true);
  if (
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(4, true) !== 2 ||
    header.getUint32(8, true) !== bytes.byteLength ||
    size > bytes.byteLength - 28
  ) {
    throw new Error('Invalid GLB');
  }
  const doc = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, size)));
  function view({ bufferView, byteOffset = 0 }, type, count) {
    const start = 28 + size + (doc.bufferViews[bufferView].byteOffset || 0) + byteOffset;
    return new types[type](bytes, start, count);
  }
  // Our own attributes have a scale for each component. Short rows end in padding.
  function read(id, scale) {
    const a = doc.accessors[id];
    const width = sizes[a.type],
      length = a.count * width;
    const stride = doc.bufferViews[a.bufferView]?.byteStride;
    const row = stride ? stride / types[a.componentType].BYTES_PER_ELEMENT : width;
    const data =
      a.bufferView == null ? new types[a.componentType](length) : view(a, a.componentType, a.count * row);
    if (a.sparse) {
      const { count, indices, values } = a.sparse;
      const slots = view(indices, indices.componentType, count);
      const deltas = view(values, a.componentType, count * width);
      for (let i = 0; i < slots.length; i++) {
        for (let j = 0; j < width; j++) data[slots[i] * width + j] = deltas[i * width + j];
      }
    }
    if (a.normalized) scale = Array(width).fill(1 / peaks[a.componentType]);
    if (!scale) return data;
    const values = new Float32Array(length);
    for (let i = 0; i < a.count; i++) {
      for (let j = 0; j < width; j++) values[i * width + j] = data[i * row + j] * scale[j];
    }
    return values;
  }
  const mesh = doc.meshes[0],
    skin = doc.skins[0];
  const { attributes, targets, indices } = mesh.primitives[0];
  const { groom, scale, targetNames } = mesh.extras;
  if (groom?.version !== 3 || skin.joints.length !== 32 || doc.accessors[indices].componentType !== 5123) {
    throw new Error('Unknown Ragdoll revision');
  }
  const paint = doc.accessors[attributes._PAINT];
  const image = doc.images?.[0];
  if (!paint?.normalized || paint.type !== 'VEC4' || image?.mimeType !== 'image/jpeg') {
    throw new Error('Missing Ragdoll coat texture');
  }
  const strands = doc.bufferViews[groom.bufferView];
  if (strands.byteStride !== 64 || strands.byteLength % 64) throw new Error('Invalid Ragdoll groom');
  const inverse = read(skin.inverseBindMatrices);
  const bones = skin.joints.map((id, i) => {
    // The bind matrices are rigid, so the transpose inverts them.
    const m = inverse.subarray(i * 16);
    const center = [0, 4, 8].map(k => -(m[k] * m[12] + m[k + 1] * m[13] + m[k + 2] * m[14]));
    const parent = skin.joints.findIndex(j => doc.nodes[j].children?.includes(id));
    if (parent >= i) throw new Error('Expected parents before children');
    return { name: doc.nodes[id].name, parent, center };
  });
  const morph = name => read(targets[targetNames.indexOf(name)].POSITION);
  return {
    bones,
    indices: read(indices),
    guides: view(groom, 5121, strands.byteLength),
    P: read(attributes.POSITION),
    N: read(attributes.NORMAL),
    color: read(attributes._PAINT),
    albedo: view(image, 5121, doc.bufferViews[image.bufferView].byteLength),
    J: read(attributes.JOINTS_0),
    W: read(attributes.WEIGHTS_0),
    uv: read(attributes.TEXCOORD_0),
    coat: read(attributes._COAT, scale._COAT),
    flow: read(attributes._FLOW, scale._FLOW),
    arc: read(attributes._ARC, scale._ARC),
    blink: morph('Blink'),
    inhale: morph('Inhale')
  };
}

export function uploadRagdoll(gl, model) {
  function upload(data, target = gl.ARRAY_BUFFER) {
    gl.bindBuffer(target, gl.createBuffer());
    gl.bufferData(target, data, gl.STATIC_DRAW);
  }
  const base = gl.createVertexArray();
  gl.bindVertexArray(base);
  const fields = [
    model.P,
    model.N,
    model.color,
    model.J,
    model.W,
    model.inhale,
    model.blink,
    model.coat,
    model.flow,
    model.uv,
    model.arc
  ];
  fields.forEach((data, i) => {
    const type = data instanceof Float32Array ? gl.FLOAT : gl.UNSIGNED_BYTE;
    upload(data);
    gl.enableVertexAttribArray(i);
    gl.vertexAttribPointer(i, (data.length * 3) / model.P.length, type, false, 0, 0);
  });
  upload(model.indices, gl.ELEMENT_ARRAY_BUFFER);

  const cards = gl.createVertexArray();
  gl.bindVertexArray(cards);
  upload(model.guides);
  function field(index, size, type, offset, normalized = false) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, type, normalized, 64, offset);
    gl.vertexAttribDivisor(index, 1);
  }
  field(0, 3, gl.FLOAT, 0); // root
  field(1, 3, gl.BYTE, 36, true); // normal
  field(2, 4, gl.UNSIGNED_BYTE, 40, true); // sRGB and flexibility
  field(3, 4, gl.UNSIGNED_BYTE, 44); // bones
  field(4, 4, gl.UNSIGNED_BYTE, 48, true); // their weights
  field(5, 3, gl.FLOAT, 52); // breathing delta, or that of a blink on the head
  field(6, 1, gl.UNSIGNED_BYTE, 39); // part
  for (let i = 0; i < 4; i++) field(7 + i, 3, gl.SHORT, 12 + 6 * i, true); // points, from the root
  gl.bindVertexArray(null);
  return { base, cards, count: model.indices.length, locks: model.guides.length / 64 };
}
