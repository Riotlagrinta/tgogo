r"""
Génération architecturale haute fidélité (Blender 5.3.1) des 4 immeubles d'angle
du Carrefour de Dékon — Lomé, Togo :
  - dekon_corner_nw.glb : Angle SE (+X, -Y Blender) — Style Banque Orabank / IBank (R+3, verrière bleue, 2 Polytank, annexe tôle rouillée)
  - dekon_corner_ne.glb : Angle SO (-X, -Y Blender) — Style TECNO / SAMSUNG / TECH MOBILE à pan coupé (R+3, balcons en creux, grande enseigne bleue toit)
  - dekon_corner_sw.glb : Angle NE (+X, +Y Blender) — Style Commerces & Pharmacie R+2/R+3 + grand panneau 4x3 toit + annexe tôle & muret
  - dekon_corner_se.glb : Angle NO (-X, +Y Blender) — Style Immeuble Commercial R+3 béton patiné, télécoms/transferts, parabole + 2 Polytank + annexe tôle

Contraintes strictes par coin :
  - Empreinte : X in [-19, +19], Y_blender in [-19, +19]
  - Base : z_min = 0.0000, trottoir socle en dalles béton (h = 0.14 m)
  - Budget : <= 5 500 tris, <= 180 Ko final après gltf-transform (sans Draco/Meshopt)

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\build_dekon_corners.py -- <out_dir>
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
# Police bitmap nette 5x7 & générateur d'atlas d'enseignes + auvents (NumPy)
# ---------------------------------------------------------------------------

GLYPHS: Dict[str, List[str]] = {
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
    "P": ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
    "R": ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
    "S": ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
    "T": ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
    "U": ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
    "V": ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
    "W": ["10001", "10001", "10001", "10101", "10101", "11011", "10001"],
    "X": ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
    "Y": ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
    "0": ["01110", "10011", "10101", "10101", "11001", "10001", "01110"],
    "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
    "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
    "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
    "-": ["00000", "00000", "00000", "11111", "00000", "00000", "00000"],
    " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
}


def draw_text_centered(
    canvas: np.ndarray,
    rect: Tuple[int, int, int, int],
    text: str,
    fg: Tuple[float, float, float],
    px: int = 4,
    spacing: int = 1,
    y_offset: int = 0,
) -> None:
    """Dessine un texte centré dans rect=(x0, y0, x1, y1) sur canvas top-down."""
    x0, y0, x1, y1 = rect
    h, w, _ = canvas.shape
    total_w = max(1, (len(text) * (5 + spacing) - spacing) * px)
    total_h = 7 * px
    cx = x0 + (x1 - x0 - total_w) // 2
    cy = y0 + (y1 - y0 - total_h) // 2 + y_offset
    col = (fg[0], fg[1], fg[2], 1.0)

    for ch in text:
        g = GLYPHS.get(ch, GLYPHS[" "])
        if ch == "É":
            ay = cy - max(2, px * 2)
            for dx, dy in [(2, 1), (3, 0)]:
                ry0, ry1 = max(0, ay + dy * px), min(h, ay + (dy + 1) * px)
                rx0, rx1 = max(0, cx + dx * px), min(w, cx + (dx + 1) * px)
                if ry1 > ry0 and rx1 > rx0:
                    canvas[ry0:ry1, rx0:rx1] = col
        for r, row in enumerate(g):
            for c, bit in enumerate(row):
                if bit == "1":
                    ry0, ry1 = max(0, cy + r * px), min(h, cy + (r + 1) * px)
                    rx0, rx1 = max(0, cx + c * px), min(w, cx + (c + 1) * px)
                    if ry1 > ry0 and rx1 > rx0:
                        canvas[ry0:ry1, rx0:rx1] = col
        cx += (5 + spacing) * px


def fill_rect(
    canvas: np.ndarray,
    rect: Tuple[int, int, int, int],
    rgb: Tuple[float, float, float],
    border_rgb: Optional[Tuple[float, float, float]] = None,
    bw: int = 3,
) -> None:
    x0, y0, x1, y1 = rect
    canvas[y0:y1, x0:x1] = (rgb[0], rgb[1], rgb[2], 1.0)
    if border_rgb is not None and bw > 0:
        b = (border_rgb[0], border_rgb[1], border_rgb[2], 1.0)
        canvas[y0 : y0 + bw, x0:x1] = b
        canvas[y1 - bw : y1, x0:x1] = b
        canvas[y0:y1, x0 : x0 + bw] = b
        canvas[y0:y1, x1 - bw : x1] = b


def draw_striped_awning_band(
    canvas: np.ndarray,
    rect: Tuple[int, int, int, int],
    c1: Tuple[float, float, float],
    c2: Tuple[float, float, float],
    stripes: int = 10,
) -> None:
    x0, y0, x1, y1 = rect
    sw = max(1, (x1 - x0) // stripes)
    for i in range(stripes):
        sx0 = x0 + i * sw
        sx1 = x1 if i == stripes - 1 else min(x1, sx0 + sw)
        col = c1 if (i % 2 == 0) else c2
        canvas[y0:y1, sx0:sx1] = (col[0], col[1], col[2], 1.0)
    # Bord inférieur festonné / sombre pour contraste
    canvas[max(y0, y1 - 5) : y1, x0:x1] = (c1[0] * 0.65, c1[1] * 0.65, c1[2] * 0.65, 1.0)


def create_corner_sign_atlas(corner_key: str) -> bpy.types.Image:
    """
    Génère un atlas 512x256 compact et ultra net pour chaque immeuble d'angle Dékon :
      Layout top-down (en UV Blender bottom-up : v_bl = 1 - y/256) :
        - Band 0 (y in [0..64],    v in [0.75..1.00]) : Enseigne principale toit #1
        - Band 1 (y in [64..128],  v in [0.50..0.75]) : Enseigne secondaire toit/façade #2
        - Band 2 (y in [128..192], v in [0.25..0.50]) : Bandeau boutique RDC / Panneau 4x3 (2 demi-bandes ou complet)
        - Band 3 (y in [192..256], v in [0.00..0.25]) : 4 motifs d'auvents rayés (u in 0..0.25, 0.25..0.5, 0.5..0.75, 0.75..1.0)
    """
    w, h = 512, 256
    canvas = np.ones((h, w, 4), dtype=np.float32) * 0.95

    if corner_key == "nw":
        # Band 0: ORABANK (fond blanc, carré vert logo, texte vert foncé)
        fill_rect(canvas, (0, 0, 512, 64), (0.96, 0.97, 0.96), (0.04, 0.45, 0.19), bw=4)
        fill_rect(canvas, (22, 12, 68, 52), (0.04, 0.52, 0.22))
        fill_rect(canvas, (34, 22, 56, 42), (0.96, 0.97, 0.96))
        draw_text_centered(canvas, (80, 4, 496, 60), "ORABANK", (0.03, 0.42, 0.18), px=5, spacing=2)
        # Band 1: IBANK (fond blanc + carré vert + texte vert-marine)
        fill_rect(canvas, (0, 64, 512, 128), (0.95, 0.96, 0.95), (0.05, 0.36, 0.22), bw=4)
        fill_rect(canvas, (46, 76, 86, 116), (0.08, 0.56, 0.26))
        draw_text_centered(canvas, (100, 68, 480, 124), "IBANK", (0.04, 0.26, 0.20), px=6, spacing=2)
        # Band 2: UTB Banque (vert) à gauche + BOUTIQUE / CHANGE (bleu) à droite
        fill_rect(canvas, (0, 128, 256, 192), (0.04, 0.48, 0.22), (0.95, 0.95, 0.92), bw=3)
        draw_text_centered(canvas, (8, 132, 248, 188), "UTB BANQUE", (0.98, 0.98, 0.96), px=3, spacing=1)
        fill_rect(canvas, (256, 128, 512, 192), (0.10, 0.26, 0.62), (0.95, 0.80, 0.12), bw=3)
        draw_text_centered(canvas, (264, 132, 504, 188), "CHANGE 228", (0.98, 0.86, 0.18), px=3, spacing=1)

    elif corner_key == "ne":
        # Band 0: TECNO (bleu électrique iconique, texte blanc bold)
        fill_rect(canvas, (0, 0, 512, 64), (0.03, 0.34, 0.82), (0.94, 0.96, 1.0), bw=3)
        draw_text_centered(canvas, (16, 4, 496, 60), "TECNO", (0.98, 0.99, 1.0), px=6, spacing=3)
        # Band 1: SAMSUNG / TECH MOBILE (bleu nuit + blanc net)
        fill_rect(canvas, (0, 64, 512, 128), (0.05, 0.16, 0.46), (0.18, 0.52, 0.95), bw=4)
        draw_text_centered(canvas, (16, 68, 496, 124), "SAMSUNG", (0.97, 0.98, 1.0), px=6, spacing=2)
        # Band 2: TECH MOBILE (bleu) gauche + ITEL (rouge vif) droite
        fill_rect(canvas, (0, 128, 256, 192), (0.06, 0.44, 0.78), (0.96, 0.97, 0.98), bw=3)
        draw_text_centered(canvas, (6, 132, 250, 188), "TECH MOBILE", (0.98, 0.99, 1.0), px=3, spacing=1)
        fill_rect(canvas, (256, 128, 512, 192), (0.82, 0.08, 0.10), (0.98, 0.96, 0.96), bw=3)
        draw_text_centered(canvas, (264, 132, 504, 188), "ITEL SHOP", (0.99, 0.99, 0.98), px=4, spacing=1)

    elif corner_key == "sw":
        # Band 0 & Band 1 combinés (y in [0..128], v in [0.50..1.00]) : GRAND PANNEAU PUBLICITAIRE 4x3 LOMÉ !
        # Fond dégradé chaleureux or-soleil -> orange togolais avec bandeau marine bas
        for row in range(0, 128):
            t = row / 127.0
            canvas[row, 0:512] = (0.96 - 0.10 * t, 0.76 - 0.34 * t, 0.12 + 0.04 * t, 1.0)
        fill_rect(canvas, (0, 88, 512, 128), (0.06, 0.22, 0.48))
        # Bordure cadre métal sombre
        fill_rect(canvas, (0, 0, 512, 6), (0.14, 0.15, 0.18))
        fill_rect(canvas, (0, 122, 512, 128), (0.14, 0.15, 0.18))
        fill_rect(canvas, (0, 0, 6, 128), (0.14, 0.15, 0.18))
        fill_rect(canvas, (506, 0, 512, 128), (0.14, 0.15, 0.18))
        # Badge rouge accent gauche
        fill_rect(canvas, (20, 18, 132, 76), (0.82, 0.09, 0.14), (0.98, 0.96, 0.88), bw=3)
        draw_text_centered(canvas, (24, 22, 128, 72), "228", (0.99, 0.98, 0.94), px=5, spacing=1)
        draw_text_centered(canvas, (146, 16, 494, 78), "LOME EXPRESS", (0.07, 0.14, 0.28), px=4, spacing=2)
        draw_text_centered(canvas, (18, 92, 494, 122), "DEKON MOBILE - SERVICES", (0.98, 0.88, 0.24), px=3, spacing=1)
        # Band 2: + PHARMACIE DEKON (vert émeraude) gauche + TELECOM 228 (jaune) droite
        fill_rect(canvas, (0, 128, 256, 192), (0.04, 0.56, 0.24), (0.96, 0.99, 0.96), bw=3)
        draw_text_centered(canvas, (6, 132, 250, 188), "+ PHARMACIE", (0.99, 1.0, 0.99), px=3, spacing=1)
        fill_rect(canvas, (256, 128, 512, 192), (0.96, 0.76, 0.08), (0.12, 0.18, 0.34), bw=3)
        draw_text_centered(canvas, (262, 132, 506, 188), "TELECOM 228", (0.08, 0.12, 0.24), px=3, spacing=1)

    else:  # "se"
        # Band 0: LOME DIGITAL (bleu-gris moderne + accent jaune)
        fill_rect(canvas, (0, 0, 512, 64), (0.08, 0.28, 0.56), (0.96, 0.78, 0.12), bw=4)
        draw_text_centered(canvas, (16, 4, 496, 60), "LOME DIGITAL", (0.98, 0.99, 1.0), px=5, spacing=2)
        # Band 1: T-MONEY (rouge vif) gauche + FLOOZ (jaune or) droite
        fill_rect(canvas, (0, 64, 256, 128), (0.84, 0.08, 0.12), (0.98, 0.96, 0.96), bw=3)
        draw_text_centered(canvas, (8, 68, 248, 124), "T-MONEY", (0.99, 0.99, 0.98), px=4, spacing=1)
        fill_rect(canvas, (256, 64, 512, 128), (0.96, 0.76, 0.06), (0.10, 0.16, 0.36), bw=3)
        draw_text_centered(canvas, (264, 68, 504, 124), "FLOOZ 228", (0.08, 0.14, 0.30), px=4, spacing=1)
        # Band 2: TRANSFERT (vert) gauche + MOBILE SHOP (bleu) droite
        fill_rect(canvas, (0, 128, 256, 192), (0.05, 0.52, 0.22), (0.96, 0.98, 0.96), bw=3)
        draw_text_centered(canvas, (8, 132, 248, 188), "TRANSFERT", (0.98, 0.99, 0.98), px=4, spacing=1)
        fill_rect(canvas, (256, 128, 512, 192), (0.06, 0.38, 0.74), (0.96, 0.97, 0.99), bw=3)
        draw_text_centered(canvas, (264, 132, 504, 188), "YAS MOBILE", (0.99, 0.99, 0.98), px=3, spacing=1)

    # Band 3 (y in [192..256], v in [0.00..0.25]) : 4 bandes d'auvents rayés colorés (jaune, rouge, bleu, vert)
    draw_striped_awning_band(canvas, (0, 192, 128, 256), (0.95, 0.72, 0.08), (0.97, 0.96, 0.92), stripes=8)
    draw_striped_awning_band(canvas, (128, 192, 256, 256), (0.82, 0.12, 0.10), (0.97, 0.95, 0.92), stripes=8)
    draw_striped_awning_band(canvas, (256, 192, 384, 256), (0.08, 0.36, 0.76), (0.95, 0.97, 0.99), stripes=8)
    draw_striped_awning_band(canvas, (384, 192, 512, 256), (0.06, 0.50, 0.22), (0.96, 0.97, 0.94), stripes=8)

    bottom_up = canvas[::-1].copy()
    img = bpy.data.images.new(f"dekon_sign_{corner_key}", width=w, height=h, alpha=False)
    img.colorspace_settings.name = "sRGB"
    img.pixels.foreach_set(bottom_up.ravel())
    img.pack()
    return img


def load_packed_image(filename: str, max_size: Optional[int] = None) -> bpy.types.Image:
    path = os.path.join(TEX_DIR, filename)
    img = bpy.data.images.load(path, check_existing=True)
    if max_size is not None and (img.size[0] > max_size or img.size[1] > max_size):
        img.scale(max_size, max_size)
    img.colorspace_settings.name = "sRGB"
    try:
        img.pack()
    except RuntimeError:
        pass
    return img


def make_tex_mat(
    name: str,
    diff_img: bpy.types.Image,
    roughness: float = 0.78,
    metallic: float = 0.0,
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

    if emis_img is not None and emis_strength > 0.0:
        tex_emis = nt.nodes.new("ShaderNodeTexImage")
        tex_emis.image = emis_img
        nt.links.new(tex_emis.outputs["Color"], bsdf.inputs["Emission Color"])
        bsdf.inputs["Emission Strength"].default_value = emis_strength

    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    return mat


# ---------------------------------------------------------------------------
# Helpers BMesh architecturaux Lomé / Dékon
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
    """Quad avec UVs exacts [p0=(u0,v0), p1=(u1,v0), p2=(u1,v1), p3=(u0,v1)]."""
    uv_layer = bm.loops.layers.uv.verify()
    verts = [bm.verts.new(Vector(p)) for p in (p0, p1, p2, p3)]
    try:
        f = bm.faces.new(verts)
        for loop, uv in zip(f.loops, [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]):
            loop[uv_layer].uv = uv
    except ValueError:
        pass


def add_extruded_poly(
    bm: bmesh.types.BMesh,
    poly_xy: Sequence[Tuple[float, float]],
    z0: float,
    z1: float,
) -> None:
    """Extrude un polygone convexe CCW 2D (x, y) de z0 à z1 (idéal trottoirs/immeubles à pan coupé)."""
    tmp = bmesh.new()
    vb = [tmp.verts.new(Vector((x, y, z0))) for x, y in poly_xy]
    vt = [tmp.verts.new(Vector((x, y, z1))) for x, y in poly_xy]
    n = len(poly_xy)
    tmp.faces.new(list(reversed(vb)))
    tmp.faces.new(vt)
    for i in range(n):
        j = (i + 1) % n
        tmp.faces.new((vb[i], vb[j], vt[j], vt[i]))
    bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
    append_bm(bm, tmp)


def add_sidewalk_plinth(bm_sidewalk: bmesh.types.BMesh, half: float = 17.8, chamfer: float = 5.2, h: float = 0.14) -> None:
    """Trottoir socle en dalles béton (h = 0.14 m) avec angle chanfreiné vers (+X, -Y) canonique."""
    poly = [
        (-half, -half),
        (half - chamfer, -half),
        (half, -half + chamfer),
        (half, half),
        (-half, half),
    ]
    add_extruded_poly(bm_sidewalk, poly, 0.0, h)


def add_polytank(bm_blue: bmesh.types.BMesh, bm_concrete: bmesh.types.BMesh, x: float, y: float, z_roof: float, r: float = 0.92, h: float = 1.95) -> None:
    """Citerne d'eau bleue Polytank emblématique des toits de Lomé posée sur muret/socle."""
    add_box(bm_concrete, (r * 2.1, r * 2.1, 0.35), (x, y, z_roof + 0.175))
    add_cyl(bm_blue, r, r, h, (x, y, z_roof + 0.35 + h * 0.5), segs=12, smooth=True)
    # Nervures de rigidité + couvercle supérieur
    add_cyl(bm_blue, r * 1.04, r * 1.04, 0.12, (x, y, z_roof + 0.35 + h * 0.30), segs=12, smooth=True)
    add_cyl(bm_blue, r * 1.04, r * 1.04, 0.12, (x, y, z_roof + 0.35 + h * 0.72), segs=12, smooth=True)
    add_cyl(bm_blue, r * 0.92, r * 0.34, 0.24, (x, y, z_roof + 0.35 + h + 0.12), segs=12, smooth=True)
    add_cyl(bm_blue, 0.26, 0.26, 0.14, (x, y, z_roof + 0.35 + h + 0.28), segs=8, smooth=True)


