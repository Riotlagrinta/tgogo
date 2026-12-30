#!/usr/bin/env node
/**
 * Pipeline Carte OSM Réelle de Lomé (Piste A — TGOGO)
 * - Interroge OpenStreetMap Overpass API avec rotation sur 3 miroirs + cache disque local
 * - Extrait vraies routes, vrais bâtiments, parcs, côte Atlantique et quartiers de Lomé
 * - Simplifie (Douglas-Peucker 0,6m), filtre micro-polygones (< 14 m²), plafonne à 4 000 bâtiments (< 1,5 Mo)
 * - Exclut les bâtiments génériques dans les rayons d'exclusion des 4 lieux cultes + 2 monuments
 * - Construit un graphe routier 100% connexe (snapping 4m + plus grande composante connexe)
 * - Bascule automatiquement sur le générateur fidèle de Lomé si tous les miroirs échouent
 * - Valide la structure finale avec Zod avant écriture dans public/map/lome-core.json
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  GRID_COLS,
  GRID_ROWS,
  MAP_BOUNDS,
  METERS_PER_DEG_LAT,
  METERS_PER_DEG_LON,
  ORIGIN_LAT,
  ORIGIN_LON,
  buildCanonicalLandmarks,
  buildCanonicalMonuments,
  buildConnectedRoadGraph,
  buildCuratedDistricts,
  buildFallbackCoastline,
  computeChunkIndex,
  generateFallbackLomeMap,
  getCoastZAtX,
  hashString,
  isPointInExclusionZone,
  pickBuildingColors,
  polygonAreaAndCentroid,
  projectLatLonToLocal,
  refineLandmarkEntrances,
  roundDecimeter,
} from './lome-fallback-generator.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const CACHE_DIR = path.join(__dirname, '.cache');
const CACHE_FILE = path.join(CACHE_DIR, 'overpass-lome.json');
const OUTPUT_FILE = path.join(ROOT_DIR, 'public', 'map', 'lome-core.json');

const OVERPASS_MIRRORS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://lz4.overpass-api.de/api/interpreter',
];

const OVERPASS_TIMEOUT_MS = 25_000;
const MAX_BUILDINGS = 4000;
const MIN_BUILDING_AREA_M2 = 14;
const DOUGLAS_PEUCKER_EPSILON_M = 0.6;
const MAX_JSON_BYTES = 1_480_000; // < 1,5 Mo brut

const FORCE_REFRESH = process.argv.includes('--refresh');
const FORCE_FALLBACK = process.argv.includes('--fallback');

/** Calcule la bbox géographique exacte depuis ORIGIN + MAP_BOUNDS */
function computeGeoBbox() {
  const minLat = Number((ORIGIN_LAT - MAP_BOUNDS.maxZ / METERS_PER_DEG_LAT).toFixed(4));
  const maxLat = Number((ORIGIN_LAT - MAP_BOUNDS.minZ / METERS_PER_DEG_LAT).toFixed(4));
  const minLon = Number((ORIGIN_LON + MAP_BOUNDS.minX / METERS_PER_DEG_LON).toFixed(4));
  const maxLon = Number((ORIGIN_LON + MAP_BOUNDS.maxX / METERS_PER_DEG_LON).toFixed(4));
  return { minLat, maxLat, minLon, maxLon };
}

function buildOverpassQuery(bbox) {
  const b = `${bbox.minLat},${bbox.minLon},${bbox.maxLat},${bbox.maxLon}`;
  // Bbox élargie sur la côte pour capturer le trait de côte complet sur toute la largeur
  const coastB = `${(bbox.minLat - 0.004).toFixed(4)},${(bbox.minLon - 0.005).toFixed(4)},${(bbox.minLat + 0.01).toFixed(4)},${(bbox.maxLon + 0.005).toFixed(4)}`;

  return `
[out:json][timeout:25];
(
  way["highway"~"^(trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|residential|unclassified|living_street)$"](${b});
  way["building"](${b});
  way["leisure"~"^(park|garden|recreation_ground)$"](${b});
  way["landuse"~"^(grass|recreation_ground|village_green|forest)$"](${b});
  way["natural"="coastline"](${coastB});
  node["place"~"^(suburb|neighbourhood|quarter|locality)$"](${b});
);
out body;
>;
out skel qt;
`.trim();
}

