r"""
Script de rendu studio + audit glTF round-trip (Blender 5.3.1 — Cycles CPU)
Génère 3 planches PNG haute lisibilité dans :
  C:\Users\LENOVO\.gemini\antigravity\brain\5dffb251-daff-4c56-b3ef-deb6d4c6b4b1\scratch\blender_previews\
    - contact_vehicles.png   (5 véhicules : vue 3/4 avant + vue 3/4 arrière)
    - contact_character.png  (4 vues : défaut face, dos, avec Casque, avec Boubou)
    - contact_landmarks.png  (4 lieux cultes de Lomé en vue héroïque 3/4)

Exécution :
  "C:\Program Files\Blender Foundation\Blender 5.3\blender.exe" --background --python e:\PROJETS\TGOGO\assets-src\blender\render_previews.py
"""

from __future__ import annotations

import json
import math
import os
import sys
from typing import Dict, List, Optional, Sequence, Tuple

import bpy
import numpy as np
from mathutils import Euler, Vector

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.abspath(os.path.join(SCRIPT_DIR, "..", ".."))
MODELS_DIR = os.path.join(PROJECT_ROOT, "public", "models")
BRAIN_DIR = r"C:\Users\LENOVO\.gemini\antigravity\brain\5dffb251-daff-4c56-b3ef-deb6d4c6b4b1"
PREVIEW_DIR = os.path.join(BRAIN_DIR, "scratch", "blender_previews")


def setup_studio(res_x: int, res_y: int, samples: int = 16) -> bpy.types.Object:
    """Configure une scène Cycles CPU rapide et propre avec éclairage studio tropical."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 4
    scene.cycles.diffuse_bounces = 2
    scene.cycles.glossy_bounces = 2
    scene.cycles.transmission_bounces = 2
    scene.cycles.transparent_max_bounces = 2
    scene.render.resolution_x = res_x
    scene.render.resolution_y = res_y
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "AgX"

    # Ciel studio doux bleu-crème (éclairage ambiant propre)
    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    if bg is not None:
        bg.inputs["Color"].default_value = (0.74, 0.80, 0.88, 1.0)
        bg.inputs["Strength"].default_value = 0.72

    # Soleil chaud Lomé (clé principale venant de l'avant-gauche-haut)
    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 3.2
    sun_data.angle = math.radians(3.5)
    sun_data.color = (1.0, 0.96, 0.88)
    sun_obj = bpy.data.objects.new("KeySun", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = Euler((math.radians(48), math.radians(-18), math.radians(35)), "XYZ")

    # Contre-jour / Rim light subtil pour détacher les chromes et silhouettes
    rim_data = bpy.data.lights.new("RimSun", type="SUN")
    rim_data.energy = 1.2
    rim_data.angle = math.radians(8.0)
    rim_data.color = (0.82, 0.90, 1.0)
    rim_obj = bpy.data.objects.new("RimSun", rim_data)
    bpy.context.collection.objects.link(rim_obj)
    rim_obj.rotation_euler = Euler((math.radians(-42), math.radians(24), math.radians(-145)), "XYZ")

    # Caméra
    cam_data = bpy.data.cameras.new("StudioCam")
    cam_data.lens = 48.0
    cam_data.clip_start = 0.05
    cam_data.clip_end = 500.0
    cam_obj = bpy.data.objects.new("StudioCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj
    return cam_obj


def add_studio_floor(radius: float) -> bpy.types.Object:
    """Ajoute un sol studio gris-sable clair posé à z = -0.002 pour recevoir les ombres."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=radius, depth=0.04, location=(0.0, 0.0, -0.021))
    floor = bpy.context.active_object
    floor.name = "__studio_floor"
    mat = bpy.data.materials.new("__floor_mat")
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.64, 0.66, 0.68, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.85
    floor.data.materials.append(mat)
    return floor


def compute_imported_bounds(objs: Sequence[bpy.types.Object]) -> Tuple[Vector, Vector]:
    bpy.context.view_layer.update()
    mn = Vector((float("inf"), float("inf"), float("inf")))
    mx = Vector((float("-inf"), float("-inf"), float("-inf")))
    for o in objs:
        if o.type != "MESH" or o.hide_render:
            continue
        for c in o.bound_box:
            wc = o.matrix_world @ Vector(c)
            for k in range(3):
                mn[k] = min(mn[k], wc[k])
                mx[k] = max(mx[k], wc[k])
    return mn, mx