def add_ac_unit(bm_ac: bmesh.types.BMesh, bm_metal: bmesh.types.BMesh, pos: Tuple[float, float, float], rot_z_deg: float = 0.0) -> None:
    """Unité extérieure de climatiseur split (boîtier blanc + grille ventilateur noire)."""
    rot = Matrix.Translation(Vector(pos)) @ Matrix.Rotation(math.radians(rot_z_deg), 4, "Z")
    b1 = make_box_bm((0.86, 0.34, 0.56), (0.0, 0.0, 0.0))
    bmesh.ops.transform(b1, matrix=rot, verts=b1.verts)
    append_bm(bm_ac, b1)
    b2 = make_box_bm((0.44, 0.06, 0.40), (-0.12, -0.17, 0.0))
    bmesh.ops.transform(b2, matrix=rot, verts=b2.verts)
    append_bm(bm_metal, b2)


def add_striped_awning(
    bm_awning_uv: bmesh.types.BMesh,
    bm_metal: bmesh.types.BMesh,
    p_left: Tuple[float, float],
    p_right: Tuple[float, float],
    z_top: float,
    depth: float = 1.65,
    drop: float = 0.65,
    color_idx: int = 0,
) -> None:
    """
    Auvent 3D incliné à rayures colorées le long d'un mur orienté de p_left -> p_right
    (extrémité extérieure vers la normale droite (dy, -dx) du segment p_left->p_right).
    """
    x0, y0 = p_left
    x1, y1 = p_right
    dx, dy = x1 - x0, y1 - y0
    seg_l = math.hypot(dx, dy)
    if seg_l < 0.2:
        return
    # Normale sortante (si p_left->p_right longe la façade -Y vers +X, normale = (0, -1))
    nx, ny = dy / seg_l, -dx / seg_l
    out_x, out_y = nx * depth, ny * depth

    tl = (x0, y0, z_top)
    tr = (x1, y1, z_top)
    br = (x1 + out_x, y1 + out_y, z_top - drop)
    bl = (x0 + out_x, y0 + out_y, z_top - drop)
    # Lambrequin vertical avant (h = 0.26 m)
    vl = (bl[0], bl[1], bl[2] - 0.26)
    vr = (br[0], br[1], br[2] - 0.26)

    u0 = (color_idx % 4) * 0.25 + 0.01
    u1 = u0 + 0.23
    # Dessus incliné
    add_uv_quad(bm_awning_uv, bl, br, tr, tl, u0=u0, v0=0.02, u1=u1, v1=0.24)
    # Lambrequin avant
    add_uv_quad(bm_awning_uv, vl, vr, br, bl, u0=u0, v0=0.01, u1=u1, v1=0.08)
    # 2 bras métalliques latéraux
    mid_l = ((tl[0] + bl[0]) * 0.5, (tl[1] + bl[1]) * 0.5, (tl[2] + bl[2]) * 0.5 - 0.06)
    mid_r = ((tr[0] + br[0]) * 0.5, (tr[1] + br[1]) * 0.5, (tr[2] + br[2]) * 0.5 - 0.06)
    add_box(bm_metal, (0.07, 0.07, 0.07), mid_l)
    add_box(bm_metal, (0.07, 0.07, 0.07), mid_r)


