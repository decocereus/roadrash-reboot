import bpy, json, math, os, random, sys
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from common import ARGS
import coast
import stalls as kit
from review import FOV, RIDER_TOP, camera, caption, cel_material, chase_rig, clear_cameras, glow_material, montage, place, render, set_world, setup_render
from stall_part import Part, to_blender

# The grey-box sheet for the coast pieces: each piece where it stands beside Breakwater
# Run, seen from the race's chase camera, with the triangles it puts in view.
# blender -b --factory-startup -P coast_preview.py -- <out dir> [shot or "parts" ...]
OUT = ARGS[0] if ARGS else "/tmp/coast-greybox"
ONLY = set(ARGS[1:])
ROAD, LINE, WALK, LAND, BLOCK, HARBOUR = "#5a5862", "#d4d2da", "#7d7b86", "#6a6873", "#77757f", "#33404a"
VERGE = 7.0
RIDER_X = 1.8
DRAW_REACH = 1900.0
NIGHT_LIT, NIGHT_SHADOW = (0.36, 0.34, 0.5), (0.18, 0.16, 0.3)


class Shot:
    def __init__(self, masters, slots):
        self.masters, self.slots = masters, slots
        self.placed, self.context = [], []

    def put(self, name, x, y, z, turn=0.0, tilt=(0.0, 0.0)):
        self.placed.append((name, place(self.masters[name], x, y, z, turn, tilt)))

    def scenery(self, part):
        ob = kit.to_object(part, self.slots)
        self.context.append(ob)
        return ob

    def clear(self):
        for _, ob in self.placed:
            bpy.data.objects.remove(ob)
        for ob in self.context:
            bpy.data.objects.remove(ob)
        self.placed, self.context = [], []


def ground(shot, lanes, shoulder, near=40.0, far=-700.0, left=True, right=True, banks=0.0):
    """Road, lane lines and walks; land beyond the walks where there is no sea."""
    half = lanes * 3.6 + shoulder
    p = Part("review_ground", 10 ** 7)
    p.face([(-half, 0, near), (half, 0, near), (half, 0, far), (-half, 0, far)], ROAD)
    for k in range(-lanes + 1, lanes):
        x = k * 3.6
        z = near
        while z > far:
            p.face([(x - 0.08, 0.01, z), (x + 0.08, 0.01, z), (x + 0.08, 0.01, z - 3), (x - 0.08, 0.01, z - 3)], LINE if k else "#c9a54a")
            z -= 3 if k == 0 else 9
    edge = half + VERGE
    for side, wanted in ((-1, left), (1, right)):
        a, b = sorted((side * half, side * edge))
        p.face([(a, 0.14, near), (b, 0.14, near), (b, 0.14, far), (a, 0.14, far)], WALK)
        if not wanted:
            continue
        a, b = sorted((side * edge, side * (edge + 40)))
        rise = (0.14, 0.14 + banks) if side > 0 else (0.14 + banks, 0.14)
        p.face([(a, rise[0], near), (b, rise[1], near), (b, rise[1], far), (a, rise[0], far)], LAND)
        a, b = sorted((side * (edge + 40), side * (edge + 600)))
        top = 0.14 + banks
        p.face([(a, top, near), (b, top, near), (b, top, far), (a, top, far)], LAND)
    shot.scenery(p)
    return edge


def blocks(shot, x_front, side, near=40.0, far=-700.0, gap=None, seed=1):
    """Plain city blocks for context; not part of the new art and not counted."""
    rng = random.Random(seed)
    p = Part("review_blocks", 10 ** 7)
    z = near
    while z > far:
        length = rng.uniform(14, 34)
        if gap is None or not (gap[1] < z - length / 2 < gap[0]):
            height = rng.uniform(9, 22)
            x = side * (x_front + 7)
            p.box((x, height / 2, z - length / 2), (14, height, length - 0.4), BLOCK, top=coast.PALE, skip="b")
        z -= length
    shot.scenery(p)


def water(shot, x_from, side=1, near=40.0, far=-700.0):
    p = Part("review_water", 10 ** 6)
    a, b = sorted((x_from, x_from + side * 1200))
    p.face([(a, coast.SEA_LEVEL, near), (b, coast.SEA_LEVEL, near), (b, coast.SEA_LEVEL, far), (a, coast.SEA_LEVEL, far)], HARBOUR)
    shot.scenery(p)


