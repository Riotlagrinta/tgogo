"""
Générateur de données cartographiques réelles de Lomé pour TGOGO Roblox (Luau).

Lit :
  - public/map/lome-core.json
  - public/map/tiles/tile_*.json

Génère (dans roblox/src/ReplicatedStorage/LomeData/) :
  - MapConfig.luau
  - LandmarksData.luau
  - RoadsData.luau
  - BuildingsChunks/Chunk_1.luau .. Chunk_8.luau
"""

from __future__ import annotations

import glob
import json
import math
import os
import zlib
from pathlib import Path
from typing import Any

from shapely.geometry import Point, Polygon

REPO_ROOT = Path(__file__).resolve().parents[2]
LOME_CORE_PATH = REPO_ROOT / "public" / "map" / "lome-core.json"
TILES_GLOB = str(REPO_ROOT / "public" / "map" / "tiles" / "tile_*.json")
OUT_DIR = REPO_ROOT / "roblox" / "src" / "ReplicatedStorage" / "LomeData"
CHUNKS_DIR = OUT_DIR / "BuildingsChunks"

STUDS_PER_METER = 3.5
ORIGIN_LOCAL_X = 1060.0
ORIGIN_LOCAL_Z = -883.8

TARGET_BUILDINGS = 2400
NUM_CHUNKS = 8
MAX_ROADS = 280
MAX_SEGMENTS = 1600
MAX_CHUNK_BYTES = 80 * 1024

VALID_CATS = {"house_tin", "compound", "shop_mid", "tower", "institution"}
VALID_ROOF_TYPES = {"gable", "hip", "flat"}


def to_rx(lx: float) -> float:
    return round((lx - ORIGIN_LOCAL_X) * STUDS_PER_METER, 1)


def to_rz(lz: float) -> float:
    return round((lz - ORIGIN_LOCAL_Z) * STUDS_PER_METER, 1)


def lua_str(value: str) -> str:
    escaped = (
        value.replace("\\", "\\\\")
        .replace('"', '\\"')
        .replace("\n", "\\n")
        .replace("\r", "\\r")
        .replace("\t", "\\t")
    )
    return f'"{escaped}"'


def hex_to_rgb(hex_str: str | None, fallback: tuple[int, int, int] = (230, 223, 211)) -> tuple[int, int, int]:
    s = (hex_str or "").strip().lstrip("#")
    if len(s) != 6:
        return fallback
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return fallback


def fmt_rgb(rgb: tuple[int, int, int]) -> str:
    return f"{{ r = {rgb[0]}, g = {rgb[1]}, b = {rgb[2]} }}"


def compute_obb_studs(pts_local: list[tuple[float, float]]) -> tuple[float, float, float, float, float]:
    poly = Polygon(pts_local)
    if not poly.is_valid:
        poly = poly.buffer(0)

    if poly.is_empty or poly.area < 1e-3:
        xs = [p[0] for p in pts_local]
        zs = [p[1] for p in pts_local]
        cx_m = sum(xs) / len(xs)
        cz_m = sum(zs) / len(zs)
        w_s = max(1.0, (max(xs) - min(xs)) * STUDS_PER_METER)
        d_s = max(1.0, (max(zs) - min(zs)) * STUDS_PER_METER)
        return (to_rx(cx_m), to_rz(cz_m), round(w_s, 1), round(d_s, 1), 0.0)

    rect = poly.minimum_rotated_rectangle
    coords = list(rect.exterior.coords)
    if len(coords) < 4:
        c = poly.centroid
        minx, minz, maxx, maxz = poly.bounds
        return (
            to_rx(c.x),
            to_rz(c.y),
            round(max(1.0, (maxx - minx) * STUDS_PER_METER), 1),
            round(max(1.0, (maxz - minz) * STUDS_PER_METER), 1),
            0.0,
        )

    p0, p1, p2 = coords[0], coords[1], coords[2]
    e1x, e1z = p1[0] - p0[0], p1[1] - p0[1]
    e2x, e2z = p2[0] - p1[0], p2[1] - p1[1]
    len1 = math.hypot(e1x, e1z)
    len2 = math.hypot(e2x, e2z)

    if len1 >= len2:
        w_m, d_m = len1, len2
        vx, vz = e1x, e1z
    else:
        w_m, d_m = len2, len1
        vx, vz = e2x, e2z

    # Canonicalize direction into (-pi/2, pi/2]
    if vx < 0 or (abs(vx) < 1e-9 and vz > 0):
        vx, vz = -vx, -vz

    rot_y = round(math.atan2(-vz, vx), 3)
    if rot_y == -0.0:
        rot_y = 0.0

    c = rect.centroid
    return (
        to_rx(c.x),
        to_rz(c.y),
        round(w_m * STUDS_PER_METER, 1),
        round(d_m * STUDS_PER_METER, 1),
        rot_y,
    )


