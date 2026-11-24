import json, math, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from mathutils import Vector
from stall_part import Part

# Breakwater Run's coast pieces as grey boxes: true size, the shape each reads as from
# the road, and a triangle limit from the S2 art list. Game axes: x right, y up, the road
# ahead is -z. A piece that lines the road faces +x, as the stalls do.
GREY, PALE, DEEP, DARK = "#8c8a94", "#b9b7c0", "#62606c", "#45434e"
SEA_DEEP, SEA_SHORE = "#2b6f8f", "#5fa6bf"
GLOW = "#ffe9c4"
BAND = "#b0544c"
SEA_LEVEL = -2.5
SEA_OUT = 1500.0
SHORE_BAND = 14.0
CHUNK = 200.0

LIMITS = {
    "sea_chunk": 4,
    "seawall_10m": 40,
    "breakwater_block": 60,
    "promenade_lamp": 120,
    "lighthouse": 600,
    "plaza_ad_tower": 1500,
    "pier_rail_10m": 38,
    "pier_pavilion": 1200,
    "arcade_bay": 300,
    "arcade_corner": 200,
    "moored_boat": 150,
    "jetty_10m": 70,
    "ferris_stand": 300,
    "ferris_wheel": 1700,
    "cypress": 90,
    "fort_wall_10m": 60,
    "fort_gate": 800,
    "battery_gun": 200,
    "gantry_crane": 600,
    "container": 12,
}


def ring(c, radius, y, n, turn=0.0, squash=1.0):
    return [Vector((c[0] + radius * math.cos(turn + math.tau * i / n), y, c[1] - radius * squash * math.sin(turn + math.tau * i / n))) for i in range(n)]


def loft(p, rings, cols, top=None, bottom=None, glow=False):
    """Rings run bottom to top, each counter-clockwise seen from above."""
    n = len(rings[0])
    for k in range(len(rings) - 1):
        low, high = rings[k], rings[k + 1]
        col = cols[k] if isinstance(cols, list) else cols
        for i in range(n):
            j = (i + 1) % n
            p.face([low[i], low[j], high[j], high[i]], col, glow)
    if top:
        last = rings[-1]
        for i in range(1, n - 1):
            p.face([last[0], last[i], last[i + 1]], top, glow)
    if bottom:
        first = rings[0]
        for i in range(1, n - 1):
            p.face([first[i + 1], first[i], first[0]], bottom, glow)


def cone(p, base, apex, col, glow=False):
    n = len(base)
    for i in range(n):
        p.face([base[i], base[(i + 1) % n], apex], col, glow)


def beam(p, a, b, width, col, glow=False):
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    up = Vector((0, 1, 0)) if abs(d.y) < 0.95 else Vector((1, 0, 0))
    u = d.cross(up).normalized() * (width / 2)
    v = d.cross(u)
    corners = (u, v, -u, -v)
    for i in range(4):
        c0, c1 = corners[i], corners[(i + 1) % 4]
        p.face([a + c0, a + c1, b + c1, b + c0], col, glow)


def facing(p, pts, out, cols, glow=False):
    """A face wound so that it shows from the side `out` points to."""
    pts = [Vector(q) for q in pts]
    normal = Vector((0, 0, 0))
    for a, b in zip(pts, pts[1:] + pts[:1]):
        normal += Vector(((a.y - b.y) * (a.z + b.z), (a.z - b.z) * (a.x + b.x), (a.x - b.x) * (a.y + b.y)))
    if normal.dot(Vector(out)) < 0:
        pts = pts[::-1]
        cols = cols[::-1] if isinstance(cols, list) else cols
    p.face(pts, cols, glow)


