r"""
Lot B1 — Génération procédurale haute qualité (Blender 5.3.1) des 5 véhicules
et du personnage articulé TGOGO (.glb dans public/models/).

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\build_vehicles_and_character.py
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
    add_edge_split,
    add_mirror,
    add_solidify,
    add_subsurf,
    bake_and_join,
    clear_scene,
    create_character_materials,
    create_obj_from_bm,
    create_vehicle_materials,
    ellipse_ring,
    export_glb,
    loft_sections,
    make_box_bm,
    make_curved_fender_obj,
    make_cylinder_bm,
    make_helical_spring_obj,
    make_lathe,
    make_tube_along_path,
    set_parent_clean,
)

PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


# ---------------------------------------------------------------------------
# Helpers Roues (Moto & Voiture)
# ---------------------------------------------------------------------------

def build_moto_wheel(
    name: str,
    axle_y: float,
    radius: float,
    width: float,
    mats: Dict[str, bpy.types.Material],
    style: str = "spoked",
    knobby: bool = False,
    has_disc: bool = True,
    has_sprocket: bool = False,
    rim_mat_key: str = "chrome_metal",
) -> bpy.types.Object:
    """
    Construit une roue moto sculptée avec pivot exact au centre de l'essieu
    (0.0, axle_y, radius), posée exactement sur z = 0.0.
    """
    parts: List[bpy.types.Object] = []
    axle_z = radius
    center = (0.0, axle_y, axle_z)
    rim_r = radius * 0.68
    hw = width * 0.5
    rim_hw = hw * 0.80

    # 1. Pneu profilé par révolution (rayon exact == radius au sommet, ou radius - 0.007 si crampons)
    carcass_r = radius - 0.007 if knobby else radius
    bm_tire = bmesh.new()
    profile_tire = [
        (rim_r * 0.96, -rim_hw),
        (rim_r + (carcass_r - rim_r) * 0.42, -hw * 0.96),
        (carcass_r * 0.985, -hw * 0.62),
        (carcass_r, 0.0),
        (carcass_r * 0.985, hw * 0.62),
        (rim_r + (carcass_r - rim_r) * 0.42, hw * 0.96),
        (rim_r * 0.96, rim_hw),
        (rim_r * 0.90, 0.0),
    ]
    make_lathe(bm_tire, profile_tire, segs=20, axis="X", center=center, closed_profile=True)
    parts.append(create_obj_from_bm(f"{name}_tire", bm_tire, mats["tire_rubber"], smooth=True))

    # Crampons tout-terrain pour Trail 150 (affleurant exactement radius au sommet)
    if knobby:
        bm_knobs = bmesh.new()
        num_knobs = 16
        for i in range(num_knobs):
            ang = (2.0 * math.pi * i) / num_knobs
            for lat_x, rad_off, l_w in ((0.0, 0.0, width * 0.36), (-hw * 0.56, -0.005, width * 0.24), (hw * 0.56, -0.005, width * 0.24)):
                ang_use = ang + (0.0 if lat_x == 0.0 else math.pi / num_knobs)
                k_r = radius - 0.009 + rad_off
                ky = axle_y + math.cos(ang_use) * k_r
                kz = axle_z + math.sin(ang_use) * k_r
                b_tmp = make_box_bm((l_w, 0.018, 0.022), (0.0, 0.0, 0.0))
                rot = Matrix.Rotation(ang_use, 4, "X")
                tr = Matrix.Translation(Vector((lat_x, ky, kz)))
                bmesh.ops.transform(b_tmp, matrix=tr @ rot, verts=b_tmp.verts)
                for f in b_tmp.faces:
                    verts = [bm_knobs.verts.new(v.co) for v in f.verts]
                    try:
                        bm_knobs.faces.new(verts)
                    except ValueError:
                        pass
                b_tmp.free()
        parts.append(create_obj_from_bm(f"{name}_knobs", bm_knobs, mats["tire_rubber"], smooth=False))

    # 2. Jante profilée
    bm_rim = bmesh.new()
    profile_rim = [
        (rim_r * 0.88, -rim_hw * 0.72),
        (rim_r * 1.01, -rim_hw * 0.88),
        (rim_r * 0.94, -rim_hw * 0.45),
        (rim_r * 0.94, rim_hw * 0.45),
        (rim_r * 1.01, rim_hw * 0.88),
        (rim_r * 0.88, rim_hw * 0.72),
    ]
    make_lathe(bm_rim, profile_rim, segs=20, axis="X", center=center, closed_profile=True)
    parts.append(create_obj_from_bm(f"{name}_rim", bm_rim, mats[rim_mat_key], smooth=True))

    # 3. Moyeu central
    bm_hub = make_cylinder_bm(
        radius * 0.20,
        radius * 0.20,
        width * 1.12,
        segs=12,
        center=center,
        rot_deg=(0.0, 90.0, 0.0),
    )
    parts.append(create_obj_from_bm(f"{name}_hub", bm_hub, mats["alloy_rim"], smooth=True))

    # 4. Rayons ou 5 bâtons sportifs
    if style == "alloy5":
        bm_spokes = bmesh.new()
        for i in range(5):
            ang = (2.0 * math.pi * i) / 5.0
            for branch in (-0.11, 0.11):
                p0 = (0.0, axle_y + math.cos(ang) * radius * 0.16, axle_z + math.sin(ang) * radius * 0.16)
                p1 = (
                    0.0,
                    axle_y + math.cos(ang + branch) * rim_r * 0.92,
                    axle_z + math.sin(ang + branch) * rim_r * 0.92,
                )
                make_tube_along_path(bm_spokes, [p0, p1], [0.015, 0.011], segs=5)
        parts.append(create_obj_from_bm(f"{name}_spokes", bm_spokes, mats["alloy_rim"], smooth=True))
    else:
        bm_spokes = bmesh.new()
        num_spokes = 10
        for i in range(num_spokes):
            ang = (2.0 * math.pi * i) / num_spokes
            side = 1.0 if i % 2 == 0 else -1.0
            ang2 = ang + 0.28 * side
            p0 = (side * hw * 0.65, axle_y + math.cos(ang) * radius * 0.17, axle_z + math.sin(ang) * radius * 0.17)
            p1 = (side * hw * 0.12, axle_y + math.cos(ang2) * rim_r * 0.91, axle_z + math.sin(ang2) * rim_r * 0.91)
            make_tube_along_path(bm_spokes, [p0, p1], 0.0045, segs=4)
        parts.append(create_obj_from_bm(f"{name}_spokes", bm_spokes, mats["chrome_metal"], smooth=True))

    # 5. Disque de frein ventilé
    if has_disc:
        disc_r = radius * 0.48
        bm_disc = make_cylinder_bm(
            disc_r,
            disc_r,
            0.008,
            segs=20,
            center=(hw * 0.72, axle_y, axle_z),
            rot_deg=(0.0, 90.0, 0.0),
        )
        parts.append(create_obj_from_bm(f"{name}_disc", bm_disc, mats["chrome_metal"], smooth=True))

        # Couronne interne disque dorée/noire
        bm_carrier = make_cylinder_bm(
            disc_r * 0.62,
            disc_r * 0.62,
            0.011,
            segs=14,
            center=(hw * 0.72, axle_y, axle_z),
            rot_deg=(0.0, 90.0, 0.0),
        )
        parts.append(create_obj_from_bm(f"{name}_carrier", bm_carrier, mats["gold_accent"], smooth=True))

    # 6. Couronne de transmission arrière
    if has_sprocket:
        sp_r = radius * 0.38
        bm_sp = make_cylinder_bm(
            sp_r,
            sp_r,
            0.010,
            segs=18,
            center=(hw * 0.80, axle_y, axle_z),
            rot_deg=(0.0, 90.0, 0.0),
        )
        parts.append(create_obj_from_bm(f"{name}_sprocket", bm_sp, mats["dark_metal"], smooth=True))

    return bake_and_join(parts, name, origin=center)


def build_car_wheel(
    name: str,
    axle_x: float,
    axle_y: float,
    radius: float,
    width: float,
    mats: Dict[str, bpy.types.Material],
    spokes: int = 5,
    suv: bool = False,
) -> bpy.types.Object:
    """Construit une roue voiture/SUV avec pivot exact au centre de l'essieu."""
    parts: List[bpy.types.Object] = []
    axle_z = radius
    center = (axle_x, axle_y, axle_z)
    out_sign = 1.0 if axle_x >= 0.0 else -1.0
    rim_r = radius * (0.58 if suv else 0.64)
    hw = width * 0.5

    # Pneu profilé (20 segs => sommet exact à 270 deg => z_min == 0.0000)
    bm_tire = bmesh.new()
    profile_tire = [
        (rim_r * 0.96, -hw * 0.88),
        (rim_r + (radius - rim_r) * 0.48, -hw),
        (radius, -hw * 0.58),
        (radius, hw * 0.58),
        (rim_r + (radius - rim_r) * 0.48, hw),
        (rim_r * 0.96, hw * 0.88),
        (rim_r * 0.88, 0.0),
    ]
    make_lathe(bm_tire, profile_tire, segs=20, axis="X", center=center, closed_profile=True)
    parts.append(create_obj_from_bm(f"{name}_tire", bm_tire, mats["tire_rubber"], smooth=True))

    # Voile de jante + déport extérieur
    bm_rim = bmesh.new()
    profile_rim = [
        (rim_r * 0.96, -hw * 0.80),
        (rim_r * 1.01, -hw * 0.80),
        (rim_r * 1.01, hw * 0.82),
        (rim_r * 0.86, hw * 0.65 * out_sign),
        (rim_r * 0.86, -hw * 0.50 * out_sign),
    ]
    make_lathe(bm_rim, profile_rim, segs=20, axis="X", center=center, closed_profile=True)
    parts.append(create_obj_from_bm(f"{name}_rim", bm_rim, mats["alloy_rim"], smooth=True))

    # Disque interne noir
    bm_back = make_cylinder_bm(
        rim_r * 0.84,
        rim_r * 0.84,
        width * 0.25,
        segs=16,
        center=(axle_x - out_sign * hw * 0.15, axle_y, axle_z),
        rot_deg=(0.0, 90.0, 0.0),
    )
    parts.append(create_obj_from_bm(f"{name}_back", bm_back, mats["dark_metal"], smooth=True))

    # Moyeu central + branches alliage face extérieure
    bm_hub = make_cylinder_bm(
        rim_r * 0.26,
        rim_r * 0.24,
        width * 0.35,
        segs=14,
        center=(axle_x + out_sign * hw * 0.62, axle_y, axle_z),
        rot_deg=(0.0, 90.0, 0.0),
    )
    parts.append(create_obj_from_bm(f"{name}_hub", bm_hub, mats["alloy_rim"], smooth=True))

    bm_cap = make_cylinder_bm(
        rim_r * 0.11,
        rim_r * 0.11,
        0.022,
        segs=12,
        center=(axle_x + out_sign * hw * 0.80, axle_y, axle_z),
        rot_deg=(0.0, 90.0, 0.0),
    )
    parts.append(create_obj_from_bm(f"{name}_cap", bm_cap, mats["chrome_metal"], smooth=True))

    bm_sp = bmesh.new()
    for i in range(spokes):
        ang = (2.0 * math.pi * i) / spokes
        p0 = (
            axle_x + out_sign * hw * 0.72,
            axle_y + math.cos(ang) * rim_r * 0.22,
            axle_z + math.sin(ang) * rim_r * 0.22,
        )
        p1 = (
            axle_x + out_sign * hw * 0.76,
            axle_y + math.cos(ang) * rim_r * 0.90,
            axle_z + math.sin(ang) * rim_r * 0.90,
        )
        make_tube_along_path(bm_sp, [p0, p1], [0.024 if suv else 0.019, 0.018 if suv else 0.014], segs=6)
    parts.append(create_obj_from_bm(f"{name}_spokes", bm_sp, mats["alloy_rim"], smooth=True))

    return bake_and_join(parts, name, origin=center)


# ---------------------------------------------------------------------------
# 1. ZÉMIDJAN 125 (zem125.glb) — La vraie Sanili/Apsonic/Sanya 125 de Lomé
# ---------------------------------------------------------------------------