def add_signboard_box(
    bm_sign_uv: bmesh.types.BMesh,
    bm_metal: bmesh.types.BMesh,
    center: Tuple[float, float, float],
    width: float,
    height: float,
    depth: float,
    yaw_deg: float,
    u0: float,
    v0: float,
    u1: float,
    v1: float,
    double_sided: bool = False,
) -> None:
    """Caisson d'enseigne lumineuse orienté (face avant vers -Y local, pivoté de yaw_deg autour de Z)."""
    rot = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.radians(yaw_deg), 4, "Z")
    # Caisson structurel métal
    box = make_box_bm((width + 0.14, depth, height + 0.14), (0.0, 0.0, 0.0))
    bmesh.ops.transform(box, matrix=rot, verts=box.verts)
    append_bm(bm_metal, box)

    hw, hh, hd = width * 0.5, height * 0.5, depth * 0.5 + 0.03
    local_pts = [(-hw, -hd, -hh), (hw, -hd, -hh), (hw, -hd, hh), (-hw, -hd, hh)]
    w_pts = [tuple(rot @ Vector(p)) for p in local_pts]
    add_uv_quad(bm_sign_uv, w_pts[0], w_pts[1], w_pts[2], w_pts[3], u0=u0, v0=v0, u1=u1, v1=v1)
    if double_sided:
        back_pts = [(hw, hd, -hh), (-hw, hd, -hh), (-hw, hd, hh), (hw, hd, hh)]
        bw_pts = [tuple(rot @ Vector(p)) for p in back_pts]
        add_uv_quad(bm_sign_uv, bw_pts[0], bw_pts[1], bw_pts[2], bw_pts[3], u0=u0, v0=v0, u1=u1, v1=v1)


def add_facade_quad_strip(
    bm_facade: bmesh.types.BMesh,
    p_left: Tuple[float, float],
    p_right: Tuple[float, float],
    z0: float,
    z1: float,
    u0: float = 0.0,
    u1: float = 1.0,
    v0: float = 0.0,
    v1: float = 1.0,
) -> None:
    """Panneau façade photo avec UVs normalisés de p_left -> p_right (normale vers la droite du vecteur)."""
    add_uv_quad(
        bm_facade,
        (p_left[0], p_left[1], z0),
        (p_right[0], p_right[1], z0),
        (p_right[0], p_right[1], z1),
        (p_left[0], p_left[1], z1),
        u0=u0, v0=v0, u1=u1, v1=v1,
    )


def add_balcony_row(
    bm_conc: bmesh.types.BMesh,
    bm_metal: bmesh.types.BMesh,
    p_left: Tuple[float, float],
    p_right: Tuple[float, float],
    z_floor: float,
    depth: float = 1.15,
    slab_h: float = 0.24,
    rail_h: float = 0.96,
    n_pillars: int = 3,
    floor_h: float = 3.2,
    include_pillars: bool = True,
) -> None:
    """Balcon 3D en saillie avec dalle béton, garde-corps métallique horizontal + poteaux."""
    x0, y0 = p_left
    x1, y1 = p_right
    dx, dy = x1 - x0, y1 - y0
    seg_l = math.hypot(dx, dy)
    if seg_l < 0.5:
        return
    yaw = math.degrees(math.atan2(dy, dx))
    nx, ny = dy / seg_l, -dx / seg_l
    cx = (x0 + x1) * 0.5 + nx * (depth * 0.5)
    cy = (y0 + y1) * 0.5 + ny * (depth * 0.5)

    # Dalle béton balcon
    add_box(bm_conc, (seg_l, depth, slab_h), (cx, cy, z_floor), rot_deg=(0.0, 0.0, yaw))
    # Muret bas béton + main courante + barre intermédiaire métal
    fx = (x0 + x1) * 0.5 + nx * (depth - 0.08)
    fy = (y0 + y1) * 0.5 + ny * (depth - 0.08)
    add_box(bm_conc, (seg_l, 0.14, 0.34), (fx, fy, z_floor + slab_h * 0.5 + 0.17), rot_deg=(0.0, 0.0, yaw))
    add_box(bm_metal, (seg_l, 0.07, 0.07), (fx, fy, z_floor + rail_h), rot_deg=(0.0, 0.0, yaw))
    add_box(bm_metal, (seg_l, 0.05, 0.05), (fx, fy, z_floor + rail_h * 0.68), rot_deg=(0.0, 0.0, yaw))

    # Poteaux verticaux béton rythmant la loggia
    if include_pillars and n_pillars >= 2:
        for i in range(n_pillars):
            t = i / (n_pillars - 1)
            px = x0 + dx * t + nx * (depth - 0.16)
            py = y0 + dy * t + ny * (depth - 0.16)
            add_box(bm_conc, (0.28, 0.28, floor_h), (px, py, z_floor + floor_h * 0.5), rot_deg=(0.0, 0.0, yaw))


