import { useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveMissionSnapshot, MapData, RoadKind, Vec2Tuple } from '../../shared/types';

interface MiniMapCanvasProps {
  mapData: MapData;
  playerPosition: Vec2Tuple;
  playerHeadingRad: number;
  activeMission: ActiveMissionSnapshot | null;
  onOpenWorldMap: () => void;
}

interface IndexedRoad {
  kind: RoadKind;
  points: Vec2Tuple[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface IndexedPark {
  polygon: Vec2Tuple[];
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

const RADAR_RADIUS_METERS = 340;

const ROAD_STYLE: Record<RoadKind, { color: string; width: number }> = {
  primary: { color: '#FACC15', width: 3.1 },
  secondary: { color: '#E2E8F0', width: 2.2 },
  tertiary: { color: '#94A3B8', width: 1.5 },
  residential: { color: '#64748B', width: 1.0 },
};

function computeBBox(pts: readonly Vec2Tuple[]): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of pts) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

export function MiniMapCanvas({
  mapData,
  playerPosition,
  playerHeadingRad,
  activeMission,
  onOpenWorldMap,
}: MiniMapCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [sizePx, setSizePx] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 640 ? 176 : 136
  );

  useEffect(() => {
    const updateSize = () => {
      setSizePx(window.innerWidth >= 640 ? 176 : 136);
    };
    window.addEventListener('resize', updateSize, { passive: true });
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const spatialIndex = useMemo(() => {
    const roads: IndexedRoad[] = mapData.roads.map((road) => ({
      kind: road.kind,
      points: road.points,
      ...computeBBox(road.points),
    }));
    const parks: IndexedPark[] = mapData.parks.map((park) => ({
      polygon: park.polygon,
      ...computeBBox(park.polygon),
    }));
    return { roads, parks };
  }, [mapData]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(sizePx * dpr);
    const targetH = Math.round(sizePx * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.scale(dpr, dpr);

    const half = sizePx / 2;
    const scale = half / RADAR_RADIUS_METERS;
    const [px, pz] = playerPosition;

    const toCanvasX = (worldX: number) => half + (worldX - px) * scale;
    const toCanvasY = (worldZ: number) => half + (worldZ - pz) * scale;

    // 1. Fond Terre de Lomé
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, sizePx, sizePx);

    const viewMinX = px - RADAR_RADIUS_METERS - 40;
    const viewMaxX = px + RADAR_RADIUS_METERS + 40;
    const viewMinZ = pz - RADAR_RADIUS_METERS - 40;
    const viewMaxZ = pz + RADAR_RADIUS_METERS + 40;

    // 2. Océan Atlantique au Sud de la coastline
    if (mapData.coastline.length >= 2) {
      ctx.beginPath();
      const firstCoast = mapData.coastline[0];
      const lastCoast = mapData.coastline[mapData.coastline.length - 1];
      if (firstCoast && lastCoast) {
        ctx.moveTo(toCanvasX(firstCoast[0] - 800), toCanvasY(firstCoast[1]));
        for (const [cx, cz] of mapData.coastline) {
          ctx.lineTo(toCanvasX(cx), toCanvasY(cz));
        }
        ctx.lineTo(toCanvasX(lastCoast[0] + 800), toCanvasY(lastCoast[1]));
        ctx.lineTo(toCanvasX(lastCoast[0] + 800), toCanvasY(mapData.bounds.maxZ + 1200));
        ctx.lineTo(toCanvasX(firstCoast[0] - 800), toCanvasY(mapData.bounds.maxZ + 1200));
        ctx.closePath();
        ctx.fillStyle = '#0C4A6E';
        ctx.fill();

        // Liseré plage sable doré
        ctx.beginPath();
        ctx.moveTo(toCanvasX(firstCoast[0]), toCanvasY(firstCoast[1]));
        for (const [cx, cz] of mapData.coastline) {
          ctx.lineTo(toCanvasX(cx), toCanvasY(cz));
        }
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.35)';
        ctx.lineWidth = 2.5;
        ctx.stroke();
      }
    }

    // 3. Parcs / espaces verts
    ctx.fillStyle = 'rgba(21, 128, 61, 0.42)';
    for (const park of spatialIndex.parks) {
      if (
        park.maxX < viewMinX ||
        park.minX > viewMaxX ||
        park.maxZ < viewMinZ ||
        park.minZ > viewMaxZ
      ) {
        continue;
      }
      const firstPt = park.polygon[0];
      if (!firstPt) continue;
      ctx.beginPath();
      ctx.moveTo(toCanvasX(firstPt[0]), toCanvasY(firstPt[1]));
      for (let i = 1; i < park.polygon.length; i += 1) {
        const pt = park.polygon[i];
        if (pt) ctx.lineTo(toCanvasX(pt[0]), toCanvasY(pt[1]));
      }
      ctx.closePath();
      ctx.fill();
    }

    // 4. Routes OSM triées du moins prioritaire au plus prioritaire
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const order: readonly RoadKind[] = ['residential', 'tertiary', 'secondary', 'primary'];
    for (const kind of order) {
      const style = ROAD_STYLE[kind];
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width;
      ctx.beginPath();
      for (const road of spatialIndex.roads) {
        if (road.kind !== kind) continue;
        if (
          road.maxX < viewMinX ||
          road.minX > viewMaxX ||
          road.maxZ < viewMinZ ||
          road.minZ > viewMaxZ
        ) {
          continue;
        }
        const firstPt = road.points[0];
        if (!firstPt) continue;
        ctx.moveTo(toCanvasX(firstPt[0]), toCanvasY(firstPt[1]));
        for (let i = 1; i < road.points.length; i += 1) {
          const pt = road.points[i];
          if (pt) ctx.lineTo(toCanvasX(pt[0]), toCanvasY(pt[1]));
        }
      }
      ctx.stroke();
    }

    // 5. Les 4 lieux cultes (points colorés)
    for (const lm of mapData.landmarks) {
      const lx = toCanvasX(lm.entrancePosition[0]);
      const ly = toCanvasY(lm.entrancePosition[1]);
      if (lx < -12 || lx > sizePx + 12 || ly < -12 || ly > sizePx + 12) {
        continue;
      }
      ctx.beginPath();
      ctx.arc(lx, ly, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = lm.accentColor;
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#0B1220';
      ctx.stroke();
    }

    // 6. Cible de mission active (anneau ou flèche directionnelle en bordure)
    if (activeMission) {
      const [tx, tz] = activeMission.targetPosition;
      const dx = tx - px;
      const dz = tz - pz;
      const dist = Math.hypot(dx, dz);
      const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.008);
      const targetColor = activeMission.stage === 'to_pickup' ? '#FACC15' : '#22C55E';

      if (dist <= RADAR_RADIUS_METERS - 10) {
        const cx = toCanvasX(tx);
        const cy = toCanvasY(tz);
        ctx.beginPath();
        ctx.arc(cx, cy, 5 + pulse * 4, 0, Math.PI * 2);
        ctx.strokeStyle = targetColor;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = targetColor;
        ctx.fill();
      } else if (dist > 0.1) {
        const ux = dx / dist;
        const uz = dz / dist;
        const edgeRadius = half - 10;
        const bx = half + ux * edgeRadius;
        const by = half + uz * edgeRadius;

        ctx.beginPath();
        ctx.arc(bx, by, 5, 0, Math.PI * 2);
        ctx.fillStyle = targetColor;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#0B1220';
        ctx.stroke();
      }
    }

    // 7. Flèche orientée du joueur au centre (heading = 0 pointe vers +Z Sud)
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(-playerHeadingRad);
    ctx.beginPath();
    ctx.moveTo(0, 8.5);
    ctx.lineTo(-5.8, -5.5);
    ctx.lineTo(0, -2.5);
    ctx.lineTo(5.8, -5.5);
    ctx.closePath();
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#0B1220';
    ctx.stroke();
    ctx.restore();

    // 8. Repère Nord discret en haut
    ctx.fillStyle = 'rgba(248, 244, 236, 0.72)';
    ctx.font = '700 9px "Space Grotesk", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', half, 11);

    ctx.restore();
  }, [activeMission, mapData, playerHeadingRad, playerPosition, sizePx, spatialIndex]);

  return (
    <button
      type="button"
      onClick={onOpenWorldMap}
      aria-label="Ouvrir la carte complète de Lomé (touche M)"
      className="group relative block shrink-0 overflow-hidden rounded-2xl border-2 border-yellow-400/50 bg-slate-950 shadow-xl transition hover:border-yellow-300 focus-visible:ring-2 focus-visible:ring-yellow-400"
      style={{ width: sizePx, height: sizePx }}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        aria-hidden="true"
      />
      <span className="pointer-events-none absolute right-1.5 bottom-1.5 rounded-md bg-slate-950/85 px-1.5 py-0.5 font-numeric text-[10px] font-bold tracking-wide text-yellow-300 ring-1 ring-yellow-400/35 transition group-hover:bg-yellow-400 group-hover:text-slate-950">
        Carte [M]
      </span>
    </button>
  );
}
