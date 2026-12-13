"""Build track leathers and hard parts around the MPFB game skeleton."""

import math

import bmesh
from mathutils import Vector
from mathutils.kdtree import KDTree

from common import MI, finish, materials


def make_human(macro):
    from bl_ext.blender_org.mpfb.services.humanservice import HumanService
    from bl_ext.blender_org.mpfb.services.targetservice import TargetService

    shape = TargetService.get_default_macro_info_dict()
    shape.update(macro)
    human = HumanService.create_human(scale=0.1, feet_on_ground=True, macro_detail_dict=shape)
    HumanService.add_builtin_rig(human, "game_engine", import_weights=True)
    return human, human.find_armature()


def thicken(human):
    cloth = human.modifiers.new("Leather", "DISPLACE")
    cloth.strength = 0.015
    cloth.mid_level = 0
    soften = human.modifiers.new("Fold edges", "SMOOTH")
    soften.factor = 0.7
    soften.iterations = 5


def balance_weights(mesh, groups):
    """Blend left/right influences only at matching seam points on the symmetric suit."""
    weights = mesh.verts.layers.deform.active
    mirror = {}
    for group in groups:
        name = group.name
        if name.endswith(("_l", "_r")):
            other = name[:-1] + ("l" if name.endswith("_r") else "r")
            mirror[group.index] = groups[other].index
        else:
            mirror[group.index] = group.index
    mesh.verts.ensure_lookup_table()
    mesh.verts.index_update()
    tree = KDTree(len(mesh.verts))
    for v in mesh.verts:
        tree.insert(v.co, v.index)
    tree.balance()
    for v in mesh.verts:
        if v.co.x < 0.0001:
            continue
        x, y, z = v.co
        _, other, gap = tree.find((-x, y, z))
        if gap > 0.001:
            continue
        left = v[weights]
        right = mesh.verts[other][weights]
        for index in sorted(set(left.keys()) | {mirror[n] for n in right.keys()}):
            share = (left.get(index, 0) + right.get(mirror[index], 0)) * 0.5
            left[index] = share
            right[mirror[index]] = share