def add_tin_roof_annex(
    bm_house_uv: bmesh.types.BMesh,
    bm_tin_uv: bmesh.types.BMesh,
    bm_conc: bmesh.types.BMesh,
    bm_metal: bmesh.types.BMesh,
    center_xy: Tuple[float, float],
    size_xy: Tuple[float, float],
    z_base: float,
    wall_h: float = 3.6,
    pitch_h: float = 1.05,
    slope_axis: str = "Y",
) -> None:
    """Maison annexe traditionnelle de cour loméenne avec toit incliné en tôle ondulée rouillée."""
    cx, cy = center_xy
    wx, wy = size_xy
    hw, hd = wx * 0.5, wy * 0.5

    # Murs crépis patinés (UVs propres sur les 4 faces pour lome_house_facade_diff.png)
    # 4 faces verticales
    z_top_low = z_base + wall_h
    z_top_hi = z_base + wall_h + pitch_h
    # Boîte mur de base
    add_box(bm_conc, (wx - 0.08, wy - 0.08, wall_h), (cx, cy, z_base + wall_h * 0.5))
    # Façades texturées maison loméenne
    add_uv_quad(bm_house_uv, (cx - hw, cy - hd - 0.02, z_base), (cx + hw, cy - hd - 0.02, z_base), (cx + hw, cy - hd - 0.02, z_top_low), (cx - hw, cy - hd - 0.02, z_top_low), 0.0, 0.0, 1.0, 0.65)
    add_uv_quad(bm_house_uv, (cx + hw + 0.02, cy - hd, z_base), (cx + hw + 0.02, cy + hd, z_base), (cx + hw + 0.02, cy + hd, z_top_low), (cx + hw + 0.02, cy - hd, z_top_low), 0.0, 0.0, 1.0, 0.65)
    add_uv_quad(bm_house_uv, (cx + hw, cy + hd + 0.02, z_base), (cx - hw, cy + hd + 0.02, z_base), (cx - hw, cy + hd + 0.02, z_top_low), (cx + hw, cy + hd + 0.02, z_top_low), 0.0, 0.0, 1.0, 0.65)
    add_uv_quad(bm_house_uv, (cx - hw - 0.02, cy + hd, z_base), (cx - hw - 0.02, cy - hd, z_base), (cx - hw - 0.02, cy - hd, z_top_low), (cx - hw - 0.02, cy + hd, z_top_low), 0.0, 0.0, 1.0, 0.65)

    # Toit en tôle ondulée rouillée en pente avec débord de 0.45 m
    ov = 0.45
    if slope_axis == "Y":
        ang = math.degrees(math.atan2(pitch_h, wy))
        slope_len = math.hypot(wy + ov * 2, pitch_h)
        roof_bm = make_box_bm((wx + ov * 2, slope_len, 0.12), (cx, cy, z_base + wall_h + pitch_h * 0.5 + 0.08), rot_deg=(ang, 0.0, 0.0))
        # Pignons triangulaires latéraux
        for sx in (-hw + 0.12, hw - 0.12):
            add_box(bm_conc, (0.24, wy - 0.2, pitch_h * 0.5), (cx + sx, cy, z_top_low + pitch_h * 0.25))
    else:
        ang = math.degrees(math.atan2(pitch_h, wx))
        slope_len = math.hypot(wx + ov * 2, pitch_h)
        roof_bm = make_box_bm((slope_len, wy + ov * 2, 0.12), (cx, cy, z_base + wall_h + pitch_h * 0.5 + 0.08), rot_deg=(0.0, -ang, 0.0))
        for sy in (-hd + 0.12, hd - 0.12):
            add_box(bm_conc, (wx - 0.2, 0.24, pitch_h * 0.5), (cx, cy + sy, z_top_low + pitch_h * 0.25))
    box_uv_project(roof_bm, scale=0.22)
    append_bm(bm_tin_uv, roof_bm)
    # Porte métallique de cour
    add_box(bm_metal, (1.15, 0.10, 2.2), (cx, cy - hd - 0.04, z_base + 1.1))


def add_courtyard_tree(bm_trunk: bmesh.types.BMesh, bm_foliage: bmesh.types.BMesh, pos: Tuple[float, float, float], r: float = 1.9, h: float = 4.6) -> None:
    tx, ty, tz = pos
    add_cyl(bm_trunk, 0.20, 0.13, h * 0.55, (tx, ty, tz + h * 0.275), segs=6)
    for dx, dy, dz, sr in [(0.0, 0.0, 0.0, r), (r * 0.45, -r * 0.3, -0.35, r * 0.72), (-r * 0.4, r * 0.35, -0.25, r * 0.76)]:
        tmp = bmesh.new()
        bmesh.ops.create_icosphere(tmp, subdivisions=1, radius=sr)
        bmesh.ops.transform(tmp, matrix=Matrix.Translation(Vector((tx + dx, ty + dy, tz + h * 0.68 + dz))) @ Matrix.Diagonal((1.0, 1.0, 0.74, 1.0)), verts=tmp.verts)
        for f in tmp.faces:
            f.smooth = True
        append_bm(bm_foliage, tmp)


# ---------------------------------------------------------------------------
# Contexte matériaux & assemblage générique d'un coin Dékon
# ---------------------------------------------------------------------------

class DekonSceneBuilder:
    def __init__(self, corner_key: str, use_travertine: bool = False) -> None:
        self.corner_key = corner_key
        # Chargement léger calibré (<= 180 Ko final par GLB !)
        img_shop_diff = load_packed_image("dekon_shop_facade_diff.png", max_size=384)
        img_shop_emis = load_packed_image("dekon_shop_facade_emis.png", max_size=256)
        img_tin_diff = load_packed_image("rusted_tin_roof_diff.png", max_size=256)
        img_house_diff = load_packed_image("lome_house_facade_diff.png", max_size=256)
        img_sw_diff = load_packed_image("sidewalk_tiles_diff.png", max_size=256)
        img_sign = create_corner_sign_atlas(corner_key)

        self.mat_shop = make_tex_mat(
            "dekon_facade_emissive",
            img_shop_diff,
            roughness=0.80,
            emis_img=img_shop_emis,
            emis_strength=0.28,
        )
        self.mat_sign_emis = make_tex_mat(
            "window_emissive",
            img_sign,
            roughness=0.28,
            emis_img=img_sign,
            emis_strength=0.38,
        )
        self.mat_awning = make_tex_mat(
            "dekon_awnings",
            img_sign,
            roughness=0.76,
        )
        self.mat_tin = make_tex_mat("rusted_tin_roof", img_tin_diff, roughness=0.78, metallic=0.25)
        self.mat_house = make_tex_mat("lome_house_wall", img_house_diff, roughness=0.86)
        self.mat_sidewalk = make_tex_mat("sidewalk_tiles", img_sw_diff, roughness=0.86)

        if use_travertine:
            img_trav = load_packed_image("travertine_stone_diff.png", max_size=256)
            self.mat_wall_main = make_tex_mat("travertine_wall", img_trav, roughness=0.70)
            self.wall_is_textured = True
        else:
            self.mat_wall_main = make_material("concrete_weathered", (0.76, 0.72, 0.65), roughness=0.84)
            self.wall_is_textured = False

        self.mat_conc_dark = make_material("concrete_dark", (0.50, 0.48, 0.45), roughness=0.88)
        self.mat_glass = make_material("glass_tint", (0.07, 0.16, 0.27), metallic=0.52, roughness=0.12, coat=0.88, coat_roughness=0.04)
        self.mat_win_glow = make_material("shop_window_emissive", (0.94, 0.84, 0.58), roughness=0.22, emission=(1.0, 0.84, 0.48), emission_strength=0.65)
        self.mat_metal = make_material("dark_metal", (0.12, 0.13, 0.15), metallic=0.68, roughness=0.38)
        self.mat_polytank = make_material("polytank_blue", (0.04, 0.32, 0.80), metallic=0.04, roughness=0.32, coat=0.35)
        self.mat_ac = make_material("ac_unit_white", (0.86, 0.85, 0.82), roughness=0.45)
        self.mat_accent_green = make_material("accent_green", (0.04, 0.48, 0.20), roughness=0.42)
        self.mat_accent_blue = make_material("accent_blue", (0.04, 0.28, 0.72), roughness=0.38)
        self.mat_accent_red = make_material("accent_red", (0.78, 0.10, 0.12), roughness=0.42)
        self.mat_accent_yellow = make_material("accent_yellow", (0.95, 0.74, 0.08), roughness=0.42)
        self.mat_foliage = make_material("courtyard_foliage", (0.13, 0.30, 0.09), roughness=0.78)
        self.mat_trunk = make_material("tree_trunk", (0.35, 0.26, 0.18), roughness=0.90)

        # BMesh par matériau
        self.bm_shop = bmesh.new()
        self.bm_sign = bmesh.new()
        self.bm_awning = bmesh.new()
        self.bm_tin = bmesh.new()
        self.bm_house = bmesh.new()
        self.bm_sidewalk = bmesh.new()
        self.bm_wall = bmesh.new()
        self.bm_conc_dark = bmesh.new()
        self.bm_glass = bmesh.new()
        self.bm_win_glow = bmesh.new()
        self.bm_metal = bmesh.new()
        self.bm_polytank = bmesh.new()
        self.bm_ac = bmesh.new()
        self.bm_green = bmesh.new()
        self.bm_blue = bmesh.new()
        self.bm_red = bmesh.new()
        self.bm_yellow = bmesh.new()
        self.bm_foliage = bmesh.new()
        self.bm_trunk = bmesh.new()

    def finalize_and_export(self, out_glb: str, rot_z_deg: float) -> Dict[str, object]:
        def to_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material, uv_scale: Optional[float], recalc: bool = True, smooth: bool = False) -> Optional[bpy.types.Object]:
            if len(bm.verts) == 0:
                bm.free()
                return None
            if recalc:
                bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            if uv_scale is not None:
                box_uv_project(bm, scale=uv_scale)
            if smooth:
                for f in bm.faces:
                    f.smooth = True
            me = bpy.data.meshes.new(name)
            bm.to_mesh(me)
            bm.free()
            ob = bpy.data.objects.new(name, me)
            bpy.context.collection.objects.link(ob)
            ob.data.materials.append(mat)
            return ob

        tex_objs: List[bpy.types.Object] = []
        solid_objs: List[bpy.types.Object] = []

        for args in [
            ("ShopFacade", self.bm_shop, self.mat_shop, None, False, False),
            ("SignEmis", self.bm_sign, self.mat_sign_emis, None, False, False),
            ("Awnings", self.bm_awning, self.mat_awning, None, False, False),
            ("RustedTin", self.bm_tin, self.mat_tin, None, False, False),
            ("HouseWall", self.bm_house, self.mat_house, None, False, False),
            ("Sidewalk", self.bm_sidewalk, self.mat_sidewalk, 0.25, True, False),
        ]:
            o = to_obj(*args)
            if o:
                tex_objs.append(o)

        o_wall = to_obj("MainWall", self.bm_wall, self.mat_wall_main, 0.20 if self.wall_is_textured else None, True, False)
        if o_wall:
            (tex_objs if self.wall_is_textured else solid_objs).append(o_wall)

        for args in [
            ("ConcDark", self.bm_conc_dark, self.mat_conc_dark, None, True, False),
            ("GlassTint", self.bm_glass, self.mat_glass, None, True, False),
            ("WinGlow", self.bm_win_glow, self.mat_win_glow, None, True, False),
            ("Metal", self.bm_metal, self.mat_metal, None, True, False),
            ("Polytank", self.bm_polytank, self.mat_polytank, None, True, True),
            ("ACUnits", self.bm_ac, self.mat_ac, None, True, False),
            ("AccentGreen", self.bm_green, self.mat_accent_green, None, True, False),
            ("AccentBlue", self.bm_blue, self.mat_accent_blue, None, True, False),
            ("AccentRed", self.bm_red, self.mat_accent_red, None, True, False),
            ("AccentYellow", self.bm_yellow, self.mat_accent_yellow, None, True, False),
            ("Foliage", self.bm_foliage, self.mat_foliage, None, True, True),
            ("Trunk", self.bm_trunk, self.mat_trunk, None, True, True),
        ]:
            o = to_obj(*args)
            if o:
                solid_objs.append(o)

        # Rotation globale exacte autour de Z pour orienter l'angle canonique (+X, -Y) vers le Carrefour de Dékon !
        rot_mat = Matrix.Rotation(math.radians(rot_z_deg), 4, "Z")
        for o in tex_objs + solid_objs:
            if abs(rot_z_deg) > 1e-3:
                o.data.transform(rot_mat)

        if tex_objs:
            bake_and_join(tex_objs, f"Dekon_{self.corner_key.upper()}_Textured", origin=(0.0, 0.0, 0.0))
        if solid_objs:
            bake_and_join(solid_objs, f"Dekon_{self.corner_key.upper()}_Solid", origin=(0.0, 0.0, 0.0))

        snap_scene_to_ground(0.0)
        return export_glb(out_glb)


