import bpy, json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import ARGS
import stall_part as paint
import stalls as kit
from review import FOV, FOV_AT_SPEED, RIDER_TOP, camera, caption, cel_material, chase_rig, clear_cameras, glow_material, montage, place, render, set_world, setup_render
from stall_part import Part, to_blender

OUT = ARGS[0] if ARGS else "/tmp/stalls"
ONLY = set(ARGS[1:])
WALLS = ("#c79a9e", "#d4aa94", "#b58aa4", "#dab59a", "#a68298", "#c4a4b4")
ROAD, KERB, WALK = "#75606f", "#c2aebc", "#9a8494"
ROAD_HALF, VERGE_HALF, BUILDING_FRONT = 4.0, 11.0, 12.2
STALL_X = 7.3

PATCH = (
    ("stall_noodle", 1, 2.5),
    ("stall_fruit", -1, 3.5),
    ("stall_neon", 1, 9.5),
    ("stall_fabric", -1, 10.5),
    ("stall_parts", 1, 16.5),
    ("stall_food_cart", -1, 17.5),
    ("stall_fabric", 1, 24.0),
    ("stall_noodle", -1, 24.5),
    ("stall_food_cart", 1, 31.0),
    ("stall_parts", -1, 32.0),
    ("stall_fruit", 1, 37.5),
    ("stall_neon", -1, 38.5),
)
DECOR = (
    ("deco_crates", -1, 6.8, 5.6),
    ("deco_bin", 1, 6.2, 5.4),
    ("deco_stool", 1, 13.0, 5.4),
    ("deco_hanging_sign", -1, 14.0, 5.5),
    ("deco_lanterns", 1, 20.3, 5.6),
    ("deco_crates", 1, 28.0, 5.6),
    ("deco_bin", -1, 21.0, 5.4),
    ("deco_hanging_sign", 1, 34.5, 5.5),
    ("deco_lanterns", -1, 28.5, 5.6),
)
LIGHT_SPANS = ((-1, 7.0), (1, 13.0), (-1, 21.0), (1, 27.5), (-1, 35.0))