def tube(p, a, b, ra, rb, n, col, caps=(True, True), cap_col=None):
    """A ring loft along any axis; every face is wound outward."""
    a, b = Vector(a), Vector(b)
    d = (b - a).normalized()
    up = Vector((0, 1, 0)) if abs(d.y) < 0.95 else Vector((1, 0, 0))
    u = d.cross(up).normalized()
    v = d.cross(u)
    rim = lambda c, r: [c + (u * math.cos(math.tau * i / n) + v * math.sin(math.tau * i / n)) * r for i in range(n)]
    ends = rim(a, ra), rim(b, rb)
    for i in range(n):
        j = (i + 1) % n
        quad = [ends[0][i], ends[0][j], ends[1][j], ends[1][i]]
        facing(p, quad, sum(quad, Vector()) / 4 - (a + b) / 2, col)
    for k, (end, out) in enumerate(((ends[0], -d), (ends[1], d))):
        if caps[k]:
            for i in range(1, n - 1):
                facing(p, [end[0], end[i], end[i + 1]], out, cap_col or col)


def card(p, pts, col, glow=False):
    p.face(pts, col, glow)
    p.face(list(reversed(pts)), col, glow)


def sea_chunk():
    p = Part("sea_chunk", LIMITS["sea_chunk"])
    y, z0, z1 = SEA_LEVEL, 0.0, -CHUNK
    facing(p, [(0, y, z0), (SHORE_BAND, y, z0), (SHORE_BAND, y, z1), (0, y, z1)], (0, 1, 0), SEA_SHORE)
    facing(p, [(SHORE_BAND, y, z0), (SEA_OUT, y, z0), (SEA_OUT, y, z1), (SHORE_BAND, y, z1)], (0, 1, 0), [SEA_SHORE, SEA_DEEP, SEA_DEEP, SEA_SHORE])
    return p


def seawall_10m():
    """Road side at x 0, the sea beyond +x. The wall drops from the parapet to the water."""
    p = Part("seawall_10m", LIMITS["seawall_10m"])
    top, thick = 1.0, 0.6
    facing(p, [(0, 0.14, 0), (0, 0.14, -10), (0, top, -10), (0, top, 0)], (-1, 0, 0), GREY)
    p.box((thick / 2 + 0.05, top + 0.09, -5), (thick + 0.1, 0.18, 10), PALE, skip="zZb")
    facing(p, [(thick, SEA_LEVEL, -10), (thick, SEA_LEVEL, 0), (thick, top, 0), (thick, top, -10)], (1, 0, 0), [DARK, DARK, GREY, GREY])
    for z in (-2.5, -7.5):
        p.box((thick + 0.15, (SEA_LEVEL + top - 0.1) / 2, z), (0.3, top - 0.1 - SEA_LEVEL, 0.5), GREY, low=DARK, skip="bX")
    return p


def breakwater_block():
    p = Part("breakwater_block", LIMITS["breakwater_block"])
    legs = ((1, 1, 1), (1, -1, -1), (-1, 1, -1), (-1, -1, 1))
    for leg in legs:
        d = Vector(leg).normalized()
        tip = d * 1.4
        up = Vector((0, 1, 0)) if abs(d.y) < 0.95 else Vector((1, 0, 0))
        u = d.cross(up).normalized()
        v = d.cross(u)
        base = [(u * math.cos(math.tau * i / 5) + v * math.sin(math.tau * i / 5)) * 0.45 for i in range(5)]
        end = [tip + c * 0.5 for c in base]
        for i in range(5):
            j = (i + 1) % 5
            p.face([base[i], base[j], end[j], end[i]], GREY, False)
        for i in range(1, 4):
            p.face([end[0], end[i], end[i + 1]], PALE)
    return p


def promenade_lamp():
    p = Part("promenade_lamp", LIMITS["promenade_lamp"])
    loft(p, [ring((0, 0), 0.22, 0.14, 6), ring((0, 0), 0.13, 0.9, 6)], DARK, top=DARK)
    loft(p, [ring((0, 0), 0.08, 0.9, 6), ring((0, 0), 0.06, 6.6, 6)], GREY)
    cone(p, ring((0, 0), 0.1, 6.6, 4), Vector((0, 6.95, 0)), DARK)
    for side in (1, -1):
        beam(p, (0, 6.35, 0), (side * 1.25, 6.55, 0), 0.08, GREY)
        p.lantern((side * 1.25, 6.3, 0), 0.22, 0.22, 6, GLOW, band=DARK)
    return p