def build_zem125() -> Dict[str, object]:
    clear_scene()
    mats = create_vehicle_materials((0.78, 0.07, 0.06), paint_metallic=0.35, paint_roughness=0.20)

    fy, fz = -0.65, 0.305
    ry, rz = 0.65, 0.310

    # Roues séparées aux essieux exacts
    build_moto_wheel("wheel_front", fy, fz, 0.088, mats, style="spoked", has_disc=False, rim_mat_key="chrome_metal")
    build_moto_wheel("wheel_rear", ry, rz, 0.102, mats, style="spoked", has_disc=False, has_sprocket=True, rim_mat_key="chrome_metal")

    parts: List[bpy.types.Object] = []

    # Réservoir goutte d'eau arrondi (SUBSURF, paint_primary)
    bm_tank = bmesh.new()
    tank_specs = [
        (-0.36, 0.78, 0.065, 0.055, 0.35, 0.92),
        (-0.30, 0.82, 0.145, 0.105, 0.45, 0.88),
        (-0.18, 0.84, 0.165, 0.118, 0.50, 0.85),
        (-0.04, 0.81, 0.148, 0.102, 0.52, 0.86),
        (0.09, 0.77, 0.112, 0.072, 0.55, 0.90),
        (0.16, 0.74, 0.068, 0.045, 0.60, 0.95),
    ]
    tank_secs = [
        ellipse_ring((0.0, y, z), rx, rz_s, segs=12, axis="Y", flat_bottom=fb, top_pinch=tp)
        for y, z, rx, rz_s, fb, tp in tank_specs
    ]
    loft_sections(bm_tank, tank_secs, cap_start=True, cap_end=True)
    tank_obj = create_obj_from_bm("tank", bm_tank, mats["paint_primary"], smooth=True)
    add_subsurf(tank_obj, levels=1)
    parts.append(tank_obj)

    # Bouchon de réservoir chromé + bande latérale dorée
    parts.append(
        create_obj_from_bm(
            "gas_cap",
            make_cylinder_bm(0.036, 0.034, 0.022, segs=14, center=(0.0, -0.17, 0.955)),
            mats["chrome_metal"],
            smooth=True,
        )
    )
    for sx in (-1.0, 1.0):
        badge = create_obj_from_bm(
            f"tank_badge_{sx}",
            make_box_bm((0.012, 0.22, 0.026), (sx * 0.156, -0.17, 0.835), (0.0, 0.0, -sx * 6.0)),
            mats["gold_accent"],
            smooth=True,
        )
        add_bevel(badge, 0.004, 1)
        parts.append(badge)

    # Caches latéraux batterie (paint_primary)
    for sx in (-1.0, 1.0):
        bm_sc = make_box_bm((0.045, 0.26, 0.17), (sx * 0.125, 0.24, 0.60), (0.0, sx * 8.0, 0.0))
        sc_obj = create_obj_from_bm(f"side_cover_{sx}", bm_sc, mats["paint_primary"], smooth=True)
        add_bevel(sc_obj, 0.018, 2)
        parts.append(sc_obj)

    # Longue selle biplace plate matelassée (seat_leather)
    bm_seat = bmesh.new()
    seat_specs = [
        (0.10, 0.72, 0.088, 0.048),
        (0.18, 0.735, 0.125, 0.058),
        (0.35, 0.745, 0.138, 0.062),
        (0.55, 0.752, 0.136, 0.062),
        (0.71, 0.748, 0.120, 0.055),
        (0.76, 0.735, 0.075, 0.036),
    ]
    seat_secs = [
        ellipse_ring((0.0, y, z), rx, rz_s, segs=10, axis="Y", flat_bottom=0.55, top_pinch=0.92)
        for y, z, rx, rz_s in seat_specs
    ]
    loft_sections(bm_seat, seat_secs, cap_start=True, cap_end=True)
    seat_obj = create_obj_from_bm("seat", bm_seat, mats["seat_leather"], smooth=True)
    add_subsurf(seat_obj, levels=1)
    parts.append(seat_obj)

    # Matelassage subtil (nervures transversales sur la selle)
    bm_ribs = bmesh.new()
    for y_rib in (0.24, 0.34, 0.44, 0.54, 0.64):
        make_tube_along_path(
            bm_ribs,
            [(-0.11, y_rib, 0.798), (0.0, y_rib, 0.808), (0.11, y_rib, 0.798)],
            0.008,
            segs=4,
        )
    parts.append(create_obj_from_bm("seat_ribs", bm_ribs, mats["seat_leather"], smooth=True))

    # Garde-boues chromés courbés avant & arrière
    parts.append(
        make_curved_fender_obj(
            "fender_front", mats["chrome_metal"], fy, fz, radius=0.335, width=0.118, start_deg=-38, end_deg=56, arch_drop=0.028
        )
    )
    parts.append(
        make_curved_fender_obj(
            "fender_rear", mats["chrome_metal"], ry, rz, radius=0.345, width=0.135, start_deg=-72, end_deg=18, arch_drop=0.032
        )
    )

    # Cadre tubulaire double berceau + bras oscillant + béquille centrale (dark_metal)
    bm_frame = bmesh.new()
    # Colonne de direction + tubes principaux
    make_tube_along_path(bm_frame, [(0.0, -0.44, 0.86), (0.0, -0.37, 0.66)], 0.024, segs=10)
    make_tube_along_path(bm_frame, [(0.0, -0.40, 0.82), (0.0, 0.14, 0.68), (0.0, 0.64, 0.70)], 0.017, segs=8)
    for sx in (-1.0, 1.0):
        # Berceau bas moteur
        make_tube_along_path(
            bm_frame,
            [
                (sx * 0.03, -0.37, 0.68),
                (sx * 0.09, -0.27, 0.34),
                (sx * 0.09, 0.12, 0.31),
                (sx * 0.08, 0.18, 0.65),
            ],
            0.014,
            segs=8,
        )
        # Boucle arrière sous selle
        make_tube_along_path(
            bm_frame,
            [(sx * 0.085, 0.15, 0.67), (sx * 0.105, 0.52, 0.69), (sx * 0.10, 0.72, 0.68)],
            0.013,
            segs=7,
        )
        # Bras oscillant arrière
        make_tube_along_path(
            bm_frame,
            [(sx * 0.10, 0.15, 0.34), (sx * 0.125, ry, rz)],
            0.016,
            segs=8,
        )
        # Repose-pieds pilote & passager
        make_tube_along_path(bm_frame, [(sx * 0.09, -0.05, 0.31), (sx * 0.25, -0.05, 0.31)], 0.013, segs=7)
        make_tube_along_path(bm_frame, [(sx * 0.12, 0.36, 0.38), (sx * 0.24, 0.36, 0.38)], 0.011, segs=6)
    parts.append(create_obj_from_bm("frame", bm_frame, mats["dark_metal"], smooth=True))

    # Carter de chaîne chromé (côté gauche +X)
    cg = create_obj_from_bm(
        "chain_guard",
        make_box_bm((0.036, 0.52, 0.105), (0.115, 0.42, 0.33), (-3.0, 0.0, 0.0)),
        mats["chrome_metal"],
        smooth=True,
    )
    add_bevel(cg, 0.012, 1)
    parts.append(cg)

    # Porte-bagages arrière chromé tubulaire (signature Zémidjan Lomé !)
    bm_rack = bmesh.new()
    # Cadre extérieur plat du porte-bagages
    rack_loop = [
        (-0.145, 0.62, 0.73),
        (-0.165, 0.96, 0.74),
        (-0.135, 1.00, 0.75),
        (0.135, 1.00, 0.75),
        (0.165, 0.96, 0.74),
        (0.145, 0.62, 0.73),
    ]
    make_tube_along_path(bm_rack, rack_loop, 0.011, segs=6)
    # Barreaux transversaux & longitudinaux + renforts diagonaux
    for y_bar in (0.72, 0.81, 0.90):
        make_tube_along_path(bm_rack, [(-0.155, y_bar, 0.735), (0.155, y_bar, 0.735)], 0.008, segs=5)
    for x_bar in (-0.06, 0.06):
        make_tube_along_path(bm_rack, [(x_bar, 0.72, 0.735), (x_bar, 0.99, 0.745)], 0.007, segs=5)
    for sx in (-1.0, 1.0):
        make_tube_along_path(bm_rack, [(sx * 0.15, 0.93, 0.735), (sx * 0.125, 0.62, 0.38)], 0.009, segs=5)
        make_tube_along_path(bm_rack, [(sx * 0.145, 0.65, 0.73), (sx * 0.115, 0.56, 0.67)], 0.009, segs=5)
    parts.append(create_obj_from_bm("luggage_rack", bm_rack, mats["chrome_metal"], smooth=True))

    # Amortisseurs arrière doubles à ressorts hélicoïdaux !
    for sx in (-1.0, 1.0):
        p_top = (sx * 0.132, 0.53, 0.67)
        p_bot = (sx * 0.138, 0.63, 0.34)
        # Tige centrale damper
        bm_d = bmesh.new()
        make_tube_along_path(bm_d, [p_top, p_bot], 0.011, segs=8)
        parts.append(create_obj_from_bm(f"shock_rod_{sx}", bm_d, mats["dark_metal"], smooth=True))
    # Ressort hélicoïdal chromé
        p_s0 = tuple(Vector(p_top).lerp(Vector(p_bot), 0.12))
        p_s1 = tuple(Vector(p_top).lerp(Vector(p_bot), 0.86))
        parts.append(
            make_helical_spring_obj(
                f"shock_spring_{sx}", mats["chrome_metal"], p_s0, p_s1, coil_radius=0.023, wire_radius=0.0055, turns=5, pts_per_turn=5, wire_segs=4
            )
        )
        # Bagues dorées
        parts.append(
            create_obj_from_bm(
                f"shock_cap_{sx}",
                make_cylinder_bm(0.026, 0.026, 0.028, segs=12, center=p_s0, rot_deg=(16.0, 0.0, 0.0)),
                mats["gold_accent"],
                smooth=True,
            )
        )

    # Moteur 125cc ailetté (alloy_rim + dark_metal)
    eng_case = create_obj_from_bm(
        "engine_case",
        make_box_bm((0.23, 0.30, 0.17), (0.0, -0.02, 0.39)),
        mats["alloy_rim"],
        smooth=True,
    )
    add_bevel(eng_case, 0.028, 1)
    parts.append(eng_case)

    # Carters latéraux arrondis embrayage/allumage
    for sx in (-1.0, 1.0):
        parts.append(
            create_obj_from_bm(
                f"crank_cover_{sx}",
                make_cylinder_bm(0.088, 0.078, 0.045, segs=16, center=(sx * 0.115, 0.01, 0.39), rot_deg=(0.0, 90.0, 0.0)),
                mats["alloy_rim"],
                smooth=True,
            )
        )

    # Cylindre vertical + 7 ailettes de refroidissement
    parts.append(
        create_obj_from_bm(
            "engine_cyl",
            make_cylinder_bm(0.062, 0.064, 0.18, segs=14, center=(0.0, -0.10, 0.54), rot_deg=(-12.0, 0.0, 0.0)),
            mats["dark_metal"],
            smooth=True,
        )
    )
    for k in range(7):
        fz_fin = 0.465 + k * 0.023
        fy_fin = -0.085 - k * 0.0048
        fin = create_obj_from_bm(
            f"fin_{k}",
            make_box_bm((0.165, 0.155, 0.008), (0.0, fy_fin, fz_fin), (-12.0, 0.0, 0.0)),
            mats["alloy_rim"] if k == 6 else mats["dark_metal"],
            smooth=False,
        )
        parts.append(fin)

    # Pot d'échappement chromé horizontal (côté droit -X)
    bm_exh = bmesh.new()
    exh_pts = [
        (-0.04, -0.17, 0.57),
        (-0.12, -0.25, 0.46),
        (-0.14, -0.19, 0.30),
        (-0.155, 0.02, 0.27),
        (-0.165, 0.24, 0.28),
        (-0.175, 0.52, 0.30),
        (-0.175, 0.78, 0.315),
        (-0.175, 0.85, 0.32),
    ]
    exh_rads = [0.020, 0.020, 0.020, 0.022, 0.032, 0.048, 0.050, 0.036]
    make_tube_along_path(bm_exh, exh_pts, exh_rads, segs=12, cap_start=True, cap_end=True)
    parts.append(create_obj_from_bm("exhaust", bm_exh, mats["chrome_metal"], smooth=True))

    # Fourche télescopique avant + tés de fourche
    bm_fork_chr = bmesh.new()
    bm_fork_dk = bmesh.new()
    for sx in (-1.0, 1.0):
        p_top = (sx * 0.088, -0.43, 0.90)
        p_mid = (sx * 0.088, -0.54, 0.59)
        p_bot = (sx * 0.088, fy, fz)
        make_tube_along_path(bm_fork_chr, [p_top, p_mid], 0.017, segs=10)
        make_tube_along_path(bm_fork_dk, [p_mid, p_bot], 0.023, segs=10)
    parts.append(create_obj_from_bm("fork_upper", bm_fork_chr, mats["chrome_metal"], smooth=True))
    parts.append(create_obj_from_bm("fork_lower", bm_fork_dk, mats["alloy_rim"], smooth=True))

    for ty, tz in ((-0.435, 0.88), (-0.49, 0.73)):
        clamp = create_obj_from_bm(
            f"clamp_{tz}",
            make_box_bm((0.22, 0.075, 0.026), (0.0, ty, tz), (-23.0, 0.0, 0.0)),
            mats["dark_metal"],
            smooth=True,
        )
        add_bevel(clamp, 0.006, 1)
        parts.append(clamp)

    # Guidon haut chromé + poignées caoutchouc + rétroviseurs ronds
    bm_bar = bmesh.new()
    bar_pts = [
        (-0.34, -0.29, 1.03),
        (-0.22, -0.34, 1.04),
        (-0.08, -0.41, 0.93),
        (0.08, -0.41, 0.93),
        (0.22, -0.34, 1.04),
        (0.34, -0.29, 1.03),
    ]
    make_tube_along_path(bm_bar, bar_pts, 0.012, segs=8)
    # Tiges rétroviseurs ronds
    for sx in (-1.0, 1.0):
        make_tube_along_path(
            bm_bar,
            [(sx * 0.21, -0.35, 1.04), (sx * 0.25, -0.36, 1.15), (sx * 0.31, -0.34, 1.19)],
            0.005,
            segs=6,
        )
    parts.append(create_obj_from_bm("handlebars", bm_bar, mats["chrome_metal"], smooth=True))

    for sx in (-1.0, 1.0):
        bm_grip = bmesh.new()
        make_tube_along_path(
            bm_grip,
            [(sx * 0.24, -0.33, 1.038), (sx * 0.355, -0.285, 1.028)],
            0.017,
            segs=8,
        )
        parts.append(create_obj_from_bm(f"grip_{sx}", bm_grip, mats["tire_rubber"], smooth=True))
        # Boîtier miroir rond + glace
        parts.append(
            create_obj_from_bm(
                f"mirror_back_{sx}",
                make_cylinder_bm(0.048, 0.036, 0.018, segs=16, center=(sx * 0.32, -0.34, 1.195), rot_deg=(85.0, 0.0, sx * 12.0)),
                mats["chrome_metal"],
                smooth=True,
            )
        )
        parts.append(
            create_obj_from_bm(
                f"mirror_glass_{sx}",
                make_cylinder_bm(0.044, 0.044, 0.006, segs=16, center=(sx * 0.32, -0.332, 1.195), rot_deg=(85.0, 0.0, sx * 12.0)),
                mats["glass_tint"],
                smooth=True,
            )
        )

    # Phare rond classique chromé + compteur rond + clignotants orange
    bm_hl = bmesh.new()
    make_lathe(
        bm_hl,
        [(0.01, 0.065), (0.055, 0.050), (0.088, 0.0), (0.094, -0.045), (0.088, -0.055), (0.080, -0.045)],
        segs=20,
        axis="Y",
        center=(0.0, -0.57, 0.82),
    )
    parts.append(create_obj_from_bm("headlight_shell", bm_hl, mats["chrome_metal"], smooth=True))
    parts.append(
        create_obj_from_bm(
            "headlight_lens",
            make_cylinder_bm(0.081, 0.072, 0.022, segs=20, center=(0.0, -0.622, 0.82), rot_deg=(90.0, 0.0, 0.0)),
            mats["headlight_emissive"],
            smooth=True,
        )
    )

    # Compteur rond chromé + vitre
    parts.append(
        create_obj_from_bm(
            "speedo_case",
            make_cylinder_bm(0.046, 0.042, 0.055, segs=16, center=(0.0, -0.49, 0.96), rot_deg=(-35.0, 0.0, 0.0)),
            mats["chrome_metal"],
            smooth=True,
        )
    )
    parts.append(
        create_obj_from_bm(
            "speedo_face",
            make_cylinder_bm(0.041, 0.041, 0.008, segs=16, center=(0.0, -0.474, 0.985), rot_deg=(-35.0, 0.0, 0.0)),
            mats["glass_tint"],
            smooth=True,
        )
    )

    # Clignotants orange avant & arrière
    for sx in (-1.0, 1.0):
        parts.append(
            create_obj_from_bm(
                f"blinker_f_{sx}",
                make_cylinder_bm(0.024, 0.016, 0.044, segs=12, center=(sx * 0.145, -0.55, 0.81), rot_deg=(90.0, 0.0, 0.0)),
                mats["turn_amber"],
                smooth=True,
            )
        )
        parts.append(
            create_obj_from_bm(
                f"blinker_r_{sx}",
                make_cylinder_bm(0.022, 0.015, 0.040, segs=12, center=(sx * 0.135, 0.91, 0.65), rot_deg=(-90.0, 0.0, 0.0)),
                mats["turn_amber"],
                smooth=True,
            )
        )

    # Feu stop arrière + plaque immatriculation
    tl = create_obj_from_bm(
        "taillight",
        make_box_bm((0.095, 0.042, 0.058), (0.0, 0.955, 0.665), (-12.0, 0.0, 0.0)),
        mats["taillight_emissive"],
        smooth=True,
    )
    add_bevel(tl, 0.008, 1)
    parts.append(tl)

    parts.append(
        create_obj_from_bm(
            "license_plate",
            make_box_bm((0.15, 0.010, 0.105), (0.0, 0.975, 0.56), (-18.0, 0.0, 0.0)),
            mats["plate_white"],
            smooth=False,
        )
    )

    bake_and_join(parts, "body", origin=(0.0, 0.0, 0.0))
    return export_glb(os.path.join(OUT_DIR, "zem125.glb"))


# ---------------------------------------------------------------------------
# 2. HAOJUE DR 160 (dr160.glb) — Moto sportive Streetfighter
# ---------------------------------------------------------------------------

def build_dr160() -> Dict[str, object]:
    clear_scene()
    mats = create_vehicle_materials((0.06, 0.25, 0.78), paint_metallic=0.45, paint_roughness=0.18)

    fy, fz = -0.68, 0.295
    ry, rz = 0.68, 0.305

    # Roues sport 5 bâtons + disques ventilés
    build_moto_wheel("wheel_front", fy, fz, 0.108, mats, style="alloy5", has_disc=True, rim_mat_key="alloy_rim")
    build_moto_wheel("wheel_rear", ry, rz, 0.142, mats, style="alloy5", has_disc=True, has_sprocket=True, rim_mat_key="alloy_rim")

    parts: List[bpy.types.Object] = []

    # Réservoir musclé sculpté (SUBSURF + BEVEL, paint_primary)
    bm_tank = bmesh.new()
    tank_specs = [
        (-0.42, 0.80, 0.095, 0.070, 0.30, 0.75),
        (-0.32, 0.87, 0.185, 0.125, 0.42, 0.78),
        (-0.16, 0.91, 0.205, 0.132, 0.48, 0.76),
        (0.02, 0.85, 0.155, 0.102, 0.55, 0.82),
        (0.14, 0.76, 0.105, 0.060, 0.62, 0.90),
    ]
    tank_secs = [
        ellipse_ring((0.0, y, z), rx, rz_s, segs=12, axis="Y", flat_bottom=fb, top_pinch=tp)
        for y, z, rx, rz_s, fb, tp in tank_specs
    ]
    loft_sections(bm_tank, tank_secs, cap_start=True, cap_end=True)
    tank_obj = create_obj_from_bm("tank", bm_tank, mats["paint_primary"], smooth=True)
    add_subsurf(tank_obj, levels=1)
    parts.append(tank_obj)

    # Écopes latérales profilées agressives (shrouds pointant vers -Y)
    for sx in (-1.0, 1.0):
        bm_sh = bmesh.new()
        shroud_secs = [
            [(sx * 0.14, -0.52, 0.74), (sx * 0.19, -0.49, 0.72), (sx * 0.17, -0.46, 0.59), (sx * 0.12, -0.49, 0.62)],
            [(sx * 0.18, -0.35, 0.84), (sx * 0.23, -0.32, 0.77), (sx * 0.20, -0.30, 0.60), (sx * 0.14, -0.33, 0.65)],
            [(sx * 0.16, -0.15, 0.86), (sx * 0.20, -0.13, 0.76), (sx * 0.16, -0.12, 0.65), (sx * 0.12, -0.15, 0.70)],
        ]
        loft_sections(bm_sh, shroud_secs, cap_start=True, cap_end=True)
        sh_obj = create_obj_from_bm(f"shroud_{sx}", bm_sh, mats["paint_primary"], smooth=True)
        add_bevel(sh_obj, 0.012, 1)
        parts.append(sh_obj)

    # Carénage tête de fourche agressif streetfighter + phare LED + bulle teintée
    bm_cowl = bmesh.new()
    cowl_secs = [
        ellipse_ring((0.0, -0.70, 0.76), 0.055, 0.048, segs=10, axis="Y", top_pinch=0.72),
        ellipse_ring((0.0, -0.62, 0.82), 0.128, 0.112, segs=10, axis="Y", top_pinch=0.75),
        ellipse_ring((0.0, -0.50, 0.87), 0.135, 0.115, segs=10, axis="Y", top_pinch=0.80),
        ellipse_ring((0.0, -0.43, 0.86), 0.095, 0.085, segs=10, axis="Y", top_pinch=0.85),
    ]
    loft_sections(bm_cowl, cowl_secs, cap_start=True, cap_end=True)
    cowl_obj = create_obj_from_bm("headlight_cowl", bm_cowl, mats["paint_primary"], smooth=True)
    add_subsurf(cowl_obj, levels=1)
    parts.append(cowl_obj)

    # Optique LED avant en V + saute-vent fumé
    hl_led = create_obj_from_bm(
        "led_headlight",
        make_box_bm((0.15, 0.055, 0.075), (0.0, -0.68, 0.785), (28.0, 0.0, 0.0)),
        mats["headlight_emissive"],
        smooth=True,
    )
    add_bevel(hl_led, 0.014, 2)
    parts.append(hl_led)

    visor = create_obj_from_bm(
        "flyscreen",
        make_box_bm((0.16, 0.022, 0.14), (0.0, -0.56, 0.96), (-38.0, 0.0, 0.0)),
        mats["glass_tint"],
        smooth=True,
    )
    add_bevel(visor, 0.008, 2)
    parts.append(visor)

    # Sabot moteur sportif (belly pan)
    bm_bp = bmesh.new()
    bp_secs = [
        ellipse_ring((0.0, -0.34, 0.25), 0.075, 0.055, segs=8, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, -0.14, 0.24), 0.125, 0.078, segs=8, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.10, 0.26), 0.112, 0.065, segs=8, axis="Y", flat_bottom=0.5),
    ]
    loft_sections(bm_bp, bp_secs, cap_start=True, cap_end=True)
    bp_obj = create_obj_from_bm("belly_pan", bm_bp, mats["paint_primary"], smooth=True)
    add_bevel(bp_obj, 0.012, 1)
    parts.append(bp_obj)

    # Garde-boue avant sport (paint_primary) + lèche-roue arrière (dark_metal)
    parts.append(
        make_curved_fender_obj(
            "fender_front", mats["paint_primary"], fy, fz, radius=0.325, width=0.132, start_deg=-35, end_deg=44, arch_drop=0.032
        )
    )
    parts.append(
        make_curved_fender_obj(
            "rear_hugger", mats["dark_metal"], ry, rz, radius=0.335, width=0.155, start_deg=-15, end_deg=55, arch_drop=0.025
        )
    )

    # Fourche inversée dorée USD (gold_accent upper + chrome_metal lower)
    bm_usd = bmesh.new()
    bm_stn = bmesh.new()
    for sx in (-1.0, 1.0):
        p_top = (sx * 0.098, -0.45, 0.89)
        p_mid = (sx * 0.098, -0.60, 0.51)
        p_bot = (sx * 0.098, fy, fz)
        make_tube_along_path(bm_usd, [p_top, p_mid], 0.025, segs=12)
        make_tube_along_path(bm_stn, [p_mid, p_bot], 0.018, segs=10)
    parts.append(create_obj_from_bm("usd_forks", bm_usd, mats["gold_accent"], smooth=True))
    parts.append(create_obj_from_bm("fork_stanchions", bm_stn, mats["chrome_metal"], smooth=True))

    # Tés de fourche + étrier doré avant
    for ty, tz in ((-0.46, 0.87), (-0.52, 0.71)):
        cl = create_obj_from_bm(
            f"clamp_{tz}",
            make_box_bm((0.24, 0.075, 0.028), (0.0, ty, tz), (-23.0, 0.0, 0.0)),
            mats["dark_metal"],
            smooth=True,
        )
        add_bevel(cl, 0.006, 1)
        parts.append(cl)

    caliper = create_obj_from_bm(
        "front_caliper",
        make_box_bm((0.042, 0.068, 0.090), (0.055, fy + 0.11, fz + 0.05)),
        mats["gold_accent"],
        smooth=True,
    )
    add_bevel(caliper, 0.008, 1)
    parts.append(caliper)

    # Selle sportive 2 niveaux (pilote creusée + passager relevée)
    bm_s1 = bmesh.new()
    s1_secs = [
        ellipse_ring((0.0, 0.08, 0.73), 0.105, 0.042, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.24, 0.72), 0.145, 0.048, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.42, 0.76), 0.135, 0.045, segs=10, axis="Y", flat_bottom=0.5),
    ]
    loft_sections(bm_s1, s1_secs, cap_start=True, cap_end=True)
    s1_obj = create_obj_from_bm("seat_rider", bm_s1, mats["seat_leather"], smooth=True)
    add_subsurf(s1_obj, levels=1)
    parts.append(s1_obj)

    bm_s2 = bmesh.new()
    s2_secs = [
        ellipse_ring((0.0, 0.45, 0.84), 0.125, 0.042, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.64, 0.88), 0.112, 0.040, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.82, 0.90), 0.072, 0.030, segs=10, axis="Y", flat_bottom=0.5),
    ]
    loft_sections(bm_s2, s2_secs, cap_start=True, cap_end=True)
    s2_obj = create_obj_from_bm("seat_pillion", bm_s2, mats["seat_leather"], smooth=True)
    add_subsurf(s2_obj, levels=1)
    parts.append(s2_obj)

    # Coque arrière effilée (paint_primary) + poignées passager alliage + feu LED
    bm_tail = bmesh.new()
    tail_secs = [
        ellipse_ring((0.0, 0.34, 0.74), 0.148, 0.075, segs=10, axis="Y", flat_bottom=0.4),
        ellipse_ring((0.0, 0.58, 0.82), 0.135, 0.068, segs=10, axis="Y", flat_bottom=0.4),
        ellipse_ring((0.0, 0.84, 0.87), 0.095, 0.052, segs=10, axis="Y", flat_bottom=0.4),
        ellipse_ring((0.0, 0.95, 0.89), 0.055, 0.032, segs=10, axis="Y", flat_bottom=0.4),
    ]
    loft_sections(bm_tail, tail_secs, cap_start=True, cap_end=True)
    tail_obj = create_obj_from_bm("tail_fairing", bm_tail, mats["paint_primary"], smooth=True)
    add_subsurf(tail_obj, levels=1)
    parts.append(tail_obj)

    # Poignées passager sculptées (alloy_rim)
    bm_grab = bmesh.new()
    for sx in (-1.0, 1.0):
        make_tube_along_path(
            bm_grab,
            [
                (sx * 0.115, 0.48, 0.82),
                (sx * 0.165, 0.58, 0.86),
                (sx * 0.155, 0.76, 0.90),
                (sx * 0.100, 0.86, 0.90),
            ],
            [0.014, 0.015, 0.015, 0.012],
            segs=8,
        )
    parts.append(create_obj_from_bm("passenger_grips", bm_grab, mats["alloy_rim"], smooth=True))

    # Feu LED arrière + support plaque court
    tl = create_obj_from_bm(
        "led_taillight",
        make_box_bm((0.115, 0.038, 0.044), (0.0, 0.955, 0.885), (-22.0, 0.0, 0.0)),
        mats["taillight_emissive"],
        smooth=True,
    )
    add_bevel(tl, 0.008, 1)
    parts.append(tl)

    parts.append(
        create_obj_from_bm(
            "tail_tidy",
            make_box_bm((0.06, 0.018, 0.22), (0.0, 0.94, 0.76), (-32.0, 0.0, 0.0)),
            mats["dark_metal"],
            smooth=False,
        )
    )
    parts.append(
        create_obj_from_bm(
            "license_plate",
            make_box_bm((0.15, 0.010, 0.10), (0.0, 0.995, 0.69), (-32.0, 0.0, 0.0)),
            mats["plate_white"],
            smooth=False,
        )
    )

    # Châssis treillis + bras oscillant + moteur 160cc noirci + monoshock doré
    bm_fr = bmesh.new()
    for sx in (-1.0, 1.0):
        make_tube_along_path(
            bm_fr,
            [(sx * 0.07, -0.39, 0.76), (sx * 0.125, -0.05, 0.64), (sx * 0.115, 0.18, 0.44)],
            0.018,
            segs=8,
        )
        make_tube_along_path(
            bm_fr,
            [(sx * 0.115, 0.18, 0.42), (sx * 0.145, ry, rz)],
            [0.024, 0.018],
            segs=8,
        )
        make_tube_along_path(bm_fr, [(sx * 0.11, 0.10, 0.35), (sx * 0.25, 0.10, 0.35)], 0.012, segs=6)
    parts.append(create_obj_from_bm("chassis", bm_fr, mats["dark_metal"], smooth=True))

    # Monoshock central doré
    parts.append(
        make_helical_spring_obj(
            "monoshock", mats["gold_accent"], (0.0, 0.25, 0.62), (0.0, 0.36, 0.37), coil_radius=0.032, wire_radius=0.0068, turns=5, pts_per_turn=6, wire_segs=4
        )
    )

    eng = create_obj_from_bm(
        "engine_160",
        make_box_bm((0.25, 0.34, 0.27), (0.0, -0.04, 0.45)),
        mats["dark_metal"],
        smooth=True,
    )
    add_bevel(eng, 0.036, 1)
    parts.append(eng)
    for sx in (-1.0, 1.0):
        parts.append(
            create_obj_from_bm(
                f"eng_side_{sx}",
                make_cylinder_bm(0.095, 0.085, 0.045, segs=16, center=(sx * 0.125, -0.01, 0.40), rot_deg=(0.0, 90.0, 0.0)),
                mats["alloy_rim"],
                smooth=True,
            )
        )

    # Pot sport relevé agressif (côté droit -X)
    bm_hdr = bmesh.new()
    make_tube_along_path(
        bm_hdr,
        [(-0.04, -0.20, 0.56), (-0.12, -0.28, 0.40), (-0.13, -0.16, 0.25), (-0.16, 0.16, 0.26), (-0.18, 0.34, 0.34)],
        0.022,
        segs=10,
    )
    parts.append(create_obj_from_bm("exhaust_header", bm_hdr, mats["chrome_metal"], smooth=True))

    bm_muf = bmesh.new()
    make_tube_along_path(
        bm_muf,
        [(-0.185, 0.32, 0.33), (-0.205, 0.56, 0.44), (-0.215, 0.80, 0.57)],
        [0.038, 0.060, 0.056],
        segs=8,
        cap_start=True,
        cap_end=True,
    )
    parts.append(create_obj_from_bm("sport_muffler", bm_muf, mats["dark_metal"], smooth=True))
    parts.append(
        create_obj_from_bm(
            "muffler_tip",
            make_cylinder_bm(0.048, 0.036, 0.06, segs=10, center=(-0.218, 0.825, 0.585), rot_deg=(60.0, 0.0, 0.0)),
            mats["alloy_rim"],
            smooth=True,
        )
    )

    # Guidon streetfighter bas + rétros sport anguleux + clignotants
    bm_bar = bmesh.new()
    make_tube_along_path(
        bm_bar,
        [(-0.36, -0.34, 0.96), (-0.18, -0.40, 0.95), (-0.06, -0.43, 0.92), (0.06, -0.43, 0.92), (0.18, -0.40, 0.95), (0.36, -0.34, 0.96)],
        0.013,
        segs=8,
    )
    parts.append(create_obj_from_bm("handlebars", bm_bar, mats["dark_metal"], smooth=True))

    for sx in (-1.0, 1.0):
        bm_g = bmesh.new()
        make_tube_along_path(bm_g, [(sx * 0.24, -0.37, 0.955), (sx * 0.375, -0.335, 0.96)], 0.017, segs=8)
        parts.append(create_obj_from_bm(f"grip_{sx}", bm_g, mats["tire_rubber"], smooth=True))
        # Rétro sport
        bm_ms = bmesh.new()
        make_tube_along_path(bm_ms, [(sx * 0.20, -0.40, 0.96), (sx * 0.27, -0.43, 1.08), (sx * 0.35, -0.41, 1.11)], 0.006, segs=6)
        parts.append(create_obj_from_bm(f"mirror_stalk_{sx}", bm_ms, mats["dark_metal"], smooth=True))
        m_hd = create_obj_from_bm(
            f"mirror_hd_{sx}",
            make_box_bm((0.11, 0.028, 0.056), (sx * 0.37, -0.41, 1.11), (0.0, sx * 8.0, sx * 16.0)),
            mats["dark_metal"],
            smooth=True,
        )
        add_bevel(m_hd, 0.008, 1)
        parts.append(m_hd)
        # Clignotants LED
        parts.append(
            create_obj_from_bm(
                f"turn_f_{sx}",
                make_box_bm((0.055, 0.018, 0.016), (sx * 0.16, -0.57, 0.85)),
                mats["turn_amber"],
                smooth=True,
            )
        )

    bake_and_join(parts, "body", origin=(0.0, 0.0, 0.0))
    return export_glb(os.path.join(OUT_DIR, "dr160.glb"))