async function fetchOverpassWithFallback(query) {
  if (!FORCE_REFRESH && fs.existsSync(CACHE_FILE)) {
    try {
      const cached = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
      if (cached && Array.isArray(cached.elements) && cached.elements.length > 100) {
        console.log(`[map:build] Cache OSM local chargé (${cached.elements.length} éléments)`);
        return cached;
      }
    } catch {
      console.warn('[map:build] Cache local corrompu, nouvelle requête Overpass...');
    }
  }

  for (const endpoint of OVERPASS_MIRRORS) {
    console.log(`[map:build] Interrogation Overpass : ${endpoint} ...`);
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'TGOGO-Lome-MapBuilder/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
      });

      if (!response.ok) {
        console.warn(`[map:build] Miroir ${endpoint} HTTP ${response.status}`);
        continue;
      }

      const payload = await response.json();
      if (!payload || !Array.isArray(payload.elements) || payload.elements.length < 100) {
        console.warn(`[map:build] Réponse vide/incomplète depuis ${endpoint}`);
        continue;
      }

      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(payload));
      console.log(
        `[map:build] Données OSM téléchargées avec succès depuis ${endpoint} (${payload.elements.length} éléments)`
      );
      return payload;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(`[map:build] Échec miroir ${endpoint} : ${msg}`);
    }
  }

  return null;
}

/** Simplification Ramer-Douglas-Peucker sur une polyligne 2D */
function perpDistSq(p, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-9) {
    const ex = p[0] - a[0];
    const ez = p[1] - a[1];
    return ex * ex + ez * ez;
  }
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dz) / lenSq));
  const qx = a[0] + t * dx;
  const qz = a[1] + t * dz;
  const ex = p[0] - qx;
  const ez = p[1] - qz;
  return ex * ex + ez * ez;
}

function simplifyPolyline(points, epsilon) {
  if (points.length <= 2) return points;
  const epsSq = epsilon * epsilon;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const stack = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop();
    if (end <= start + 1) continue;
    let maxDistSq = 0;
    let maxIdx = -1;
    const a = points[start];
    const b = points[end];
    for (let i = start + 1; i < end; i += 1) {
      const dSq = perpDistSq(points[i], a, b);
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        maxIdx = i;
      }
    }
    if (maxDistSq > epsSq && maxIdx !== -1) {
      keep[maxIdx] = 1;
      stack.push([start, maxIdx], [maxIdx, end]);
    }
  }

  const out = [];
  for (let i = 0; i < points.length; i += 1) {
    if (keep[i]) out.push(points[i]);
  }
  return out;
}

function simplifyRing(ring, epsilon) {
  if (ring.length <= 4) return ring;
  // Trouve les deux sommets les plus éloignés pour couper l'anneau proprement
  let maxDistSq = -1;
  let idxA = 0;
  let idxB = Math.floor(ring.length / 2);
  for (let i = 0; i < ring.length; i += 1) {
    for (let j = i + 1; j < ring.length; j += 1) {
      const dx = ring[j][0] - ring[i][0];
      const dz = ring[j][1] - ring[i][1];
      const dSq = dx * dx + dz * dz;
      if (dSq > maxDistSq) {
        maxDistSq = dSq;
        idxA = i;
        idxB = j;
      }
    }
  }

  const chain1 = [];
  for (let i = idxA; i !== idxB; i = (i + 1) % ring.length) {
    chain1.push(ring[i]);
  }
  chain1.push(ring[idxB]);

  const chain2 = [];
  for (let i = idxB; i !== idxA; i = (i + 1) % ring.length) {
    chain2.push(ring[i]);
  }
  chain2.push(ring[idxA]);

  const s1 = simplifyPolyline(chain1, epsilon);
  const s2 = simplifyPolyline(chain2, epsilon);

  // Fusion sans dupliquer les jonctions idxA / idxB
  const merged = [...s1.slice(0, -1), ...s2.slice(0, -1)];
  return merged.length >= 3 ? merged : ring;
}