def lighthouse():
    """Stands on its own rock. Origin at the rock's centre on the water."""
    p = Part("lighthouse", LIMITS["lighthouse"])
    rock = [ring((0, 0), r, y, 9, turn=0.3 * k) for k, (r, y) in enumerate(((9.5, SEA_LEVEL), (7.5, 0.6), (5.0, 2.0)))]
    loft(p, rock, DEEP, top=GREY)
    bands = [ring((0, 0), 2.6 - 0.7 * t, 2.0 + 16 * t, 12) for t in (0, 6 / 16, 10 / 16, 1)]
    loft(p, bands, [PALE, BAND, PALE])
    loft(p, [ring((0, 0), 2.9, 18.0, 12), ring((0, 0), 2.9, 18.4, 12)], GREY, top=PALE, bottom=DEEP)
    loft(p, [ring((0, 0), 2.8, 18.4, 12), ring((0, 0), 2.8, 19.3, 12)], DARK)
    loft(p, [ring((0, 0), 2.75, 19.3, 12), ring((0, 0), 2.75, 18.4, 12)], DARK)
    loft(p, [ring((0, 0), 1.4, 18.4, 10), ring((0, 0), 1.4, 20.6, 10)], GLOW, glow=True)
    cone(p, ring((0, 0), 1.7, 20.6, 10), Vector((0, 22.4, 0)), BAND)
    p.box((2.45, 3.2, 0), (0.5, 2.4, 1.3), DARK, skip="bX")
    for y in (8.0, 13.0):
        x = 2.6 - 0.7 * (y + 0.55 - 2.0) / 16 + 0.03
        facing(p, [(x, y, 0.4), (x, y, -0.4), (x, y + 1.1, -0.4), (x, y + 1.1, 0.4)], (1, 0, 0), DARK)
    hub = Vector((0, 19.5, 0))
    for end in (Vector((40, 0, 0)), Vector((-40, 0, 0))):
        for spread in (Vector((0, 0, 1)), Vector((0, 1, 0))):
            card(p, [hub - spread * 0.3, hub + end - spread * 3, hub + end + spread * 3, hub + spread * 0.3], GLOW, True)
    return p


def plaza_ad_tower():
    """Two boards one above the other, faces at x 0 toward the road, the frame behind."""
    p = Part("plaza_ad_tower", LIMITS["plaza_ad_tower"])
    legs = (-5.0, 5.0)
    for z in legs:
        p.box((-1.2, 0.5, z), (1.6, 1.0, 1.6), DEEP, skip="b")
        p.box((-1.2, 12.0, z), (0.7, 22.0, 0.7), GREY, skip="tb")
    for k in range(7):
        y0, y1 = 1.0 + 3 * k, 4.0 + 3 * k
        beam(p, (-1.2, y0, legs[0]), (-1.2, y1, legs[1]), 0.25, DEEP)
        beam(p, (-1.2, y1, legs[0]), (-1.2, y0, legs[1]), 0.25, DEEP)
        beam(p, (-1.2, y1, legs[0]), (-1.2, y1, legs[1]), 0.3, GREY)
    for y in (8.0, 15.5):
        p.box((-0.3, y + 3.0, 0), (0.5, 6.0, 13.0), DARK, skip="")
        facing(p, [(-0.04, y + 0.3, 6.2), (-0.04, y + 0.3, -6.2), (-0.04, y + 5.7, -6.2), (-0.04, y + 5.7, 6.2)], (1, 0, 0), PALE, True)
        p.box((0.4, y - 0.1, 0), (1.2, 0.12, 13.0), DEEP, skip="zZ")
        beam(p, (1.0, y + 0.9, 6.5), (1.0, y + 0.9, -6.5), 0.08, GREY)
        for z in (-4.5, -1.5, 1.5, 4.5):
            beam(p, (0.0, y + 6.2, z), (1.3, y + 6.8, z), 0.1, GREY)
            p.box((1.4, y + 6.7, z), (0.4, 0.2, 0.7), GLOW, glow=True, skip="t")
    return p


