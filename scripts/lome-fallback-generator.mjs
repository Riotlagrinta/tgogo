/**
 * Générateur déterministe de secours fidèle à la géographie réelle de Lomé (Togo)
 * + utilitaires partagés de projection, graphe routier connexe et zones d'exclusion.
 */

export const ORIGIN_LAT = 6.1289;
export const ORIGIN_LON = 1.2125;
export const METERS_PER_DEG_LAT = 110586.9;
export const METERS_PER_DEG_LON = 110683.3;

export const MAP_BOUNDS = {
  minX: -1100,
  maxX: 1650,
  minZ: -1200,
  maxZ: 1200,
};

export const GRID_COLS = 4;
export const GRID_ROWS = 4;

export function roundDecimeter(v) {
  return Math.round(v * 10) / 10;
}

export function projectLatLonToLocal(lat, lon) {
  const x = (lon - ORIGIN_LON) * METERS_PER_DEG_LON;
  const z = -(lat - ORIGIN_LAT) * METERS_PER_DEG_LAT;
  return [roundDecimeter(x), roundDecimeter(z)];
}

export function computeChunkIndex(x, z, bounds = MAP_BOUNDS, cols = GRID_COLS, rows = GRID_ROWS) {
  const normX = (x - bounds.minX) / (bounds.maxX - bounds.minX);
  const normZ = (z - bounds.minZ) / (bounds.maxZ - bounds.minZ);
  const col = Math.max(0, Math.min(cols - 1, Math.floor(normX * cols)));
  const row = Math.max(0, Math.min(rows - 1, Math.floor(normZ * rows)));
  return row * cols + col;
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

const WALL_PALETTES = {
  commercial: ['#F1E7D6', '#E5D5BC', '#DCE4EC', '#EFE8DC', '#D8CFC2'],
  residential: ['#F5E6D3', '#EBD5B8', '#F2DFC4', '#E8CBB0', '#F4EDE1', '#DFC7A9'],
  civic: ['#F4F1EA', '#E6DFD3', '#D9E2EC', '#ECE6DA'],
  market: ['#F6D7A7', '#EAC086', '#F3D0A4', '#E8B87D'],
  landmark: ['#F8F5EE'],
};

const ROOF_PALETTES = {
  commercial: ['#64748B', '#475569', '#8B5A3C', '#7C6F64'],
  residential: ['#9A4A35', '#B05A3C', '#6B7280', '#7E5742', '#8D493A', '#52606D'],
  civic: ['#334155', '#475569', '#7F3D2D'],
  market: ['#B45309', '#9A3412', '#C2410C', '#7C2D12'],
  landmark: ['#CA8A04'],
};

export function pickBuildingColors(kind, seedKey) {
  const h = hashString(seedKey);
  const walls = WALL_PALETTES[kind] ?? WALL_PALETTES.residential;
  const roofs = ROOF_PALETTES[kind] ?? ROOF_PALETTES.residential;
  return {
    wallColor: walls[h % walls.length],
    roofColor: roofs[(h >>> 8) % roofs.length],
  };
}

/** 4 lieux cultes visitables + 2 monuments emblématiques de Lomé */
export function buildCanonicalLandmarks() {
  const specs = [
    {
      id: 'hotel_2_fevrier',
      name: 'Hôtel 2 Février',
      subtitle: "Place de l'Indépendance • 36 étages",
      lat: 6.1299,
      lon: 1.2143,
      entranceOffset: [-42, 36],
      rotationY: -0.35,
      exclusionRadius: 72,
      accentColor: '#CA8A04',
    },
    {
      id: 'garage_228',
      name: 'Garage 228 Moto Lab',
      subtitle: 'Deckon • Prépa & Concessionnaire',
      lat: 6.1335,
      lon: 1.2175,
      entranceOffset: [-26, 24],
      rotationY: 0.2,
      exclusionRadius: 48,
      accentColor: '#DC2626',
    },
    {
      id: 'maquis_mono',
      name: 'Maquis Plage du Mono',
      subtitle: 'Boulevard du Mono • Bord de mer',
      lat: 6.1218,
      lon: 1.2155,
      entranceOffset: [0, -34],
      rotationY: -0.18,
      exclusionRadius: 52,
      accentColor: '#15803D',
    },
    {
      id: 'grand_marche',
      name: 'Grand Marché Assigamé',
      subtitle: 'Assigamé • Cœur commercial de Lomé',
      lat: 6.1268,
      lon: 1.2248,
      entranceOffset: [-46, 18],
      rotationY: 0.1,
      exclusionRadius: 68,
      accentColor: '#EA580C',
    },
  ];

  return specs.map((spec) => {
    const position = projectLatLonToLocal(spec.lat, spec.lon);
    return {
      id: spec.id,
      name: spec.name,
      subtitle: spec.subtitle,
      lat: spec.lat,
      lon: spec.lon,
      position,
      entrancePosition: [
        roundDecimeter(position[0] + spec.entranceOffset[0]),
        roundDecimeter(position[1] + spec.entranceOffset[1]),
      ],
      rotationY: spec.rotationY,
      exclusionRadius: spec.exclusionRadius,
      accentColor: spec.accentColor,
    };
  });
}

export function buildCanonicalMonuments() {
  const specs = [
    {
      id: 'monument_independance',
      name: "Monument de l'Indépendance",
      subtitle: "Place de l'Indépendance • Centre historique",
      lat: 6.1289,
      lon: 1.2125,
      rotationY: 0,
      exclusionRadius: 62,
    },
    {
      id: 'palais_de_lome',
      name: 'Palais de Lomé',
      subtitle: 'Parc & Centre d’Art • Front de mer Ouest',
      lat: 6.1238,
      lon: 1.2098,
      rotationY: -0.18,
      exclusionRadius: 85,
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    name: spec.name,
    subtitle: spec.subtitle,
    lat: spec.lat,
    lon: spec.lon,
    position: projectLatLonToLocal(spec.lat, spec.lon),
    rotationY: spec.rotationY,
    exclusionRadius: spec.exclusionRadius,
  }));
}