function dedupeConsecutivePoints(points, minDist = 0.35) {
  const minDistSq = minDist * minDist;
  const out = [];
  for (const pt of points) {
    if (out.length === 0) {
      out.push(pt);
      continue;
    }
    const prev = out[out.length - 1];
    const dx = pt[0] - prev[0];
    const dz = pt[1] - prev[1];
    if (dx * dx + dz * dz >= minDistSq) {
      out.push(pt);
    }
  }
  return out;
}

function polylineLength(points) {
  let total = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    total += Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
  }
  return total;
}

function mapHighwayTag(highway) {
  switch (highway) {
    case 'trunk':
    case 'trunk_link':
    case 'primary':
    case 'primary_link':
      return { kind: 'primary', width: 13, lanes: 2 };
    case 'secondary':
    case 'secondary_link':
      return { kind: 'secondary', width: 10, lanes: 2 };
    case 'tertiary':
    case 'tertiary_link':
    case 'unclassified':
      return { kind: 'tertiary', width: 8, lanes: 2 };
    case 'residential':
    case 'living_street':
      return { kind: 'residential', width: 6, lanes: 1 };
    default:
      return null;
  }
}

function classifyBuildingKind(tags, area) {
  const b = (tags.building ?? '').toLowerCase();
  const amenity = (tags.amenity ?? '').toLowerCase();
  if (b === 'market' || amenity === 'marketplace' || tags.shop === 'mall') {
    return 'market';
  }
  if (
    b === 'civic' ||
    b === 'public' ||
    b === 'government' ||
    b === 'hospital' ||
    b === 'school' ||
    b === 'university' ||
    b === 'church' ||
    b === 'cathedral' ||
    b === 'mosque' ||
    amenity === 'townhall' ||
    amenity === 'embassy' ||
    amenity === 'bank'
  ) {
    return 'civic';
  }
  if (
    b === 'commercial' ||
    b === 'retail' ||
    b === 'office' ||
    b === 'hotel' ||
    b === 'industrial' ||
    b === 'warehouse' ||
    Boolean(tags.shop) ||
    Boolean(tags.office) ||
    area > 550
  ) {
    return 'commercial';
  }
  return 'residential';
}

function estimateBuildingHeight(tags, kind, area, osmId) {
  if (tags.height) {
    const parsed = Number.parseFloat(String(tags.height).replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 2.5 && parsed <= 120) {
      return roundDecimeter(parsed);
    }
  }
  if (tags['building:levels']) {
    const levels = Number.parseFloat(String(tags['building:levels']).replace(',', '.'));
    if (Number.isFinite(levels) && levels >= 1 && levels <= 35) {
      return roundDecimeter(Math.min(100, Math.max(3.2, levels * 3.3 + 1.0)));
    }
  }
  const h = hashString(`h_${osmId}`);
  const jitter = (h % 100) / 100;
  if (kind === 'civic') {
    return roundDecimeter(7.5 + jitter * 11 + Math.min(8, Math.sqrt(area) * 0.2));
  }
  if (kind === 'commercial') {
    return roundDecimeter(6.5 + jitter * 10 + Math.min(9, Math.sqrt(area) * 0.22));
  }
  if (kind === 'market') {
    return roundDecimeter(5.0 + jitter * 4.5);
  }
  // Résidentiel typique de Lomé (R+0 à R+2)
  return roundDecimeter(3.8 + jitter * 4.8 + (area > 220 ? 1.8 : 0));
}

function isWithinPaddedBounds(x, z, pad = 40) {
  return (
    x >= MAP_BOUNDS.minX - pad &&
    x <= MAP_BOUNDS.maxX + pad &&
    z >= MAP_BOUNDS.minZ - pad &&
    z <= MAP_BOUNDS.maxZ + pad
  );
}