def tailor(human, arm):
    mesh = human.data
    mesh.materials.clear()
    for material in materials():
        mesh.materials.append(material)
    bones = arm.data.bones
    hip = bones["pelvis"].head_local
    shoulder = bones["upperarm_l"].head_local
    elbow = bones["lowerarm_l"].head_local
    wrist = bones["hand_l"].head_local
    knee = bones["calf_l"].head_local
    ankle = bones["foot_l"].head_local
    upper = shoulder.z - hip.z
    shin = knee.z - ankle.z
    forearm = wrist - elbow
    sleeve = forearm.normalized()
    b = bmesh.new()
    b.from_mesh(mesh)

    # Only the neck enters the shell. Cut below the ears and close the collar.
    def truncate(level, sign):
        cut = bmesh.ops.bisect_plane(
            b,
            geom=b.verts[:] + b.edges[:] + b.faces[:],
            plane_co=(0, 0, level),
            plane_no=(0, 0, sign),
            clear_outer=True,
            dist=1e-6,
        )
        return [
            e for e in cut["geom_cut"] if isinstance(e, bmesh.types.BMEdge) and e.is_valid and e.is_boundary
        ]

    rim = truncate(bones["neck_01"].head_local.z + 0.016, 1)
    collar = bmesh.ops.extrude_edge_only(b, edges=rim)["geom"]
    for v in collar:
        if isinstance(v, bmesh.types.BMVert):
            v.co.z += 0.086
            v.co.y -= 0.021
            v.co.x *= 0.85
    bmesh.ops.holes_fill(b, edges=[e for e in b.edges if e.is_boundary], sides=0)
    cuffs = truncate(ankle.z + 0.015, -1)
    bmesh.ops.holes_fill(b, edges=cuffs, sides=0)
    bmesh.ops.recalc_face_normals(b, faces=b.faces[:])

    # Split only the panels touched by each seam. The new vertices inherit the skin weights.
    def seam(point, normal, inside):
        faces = [face for face in b.faces if inside(face.calc_center_median())]
        edges = dict.fromkeys(e for f in faces for e in f.edges)
        verts = dict.fromkeys(v for e in edges for v in e.verts)
        bmesh.ops.bisect_plane(
            b, geom=list(verts) + list(edges) + faces, plane_co=point, plane_no=normal, dist=0.0001
        )

    waist = hip.z + 0.078 * upper
    for z in (waist, waist + 0.042 * upper, hip.z + 0.21 * upper):
        seam((0, 0, z), (0, 0, 1), lambda p: abs(p.x) < 0.25)
    for z in (ankle.z + 0.58 * shin, ankle.z + 0.66 * shin, knee.z + 0.23 * shin):
        seam((0, 0, z), (0, 0, 1), lambda p: p.z < hip.z)
    for x in (-0.098, -0.009, 0, 0.009, 0.098):
        seam((x, 0, 0), (1, 0, 0), lambda p: waist < p.z < shoulder.z + 0.09)
    shoulder_end = shoulder.x * 0.9
    collar_line = shoulder.z + 0.048
    seam((0, 0, collar_line), (0, 0, 1), lambda p: p.z > shoulder.z)
    seam((0, 0, hip.z - 0.04), (0, 0, 1), lambda p: p.z < hip.z)
    for side in (-1, 1):
        seam((side * (knee.x - 0.04), 0, 0), (1, 0, 0), lambda p: knee.z < p.z < hip.z)
        seam((side * shoulder_end, 0, 0), (1, 0, 0), lambda p: p.z > hip.z + 0.45 * upper)
        for level in (0.58, 0.62, 0.78, 0.82):
            seam(
                (0, 0, hip.z + upper * level),
                (-0.72 * side, 0, 1),
                lambda p: -0.012 < p.x * side < shoulder.x + 0.055 and p.z > hip.z + 0.48 * upper,
            )
        for level in (0.34, 0.39, 0.46):
            seam(
                (0, 0, hip.z - upper * level),
                (0.45 * side, 0, 1),
                lambda p: p.x * side > 0 and knee.z < p.z < hip.z,
            )
        for level in (0.36, 0.42, 0.52):
            point = shoulder.lerp(elbow, level)
            axis = elbow - shoulder
            seam(
                (side * point.x, point.y, point.z),
                (side * axis.x, axis.y, axis.z),
                lambda p: p.x * side > shoulder.x * 0.8 and p.z > elbow.z,
            )
        for fraction in (0.18, 0.65, 0.75):
            point = elbow.lerp(wrist, fraction)
            seam(
                (side * point.x, point.y, point.z),
                (side * sleeve.x, sleeve.y, sleeve.z),
                lambda p: p.x * side > shoulder.x,
            )
    bmesh.ops.remove_doubles(b, verts=b.verts[:], dist=0.00004)
    bmesh.ops.dissolve_degenerate(b, dist=0.00008, edges=b.edges[:])
    bmesh.ops.triangulate(b, faces=[f for f in b.faces if len(f.verts) > 4])
    # The collar extrusion visits edges in a different order between Blender processes.
    b.verts.index_update()
    for index, face in enumerate(sorted(b.faces, key=lambda f: sorted(v.index for v in f.verts))):
        face.index = index
    b.faces.sort()
    balance_weights(b, human.vertex_groups)
    b.to_mesh(mesh)
    b.free()
    mesh.update()

    names = {group.index: group.name for group in human.vertex_groups}

    owners = [names[max(vertex.groups, key=lambda g: g.weight).group] for vertex in mesh.vertices]

    def panel(face):
        p = face.center
        x = abs(p.x)
        votes = [owners[i] for i in face.vertices]
        bone = max(votes, key=votes.count)
        if bone.startswith(("hand", "index", "thumb", "middle", "pinky", "ring")):
            return "glove"
        if bone.startswith("lowerarm"):
            reach = (Vector((x, p.y, p.z)) - elbow).dot(sleeve) / forearm.length
            if reach > 0.75:
                return "glove"
            if reach > 0.65:
                return "helmet"
            if reach > 0.18:
                return "suit" if p.y > elbow.y - 0.155 else "suit2"
            return "armour"
        if x > shoulder_end and bone.startswith("upperarm"):
            arm = elbow - shoulder
            t = (Vector((x, p.y, p.z)) - shoulder).dot(arm) / arm.length_squared
            if 0.36 < t < 0.42:
                return "dark"
            if 0.42 < t < 0.52:
                return "plate"
            return "suit" if t < 0.8 else "armour"
        if bone.startswith(("foot", "ball", "calf", "thigh", "pelvis")):
            h = (p.z - ankle.z) / shin
            if h < 0.58:
                return "boot"
            if h < 0.66:
                return "suit"
            if h < 1.23:
                return "armour" if x > knee.x else "suit2"
            slash = (hip.z - p.z - 0.45 * x) / upper
            if 0.34 < slash < 0.39:
                return "dark"
            if 0.39 < slash < 0.46:
                return "helmet"
            if p.z < hip.z - 0.04:
                return "suit" if x > knee.x - 0.04 else "suit2"
        if p.z < waist:
            return "suit2"
        if p.z < waist + 0.042 * upper:
            return "suit"
        if p.z < hip.z + 0.21 * upper:
            return "dark"
        if p.z > collar_line:
            return "dark"
        if x > shoulder_end:
            return "suit"
        line = (p.z - hip.z - 0.72 * x) / upper
        if 0.62 < line < 0.78:
            return "helmet" if p.y > 0 else "plate"
        if 0.58 < line < 0.82:
            return "dark"
        if line > 0.82:
            return "suit"
        if x < 0.009 and p.y < 0:
            return "dark"
        return "suit" if x > 0.098 else "suit2"

    for face in mesh.polygons:
        face.material_index = MI[panel(face)]
        face.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(60))


