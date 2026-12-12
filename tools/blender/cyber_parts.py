"""Shared mechanical kit for the three standalone cyber sport-bike studies."""
import math
import bpy
import bmesh
from mathutils import Vector
from common import B, MI, box, tube, lathe, ring_loft, finish, mirror, grip_at, peg_at, rx

SEAT=[(.00,[(0,.80),(.09,.80),(.122,.775),(.11,.72),(0,.715)]),
      (.20,[(0,.79),(.11,.79),(.143,.765),(.13,.71),(0,.705)]),
      (.40,[(0,.816),(.115,.812),(.145,.785),(.13,.715),(0,.71)]),
      (.45,[(0,.865),(.10,.86),(.13,.83),(.12,.75),(0,.745)]),
      (.53,[(0,.875),(.095,.87),(.125,.84),(.115,.76),(0,.75)])]
PEG_RADIUS = .017
# Where each bike seats its rider: the hip point's author z, then each grip's axis centre and each peg's top
# as (metres forward of the hip point, metres above it), from the posture report's per-mesh targets.
STATIONS = {
    "seraph": {"hip_z": .22, "grip": (.55, -.025), "peg": (.03, -.55)},
    "ghost": {"hip_z": .22, "grip": (.56, -.045), "peg": (.02, -.545)},
    "oni": {"hip_z": .22, "grip": (.60, -.005), "peg": (.06, -.545)},
}


def grip(style):
    station = STATIONS[style]
    return grip_at(SEAT, station["hip_z"], *station["grip"])


def peg(style):
    station = STATIONS[style]
    return peg_at(SEAT, station["hip_z"], *station["peg"], PEG_RADIUS, .14, .24)


def fork_z(y):
    """Author z of the fork tube's axis at height y."""
    return -.584 + (y - .55) / .42 * .172