# ---------------------------------------------------------------------------
# 3. TRAIL 150 TOUT-TERRAIN (trail150.glb)
# ---------------------------------------------------------------------------

def build_trail150() -> Dict[str, object]:
    clear_scene()
    mats = create_vehicle_materials((0.08, 0.52, 0.20), paint_metallic=0.20, paint_roughness=0.26)

    fy, fz = -0.70, 0.355
    ry, rz = 0.70, 0.335

    # Gros pneus crantés tout-terrain (21" avant / 18" arrière)
    build_moto_wheel("wheel_front", fy, fz, 0.095, mats, style="spoked", knobby=True, has_disc=True, rim_mat_key="alloy_rim")
    build_moto_wheel("wheel_rear", ry, rz, 0.128, mats, style="spoked", knobby=True, has_disc=True, has_sprocket=True, rim_mat_key="alloy_rim")

    parts: List[bpy.types.Object] = []

    # Bec garde-boue avant haut motocross (paint_primary)
    bm_beak = bmesh.new()
    beak_secs = [
        [(-0.042, -1.04, 0.77), (0.0, -1.05, 0.79), (0.042, -1.04, 0.77)],
        [(-0.072, -0.82, 0.81), (0.0, -0.82, 0.835), (0.072, -0.82, 0.81)],
        [(-0.082, -0.58, 0.80), (0.0, -0.58, 0.83), (0.082, -0.58, 0.80)],
        [(-0.072, -0.42, 0.75), (0.0, -0.42, 0.78), (0.072, -0.42, 0.75)],
    ]
    loft_sections(bm_beak, beak_secs, cap_start=False, cap_end=False, closed_u=False)
    beak_obj = create_obj_from_bm("high_beak_fender", bm_beak, mats["paint_primary"], smooth=True)
    add_solidify(beak_obj, 0.016, -1.0)
    add_subsurf(beak_obj, levels=1)
    parts.append(beak_obj)

    # Longues suspensions avant à soufflets caoutchouc (gaiters)
    bm_fu = bmesh.new()
    bm_fl = bmesh.new()
    bm_gaiter = bmesh.new()
    for sx in (-1.0, 1.0):
        p_top = (sx * 0.095, -0.44, 1.03)
        p_g0 = (sx * 0.095, -0.52, 0.82)
        p_g1 = (sx * 0.095, -0.61, 0.59)
        p_bot = (sx * 0.095, fy, fz)
        make_tube_along_path(bm_fu, [p_top, p_g0], 0.020, segs=10)
        make_tube_along_path(bm_fl, [p_g1, p_bot], 0.024, segs=10)
        # Soufflets accordéon (anneaux ondulés en caoutchouc)
        g_pts = []
        g_rads = []
        steps = 12
        v0, v1 = Vector(p_g0), Vector(p_g1)
        for k in range(steps + 1):
            t = k / steps
            p = v0.lerp(v1, t)
            g_pts.append((p.x, p.y, p.z))
            g_rads.append(0.032 if k % 2 == 1 else 0.022)
        make_tube_along_path(bm_gaiter, g_pts, g_rads, segs=8)
    parts.append(create_obj_from_bm("fork_upper", bm_fu, mats["chrome_metal"], smooth=True))
    parts.append(create_obj_from_bm("fork_lower", bm_fl, mats["alloy_rim"], smooth=True))
    parts.append(create_obj_from_bm("fork_gaiters", bm_gaiter, mats["tire_rubber"], smooth=True))

    # Réservoir fin enduro + carénages latéraux anguleux (paint_primary)
    bm_tank = bmesh.new()
    tank_secs = [
        ellipse_ring((0.0, -0.40, 0.94), 0.075, 0.065, segs=10, axis="Y", flat_bottom=0.45, top_pinch=0.80),
        ellipse_ring((0.0, -0.24, 0.97), 0.125, 0.095, segs=10, axis="Y", flat_bottom=0.50, top_pinch=0.80),
        ellipse_ring((0.0, -0.06, 0.92), 0.115, 0.080, segs=10, axis="Y", flat_bottom=0.55, top_pinch=0.85),
        ellipse_ring((0.0, 0.08, 0.87), 0.088, 0.055, segs=10, axis="Y", flat_bottom=0.60, top_pinch=0.90),
    ]
    loft_sections(bm_tank, tank_secs, cap_start=True, cap_end=True)
    tank_obj = create_obj_from_bm("enduro_tank", bm_tank, mats["paint_primary"], smooth=True)
    add_subsurf(tank_obj, levels=1)
    parts.append(tank_obj)

    # Écopes latérales enduro + plaques numéro latérales
    for sx in (-1.0, 1.0):
        bm_sh = bmesh.new()
        sh_secs = [
            [(sx * 0.11, -0.46, 0.90), (sx * 0.16, -0.44, 0.84), (sx * 0.14, -0.42, 0.68), (sx * 0.10, -0.44, 0.72)],
            [(sx * 0.14, -0.20, 0.94), (sx * 0.18, -0.18, 0.85), (sx * 0.15, -0.16, 0.68), (sx * 0.11, -0.18, 0.74)],
            [(sx * 0.11, 0.04, 0.87), (sx * 0.14, 0.05, 0.78), (sx * 0.12, 0.06, 0.70), (sx * 0.09, 0.04, 0.75)],
        ]
        loft_sections(bm_sh, sh_secs, cap_start=True, cap_end=True)
        sh_o = create_obj_from_bm(f"shroud_{sx}", bm_sh, mats["paint_primary"], smooth=True)
        add_bevel(sh_o, 0.010, 1)
        parts.append(sh_o)

        # Plaque latérale arrière blanche (style motocross/trail)
        np_obj = create_obj_from_bm(
            f"number_plate_{sx}",
            make_box_bm((0.032, 0.42, 0.155), (sx * 0.125, 0.48, 0.79), (-10.0, sx * 8.0, 0.0)),
            mats["plate_white"],
            smooth=True,
        )
        add_bevel(np_obj, 0.014, 1)
        parts.append(np_obj)

    # Longue selle étroite trail remontant sur le réservoir (seat_leather)
    bm_seat = bmesh.new()
    seat_secs = [
        ellipse_ring((0.0, -0.14, 0.93), 0.065, 0.032, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.06, 0.87), 0.102, 0.046, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.34, 0.88), 0.108, 0.048, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.62, 0.90), 0.098, 0.044, segs=10, axis="Y", flat_bottom=0.5),
        ellipse_ring((0.0, 0.78, 0.91), 0.070, 0.032, segs=10, axis="Y", flat_bottom=0.5),
    ]
    loft_sections(bm_seat, seat_secs, cap_start=True, cap_end=True)
    seat_obj = create_obj_from_bm("trail_seat", bm_seat, mats["seat_leather"], smooth=True)
    add_subsurf(seat_obj, levels=1)
    parts.append(seat_obj)

    # Garde-boue arrière haut effilé (paint_primary)
    bm_rf = bmesh.new()
    rf_secs = [
        [(-0.082, 0.64, 0.88), (0.0, 0.64, 0.91), (0.082, 0.64, 0.88)],
        [(-0.075, 0.88, 0.92), (0.0, 0.88, 0.95), (0.075, 0.88, 0.92)],
        [(-0.048, 1.07, 0.93), (0.0, 1.08, 0.95), (0.048, 1.07, 0.93)],
    ]
    loft_sections(bm_rf, rf_secs, cap_start=False, cap_end=False, closed_u=False)
    rf_obj = create_obj_from_bm("rear_fender", bm_rf, mats["paint_primary"], smooth=True)
    add_solidify(rf_obj, 0.015, -1.0)
    add_subsurf(rf_obj, levels=1)
    parts.append(rf_obj)

    # Masque phare enduro + optique + petit compteur
    mask = create_obj_from_bm(
        "enduro_mask",
        make_box_bm((0.20, 0.085, 0.23), (0.0, -0.56, 0.96), (-22.0, 0.0, 0.0)),
        mats["paint_primary"],
        smooth=True,
    )
    add_bevel(mask, 0.025, 2)
    parts.append(mask)

    parts.append(
        create_obj_from_bm(
            "enduro_headlight",
            make_box_bm((0.125, 0.030, 0.095), (0.0, -0.60, 0.945), (-22.0, 0.0, 0.0)),
            mats["headlight_emissive"],
            smooth=True,
        )
    )
    parts.append(
        create_obj_from_bm(
            "enduro_visor",
            make_box_bm((0.12, 0.018, 0.06), (0.0, -0.54, 1.08), (-35.0, 0.0, 0.0)),
            mats["glass_tint"],
            smooth=True,
        )
    )

    # Feu arrière fin + plaque
    parts.append(
        create_obj_from_bm(
            "taillight",
            make_box_bm((0.085, 0.032, 0.032), (0.0, 1.03, 0.89), (-20.0, 0.0, 0.0)),
            mats["taillight_emissive"],
            smooth=True,
        )
    )
    parts.append(
        create_obj_from_bm(
            "license_plate",
            make_box_bm((0.14, 0.010, 0.095), (0.0, 1.02, 0.78), (-28.0, 0.0, 0.0)),
            mats["plate_white"],
            smooth=False,
        )
    )

    # Cadre haute garde au sol + sabot alu + bras oscillant + monoshock doré
    bm_fr = bmesh.new()
    for sx in (-1.0, 1.0):
        make_tube_along_path(
            bm_fr,
            [(sx * 0.04, -0.40, 0.88), (sx * 0.095, -0.26, 0.42), (sx * 0.095, 0.14, 0.39), (sx * 0.09, 0.22, 0.82)],
            0.016,
            segs=8,
        )
        make_tube_along_path(bm_fr, [(sx * 0.105, 0.16, 0.41), (sx * 0.135, ry, rz)], [0.022, 0.017], segs=8)
        make_tube_along_path(bm_fr, [(sx * 0.10, 0.02, 0.39), (sx * 0.25, 0.02, 0.39)], 0.013, segs=6)
    parts.append(create_obj_from_bm("trail_frame", bm_fr, mats["dark_metal"], smooth=True))

    # Sabot alu de protection moteur (garde au sol ~0.31 m!)
    skid = create_obj_from_bm(
        "skid_plate",
        make_box_bm((0.20, 0.42, 0.028), (0.0, -0.08, 0.34), (-8.0, 0.0, 0.0)),
        mats["alloy_rim"],
        smooth=True,
    )
    add_bevel(skid, 0.008, 1)
    parts.append(skid)

    # Monoshock haut débattement
    parts.append(
        make_helical_spring_obj(
            "trail_monoshock", mats["gold_accent"], (0.0, 0.26, 0.77), (0.0, 0.38, 0.40), coil_radius=0.032, wire_radius=0.0070, turns=6, pts_per_turn=6, wire_segs=4
        )
    )

    # Moteur 150cc trail ailetté
    eng = create_obj_from_bm(
        "engine_150",
        make_box_bm((0.23, 0.30, 0.26), (0.0, -0.06, 0.52)),
        mats["alloy_rim"],
        smooth=True,
    )
    add_bevel(eng, 0.032, 2)
    parts.append(eng)
    for k in range(5):
        parts.append(
            create_obj_from_bm(
                f"tfin_{k}",
                make_box_bm((0.17, 0.15, 0.009), (0.0, -0.11, 0.59 + k * 0.025)),
                mats["dark_metal"],
                smooth=False,
            )
        )

    # Pot haut sous la selle (signature Trail / Enduro !)
    bm_ex = bmesh.new()
    make_tube_along_path(
        bm_ex,
        [(-0.04, -0.20, 0.67), (-0.13, -0.24, 0.62), (-0.145, 0.02, 0.66), (-0.15, 0.34, 0.77)],
        0.020,
        segs=10,
    )
    parts.append(create_obj_from_bm("high_header", bm_ex, mats["chrome_metal"], smooth=True))

    bm_sil = bmesh.new()
    make_tube_along_path(
        bm_sil,
        [(-0.15, 0.34, 0.77), (-0.155, 0.66, 0.83), (-0.155, 0.90, 0.87)],
        [0.034, 0.052, 0.046],
        segs=10,
        cap_start=True,
        cap_end=True,
    )
    parts.append(create_obj_from_bm("high_silencer", bm_sil, mats["alloy_rim"], smooth=True))

    # Guidon large MX avec barre de renfort + protège-mains (handguards)
    bm_bar = bmesh.new()
    make_tube_along_path(
        bm_bar,
        [(-0.42, -0.35, 1.13), (-0.24, -0.39, 1.13), (-0.09, -0.43, 1.04), (0.09, -0.43, 1.04), (0.24, -0.39, 1.13), (0.42, -0.35, 1.13)],
        0.013,
        segs=8,
    )
    # Barre de renfort MX
    make_tube_along_path(bm_bar, [(-0.19, -0.40, 1.12), (0.19, -0.40, 1.12)], 0.008, segs=6)
    parts.append(create_obj_from_bm("mx_bars", bm_bar, mats["chrome_metal"], smooth=True))

    for sx in (-1.0, 1.0):
        # Poignée
        bm_g = bmesh.new()
        make_tube_along_path(bm_g, [(sx * 0.28, -0.38, 1.13), (sx * 0.42, -0.35, 1.13)], 0.017, segs=8)
        parts.append(create_obj_from_bm(f"grip_{sx}", bm_g, mats["tire_rubber"], smooth=True))
        # Protège-main sculpté (handguard) devant la poignée (-Y)
        bm_hg = bmesh.new()
        hg_secs = [
            [(sx * 0.26, -0.43, 1.17), (sx * 0.26, -0.45, 1.13), (sx * 0.26, -0.43, 1.09)],
            [(sx * 0.36, -0.44, 1.18), (sx * 0.36, -0.465, 1.13), (sx * 0.36, -0.44, 1.08)],
            [(sx * 0.445, -0.39, 1.16), (sx * 0.455, -0.40, 1.13), (sx * 0.445, -0.39, 1.10)],
        ]
        loft_sections(bm_hg, hg_secs, cap_start=False, cap_end=False, closed_u=False)
        hg_obj = create_obj_from_bm(f"handguard_{sx}", bm_hg, mats["paint_primary"], smooth=True)
        add_solidify(hg_obj, 0.014, 0.0)
        add_subsurf(hg_obj, levels=1)
        parts.append(hg_obj)
        # Clignotants
        parts.append(
            create_obj_from_bm(
                f"turn_f_{sx}",
                make_box_bm((0.048, 0.022, 0.022), (sx * 0.145, -0.54, 0.99)),
                mats["turn_amber"],
                smooth=True,
            )
        )

    bake_and_join(parts, "body", origin=(0.0, 0.0, 0.0))
    return export_glb(os.path.join(OUT_DIR, "trail150.glb"))


