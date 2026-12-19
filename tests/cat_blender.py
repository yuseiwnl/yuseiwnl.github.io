"""Geometry checks for the two Ragdoll scenes and the way between them. Run in Blender on docs/cat/cat.blend."""

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import barycentric_transform


def channel(entries, name, width, dtype=np.float32):
    result = np.empty((len(entries), width), dtype=dtype)
    entries.foreach_get(name, result.ravel())
    return result


def check_surface(points, faces, label):
    assert np.isfinite(points).all(), label
    tree = BVHTree.FromPolygons(points, faces, all_triangles=True)
    for i, j in tree.overlap(tree):
        if i < j and set(faces[i]).isdisjoint(faces[j]):
            raise AssertionError(f"{label}: faces {i} and {j} intersect")

    return tree


def check_controls(cat, paws):
    def surface():
        bpy.context.view_layer.update()
        posed = cat.evaluated_get(bpy.context.evaluated_depsgraph_get())
        return channel(posed.data.vertices, "co", 3)

    start = surface()
    step = Vector((0, -0.015, 0.034))
    for foot, pads in paws.items():
        control = cat.parent.pose.bones["IK." + foot.replace("Paw", "")]
        original = control.matrix_basis.copy()
        moved = control.matrix.copy()
        moved.translation += step
        control.matrix = moved
        try:
            displacement = surface() - start
            np.testing.assert_allclose(displacement[pads].mean(axis=0), step, atol=0.001)
            for other, fixed in paws.items():
                if other != foot:
                    assert np.max(np.abs(displacement[fixed])) < 0.001, (cat.name, foot, other)
        finally:
            control.matrix_basis = original
            bpy.context.view_layer.update()


def check_roots(tree, hair):
    # The child strands fan out from the same root as their parent.
    group = bpy.context.evaluated_depsgraph_get()
    strands = hair.evaluated_get(group).data.curves
    copies, remainder = divmod(len(strands), len(hair.data.curves))
    assert copies and not remainder
    errors = (tree.find_nearest(strands[i].points[0].position)[3] for i in range(0, len(strands), copies))
    assert max(errors) < 1e-5, bpy.context.scene.frame_current


def check_pose(cat, faces, loop):
    scene = cat.users_scene[0]
    bpy.context.window.scene = scene
    assert scene.camera and scene.camera.type == "CAMERA"
    mesh = cat.data
    assert len(cat.parent.data.bones) == 40
    assert sum(b.use_deform for b in cat.parent.data.bones) == 32
    rest = channel(mesh.vertices, "co", 3)
    check_surface(rest, faces, cat.name + " rest")
    paws = {}
    for foot in ("FrontPaw.L", "FrontPaw.R", "HindPaw.L", "HindPaw.R"):
        joint = cat.vertex_groups[foot].index
        paws[foot] = pads = [
            v.index for v in mesh.vertices if any(g.group == joint and g.weight > 0.85 for g in v.groups)
        ]
        assert abs(rest[pads, 2].min()) < 0.001, (cat.name, foot)
    scene.frame_set(scene.frame_start)
    check_controls(cat, paws)
    frames = range(scene.frame_start, scene.frame_end + 2) if loop else [1]
    for number in frames:
        scene.frame_set(number)
        evaluated = cat.evaluated_get(bpy.context.evaluated_depsgraph_get())
        points = channel(evaluated.data.vertices, "co", 3)
        tree = check_surface(points, faces, f"{cat.name} frame {number}")
        if loop and number in (1, 45, 66, 105, 123, 176, 193):
            check_roots(tree, bpy.data.objects["Groom"])
        if number == frames[0]:
            first = points
    np.testing.assert_allclose(points, first if loop else rest, atol=2e-6)
    print(f"{cat.name}: rest and {len(frames)} evaluated poses clear, four independent paw controls")


