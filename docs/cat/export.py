"""Export the edited skin + groom from cat.blend to assets/cat.glb.gz using Blender 5.3.

blender -b --factory-startup --disable-autoexec docs/cat/cat.blend --python-exit-code 1 --python docs/cat/export.py

The primitive is the skinned undercoat. mesh.extras.groom points to one 64-byte
record for each lock, with the fields that landscape/model.js lists.
"""

import gzip
import json
import struct
from pathlib import Path
from random import Random
from tempfile import TemporaryDirectory

import bpy
import numpy as np
from mathutils import Vector as V
from mathutils.bvhtree import BVHTree

# The integers that replace 32-bit floats on the Web, and their glTF codes.
COMPACT = {"NORMAL": "i1", "TEXCOORD_0": "<u2", "WEIGHTS_0": "u1", "_COAT": "u1", "_FLOW": "i1", "_ARC": "<i2"}
COMPONENT = {"i1": 5120, "u1": 5121, "<i2": 5122, "<u2": 5123}


def pack_guides(cat, hair, joint_names):
    mesh = cat.data
    curves = hair.data
    palette = {
        group.index: joint_names.index(group.name)
        for group in cat.vertex_groups
        if group.name in joint_names
    }
    # Find the roots by UV. By distance, a leg against the body could take them.
    surface = curves.attributes["surface_uv_coordinate"].data
    uv = [p.uv.to_3d() for p in mesh.uv_layers[curves.surface_uv_map].data]
    triangles = [tuple(tri.loops) for tri in mesh.loop_triangles]
    bvh = BVHTree.FromPolygons(uv, triangles, all_triangles=True)
    keys = {name: mesh.shape_keys.key_blocks[name].data for name in ("Inhale", "Blink")}
    pigment = curves.attributes["fur_color"].data
    coat = mesh.attributes["_coat"].data

    def gltf(v):
        return v.x, v.z, -v.y

    records = []
    for index, strand in enumerate(curves.curves):
        points = [p.position.copy() for p in strand.points]
        if len(points) < 2:
            continue

        # An edited strand can have any number of points. The site takes five.
        def at(t, points=points):
            a = t * (len(points) - 1)
            i = min(int(a), len(points) - 2)
            return points[i].lerp(points[i + 1], a - i)

        coordinate = surface[index].vector.to_3d()
        _, _, face, distance = bvh.find_nearest(coordinate)
        if face is None or distance > 1e-5:
            raise ValueError(f"Guide {index} is detached. Reattach the curves to the Root UV map.")
        ids = mesh.loop_triangles[face].vertices
        a, b, c = [uv[i] for i in triangles[face]]
        n = (b - a).cross(c - a)
        if n.length_squared < 1e-16:
            continue
        weights = [
            max(0.0, n.dot((p - coordinate).cross(q - coordinate)) / n.length_squared)
            for p, q in [(b, c), (c, a), (a, b)]
        ]
        total = sum(weights)
        weights = [v / total for v in weights]
        bones = {}
        root = V((0, 0, 0))
        normal = V((0, 0, 0))
        travel = V((0, 0, 0))
        # A lock belongs to the region that most corners of its triangle share.
        part = sorted(coat[i].vector.z for i in ids)[1]
        key = keys["Blink" if part > 4 else "Inhale"]
        for i, w in zip(ids, weights):
            vert = mesh.vertices[i]
            root += vert.co * w
            normal += vert.normal * w
            travel += (key[i].co - vert.co) * w
            for group in vert.groups:
                if group.group not in palette:
                    continue
                j = palette[group.group]
                bones[j] = bones.get(j, 0.0) + w * group.weight
        joints = sorted(bones, key=bones.get, reverse=True)[:4]
        total = sum(bones[k] for k in joints)
        bind = [round(255 * bones[k] / total) for k in joints]
        bind[0] += 255 - sum(bind)
        joints.extend([0] * (4 - len(joints)))
        bind.extend([0] * (4 - len(bind)))
        tone = [round(255 * max(0.0, min(1.0, c))) for c in pigment[index].color_srgb[:3]]
        flex = coat[ids[weights.index(max(weights))]].vector.y
        delta = [round(c * 32767 / 0.4) for k in range(1, 5) for c in gltf(at(0.25 * k) - points[0])]
        if max(map(abs, delta)) > 32767:
            raise ValueError(f"Guide {index} extends beyond the packed range of 0.4 units.")
        records.append(
            struct.pack(
                "<3f12h3bB4B4B4B3f",
                *gltf(root),
                *delta,
                *(round(v * 127) for v in gltf(normal.normalized())),
                int(part),
                *tone,
                round(255 * flex),
                *joints,
                *bind,
                *gltf(travel),
            )
        )
    # The site may draw only the first locks, so spread them over the cat.
    Random(28).shuffle(records)
    return b"".join(records)


