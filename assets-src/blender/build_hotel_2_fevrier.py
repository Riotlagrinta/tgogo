r"""
Génération architecturale haute fidélité (Blender 5.3.1) du diorama complet :
Hôtel 2 Février — Lomé, Togo
-> public/models/hotel_2_fevrier.glb

Convention TGOGO :
  - Blender Z-up -> Three.js Y-up (export_yup=True)
  - Avant principal (parvis VIP, porte-cochère, fontaines) : -Y Blender (+Z Three.js)
  - Arrière (piscine turquoise, pergolas, transats)        : +Y Blender (-Z Three.js)
  - Empreinte stricte : X in [-44, +44], Y_blender in [-40, +42] (rayon max < 62 m)
  - Base posée exactement sur z_min = 0.0000
  - Budget : <= 16 000 tris, <= 450 Ko après gltf-transform (sans Draco/Meshopt)

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\build_hotel_2_fevrier.py
"""

from __future__ import annotations

import json
import math
import os
import sys
from typing import Dict, List, Optional, Sequence, Tuple

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from common import (
    bake_and_join,
    box_uv_project,
    clear_scene,
    export_glb,
    make_box_bm,
    make_cylinder_bm,
    make_material,
    snap_scene_to_ground,
)

PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
TEX_DIR = os.path.join(PROJECT_ROOT, "assets-src", "textures")
OUT_DIR = os.path.join(PROJECT_ROOT, "public", "models")


# ---------------------------------------------------------------------------
# Générateur de textures procédurales nettes (NumPy -> bpy.data.images packé)
# ---------------------------------------------------------------------------