def sea(shot, x, side=1, near=40.0, far=-700.0):
    z = near
    while z > far:
        if side > 0:
            shot.put("sea_chunk", x, 0, z)
        else:
            shot.put("sea_chunk", x, 0, z - coast.CHUNK, math.pi)
        z -= coast.CHUNK


def scale_box(shot):
    p = Part("review_scale", 10 ** 4)
    p.box((RIDER_X, RIDER_TOP / 2, 0.3), (0.8, RIDER_TOP, 2.1), "#f4f4f4", top="#ffffff", glow=True)
    shot.scenery(p)


def seawall(shot, night=False):
    edge = ground(shot, 3, 0.7, right=False)
    blocks(shot, edge, -1)
    sea(shot, edge + 0.6)
    for k in range(74):
        shot.put("seawall_10m", edge, 0, 40 - 10 * k)
    for k in range(25):
        shot.put("promenade_lamp", edge - 0.6, 0, 30 - 30 * k)
    title = "Seawall, 2,800 m: sea (1), wall (2), lamps (3); no blocks, as the parapet hides them on a straight"
    return title + (", at night" if night else "")


def lighthouse(shot):
    edge = ground(shot, 3, 7.2, right=False)
    blocks(shot, edge + 12, -1)
    sea(shot, edge)
    shot.put("lighthouse", edge + 70, 0, -230)
    return "Lighthouse Kink, 2,240 m: the lighthouse (4) 70 m off the walk, 230 m ahead"


def plaza(shot):
    edge = ground(shot, 3, 7.2)
    blocks(shot, edge + 30, -1, gap=(-60, -170))
    blocks(shot, edge + 12, 1, seed=2)
    shot.put("plaza_ad_tower", -(edge + 10), 0, -115)
    return "Plaza, 2,000 m: the ad tower (5) on the open asphalt, 115 m ahead"


def pier(shot):
    edge = ground(shot, 2, 0.8, near=40, far=-420, left=False, right=False)
    sea(shot, edge + 0.4)
    sea(shot, -(edge + 0.4), -1)
    for side in (-1, 1):
        for k in range(46):
            shot.put("pier_rail_10m", side * edge, 0, 40 - 10 * k)
    deck = Part("review_deck", 10 ** 4)
    deck.box((edge + 9, 0.0, -160), (18, 0.28, 22), coast.PALE, low=coast.DARK)
    shot.scenery(deck)
    shot.put("pier_pavilion", edge + 10, 0.14, -160)
    return "Pier, 3,700 m: rails both sides (6), the pavilion 160 m ahead, sea both sides (1)"


def arcades(shot):
    edge = ground(shot, 1, 0.4)
    for side in (-1, 1):
        blocks(shot, edge, side, seed=3 + side)
        turn = 0.0 if side < 0 else math.pi
        for start, bays in ((30.0, 40), (-142.0, 40)):
            end = start - 4 * bays
            for corner in ((start, end - 1.0) if side < 0 else (start + 1.0, end)):
                shot.put("arcade_corner", side * edge, 0.14, corner, turn)
            for k in range(bays):
                shot.put("arcade_bay", side * edge, 0.14, start - 4 * k if side < 0 else start - 4 * (k + 1), turn)
    return "Arcades, 4,050 m: the colonnade (7) in front of the facades, one lane each way"