def street(slots, start=-40.0, stop=70.0):
    p = Part("review_street", 10 ** 7)
    p.face([(-ROAD_HALF, 0, stop), (ROAD_HALF, 0, stop), (ROAD_HALF, 0, start - 200), (-ROAD_HALF, 0, start - 200)], ROAD)
    z = start - 200
    while z < stop:
        p.face([(-0.22, 0.005, z + 3), (-0.1, 0.005, z + 3), (-0.1, 0.005, z), (-0.22, 0.005, z)], paint.AMBER)
        p.face([(0.1, 0.005, z + 3), (0.22, 0.005, z + 3), (0.22, 0.005, z), (0.1, 0.005, z)], paint.AMBER)
        z += 3
    for side in (-1, 1):
        x0, x1 = sorted((side * (ROAD_HALF + 0.3), side * BUILDING_FRONT))
        p.face([(x0, 0.14, stop), (x1, 0.14, stop), (x1, 0.14, start - 200), (x0, 0.14, start - 200)], WALK)
        p.box((side * (ROAD_HALF + 0.15), 0.07, (stop + start - 200) / 2), (0.3, 0.14, stop - start + 200), KERB, skip="bx" if side > 0 else "bX")
        z = stop
        i = 0
        while z > start - 200:
            length = 14 + (i * 7) % 20
            wall = paint.dim(WALLS[i % len(WALLS)], 0.55)
            height = 8 + (i * 5) % 11
            p.box((side * (BUILDING_FRONT + 6), height / 2, z - length / 2), (12, height, length - 0.3), wall, skip="b")
            front = side * (BUILDING_FRONT - 0.02)
            faces_road = -side
            for row in range(3):
                for col in range(int(length // 4)):
                    zc = z - 2 - col * 4
                    yc = 4.5 + row * 3
                    lit = (i * 3 + col * 2 + row) % 3 != 0
                    colour = "#a8572a" if lit else "#1e1832"
                    w, h = 0.6, 0.7
                    a, b = (zc + w, zc - w) if faces_road > 0 else (zc - w, zc + w)
                    p.face([(front, yc - h, a), (front, yc - h, b), (front, yc + h, b), (front, yc + h, a)], colour, lit)
            a, b = (z - 0.5, z - length + 0.5) if faces_road > 0 else (z - length + 0.5, z - 0.5)
            p.face([(front, 0.14, a), (front, 0.14, b), (front, 3.0, b), (front, 3.0, a)], "#3a2452")
            z -= length
            i += 1
    return kit.to_object(p, slots)


def scale_boxes(slots, x_rider=1.8):
    p = Part("review_scale", 10 ** 6)
    p.box((x_rider, RIDER_TOP / 2, 0.3), (0.8, RIDER_TOP, 2.1), "#f4f4f4", top="#ffffff", glow=True)
    p.box((-5.4, 0.14 + 0.875, -6.0), (0.5, 1.75, 0.35), "#b7ff3c", top="#b7ff3c", glow=True)
    p.box((5.4, 0.14 + 0.875, -14.0), (0.5, 1.75, 0.35), "#b7ff3c", top="#b7ff3c", glow=True)
    p.box((6.1, 0.14 + 0.875, -3.0), (0.5, 1.75, 0.35), "#b7ff3c", top="#b7ff3c", glow=True)
    p.box((-5.5, 0.14 + 0.875, -25.0), (0.5, 1.75, 0.35), "#b7ff3c", top="#b7ff3c", glow=True)
    return kit.to_object(p, slots)


def assemble(by_name):
    tris = {"stalls": 0, "decorations": 0}
    for name, side, s in PATCH:
        place(by_name[name], side * STALL_X, 0.14, -s, 0.0 if side < 0 else math.pi)
        tris["stalls"] += by_name[name].data["tris"]
    for name, side, s, x in DECOR:
        place(by_name[name], side * x, 0.14, -s, 0.0 if side < 0 else math.pi)
        tris["decorations"] += by_name[name].data["tris"]
    for side, s in LIGHT_SPANS:
        place(by_name["deco_string_lights"], side * 7.4, 0.14, -s, -side * math.pi / 2)
        tris["decorations"] += by_name["deco_string_lights"].data["tris"]
    return tris


def wants(name):
    return not ONLY or name in ONLY


def main():
    os.makedirs(OUT, exist_ok=True)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    slots = [cel_material(), glow_material()]
    parts = kit.build_parts()
    objs = {}
    for part in parts:
        ob = kit.to_object(part, slots)
        ob.data["tris"] = part.triangles()
        objs[part.name] = ob
    distance, height, pitch = chase_rig()
    print("RIG", round(distance, 2), round(height, 2), round(math.degrees(pitch), 2))

    set_world("#120a22")
    setup_render((800, 500))
    floor = Part("review_floor", 100)
    floor.face([(-30, 0, 30), (30, 0, 30), (30, 0, -30), (-30, 0, -30)], "#2a2040")
    floor_ob = kit.to_object(floor, slots)
    bpy.data.collections["no_ink"].objects.link(floor_ob)
    bpy.context.scene.collection.objects.unlink(floor_ob)
    for ob in objs.values():
        ob.hide_render = True
    sheets = {"stalls": [], "decorations": []}
    for part in parts:
        ob = objs[part.name]
        ob.hide_render = False
        small = part.limit == paint.DECO_LIMIT
        lows, highs = [min(q[i] for q in part.points) for i in range(3)], [max(q[i] for q in part.points) for i in range(3)]
        reach = max(highs[0] - lows[0], highs[1] - lows[1], highs[2] - lows[2], 1.2)
        focus = ((lows[0] + highs[0]) / 2, (lows[2] + highs[2]) / 2, -(lows[1] + highs[1]) / 2)
        away = reach * 2.7
        loc = (focus[0] + away * 0.72, max(1.0, focus[1] + away * 0.16), focus[2] + away * 0.68)
        fov = 34
        cam = camera(part.name, loc, target=focus, fov=fov)
        caption(cam, f"{part.name}  {part.triangles()} tris", fov)
        path = os.path.join(OUT, f"_part-{part.name}.png")
        if wants("parts"):
            render(path)
        sheets["decorations" if small else "stalls"].append(path)
        ob.hide_render = True
        clear_cameras()
    if wants("parts"):
        montage(sheets["stalls"], 2, os.path.join(OUT, "kit-stalls.png"))
        montage(sheets["decorations"], 3, os.path.join(OUT, "kit-decorations.png"))
        for group in sheets.values():
            for path in group:
                os.remove(path)
    bpy.data.objects.remove(bpy.data.objects["review_floor"])

    for ob in objs.values():
        ob.hide_render = True
    set_world()
    setup_render((1920, 1080))
    street(slots)
    scale_boxes(slots)
    tris = assemble(objs)
    print("PATCH", json.dumps(tris))
    shots = (
        ("street-chase", (1.8, height, distance), pitch, FOV, f"Chase camera {height:.1f} m high, {distance:.1f} m back, {FOV:.0f} deg. White box bike and rider 1.85 m, green boxes people 1.75 m"),
        ("street-speed", (1.8, height, distance), pitch, FOV_AT_SPEED, f"Chase camera at full speed, {FOV_AT_SPEED:.0f} deg, 75 m/s with one frame of blur"),
        ("street-approach", (1.8, height, distance + 45), pitch, FOV, "Same camera 45 m before the cluster"),
        ("street-plan", (0, 38, 16), None, 42, "Layout from above, 40 m cluster, both footpaths"),
    )
    for name, loc, tilt, fov, text in shots:
        if not wants(name):
            continue
        if tilt is None:
            cam = camera(name, loc, target=(0, 0, -17), fov=fov)
        else:
            cam = camera(name, loc, pitch=tilt, fov=fov)
        caption(cam, text, fov, size=0.032)
        sc = bpy.context.scene
        sc.render.use_motion_blur = name == "street-speed"
        sc.render.use_freestyle = name != "street-speed"
        if name == "street-speed":
            sc.render.fps = 60
            sc.frame_start = 1
            sc.frame_set(1)
            cam.keyframe_insert("location", frame=1)
            cam.location = to_blender((loc[0], loc[1], loc[2] - 75 / 60))
            cam.keyframe_insert("location", frame=2)
            sc.render.motion_blur_shutter = 1.0
            sc.frame_set(1)
        render(os.path.join(OUT, f"{name}.png"))
        sc.render.use_motion_blur = False
        clear_cameras()
    print("DONE", OUT)


main()