def aim_camera(
    cam: bpy.types.Object,
    center: Vector,
    radius: float,
    azim_deg: float,
    elev_deg: float,
    dist_mult: float = 2.55,
) -> None:
    az = math.radians(azim_deg)
    el = math.radians(elev_deg)
    dist = max(radius * dist_mult, 0.8)
    # azim=0 -> face avant -Y; azim=+35 -> 3/4 avant-gauche (+X, -Y)
    pos = center + Vector(
        (
            math.sin(az) * math.cos(el) * dist,
            -math.cos(az) * math.cos(el) * dist,
            math.sin(el) * dist,
        )
    )
    cam.location = pos
    direction = (center - pos).normalized()
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def render_glb_tile(
    glb_path: str,
    out_png: str,
    res_x: int,
    res_y: int,
    azim_deg: float,
    elev_deg: float,
    dist_mult: float = 2.45,
    hide_nodes: Sequence[str] = (),
    pose_rotations_deg: Optional[Dict[str, Tuple[float, float, float]]] = None,
    samples: int = 16,
    audit: bool = False,
) -> Optional[Dict[str, object]]:
    cam = setup_studio(res_x, res_y, samples=samples)
    bpy.ops.import_scene.gltf(filepath=glb_path)

    imported = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    all_imported = [o for o in bpy.context.scene.objects if o.type in ("MESH", "EMPTY")]

    audit_info: Optional[Dict[str, object]] = None
    if audit:
        bpy.context.view_layer.update()
        depsgraph = bpy.context.evaluated_depsgraph_get()
        total_tris = 0
        nodes_map: Dict[str, object] = {}
        all_mats = set()
        g_min = Vector((float("inf"), float("inf"), float("inf")))
        g_max = Vector((float("-inf"), float("-inf"), float("-inf")))
        for o in all_imported:
            wp = o.matrix_world.translation
            if o.type == "EMPTY":
                nodes_map[o.name] = {
                    "type": "EMPTY",
                    "parent": o.parent.name if o.parent else None,
                    "local_pivot": [round(o.location.x, 4), round(o.location.y, 4), round(o.location.z, 4)],
                    "world_pivot": [round(wp.x, 4), round(wp.y, 4), round(wp.z, 4)],
                }
                continue
            eo = o.evaluated_get(depsgraph)
            me = eo.to_mesh()
            me.calc_loop_triangles()
            tris = len(me.loop_triangles)
            total_tris += tris
            omin = Vector((float("inf"), float("inf"), float("inf")))
            omax = Vector((float("-inf"), float("-inf"), float("-inf")))
            for v in me.vertices:
                wc = eo.matrix_world @ v.co
                for k in range(3):
                    g_min[k] = min(g_min[k], wc[k])
                    g_max[k] = max(g_max[k], wc[k])
                    omin[k] = min(omin[k], wc[k])
                    omax[k] = max(omax[k], wc[k])
            eo.to_mesh_clear()
            for m in o.data.materials:
                if m is not None:
                    all_mats.add(m.name)
            nodes_map[o.name] = {
                "tris": tris,
                "parent": o.parent.name if o.parent else None,
                "local_pivot": [round(o.location.x, 4), round(o.location.y, 4), round(o.location.z, 4)],
                "world_pivot": [round(wp.x, 4), round(wp.y, 4), round(wp.z, 4)],
                "z_min": round(omin.z, 4),
            }
        audit_info = {
            "file_kb": round(os.path.getsize(glb_path) / 1024.0, 1),
            "tris": total_tris,
            "size": [round(g_max.x - g_min.x, 3), round(g_max.y - g_min.y, 3), round(g_max.z - g_min.z, 3)],
            "z_min": round(g_min.z, 4),
            "materials": sorted(all_mats),
            "nodes": nodes_map,
        }

    # Masque éventuellement certains nœuds (ex: Helmet ou BoubouSkirt sur character)
    for o in imported:
        if o.name in hide_nodes:
            o.hide_render = True
            o.hide_viewport = True

    # Pose articulée optionnelle pour vérifier les pivots coudes/genoux/hanches
    if pose_rotations_deg:
        for o in all_imported:
            if o.name in pose_rotations_deg:
                rx, ry, rz = pose_rotations_deg[o.name]
                o.rotation_mode = "XYZ"
                o.rotation_euler = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ")
        bpy.context.view_layer.update()

    mn, mx = compute_imported_bounds(imported)
    center = (mn + mx) * 0.5
    extent = mx - mn
    radius = max(extent.length * 0.5, 0.5)

    add_studio_floor(radius * 4.5)
    aim_camera(cam, center, radius, azim_deg=azim_deg, elev_deg=elev_deg, dist_mult=dist_mult)

    bpy.context.scene.render.filepath = out_png
    bpy.ops.render.render(write_still=True)
    return audit_info


