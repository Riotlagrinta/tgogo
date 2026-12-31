"""
Utilitaires partagés Blender 5.3.1 pour la génération des assets 3D TGOGO (.glb).

Repère Blender (Z-up) -> Three.js (Y-up via export_yup=True) :
  - Avant véhicule / personnage : -Y (devient +Z dans Three.js)
  - Haut                        : +Z (devient +Y dans Three.js, base posée sur z = 0.0)
  - Gauche                      : +X (reste +X dans Three.js)
"""

from __future__ import annotations

import math
import os
from typing import Dict, Iterable, List, Optional, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Scène & Matériaux Principled BSDF
# ---------------------------------------------------------------------------

def clear_scene() -> None:
    """Vide complètement la scène courante (objets, meshes, matériaux)."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Assure une collection active propre
    if bpy.context.scene is None:
        bpy.data.scenes.new("Scene")


def make_material(
    name: str,
    base_color: Tuple[float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    emission: Optional[Tuple[float, float, float]] = None,
    emission_strength: float = 0.0,
    alpha: float = 1.0,
    coat: float = 0.0,
    coat_roughness: float = 0.08,
) -> bpy.types.Material:
    """Crée ou récupère un matériau Principled BSDF propre pour glTF 2.0."""
    existing = bpy.data.materials.get(name)
    if existing is not None:
        return existing

    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True

    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    bsdf.inputs["Base Color"].default_value = (
        base_color[0],
        base_color[1],
        base_color[2],
        1.0,
    )
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Alpha"].default_value = alpha

    if "Coat Weight" in bsdf.inputs and coat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    if emission is not None and emission_strength > 0.0:
        bsdf.inputs["Emission Color"].default_value = (
            emission[0],
            emission[1],
            emission[2],
            1.0,
        )
        bsdf.inputs["Emission Strength"].default_value = emission_strength

    mat.diffuse_color = (base_color[0], base_color[1], base_color[2], alpha)
    return mat


def create_vehicle_materials(
    paint_rgb: Tuple[float, float, float],
    paint_metallic: float = 0.30,
    paint_roughness: float = 0.22,
) -> Dict[str, bpy.types.Material]:
    """Crée la palette standard de matériaux nommés pour les véhicules TGOGO."""
    return {
        "paint_primary": make_material(
            "paint_primary",
            paint_rgb,
            metallic=paint_metallic,
            roughness=paint_roughness,
            coat=0.85,
            coat_roughness=0.06,
        ),
        "glass_tint": make_material(
            "glass_tint",
            (0.025, 0.045, 0.075),
            metallic=0.35,
            roughness=0.05,
            coat=1.0,
            coat_roughness=0.03,
        ),
        "headlight_emissive": make_material(
            "headlight_emissive",
            (0.96, 0.94, 0.85),
            metallic=0.15,
            roughness=0.10,
            emission=(1.0, 0.96, 0.84),
            emission_strength=1.4,
        ),
        "taillight_emissive": make_material(
            "taillight_emissive",
            (0.75, 0.03, 0.03),
            metallic=0.10,
            roughness=0.14,
            emission=(0.95, 0.06, 0.04),
            emission_strength=0.9,
        ),
        "chrome_metal": make_material(
            "chrome_metal",
            (0.88, 0.90, 0.93),
            metallic=0.98,
            roughness=0.09,
        ),
        "dark_metal": make_material(
            "dark_metal",
            (0.11, 0.12, 0.14),
            metallic=0.72,
            roughness=0.40,
        ),
        "tire_rubber": make_material(
            "tire_rubber",
            (0.04, 0.042, 0.046),
            metallic=0.0,
            roughness=0.86,
        ),
        "seat_leather": make_material(
            "seat_leather",
            (0.075, 0.062, 0.058),
            metallic=0.0,
            roughness=0.58,
        ),
        "alloy_rim": make_material(
            "alloy_rim",
            (0.74, 0.77, 0.82),
            metallic=0.90,
            roughness=0.22,
        ),
        "gold_accent": make_material(
            "gold_accent",
            (0.86, 0.63, 0.15),
            metallic=0.90,
            roughness=0.20,
        ),
        "turn_amber": make_material(
            "turn_amber",
            (0.95, 0.48, 0.04),
            metallic=0.05,
            roughness=0.20,
            emission=(1.0, 0.55, 0.05),
            emission_strength=0.45,
        ),
        "plate_white": make_material(
            "plate_white",
            (0.90, 0.90, 0.88),
            metallic=0.05,
            roughness=0.45,
        ),
        "taxi_checker": make_material(
            "taxi_checker",
            (0.04, 0.04, 0.05),
            metallic=0.10,
            roughness=0.35,
        ),
        "taxi_sign": make_material(
            "taxi_sign",
            (0.98, 0.84, 0.14),
            metallic=0.0,
            roughness=0.25,
            emission=(1.0, 0.86, 0.22),
            emission_strength=1.1,
        ),
    }


def create_character_materials() -> Dict[str, bpy.types.Material]:
    """Crée la palette standard de matériaux nommés pour character.glb."""
    return {
        "skin": make_material(
            "skin", (0.21, 0.102, 0.050), metallic=0.0, roughness=0.56, coat=0.05, coat_roughness=0.45
        ),
        "lips_tone": make_material("lips_tone", (0.145, 0.064, 0.042), metallic=0.0, roughness=0.46),
        "hair": make_material("hair", (0.020, 0.018, 0.018), metallic=0.0, roughness=0.90),
        "outfit_primary": make_material(
            "outfit_primary", (0.95, 0.72, 0.06), metallic=0.0, roughness=0.66
        ),
        "outfit_secondary": make_material(
            "outfit_secondary", (0.08, 0.11, 0.17), metallic=0.04, roughness=0.62
        ),
        "outfit_accent": make_material(
            "outfit_accent", (0.04, 0.44, 0.17), metallic=0.04, roughness=0.48
        ),
        "pants": make_material("pants", (0.075, 0.105, 0.185), metallic=0.0, roughness=0.80),
        "shoes": make_material(
            "shoes", (0.055, 0.060, 0.072), metallic=0.06, roughness=0.52, coat=0.15, coat_roughness=0.30
        ),
        "shoe_sole": make_material("shoe_sole", (0.92, 0.91, 0.88), metallic=0.0, roughness=0.74),
        "bag_fabric": make_material("bag_fabric", (0.095, 0.105, 0.125), metallic=0.04, roughness=0.82),
        "helmet_shell": make_material(
            "helmet_shell",
            (0.94, 0.72, 0.06),
            metallic=0.28,
            roughness=0.15,
            coat=0.95,
            coat_roughness=0.04,
        ),
        "helmet_visor": make_material(
            "helmet_visor",
            (0.022, 0.032, 0.052),
            metallic=0.72,
            roughness=0.05,
            coat=1.0,
            coat_roughness=0.02,
        ),
        "sunglasses_lens": make_material(
            "sunglasses_lens",
            (0.024, 0.028, 0.040),
            metallic=0.76,
            roughness=0.05,
            coat=1.0,
            coat_roughness=0.02,
        ),
        "metal_gold": make_material("metal_gold", (0.86, 0.64, 0.16), metallic=0.92, roughness=0.22),
        "eye_white": make_material("eye_white", (0.90, 0.88, 0.84), metallic=0.0, roughness=0.22),
        "eye_dark": make_material("eye_dark", (0.022, 0.016, 0.014), metallic=0.0, roughness=0.10),
    }


# ---------------------------------------------------------------------------
# Primitives & Sculpting BMesh
# ---------------------------------------------------------------------------

def box_uv_project(bm: bmesh.types.BMesh, scale: float = 1.0) -> None:
    """Projette des UVs triplanaires propres sur toutes les faces d'un BMesh."""
    uv_layer = bm.loops.layers.uv.verify()
    bm.normal_update()
    for f in bm.faces:
        nx, ny, nz = abs(f.normal.x), abs(f.normal.y), abs(f.normal.z)
        for loop in f.loops:
            co = loop.vert.co
            if nz >= nx and nz >= ny:
                u, v = co.x * scale, co.y * scale
            elif nx >= ny:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)


