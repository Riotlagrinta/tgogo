r"""
Génération procédurale haute qualité (Blender 5.3.1) de la
Cathédrale du Sacré-Cœur de Lomé (1901-1902, style néo-gothique colonial allemand)
-> public/models/cathedrale_lome.glb

Dimensions : ~20 m (largeur façade X) x ~34 m (profondeur nef Y) x ~34 m (hauteur croix Z)
Base exacte posée sur z_min = 0.0000, façade monumentale orientée vers -Y (devient +Z Three.js).

Matériaux nommés exacts :
  wall_plaster, trim_ochre, roof_slate, glass_tint, window_emissive, gold_cross

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\build_cathedrale.py
"""

from __future__ import annotations

import json
import math
import os
import sys
from typing import Dict, List, Sequence, Tuple

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common import (
    bake_and_join,
    clear_scene,
    create_obj_from_bm,
    export_glb,
    loft_sections,
    make_box_bm,
    make_cylinder_bm,
    make_material,
    snap_scene_to_ground,
)

PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


# ---------------------------------------------------------------------------
# Helpers BMesh architecturaux Néo-Gothiques
# ---------------------------------------------------------------------------

def append_bm(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
    """Fusionne proprement un BMesh temporaire dans dst."""
    vmap = [dst.verts.new(v.co) for v in src.verts]
    for f in src.faces:
        try:
            dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    src.free()


def add_box(
    bm: bmesh.types.BMesh,
    size: Tuple[float, float, float],
    center: Tuple[float, float, float],
    rot_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
) -> None:
    append_bm(bm, make_box_bm(size, center, rot_deg))


def add_prism_extrude(
    bm: bmesh.types.BMesh,
    poly_xz: Sequence[Tuple[float, float]],
    y0: float,
    y1: float,
    transform: Matrix | None = None,
    cap_back: bool = True,
) -> None:
    """Extrude un polygone 2D (x, z) le long de Y entre y0 et y1 (orientable par matrice)."""
    tmp = bmesh.new()
    v_front = [tmp.verts.new(Vector((x, y0, z))) for x, z in poly_xz]
    v_back = [tmp.verts.new(Vector((x, y1, z))) for x, z in poly_xz]
    n = len(poly_xz)
    try:
        tmp.faces.new(list(v_front))
    except ValueError:
        pass
    if cap_back:
        try:
            tmp.faces.new(list(reversed(v_back)))
        except ValueError:
            pass
    for i in range(n):
        j = (i + 1) % n
        try:
            tmp.faces.new((v_front[j], v_front[i], v_back[i], v_back[j]))
        except ValueError:
            pass
    if transform is not None:
        bmesh.ops.transform(tmp, matrix=transform, verts=tmp.verts)
    bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
    append_bm(bm, tmp)


def add_flat_panel_front(
    bm: bmesh.types.BMesh,
    poly_xz: Sequence[Tuple[float, float]],
    y_plane: float,
    transform: Matrix | None = None,
) -> None:
    """Crée un panneau plan garanti orienté vers -Y (idéal vitraux/fonds plaqués dans un cadre)."""
    tmp = bmesh.new()
    verts = [tmp.verts.new(Vector((x, y_plane, z))) for x, z in poly_xz]
    try:
        f = tmp.faces.new(verts)
        f.normal_update()
        if f.normal.y > 0.0:
            f.normal_flip()
    except ValueError:
        pass
    if transform is not None:
        bmesh.ops.transform(tmp, matrix=transform, verts=tmp.verts)
    append_bm(bm, tmp)


def pointed_arch_profile_xz(
    half_w: float,
    rect_h: float,
    arch_h: float,
    segs_per_side: int = 5,
) -> List[Tuple[float, float]]:
    """
    Génère le contour 2D (x, z) d'une baie ogivale gothique (base à z = 0).
    Deux arcs paraboliques/ogivaux symétriques se rejoignant en pointe nette à (0, rect_h + arch_h).
    """
    pts: List[Tuple[float, float]] = [(-half_w, 0.0), (-half_w, rect_h)]
    # Arc gauche (-half_w, rect_h) -> (0, rect_h + arch_h)
    for i in range(1, segs_per_side + 1):
        t = i / segs_per_side
        # Courbe ogivale élancée
        x = -half_w * (1.0 - t) ** 1.18
        z = rect_h + arch_h * math.sin(t * math.pi * 0.5) ** 0.92
        pts.append((x, z))
    # Arc droit (0, rect_h + arch_h) -> (+half_w, rect_h)
    for i in range(1, segs_per_side + 1):
        t = i / segs_per_side
        x = half_w * (t ** 1.18)
        z = rect_h + arch_h * math.sin((1.0 - t) * math.pi * 0.5) ** 0.92
        pts.append((x, z))
    pts.append((half_w, 0.0))
    return pts


def add_gothic_window(
    bm_trim: bmesh.types.BMesh,
    bm_emissive: bmesh.types.BMesh,
    bm_glass: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    rot_z_deg: float,
    width: float,
    rect_h: float,
    arch_h: float,
    frame_w: float = 0.22,
    depth: float = 0.32,
    with_mullion: bool = True,
    emissive_window: bool = True,
) -> None:
    """
    Construit une fenêtre ogivale gothique complète orientée face vers -Y local,
    puis placée à `center` (base z de la fenêtre) et tournée de `rot_z_deg` autour de Z.
    """
    mat = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.radians(rot_z_deg), 4, "Z")
    hw = width * 0.5

    # 1. Encadrement extérieur ogival en ocre (voussure + appui, sans face arrière cachée dans le mur)
    outer_poly = pointed_arch_profile_xz(hw + frame_w, rect_h, arch_h + frame_w * 0.95, segs_per_side=2)
    add_prism_extrude(bm_trim, outer_poly, -depth * 0.48, depth * 0.32, transform=mat, cap_back=False)

    # Appui de fenêtre saillant (sill)
    sill = make_box_bm((width + frame_w * 2.4, depth * 1.12, 0.20), (0.0, -0.05, -0.08))
    bmesh.ops.transform(sill, matrix=mat, verts=sill.verts)
    append_bm(bm_trim, sill)

    # 2. Vitrail ogival plan plaqué proprement devant le cadre (zéro face cachée dans la maçonnerie!)
    inner_poly = pointed_arch_profile_xz(hw * 0.92, rect_h, arch_h * 0.92, segs_per_side=2)
    target_glass = bm_emissive if emissive_window else bm_glass
    add_flat_panel_front(target_glass, inner_poly, -depth * 0.52, transform=mat)

    # 3. Meneau central vertical + traverse gothique en ocre
    if with_mullion:
        mullion = make_box_bm((0.11, 0.10, rect_h + arch_h * 0.65), (0.0, -depth * 0.56, (rect_h + arch_h * 0.65) * 0.5))
        bmesh.ops.transform(mullion, matrix=mat, verts=mullion.verts)
        append_bm(bm_trim, mullion)

        transom = make_box_bm((width * 0.94, 0.10, 0.10), (0.0, -depth * 0.56, rect_h * 0.55))
        bmesh.ops.transform(transom, matrix=mat, verts=transom.verts)
        append_bm(bm_trim, transom)


