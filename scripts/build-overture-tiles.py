#!/usr/bin/env python3
"""
Build 6x6 Overture Maps building tiles for TGOGO (Lome, Togo)
and update `tilesManifest` in `public/map/lome-core.json`.
"""

from __future__ import annotations

import json
import math
import os
import sys
import time
from bisect import bisect_right
from collections import Counter, defaultdict
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

import overturemaps.core as oc
import pyarrow as pa
import pyarrow.parquet as pq
import shapely.wkb
from shapely.geometry import Polygon

ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(__file__).resolve().parent / ".cache"
LOME_CORE_PATH = ROOT_DIR / "public" / "map" / "lome-core.json"
OVERRIDES_PATH = ROOT_DIR / "public" / "map" / "building-overrides.json"
TILES_DIR = ROOT_DIR / "public" / "map" / "tiles"

ORIGIN_LAT = 6.1289
ORIGIN_LON = 1.2125
METERS_PER_DEG_LAT = 110586.9
METERS_PER_DEG_LON = 110683.3

MIN_X = -1100.0
MAX_X = 1650.0
MIN_Z = -1200.0
MAX_Z = 1200.0
SPAN_X = MAX_X - MIN_X  # 2750.0
SPAN_Z = MAX_Z - MIN_Z  # 2400.0

GRID_COLS = 6
GRID_ROWS = 6
BBOX = (1.2025, 6.1180, 1.2275, 6.1398)
MIN_AREA_M2 = 14.0
ROAD_GRID_CELL_M = 50.0

INSTITUTION_TAGS = {
    "religious",
    "civic",
    "education",
    "hospital",
    "government",
    "public",
    "stadium",
}

PALETTES = {
    "house_tin": (
        ["#EFE0CA", "#E8D0B3", "#F2E7D5", "#DEC3A1", "#EBD6C0", "#D8E2DC"],
        ["#8F4A36", "#A3573B", "#6E7780", "#7C5A48", "#5C6773", "#9C6247"],
    ),
    "compound": (
        ["#EFE0CA", "#E8D0B3", "#F2E7D5", "#DEC3A1", "#EBD6C0", "#D8E2DC"],
        ["#8F4A36", "#A3573B", "#6E7780", "#7C5A48", "#5C6773", "#9C6247"],
    ),
    "shop_mid": (
        ["#F4EDE1", "#E3ECF2", "#F6E3BA", "#E9D8C8", "#D9E8DE"],
        ["#64748B", "#57534E", "#7C5A44"],
    ),
    "tower": (
        ["#DCE6F0", "#E8EEF2", "#CBD5E1", "#EAE4D7"],
        ["#475569", "#334155"],
    ),
    "institution": (
        ["#F5F0E6", "#ECE3D2", "#E2E8F0"],
        ["#7F3D2D", "#475569", "#9A4A35"],
    ),
}


def fnv1a_32(text: str) -> int:
    h = 0x811C9DC5
    for byte in text.encode("utf-8"):
        h ^= byte
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def round1(val: float) -> float:
    r = round(val, 1)
    return 0.0 if r == 0.0 else r


def project_lon_lat(lon: float, lat: float) -> Tuple[float, float]:
    x = (lon - ORIGIN_LON) * METERS_PER_DEG_LON
    z = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT
    return x, z


class CoastlineSampler:
    def __init__(self, coastline_pts: Sequence[Sequence[float]]) -> None:
        pts = sorted(((float(p[0]), float(p[1])) for p in coastline_pts), key=lambda p: p[0])
        self.xs = [p[0] for p in pts]
        self.zs = [p[1] for p in pts]

    def sample_z(self, x: float) -> float:
        if x <= self.xs[0]:
            return self.zs[0]
        if x >= self.xs[-1]:
            return self.zs[-1]
        idx = bisect_right(self.xs, x)
        x0, x1 = self.xs[idx - 1], self.xs[idx]
        z0, z1 = self.zs[idx - 1], self.zs[idx]
        dx = x1 - x0
        if abs(dx) < 1e-9:
            return z0
        t = (x - x0) / dx
        return z0 + t * (z1 - z0)


Segment = Tuple[float, float, float, float]