/** Reconstruit un trait de côte propre Ouest->Est à partir des ways OSM natural=coastline */
function extractCoastline(coastWays, nodeMap) {
  const pts = [];
  for (const way of coastWays) {
    for (const nid of way.nodes ?? []) {
      const coords = nodeMap.get(nid);
      if (!coords) continue;
      const [x, z] = projectLatLonToLocal(coords[0], coords[1]);
      if (x >= MAP_BOUNDS.minX - 400 && x <= MAP_BOUNDS.maxX + 400 && z >= 400 && z <= 1450) {
        pts.push([x, z]);
      }
    }
  }

  if (pts.length < 4) {
    return buildFallbackCoastline();
  }

  pts.sort((a, b) => a[0] - b[0]);
  const deduped = dedupeConsecutivePoints(pts, 12);
  const simplified = simplifyPolyline(deduped, 2.5);
  if (simplified.length < 2) {
    return buildFallbackCoastline();
  }

  // Étend jusqu'aux bords Ouest/Est de MAP_BOUNDS pour couvrir 100% de l'océan
  const first = simplified[0];
  if (first[0] > MAP_BOUNDS.minX) {
    simplified.unshift([MAP_BOUNDS.minX, first[1]]);
  }
  const last = simplified[simplified.length - 1];
  if (last[0] < MAP_BOUNDS.maxX) {
    simplified.push([MAP_BOUNDS.maxX, last[1]]);
  }
  return simplified;
}