export function buildCuratedDistricts() {
  const raw = [
    { id: 'place_independance', name: "Place de l'Indépendance", lat: 6.1289, lon: 1.2125 },
    { id: 'quartier_administratif', name: 'Quartier Administratif', lat: 6.1268, lon: 1.2102 },
    { id: 'plage_du_mono', name: 'Plage du Mono', lat: 6.1216, lon: 1.2155 },
    { id: 'deckon', name: 'Deckon', lat: 6.1342, lon: 1.2182 },
    { id: 'assigame', name: 'Grand Marché Assigamé', lat: 6.1268, lon: 1.2248 },
    { id: 'kodjoviakope', name: 'Kodjoviakopé', lat: 6.1232, lon: 1.2048 },
    { id: 'nyekonakpoe', name: 'Nyékonakpoè', lat: 6.1332, lon: 1.2065 },
    { id: 'hanoukope', name: 'Hanoukopé', lat: 6.1355, lon: 1.2122 },
    { id: 'amoutive', name: 'Amoutivé', lat: 6.1318, lon: 1.2246 },
    { id: 'boulevard_circulaire', name: 'Boulevard Circulaire', lat: 6.1376, lon: 1.2165 },
  ];

  return raw.map((d) => ({
    id: d.id,
    name: d.name,
    position: projectLatLonToLocal(d.lat, d.lon),
  }));
}

/** Trait de côte réaliste de Lomé (Ouest -> Est, Océan Atlantique au Sud / +Z) */
export function buildFallbackCoastline() {
  const geoPoints = [
    [6.1185, 1.2025],
    [6.1194, 1.2065],
    [6.1202, 1.2098],
    [6.1209, 1.2130],
    [6.1213, 1.2158],
    [6.1219, 1.2192],
    [6.1225, 1.2225],
    [6.1231, 1.2255],
    [6.1235, 1.2275],
  ];
  return geoPoints.map(([lat, lon]) => projectLatLonToLocal(lat, lon));
}

/** Retourne le Z de la côte à une abscisse X donnée par interpolation linéaire */
export function getCoastZAtX(coastline, x) {
  if (!coastline || coastline.length < 2) {
    return 950;
  }
  if (x <= coastline[0][0]) {
    return coastline[0][1];
  }
  const last = coastline[coastline.length - 1];
  if (x >= last[0]) {
    return last[1];
  }
  for (let i = 0; i < coastline.length - 1; i += 1) {
    const [x0, z0] = coastline[i];
    const [x1, z1] = coastline[i + 1];
    if (x >= x0 && x <= x1 && x1 !== x0) {
      const t = (x - x0) / (x1 - x0);
      return z0 + t * (z1 - z0);
    }
  }
  return last[1];
}

