import bpy, math
import numpy as np

from stall_part import linear, to_blender

DUSK_LIT = (1.1, 0.97, 0.82)
DUSK_SHADOW = (0.62, 0.5, 0.77)
KEY = (-0.15, 0.42, -0.88)
LIT_ABOVE = 0.125
GLOW_STRENGTH = 1.6
INK_LINE = "#2a0d3a"
SKY = ((0.0, "#2a0f5e"), (0.34, "#a3236f"), (0.6, "#ff4d4d"), (0.8, "#ff9a2e"), (1.0, "#ffe66b"))
FOV, FOV_AT_SPEED = 48.0, 57.0
HORIZON_DOWN, BASE_DOWN, RIDER_IN_FRAME, RIDER_TOP, REAR_BEHIND = 0.34, 0.685, 0.27, 1.85, 0.75


def chase_rig():
    span = 2 * math.tan(math.radians(FOV) / 2)
    pitch = math.atan(span * (0.5 - HORIZON_DOWN))
    to_base = pitch + math.atan(span * (BASE_DOWN - 0.5))
    to_top = pitch + math.atan(span * (BASE_DOWN - RIDER_IN_FRAME - 0.5))
    distance = (RIDER_TOP + REAR_BEHIND * math.tan(to_base)) / (math.tan(to_base) - math.tan(to_top))
    return distance, (distance - REAR_BEHIND) * math.tan(to_base), pitch


def tone(rgb):
    return (*(c ** 2.2 for c in rgb), 1.0)


def cel_material(lit=DUSK_LIT, shadow=DUSK_SHADOW, name="review_cel"):
    m = bpy.data.materials.new(name)
    m.use_backface_culling = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    col = n.new("ShaderNodeVertexColor")
    col.layer_name = "Col"
    geo = n.new("ShaderNodeNewGeometry")
    dot = n.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    dot.inputs[1].default_value = to_blender(KEY).normalized()
    l.new(geo.outputs["Normal"], dot.inputs[0])
    band = n.new("ShaderNodeMath")
    band.operation = "GREATER_THAN"
    band.inputs[1].default_value = LIT_ABOVE
    l.new(dot.outputs["Value"], band.inputs[0])
    light = n.new("ShaderNodeMix")
    light.data_type = "RGBA"
    light.inputs["A"].default_value = tone(shadow)
    light.inputs["B"].default_value = tone(lit)
    l.new(band.outputs[0], light.inputs["Factor"])
    mult = n.new("ShaderNodeMix")
    mult.data_type = "RGBA"
    mult.blend_type = "MULTIPLY"
    mult.inputs["Factor"].default_value = 1.0
    l.new(col.outputs["Color"], mult.inputs["A"])
    l.new(light.outputs["Result"], mult.inputs["B"])
    shader = n.new("ShaderNodeEmission")
    l.new(mult.outputs["Result"], shader.inputs["Color"])
    out = n.new("ShaderNodeOutputMaterial")
    l.new(shader.outputs[0], out.inputs["Surface"])
    return m


def glow_material():
    m = bpy.data.materials.new("review_glow")
    m.use_backface_culling = True
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    col = n.new("ShaderNodeVertexColor")
    col.layer_name = "Col"
    shader = n.new("ShaderNodeEmission")
    shader.inputs["Strength"].default_value = GLOW_STRENGTH
    l.new(col.outputs["Color"], shader.inputs["Color"])
    out = n.new("ShaderNodeOutputMaterial")
    l.new(shader.outputs[0], out.inputs["Surface"])
    return m


def set_world(flat=None):
    world = bpy.data.worlds.new("sky")
    bpy.context.scene.world = world
    n, l = world.node_tree.nodes, world.node_tree.links
    bg = next(x for x in n if x.type == "BACKGROUND")
    if flat:
        bg.inputs["Color"].default_value = linear(flat)
        return
    coord = n.new("ShaderNodeTexCoord")
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(coord.outputs["Generated"], sep.inputs[0])
    scale = n.new("ShaderNodeMath")
    scale.operation = "MULTIPLY"
    scale.inputs[1].default_value = 2.6
    l.new(sep.outputs["Z"], scale.inputs[0])
    flip = n.new("ShaderNodeMath")
    flip.operation = "SUBTRACT"
    flip.inputs[0].default_value = 1.0
    flip.use_clamp = True
    l.new(scale.outputs[0], flip.inputs[1])
    ramp = n.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.elements[0].position, cr.elements[0].color = SKY[0][0], linear(SKY[0][1])
    cr.elements[1].position, cr.elements[1].color = SKY[-1][0], linear(SKY[-1][1])
    for pos, col in SKY[1:-1]:
        e = cr.elements.new(pos)
        e.color = linear(col)
    l.new(flip.outputs[0], ramp.inputs["Fac"])
    l.new(ramp.outputs["Color"], bg.inputs["Color"])