def web_atlas(mesh, atlas, path):
    """Save the atlas for the Web, sharp on the head alone.

    The site colors everything else from _PAINT. For other viewers, each block of
    16 pixels keeps one color, which costs next to nothing in a JPEG.
    """

    def channel(data, name, width, kind=np.float32):
        values = np.empty(len(data) * width, kind)
        data.foreach_get(name, values)
        return values.reshape(-1, width)

    size, block = atlas.size[0], 16
    cells = size // block
    vertices, loops = (channel(mesh.loop_triangles, name, 3, np.int32) for name in ("vertices", "loops"))
    part = channel(mesh.attributes["_coat"].data, "vector", 3)[vertices, 2]
    corners = channel(mesh.uv_layers["Meshy"].uv, "vector", 2)[loops][(part > 4.5).any(axis=1)] * cells
    # Half a block around each triangle keeps its edge clean in the mipmaps.
    low = np.maximum(0, corners.min(axis=1) - 0.5).astype(int)
    high = (corners.max(axis=1) + 1.5).astype(int)
    sharp = np.zeros((cells, cells), bool)
    for (x0, y0), (x1, y1) in zip(low, high):
        sharp[y0:y1, x0:x1] = True
    pixels = np.empty(4 * size * size, np.float32)
    atlas.pixels.foreach_get(pixels)
    blocks = pixels.reshape(cells, block, cells, block, 4)
    blocks = np.where(sharp[:, None, :, None, None], blocks, blocks.mean(axis=(1, 3), keepdims=True))
    # is_data leaves out the color profile. Chrome's new JPEG decoder rejects Blender's.
    web = bpy.data.images.new("Web atlas", size, size, is_data=True)
    web.pixels.foreach_set(blocks.ravel())
    web.file_format = "JPEG"
    web.save(filepath=path, quality=92)
    bpy.data.images.remove(web)


def web_skin(cat, folder):
    # Root UV gives each triangle its own chart, which would split shared vertices.
    obj = cat.copy()
    obj.data = cat.data.copy()
    obj.data.uv_layers.remove(obj.data.uv_layers["Root UV"])
    obj.data.uv_layers.active_index = 0
    material = obj.data.materials[0].copy()
    obj.data.materials[0] = material
    tree = material.node_tree
    texture = next(n for n in tree.nodes if n.type == "TEX_IMAGE")
    tree.links.new(texture.outputs["Color"], tree.nodes["Principled BSDF"].inputs["Base Color"])
    bpy.context.scene.collection.objects.link(obj)
    # The shader bows the lids by _arc instead.
    obj.shape_key_remove(obj.data.shape_keys.key_blocks["Lid arc"])
    # Join the eyeballs to the skin, so that one primitive draws the whole cat.
    bpy.ops.object.select_all(action="DESELECT")
    for name in ("Eye.L", "Eye.R"):
        eye = bpy.data.objects[name].copy()
        eye.data = eye.data.copy()
        eye.data.uv_layers["Iris"].name = "Meshy"
        eye.data.materials[0] = material
        bpy.context.scene.collection.objects.link(eye)
        eye.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.join()
    # Blender otherwise embeds the 3 MB near-lossless source JPEG verbatim.
    color = str(Path(folder) / "seal-tortie.jpg")
    web_atlas(obj.data, texture.image, color)
    texture.image = bpy.data.images.load(color, check_existing=False)
    return obj