def pier_rail_10m():
    p = Part("pier_rail_10m", LIMITS["pier_rail_10m"])
    for z in (-1.67, -5.0, -8.33):
        p.post(0, z, 0.14, 1.25, GREY, 0.1)
    p.box((0, 1.25, -5), (0.09, 0.09, 10), PALE, skip="zZ")
    card(p, [(0, 0.62, 0), (0, 0.62, -10), (0, 0.7, -10), (0, 0.7, 0)], GREY)
    return p


def pier_pavilion():
    """An octagon on its own deck, striped roof in two tones."""
    p = Part("pier_pavilion", LIMITS["pier_pavilion"])
    loft(p, [ring((0, 0), 6.4, 0.14, 8, turn=math.pi / 8), ring((0, 0), 6.4, 0.7, 8, turn=math.pi / 8)], DEEP, top=PALE)
    posts = ring((0, 0), 5.6, 0.7, 8, turn=math.pi / 8)
    for i, a in enumerate(posts):
        p.post(a.x, a.z, 0.7, 4.6, PALE, 0.25)
        b = posts[(i + 1) % 8]
        if i % 2:
            continue
        beam(p, (a.x, 1.6, a.z), (b.x, 1.6, b.z), 0.12, GREY)
    loft(p, [ring((0, 0), 6.2, 4.6, 16), ring((0, 0), 6.2, 5.3, 16)], GREY, bottom=DEEP)
    roof = [ring((0, 0), r, y, 16) for r, y in ((6.6, 5.3), (5.0, 6.7), (2.6, 8.0), (1.2, 8.6))]
    n = 16
    for k in range(len(roof) - 1):
        for i in range(n):
            j = (i + 1) % n
            p.face([roof[k][i], roof[k][j], roof[k + 1][j], roof[k + 1][i]], PALE if i % 2 else BAND)
    loft(p, [ring((0, 0), 1.2, 8.6, 8), ring((0, 0), 1.2, 9.5, 8)], GLOW, glow=True)
    cone(p, ring((0, 0), 1.5, 9.5, 8), Vector((0, 10.8, 0)), BAND)
    beam(p, (0, 10.6, 0), (0, 12.4, 0), 0.06, DARK)
    card(p, [(0, 11.6, 0), (0, 11.6, -1.4), (0, 12.3, -1.4), (0, 12.3, 0)], BAND)
    for i in range(n):
        a, b = roof[0][i], roof[0][(i + 1) % n]
        mid = (a + b) / 2 - Vector((0, 0.55, 0))
        card(p, [a, mid, b], PALE if i % 2 else BAND)
    return p


def arcade_bay():
    """A 4 m bay: facade at x 0, arcade front at x 3, the bay runs from z 0 to -4 with half a pier
    at each end, so bays in a row share whole piers and read the same from either way."""
    p = Part("arcade_bay", LIMITS["arcade_bay"])
    front, back, spring, radius, mid, top = 3.0, 2.4, 2.8, 1.7, -2.0, 5.0
    for z, inner, outer in ((0.0, "Z", "z"), (-4.0, "z", "Z")):
        toward = -1 if z == 0.0 else 1
        p.box((2.7, spring / 2, z + toward * 0.15), (0.6, spring, 0.3), GREY, skip="tbX" + outer)
        p.box((2.7, 0.34, z + toward * 0.2), (0.8, 0.4, 0.4), DEEP, skip="bX" + outer)
        p.box((2.7, spring - 0.12, z + toward * 0.2), (0.8, 0.25, 0.4), PALE, skip="tX" + outer)
    arc = []
    for k in range(7):
        t = math.pi * k / 6
        arc.append((mid + radius * math.cos(t), spring + radius * math.sin(t)))
    for k in range(6):
        (za, ya), (zb, yb) = arc[k], arc[k + 1]
        facing(p, [(front, ya, za), (front, yb, zb), (front, top, zb), (front, top, za)], (1, 0, 0), GREY)
        facing(p, [(front, ya, za), (back, ya, za), (back, yb, zb), (front, yb, zb)], (0, spring - (ya + yb) / 2, mid - (za + zb) / 2), DEEP)
    p.box((1.65, top + 0.175, -1.7), (3.3, 0.35, 4.0), PALE, low=DEEP, skip="zZX")
    p.box((3.05, top + 0.65, -1.7), (0.25, 0.6, 4.0), GREY, skip="zZb")
    p.lantern((2.7, 3.7, mid), 0.18, 0.22, 4, GLOW, band=DARK)
    facing(p, [(0.02, 0.3, -0.8), (0.02, 0.3, -3.2), (0.02, 2.6, -3.2), (0.02, 2.6, -0.8)], (1, 0, 0), GLOW, True)
    return p


