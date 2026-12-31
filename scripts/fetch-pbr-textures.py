#!/usr/bin/env python3
"""
Fetch & convert CC0 PBR texture packs from PolyHaven API to lightweight 512x512 WebP files
for TGOGO (public/textures/pbr/*.webp).
"""

from __future__ import annotations

import json
import sys
import time
from io import BytesIO
from pathlib import Path
from typing import Dict, List, Tuple

import requests
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
CACHE_DIR = Path(__file__).resolve().parent / ".cache" / "polyhaven"
OUT_DIR = ROOT_DIR / "public" / "textures" / "pbr"

POLYHAVEN_API = "https://api.polyhaven.com/files"
TARGET_SIZE = (512, 512)
MAX_TOTAL_BYTES = 900 * 1024
AIM_TOTAL_BYTES = 650 * 1024

ASSETS: List[Tuple[str, str]] = [
    ("asphalt_02", "asphalt"),
    ("red_laterite_soil_stones", "laterite"),
    ("corrugated_iron", "roof_iron"),
    ("clay_plaster", "plaster"),
    ("chipped_concrete", "concrete"),
    ("coast_sand_01", "sand"),
    ("cobblestone_02", "cobble"),
    ("forrest_ground_01", "park"),
]

# (polyhaven_key, output_suffix, mode, initial_quality, min_quality)
MAPS: List[Tuple[str, str, str, int, int]] = [
    ("Diffuse", "diff", "RGB", 80, 62),
    ("nor_gl", "nor", "RGB", 82, 80),  # keep normals crisp
    ("Rough", "rough", "L", 75, 58),
]

HEADERS = {"User-Agent": "TGOGO-PBR-Fetcher/1.0"}


def fetch_json_cached(session: requests.Session, asset: str) -> Dict:
    cache_path = CACHE_DIR / f"{asset}.json"
    if cache_path.exists() and cache_path.stat().st_size > 10:
        return json.loads(cache_path.read_text(encoding="utf-8"))

    url = f"{POLYHAVEN_API}/{asset}"
    for attempt in range(3):
        try:
            resp = session.get(url, headers=HEADERS, timeout=20)
            resp.raise_for_status()
            data = resp.json()
            cache_path.write_text(json.dumps(data), encoding="utf-8")
            return data
        except Exception as exc:
            if attempt == 2:
                raise RuntimeError(f"Failed to fetch metadata for {asset}: {exc}") from exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Unreachable metadata error for {asset}")


def fetch_bytes_cached(session: requests.Session, url: str, cache_name: str) -> bytes:
    cache_path = CACHE_DIR / cache_name
    if cache_path.exists() and cache_path.stat().st_size > 100:
        return cache_path.read_bytes()

    for attempt in range(3):
        try:
            resp = session.get(url, headers=HEADERS, timeout=45)
            resp.raise_for_status()
            data = resp.content
            if len(data) < 100:
                raise ValueError(f"Downloaded file too small ({len(data)} bytes)")
            cache_path.write_bytes(data)
            return data
        except Exception as exc:
            if attempt == 2:
                raise RuntimeError(f"Failed to download {url}: {exc}") from exc
            time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Unreachable download error for {url}")


def convert_to_webp(raw_bytes: bytes, out_path: Path, mode: str, quality: int) -> int:
    with Image.open(BytesIO(raw_bytes)) as img:
        converted = img.convert(mode)
        resized = converted.resize(TARGET_SIZE, Image.Resampling.LANCZOS)
        resized.save(out_path, format="WEBP", quality=quality, method=6)
    return out_path.stat().st_size


def main() -> int:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    session = requests.Session()
    downloaded_sources: List[Tuple[bytes, Path, str, int, int, str]] = []

    print(f"[assets:pbr] Fetching {len(ASSETS)} PolyHaven packs -> {OUT_DIR}")
    for asset, prefix in ASSETS:
        meta = fetch_json_cached(session, asset)
        for ph_key, suffix, mode, init_q, min_q in MAPS:
            try:
                url = meta[ph_key]["1k"]["jpg"]["url"]
            except KeyError as exc:
                raise KeyError(f"Missing {ph_key}.1k.jpg.url for {asset}") from exc

            cache_name = f"{asset}_{suffix}_1k.jpg"
            raw_bytes = fetch_bytes_cached(session, url, cache_name)
            out_path = OUT_DIR / f"{prefix}_{suffix}.webp"
            downloaded_sources.append((raw_bytes, out_path, mode, init_q, min_q, suffix))
        print(f"  - {asset} ({prefix}): cached/ready")

    # Pass 1: initial target qualities (diff=80, nor=82, rough=75)
    qualities: Dict[str, int] = {"diff": 80, "nor": 82, "rough": 75}

    def render_all(q_map: Dict[str, int]) -> List[Tuple[Path, int]]:
        results: List[Tuple[Path, int]] = []
        for raw_bytes, out_path, mode, _, _, suffix in downloaded_sources:
            size = convert_to_webp(raw_bytes, out_path, mode, q_map[suffix])
            results.append((out_path, size))
        return results

    results = render_all(qualities)
    total_bytes = sum(s for _, s in results)
    print(f"[assets:pbr] Pass 1 (q={qualities}): {total_bytes / 1024:.1f} Ko")

    # If above AIM_TOTAL_BYTES (650 Ko), gently reduce diffuse & roughness quality without degrading normals
    step_schedules = [
        {"diff": 74, "nor": 82, "rough": 68},
        {"diff": 68, "nor": 81, "rough": 62},
        {"diff": 64, "nor": 80, "rough": 58},
    ]
    for sched in step_schedules:
        if total_bytes <= AIM_TOTAL_BYTES:
            break
        results = render_all(sched)
        total_bytes = sum(s for _, s in results)
        print(f"[assets:pbr] Optimized pass (q={sched}): {total_bytes / 1024:.1f} Ko")

    # Final validation
    if len(results) != 24:
        raise RuntimeError(f"Expected 24 files, got {len(results)}")

    for path, size in results:
        if not path.exists() or size <= 0:
            raise RuntimeError(f"Missing or empty WebP file: {path}")
        with Image.open(path) as im:
            if im.size != TARGET_SIZE:
                raise RuntimeError(f"Unexpected dimensions for {path.name}: {im.size}")

    if total_bytes >= MAX_TOTAL_BYTES:
        raise RuntimeError(
            f"Total PBR size {total_bytes} bytes exceeds max {MAX_TOTAL_BYTES} bytes"
        )

    print("\n[assets:pbr] 24 WebP 512x512 textures ready:")
    for path, size in results:
        print(f"  {path.name:24s} {size / 1024:6.2f} Ko")
    print(f"[assets:pbr] Total combined size: {total_bytes} bytes ({total_bytes / 1024:.2f} Ko)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