export function isPointInExclusionZone(x, z, exclusionZones, padding = 0) {
  for (const zone of exclusionZones) {
    const dx = x - zone.position[0];
    const dz = z - zone.position[1];
    const r = zone.exclusionRadius + padding;
    if (dx * dx + dz * dz <= r * r) {
      return true;
    }
  }
  return false;
}

export function polygonAreaAndCentroid(points) {
  let doubleArea = 0;
  let cx = 0;
  let cz = 0;
  const n = points.length;
  for (let i = 0; i < n; i += 1) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const cross = x0 * z1 - x1 * z0;
    doubleArea += cross;
    cx += (x0 + x1) * cross;
    cz += (z0 + z1) * cross;
  }
  const area = Math.abs(doubleArea) * 0.5;
  if (Math.abs(doubleArea) < 1e-6) {
    let sx = 0;
    let sz = 0;
    for (const [x, z] of points) {
      sx += x;
      sz += z;
    }
    return {
      area: 0,
      centroid: [roundDecimeter(sx / n), roundDecimeter(sz / n)],
    };
  }
  return {
    area,
    centroid: [
      roundDecimeter(cx / (3 * doubleArea)),
      roundDecimeter(cz / (3 * doubleArea)),
    ],
  };
}

/**
 * Construit un graphe routier 100% connexe à partir des routes principales, secondaires et tertiaires.
 * - Détecte les intersections de segments (hachage spatial 60m)
 * - Fusionne les nœuds dans un rayon de 4m (snapping)
 * - Conserve la plus grande composante connexe et réindexe 0..N-1
 */