def join_rings(mesh, rings, surface, bottom="dark", top="dark"):
    count = len(rings[0])
    for row, (a, b) in enumerate(zip(rings, rings[1:])):
        for i in range(count):
            j = (i + 1) % count
            face = mesh.faces.new((a[i], a[j], b[j], b[i]))
            face.material_index = MI[surface(row, i)]
    for ring, mat in ((rings[0], bottom), (rings[-1], top)):
        mesh.faces.new(ring).material_index = MI[mat]


def shell(name, mesh, angle=38):
    bmesh.ops.recalc_face_normals(mesh, faces=mesh.faces[:])
    bmesh.ops.triangulate(mesh, faces=[f for f in mesh.faces if len(f.verts) > 4])
    return finish(name, mesh, angle=angle)


def shield_pivot(mesh, centre, side, scale):
    rings = []
    for x, r in ((0.126, 0.021), (0.145, 0.022), (0.149, 0.018), (0.150, 0.011), (0.153, 0.008)):
        rings.append(
            [
                mesh.verts.new(
                    centre + scale * Vector((side * x, -0.016 + r * math.cos(a), 0.013 + r * math.sin(a)))
                )
                for a in [i * math.tau / 12 for i in range(12)]
            ]
        )
    join_rings(mesh, rings, lambda row, _: ("dark", "metal", "visor", "metal")[row], top="dark")