def add_belfry_louver_opening(
    bm_trim: bmesh.types.BMesh,
    bm_roof: bmesh.types.BMesh,
    bm_emissive: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    rot_z_deg: float,
    width: float = 1.65,
    rect_h: float = 2.6,
    arch_h: float = 1.35,
) -> None:
    """Ouverture ogivale de beffroi avec abat-sons inclinés sombres et cadre ocre."""
    mat = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.radians(rot_z_deg), 4, "Z")
    hw = width * 0.5

    outer_poly = pointed_arch_profile_xz(hw + 0.24, rect_h, arch_h + 0.22, segs_per_side=2)
    add_prism_extrude(bm_trim, outer_poly, -0.22, 0.16, transform=mat, cap_back=False)

    # Fond sombre plan du beffroi + lueur chaude interne en haut
    inner_poly = pointed_arch_profile_xz(hw * 0.94, rect_h, arch_h * 0.94, segs_per_side=2)
    add_flat_panel_front(bm_roof, inner_poly, -0.24, transform=mat)

    glow_poly = pointed_arch_profile_xz(hw * 0.62, rect_h * 0.35, arch_h * 0.72, segs_per_side=2)
    glow_shift = mat @ Matrix.Translation(Vector((0.0, 0.0, rect_h * 0.60)))
    add_flat_panel_front(bm_emissive, glow_poly, -0.26, transform=glow_shift)

    # Abat-sons (4 lamelles inclinées horizontales en ardoise sombre)
    for k in range(4):
        lz = 0.45 + k * (rect_h / 4.2)
        slat = make_box_bm((width * 0.92, 0.18, 0.10), (0.0, -0.28, lz), (32.0, 0.0, 0.0))
        bmesh.ops.transform(slat, matrix=mat, verts=slat.verts)
        append_bm(bm_roof, slat)

    # Meneau vertical central
    mull = make_box_bm((0.12, 0.18, rect_h + arch_h * 0.75), (0.0, -0.32, (rect_h + arch_h * 0.75) * 0.5))
    bmesh.ops.transform(mull, matrix=mat, verts=mull.verts)
    append_bm(bm_trim, mull)


def add_gold_cross(
    bm_gold: bmesh.types.BMesh,
    base_center: Tuple[float, float, float],
    height: float = 2.4,
    arm_span: float = 1.25,
    thickness: float = 0.14,
) -> None:
    """Construit une croix liturgique dorée sur sphère (orbe) au sommet des flèches/pignons."""
    cx, cy, cz = base_center
    # Orbe octogonale légère de base (12 tris au lieu de 48)
    orb = make_box_bm((thickness * 2.1, thickness * 2.1, thickness * 2.1), (cx, cy, cz + thickness * 0.9), (45.0, 45.0, 0.0))
    append_bm(bm_gold, orb)
    # Montant vertical
    add_box(bm_gold, (thickness, thickness, height), (cx, cy, cz + height * 0.5 + thickness * 0.5))
    # Traverse horizontale aux 2/3 de hauteur
    add_box(bm_gold, (arm_span, thickness, thickness * 1.05), (cx, cy, cz + height * 0.70 + thickness * 0.5))