def check_opening(skin, eye):
    """Measure the open lids in front view at the pupil and towards both corners."""
    mesh = eye.data
    center = mesh.vertices[0].co
    outward = 1 if center.x > 0 else -1
    cap = BVHTree.FromPolygons(channel(mesh.vertices, "co", 3), [f.vertices[:] for f in mesh.polygons])

    def column(offset):
        heights = []
        for h in np.linspace(-0.03, 0.03, 61):
            start = center + Vector((outward * offset, -0.08, h))
            distance = cap.ray_cast(start, (0, 1, 0))[3]
            if distance is not None and distance < skin.ray_cast(start, (0, 1, 0))[3]:
                heights.append(h)
        assert heights, (eye.name, offset)
        return heights

    inner, pupil, outer = map(column, (-0.025, 0, 0.025))
    assert 0.040 < np.ptp(pupil) < 0.047, eye.name
    assert max(np.ptp(inner), np.ptp(outer)) < 0.52 * np.ptp(pupil), eye.name
    assert np.mean(outer) - np.mean(inner) > 0.011, eye.name


def check_eyes(cat, faces, names):
    """Each eyeball hangs on the head, shows its iris through open lids and is covered by closed ones."""
    scene = cat.users_scene[0]
    bpy.context.window.scene = scene
    blink = cat.data.shape_keys.key_blocks["Blink"]
    bow = cat.data.shape_keys.key_blocks["Lid arc"]
    atlas = next(n.image for n in cat.data.materials[0].node_tree.nodes if n.type == "TEX_IMAGE")
    rest = BVHTree.FromPolygons(channel(cat.data.vertices, "co", 3), faces, all_triangles=True)
    for name in names:
        check_opening(rest, bpy.data.objects[name])
    keyed = blink.value
    shown = []
    try:
        for amount in (0, 0.25, 0.5, 0.75, 1):
            blink.value = amount
            bpy.context.view_layer.update()
            group = bpy.context.evaluated_depsgraph_get()
            # Half way, the driver lifts the lids over the eyeball.
            assert abs(bow.id_data.evaluated_get(group).key_blocks["Lid arc"].value - 4 * amount * (1 - amount)) < 1e-6
            lids = BVHTree.FromPolygons(channel(cat.evaluated_get(group).data.vertices, "co", 3), faces)
            count = 0
            for name in names:
                eye = bpy.data.objects[name]
                assert eye.parent == cat.parent and eye.modifiers[0].object == cat.parent, name
                head = eye.vertex_groups["Head"].index
                assert all([(g.group, g.weight) for g in v.groups] == [(head, 1.0)] for v in eye.data.vertices), name
                ball = eye.evaluated_get(group).data
                # Look out along the axis of the eye, which is the normal of the first vertex.
                axis = ball.vertices[0].normal
                open_to_view = {v.index for v in ball.vertices if lids.ray_cast(v.co, axis, 0.1)[0] is None}
                if amount == 0:
                    shader = ball.materials[0].node_tree.nodes["Principled BSDF"]
                    assert shader.inputs["Base Color"].links[0].from_node.image == atlas, name
                    # Find the iris by distance on the cap. Its UVs have seams.
                    center = ball.vertices[0].co
                    iris = {v.index for v in ball.vertices if (v.co - center).length < 0.016}
                    assert len(iris) > 40, name
                    assert iris <= open_to_view, name
                count += len(open_to_view)
            shown.append(count)
    finally:
        blink.value = keyed
        bpy.context.view_layer.update()
    assert shown[-1] == 0 and all(a > b for a, b in zip(shown, shown[1:])), shown
    print(f"{cat.name}: {shown} points of the eyeballs show through a blink")