def point_to_segment_dist_sq(px: float, pz: float, seg: Segment) -> float:
    ax, az, bx, bz = seg
    dx = bx - ax
    dz = bz - az
    len_sq = dx * dx + dz * dz
    if len_sq < 1e-9:
        ex = px - ax
        ez = pz - az
        return ex * ex + ez * ez
    t = (px - ax) * dx + (pz - az) * dz
    if t <= 0.0:
        qx, qz = ax, az
    elif t >= len_sq:
        qx, qz = bx, bz
    else:
        t /= len_sq
        qx = ax + t * dx
        qz = az + t * dz
    ex = px - qx
    ez = pz - qz
    return ex * ex + ez * ez


class RoadSpatialGrid:
    """50m grid indexing primary/secondary road segments for fast < 50m distance queries."""

    def __init__(self, roads: Sequence[Dict], cell_size: float = ROAD_GRID_CELL_M) -> None:
        self.cell_size = cell_size
        self.cells: Dict[Tuple[int, int], List[Segment]] = defaultdict(list)

        for road in roads:
            if road.get("kind") not in ("primary", "secondary"):
                continue
            pts = road.get("points") or []
            for i in range(len(pts) - 1):
                ax, az = float(pts[i][0]), float(pts[i][1])
                bx, bz = float(pts[i + 1][0]), float(pts[i + 1][1])
                seg: Segment = (ax, az, bx, bz)
                gx0 = math.floor(min(ax, bx) / cell_size)
                gx1 = math.floor(max(ax, bx) / cell_size)
                gz0 = math.floor(min(az, bz) / cell_size)
                gz1 = math.floor(max(az, bz) / cell_size)
                for gx in range(gx0, gx1 + 1):
                    for gz in range(gz0, gz1 + 1):
                        self.cells[(gx, gz)].append(seg)

    def distance_to_nearest(self, x: float, z: float) -> float:
        gx = math.floor(x / self.cell_size)
        gz = math.floor(z / self.cell_size)
        best_sq = float("inf")
        seen_ids: set[int] = set()
        for dx in (-1, 0, 1):
            for dz in (-1, 0, 1):
                segs = self.cells.get((gx + dx, gz + dz))
                if not segs:
                    continue
                for seg in segs:
                    sid = id(seg)
                    if sid in seen_ids:
                        continue
                    seen_ids.add(sid)
                    d_sq = point_to_segment_dist_sq(x, z, seg)
                    if d_sq < best_sq:
                        best_sq = d_sq
        if best_sq == float("inf"):
            return 999.0
        return math.sqrt(best_sq)


def extract_largest_polygon(geom) -> Optional[Polygon]:
    if geom is None or geom.is_empty:
        return None
    gtype = geom.geom_type
    if gtype == "Polygon":
        return geom
    if gtype in ("MultiPolygon", "GeometryCollection"):
        polys = [g for g in geom.geoms if g.geom_type == "Polygon" and not g.is_empty]
        if not polys:
            return None
        return max(polys, key=lambda p: p.area)
    return None


def simplify_footprint(local_poly: Polygon) -> Optional[List[float]]:
    tol = 0.55
    coords: List[Tuple[float, float]] = []
    while tol <= 8.0:
        simp = local_poly.simplify(tol, preserve_topology=True)
        largest = extract_largest_polygon(simp)
        if largest is None:
            return None
        coords = [(float(x), float(z)) for x, z in list(largest.exterior.coords)[:-1]]
        if len(coords) <= 10:
            break
        tol += 0.25

    if len(coords) > 10:
        simp = local_poly.simplify(tol, preserve_topology=False)
        largest = extract_largest_polygon(simp)
        if largest is None:
            return None
        coords = [(float(x), float(z)) for x, z in list(largest.exterior.coords)[:-1]]
        if len(coords) > 10:
            step = len(coords) / 10.0
            coords = [coords[int(i * step)] for i in range(10)]

    deduped: List[Tuple[float, float]] = []
    for px, pz in coords:
        if not deduped or math.hypot(px - deduped[-1][0], pz - deduped[-1][1]) >= 0.25:
            deduped.append((px, pz))
    if (
        len(deduped) >= 2
        and math.hypot(deduped[0][0] - deduped[-1][0], deduped[0][1] - deduped[-1][1]) < 0.25
    ):
        deduped.pop()

    rounded: List[Tuple[float, float]] = []
    for px, pz in deduped:
        rx, rz = round1(px), round1(pz)
        if not rounded or (rx != rounded[-1][0] or rz != rounded[-1][1]):
            rounded.append((rx, rz))
    if len(rounded) >= 2 and rounded[0] == rounded[-1]:
        rounded.pop()

    if len(rounded) < 3 or len(rounded) > 10:
        return None

    fp: List[float] = []
    for rx, rz in rounded:
        fp.append(rx)
        fp.append(rz)
    return fp