# ---------------------------------------------------------------------------
# Helper Carrosserie Voiture/SUV avec vrais passages de roues découpés !
# ---------------------------------------------------------------------------

def build_sculpted_car_shell(
    name: str,
    mat: bpy.types.Material,
    stations: Sequence[Tuple[float, float, float, float, float, float]],
    front_axle_y: float,
    rear_axle_y: float,
    wheel_arch_r: float,
    arch_center_z: float,
    subsurf_levels: int = 1,
) -> bpy.types.Object:
    """
    Sculpte la coque inférieure automobile fluide (half-mesh + MIRROR X + SUBSURF)
    avec vrais passages de roues découpés au-dessus des essieux avant/arrière :
      stations = (y, z_sill, z_belt, z_deck, hw_sill, hw_belt)
    La cabine vitrée + montants A/B/C/D + pavillon sont construits séparément
    pour des vitres impeccables sans jamais de débordement du Subsurf.
    """
    bm = bmesh.new()

    def arch_lift(y_val: float, base_z: float) -> float:
        z_out = base_z
        for ay in (front_axle_y, rear_axle_y):
            dy = abs(y_val - ay)
            if dy < wheel_arch_r:
                arch_z = arch_center_z + math.sqrt(max(0.0, wheel_arch_r * wheel_arch_r - dy * dy))
                z_out = max(z_out, arch_z)
        return z_out

    half_rings: List[List[bmesh.types.BMVert]] = []
    for y, z_sill, z_belt, z_deck, hw_sill, hw_belt in stations:
        z_edge = arch_lift(y, z_sill)
        z_mid_low = z_edge + (z_belt - z_edge) * 0.48
        hw_mid = max(hw_sill, hw_belt) * 1.02

        pts = [
            (0.0, y, z_sill),                   # 0: centre plancher bas
            (hw_sill * 0.86, y, z_sill),        # 1: sous bas de caisse
            (hw_sill, y, z_edge),               # 2: arête basse / arche roue
            (hw_mid, y, z_mid_low),             # 3: flanc galbé
            (hw_belt, y, z_belt),               # 4: épaulement ceinture de caisse
            (hw_belt * 0.72, y, z_deck),        # 5: bord supérieur capot/coffre
            (0.0, y, z_deck + 0.025),           # 6: centre bombé capot/coffre
        ]
        half_rings.append([bm.verts.new(Vector(p)) for p in pts])

    for i in range(len(half_rings) - 1):
        r0 = half_rings[i]
        r1 = half_rings[i + 1]
        for k in range(len(r0) - 1):
            bm.faces.new((r0[k], r0[k + 1], r1[k + 1], r1[k]))

    r_f = half_rings[0]
    bm.faces.new((r_f[0], r_f[6], r_f[5], r_f[1]))
    bm.faces.new((r_f[1], r_f[5], r_f[4], r_f[2]))
    bm.faces.new((r_f[2], r_f[4], r_f[3]))

    r_b = half_rings[-1]
    bm.faces.new((r_b[0], r_b[1], r_b[5], r_b[6]))
    bm.faces.new((r_b[1], r_b[2], r_b[4], r_b[5]))
    bm.faces.new((r_b[2], r_b[3], r_b[4]))

    obj = create_obj_from_bm(name, bm, mat, smooth=True)
    add_mirror(obj, axis="X", merge_limit=0.005)
    if subsurf_levels > 0:
        add_subsurf(obj, levels=subsurf_levels)
    return obj


def build_car_greenhouse(
    prefix: str,
    mats: Dict[str, bpy.types.Material],
    y_ws_bot: float,
    y_ws_top: float,
    y_rw_top: float,
    y_rw_bot: float,
    z_bot: float,
    z_top: float,
    hw_bot: float,
    hw_top: float,
    pillar_ys: Sequence[Tuple[float, float, float]],
) -> List[bpy.types.Object]:
    """
    Construit une cabine automobile propre et affleurante :
      - volume vitré continu teinté (glass_tint) légèrement en retrait
      - pavillon peint bombé (paint_primary) + linteaux de toit
      - montants A, B, C(, D) nets encadrant les vitres sans aucun clipping !
    pillar_ys = liste de (y_bottom, y_top, thickness_y) pour les montants latéraux.
    """
    out: List[bpy.types.Object] = []

    # 1. Volume vitré trapézoïdal lissé (glass_tint)
    bm_g = bmesh.new()
    g_secs = [
        [
            (-hw_bot * 0.94, y_ws_bot, z_bot),
            (hw_bot * 0.94, y_ws_bot, z_bot),
            (hw_bot * 0.94, y_rw_bot, z_bot),
            (-hw_bot * 0.94, y_rw_bot, z_bot),
        ],
        [
            (-hw_top * 0.95, y_ws_top, z_top - 0.03),
            (hw_top * 0.95, y_ws_top, z_top - 0.03),
            (hw_top * 0.95, y_rw_top, z_top - 0.03),
            (-hw_top * 0.95, y_rw_top, z_top - 0.03),
        ],
    ]
    loft_sections(bm_g, g_secs, cap_start=True, cap_end=True)
    g_obj = create_obj_from_bm(f"{prefix}_glass_core", bm_g, mats["glass_tint"], smooth=True)
    add_bevel(g_obj, 0.035, 2)
    out.append(g_obj)

    # 2. Pavillon / toit bombé peint (paint_primary) posé proprement au sommet
    bm_roof = bmesh.new()
    roof_secs = [
        [
            (-hw_top * 1.01, y_ws_top - 0.04, z_top - 0.055),
            (hw_top * 1.01, y_ws_top - 0.04, z_top - 0.055),
            (hw_top * 1.01, y_rw_top + 0.04, z_top - 0.055),
            (-hw_top * 1.01, y_rw_top + 0.04, z_top - 0.055),
        ],
        [
            (-hw_top * 0.90, y_ws_top + 0.04, z_top + 0.035),
            (hw_top * 0.90, y_ws_top + 0.04, z_top + 0.035),
            (hw_top * 0.90, y_rw_top - 0.04, z_top + 0.035),
            (-hw_top * 0.90, y_rw_top - 0.04, z_top + 0.035),
        ],
    ]
    loft_sections(bm_roof, roof_secs, cap_start=True, cap_end=True)
    r_obj = create_obj_from_bm(f"{prefix}_roof_cap", bm_roof, mats["paint_primary"], smooth=True)
    add_bevel(r_obj, 0.032, 2)
    out.append(r_obj)

    # 3. Montants A, B, C(, D) propres (les montants extrêmes A et C/D sont paint_primary, B est dark_metal)
    for idx, (yb, yt, thick) in enumerate(pillar_ys):
        is_middle = 0 < idx < len(pillar_ys) - 1
        p_mat = mats["dark_metal"] if is_middle else mats["paint_primary"]
        for sx in (-1.0, 1.0):
            bm_p = bmesh.new()
            # Quadrilatère extrudé reliant (x_bot, yb, z_bot) -> (x_top, yt, z_top) légèrement fier du verre
            xb = sx * (hw_bot * 0.975)
            xt = sx * (hw_top * 0.985)
            ht = thick * 0.5
            dx = sx * 0.025
            sec0 = [
                (xb - dx, yb - ht, z_bot - 0.02),
                (xb + dx, yb - ht, z_bot - 0.02),
                (xb + dx, yb + ht, z_bot - 0.02),
                (xb - dx, yb + ht, z_bot - 0.02),
            ]
            sec1 = [
                (xt - dx, yt - ht, z_top - 0.02),
                (xt + dx, yt - ht, z_top - 0.02),
                (xt + dx, yt + ht, z_top - 0.02),
                (xt - dx, yt + ht, z_top - 0.02),
            ]
            loft_sections(bm_p, [sec0, sec1], cap_start=True, cap_end=True)
            p_obj = create_obj_from_bm(f"{prefix}_pillar_{idx}_{sx}", bm_p, p_mat, smooth=True)
            add_bevel(p_obj, 0.008, 1)
            out.append(p_obj)

    return out


# ---------------------------------------------------------------------------
# 4. BERLINE TAXI DE LOMÉ (taxi.glb)
# ---------------------------------------------------------------------------

def build_taxi() -> Dict[str, object]:
    clear_scene()
    mats = create_vehicle_materials((0.95, 0.72, 0.04), paint_metallic=0.22, paint_roughness=0.20)

    fy, ry = -1.32, 1.30
    wx = 0.78
    wr = 0.32

    # 4 roues nommées exactement wheel_fl, wheel_fr, wheel_rl, wheel_rr
    build_car_wheel("wheel_fl", +wx, fy, wr, 0.21, mats, spokes=5, suv=False)
    build_car_wheel("wheel_fr", -wx, fy, wr, 0.21, mats, spokes=5, suv=False)
    build_car_wheel("wheel_rl", +wx, ry, wr, 0.21, mats, spokes=5, suv=False)
    build_car_wheel("wheel_rr", -wx, ry, wr, 0.21, mats, spokes=5, suv=False)

    parts: List[bpy.types.Object] = []

    # Carrosserie basse berline 3 volumes avec passages de roues découpés (4.32 m x 1.80 m)
    # (y, z_sill, z_belt, z_deck, hw_sill, hw_belt)
    stations = [
        (-2.14, 0.24, 0.58, 0.65, 0.72, 0.76),   # Pare-chocs / nez avant
        (-1.95, 0.22, 0.75, 0.79, 0.84, 0.86),   # Début capot
        (-1.68, 0.21, 0.81, 0.85, 0.88, 0.89),   # Avant passage roue AV
        (-1.50, 0.21, 0.83, 0.87, 0.89, 0.90),   # Montée arche AV
        (-1.32, 0.21, 0.85, 0.89, 0.89, 0.90),   # Sommet arche AV
        (-1.14, 0.21, 0.87, 0.91, 0.89, 0.90),   # Descente arche AV
        (-0.90, 0.21, 0.90, 0.93, 0.88, 0.89),   # Base pare-brise
        (0.15, 0.21, 0.92, 0.94, 0.88, 0.89),    # Portes / ceinture caisse
        (1.06, 0.21, 0.94, 0.96, 0.89, 0.90),    # Base lunette arrière / début arche AR
        (1.30, 0.21, 0.95, 0.98, 0.89, 0.90),    # Sommet arche AR
        (1.54, 0.21, 0.95, 0.98, 0.88, 0.89),    # Descente arche AR
        (1.88, 0.23, 0.92, 0.96, 0.85, 0.86),    # Coffre arrière
        (2.14, 0.27, 0.84, 0.88, 0.75, 0.78),    # Pare-chocs arrière
    ]
    parts.append(
        build_sculpted_car_shell(
            "taxi_shell",
            mats["paint_primary"],
            stations,
            front_axle_y=fy,
            rear_axle_y=ry,
            wheel_arch_r=0.38,
            arch_center_z=0.33,
            subsurf_levels=1,
        )
    )

    # Cabine vitrée berline propre avec pare-brise, lunette AR et montants A/B/C nets !
    parts.extend(
        build_car_greenhouse(
            "taxi",
            mats,
            y_ws_bot=-0.88,
            y_ws_top=-0.42,
            y_rw_top=0.72,
            y_rw_bot=1.18,
            z_bot=0.90,
            z_top=1.45,
            hw_bot=0.84,
            hw_top=0.69,
            pillar_ys=[
                (-0.84, -0.42, 0.11),  # Montant A
                (0.14, 0.14, 0.11),    # Montant B (noir)
                (1.12, 0.72, 0.22),    # Montant C (large berline)
            ],
        )
    )

    # Passages de roues intérieurs sombres (voûtes supérieures >= z_sill) + plancher châssis
    parts.append(
        create_obj_from_bm(
            "underbody",
            make_box_bm((1.38, 3.76, 0.14), (0.0, 0.0, 0.29)),
            mats["dark_metal"],
            smooth=False,
        )
    )
    for ay in (fy, ry):
        for sx in (-1.0, 1.0):
            parts.append(
                create_obj_from_bm(
                    f"well_{ay}_{sx}",
                    make_box_bm((0.30, 0.70, 0.42), (sx * 0.68, ay, 0.50)),
                    mats["dark_metal"],
                    smooth=False,
                )
            )

    # Rétroviseurs, poignées et bande latérale damier Taxi de Lomé
    for sx in (-1.0, 1.0):
        # Rétroviseur latéral sur tige
        parts.append(
            create_obj_from_bm(
                f"mirror_stalk_{sx}",
                make_box_bm((0.12, 0.04, 0.03), (sx * 0.88, -0.70, 0.96)),
                mats["dark_metal"],
                smooth=False,
            )
        )
        m_cap = create_obj_from_bm(
            f"mirror_cap_{sx}",
            make_box_bm((0.13, 0.08, 0.095), (sx * 0.96, -0.69, 0.99)),
            mats["paint_primary"],
            smooth=True,
        )
        add_bevel(m_cap, 0.020, 1)
        parts.append(m_cap)

        # Poignées de portes (AV et AR)
        for dy_h in (-0.18, 0.56):
            parts.append(
                create_obj_from_bm(
                    f"handle_{sx}_{dy_h}",
                    make_box_bm((0.032, 0.13, 0.032), (sx * 0.895, dy_h, 0.84)),
                    mats["dark_metal"],
                    smooth=True,
                )
            )

        # Bande latérale damier Taxi de Lomé (alternance noir & blanc)
        for idx in range(12):
            y_tile = -0.82 + idx * 0.155
            m_tile = mats["taxi_checker"] if idx % 2 == 0 else mats["plate_white"]
            parts.append(
                create_obj_from_bm(
                    f"checker_{sx}_{idx}",
                    make_box_bm((0.022, 0.152, 0.068), (sx * 0.895, y_tile, 0.67)),
                    m_tile,
                    smooth=False,
                )
            )

    # Enseigne lumineuse TAXI profilée sur le toit !
    ts_base = create_obj_from_bm(
        "taxi_sign_base",
        make_box_bm((0.52, 0.22, 0.036), (0.0, -0.05, 1.495)),
        mats["dark_metal"],
        smooth=True,
    )
    add_bevel(ts_base, 0.008, 1)
    parts.append(ts_base)

    bm_ts = bmesh.new()
    ts_secs = [
        [(-0.24, -0.15, 1.505), (0.24, -0.15, 1.505), (0.24, 0.05, 1.505), (-0.24, 0.05, 1.505)],
        [(-0.20, -0.11, 1.635), (0.20, -0.11, 1.635), (0.20, 0.01, 1.635), (-0.20, 0.01, 1.635)],
    ]
    loft_sections(bm_ts, ts_secs, cap_start=True, cap_end=True)
    ts_obj = create_obj_from_bm("taxi_sign_glow", bm_ts, mats["taxi_sign"], smooth=True)
    add_bevel(ts_obj, 0.018, 2)
    parts.append(ts_obj)

    # Bande noire graphique "TAXI" sur l'enseigne
    for fy_band in (-0.132, 0.032):
        parts.append(
            create_obj_from_bm(
                f"taxi_sign_band_{fy_band}",
                make_box_bm((0.32, 0.012, 0.048), (0.0, fy_band, 1.575)),
                mats["taxi_checker"],
                smooth=False,
            )
        )

    # Calandre avant, phares, feux arrière, pare-chocs, plaques, échappement
    grille = create_obj_from_bm(
        "front_grille",
        make_box_bm((0.82, 0.08, 0.16), (0.0, -2.08, 0.62)),
        mats["dark_metal"],
        smooth=True,
    )
    add_bevel(grille, 0.016, 1)
    parts.append(grille)
    for gz in (0.58, 0.63, 0.68):
        parts.append(
            create_obj_from_bm(
                f"grille_slat_{gz}",
                make_box_bm((0.78, 0.025, 0.016), (0.0, -2.125, gz)),
                mats["chrome_metal"],
                smooth=False,
            )
        )
    # Emblème doré calandre
    parts.append(
        create_obj_from_bm(
            "emblem_f",
            make_cylinder_bm(0.036, 0.036, 0.024, segs=12, center=(0.0, -2.13, 0.63), rot_deg=(90.0, 0.0, 0.0)),
            mats["gold_accent"],
            smooth=True,
        )
    )

    # Phares avant + clignotants + feux stop arrière
    for sx in (-1.0, 1.0):
        hl = create_obj_from_bm(
            f"headlight_{sx}",
            make_box_bm((0.32, 0.12, 0.14), (sx * 0.57, -2.02, 0.66), (0.0, 0.0, sx * 12.0)),
            mats["headlight_emissive"],
            smooth=True,
        )
        add_bevel(hl, 0.018, 1)
        parts.append(hl)

        parts.append(
            create_obj_from_bm(
                f"turn_f_{sx}",
                make_box_bm((0.10, 0.11, 0.11), (sx * 0.74, -1.96, 0.65), (0.0, 0.0, sx * 22.0)),
                mats["turn_amber"],
                smooth=True,
            )
        )

        tl = create_obj_from_bm(
            f"taillight_{sx}",
            make_box_bm((0.36, 0.11, 0.15), (sx * 0.58, 2.07, 0.78), (0.0, 0.0, -sx * 10.0)),
            mats["taillight_emissive"],
            smooth=True,
        )
        add_bevel(tl, 0.018, 1)
        parts.append(tl)

    # Pare-chocs inférieurs noirs + plaques + échappement
    fb = create_obj_from_bm(
        "front_bumper_lip",
        make_box_bm((1.56, 0.18, 0.15), (0.0, -2.09, 0.34)),
        mats["dark_metal"],
        smooth=True,
    )
    add_bevel(fb, 0.024, 1)
    parts.append(fb)

    rb = create_obj_from_bm(
        "rear_bumper_lip",
        make_box_bm((1.58, 0.18, 0.16), (0.0, 2.09, 0.37)),
        mats["dark_metal"],
        smooth=True,
    )
    add_bevel(rb, 0.024, 1)
    parts.append(rb)

    parts.append(
        create_obj_from_bm("plate_f", make_box_bm((0.46, 0.02, 0.11), (0.0, -2.165, 0.42)), mats["plate_white"], smooth=False)
    )
    parts.append(
        create_obj_from_bm("plate_r", make_box_bm((0.46, 0.02, 0.11), (0.0, 2.165, 0.58)), mats["plate_white"], smooth=False)
    )
    parts.append(
        create_obj_from_bm(
            "exhaust_tip",
            make_cylinder_bm(0.032, 0.032, 0.22, segs=12, center=(-0.48, 2.08, 0.24), rot_deg=(90.0, 0.0, 0.0)),
            mats["chrome_metal"],
            smooth=True,
        )
    )
    # Garniture intérieure (sièges esquissés si besoin + présence matériau seat_leather)
    parts.append(
        create_obj_from_bm("interior_dash", make_box_bm((1.10, 0.35, 0.16), (0.0, -0.45, 0.92)), mats["seat_leather"], smooth=False)
    )

    bake_and_join(parts, "body", origin=(0.0, 0.0, 0.0))
    return export_glb(os.path.join(OUT_DIR, "taxi.glb"))


