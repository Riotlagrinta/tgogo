import type { MapBounds, Vec2Tuple } from './types';

/** Origine (0, 0) du repère local 3D : Place de l'Indépendance, Lomé (Togo) */
export const ORIGIN_LAT = 6.1289;
export const ORIGIN_LON = 1.2125;

/** Facteurs métriques WGS84 calibrés à la latitude de Lomé (6.1289° N) */
export const METERS_PER_DEG_LAT = 110586.9;
export const METERS_PER_DEG_LON = 110683.3;

/**
 * Emprise jouable de Lomé : 2,75 km (Est-Ouest) × 2,40 km (Nord-Sud).
 * Couvre Palais de Lomé (Ouest), Plage du Mono (Sud), Deckon/Circulaire (Nord)
 * et Grand Marché Assigamé (Est).
 */
export const MAP_BOUNDS = {
  minX: -1100,
  maxX: 1650,
  minZ: -1200,
  maxZ: 1200,
} as const;

const MAX_MERCATOR_LAT = 85.05112878;

/**
 * Projette des coordonnées géographiques WGS84 (lat, lon) vers le repère local 3D (x, z) en mètres.
 * +X = Est, +Z = Sud (vers l'Océan Atlantique / Plage du Mono), -Z = Nord.
 */
export function projectLatLonToLocal(lat: number, lon: number): Vec2Tuple {
  const x = (lon - ORIGIN_LON) * METERS_PER_DEG_LON;
  const z = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT;
  return [x, z];
}

/**
 * Convertit des coordonnées locales 3D (x, z) en mètres vers WGS84 (lat, lon).
 */
export function unprojectLocalToLatLon(x: number, z: number): { lat: number; lon: number } {
  const lat = ORIGIN_LAT - z / METERS_PER_DEG_LAT;
  const lon = ORIGIN_LON + x / METERS_PER_DEG_LON;
  return { lat, lon };
}

/**
 * Calcule les indices de tuile Web Mercator (EPSG:3857) correspondant à (lat, lon) au niveau de zoom donné.
 * Utilisé pour l'overlay satellite Esri 2D (minimap).
 */
export function latLonToTileXY(lat: number, lon: number, zoom: number): { x: number; y: number } {
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
  const n = 2 ** zoom;
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (clampedLat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return {
    x: Math.max(0, Math.min(n - 1, x)),
    y: Math.max(0, Math.min(n - 1, y)),
  };
}

/**
 * Retourne les coordonnées WGS84 (coin Nord-Ouest) d'une tuile Web Mercator (tx, ty) au niveau de zoom donné.
 */
export function tileXYToLatLon(tx: number, ty: number, zoom: number): { lat: number; lon: number } {
  const n = 2 ** zoom;
  const lon = (tx / n) * 360 - 180;
  const mercN = Math.PI - (2 * Math.PI * ty) / n;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(mercN));
  return { lat, lon };
}

/** Dimensions par défaut de la grille de tuiles Overture Maps (6×6 = 36 tuiles). */
export const TILE_GRID_COLS = 6;
export const TILE_GRID_ROWS = 6;

/**
 * Calcule l'indice de chunk spatial (0..cols*rows-1, soit 0..15 par défaut pour une grille 4×4)
 * afin d'optimiser le culling/LOD des bâtiments 3D.
 */
export function computeChunkIndex(
  x: number,
  z: number,
  bounds: MapBounds = MAP_BOUNDS,
  cols = 4,
  rows = 4
): number {
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  const normX = spanX > 0 ? (x - bounds.minX) / spanX : 0;
  const normZ = spanZ > 0 ? (z - bounds.minZ) / spanZ : 0;
  const col = Math.max(0, Math.min(cols - 1, Math.floor(normX * cols)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(normZ * rows)));
  return row * cols + col;
}

/**
 * Convertit des coordonnées locales monde (x, z) en coordonnées de tuile Overture (row, col, key).
 * Par défaut sur une grille 6×6 couvrant `MAP_BOUNDS` (`key = "tile_${row}_${col}"`).
 */
export function worldToTileCoords(
  x: number,
  z: number,
  bounds: MapBounds = MAP_BOUNDS,
  cols = TILE_GRID_COLS,
  rows = TILE_GRID_ROWS
): { row: number; col: number; key: string } {
  const spanX = bounds.maxX - bounds.minX;
  const spanZ = bounds.maxZ - bounds.minZ;
  const normX = spanX > 0 ? (x - bounds.minX) / spanX : 0;
  const normZ = spanZ > 0 ? (z - bounds.minZ) / spanZ : 0;
  const col = Math.max(0, Math.min(cols - 1, Math.floor(normX * cols)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(normZ * rows)));
  return { row, col, key: `tile_${row}_${col}` };
}

/**
 * Arrondit une coordonnée métrique au décimètre (0,1 m) pour réduire la taille JSON sans perte visuelle.
 */
export function roundDecimeter(v: number): number {
  return Math.round(v * 10) / 10;
}

/**
 * Calcule la boîte englobante WGS84 correspondant à des bornes locales en mètres.
 */
export function getGeoBounds(bounds: MapBounds = MAP_BOUNDS): {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
} {
  const sw = unprojectLocalToLatLon(bounds.minX, bounds.maxZ);
  const ne = unprojectLocalToLatLon(bounds.maxX, bounds.minZ);
  return {
    minLat: sw.lat,
    maxLat: ne.lat,
    minLon: sw.lon,
    maxLon: ne.lon,
  };
}