export function buildConnectedRoadGraph(roads, snapMeters = 4.0) {
  // Inclut tout le réseau routier (artères + rues résidentielles nommées/connectées)
  // afin de desservir tous les quartiers et lieux cultes de Lomé dans une seule composante connexe.
  const sourceRoads = roads;

  // 1. Découpe toutes les routes en segments individuels
  const segments = [];
  for (let rIdx = 0; rIdx < sourceRoads.length; rIdx += 1) {
    const road = sourceRoads[rIdx];
    for (let i = 0; i < road.points.length - 1; i += 1) {
      const a = road.points[i];
      const b = road.points[i + 1];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const lenSq = dx * dx + dz * dz;
      if (lenSq < 0.25) continue;
      segments.push({
        id: segments.length,
        roadIdx: rIdx,
        kind: road.kind,
        roadName: road.name,
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        splits: [0, 1],
      });
    }
  }

  // 2. Indexation spatiale des segments pour détecter intersections et jonctions en T
  const cellSize = 60;
  const segGrid = new Map();
  for (const seg of segments) {
    const minCx = Math.floor((Math.min(seg.ax, seg.bx) - snapMeters) / cellSize);
    const maxCx = Math.floor((Math.max(seg.ax, seg.bx) + snapMeters) / cellSize);
    const minCz = Math.floor((Math.min(seg.az, seg.bz) - snapMeters) / cellSize);
    const maxCz = Math.floor((Math.max(seg.az, seg.bz) + snapMeters) / cellSize);
    for (let cx = minCx; cx <= maxCx; cx += 1) {
      for (let cz = minCz; cz <= maxCz; cz += 1) {
        const key = `${cx},${cz}`;
        let list = segGrid.get(key);
        if (!list) {
          list = [];
          segGrid.set(key, list);
        }
        list.push(seg.id);
      }
    }
  }

  const checkedPairs = new Set();
  const snapSq = snapMeters * snapMeters;

  const projectPointOnSeg = (px, pz, s) => {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) return { t: 0, distSq: Infinity };
    const t = Math.max(0, Math.min(1, ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq));
    const qx = s.ax + t * dx;
    const qz = s.az + t * dz;
    const ex = px - qx;
    const ez = pz - qz;
    return { t, distSq: ex * ex + ez * ez };
  };

  for (const ids of segGrid.values()) {
    for (let i = 0; i < ids.length; i += 1) {
      const s1 = segments[ids[i]];
      for (let j = i + 1; j < ids.length; j += 1) {
        const s2 = segments[ids[j]];
        if (s1.roadIdx === s2.roadIdx) continue;
        const pairKey = s1.id < s2.id ? `${s1.id}:${s2.id}` : `${s2.id}:${s1.id}`;
        if (checkedPairs.has(pairKey)) continue;
        checkedPairs.add(pairKey);

        // Test d'intersection propre 2D
        const rdx = s1.bx - s1.ax;
        const rdz = s1.bz - s1.az;
        const sdx = s2.bx - s2.ax;
        const sdz = s2.bz - s2.az;
        const denom = rdx * sdz - rdz * sdx;
        if (Math.abs(denom) > 1e-6) {
          const qpx = s2.ax - s1.ax;
          const qpz = s2.az - s1.az;
          const t = (qpx * sdz - qpz * sdx) / denom;
          const u = (qpx * rdz - qpz * rdx) / denom;
          if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
            if (t > 0.01 && t < 0.99) s1.splits.push(t);
            if (u > 0.01 && u < 0.99) s2.splits.push(u);
            continue;
          }
        }

        // Test jonction en T (extrémité d'un segment à <= snapMeters de l'autre)
        const p1a = projectPointOnSeg(s1.ax, s1.az, s2);
        if (p1a.distSq <= snapSq && p1a.t > 0.02 && p1a.t < 0.98) s2.splits.push(p1a.t);
        const p1b = projectPointOnSeg(s1.bx, s1.bz, s2);
        if (p1b.distSq <= snapSq && p1b.t > 0.02 && p1b.t < 0.98) s2.splits.push(p1b.t);
        const p2a = projectPointOnSeg(s2.ax, s2.az, s1);
        if (p2a.distSq <= snapSq && p2a.t > 0.02 && p2a.t < 0.98) s1.splits.push(p2a.t);
        const p2b = projectPointOnSeg(s2.bx, s2.bz, s1);
        if (p2b.distSq <= snapSq && p2b.t > 0.02 && p2b.t < 0.98) s1.splits.push(p2b.t);
      }
    }
  }

  // 3. Snapping spatial des sommets dans un rayon de 4m
  const rawNodes = [];
  const nodeGrid = new Map();

  const getOrCreateNode = (x, z) => {
    const gx = Math.floor(x / snapMeters);
    const gz = Math.floor(z / snapMeters);
    let bestId = -1;
    let bestDistSq = snapSq;

    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const bucket = nodeGrid.get(`${gx + dx},${gz + dz}`);
        if (!bucket) continue;
        for (const nid of bucket) {
          const n = rawNodes[nid];
          const ex = x - n.x;
          const ez = z - n.z;
          const dSq = ex * ex + ez * ez;
          if (dSq <= bestDistSq) {
            bestDistSq = dSq;
            bestId = nid;
          }
        }
      }
    }

    if (bestId !== -1) {
      return bestId;
    }

    const id = rawNodes.length;
    rawNodes.push({
      id,
      x: roundDecimeter(x),
      z: roundDecimeter(z),
      neighbors: new Set(),
    });
    const key = `${gx},${gz}`;
    let bucket = nodeGrid.get(key);
    if (!bucket) {
      bucket = [];
      nodeGrid.set(key, bucket);
    }
    bucket.push(id);
    return id;
  };

  // 4. Création des arêtes dédupliquées
  const kindRank = { primary: 3, secondary: 2, tertiary: 1, residential: 0 };
  const edgeMap = new Map();

  for (const seg of segments) {
    seg.splits.sort((a, b) => a - b);
    const dedupSplits = [seg.splits[0]];
    for (let i = 1; i < seg.splits.length; i += 1) {
      if (seg.splits[i] - dedupSplits[dedupSplits.length - 1] > 1e-4) {
        dedupSplits.push(seg.splits[i]);
      }
    }

    for (let i = 0; i < dedupSplits.length - 1; i += 1) {
      const t0 = dedupSplits[i];
      const t1 = dedupSplits[i + 1];
      const x0 = seg.ax + (seg.bx - seg.ax) * t0;
      const z0 = seg.az + (seg.bz - seg.az) * t0;
      const x1 = seg.ax + (seg.bx - seg.ax) * t1;
      const z1 = seg.az + (seg.bz - seg.az) * t1;

      const u = getOrCreateNode(x0, z0);
      const v = getOrCreateNode(x1, z1);
      if (u === v) continue;

      const from = Math.min(u, v);
      const to = Math.max(u, v);
      const key = `${from}:${to}`;
      const na = rawNodes[from];
      const nb = rawNodes[to];
      const length = Math.max(0.5, roundDecimeter(Math.hypot(nb.x - na.x, nb.z - na.z)));

      const existing = edgeMap.get(key);
      if (!existing || kindRank[seg.kind] > kindRank[existing.kind]) {
        edgeMap.set(key, {
          from,
          to,
          length,
          kind: seg.kind,
          ...(seg.roadName ? { roadName: seg.roadName } : {}),
        });
      }

      na.neighbors.add(to);
      nb.neighbors.add(from);
    }
  }

  // 5. Extraction de la plus grande composante connexe
  const visited = new Uint8Array(rawNodes.length);
  let largestComp = [];

  for (let i = 0; i < rawNodes.length; i += 1) {
    if (visited[i] || rawNodes[i].neighbors.size === 0) continue;
    const comp = [];
    const queue = [i];
    visited[i] = 1;
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      comp.push(cur);
      for (const nb of rawNodes[cur].neighbors) {
        if (!visited[nb]) {
          visited[nb] = 1;
          queue.push(nb);
        }
      }
    }
    if (comp.length > largestComp.length) {
      largestComp = comp;
    }
  }

  const oldToNew = new Map();
  largestComp.sort((a, b) => a - b);
  for (let i = 0; i < largestComp.length; i += 1) {
    oldToNew.set(largestComp[i], i);
  }

  const nodes = largestComp.map((oldId, newId) => {
    const n = rawNodes[oldId];
    const neighbors = [];
    for (const nb of n.neighbors) {
      const mapped = oldToNew.get(nb);
      if (mapped !== undefined && mapped !== newId) {
        neighbors.push(mapped);
      }
    }
    neighbors.sort((a, b) => a - b);
    return {
      id: newId,
      x: n.x,
      z: n.z,
      neighbors,
    };
  });

  const edges = [];
  for (const edge of edgeMap.values()) {
    const from = oldToNew.get(edge.from);
    const to = oldToNew.get(edge.to);
    if (from === undefined || to === undefined || from === to) continue;
    edges.push({
      from: Math.min(from, to),
      to: Math.max(from, to),
      length: edge.length,
      kind: edge.kind,
      ...(edge.roadName ? { roadName: edge.roadName } : {}),
    });
  }

  return { nodes, edges };
}