# ---------------------------------------------------------------------------
# 1. COIN NORD-OUEST (`dekon_corner_nw.glb`) -> angle principal SE (+X, -Y)
#    Style Banque Orabank / IBank (travertin, grande verrière bleue, 2 Polytank, annexe tôle)
# ---------------------------------------------------------------------------

def build_dekon_nw(out_glb: str) -> Dict[str, object]:
    clear_scene()
    b = DekonSceneBuilder("nw", use_travertine=True)
    z0 = 0.14
    add_sidewalk_plinth(b.bm_sidewalk, half=17.8, chamfer=4.6, h=z0)

    # Aile principale Banque R+3 à l'angle (+X, -Y) : X in [-1.5, +14.8], Y in [-13.5, +13.5], H = 14.2 m
    h_bank = 14.2
    add_box(b.bm_wall, (16.2, 26.8, h_bank), (6.6, 0.0, z0 + h_bank * 0.5))
    # Acrotère / corniche de toit travertin en relief
    add_box(b.bm_wall, (16.8, 27.4, 0.85), (6.6, 0.0, z0 + h_bank + 0.42))
    add_box(b.bm_conc_dark, (15.4, 26.0, 0.18), (6.6, 0.0, z0 + h_bank + 0.09))

    # Grande VERRIÈRE BLEUE CENTRALE sur 2-3 étages (façade Sud -Y et retour Est +X, signature Orabank image 2 !)
    # Encadrée par 2 grands piliers travertin en saillie
    add_box(b.bm_wall, (2.4, 0.8, h_bank + 0.5), (0.0, -13.6, z0 + h_bank * 0.5 + 0.25))
    add_box(b.bm_wall, (2.4, 0.8, h_bank + 0.5), (13.4, -13.6, z0 + h_bank * 0.5 + 0.25))
    add_box(b.bm_glass, (11.2, 0.4, 8.8), (6.7, -13.35, z0 + 8.6))
    # Meneaux sombres quadrillant la grande verrière bleue (6 x 4)
    for ix in range(7):
        mx = 1.1 + (11.2 * ix) / 6.0
        add_box(b.bm_metal, (0.14, 0.30, 8.9), (mx, -13.55, z0 + 8.6))
    for iz in range(5):
        mz = z0 + 4.2 + (8.8 * iz) / 4.0
        add_box(b.bm_metal, (11.3, 0.30, 0.14), (6.7, -13.55, mz))

    # Bandeau vert UTB / Orabank + auvent d'entrée au RDC de la banque
    add_box(b.bm_green, (16.6, 1.4, 1.15), (6.6, -13.9, z0 + 3.85))
    add_box(b.bm_green, (1.4, 15.0, 1.15), (15.0, -6.5, z0 + 3.85))
    add_box(b.bm_glass, (11.6, 0.35, 3.1), (6.7, -13.30, z0 + 1.65))
    add_box(b.bm_win_glow, (10.6, 0.20, 2.5), (6.7, -13.10, z0 + 1.55))

    # Façade Est (+X) de la tour Banque : boutiques RDC + 2 niveaux balcons texturés
    add_facade_quad_strip(b.bm_shop, (14.74, -13.2), (14.74, 13.0), z0, z0 + 12.6, 0.0, 1.5, 0.0, 0.96)
    for fz in (z0 + 4.2, z0 + 7.5, z0 + 10.8):
        add_balcony_row(b.bm_wall, b.bm_metal, (14.72, -11.8), (14.72, 11.8), fz, depth=0.95, n_pillars=5, floor_h=3.2, include_pillars=(fz < z0 + 10.0))

    # Aile adjacente R+2 façon IBANK le long de la rue Sud (-Y) : X in [-15.2, -1.5], Y in [-13.4, -0.5], H = 10.8 m
    h_ib = 10.8
    add_box(b.bm_wall, (13.8, 12.8, h_ib), (-8.4, -6.9, z0 + h_ib * 0.5))
    add_box(b.bm_wall, (14.2, 13.2, 0.70), (-8.4, -6.9, z0 + h_ib + 0.35))
    add_box(b.bm_conc_dark, (13.0, 12.0, 0.16), (-8.4, -6.9, z0 + h_ib + 0.08))
    add_facade_quad_strip(b.bm_shop, (-15.2, -13.34), (-1.6, -13.34), z0, z0 + 10.2, 0.0, 1.0, 0.0, 0.96)
    for fz in (z0 + 3.8, z0 + 7.1):
        add_balcony_row(b.bm_wall, b.bm_metal, (-14.8, -13.32), (-2.0, -13.32), fz, depth=1.05, n_pillars=4, floor_h=3.2)

    # Auvents rayés jaune / rouge / bleu au RDC le long des boutiques (Sud -Y & Est +X)
    add_striped_awning(b.bm_awning, b.bm_metal, (-14.6, -13.34), (-10.6, -13.34), z0 + 3.35, color_idx=2)
    add_striped_awning(b.bm_awning, b.bm_metal, (-10.2, -13.34), (-6.2, -13.34), z0 + 3.35, color_idx=0)
    add_striped_awning(b.bm_awning, b.bm_metal, (-5.8, -13.34), (-2.2, -13.34), z0 + 3.35, color_idx=1)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.74, -2.0), (14.74, 3.0), z0 + 3.45, color_idx=0)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.74, 3.6), (14.74, 8.8), z0 + 3.45, color_idx=3)

    # Enseignes lumineuses (ORABANK toit Est/Sud, IBANK toit aile Sud, UTB RDC)
    add_signboard_box(b.bm_sign, b.bm_metal, (6.7, -13.7, z0 + h_bank + 1.45), 9.4, 1.65, 0.45, 0.0, 0.01, 0.76, 0.99, 0.99)
    add_signboard_box(b.bm_sign, b.bm_metal, (14.9, -4.5, z0 + h_bank + 1.45), 8.2, 1.55, 0.45, 90.0, 0.01, 0.76, 0.99, 0.99)
    add_signboard_box(b.bm_sign, b.bm_metal, (-8.4, -13.4, z0 + h_ib + 1.30), 6.8, 1.45, 0.42, 0.0, 0.01, 0.51, 0.99, 0.74)
    add_signboard_box(b.bm_sign, b.bm_metal, (6.7, -14.65, z0 + 3.85), 5.4, 0.95, 0.25, 0.0, 0.01, 0.26, 0.49, 0.49)

    # Équipements de toit : cage d'escalier + 2 citernes bleues Polytank + parabole + clims
    add_box(b.bm_wall, (4.8, 5.4, 2.5), (4.0, 6.2, z0 + h_bank + 1.25))
    add_polytank(b.bm_polytank, b.bm_conc_dark, 8.8, 8.5, z0 + h_bank + 0.12)
    add_polytank(b.bm_polytank, b.bm_conc_dark, 11.2, 8.5, z0 + h_bank + 0.12)
    # Parabole satellite blanche
    add_cyl(b.bm_metal, 0.08, 0.08, 1.1, (10.5, -6.5, z0 + h_bank + 0.65), segs=6)
    add_cyl(b.bm_ac, 0.95, 0.15, 0.36, (10.5, -6.5, z0 + h_bank + 1.35), segs=10, rot_deg=(48.0, 0.0, -35.0), smooth=True)
    for ay in (-9.5, -4.5, 4.5):
        add_ac_unit(b.bm_ac, b.bm_metal, (14.88, ay, z0 + 5.8), rot_z_deg=90.0)
    add_ac_unit(b.bm_ac, b.bm_metal, (-12.5, -13.50, z0 + 5.4), rot_z_deg=0.0)

    # Petite maison traditionnelle en tôle ondulée rouillée collée à l'arrière (-X, +Y) + muret + arbre
    add_tin_roof_annex(b.bm_house, b.bm_tin, b.bm_conc_dark, b.bm_metal, (-8.8, 8.2), (10.8, 9.6), z0, wall_h=3.8, pitch_h=1.1, slope_axis="Y")
    add_box(b.bm_conc_dark, (15.5, 0.38, 2.2), (-9.0, 15.8, z0 + 1.1))
    add_box(b.bm_conc_dark, (0.38, 15.5, 2.2), (-16.6, 8.2, z0 + 1.1))
    add_courtyard_tree(b.bm_trunk, b.bm_foliage, (-13.8, 1.2, z0), r=1.8, h=4.8)

    return b.finalize_and_export(out_glb, rot_z_deg=0.0)