def arcade_corner():
    """Closes a run of bays: a heavier pier from z 0 to 1 and the cornice turned back to the facade."""
    p = Part("arcade_corner", LIMITS["arcade_corner"])
    p.box((2.5, 2.5, 0.5), (1.0, 5.0, 1.0), GREY, skip="tbX")
    p.box((2.5, 0.34, 0.5), (1.2, 0.4, 1.0), DEEP, skip="bX")
    p.box((1.65, 5.175, 0.5), (3.3, 0.35, 1.0), PALE, low=DEEP, skip="X")
    p.box((3.05, 5.65, 0.5), (0.25, 0.6, 1.0), GREY, skip="b")
    p.lantern((3.2, 3.4, 0.5), 0.2, 0.26, 6, GLOW, band=DARK)
    return p


def moored_boat():
    """A 7 m launch moored along z, its waterline at y 0."""
    p = Part("moored_boat", LIMITS["moored_boat"])
    deck = [(1.2, 2.6), (1.1, -1.8), (0.55, -3.1), (0.0, -3.5), (-0.55, -3.1), (-1.1, -1.8), (-1.2, 2.6), (0.0, 2.8)]
    keel = [(x * 0.55, z * 0.85) for x, z in deck]
    rings = [[Vector((x, y, z)) for x, z in pts] for pts, y in ((keel, -0.5), (deck, 0.8))]
    loft(p, rings, PALE, top=GREY)
    rim = [[Vector((x, y, z)) for x, z in deck] for y in (0.8, 1.0)]
    loft(p, rim, DEEP)
    p.box((0, 1.6, 0.6), (1.4, 1.2, 2.2), PALE, top=GREY, skip="b")
    for side in (1, -1):
        facing(p, [(side * 0.71, 1.5, 1.4), (side * 0.71, 1.5, -0.2), (side * 0.71, 1.9, -0.2), (side * 0.71, 1.9, 1.4)], (side, 0, 0), DARK)
    beam(p, (0, 2.2, 0.0), (0, 6.8, 0.0), 0.1, GREY)
    beam(p, (0, 2.6, 0.0), (0, 2.6, 2.6), 0.08, GREY)
    p.box((0, 0.6, 3.0), (0.4, 0.8, 0.4), DARK, skip="b")
    return p


def jetty_10m():
    """Plank deck 2.2 m wide at x 0 to 2.2, piles into the water."""
    p = Part("jetty_10m", LIMITS["jetty_10m"])
    p.box((1.1, -1.1, -5), (2.2, 0.2, 10), PALE, low=DEEP, skip="zZb")
    for x in (0.1, 2.1):
        for z in (-1, -6):
            p.post(x, z, SEA_LEVEL, -0.9, DARK, 0.22)
    for z in (-2.5, -7.5):
        loft(p, [ring((1.9, z), 0.14, -1.0, 5), ring((1.9, z), 0.12, -0.55, 5)], DARK, top=DARK)
    return p


WHEEL_HUB = 17.0
WHEEL_RADIUS = 15.0


