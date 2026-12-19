"""Render poses.webp from cat.blend: the standing rest pose, the seated cat and the groom.

Run it like export.py. The changes to the scene stay in memory.
"""

from math import radians
from pathlib import Path

import bpy
from mathutils import Matrix, Quaternion, Vector


def render_poses():
    if not bpy.app.background:
        raise RuntimeError("This studio layout is for background rendering only.")
    s = bpy.data.scenes["01 · Shore"]
    bpy.context.window.scene = s
    s.frame_set(1)
    neutral = bpy.data.objects["Standing"]
    seated = bpy.data.objects["Seated"]
    rig = seated.parent
    rig.animation_data_clear()
    for b in rig.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
    neutral.parent.data.pose_position = "POSE"
    neutral.parent.animation_data_clear()
    for b in neutral.parent.pose.bones:
        b.matrix_basis = Matrix.Identity(4)
    s.collection.objects.link(neutral)
    s.collection.objects.link(neutral.parent)
    for side in "LR":
        s.collection.objects.link(bpy.data.objects["Standing eye." + side])
    for cat in [seated, neutral]:
        for name, rotation in [("Neck", 6), ("Head", 15 if cat == neutral else 11)]:
            joint = cat.parent.pose.bones[name]
            joint.rotation_mode = "QUATERNION"
            joint.rotation_quaternion = Quaternion(
                joint.bone.matrix_local.inverted().to_3x3() @ Vector((0, 0, 1)), radians(rotation)
            )
    bpy.context.view_layer.update()

    def place(cat, x, y, angle):
        rig = cat.parent
        rig.rotation_euler.z = radians(-angle)
        rig.location = (x, y, 0)

    place(neutral, -1.304, 0, 53)
    place(seated, 0.307, 0, 32)
    bpy.context.view_layer.update()
    # Freeze a second, groom-free copy in the exact same pose, eyeballs included.
    dg = bpy.context.evaluated_depsgraph_get()
    for part in [seated, bpy.data.objects["Eye.L"], bpy.data.objects["Eye.R"]]:
        data = bpy.data.meshes.new_from_object(part.evaluated_get(dg), depsgraph=dg)
        uncoated = bpy.data.objects.new("No coat " + part.name.lower(), data)
        s.collection.objects.link(uncoated)
        uncoated.matrix_world = part.matrix_world.copy()
    rig.location.x = 1.493
    bpy.context.view_layer.update()
    for name, loc, energy, spread in [
        ("Daylight", (-3, -3.4, 5.6), 670, 3.8),
        ("Horizon", (3.4, -1.2, 3.9), 390, 3.0),
        ("Fill", (0.71, 3.4, 3.8), 480, 3.1),
    ]:
        light = bpy.data.objects[name]
        light.location = loc
        light.data.energy = energy
        light.rotation_euler = (Vector((0, 0, 0.52)) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        light.data.size = spread
    camera = s.camera
    camera.data.type = "ORTHO"
    camera.location = (0, -5.5, 1.214)
    camera.rotation_euler = (Vector((0, 0, 0.607)) - camera.location).to_track_quat("-Z", "Y").to_euler()
    camera.data.ortho_scale = 4.65
    s.view_settings.look = "AgX - Medium High Contrast"
    s.view_settings.exposure = -0.4
    s.world.node_tree.nodes["Background"].inputs[1].default_value = 0.51
    s.render.resolution_x = 2520
    s.render.resolution_y = 912
    s.render.resolution_percentage = 100
    s.render.image_settings.file_format = "WEBP"
    s.render.image_settings.quality = 96
    s.cycles.samples = 40
    s.cycles.max_bounces = 3
    s.cycles.use_denoising = True
    s.render.filepath = str(Path(__file__).resolve().with_name("poses.webp"))
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    render_poses()