def cylindrical_uv_project(
    bm: bmesh.types.BMesh,
    center_xy: Tuple[float, float] = (0.0, 0.0),
    z_origin: float = 0.0,
    u_tiles: float = 1.0,
    v_scale: float = 1.5,
) -> None:
    """Projette des UVs cylindriques continus dans [0, 1] (sans éclatement de sommets, idéal pagne_wax & quantize)."""
    uv_layer = bm.loops.layers.uv.verify()
    cx, cy = center_xy
    if len(bm.verts) == 0:
        return
    zs = [v.co.z for v in bm.verts]
    z_min, z_max = min(zs), max(zs)
    z_span = max(z_max - z_min, 1e-4)
    for f in bm.faces:
        angles: List[float] = []
        for loop in f.loops:
            co = loop.vert.co
            ang = math.atan2(co.y - cy, co.x - cx)  # -pi .. +pi
            angles.append(ang)
        if max(angles) - min(angles) > math.pi:
            angles = [a + 2.0 * math.pi if a < 0.0 else a for a in angles]
        for loop, ang in zip(f.loops, angles):
            co = loop.vert.co
            u = max(0.0, min(1.0, ((ang + math.pi) / (2.0 * math.pi)) * u_tiles))
            v = max(0.0, min(1.0, (co.z - z_min) / z_span))
            loop[uv_layer].uv = (u, v)