def compute_obb_aspect(poly: Polygon) -> float:
    obb = poly.minimum_rotated_rectangle
    if obb.geom_type != "Polygon":
        return 1.0
    coords = list(obb.exterior.coords)
    if len(coords) < 4:
        return 1.0
    d1 = math.hypot(coords[1][0] - coords[0][0], coords[1][1] - coords[0][1])
    d2 = math.hypot(coords[2][0] - coords[1][0], coords[2][1] - coords[1][1])
    short_side = min(d1, d2)
    if short_side < 1e-6:
        return 1.0
    return max(d1, d2) / short_side


def fetch_overture_table(force_refresh: bool) -> Tuple[str, pa.Table]:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    release = oc.get_latest_release()
    cache_path = CACHE_DIR / f"overture-lome-{release}.parquet"

    if not force_refresh and cache_path.exists() and cache_path.stat().st_size > 1024:
        print(f"[map:tiles] Loading cached Overture Parquet ({release}): {cache_path.name}")
        return release, pq.read_table(cache_path)

    print(f"[map:tiles] Fetching Overture Maps release {release} for bbox={BBOX} ...")
    reader = oc.record_batch_reader("building", bbox=BBOX, release=release)
    table = reader.read_all()
    pq.write_table(table, cache_path)
    print(f"[map:tiles] Cached {table.num_rows} Overture buildings -> {cache_path.name}")
    return release, table


def clamp(lo: float, hi: float, val: float) -> float:
    return max(lo, min(hi, val))