# ---------------------------------------------------------------------------
# 5. SUV 4x4 PRADO VIP 228 (prado.glb)
# ---------------------------------------------------------------------------

def build_prado() -> Dict[str, object]:
    clear_scene()
    mats = create_vehicle_materials((0.92, 0.93, 0.95), paint_metallic=0.22, paint_roughness=0.18)

    fy, ry = -1.38, 1.41
    wx = 0.85
    wr = 0.39

    # 4 grosses roues tout-terrain nommées exactement wheel_fl, wheel_fr, wheel_rl, wheel_rr
    build_car_wheel("wheel_fl", +wx, fy, wr, 0.265, mats, spokes=6, suv=True)
    build_car_wheel("wheel_fr", -wx, fy, wr, 0.265, mats, spokes=6, suv=True)
    build_car_wheel("wheel_rl", +wx, ry, wr, 0.265, mats, spokes=6, suv=True)
    build_car_wheel("wheel_rr", -wx, ry, wr, 0.265, mats, spokes=6, suv=True)

    parts: List[bpy.types.Object] = []

    # Silhouette basse SUV musclée et fluide (4.78 m avec roue de secours arrière, largeur ~1.98 m)
    stations = [
        (-2.34, 0.34, 0.86, 0.96, 0.80, 0.88),   # Pare-chocs / calandre haute
        (-2.14, 0.32, 1.08, 1.13, 0.92, 0.97),   # Nez capot
        (-1.82, 0.31, 1.12, 1.16, 0.96, 0.99),   # Avant aile élargie AV
        (-1.60, 0.31, 1.14, 1.17, 0.97, 1.00),   # Montée arche AV
        (-1.38, 0.31, 1.15, 1.18, 0.98, 1.00),   # Sommet arche AV
        (-1.14, 0.31, 1.16, 1.19, 0.97, 0.99),   # Descente arche AV
        (-0.88, 0.31, 1.17, 1.20, 0.94, 0.96),   # Base pare-brise
        (0.35, 0.31, 1.18, 1.21, 0.94, 0.96),    # Portes / ceinture SUV
        (1.08, 0.31, 1.19, 1.22, 0.95, 0.97),    # Avant arche AR
        (1.41, 0.31, 1.20, 1.23, 0.98, 1.00),    # Sommet arche AR
        (1.74, 0.31, 1.19, 1.22, 0.96, 0.98),    # Descente arche AR
        (2.06, 0.34, 1.17, 1.20, 0.91, 0.94),    # Hayon vertical arrière
        (2.16, 0.38, 1.10, 1.15, 0.82, 0.86),    # Arrière hayon / pare-chocs
    ]
    parts.append(
        build_sculpted_car_shell(
            "prado_shell",
            mats["paint_primary"],
            stations,
            front_axle_y=fy,
            rear_axle_y=ry,
            wheel_arch_r=0.46,
            arch_center_z=0.40,
            subsurf_levels=1,
        )
    )

    # Cabine SUV VIP vitrée propre avec montants A, B, C, D nets !
    parts.extend(
        build_car_greenhouse(
            "prado",
            mats,
            y_ws_bot=-0.86,
            y_ws_top=-0.38,
            y_rw_top=1.98,
            y_rw_bot=2.14,
            z_bot=1.16,
            z_top=1.82,
            hw_bot=0.91,
            hw_top=0.78,
            pillar_ys=[
                (-0.82, -0.38, 0.12),  # Montant A
                (0.18, 0.18, 0.12),    # Montant B (noir)
                (1.12, 1.12, 0.13),    # Montant C (noir)
                (2.06, 1.96, 0.24),    # Montant D (blanc perle SUV)
            ],
        )
    )

    # Double bossage capot Prado (signature)
    for sx in (-1.0, 1.0):
        bulge = create_obj_from_bm(
            f"hood_bulge_{sx}",
            make_box_bm((0.30, 1.12, 0.055), (sx * 0.44, -1.52, 1.17), (-2.0, sx * 4.0, 0.0)),
            mats["paint_primary"],
            smooth=True,
        )
        add_subsurf(bulge, levels=1)
        parts.append(bulge)

    # Châssis bas + passages de roues profonds (au-dessus du bas de caisse)
    parts.append(
        create_obj_from_bm("underbody", make_box_bm((1.52, 4.05, 0.16), (0.0, -0.05, 0.38)), mats["dark_metal"], smooth=False)
    )
    for ay in (fy, ry):
        for sx in (-1.0, 1.0):
            parts.append(
                create_obj_from_bm(
                    f"well_{ay}_{sx}",
                    make_box_bm((0.36, 0.84, 0.50), (sx * 0.72, ay, 0.61)),
                    mats["dark_metal"],
                    smooth=False,
                )
            )

    # Équipements latéraux VIP Prado (barres de toit, marchepieds, rétros, poignées chromées)
    for sx in (-1.0, 1.0):
        # Barres de toit chromées longitudinales !
        bm_rail = bmesh.new()
        make_tube_along_path(
            bm_rail,
            [
                (sx * 0.66, -0.25, 1.84),
                (sx * 0.66, -0.10, 1.92),
                (sx * 0.66, 0.85, 1.93),
                (sx * 0.66, 1.78, 1.91),
                (sx * 0.66, 1.92, 1.83),
            ],
            0.022,
            segs=8,
        )
        parts.append(create_obj_from_bm(f"roof_rail_{sx}", bm_rail, mats["chrome_metal"], smooth=True))

        # Marchepieds latéraux (running boards) entre les passages de roues
        step = create_obj_from_bm(
            f"running_board_{sx}",
            make_box_bm((0.20, 1.78, 0.058), (sx * 0.99, 0.02, 0.34)),
            mats["dark_metal"],
            smooth=True,
        )
        add_bevel(step, 0.014, 1)
        parts.append(step)
        parts.append(
            create_obj_from_bm(
                f"running_board_trim_{sx}",
                make_box_bm((0.022, 1.76, 0.036), (sx * 1.09, 0.02, 0.34)),
                mats["chrome_metal"],
                smooth=False,
            )
        )

        # Gros rétroviseurs SUV + poignées chromées
        m_box = create_obj_from_bm(
            f"suv_mirror_{sx}",
            make_box_bm((0.15, 0.10, 0.13), (sx * 1.04, -0.68, 1.27)),
            mats["paint_primary"],
            smooth=True,
        )
        add_bevel(m_box, 0.024, 1)
        parts.append(m_box)
        parts.append(
            create_obj_from_bm(
                f"mirror_stalk_{sx}",
                make_box_bm((0.14, 0.05, 0.04), (sx * 0.94, -0.69, 1.22)),
                mats["dark_metal"],
                smooth=False,
            )
        )
        for dy_h in (-0.12, 0.72):
            parts.append(
                create_obj_from_bm(
                    f"chrome_handle_{sx}_{dy_h}",
                    make_box_bm((0.036, 0.15, 0.038), (sx * 0.975, dy_h, 1.08)),
                    mats["chrome_metal"],
                    smooth=True,
                )
            )

    # Grande calandre verticale chromée Prado (5 barres verticales + entourage chrome)
    parts.append(
        create_obj_from_bm("grille_bg", make_box_bm((0.98, 0.09, 0.42), (0.0, -2.31, 0.88)), mats["dark_metal"], smooth=False)
    )
    # Cadre chromé
    for gz in (0.67, 1.09):
        parts.append(
            create_obj_from_bm(f"grille_h_{gz}", make_box_bm((1.02, 0.05, 0.045), (0.0, -2.35, gz)), mats["chrome_metal"], smooth=True)
        )
    for gx in (-0.49, -0.32, -0.16, 0.0, 0.16, 0.32, 0.49):
        parts.append(
            create_obj_from_bm(
                f"grille_v_{gx}",
                make_box_bm((0.042 if abs(gx) > 0.4 else 0.032, 0.055, 0.42), (gx, -2.355, 0.88)),
                mats["chrome_metal"],
                smooth=True,
            )
        )
    parts.append(
        create_obj_from_bm(
            "vip_emblem_f",
            make_cylinder_bm(0.068, 0.068, 0.032, segs=16, center=(0.0, -2.38, 0.90), rot_deg=(90.0, 0.0, 0.0)),
            mats["gold_accent"],
            smooth=True,
        )
    )

    # Phares LED affinés + antibrouillards + feux arrière verticaux
    for sx in (-1.0, 1.0):
        hl = create_obj_from_bm(
            f"led_hl_{sx}",
            make_box_bm((0.38, 0.14, 0.13), (sx * 0.70, -2.26, 0.97), (0.0, 0.0, sx * 12.0)),
            mats["headlight_emissive"],
            smooth=True,
        )
        add_bevel(hl, 0.018, 1)
        parts.append(hl)

        parts.append(
            create_obj_from_bm(
                f"fog_{sx}",
                make_cylinder_bm(0.055, 0.055, 0.05, segs=12, center=(sx * 0.72, -2.31, 0.54), rot_deg=(90.0, 0.0, 0.0)),
                mats["headlight_emissive"],
                smooth=True,
            )
        )

        # Grands feux arrière verticaux Prado
        tl = create_obj_from_bm(
            f"tail_v_{sx}",
            make_box_bm((0.17, 0.13, 0.44), (sx * 0.78, 2.12, 1.04), (0.0, 0.0, -sx * 10.0)),
            mats["taillight_emissive"],
            smooth=True,
        )
        add_bevel(tl, 0.022, 1)
        parts.append(tl)

    # Sabots avant/arrière alu + pare-chocs + plaques
    parts.append(
        create_obj_from_bm("front_skid", make_box_bm((1.10, 0.16, 0.14), (0.0, -2.32, 0.37), (16.0, 0.0, 0.0)), mats["alloy_rim"], smooth=True)
    )
    parts.append(
        create_obj_from_bm("rear_bumper_step", make_box_bm((1.72, 0.18, 0.18), (0.0, 2.15, 0.45)), mats["dark_metal"], smooth=True)
    )
    parts.append(
        create_obj_from_bm("plate_f", make_box_bm((0.48, 0.02, 0.11), (0.0, -2.365, 0.56)), mats["plate_white"], smooth=False)
    )
    parts.append(
        create_obj_from_bm("plate_r", make_box_bm((0.42, 0.02, 0.11), (0.42, 2.20, 0.80)), mats["plate_white"], smooth=False)
    )

    # ROUE DE SECOURS CARÉNÉE SUR LE HAYON ARRIÈRE (signature Prado VIP 228 !)
    bm_sp = bmesh.new()
    make_lathe(
        bm_sp,
        [(0.01, 0.25), (0.28, 0.24), (0.37, 0.20), (0.39, 0.12), (0.39, 0.0), (0.34, -0.02)],
        segs=24,
        axis="Y",
        center=(-0.10, 2.16, 1.06),
    )
    parts.append(create_obj_from_bm("spare_cover", bm_sp, mats["paint_primary"], smooth=True))

    bm_sp_ring = bmesh.new()
    make_lathe(
        bm_sp_ring,
        [(0.34, 0.235), (0.398, 0.19), (0.402, 0.08), (0.388, 0.02)],
        segs=24,
        axis="Y",
        center=(-0.10, 2.16, 1.06),
    )
    parts.append(create_obj_from_bm("spare_chrome_ring", bm_sp_ring, mats["chrome_metal"], smooth=True))

    parts.append(
        create_obj_from_bm(
            "spare_vip_badge",
            make_cylinder_bm(0.095, 0.095, 0.028, segs=16, center=(-0.10, 2.405, 1.06), rot_deg=(90.0, 0.0, 0.0)),
            mats["gold_accent"],
            smooth=True,
        )
    )

    # Béquet de toit arrière + double échappement + intérieur
    spoiler = create_obj_from_bm(
        "roof_spoiler",
        make_box_bm((1.38, 0.22, 0.065), (0.0, 2.08, 1.77), (-8.0, 0.0, 0.0)),
        mats["paint_primary"],
        smooth=True,
    )
    add_bevel(spoiler, 0.015, 1)
    parts.append(spoiler)

    parts.append(
        create_obj_from_bm(
            "exhaust_tip",
            make_cylinder_bm(0.042, 0.042, 0.24, segs=12, center=(-0.62, 2.12, 0.34), rot_deg=(90.0, 0.0, 0.0)),
            mats["chrome_metal"],
            smooth=True,
        )
    )
    parts.append(
        create_obj_from_bm("interior_console", make_box_bm((1.22, 0.42, 0.18), (0.0, -0.32, 1.18)), mats["seat_leather"], smooth=False)
    )

    bake_and_join(parts, "body", origin=(0.0, 0.0, 0.0))
    return export_glb(os.path.join(OUT_DIR, "prado.glb"))


# ---------------------------------------------------------------------------
# 6. PERSONNAGE ARTICULÉ GTA-STYLE LOMÉ (character.glb — 1.76 m, 2-segments)
# ---------------------------------------------------------------------------

def _torso_ring(
    cz: float,
    cy: float,
    rx: float,
    ry_front: float,
    ry_back: float,
    segs: int = 16,
    chest_groove: float = 0.0,
    spine_groove: float = 0.0,
    squareness: float = 0.14,
) -> List[Tuple[float, float, float]]:
    """Section anatomique asymétrique (torse athlétique en V, pectoraux -Y, dos +Y)."""
    pts: List[Tuple[float, float, float]] = []
    for i in range(segs):
        ang = (2.0 * math.pi * i) / segs
        ca = math.cos(ang)
        sa = math.sin(ang)
        # Superellipse douce pour des épaules/flancs structurés (pas un boudin rond)
        sc = (1.0 - squareness) + squareness * (abs(ca) ** 1.4 + abs(sa) ** 1.4) ** (-0.5)
        x = ca * rx * sc
        ry = ry_front if sa < 0.0 else ry_back
        y = sa * ry * sc
        # Léger creux sternal avant (-Y) et colonne dorsale (+Y)
        if sa < -0.5 and chest_groove > 0.0:
            center_f = math.exp(-((ca / 0.28) ** 2))
            y += chest_groove * center_f * abs(sa)
        elif sa > 0.5 and spine_groove > 0.0:
            center_b = math.exp(-((ca / 0.25) ** 2))
            y -= spine_groove * center_b * sa
        pts.append((x, cy + y, cz))
    return pts


def _head_ring(
    cz: float,
    cy: float,
    rx: float,
    ry_front: float,
    ry_back: float,
    segs: int = 16,
    front_taper: float = 1.0,
    cheek_boost: float = 0.0,
    brow_boost: float = 0.0,
    orbit_recess: float = 0.0,
) -> List[Tuple[float, float, float]]:
    """Section anatomique sculptée du crâne & visage (mâchoire, pommettes, orbites, arcade)."""
    pts: List[Tuple[float, float, float]] = []
    for i in range(segs):
        ang = (2.0 * math.pi * i) / segs
        ca = math.cos(ang)
        sa = math.sin(ang)
        x = ca * rx
        ry = ry_front if sa < 0.0 else ry_back
        y = sa * ry

        # Affinement vers le menton / mâchoire en avant (-Y)
        if sa < 0.0 and front_taper != 1.0:
            x *= 1.0 - (1.0 - front_taper) * ((-sa) ** 1.35)

        # Pommettes latérales-avant (autour de +-45 deg sur face -Y)
        if sa < -0.1 and cheek_boost > 0.0:
            cheek_f = math.exp(-(((abs(ca) - 0.62) / 0.28) ** 2)) * (-sa)
            x += math.copysign(cheek_boost * cheek_f, ca)
            y -= cheek_boost * 0.45 * cheek_f

        # Creux orbitaire léger autour des yeux (ca ~ +-0.38, sa < -0.7)
        if sa < -0.65 and orbit_recess > 0.0:
            orb_f = math.exp(-(((abs(ca) - 0.36) / 0.18) ** 2)) * ((-sa - 0.65) / 0.35)
            y += orbit_recess * orb_f

        # Arcade sourcilière / avancée frontale
        if sa < -0.55 and brow_boost > 0.0:
            brow_f = math.exp(-((ca / 0.68) ** 2)) * ((-sa - 0.55) / 0.45)
            y -= brow_boost * brow_f

        pts.append((x, cy + y, cz))
    return pts


def _make_sphere_obj(
    name: str,
    center: Tuple[float, float, float],
    radius: float,
    mat: bpy.types.Material,
    scale: Tuple[float, float, float] = (1.0, 1.0, 1.0),
    u_segs: int = 12,
    v_segs: int = 8,
) -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=u_segs, v_segments=v_segs, radius=radius)
    bmesh.ops.transform(
        bm,
        matrix=Matrix.Translation(Vector(center)) @ Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0)),
        verts=bm.verts,
    )
    return create_obj_from_bm(name, bm, mat, smooth=True, uv_mode="smooth")