def smooth_uv_01(bm: bmesh.types.BMesh) -> None:
    """Projection UV continue [0, 1] par bounding box sans aucune couture par normale (évite la duplication de sommets)."""
    uv_layer = bm.loops.layers.uv.verify()
    if len(bm.verts) == 0:
        return
    xs = [v.co.x for v in bm.verts]
    ys = [v.co.y for v in bm.verts]
    zs = [v.co.z for v in bm.verts]
    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)
    sx = max(max_x - min_x, 1e-4)
    sy = max(max_y - min_y, 1e-4)
    sz = max(max_z - min_z, 1e-4)
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            u = max(0.0, min(1.0, ((co.x - min_x) / sx + (co.y - min_y) / sy) * 0.5))
            v = max(0.0, min(1.0, (co.z - min_z) / sz))
            loop[uv_layer].uv = (u, v)


def set_parent_clean(
    child: bpy.types.Object,
    parent: bpy.types.Object,
    local_pos: Tuple[float, float, float],
) -> None:
    """Attache `child` sous `parent` avec une matrice parent_inverse identité exacte."""
    child.parent = parent
    child.matrix_parent_inverse = Matrix.Identity(4)
    child.location = Vector(local_pos)
    child.rotation_euler = (0.0, 0.0, 0.0)
    child.scale = (1.0, 1.0, 1.0)


def set_smooth(bm: bmesh.types.BMesh, smooth: bool = True) -> None:
    for f in bm.faces:
        f.smooth = smooth