/** Aligne l'entrée de chaque lieu culte à proximité de la route la plus proche (si < 120m) */
export function refineLandmarkEntrances(landmarks, roadGraph) {
  if (!roadGraph || roadGraph.nodes.length === 0) return landmarks;
  return landmarks.map((lm) => {
    let bestNode = null;
    let bestDist = Infinity;
    for (const node of roadGraph.nodes) {
      const d = Math.hypot(node.x - lm.position[0], node.z - lm.position[1]);
      if (d < bestDist) {
        bestDist = d;
        bestNode = node;
      }
    }
    if (bestNode && bestDist <= 140) {
      // Place l'entrée entre le bâtiment et la route la plus proche (hors du bâtiment)
      const dx = bestNode.x - lm.position[0];
      const dz = bestNode.z - lm.position[1];
      const dist = Math.max(1, Math.hypot(dx, dz));
      const targetOffset = Math.min(dist, Math.max(24, lm.exclusionRadius * 0.65));
      return {
        ...lm,
        entrancePosition: [
          roundDecimeter(lm.position[0] + (dx / dist) * targetOffset),
          roundDecimeter(lm.position[1] + (dz / dist) * targetOffset),
        ],
      };
    }
    return lm;
  });
}

/**
 * Générateur de secours géographiquement fidèle aux vraies artères de Lomé
 * (utilisé uniquement si les 3 miroirs Overpass sont injoignables).
 */