def stitch_contact_sheet(
    tile_paths: Sequence[str],
    cols: int,
    rows: int,
    out_path: str,
    border: int = 8,
) -> None:
    """Assemble des tuiles PNG de mêmes dimensions en une planche contact propre via numpy."""
    imgs: List[np.ndarray] = []
    tw = th = 0
    for p in tile_paths:
        im = bpy.data.images.load(p, check_existing=False)
        tw, th = im.size[0], im.size[1]
        arr = np.array(im.pixels[:], dtype=np.float32).reshape((th, tw, 4))
        imgs.append(arr)
        bpy.data.images.remove(im)

    sheet_w = cols * tw + (cols + 1) * border
    sheet_h = rows * th + (rows + 1) * border
    canvas = np.ones((sheet_h, sheet_w, 4), dtype=np.float32)
    # Fond gris anthracite élégant entre tuiles
    canvas[:, :, 0] = 0.10
    canvas[:, :, 1] = 0.11
    canvas[:, :, 2] = 0.13
    canvas[:, :, 3] = 1.0

    # Note: Blender stocke l'origine image en bas-gauche (row 0 = bas)
    for idx, arr in enumerate(imgs):
        r = idx // cols
        c = idx % cols
        y_top_row = rows - 1 - r
        y0 = border + y_top_row * (th + border)
        x0 = border + c * (tw + border)
        canvas[y0 : y0 + th, x0 : x0 + tw, :] = arr

    out_img = bpy.data.images.new("__sheet", width=sheet_w, height=sheet_h, alpha=True)
    out_img.pixels.foreach_set(canvas.ravel())
    out_img.filepath_raw = out_path
    out_img.file_format = "PNG"
    out_img.save()
    bpy.data.images.remove(out_img)