def create_obj_from_bm(
    name: str,
    bm: bmesh.types.BMesh,
    mat: Optional[bpy.types.Material] = None,
    smooth: bool = True,
    uv_scale: float = 1.0,
    recalc_normals: bool = True,
    uv_mode: str = "box",
    uv_center_xy: Tuple[float, float] = (0.0, 0.0),
    uv_z_origin: float = 0.0,
) -> bpy.types.Object:
    """Convertit un BMesh en objet Blender lié à la scène."""
    if recalc_normals and len(bm.faces) > 0:
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    set_smooth(bm, smooth)
    if uv_mode == "cylindrical":
        cylindrical_uv_project(bm, center_xy=uv_center_xy, z_origin=uv_z_origin, u_tiles=uv_scale, v_scale=uv_scale * 1.4)
    elif uv_mode == "smooth":
        smooth_uv_01(bm)
    else:
        box_uv_project(bm, scale=uv_scale)

    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def add_subsurf(obj: bpy.types.Object, levels: int = 2) -> bpy.types.Modifier:
    mod = obj.modifiers.new(name="Subsurf", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    return mod


def add_bevel(
    obj: bpy.types.Object,
    width: float = 0.015,
    segments: int = 2,
    angle_limit_deg: float = 30.0,
) -> bpy.types.Modifier:
    mod = obj.modifiers.new(name="Bevel", type="BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(angle_limit_deg)
    return mod


def add_solidify(
    obj: bpy.types.Object, thickness: float = 0.02, offset: float = 0.0
) -> bpy.types.Modifier:
    mod = obj.modifiers.new(name="Solidify", type="SOLIDIFY")
    mod.thickness = thickness
    mod.offset = offset
    return mod


def add_mirror(
    obj: bpy.types.Object, axis: str = "X", merge_limit: float = 0.002
) -> bpy.types.Modifier:
    mod = obj.modifiers.new(name="Mirror", type="MIRROR")
    mod.use_axis = (axis == "X", axis == "Y", axis == "Z")
    mod.use_clip = True
    mod.merge_threshold = merge_limit
    return mod


def add_edge_split(obj: bpy.types.Object, angle_deg: float = 40.0) -> bpy.types.Modifier:
    mod = obj.modifiers.new(name="EdgeSplit", type="EDGE_SPLIT")
    mod.use_edge_angle = True
    mod.split_angle = math.radians(angle_deg)
    return mod


def loft_sections(
    bm: bmesh.types.BMesh,
    sections: Sequence[Sequence[Tuple[float, float, float]]],
    cap_start: bool = True,
    cap_end: bool = True,
    closed_u: bool = True,
) -> List[List[bmesh.types.BMVert]]:
    """Construit un maillage quad lisse en reliant des anneaux de même cardinalité."""
    rings: List[List[bmesh.types.BMVert]] = []
    for sec in sections:
        ring = [bm.verts.new(Vector(p)) for p in sec]
        rings.append(ring)

    n = len(rings[0])
    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        count = n if closed_u else n - 1
        for i in range(count):
            j = (i + 1) % n
            try:
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            except ValueError:
                pass

    if cap_start and closed_u and len(rings[0]) >= 3:
        try:
            bm.faces.new(list(reversed(rings[0])))
        except ValueError:
            pass
    if cap_end and closed_u and len(rings[-1]) >= 3:
        try:
            bm.faces.new(list(rings[-1]))
        except ValueError:
            pass
    return rings


def ellipse_ring(
    center: Tuple[float, float, float],
    rx: float,
    rz: float,
    segs: int = 12,
    axis: str = "Y",
    flat_bottom: float = 0.0,
    top_pinch: float = 1.0,
) -> List[Tuple[float, float, float]]:
    """Génère un anneau elliptique profilé perpendiculaire à un axe."""
    cx, cy, cz = center
    pts: List[Tuple[float, float, float]] = []
    for i in range(segs):
        ang = (2.0 * math.pi * i) / segs
        ca = math.cos(ang)
        sa = math.sin(ang)
        lx = ca * rx
        lz = sa * rz
        if sa > 0 and top_pinch != 1.0:
            lx *= 1.0 - (1.0 - top_pinch) * sa
        if flat_bottom > 0.0 and sa < -flat_bottom:
            lz = -flat_bottom * rz
        if axis == "Y":
            pts.append((cx + lx, cy, cz + lz))
        elif axis == "Z":
            pts.append((cx + lx, cy + lz, cz))
        else:
            pts.append((cx, cy + lx, cz + lz))
    return pts


def make_tube_along_path(
    bm: bmesh.types.BMesh,
    points: Sequence[Tuple[float, float, float]],
    radii: Sequence[float] | float,
    segs: int = 10,
    cap_start: bool = True,
    cap_end: bool = True,
) -> None:
    """Extrude un tube circulaire le long d'une polyligne 3D sans torsion."""
    pts = [Vector(p) for p in points]
    if len(pts) < 2:
        return
    if isinstance(radii, (int, float)):
        r_list = [float(radii)] * len(pts)
    else:
        r_list = list(radii)

    # Initial frame
    tangent = (pts[1] - pts[0]).normalized()
    ref = Vector((0.0, 0.0, 1.0)) if abs(tangent.z) < 0.92 else Vector((1.0, 0.0, 0.0))
    normal = tangent.cross(ref).normalized()
    binormal = tangent.cross(normal).normalized()

    sections: List[List[Tuple[float, float, float]]] = []
    for idx, p in enumerate(pts):
        if idx == 0:
            t_cur = (pts[1] - pts[0]).normalized()
        elif idx == len(pts) - 1:
            t_cur = (pts[-1] - pts[-2]).normalized()
        else:
            t_cur = ((pts[idx] - pts[idx - 1]).normalized() + (pts[idx + 1] - pts[idx]).normalized())
            if t_cur.length < 1e-6:
                t_cur = tangent
            else:
                t_cur.normalize()

        # Parallel transport
        rot_axis = tangent.cross(t_cur)
        if rot_axis.length > 1e-6:
            angle = tangent.angle(t_cur)
            rot_mat = Matrix.Rotation(angle, 3, rot_axis.normalized())
            normal = (rot_mat @ normal).normalized()
            binormal = t_cur.cross(normal).normalized()
        tangent = t_cur

        r = r_list[idx]
        ring: List[Tuple[float, float, float]] = []
        for s in range(segs):
            ang = (2.0 * math.pi * s) / segs
            v = p + (normal * math.cos(ang) + binormal * math.sin(ang)) * r
            ring.append((v.x, v.y, v.z))
        sections.append(ring)

    loft_sections(bm, sections, cap_start=cap_start, cap_end=cap_end)


def make_lathe(
    bm: bmesh.types.BMesh,
    profile_ra: Sequence[Tuple[float, float]],
    segs: int = 24,
    axis: str = "X",
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    closed_profile: bool = False,
) -> None:
    """Révolutionne un profil 2D (rayon, coordonnée_axiale) autour de l'axe X, Y ou Z."""
    cx, cy, cz = center
    rings: List[List[bmesh.types.BMVert]] = []
    for rad, ax in profile_ra:
        r = max(rad, 1e-4)
        ring: List[bmesh.types.BMVert] = []
        for i in range(segs):
            ang = (2.0 * math.pi * i) / segs
            ca, sa = math.cos(ang), math.sin(ang)
            if axis == "X":
                pt = Vector((cx + ax, cy + ca * r, cz + sa * r))
            elif axis == "Y":
                pt = Vector((cx + ca * r, cy + ax, cz + sa * r))
            else:
                pt = Vector((cx + ca * r, cy + sa * r, cz + ax))
            ring.append(bm.verts.new(pt))
        rings.append(ring)

    m = len(rings)
    limit = m if closed_profile else m - 1
    for j in range(limit):
        r0 = rings[j]
        r1 = rings[(j + 1) % m]
        for i in range(segs):
            ni = (i + 1) % segs
            try:
                bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
            except ValueError:
                pass


def make_box_bm(
    size: Tuple[float, float, float],
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler(tuple(math.radians(a) for a in rot_deg), "XYZ").to_matrix().to_4x4()
        @ Matrix.Diagonal((sx, sy, sz, 1.0))
    )
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    return bm


def make_cylinder_bm(
    radius1: float,
    radius2: float,
    depth: float,
    segs: int = 16,
    center: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    rot_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    cap_ends: bool = True,
) -> bmesh.types.BMesh:
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=cap_ends,
        cap_tris=False,
        segments=segs,
        radius1=radius1,
        radius2=radius2,
        depth=depth,
    )
    mat = (
        Matrix.Translation(Vector(center))
        @ Euler(tuple(math.radians(a) for a in rot_deg), "XYZ").to_matrix().to_4x4()
    )
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    return bm


def make_curved_fender_obj(
    name: str,
    mat: bpy.types.Material,
    axle_y: float,
    axle_z: float,
    radius: float,
    width: float,
    start_deg: float,
    end_deg: float,
    arch_drop: float = 0.032,
    thickness: float = 0.012,
    arc_segs: int = 10,
    cross_segs: int = 4,
) -> bpy.types.Object:
    """Crée un garde-boue courbe épousant l'arc de la roue (plan Y-Z, largeur X)."""
    bm = bmesh.new()
    sections: List[List[Tuple[float, float, float]]] = []
    for i in range(arc_segs + 1):
        t = i / arc_segs
        ang = math.radians(start_deg + (end_deg - start_deg) * t)
        # 0 deg = +Z (sommet roue), positif = vers -Y (avant), négatif = vers +Y (arrière)
        cy = axle_y - math.sin(ang) * radius
        cz = axle_z + math.cos(ang) * radius
        ny = -math.sin(ang)
        nz = math.cos(ang)
        ring: List[Tuple[float, float, float]] = []
        for j in range(cross_segs + 1):
            u = (j / cross_segs) * 2.0 - 1.0  # -1 .. +1
            x = u * (width * 0.5)
            drop = arch_drop * (u * u)
            ring.append((x, cy - ny * drop, cz - nz * drop))
        sections.append(ring)

    loft_sections(bm, sections, cap_start=False, cap_end=False, closed_u=False)
    obj = create_obj_from_bm(name, bm, mat, smooth=True)
    add_solidify(obj, thickness=thickness, offset=-1.0)
    return obj


def make_helical_spring_obj(
    name: str,
    mat: bpy.types.Material,
    p0: Tuple[float, float, float],
    p1: Tuple[float, float, float],
    coil_radius: float = 0.024,
    wire_radius: float = 0.0055,
    turns: int = 8,
    pts_per_turn: int = 8,
    wire_segs: int = 6,
) -> bpy.types.Object:
    """Crée un vrai ressort hélicoïdal 3D entre deux points."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    t_dir = axis.normalized()
    ref = Vector((1.0, 0.0, 0.0)) if abs(t_dir.x) < 0.9 else Vector((0.0, 1.0, 0.0))
    u_dir = t_dir.cross(ref).normalized()
    w_dir = t_dir.cross(u_dir).normalized()

    total_pts = turns * pts_per_turn
    pts: List[Tuple[float, float, float]] = []
    for i in range(total_pts + 1):
        frac = i / total_pts
        ang = frac * turns * 2.0 * math.pi
        pos = v0 + t_dir * (frac * length) + (u_dir * math.cos(ang) + w_dir * math.sin(ang)) * coil_radius
        pts.append((pos.x, pos.y, pos.z))

    bm = bmesh.new()
    make_tube_along_path(bm, pts, wire_radius, segs=wire_segs, cap_start=True, cap_end=True)
    return create_obj_from_bm(name, bm, mat, smooth=True)


# ---------------------------------------------------------------------------
# Baking des modificateurs, fusion & pivot exact
# ---------------------------------------------------------------------------

def bake_and_join(
    objs: Sequence[bpy.types.Object],
    final_name: str,
    origin: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> bpy.types.Object:
    """
    Évalue les modificateurs de chaque sous-objet, fusionne en un seul Mesh
    propre nommé `final_name`, et positionne son pivot exactement sur `origin`.
    """
    valid = [o for o in objs if o is not None and o.type == "MESH"]
    if not valid:
        raise ValueError(f"Aucun mesh valide pour bake_and_join({final_name})")

    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    baked_objs: List[bpy.types.Object] = []
    for o in valid:
        eval_o = o.evaluated_get(depsgraph)
        new_mesh = bpy.data.meshes.new_from_object(
            eval_o, preserve_all_data_layers=True, depsgraph=depsgraph
        )
        # Bake world transform into mesh vertices
        new_mesh.transform(o.matrix_world)

        new_obj = bpy.data.objects.new(f"__baked_{o.name}", new_mesh)
        bpy.context.collection.objects.link(new_obj)
        baked_objs.append(new_obj)

        # Remove original temp object
        old_data = o.data
        bpy.data.objects.remove(o, do_unlink=True)
        if old_data is not None and old_data.users == 0:
            bpy.data.meshes.remove(old_data)

    # Deselect all, select baked_objs, join
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for bo in baked_objs:
        bo.select_set(True)
    bpy.context.view_layer.objects.active = baked_objs[0]

    if len(baked_objs) > 1:
        bpy.ops.object.join()

    merged = bpy.context.view_layer.objects.active
    merged.name = final_name
    merged.data.name = final_name

    # Shift vertices so origin sits at `origin` in world space
    orig_v = Vector(origin)
    if orig_v.length > 0.0:
        merged.data.transform(Matrix.Translation(-orig_v))
    merged.location = orig_v
    merged.rotation_euler = (0.0, 0.0, 0.0)
    merged.scale = (1.0, 1.0, 1.0)
    merged.data.update()

    # Clean orphan meshes
    for m in list(bpy.data.meshes):
        if m.users == 0:
            bpy.data.meshes.remove(m)

    return merged


def snap_scene_to_ground(target_z: float = 0.0) -> float:
    """Décale verticalement tous les objets de la scène pour que z_min == target_z."""
    bpy.context.view_layer.update()
    z_min = float("inf")
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        for corner in obj.bound_box:
            wc = obj.matrix_world @ Vector(corner)
            if wc.z < z_min:
                z_min = wc.z
    if math.isfinite(z_min) and abs(z_min - target_z) > 1e-5:
        dz = target_z - z_min
        for obj in bpy.context.scene.objects:
            if obj.parent is None:
                obj.location.z += dz
        bpy.context.view_layer.update()
        return dz
    return 0.0


def compute_scene_stats() -> Dict[str, object]:
    """Calcule nombre de triangles, bounding box globale et pivots des objets."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()

    total_tris = 0
    min_v = Vector((float("inf"), float("inf"), float("inf")))
    max_v = Vector((float("-inf"), float("-inf"), float("-inf")))
    nodes: Dict[str, Dict[str, object]] = {}

    for obj in bpy.context.scene.objects:
        if obj.type == "EMPTY":
            wp = obj.matrix_world.translation
            nodes[obj.name] = {
                "type": "EMPTY",
                "parent": obj.parent.name if obj.parent else None,
                "local_pivot": [round(obj.location.x, 4), round(obj.location.y, 4), round(obj.location.z, 4)],
                "world_pivot": [round(wp.x, 4), round(wp.y, 4), round(wp.z, 4)],
            }
            continue
        if obj.type != "MESH":
            continue
        eval_obj = obj.evaluated_get(depsgraph)
        me = eval_obj.to_mesh()
        me.calc_loop_triangles()
        tris = len(me.loop_triangles)
        total_tris += tris

        omin = Vector((float("inf"), float("inf"), float("inf")))
        omax = Vector((float("-inf"), float("-inf"), float("-inf")))
        for v in me.vertices:
            wc = eval_obj.matrix_world @ v.co
            for k in range(3):
                if wc[k] < min_v[k]:
                    min_v[k] = wc[k]
                if wc[k] > max_v[k]:
                    max_v[k] = wc[k]
                if wc[k] < omin[k]:
                    omin[k] = wc[k]
                if wc[k] > omax[k]:
                    omax[k] = wc[k]
        eval_obj.to_mesh_clear()

        wp = obj.matrix_world.translation
        nodes[obj.name] = {
            "tris": tris,
            "parent": obj.parent.name if obj.parent else None,
            "pivot": [round(obj.location.x, 4), round(obj.location.y, 4), round(obj.location.z, 4)],
            "world_pivot": [round(wp.x, 4), round(wp.y, 4), round(wp.z, 4)],
            "z_min": round(omin.z, 4),
            "z_max": round(omax.z, 4),
            "mats": [m.name for m in obj.data.materials if m is not None],
        }

    size = max_v - min_v
    return {
        "tris": total_tris,
        "bounds_min": [round(min_v.x, 4), round(min_v.y, 4), round(min_v.z, 4)],
        "bounds_max": [round(max_v.x, 4), round(max_v.y, 4), round(max_v.z, 4)],
        "size": [round(size.x, 3), round(size.y, 3), round(size.z, 3)],
        "nodes": nodes,
    }


def export_glb(filepath: str) -> Dict[str, object]:
    """Exporte la scène courante en glTF 2.0 (.glb) standard sans Draco et renvoie les stats."""
    os.makedirs(os.path.dirname(filepath), exist_ok=True)
    bpy.context.view_layer.update()

    # Sélectionne tous les objets mesh et empties (pivots hiérarchiques ex: CharacterRoot)
    for obj in bpy.context.scene.objects:
        obj.select_set(obj.type in ("MESH", "EMPTY"))

    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
        export_animations=False,
    )

    stats = compute_scene_stats()
    stats["file_kb"] = round(os.path.getsize(filepath) / 1024.0, 1)
    stats["path"] = filepath
    return stats
