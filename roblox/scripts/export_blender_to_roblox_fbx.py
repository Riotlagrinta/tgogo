import json
import os
import sys
from datetime import datetime, timezone
import bpy
from mathutils import Matrix, Vector

STUDS_PER_METER = 3.5
MAX_ROBLOX_TRIS = 20000
DECIMATE_TRIGGER_TRIS = 19500
DECIMATE_TARGET_TRIS = 18000

MODELS_DIR = r"e:\PROJETS\TGOGO\public\models"
OUT_DIR = r"e:\PROJETS\TGOGO\roblox\assets-fbx"
MANIFEST_PATH = os.path.join(OUT_DIR, "MANIFEST.json")

MODEL_SPECS = [
    # Landmarks / Monuments / Dekon
    {"name": "hotel_2_fevrier", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_Hotel2Fevrier"},
    {"name": "dekon_corner_nw", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_DekonNW"},
    {"name": "dekon_corner_ne", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_DekonNE"},
    {"name": "dekon_corner_sw", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_DekonSW"},
    {"name": "dekon_corner_se", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_DekonSE"},
    {"name": "cathedrale_lome", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_CathedraleLome"},
    {"name": "grand_marche", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_GrandMarche"},
    {"name": "palais_de_lome", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_PalaisDeLome"},
    {"name": "monument_independance", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_MonumentIndependance"},
    {"name": "maquis_mono", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_MaquisMono"},
    {"name": "garage_228", "category": "landmark", "roblox_target_anchor": "LandmarkAnchor_Garage228"},
    # Vehicles
    {"name": "zem125", "category": "vehicle", "roblox_target_anchor": "VehicleAnchor_Zem125"},
    {"name": "dr160", "category": "vehicle", "roblox_target_anchor": "VehicleAnchor_Dr160"},
    {"name": "trail150", "category": "vehicle", "roblox_target_anchor": "VehicleAnchor_Trail150"},
    {"name": "taxi", "category": "vehicle", "roblox_target_anchor": "VehicleAnchor_Taxi"},
    {"name": "prado", "category": "vehicle", "roblox_target_anchor": "VehicleAnchor_Prado"},
]


def ensure_object_mode() -> None:
    obj = bpy.context.view_layer.objects.active
    if obj and obj.mode != "OBJECT":
        bpy.ops.object.mode_set(mode="OBJECT")


def count_mesh_tris(mesh_objs) -> int:
    depsgraph = bpy.context.evaluated_depsgraph_get()
    total = 0
    for obj in mesh_objs:
        eval_obj = obj.evaluated_get(depsgraph)
        mesh = eval_obj.data
        mesh.calc_loop_triangles()
        total += len(mesh.loop_triangles)
    return total


def count_single_mesh_tris(obj) -> int:
    obj.data.calc_loop_triangles()
    return len(obj.data.loop_triangles)


def compute_world_bounds(mesh_objs):
    min_v = Vector((float("inf"), float("inf"), float("inf")))
    max_v = Vector((float("-inf"), float("-inf"), float("-inf")))
    has_verts = False
    for obj in mesh_objs:
        mw = obj.matrix_world
        for v in obj.data.vertices:
            has_verts = True
            co = mw @ v.co
            if co.x < min_v.x:
                min_v.x = co.x
            if co.y < min_v.y:
                min_v.y = co.y
            if co.z < min_v.z:
                min_v.z = co.z
            if co.x > max_v.x:
                max_v.x = co.x
            if co.y > max_v.y:
                max_v.y = co.y
            if co.z > max_v.z:
                max_v.z = co.z
    if not has_verts:
        return Vector((0.0, 0.0, 0.0)), Vector((0.0, 0.0, 0.0))
    return min_v, max_v


def decimate_if_needed(mesh_objs, target_tris: int = DECIMATE_TARGET_TRIS) -> tuple[int, int, bool]:
    initial_tris = count_mesh_tris(mesh_objs)
    if initial_tris <= DECIMATE_TRIGGER_TRIS:
        return initial_tris, initial_tris, False

    current_tris = initial_tris
    # Sort largest meshes first so tiny detail pieces aren't destroyed
    sorted_objs = sorted(mesh_objs, key=count_single_mesh_tris, reverse=True)

    for attempt in range(3):
        if current_tris <= 18500:
            break
        ratio = max(0.05, min(0.98, (target_tris * (0.95 ** attempt)) / current_tris))
        for obj in sorted_objs:
            obj_tris = count_single_mesh_tris(obj)
            if obj_tris < 100:
                continue
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            mod = obj.modifiers.new(name="RobloxDecimate", type="DECIMATE")
            mod.decimate_type = "COLLAPSE"
            mod.ratio = ratio
            mod.use_collapse_triangulate = True
            bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.context.view_layer.update()
        current_tris = count_mesh_tris(mesh_objs)

    return initial_tris, current_tris, True


def process_model(spec: dict) -> dict:
    name = spec["name"]
    glb_path = os.path.join(MODELS_DIR, f"{name}.glb")
    out_fbx = os.path.join(OUT_DIR, f"{name}.fbx")

    if not os.path.exists(glb_path):
        raise FileNotFoundError(f"Missing GLB file: {glb_path}")

    # 1. Reset clean empty scene
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Set metric units at 1.0 (1 Blender unit = 1 stud after scaling by 3.5)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0

    # 2. Import GLB
    bpy.ops.import_scene.gltf(filepath=glb_path)
    ensure_object_mode()
    bpy.context.view_layer.update()

    # Flatten hierarchy preserving world transforms
    all_objs = list(scene.objects)
    for obj in all_objs:
        if obj.parent is not None:
            world_mat = obj.matrix_world.copy()
            obj.parent = None
            obj.matrix_world = world_mat

    bpy.context.view_layer.update()

    # Remove non-mesh objects and empty meshes
    mesh_objs = []
    for obj in list(scene.objects):
        if obj.type != "MESH" or len(obj.data.vertices) == 0:
            bpy.data.objects.remove(obj, do_unlink=True)
        else:
            # Make mesh data single-user so modifiers & transform_apply never fail
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            mesh_objs.append(obj)

    if not mesh_objs:
        raise RuntimeError(f"No MESH objects found in {glb_path}")

    # Apply any existing modifiers first
    for obj in mesh_objs:
        if obj.modifiers:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            for mod in list(obj.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)

    # 3. Decimate if > 19,500 tris
    initial_tris, final_tris, decimated = decimate_if_needed(mesh_objs)

    # 4. Calibrate Scale (3.5 studs/m), center X/Y at 0, align z_min = 0.0
    min_m, max_m = compute_world_bounds(mesh_objs)
    size_m = max_m - min_m
    cx = 0.5 * (min_m.x + max_m.x)
    cy = 0.5 * (min_m.y + max_m.y)

    calib_matrix = Matrix.Scale(STUDS_PER_METER, 4) @ Matrix.Translation(Vector((-cx, -cy, -min_m.z)))
    for obj in mesh_objs:
        obj.matrix_world = calib_matrix @ obj.matrix_world

    bpy.context.view_layer.update()

    # Apply transforms (location, rotation, scale) on all meshes
    bpy.ops.object.select_all(action="DESELECT")
    for obj in mesh_objs:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = mesh_objs[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.context.view_layer.update()

    # Verify calibrated bounding box in Blender space
    min_s, max_s = compute_world_bounds(mesh_objs)
    size_b = max_s - min_s  # Blender: X=width, Y=depth, Z=height

    # In Roblox Studio (axis_forward='-Z', axis_up='Y'), Blender (X, Y, Z) maps to Roblox (X, Z, Y)
    size_studs_roblox = [round(size_b.x, 3), round(size_b.z, 3), round(size_b.y, 3)]
    size_meters_roblox = [round(size_m.x, 3), round(size_m.z, 3), round(size_m.y, 3)]

    # 5. Pack external images if any, then export binary FBX
    if bpy.data.images:
        try:
            bpy.ops.file.pack_all()
        except Exception as exc:
            print(f"[WARN] pack_all skipped for {name}: {exc}")

    bpy.ops.export_scene.fbx(
        filepath=out_fbx,
        use_selection=False,
        global_scale=1.0,
        apply_unit_scale=False,
        apply_scale_options="FBX_SCALE_ALL",
        axis_forward="-Z",
        axis_up="Y",
        path_mode="COPY",
        embed_textures=True,
        mesh_smooth_type="FACE",
        bake_anim=False,
    )

    if not os.path.exists(out_fbx):
        raise RuntimeError(f"FBX export failed, file missing: {out_fbx}")

    file_size_kb = round(os.path.getsize(out_fbx) / 1024.0, 2)
    final_tris = count_mesh_tris(mesh_objs)

    print(
        f"[OK] {name}: tris={initial_tris}->{final_tris} (decimated={decimated}), "
        f"size_studs(X,Y_up,Z)={size_studs_roblox}, z_min={min_s.z:.4f}, "
        f"fbx_kb={file_size_kb}, meshes={len(mesh_objs)}"
    )

    return {
        "name": name,
        "category": spec["category"],
        "file": f"{name}.fbx",
        "size_kb": file_size_kb,
        "tris": final_tris,
        "initial_tris": initial_tris,
        "decimated": decimated,
        "mesh_parts": len(mesh_objs),
        "size_studs": size_studs_roblox,
        "size_meters": size_meters_roblox,
        "ground_z_min": round(min_s.z, 5),
        "roblox_target_anchor": spec["roblox_target_anchor"],
    }


def main() -> int:
    os.makedirs(OUT_DIR, exist_ok=True)
    results = []
    errors = []

    for spec in MODEL_SPECS:
        try:
            entry = process_model(spec)
            results.append(entry)
        except Exception as exc:
            msg = f"[ERR] {spec['name']}: {exc}"
            print(msg, file=sys.stderr)
            errors.append({"name": spec["name"], "error": str(exc)})

    manifest = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "blender_version": bpy.app.version_string,
        "studs_per_meter": STUDS_PER_METER,
        "max_roblox_tris": MAX_ROBLOX_TRIS,
        "axis_convention": "Roblox Y-Up: size_studs = [X_width, Y_height, Z_depth], ground base at Y = 0",
        "roblox_studio_import_guide": {
            "tool": "Roblox Studio -> Avatar / Home -> Import 3D",
            "recommended_settings": {
                "File Dimensions / Scale Unit": "Studs (1 FBX unit = 1 stud; already scaled x3.5 from meters)",
                "Insert Location": "Origin (pivot is centered X/Z with base flush at Y = 0)",
                "Anchored": True,
                "Merge Meshes": "Optional (keep separate if multi-material/part coloring is desired, or Enable if single MeshPart < 20k tris)",
                "Upload Textures": True,
            },
            "placement": "Move imported Model/MeshPart to match the corresponding Anchor Part position in Workspace (roblox_target_anchor), keeping base Y flush with ground.",
        },
        "total_models": len(results),
        "models": results,
        "errors": errors,
    }

    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)

    print(f"[DONE] Exported {len(results)}/{len(MODEL_SPECS)} models to {OUT_DIR}. Errors: {len(errors)}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