def resample_coastline(pts: list[list[float]], max_seg_m: float = 120.0) -> list[tuple[float, float]]:
    if len(pts) < 2:
        return [(to_rx(p[0]), to_rz(p[1])) for p in pts]

    out: list[tuple[float, float]] = []
    for i in range(len(pts) - 1):
        x0, z0 = float(pts[i][0]), float(pts[i][1])
        x1, z1 = float(pts[i + 1][0]), float(pts[i + 1][1])
        seg_len = math.hypot(x1 - x0, z1 - z0)
        steps = max(1, math.ceil(seg_len / max_seg_m))
        for s in range(steps):
            t = s / steps
            out.append((to_rx(x0 + (x1 - x0) * t), to_rz(z0 + (z1 - z0) * t)))
    out.append((to_rx(float(pts[-1][0])), to_rz(float(pts[-1][1]))))
    return out


def build_landmarks(core: dict[str, Any]) -> list[dict[str, Any]]:
    landmarks_by_id = {lm["id"]: lm for lm in core.get("landmarks", [])}
    monuments_by_id = {m["id"]: m for m in core.get("monuments", [])}

    def nearest_road_spawn(lx: float, lz: float, min_dist_m: float) -> tuple[float, float]:
        best: tuple[float, float, float] | None = None
        for r in core.get("roads", []):
            for px, pz in r.get("points", []):
                dist = math.hypot(px - lx, pz - lz)
                if dist >= min_dist_m and (best is None or dist < best[0]):
                    best = (dist, float(px), float(pz))
        if best is not None:
            return (to_rx(best[1]), to_rz(best[2]))
        return (to_rx(lx), to_rz(lz + min_dist_m))

    entries: list[dict[str, Any]] = []

    # 1. Carrefour de Dekon (origine 0, 0)
    entries.append(
        {
            "id": "carrefour_dekon",
            "name": "Carrefour de Dékon",
            "subtitle": "Cœur commerçant • Bd du 13 Janvier",
            "x": 0.0,
            "z": 0.0,
            "spawnX": -155.0,
            "spawnZ": 10.0,
            "rotationY": 0,
            "exclusionRadius": 115,
            "enterable": False,
            "interiorId": None,
            "accent": (250, 204, 21),
            "anchorName": "LandmarkAnchor_CarrefourDekon",
        }
    )

    # 2..5 Enterable landmarks from lome-core.json
    enterable_specs = [
        ("hotel_2_fevrier", "LandmarkAnchor_Hotel2Fevrier"),
        ("garage_228", "LandmarkAnchor_Garage228"),
        ("maquis_mono", "LandmarkAnchor_MaquisMono"),
        ("grand_marche", "LandmarkAnchor_GrandMarche"),
    ]
    for lm_id, anchor_name in enterable_specs:
        lm = landmarks_by_id[lm_id]
        px, pz = float(lm["position"][0]), float(lm["position"][1])
        ex, ez = float(lm["entrancePosition"][0]), float(lm["entrancePosition"][1])
        entries.append(
            {
                "id": lm_id,
                "name": str(lm["name"]),
                "subtitle": str(lm["subtitle"]),
                "x": to_rx(px),
                "z": to_rz(pz),
                "spawnX": to_rx(ex),
                "spawnZ": to_rz(ez),
                "rotationY": round(float(lm.get("rotationY", 0)), 3),
                "exclusionRadius": round(float(lm["exclusionRadius"]) * STUDS_PER_METER, 1),
                "enterable": True,
                "interiorId": lm_id,
                "accent": hex_to_rgb(lm.get("accentColor")),
                "anchorName": anchor_name,
            }
        )

    # 6. Cathedrale du Sacre-Coeur
    cath_x, cath_z = 1537.4, 439.0
    cath_spawn_x, cath_spawn_z = nearest_road_spawn(cath_x, cath_z, 33.0)
    entries.append(
        {
            "id": "cathedrale_lome",
            "name": "Cathédrale du Sacré-Cœur",
            "subtitle": "Monument historique • Assigamé",
            "x": to_rx(cath_x),
            "z": to_rz(cath_z),
            "spawnX": cath_spawn_x,
            "spawnZ": cath_spawn_z,
            "rotationY": 0.15,
            "exclusionRadius": 98,
            "enterable": False,
            "interiorId": None,
            "accent": (234, 179, 8),
            "anchorName": "LandmarkAnchor_CathedraleLome",
        }
    )

    # 7 & 8 Monuments from lome-core.json
    monument_specs = [
        ("monument_independance", (245, 158, 11), "LandmarkAnchor_MonumentIndependance"),
        ("palais_de_lome", (16, 185, 129), "LandmarkAnchor_PalaisDeLome"),
    ]
    for mon_id, accent_rgb, anchor_name in monument_specs:
        mon = monuments_by_id[mon_id]
        px, pz = float(mon["position"][0]), float(mon["position"][1])
        excl_m = float(mon["exclusionRadius"])
        spawn_x, spawn_z = nearest_road_spawn(px, pz, excl_m + 5.0)
        entries.append(
            {
                "id": mon_id,
                "name": str(mon["name"]),
                "subtitle": str(mon["subtitle"]),
                "x": to_rx(px),
                "z": to_rz(pz),
                "spawnX": spawn_x,
                "spawnZ": spawn_z,
                "rotationY": round(float(mon.get("rotationY", 0)), 3),
                "exclusionRadius": round(excl_m * STUDS_PER_METER, 1),
                "enterable": False,
                "interiorId": None,
                "accent": accent_rgb,
                "anchorName": anchor_name,
            }
        )

    return entries