def marina(shot, rail=False):
    """With `rail`, the parapet gives way to the pier's railing along the jetty, so the water and hulls show."""
    edge = ground(shot, 2, 0.3, right=False)
    blocks(shot, edge + 30, -1, gap=(-130, -230))
    sea(shot, edge + 0.6)
    for k in range(74):
        z = 40 - 10 * k
        if rail and -310 < z <= 10:
            shot.put("seawall_10m", edge, -0.86, z)
            shot.put("pier_rail_10m", edge + 0.3, 0, z)
        else:
            shot.put("seawall_10m", edge, 0, z)
    jetty_x = edge + 9
    for k in range(32):
        shot.put("jetty_10m", jetty_x, 0, 10 - 10 * k)
    rng = random.Random(11)
    for k in range(34):
        z = 5 - 9 * k
        for x in (jetty_x - 1.9, jetty_x + 4.1):
            if rng.random() < 0.8:
                shot.put("moored_boat", x, coast.SEA_LEVEL, z + rng.uniform(-1, 1), rng.choice((0.0, math.pi)) + rng.uniform(-0.06, 0.06))
    shot.put("ferris_stand", -(edge + 26), 0.14, -180)
    shot.put("ferris_wheel", -(edge + 26), coast.WHEEL_HUB + 0.14, -180, 0.0, (0.35, 0.0))
    if rail:
        return "Marina, 4,400 m, railing option: the pier's rail (6) over the jetty instead of the parapet, boats (8), Ferris wheel (9)"
    return "Marina, 4,400 m: boats on the jetty (8), the Ferris wheel (9) 180 m ahead, the seawall again (2)"


def old_hill(shot):
    edge = ground(shot, 2, 0.3, banks=12.0)
    rng = random.Random(5)
    z, side = 20.0, -1
    while z > -650:
        for k in range(rng.choice((2, 2, 3))):
            x = edge + rng.uniform(2, 34)
            y = 0.14 + 12.0 * min(1, (x - edge) / 40)
            shot.put("cypress", side * x, y - 0.2, z - rng.uniform(-4, 4) - 3 * k, rng.uniform(-0.25, 0.25))
        z -= rng.uniform(30, 55)
        side = -side
    return "Old hill, 5,300 m: cypress (10) in twos and threes on the banks"


def fort(shot):
    edge = ground(shot, 2, 0.3)
    for k in range(74):
        z = 40 - 10 * k
        if z == -160:
            continue
        shot.put("fort_wall_10m", -edge, 0.14, z)
    shot.put("fort_gate", 0, 0, -160)
    terrace = Part("review_terrace", 10 ** 4)
    terrace.box((edge + 6, 1.0, -75), (12, 1.8, 70), coast.GREY, top=coast.PALE)
    shot.scenery(terrace)
    for k in range(6):
        shot.put("battery_gun", edge + 7, 1.9, -48 - 11 * k, math.pi)
    blocks(shot, edge + 14, 1, far=-30, seed=9)
    return "Fort, 6,600 m: the wall (11) on the left, the gate 160 m ahead, six guns on the battery"


def docks(shot):
    edge = ground(shot, 3, 0.2)
    water(shot, edge + 40)
    rng = random.Random(13)
    for k in range(6):
        shot.put("gantry_crane", edge + 28, 0.14, -70 - 75 * k)
    for side, rows in ((-1, range(8)), (1, range(3))):
        for row in rows:
            x = side * (edge + 4 + row * 3.0) + (0 if side < 0 else 18)
            z = -10.0
            while z > -330:
                for level in range(rng.randint(1, 3)):
                    shot.put("container", x, 0.14 + 2.6 * level, z)
                z -= 12.8 + (6.0 if rng.random() < 0.2 else 0.0)
    return "Docks, 7,600 m: six gantry cranes and container stacks (12)"


SHOTS = (
    ("seawall", seawall, False),
    ("seawall-night", lambda s: seawall(s, night=True), True),
    ("lighthouse", lighthouse, False),
    ("plaza", plaza, False),
    ("pier", pier, False),
    ("arcades", arcades, False),
    ("marina", marina, False),
    ("marina-rail", lambda s: marina(s, rail=True), False),
    ("old-hill", old_hill, False),
    ("fort", fort, False),
    ("docks", docks, False),
)


def in_view(sc, cam, ob):
    corners = [ob.matrix_world @ Vector(c) for c in ob.bound_box]
    lo = Vector([min(c[i] for c in corners) for i in range(3)])
    hi = Vector([max(c[i] for c in corners) for i in range(3)])
    for i in range(3):
        for j in range(3):
            for k in range(3):
                q = Vector((lo.x + (hi.x - lo.x) * i / 2, lo.y + (hi.y - lo.y) * j / 2, lo.z + (hi.z - lo.z) * k / 2))
                v = world_to_camera_view(sc, cam, q)
                if 0 <= v.x <= 1 and 0 <= v.y <= 1 and 0 < v.z < DRAW_REACH:
                    return True
    return False