def _make_ribbon_along_path(
    bm: bmesh.types.BMesh,
    points: Sequence[Tuple[float, float, float]],
    normals: Sequence[Tuple[float, float, float]],
    width: float,
    thickness: float,
) -> None:
    """Construit une sangle plate (bandoulière) épousant exactement des normales de surface."""
    pts = [Vector(p) for p in points]
    nrms = [Vector(n).normalized() for n in normals]
    hw = width * 0.5
    ht = thickness * 0.5
    sections: List[List[Tuple[float, float, float]]] = []
    for i, p in enumerate(pts):
        if i == 0:
            t_dir = (pts[1] - pts[0]).normalized()
        elif i == len(pts) - 1:
            t_dir = (pts[-1] - pts[-2]).normalized()
        else:
            t_dir = ((pts[i + 1] - pts[i - 1])).normalized()
        n = nrms[i]
        side = t_dir.cross(n)
        if side.length < 1e-6:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        n_ortho = side.cross(t_dir).normalized()
        ring = [
            tuple(p - side * hw + n_ortho * ht),
            tuple(p + side * hw + n_ortho * ht),
            tuple(p + side * hw - n_ortho * ht),
            tuple(p - side * hw - n_ortho * ht),
        ]
        sections.append(ring)
    loft_sections(bm, sections, cap_start=True, cap_end=True)