def add_stepped_buttress(
    bm_wall: bmesh.types.BMesh,
    bm_trim: bmesh.types.BMesh,
    cx: float,
    cy: float,
    z0: float,
    stages: Sequence[Tuple[float, float, float]],
) -> None:
    """
    Contrefort gothique à ressauts successifs (`stages` = liste de (z_top, size_x, size_y)).
    Chaque retrait reçoit un glacis/larmier incliné en ocre (`trim_ochre`).
    """
    z_cur = z0
    for z_top, sx, sy in stages:
        h = z_top - z_cur
        if h <= 0.0:
            continue
        add_box(bm_wall, (sx, sy, h), (cx, cy, z_cur + h * 0.5))
        # Larmier / chapiteau ocre coiffant l'étage du contrefort
        add_box(bm_trim, (sx + 0.16, sy + 0.16, 0.24), (cx, cy, z_top + 0.10))
        z_cur = z_top


def add_gable_roof(
    bm_roof: bmesh.types.BMesh,
    bm_trim: bmesh.types.BMesh,
    center_xy: Tuple[float, float],
    span_x: float,
    length_y: float,
    eave_z: float,
    ridge_z: float,
    rot_z_deg: float = 0.0,
    overhang: float = 0.35,
) -> None:
    """Toit à double pente raide gothique (faîtage le long de Y local, pente le long de X)."""
    mat = Matrix.Translation(Vector((center_xy[0], center_xy[1], 0.0))) @ Matrix.Rotation(
        math.radians(rot_z_deg), 4, "Z"
    )
    hw = span_x * 0.5 + overhang
    hl = length_y * 0.5 + overhang * 0.6
    poly = [(-hw, eave_z), (0.0, ridge_z), (hw, eave_z), (hw - 0.18, eave_z - 0.22), (0.0, ridge_z - 0.32), (-hw + 0.18, eave_z - 0.22)]
    add_prism_extrude(bm_roof, poly, -hl, hl, transform=mat)
    # Faîtage décoratif ocre
    ridge_bar = make_box_bm((0.26, length_y + overhang * 1.2, 0.26), (0.0, 0.0, ridge_z + 0.06))
    bmesh.ops.transform(ridge_bar, matrix=mat, verts=ridge_bar.verts)
    append_bm(bm_trim, ridge_bar)


# ---------------------------------------------------------------------------
# Construction de la Cathédrale du Sacré-Cœur de Lomé
# ---------------------------------------------------------------------------