function buildMapFromOsm(overpassData) {
  const nodeMap = new Map();
  const roadWays = [];
  const buildingWays = [];
  const parkWays = [];
  const coastWays = [];
  const placeNodes = [];

  for (const el of overpassData.elements) {
    if (el.type === 'node') {
      nodeMap.set(el.id, [el.lat, el.lon]);
      if (el.tags && el.tags.place && el.tags.name) {
        placeNodes.push(el);
      }
    } else if (el.type === 'way' && el.tags && Array.isArray(el.nodes) && el.nodes.length >= 2) {
      if (el.tags.natural === 'coastline') {
        coastWays.push(el);
      } else if (el.tags.highway) {
        roadWays.push(el);
      } else if (el.tags.building && el.tags.building !== 'no' && el.tags.building !== 'ruins') {
        buildingWays.push(el);
      } else if (el.tags.leisure || el.tags.landuse) {
        parkWays.push(el);
      }
    }
  }

  const coastline = extractCoastline(coastWays, nodeMap);
  const landmarks = buildCanonicalLandmarks();
  const monuments = buildCanonicalMonuments();
  const exclusionZones = [...landmarks, ...monuments];

  // 1. Extraction des routes réelles de Lomé
  const roads = [];
  for (const way of roadWays) {
    const spec = mapHighwayTag(way.tags.highway);
    if (!spec) continue;

    const rawPts = [];
    for (const nid of way.nodes) {
      const coords = nodeMap.get(nid);
      if (!coords) continue;
      const [x, z] = projectLatLonToLocal(coords[0], coords[1]);
      if (isWithinPaddedBounds(x, z, 80)) {
        rawPts.push([x, z]);
      }
    }

    const deduped = dedupeConsecutivePoints(rawPts, 0.5);
    const simplified = simplifyPolyline(deduped, DOUGLAS_PEUCKER_EPSILON_M);
    if (simplified.length < 2 || polylineLength(simplified) < 4) continue;

    const parsedLanes = way.tags.lanes ? Number.parseInt(way.tags.lanes, 10) : NaN;
    const lanes =
      Number.isFinite(parsedLanes) && parsedLanes >= 1 && parsedLanes <= 6
        ? parsedLanes
        : spec.lanes;

    const road = {
      id: `osm_r_${way.id}`,
      ...(way.tags.name ? { name: String(way.tags.name).trim() } : {}),
      kind: spec.kind,
      width: spec.width,
      lanes,
      ...(way.tags.oneway === 'yes' ? { oneway: true } : {}),
      points: simplified,
    };
    roads.push(road);
  }

  // 2. Extraction des bâtiments réels (empreintes fermées >= 14 m², hors zones d'exclusion)
  const candidateBuildings = [];
  for (const way of buildingWays) {
    if (way.nodes.length < 4) continue;
    if (way.nodes[0] !== way.nodes[way.nodes.length - 1]) continue;

    const rawRing = [];
    for (let i = 0; i < way.nodes.length - 1; i += 1) {
      const coords = nodeMap.get(way.nodes[i]);
      if (!coords) continue;
      rawRing.push(projectLatLonToLocal(coords[0], coords[1]));
    }
    if (rawRing.length < 3) continue;

    const dedupedRing = dedupeConsecutivePoints(rawRing, 0.4);
    if (dedupedRing.length < 3) continue;

    const simplified = simplifyRing(dedupedRing, DOUGLAS_PEUCKER_EPSILON_M);
    if (simplified.length < 3) continue;

    const { area, centroid } = polygonAreaAndCentroid(simplified);
    if (area < MIN_BUILDING_AREA_M2) continue;

    const [cx, cz] = centroid;
    if (!isWithinPaddedBounds(cx, cz, 0)) continue;

    // Filtre tout bâtiment dans l'océan
    const coastZ = getCoastZAtX(coastline, cx);
    if (cz > coastZ - 8) continue;

    // Exclut tout bâtiment générique dans les rayons d'exclusion des 4 lieux cultes + 2 monuments
    if (isPointInExclusionZone(cx, cz, exclusionZones, 0)) continue;
    let vertexExcluded = false;
    for (const [vx, vz] of simplified) {
      if (isPointInExclusionZone(vx, vz, exclusionZones, 0)) {
        vertexExcluded = true;
        break;
      }
    }
    if (vertexExcluded) continue;

    const kind = classifyBuildingKind(way.tags, area);
    const height = estimateBuildingHeight(way.tags, kind, area, way.id);
    const { wallColor, roofColor } = pickBuildingColors(kind, `osm_b_${way.id}`);

    candidateBuildings.push({
      area,
      building: {
        id: `osm_b_${way.id}`,
        ...(way.tags.name ? { name: String(way.tags.name).trim() } : {}),
        kind,
        height,
        roofColor,
        wallColor,
        chunk: computeChunkIndex(cx, cz),
        footprint: simplified,
        centroid,
      },
    });
  }

  // Priorise les plus grands bâtiments jusqu'à 4 000 unités
  candidateBuildings.sort((a, b) => b.area - a.area);
  const buildings = candidateBuildings.slice(0, MAX_BUILDINGS).map((c) => c.building);

  // 3. Extraction des parcs / espaces verts
  const parks = [];
  for (const way of parkWays) {
    if (way.nodes.length < 4 || way.nodes[0] !== way.nodes[way.nodes.length - 1]) continue;
    const rawRing = [];
    for (let i = 0; i < way.nodes.length - 1; i += 1) {
      const coords = nodeMap.get(way.nodes[i]);
      if (!coords) continue;
      rawRing.push(projectLatLonToLocal(coords[0], coords[1]));
    }
    if (rawRing.length < 3) continue;
    const simplified = simplifyRing(dedupeConsecutivePoints(rawRing, 1.0), 1.5);
    if (simplified.length < 3) continue;
    const { area, centroid } = polygonAreaAndCentroid(simplified);
    if (area < 150 || !isWithinPaddedBounds(centroid[0], centroid[1], 40)) continue;
    parks.push({
      id: `osm_p_${way.id}`,
      ...(way.tags.name ? { name: String(way.tags.name).trim() } : {}),
      polygon: simplified,
    });
  }

  // 4. Quartiers (fusion OSM + quartiers canoniques Lomé dédupliqués par proximité)
  const districts = buildCuratedDistricts();
  for (const node of placeNodes) {
    const pos = projectLatLonToLocal(node.lat, node.lon);
    if (!isWithinPaddedBounds(pos[0], pos[1], 0)) continue;
    const name = String(node.tags.name).trim();
    if (!name) continue;
    const alreadyNear = districts.some(
      (d) =>
        d.name.toLowerCase() === name.toLowerCase() ||
        Math.hypot(d.position[0] - pos[0], d.position[1] - pos[1]) < 180
    );
    if (!alreadyNear) {
      districts.push({
        id: `osm_d_${node.id}`,
        name,
        position: pos,
      });
    }
  }

  // 5. Graphe routier 100% connexe
  const roadGraph = buildConnectedRoadGraph(roads, 4.0);
  const refinedLandmarks = refineLandmarkEntrances(landmarks, roadGraph);

  return {
    version: 1,
    source: 'osm',
    generatedAt: new Date().toISOString(),
    origin: {
      name: "Place de l'Indépendance, Lomé",
      lat: ORIGIN_LAT,
      lon: ORIGIN_LON,
    },
    bounds: { ...MAP_BOUNDS },
    grid: {
      cols: GRID_COLS,
      rows: GRID_ROWS,
    },
    coastline,
    roads,
    buildings,
    parks,
    districts,
    landmarks: refinedLandmarks,
    monuments,
    roadGraph,
    stats: {
      roadCount: roads.length,
      buildingCount: buildings.length,
      parkCount: parks.length,
      graphNodeCount: roadGraph.nodes.length,
      graphEdgeCount: roadGraph.edges.length,
    },
  };
}