def ferris_stand():
    """A-frames either side of the wheel, which turns in the y-z plane."""
    p = Part("ferris_stand", LIMITS["ferris_stand"])
    for x in (-1.8, 1.8):
        for z in (-7.0, 7.0):
            beam(p, (x * 1.6, 0.14, z), (x, WHEEL_HUB, 0), 0.6, GREY)
        beam(p, (x * 1.3, 7.0, -4.2), (x * 1.3, 7.0, 4.2), 0.35, DEEP)
    beam(p, (-2.2, WHEEL_HUB, 0), (2.2, WHEEL_HUB, 0), 0.9, DARK)
    p.box((0, 0.5, 0), (7.0, 1.0, 17.0), DEEP, top=GREY, skip="b")
    p.box((4.0, 2.4, 9.0), (2.4, 2.8, 2.4), PALE, skip="b")
    facing(p, [(5.21, 1.6, 9.8), (5.21, 1.6, 8.2), (5.21, 2.8, 8.2), (5.21, 2.8, 9.8)], (1, 0, 0), GLOW, True)
    return p


def ferris_wheel():
    """Centred on the hub at y 0 so it can turn about x."""
    p = Part("ferris_wheel", LIMITS["ferris_wheel"])
    n, spokes = 24, 12

    def rim_point(i, x, r=WHEEL_RADIUS):
        a = math.tau * i / n
        return (x, r * math.sin(a), r * math.cos(a))

    for x in (-1.0, 1.0):
        for i in range(n):
            beam(p, rim_point(i, x), rim_point(i + 1, x), 0.35, PALE)
        for i in range(0, n, n // spokes):
            beam(p, (x * 0.6, 0, 0), rim_point(i, x, WHEEL_RADIUS - 0.2), 0.16, GREY)
    for i in range(0, n, 2):
        beam(p, rim_point(i, -1.0), rim_point(i, 1.0), 0.2, GREY)
    for i in range(0, n, 2):
        x, y, z = rim_point(i, 0.0)
        car = [ring((x, z), r, y - 1.6 + dy, 6) for r, dy in ((0.5, -0.75), (0.85, 0.0), (0.5, 0.75))]
        loft(p, car, [PALE, BAND], top=GREY, bottom=DEEP)
    return p


def cypress():
    """Wind-bent: the crown leans toward -x, away from the sea."""
    p = Part("cypress", LIMITS["cypress"])
    beam(p, (0, 0, 0), (-0.25, 1.4, 0), 0.3, DARK)
    shape = ((0.9, 1.2, 0.2), (1.3, 3.0, 0.6), (1.2, 5.0, 1.0), (0.8, 7.0, 1.5), (0.4, 8.6, 2.0))
    rings = [ring((-lean, 0), r, y, 7, turn=0.4 * k) for k, (r, y, lean) in enumerate(shape)]
    loft(p, rings, DEEP, bottom=DARK)
    cone(p, rings[-1], Vector((-2.6, 10.0, 0)), DEEP)
    return p


def fort_wall_10m():
    """Faces +x toward the road; 9 m of wall with five merlons."""
    p = Part("fort_wall_10m", LIMITS["fort_wall_10m"])
    facing(p, [(0, 0, 0), (0, 0, -10), (0, 9, -10), (0, 9, 0)], (1, 0, 0), [DEEP, DEEP, GREY, GREY])
    p.box((0.125, 6.2, -5), (0.25, 0.4, 10), PALE, skip="zZX")
    p.box((0.2, 0.6, -5), (0.4, 1.2, 10), DARK, skip="zZXb")
    facing(p, [(-2.5, 9, 0), (0, 9, 0), (0, 9, -10), (-2.5, 9, -10)], (0, 1, 0), GREY)
    for z in (-1, -3, -5, -7, -9):
        p.box((-0.35, 9.7, z), (0.7, 1.4, 1.2), GREY, top=PALE, skip="bX")
    return p


GATE_HALF, GATE_SPRING, GATE_RISE, GATE_TOP, GATE_DEEP = 9.5, 6.0, 3.0, 13.0, 6.0


def fort_gate():
    """The road runs through along z; the face toward an arriving rider is at z 0."""
    p = Part("fort_gate", LIMITS["fort_gate"])
    radius = (GATE_HALF ** 2 + GATE_RISE ** 2) / (2 * GATE_RISE)
    centre = GATE_SPRING + GATE_RISE - radius
    half_angle = math.asin(GATE_HALF / radius)
    arc = []
    for k in range(11):
        a = -half_angle + 2 * half_angle * k / 10
        arc.append((radius * math.sin(a), centre + radius * math.cos(a)))
    arc[0], arc[-1] = (-GATE_HALF, GATE_SPRING), (GATE_HALF, GATE_SPRING)
    edge = GATE_HALF + 1.0
    for z, out in ((0.0, 1), (-GATE_DEEP, -1)):
        quads = [[(xa, ya, z), (xb, yb, z), (xb, GATE_TOP, z), (xa, GATE_TOP, z)] for (xa, ya), (xb, yb) in zip(arc, arc[1:])]
        quads.append([(-edge, 0, z), (-GATE_HALF, 0, z), (-GATE_HALF, GATE_TOP, z), (-edge, GATE_TOP, z)])
        quads.append([(GATE_HALF, 0, z), (edge, 0, z), (edge, GATE_TOP, z), (GATE_HALF, GATE_TOP, z)])
        for q in quads:
            facing(p, q, (0, 0, out), GREY)
    for (xa, ya), (xb, yb) in zip(arc, arc[1:]):
        facing(p, [(xa, ya, 0), (xa, ya, -GATE_DEEP), (xb, yb, -GATE_DEEP), (xb, yb, 0)], (0, -1, 0), DEEP)
    for side in (-1, 1):
        x = side * GATE_HALF
        facing(p, [(x, 0, 0), (x, 0, -GATE_DEEP), (x, GATE_SPRING, -GATE_DEEP), (x, GATE_SPRING, 0)], (-side, 0, 0), DEEP)
    facing(p, [(-edge, GATE_TOP, 0), (edge, GATE_TOP, 0), (edge, GATE_TOP, -GATE_DEEP), (-edge, GATE_TOP, -GATE_DEEP)], (0, 1, 0), PALE)
    p.box((0, GATE_SPRING + GATE_RISE + 0.9, 0.12), (2 * edge, 0.4, 0.25), PALE, skip="ZxX")
    for k in range(9):
        x = -edge + 0.6 + k * (2 * edge - 1.2) / 8
        p.box((x, GATE_TOP + 0.7, -0.35), (1.2, 1.4, 0.7), GREY, top=PALE, skip="bZ")
    for side in (-1, 1):
        cx = side * (edge + 2.6)
        loft(p, [ring((cx, -3.0), 3.2, 0, 8, turn=math.pi / 8), ring((cx, -3.0), 3.0, 15.0, 8, turn=math.pi / 8)], GREY, top=PALE)
        for a in ring((cx, -3.0), 2.6, 0, 8, turn=math.pi / 8):
            p.box((a.x, 15.7, a.z), (1.0, 1.4, 1.0), GREY, top=PALE)
        p.lantern((side * (GATE_HALF + 0.5), 4.6, 0.6), 0.3, 0.35, 6, GLOW, band=DARK)
    return p


def battery_gun():
    """An old muzzle-loader on its carriage; the barrel points along -x."""
    p = Part("battery_gun", LIMITS["battery_gun"])
    tube(p, (0.9, 1.05, 0), (-2.3, 1.05, 0), 0.3, 0.2, 8, DARK, cap_col=DEEP)
    for z in (-0.38, 0.38):
        p.box((0.2, 0.75, z), (1.8, 0.7, 0.16), GREY, skip="b")
    p.box((0.4, 0.3, 0), (1.9, 0.2, 0.6), DEEP, skip="b")
    for z in (-0.55, 0.55):
        tube(p, (-0.2, 0.5, z - 0.07), (-0.2, 0.5, z + 0.07), 0.5, 0.5, 8, DEEP, cap_col=GREY)
    return p


def gantry_crane():
    """Legs straddle x -8 to 8 on the quay; the boom reaches out over the water at +x."""
    p = Part("gantry_crane", LIMITS["gantry_crane"])
    portal, boom_y, apex = 30.0, 36.0, 52.0
    for x in (-8.0, 8.0):
        for z in (-7.0, 7.0):
            beam(p, (x, 0, z), (x, portal, z), 1.0, GREY)
        beam(p, (x, 4, -7.0), (x, portal - 4, 7.0), 0.4, DEEP)
        beam(p, (x, portal - 4, -7.0), (x, 4, 7.0), 0.4, DEEP)
        beam(p, (x, portal, -7.0), (x, portal, 7.0), 1.2, PALE)
    for z in (-7.0, 7.0):
        beam(p, (-8.0, portal, z), (8.0, portal, z), 1.2, PALE)
        beam(p, (-8.0, portal, z), (0.0, apex, z * 0.4), 0.7, GREY)
        beam(p, (8.0, portal, z), (0.0, apex, z * 0.4), 0.7, GREY)
        beam(p, (0.0, apex, z * 0.4), (40.0, boom_y + 0.8, z * 0.4), 0.3, DEEP)
        beam(p, (0.0, apex, z * 0.4), (-18.0, boom_y + 0.8, z * 0.4), 0.3, DEEP)
    p.box((11.0, boom_y, 0), (62.0, 2.0, 3.2), PALE, low=GREY)
    p.box((-12.0, boom_y + 2.6, 0), (9.0, 3.2, 5.0), GREY, top=PALE, skip="b")
    p.box((20.0, boom_y - 1.6, 0), (3.0, 1.2, 3.6), DEEP, skip="t")
    for z in (-0.8, 0.8):
        beam(p, (20.0, boom_y - 2.2, z), (20.0, 12.0, z), 0.08, DARK)
    p.box((20.0, 11.5, 0), (2.6, 0.6, 12.0), DEEP)
    p.bead((0.0, apex + 0.5, 0), 0.4, 0.4, 4, BAND)
    p.bead((40.0, boom_y + 1.5, 0), 0.4, 0.4, 4, BAND)
    return p


def container():
    p = Part("container", LIMITS["container"])
    p.box((0, 1.3, 0), (2.44, 2.6, 12.2), GREY, top=PALE, skip="")
    return p


PIECES = (
    ("1", "Sea surface and shore band", (sea_chunk,)),
    ("2", "Seawall parapet and breakwater blocks", (seawall_10m, breakwater_block)),
    ("3", "Promenade lamps", (promenade_lamp,)),
    ("4", "Lighthouse", (lighthouse,)),
    ("5", "Plaza ad tower", (plaza_ad_tower,)),
    ("6", "Pier rail and pavilion", (pier_rail_10m, pier_pavilion)),
    ("7", "Arcade colonnade", (arcade_bay, arcade_corner)),
    ("8", "Moored boats and jetty", (moored_boat, jetty_10m)),
    ("9", "Ferris wheel", (ferris_stand, ferris_wheel)),
    ("10", "Wind-bent cypress", (cypress,)),
    ("11", "Fort wall, gate and battery guns", (fort_wall_10m, fort_gate, battery_gun)),
    ("12", "Harbour cranes and containers", (gantry_crane, container)),
)


def build_parts():
    parts = [make() for _, _, makers in PIECES for make in makers]
    over = [(p.name, p.triangles(), p.limit) for p in parts if p.triangles() > p.limit]
    if over:
        raise ValueError(f"Over the triangle budget: {over}")
    return parts


def metrics(parts, path):
    by_name = {p.name: p for p in parts}
    rows = {
        number: {
            "piece": title,
            "parts": {m.__name__: {"triangles": by_name[m.__name__].triangles(), "limit": by_name[m.__name__].limit, "glowTriangles": by_name[m.__name__].glow_triangles()} for m in makers},
        }
        for number, title, makers in PIECES
    }
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w") as out:
        json.dump(rows, out, indent=2)
        out.write("\n")
    return rows


if __name__ == "__main__":
    from common import REPO

    rows = metrics(build_parts(), os.path.join(REPO, "docs", "art", "breakwater-coast", "greybox.json"))
    print("COAST", json.dumps({n: {k: v["triangles"] for k, v in r["parts"].items()} for n, r in rows.items()}))