def simplify_road_points(pts: list[list[float]], min_dist_m: float = 3.0) -> list[tuple[float, float]]:
    if len(pts) <= 2:
        return [(to_rx(float(p[0])), to_rz(float(p[1]))) for p in pts]

    kept: list[list[float]] = [pts[0]]
    for p in pts[1:-1]:
        if math.hypot(float(p[0]) - float(kept[-1][0]), float(p[1]) - float(kept[-1][1])) >= min_dist_m:
            kept.append(p)
    kept.append(pts[-1])
    return [(to_rx(float(p[0])), to_rz(float(p[1]))) for p in kept]


def build_roads(core: dict[str, Any]) -> tuple[list[dict[str, Any]], int]:
    primary_kinds = {"primary", "secondary", "tertiary"}
    kind_rank = {"primary": 0, "secondary": 1, "tertiary": 2, "residential": 3}

    dekon = (ORIGIN_LOCAL_X, ORIGIN_LOCAL_Z)
    h2f = (199.2, -110.6)
    gm = (1361.4, 232.2)

    def min_hub_dist(pts: list[list[float]]) -> float:
        best = float("inf")
        for px, pz in pts:
            d_dekon = math.hypot(float(px) - dekon[0], float(pz) - dekon[1])
            d_h2f = math.hypot(float(px) - h2f[0], float(pz) - h2f[1])
            d_gm = math.hypot(float(px) - gm[0], float(pz) - gm[1])
            best = min(best, d_dekon, d_h2f * (1100.0 / 600.0), d_gm * (1100.0 / 600.0))
        return best

    def near_residential_zone(pts: list[list[float]]) -> bool:
        for px, pz in pts:
            x, z = float(px), float(pz)
            if (
                math.hypot(x - dekon[0], z - dekon[1]) <= 1100.0
                or math.hypot(x - h2f[0], z - h2f[1]) <= 600.0
                or math.hypot(x - gm[0], z - gm[1]) <= 600.0
            ):
                return True
        return False

    main_roads: list[dict[str, Any]] = []
    res_roads: list[tuple[float, dict[str, Any]]] = []

    for r in core.get("roads", []):
        pts = r.get("points", [])
        if len(pts) < 2:
            continue
        kind = str(r.get("kind", "residential"))
        if kind in primary_kinds:
            main_roads.append(r)
        elif kind == "residential" and near_residential_zone(pts):
            res_roads.append((min_hub_dist(pts), r))

    res_roads.sort(key=lambda item: item[0])
    remaining_slots = max(0, MAX_ROADS - len(main_roads))
    selected_raw = main_roads + [item[1] for item in res_roads[:remaining_slots]]
    selected_raw.sort(key=lambda r: (kind_rank.get(str(r.get("kind", "residential")), 9), str(r.get("name") or "")))

    roads_out: list[dict[str, Any]] = []
    total_segments = 0

    for r in selected_raw:
        pts_studs = simplify_road_points(r["points"], min_dist_m=3.0)
        if len(pts_studs) < 2:
            continue
        segs = len(pts_studs) - 1
        if total_segments + segs > MAX_SEGMENTS:
            continue
        total_segments += segs
        width_m = float(r.get("width") or 6.0)
        width_studs = round(max(18.0, width_m * STUDS_PER_METER), 1)
        name = str(r.get("name") or "Rue de Lomé")
        roads_out.append(
            {
                "name": name,
                "kind": str(r.get("kind", "residential")),
                "width": width_studs,
                "points": pts_studs,
            }
        )

    return roads_out, total_segments