def helmet(arm, style):
    head = arm.data.bones["head"]
    scale = {"a": 1, "b": 0.96, "c": 1.035}[style]
    centre = head.head_local.lerp(head.tail_local, 0.5) + Vector((0, -0.031, 0.011))
    mesh = bmesh.new()
    # The profile runs from the chin seal to the crown. The rear edge rises above the neck.
    profile = [
        (-0.132, 0.086, 0.155, 0.081, 0.040),
        (-0.120, 0.109, 0.170, 0.111, 0.034),
        (-0.105, 0.121, 0.179, 0.122, 0.032),
        (-0.072, 0.130, 0.166, 0.131, 0.035),
        (-0.047, 0.135, 0.151, 0.133, 0.032),
        (-0.038, 0.137, 0.156, 0.138, 0.026),
        (-0.028, 0.139, 0.157, 0.142, 0.018),
        (0.014, 0.143, 0.157, 0.153, 0.004),
        (0.045, 0.141, 0.148, 0.158, -0.007),
        (0.054, 0.141, 0.143, 0.160, -0.008),
        (0.064, 0.140, 0.140, 0.164, -0.009),
        (0.074, 0.137, 0.139, 0.156, -0.010),
        (0.104, 0.122, 0.120, 0.137, -0.007),
        (0.132, 0.090, 0.085, 0.105, -0.004),
        (0.148, 0.053, 0.047, 0.066, 0.000),
        (0.154, 0.024, 0.020, 0.029, 0.000),
    ]
    angles = [0, 7, 14, 22, 32, 46, 60, 74, 83, 94, 106, 120, 136, 150, 160, 168, 174, 180]
    angles += [360 - a for a in reversed(angles[1:-1])]
    rings = []
    for row, (z, width, forward, back, rise) in enumerate(profile):
        ring = []
        for degrees in angles:
            a = math.radians(degrees)
            arc = math.cos(a)
            x = width * math.sin(a)
            y = -(forward if arc > 0 else back) * arc
            height = z + rise * (0.5 - 0.5 * arc)
            if 4 <= row <= 10 and arc > 0:
                height += (0.034 if row < 7 else -0.012) * (1 - arc) ** 2
            if row in (9, 10) and arc < -0.48:
                y += (0.025 if style != "b" else 0.012) * (-arc - 0.48)
            if row in (2, 3) and arc > 0.84:
                y -= 0.006 * (arc - 0.84) / 0.16
            if style == "c":
                if row in (2, 3, 4):
                    x *= 1.035
                if row in (9, 10):
                    y -= 0.018 * max(0, arc)
            if style == "b" and row in (5, 6, 7):
                x *= 0.976
            ring.append(mesh.verts.new(centre + Vector((x, y, height)) * scale))
        rings.append(ring)

    def surface(row, column):
        i = min(column, len(angles) - 1 - column)
        if row == 0:
            return "dark"
        if row in (1, 2, 3) and i < 2:
            return ("dark", "visor", "dark")[row - 1]
        if row == 1 and 3 <= i <= 12:
            return "helmet2"
        if 4 <= row <= 9 and i <= 8:
            if row in (4, 9) or i == 8:
                return "glove"
            if row == 8 and 2 <= i < 7:
                return "metal" if i >= 4 else "glass"
            return "visor"
        if i >= 10 and row == 9:
            return "dark"
        if row in (10, 11) and 2 <= i <= 3:
            return "glass"
        if row in (11, 12) and 10 <= i <= 12:
            return "dark"
        if style == "b" and row in (5, 6, 7, 8) and i in (11, 12):
            return "helmet2" if i == 11 else "glove"
        if style == "c" and row in (6, 7) and i >= 10:
            return "helmet2" if i < 12 else "dark"
        if style == "a" and row in (6, 7) and 10 <= i <= 14:
            return "helmet2" if row == 6 else "dark"
        if row == 8 and i in (12, 13):
            return "visor"
        if style == "c" and row in (2, 10, 11) and 4 <= i < 15:
            return "dark"
        if style == "b" and row >= 12 and i in (3, 12):
            return "plate"
        if i in (0, 16):
            return "helmet2" if style != "b" else "dark"
        if i in (1, 15):
            return "dark" if style != "b" else "helmet2"
        if row in (3, 4) and 9 < i < 15:
            return "dark" if row == 3 else "plate"
        if 3 <= i <= 5 and row == 2:
            return "dark"
        return "helmet"

    join_rings(mesh, rings, surface, top="helmet2")
    for side in (-1, 1):
        shield_pivot(mesh, centre, side, scale)
    return shell("helmet", mesh, 32)