def main() -> int:
    t0 = time.perf_counter()
    force_refresh = "--refresh" in sys.argv

    if not LOME_CORE_PATH.exists():
        raise FileNotFoundError(f"Missing {LOME_CORE_PATH}")
    if not OVERRIDES_PATH.exists():
        raise FileNotFoundError(f"Missing {OVERRIDES_PATH}")

    lome_core = json.loads(LOME_CORE_PATH.read_text(encoding="utf-8"))
    if len(lome_core.get("buildings", [])) != 4000:
        raise RuntimeError(
            f"Expected 4000 buildings in lome-core.json, got {len(lome_core.get('buildings', []))}"
        )
    if lome_core.get("source") != "osm":
        raise RuntimeError(f"Expected source='osm' in lome-core.json, got {lome_core.get('source')}")

    overrides_data = json.loads(OVERRIDES_PATH.read_text(encoding="utf-8"))
    overrides_list = overrides_data.get("overrides", [])
    override_by_id = {ov["overtureId"]: ov for ov in overrides_list}
    model_overrides = [ov for ov in overrides_list if ov.get("modelUrl") is not None]

    coast_sampler = CoastlineSampler(lome_core["coastline"])
    road_grid = RoadSpatialGrid(lome_core["roads"])

    exclusions: List[Tuple[float, float, float]] = []
    for item in lome_core.get("landmarks", []) + lome_core.get("monuments", []):
        pos = item["position"]
        exclusions.append((float(pos[0]), float(pos[1]), float(item["exclusionRadius"]) + 2.0))

    release, table = fetch_overture_table(force_refresh)

    needed_cols = ["id", "height", "num_floors", "subtype", "class", "is_underground", "geometry"]
    col_data = {name: table.column(name).to_pylist() for name in needed_cols}
    total_rows = table.num_rows

    tiles_buckets: Dict[Tuple[int, int], List[Dict]] = defaultdict(list)
    cat_counts: Counter = Counter()
    excluded_counts: Counter = Counter()
    kept_total = 0

    for i in range(total_rows):
        if col_data["is_underground"][i]:
            excluded_counts["underground"] += 1
            continue

        oid = str(col_data["id"][i])
        wkb_bytes = col_data["geometry"][i]
        geom = shapely.wkb.loads(wkb_bytes)
        poly_wgs = extract_largest_polygon(geom)
        if poly_wgs is None:
            excluded_counts["no_polygon"] += 1
            continue

        local_ring = [project_lon_lat(lon, lat) for lon, lat in poly_wgs.exterior.coords]
        if len(local_ring) < 4:
            excluded_counts["bad_ring"] += 1
            continue

        local_poly = Polygon(local_ring)
        if not local_poly.is_valid:
            local_poly = local_poly.buffer(0)
            local_poly = extract_largest_polygon(local_poly)
            if local_poly is None:
                excluded_counts["invalid_geom"] += 1
                continue

        area = local_poly.area
        if area < MIN_AREA_M2:
            excluded_counts["small_area"] += 1
            continue

        centroid = local_poly.centroid
        cx, cz = float(centroid.x), float(centroid.y)

        if cx < MIN_X or cx > MAX_X or cz < MIN_Z or cz > MAX_Z:
            excluded_counts["out_of_bounds"] += 1
            continue

        if cz > coast_sampler.sample_z(cx) - 35.0:
            excluded_counts["ocean_beach"] += 1
            continue

        if any(math.hypot(cx - lx, cz - lz) < rad for lx, lz, rad in exclusions):
            excluded_counts["landmark_monument"] += 1
            continue

        ov = override_by_id.get(oid)
        if ov is not None and ov.get("modelUrl") is not None:
            excluded_counts["override_glb_id"] += 1
            continue

        if any(
            math.hypot(cx - m_ov["position"][0], cz - m_ov["position"][1])
            < float(m_ov["footprintRadius"])
            for m_ov in model_overrides
        ):
            excluded_counts["override_glb_radius"] += 1
            continue

        fp = simplify_footprint(local_poly)
        if fp is None:
            excluded_counts["simplify_degenerate"] += 1
            continue

        aspect = compute_obb_aspect(local_poly)
        h_hash = fnv1a_32(oid)
        dist_primary = road_grid.distance_to_nearest(cx, cz)
        dist_center = math.hypot(cx, cz)

        raw_h_val = col_data["height"][i]
        raw_height = float(raw_h_val) if (raw_h_val is not None and float(raw_h_val) > 0) else None
        raw_f_val = col_data["num_floors"][i]
        raw_floors = int(raw_f_val) if (raw_f_val is not None and int(raw_f_val) > 0) else None

        subtype = col_data["subtype"][i]
        b_class = col_data["class"][i]

        cw = 0
        if ov is not None and ov.get("modelUrl") is None:
            label = ov.get("label", "")
            if "Palais de Justice" in label:
                cat, h, rt = "institution", 14.5, "hip"
            elif "Halle Grand Marché" in label:
                cat, h, rt = "institution", 11.0, "gable"
            else:
                cat, h, rt = "institution", 10.0, "hip"
        elif subtype in INSTITUTION_TAGS or b_class in INSTITUTION_TAGS:
            cat = "institution"
            if raw_height is not None:
                h = raw_height
            elif raw_floors is not None:
                h = raw_floors * 3.6
            else:
                h = clamp(8.5, 16.0, 7.0 + math.sqrt(area) * 0.25)
            rt = "hip" if area > 500.0 else "gable"
        elif (
            (raw_height is not None and raw_height >= 15.0)
            or (raw_floors is not None and raw_floors >= 5)
            or (
                area >= 320.0
                and dist_center < 480.0
                and dist_primary < 45.0
                and (h_hash % 100) < 35
            )
        ):
            cat = "tower"
            if raw_height is not None:
                h = min(36.0, raw_height)
            elif raw_floors is not None:
                h = min(36.0, raw_floors * 3.4)
            else:
                h = min(36.0, 15.0 + float(h_hash % 18))
            rt = "flat"
        elif subtype == "commercial" or (dist_primary < 26.0 and area >= 90.0):
            cat = "shop_mid"
            if raw_height is not None:
                h = raw_height
            elif raw_floors is not None:
                h = raw_floors * 3.3
            else:
                h = 6.4 + float(h_hash % 55) * 0.1
            rt = "hip" if (h_hash % 3) == 0 else "flat"
        elif 130.0 <= area < 420.0 and aspect < 2.2 and dist_primary >= 22.0:
            cat = "compound"
            h = raw_height if raw_height is not None else (3.4 + float(h_hash % 16) * 0.1)
            rt = "hip" if (h_hash % 2) == 0 else "gable"
            cw = 1
        else:
            cat = "house_tin"
            if raw_height is not None:
                h = raw_height
            elif raw_floors is not None:
                h = raw_floors * 3.0
            else:
                h = 3.2 + float(h_hash % 26) * 0.1
            rt = "gable" if aspect > 1.35 else "hip"

        wc_palette, rc_palette = PALETTES[cat]
        wc = wc_palette[h_hash % len(wc_palette)]
        rc = rc_palette[(h_hash >> 8) % len(rc_palette)]

        item: Dict = {
            "cat": cat,
            "h": round1(h),
            "rt": rt,
            "wc": wc,
            "rc": rc,
            "fp": fp,
        }
        if cw == 1:
            item["cw"] = 1

        col = int(clamp(0, GRID_COLS - 1, math.floor((cx - MIN_X) / SPAN_X * GRID_COLS)))
        row = int(clamp(0, GRID_ROWS - 1, math.floor((cz - MIN_Z) / SPAN_Z * GRID_ROWS)))
        tiles_buckets[(row, col)].append(item)
        cat_counts[cat] += 1
        kept_total += 1

    TILES_DIR.mkdir(parents=True, exist_ok=True)
    expected_tile_names = set()
    manifest_tiles: List[Dict] = []
    tile_sizes: List[int] = []

    for row in range(GRID_ROWS):
        for col in range(GRID_COLS):
            items = tiles_buckets.get((row, col), [])
            fname = f"tile_{row}_{col}.json"
            fpath = TILES_DIR / fname
            if not items:
                if fpath.exists():
                    fpath.unlink()
                continue

            payload = {"v": 1, "row": row, "col": col, "b": items}
            raw_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
            fpath.write_text(raw_json, encoding="utf-8")
            size_bytes = fpath.stat().st_size
            tile_sizes.append(size_bytes)
            expected_tile_names.add(fname)
            manifest_tiles.append(
                {
                    "row": row,
                    "col": col,
                    "file": fname,
                    "count": len(items),
                    "bytes": size_bytes,
                }
            )

    # Remove any stale tile_*.json not in expected_tile_names
    for existing in TILES_DIR.glob("tile_*.json"):
        if existing.name not in expected_tile_names:
            existing.unlink()

    lome_core["tilesManifest"] = {
        "version": 1,
        "source": "overture",
        "release": release,
        "cols": GRID_COLS,
        "rows": GRID_ROWS,
        "baseUrl": "/map/tiles",
        "overridesUrl": "/map/building-overrides.json",
        "totalBuildings": kept_total,
        "tiles": manifest_tiles,
    }

    compact_core = json.dumps(lome_core, ensure_ascii=False, separators=(",", ":"))
    LOME_CORE_PATH.write_text(compact_core, encoding="utf-8")

    core_size = os.path.getsize(LOME_CORE_PATH)
    reloaded = json.loads(LOME_CORE_PATH.read_text(encoding="utf-8"))
    assert len(reloaded["buildings"]) == 4000, "buildings count altered!"
    assert reloaded["source"] == "osm", "source altered!"
    assert core_size < 1_500_000, f"lome-core.json too big: {core_size} bytes"

    elapsed = time.perf_counter() - t0
    avg_tile = sum(tile_sizes) / len(tile_sizes) if tile_sizes else 0
    max_tile = max(tile_sizes) if tile_sizes else 0

    print(f"[map:tiles] Completed in {elapsed:.2f}s (release={release})")
    print(f"[map:tiles] Raw Overture rows: {total_rows} | Kept: {kept_total}")
    print(f"[map:tiles] Excluded breakdown: {dict(excluded_counts)}")
    print(f"[map:tiles] Categories: {dict(cat_counts)}")
    print(
        f"[map:tiles] Non-empty tiles: {len(manifest_tiles)}/{GRID_COLS * GRID_ROWS} "
        f"| avg: {avg_tile / 1024:.1f} Ko | max: {max_tile / 1024:.1f} Ko"
    )
    print(
        f"[map:tiles] lome-core.json size: {core_size} bytes ({core_size / 1024:.1f} Ko) "
        f"| buildings={len(reloaded['buildings'])} | source={reloaded['source']}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