def build_buildings(core: dict[str, Any], landmarks: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    # Sample Boulevard du 13 Janvier points every ~40m
    bd13_pts: list[tuple[float, float]] = []
    for r in core.get("roads", []):
        if r.get("name") == "Boulevard du 13 Janvier":
            pts = r.get("points", [])
            for i in range(len(pts) - 1):
                x0, z0 = float(pts[i][0]), float(pts[i][1])
                x1, z1 = float(pts[i + 1][0]), float(pts[i + 1][1])
                seg = math.hypot(x1 - x0, z1 - z0)
                steps = max(1, int(seg // 40))
                for s in range(steps + 1):
                    t = s / steps
                    bd13_pts.append((x0 + (x1 - x0) * t, z0 + (z1 - z0) * t))

    hubs = [
        (1060.0, -883.8, 1.0),   # Carrefour de Dekon
        (199.2, -110.6, 1.0),    # Hotel 2 Fevrier
        (0.0, 0.0, 1.0),         # Place de l'Independance
        (553.4, -508.7, 1.0),    # Garage 228
        (1361.4, 232.2, 1.0),    # Grand Marche Assigame
        (1537.4, 439.0, 1.0),    # Cathedrale du Sacre-Coeur
        (332.0, 785.2, 1.0),     # Maquis du Mono
        (-298.8, 564.0, 1.35),   # Palais de Lome
    ]
    anchors = hubs + [(x, z, 1.15) for x, z in bd13_pts]

    # Exclusion circles in local meters
    exclusions_m: list[tuple[float, float, float]] = [
        (1060.0, -883.8, 34.0),  # Rond-point Dekon
        (1012.0, -932.0, 28.0),  # Dekon corner NW
        (1108.0, -930.0, 28.0),  # Dekon corner NE
        (1014.0, -835.0, 28.0),  # Dekon corner SW
        (1112.0, -835.0, 28.0),  # Dekon corner SE
    ]
    for lm in landmarks:
        lx = ORIGIN_LOCAL_X + lm["x"] / STUDS_PER_METER
        lz = ORIGIN_LOCAL_Z + lm["z"] / STUDS_PER_METER
        exclusions_m.append((lx, lz, lm["exclusionRadius"] / STUDS_PER_METER))

    tile_files = sorted(glob.glob(TILES_GLOB))
    candidates: list[tuple[float, dict[str, Any]]] = []

    for tf in tile_files:
        with open(tf, "r", encoding="utf-8") as f:
            tile_data = json.load(f)

        for idx, b in enumerate(tile_data.get("b", [])):
            fp = b.get("fp", [])
            if len(fp) < 6 or len(fp) % 2 != 0:
                continue

            pts_local = [(float(fp[i]), float(fp[i + 1])) for i in range(0, len(fp), 2)]
            poly = Polygon(pts_local)
            if not poly.is_valid:
                poly = poly.buffer(0)
            if poly.is_empty:
                continue

            c = poly.centroid
            cx_m, cz_m = c.x, c.y

            # Check exclusions (centroid inside radius OR footprint significantly overlapping)
            is_excluded = False
            for ex, ez, er in exclusions_m:
                if math.hypot(cx_m - ex, cz_m - ez) < er:
                    is_excluded = True
                    break
                if poly.distance(Point(ex, ez)) < er * 0.72:
                    is_excluded = True
                    break
            if is_excluded:
                continue

            min_d = min(math.hypot(cx_m - ax, cz_m - az) * w for ax, az, w in anchors)

            cat = str(b.get("cat", "house_tin"))
            if cat not in VALID_CATS:
                cat = "house_tin"
            if cat in ("tower", "institution"):
                min_d *= 0.45
            elif cat == "shop_mid":
                min_d *= 0.75

            rt = str(b.get("rt", "gable"))
            if rt not in VALID_ROOF_TYPES:
                rt = "gable"

            cx_s, cz_s, w_s, d_s, rot_y = compute_obb_studs(pts_local)
            w_s = round(max(10.0, min(160.0, w_s)), 1)
            d_s = round(max(10.0, min(160.0, d_s)), 1)
            h_m = float(b.get("h") or 4.0)
            h_s = round(max(11.0, min(130.0, h_m * STUDS_PER_METER)), 1)

            wc_rgb = hex_to_rgb(b.get("wc"), (235, 226, 212))
            rc_rgb = hex_to_rgb(b.get("rc"), (139, 90, 60))

            sig = f"{cx_s}:{cz_s}:{w_s}:{d_s}:{idx}".encode("utf-8")
            det_hash = zlib.crc32(sig)
            has_polytank = rt == "flat" and (det_hash % 3 == 0)

            entry = {
                "cx": cx_s,
                "cz": cz_s,
                "w": w_s,
                "d": d_s,
                "h": h_s,
                "rotY": rot_y,
                "cat": cat,
                "rt": rt,
                "wc": wc_rgb,
                "rc": rc_rgb,
                "pt": has_polytank,
            }
            candidates.append((min_d, entry))

    candidates.sort(key=lambda item: (item[0], item[1]["cx"], item[1]["cz"]))
    selected = [item[1] for item in candidates[:TARGET_BUILDINGS]]

    # Recursive spatial BSP split into 8 balanced spatial chunks (~300 each)
    def split_spatial(items: list[dict[str, Any]], depth: int) -> list[list[dict[str, Any]]]:
        if depth == 0 or len(items) <= 1:
            return [sorted(items, key=lambda b: (b["cx"], b["cz"]))]
        xs = [b["cx"] for b in items]
        zs = [b["cz"] for b in items]
        axis = "cx" if (max(xs) - min(xs)) >= (max(zs) - min(zs)) else "cz"
        sorted_items = sorted(items, key=lambda b: (b[axis], b["cx"], b["cz"]))
        mid = len(sorted_items) // 2
        return split_spatial(sorted_items[:mid], depth - 1) + split_spatial(sorted_items[mid:], depth - 1)

    return split_spatial(selected, int(math.log2(NUM_CHUNKS)))


def build_parks(core: dict[str, Any]) -> list[dict[str, Any]]:
    parks_with_area: list[tuple[float, dict[str, Any]]] = []
    for p in core.get("parks", []):
        raw_poly = p.get("polygon", [])
        if len(raw_poly) < 3:
            continue
        pts_local = [(float(pt[0]), float(pt[1])) for pt in raw_poly]
        poly = Polygon(pts_local)
        if not poly.is_valid:
            poly = poly.buffer(0)
        area = poly.area
        if area < 10.0:
            continue
        cx_s, cz_s, w_s, d_s, rot_y = compute_obb_studs(pts_local)
        parks_with_area.append(
            (
                area,
                {
                    "cx": cx_s,
                    "cz": cz_s,
                    "w": max(4.0, w_s),
                    "d": max(4.0, d_s),
                    "rotY": rot_y,
                },
            )
        )
    parks_with_area.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in parks_with_area[:25]]


def write_map_config(
    core: dict[str, Any],
    parks: list[dict[str, Any]],
    chunk_names: list[str],
    total_buildings: int,
    total_roads: int,
) -> Path:
    bounds = core["bounds"]
    coastline = resample_coastline(core.get("coastline", []))
    districts = core.get("districts", [])

    lines: list[str] = [
        "--!strict",
        "return {",
        f"\tSTUDS_PER_METER = {STUDS_PER_METER},",
        f"\tORIGIN_LOCAL_X = {ORIGIN_LOCAL_X},",
        f"\tORIGIN_LOCAL_Z = {ORIGIN_LOCAL_Z},",
        (
            f"\tBOUNDS = {{ minX = {to_rx(float(bounds['minX']))}, "
            f"maxX = {to_rx(float(bounds['maxX']))}, "
            f"minZ = {to_rz(float(bounds['minZ']))}, "
            f"maxZ = {to_rz(float(bounds['maxZ']))} }},"
        ),
        "\tCOASTLINE = {",
    ]
    for cx, cz in coastline:
        lines.append(f"\t\t{{ x = {cx}, z = {cz} }},")
    lines.append("\t},")

    lines.append("\tPARKS = {")
    for pk in parks:
        lines.append(
            f"\t\t{{ cx = {pk['cx']}, cz = {pk['cz']}, w = {pk['w']}, d = {pk['d']}, rotY = {pk['rotY']} }},"
        )
    lines.append("\t},")

    lines.append("\tDISTRICTS = {")
    for dist in districts:
        pos = dist["position"]
        lines.append(
            f"\t\t{{ name = {lua_str(str(dist['name']))}, x = {to_rx(float(pos[0]))}, z = {to_rz(float(pos[1]))} }},"
        )
    lines.append("\t},")

    chunk_list_str = ", ".join(lua_str(c) for c in chunk_names)
    lines.append(f"\tCHUNK_NAMES = {{ {chunk_list_str} }},")
    lines.append(f"\tTOTAL_BUILDINGS = {total_buildings},")
    lines.append(f"\tTOTAL_ROADS = {total_roads},")
    lines.append("}")

    out_path = OUT_DIR / "MapConfig.luau"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def write_landmarks(landmarks: list[dict[str, Any]]) -> Path:
    lines: list[str] = ["--!strict", "return {"]
    for lm in landmarks:
        interior_val = lua_str(lm["interiorId"]) if lm["interiorId"] is not None else "nil"
        enterable_val = "true" if lm["enterable"] else "false"
        lines.extend(
            [
                "\t{",
                f"\t\tid = {lua_str(lm['id'])},",
                f"\t\tname = {lua_str(lm['name'])},",
                f"\t\tsubtitle = {lua_str(lm['subtitle'])},",
                f"\t\tx = {lm['x']},",
                f"\t\tz = {lm['z']},",
                f"\t\tspawnX = {lm['spawnX']},",
                f"\t\tspawnZ = {lm['spawnZ']},",
                f"\t\trotationY = {lm['rotationY']},",
                f"\t\texclusionRadius = {lm['exclusionRadius']},",
                f"\t\tenterable = {enterable_val},",
                f"\t\tinteriorId = {interior_val},",
                f"\t\taccent = {fmt_rgb(lm['accent'])},",
                f"\t\tanchorName = {lua_str(lm['anchorName'])},",
                "\t},",
            ]
        )
    lines.append("}")

    out_path = OUT_DIR / "LandmarksData.luau"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def write_roads(roads: list[dict[str, Any]]) -> Path:
    lines: list[str] = ["--!strict", "return {"]
    for r in roads:
        pts_str = ", ".join(f"{{ x = {px}, z = {pz} }}" for px, pz in r["points"])
        lines.append(
            f"\t{{ name = {lua_str(r['name'])}, kind = {lua_str(r['kind'])}, width = {r['width']}, points = {{ {pts_str} }} }},"
        )
    lines.append("}")

    out_path = OUT_DIR / "RoadsData.luau"
    out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return out_path


def write_building_chunks(chunks: list[list[dict[str, Any]]]) -> list[Path]:
    CHUNKS_DIR.mkdir(parents=True, exist_ok=True)
    # Remove any stale Chunk_*.luau files if present
    for old_file in CHUNKS_DIR.glob("Chunk_*.luau"):
        old_file.unlink()

    paths: list[Path] = []
    for idx, chunk in enumerate(chunks, start=1):
        lines: list[str] = ["--!strict", "return {"]
        for b in chunk:
            pt_val = "true" if b["pt"] else "false"
            lines.append(
                f"\t{{ cx = {b['cx']}, cz = {b['cz']}, w = {b['w']}, d = {b['d']}, h = {b['h']}, "
                f"rotY = {b['rotY']}, cat = {lua_str(b['cat'])}, rt = {lua_str(b['rt'])}, "
                f"wc = {fmt_rgb(b['wc'])}, rc = {fmt_rgb(b['rc'])}, pt = {pt_val} }},"
            )
        lines.append("}")
        out_path = CHUNKS_DIR / f"Chunk_{idx}.luau"
        out_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
        paths.append(out_path)
    return paths


def validate_luau_syntax(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    if not text.startswith("--!strict\nreturn {"):
        raise ValueError(f"{path}: invalid Luau header")
    if not text.rstrip().endswith("}"):
        raise ValueError(f"{path}: missing closing brace")

    depth = 0
    in_str = False
    escaped = False
    for ch in text:
        if in_str:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_str = False
            elif ch in ("\n", "\r"):
                raise ValueError(f"{path}: unclosed string literal before newline")
        else:
            if ch == '"':
                in_str = True
            elif ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth < 0:
                    raise ValueError(f"{path}: unmatched closing brace")
    if in_str:
        raise ValueError(f"{path}: unclosed string at EOF")
    if depth != 0:
        raise ValueError(f"{path}: unbalanced braces (depth={depth})")


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    with open(LOME_CORE_PATH, "r", encoding="utf-8") as f:
        core = json.load(f)

    landmarks = build_landmarks(core)
    parks = build_parks(core)
    roads, total_segments = build_roads(core)
    chunks = build_buildings(core, landmarks)

    chunk_names = [f"Chunk_{i}" for i in range(1, len(chunks) + 1)]
    total_buildings = sum(len(c) for c in chunks)

    map_config_path = write_map_config(core, parks, chunk_names, total_buildings, len(roads))
    landmarks_path = write_landmarks(landmarks)
    roads_path = write_roads(roads)
    chunk_paths = write_building_chunks(chunks)

    all_paths = [map_config_path, landmarks_path, roads_path, *chunk_paths]
    for p in all_paths:
        validate_luau_syntax(p)

    for cp in chunk_paths:
        size = cp.stat().st_size
        if size >= MAX_CHUNK_BYTES:
            raise ValueError(f"{cp.name} exceeds 80 KiB limit ({size} bytes)")

    print(f"Generated {len(all_paths)} Luau files in {OUT_DIR}")
    print(f"Roads: {len(roads)} routes, {total_segments} segments")
    print(f"Parks: {len(parks)}, Districts: {len(core.get('districts', []))}, Coastline: {len(resample_coastline(core.get('coastline', [])))} pts")
    print(f"Buildings: {total_buildings} across {len(chunks)} chunks:")
    for cp, c in zip(chunk_paths, chunks):
        print(f"  {cp.name}: {len(c)} buildings, {cp.stat().st_size} bytes")
    print("Landmarks (studs):")
    for lm in landmarks:
        print(f"  {lm['id']}: x={lm['x']}, z={lm['z']}, spawn=({lm['spawnX']}, {lm['spawnZ']}), excl={lm['exclusionRadius']}, anchor={lm['anchorName']}")


if __name__ == "__main__":
    main()
