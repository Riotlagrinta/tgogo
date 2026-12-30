r"""
Lot B2 — Génération procédurale haute qualité (Blender 5.3.1) des 4 lieux cultes
architecturaux de Lomé (.glb dans public/models/) :
  - palais_de_lome.glb  (~42 m x 22 m x 15 m)
  - maquis_mono.glb     (~18 m x 14 m x 6.5 m)
  - grand_marche.glb    (~34 m x 26 m x 12 m)
  - garage_228.glb      (~22 m x 16 m x 7.5 m)

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\build_landmarks.py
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
    add_bevel,
    add_solidify,
    add_subsurf,
    bake_and_join,
    clear_scene,
    create_obj_from_bm,
    export_glb,
    loft_sections,
    make_box_bm,
    make_cylinder_bm,
    make_lathe,
    make_material,
    make_tube_along_path,
    snap_scene_to_ground,
)

PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


# ---------------------------------------------------------------------------
# Helpers architecturaux BMesh (arches, colonnes, toits en croupe, parasols)
# ---------------------------------------------------------------------------

def append_bm(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
    """Copie un BMesh source dans dst en préservant le partage topologique des sommets."""
    vmap = [dst.verts.new(v.co) for v in src.verts]
    for f in src.faces:
        try:
            dst.faces.new([vmap[v.index] for v in f.verts])
        except ValueError:
            pass
    src.free()


def make_arch_spandrel_bm(
    span: float,
    thickness: float,
    spring_z: float,
    top_z: float,
    arch_radius: float,
    segs: int = 8,
    center_xy: Tuple[float, float] = (0.0, 0.0),
    rot_z_deg: float = 0.0,
) -> bmesh.types.BMesh:
    """
    Crée un vrai tympan d'arche en plein cintre (spandrel) entre deux colonnes :
    bord inférieur semi-circulaire, bord supérieur droit à top_z.
    Orienté initialement le long de X, épaisseur le long de Y.
    """
    bm = bmesh.new()
    half_s = span * 0.5
    ht = thickness * 0.5

    # Points de la face avant (y = -ht) et arrière (y = +ht)
    # Le long de X de -half_s à +half_s : pour chaque segment de l'arc, associe un point sur la ligne haute top_z
    bottom_pts: List[Tuple[float, float]] = [(-half_s, spring_z)]
    for i in range(segs + 1):
        ang = math.pi * (1.0 - i / segs)  # pi -> 0 (gauche -> droite)
        ax = math.cos(ang) * arch_radius
        az = spring_z + math.sin(ang) * arch_radius
        bottom_pts.append((ax, az))
    bottom_pts.append((half_s, spring_z))

    top_pts: List[Tuple[float, float]] = [(x, top_z) for (x, _z) in bottom_pts]

    n = len(bottom_pts)
    f_bot = [bm.verts.new(Vector((x, -ht, z))) for x, z in bottom_pts]
    f_top = [bm.verts.new(Vector((x, -ht, z))) for x, z in top_pts]
    b_bot = [bm.verts.new(Vector((x, ht, z))) for x, z in bottom_pts]
    b_top = [bm.verts.new(Vector((x, ht, z))) for x, z in top_pts]

    for i in range(n - 1):
        # Face avant (-Y)
        bm.faces.new((f_bot[i], f_bot[i + 1], f_top[i + 1], f_top[i]))
        # Face arrière (+Y)
        bm.faces.new((b_bot[i + 1], b_bot[i], b_top[i], b_top[i + 1]))
        # Intrado (dessous de l'arche)
        bm.faces.new((f_bot[i + 1], f_bot[i], b_bot[i], b_bot[i + 1]))
        # Extrado (dessus)
        bm.faces.new((f_top[i], f_top[i + 1], b_top[i + 1], b_top[i]))

    # Ferme extrémités gauche et droite
    bm.faces.new((b_bot[0], f_bot[0], f_top[0], b_top[0]))
    bm.faces.new((f_bot[-1], b_bot[-1], b_top[-1], f_top[-1]))

    mat = Matrix.Translation(Vector((center_xy[0], center_xy[1], 0.0))) @ Matrix.Rotation(
        math.radians(rot_z_deg), 4, "Z"
    )
    bmesh.ops.transform(bm, matrix=mat, verts=bm.verts)
    return bm


def make_hip_roof_bm(
    w_base: float,
    d_base: float,
    w_ridge: float,
    d_ridge: float,
    z_base: float,
    z_top: float,
    center_xy: Tuple[float, float] = (0.0, 0.0),
    curve_sag: float = 0.0,
) -> bmesh.types.BMesh:
    """Construit une toiture en croupe (4 pans), avec courbure concave optionnelle."""
    bm = bmesh.new()
    cx, cy = center_xy
    steps = 4 if abs(curve_sag) > 1e-4 else 1
    rings: List[List[Tuple[float, float, float]]] = []
    for k in range(steps + 1):
        t = k / steps
        hw = (w_base * (1.0 - t) + w_ridge * t) * 0.5
        hd = (d_base * (1.0 - t) + d_ridge * t) * 0.5
        sag = -curve_sag * math.sin(math.pi * t)
        z = z_base + (z_top - z_base) * t + sag
        rings.append([
            (cx - hw, cy - hd, z),
            (cx + hw, cy - hd, z),
            (cx + hw, cy + hd, z),
            (cx - hw, cy + hd, z),
        ])
    loft_sections(bm, rings, cap_start=True, cap_end=True)
    return bm


def append_column_bm(
    bm: bmesh.types.BMesh,
    x: float,
    y: float,
    z0: float,
    z1: float,
    radius: float,
    segs: int = 8,
) -> None:
    """Ajoute une colonne néo-classique complète (socle + fût galbé + chapiteau) dans un BMesh."""
    h = z1 - z0
    profile = [
        (radius * 1.36, z0),
        (radius * 1.00, z0 + h * 0.10),
        (radius * 0.92, z0 + h * 0.89),
        (radius * 1.34, z1),
    ]
    make_lathe(bm, profile, segs=segs, axis="Z", center=(x, y, 0.0), closed_profile=False)


# ---------------------------------------------------------------------------
# 1. PALAIS DE LOMÉ (palais_de_lome.glb) — ~42 m x 22 m x 15 m
# ---------------------------------------------------------------------------

def build_palais_de_lome() -> Dict[str, object]:
    clear_scene()

    m_white = make_material("palais_stucco_white", (0.93, 0.91, 0.87), roughness=0.68)
    m_cream = make_material("palais_trim_cream", (0.86, 0.82, 0.74), roughness=0.62)
    m_stone = make_material("palais_stone_plinth", (0.64, 0.60, 0.54), roughness=0.82)
    m_roof = make_material("palais_terracotta", (0.68, 0.24, 0.14), roughness=0.72)
    m_shutter = make_material("palais_shutter_green", (0.14, 0.34, 0.22), roughness=0.65)
    m_glass = make_material("glass_tint", (0.04, 0.08, 0.12), metallic=0.35, roughness=0.08, coat=0.9)
    m_gold = make_material("gold_accent", (0.86, 0.66, 0.18), metallic=0.88, roughness=0.22)
    m_flag_g = make_material("togo_green", (0.04, 0.42, 0.18), roughness=0.75)
    m_flag_y = make_material("togo_yellow", (0.95, 0.76, 0.08), roughness=0.75)
    m_flag_r = make_material("togo_red", (0.78, 0.10, 0.12), roughness=0.75)

    parts: List[bpy.types.Object] = []

    # Socle en pierre taillée (42.0 m x 21.6 m, z = 0..1.4)
    parts.append(create_obj_from_bm("plinth_base", make_box_bm((42.0, 20.6, 0.70), (0.0, 0.4, 0.35)), m_stone, smooth=False))
    parts.append(create_obj_from_bm("plinth_upper", make_box_bm((40.6, 19.4, 0.75), (0.0, 0.4, 1.075)), m_cream, smooth=False))

    # Corps central intérieur du palais (en retrait des galeries à arches sur 2 niveaux)
    parts.append(create_obj_from_bm("core_body", make_box_bm((33.4, 12.6, 8.2), (0.0, 0.4, 5.50)), m_white, smooth=False))

    # Avant-corps central en saillie (façade d'honneur -Y)
    parts.append(create_obj_from_bm("central_pavilion", make_box_bm((11.6, 16.4, 8.4), (0.0, 0.0, 5.60)), m_white, smooth=False))

    # Dalles de plancher / corniches intermédiaire (z=5.45) et haute (z=9.45)
    parts.append(create_obj_from_bm("slab_mid", make_box_bm((40.4, 19.2, 0.42), (0.0, 0.4, 5.45)), m_cream, smooth=False))
    parts.append(create_obj_from_bm("cornice_top", make_box_bm((41.2, 20.0, 0.52), (0.0, 0.4, 9.55)), m_cream, smooth=False))

    # Galeries à COLONNES CYLINDRIQUES & ARCHES tout autour (RDC + Étage !)
    bm_cols = bmesh.new()
    bm_arches = bmesh.new()

    x_bays = [-18.8, -14.1, -9.4, -4.7, 0.0, 4.7, 9.4, 14.1, 18.8]
    y_front = -8.6
    y_back = 9.4
    y_sides = [-2.6, 3.4]

    for z_floor, z_ceil in ((1.45, 5.25), (5.65, 9.30)):
        spring_z = z_floor + 2.35
        # Façades Avant (-Y) et Arrière (+Y)
        for y_line in (y_front, y_back):
            for x in x_bays:
                append_column_bm(bm_cols, x, y_line, z_floor, z_ceil, radius=0.32, segs=8)
            for i in range(len(x_bays) - 1):
                x0, x1 = x_bays[i], x_bays[i + 1]
                span = x1 - x0
                bm_a = make_arch_spandrel_bm(
                    span=span - 0.18,
                    thickness=0.52,
                    spring_z=spring_z,
                    top_z=z_ceil,
                    arch_radius=min(span * 0.36, 1.32),
                    segs=6,
                    center_xy=((x0 + x1) * 0.5, y_line),
                    rot_z_deg=0.0,
                )
                append_bm(bm_arches, bm_a)

        # Façades Latérales (-X et +X)
        y_all = [y_front] + y_sides + [y_back]
        for x_line in (-18.8, 18.8):
            for y in y_sides:
                append_column_bm(bm_cols, x_line, y, z_floor, z_ceil, radius=0.32, segs=8)
            for i in range(len(y_all) - 1):
                y0, y1 = y_all[i], y_all[i + 1]
                span = y1 - y0
                bm_a = make_arch_spandrel_bm(
                    span=span - 0.18,
                    thickness=0.52,
                    spring_z=spring_z,
                    top_z=z_ceil,
                    arch_radius=min(span * 0.36, 1.35),
                    segs=6,
                    center_xy=(x_line, (y0 + y1) * 0.5),
                    rot_z_deg=90.0,
                )
                append_bm(bm_arches, bm_a)

    parts.append(create_obj_from_bm("palais_columns", bm_cols, m_white, smooth=True))
    parts.append(create_obj_from_bm("palais_arches", bm_arches, m_white, smooth=False))

    # Balustrades de la galerie supérieure (z = 5.65..6.65) + RDC (sauf entrée centrale)
    bm_bal = bmesh.new()
    # Main courante & balustres sur le pourtour étage
    for y_line in (y_front, y_back):
        for i in range(len(x_bays) - 1):
            x0, x1 = x_bays[i], x_bays[i + 1]
            xm = (x0 + x1) * 0.5
            for bm_part in (
                make_box_bm((x1 - x0 - 0.5, 0.24, 0.12), (xm, y_line, 6.62)),
                make_box_bm((x1 - x0 - 0.5, 0.22, 0.12), (xm, y_line, 5.72)),
            ):
                append_bm(bm_bal, bm_part)
            for k in range(3):
                bx = x0 + 0.85 + (x1 - x0 - 1.70) * (k / 2.0)
                append_bm(bm_bal, make_box_bm((0.12, 0.12, 0.86), (bx, y_line, 6.17)))

    # Balustrade RDC (sauf les 2 travées centrales avant pour l'escalier d'honneur)
    for i in range(len(x_bays) - 1):
        if i in (3, 4):
            continue
        x0, x1 = x_bays[i], x_bays[i + 1]
        xm = (x0 + x1) * 0.5
        append_bm(bm_bal, make_box_bm((x1 - x0 - 0.5, 0.24, 0.88), (xm, y_front, 1.90)))

    parts.append(create_obj_from_bm("palais_balustrades", bm_bal, m_cream, smooth=False))

    # DOUBLE ESCALIER D'HONNEUR MAJESTUEUX (façade avant -Y : palier central + 2 volées symétriques !)
    # Palier avancé devant l'entrée centrale
    parts.append(create_obj_from_bm("stair_landing", make_box_bm((8.6, 3.0, 1.45), (0.0, -10.2, 0.725)), m_stone, smooth=False))
    parts.append(create_obj_from_bm("stair_landing_rail_f", make_box_bm((4.4, 0.36, 0.95), (0.0, -11.55, 1.92)), m_cream, smooth=False))

    # Marches centrales + 2 volées latérales symétriques posées exactement sur z = 0.0 !
    num_steps = 8
    sh = 1.45 / num_steps
    for s in range(num_steps):
        step_h = (s + 1) * sh
        # Volée gauche (+X) et droite (-X) descendant vers l'extérieur (marche haute près du palier, basse à l'extérieur)
        for sx in (-1.0, 1.0):
            x_step = sx * (4.30 + (num_steps - 1 - s) * 0.50)
            parts.append(
                create_obj_from_bm(
                    f"step_side_{sx}_{s}",
                    make_box_bm((0.54, 2.55, step_h), (x_step, -10.15, step_h * 0.5)),
                    m_stone,
                    smooth=False,
                )
            )
    # Limons inclinés descendant proprement le long des deux volées
    for sx in (-1.0, 1.0):
        for sy_off in (-11.42, -8.88):
            parts.append(
                create_obj_from_bm(
                    f"stair_cheek_{sx}_{sy_off}",
                    make_box_bm((4.4, 0.34, 0.72), (sx * 6.15, sy_off, 1.15), (0.0, sx * 19.0, 0.0)),
                    m_cream,
                    smooth=False,
                )
            )

    # Fenêtres à persiennes vertes néo-coloniales sur les façades du corps central
    bm_win = bmesh.new()
    bm_shut = bmesh.new()
    for z_w in (3.25, 7.35):
        for x_w in (-14.8, -11.0, -7.2, 0.0, 7.2, 11.0, 14.8):
            for y_w in (-5.95, 6.75):
                for b_t, target in (
                    (make_box_bm((1.35, 0.16, 2.35), (x_w, y_w, z_w)), bm_win),
                    (make_box_bm((0.46, 0.18, 2.35), (x_w - 0.95, y_w, z_w)), bm_shut),
                    (make_box_bm((0.46, 0.18, 2.35), (x_w + 0.95, y_w, z_w)), bm_shut),
                ):
                    append_bm(target, b_t)
    parts.append(create_obj_from_bm("palais_windows", bm_win, m_glass, smooth=False))
    parts.append(create_obj_from_bm("palais_shutters", bm_shut, m_shutter, smooth=False))

    # FRONTON TRIANGULAIRE CENTRAL (façade -Y) + médaillon doré + mât drapeau Togo
    bm_ped = bmesh.new()
    ped_front = [(-6.2, -9.15, 9.75), (6.2, -9.15, 9.75), (0.0, -9.15, 12.65)]
    ped_back = [(-6.2, -7.85, 9.75), (6.2, -7.85, 9.75), (0.0, -7.85, 12.65)]
    vf = [bm_ped.verts.new(Vector(p)) for p in ped_front]
    vb = [bm_ped.verts.new(Vector(p)) for p in ped_back]
    bm_ped.faces.new((vf[0], vf[1], vf[2]))
    bm_ped.faces.new((vb[2], vb[1], vb[0]))
    for i in range(3):
        j = (i + 1) % 3
        bm_ped.faces.new((vf[i], vb[i], vb[j], vf[j]))
    parts.append(create_obj_from_bm("fronton_central", bm_ped, m_white, smooth=False))

    # Corniches rampantes du fronton en V inversé (^ épousant exactement la pente du fronton) + médaillon doré
    for sx in (-1.0, 1.0):
        parts.append(
            create_obj_from_bm(
                f"ped_cornice_{sx}",
                make_box_bm((7.05, 1.55, 0.30), (sx * 3.10, -8.55, 11.24), (0.0, sx * 25.0, 0.0)),
                m_cream,
                smooth=False,
            )
        )
    parts.append(
        create_obj_from_bm(
            "ped_medallion",
            make_cylinder_bm(0.75, 0.75, 0.20, segs=16, center=(0.0, -9.20, 11.05), rot_deg=(90.0, 0.0, 0.0)),
            m_gold,
            smooth=True,
        )
    )

    # TOITURE TERRACOTTA EN CROUPE (4 pans) + faîtière + lucarnes !
    parts.append(
        create_obj_from_bm(
            "main_hip_roof",
            make_hip_roof_bm(42.2, 21.0, 24.0, 2.2, z_base=9.75, z_top=14.65, center_xy=(0.0, 0.4), curve_sag=0.18),
            m_roof,
            smooth=False,
        )
    )
    # Toit en croupe du pavillon central
    parts.append(
        create_obj_from_bm(
            "center_roof",
            make_hip_roof_bm(13.0, 18.6, 4.0, 10.0, z_base=9.80, z_top=14.85, center_xy=(0.0, 0.0)),
            m_roof,
            smooth=False,
        )
    )
    # Faîtière crénelée crème + épis dorés
    parts.append(create_obj_from_bm("roof_ridge", make_box_bm((24.6, 0.55, 0.42), (0.0, 0.4, 14.80)), m_cream, smooth=False))
    for fx in (-12.0, 12.0):
        parts.append(create_obj_from_bm(f"finial_{fx}", make_cylinder_bm(0.18, 0.04, 0.90, segs=10, center=(fx, 0.4, 15.30)), m_gold, smooth=True))

    # Lucarnes de toit (dormers) symétriques sur la façade avant et arrière
    for y_sign, y_d in ((-1.0, -6.2), (1.0, 7.0)):
        for x_d in (-11.2, 11.2):
            parts.append(create_obj_from_bm(f"dormer_box_{x_d}_{y_d}", make_box_bm((2.2, 2.0, 1.8), (x_d, y_d, 11.6)), m_white, smooth=False))
            parts.append(create_obj_from_bm(f"dormer_win_{x_d}_{y_d}", make_box_bm((1.1, 0.20, 1.1), (x_d, y_d + y_sign * 0.98, 11.55)), m_glass, smooth=False))
            parts.append(
                create_obj_from_bm(
                    f"dormer_roof_{x_d}_{y_d}",
                    make_hip_roof_bm(2.6, 2.4, 0.2, 1.6, z_base=12.45, z_top=13.35, center_xy=(x_d, y_d)),
                    m_roof,
                    smooth=False,
                )
            )

    # Mât du drapeau togolais sur le fronton
    parts.append(create_obj_from_bm("flagpole", make_cylinder_bm(0.08, 0.05, 3.2, segs=10, center=(0.0, -8.5, 14.1)), m_cream, smooth=True))
    parts.append(create_obj_from_bm("flag_g", make_box_bm((1.8, 0.05, 0.95), (0.95, -8.5, 15.15)), m_flag_g, smooth=False))
    parts.append(create_obj_from_bm("flag_y", make_box_bm((1.8, 0.06, 0.32), (0.95, -8.5, 15.15)), m_flag_y, smooth=False))
    parts.append(create_obj_from_bm("flag_r", make_box_bm((0.72, 0.07, 0.56), (0.40, -8.5, 15.34)), m_flag_r, smooth=False))

    bake_and_join(parts, "palais_de_lome", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)
    return export_glb(os.path.join(OUT_DIR, "palais_de_lome.glb"))


# ---------------------------------------------------------------------------
# 2. MAQUIS PLAGE DU MONO (maquis_mono.glb) — ~18 m x 14 m x 6.5 m
# ---------------------------------------------------------------------------

def build_maquis_mono() -> Dict[str, object]:
    clear_scene()

    m_deck = make_material("maquis_wood_deck", (0.44, 0.27, 0.14), roughness=0.80)
    m_sand_trim = make_material("maquis_sand_stone", (0.82, 0.72, 0.52), roughness=0.88)
    m_timber = make_material("maquis_palm_timber", (0.30, 0.17, 0.08), roughness=0.85)
    m_thatch = make_material("maquis_thatch_straw", (0.72, 0.55, 0.24), roughness=0.92)
    m_thatch_dark = make_material("maquis_thatch_shadow", (0.52, 0.38, 0.15), roughness=0.94)
    m_bamboo = make_material("maquis_bamboo", (0.68, 0.52, 0.26), roughness=0.72)
    m_bar_top = make_material("maquis_bar_top", (0.24, 0.13, 0.07), roughness=0.35, coat=0.5)
    m_lamp = make_material("headlight_emissive", (1.0, 0.85, 0.50), emission=(1.0, 0.80, 0.35), emission_strength=1.5)
    m_umb_r = make_material("umbrella_coral", (0.88, 0.22, 0.14), roughness=0.72)
    m_umb_t = make_material("umbrella_turquoise", (0.06, 0.58, 0.62), roughness=0.72)
    m_umb_y = make_material("umbrella_gold", (0.95, 0.74, 0.10), roughness=0.72)
    m_bottle_g = make_material("bottle_green", (0.06, 0.40, 0.14), metallic=0.1, roughness=0.15, coat=0.9)

    parts: List[bpy.types.Object] = []

    # Terrasse côtière en bois + bordure pierre sable (~18 m x 14 m, z = 0..0.34)
    parts.append(create_obj_from_bm("sand_apron", make_box_bm((18.0, 14.0, 0.18), (0.0, 0.0, 0.09)), m_sand_trim, smooth=False))
    parts.append(create_obj_from_bm("wood_deck", make_box_bm((15.4, 11.4, 0.22), (0.0, 0.2, 0.25)), m_deck, smooth=False))
    # Marches d'accès plage côté -Y
    parts.append(create_obj_from_bm("deck_step", make_box_bm((5.6, 1.0, 0.18), (0.0, -5.85, 0.18)), m_deck, smooth=False))

    # Charpente rondins bois de la grande paillote (10 poteaux périphériques ovales + 2 poteaux centraux + contrefiches)
    bm_posts = bmesh.new()
    post_coords: List[Tuple[float, float]] = []
    rx_p, ry_p = 6.2, 4.5
    for i in range(10):
        ang = (2.0 * math.pi * i) / 10.0 + math.pi / 10.0
        px = math.cos(ang) * rx_p
        py = math.sin(ang) * ry_p + 0.3
        post_coords.append((px, py))
        # Poteau principal rondin
        make_tube_along_path(bm_posts, [(px, py, 0.34), (px * 0.96, py * 0.96 + 0.01, 3.15)], [0.16, 0.13], segs=8)
        # Contrefiche diagonale vers la charpente
        in_x = px * 0.78
        in_y = (py - 0.3) * 0.78 + 0.3
        make_tube_along_path(bm_posts, [(px, py, 2.25), (in_x, in_y, 3.20)], 0.075, segs=6)

    # Pannes sablières (anneau périmétrique reliant les poteaux) + chevrons radiaux vers le faîte
    ring_pts = [(px * 0.96, py * 0.96 + 0.01, 3.12) for px, py in post_coords]
    ring_pts.append(ring_pts[0])
    make_tube_along_path(bm_posts, ring_pts, 0.12, segs=8)

    for px, py in post_coords:
        make_tube_along_path(bm_posts, [(px * 1.12, (py - 0.3) * 1.12 + 0.3, 2.65), (0.0, 0.3, 6.05)], [0.08, 0.06], segs=6)
    # 2 gros piliers centraux derrière le bar
    for sx in (-1.6, 1.6):
        make_tube_along_path(bm_posts, [(sx, 1.8, 0.34), (sx * 0.8, 1.3, 5.15)], [0.19, 0.14], segs=10)

    parts.append(create_obj_from_bm("paillote_timber", bm_posts, m_timber, smooth=True))

    # GRAND TOIT CONIQUE / COURBÉ EN CHAUME TEXTURÉ (3 jupes superposées organiques, hauteur 6.55 m !)
    # Forme elliptique large (~15.2 m x 11.4 m) avec bords frangés ondulés façon vrai chaume de palmier
    def build_thatch_tier(
        t_name: str,
        mat: bpy.types.Material,
        z_bot: float,
        z_top: float,
        rx_bot: float,
        ry_bot: float,
        rx_top: float,
        ry_top: float,
        sag: float = 0.28,
        ruffle: float = 0.14,
        segs: int = 28,
    ) -> bpy.types.Object:
        bm = bmesh.new()
        steps = 5
        rings: List[List[Tuple[float, float, float]]] = []
        for k in range(steps + 1):
            t = k / steps
            # Courbe concave élégante (toit tropical pagode)
            rx = rx_bot * (1.0 - t) + rx_top * t + sag * math.sin(math.pi * t) * (-0.9)
            ry = ry_bot * (1.0 - t) + ry_top * t + sag * math.sin(math.pi * t) * (-0.7)
            z = z_bot + (z_top - z_bot) * (t ** 0.86)
            ring: List[Tuple[float, float, float]] = []
            for i in range(segs):
                ang = (2.0 * math.pi * i) / segs
                edge_wave = (1.0 - t) * ruffle * (0.5 + 0.5 * math.sin(i * 3.0))
                z_wave = (1.0 - t) * 0.08 * math.cos(i * 5.0)
                ring.append((math.cos(ang) * (rx + edge_wave), 0.3 + math.sin(ang) * (ry + edge_wave), z + z_wave))
            rings.append(ring)
        loft_sections(bm, rings, cap_start=False, cap_end=(rx_top < 0.35))
        obj = create_obj_from_bm(t_name, bm, mat, smooth=True)
        add_solidify(obj, 0.26, -1.0)
        return obj

    parts.append(build_thatch_tier("thatch_lower", m_thatch, 2.72, 4.25, 7.6, 5.7, 5.1, 3.8, sag=0.28, ruffle=0.22, segs=32))
    parts.append(build_thatch_tier("thatch_mid", m_thatch_dark, 4.00, 5.40, 5.5, 4.1, 2.6, 1.95, sag=0.22, ruffle=0.18, segs=28))
    parts.append(build_thatch_tier("thatch_crown", m_thatch, 5.15, 6.48, 3.0, 2.25, 0.14, 0.14, sag=0.14, ruffle=0.12, segs=24))

    # Nervures radiales de chaume tressé sur le toit pour un relief palmier authentique
    bm_ribs = bmesh.new()
    for i in range(16):
        ang = (2.0 * math.pi * i) / 16.0
        ca, sa = math.cos(ang), math.sin(ang)
        make_tube_along_path(
            bm_ribs,
            [
                (ca * 7.55, 0.3 + sa * 5.65, 2.82),
                (ca * 5.05, 0.3 + sa * 3.80, 4.15),
                (ca * 2.55, 0.3 + sa * 1.92, 5.38),
                (ca * 0.25, 0.3 + sa * 0.20, 6.42),
            ],
            [0.09, 0.08, 0.07, 0.05],
            segs=5,
        )
    parts.append(create_obj_from_bm("thatch_ribs", bm_ribs, m_thatch_dark, smooth=True))

    # Épi faîtier tressé au sommet (z = 6.55)
    parts.append(create_obj_from_bm("thatch_finial", make_cylinder_bm(0.32, 0.08, 0.55, segs=10, center=(0.0, 0.3, 6.50)), m_timber, smooth=True))

    # COMPTOIR DE BAR EN BAMBOU & BOIS VERNI (en U côté arrière +Y de la paillote)
    parts.append(create_obj_from_bm("bar_front", make_box_bm((4.8, 0.72, 1.08), (0.0, 1.65, 0.90)), m_bamboo, smooth=False))
    parts.append(create_obj_from_bm("bar_top_f", make_box_bm((5.1, 0.96, 0.10), (0.0, 1.65, 1.48)), m_bar_top, smooth=True))
    for sx in (-2.25, 2.25):
        parts.append(create_obj_from_bm(f"bar_side_{sx}", make_box_bm((0.72, 2.2, 1.08), (sx, 2.75, 0.90)), m_bamboo, smooth=False))
        parts.append(create_obj_from_bm(f"bar_top_s_{sx}", make_box_bm((0.92, 2.4, 0.10), (sx, 2.75, 1.48)), m_bar_top, smooth=True))
    # Étagère arrière bouteilles
    parts.append(create_obj_from_bm("bar_shelf", make_box_bm((3.6, 0.45, 1.75), (0.0, 3.65, 1.24)), m_timber, smooth=False))
    for k in range(8):
        bx = -1.4 + k * 0.40
        parts.append(create_obj_from_bm(f"bottle_{k}", make_cylinder_bm(0.06, 0.04, 0.36, segs=8, center=(bx, 3.55, 1.68)), m_bottle_g, smooth=True))

    # Guirlande de lanternes chaudes suspendues sous l'auvent
    for px, py in post_coords:
        parts.append(create_obj_from_bm(f"lamp_{px:.1f}_{py:.1f}", make_cylinder_bm(0.14, 0.10, 0.24, segs=8, center=(px * 0.90, (py - 0.3) * 0.90 + 0.3, 2.72)), m_lamp, smooth=True))

    # 6 TABLES RONDES AVEC TABOURETS (sous la paillote et en terrasse)
    bm_tables = bmesh.new()
    bm_stools = bmesh.new()
    table_coords = [(-3.4, -1.6), (0.0, -2.0), (3.4, -1.6), (-4.0, 1.0), (4.0, 1.0), (0.0, -0.3)]
    for tx, ty in table_coords:
        # Pied central + plateau rond
        for tmp in (
            make_cylinder_bm(0.10, 0.14, 0.72, segs=8, center=(tx, ty, 0.72)),
            make_cylinder_bm(0.76, 0.76, 0.07, segs=12, center=(tx, ty, 1.10)),
        ):
            append_bm(bm_tables, tmp)
        # 4 tabourets ronds autour de chaque table
        for k in range(4):
            ang = k * (math.pi * 0.5) + 0.4
            sx = tx + math.cos(ang) * 1.05
            sy = ty + math.sin(ang) * 1.05
            for tmp in (
                make_cylinder_bm(0.06, 0.08, 0.46, segs=6, center=(sx, sy, 0.59)),
                make_cylinder_bm(0.24, 0.24, 0.06, segs=8, center=(sx, sy, 0.84)),
            ):
                append_bm(bm_stools, tmp)
    parts.append(create_obj_from_bm("maquis_tables", bm_tables, m_bar_top, smooth=True))
    parts.append(create_obj_from_bm("maquis_stools", bm_stools, m_bamboo, smooth=True))

    # 3 PARASOLS DE PLAGE COLORÉS sur les côtés et le front de mer (-Y)
    umbrellas = [
        (-7.4, -4.6, m_umb_r, (6.0, 8.0, 0.0)),
        (7.4, -4.6, m_umb_t, (6.0, -8.0, 0.0)),
        (7.6, 2.2, m_umb_y, (-5.0, -6.0, 0.0)),
    ]
    for idx, (ux, uy, u_mat, u_rot) in enumerate(umbrellas):
        # Mât bois
        parts.append(create_obj_from_bm(f"umb_pole_{idx}", make_cylinder_bm(0.055, 0.045, 2.75, segs=8, center=(ux, uy, 1.50), rot_deg=u_rot), m_timber, smooth=True))
        # Toile parapluie 8 pans légèrement bombée
        bm_u = bmesh.new()
        make_lathe(bm_u, [(1.65, 2.48), (1.15, 2.86), (0.55, 3.08), (0.04, 3.18)], segs=10, axis="Z", center=(0.0, 0.0, 0.0))
        bmesh.ops.transform(
            bm_u,
            matrix=Matrix.Translation(Vector((ux, uy, 0.0))) @ Euler(tuple(math.radians(a) for a in u_rot), "XYZ").to_matrix().to_4x4(),
            verts=bm_u.verts,
        )
        u_obj = create_obj_from_bm(f"umb_canopy_{idx}", bm_u, u_mat, smooth=True)
        add_solidify(u_obj, 0.04, -1.0)
        parts.append(u_obj)

    bake_and_join(parts, "maquis_mono", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)
    return export_glb(os.path.join(OUT_DIR, "maquis_mono.glb"))


# ---------------------------------------------------------------------------
# 3. GRAND MARCHÉ ASSIGAMÉ (grand_marche.glb) — ~34 m x 26 m x 12 m
# ---------------------------------------------------------------------------

def build_grand_marche() -> Dict[str, object]:
    clear_scene()

    m_ochre = make_material("marche_ochre_wall", (0.86, 0.72, 0.50), roughness=0.78)
    m_terracotta = make_material("marche_terracotta_trim", (0.72, 0.28, 0.16), roughness=0.74)
    m_roof = make_material("marche_roof_rust", (0.58, 0.20, 0.13), metallic=0.18, roughness=0.58)
    m_stone = make_material("marche_paving", (0.58, 0.55, 0.50), roughness=0.86)
    m_dark = make_material("dark_metal", (0.14, 0.15, 0.17), metallic=0.65, roughness=0.45)
    m_wood = make_material("stall_wood", (0.42, 0.26, 0.14), roughness=0.82)
    wax_mats = [
        make_material("wax_indigo", (0.09, 0.22, 0.62), roughness=0.75),
        make_material("wax_crimson", (0.82, 0.12, 0.18), roughness=0.75),
        make_material("wax_saffron", (0.94, 0.68, 0.06), roughness=0.75),
        make_material("wax_emerald", (0.06, 0.52, 0.26), roughness=0.75),
        make_material("wax_turquoise", (0.06, 0.56, 0.66), roughness=0.75),
    ]

    parts: List[bpy.types.Object] = []

    # Parvis surélevé du pavillon (~34 m x 26 m, z = 0..0.45)
    parts.append(create_obj_from_bm("market_plinth", make_box_bm((34.0, 26.0, 0.44), (0.0, 0.0, 0.22)), m_stone, smooth=False))

    # Cœur intérieur ombragé du marché (en retrait des arcades)
    parts.append(create_obj_from_bm("market_hall_core", make_box_bm((24.2, 16.2, 6.2), (0.0, 0.0, 3.54)), m_dark, smooth=False))

    # Colonnades à ARCHES rythmiques tout autour du pavillon (27.6 m x 19.6 m, hauteur 6.6 m)
    bm_pil = bmesh.new()
    bm_arch = bmesh.new()

    x_pts = [-13.8, -10.35, -6.9, -3.45, 0.0, 3.45, 6.9, 10.35, 13.8]
    y_pts = [-9.8, -6.53, -3.26, 0.0, 3.26, 6.53, 9.8]

    # Piliers d'angle & colonnes d'arcade
    for y_line in (-9.8, 9.8):
        for x in x_pts:
            append_column_bm(bm_pil, x, y_line, 0.44, 6.60, radius=0.38, segs=8)
        for i in range(len(x_pts) - 1):
            x0, x1 = x_pts[i], x_pts[i + 1]
            span = x1 - x0
            bm_a = make_arch_spandrel_bm(
                span=span - 0.14,
                thickness=0.68,
                spring_z=4.20,
                top_z=6.60,
                arch_radius=min(span * 0.42, 1.38),
                segs=8,
                center_xy=((x0 + x1) * 0.5, y_line),
                rot_z_deg=0.0,
            )
            append_bm(bm_arch, bm_a)

    for x_line in (-13.8, 13.8):
        for y in y_pts[1:-1]:
            append_column_bm(bm_pil, x_line, y, 0.44, 6.60, radius=0.38, segs=8)
        for i in range(len(y_pts) - 1):
            y0, y1 = y_pts[i], y_pts[i + 1]
            span = y1 - y0
            bm_a = make_arch_spandrel_bm(
                span=span - 0.14,
                thickness=0.68,
                spring_z=4.20,
                top_z=6.60,
                arch_radius=min(span * 0.42, 1.32),
                segs=8,
                center_xy=(x_line, (y0 + y1) * 0.5),
                rot_z_deg=90.0,
            )
            append_bm(bm_arch, bm_a)

    parts.append(create_obj_from_bm("marche_columns", bm_pil, m_terracotta, smooth=True))
    parts.append(create_obj_from_bm("marche_arches", bm_arch, m_ochre, smooth=False))

    # Bandeau / corniche terracotta + porche d'entrée monumental côté -Y
    parts.append(create_obj_from_bm("marche_cornice", make_box_bm((29.2, 21.2, 0.55), (0.0, 0.0, 6.80)), m_terracotta, smooth=False))
    parts.append(create_obj_from_bm("entrance_portal_top", make_box_bm((8.6, 2.2, 1.55), (0.0, -10.4, 7.20)), m_ochre, smooth=False))
    parts.append(create_obj_from_bm("entrance_portal_cap", make_box_bm((9.2, 2.5, 0.36), (0.0, -10.4, 8.10)), m_terracotta, smooth=False))

    # DOUBLE TOIT VENTILÉ À PENTES COURBES (signature du pavillon Assigamé !)
    # Toit inférieur courbe à débords généreux (z = 6.95 .. 9.65)
    parts.append(
        create_obj_from_bm(
            "roof_lower_curved",
            make_hip_roof_bm(31.4, 23.4, 17.0, 10.0, z_base=6.95, z_top=9.65, center_xy=(0.0, 0.0), curve_sag=0.45),
            m_roof,
            smooth=False,
        )
    )

    # Lanterneau de ventilation ajouré (clerestory z = 9.45 .. 10.55)
    parts.append(create_obj_from_bm("vent_core", make_box_bm((15.8, 8.8, 1.05), (0.0, 0.0, 9.95)), m_dark, smooth=False))
    bm_louver = bmesh.new()
    for lx in (-7.2, -4.8, -2.4, 0.0, 2.4, 4.8, 7.2):
        for ly in (-4.55, 4.55):
            append_bm(bm_louver, make_box_bm((0.35, 0.25, 1.10), (lx, ly, 10.0)))
    for ly in (-3.2, 0.0, 3.2):
        for lx in (-8.05, 8.05):
            append_bm(bm_louver, make_box_bm((0.25, 0.35, 1.10), (lx, ly, 10.0)))
    parts.append(create_obj_from_bm("vent_louvers", bm_louver, m_ochre, smooth=False))

    # Toit supérieur ventilé à pentes courbes (z = 10.35 .. 12.10)
    parts.append(
        create_obj_from_bm(
            "roof_upper_curved",
            make_hip_roof_bm(19.6, 12.4, 10.5, 0.6, z_base=10.35, z_top=12.10, center_xy=(0.0, 0.0), curve_sag=0.28),
            m_roof,
            smooth=False,
        )
    )

    # COURONNE D'AUVENTS ET D'ÉTALS COLORÉS WAX tout autour du parvis !
    bm_tables = bmesh.new()
    bm_poles = bmesh.new()
    stall_idx = 0

    def add_wax_stall(cx: float, cy: float, rot_z_deg: float, width: float, mat_idx: int) -> None:
        m_wax = wax_mats[mat_idx % len(wax_mats)]
        rad = math.radians(rot_z_deg)
        rot_m = Matrix.Translation(Vector((cx, cy, 0.0))) @ Matrix.Rotation(rad, 4, "Z")

        # Auvent incliné en toile Wax
        bm_aw = make_box_bm((width, 2.35, 0.08), (0.0, 0.0, 2.85), (16.0, 0.0, 0.0))
        bmesh.ops.transform(bm_aw, matrix=rot_m, verts=bm_aw.verts)
        parts.append(create_obj_from_bm(f"awning_{stall_idx}", bm_aw, m_wax, smooth=False))

        # Lambrequin frontal (valance)
        bm_val = make_box_bm((width, 0.06, 0.34), (0.0, -1.14, 2.42))
        bmesh.ops.transform(bm_val, matrix=rot_m, verts=bm_val.verts)
        parts.append(create_obj_from_bm(f"valance_{stall_idx}", bm_val, wax_mats[(mat_idx + 2) % len(wax_mats)], smooth=False))

        # Table d'étal bois + 2 poteaux métalliques + rouleaux de pagnes Wax
        for tmp, target in (
            (make_box_bm((width * 0.86, 1.10, 0.88), (0.0, 0.10, 0.88)), bm_tables),
            (make_cylinder_bm(0.045, 0.045, 2.25, segs=6, center=(-width * 0.44, -1.05, 1.56)), bm_poles),
            (make_cylinder_bm(0.045, 0.045, 2.25, segs=6, center=(width * 0.44, -1.05, 1.56)), bm_poles),
        ):
            bmesh.ops.transform(tmp, matrix=rot_m, verts=tmp.verts)
            append_bm(target, tmp)

        # Piles de tissus Wax colorés sur l'étal
        bm_bol = make_box_bm((width * 0.55, 0.55, 0.32), (0.0, 0.08, 1.48))
        bmesh.ops.transform(bm_bol, matrix=rot_m, verts=bm_bol.verts)
        parts.append(create_obj_from_bm(f"goods_{stall_idx}", bm_bol, wax_mats[(mat_idx + 1) % len(wax_mats)], smooth=False))

    # Façades avant (gauche & droite de l'entrée centrale) et arrière
    for x_s in (-11.6, -7.8, 7.8, 11.6):
        add_wax_stall(x_s, -11.4, 0.0, 3.2, stall_idx)
        stall_idx += 1
    for x_s in (-11.6, -7.8, -4.0, 0.0, 4.0, 7.8, 11.6):
        add_wax_stall(x_s, 11.4, 180.0, 3.2, stall_idx)
        stall_idx += 1
    # Façades latérales gauche (+X) et droite (-X)
    for y_s in (-7.2, -3.6, 0.0, 3.6, 7.2):
        add_wax_stall(15.4, y_s, 90.0, 3.1, stall_idx)
        stall_idx += 1
        add_wax_stall(-15.4, y_s, -90.0, 3.1, stall_idx)
        stall_idx += 1

    parts.append(create_obj_from_bm("stall_tables", bm_tables, m_wood, smooth=False))
    parts.append(create_obj_from_bm("stall_poles", bm_poles, m_dark, smooth=True))

    bake_and_join(parts, "grand_marche", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)
    return export_glb(os.path.join(OUT_DIR, "grand_marche.glb"))


# ---------------------------------------------------------------------------
# 4. GARAGE 228 (garage_228.glb) — ~22 m x 16 m x 7.5 m
# ---------------------------------------------------------------------------

def build_garage_228() -> Dict[str, object]:
    clear_scene()

    m_concrete = make_material("garage_concrete", (0.76, 0.77, 0.79), roughness=0.74)
    m_charcoal = make_material("dark_metal", (0.12, 0.13, 0.15), metallic=0.68, roughness=0.38)
    m_red = make_material("garage_red", (0.84, 0.10, 0.10), metallic=0.25, roughness=0.26, coat=0.6)
    m_yellow = make_material("gold_accent", (0.96, 0.74, 0.06), metallic=0.28, roughness=0.26, coat=0.6)
    m_glass = make_material("glass_tint", (0.04, 0.09, 0.14), metallic=0.32, roughness=0.06, alpha=0.62, coat=1.0)
    m_glow = make_material("headlight_emissive", (1.0, 0.96, 0.88), emission=(1.0, 0.92, 0.65), emission_strength=1.8)
    m_tire = make_material("tire_rubber", (0.045, 0.047, 0.052), roughness=0.88)
    m_alloy = make_material("alloy_rim", (0.74, 0.77, 0.82), metallic=0.88, roughness=0.24)
    m_asphalt = make_material("garage_apron", (0.20, 0.21, 0.23), roughness=0.88)

    parts: List[bpy.types.Object] = []

    # Parvis / dalle de concessionnaire (22.0 m x 16.0 m, z = 0..0.24)
    parts.append(create_obj_from_bm("forecourt_slab", make_box_bm((22.0, 16.0, 0.22), (0.0, 0.0, 0.11)), m_asphalt, smooth=False))
    parts.append(create_obj_from_bm("showroom_floor", make_box_bm((20.4, 11.4, 0.16), (0.0, 1.4, 0.26)), m_concrete, smooth=False))

    # Murs arrière, latéraux et refend entre showroom (+X) et atelier (-X)
    parts.append(create_obj_from_bm("wall_back", make_box_bm((20.4, 0.55, 5.15), (0.0, 6.85, 2.82)), m_concrete, smooth=False))
    parts.append(create_obj_from_bm("wall_right_workshop", make_box_bm((0.55, 11.2, 5.15), (-9.95, 1.4, 2.82)), m_concrete, smooth=False))
    parts.append(create_obj_from_bm("wall_left_showroom", make_box_bm((0.55, 6.2, 5.15), (9.95, 3.9, 2.82)), m_concrete, smooth=False))
    parts.append(create_obj_from_bm("wall_divider", make_box_bm((0.42, 8.8, 4.90), (-0.4, 2.4, 2.75)), m_charcoal, smooth=False))
    # Toit terrasse principal
    parts.append(create_obj_from_bm("main_roof", make_box_bm((21.0, 12.2, 0.50), (0.0, 1.3, 5.42)), m_charcoal, smooth=False))

    # GRANDE CASQUETTE ARCHITECTURALE ROUGE / JAUNE EN PORTE-À-FAUX (sculptée biseautée !)
    bm_can = bmesh.new()
    can_secs = [
        [(-11.0, -7.8, 4.85), (11.0, -7.8, 5.30), (11.0, -7.8, 5.85), (-11.0, -7.8, 5.45)],
        [(-11.0, -4.4, 5.10), (11.0, -4.4, 5.40), (11.0, -4.4, 6.12), (-11.0, -4.4, 5.88)],
        [(-10.8, 7.2, 5.18), (10.8, 7.2, 5.30), (10.8, 7.2, 5.95), (-10.8, 7.2, 5.80)],
    ]
    loft_sections(bm_can, can_secs, cap_start=True, cap_end=True)
    can_obj = create_obj_from_bm("canopy_red", bm_can, m_red, smooth=False)
    add_bevel(can_obj, 0.08, 1)
    parts.append(can_obj)

    # Bandeau dynamique jaune/or longeant le nez de la casquette + retour vertical pylône
    parts.append(
        create_obj_from_bm(
            "canopy_yellow_stripe",
            make_box_bm((22.1, 0.32, 0.24), (0.0, -7.85, 5.12), (0.0, -1.2, 0.0)),
            m_yellow,
            smooth=False,
        )
    )
    # Poteaux architecturaux inclinés soutenant la casquette
    for px in (-9.6, 0.0, 9.6):
        parts.append(
            create_obj_from_bm(
                f"canopy_strut_{px}",
                make_cylinder_bm(0.24, 0.20, 5.05, segs=10, center=(px, -6.6, 2.68), rot_deg=(10.0, 0.0, 0.0)),
                m_charcoal,
                smooth=True,
            )
        )

    # VITRINES VITRÉES INCLINÉES DU SHOWROOM (aile gauche +X : x = 0.0 .. +9.9)
    # Façade vitrée inclinée vers l'avant (-Y) + retour latéral vitré
    bm_gf = bmesh.new()
    gf_secs = [
        [(0.2, -4.35, 0.34), (9.85, -4.35, 0.34)],
        [(0.2, -5.25, 5.15), (9.85, -5.25, 5.15)],
    ]
    loft_sections(bm_gf, gf_secs, cap_start=False, cap_end=False, closed_u=False)
    gf_o = create_obj_from_bm("showroom_glass_front", bm_gf, m_glass, smooth=False)
    add_solidify(gf_o, 0.06, 0.0)
    parts.append(gf_o)

    bm_gs = bmesh.new()
    gs_secs = [
        [(9.90, -4.35, 0.34), (9.90, 0.90, 0.34)],
        [(9.90, -5.25, 5.15), (9.90, 0.90, 5.15)],
    ]
    loft_sections(bm_gs, gs_secs, cap_start=False, cap_end=False, closed_u=False)
    gs_o = create_obj_from_bm("showroom_glass_side", bm_gs, m_glass, smooth=False)
    add_solidify(gs_o, 0.06, 0.0)
    parts.append(gs_o)

    # Meneaux structurels alu sombre inclinés sur la vitrine
    for mx in (0.2, 2.6, 5.0, 7.4, 9.85):
        parts.append(
            create_obj_from_bm(
                f"mullion_{mx}",
                make_box_bm((0.14, 0.18, 4.95), (mx, -4.80, 2.75), (-10.5, 0.0, 0.0)),
                m_charcoal,
                smooth=False,
            )
        )
    parts.append(create_obj_from_bm("transom_mid", make_box_bm((9.8, 0.18, 0.14), (5.0, -4.82, 2.85)), m_charcoal, smooth=False))

    # Podium circulaire lumineux de présentation moto à l'intérieur du showroom
    parts.append(create_obj_from_bm("podium_base", make_cylinder_bm(2.35, 2.15, 0.30, segs=20, center=(5.1, -0.5, 0.48)), m_charcoal, smooth=True))
    parts.append(create_obj_from_bm("podium_ring", make_cylinder_bm(2.18, 2.18, 0.06, segs=20, center=(5.1, -0.5, 0.65)), m_glow, smooth=True))

    # PORTIQUE D'ENTRÉE ATELIER OUVERT (aile droite -X : x = -9.6 .. -0.6)
    # Cadre portique rouge + coffre de rideau métallique relevé + pont élévateur intérieur
    parts.append(create_obj_from_bm("bay_header", make_box_bm((9.2, 0.85, 1.05), (-5.1, -4.2, 4.65)), m_charcoal, smooth=False))
    parts.append(create_obj_from_bm("bay_shutter_rolled", make_box_bm((8.4, 0.55, 0.58), (-5.1, -4.1, 4.05)), m_alloy, smooth=False))
    for bx in (-9.3, -0.9):
        parts.append(create_obj_from_bm(f"bay_jamb_{bx}", make_box_bm((0.52, 0.80, 4.20), (bx, -4.2, 2.35)), m_red, smooth=False))
        # Bornes de sécurité jaunes
        parts.append(create_obj_from_bm(f"bollard_{bx}", make_cylinder_bm(0.14, 0.14, 0.95, segs=10, center=(bx, -5.4, 0.68)), m_yellow, smooth=True))

    # Pont élévateur 2 colonnes + établi rouge dans la baie ouverte
    for lx in (-6.8, -3.4):
        parts.append(create_obj_from_bm(f"lift_post_{lx}", make_box_bm((0.36, 0.42, 3.20), (lx, 1.5, 1.92)), m_red, smooth=False))
    parts.append(create_obj_from_bm("lift_cross", make_box_bm((3.7, 0.28, 0.28), (-5.1, 1.5, 3.45)), m_charcoal, smooth=False))
    parts.append(create_obj_from_bm("workbench", make_box_bm((5.6, 1.10, 1.05), (-5.1, 5.8, 0.86)), m_red, smooth=False))
    parts.append(create_obj_from_bm("workbench_top", make_box_bm((5.8, 1.20, 0.10), (-5.1, 5.8, 1.42)), m_alloy, smooth=False))

    # RACK DE PNEUS EXTÉRIEUR (côté droit -X sur le parvis)
    bm_rack = bmesh.new()
    # Structure métallique 2 niveaux
    for rx in (-9.2, -6.2):
        for ry in (-7.2, -6.2):
            make_tube_along_path(bm_rack, [(rx, ry, 0.22), (rx, ry, 2.25)], 0.045, segs=6)
    for rz in (0.65, 1.55):
        for ry in (-7.05, -6.35):
            make_tube_along_path(bm_rack, [(-9.2, ry, rz), (-6.2, ry, rz)], 0.04, segs=6)
    parts.append(create_obj_from_bm("tire_rack_frame", bm_rack, m_yellow, smooth=True))

    bm_tires = bmesh.new()
    for rz in (1.02, 1.92):
        for k in range(7):
            tx = -8.85 + k * 0.38
            make_lathe(
                bm_tires,
                [(0.22, -0.13), (0.34, -0.14), (0.36, 0.0), (0.34, 0.14), (0.22, 0.13), (0.20, 0.0)],
                segs=14,
                axis="X",
                center=(tx, -6.70, rz),
                closed_profile=True,
            )
    parts.append(create_obj_from_bm("tire_rack_tires", bm_tires, m_tire, smooth=True))

    # ENSEIGNE DE TOIT ARCHITECTURALE LUMINEUSE "GARAGE 228" (hauteur 5.85 .. 7.55 m !)
    sign_frame = create_obj_from_bm("roof_sign_frame", make_box_bm((10.8, 0.72, 1.58), (0.0, -5.8, 6.68)), m_charcoal, smooth=False)
    add_bevel(sign_frame, 0.08, 1)
    parts.append(sign_frame)
    parts.append(create_obj_from_bm("roof_sign_face", make_box_bm((10.2, 0.14, 1.24), (0.0, -6.16, 6.68)), m_red, smooth=False))
    parts.append(create_obj_from_bm("roof_sign_glow_top", make_box_bm((10.4, 0.18, 0.16), (0.0, -6.18, 7.36)), m_glow, smooth=False))
    parts.append(create_obj_from_bm("roof_sign_glow_bot", make_box_bm((10.4, 0.18, 0.16), (0.0, -6.18, 6.00)), m_yellow, smooth=False))

    # Chiffres 3D géométriques "2 2 8" en relief doré/lumineux sur l'enseigne !
    def add_digit_segments(cx: float, cy: float, cz: float, seg_mask: str) -> None:
        # 7 segments : a(top), b(tr), c(br), d(bot), e(bl), f(tl), g(mid)
        w, h, t = 0.68, 0.44, 0.14
        defs = {
            "a": ((w, 0.14, t), (cx, cy, cz + h)),
            "g": ((w, 0.14, t), (cx, cy, cz)),
            "d": ((w, 0.14, t), (cx, cy, cz - h)),
            "f": ((t, 0.14, h), (cx - w * 0.42, cy, cz + h * 0.5)),
            "b": ((t, 0.14, h), (cx + w * 0.42, cy, cz + h * 0.5)),
            "e": ((t, 0.14, h), (cx - w * 0.42, cy, cz - h * 0.5)),
            "c": ((t, 0.14, h), (cx + w * 0.42, cy, cz - h * 0.5)),
        }
        for ch in seg_mask:
            sz, pos = defs[ch]
            parts.append(create_obj_from_bm(f"digit_{cx:.1f}_{ch}", make_box_bm(sz, pos), m_glow, smooth=False))

    # Vue de face depuis -Y : gauche = -X, droite = +X -> "2" à -X, "2" au centre, "8" à +X !
    # Attention : un spectateur placé à -Y regardant vers +Y voit +X à SA GAUCHE et -X à SA DROITE !
    # Vérifions : en regardant vers +Y avec +Z en haut, right = forward(0,1,0) x up(0,0,1) = (+1, 0, 0) = +X !!
    # Donc en regardant la façade depuis -Y vers +Y : -X est à GAUCHE et +X est à DROITE !
    # Vérif : "2" (a,b,g,e,d) à x=-1.6, "2" à x=0.0, "8" (a,b,c,d,e,f,g) à x=+1.6 !
    add_digit_segments(-1.55, -6.26, 6.68, "abged")
    add_digit_segments(0.0, -6.26, 6.68, "abged")
    add_digit_segments(1.55, -6.26, 6.68, "abcdefg")

    # Bandeau LED sous la casquette pour éclairer le parvis la nuit
    parts.append(create_obj_from_bm("canopy_underlight", make_box_bm((19.5, 0.25, 0.10), (0.0, -6.4, 5.00)), m_glow, smooth=False))

    bake_and_join(parts, "garage_228", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)
    return export_glb(os.path.join(OUT_DIR, "garage_228.glb"))


# ---------------------------------------------------------------------------
# Exécution principale
# ---------------------------------------------------------------------------

def main() -> None:
    builders = [
        ("palais_de_lome.glb", build_palais_de_lome, "palais_de_lome"),
        ("maquis_mono.glb", build_maquis_mono, "maquis_mono"),
        ("grand_marche.glb", build_grand_marche, "grand_marche"),
        ("garage_228.glb", build_garage_228, "garage_228"),
    ]

    report: Dict[str, object] = {}
    for filename, fn, req_node in builders:
        stats = fn()
        nodes = stats["nodes"]
        if req_node not in nodes:
            raise RuntimeError(f"{filename}: nœud {req_node} manquant")
        z_min = stats["bounds_min"][2]
        if abs(z_min) > 0.02:
            raise RuntimeError(f"{filename}: z_min={z_min} non posé au sol (attendu ~0.0)")
        print(
            f"[OK] {filename:20s} | {stats['file_kb']:6.1f} Ko | {stats['tris']:5d} tris | "
            f"size={stats['size']} | z_min={z_min:+.4f} | nodes={list(nodes.keys())}"
        )
        if stats["file_kb"] > 450.0:
            raise RuntimeError(f"{filename}: taille {stats['file_kb']} Ko > 450 Ko")
        report[filename] = stats

    print("B2_SUMMARY_JSON:" + json.dumps(report))


if __name__ == "__main__":
    main()