def check_rump(mesh, tree, faces):
    """Seen from behind, the rump is one round shape with one dark band down the middle."""
    pigment = mesh.color_attributes["Pigment"].data
    xs = np.linspace(-0.2, 0.2, 201)
    for z in (0.16, 0.20, 0.24, 0.28, 0.32):
        depth, dark = [], []
        for x in xs:
            hit, _, index, _ = tree.ray_cast((x, 1, z), (0, -1, 0))
            ids = faces[index]
            points = [mesh.vertices[i].co for i in ids]
            colors = [Vector(pigment[i].color_srgb[:3]) for i in ids]
            rgb = barycentric_transform(hit, *points, *colors)
            depth.append(hit.y)
            if rgb.dot((0.2126, 0.7152, 0.0722)) < 0.60:
                dark.append(x)
        # body-seated.webp shows the dark back running into the tail.
        assert dark and 0.14 < np.ptp(dark) < 0.21 and abs(np.mean(dark)) < 0.02, (z, dark)
        # No groove between the haunches: a taut line across the rump touches it everywhere.
        taut = []
        for x, y in zip(xs, depth):
            while len(taut) > 1:
                (ax, ay), (bx, by) = taut[-2:]
                if (bx - ax) * (y - ay) < (by - ay) * (x - ax):
                    break
                taut.pop()
            taut.append((x, y))
        hollow = np.interp(xs, *zip(*taut)) - depth
        assert hollow.max() < 0.003, (z, hollow.max())


def check_tail_rests(cat, tree, faces):
    """The tail lies on its fur on the ground. All of it but the root shows from above."""
    tail = {g.index for g in cat.vertex_groups if g.name.startswith("Tail.")}
    for bone in (cat.parent.data.bones[f"Tail.0{i}"] for i in range(1, 9)):
        x, y, z = bone.head_local
        below = tree.ray_cast((x, y, -1), (0, 0, 1))[0].z
        assert z < 0.09 and 0 <= below < 0.025, (bone.name, z, below)
        if bone.name == "Tail.01":
            continue
        _, _, index, _ = tree.ray_cast((x, y, 1), (0, 0, -1))
        for i in faces[index]:
            weight = sum(g.weight for g in cat.data.vertices[i].groups if g.group in tail)
            assert weight > 0.5, (bone.name, weight)


def volume(points, faces):
    a, b, c = points.astype(np.float64)[faces].transpose(1, 0, 2)
    return np.einsum("ij,ij->", a, np.cross(b, c)) / 6