GLYPHS_5X7: Dict[str, List[str]] = {
    "A": ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
    "B": ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
    "C": ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
    "D": ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
    "E": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "É": ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
    "F": ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
    "G": ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
    "H": ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
    "I": ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
    "J": ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
    "K": ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
    "L": ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
    "M": ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
    "N": ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
    "O": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "Ô": ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "Q": ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text_rgba(
    canvas: np.ndarray,
    text: str,
    x0: int,
    y0: int,
    px: int,
    color: Tuple[float, float, float, float],
    spacing: int = 2,
) -> None:
    """Dessine une chaîne sur un canvas (H, W, 4) top-down (y=0 en haut)."""
    h, w, _ = canvas.shape
    cx = x0
    for ch in text:
        g = GLYPHS_5X7.get(ch, GLYPHS_5X7[" "])
        # Accents français nets au-dessus du glyphe
        if ch == "Ô":
            acc_y = y0 - max(2, px * 2)
            for dx, dy in [(1, 1), (2, 0), (3, 1)]:
                ry0, ry1 = max(0, acc_y + dy * px), min(h, acc_y + (dy + 1) * px)
                rx0, rx1 = max(0, cx + dx * px), min(w, cx + (dx + 1) * px)
                if ry1 > ry0 and rx1 > rx0:
                    canvas[ry0:ry1, rx0:rx1] = color
        elif ch == "É":
            acc_y = y0 - max(2, px * 2)
            for dx, dy in [(2, 1), (3, 0)]:
                ry0, ry1 = max(0, acc_y + dy * px), min(h, acc_y + (dy + 1) * px)
                rx0, rx1 = max(0, cx + dx * px), min(w, cx + (dx + 1) * px)
                if ry1 > ry0 and rx1 > rx0:
                    canvas[ry0:ry1, rx0:rx1] = color

        for r, row in enumerate(g):
            for c, bit in enumerate(row):
                if bit == "1":
                    ry0 = max(0, y0 + r * px)
                    ry1 = min(h, y0 + (r + 1) * px)
                    rx0 = max(0, cx + c * px)
                    rx1 = min(w, cx + (c + 1) * px)
                    if ry1 > ry0 and rx1 > rx0:
                        canvas[ry0:ry1, rx0:rx1] = color
        cx += (5 + spacing) * px


def create_hotel_atlas_image(travertine_img: bpy.types.Image) -> bpy.types.Image:
    """
    Crée un atlas RGBA 512x512 packé dans le .blend/.glb contenant :
      - Moitié gauche (u in [0.00, 0.48], v in [0.00, 1.00]) :
          Panneau pierre travertin avec lettrage vertical 'HÔTEL 2 FÉVRIER' (tourné 90° horaire)
      - Quart haut-droit (u in [0.52, 0.98], v in [0.52, 0.98]) :
          Drapeau national du Togo (5 bandes vert/jaune, canton rouge + étoile blanche)
      - Quart bas-droit (u in [0.52, 0.98], v in [0.02, 0.48]) :
          Eau de piscine turquoise mosaïque + caustiques subtiles
    """
    size = 512
    # Canvas top-down (y=0 en haut, flip à la fin pour Blender bottom-up)
    canvas = np.ones((size, size, 4), dtype=np.float32)
    canvas[:, :, 0] = 0.78
    canvas[:, :, 1] = 0.75
    canvas[:, :, 2] = 0.70

    # 1) Fond travertin réel échantillonné depuis travertine_stone_diff.png pour la moitié gauche
    tw, th = travertine_img.size[0], travertine_img.size[1]
    if tw > 0 and th > 0:
        t_pix = np.empty(tw * th * 4, dtype=np.float32)
        travertine_img.pixels.foreach_get(t_pix)
        t_arr = t_pix.reshape((th, tw, 4))[::-1]  # top-down
        ys = (np.linspace(0, th - 1, size)).astype(np.int32)
        xs = (np.linspace(0, tw - 1, 256)).astype(np.int32)
        canvas[:, :256] = t_arr[np.ix_(ys, xs)]

    # Lettrage horizontal temporaire puis rotation 90° horaire pour lecture verticale haut->bas
    txt_w, txt_h = 512, 180
    txt_buf = np.zeros((txt_h, txt_w, 4), dtype=np.float32)
    text_str = "HÔTEL 2 FÉVRIER"
    px = 5
    spacing = 2
    total_w = (len(text_str) * (5 + spacing) - spacing) * px
    x_start = max(8, (txt_w - total_w) // 2)
    y_start = (txt_h - 7 * px) // 2 + 8
    # Ombre portée très douce (effet lettres sculptées/plaquées en relief)
    draw_text_rgba(txt_buf, text_str, x_start + 3, y_start + 3, px, (0.30, 0.28, 0.25, 0.50), spacing=spacing)
    draw_text_rgba(txt_buf, text_str, x_start, y_start, px, (0.10, 0.11, 0.13, 1.0), spacing=spacing)

    # Rotation 90° CW : (txt_h, txt_w) -> (txt_w, txt_h) = (512, 180)
    rot_txt = np.rot90(txt_buf, k=-1)
    x_off = (248 - rot_txt.shape[1]) // 2
    alpha = rot_txt[:, :, 3:4]
    region = canvas[:, x_off : x_off + rot_txt.shape[1], :3]
    canvas[:, x_off : x_off + rot_txt.shape[1], :3] = region * (1.0 - alpha) + rot_txt[:, :, :3] * alpha

    # 2) Drapeau du Togo — quart haut-droit top-down (rows 10..246, cols 266..502)
    # Correspond en UV Blender (bottom-up) à u in [0.52, 0.98], v in [0.52, 0.98]
    fy0, fy1 = 10, 246
    fx0, fx1 = 266, 502
    fh = fy1 - fy0
    fw = fx1 - fx0
    green = np.array([0.00, 0.415, 0.305, 1.0], dtype=np.float32)
    yellow = np.array([1.00, 0.808, 0.00, 1.0], dtype=np.float32)
    red = np.array([0.824, 0.063, 0.204, 1.0], dtype=np.float32)
    white = np.array([0.98, 0.98, 0.98, 1.0], dtype=np.float32)
    for i in range(5):
        sy0 = fy0 + (i * fh) // 5
        sy1 = fy0 + ((i + 1) * fh) // 5
        canvas[sy0:sy1, fx0:fx1] = green if (i % 2 == 0) else yellow
    # Canton rouge (3 bandes de haut, carré proportionnel)
    ch = (3 * fh) // 5
    cw = int(fw * 0.40)
    canvas[fy0 : fy0 + ch, fx0 : fx0 + cw] = red
    # Étoile blanche 5 branches au centre du canton
    scx = fx0 + cw * 0.5
    scy = fy0 + ch * 0.5
    r_out = min(cw, ch) * 0.33
    r_in = r_out * 0.382
    star_pts: List[Tuple[float, float]] = []
    for k in range(10):
        ang = -math.pi / 2.0 + k * math.pi / 5.0
        r = r_out if (k % 2 == 0) else r_in
        star_pts.append((scx + math.cos(ang) * r, scy + math.sin(ang) * r))
    yy, xx = np.mgrid[fy0 : fy0 + ch, fx0 : fx0 + cw]
    inside = np.zeros(yy.shape, dtype=bool)
    n_pts = len(star_pts)
    for k in range(n_pts):
        x1, y1 = star_pts[k]
        x2, y2 = star_pts[(k + 1) % n_pts]
        cond = ((y1 > yy) != (y2 > yy)) & (xx < (x2 - x1) * (yy - y1) / ((y2 - y1) + 1e-6) + x1)
        inside ^= cond
    canvas[fy0 : fy0 + ch, fx0 : fx0 + cw][inside] = white

    # 3) Eau de piscine turquoise + grille mosaïque douce — quart bas-droit top-down (rows 266..502, cols 266..502)
    # Correspond en UV Blender à u in [0.52, 0.98], v in [0.02, 0.48]
    py0, py1 = 266, 502
    px0, px1 = 266, 502
    gy, gx = np.mgrid[0 : (py1 - py0), 0 : (px1 - px0)].astype(np.float32)
    # Caustiques douces sinusoïdales + micro-mosaïque piscine luxe
    caustic = (
        np.sin(gx * 0.14 + np.sin(gy * 0.09) * 1.4) * np.cos(gy * 0.13 - np.cos(gx * 0.08) * 1.2)
    )
    caustic = np.clip((caustic + 1.0) * 0.5, 0.0, 1.0)
    caustic_hi = np.power(caustic, 3.0) * 0.22
    tile_grid = (((gx % 16) < 1.2) | ((gy % 16) < 1.2)).astype(np.float32) * 0.04
    # Gradient léger (eau plus profonde au centre)
    dx_n = (gx / (px1 - px0) - 0.5) * 2.0
    dy_n = (gy / (py1 - py0) - 0.5) * 2.0
    edge_shallow = np.clip(np.maximum(np.abs(dx_n), np.abs(dy_n)), 0.0, 1.0)
    r_ch = np.clip(0.10 + 0.14 * edge_shallow + caustic_hi - tile_grid, 0.0, 1.0)
    g_ch = np.clip(0.66 + 0.12 * edge_shallow + caustic_hi * 0.95 - tile_grid, 0.0, 1.0)
    b_ch = np.clip(0.76 + 0.08 * edge_shallow + caustic_hi * 0.85 - tile_grid * 0.5, 0.0, 1.0)
    canvas[py0:py1, px0:px1, 0] = r_ch
    canvas[py0:py1, px0:px1, 1] = g_ch
    canvas[py0:py1, px0:px1, 2] = b_ch
    canvas[py0:py1, px0:px1, 3] = 1.0

    # Flip vertical pour Blender (y=0 en bas)
    bottom_up = canvas[::-1].copy()
    img = bpy.data.images.new("hotel2fev_atlas", width=size, height=size, alpha=False)
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(bottom_up.ravel())
    img.pack()
    return img


def load_packed_image(filename: str, non_color: bool = False, max_size: Optional[int] = None) -> bpy.types.Image:
    path = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(path, check_existing=True)
    if max_size is not None and (img.size[0] > max_size or img.size[1] > max_size):
        img.scale(max_size, max_size)
    img.colorspace_settings.name = "Non-Color" if non_color else "sRGB"
    try:
        img.pack()
    except RuntimeError:
        pass
    return img


def make_textured_material(
    name: str,
    diff_img: bpy.types.Image,
    nor_img: Optional[bpy.types.Image] = None,
    nor_strength: float = 0.35,
    metallic: float = 0.0,
    roughness: float = 0.55,
    coat: float = 0.0,
    coat_roughness: float = 0.08,
    emis_img: Optional[bpy.types.Image] = None,
    emis_strength: float = 0.0,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")

    tex_diff = nt.nodes.new("ShaderNodeTexImage")
    tex_diff.image = diff_img
    nt.links.new(tex_diff.outputs["Color"], bsdf.inputs["Base Color"])

    if nor_img is not None:
        tex_nor = nt.nodes.new("ShaderNodeTexImage")
        tex_nor.image = nor_img
        nor_map = nt.nodes.new("ShaderNodeNormalMap")
        nor_map.inputs["Strength"].default_value = nor_strength
        nt.links.new(tex_nor.outputs["Color"], nor_map.inputs["Color"])
        nt.links.new(nor_map.outputs["Normal"], bsdf.inputs["Normal"])

    if emis_img is not None and emis_strength > 0.0:
        tex_emis = nt.nodes.new("ShaderNodeTexImage")
        tex_emis.image = emis_img
        nt.links.new(tex_emis.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emis_strength

    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Coat Weight" in bsdf.inputs and coat > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    return mat


# ---------------------------------------------------------------------------
# Helpers BMesh architecturaux
# ---------------------------------------------------------------------------

def append_bm(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
    vmap = [dst.verts.new(v.co) for v in src.verts]
    src_uv = src.loops.layers.uv.active
    dst_uv = dst.loops.layers.uv.verify() if src_uv is not None else None
    for f in src.faces:
        try:
            nf = dst.faces.new([vmap[v.index] for v in f.verts])
            nf.smooth = f.smooth
            if src_uv is not None and dst_uv is not None:
                for sl, dl in zip(f.loops, nf.loops):
                    dl[dst_uv].uv = sl[src_uv].uv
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


def add_cyl(
    bm: bmesh.types.BMesh,
    r1: float,
    r2: float,
    depth: float,
    center: Tuple[float, float, float],
    segs: int = 12,
    rot_deg: Tuple[float, float, float] = (0.0, 0.0, 0.0),
    smooth: bool = True,
) -> None:
    tmp = make_cylinder_bm(r1, r2, depth, segs=segs, center=center, rot_deg=rot_deg, cap_ends=True)
    for f in tmp.faces:
        f.smooth = smooth
    append_bm(bm, tmp)


def add_uv_quad(
    bm: bmesh.types.BMesh,
    p0: Tuple[float, float, float],
    p1: Tuple[float, float, float],
    p2: Tuple[float, float, float],
    p3: Tuple[float, float, float],
    u0: float = 0.0,
    v0: float = 0.0,
    u1: float = 1.0,
    v1: float = 1.0,
) -> None:
    """Crée un quad avec UVs explicites exacts : p0=(u0,v0), p1=(u1,v0), p2=(u1,v1), p3=(u0,v1)."""
    uv_layer = bm.loops.layers.uv.verify()
    verts = [bm.verts.new(Vector(p)) for p in (p0, p1, p2, p3)]
    try:
        f = bm.faces.new(verts)
        uvs = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
        for loop, uv in zip(f.loops, uvs):
            loop[uv_layer].uv = uv
    except ValueError:
        pass


def make_mesh_obj(
    name: str,
    bm: bmesh.types.BMesh,
    mat: bpy.types.Material,
    uv_scale: Optional[float] = 0.14,
    smooth: bool = False,
    recalc_normals: bool = True,
) -> bpy.types.Object:
    if recalc_normals and len(bm.faces) > 0:
        bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    if uv_scale is not None:
        box_uv_project(bm, scale=uv_scale)
    if smooth:
        for f in bm.faces:
            f.smooth = True
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    return obj


# ---------------------------------------------------------------------------
# Éléments architecturaux détaillés (Voitures, Palmiers, Transats, Fontaines)
# ---------------------------------------------------------------------------

def add_stylized_car(
    bm_body: bmesh.types.BMesh,
    bm_glass: bmesh.types.BMesh,
    bm_tire: bmesh.types.BMesh,
    bm_trim: bmesh.types.BMesh,
    pos: Tuple[float, float, float],
    yaw_deg: float,
    length: float = 4.35,
    width: float = 1.82,
    height: float = 1.42,
) -> None:
    """Voiture low-poly élégante et lisible (~84 tris) posée sur pos.z."""
    rot = Matrix.Translation(Vector(pos)) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z")

    def xform_box(dst: bmesh.types.BMesh, sz: Tuple[float, float, float], ctr: Tuple[float, float, float]) -> None:
        tmp = make_box_bm(sz, ctr)
        bmesh.ops.transform(tmp, matrix=rot, verts=tmp.verts)
        append_bm(dst, tmp)

    # Bas de caisse + capot/coffre
    xform_box(bm_body, (width, length, height * 0.42), (0.0, 0.0, 0.24 + height * 0.21))
    # Habitacle fuselé (toit légèrement plus étroit)
    cab_bm = bmesh.new()
    hw_b, hl_b = width * 0.46, length * 0.29
    hw_t, hl_t = width * 0.39, length * 0.20
    z0, z1 = 0.24 + height * 0.40, 0.24 + height * 0.84
    cy = 0.14  # habitacle légèrement reculé (capot plus long à l'avant -Y)
    vb = [
        cab_bm.verts.new(Vector((-hw_b, cy - hl_b, z0))),
        cab_bm.verts.new(Vector((hw_b, cy - hl_b, z0))),
        cab_bm.verts.new(Vector((hw_b, cy + hl_b, z0))),
        cab_bm.verts.new(Vector((-hw_b, cy + hl_b, z0))),
    ]
    vt = [
        cab_bm.verts.new(Vector((-hw_t, cy - hl_t, z1))),
        cab_bm.verts.new(Vector((hw_t, cy - hl_t, z1))),
        cab_bm.verts.new(Vector((hw_t, cy + hl_t, z1))),
        cab_bm.verts.new(Vector((-hw_t, cy + hl_t, z1))),
    ]
    cab_bm.faces.new(vt)
    for i in range(4):
        j = (i + 1) % 4
        cab_bm.faces.new((vb[i], vb[j], vt[j], vt[i]))
    bmesh.ops.transform(cab_bm, matrix=rot, verts=cab_bm.verts)
    append_bm(bm_body, cab_bm)

    # Bande vitrée latérale + pare-brise / lunette
    xform_box(bm_glass, (width * 0.86, length * 0.49, height * 0.30), (0.0, cy, z0 + (z1 - z0) * 0.46))

    # Pare-chocs / calandre
    xform_box(bm_trim, (width * 0.94, length * 1.02, 0.18), (0.0, 0.0, 0.28))

    # 4 roues (cylindres low-poly 8 segs)
    wheel_r = 0.31
    for wx in (-width * 0.46, width * 0.46):
        for wy in (-length * 0.30, length * 0.30):
            tmp = make_cylinder_bm(wheel_r, wheel_r, 0.22, segs=8, center=(wx, wy, wheel_r), rot_deg=(0.0, 90.0, 0.0))
            bmesh.ops.transform(tmp, matrix=rot, verts=tmp.verts)
            append_bm(bm_tire, tmp)


def add_palm_tree(
    bm_trunk: bmesh.types.BMesh,
    bm_foliage: bmesh.types.BMesh,
    base_xy: Tuple[float, float],
    base_z: float,
    height: float = 9.0,
    lean_deg: float = 6.0,
    yaw_deg: float = 0.0,
) -> None:
    """Palmier royal / cocotier sculpté low-poly (~140 tris) à silhouette tropicale élégante."""
    bx, by = base_xy
    yaw = math.radians(yaw_deg)
    lean = math.radians(lean_deg)
    dx_dir = math.cos(yaw)
    dy_dir = math.sin(yaw)

    # Tronc légèrement courbé en 5 sections octogonales
    segs_ring = 6
    n_steps = 5
    rings: List[List[bmesh.types.BMVert]] = []
    top_pt = Vector((bx, by, base_z))
    for i in range(n_steps + 1):
        t = i / n_steps
        curve = (t * t) * math.sin(lean) * height * 0.65
        cx = bx + dx_dir * curve
        cy = by + dy_dir * curve
        cz = base_z + height * t
        rad = 0.28 * (1.0 - 0.50 * t)
        if i == 0:
            rad *= 1.25  # collet racinaire
        ring = []
        for s in range(segs_ring):
            a = 2.0 * math.pi * s / segs_ring
            ring.append(bm_trunk.verts.new(Vector((cx + math.cos(a) * rad, cy + math.sin(a) * rad, cz))))
        rings.append(ring)
        if i == n_steps:
            top_pt = Vector((cx, cy, cz))

    for i in range(n_steps):
        r0, r1 = rings[i], rings[i + 1]
        for s in range(segs_ring):
            ns = (s + 1) % segs_ring
            bm_trunk.faces.new((r0[s], r0[ns], r1[ns], r1[s]))
    bm_trunk.faces.new(rings[-1])

    # Couronne de 9 palmes arquées (2 niveaux : 6 basses + 3 hautes)
    crown_layers = [
        (6, 0.0, 2.75, 0.68, 0.42, -0.58),
        (4, math.pi / 4.0, 2.10, 0.56, 0.85, -0.15),
    ]
    for count, phase, f_len, f_w, lift_mid, drop_tip in crown_layers:
        for k in range(count):
            ang = yaw + phase + (2.0 * math.pi * k) / count
            ca, sa = math.cos(ang), math.sin(ang)
            tx, ty = -sa, ca  # vecteur largeur palme

            p0 = top_pt + Vector((0.0, 0.0, -0.12))
            p1 = top_pt + Vector((ca * f_len * 0.38, sa * f_len * 0.38, lift_mid))
            p2 = top_pt + Vector((ca * f_len * 0.76, sa * f_len * 0.76, lift_mid * 0.45))
            p3 = top_pt + Vector((ca * f_len, sa * f_len, drop_tip))

            w1 = f_w * 0.52
            w2 = f_w * 0.38
            drop_edge = 0.24  # pliure en V inversé typique d'une palme

            v0 = bm_foliage.verts.new(p0)
            v1_c = bm_foliage.verts.new(p1)
            v1_l = bm_foliage.verts.new(p1 + Vector((tx * w1, ty * w1, -drop_edge)))
            v1_r = bm_foliage.verts.new(p1 - Vector((tx * w1, ty * w1, -drop_edge)))

            v2_c = bm_foliage.verts.new(p2)
            v2_l = bm_foliage.verts.new(p2 + Vector((tx * w2, ty * w2, -drop_edge * 0.85)))
            v2_r = bm_foliage.verts.new(p2 - Vector((tx * w2, ty * w2, -drop_edge * 0.85)))
            v3 = bm_foliage.verts.new(p3)

            # Face supérieure (matériau foliage double-sided -> visible dessous sans z-fighting ni surcoût tris)
            quads = [
                (v0, v1_l, v2_l, v1_c),
                (v0, v1_c, v2_r, v1_r),
                (v1_c, v2_l, v3, v2_c),
                (v1_c, v2_c, v3, v2_r),
            ]
            for q in quads:
                try:
                    bm_foliage.faces.new(q)
                except ValueError:
                    pass


def add_lounger(
    bm_frame: bmesh.types.BMesh,
    bm_cushion: bmesh.types.BMesh,
    pos: Tuple[float, float, float],
    yaw_deg: float = 0.0,
) -> None:
    """Transat moderne de piscine (cadre bois/métal + matelas crème incliné)."""
    rot = Matrix.Translation(Vector(pos)) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z")

    def xform(dst: bmesh.types.BMesh, sz: Tuple[float, float, float], ctr: Tuple[float, float, float], rdeg: Tuple[float, float, float] = (0.0, 0.0, 0.0)) -> None:
        tmp = make_box_bm(sz, ctr, rdeg)
        bmesh.ops.transform(tmp, matrix=rot, verts=tmp.verts)
        append_bm(dst, tmp)

    xform(bm_frame, (0.76, 1.95, 0.14), (0.0, 0.0, 0.20))
    xform(bm_cushion, (0.68, 1.32, 0.10), (0.0, -0.26, 0.30))
    xform(bm_cushion, (0.68, 0.62, 0.10), (0.0, 0.62, 0.44), rdeg=(28.0, 0.0, 0.0))


def add_parasol(
    bm_pole: bmesh.types.BMesh,
    bm_canopy: bmesh.types.BMesh,
    pos: Tuple[float, float, float],
    radius: float = 1.45,
    height: float = 2.45,
) -> None:
    px, py, pz = pos
    add_cyl(bm_pole, 0.045, 0.045, height, (px, py, pz + height * 0.5), segs=6, smooth=False)
    # Toile octogonale conique + sous-face fermée
    segs = 8
    top_v = bm_canopy.verts.new(Vector((px, py, pz + height + 0.32)))
    bot_v = bm_canopy.verts.new(Vector((px, py, pz + height + 0.14)))
    rim_v = [
        bm_canopy.verts.new(
            Vector((px + math.cos(2.0 * math.pi * i / segs) * radius, py + math.sin(2.0 * math.pi * i / segs) * radius, pz + height - 0.18))
        )
        for i in range(segs)
    ]
    for i in range(segs):
        j = (i + 1) % segs
        bm_canopy.faces.new((top_v, rim_v[i], rim_v[j]))
        bm_canopy.faces.new((bot_v, rim_v[j], rim_v[i]))


def add_fountain_basin(
    bm_stone: bmesh.types.BMesh,
    bm_water: bmesh.types.BMesh,
    bm_jets: bmesh.types.BMesh,
    center_xy: Tuple[float, float],
    base_z: float,
    rx: float = 4.1,
    ry: float = 1.75,
) -> None:
    """Bassin fontaine ovale en pierre travertin + eau turquoise + jets d'eau blancs."""
    cx, cy = center_xy
    segs = 18
    rim_w = 0.42
    wall_h = 0.58
    water_z = base_z + 0.44

    # Paroi extérieure + margelle + cuve intérieure
    outer_b, outer_t, inner_t, inner_b = [], [], [], []
    for i in range(segs):
        a = 2.0 * math.pi * i / segs
        ca, sa = math.cos(a), math.sin(a)
        outer_b.append(bm_stone.verts.new(Vector((cx + ca * rx, cy + sa * ry, base_z))))
        outer_t.append(bm_stone.verts.new(Vector((cx + ca * rx, cy + sa * ry, base_z + wall_h))))
        inner_t.append(bm_stone.verts.new(Vector((cx + ca * (rx - rim_w), cy + sa * (ry - rim_w), base_z + wall_h))))
        inner_b.append(bm_stone.verts.new(Vector((cx + ca * (rx - rim_w), cy + sa * (ry - rim_w), base_z + 0.14))))
    for i in range(segs):
        j = (i + 1) % segs
        bm_stone.faces.new((outer_b[i], outer_b[j], outer_t[j], outer_t[i]))
        bm_stone.faces.new((outer_t[i], outer_t[j], inner_t[j], inner_t[i]))
        bm_stone.faces.new((inner_t[i], inner_t[j], inner_b[j], inner_b[i]))

    # Surface eau turquoise
    w_ring = [
        bm_water.verts.new(Vector((cx + math.cos(2.0 * math.pi * i / segs) * (rx - rim_w + 0.04), cy + math.sin(2.0 * math.pi * i / segs) * (ry - rim_w + 0.04), water_z)))
        for i in range(segs)
    ]
    bm_water.faces.new(w_ring)

    # 3 jets d'eau verticaux blancs + gerbe centrale évasée
    for jx, jh, jr in [(-1.55, 1.85, 0.10), (0.0, 2.75, 0.14), (1.55, 1.85, 0.10)]:
        add_cyl(bm_jets, jr * 0.45, jr * 1.45, jh, (cx + jx, cy, water_z + jh * 0.5), segs=6, smooth=True)
        # Couronne d'écume à la base du jet
        add_cyl(bm_jets, jr * 2.8, jr * 2.2, 0.09, (cx + jx, cy, water_z + 0.04), segs=8, smooth=True)


def add_shrub_cluster(
    bm_foliage: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    scale_xyz: Tuple[float, float, float] = (1.1, 1.1, 0.75),
) -> None:
    tmp = bmesh.new()
    bmesh.ops.create_icosphere(tmp, subdivisions=1, radius=1.0)
    sx, sy, sz = scale_xyz
    cx, cy, cz = center
    mat = Matrix.Translation(Vector((cx, cy, cz + sz * 0.78))) @ Matrix.Diagonal((sx, sy, sz * 0.78, 1.0))
    bmesh.ops.transform(tmp, matrix=mat, verts=tmp.verts)
    for f in tmp.faces:
        f.smooth = True
    append_bm(bm_foliage, tmp)


# ---------------------------------------------------------------------------
# Construction complète du diorama Hôtel 2 Février
# ---------------------------------------------------------------------------

def build_hotel_2_fevrier(out_glb: str) -> Dict[str, object]:
    clear_scene()

    # Chargement des textures photo Nano Banana (diffuses 512px nettes, normal/emis 256px optimisées)
    img_trav_diff = load_packed_image("travertine_stone_diff.png", non_color=False, max_size=512)
    img_trav_nor = load_packed_image("travertine_stone_nor.png", non_color=True, max_size=256)
    img_curt_diff = load_packed_image("hotel2fev_curtain_diff.png", non_color=False, max_size=512)
    img_curt_nor = load_packed_image("hotel2fev_curtain_nor.png", non_color=True, max_size=256)
    img_curt_emis = load_packed_image("hotel2fev_curtain_emis.png", non_color=False, max_size=256)
    img_atlas = create_hotel_atlas_image(img_trav_diff)

    # Palette de matériaux optimisée (respect exact des conventions LandmarksBuilder.ts)
    mat_travertine = make_textured_material(
        "travertine_stone",
        img_trav_diff,
        nor_img=img_trav_nor,
        nor_strength=0.32,
        metallic=0.0,
        roughness=0.64,
    )
    # glass_tint SANS émission pour déclencher la branche glossy envMap dans LandmarksBuilder.ts !
    mat_glass_tint = make_textured_material(
        "glass_tint",
        img_curt_diff,
        nor_img=img_curt_nor,
        nor_strength=0.22,
        metallic=0.45,
        roughness=0.14,
        coat=0.75,
        coat_roughness=0.06,
    )
    # window_emissive avec la carte lumineuse des fenêtres + bandeau nuit
    mat_window_emissive = make_textured_material(
        "window_emissive",
        img_curt_diff,
        metallic=0.25,
        roughness=0.18,
        emis_img=img_curt_emis,
        emis_strength=0.38,
    )
    # Verrière lobby / garde-corps vitrés / atrium incliné
    mat_atrium_glass = make_material(
        "atrium_glass",
        (0.11, 0.24, 0.36),
        metallic=0.52,
        roughness=0.10,
        coat=0.90,
        coat_roughness=0.04,
    )
    # Éclairage chaleureux du hall VIP & baies d'entrée (nom contient emissive -> nuit auto !)
    mat_lobby_emissive = make_material(
        "lobby_window_emissive",
        (0.92, 0.80, 0.56),
        metallic=0.10,
        roughness=0.20,
        emission=(1.0, 0.84, 0.50),
        emission_strength=0.55,
    )
    # Atlas lettrage HÔTEL 2 FÉVRIER + Drapeau Togo + Eau piscine mosaïque
    mat_atlas = make_textured_material(
        "hotel2fev_atlas",
        img_atlas,
        metallic=0.04,
        roughness=0.36,
    )
    mat_pool_water = make_textured_material(
        "pool_water_atlas",
        img_atlas,
        metallic=0.10,
        roughness=0.08,
        coat=0.95,
        coat_roughness=0.03,
    )

    mat_mullion = make_material("dark_mullion", (0.10, 0.13, 0.17), metallic=0.65, roughness=0.32)
    mat_roof = make_material("concrete_roof", (0.62, 0.61, 0.58), metallic=0.0, roughness=0.86)
    mat_hvac = make_material("hvac_metal", (0.72, 0.74, 0.77), metallic=0.58, roughness=0.36)
    mat_asphalt = make_material("asphalt_road", (0.16, 0.17, 0.19), metallic=0.0, roughness=0.86)
    mat_white = make_material("white_accent", (0.94, 0.95, 0.97), metallic=0.05, roughness=0.34)
    mat_water = make_material("fountain_water", (0.09, 0.66, 0.75), metallic=0.08, roughness=0.06, coat=0.95, coat_roughness=0.03)
    mat_lawn = make_material("lawn_olive", (0.19, 0.34, 0.12), metallic=0.0, roughness=0.88)
    mat_foliage = make_material("tropical_foliage", (0.11, 0.27, 0.09), metallic=0.0, roughness=0.76)
    mat_foliage.use_backface_culling = False
    mat_trunk = make_material("palm_trunk", (0.36, 0.27, 0.19), metallic=0.0, roughness=0.90)
    mat_wood = make_material("pergola_wood", (0.38, 0.23, 0.13), metallic=0.0, roughness=0.70)
    mat_cream = make_material("sunbed_cream", (0.89, 0.84, 0.74), metallic=0.0, roughness=0.78)
    mat_tire = make_material("car_tire", (0.05, 0.05, 0.06), metallic=0.0, roughness=0.88)
    car_mats = [
        make_material("car_white", (0.90, 0.91, 0.93), metallic=0.25, roughness=0.22, coat=0.8),
        make_material("car_silver", (0.62, 0.65, 0.69), metallic=0.45, roughness=0.22, coat=0.8),
        make_material("car_charcoal", (0.13, 0.15, 0.18), metallic=0.38, roughness=0.24, coat=0.8),
        make_material("car_navy", (0.09, 0.16, 0.30), metallic=0.35, roughness=0.24, coat=0.8),
        make_material("car_burgundy", (0.44, 0.09, 0.11), metallic=0.32, roughness=0.24, coat=0.8),
    ]

    # BMesh par matériau (fusion propre en un seul mesh multi-matériaux à la fin -> minimum de draw calls !)
    bm_trav = bmesh.new()
    bm_glass_uv = bmesh.new()      # UVs explicites pour mur-rideau tour
    bm_win_emis_uv = bmesh.new()   # UVs explicites pour bandes fenêtres nuit
    bm_atrium = bmesh.new()
    bm_lobby = bmesh.new()
    bm_atlas_uv = bmesh.new()      # UVs explicites : signe Hôtel 2 Février + Drapeau Togo
    bm_pool_uv = bmesh.new()       # UVs explicites : surface eau piscine mosaïque
    bm_mullion = bmesh.new()
    bm_roof = bmesh.new()
    bm_hvac = bmesh.new()
    bm_asphalt = bmesh.new()
    bm_white = bmesh.new()
    bm_water = bmesh.new()
    bm_lawn = bmesh.new()
    bm_foliage = bmesh.new()
    bm_trunk = bmesh.new()
    bm_wood = bmesh.new()
    bm_cream = bmesh.new()
    bm_tire = bmesh.new()
    bm_cars = [bmesh.new() for _ in car_mats]

    # =========================================================================
    # 0. SOCLE & AMÉNAGEMENT SITE (X in [-43.5, +43.5], Y in [-39.5, +41.5])
    # =========================================================================
    base_h = 0.24
    # Bordure périmétrique travertin/béton propre posée à z = 0.0
    add_box(bm_roof, (87.0, 81.0, base_h), (0.0, 1.0, base_h * 0.5))
    # Grande pelouse verte de base
    add_box(bm_lawn, (84.4, 78.4, 0.08), (0.0, 1.0, base_h + 0.04))
    z_ground = base_h + 0.08  # 0.32 m

    # Voies d'accès parking périphériques + parvis en asphalte
    # Bande de roulement avant (-Y)
    add_box(bm_asphalt, (83.6, 8.2, 0.05), (0.0, -34.2, z_ground + 0.025))
    # Allée parking Ouest (-X) et Est (+X)
    add_box(bm_asphalt, (11.2, 46.0, 0.05), (-36.0, -8.5, z_ground + 0.025))
    add_box(bm_asphalt, (11.2, 46.0, 0.05), (36.0, -8.5, z_ground + 0.025))
    # Boucle VIP centrale devant la porte-cochère (-Y)
    add_box(bm_asphalt, (36.0, 14.5, 0.05), (0.0, -23.0, z_ground + 0.025))
    # Îlot paysager ovale central entre la voie avant et la porte-cochère
    add_box(bm_trav, (24.0, 6.2, 0.16), (0.0, -30.5, z_ground + 0.08))
    add_box(bm_lawn, (23.0, 5.2, 0.08), (0.0, -30.5, z_ground + 0.18))
    # Îlots verts flanquant l'entrée VIP
    add_box(bm_trav, (13.5, 11.0, 0.16), (-23.0, -23.5, z_ground + 0.08))
    add_box(bm_lawn, (12.6, 10.1, 0.08), (-23.0, -23.5, z_ground + 0.18))
    add_box(bm_trav, (13.5, 11.0, 0.16), (23.0, -23.5, z_ground + 0.08))
    add_box(bm_lawn, (12.6, 10.1, 0.08), (23.0, -23.5, z_ground + 0.18))

    # Marquages blancs au sol (places de parking + axe chaussée avant)
    for lx in range(-36, 40, 8):
        add_box(bm_white, (3.2, 0.22, 0.02), (float(lx), -34.2, z_ground + 0.055))
    for py in (-24.5, -21.0, -17.5, -14.0, -10.5, -7.0):
        add_box(bm_white, (4.8, 0.14, 0.02), (-38.8, py, z_ground + 0.055))
        add_box(bm_white, (4.8, 0.14, 0.02), (38.8, py, z_ground + 0.055))

    # Murets bas et piliers de clôture périmétrique avant & côtés (comme l'image de référence)
    # Ouverture centrale au niveau du portail VIP (x in [-11, +11])
    for side in (-1, 1):
        add_box(bm_trav, (30.5, 0.45, 0.85), (side * 26.25, -38.6, z_ground + 0.425))
        for px_p in range(11, 42, 6):
            add_box(bm_trav, (0.72, 0.72, 1.35), (side * float(px_p), -38.6, z_ground + 0.675))
        # Muret latéral
        add_box(bm_trav, (0.45, 76.0, 0.90), (side * 42.1, 1.0, z_ground + 0.45))
    # Muret arrière piscine
    add_box(bm_trav, (84.2, 0.45, 1.15), (0.0, 40.1, z_ground + 0.575))
    # 2 portiques d'accueil bas au milieu de l'entrée avant
    for gx in (-6.5, 6.5):
        add_box(bm_trav, (3.2, 0.75, 1.55), (gx, -37.9, z_ground + 0.775))

    # =========================================================================
    # 1. TOUR PRINCIPALE (H = 98 m, L = 34 m, P = 18 m, centrée en X=0, Y=2.0)
    # =========================================================================
    ty_c = 2.0
    tw = 34.0   # X in [-17, +17]
    td = 18.0   # Y in [-7, +11]
    th = 98.0   # Z in [0.32, 98.0]
    y_front = ty_c - td * 0.5  # -7.0
    y_back = ty_c + td * 0.5   # +11.0
    pier_w = 4.6               # 2 grands piliers/ailes travertin latéraux
    glass_hw = tw * 0.5 - pier_w  # 12.4 m (mur-rideau central L = 24.8 m)
    z_tower_base = 11.0        # émerge au-dessus du podium (et noyau intérieur descend à z_ground)

    # Noyau central sombre interne (évite tout jour parasite)
    add_box(bm_mullion, (tw - 0.9, td - 0.9, th - z_ground), (0.0, ty_c, (th + z_ground) * 0.5))

    # 2 Grandes ailes/piliers latéraux en pierre travertin gris-crème (en relief de +0.55 m devant le verre !)
    # Chaque aile est un U/double pilier encadrant la bande vitrée latérale (signature exacte de l'image 1)
    for side in (-1, 1):
        # Pilier d'angle avant
        add_box(bm_trav, (pier_w, 5.2, th - z_ground), (side * (tw * 0.5 - pier_w * 0.5), y_front + 2.35, (th + z_ground) * 0.5))
        # Pilier d'angle arrière
        add_box(bm_trav, (pier_w, 5.2, th - z_ground), (side * (tw * 0.5 - pier_w * 0.5), y_back - 2.35, (th + z_ground) * 0.5))
        # Linteau travertin sommital reliant les 2 piliers latéraux
        add_box(bm_trav, (pier_w + 0.1, td + 0.5, 3.4), (side * (tw * 0.5 - pier_w * 0.5), ty_c, th - 1.7))

    # Bandeau acrotère travertin couronnant le haut des façades avant & arrière
    add_box(bm_trav, (tw + 0.2, 1.4, 2.6), (0.0, y_front + 0.4, th - 1.3))
    add_box(bm_trav, (tw + 0.2, 1.4, 2.6), (0.0, y_back - 0.4, th - 1.3))

    # Murs-rideaux vitrés centraux avant (-Y) & arrière (+Y) — UVs calibrés (4x8 répétitions -> 24+ étages nets)
    z_g0 = z_tower_base + 2.2
    z_g1 = th - 2.4
    # Avant (-Y, normale vers -Y)
    add_uv_quad(
        bm_glass_uv,
        (-glass_hw, y_front + 0.15, z_g0),
        (glass_hw, y_front + 0.15, z_g0),
        (glass_hw, y_front + 0.15, z_g1),
        (-glass_hw, y_front + 0.15, z_g1),
        u0=0.0, v0=0.0, u1=3.5, v1=4.5,
    )
    # Arrière (+Y, normale vers +Y)
    add_uv_quad(
        bm_glass_uv,
        (glass_hw, y_back - 0.15, z_g0),
        (-glass_hw, y_back - 0.15, z_g0),
        (-glass_hw, y_back - 0.15, z_g1),
        (glass_hw, y_back - 0.15, z_g1),
        u0=0.0, v0=0.0, u1=3.5, v1=4.5,
    )
    # Bandes vitrées latérales encastrées (-X et +X, entre les 2 piliers travertin)
    y_side0, y_side1 = y_front + 4.9, y_back - 4.9
    add_uv_quad(
        bm_glass_uv,
        (-tw * 0.5 + 0.55, y_side1, z_g0),
        (-tw * 0.5 + 0.55, y_side0, z_g0),
        (-tw * 0.5 + 0.55, y_side0, z_g1),
        (-tw * 0.5 + 0.55, y_side1, z_g1),
        u0=0.0, v0=0.0, u1=1.2, v1=4.5,
    )
    add_uv_quad(
        bm_glass_uv,
        (tw * 0.5 - 0.55, y_side0, z_g0),
        (tw * 0.5 - 0.55, y_side1, z_g0),
        (tw * 0.5 - 0.55, y_side1, z_g1),
        (tw * 0.5 - 0.55, y_side0, z_g1),
        u0=0.0, v0=0.0, u1=1.2, v1=4.5,
    )

    # Bandeaux fenêtres nocturnes discrets (window_emissive) superposés sur quelques travées / niveaux clés
    # Placés à 0.04 m devant le mur-rideau uniquement sur 2 bandes verticales discrètes + façade latérale
    for z_band in (28.0, 44.0, 62.0, 78.0):
        bh = 5.4
        add_uv_quad(
            bm_win_emis_uv,
            (-glass_hw + 0.4, y_front + 0.11, z_band),
            (glass_hw - 0.4, y_front + 0.11, z_band),
            (glass_hw - 0.4, y_front + 0.11, z_band + bh),
            (-glass_hw + 0.4, y_front + 0.11, z_band + bh),
            u0=0.0, v0=0.0, u1=3.0, v1=0.5,
        )
        add_uv_quad(
            bm_win_emis_uv,
            (glass_hw - 0.4, y_back - 0.11, z_band),
            (-glass_hw + 0.4, y_back - 0.11, z_band),
            (-glass_hw + 0.4, y_back - 0.11, z_band + bh),
            (glass_hw - 0.4, y_back - 0.11, z_band + bh),
            u0=0.0, v0=0.0, u1=3.0, v1=0.5,
        )

    # Meneaux métalliques verticaux 3D saillants sur le mur-rideau avant & arrière (relief architectural net !)
    n_mullions = 9
    for i in range(n_mullions + 1):
        mx = -glass_hw + (2.0 * glass_hw * i) / n_mullions
        add_box(bm_mullion, (0.24, 0.36, z_g1 - z_g0), (mx, y_front + 0.05, (z_g0 + z_g1) * 0.5))
        add_box(bm_mullion, (0.24, 0.36, z_g1 - z_g0), (mx, y_back - 0.05, (z_g0 + z_g1) * 0.5))
    # Traverses horizontales majeures (tous les 3 étages pour le rythme sans surcharger en tris)
    for k in range(1, 9):
        mz = z_g0 + ((z_g1 - z_g0) * k) / 9.0
        add_box(bm_mullion, (2.0 * glass_hw, 0.28, 0.24), (0.0, y_front + 0.06, mz))
        add_box(bm_mullion, (2.0 * glass_hw, 0.28, 0.24), (0.0, y_back - 0.06, mz))

    # LETTRAGE VERTICAL "HÔTEL 2 FÉVRIER" sur le pilier travertin avant-gauche (-X face -Y)
    # Panneau travertin très légèrement en relief (0.08 m) portant la texture haute netteté de l'atlas
    sign_x0 = -tw * 0.5 + 0.35
    sign_x1 = -glass_hw - 0.35
    sign_y = y_front - 0.32
    sign_z0 = 58.0
    sign_z1 = 94.5
    add_box(bm_trav, (sign_x1 - sign_x0 + 0.14, 0.14, sign_z1 - sign_z0 + 0.2), ((sign_x0 + sign_x1) * 0.5, sign_y + 0.08, (sign_z0 + sign_z1) * 0.5))
    add_uv_quad(
        bm_atlas_uv,
        (sign_x0, sign_y, sign_z0),
        (sign_x1, sign_y, sign_z0),
        (sign_x1, sign_y, sign_z1),
        (sign_x0, sign_y, sign_z1),
        u0=0.02, v0=0.01, u1=0.46, v1=0.99,
    )

    # =========================================================================
    # 1B. TOIT TECHNIQUE DÉTAILLÉ (z = 98..105 m)
    # =========================================================================
    add_box(bm_roof, (tw - 0.6, td - 0.6, 0.6), (0.0, ty_c, th - 0.3))
    # 2 édicules techniques travertin sur les ailes gauche/droite
    add_box(bm_trav, (7.2, 8.8, 2.4), (-11.6, ty_c + 1.5, th + 1.2))
    add_box(bm_trav, (7.6, 8.2, 2.2), (11.2, ty_c + 1.8, th + 1.1))
    # Local technique central machinerie ascenseurs
    add_box(bm_trav, (12.0, 6.2, 2.6), (0.0, ty_c + 2.8, th + 1.3))
    add_box(bm_roof, (11.4, 5.6, 0.25), (0.0, ty_c + 2.8, th + 2.68))

    # 6 blocs HVAC / climatiseurs industriels + ventilateurs
    hvac_positions = [(-4.8, ty_c - 3.6), (-1.4, ty_c - 3.6), (2.2, ty_c - 3.6), (5.6, ty_c - 3.6), (-4.0, ty_c + 2.8), (4.0, ty_c + 2.8)]
    for idx, (hx, hy) in enumerate(hvac_positions):
        hz_base = th if idx < 4 else th + 2.75
        add_box(bm_hvac, (2.4, 1.8, 1.25), (hx, hy, hz_base + 0.625))
        add_cyl(bm_mullion, 0.55, 0.55, 0.16, (hx, hy, hz_base + 1.30), segs=8, smooth=False)

    # 2 paraboles satellites blanches orientées
    for sx, sy, sz, syaw in [(-9.5, ty_c - 3.0, th, -35.0), (10.5, ty_c + 2.5, th + 2.2, 42.0)]:
        add_cyl(bm_mullion, 0.16, 0.14, 1.4, (sx, sy, sz + 0.7), segs=6)
        # Coupole parabolique (cône plat incliné)
        add_cyl(bm_white, 1.35, 0.22, 0.52, (sx, sy, sz + 1.65), segs=12, rot_deg=(48.0, 0.0, syaw), smooth=True)
        add_cyl(bm_mullion, 0.06, 0.06, 0.85, (sx, sy - 0.3, sz + 1.9), segs=6, rot_deg=(48.0, 0.0, syaw))

    # 3 mâts antennes télécoms fins culminant à z = 104.5..105.0 m
    for ax, ay, az0, ah in [(-11.5, ty_c - 1.5, th + 2.4, 4.6), (0.0, ty_c + 3.2, th + 2.8, 4.2), (11.5, ty_c - 1.8, th + 2.2, 4.8)]:
        add_cyl(bm_hvac, 0.12, 0.04, ah, (ax, ay, az0 + ah * 0.5), segs=6)
        # Petits dipôles / barres transversales
        add_box(bm_mullion, (1.1, 0.08, 0.08), (ax, ay, az0 + ah * 0.65))
        add_box(bm_mullion, (0.08, 1.1, 0.08), (ax, ay, az0 + ah * 0.82))

    # =========================================================================
    # 2. PODIUM 2 ÉTAGES (H = 11 m, L = 62 m, P = 32 m, centré en X=0, Y=1.0)
    # =========================================================================
    pod_w = 62.0  # X in [-31, +31]
    pod_d = 32.0  # Y in [-15, +17]
    pod_y = 1.0
    pod_y0 = pod_y - pod_d * 0.5  # -15.0
    pod_y1 = pod_y + pod_d * 0.5  # +17.0
    pod_h = 11.0

    # Rez-de-chaussée vitré en retrait (z = 0.32..4.6 m) -> effet galerie monumentale
    add_box(bm_atrium, (pod_w - 2.6, pod_d - 2.6, 4.3), (0.0, pod_y, z_ground + 2.15))
    # Bande lumineuse intérieure chaude derrière le vitrage RDC
    add_box(bm_lobby, (pod_w - 3.2, pod_d - 3.2, 3.6), (0.0, pod_y, z_ground + 2.0))
    # Dalle plancher R+1 en porte-à-faux + dalle toiture podium
    add_box(bm_trav, (pod_w, pod_d, 0.95), (0.0, pod_y, 4.9))
    add_box(bm_trav, (pod_w + 0.4, pod_d + 0.4, 1.15), (0.0, pod_y, pod_h - 0.55))
    # Dalle terrasse supérieure podium
    add_box(bm_roof, (pod_w - 1.2, pod_d - 1.2, 0.20), (0.0, pod_y, pod_h + 0.05))
    # Noyau vitré R+1 en retrait derrière les brise-soleil verticaux (z = 5.3..10.0 m)
    add_box(bm_atrium, (pod_w - 1.6, pod_d - 1.6, 4.8), (0.0, pod_y, 7.75))

    # Colonnes RDC travertin sous le porte-à-faux tout autour du podium
    for cx in range(-30, 31, 6):
        if abs(cx) < 8:
            continue  # ouverture atrium central
        add_box(bm_trav, (0.75, 0.75, 4.35), (float(cx), pod_y0 + 0.55, z_ground + 2.175))
        add_box(bm_trav, (0.75, 0.75, 4.35), (float(cx), pod_y1 - 0.55, z_ground + 2.175))
    for cy in range(-12, 16, 6):
        add_box(bm_trav, (0.75, 0.75, 4.35), (-30.45, float(cy), z_ground + 2.175))
        add_box(bm_trav, (0.75, 0.75, 4.35), (30.45, float(cy), z_ground + 2.175))

    # SIGNATURE VISUELLE DU PODIUM : Brise-soleil / lames verticales rythmées en travertin tout autour (z = 5.1..10.4 m)
    fin_h = 5.35
    fin_z = 7.75
    # Façade avant (-Y) hors zone atrium centrale (X in [-30.6..-8.6] et [+8.6..+30.6])
    for side in (-1, 1):
        for i in range(15):
            fx = side * (9.2 + i * 1.52)
            add_box(bm_trav, (0.44, 0.92, fin_h), (fx, pod_y0 + 0.12, fin_z))
    # Façade arrière (+Y, côté piscine)
    for i in range(37):
        fx = -29.8 + i * 1.655
        add_box(bm_trav, (0.44, 0.92, fin_h), (fx, pod_y1 - 0.12, fin_z))
    # Façades latérales (-X et +X)
    for side in (-1, 1):
        for i in range(18):
            fy = pod_y0 + 1.4 + i * 1.72
            add_box(bm_trav, (0.92, 0.44, fin_h), (side * (pod_w * 0.5 - 0.12), fy, fin_z))

    # Mezzanine vitrée en retrait sur le toit du podium (z = 11.0..14.4 m, encadrant le pied de la tour)
    add_box(bm_atrium, (50.0, 22.0, 3.1), (0.0, pod_y + 1.0, pod_h + 1.65))
    add_box(bm_trav, (51.4, 23.4, 0.65), (0.0, pod_y + 1.0, pod_h + 3.45))
    add_box(bm_roof, (50.2, 22.2, 0.15), (0.0, pod_y + 1.0, pod_h + 3.80))

    # Garde-corps vitrés sur la terrasse du podium (z = 11.1..12.2 m)
    add_box(bm_atrium, (22.0, 0.12, 1.05), (-19.8, pod_y0 + 0.25, pod_h + 0.62))
    add_box(bm_atrium, (22.0, 0.12, 1.05), (19.8, pod_y0 + 0.25, pod_h + 0.62))
    add_box(bm_atrium, (61.2, 0.12, 1.05), (0.0, pod_y1 - 0.25, pod_h + 0.62))
    add_box(bm_atrium, (0.12, 31.4, 1.05), (-30.65, pod_y, pod_h + 0.62))
    add_box(bm_atrium, (0.12, 31.4, 1.05), (30.65, pod_y, pod_h + 0.62))
    # Main courante métallique fine
    add_box(bm_mullion, (22.0, 0.18, 0.08), (-19.8, pod_y0 + 0.25, pod_h + 1.16))
    add_box(bm_mullion, (22.0, 0.18, 0.08), (19.8, pod_y0 + 0.25, pod_h + 1.16))
    add_box(bm_mullion, (61.2, 0.18, 0.08), (0.0, pod_y1 - 0.25, pod_h + 1.16))

    # Quelques transats élégants sur la terrasse supérieure du podium (comme sur l'image de référence)
    for tx in (-22.0, -18.5, -15.0, 15.0, 18.5, 22.0):
        add_lounger(bm_wood, bm_cream, (tx, pod_y0 + 2.7, pod_h + 0.15), yaw_deg=0.0)

    # Petit auvent latéral Ouest (accès secondaire comme sur l'image de référence)
    add_box(bm_trav, (5.2, 6.2, 0.55), (-33.2, -7.2, 4.4))
    for py_c in (-9.6, -4.8):
        add_box(bm_trav, (0.45, 0.45, 4.05), (-35.2, py_c, z_ground + 2.02))

    # =========================================================================
    # 2B. ENTRÉE VIP AVANT (-Y Blender / +Z Three.js) :
    #     Verrière d'atrium inclinée + Porte-cochère + 2 Fontaines + Drapeau Togo
    # =========================================================================
    # Grande verrière d'atrium vitrée inclinée (X in [-8.4, +8.4], Y in [-20.4, -14.5])
    atr_w = 16.8
    atr_y0, atr_y1 = -20.2, -14.6
    atr_z_front = 8.4
    atr_z_back = 13.6
    # Prisme verrière trapézoïdal
    atr_bm = bmesh.new()
    v0 = atr_bm.verts.new(Vector((-atr_w * 0.5, atr_y0, z_ground)))
    v1 = atr_bm.verts.new(Vector((atr_w * 0.5, atr_y0, z_ground)))
    v2 = atr_bm.verts.new(Vector((atr_w * 0.5, atr_y1, z_ground)))
    v3 = atr_bm.verts.new(Vector((-atr_w * 0.5, atr_y1, z_ground)))
    v4 = atr_bm.verts.new(Vector((-atr_w * 0.5, atr_y0, atr_z_front)))
    v5 = atr_bm.verts.new(Vector((atr_w * 0.5, atr_y0, atr_z_front)))
    v6 = atr_bm.verts.new(Vector((atr_w * 0.5, atr_y1, atr_z_back)))
    v7 = atr_bm.verts.new(Vector((-atr_w * 0.5, atr_y1, atr_z_back)))
    for face_vs in [
        (v0, v1, v5, v4),  # façade avant
        (v4, v5, v6, v7),  # toit incliné vitré
        (v0, v4, v7, v3),  # flanc gauche
        (v1, v2, v6, v5),  # flanc droit
    ]:
        atr_bm.faces.new(face_vs)
    append_bm(bm_atrium, atr_bm)
    # Volume lumineux intérieur hall VIP
    add_box(bm_lobby, (atr_w - 1.2, 4.4, 5.2), (0.0, -17.4, z_ground + 2.6))

    # Grille métallique 3D (chevrons & pannes) sur la verrière inclinée
    slope_len = math.hypot(atr_y1 - atr_y0, atr_z_back - atr_z_front)
    slope_ang = math.degrees(math.atan2(atr_z_back - atr_z_front, atr_y1 - atr_y0))
    for i in range(7):
        rx = -atr_w * 0.5 + (atr_w * i) / 6.0
        add_box(bm_mullion, (0.18, slope_len + 0.1, 0.22), (rx, (atr_y0 + atr_y1) * 0.5, (atr_z_front + atr_z_back) * 0.5 + 0.05), rot_deg=(slope_ang, 0.0, 0.0))
        add_box(bm_mullion, (0.18, 0.20, atr_z_front - z_ground), (rx, atr_y0 - 0.05, (z_ground + atr_z_front) * 0.5))
    for k in range(1, 4):
        t = k / 4.0
        ry = atr_y0 + (atr_y1 - atr_y0) * t
        rz = atr_z_front + (atr_z_back - atr_z_front) * t
        add_box(bm_mullion, (atr_w + 0.1, 0.18, 0.20), (0.0, ry, rz + 0.05), rot_deg=(slope_ang, 0.0, 0.0))

    # Porte-cochère couverte monumentale à colonnes travertin (X in [-7.6, +7.6], Y in [-27.6, -19.8])
    pc_y0, pc_y1 = -27.4, -19.8
    pc_yc = (pc_y0 + pc_y1) * 0.5
    add_box(bm_trav, (15.2, 7.8, 1.35), (0.0, pc_yc, 6.2))
    add_box(bm_roof, (14.4, 7.0, 0.18), (0.0, pc_yc, 6.92))
    # Sous-face lumineuse accueillante sous la porte-cochère
    add_box(bm_lobby, (11.6, 5.2, 0.10), (0.0, pc_yc, 5.48))
    # 4 piliers travertin élégants posés sur socles
    for px_c in (-6.4, 6.4):
        for py_c in (-26.4, -20.8):
            add_box(bm_trav, (0.85, 0.85, 5.45), (px_c, py_c, z_ground + 2.725))
            add_box(bm_trav, (1.15, 1.15, 0.45), (px_c, py_c, z_ground + 0.225))

    # 2 bassins fontaines turquoise symétriques avec jets d'eau blancs devant la porte-cochère !
    add_fountain_basin(bm_trav, bm_water, bm_white, (-6.2, -30.5), z_ground + 0.20, rx=4.3, ry=1.75)
    add_fountain_basin(bm_trav, bm_water, bm_white, (6.2, -30.5), z_ground + 0.20, rx=4.3, ry=1.75)

    # Mât + Drapeau du Togo flottant fièrement sur le parvis avant-droit (comme sur l'image de référence)
    flag_x, flag_y = 14.8, -31.8
    pole_h = 11.5
    add_cyl(bm_hvac, 0.11, 0.06, pole_h, (flag_x, flag_y, z_ground + pole_h * 0.5), segs=8)
    add_cyl(bm_white, 0.16, 0.16, 0.24, (flag_x, flag_y, z_ground + pole_h + 0.10), segs=8)
    # Drapeau légèrement ondulé (2 faces pour visibilité avant/arrière)
    fw_m, fh_m = 3.4, 2.1
    fz_top = z_ground + pole_h - 0.15
    fz_bot = fz_top - fh_m
    add_uv_quad(
        bm_atlas_uv,
        (flag_x + 0.08, flag_y, fz_bot),
        (flag_x + 0.08 + fw_m, flag_y + 0.35, fz_bot),
        (flag_x + 0.08 + fw_m, flag_y + 0.35, fz_top),
        (flag_x + 0.08, flag_y, fz_top),
        u0=0.52, v0=0.52, u1=0.98, v1=0.98,
    )
    add_uv_quad(
        bm_atlas_uv,
        (flag_x + 0.08 + fw_m, flag_y + 0.38, fz_bot),
        (flag_x + 0.08, flag_y + 0.03, fz_bot),
        (flag_x + 0.08, flag_y + 0.03, fz_top),
        (flag_x + 0.08 + fw_m, flag_y + 0.38, fz_top),
        u0=0.52, v0=0.52, u1=0.98, v1=0.98,
    )

    # =========================================================================
    # 3. ZONE PISCINE ARRIÈRE (+Y Blender / -Z Three.js)
    # =========================================================================
    deck_z = z_ground + 0.26  # 0.58 m
    # Grande terrasse pierre claire autour de la piscine (X in [-30, +30], Y in [17.0, 38.8])
    add_box(bm_trav, (60.0, 21.8, 0.26), (0.0, 27.9, z_ground + 0.13))

    # Grande piscine rectangulaire eau turquoise brillante (~22 m x 12 m)
    pool_w, pool_d = 22.0, 12.0
    pool_yc = 28.0
    coping_w = 0.65
    # Margelle en pierre travertin légèrement surélevée autour du bassin
    add_box(bm_trav, (pool_w + coping_w * 2, coping_w, 0.16), (0.0, pool_yc - pool_d * 0.5 - coping_w * 0.5, deck_z + 0.08))
    add_box(bm_trav, (pool_w + coping_w * 2, coping_w, 0.16), (0.0, pool_yc + pool_d * 0.5 + coping_w * 0.5, deck_z + 0.08))
    add_box(bm_trav, (coping_w, pool_d, 0.16), (-pool_w * 0.5 - coping_w * 0.5, pool_yc, deck_z + 0.08))
    add_box(bm_trav, (coping_w, pool_d, 0.16), (pool_w * 0.5 + coping_w * 0.5, pool_yc, deck_z + 0.08))

    # Surface eau piscine turquoise texturée (quart bas-droit de l'atlas)
    add_uv_quad(
        bm_pool_uv,
        (-pool_w * 0.5, pool_yc - pool_d * 0.5, deck_z + 0.06),
        (pool_w * 0.5, pool_yc - pool_d * 0.5, deck_z + 0.06),
        (pool_w * 0.5, pool_yc + pool_d * 0.5, deck_z + 0.06),
        (-pool_w * 0.5, pool_yc + pool_d * 0.5, deck_z + 0.06),
        u0=0.53, v0=0.03, u1=0.97, v1=0.47,
    )
    # Petit bassin carré spa / détente accolé à droite de la grande piscine
    add_uv_quad(
        bm_pool_uv,
        (pool_w * 0.5 + coping_w, pool_yc - 3.0, deck_z + 0.06),
        (pool_w * 0.5 + coping_w + 4.4, pool_yc - 3.0, deck_z + 0.06),
        (pool_w * 0.5 + coping_w + 4.4, pool_yc + 3.0, deck_z + 0.06),
        (pool_w * 0.5 + coping_w, pool_yc + 3.0, deck_z + 0.06),
        u0=0.53, v0=0.03, u1=0.97, v1=0.47,
    )
    add_box(bm_trav, (5.2, 0.45, 0.16), (pool_w * 0.5 + coping_w + 2.2, pool_yc - 3.22, deck_z + 0.08))
    add_box(bm_trav, (5.2, 0.45, 0.16), (pool_w * 0.5 + coping_w + 2.2, pool_yc + 3.22, deck_z + 0.08))
    add_box(bm_trav, (0.45, 6.4, 0.16), (pool_w * 0.5 + coping_w + 4.62, pool_yc, deck_z + 0.08))

    # 2 Pergolas / paillotes lounge modernes flanquant la piscine (X = -21.5 et X = +22.5)
    for pg_x, pg_y in [(-21.5, 29.0), (22.5, 31.5)]:
        pg_w, pg_d, pg_h = 8.4, 5.4, 3.2
        # Dalle bois lounge
        add_box(bm_wood, (pg_w, pg_d, 0.18), (pg_x, pg_y, deck_z + 0.09))
        # 4 poteaux bois + cadre toiture à lames
        for dx in (-pg_w * 0.45, pg_w * 0.45):
            for dy in (-pg_d * 0.44, pg_d * 0.44):
                add_box(bm_wood, (0.28, 0.28, pg_h), (pg_x + dx, pg_y + dy, deck_z + pg_h * 0.5))
        add_box(bm_wood, (pg_w + 0.5, pg_d + 0.5, 0.34), (pg_x, pg_y, deck_z + pg_h + 0.12))
        add_box(bm_cream, (pg_w - 0.6, pg_d - 0.6, 0.12), (pg_x, pg_y, deck_z + pg_h + 0.30))
        # Banquettes lounge crème + table basse sous la pergola
        add_box(bm_cream, (5.2, 1.0, 0.55), (pg_x, pg_y + 1.4, deck_z + 0.46))
        add_box(bm_cream, (1.0, 2.6, 0.55), (pg_x - 2.4, pg_y - 0.1, deck_z + 0.46))
        add_box(bm_wood, (2.4, 1.2, 0.40), (pg_x + 0.4, pg_y - 0.3, deck_z + 0.38))

    # Rangées ordonnées de transats crème + parasols beiges autour de la piscine
    for lx in (-9.0, -6.4, -3.8, -1.2, 1.4, 4.0, 6.6, 9.2):
        add_lounger(bm_wood, bm_cream, (lx, 36.2, deck_z), yaw_deg=0.0)
    for lx in (-8.5, -5.5, -2.5, 2.5, 5.5, 8.5):
        add_lounger(bm_wood, bm_cream, (lx, 19.6, deck_z), yaw_deg=180.0)
    for px_p in (-7.7, -2.5, 2.7, 7.9):
        add_parasol(bm_wood, bm_cream, (px_p, 36.4, deck_z), radius=1.45, height=2.55)
    for px_p in (-7.0, 0.0, 7.0):
        add_parasol(bm_wood, bm_cream, (px_p, 19.6, deck_z), radius=1.40, height=2.50)

    # =========================================================================
    # 4. VOITURES GARÉES (8 véhicules élégants sur parking + 1 VIP sous porte-cochère)
    # =========================================================================
    parked_cars = [
        # Sous la porte-cochère VIP (berline noire/blanche)
        ((0.0, -23.6, z_ground + 0.05), 90.0, 2),
        # Parking Ouest (-X)
        ((-38.6, -22.7, z_ground + 0.05), 90.0, 0),
        ((-38.6, -15.7, z_ground + 0.05), 90.0, 1),
        ((-38.6, -8.7, z_ground + 0.05), 90.0, 3),
        # Parking Est (+X)
        ((38.6, -22.7, z_ground + 0.05), -90.0, 4),
        ((38.6, -15.7, z_ground + 0.05), -90.0, 0),
        ((38.6, -8.7, z_ground + 0.05), -90.0, 2),
        # Voie d'approche avant
        ((-22.0, -34.2, z_ground + 0.05), 90.0, 1),
    ]
    for c_pos, c_yaw, c_idx in parked_cars:
        add_stylized_car(bm_cars[c_idx], bm_atrium, bm_tire, bm_mullion, c_pos, c_yaw)

    # =========================================================================
    # 5. PALMIERS SCULPTÉS (12 palmiers tropicaux) + BUISSONS PAYSAGERS
    # =========================================================================
    palms = [
        # Autour de la piscine arrière (+Y, strictement dans Y <= 41.5)
        (-34.5, 34.0, 9.6, 5.5, -25.0),
        (-34.5, 23.0, 8.8, 5.0, -15.0),
        (-25.5, 37.4, 9.2, 5.0, -110.0),
        (-13.5, 37.6, 8.6, 4.5, -80.0),
        (13.5, 37.6, 9.0, 5.0, -100.0),
        (26.0, 37.4, 9.5, 5.0, -60.0),
        (34.5, 29.0, 8.9, 5.5, 200.0),
        (34.5, 18.0, 8.4, 5.0, 165.0),
        # Parvis avant & jardins d'entrée (-Y)
        (-27.5, -24.0, 8.2, 5.0, 40.0),
        (-19.5, -27.2, 7.8, 5.5, 15.0),
        (20.5, -27.0, 8.0, 5.0, 155.0),
        (28.5, -23.5, 8.5, 5.5, 140.0),
    ]
    for px_t, py_t, ph_t, plean, pyaw in palms:
        add_palm_tree(bm_trunk, bm_foliage, (px_t, py_t), z_ground, height=ph_t, lean_deg=plean, yaw_deg=pyaw)

    # Massifs de buissons tropicaux le long des jardinières & clôtures
    shrubs = [
        (-22.5, -21.5, z_ground + 0.20, (2.2, 1.5, 0.95)),
        (-25.5, -25.8, z_ground + 0.20, (1.8, 1.3, 0.85)),
        (22.5, -21.5, z_ground + 0.20, (2.1, 1.5, 0.95)),
        (25.5, -25.8, z_ground + 0.20, (1.7, 1.4, 0.85)),
        (-34.0, 38.0, z_ground + 0.05, (2.4, 1.8, 1.15)),
        (34.0, 38.0, z_ground + 0.05, (2.3, 1.7, 1.10)),
        (-34.5, 12.0, z_ground + 0.05, (1.9, 2.2, 1.05)),
        (34.5, 12.0, z_ground + 0.05, (1.9, 2.2, 1.05)),
        (-13.5, -36.5, z_ground + 0.05, (1.6, 1.0, 0.70)),
        (13.5, -36.5, z_ground + 0.05, (1.6, 1.0, 0.70)),
    ]
    for sx, sy, sz, sxyz in shrubs:
        add_shrub_cluster(bm_foliage, (sx, sy, sz), sxyz)

    # =========================================================================
    # Conversion en 2 objets propres (Textured avec UVs + Solid sans TEXCOORD_0)
    # pour éviter tout surpoids de vertex attributes sur les matériaux unis !
    # =========================================================================
    textured_parts: List[bpy.types.Object] = [
        make_mesh_obj("H2F_Travertine", bm_trav, mat_travertine, uv_scale=0.14),
        make_mesh_obj("H2F_TowerGlass", bm_glass_uv, mat_glass_tint, uv_scale=None, recalc_normals=False),
        make_mesh_obj("H2F_TowerWinEmis", bm_win_emis_uv, mat_window_emissive, uv_scale=None, recalc_normals=False),
        make_mesh_obj("H2F_AtlasSignFlag", bm_atlas_uv, mat_atlas, uv_scale=None, recalc_normals=False),
        make_mesh_obj("H2F_PoolWater", bm_pool_uv, mat_pool_water, uv_scale=None, recalc_normals=False),
    ]

    solid_parts: List[bpy.types.Object] = [
        make_mesh_obj("H2F_AtriumGlass", bm_atrium, mat_atrium_glass, uv_scale=None),
        make_mesh_obj("H2F_LobbyEmis", bm_lobby, mat_lobby_emissive, uv_scale=None),
        make_mesh_obj("H2F_Mullions", bm_mullion, mat_mullion, uv_scale=None),
        make_mesh_obj("H2F_Roof", bm_roof, mat_roof, uv_scale=None),
        make_mesh_obj("H2F_HVAC", bm_hvac, mat_hvac, uv_scale=None),
        make_mesh_obj("H2F_Asphalt", bm_asphalt, mat_asphalt, uv_scale=None),
        make_mesh_obj("H2F_White", bm_white, mat_white, uv_scale=None),
        make_mesh_obj("H2F_Water", bm_water, mat_water, uv_scale=None),
        make_mesh_obj("H2F_Lawn", bm_lawn, mat_lawn, uv_scale=None),
        make_mesh_obj("H2F_Foliage", bm_foliage, mat_foliage, uv_scale=None, smooth=True),
        make_mesh_obj("H2F_Trunk", bm_trunk, mat_trunk, uv_scale=None, smooth=True),
        make_mesh_obj("H2F_Wood", bm_wood, mat_wood, uv_scale=None),
        make_mesh_obj("H2F_Cream", bm_cream, mat_cream, uv_scale=None),
        make_mesh_obj("H2F_Tires", bm_tire, mat_tire, uv_scale=None),
    ]
    for i, (cbm, cmat) in enumerate(zip(bm_cars, car_mats)):
        if len(cbm.verts) > 0:
            solid_parts.append(make_mesh_obj(f"H2F_Car_{i}", cbm, cmat, uv_scale=None))
        else:
            cbm.free()

    bake_and_join(textured_parts, "Hotel2Fevrier_Textured", origin=(0.0, 0.0, 0.0))
    bake_and_join(solid_parts, "Hotel2Fevrier_Solid", origin=(0.0, 0.0, 0.0))
    snap_scene_to_ground(0.0)

    stats = export_glb(out_glb)
    return stats


if __name__ == "__main__":
    raw_out = os.path.join(OUT_DIR, "hotel_2_fevrier.glb")
    if len(sys.argv) > 1 and "--" in sys.argv:
        idx = sys.argv.index("--")
        if idx + 1 < len(sys.argv):
            raw_out = sys.argv[idx + 1]
    res = build_hotel_2_fevrier(raw_out)
    print("HOTEL_2_FEVRIER_STATS:", json.dumps(res, ensure_ascii=False))