# ---------------------------------------------------------------------------
# 2. COIN NORD-EST (`dekon_corner_ne.glb`) -> angle principal SO (-X, -Y)
#    Construit en canonique (+X, -Y) puis pivoté de -90° autour de Z !
#    Style TECNO / SAMSUNG / TECH MOBILE à pan coupé (R+3, balcons profonds, 2 Polytank)
# ---------------------------------------------------------------------------

def build_dekon_ne(out_glb: str) -> Dict[str, object]:
    clear_scene()
    b = DekonSceneBuilder("ne", use_travertine=False)
    z0 = 0.14
    add_sidewalk_plinth(b.bm_sidewalk, half=17.8, chamfer=6.2, h=z0)

    # Corps principal R+3 à PAN COUPÉ iconique (X in [-9.0, +13.5], Y in [-13.5, +9.0], chanfrein 6.8 m vers +X, -Y)
    h_main = 14.6
    # Polygone principal avec pan coupé à 45° vers (+X, -Y)
    main_poly = [
        (-8.8, -13.2),
        (6.6, -13.2),
        (13.2, -6.6),
        (13.2, 8.6),
        (-8.8, 8.6),
    ]
    add_extruded_poly(b.bm_wall, main_poly, z0, z0 + h_main)
    # Corniche / parapet de toit
    parapet_poly = [
        (-9.1, -13.5),
        (6.8, -13.5),
        (13.5, -6.8),
        (13.5, 8.9),
        (-9.1, 8.9),
    ]
    add_extruded_poly(b.bm_wall, parapet_poly, z0 + h_main - 0.15, z0 + h_main + 0.80)
    add_extruded_poly(b.bm_conc_dark, main_poly, z0 + h_main - 0.05, z0 + h_main + 0.14)

    # Façades photo texturées `dekon_shop_facade_diff.png` sur les 3 faces donnant sur le carrefour :
    # 1) Aile Sud (-Y) : (-8.8, -13.24) -> (6.6, -13.24)
    add_facade_quad_strip(b.bm_shop, (-8.8, -13.24), (6.6, -13.24), z0, z0 + h_main - 0.5, 0.0, 1.0, 0.0, 0.97)
    # 2) PAN COUPÉ CENTRAL (45°) : (6.6, -13.24) -> (13.24, -6.6)
    add_facade_quad_strip(b.bm_shop, (6.6, -13.24), (13.24, -6.6), z0, z0 + h_main - 0.5, 0.15, 0.85, 0.0, 0.97)
    # 3) Aile Est (+X) : (13.24, -6.6) -> (13.24, 8.6)
    add_facade_quad_strip(b.bm_shop, (13.24, -6.6), (13.24, 8.6), z0, z0 + h_main - 0.5, 0.0, 1.0, 0.0, 0.97)

    # 3 NIVEAUX DE BALCONS EN CREUX / LOGGIAS 3D avec garde-corps et poteaux (signature exacte de l'immeuble TECNO !)
    for fz in (z0 + 4.1, z0 + 7.5, z0 + 10.9):
        add_balcony_row(b.bm_wall, b.bm_metal, (-8.4, -13.22), (6.2, -13.22), fz, depth=1.10, n_pillars=5, floor_h=3.3)
        add_balcony_row(b.bm_wall, b.bm_metal, (6.7, -13.15), (13.15, -6.7), fz, depth=1.10, n_pillars=3, floor_h=3.3)
        add_balcony_row(b.bm_wall, b.bm_metal, (13.22, -6.2), (13.22, 8.2), fz, depth=1.10, n_pillars=5, floor_h=3.3)

    # Vitrine phare bleue & enseigne SAMSUNG / TECH MOBILE sur le pan coupé au RDC !
    # Centre pan coupé : (9.9, -9.9), orienté à 45° (normale vers +X, -Y -> yaw = +45° pour face avant -Y local)
    add_signboard_box(b.bm_sign, b.bm_metal, (10.35, -10.35, z0 + 3.85), 8.2, 1.45, 0.40, 45.0, 0.01, 0.51, 0.99, 0.74)
    # Grande enseigne bleue lumineuse TECNO au sommet de l'immeuble (pan coupé + retour Sud)
    add_signboard_box(b.bm_sign, b.bm_metal, (10.2, -10.2, z0 + h_main + 1.85), 8.8, 2.25, 0.55, 45.0, 0.01, 0.76, 0.99, 0.99, double_sided=True)
    add_signboard_box(b.bm_sign, b.bm_metal, (-1.0, -13.4, z0 + h_main + 1.55), 7.6, 1.75, 0.48, 0.0, 0.01, 0.76, 0.99, 0.99)

    # Bandeaux TECH MOBILE et ITEL sur les boutiques latérales + auvents rayés colorés
    add_signboard_box(b.bm_sign, b.bm_metal, (-3.5, -13.5, z0 + 3.85), 6.2, 0.95, 0.25, 0.0, 0.01, 0.26, 0.49, 0.49)
    add_signboard_box(b.bm_sign, b.bm_metal, (13.5, 2.5, z0 + 3.85), 6.2, 0.95, 0.25, 90.0, 0.51, 0.26, 0.99, 0.49)
    add_striped_awning(b.bm_awning, b.bm_metal, (-8.4, -13.24), (-4.0, -13.24), z0 + 3.25, color_idx=1)
    add_striped_awning(b.bm_awning, b.bm_metal, (-3.4, -13.24), (1.0, -13.24), z0 + 3.25, color_idx=0)
    add_striped_awning(b.bm_awning, b.bm_metal, (1.6, -13.24), (6.0, -13.24), z0 + 3.25, color_idx=2)
    add_striped_awning(b.bm_awning, b.bm_metal, (13.24, -6.0), (13.24, -1.2), z0 + 3.25, color_idx=2)
    add_striped_awning(b.bm_awning, b.bm_metal, (13.24, -0.6), (13.24, 4.0), z0 + 3.25, color_idx=1)
    add_striped_awning(b.bm_awning, b.bm_metal, (13.24, 4.6), (13.24, 8.2), z0 + 3.25, color_idx=0)

    # Édicule cage d'escalier sur le toit + 2 citernes bleues Polytank + mât télécom + clims
    add_box(b.bm_wall, (5.4, 5.8, 3.0), (1.2, 1.2, z0 + h_main + 1.5))
    add_box(b.bm_conc_dark, (5.8, 6.2, 0.24), (1.2, 1.2, z0 + h_main + 3.05))
    add_polytank(b.bm_polytank, b.bm_conc_dark, -5.2, 4.2, z0 + h_main + 0.14)
    add_polytank(b.bm_polytank, b.bm_conc_dark, -2.6, 4.2, z0 + h_main + 0.14)
    # Mât antenne fin sur la cage d'escalier
    add_cyl(b.bm_metal, 0.08, 0.04, 3.6, (2.8, 2.6, z0 + h_main + 4.8), segs=6)
    for ax in (-6.5, -1.5, 3.5):
        add_ac_unit(b.bm_ac, b.bm_metal, (ax, -13.42, z0 + 6.0), rot_z_deg=0.0)
    for ay in (-3.5, 2.0):
        add_ac_unit(b.bm_ac, b.bm_metal, (13.42, ay, z0 + 9.4), rot_z_deg=90.0)

    # Aile basse boutiques R+1 sur le côté Ouest (-X) + annexe tôle rouillée arrière (+Y)
    add_box(b.bm_wall, (6.4, 11.5, 7.2), (-12.2, -7.2, z0 + 3.6))
    add_facade_quad_strip(b.bm_shop, (-15.4, -12.98), (-9.0, -12.98), z0, z0 + 6.9, 0.25, 0.85, 0.0, 0.65)
    add_striped_awning(b.bm_awning, b.bm_metal, (-15.0, -12.98), (-9.6, -12.98), z0 + 3.2, color_idx=3)
    add_tin_roof_annex(b.bm_house, b.bm_tin, b.bm_conc_dark, b.bm_metal, (-3.0, 12.8), (11.2, 7.2), z0, wall_h=3.4, pitch_h=0.9, slope_axis="Y")
    add_courtyard_tree(b.bm_trunk, b.bm_foliage, (-12.8, 12.2, z0), r=1.8, h=4.6)

    # Rotation -90° autour de Z : (+X, -Y) -> (-X, -Y) Blender = (-X, +Z) Three.js (SO !)
    return b.finalize_and_export(out_glb, rot_z_deg=-90.0)


# ---------------------------------------------------------------------------
# 3. COIN SUD-OUEST (`dekon_corner_sw.glb`) -> angle principal NE (+X, +Y)
#    Construit en canonique (+X, -Y) puis pivoté de +90° autour de Z !
#    Style Complexe R+2/R+3 Commerces & Pharmacie + GRAND PANNEAU 4x3 + Annexe tôle + Muret
# ---------------------------------------------------------------------------