def setup_render(res, lines=True):
    sc = bpy.context.scene
    sc.render.engine = "BLENDER_EEVEE"
    sc.eevee.taa_render_samples = 16
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.image_settings.file_format = "PNG"
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.use_freestyle = lines
    if lines:
        view = sc.view_layers[0]
        view.use_freestyle = True
        sc.render.line_thickness_mode = "ABSOLUTE"
        sc.render.line_thickness = 1.0
        ls = view.freestyle_settings.linesets[0] if view.freestyle_settings.linesets else view.freestyle_settings.linesets.new("ink")
        ls.select_silhouette, ls.select_border, ls.select_crease = True, True, True
        ls.linestyle.color = linear(INK_LINE)[:3]
        ls.linestyle.thickness = 1.3
        ls.select_by_collection = True
        ls.collection_negation = "EXCLUSIVE"
        ls.collection = bpy.data.collections.get("no_ink") or bpy.data.collections.new("no_ink")
        if ls.collection.name not in sc.collection.children:
            sc.collection.children.link(ls.collection)


def camera(name, loc, target=None, pitch=None, fov=FOV):
    cam = bpy.data.cameras.new(name)
    cam.sensor_fit = "VERTICAL"
    cam.angle_y = math.radians(fov)
    cam.clip_start, cam.clip_end = 0.1, 2000
    ob = bpy.data.objects.new(name, cam)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = to_blender(loc)
    if target is not None:
        ob.rotation_euler = (to_blender(target) - ob.location).to_track_quat("-Z", "Y").to_euler()
    else:
        ob.rotation_euler = (math.pi / 2 - pitch, 0, 0)
    bpy.context.scene.camera = ob
    return ob


def caption(cam, text, fov, size=0.05, row=0):
    bpy.context.view_layer.update()
    aspect = bpy.context.scene.render.resolution_x / bpy.context.scene.render.resolution_y
    half = math.tan(math.radians(fov) / 2)
    curve = bpy.data.curves.new(f"cap{text[:6]}", "FONT")
    curve.body = text
    curve.size = size * half * 2
    ob = bpy.data.objects.new(curve.name, curve)
    bpy.data.collections["no_ink"].objects.link(ob)
    curve.materials.append(flat_white())
    ob.parent = cam
    ob.location = (-half * aspect * 0.96, -half * 0.93 + row * curve.size * 1.5, -1.0)
    return ob


def flat_white():
    m = bpy.data.materials.get("review_label")
    if m:
        return m
    m = bpy.data.materials.new("review_label")
    n, l = m.node_tree.nodes, m.node_tree.links
    n.clear()
    s = n.new("ShaderNodeEmission")
    s.inputs["Color"].default_value = (1, 1, 1, 1)
    o = n.new("ShaderNodeOutputMaterial")
    l.new(s.outputs[0], o.inputs["Surface"])
    return m


def place(mesh_ob, x, y, z, turn=0.0, tilt=(0.0, 0.0)):
    copy = bpy.data.objects.new(mesh_ob.name, mesh_ob.data)
    bpy.context.scene.collection.objects.link(copy)
    copy.location = to_blender((x, y, z))
    copy.rotation_euler = (tilt[0], tilt[1], turn)
    return copy


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return bloom(path)


def bloom(path, threshold=0.86, strength=0.45, sigma=8.0):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    rgb = px.reshape(h, w, 4)[:, :, :3]
    bright = np.clip(rgb - threshold, 0, 1) / (1 - threshold)
    fy = np.fft.fftfreq(h)[:, None]
    fx = np.fft.rfftfreq(w)[None, :]
    kernel = np.exp(-2 * (math.pi * sigma) ** 2 * (fx ** 2 + fy ** 2))
    blur = np.stack([np.fft.irfft2(np.fft.rfft2(bright[:, :, c]) * kernel, s=(h, w)) for c in range(3)], axis=-1)
    done = 1 - (1 - rgb) * (1 - np.clip(blur * strength, 0, 1))
    px.reshape(h, w, 4)[:, :, :3] = done
    img.pixels.foreach_set(px)
    img.filepath_raw = path
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return path


def montage(paths, cols, path):
    imgs = []
    for p in paths:
        img = bpy.data.images.load(p, check_existing=False)
        w, h = img.size
        px = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        imgs.append(px.reshape(h, w, 4))
        bpy.data.images.remove(img)
    rows = math.ceil(len(imgs) / cols)
    sheet = np.ones((rows * h, cols * w, 4), dtype=np.float32)
    for i, im in enumerate(imgs):
        r, c = i // cols, i % cols
        sheet[(rows - 1 - r) * h : (rows - r) * h, c * w : (c + 1) * w] = im
    out = bpy.data.images.new("sheet", cols * w, rows * h)
    out.pixels.foreach_set(sheet.ravel())
    out.filepath_raw = path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)


def clear_cameras():
    for o in [o for o in bpy.data.objects if o.type in {"CAMERA", "FONT"}]:
        bpy.data.objects.remove(o)