def linear(hex_colour):
    values = [int(hex_colour[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in values)


def colours(body, accent):
    palette = dict(body=body, accent=accent, dark="202333", metal="8A9BAE", gold="E2AD57",
                   tyre="10121A", glass="122337", seat="171B28", plate="E4E9F0",
                   light_head="D0F7FF", light_tail="FF2756", light_ind="FFC34A")
    for name, colour in palette.items():
        mat = bpy.data.materials[name]
        col = linear(colour)
        mat.diffuse_color = (*col, 1)
        p = mat.node_tree.nodes.get("Principled BSDF")
        p.inputs["Base Color"].default_value = (*col, 1)
        p.inputs["Roughness"].default_value = 0.32 if name in ("body", "metal", "glass") else 0.65
        p.inputs["Metallic"].default_value = 0.55 if name in ("metal", "gold") else 0.0
        if name.startswith("light_"):
            p.inputs["Emission Color"].default_value = (*col, 1)
            p.inputs["Emission Strength"].default_value = 1.8
    return palette


def plate(bm, points, mat, thickness=0.012):
    positions=[B(*p) for p in points]
    normal=(positions[1]-positions[0]).cross(positions[2]-positions[0])
    centre=sum(positions,Vector())/len(positions)
    if normal.dot(centre-Vector((0,0,.55)))<0:positions.reverse()
    front = [bm.verts.new(p) for p in positions]
    face = bm.faces.new(front)
    face.material_index = MI[mat]
    normal = (front[1].co - front[0].co).cross(front[2].co - front[0].co).normalized()
    back = [bm.verts.new(v.co - normal * thickness) for v in front]
    f = bm.faces.new(list(reversed(back))); f.material_index = MI["dark"]
    for i in range(len(front)):
        j = (i + 1) % len(front)
        f = bm.faces.new((front[i], front[j], back[j], back[i])); f.material_index = MI[mat]


def mirrored(bm, points, mat, thickness=0.012):
    for s in (-1, 1):
        pts = [(s * x, y, z) for x, y, z in points]
        plate(bm,pts,mat,thickness)


def stripe(bm, pts, mat="accent", width=0.005):
    tube(bm, pts, [width], mat, n=4, cap=True)


def wheel(name, radius, width, z, style):
    bm = bmesh.new()
    rim = 0.212
    profile = []
    for i in range(9):
        angle = math.radians(-92 + 184 * i / 8)
        profile.append((rim + (radius - rim) * max(0, math.cos(angle)) ** 0.58, width * 0.5 * math.sin(angle)))
    lathe(bm, (0, radius, z), profile, "tyre", steps=48)
    edge = .50 * width
    lathe(bm, (0, radius, z), [
        (rim+.001,-edge), (rim+.001,edge), (rim-.008,edge),
        (rim-.018,width*.42), (rim-.025,width*.15),
        (rim-.025,-width*.15), (rim-.018,-width*.42), (rim-.008,-edge)
    ], lambda i: "accent" if i in (1,7) else "dark", steps=40, closed=True)
    if style == "oni":
        for side in (-1,1):
            x=side*width*.30
            for j in range(5):
                a=j*math.tau/5
                verts=[(x,radius+r*math.cos(a+t),z+r*math.sin(a+t)) for r,t in [(.043,-.35),(.19,-.25),(.195,.18),(.1,.48)]]
                plate(bm,verts,"dark",.012)
    else:
        spokes=5 if style=="seraph" else 6
        for j in range(spokes):
            for split in (-1,1):
                a=j*math.tau/spokes + split*.04
                tube(bm,[(0,radius+.043*math.cos(a),z+.043*math.sin(a)),
                    (0,radius+.12*math.cos(a+.10+split*.035),z+.12*math.sin(a+.10+split*.035)),
                    (0,radius+.197*math.cos(a+split*.13),z+.197*math.sin(a+split*.13))],
                    [(.009,.018)],"metal" if style=="seraph" else "accent",n=5,up=(1,0,0))
    lathe(bm,(0,radius,z),[(0,-width*.62),(.046,-width*.62),(.046,width*.62),(0,width*.62)],"metal",steps=16)
    for side in ([-1,1] if name=="wheel_f" else [-1]):
        x=side*(width*.55+.008)
        outer=.153 if name=="wheel_f" else .115
        lathe(bm,(x,radius,z),[(outer-.034,-.002),(outer,-.002),(outer,.002),(outer-.034,.002)],"metal",steps=40,closed=True)
        for j in range(10):
            a=j*math.tau/10
            p=(x,radius+(outer-.017)*math.cos(a),z+(outer-.017)*math.sin(a))
            lathe(bm,p,[(.004,side*.0017),(.004,side*.0035),(0,side*.0035)],"dark",steps=5)
        for j in range(5):
            a=j*math.tau/5
            tube(bm,[(x,radius+.04*math.cos(a),z+.04*math.sin(a)),
                (x,radius+(outer-.03)*math.cos(a+.16),z+(outer-.03)*math.sin(a+.16))],
                [(.009,.004)],"dark",n=4,up=(1,0,0))
    return finish(name,bm,angle=40)


def risers(style):
    """The bar clamps and the rearset hangers, kept out of the bevel. A clamp's lower end faces the road, so it has no cap."""
    bm=bmesh.new()
    for s in (-1,1):
        clamp=grip(style)[0][1]+.002
        rings=tube(bm,[(s*.105,clamp-.02,fork_z(clamp-.02)),(s*.105,clamp+.02,fork_z(clamp+.02))],[.037],"dark",n=6,cap=False)
        bm.faces.new(rings[-1]).material_index=MI["dark"]
        rest=peg(style)
        tube(bm,[(s*.13,.40,.12),(s*.13,rest[0][1]+.012,rest[0][2]-.012)],[(.006,.022)],"dark",n=4,cap=False)
    return finish("risers",bm,angle=35)


def chassis(bm,style):
    mirrored(bm, [(.071,.606,-.725),(.084,.589,-.574),(.105,.384,-.628),
                  (.108,.392,-.659),(.085,.552,-.669)], "body", .014)
    for y in (.707, .927):
        box(bm, (0,y,fork_z(y)), (.276,.026,.073), "dark", rx(-22))
    box(bm, (0,.955,-.491), (.138,.067,.032), "dark", rx(-31))
    box(bm, (0,.962,-.477), (.114,.039,.005), "accent", rx(-31))

    # Forward-canted cylinders with cooling fins and two stepped side covers.
    box(bm, (0,.435,-.066), (.262,.208,.264), "dark", rx(-8))
    box(bm, (0,.558,-.209), (.259,.248,.179), "tyre", rx(-27))
    box(bm, (0,.667,-.263), (.304,.071,.210), "dark", rx(-27))
    for i in range(5):
        box(bm, (0,.520+i*.023,-.190-i*.012),
            (.298-i*.003,.009,.197), "metal", rx(-27))
    lathe(bm, (0,.416,-.041), [(0,-.157),(.098,-.157),(.114,-.130),
          (.114,.130),(.098,.157),(0,.157)], "dark", steps=18)
    lathe(bm, (0,.403,.092), [(0,-.114),(.082,-.114),(.091,-.090),
          (.091,.090),(.082,.114),(0,.114)], "dark", steps=12)
    tube(bm, [(0,.414,.328),(0,.700,.227)], [.028], "metal", n=8)
    for i in range(6):
        y = .474 + .027*i
        z = .307 - .0095*i
        tube(bm, [(0,y,z),(0,y+.013,z-.0046)], [.048], "dark", n=8)
    for side in (-1, 1):
        for y, z, radius, steps in [(.416,-.041,.086,16),(.402,-.184,.045,10)]:
            lathe(bm, (0,y,z), [(0,side*.125),(radius,side*.125),(radius,side*.162),
                  (radius*.88,side*.170),(radius*.76,side*.170),(radius*.73,side*.167),
                  (0,side*.167)], lambda i: "metal" if i in (2,3) else "dark", steps=steps)
        for i in range(6):
            a = (i+.5)*math.tau/6
            tube(bm, [(side*x,.416+.094*math.cos(a),-.041+.094*math.sin(a))
                      for x in (.152,.162)], [.006], "plate", n=5)

        # Every diagonal shares an endpoint with a rail or the swingarm pivot.
        head = (side*.112,.799,-.408)
        knee = (side*.174,.638,.072)
        pivot = (side*.143,.393,.134)
        brace = (side*.158,.574,-.109)
        rear = (side*.126,.721,.427)
        stay = (side*.135,.550,.274)
        for start, stop, radius in [
            (head,knee,.018), (knee,rear,.016), (knee,pivot,.017),
            (head,brace,.013), (brace,pivot,.016), (brace,knee,.012),
            (rear,pivot,.014), (knee,stay,.011),
        ]:
            tube(bm, [start,stop], [radius], "metal", n=6)
        for x,y,z in (knee,pivot,brace):
            tube(bm, [(x+side*dx,y,z) for dx in (-.022,.021)], [.024], "metal", n=8)
            tube(bm, [(x+side*dx,y,z) for dx in (.018,.025)], [.013], "tyre", n=6)
        tube(bm, [(side*.123,.393,.134),(side*.131,.382,.354),
                  (side*.131,.306,.691)], [(.030,.051),(.029,.074),(.024,.033)],
             "metal", n=6)
        tube(bm, [(side*.105,.306,.690),(side*.163,.306,.690)], [.021], "dark", n=8)
        tube(bm, [(side*.131,.395,.137),(side*.163,.337,.200)], [.017], "metal", n=5)
        tube(bm, [(side*.076,.569,-.295),(side*.077,.472,-.343),
                  (side*.066,.345,-.327),(side*.052,.256,-.207),
                  (side*.041,.207,-.016)], [.022], "metal", n=7)

    tube(bm, [(-.130,.401,.340),(.130,.401,.340)], [.037], "dark", n=8)
    # Chain on the right, rear disk on the left.
    lathe(bm, (.109,.306,.69), [(.052,-.004),(.094,-.004),(.094,.004),(.052,.004)],
          "dark", steps=18, closed=True)
    for i in range(5):
        a = i*math.tau/5
        tube(bm, [(.109,.306+r*math.cos(a),.690+r*math.sin(a))
                  for r in (.023,.067)], [(.004,.010)], "dark", n=4, up=(1,0,0))
    for direction in (-1, 1):
        tube(bm, [(.114,.306+direction*.094,.690),(.114,.365+direction*.047,.135)],
             [(.005,.007)], "gold", n=4)
    tube(bm, [(0,.207,-.048),(-.096,.197,.081),(-.177,.198,.150)],
         [.053,.040,.032], "metal", n=8)
    if style == "oni":
        for lift in (0, .130):
            tube(bm,[(-.16,.20+lift*.08,.145),(-.190,.245+lift,.34),(-.229,.385+lift,.671)],[.026,.054,.058],"dark",n=10)
            tube(bm,[(-.228,.382+lift,.663),(-.231,.403+lift,.711)],[.059,.053],"metal",n=10)
            tube(bm,[(-.230,.399+lift,.704),(-.232,.407+lift,.716)],[.042],"tyre",n=10)
        return
    if style == "seraph":
        tube(bm,[(-.16,.20,.14),(-.18,.205,.236),(-.195,.242,.380)],[.03,(.081,.051),(.073,.047)],"metal",n=6)
        tube(bm,[(-.192,.239,.373),(-.197,.246,.389)],[(.061,.036)],"tyre",n=6)
        return
    tube(bm, [(-.166,.197,.135),(-.185,.207,.206),(-.199,.275,.389),
              (-.201,.286,.414)], [.035,.054,.063,.051], "dark", n=8)
    tube(bm, [(-.198,.272,.383),(-.201,.286,.418),(-.202,.289,.426)],
         [.064,.055,.048], "metal", n=8)
    tube(bm, [(-.202,.287,.422),(-.203,.291,.431)], [.039], "tyre", n=8)
    plate(bm, [(-.245,.243,.217),(-.258,.313,.375),(-.259,.266,.394),
               (-.236,.196,.206)], "metal", .014)


def mechanics(style):
    bm=bmesh.new()
    for s in (-1,1):
        tube(bm,[(s*.105,.293,-.69),(s*.105,.58,-.572)],[.023],"metal",n=12)
        tube(bm,[(s*.105,.55,-.584),(s*.105,.97,-.412)],[.031],"gold" if style!="oni" else "metal",n=12)
        bar=grip(style);clamp=bar[0][1]+.002
        tube(bm,[(s*.105,clamp,fork_z(clamp)),(s*.19,clamp,(fork_z(clamp)+bar[0][2])/2),mirror(bar[0],s)],[.013],"dark",n=8)
        tube(bm,[mirror(p,s) for p in bar],[.021],"seat",n=10)
        tube(bm,[mirror(bar[0],s),(s*.25,bar[0][1]-.025,bar[0][2]-.035),(s*.36,bar[1][1]-.04,bar[1][2]-.035)],[.006],"metal",n=6)
        rest=peg(style)
        tube(bm,[mirror(p,s) for p in rest],[PEG_RADIUS],"metal",n=8)
        box(bm,(s*.092,.335,-.566),(.052,.095,.058),"gold")
        tube(bm,[(s*.105,.355,-.664),(s*.092,.35,-.58)],[.013],"dark",n=6)
    chassis(bm,style)
    return finish("mechanical_kit", bm, angle=36)


def fender(style):
    bm=bmesh.new()
    sections=[]
    for z in (-.98,-.91,-.82,-.70,-.58,-.49,-.44):
        y=.293+math.sqrt(max(0,.323**2-(z+.69)**2))
        sections.append((z,[(0,y+.016),(.045,y+.012),(.068,y-.01),(.072,y-.052),(0,y-.025)]))
    ring_loft(bm,sections,"body" if style!="oni" else "accent",seg_mat=lambda j:"dark" if j>=3 else ("body" if style!="oni" else "accent"))
    return finish("fender",bm,bevel=.001)