def check_sit(standing, seated, faces):
    """The seated cat is the standing rig and skin at the end of Sit down."""
    scene = standing.users_scene[0]
    bpy.context.window.scene = scene
    walker, sitter = standing.parent, seated.parent
    assert [g.name for g in standing.vertex_groups] == [g.name for g in seated.vertex_groups]
    for a, b in zip(standing.data.vertices, seated.data.vertices):
        assert [(g.group, g.weight) for g in a.groups] == [(g.group, g.weight) for g in b.groups], a.index
    keys = standing.data.shape_keys.key_blocks
    marking = standing.data.materials[0].node_tree.nodes["Tail marking"]
    np.testing.assert_array_equal(
        channel(standing.data.color_attributes["Seated pigment"].data, "color", 4),
        channel(seated.data.color_attributes["Pigment"].data, "color", 4),
    )
    upright = channel(standing.data.vertices, "co", 3)
    for number in range(scene.frame_start, scene.frame_end + 1):
        scene.frame_set(number)
        evaluated = standing.evaluated_get(bpy.context.evaluated_depsgraph_get())
        points = channel(evaluated.data.vertices, "co", 3)
        assert np.isfinite(points).all() and points[:, 2].min() > -0.003, number
        check_surface(points, faces, f"Sit down frame {number}")
        # The body keeps its volume as it changes shape.
        assert 0.95 < volume(points, faces) / volume(upright, faces) < 1.03, number
        assert abs(marking.inputs[0].default_value - keys["Seated tail"].value) < 1e-5, number
        for side in (".L", ".R"):
            for bone, control in [("Forearm", "IK.Front"), ("Shin", "Target")]:
                gap = walker.pose.bones[bone + side].tail - walker.pose.bones[control + side].head
                assert gap.length < 1e-4, (number, bone + side)
        if number == scene.frame_start:
            assert not any(keys[name].value for name in ("Seated", "Seated tail", "Seated hind.L", "Seated hind.R"))
    np.testing.assert_allclose(points, channel(seated.data.vertices, "co", 3), atol=2e-6)
    # The rib cage keeps its size.
    ribs = standing.vertex_groups["Chest"].index
    held = [any(g.group == ribs and g.weight > 0.6 for g in v.groups) for v in standing.data.vertices]
    a, b = np.array([e.vertices[:] for e in standing.data.edges if all(held[i] for i in e.vertices)]).T
    stretch = np.linalg.norm(points[a] - points[b], axis=1) / np.linalg.norm(upright[a] - upright[b], axis=1)
    assert len(a) > 1000 and abs(np.median(stretch) - 1) < 0.03, np.median(stretch)
    for side in "LR":
        eye = bpy.data.objects["Standing eye." + side].evaluated_get(bpy.context.evaluated_depsgraph_get())
        seated_eye = bpy.data.objects["Eye." + side].data
        np.testing.assert_array_equal(
            channel(eye.data.uv_layers["Iris"].data, "uv", 2), channel(seated_eye.uv_layers["Iris"].data, "uv", 2)
        )
        rest = channel(seated_eye.vertices, "co", 3)
        np.testing.assert_allclose(channel(eye.data.vertices, "co", 3), rest, atol=2e-6)
    for rest in sitter.data.bones:
        posed = walker.pose.bones[rest.name]
        assert (posed.head - rest.head_local).length < 2e-6 and (posed.tail - rest.tail_local).length < 2e-6, rest.name
        # Every bone keeps its length.
        assert abs(rest.length / posed.bone.length - 1) < 1e-5, rest.name
    # Both sides share one set of leg bones, with the forearm and shin in a cat's proportion.
    length = {}
    for name in ("Shoulder", "UpperArm", "Forearm", "FrontPaw", "Thigh", "Shin", "Hock", "HindPaw"):
        length[name], right = (walker.data.bones[name + side].length for side in (".L", ".R"))
        assert abs(length[name] - right) < 1e-5, name
    assert abs(length["Forearm"] / length["UpperArm"] - 0.9665) < 0.002
    assert abs(length["Shin"] / length["Thigh"] - 1.0655) < 0.002
    scene.frame_set(scene.frame_start)
    print(f"Sit down: {scene.frame_end} clear frames to the seated rest pose at true lengths, legs alike on both sides")


def main():
    seated = bpy.data.objects["Seated"]
    standing = bpy.data.objects["Standing"]
    a, b = seated.data, standing.data
    indices = channel(a.loops, "vertex_index", 1, np.int32)
    np.testing.assert_array_equal(indices, channel(b.loops, "vertex_index", 1, np.int32))
    np.testing.assert_array_equal(
        channel(a.uv_layers["Meshy"].data, "uv", 2), channel(b.uv_layers["Meshy"].data, "uv", 2)
    )
    assert len(a.polygons) * 3 == len(indices)
    # Whisker tubes are intentionally planted in the muzzle.
    part = channel(a.attributes["_coat"].data, "vector", 3)[:, 2]
    faces = indices.reshape(-1, 3)
    body = faces[(part[faces] != 9).all(axis=1)]
    assert len(body) < len(faces)
    hair = bpy.data.objects["Groom"].data
    assert hair.surface == seated and hair.surface_uv_map == "Root UV"
    tree = BVHTree.FromPolygons(channel(a.vertices, "co", 3), body, all_triangles=True)
    check_rump(a, tree, body)
    check_tail_rests(seated, tree, body)
    max_error = max(tree.find_nearest(c.points[0].position)[3] for c in hair.curves)
    assert max_error < 1e-5, max_error
    # The fur lies on the ground, not in it.
    lowest = channel(hair.points, "position", 3)[:, 2].min()
    assert lowest > -0.003, lowest
    print(f"Same topology and UVs, {len(hair.curves)} roots on skin, maximum error {max_error:.3g}")
    check_pose(standing, body, False)
    check_pose(seated, body, True)
    check_eyes(standing, body, ["Standing eye.L", "Standing eye.R"])
    check_eyes(seated, body, ["Eye.L", "Eye.R"])
    check_sit(standing, seated, body)


if __name__ == "__main__":
    main()