def slider(name, centre, normal, down, width, height, panel, trim):
    """A hard slider with a rolled edge, recessed stripe and faceted face."""
    outward = Vector(normal).normalized()
    lateral = outward.cross(down).normalized()
    along = lateral.cross(outward)
    outline = (
        (-0.53, -1),
        (0.53, -1),
        (1, -0.54),
        (0.94, 0.36),
        (0.57, 0.83),
        (0, 1),
        (-0.57, 0.83),
        (-0.94, 0.36),
        (-1, -0.54),
    )
    mesh = bmesh.new()
    rings = []
    for span, lift in (
        (0.85, -0.038),
        (1, -0.010),
        (0.94, 0.003),
        (0.79, 0.011),
        (0.70, 0.012),
        (0.56, 0.017),
        (0.32, 0.020),
    ):
        rings.append(
            [
                mesh.verts.new(
                    centre
                    + outward * lift
                    + span
                    * (lateral * (width * x) + along * (height * y) - outward * (0.012 * y * y + 0.006 * x * x))
                )
                for x, y in outline
            ]
        )
    zones = ("glove", "armour", panel, "dark", trim, panel)
    join_rings(mesh, rings, lambda row, i: zones[row], top=panel)
    return shell(name, mesh, 28)


def boot(arm, suffix, side):
    foot = arm.data.bones["foot" + suffix]
    ball = arm.data.bones["ball" + suffix].head_local
    ankle = foot.head_local
    unit = ankle.z / 0.074
    mesh = bmesh.new()
    rings = []
    # Fore-aft distance in sole lengths, half width, tread lift and instep height.
    for travel, width, base, h in [
        (-0.53, 0.034, 0.009, 0.076),
        (-0.47, 0.049, 0, 0.126),
        (-0.24, 0.057, 0, 0.147),
        (0.06, 0.059, 0, 0.153),
        (0.38, 0.057, 0.004, 0.126),
        (0.62, 0.057, 0.002, 0.088),
        (0.93, 0.064, 0, 0.069),
        (1.13, 0.063, 0, 0.062),
        (1.44, 0.053, 0.008, 0.052),
        (1.57, 0.034, 0.016, 0.042),
    ]:
        x, y, _ = ankle.lerp(ball, travel)
        cross = [
            (0, 0),
            (0.76, 0),
            (0.96, 0.045),
            (1, 0.15),
            (1, 0.22),
            (0.92, 0.59),
            (0.72, 0.88),
            (0, 1),
            (-0.72, 0.88),
            (-0.92, 0.59),
            (-1, 0.22),
            (-1, 0.15),
            (-0.96, 0.045),
            (-0.76, 0),
        ]
        rings.append(
            [mesh.verts.new((x + side * unit * width * u, y, unit * (base + (h - base) * v))) for u, v in cross]
        )

    def leather(row, face):
        layer = min(face, 13 - face)
        if layer < 3:
            return "tyre"
        if layer == 3:
            return "metal" if row >= 6 else "armour"
        if row in (1, 4) and layer > 4:
            return "suit"
        if row >= 7 and face == 4:
            return "metal"
        if row >= 6 or row <= 1:
            return "armour"
        return "boot"

    join_rings(mesh, rings, leather, bottom="armour", top="armour")
    shoe = shell("shoe" + suffix, mesh, 29)
    heel = shoe.vertex_groups.new(name="foot" + suffix)
    toe = shoe.vertex_groups.new(name="ball" + suffix)
    for vertex in shoe.data.vertices:
        along = (vertex.co.y - ankle.y) / (ball.y - ankle.y)
        flex = max(0, min(1, (along - 0.82) / 0.45))
        if flex < 1:
            heel.add([vertex.index], 1 - flex, "REPLACE")
        if flex > 0:
            toe.add([vertex.index], flex, "REPLACE")
    return shoe


def collar(arm, scale):
    centre = arm.data.bones["neck_01"].head_local
    mesh = bmesh.new()
    rings = []
    for z, radius in (
        (-0.059, 0.086),
        (-0.028, 0.119),
        (-0.007, 0.105),
        (0.016, 0.108),
        (0.032, 0.102),
        (0.056, 0.085),
    ):
        ring = []
        for i in range(20):
            a = math.tau * i / 20
            x = math.sin(a) * radius
            y = -math.cos(a) * radius * 0.92
            ring.append(mesh.verts.new(centre + Vector((x, y - z * 0.34, z + y * 0.16)) * scale))
        rings.append(ring)
    bands = ("dark", "armour", "suit", "armour", "glove")
    join_rings(mesh, rings, lambda row, i: "metal" if i in (0, 19) and 1 <= row <= 3 else bands[row])
    return shell("collar", mesh, 32)