def wants(name):
    return not ONLY or name in ONLY


def tally(shot, sc, cam):
    rows = {}
    for name, ob in shot.placed:
        row = rows.setdefault(name, {"placed": 0, "inView": 0, "triangles": ob.data["tris"]})
        row["placed"] += 1
        row["inView"] += in_view(sc, cam, ob)
    return rows


def part_tiles(parts, masters, floor):
    paths = []
    for part in parts:
        lows = [min(q[i] for q in part.points) for i in range(3)]
        highs = [max(q[i] for q in part.points) for i in range(3)]
        reach = max(highs[0] - lows[0], highs[1] - lows[1], highs[2] - lows[2], 1.2)
        if reach > 150:
            continue
        ob = masters[part.name]
        ob.hide_render = False
        floor.location = to_blender((0, lows[2] - 0.01, 0))
        focus = ((lows[0] + highs[0]) / 2, (lows[2] + highs[2]) / 2, -(lows[1] + highs[1]) / 2)
        away = reach * 2.2
        cam = camera(part.name, (focus[0] + away * 0.72, max(1.0, focus[1] + away * 0.2), focus[2] + away * 0.68), target=focus, fov=34)
        caption(cam, f"{part.name}  {part.triangles()} tris, limit {part.limit}", 34)
        path = os.path.join(OUT, f"_part-{part.name}.png")
        render(path)
        paths.append(path)
        ob.hide_render = True
        clear_cameras()
    return paths


def main():
    os.makedirs(OUT, exist_ok=True)
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    dusk = [cel_material(), glow_material()]
    night = [cel_material(NIGHT_LIT, NIGHT_SHADOW, "review_cel_night"), dusk[1]]
    parts = coast.build_parts()
    masters = {}
    for part in parts:
        ob = kit.to_object(part, dusk)
        ob.data["tris"] = part.triangles()
        ob.hide_render = True
        masters[part.name] = ob
    distance, height, pitch = chase_rig()
    print("RIG", round(distance, 2), round(height, 2), round(math.degrees(pitch), 2))

    if wants("parts"):
        set_world("#120a22")
        setup_render((800, 500))
        floor = Part("review_floor", 100)
        floor.face([(-80, 0, 80), (80, 0, 80), (80, 0, -80), (-80, 0, -80)], "#2a2040")
        floor_ob = kit.to_object(floor, dusk)
        bpy.data.collections["no_ink"].objects.link(floor_ob)
        bpy.context.scene.collection.objects.unlink(floor_ob)
        tiles = part_tiles(parts, masters, floor_ob)
        montage(tiles, 4, os.path.join(OUT, "greybox-parts.png"))
        for path in tiles:
            os.remove(path)
        bpy.data.objects.remove(floor_ob)

    report = {}
    for name, build, dark in SHOTS:
        if not wants(name):
            continue
        for ob in masters.values():
            ob.data.materials[0] = (night if dark else dusk)[0]
        if dark:
            set_world("#0b0918")
        else:
            set_world()
        setup_render((1600, 900))
        shot = Shot(masters, night if dark else dusk)
        title = build(shot)
        scale_box(shot)
        cam = camera(name, (RIDER_X, height, distance), pitch=pitch, fov=FOV)
        sc = bpy.context.scene
        bpy.context.view_layer.update()
        rows = tally(shot, sc, cam)
        report[name] = {"title": title, "pieces": rows, "trianglesInView": sum(r["inView"] * r["triangles"] for r in rows.values())}
        counts = ", ".join(f"{n} {r['triangles']} x {r['inView']}" for n, r in rows.items() if n != "sea_chunk")
        caption(cam, title, FOV, size=0.03, row=1)
        caption(cam, f"In view: {counts}. New art {report[name]['trianglesInView']:,} tris. White box: bike and rider, 1.85 m", FOV, size=0.022)
        render(os.path.join(OUT, f"{name}.png"))
        print("SHOT", name, json.dumps(report[name]))
        clear_cameras()
        shot.clear()
    if report:
        with open(os.path.join(OUT, "greybox-shots.json"), "w") as out:
            json.dump(report, out, indent=2)
            out.write("\n")
    print("DONE", OUT)


main()