def build_dekon_sw(out_glb: str) -> Dict[str, object]:
    clear_scene()
    b = DekonSceneBuilder("sw", use_travertine=False)
    z0 = 0.14
    add_sidewalk_plinth(b.bm_sidewalk, half=17.8, chamfer=4.4, h=z0)

    # Bloc d'angle R+3 (X in [1.0, +14.6], Y in [-13.8, +2.0], H = 12.6 m) : Pharmacie + étages
    h_c = 12.6
    add_box(b.bm_wall, (13.6, 15.8, h_c), (7.8, -5.9, z0 + h_c * 0.5))
    add_box(b.bm_wall, (14.1, 16.3, 0.72), (7.8, -5.9, z0 + h_c + 0.36))
    add_box(b.bm_conc_dark, (12.8, 15.0, 0.16), (7.8, -5.9, z0 + h_c + 0.08))

    # Aile commerciale R+2 le long de la rue Sud (-Y) : X in [-14.2, +1.2], Y in [-13.6, -2.0], H = 9.4 m
    h_w = 9.4
    add_box(b.bm_wall, (15.4, 11.6, h_w), (-6.5, -7.8, z0 + h_w * 0.5))
    add_box(b.bm_wall, (15.8, 12.0, 0.65), (-6.5, -7.8, z0 + h_w + 0.32))
    add_box(b.bm_conc_dark, (14.6, 10.8, 0.16), (-6.5, -7.8, z0 + h_w + 0.08))

    # Façades photo texturées sur rues Sud (-Y) et Est (+X)
    add_facade_quad_strip(b.bm_shop, (-14.2, -13.64), (1.0, -13.64), z0, z0 + h_w - 0.3, 0.0, 1.0, 0.0, 0.68)
    add_facade_quad_strip(b.bm_shop, (1.0, -13.84), (14.6, -13.84), z0, z0 + h_c - 0.4, 0.10, 0.95, 0.0, 0.97)
    add_facade_quad_strip(b.bm_shop, (14.64, -13.8), (14.64, 2.0), z0, z0 + h_c - 0.4, 0.0, 1.0, 0.0, 0.97)

    # Balcons filants 3D
    for fz in (z0 + 3.9, z0 + 7.2, z0 + 10.4):
        if fz < z0 + h_c - 1.5:
            add_balcony_row(b.bm_wall, b.bm_metal, (1.6, -13.82), (14.2, -13.82), fz, depth=1.0, n_pillars=4, floor_h=3.2)
            add_balcony_row(b.bm_wall, b.bm_metal, (14.62, -13.2), (14.62, 1.4), fz, depth=1.0, n_pillars=4, floor_h=3.2)
    for fz in (z0 + 3.9, z0 + 7.0):
        add_balcony_row(b.bm_wall, b.bm_metal, (-13.8, -13.62), (0.6, -13.62), fz, depth=0.95, n_pillars=4, floor_h=3.0)

    # Devanture "+ PHARMACIE" verte lumineuse + croix 3D en potence à l'angle !
    add_box(b.bm_green, (13.8, 0.6, 1.15), (7.8, -14.1, z0 + 3.75))
    add_signboard_box(b.bm_sign, b.bm_metal, (7.8, -14.48, z0 + 3.75), 7.4, 1.05, 0.24, 0.0, 0.01, 0.26, 0.49, 0.49)
    add_signboard_box(b.bm_sign, b.bm_metal, (14.95, -6.5, z0 + 3.75), 7.4, 1.05, 0.24, 90.0, 0.01, 0.26, 0.49, 0.49)
    add_signboard_box(b.bm_sign, b.bm_metal, (-6.5, -13.85, z0 + 3.75), 7.2, 1.00, 0.24, 0.0, 0.51, 0.26, 0.99, 0.49)
    # Croix lumineuse verte de pharmacie en saillie sur l'angle (+14.8, -14.0)
    add_box(b.bm_green, (1.1, 0.22, 0.34), (15.1, -13.7, z0 + 5.6), rot_deg=(0.0, 0.0, 45.0))
    add_box(b.bm_green, (0.34, 0.22, 1.1), (15.1, -13.7, z0 + 5.6), rot_deg=(0.0, 0.0, 45.0))
    # Vitrine pharmacie éclairée
    add_box(b.bm_glass, (6.2, 0.26, 2.8), (7.8, -13.80, z0 + 1.55))
    add_box(b.bm_win_glow, (5.4, 0.16, 2.3), (7.8, -13.68, z0 + 1.50))

    # Auvents rayés colorés sur boutiques
    add_striped_awning(b.bm_awning, b.bm_metal, (-13.6, -13.64), (-9.0, -13.64), z0 + 3.20, color_idx=0)
    add_striped_awning(b.bm_awning, b.bm_metal, (-8.4, -13.64), (-3.8, -13.64), z0 + 3.20, color_idx=1)
    add_striped_awning(b.bm_awning, b.bm_metal, (-3.2, -13.64), (0.6, -13.64), z0 + 3.20, color_idx=2)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.64, -12.0), (14.64, -7.2), z0 + 3.20, color_idx=3)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.64, -6.2), (14.64, -1.0), z0 + 3.20, color_idx=0)

    # GRAND PANNEAU PUBLICITAIRE 4x3 SUR ARMATURE MÉTALLIQUE SUR LE TOIT (tourné à 45° vers le carrefour !)
    bb_x, bb_y, bb_z = 8.4, -6.8, z0 + h_c + 0.15
    bb_w, bb_h = 8.0, 4.2
    bb_rot = Matrix.Translation(Vector((bb_x, bb_y, bb_z))) @ Matrix.Rotation(math.radians(45.0), 4, "Z")
    # 3 poteaux verticaux + jambes de force arrière + passerelle projecteurs
    for px_l in (-3.2, 0.0, 3.2):
        p1 = make_box_bm((0.20, 0.20, 5.8), (px_l, 0.0, 2.9))
        bmesh.ops.transform(p1, matrix=bb_rot, verts=p1.verts)
        append_bm(b.bm_metal, p1)
        # Jambe de force inclinée vers l'arrière (+Y local)
        brace = make_box_bm((0.14, 0.14, 4.4), (px_l, 1.3, 1.9), rot_deg=(-36.0, 0.0, 0.0))
        bmesh.ops.transform(brace, matrix=bb_rot, verts=brace.verts)
        append_bm(b.bm_metal, brace)
        # Bras de projecteur en haut du panneau
        arm = make_box_bm((0.12, 1.1, 0.10), (px_l, -0.65, 5.85))
        bmesh.ops.transform(arm, matrix=bb_rot, verts=arm.verts)
        append_bm(b.bm_metal, arm)
    # Cadre + toile 4x3 recto-verso
    add_signboard_box(b.bm_sign, b.bm_metal, (bb_x, bb_y, bb_z + 3.7), bb_w, bb_h, 0.36, 45.0, 0.01, 0.51, 0.99, 0.99, double_sided=True)

    # 2 citernes bleues Polytank + cage d'escalier sur le toit de l'aile R+2 + clims
    add_box(b.bm_wall, (4.2, 4.4, 2.4), (-9.8, -5.6, z0 + h_w + 1.2))
    add_polytank(b.bm_polytank, b.bm_conc_dark, -4.6, -5.5, z0 + h_w + 0.12)
    add_polytank(b.bm_polytank, b.bm_conc_dark, -2.2, -5.5, z0 + h_w + 0.12)
    for ax in (-10.5, -4.5, 4.5):
        add_ac_unit(b.bm_ac, b.bm_metal, (ax, -13.92, z0 + 5.6), rot_z_deg=0.0)

    # Annexe cour arrière en TÔLE ONDULÉE ROUILLÉE (+Y, -X) + MURET DE CLÔTURE + portail métal + arbre
    add_tin_roof_annex(b.bm_house, b.bm_tin, b.bm_conc_dark, b.bm_metal, (-5.5, 8.8), (14.2, 10.2), z0, wall_h=3.6, pitch_h=1.15, slope_axis="Y")
    # Petit appentis tôle accolé à droite
    add_tin_roof_annex(b.bm_house, b.bm_tin, b.bm_conc_dark, b.bm_metal, (8.6, 9.8), (8.8, 7.6), z0, wall_h=3.2, pitch_h=0.85, slope_axis="X")
    # Muret de clôture complet autour de la cour arrière + portail métallique
    add_box(b.bm_conc_dark, (31.0, 0.42, 2.35), (0.0, 16.0, z0 + 1.175))
    add_box(b.bm_conc_dark, (0.42, 28.0, 2.35), (-15.6, 2.0, z0 + 1.175))
    add_box(b.bm_conc_dark, (0.42, 14.0, 2.35), (15.2, 9.0, z0 + 1.175))
    add_box(b.bm_metal, (0.20, 3.8, 2.25), (15.32, 5.2, z0 + 1.125))
    add_courtyard_tree(b.bm_trunk, b.bm_foliage, (4.8, 3.8, z0), r=1.9, h=5.0)

    # Rotation +90° autour de Z : (+X, -Y) -> (+X, +Y) Blender = (+X, -Z) Three.js (NE !)
    return b.finalize_and_export(out_glb, rot_z_deg=90.0)


# ---------------------------------------------------------------------------
# 4. COIN SUD-EST (`dekon_corner_se.glb`) -> angle principal NO (-X, +Y)
#    Construit en canonique (+X, -Y) puis pivoté de 180° autour de Z !
#    Style Immeuble commercial R+3 béton patiné, balcons profonds, boutiques télécoms/transferts
#    rouge/jaune/vert, 2 Polytank + parabole + annexe tôle rouillée
# ---------------------------------------------------------------------------