def compact(doc, binary):
    """Store the vertex attributes of COMPACT as integers, see KHR_mesh_quantization.

    The standard ones are normalized. Ours are multiplied by mesh.extras.scale.
    """
    mesh = doc["meshes"][0]
    views = doc["bufferViews"]
    chunks = [binary[v["byteOffset"] : v["byteOffset"] + v["byteLength"]] for v in views]
    scales = mesh["extras"]["scale"] = {}
    for name, kind in COMPACT.items():
        accessor = doc["accessors"][mesh["primitives"][0]["attributes"][name]]
        index = accessor["bufferView"]
        values = np.frombuffer(chunks[index], "<f4").reshape(accessor["count"], -1)
        peak = np.iinfo(kind).max
        if name.startswith("_"):
            whole = (values == values.round()).all(axis=0)
            scale = np.where(whole, 1, np.abs(values).max(axis=0) / peak)
            scales[name] = scale.tolist()
        else:
            scale = 1 / peak
            accessor["normalized"] = True
        rows = np.round(values / scale)
        if name == "WEIGHTS_0":
            rows[np.arange(len(rows)), rows.argmax(axis=1)] += peak - rows.sum(axis=1)
        # Each row of a vertex attribute has to fill whole words.
        width = np.dtype(kind).itemsize
        rows = np.pad(rows, ((0, 0), (0, -rows.shape[1] * width % 4 // width))).astype(kind)
        chunks[index] = rows.tobytes()
        views[index]["byteStride"] = rows.shape[1] * width
        accessor["componentType"] = COMPONENT[kind]
    binary = b""
    for view, chunk in zip(views, chunks):
        view.update(byteOffset=len(binary), byteLength=len(chunk))
        binary += chunk + bytes(-len(chunk) % 4)
    for key in ("extensionsUsed", "extensionsRequired"):
        doc.setdefault(key, []).append("KHR_mesh_quantization")
    return binary


def export():
    cat = bpy.data.objects["Seated"]
    arm = cat.parent
    hair = bpy.data.objects["Groom"]
    if bpy.context.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")
    bpy.context.window.scene = cat.users_scene[0]
    path = Path(__file__).resolve().parents[2] / "assets" / "cat.glb.gz"
    # Leave the last good asset untouched if an edit breaks the layout.
    with TemporaryDirectory() as folder:
        staging = Path(folder) / "cat.glb"
        obj = web_skin(cat, folder)
        try:
            bpy.ops.object.select_all(action="DESELECT")
            arm.select_set(True)
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.export_scene.gltf(
                filepath=str(staging),
                use_active_scene=True,
                export_image_format="JPEG",
                export_format="GLB",
                use_selection=True,
                export_def_bones=True,
                export_rest_position_armature=True,
                export_animations=False,
                export_armature_object_remove=True,
                export_vertex_color="NAME",
                export_vertex_color_name="Pigment",
                export_attributes=True,
                export_morph_normal=False,
                export_morph_tangent=False,
            )
            raw = staging.read_bytes()
        finally:
            data = obj.data
            mat = data.materials[0]
            image = next(n.image for n in mat.node_tree.nodes if n.type == "TEX_IMAGE")
            bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.meshes.remove(data)
            for spare in [m for m in bpy.data.meshes if m.name.startswith("Eye.") and not m.users]:
                bpy.data.meshes.remove(spare)
            bpy.data.materials.remove(mat)
            bpy.data.images.remove(image)
            bpy.context.view_layer.objects.active = cat
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20 : 20 + size])
    binary = raw[size + 28 :]
    assert len(doc["meshes"]) == 1 and len(doc["meshes"][0]["primitives"]) == 1
    primitive = doc["meshes"][0]["primitives"][0]
    attributes = primitive["attributes"]
    # Viewers multiply COLOR_0 into the texture, which would tint the coat twice.
    attributes["_PAINT"] = attributes.pop("COLOR_0")
    assert "TEXCOORD_1" not in attributes and len(doc["images"]) == 1
    names = [doc["nodes"][i]["name"] for i in doc["skins"][0]["joints"]]
    if len(names) != 32 or doc["accessors"][primitive["indices"]]["componentType"] != 5123:
        raise ValueError("Expected the 32-joint rig and a mesh with 16-bit indices.")
    binary = compact(doc, binary)
    groom = pack_guides(cat, hair, names)
    doc["meshes"][0]["extras"]["groom"] = {"version": 3, "bufferView": len(doc["bufferViews"])}
    doc["bufferViews"].append(
        {
            "buffer": 0,
            "byteOffset": len(binary),
            "byteLength": len(groom),
            "byteStride": 64,
            "name": "Groom",
        }
    )
    binary += groom
    doc["buffers"][0]["byteLength"] = len(binary)
    header = json.dumps(doc, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    model = (
        struct.pack("<4s4I", b"glTF", 2, 28 + len(header) + len(binary), len(header), 0x4E4F534A)
        + header
        + struct.pack("<I4s", len(binary), b"BIN\0")
        + binary
    )
    # Few hosts compress a model themselves. With mtime=0, the same cat always gives the same bytes.
    packed = gzip.compress(model, mtime=0)
    path.write_bytes(packed)
    print(path, len(names), "bones,", len(groom) // 64, "guides,", len(packed), "of", len(model), "bytes")


if __name__ == "__main__":
    export()