def build_character() -> Dict[str, object]:
    """
    Héros urbain loméen GTA-Style (1.76 m, ratio tête ~1:7.2, z_min = 0.0000).
    Avant : -Y en Blender -> +Z en Three.js (`export_yup=True`).

    Hiérarchie EXACTE (coordonnées locales Blender -> Three.js `(x, z, -y)`) :
      CharacterRoot (0, 0, 0)
        ├── Torso           local (0, 0, 0.92)       -> Three (0, 0.92, 0)
        │     ├── Head          local (0, 0, +0.53)  -> Three (0, +0.53, 0)
        │     ├── Helmet        local (0, 0, +0.53)  -> Three (0, +0.53, 0)
        │     ├── BoubouSkirt   local (0, 0, 0)      -> Three (0, 0, 0)
        │     ├── AccessoryBag  local (0, +0.14, +0.24) -> Three (0, +0.24, -0.14)
        │     ├── ArmL          local (+0.22, 0, +0.44) -> Three (+0.22, +0.44, 0)
        │     │     └── ForearmL local (0, 0, -0.28) -> Three (0, -0.28, 0)
        │     └── ArmR          local (-0.22, 0, +0.44) -> Three (-0.22, +0.44, 0)
        │           └── ForearmR local (0, 0, -0.28) -> Three (0, -0.28, 0)
        ├── ThighL          local (+0.10, 0, 0.92)   -> Three (+0.10, 0.92, 0)
        │     └── ShinL     local (0, 0, -0.44)      -> Three (0, -0.44, 0)
        └── ThighR          local (-0.10, 0, 0.92)   -> Three (-0.10, 0.92, 0)
              └── ShinR     local (0, 0, -0.44)      -> Three (0, -0.44, 0)
    """
    clear_scene()
    mats = create_character_materials()

    # Racine Empty exacte (0, 0, 0)
    char_root = bpy.data.objects.new("CharacterRoot", None)
    char_root.location = Vector((0.0, 0.0, 0.0))
    bpy.context.collection.objects.link(char_root)

    # =========================================================================
    # 1. TORSO — Veste / Polo Streetwear athlétique en V + bassin + ceinture
    #    Pivot monde Blender (0.0, 0.0, 0.92)
    # =========================================================================
    torso_parts: List[bpy.types.Object] = []

    # 1a. Bassin / ceinture pantalon sculpté (fessier naturel + recouvrement hanches 100%)
    bm_pelvis = bmesh.new()
    pelvis_secs = [
        _torso_ring(0.840, 0.004, 0.138, 0.088, 0.104, segs=14, squareness=0.06),
        _torso_ring(0.885, 0.005, 0.168, 0.104, 0.120, segs=14, squareness=0.08),
        _torso_ring(0.925, 0.002, 0.169, 0.106, 0.114, segs=14, squareness=0.10),
        _torso_ring(0.958, 0.000, 0.165, 0.105, 0.109, segs=14, squareness=0.10),
    ]
    loft_sections(bm_pelvis, pelvis_secs, cap_start=True, cap_end=True)
    torso_parts.append(create_obj_from_bm("pelvis_pants", bm_pelvis, mats["pants"], smooth=True))

    # 1b. Ceinture cuir + boucle métallique dorée
    bm_belt = bmesh.new()
    belt_secs = [
        _torso_ring(0.918, -0.001, 0.172, 0.109, 0.117, segs=14, squareness=0.11),
        _torso_ring(0.948, -0.001, 0.171, 0.108, 0.115, segs=14, squareness=0.11),
    ]
    loft_sections(bm_belt, belt_secs, cap_start=True, cap_end=True)
    torso_parts.append(create_obj_from_bm("leather_belt", bm_belt, mats["outfit_secondary"], smooth=True))

    buckle = create_obj_from_bm(
        "belt_buckle",
        make_box_bm((0.052, 0.014, 0.034), (0.0, -0.111, 0.933)),
        mats["metal_gold"],
        smooth=False,
    )
    add_bevel(buckle, 0.003, 1)
    torso_parts.append(buckle)

    # 1c. Veste / Polo Streetwear athlétique en V CONTINU multi-matériaux (ZERO couture ni anneau flottant!)
    #     Mat 0 = outfit_primary (UV cylindriques propres pagne_wax), Mat 1 = outfit_secondary (empiècement épaules + ourlet),
    #     Mat 2 = outfit_accent (fin liseré horizontal tissé intégré dans la maille)
    bm_jacket = bmesh.new()
    jacket_specs = [
        # (z,    cy,    rx,    ry_f,  ry_b,  chest_g, spine_g, sq)
        (0.938, -0.001, 0.174, 0.112, 0.118, 0.000, 0.000, 0.12),  # 0: Bas ourlet
        (0.958, -0.001, 0.172, 0.110, 0.115, 0.000, 0.002, 0.12),  # 1: Haut ourlet -> mat 1 sur bande 0..1
        (1.015, -0.002, 0.160, 0.104, 0.107, 0.000, 0.005, 0.13),  # 2: Taille basse
        (1.090, -0.004, 0.161, 0.106, 0.107, 0.002, 0.008, 0.14),  # 3: Taille athlétique
        (1.180, -0.008, 0.184, 0.121, 0.117, 0.006, 0.010, 0.16),  # 4: Bas pectoraux
        (1.268, -0.012, 0.207, 0.131, 0.122, 0.008, 0.010, 0.17),  # 5: Poitrine en V
        (1.320, -0.009, 0.215, 0.124, 0.118, 0.006, 0.008, 0.17),  # 6: Bas liseré yoke -> mat 2 sur bande 6..7
        (1.334, -0.008, 0.216, 0.121, 0.116, 0.005, 0.008, 0.17),  # 7: Haut liseré yoke -> mat 1 sur bande 7..9
        (1.385, -0.003, 0.186, 0.100, 0.098, 0.000, 0.004, 0.13),  # 8: Trapèzes / clavicules
        (1.425,  0.002, 0.098, 0.078, 0.078, 0.000, 0.000, 0.05),  # 9: Encolure
    ]
    jacket_secs = [
        _torso_ring(z, cy, rx, ryf, ryb, segs=16, chest_groove=cg, spine_groove=sg, squareness=sq)
        for z, cy, rx, ryf, ryb, cg, sg, sq in jacket_specs
    ]
    loft_sections(bm_jacket, jacket_secs, cap_start=True, cap_end=True)
    # Assignation chirurgicale des matériaux par bande Z sur le MÊME maillage continu !
    for f in bm_jacket.faces:
        fz = f.calc_center_median().z
        if fz < 0.955 or fz > 1.333:
            f.material_index = 1  # outfit_secondary (ourlet bas + empiècement épaules)
        elif 1.318 <= fz <= 1.333:
            f.material_index = 2  # outfit_accent (fin liseré tissé continu poitrine/dos)
        else:
            f.material_index = 0  # outfit_primary (corps principal UV cylindriques)

    jacket_obj = create_obj_from_bm(
        "jacket_main",
        bm_jacket,
        mats["outfit_primary"],
        smooth=True,
        uv_mode="cylindrical",
        uv_scale=1.0,
        uv_z_origin=0.92,
    )
    jacket_obj.data.materials.append(mats["outfit_secondary"])
    jacket_obj.data.materials.append(mats["outfit_accent"])
    torso_parts.append(jacket_obj)

    # 1e. Col polo / col montant sportif structuré + patte zip avant
    bm_collar = bmesh.new()
    col_rings: List[List[Tuple[float, float, float]]] = []
    for cz, rx_c, ry_c, open_gap in (
        (1.418, 0.084, 0.080, 0.28),
        (1.454, 0.078, 0.076, 0.36),
        (1.466, 0.081, 0.078, 0.40),
    ):
        ring: List[Tuple[float, float, float]] = []
        a_start = -math.pi * 0.5 + open_gap
        a_end = math.pi * 1.5 - open_gap
        for k in range(11):
            ang = a_start + (a_end - a_start) * (k / 10.0)
            ring.append((math.cos(ang) * rx_c, 0.002 + math.sin(ang) * ry_c, cz))
        col_rings.append(ring)
    loft_sections(bm_collar, col_rings, cap_start=False, cap_end=False, closed_u=False)
    col_obj = create_obj_from_bm("polo_collar", bm_collar, mats["outfit_secondary"], smooth=True)
    add_solidify(col_obj, thickness=0.010, offset=0.2)
    torso_parts.append(col_obj)

    # Patte polo / zip frontal contrasté + tirette dorée + fins liserés verticaux accent (nettement au-devant du sternum)
    bm_placket = bmesh.new()
    placket_pts = [
        (0.0, -0.123, 1.180),
        (0.0, -0.134, 1.268),
        (0.0, -0.128, 1.335),
        (0.0, -0.104, 1.398),
    ]
    placket_nrms = [(0.0, -1.0, 0.0), (0.0, -1.0, 0.05), (0.0, -0.96, 0.25), (0.0, -0.85, 0.52)]
    _make_ribbon_along_path(bm_placket, placket_pts, placket_nrms, width=0.032, thickness=0.006)
    torso_parts.append(create_obj_from_bm("front_placket", bm_placket, mats["outfit_secondary"], smooth=True, uv_mode="smooth"))

    for sx in (-1.0, 1.0):
        bm_pipe = bmesh.new()
        pipe_pts = [
            (sx * 0.021, -0.123, 1.182),
            (sx * 0.021, -0.135, 1.268),
            (sx * 0.021, -0.128, 1.332),
            (sx * 0.023, -0.104, 1.396),
        ]
        _make_ribbon_along_path(bm_pipe, pipe_pts, placket_nrms, width=0.007, thickness=0.005)
        torso_parts.append(create_obj_from_bm(f"chest_piping_{sx}", bm_pipe, mats["outfit_accent"], smooth=True, uv_mode="smooth"))

    torso_parts.append(
        create_obj_from_bm(
            "zip_pull",
            make_box_bm((0.008, 0.007, 0.020), (0.0, -0.126, 1.355), (12.0, 0.0, 0.0)),
            mats["metal_gold"],
            smooth=False,
            uv_mode="smooth",
        )
    )

    # 1f. Cou musculaire athlétique (skin) — proportionné, solide, raccordé au menton
    bm_neck = bmesh.new()
    neck_secs = [
        ellipse_ring((0.0, 0.006, 1.395), 0.066, 0.064, segs=12, axis="Z"),
        ellipse_ring((0.0, 0.000, 1.455), 0.059, 0.059, segs=12, axis="Z"),
        ellipse_ring((0.0, -0.005, 1.522), 0.056, 0.056, segs=12, axis="Z"),
    ]
    loft_sections(bm_neck, neck_secs, cap_start=True, cap_end=True)
    torso_parts.append(create_obj_from_bm("neck_skin", bm_neck, mats["skin"], smooth=True))

    torso_obj = bake_and_join(torso_parts, "Torso", origin=(0.0, 0.0, 0.92))
    set_parent_clean(torso_obj, char_root, (0.0, 0.0, 0.92))

    # =========================================================================
    # 2. BOUBOU SKIRT — Tunique longue royale drapée & plissée
    #    Parent=Torso, local (0, 0, 0), monde (0, 0, 0.92)
    # =========================================================================
    boubou_parts: List[bpy.types.Object] = []
    bm_bb = bmesh.new()
    bb_rings: List[List[Tuple[float, float, float]]] = []
    bb_levels = [
        (1.005, 0.172, 0.118, 0.003),
        (0.840, 0.208, 0.150, 0.010),
        (0.600, 0.256, 0.190, 0.016),
        (0.355, 0.295, 0.220, 0.022),
    ]
    segs_bb = 16
    for cz, rx, ry, fold_amp in bb_levels:
        ring: List[Tuple[float, float, float]] = []
        for i in range(segs_bb):
            ang = (2.0 * math.pi * i) / segs_bb
            wave = 1.0 + (fold_amp * (0.65 * math.cos(6.0 * ang) + 0.35 * math.sin(10.0 * ang))) / max(rx, 0.1)
            ring.append((math.cos(ang) * rx * wave, math.sin(ang) * ry * wave, cz))
        bb_rings.append(ring)
    loft_sections(bm_bb, bb_rings, cap_start=False, cap_end=False)
    bb_obj = create_obj_from_bm(
        "boubou_body",
        bm_bb,
        mats["outfit_primary"],
        smooth=True,
        uv_mode="cylindrical",
        uv_scale=1.0,
        uv_z_origin=0.32,
    )
    add_solidify(bb_obj, 0.012, 0.0)
    boubou_parts.append(bb_obj)

    bm_hem = bmesh.new()
    ring_low = [(x * 1.015, y * 1.015, z - 0.042) for x, y, z in bb_rings[-1]]
    loft_sections(bm_hem, [bb_rings[-1], ring_low], cap_start=False, cap_end=False)
    hem_obj = create_obj_from_bm("boubou_hem", bm_hem, mats["outfit_accent"], smooth=True)
    add_solidify(hem_obj, 0.014, 0.0)
    boubou_parts.append(hem_obj)

    bm_emb = bmesh.new()
    emb_pts = [(0.0, -0.128, 0.99), (0.0, -0.162, 0.83), (0.0, -0.204, 0.59), (0.0, -0.238, 0.36)]
    emb_nrms = [(0.0, -0.98, 0.18)] * len(emb_pts)
    _make_ribbon_along_path(bm_emb, emb_pts, emb_nrms, width=0.046, thickness=0.008)
    boubou_parts.append(create_obj_from_bm("boubou_front_embroidery", bm_emb, mats["outfit_accent"], smooth=True))

    boubou_obj = bake_and_join(boubou_parts, "BoubouSkirt", origin=(0.0, 0.0, 0.92))
    set_parent_clean(boubou_obj, torso_obj, (0.0, 0.0, 0.0))

    # =========================================================================
    # 3. ACCESSORY BAG — Sacoche bandoulière urbaine (crossbody sling)
    #    Parent=Torso, local (0, +0.14, +0.24) -> monde (0, +0.14, 1.16)
    # =========================================================================
    bag_parts: List[bpy.types.Object] = []

    pouch_main = create_obj_from_bm(
        "sling_pouch",
        make_box_bm((0.172, 0.068, 0.262), (0.018, 0.156, 1.165), (4.0, 22.0, -5.0)),
        mats["bag_fabric"],
        smooth=True,
    )
    add_bevel(pouch_main, 0.020, 1)
    bag_parts.append(pouch_main)

    pouch_ext = create_obj_from_bm(
        "sling_pocket",
        make_box_bm((0.138, 0.024, 0.156), (0.026, 0.190, 1.140), (4.0, 22.0, -5.0)),
        mats["bag_fabric"],
        smooth=True,
    )
    add_bevel(pouch_ext, 0.009, 1)
    bag_parts.append(pouch_ext)

    # Bande accent & tirette strictement centrées dans la largeur de la poche (zéro débordement!)
    bag_parts.append(
        create_obj_from_bm(
            "sling_accent_strip",
            make_box_bm((0.112, 0.009, 0.014), (0.010, 0.200, 1.216), (4.0, 22.0, -5.0)),
            mats["outfit_accent"],
            smooth=False,
        )
    )
    bag_parts.append(
        create_obj_from_bm(
            "sling_zip_pull",
            make_box_bm((0.012, 0.010, 0.022), (-0.038, 0.202, 1.198), (4.0, 22.0, -5.0)),
            mats["metal_gold"],
            smooth=False,
        )
    )

    bm_strap = bmesh.new()
    strap_pts = [
        (-0.042, 0.142, 1.280),
        (-0.114, 0.104, 1.368),
        (-0.140, 0.014, 1.404),
        (-0.124, -0.095, 1.358),
        (-0.052, -0.133, 1.275),
        (0.042, -0.127, 1.182),
        (0.122, -0.103, 1.094),
        (0.168, -0.018, 1.032),
        (0.142, 0.086, 1.028),
        (0.072, 0.140, 1.055),
    ]
    strap_nrms = [
        (-0.1, 0.9, 0.4),
        (-0.3, 0.65, 0.7),
        (-0.2, 0.0, 0.98),
        (-0.25, -0.82, 0.50),
        (-0.12, -0.98, 0.12),
        (0.15, -0.98, 0.05),
        (0.65, -0.75, 0.0),
        (0.98, -0.12, 0.0),
        (0.75, 0.65, 0.0),
        (0.25, 0.95, -0.1),
    ]
    _make_ribbon_along_path(bm_strap, strap_pts, strap_nrms, width=0.036, thickness=0.008)
    bag_parts.append(create_obj_from_bm("sling_strap", bm_strap, mats["bag_fabric"], smooth=True))

    strap_clip = create_obj_from_bm(
        "strap_buckle",
        make_box_bm((0.044, 0.012, 0.034), (-0.052, -0.137, 1.275), (6.0, -38.0, 12.0)),
        mats["outfit_secondary"],
        smooth=False,
    )
    add_bevel(strap_clip, 0.003, 1)
    bag_parts.append(strap_clip)

    bag_obj = bake_and_join(bag_parts, "AccessoryBag", origin=(0.0, 0.14, 1.16))
    set_parent_clean(bag_obj, torso_obj, (0.0, 0.14, 0.24))

    # =========================================================================
    # 4. HEAD — Visage héroïque GTA-Style sculpté, coupe afro fade, bouc flush, lunettes galbées
    #    Parent=Torso, local (0, 0, +0.53) -> monde (0, 0, 1.45), sommet z=1.760
    # =========================================================================
    head_parts: List[bpy.types.Object] = []

    # 4a. Crâne + mâchoire dessinée + pommettes + orbites + arcade (ratio tête 1:7.2)
    bm_hd = bmesh.new()
    head_specs = [
        # (z,     cy,    rx,    ry_f,  ry_b,  ftap, cheek, brow,  orbit)
        (1.498, -0.022, 0.038, 0.046, 0.038, 0.72, 0.000, 0.000, 0.000),  # Pointe menton dessinée
        (1.526, -0.014, 0.068, 0.078, 0.058, 0.78, 0.000, 0.000, 0.000),  # Mâchoire angulaire
        (1.560, -0.010, 0.081, 0.091, 0.076, 0.84, 0.002, 0.000, 0.000),  # Bouche / joues
        (1.595, -0.006, 0.087, 0.097, 0.095, 0.89, 0.007, 0.000, 0.000),  # Pommettes marquées
        (1.624, -0.004, 0.088, 0.098, 0.105, 0.92, 0.002, 0.000, 0.006),  # Orbites oculaires
        (1.648, -0.003, 0.089, 0.101, 0.109, 0.93, 0.000, 0.005, 0.000),  # Arcade sourcilière
        (1.682,  0.003, 0.086, 0.096, 0.107, 0.95, 0.000, 0.000, 0.000),  # Front haut
        (1.720,  0.009, 0.073, 0.080, 0.092, 0.97, 0.000, 0.000, 0.000),  # Voûte crânienne
        (1.744,  0.010, 0.038, 0.042, 0.048, 0.98, 0.000, 0.000, 0.000),  # Calotte
    ]
    head_secs = [
        _head_ring(z, cy, rx, ryf, ryb, segs=16, front_taper=ft, cheek_boost=ck, brow_boost=br, orbit_recess=ob)
        for z, cy, rx, ryf, ryb, ft, ck, br, ob in head_specs
    ]
    loft_sections(bm_hd, head_secs, cap_start=True, cap_end=True)
    head_parts.append(create_obj_from_bm("cranium_face", bm_hd, mats["skin"], smooth=True))

    # 4b. Nez sculpté (arête nasale + bout du nez + narines)
    bm_nose = bmesh.new()
    nose_secs = [
        ellipse_ring((0.0, -0.098, 1.632), 0.009, 0.008, segs=7, axis="Z"),
        ellipse_ring((0.0, -0.106, 1.610), 0.011, 0.011, segs=7, axis="Z"),
        ellipse_ring((0.0, -0.113, 1.591), 0.014, 0.013, segs=7, axis="Z"),
        ellipse_ring((0.0, -0.103, 1.584), 0.010, 0.008, segs=7, axis="Z"),
    ]
    loft_sections(bm_nose, nose_secs, cap_start=True, cap_end=True)
    head_parts.append(create_obj_from_bm("nose_bridge", bm_nose, mats["skin"], smooth=True))
    for sx in (-1.0, 1.0):
        head_parts.append(
            _make_sphere_obj(f"nostril_{sx}", (sx * 0.012, -0.105, 1.589), 0.0085, mats["skin"], scale=(1.1, 0.9, 0.70), u_segs=6, v_segs=5)
        )

    # 4c. Lèvres sculptées naturelles (lèvre sup + lèvre inf)
    bm_ulip = bmesh.new()
    make_tube_along_path(
        bm_ulip,
        [(-0.024, -0.096, 1.562), (-0.010, -0.103, 1.566), (0.0, -0.104, 1.564), (0.010, -0.103, 1.566), (0.024, -0.096, 1.562)],
        [0.0030, 0.0055, 0.0050, 0.0055, 0.0030],
        segs=5,
    )
    head_parts.append(create_obj_from_bm("upper_lip", bm_ulip, mats["lips_tone"], smooth=True))

    bm_llip = bmesh.new()
    make_tube_along_path(
        bm_llip,
        [(-0.022, -0.095, 1.557), (-0.009, -0.103, 1.554), (0.0, -0.104, 1.553), (0.009, -0.103, 1.554), (0.022, -0.095, 1.557)],
        [0.0028, 0.0060, 0.0066, 0.0060, 0.0028],
        segs=5,
    )
    head_parts.append(create_obj_from_bm("lower_lip", bm_llip, mats["lips_tone"], smooth=True))

    # 4d. Oreilles sculptées + yeux détaillés + paupières + sourcils
    for sx in (-1.0, 1.0):
        bm_ear = bmesh.new()
        ear_secs = [
            ellipse_ring((sx * 0.087, 0.006, 1.585), 0.007, 0.011, segs=7, axis="Z"),
            ellipse_ring((sx * 0.094, 0.010, 1.608), 0.009, 0.018, segs=7, axis="Z"),
            ellipse_ring((sx * 0.093, 0.014, 1.629), 0.008, 0.016, segs=7, axis="Z"),
            ellipse_ring((sx * 0.087, 0.012, 1.638), 0.005, 0.008, segs=7, axis="Z"),
        ]
        loft_sections(bm_ear, ear_secs, cap_start=True, cap_end=True)
        head_parts.append(create_obj_from_bm(f"ear_{sx}", bm_ear, mats["skin"], smooth=True))

        head_parts.append(
            _make_sphere_obj(f"eye_sclera_{sx}", (sx * 0.032, -0.094, 1.622), 0.0105, mats["eye_white"], scale=(1.12, 0.55, 0.68), u_segs=6, v_segs=5)
        )
        head_parts.append(
            _make_sphere_obj(f"eye_iris_{sx}", (sx * 0.032, -0.099, 1.622), 0.0058, mats["eye_dark"], scale=(1.0, 0.55, 1.0), u_segs=6, v_segs=5)
        )
        bm_brow = bmesh.new()
        make_tube_along_path(
            bm_brow,
            [(sx * 0.014, -0.102, 1.644), (sx * 0.034, -0.103, 1.649), (sx * 0.054, -0.091, 1.644)],
            [0.0044, 0.0048, 0.0030],
            segs=5,
        )
        head_parts.append(create_obj_from_bm(f"brow_{sx}", bm_brow, mats["hair"], smooth=True))

    # 4e. Coupe Afro Dégradée naturelle (Low-Fade Taper arrondi + edge-up frontal net)
    bm_hair = bmesh.new()
    hair_specs = [
        (1.608,  0.048, 0.077, 0.054, 0.070, 0.90),  # Nuque fondue basse
        (1.652,  0.024, 0.088, 0.078, 0.096, 0.94),  # Tempes fondues
        (1.686,  0.006, 0.092, 0.101, 0.111, 0.95),  # Ligne frontale nette (edge-up)
        (1.716,  0.005, 0.091, 0.099, 0.109, 0.95),  # Volume afro
        (1.744,  0.006, 0.075, 0.081, 0.089, 0.96),  # Dôme arrondi naturel
        (1.758,  0.008, 0.038, 0.042, 0.046, 0.98),  # Sommet ~1.76 m
    ]
    hair_secs = [
        _head_ring(z, cy, rx, ryf, ryb, segs=16, front_taper=ft)
        for z, cy, rx, ryf, ryb, ft in hair_specs
    ]
    loft_sections(bm_hair, hair_secs, cap_start=True, cap_end=True)
    head_parts.append(create_obj_from_bm("hair_afro_fade", bm_hair, mats["hair"], smooth=True))

    # 4f. Bouc / barbe courte FLUSH collée au menton (fine coque 2.5 mm, zéro fil noir flottant!)
    bm_beard = bmesh.new()
    beard_rings: List[List[Tuple[float, float, float]]] = []
    for bz, cy_b, rx_b, ry_b, arc_half_deg in (
        (1.497, -0.022, 0.040, 0.048, 62.0),  # Pointe menton
        (1.522, -0.014, 0.068, 0.080, 52.0),  # Bas menton / mâchoire
        (1.542, -0.011, 0.076, 0.088, 30.0),  # Sous lèvre inférieure (bouc)
    ):
        ring: List[Tuple[float, float, float]] = []
        a_s = math.radians(-90.0 - arc_half_deg)
        a_e = math.radians(-90.0 + arc_half_deg)
        for k in range(9):
            ang = a_s + (a_e - a_s) * (k / 8.0)
            ca, sa = math.cos(ang), math.sin(ang)
            x = ca * rx_b * (1.0 - 0.20 * ((-sa) ** 1.35))
            y = cy_b + sa * ry_b
            ring.append((x, y, bz))
        beard_rings.append(ring)
    loft_sections(bm_beard, beard_rings, cap_start=False, cap_end=False, closed_u=False)
    beard_obj = create_obj_from_bm("beard_chin_flush", bm_beard, mats["hair"], smooth=True)
    add_solidify(beard_obj, thickness=0.004, offset=1.0)
    head_parts.append(beard_obj)

    # Fine moustache soignée au-dessus de la lèvre supérieure
    bm_stache = bmesh.new()
    make_tube_along_path(
        bm_stache,
        [(-0.025, -0.095, 1.566), (-0.011, -0.103, 1.572), (0.0, -0.104, 1.572), (0.011, -0.103, 1.572), (0.025, -0.095, 1.566)],
        [0.0022, 0.0036, 0.0032, 0.0036, 0.0022],
        segs=5,
    )
    head_parts.append(create_obj_from_bm("beard_mustache", bm_stache, mats["hair"], smooth=True))

    # 4g. Lunettes de soleil sportives GALBÉES wrap-around (verres courbes collés au visage!)
    bm_lenses = bmesh.new()
    for sx in (-1.0, 1.0):
        # Verre galbé épousant l'arc frontal autour de l'orbite
        lens_rings: List[List[Tuple[float, float, float]]] = []
        for lz, scale_r in ((1.608, 0.99), (1.622, 1.01), (1.635, 1.00)):
            ring: List[Tuple[float, float, float]] = []
            for k in range(5):
                # Angles autour de -90 deg (-Y) : de +-12 deg à +-56 deg
                deg = -90.0 + sx * (11.0 + (45.0 * k) / 4.0)
                ang = math.radians(deg)
                ring.append((math.cos(ang) * 0.095 * scale_r, -0.008 + math.sin(ang) * 0.106 * scale_r, lz))
            lens_rings.append(ring)
        loft_sections(bm_lenses, lens_rings, cap_start=False, cap_end=False, closed_u=False)
    lens_obj = create_obj_from_bm("shades_lenses", bm_lenses, mats["sunglasses_lens"], smooth=True)
    add_solidify(lens_obj, thickness=0.004, offset=1.0)
    head_parts.append(lens_obj)

    bm_frame = bmesh.new()
    # Barre frontale fine galbée + pont nasal + branches épousant les tempes sur les oreilles
    brow_bar: List[Tuple[float, float, float]] = []
    for k in range(9):
        ang = math.radians(-148.0 + (116.0 * k) / 8.0)
        brow_bar.append((math.cos(ang) * 0.097, -0.008 + math.sin(ang) * 0.108, 1.636))
    make_tube_along_path(bm_frame, brow_bar, 0.0032, segs=5)
    for sx in (-1.0, 1.0):
        ang_outer = math.radians(-90.0 + sx * 56.0)
        ox = math.cos(ang_outer) * 0.096
        oy = -0.008 + math.sin(ang_outer) * 0.107
        make_tube_along_path(
            bm_frame,
            [(ox, oy, 1.634), (sx * 0.090, -0.025, 1.633), (sx * 0.092, 0.015, 1.631), (sx * 0.088, 0.032, 1.616)],
            [0.0034, 0.0030, 0.0028, 0.0024],
            segs=5,
        )
    head_parts.append(create_obj_from_bm("shades_frame", bm_frame, mats["outfit_secondary"], smooth=True))

    head_obj = bake_and_join(head_parts, "Head", origin=(0.0, 0.0, 1.45))
    set_parent_clean(head_obj, torso_obj, (0.0, 0.0, 0.53))

    # =========================================================================
    # 5. HELMET — Vrai Casque Jet / 3/4 Sportif Aérodynamique + Visière Courbée
    #    Parent=Torso, local (0, 0, +0.53) -> monde (0, 0, 1.45)
    # =========================================================================
    helm_parts: List[bpy.types.Object] = []

    bm_shell = bmesh.new()
    jet_levels = [
        (1.540,  0.004, 0.108, 0.116, 70.0),  # Protège-joues profilés resserrés sur mâchoire
        (1.588,  0.004, 0.116, 0.128, 60.0),  # Niveau oreilles / joues
        (1.644,  0.005, 0.120, 0.134, 50.0),  # Niveau tempes / pivot visière
        (1.692,  0.006, 0.114, 0.132, 16.0),  # Rebord frontal
        (1.735,  0.012, 0.094, 0.112,  0.0),  # Dôme supérieur
        (1.770,  0.018, 0.054, 0.068,  0.0),  # Sommet aéro
        (1.784,  0.020, 0.018, 0.022,  0.0),  # Calotte
    ]
    shell_rings: List[List[Tuple[float, float, float]]] = []
    segs_j = 14
    for cz, cy, rx, ry, open_deg in jet_levels:
        open_rad = math.radians(open_deg)
        a_start = -math.pi * 0.5 + open_rad
        a_end = math.pi * 1.5 - open_rad
        ring: List[Tuple[float, float, float]] = []
        for k in range(segs_j + 1):
            ang = a_start + (a_end - a_start) * (k / segs_j)
            x = math.cos(ang) * rx
            y = cy + math.sin(ang) * ry
            if math.sin(ang) > 0.3:
                y += 0.014 * (math.sin(ang) - 0.3)
            ring.append((x, y, cz))
        shell_rings.append(ring)
    loft_sections(bm_shell, shell_rings, cap_start=False, cap_end=True, closed_u=False)
    shell_obj = create_obj_from_bm("helmet_jet_shell", bm_shell, mats["helmet_shell"], smooth=True)
    add_solidify(shell_obj, thickness=0.013, offset=-1.0)
    helm_parts.append(shell_obj)

    bm_trim = bmesh.new()
    rim_pts = [
        (0.0, 0.130, 1.540),
        (0.092, 0.086, 1.540),
        (0.106, -0.024, 1.543),
        (0.102, -0.066, 1.588),
        (0.094, -0.084, 1.644),
        (0.046, -0.116, 1.692),
        (0.0, -0.126, 1.698),
        (-0.046, -0.116, 1.692),
        (-0.094, -0.084, 1.644),
        (-0.102, -0.066, 1.588),
        (-0.106, -0.024, 1.543),
        (-0.092, 0.086, 1.540),
        (0.0, 0.130, 1.540),
    ]
    make_tube_along_path(bm_trim, rim_pts, 0.007, segs=5, cap_start=False, cap_end=False)
    helm_parts.append(create_obj_from_bm("helmet_rubber_trim", bm_trim, mats["outfit_secondary"], smooth=True))

    for sx in (-1.0, 1.0):
        vent = create_obj_from_bm(
            f"helmet_vent_{sx}",
            make_box_bm((0.026, 0.046, 0.012), (sx * 0.038, -0.070, 1.740), (24.0, 0.0, -sx * 12.0)),
            mats["outfit_secondary"],
            smooth=True,
        )
        add_bevel(vent, 0.003, 1)
        helm_parts.append(vent)

        helm_parts.append(
            create_obj_from_bm(
                f"visor_pivot_{sx}",
                make_cylinder_bm(0.020, 0.018, 0.011, segs=10, center=(sx * 0.120, -0.010, 1.644), rot_deg=(0.0, 90.0, 0.0)),
                mats["outfit_secondary"],
                smooth=True,
            )
        )
        helm_parts.append(
            create_obj_from_bm(
                f"visor_bolt_{sx}",
                make_cylinder_bm(0.007, 0.007, 0.014, segs=6, center=(sx * 0.121, -0.010, 1.644), rot_deg=(0.0, 90.0, 0.0)),
                mats["metal_gold"],
                smooth=True,
            )
        )

    spoiler = create_obj_from_bm(
        "helmet_spoiler",
        make_box_bm((0.102, 0.064, 0.018), (0.0, 0.126, 1.714), (-26.0, 0.0, 0.0)),
        mats["outfit_secondary"],
        smooth=True,
    )
    add_bevel(spoiler, 0.005, 1)
    helm_parts.append(spoiler)

    # Visière courbée teintée réfléchissante fine & aérodynamique (dégage bouche & menton!)
    bm_vis = bmesh.new()
    vis_rings: List[List[Tuple[float, float, float]]] = []
    for vz, rx_v, ry_v, cy_v in (
        (1.596, 0.121, 0.128, -0.010),
        (1.630, 0.124, 0.136, -0.011),
        (1.662, 0.122, 0.134, -0.008),
        (1.690, 0.112, 0.124, -0.002),
    ):
        ring: List[Tuple[float, float, float]] = []
        for k in range(11):
            ang = math.radians(-170.0 + (160.0 * k) / 10.0)
            z_off = 0.009 * math.exp(-((math.cos(ang) / 0.25) ** 2)) if vz < 1.605 else 0.0
            ring.append((math.cos(ang) * rx_v, cy_v + math.sin(ang) * ry_v, vz + z_off))
        vis_rings.append(ring)
    loft_sections(bm_vis, vis_rings, cap_start=False, cap_end=False, closed_u=False)
    vis_obj = create_obj_from_bm("helmet_visor", bm_vis, mats["helmet_visor"], smooth=True)
    add_solidify(vis_obj, thickness=0.005, offset=1.0)
    helm_parts.append(vis_obj)

    bm_chinstrap = bmesh.new()
    make_tube_along_path(
        bm_chinstrap,
        [
            (-0.092, -0.016, 1.555),
            (-0.070, -0.040, 1.510),
            (-0.030, -0.054, 1.490),
            (0.0, -0.058, 1.488),
            (0.030, -0.054, 1.490),
            (0.070, -0.040, 1.510),
            (0.092, -0.016, 1.555),
        ],
        0.0068,
        segs=5,
    )
    helm_parts.append(create_obj_from_bm("helmet_chinstrap", bm_chinstrap, mats["outfit_secondary"], smooth=True))

    # Fallback discret bas-visage en retrait (-4 mm) pour compatibilité si Head est masqué
    bm_liner = bmesh.new()
    liner_specs = [
        (1.503, -0.018, 0.034, 0.040, 0.033),
        (1.530, -0.011, 0.062, 0.072, 0.053),
        (1.564, -0.008, 0.075, 0.085, 0.072),
        (1.598, -0.004, 0.080, 0.089, 0.089),
    ]
    liner_secs = [
        _head_ring(z, cy, rx, ryf, ryb, segs=10, front_taper=0.78)
        for z, cy, rx, ryf, ryb in liner_specs
    ]
    loft_sections(bm_liner, liner_secs, cap_start=True, cap_end=True)
    helm_parts.append(create_obj_from_bm("helmet_inner_jaw", bm_liner, mats["skin"], smooth=True))

    helmet_obj = bake_and_join(helm_parts, "Helmet", origin=(0.0, 0.0, 1.45))
    set_parent_clean(helmet_obj, torso_obj, (0.0, 0.0, 0.53))

    # =========================================================================
    # 6. ARMS & FOREARMS (2 segments sans couture sombre + montre gauche + vraies mains)
    #    ArmL local (+0.22, 0, +0.44) -> monde (+0.22, 0, 1.36)
    #    ForearmL local (0, 0, -0.28) -> monde (+0.22, 0, 1.08)
    # =========================================================================
    for side_tag, sx in (("L", 1.0), ("R", -1.0)):
        ax = sx * 0.22

        # --- UPPER ARM (ArmL / ArmR) ---
        arm_parts: List[bpy.types.Object] = []

        # Épaule deltoïde tombante naturelle (pas d'épaulettes carrées!) + manche courte multi-mat
        bm_sleeve = bmesh.new()
        sl_specs = [
            (1.394, sx * 0.174, -0.002, 0.042, 0.048),  # Emboîté dans la clavicule/torse
            (1.362, sx * 0.208, -0.002, 0.056, 0.060),  # Galbe deltoïde arrondi
            (1.305, sx * 0.224,  0.000, 0.055, 0.057),  # Haut manche
            (1.242, sx * 0.227,  0.002, 0.052, 0.053),  # Milieu manche
            (1.206, sx * 0.228,  0.002, 0.053, 0.053),  # Haut fin liseré tissé (mat 1)
            (1.192, sx * 0.228,  0.002, 0.053, 0.053),  # Bas ourlet manche
            (1.196, sx * 0.228,  0.002, 0.044, 0.045),  # Retour intérieur propre
        ]
        loft_sections(
            bm_sleeve,
            [ellipse_ring((cx, cy, cz), rx, ry, segs=12, axis="Z") for cz, cx, cy, rx, ry in sl_specs],
            cap_start=True,
            cap_end=False,
        )
        for f in bm_sleeve.faces:
            fz = f.calc_center_median().z
            if 1.190 <= fz <= 1.207:
                f.material_index = 1  # outfit_accent affleurant sans anneau épais
            else:
                f.material_index = 0
        sl_obj = create_obj_from_bm(
            f"Arm{side_tag}_sleeve",
            bm_sleeve,
            mats["outfit_primary"],
            smooth=True,
            uv_mode="cylindrical",
            uv_center_xy=(ax, 0.0),
            uv_scale=1.0,
            uv_z_origin=1.18,
        )
        sl_obj.data.materials.append(mats["outfit_accent"])
        arm_parts.append(sl_obj)

        # Biceps musclé sans capuchon plat au coude (fondu dans la sphère articulaire -> ZERO ligne noire!)
        bm_bicep = bmesh.new()
        bicep_specs = [
            (1.225, sx * 0.228,  0.001, 0.045, 0.048),
            (1.168, sx * 0.229, -0.002, 0.045, 0.048),
            (1.116, sx * 0.227,  0.000, 0.043, 0.044),
            (1.080, ax,          0.000, 0.043, 0.043),
            (1.072, ax,          0.000, 0.036, 0.036),  # Rentrée douce dans la sphère coude
        ]
        loft_sections(
            bm_bicep,
            [ellipse_ring((cx, cy, cz), rx, ry, segs=12, axis="Z") for cz, cx, cy, rx, ry in bicep_specs],
            cap_start=True,
            cap_end=False,
        )
        arm_parts.append(create_obj_from_bm(f"Arm{side_tag}_bicep", bm_bicep, mats["skin"], smooth=True))

        arm_obj = bake_and_join(arm_parts, f"Arm{side_tag}", origin=(ax, 0.0, 1.36))
        set_parent_clean(arm_obj, torso_obj, (ax, 0.0, 0.44))

        # --- FOREARM + HAND (ForearmL / ForearmR) ---
        fa_parts: List[bpy.types.Object] = []

        # Sphère articulaire discrète au coude (r=0.044 m centrée EXACTEMENT sur pivot Forearm* z=1.08!)
        fa_parts.append(
            _make_sphere_obj(f"Forearm{side_tag}_elbow", (ax, 0.0, 1.08), 0.044, mats["skin"], u_segs=10, v_segs=6)
        )

        # Avant-bras musclé sans capuchon plat au coude -> ZERO couture sombre!
        # Légère ouverture naturelle (+1 cm) pour dégager proprement les poches cargo
        bm_fa = bmesh.new()
        fa_specs = [
            (1.086, ax,            0.000, 0.036, 0.036),  # Rentrée douce dans sphère coude
            (1.078, ax,            0.000, 0.043, 0.043),
            (1.025, ax + sx*0.005, -0.004, 0.043, 0.045),
            (0.955, ax + sx*0.008, -0.010, 0.036, 0.038),
            (0.895, ax + sx*0.009, -0.015, 0.030, 0.033),
            (0.855, ax + sx*0.009, -0.018, 0.025, 0.031),
        ]
        loft_sections(
            bm_fa,
            [ellipse_ring((cx, cy, cz), rx, ry, segs=12, axis="Z") for cz, cx, cy, rx, ry in fa_specs],
            cap_start=False,
            cap_end=True,
        )
        fa_parts.append(create_obj_from_bm(f"Forearm{side_tag}_skin", bm_fa, mats["skin"], smooth=True))

        # Montre sportive au poignet GAUCHE uniquement (ForearmL)
        if side_tag == "L":
            wx, wy, wz = ax + 0.009, -0.0165, 0.872
            bm_wstrap = bmesh.new()
            loft_sections(
                bm_wstrap,
                [
                    ellipse_ring((wx, wy, wz - 0.009), 0.028, 0.034, segs=12, axis="Z"),
                    ellipse_ring((wx, wy, wz + 0.009), 0.028, 0.034, segs=12, axis="Z"),
                ],
                cap_start=True,
                cap_end=True,
            )
            fa_parts.append(create_obj_from_bm("watch_strap", bm_wstrap, mats["outfit_secondary"], smooth=True))
            fa_parts.append(
                create_obj_from_bm(
                    "watch_bezel",
                    make_cylinder_bm(0.016, 0.015, 0.008, segs=10, center=(wx + 0.027, wy, wz), rot_deg=(0.0, 90.0, 0.0)),
                    mats["metal_gold"],
                    smooth=True,
                )
            )
            fa_parts.append(
                create_obj_from_bm(
                    "watch_dial",
                    make_cylinder_bm(0.012, 0.012, 0.004, segs=10, center=(wx + 0.031, wy, wz), rot_deg=(0.0, 90.0, 0.0)),
                    mats["sunglasses_lens"],
                    smooth=True,
                )
            )

        # Vraie main sculptée (paume + pouce opposé + 4 doigts en flexion naturelle)
        hx = ax + sx * 0.009
        hy = -0.019
        bm_palm = bmesh.new()
        palm_secs = [
            ellipse_ring((hx, hy, 0.858), 0.022, 0.030, segs=8, axis="Z"),
            ellipse_ring((hx - sx*0.002, hy - 0.003, 0.822), 0.019, 0.038, segs=8, axis="Z"),
            ellipse_ring((hx - sx*0.004, hy - 0.005, 0.788), 0.016, 0.040, segs=8, axis="Z"),
        ]
        loft_sections(bm_palm, palm_secs, cap_start=True, cap_end=True)
        fa_parts.append(create_obj_from_bm(f"Hand{side_tag}_palm", bm_palm, mats["skin"], smooth=True))

        bm_fingers = bmesh.new()
        make_tube_along_path(
            bm_fingers,
            [
                (hx - sx * 0.008, hy - 0.028, 0.838),
                (hx - sx * 0.018, hy - 0.052, 0.808),
                (hx - sx * 0.022, hy - 0.058, 0.778),
            ],
            [0.0105, 0.0090, 0.0072],
            segs=5,
        )
        finger_specs = [
            (-0.028, 0.760, 0.736, 0.0080, 0.0058, 0.014),
            (-0.009, 0.755, 0.728, 0.0084, 0.0060, 0.017),
            ( 0.009, 0.759, 0.736, 0.0078, 0.0056, 0.018),
            ( 0.025, 0.768, 0.750, 0.0066, 0.0048, 0.017),
        ]
        for y_off, z_mid, z_tip, r_b, r_t, curl in finger_specs:
            make_tube_along_path(
                bm_fingers,
                [
                    (hx - sx * 0.004, hy + y_off, 0.790),
                    (hx - sx * (0.008 + curl * 0.5), hy + y_off - 0.003, z_mid),
                    (hx - sx * (0.008 + curl), hy + y_off - 0.005, z_tip),
                ],
                [r_b, (r_b + r_t) * 0.5, r_t],
                segs=4,
            )
        fa_parts.append(create_obj_from_bm(f"Hand{side_tag}_fingers", bm_fingers, mats["skin"], smooth=True))

        fa_obj = bake_and_join(fa_parts, f"Forearm{side_tag}", origin=(ax, 0.0, 1.08))
        set_parent_clean(fa_obj, arm_obj, (0.0, 0.0, -0.28))

    # =========================================================================
    # 7. THIGHS & SHINS + BASKETS STREETWEAR (2 segments sans couture sombre, z_min = 0.0000)
    #    ThighL/R local (+-0.10, 0, 0.92) -> monde (+-0.10, 0, 0.92)
    #    ShinL/R  local (0, 0, -0.44)     -> monde (+-0.10, 0, 0.48)
    # =========================================================================
    for side_tag, sx in (("L", 1.0), ("R", -1.0)):
        lx = sx * 0.10

        # --- THIGH (ThighL / ThighR) ---
        thigh_parts: List[bpy.types.Object] = []

        thigh_parts.append(
            _make_sphere_obj(f"Thigh{side_tag}_hipcap", (lx, 0.0, 0.92), 0.088, mats["pants"], scale=(0.98, 1.02, 0.96), u_segs=10, v_segs=6)
        )

        # Cuisse cargo/jean slim sans capuchon plat au genou -> ZERO ligne noire!
        bm_thigh = bmesh.new()
        thigh_specs = [
            (0.920, lx,            0.000, 0.086, 0.091),
            (0.815, lx + sx*0.002, -0.005, 0.084, 0.089),
            (0.690, lx + sx*0.002, -0.006, 0.076, 0.080),
            (0.575, lx + sx*0.001, -0.004, 0.068, 0.070),
            (0.482, lx,            0.000, 0.063, 0.063),
            (0.470, lx,            0.000, 0.052, 0.052),  # Rentrée douce dans la sphère genou
        ]
        loft_sections(
            bm_thigh,
            [ellipse_ring((cx, cy, cz), rx, ry, segs=12, axis="Z") for cz, cx, cy, rx, ry in thigh_specs],
            cap_start=False,
            cap_end=False,
        )
        thigh_parts.append(create_obj_from_bm(f"Thigh{side_tag}_pants", bm_thigh, mats["pants"], smooth=True))

        pocket = create_obj_from_bm(
            f"Thigh{side_tag}_cargo_pocket",
            make_box_bm((0.020, 0.092, 0.114), (lx + sx * 0.076, -0.004, 0.692), (0.0, sx * 4.0, 0.0)),
            mats["pants"],
            smooth=True,
        )
        add_bevel(pocket, 0.005, 1)
        thigh_parts.append(pocket)

        flap = create_obj_from_bm(
            f"Thigh{side_tag}_pocket_flap",
            make_box_bm((0.023, 0.096, 0.024), (lx + sx * 0.078, -0.004, 0.742), (0.0, sx * 4.0, 0.0)),
            mats["outfit_secondary"],
            smooth=True,
        )
        add_bevel(flap, 0.004, 1)
        thigh_parts.append(flap)

        thigh_obj = bake_and_join(thigh_parts, f"Thigh{side_tag}", origin=(lx, 0.0, 0.92))
        set_parent_clean(thigh_obj, char_root, (lx, 0.0, 0.92))

        # --- SHIN + HIGH-TOP STREETWEAR SNEAKER (ShinL / ShinR) ---
        shin_parts: List[bpy.types.Object] = []

        # Sphère articulaire au genou (r=0.064 m centrée EXACTEMENT sur le pivot Shin* z=0.48!)
        shin_parts.append(
            _make_sphere_obj(f"Shin{side_tag}_knee", (lx, 0.0, 0.48), 0.064, mats["pants"], u_segs=10, v_segs=6)
        )

        # Mollet fuselé sans capuchon plat au genou -> ZERO couture sombre!
        bm_shin = bmesh.new()
        shin_specs = [
            (0.490, lx,  0.000, 0.052, 0.052),  # Rentrée douce dans sphère genou
            (0.478, lx,  0.000, 0.063, 0.063),
            (0.375, lx,  0.008, 0.060, 0.066),  # Galbe mollet
            (0.265, lx,  0.005, 0.053, 0.057),
            (0.165, lx,  0.002, 0.048, 0.051),
            (0.128, lx,  0.002, 0.052, 0.055),  # Revers ourlet pantalon
            (0.112, lx,  0.002, 0.046, 0.049),  # Emboîté dans le col de la sneaker
        ]
        loft_sections(
            bm_shin,
            [ellipse_ring((cx, cy, cz), rx, ry, segs=12, axis="Z") for cz, cx, cy, rx, ry in shin_specs],
            cap_start=False,
            cap_end=True,
        )
        shin_parts.append(create_obj_from_bm(f"Shin{side_tag}_calf", bm_shin, mats["pants"], smooth=True))

        # Semelle épaisse sculptée de sneaker (shoe_sole, posée EXACTEMENT à z = 0.0000!)
        bm_sole = bmesh.new()
        sole_secs = [
            ellipse_ring((lx,  0.072, 0.017), 0.044, 0.017, segs=10, axis="Y", flat_bottom=1.0),
            ellipse_ring((lx,  0.000, 0.017), 0.050, 0.017, segs=10, axis="Y", flat_bottom=1.0),
            ellipse_ring((lx, -0.095, 0.016), 0.053, 0.016, segs=10, axis="Y", flat_bottom=1.0),
            ellipse_ring((lx, -0.172, 0.014), 0.045, 0.014, segs=10, axis="Y", flat_bottom=1.0),
            ellipse_ring((lx, -0.195, 0.012), 0.025, 0.012, segs=10, axis="Y", flat_bottom=1.0),
        ]
        loft_sections(bm_sole, sole_secs, cap_start=True, cap_end=True)
        for v in bm_sole.verts:
            if v.co.z < 0.005:
                v.co.z = 0.0
        shin_parts.append(create_obj_from_bm(f"Shin{side_tag}_sole", bm_sole, mats["shoe_sole"], smooth=True))

        # Empeigne sneaker montante (shoes) + languette + lacets + bande latérale sportive
        bm_upper = bmesh.new()
        upper_secs = [
            ellipse_ring((lx,  0.068, 0.074), 0.045, 0.052, segs=10, axis="Y", flat_bottom=0.82),
            ellipse_ring((lx,  0.008, 0.088), 0.049, 0.060, segs=10, axis="Y", flat_bottom=0.82),
            ellipse_ring((lx, -0.055, 0.068), 0.049, 0.046, segs=10, axis="Y", flat_bottom=0.80),
            ellipse_ring((lx, -0.125, 0.049), 0.049, 0.032, segs=10, axis="Y", flat_bottom=0.80),
            ellipse_ring((lx, -0.178, 0.038), 0.037, 0.021, segs=10, axis="Y", flat_bottom=0.80),
            ellipse_ring((lx, -0.193, 0.029), 0.019, 0.012, segs=10, axis="Y", flat_bottom=0.80),
        ]
        loft_sections(bm_upper, upper_secs, cap_start=True, cap_end=True)
        shin_parts.append(create_obj_from_bm(f"Shin{side_tag}_upper", bm_upper, mats["shoes"], smooth=True))

        bm_collar_s = bmesh.new()
        loft_sections(
            bm_collar_s,
            [
                ellipse_ring((lx, 0.010, 0.115), 0.049, 0.053, segs=10, axis="Z"),
                ellipse_ring((lx, 0.012, 0.132), 0.047, 0.049, segs=10, axis="Z"),
            ],
            cap_start=True,
            cap_end=True,
        )
        shin_parts.append(create_obj_from_bm(f"Shin{side_tag}_shoe_collar", bm_collar_s, mats["shoes"], smooth=True))

        tongue = create_obj_from_bm(
            f"Shin{side_tag}_tongue",
            make_box_bm((0.046, 0.016, 0.054), (lx, -0.050, 0.116), (-24.0, 0.0, 0.0)),
            mats["shoes"],
            smooth=True,
        )
        add_bevel(tongue, 0.005, 1)
        shin_parts.append(tongue)

        bm_laces = bmesh.new()
        for ly_l, lz_l, lw_l in ((-0.068, 0.095, 0.028), (-0.092, 0.083, 0.030), (-0.116, 0.072, 0.028)):
            make_tube_along_path(
                bm_laces,
                [(lx - lw_l, ly_l, lz_l - 0.003), (lx, ly_l - 0.004, lz_l + 0.003), (lx + lw_l, ly_l, lz_l - 0.003)],
                0.0038,
                segs=4,
            )
        shin_parts.append(create_obj_from_bm(f"Shin{side_tag}_laces", bm_laces, mats["shoe_sole"], smooth=True))

        # Bande latérale sportive fine sur le flanc extérieur de l'empeigne
        stripe_s = create_obj_from_bm(
            f"Shin{side_tag}_stripe",
            make_box_bm((0.006, 0.076, 0.013), (lx + sx * 0.048, -0.048, 0.064), (16.0, 0.0, 0.0)),
            mats["outfit_accent"],
            smooth=False,
        )
        shin_parts.append(stripe_s)

        shin_obj = bake_and_join(shin_parts, f"Shin{side_tag}", origin=(lx, 0.0, 0.48))
        set_parent_clean(shin_obj, thigh_obj, (0.0, 0.0, -0.44))

    # Post-traitement UVs continus [0, 1] sur toutes les parties lisses du personnage
    # (hors outfit_primary qui conserve ses UVs cylindriques propres pour pagne_wax !)
    def _normalize_char_uvs(obj: bpy.types.Object) -> None:
        me = obj.data
        uv_layer = me.uv_layers.active
        if uv_layer is None:
            return
        # Identifie les slots outfit_primary à préserver intacts (déjà en [0, 1] cylindrique!)
        primary_slots = {idx for idx, m in enumerate(me.materials) if m is not None and m.name == "outfit_primary"}
        verts = me.vertices
        if len(verts) == 0:
            return
        xs = [v.co.x for v in verts]
        ys = [v.co.y for v in verts]
        zs = [v.co.z for v in verts]
        min_x, sx = min(xs), max(max(xs) - min(xs), 1e-4)
        min_y, sy = min(ys), max(max(ys) - min(ys), 1e-4)
        min_z, sz = min(zs), max(max(zs) - min(zs), 1e-4)
        for poly in me.polygons:
            if poly.material_index in primary_slots:
                continue
            for li in poly.loop_indices:
                vco = verts[me.loops[li].vertex_index].co
                u = max(0.0, min(1.0, ((vco.x - min_x) / sx + (vco.y - min_y) / sy) * 0.5))
                v = max(0.0, min(1.0, (vco.z - min_z) / sz))
                uv_layer.data[li].uv = (u, v)

    for o in bpy.context.scene.objects:
        if o.type == "MESH":
            _normalize_char_uvs(o)

    return export_glb(os.path.join(OUT_DIR, "character.glb"))