def build_dekon_se(out_glb: str) -> Dict[str, object]:
    clear_scene()
    b = DekonSceneBuilder("se", use_travertine=False)
    z0 = 0.14
    add_sidewalk_plinth(b.bm_sidewalk, half=17.8, chamfer=4.8, h=z0)

    # Immeuble commercial R+3 en L massif béton patiné :
    # Aile Sud (-Y) : X in [-13.8, +14.2], Y in [-13.6, -1.6], H = 13.8 m
    # Retour Est (+X) : X in [2.0, +14.2], Y in [-1.6, +12.4], H = 13.8 m
    h_main = 13.8
    l_poly = [
        (-13.8, -13.6),
        (10.6, -13.6),
        (14.2, -10.0),
        (14.2, 12.2),
        (2.0, 12.2),
        (2.0, -1.4),
        (-13.8, -1.4),
    ]
    # Comme le L est non-convexe, on assemble proprement en 2 prismes convexes + angle chanfreiné !
    poly_a = [(-13.8, -13.6), (10.6, -13.6), (14.2, -10.0), (14.2, -1.4), (-13.8, -1.4)]
    add_extruded_poly(b.bm_wall, poly_a, z0, z0 + h_main)
    add_box(b.bm_wall, (12.2, 13.8, h_main), (8.1, 5.4, z0 + h_main * 0.5))
    # Corniche / parapet de toit
    add_box(b.bm_wall, (25.0, 12.6, 0.78), (-1.5, -7.5, z0 + h_main + 0.39))
    add_box(b.bm_wall, (12.8, 22.8, 0.78), (8.1, 1.0, z0 + h_main + 0.39))
    add_box(b.bm_conc_dark, (24.0, 11.4, 0.16), (-1.5, -7.5, z0 + h_main + 0.08))
    add_box(b.bm_conc_dark, (11.6, 21.4, 0.16), (8.1, 1.0, z0 + h_main + 0.08))

    # Façades photo texturées `dekon_shop_facade_diff.png`
    add_facade_quad_strip(b.bm_shop, (-13.8, -13.64), (10.6, -13.64), z0, z0 + h_main - 0.4, 0.0, 1.5, 0.0, 0.97)
    add_facade_quad_strip(b.bm_shop, (10.6, -13.64), (14.24, -10.0), z0, z0 + h_main - 0.4, 0.30, 0.70, 0.0, 0.97)
    add_facade_quad_strip(b.bm_shop, (14.24, -10.0), (14.24, 12.2), z0, z0 + h_main - 0.4, 0.0, 1.4, 0.0, 0.97)

    # Balcons profonds (1.25 m) sur les 3 étages supérieurs avec fins poteaux et garde-corps sombres
    for fz in (z0 + 4.1, z0 + 7.3, z0 + 10.5):
        add_balcony_row(b.bm_wall, b.bm_metal, (-13.4, -13.62), (10.2, -13.62), fz, depth=1.25, n_pillars=7, floor_h=3.1)
        add_balcony_row(b.bm_wall, b.bm_metal, (10.7, -13.55), (14.15, -10.1), fz, depth=1.20, n_pillars=2, floor_h=3.1)
        add_balcony_row(b.bm_wall, b.bm_metal, (14.22, -9.6), (14.22, 11.8), fz, depth=1.25, n_pillars=6, floor_h=3.1)

    # Boutiques télécoms & transfert rouge (T-MONEY), jaune (FLOOZ), vert (TRANSFERT), bleu (YAS) au RDC !
    add_box(b.bm_red, (7.6, 0.42, 1.15), (-9.6, -13.86, z0 + 3.72))
    add_signboard_box(b.bm_sign, b.bm_metal, (-9.6, -14.12, z0 + 3.72), 6.8, 0.98, 0.22, 0.0, 0.01, 0.51, 0.49, 0.74)

    add_box(b.bm_yellow, (7.6, 0.42, 1.15), (-1.4, -13.86, z0 + 3.72))
    add_signboard_box(b.bm_sign, b.bm_metal, (-1.4, -14.12, z0 + 3.72), 6.8, 0.98, 0.22, 0.0, 0.51, 0.51, 0.99, 0.74)

    add_box(b.bm_green, (7.2, 0.42, 1.15), (6.6, -13.86, z0 + 3.72))
    add_signboard_box(b.bm_sign, b.bm_metal, (6.6, -14.12, z0 + 3.72), 6.4, 0.98, 0.22, 0.0, 0.01, 0.26, 0.49, 0.49)

    add_box(b.bm_blue, (0.42, 9.2, 1.15), (14.46, -4.6, z0 + 3.72))
    add_signboard_box(b.bm_sign, b.bm_metal, (14.72, -4.6, z0 + 3.72), 7.8, 0.98, 0.22, 90.0, 0.51, 0.26, 0.99, 0.49)

    add_box(b.bm_red, (0.42, 8.8, 1.15), (14.46, 5.4, z0 + 3.72))
    add_signboard_box(b.bm_sign, b.bm_metal, (14.72, 5.4, z0 + 3.72), 7.2, 0.98, 0.22, 90.0, 0.01, 0.51, 0.49, 0.74)

    # Grande enseigne LOME DIGITAL sur le toit à l'angle
    add_signboard_box(b.bm_sign, b.bm_metal, (11.2, -10.8, z0 + h_main + 1.65), 8.6, 1.85, 0.48, 45.0, 0.01, 0.76, 0.99, 0.99, double_sided=True)

    # Auvents rayés colorés (rouge, jaune, vert, bleu)
    add_striped_awning(b.bm_awning, b.bm_metal, (-13.2, -13.64), (-6.2, -13.64), z0 + 3.15, color_idx=1)
    add_striped_awning(b.bm_awning, b.bm_metal, (-5.4, -13.64), (1.8, -13.64), z0 + 3.15, color_idx=0)
    add_striped_awning(b.bm_awning, b.bm_metal, (2.6, -13.64), (9.8, -13.64), z0 + 3.15, color_idx=3)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.24, -9.2), (14.24, -0.8), z0 + 3.15, color_idx=2)
    add_striped_awning(b.bm_awning, b.bm_metal, (14.24, 0.2), (14.24, 10.6), z0 + 3.15, color_idx=1)

    # Toit : édicule escalier + 2 citernes bleues Polytank + parabole satellite blanche + clims
    add_box(b.bm_wall, (4.8, 5.2, 2.7), (7.6, 6.4, z0 + h_main + 1.35))
    add_box(b.bm_conc_dark, (5.2, 5.6, 0.22), (7.6, 6.4, z0 + h_main + 2.76))
    add_polytank(b.bm_polytank, b.bm_conc_dark, -8.8, -6.4, z0 + h_main + 0.14)
    add_polytank(b.bm_polytank, b.bm_conc_dark, -6.2, -6.4, z0 + h_main + 0.14)
    # Parabole satellite blanche sur trépied
    add_cyl(b.bm_metal, 0.09, 0.08, 1.25, (6.5, -5.5, z0 + h_main + 0.72), segs=6)
    add_cyl(b.bm_ac, 1.05, 0.16, 0.40, (6.5, -5.5, z0 + h_main + 1.50), segs=10, rot_deg=(46.0, 0.0, 35.0), smooth=True)
    for ax in (-10.0, -3.0, 4.0):
        add_ac_unit(b.bm_ac, b.bm_metal, (ax, -13.85, z0 + 8.8), rot_z_deg=0.0)
    for ay in (-5.0, 3.0):
        add_ac_unit(b.bm_ac, b.bm_metal, (14.45, ay, z0 + 6.0), rot_z_deg=90.0)

    # Maison annexe tôle ondulée rouillée derrière dans la cour (-X, +Y) + muret + arbre
    add_tin_roof_annex(b.bm_house, b.bm_tin, b.bm_conc_dark, b.bm_metal, (-6.8, 7.6), (12.2, 10.6), z0, wall_h=3.7, pitch_h=1.1, slope_axis="Y")
    add_box(b.bm_conc_dark, (16.2, 0.40, 2.2), (-6.8, 15.6, z0 + 1.1))
    add_box(b.bm_conc_dark, (0.40, 17.4, 2.2), (-14.8, 7.0, z0 + 1.1))
    add_courtyard_tree(b.bm_trunk, b.bm_foliage, (-0.2, 12.6, z0), r=1.75, h=4.8)

    # Rotation 180° autour de Z : (+X, -Y) -> (-X, +Y) Blender = (-X, -Z) Three.js (NO !)
    return b.finalize_and_export(out_glb, rot_z_deg=180.0)


# ---------------------------------------------------------------------------
# Point d'entrée CLI
# ---------------------------------------------------------------------------

def main() -> None:
    out_dir = OUT_DIR
    if len(sys.argv) > 1 and "--" in sys.argv:
        idx = sys.argv.index("--")
        if idx + 1 < len(sys.argv):
            out_dir = sys.argv[idx + 1]
    os.makedirs(out_dir, exist_ok=True)

    builders = [
        ("dekon_corner_nw", build_dekon_nw),
        ("dekon_corner_ne", build_dekon_ne),
        ("dekon_corner_sw", build_dekon_sw),
        ("dekon_corner_se", build_dekon_se),
    ]
    report: Dict[str, object] = {}
    for key, fn in builders:
        out_path = os.path.join(out_dir, f"{key}.glb")
        report[key] = fn(out_path)
    print("DEKON_CORNERS_STATS:", json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