def main() -> None:
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    os.makedirs(BRAIN_DIR, exist_ok=True)
    tmp_dir = os.path.join(PREVIEW_DIR, "_tiles")
    os.makedirs(tmp_dir, exist_ok=True)

    only_mode = ""
    if "--" in sys.argv:
        extra = sys.argv[sys.argv.index("--") + 1 :]
        if "--only" in extra:
            idx = extra.index("--only")
            if idx + 1 < len(extra):
                only_mode = extra[idx + 1].strip().lower()

    full_audit: Dict[str, object] = {}

    # 1. Planche Véhicules (uniquement en mode complet)
    if not only_mode or only_mode == "vehicles":
        vehicles = ["zem125.glb", "dr160.glb", "trail150.glb", "taxi.glb", "prado.glb"]
        veh_tiles_front: List[str] = []
        veh_tiles_rear: List[str] = []
        for v in vehicles:
            glb = os.path.join(MODELS_DIR, v)
            pf = os.path.join(tmp_dir, f"{v}_f.png")
            pr = os.path.join(tmp_dir, f"{v}_r.png")
            info = render_glb_tile(glb, pf, 480, 380, azim_deg=38.0, elev_deg=20.0, dist_mult=2.25, samples=14, audit=True)
            full_audit[v] = info
            render_glb_tile(glb, pr, 480, 380, azim_deg=-142.0, elev_deg=20.0, dist_mult=2.25, samples=14, audit=False)
            veh_tiles_front.append(pf)
            veh_tiles_rear.append(pr)

        vehicles_sheet = os.path.join(PREVIEW_DIR, "contact_vehicles.png")
        stitch_contact_sheet(veh_tiles_front + veh_tiles_rear, cols=5, rows=2, out_path=vehicles_sheet)
        print(f"[PREVIEW] {vehicles_sheet}")

    # 2. Planche Personnage V2 (2x2 : face 3/4, 3/4 dos, avec casque jet, posture assise moto)
    if not only_mode or only_mode in ("v2", "character"):
        char_glb = os.path.join(MODELS_DIR, "character.glb")
        # En Blender Z-up, avant = -Y :
        #   - Pour un membre vers -Z, rot_x < 0 le projette vers -Y (avant) !
        #   - Pour Torso vers +Z, rot_x > 0 le penche vers -Y (avant) !
        moto_pose = {
            "Torso": (14.0, 0.0, 0.0),
            "ArmL": (-54.0, 0.0, -8.0),
            "ArmR": (-54.0, 0.0, 8.0),
            "ForearmL": (-24.0, 0.0, 0.0),
            "ForearmR": (-24.0, 0.0, 0.0),
            "ThighL": (-72.0, 0.0, 10.0),
            "ThighR": (-72.0, 0.0, -10.0),
            "ShinL": (76.0, 0.0, 0.0),
            "ShinR": (76.0, 0.0, 0.0),
        }
        char_specs = [
            ("char_v2_front.png", 22.0, 8.0, 2.72, ("Helmet", "BoubouSkirt"), None, True),
            ("char_v2_back.png", 150.0, 10.0, 2.72, ("Helmet", "BoubouSkirt"), None, False),
            ("char_v2_helmet.png", 30.0, 8.0, 2.68, ("BoubouSkirt",), None, False),
            ("char_v2_moto.png", 48.0, 12.0, 2.68, ("BoubouSkirt",), moto_pose, False),
        ]
        char_tiles: List[str] = []
        for fname, az, el, dm, hide, pose, do_audit in char_specs:
            tp = os.path.join(tmp_dir, fname)
            info = render_glb_tile(
                char_glb, tp, 560, 620,
                azim_deg=az, elev_deg=el, dist_mult=dm,
                hide_nodes=hide, pose_rotations_deg=pose, samples=16, audit=do_audit,
            )
            if do_audit and info is not None:
                full_audit["character.glb"] = info
            char_tiles.append(tp)

        char_sheet = os.path.join(BRAIN_DIR, "contact_character_v2.png")
        stitch_contact_sheet(char_tiles, cols=2, rows=2, out_path=char_sheet)
        print(f"[PREVIEW] {char_sheet}")

    # 3. Planche Cathédrale du Sacré-Cœur de Lomé (2 vues : 3/4 façade héroïque + 3/4 chevet/abside)
    if not only_mode or only_mode in ("v2", "cathedrale"):
        cath_glb = os.path.join(MODELS_DIR, "cathedrale_lome.glb")
        if os.path.exists(cath_glb):
            c_front = os.path.join(tmp_dir, "cath_front.png")
            c_rear = os.path.join(tmp_dir, "cath_rear.png")
            info = render_glb_tile(
                cath_glb, c_front, 760, 640,
                azim_deg=30.0, elev_deg=15.0, dist_mult=2.62, samples=16, audit=True,
            )
            full_audit["cathedrale_lome.glb"] = info
            render_glb_tile(
                cath_glb, c_rear, 760, 640,
                azim_deg=-138.0, elev_deg=20.0, dist_mult=2.62, samples=16, audit=False,
            )
            cath_sheet = os.path.join(BRAIN_DIR, "contact_cathedrale.png")
            stitch_contact_sheet([c_front, c_rear], cols=2, rows=1, out_path=cath_sheet)
            print(f"[PREVIEW] {cath_sheet}")

    # 4. Planche Landmarks Lomé existants (mode complet uniquement)
    if not only_mode or only_mode == "landmarks":
        landmarks = [
            ("palais_de_lome.glb", 28.0, 22.0, 2.35),
            ("maquis_mono.glb", 34.0, 22.0, 2.25),
            ("grand_marche.glb", 32.0, 24.0, 2.35),
            ("garage_228.glb", 24.0, 18.0, 2.25),
        ]
        lm_tiles: List[str] = []
        for lname, az, el, dm in landmarks:
            glb = os.path.join(MODELS_DIR, lname)
            tp = os.path.join(tmp_dir, f"{lname}.png")
            info = render_glb_tile(glb, tp, 720, 500, azim_deg=az, elev_deg=el, dist_mult=dm, samples=16, audit=True)
            full_audit[lname] = info
            lm_tiles.append(tp)

        lm_sheet = os.path.join(PREVIEW_DIR, "contact_landmarks.png")
        stitch_contact_sheet(lm_tiles, cols=2, rows=2, out_path=lm_sheet)
        print(f"[PREVIEW] {lm_sheet}")

    # Nettoyage des tuiles temporaires & éventuels fichiers probe
    for f in os.listdir(tmp_dir):
        try:
            os.remove(os.path.join(tmp_dir, f))
        except OSError:
            pass
    try:
        os.rmdir(tmp_dir)
    except OSError:
        pass
    for probe in ("_probe.png", "_probe_cycles.png"):
        pp = os.path.join(PREVIEW_DIR, probe)
        if os.path.exists(pp):
            os.remove(pp)

    # Sauvegarde du rapport d'audit JSON complet
    audit_json_path = os.path.join(PREVIEW_DIR, "gltf_audit_v2.json")
    with open(audit_json_path, "w", encoding="utf-8") as fh:
        json.dump(full_audit, fh, indent=2)
    print(f"[AUDIT_SAVED] {audit_json_path}")


if __name__ == "__main__":
    main()