/** Schéma Zod miroir exact de MapDataSchema (src/shared/schemas.ts) */
const Vec2Schema = z.tuple([z.number().finite(), z.number().finite()]);
const RoadKindSchema = z.enum(['primary', 'secondary', 'tertiary', 'residential']);
const BuildingKindSchema = z.enum(['commercial', 'residential', 'civic', 'landmark', 'market']);
const HexSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

const MapDataValidationSchema = z.object({
  version: z.literal(1),
  source: z.enum(['osm', 'fallback']),
  generatedAt: z.string().datetime(),
  origin: z.object({
    name: z.string().min(1),
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
  }),
  bounds: z.object({
    minX: z.number().finite(),
    maxX: z.number().finite(),
    minZ: z.number().finite(),
    maxZ: z.number().finite(),
  }),
  grid: z.object({
    cols: z.number().int().min(1).max(16),
    rows: z.number().int().min(1).max(16),
  }),
  coastline: z.array(Vec2Schema).min(2),
  roads: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).optional(),
        kind: RoadKindSchema,
        width: z.number().positive().max(40),
        lanes: z.number().int().min(1).max(6),
        oneway: z.boolean().optional(),
        points: z.array(Vec2Schema).min(2),
      })
    )
    .min(1),
  buildings: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1).optional(),
        kind: BuildingKindSchema,
        height: z.number().min(2).max(120),
        roofColor: HexSchema,
        wallColor: HexSchema,
        chunk: z.number().int().min(0).max(15),
        footprint: z.array(Vec2Schema).min(3),
        centroid: Vec2Schema,
      })
    )
    .max(MAX_BUILDINGS),
  parks: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      polygon: z.array(Vec2Schema).min(3),
    })
  ),
  districts: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        position: Vec2Schema,
      })
    )
    .min(1),
  landmarks: z
    .array(
      z.object({
        id: z.enum(['hotel_2_fevrier', 'garage_228', 'maquis_mono', 'grand_marche']),
        name: z.string().min(1),
        subtitle: z.string().min(1),
        lat: z.number(),
        lon: z.number(),
        position: Vec2Schema,
        entrancePosition: Vec2Schema,
        rotationY: z.number().finite(),
        exclusionRadius: z.number().positive(),
        accentColor: HexSchema,
      })
    )
    .length(4),
  monuments: z
    .array(
      z.object({
        id: z.string().min(1),
        name: z.string().min(1),
        subtitle: z.string().min(1),
        lat: z.number(),
        lon: z.number(),
        position: Vec2Schema,
        rotationY: z.number().finite(),
        exclusionRadius: z.number().positive(),
      })
    )
    .min(2),
  roadGraph: z.object({
    nodes: z
      .array(
        z.object({
          id: z.number().int().nonnegative(),
          x: z.number().finite(),
          z: z.number().finite(),
          neighbors: z.array(z.number().int().nonnegative()),
        })
      )
      .min(2),
    edges: z
      .array(
        z.object({
          from: z.number().int().nonnegative(),
          to: z.number().int().nonnegative(),
          length: z.number().positive(),
          kind: RoadKindSchema,
          roadName: z.string().min(1).optional(),
        })
      )
      .min(1),
  }),
  stats: z.object({
    roadCount: z.number().int().nonnegative(),
    buildingCount: z.number().int().nonnegative(),
    parkCount: z.number().int().nonnegative(),
    graphNodeCount: z.number().int().nonnegative(),
    graphEdgeCount: z.number().int().nonnegative(),
  }),
});