def equipment(arm, style):
    bones = arm.data.bones
    scale = {"a": 1, "b": 0.87, "c": 1.08}[style]
    yield helmet(arm, style), "head"
    yield collar(arm, scale), "neck_01"
    for suffix, side in (("_l", 1), ("_r", -1)):
        shoulder = bones["upperarm" + suffix].head_local
        elbow = bones["lowerarm" + suffix].head_local
        knee = bones["calf" + suffix].head_local
        ankle = bones["foot" + suffix].head_local
        wrist = bones["hand" + suffix].head_local
        upper = (elbow - shoulder).normalized()
        lower = (wrist - elbow).normalized()
        shin = (ankle - knee).normalized()

        yield boot(arm, suffix, side), None

        outside = Vector((-side * upper.z, 0.04, abs(upper.x))).normalized()
        cap = shoulder + scale * (outside * 0.071 + upper * 0.047)
        yield (
            slider(
                "shoulder" + suffix,
                cap,
                outside,
                upper,
                0.081 * scale,
                0.099 * scale,
                "plate" if style != "c" else "metal",
                "helmet",
            ),
            "upperarm" + suffix,
        )

        outside = Vector((side * 0.84, 0.58, 0.04)).normalized()
        pad = elbow + scale * (outside * 0.046 + lower * 0.036)
        yield (
            slider("elbow" + suffix, pad, outside, lower, 0.049 * scale, 0.079 * scale, "armour", "metal"),
            "lowerarm" + suffix,
        )

        outside = Vector((side * 0.62, -0.79, 0.02)).normalized()
        slider_at = knee + scale * (outside * 0.069 + shin * 0.012)
        yield (
            slider("knee" + suffix, slider_at, outside, shin, 0.058 * scale, 0.076 * scale, "armour", "plate"),
            "calf" + suffix,
        )

        front = Vector((side * 0.17, -1, 0.03)).normalized()
        shank = ankle.lerp(knee, 0.348) + front * (0.061 * scale)
        yield (
            slider("boot" + suffix, shank, front, shin, 0.047 * scale, 0.096 * scale, "suit2", "suit"),
            "calf" + suffix,
        )

    # Back protector with a raised centre ridge and a chevron that folds around it.
    mesh = bmesh.new()
    top = bones["upperarm_l"].head_local.z
    back = bones["spine_03"].tail_local.y + 0.054 * scale
    rings = []
    for z, width, depth, slope in [
        (-0.287, 0.038, 0.012, 0.005),
        (-0.239, 0.065, 0.029, 0.014),
        (-0.200, 0.072, 0.036, 0.021),
        (-0.183, 0.075, 0.040, 0.024),
        (-0.162, 0.082, 0.046, 0.046),
        (-0.150, 0.087, 0.047, 0.056),
        (-0.065, 0.102, 0.052, 0.056),
        (-0.047, 0.098, 0.049, 0.050),
        (0.013, 0.064, 0.022, 0.012),
    ]:
        section = [
            (-width, -0.045, 0),
            (-width, 0.002, slope),
            (-width * 0.68, depth * 0.76, slope * 0.72),
            (0, depth, 0),
            (width * 0.68, depth * 0.76, slope * 0.72),
            (width, 0.002, slope),
            (width, -0.045, 0),
            (0, -0.054, 0),
        ]
        rings.append(
            [mesh.verts.new((x * scale, back + y * scale, top + (z + lift) * scale)) for x, y, lift in section]
        )
    bands = ("dark", "armour", "metal", "armour", "dark", "helmet", "dark", "suit")
    join_rings(mesh, rings, lambda row, i: bands[row] if 1 <= i <= 4 else "dark")
    yield shell("spine_guard", mesh, 32), "spine_03"