export function generateFallbackLomeMap() {
  const coastline = buildFallbackCoastline();
  const landmarks = buildCanonicalLandmarks();
  const monuments = buildCanonicalMonuments();
  const districts = buildCuratedDistricts();
  const exclusionZones = [...landmarks, ...monuments];

  const makeRoadFromGeo = (id, name, kind, width, lanes, geoCoords) => ({
    id,
    name,
    kind,
    width,
    lanes,
    points: geoCoords.map(([lat, lon]) => projectLatLonToLocal(lat, lon)),
  });

  // Grandes artères réelles de Lomé (coordonnées géographiques calibrées)
  const roads = [
    // 1. Boulevard du Mono (front de mer)
    makeRoadFromGeo('fb_bvd_mono', 'Boulevard du Mono', 'primary', 14, 2, [
      [6.1194, 1.2028],
      [6.1206, 1.2065],
      [6.1216, 1.2098],
      [6.1225, 1.2125],
      [6.1228, 1.2155],
      [6.1234, 1.2195],
      [6.1241, 1.2235],
      [6.1248, 1.2272],
    ]),
    // 2. Avenue de la Marina / Route du Bord de Mer -> Place de l'Indépendance
    makeRoadFromGeo('fb_av_marina', 'Avenue de la Marina', 'primary', 12, 2, [
      [6.1225, 1.2125],
      [6.1255, 1.2125],
      [6.1280, 1.2125],
      [6.1289, 1.2125],
    ]),
    // 3. Avenue de la Libération (axe Nord-Est vers Deckon & Circulaire)
    makeRoadFromGeo('fb_av_liberation', 'Avenue de la Libération', 'primary', 13, 2, [
      [6.1289, 1.2125],
      [6.1304, 1.2148],
      [6.1322, 1.2166],
      [6.1338, 1.2180],
      [6.1362, 1.2196],
      [6.1388, 1.2212],
    ]),
    // 4. Boulevard du 13 Janvier (Deckon -> Est -> Nord)
    makeRoadFromGeo('fb_bvd_13_janvier', 'Boulevard du 13 Janvier', 'primary', 13, 2, [
      [6.1292, 1.2030],
      [6.1310, 1.2078],
      [6.1322, 1.2125],
      [6.1332, 1.2168],
      [6.1342, 1.2212],
      [6.1354, 1.2268],
    ]),
    // 5. Boulevard Circulaire (ceinture Nord de Lomé)
    makeRoadFromGeo('fb_bvd_circulaire', 'Boulevard Circulaire', 'primary', 14, 2, [
      [6.1350, 1.2028],
      [6.1368, 1.2075],
      [6.1378, 1.2125],
      [6.1380, 1.2175],
      [6.1374, 1.2225],
      [6.1362, 1.2270],
    ]),
    // 6. Avenue Sylvanus Olympio (Place Indépendance -> Grand Marché Assigamé)
    makeRoadFromGeo('fb_av_olympio', 'Avenue Sylvanus Olympio', 'primary', 12, 2, [
      [6.1289, 1.2125],
      [6.1286, 1.2160],
      [6.1280, 1.2198],
      [6.1274, 1.2236],
      [6.1270, 1.2272],
    ]),
    // 7. Avenue du 24 Janvier (axe Nord-Sud Place Indépendance -> Hanoukopé)
    makeRoadFromGeo('fb_av_24_janvier', 'Avenue du 24 Janvier', 'secondary', 11, 2, [
      [6.1289, 1.2125],
      [6.1322, 1.2125],
      [6.1352, 1.2125],
      [6.1382, 1.2125],
    ]),
    // 8. Avenue de la Présidence / Quartier Administratif
    makeRoadFromGeo('fb_av_presidence', 'Avenue de la Présidence', 'secondary', 10, 2, [
      [6.1255, 1.2030],
      [6.1260, 1.2078],
      [6.1264, 1.2125],
      [6.1262, 1.2175],
      [6.1258, 1.2225],
      [6.1256, 1.2272],
    ]),
    // 9. Rue du Grand Marché (Boulevard du Mono -> Assigamé -> Amoutivé)
    makeRoadFromGeo('fb_rue_assigame', 'Rue du Grand Marché', 'secondary', 10, 2, [
      [6.1241, 1.2235],
      [6.1264, 1.2236],
      [6.1288, 1.2238],
      [6.1318, 1.2242],
      [6.1348, 1.2246],
      [6.1372, 1.2248],
    ]),
    // 10. Axe Kodjoviakopé -> Nyékonakpoè (Nord-Sud Ouest)
    makeRoadFromGeo('fb_rue_kodjoviakope', 'Avenue de Kodjoviakopé', 'secondary', 10, 2, [
      [6.1206, 1.2065],
      [6.1240, 1.2066],
      [6.1275, 1.2068],
      [6.1310, 1.2072],
      [6.1345, 1.2074],
      [6.1375, 1.2075],
    ]),
    // 11. Axe Hôtel 2 Février -> Deckon -> Nord
    makeRoadFromGeo('fb_rue_deckon', 'Avenue de Deckon', 'secondary', 10, 2, [
      [6.1228, 1.2165],
      [6.1262, 1.2166],
      [6.1296, 1.2168],
      [6.1332, 1.2170],
      [6.1365, 1.2172],
      [6.1384, 1.2174],
    ]),
    // 12. Axe Amoutivé Ouest / Collège Saint-Joseph
    makeRoadFromGeo('fb_rue_commerce', 'Rue du Commerce', 'tertiary', 8, 2, [
      [6.1234, 1.2198],
      [6.1260, 1.2198],
      [6.1280, 1.2198],
      [6.1314, 1.2202],
      [6.1345, 1.2205],
      [6.1376, 1.2208],
    ]),
    // 13. Liaison Palais de Lomé -> Quartier Administratif -> Nyékonakpoè
    makeRoadFromGeo('fb_rue_palais', 'Avenue du Palais', 'tertiary', 8, 2, [
      [6.1216, 1.2098],
      [6.1255, 1.2098],
      [6.1290, 1.2098],
      [6.1325, 1.2098],
      [6.1372, 1.2098],
    ]),
    // 14. Boucle Ouest frontière Aflao / Kodjoviakopé
    makeRoadFromGeo('fb_rue_ouest', 'Boulevard de la Paix Ouest', 'tertiary', 8, 2, [
      [6.1198, 1.2036],
      [6.1245, 1.2036],
      [6.1292, 1.2036],
      [6.1350, 1.2036],
    ]),
    // 15. Ceinture Est Assigamé
    makeRoadFromGeo('fb_rue_est', 'Avenue d’Assigamé Est', 'tertiary', 8, 2, [
      [6.1248, 1.2266],
      [6.1274, 1.2266],
      [6.1312, 1.2266],
      [6.1358, 1.2266],
    ]),
    // 16. Transversale intermédiaire Centre-Nord
    makeRoadFromGeo('fb_rue_hanoukope', 'Rue de Hanoukopé', 'tertiary', 8, 2, [
      [6.1306, 1.2036],
      [6.1306, 1.2098],
      [6.1306, 1.2148],
      [6.1306, 1.2202],
      [6.1306, 1.2266],
    ]),
    // 17. Transversale Quartier Administratif / Assigamé Sud
    makeRoadFromGeo('fb_rue_douanes', 'Rue des Cocotiers', 'tertiary', 8, 2, [
      [6.1240, 1.2036],
      [6.1243, 1.2098],
      [6.1245, 1.2155],
      [6.1248, 1.2205],
      [6.1251, 1.2266],
    ]),
  ];

  // Rues résidentielles secondaires formant les îlots de Lomé
  const resLats = [6.1276, 6.1318, 6.1362];
  resLats.forEach((lat, idx) => {
    roads.push(
      makeRoadFromGeo(`fb_res_h_${idx}`, `Rue de Lomé ${idx + 1}`, 'residential', 6, 1, [
        [lat, 1.2040],
        [lat, 1.2125],
        [lat, 1.2200],
        [lat, 1.2264],
      ])
    );
  });

  // Parcs emblématiques (Parc du Palais de Lomé, Jardin Indépendance, Parc Deckon)
  const parks = [
    {
      id: 'fb_park_independance',
      name: "Esplanade de l'Indépendance",
      polygon: [
        [-48, -42],
        [48, -42],
        [48, 42],
        [-48, 42],
      ],
    },
    {
      id: 'fb_park_palais',
      name: 'Parc du Palais de Lomé',
      polygon: [
        [-395, 480],
        [-195, 480],
        [-195, 650],
        [-395, 650],
      ],
    },
    {
      id: 'fb_park_mono',
      name: 'Cocoteraie du Mono',
      polygon: [
        [-80, 740],
        [240, 710],
        [240, 795],
        [-80, 825],
      ],
    },
  ];

  // Génération déterministe de ~460 bâtiments cohérents hors routes, côte et zones d'exclusion
  const buildings = [];
  const roadSegments = [];
  for (const r of roads) {
    const clearance = r.width * 0.5 + 7.5;
    for (let i = 0; i < r.points.length - 1; i += 1) {
      roadSegments.push({
        ax: r.points[i][0],
        az: r.points[i][1],
        bx: r.points[i + 1][0],
        bz: r.points[i + 1][1],
        clearance,
      });
    }
  }

  const distPointToSeg = (px, pz, s) => {
    const dx = s.bx - s.ax;
    const dz = s.bz - s.az;
    const lenSq = dx * dx + dz * dz;
    const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - s.ax) * dx + (pz - s.az) * dz) / lenSq)) : 0;
    return Math.hypot(px - (s.ax + t * dx), pz - (s.az + t * dz));
  };

  let bIdx = 0;
  for (let gx = MAP_BOUNDS.minX + 60; gx <= MAP_BOUNDS.maxX - 60; gx += 74) {
    for (let gz = MAP_BOUNDS.minZ + 60; gz <= MAP_BOUNDS.maxZ - 80; gz += 68) {
      const seed = hashString(`fb_bldg_${gx}_${gz}`);
      const jitterX = ((seed % 21) - 10) * 1.4;
      const jitterZ = (((seed >>> 5) % 21) - 10) * 1.4;
      const cx = roundDecimeter(gx + jitterX);
      const cz = roundDecimeter(gz + jitterZ);

      // Pas de bâtiment dans l'océan ou sur la plage
      const coastZ = getCoastZAtX(coastline, cx);
      if (cz > coastZ - 58) continue;

      // Hors zones d'exclusion des 4 lieux cultes + 2 monuments
      if (isPointInExclusionZone(cx, cz, exclusionZones, 14)) continue;

      const w = 16 + (seed % 22);
      const d = 14 + ((seed >>> 7) % 18);
      const radius = Math.hypot(w * 0.5, d * 0.5);

      let collidesRoad = false;
      for (const s of roadSegments) {
        if (distPointToSeg(cx, cz, s) < s.clearance + radius * 0.65) {
          collidesRoad = true;
          break;
        }
      }
      if (collidesRoad) continue;

      let kind = 'residential';
      if (cx > 950 && cz > -150 && cz < 450) {
        kind = 'market';
      } else if (Math.abs(cx) < 380 && Math.abs(cz) < 380) {
        kind = seed % 2 === 0 ? 'civic' : 'commercial';
      } else if (cz < -220 && cx > 180) {
        kind = 'commercial';
      }

      const baseH =
        kind === 'civic'
          ? 10 + (seed % 14)
          : kind === 'commercial'
            ? 8 + (seed % 14)
            : kind === 'market'
              ? 6 + (seed % 7)
              : 4.2 + (seed % 7);

      const hw = w * 0.5;
      const hd = d * 0.5;
      const footprint = [
        [roundDecimeter(cx - hw), roundDecimeter(cz - hd)],
        [roundDecimeter(cx + hw), roundDecimeter(cz - hd)],
        [roundDecimeter(cx + hw), roundDecimeter(cz + hd)],
        [roundDecimeter(cx - hw), roundDecimeter(cz + hd)],
      ];
      const { wallColor, roofColor } = pickBuildingColors(kind, `fb_${bIdx}`);

      buildings.push({
        id: `fb_b_${bIdx}`,
        kind,
        height: roundDecimeter(baseH),
        roofColor,
        wallColor,
        chunk: computeChunkIndex(cx, cz),
        footprint,
        centroid: [cx, cz],
      });
      bIdx += 1;
    }
  }

  const roadGraph = buildConnectedRoadGraph(roads, 4.0);
  const refinedLandmarks = refineLandmarkEntrances(landmarks, roadGraph);

  return {
    version: 1,
    source: 'fallback',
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