function assertGraphConnected(roadGraph) {
  const n = roadGraph.nodes.length;
  if (n < 2) {
    throw new Error('Graphe routier trop petit (< 2 nœuds)');
  }
  const visited = new Uint8Array(n);
  const queue = [0];
  visited[0] = 1;
  let count = 0;
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    count += 1;
    for (const nb of roadGraph.nodes[cur].neighbors) {
      if (!visited[nb]) {
        visited[nb] = 1;
        queue.push(nb);
      }
    }
  }
  if (count !== n) {
    throw new Error(`Graphe routier non connexe (${count}/${n} nœuds atteints)`);
  }
}

async function main() {
  const bbox = computeGeoBbox();
  console.log(
    `[map:build] Bbox Lomé : lat=[${bbox.minLat}, ${bbox.maxLat}] lon=[${bbox.minLon}, ${bbox.maxLon}]`
  );

  let mapData = null;

  if (!FORCE_FALLBACK) {
    const query = buildOverpassQuery(bbox);
    const overpassData = await fetchOverpassWithFallback(query);
    if (overpassData) {
      const candidate = buildMapFromOsm(overpassData);
      if (candidate.roads.length >= 20 && candidate.roadGraph.nodes.length >= 20) {
        mapData = candidate;
      } else {
        console.warn(
          `[map:build] Données OSM trop pauvres (${candidate.roads.length} routes, ${candidate.roadGraph.nodes.length} nœuds). Bascule fallback.`
        );
      }
    }
  }

  if (!mapData) {
    console.warn('[map:build] Bascule sur le générateur de secours fidèle à Lomé (source="fallback")');
    mapData = generateFallbackLomeMap();
  }

  // Garantit un JSON léger < 1,5 Mo brut en ajustant les plus petits bâtiments si nécessaire
  let serialized = JSON.stringify(mapData);
  while (Buffer.byteLength(serialized, 'utf8') > MAX_JSON_BYTES && mapData.buildings.length > 600) {
    const nextCount = Math.max(600, mapData.buildings.length - 200);
    mapData.buildings = mapData.buildings.slice(0, nextCount);
    mapData.stats.buildingCount = mapData.buildings.length;
    serialized = JSON.stringify(mapData);
  }

  // Validation stricte Zod + connexité 100% du graphe routier
  MapDataValidationSchema.parse(mapData);
  assertGraphConnected(mapData.roadGraph);

  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, serialized, 'utf8');

  const sizeKb = (Buffer.byteLength(serialized, 'utf8') / 1024).toFixed(1);
  console.log(`[map:build] OK -> ${path.relative(ROOT_DIR, OUTPUT_FILE)} (${sizeKb} Ko brut)`);
  console.log(
    `[map:build] Source="${mapData.source}" | Routes=${mapData.stats.roadCount} | Bâtiments=${mapData.stats.buildingCount} | Parcs=${mapData.stats.parkCount} | Graphe=${mapData.stats.graphNodeCount} nœuds / ${mapData.stats.graphEdgeCount} arêtes (100% connexe)`
  );
}

main().catch((err) => {
  console.error('[map:build] ERREUR FATALE :', err);
  process.exit(1);
});