# ---------------------------------------------------------------------------
# Exécution principale
# ---------------------------------------------------------------------------

def main() -> None:
    # Support optionnel : -- --only character (pour itération rapide)
    only_targets: List[str] = []
    if "--" in sys.argv:
        extra = sys.argv[sys.argv.index("--") + 1 :]
        if "--only" in extra:
            idx = extra.index("--only")
            if idx + 1 < len(extra):
                only_targets = [t.strip().lower() for t in extra[idx + 1].split(",") if t.strip()]

    builders = [
        ("zem125.glb", build_zem125, ["wheel_front", "wheel_rear", "body"]),
        ("dr160.glb", build_dr160, ["wheel_front", "wheel_rear", "body"]),
        ("trail150.glb", build_trail150, ["wheel_front", "wheel_rear", "body"]),
        ("taxi.glb", build_taxi, ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr", "body"]),
        ("prado.glb", build_prado, ["wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr", "body"]),
        (
            "character.glb",
            build_character,
            [
                "CharacterRoot",
                "Torso",
                "Head",
                "Helmet",
                "BoubouSkirt",
                "AccessoryBag",
                "ArmL",
                "ForearmL",
                "ArmR",
                "ForearmR",
                "ThighL",
                "ShinL",
                "ThighR",
                "ShinR",
            ],
        ),
    ]

    report: Dict[str, object] = {}
    for filename, fn, req_nodes in builders:
        stem = filename.replace(".glb", "").lower()
        if only_targets and stem not in only_targets and filename.lower() not in only_targets:
            continue
        stats = fn()
        nodes = stats["nodes"]
        missing = [n for n in req_nodes if n not in nodes]
        if missing:
            raise RuntimeError(f"{filename}: nœuds requis manquants: {missing}")
        z_min = stats["bounds_min"][2]
        if abs(z_min) > 0.005:
            raise RuntimeError(f"{filename}: z_min={z_min} non posé au sol (attendu 0.0000)")
        report[filename] = stats
        print(
            f"[OK] {filename:16s} | {stats['file_kb']:6.1f} Ko | {stats['tris']:5d} tris | "
            f"size={stats['size']} | z_min={z_min:+.4f} | nodes={list(nodes.keys())}"
        )

    print("B1_SUMMARY_JSON:" + json.dumps(report))


if __name__ == "__main__":
    main()