def build_cathedrale() -> Dict[str, object]:
    clear_scene()

    # Palette coloniale néo-gothique exacte de la Cathédrale de Lomé (6 matériaux exacts)
    m_wall = make_material("wall_plaster", (0.94, 0.90, 0.82), roughness=0.72)
    m_trim = make_material("trim_ochre", (0.76, 0.48, 0.23), roughness=0.65)
    m_roof = make_material("roof_slate", (0.24, 0.23, 0.27), metallic=0.10, roughness=0.56)
    m_glass = make_material("glass_tint", (0.05, 0.08, 0.15), metallic=0.35, roughness=0.08, coat=0.95)
    m_emissive = make_material(
        "window_emissive",
        (0.96, 0.78, 0.38),
        roughness=0.22,
        emission=(1.0, 0.74, 0.28),
        emission_strength=1.55,
    )
    m_gold = make_material("gold_cross", (0.92, 0.70, 0.16), metallic=0.94, roughness=0.18)

    bm_wall = bmesh.new()
    bm_trim = bmesh.new()
    bm_roof = bmesh.new()
    bm_glass = bmesh.new()
    bm_emissive = bmesh.new()
    bm_gold = bmesh.new()

    # =========================================================================
    # 1. SOCLE / PARVIS ET ESCALIER MONUMENTAL (z = 0.0000 -> 0.90)
    # =========================================================================
    # Soubassement principal de toute la cathédrale (y = -14.4 .. +16.8)
    add_box(bm_trim, (19.6, 20.6, 0.90), (0.0, -4.1, 0.45))   # Tours + Nef
    add_box(bm_trim, (20.2, 6.2, 0.90), (0.0, 8.8, 0.45))     # Transept
    # Socle polygonal abside
    apse_plinth_secs = [
        [(math.cos(a) * 5.2, 11.6 + math.sin(a) * 5.4, z) for a in [math.radians(d) for d in (0, 36, 72, 108, 144, 180)]]
        for z in (0.0, 0.90)
    ]
    loft_sections(bm_trim, apse_plinth_secs, cap_start=True, cap_end=True)

    # Grand escalier de parvis (5 marches descendant vers -Y jusqu'à y = -17.0, z_min = 0.0000)
    for step in range(5):
        sh = 0.18 * (5 - step)
        sy_depth = 0.56
        sy_center = -14.4 - step * sy_depth - sy_depth * 0.5
        sw = 9.6 + step * 0.55
        add_box(bm_trim, (sw, sy_depth + 0.04, sh), (0.0, sy_center, sh * 0.5))
    # Murets d'échiffre encadrant l'escalier
    for sx in (-1.0, 1.0):
        add_box(bm_wall, (0.65, 2.95, 1.05), (sx * 5.8, -15.7, 0.525))
        add_box(bm_trim, (0.82, 3.12, 0.18), (sx * 5.8, -15.7, 1.12))

    # =========================================================================
    # 2. FAÇADE OUEST MONUMENTALE + 2 TOURS-CLOCHERS JUMELLES (y = -14.2 .. -8.6)
    # =========================================================================
    # Corps central de façade entre les 2 tours (x = -4.3 .. +4.3, y = -14.1 .. -8.6)
    add_box(bm_wall, (8.8, 5.5, 14.3), (0.0, -11.35, 0.9 + 7.15))

    # Pignon triangulaire central gothique (z = 14.4 -> 19.8, plein jusqu'à la nef pour zéro jour!)
    gable_poly = [(-4.85, 14.4), (0.0, 19.85), (4.85, 14.4)]
    add_prism_extrude(bm_wall, gable_poly, -14.15, -13.20)
    # Corniche rampante ocre du pignon central + pinacle central + croix dorée
    for sx in (-1.0, 1.0):
        add_box(bm_trim, (7.45, 0.55, 0.34), (sx * 2.42, -14.08, 17.20), (0.0, sx * 48.2, 0.0))
    add_box(bm_trim, (9.4, 0.58, 0.38), (0.0, -14.15, 15.22))
    add_box(bm_trim, (9.4, 0.58, 0.30), (0.0, -14.15, 9.65))
    add_gold_cross(bm_gold, (0.0, -13.95, 19.90), height=2.1, arm_span=1.05, thickness=0.12)

    # Petit trio d'arcatures aveugles ogivales dans le pignon central
    for gx, gh in ((-1.55, 1.35), (0.0, 1.95), (1.55, 1.35)):
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(gx, -14.16, 15.55), rot_z_deg=0.0,
            width=0.88, rect_h=gh * 0.55, arch_h=gh * 0.45,
            frame_w=0.12, depth=0.22, with_mullion=False, emissive_window=True,
        )

    # --- PORCHE CENTRAL GOTHIQUE À TRIPLE VOUSSURE OGIVALE (y = -14.1 -> -15.0) ---
    # Avant-corps de porche + gâble pointu (wimperg)
    add_box(bm_wall, (5.8, 1.15, 7.6), (0.0, -14.55, 0.9 + 3.8))
    wimperg_poly = [(-3.05, 8.3), (0.0, 10.65), (3.05, 8.3)]
    add_prism_extrude(bm_wall, wimperg_poly, -15.10, -14.05)
    for sx in (-1.0, 1.0):
        add_box(bm_trim, (3.95, 0.42, 0.28), (sx * 1.54, -15.02, 9.55), (0.0, sx * 37.5, 0.0))
    add_gold_cross(bm_gold, (0.0, -14.95, 10.65), height=1.15, arm_span=0.58, thickness=0.08)

    # Triple voussure ogivale étagée en retrait + double porte sombre sculptée + tympan lumineux VISIBLE en avant !
    # Voussure 1 (plus large, au fond du porche), 2 (intermédiaire), 3 (encadrant les vantaux) -> chaque arche s'avance légèrement pour un effet étagé net!
    for vw, vrh, vah, y0, y1, mat_bm in (
        (2.45, 3.70, 2.85, -15.14, -14.88, bm_trim),
        (2.08, 3.58, 2.48, -15.22, -15.04, bm_wall),
        (1.72, 3.46, 2.12, -15.30, -15.14, bm_trim),
    ):
        v_poly = pointed_arch_profile_xz(vw, vrh, vah, segs_per_side=4)
        add_prism_extrude(mat_bm, v_poly, y0, y1, transform=Matrix.Translation(Vector((0.0, 0.0, 0.90))))

    # Double porte sculptée sombre (visible en avant des voussoirs étagés !)
    door_poly = pointed_arch_profile_xz(1.42, 3.36, 1.80, segs_per_side=4)
    add_prism_extrude(bm_roof, door_poly, -15.38, -15.22, transform=Matrix.Translation(Vector((0.0, 0.0, 0.90))))
    # Trumeau + linteau ocre sculpté + panneaux en relief sur vantaux
    add_box(bm_trim, (0.24, 0.14, 3.42), (0.0, -15.42, 0.9 + 1.71))
    add_box(bm_trim, (2.94, 0.16, 0.24), (0.0, -15.43, 0.9 + 3.38))
    for sx in (-1.0, 1.0):
        add_box(bm_trim, (0.86, 0.08, 2.45), (sx * 0.68, -15.40, 0.9 + 1.65))
    # Tympan ogival vitré lumineux au-dessus du linteau
    tymp_poly = pointed_arch_profile_xz(1.22, 0.16, 1.52, segs_per_side=4)
    add_prism_extrude(bm_emissive, tymp_poly, -15.45, -15.34, transform=Matrix.Translation(Vector((0.0, 0.0, 4.40))))

    # --- GRANDE ROSACE GOTHIQUE CENTRALE (z = 12.45, diamètre 4.2 m) ---
    rose_z = 12.45
    rose_y = -14.20
    # Moulure circulaire extérieure étagée (trim_ochre)
    append_bm(bm_trim, make_cylinder_bm(2.22, 2.15, 0.36, segs=16, center=(0.0, rose_y, rose_z), rot_deg=(90.0, 0.0, 0.0)))
    # Couronne vitrail sombre + disque central vitrail lumineux émissif (cylindres fermés -> normales garanties!)
    append_bm(bm_glass, make_cylinder_bm(1.94, 1.94, 0.08, segs=16, center=(0.0, rose_y - 0.17, rose_z), rot_deg=(90.0, 0.0, 0.0)))
    append_bm(bm_emissive, make_cylinder_bm(1.82, 1.82, 0.08, segs=16, center=(0.0, rose_y - 0.20, rose_z), rot_deg=(90.0, 0.0, 0.0)))
    # 12 rayons gothiques + anneau intermédiaire + moyeu central en pierre ocre
    append_bm(bm_trim, make_cylinder_bm(0.46, 0.46, 0.16, segs=10, center=(0.0, rose_y - 0.22, rose_z), rot_deg=(90.0, 0.0, 0.0)))
    append_bm(bm_emissive, make_cylinder_bm(0.30, 0.30, 0.18, segs=10, center=(0.0, rose_y - 0.23, rose_z), rot_deg=(90.0, 0.0, 0.0)))
    for k in range(12):
        ang = (2.0 * math.pi * k) / 12.0
        spoke = make_box_bm((0.11, 0.12, 1.86), (0.0, 0.0, 0.93))
        rot_m = Matrix.Translation(Vector((0.0, rose_y - 0.24, rose_z))) @ Matrix.Rotation(ang, 4, "Y")
        bmesh.ops.transform(spoke, matrix=rot_m, verts=spoke.verts)
        append_bm(bm_trim, spoke)
    # Anneau intermédiaire tracery (12 segments légers reliant les pétales)
    for k in range(12):
        ang = (2.0 * math.pi * (k + 0.5)) / 12.0
        mx = math.cos(ang) * 1.28
        mz = rose_z + math.sin(ang) * 1.28
        bar = make_box_bm((0.68, 0.10, 0.11), (0.0, 0.0, 0.0))
        rot_m = Matrix.Translation(Vector((mx, rose_y - 0.24, mz))) @ Matrix.Rotation(ang + math.pi * 0.5, 4, "Y")
        bmesh.ops.transform(bar, matrix=rot_m, verts=bar.verts)
        append_bm(bm_trim, bar)

    # --- 2 TOURS-CLOCHERS JUMELLES (x = +-6.85 m, y = -11.4 m, 5.2 m x 5.2 m) ---
    for sx in (-1.0, 1.0):
        tx = sx * 6.85
        ty = -11.40

        # Fût principal carré des 3 étages (z = 0.90 -> 19.60)
        add_box(bm_wall, (5.20, 5.20, 18.70), (tx, ty, 0.90 + 9.35))

        # Corniches ocre horizontales marquant les 3 niveaux + corniche haute crénelée
        for cz, ch, overhang in ((6.35, 0.36, 0.52), (12.60, 0.38, 0.56), (19.55, 0.50, 0.68)):
            add_box(bm_trim, (5.20 + overhang, 5.20 + overhang, ch), (tx, ty, cz))

        # Contreforts d'angle gothiques à 3 ressauts sur les 4 coins de chaque tour
        for cx_off in (-2.55, 2.55):
            for cy_off in (-2.55, 2.55):
                add_stepped_buttress(
                    bm_wall, bm_trim,
                    tx + cx_off, ty + cy_off, 0.90,
                    stages=[
                        (6.30, 1.15, 1.15),
                        (12.50, 0.92, 0.92),
                        (19.15, 0.72, 0.72),
                    ],
                )

        # Étage 1 (z = 0.9 .. 6.3) : Portail latéral gothique sur façade avant (-Y) + lancette latérale
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(tx, ty - 2.62, 1.05), rot_z_deg=0.0,
            width=1.75, rect_h=2.45, arch_h=1.25,
            frame_w=0.22, depth=0.34, with_mullion=True, emissive_window=False,
        )
        # Lueur de tympan sur portail tour
        tymp_t = pointed_arch_profile_xz(0.72, 0.25, 0.92, segs_per_side=4)
        add_prism_extrude(bm_emissive, tymp_t, ty - 2.84, ty - 2.70, transform=Matrix.Translation(Vector((tx, 0.0, 3.45))))

        # Étage 2 (z = 6.5 .. 12.4) : Grandes lancettes gothiques vitrail (avant & côté extérieur)
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(tx, ty - 2.62, 7.25), rot_z_deg=0.0,
            width=1.70, rect_h=2.85, arch_h=1.35,
            frame_w=0.22, depth=0.30, with_mullion=True, emissive_window=True,
        )
        side_rot = 90.0 if sx > 0 else -90.0
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(tx + sx * 2.62, ty, 7.25), rot_z_deg=side_rot,
            width=1.60, rect_h=2.85, arch_h=1.35,
            frame_w=0.20, depth=0.30, with_mullion=True, emissive_window=True,
        )

        # Étage 3 Beffroi (z = 13.0 .. 19.2) : Ouvertures ogivales à abat-sons sur les 4 faces !
        for face_rot, dx, dy in (
            (0.0, 0.0, -2.62),
            (180.0, 0.0, 2.62),
            (90.0, 2.62, 0.0),
            (-90.0, -2.62, 0.0),
        ):
            add_belfry_louver_opening(
                bm_trim, bm_roof, bm_emissive,
                center=(tx + dx, ty + dy, 13.55),
                rot_z_deg=face_rot,
                width=1.80, rect_h=3.10, arch_h=1.45,
            )

        # 4 Gâbles triangulaires décoratifs sur les 4 faces au sommet de la tour (z = 19.6 -> 21.8)
        for face_rot, dx, dy in (
            (0.0, 0.0, -2.55),
            (180.0, 0.0, 2.55),
            (90.0, 2.55, 0.0),
            (-90.0, -2.55, 0.0),
        ):
            mat_g = Matrix.Translation(Vector((tx + dx, ty + dy, 0.0))) @ Matrix.Rotation(math.radians(face_rot), 4, "Z")
            g_poly = [(-2.25, 19.6), (0.0, 22.1), (2.25, 19.6)]
            add_prism_extrude(bm_wall, g_poly, -0.22, 0.22, transform=mat_g)
            for gs in (-1.0, 1.0):
                bar = make_box_bm((3.45, 0.36, 0.22), (gs * 1.15, -0.04, 20.92), (0.0, gs * 48.0, 0.0))
                bmesh.ops.transform(bar, matrix=mat_g, verts=bar.verts)
                append_bm(bm_trim, bar)

        # 4 Clochetons / pinacles d'angle (signature néo-gothique de la Cathédrale de Lomé!)
        for cx_off in (-2.28, 2.28):
            for cy_off in (-2.28, 2.28):
                px, py = tx + cx_off, ty + cy_off
                add_box(bm_wall, (0.76, 0.76, 2.30), (px, py, 19.6 + 1.15))
                add_box(bm_trim, (0.90, 0.90, 0.20), (px, py, 21.95))
                # Fléchette octogonale de pinacle
                append_bm(bm_roof, make_cylinder_bm(0.42, 0.03, 2.40, segs=8, center=(px, py, 23.20)))
                append_bm(bm_gold, make_cylinder_bm(0.06, 0.02, 0.45, segs=6, center=(px, py, 24.55)))

        # Tambour octogonal de transition + GRANDE FLÈCHE OCTOGONALE POINTUE (z = 19.6 -> 31.6)
        append_bm(bm_wall, make_cylinder_bm(2.15, 2.02, 1.65, segs=8, center=(tx, ty, 20.42), rot_deg=(0.0, 0.0, 22.5)))
        append_bm(bm_trim, make_cylinder_bm(2.22, 2.15, 0.28, segs=8, center=(tx, ty, 21.25), rot_deg=(0.0, 0.0, 22.5)))
        # Flèche octogonale ardoise élancée (hauteur 10.35 m -> sommet 31.60 m!)
        append_bm(bm_roof, make_cylinder_bm(2.05, 0.08, 10.35, segs=8, center=(tx, ty, 21.25 + 5.175), rot_deg=(0.0, 0.0, 22.5)))
        # Anneaux de ceinture ocre sur la flèche pour relief néo-gothique
        for fz, fr in ((24.6, 1.44), (27.8, 0.84), (30.2, 0.38)):
            append_bm(bm_trim, make_cylinder_bm(fr, fr * 0.96, 0.22, segs=8, center=(tx, ty, fz), rot_deg=(0.0, 0.0, 22.5)))
        # GRANDE CROIX DORÉE AU SOMMET (z = 31.55 -> 34.00 m exact!)
        add_gold_cross(bm_gold, (tx, ty, 31.55), height=2.32, arm_span=1.22, thickness=0.14)

    # =========================================================================
    # 3. NEF BASILICALE + BAS-CÔTÉS + CONTREFORTS + VITRAUX (y = -8.8 .. +6.0)
    # =========================================================================
    nave_len = 14.8
    nave_cy = -1.40
    # Vaisseau central haut (largeur 9.8 m, z = 0.9 -> 14.4)
    add_box(bm_wall, (9.8, nave_len, 13.5), (0.0, nave_cy, 0.9 + 6.75))
    # Corniche supérieure ocre nef
    add_box(bm_trim, (10.3, nave_len + 0.2, 0.36), (0.0, nave_cy, 14.42))
    # Toit à double pente continu de la façade (-13.95) jusqu'au centre du transept (+8.85) -> ZERO vide !
    add_gable_roof(
        bm_roof, bm_trim,
        (0.0, -2.55),
        span_x=10.0,
        length_y=22.8,
        eave_z=14.45,
        ridge_z=19.65,
        overhang=0.25,
    )

    # Bas-côtés gauche & droit (x = +-4.9 .. +-8.8, z = 0.9 -> 7.6)
    for sx in (-1.0, 1.0):
        add_box(bm_wall, (4.0, nave_len, 6.7), (sx * 6.85, nave_cy, 0.9 + 3.35))
        add_box(bm_trim, (4.25, nave_len + 0.2, 0.28), (sx * 6.85, nave_cy, 7.62))

        # Toiture en appentis (lean-to) inclinée sur chaque bas-côté
        lean_poly = [
            (sx * 4.85, 9.65),
            (sx * 9.15, 7.45),
            (sx * 9.15, 7.22),
            (sx * 4.85, 9.38),
        ]
        if sx < 0:
            lean_poly = list(reversed(lean_poly))
        add_prism_extrude(bm_roof, lean_poly, -8.9, 6.1)

        # 4 travées rythmées (contreforts extérieurs + vitraux bas-côté + fenêtres hautes clerestory)
        bay_ys = (-6.95, -3.25, 0.45, 4.15)
        rot_side = 90.0 if sx > 0 else -90.0
        for by in bay_ys:
            # Fenêtre ogivale bas-côté (grande lancette à vitrail lumineux)
            add_gothic_window(
                bm_trim, bm_emissive, bm_glass,
                center=(sx * 8.88, by, 2.35), rot_z_deg=rot_side,
                width=1.65, rect_h=2.75, arch_h=1.25,
                frame_w=0.20, depth=0.30, with_mullion=True, emissive_window=True,
            )
            # Fenêtre haute clerestory nef
            add_gothic_window(
                bm_trim, bm_emissive, bm_glass,
                center=(sx * 4.92, by, 10.15), rot_z_deg=rot_side,
                width=1.45, rect_h=1.85, arch_h=1.05,
                frame_w=0.18, depth=0.28, with_mullion=True, emissive_window=True,
            )

        # Contreforts rythmés entre les travées (5 par côté)
        for butt_y in (-8.80, -5.10, -1.40, 2.30, 6.00):
            add_stepped_buttress(
                bm_wall, bm_trim,
                sx * 9.25, butt_y, 0.90,
                stages=[
                    (4.40, 0.95, 0.85),
                    (7.85, 0.72, 0.68),
                ],
            )
            # Petit arc-boutant / pilastre haut sur la nef
            add_box(bm_wall, (0.55, 0.62, 4.6), (sx * 5.05, butt_y, 12.0))
            add_box(bm_trim, (0.70, 0.76, 0.22), (sx * 5.05, butt_y, 14.35))

    # =========================================================================
    # 4. TRANSEPT SAILLANT + FLÉCHETTE DE CROISÉE (y = +6.0 .. +11.6, x = -10..+10)
    # =========================================================================
    tr_cy = 8.80
    tr_len = 5.80
    add_box(bm_wall, (19.6, tr_len, 13.5), (0.0, tr_cy, 0.9 + 6.75))
    add_box(bm_trim, (20.0, tr_len + 0.35, 0.36), (0.0, tr_cy, 14.42))

    # Toiture croisée du transept (faîtage le long de X, rot_z = 90 deg)
    add_gable_roof(bm_roof, bm_trim, (0.0, tr_cy), span_x=tr_len + 0.3, length_y=19.8, eave_z=14.45, ridge_z=19.65, rot_z_deg=90.0, overhang=0.35)

    # Façades Nord & Sud du transept (x = +-9.8) : pignon + triple lancette + oculus + croix
    for sx in (-1.0, 1.0):
        rot_tr = 90.0 if sx > 0 else -90.0
        mat_tr = Matrix.Translation(Vector((sx * 9.85, tr_cy, 0.0))) @ Matrix.Rotation(math.radians(rot_tr), 4, "Z")
        tr_gable = [(-tr_len * 0.5 - 0.1, 14.4), (0.0, 19.65), (tr_len * 0.5 + 0.1, 14.4)]
        add_prism_extrude(bm_wall, tr_gable, -0.35, 0.35, transform=mat_tr)
        for gs in (-1.0, 1.0):
            r_bar = make_box_bm((4.55, 0.44, 0.28), (gs * 1.52, -0.22, 17.08), (0.0, gs * 60.5, 0.0))
            bmesh.ops.transform(r_bar, matrix=mat_tr, verts=r_bar.verts)
            append_bm(bm_trim, r_bar)

        add_gold_cross(bm_gold, (sx * 9.95, tr_cy, 19.70), height=1.55, arm_span=0.80, thickness=0.10)

        # Contreforts aux coins du transept
        for dy_t in (-2.95, 2.95):
            add_stepped_buttress(
                bm_wall, bm_trim,
                sx * 9.95, tr_cy + dy_t, 0.90,
                stages=[(6.5, 1.05, 1.05), (14.2, 0.80, 0.80)],
            )

        # Grande fenêtre triple-lancette gothique + rosace oculus de transept
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(sx * 9.88, tr_cy, 4.20), rot_z_deg=rot_tr,
            width=2.65, rect_h=4.20, arch_h=1.95,
            frame_w=0.24, depth=0.34, with_mullion=True, emissive_window=True,
        )
        # Rosace oculus supérieure de transept
        oc_mat = Matrix.Translation(Vector((sx * 9.96, tr_cy, 12.10))) @ Matrix.Rotation(math.radians(rot_tr), 4, "Z")
        c1 = make_cylinder_bm(1.18, 1.15, 0.34, segs=16, center=(0.0, 0.0, 0.0), rot_deg=(90.0, 0.0, 0.0))
        bmesh.ops.transform(c1, matrix=oc_mat, verts=c1.verts)
        append_bm(bm_trim, c1)
        c2 = make_cylinder_bm(0.92, 0.92, 0.38, segs=16, center=(0.0, -0.05, 0.0), rot_deg=(90.0, 0.0, 0.0))
        bmesh.ops.transform(c2, matrix=oc_mat, verts=c2.verts)
        append_bm(bm_emissive, c2)

    # Fléchette / clocheton de croisée du transept (z = 19.2 -> 25.0)
    append_bm(bm_wall, make_cylinder_bm(1.15, 1.08, 2.20, segs=8, center=(0.0, tr_cy, 20.10)))
    append_bm(bm_trim, make_cylinder_bm(1.24, 1.18, 0.24, segs=8, center=(0.0, tr_cy, 21.20)))
    append_bm(bm_roof, make_cylinder_bm(1.10, 0.06, 3.60, segs=8, center=(0.0, tr_cy, 23.00)))
    add_gold_cross(bm_gold, (0.0, tr_cy, 24.75), height=1.35, arm_span=0.70, thickness=0.09)

    # =========================================================================
    # 5. CHŒUR & ABSIDE POLYGONALE À 5 PANS (y = +11.6 .. +17.0)
    # =========================================================================
    apse_cy = 11.60
    apse_r = 4.95
    # 6 sommets formant un demi-polygone à 5 pans face à +Y (0 -> 180 deg)
    apse_angles = [math.radians(d) for d in (0.0, 36.0, 72.0, 108.0, 144.0, 180.0)]
    apse_ring_bot = [(math.cos(a) * apse_r, apse_cy + math.sin(a) * (apse_r * 1.04), 0.90) for a in apse_angles]
    apse_ring_top = [(math.cos(a) * apse_r, apse_cy + math.sin(a) * (apse_r * 1.04), 13.85) for a in apse_angles]
    loft_sections(bm_wall, [apse_ring_bot, apse_ring_top], cap_start=True, cap_end=True)

    # Corniche polygonale ocre en haut de l'abside
    corn_bot = [(math.cos(a) * (apse_r + 0.28), apse_cy + math.sin(a) * (apse_r * 1.04 + 0.28), 13.75) for a in apse_angles]
    corn_top = [(math.cos(a) * (apse_r + 0.34), apse_cy + math.sin(a) * (apse_r * 1.04 + 0.34), 14.12) for a in apse_angles]
    loft_sections(bm_trim, [corn_bot, corn_top], cap_start=True, cap_end=True)

    # Toiture polygonale en poivrière demi-conique sur l'abside (z = 14.0 -> 18.6)
    roof_base = [(math.cos(a) * (apse_r + 0.42), apse_cy + math.sin(a) * (apse_r * 1.04 + 0.42), 14.05) for a in apse_angles]
    roof_peak = [(math.cos(a) * 0.12, apse_cy + 0.25 + math.sin(a) * 0.12, 18.75) for a in apse_angles]
    loft_sections(bm_roof, [roof_base, roof_peak], cap_start=True, cap_end=True)

    # Contreforts aux 4 angles intermédiaires + 5 grands vitraux de chœur sur chaque pan
    for idx in range(5):
        a0, a1 = apse_angles[idx], apse_angles[idx + 1]
        amid = 0.5 * (a0 + a1)
        wx = math.cos(amid) * (apse_r * 0.96)
        wy = apse_cy + math.sin(amid) * (apse_r * 1.00)
        # Normale sortante = (cos(amid), sin(amid)); fenêtre locale face -Y donc rot_z = deg(amid) + 90
        w_rot = math.degrees(amid) + 90.0
        add_gothic_window(
            bm_trim, bm_emissive, bm_glass,
            center=(wx, wy, 4.10), rot_z_deg=w_rot,
            width=1.55, rect_h=4.60, arch_h=1.75,
            frame_w=0.18, depth=0.30, with_mullion=True, emissive_window=True,
        )
        if idx > 0:
            bx = math.cos(a0) * (apse_r + 0.32)
            by = apse_cy + math.sin(a0) * (apse_r * 1.04 + 0.32)
            add_stepped_buttress(
                bm_wall, bm_trim,
                bx, by, 0.90,
                stages=[(7.2, 0.86, 0.86), (13.6, 0.66, 0.66)],
            )

    # =========================================================================
    # Création des objets par matériau + fusion en un seul mesh propre `cathedrale_lome`
    # Note : UVs [0, 1] continus sur trim/glass/emissive/gold -> quantize UV actif (< 320 Ko!)
    # =========================================================================
    parts = [
        create_obj_from_bm("cath_wall", bm_wall, m_wall, smooth=False, uv_scale=0.18),
        create_obj_from_bm("cath_trim", bm_trim, m_trim, smooth=False, uv_mode="smooth"),
        create_obj_from_bm("cath_roof", bm_roof, m_roof, smooth=False, uv_scale=0.20),
        create_obj_from_bm("cath_glass", bm_glass, m_glass, smooth=False, uv_mode="smooth", recalc_normals=False),
        create_obj_from_bm("cath_emissive", bm_emissive, m_emissive, smooth=False, uv_mode="smooth", recalc_normals=False),
        create_obj_from_bm("cath_gold", bm_gold, m_gold, smooth=True, uv_mode="smooth"),
    ]

    bake_and_join(parts, "cathedrale_lome", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)

    out_path = os.path.join(OUT_DIR, "cathedrale_lome.glb")
    stats = export_glb(out_path)
    return stats


def main() -> None:
    stats = build_cathedrale()
    z_min = stats["bounds_min"][2]
    if abs(z_min) > 0.005:
        raise RuntimeError(f"cathedrale_lome.glb: z_min={z_min} != 0.0000")
    print(
        f"[OK] cathedrale_lome.glb | {stats['file_kb']:6.1f} Ko | {stats['tris']:5d} tris | "
        f"size={stats['size']} | z_min={z_min:+.4f}"
    )
    print("CATHEDRALE_STATS:" + json.dumps(stats))


if __name__ == "__main__":
    main()
