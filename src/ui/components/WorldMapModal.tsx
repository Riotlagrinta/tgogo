import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Crosshair,
  Layers,
  MapPin,
  Minus,
  Navigation,
  Plus,
  Satellite,
  X,
} from 'lucide-react';
import { INTERIORS_CATALOG, INTERIOR_LIST } from '../../shared/catalog';
import {
  latLonToTileXY,
  projectLatLonToLocal,
  tileXYToLatLon,
  unprojectLocalToLatLon,
} from '../../shared/geo';
import type {
  ActiveMissionSnapshot,
  GameMode,
  InteriorId,
  MapData,
  RoadKind,
  Vec2Tuple,
} from '../../shared/types';

interface WorldMapModalProps {
  open: boolean;
  mapData: MapData;
  playerPosition: Vec2Tuple;
  playerHeadingRad: number;
  activeMission: ActiveMissionSnapshot | null;
  mode: GameMode;
  satelliteEnabled: boolean;
  onToggleSatellite: (enabled: boolean) => void;
  onTeleportToLandmark: (landmarkId: InteriorId) => void;
  onTeleportToCoords: (
    x: number,
    z: number,
    headingRad: number,
    title: string,
    subtitle: string
  ) => void;
  onClose: () => void;
}

interface TileCacheEntry {
  status: 'loading' | 'loaded' | 'error';
  image: HTMLImageElement;
  lastUsed: number;
}

const MAX_TILE_CACHE = 96;
const MIN_PX_PER_METER = 0.22;
const MAX_PX_PER_METER = 3.2;

const ROAD_COLORS: Record<RoadKind, { color: string; width: number }> = {
  primary: { color: '#FACC15', width: 2.8 },
  secondary: { color: '#F8FAFC', width: 2.0 },
  tertiary: { color: '#CBD5E1', width: 1.4 },
  residential: { color: '#64748B', width: 0.9 },
};

interface MapPoiItem {
  key: string;
  title: string;
  subtitle: string;
  kind: 'interior' | 'monument';
  interiorId?: InteriorId;
  position: Vec2Tuple;
  accentColor: string;
}

export function WorldMapModal({
  open,
  mapData,
  playerPosition,
  playerHeadingRad,
  activeMission,
  mode,
  satelliteEnabled,
  onToggleSatellite,
  onTeleportToLandmark,
  onTeleportToCoords,
  onClose,
}: WorldMapModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tileCacheRef = useRef<Map<string, TileCacheEntry>>(new Map());
  const dragRef = useRef<{
    active: boolean;
    pointerId: number | null;
    startX: number;
    startY: number;
    origCenterX: number;
    origCenterZ: number;
  }>({
    active: false,
    pointerId: null,
    startX: 0,
    startY: 0,
    origCenterX: 0,
    origCenterZ: 0,
  });

  const [center, setCenter] = useState<Vec2Tuple>(playerPosition);
  const [pxPerMeter, setPxPerMeter] = useState<number>(0.65);
  const [selectedPoiKey, setSelectedPoiKey] = useState<string>('hotel_2_fevrier');
  const [tileTick, setTileTick] = useState<number>(0);

  // Recentre sur le joueur à chaque ouverture
  useEffect(() => {
    if (open) {
      setCenter([playerPosition[0], playerPosition[1]]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Fermeture avec Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, open]);

  const pois = useMemo<MapPoiItem[]>(() => {
    const landmarkPois: MapPoiItem[] = INTERIOR_LIST.map((item) => {
      const mapLm = mapData.landmarks.find((l) => l.id === item.id);
      const pos: Vec2Tuple = mapLm
        ? mapLm.entrancePosition
        : projectLatLonToLocal(item.lat, item.lon);
      return {
        key: item.id,
        title: item.name,
        subtitle: `${item.district} • ${item.tagline}`,
        kind: 'interior',
        interiorId: item.id,
        position: pos,
        accentColor: item.accentColor,
      };
    });

    const monumentPois: MapPoiItem[] = mapData.monuments.map((m) => ({
      key: m.id,
      title: m.name,
      subtitle: m.subtitle,
      kind: 'monument',
      position: m.position,
      accentColor: '#38BDF8',
    }));

    return [...landmarkPois, ...monumentPois];
  }, [mapData]);

  const selectedPoi = useMemo(
    () => pois.find((p) => p.key === selectedPoiKey) ?? pois[0] ?? null,
    [pois, selectedPoiKey]
  );

  const requestTile = useCallback((z: number, x: number, y: number): HTMLImageElement | null => {
    const key = `${z}/${x}/${y}`;
    const cache = tileCacheRef.current;
    const existing = cache.get(key);
    if (existing) {
      existing.lastUsed = performance.now();
      return existing.status === 'loaded' ? existing.image : null;
    }

    if (cache.size >= MAX_TILE_CACHE) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, entry] of cache.entries()) {
        if (entry.lastUsed < oldestTime) {
          oldestTime = entry.lastUsed;
          oldestKey = k;
        }
      }
      if (oldestKey) {
        cache.delete(oldestKey);
      }
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry: TileCacheEntry = {
      status: 'loading',
      image: img,
      lastUsed: performance.now(),
    };
    cache.set(key, entry);

    img.onload = () => {
      entry.status = 'loaded';
      setTileTick((t) => t + 1);
    };
    img.onerror = () => {
      entry.status = 'error';
    };
    img.src = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
    return null;
  }, []);

  const drawMap = useCallback(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const width = Math.max(200, container.clientWidth);
    const height = Math.max(200, container.clientHeight);
    const dpr = Math.min(2, window.devicePixelRatio || 1);

    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    const [cx, cz] = center;
    const halfW = width / 2;
    const halfH = height / 2;

    const toCanvasX = (wx: number) => halfW + (wx - cx) * pxPerMeter;
    const toCanvasY = (wz: number) => halfH + (wz - cz) * pxPerMeter;

    // 1. Fond Terre Lomé
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, width, height);

    // 2. Océan Atlantique au Sud de la coastline (sous-couche vectorielle toujours présente)
    if (mapData.coastline.length >= 2) {
      const firstCoast = mapData.coastline[0];
      const lastCoast = mapData.coastline[mapData.coastline.length - 1];
      if (firstCoast && lastCoast) {
        ctx.beginPath();
        ctx.moveTo(toCanvasX(firstCoast[0] - 2500), toCanvasY(firstCoast[1]));
        for (const [x, z] of mapData.coastline) {
          ctx.lineTo(toCanvasX(x), toCanvasY(z));
        }
        ctx.lineTo(toCanvasX(lastCoast[0] + 2500), toCanvasY(lastCoast[1]));
        ctx.lineTo(toCanvasX(lastCoast[0] + 2500), toCanvasY(mapData.bounds.maxZ + 3000));
        ctx.lineTo(toCanvasX(firstCoast[0] - 2500), toCanvasY(mapData.bounds.maxZ + 3000));
        ctx.closePath();
        ctx.fillStyle = '#083344';
        ctx.fill();
      }
    }

    // 3. Emprise jouable
    const bx0 = toCanvasX(mapData.bounds.minX);
    const bz0 = toCanvasY(mapData.bounds.minZ);
    const bw = (mapData.bounds.maxX - mapData.bounds.minX) * pxPerMeter;
    const bh = (mapData.bounds.maxZ - mapData.bounds.minZ) * pxPerMeter;

    // 4. Overlay Satellite Esri World Imagery (si activé)
    if (satelliteEnabled) {
      const viewMinX = cx - halfW / pxPerMeter;
      const viewMaxX = cx + halfW / pxPerMeter;
      const viewMinZ = cz - halfH / pxPerMeter;
      const viewMaxZ = cz + halfH / pxPerMeter;

      const tileZoom = Math.max(
        13,
        Math.min(18, Math.round(Math.log2((pxPerMeter * 40_075_000) / 256)))
      );

      const nwGeo = unprojectLocalToLatLon(viewMinX, viewMinZ);
      const seGeo = unprojectLocalToLatLon(viewMaxX, viewMaxZ);
      const tMin = latLonToTileXY(nwGeo.lat, nwGeo.lon, tileZoom);
      const tMax = latLonToTileXY(seGeo.lat, seGeo.lon, tileZoom);

      const startX = Math.min(tMin.x, tMax.x);
      const endX = Math.max(tMin.x, tMax.x);
      const startY = Math.min(tMin.y, tMax.y);
      const endY = Math.max(tMin.y, tMax.y);

      // Sécurité anti-tempête de tuiles si dézoom extrême
      if ((endX - startX + 1) * (endY - startY + 1) <= 48) {
        for (let ty = startY; ty <= endY; ty += 1) {
          for (let tx = startX; tx <= endX; tx += 1) {
            const img = requestTile(tileZoom, tx, ty);
            if (!img) continue;
            const nw = tileXYToLatLon(tx, ty, tileZoom);
            const se = tileXYToLatLon(tx + 1, ty + 1, tileZoom);
            const [wx0, wz0] = projectLatLonToLocal(nw.lat, nw.lon);
            const [wx1, wz1] = projectLatLonToLocal(se.lat, se.lon);
            const dx = toCanvasX(wx0);
            const dy = toCanvasY(wz0);
            const dw = toCanvasX(wx1) - dx;
            const dh = toCanvasY(wz1) - dy;
            ctx.drawImage(img, dx, dy, dw + 0.7, dh + 0.7);
          }
        }
        // Léger voile sombre pour garder la lisibilité des routes/marqueurs
        ctx.fillStyle = 'rgba(11, 18, 32, 0.24)';
        ctx.fillRect(0, 0, width, height);
      }
    } else {
      // Parcs en mode plan vectoriel
      ctx.fillStyle = 'rgba(21, 128, 61, 0.36)';
      for (const park of mapData.parks) {
        const first = park.polygon[0];
        if (!first) continue;
        ctx.beginPath();
        ctx.moveTo(toCanvasX(first[0]), toCanvasY(first[1]));
        for (let i = 1; i < park.polygon.length; i += 1) {
          const pt = park.polygon[i];
          if (pt) ctx.lineTo(toCanvasX(pt[0]), toCanvasY(pt[1]));
        }
        ctx.closePath();
        ctx.fill();
      }

      // Bâtiments simplifiés au-delà d'un certain zoom
      if (pxPerMeter >= 0.48) {
        ctx.fillStyle = 'rgba(30, 41, 59, 0.85)';
        for (const b of mapData.buildings) {
          const first = b.footprint[0];
          if (!first) continue;
          ctx.beginPath();
          ctx.moveTo(toCanvasX(first[0]), toCanvasY(first[1]));
          for (let i = 1; i < b.footprint.length; i += 1) {
            const pt = b.footprint[i];
            if (pt) ctx.lineTo(toCanvasX(pt[0]), toCanvasY(pt[1]));
          }
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // Cadre frontière de la zone jouable
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.32)';
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(bx0, bz0, bw, bh);
    ctx.setLineDash([]);

    // 5. Routes OSM
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const order: readonly RoadKind[] = ['residential', 'tertiary', 'secondary', 'primary'];
    for (const kind of order) {
      if (kind === 'residential' && pxPerMeter < 0.35) continue;
      const style = ROAD_COLORS[kind];
      ctx.strokeStyle = satelliteEnabled ? `${style.color}AA` : style.color;
      ctx.lineWidth = Math.max(0.8, style.width * Math.min(1.4, pxPerMeter * 1.15));
      ctx.beginPath();
      for (const road of mapData.roads) {
        if (road.kind !== kind) continue;
        const first = road.points[0];
        if (!first) continue;
        ctx.moveTo(toCanvasX(first[0]), toCanvasY(first[1]));
        for (let i = 1; i < road.points.length; i += 1) {
          const pt = road.points[i];
          if (pt) ctx.lineTo(toCanvasX(pt[0]), toCanvasY(pt[1]));
        }
      }
      ctx.stroke();
    }

    // 6. Noms des quartiers
    ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    for (const d of mapData.districts) {
      const dx = toCanvasX(d.position[0]);
      const dy = toCanvasY(d.position[1]);
      ctx.fillStyle = 'rgba(11, 18, 32, 0.78)';
      const wLabel = ctx.measureText(d.name).width + 12;
      ctx.fillRect(dx - wLabel / 2, dy - 9, wLabel, 18);
      ctx.fillStyle = '#F8F4EC';
      ctx.fillText(d.name, dx, dy + 4);
    }

    // 7. Points d'intérêt (4 lieux cultes + monuments)
    for (const poi of pois) {
      const px = toCanvasX(poi.position[0]);
      const py = toCanvasY(poi.position[1]);
      const isSelected = selectedPoi?.key === poi.key;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(px, py, 14, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.22)';
        ctx.fill();
      }

      ctx.beginPath();
      ctx.arc(px, py, poi.kind === 'interior' ? 7 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = poi.accentColor;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.5 : 1.5;
      ctx.strokeStyle = isSelected ? '#FACC15' : '#0B1220';
      ctx.stroke();

      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      const label =
        poi.kind === 'interior' && poi.interiorId
          ? INTERIORS_CATALOG[poi.interiorId].shortName
          : poi.title;
      if (poi.kind === 'monument') {
        ctx.textAlign = 'center';
        ctx.fillStyle = '#0B1220';
        ctx.fillText(label, px + 1, py + 17);
        ctx.fillStyle = '#F8F4EC';
        ctx.fillText(label, px, py + 16);
      } else {
        ctx.textAlign = 'left';
        ctx.fillStyle = '#0B1220';
        ctx.fillText(label, px + 10, py + 4);
        ctx.fillStyle = '#F8F4EC';
        ctx.fillText(label, px + 9, py + 3);
      }
    }

    // 7b. Repère visuel vedette jaune/rouge du Carrefour de Dékon (1060, -883.8)
    {
      const dkX = toCanvasX(1060);
      const dkY = toCanvasY(-883.8);
      ctx.beginPath();
      ctx.arc(dkX, dkY, 15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(220, 38, 38, 0.24)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dkX, dkY, 8.5, 0, Math.PI * 2);
      ctx.fillStyle = '#FACC15';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#DC2626';
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(dkX, dkY, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#DC2626';
      ctx.fill();

      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0B1220';
      ctx.fillText('Carrefour Dékon', dkX + 12, dkY + 4);
      ctx.fillStyle = '#FDE047';
      ctx.fillText('Carrefour Dékon', dkX + 11, dkY + 3);
    }

    // 8. Cible de mission active
    if (activeMission) {
      const mx = toCanvasX(activeMission.targetPosition[0]);
      const my = toCanvasY(activeMission.targetPosition[1]);
      const color = activeMission.stage === 'to_pickup' ? '#FACC15' : '#22C55E';

      ctx.beginPath();
      ctx.arc(mx, my, 12, 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(mx, my, 5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }

    // 9. Joueur
    const jx = toCanvasX(playerPosition[0]);
    const jy = toCanvasY(playerPosition[1]);
    ctx.save();
    ctx.translate(jx, jy);
    ctx.rotate(-playerHeadingRad);
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(-7.5, -7);
    ctx.lineTo(0, -3.2);
    ctx.lineTo(7.5, -7);
    ctx.closePath();
    ctx.fillStyle = '#FACC15';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0B1220';
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }, [
    activeMission,
    center,
    mapData,
    open,
    playerHeadingRad,
    playerPosition,
    pois,
    pxPerMeter,
    requestTile,
    satelliteEnabled,
    selectedPoi,
  ]);

  useEffect(() => {
    drawMap();
  }, [drawMap, tileTick]);

  useEffect(() => {
    if (!open || !containerRef.current) return;
    const ro = new ResizeObserver(() => drawMap());
    ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, [drawMap, open]);

  if (!open) {
    return null;
  }

  const zoomBy = (factor: number) => {
    setPxPerMeter((prev) =>
      Math.max(MIN_PX_PER_METER, Math.min(MAX_PX_PER_METER, prev * factor))
    );
  };

  const canTeleport = mode === 'career';
  const buildingCount = mapData.tilesManifest?.totalBuildings ?? mapData.stats.buildingCount;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Carte interactive de Lomé"
      className="tg-hud-root fixed inset-0 z-50 flex flex-col bg-slate-950/95 text-slate-50"
    >
      <div className="tg-wax-stripe shrink-0" />

      {/* En-tête */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-slate-950/90 px-3 py-2.5 sm:px-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-300 ring-1 ring-yellow-400/35">
            <Compass className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-display text-base font-extrabold tracking-tight text-white sm:text-lg">
              Carte de Lomé •{' '}
              {mapData.tilesManifest
                ? 'OpenStreetMap + Overture Maps'
                : mapData.source === 'osm'
                  ? 'OpenStreetMap Réel'
                  : 'Plan Lomé'}
            </h2>
            <p className="text-[11px] text-slate-400">
              {mapData.stats.roadCount.toLocaleString('fr-FR')} rues •{' '}
              {buildingCount.toLocaleString('fr-FR')} bâtiments • Glissez pour explorer
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleSatellite(!satelliteEnabled)}
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-3.5 text-xs font-bold transition ${
              satelliteEnabled
                ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-950/50'
                : 'border border-white/15 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            {satelliteEnabled ? (
              <Satellite className="h-4 w-4" />
            ) : (
              <Layers className="h-4 w-4" />
            )}
            <span>{satelliteEnabled ? 'Satellite ON' : 'Vue Satellite'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la carte"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/15 bg-slate-900 text-slate-200 transition hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </header>

      {/* Corps : Canvas + panneau latéral lieux cultes */}
      <div className="relative flex min-h-0 flex-1 flex-col lg:flex-row">
        <div
          ref={containerRef}
          className="relative min-h-0 flex-1 touch-none overflow-hidden bg-slate-950"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            dragRef.current = {
              active: true,
              pointerId: e.pointerId,
              startX: e.clientX,
              startY: e.clientY,
              origCenterX: center[0],
              origCenterZ: center[1],
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active || dragRef.current.pointerId !== e.pointerId) {
              return;
            }
            const dx = e.clientX - dragRef.current.startX;
            const dy = e.clientY - dragRef.current.startY;
            setCenter([
              dragRef.current.origCenterX - dx / pxPerMeter,
              dragRef.current.origCenterZ - dy / pxPerMeter,
            ]);
          }}
          onPointerUp={(e) => {
            if (dragRef.current.pointerId === e.pointerId) {
              dragRef.current.active = false;
              dragRef.current.pointerId = null;
            }
          }}
          onPointerCancel={() => {
            dragRef.current.active = false;
            dragRef.current.pointerId = null;
          }}
          onWheel={(e) => {
            e.preventDefault();
            zoomBy(e.deltaY < 0 ? 1.15 : 0.87);
          }}
        >
          <canvas ref={canvasRef} className="block h-full w-full cursor-grab active:cursor-grabbing" />

          {/* Contrôles de zoom et recentrage */}
          <div className="absolute right-3 bottom-10 flex flex-col gap-2 sm:right-4">
            <button
              type="button"
              onClick={() => zoomBy(1.25)}
              aria-label="Zoomer sur la carte"
              className="tg-panel-strong flex h-11 w-11 items-center justify-center rounded-xl text-white transition hover:border-yellow-400"
            >
              <Plus className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => zoomBy(0.8)}
              aria-label="Dézoomer sur la carte"
              className="tg-panel-strong flex h-11 w-11 items-center justify-center rounded-xl text-white transition hover:border-yellow-400"
            >
              <Minus className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setCenter([playerPosition[0], playerPosition[1]])}
              aria-label="Recentrer sur le joueur"
              className="tg-panel-strong flex h-11 w-11 items-center justify-center rounded-xl text-yellow-300 transition hover:border-yellow-400"
            >
              <Crosshair className="h-5 w-5" />
            </button>
          </div>

          {/* Attribution légale discrète */}
          <div className="pointer-events-none absolute right-2 bottom-2 left-2 flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-300/80">
            <span className="rounded bg-slate-950/75 px-2 py-0.5">
              © OpenStreetMap contributors • Overture Maps Foundation • Textures Poly Haven (CC0) •
              Satellite Esri{satelliteEnabled ? ' (Maxar, Earthstar Geographics)' : ''}
            </span>
          </div>
        </div>

        {/* Panneau des lieux cultes & monuments */}
        <aside className="tg-scroll-thin flex max-h-[42vh] w-full shrink-0 flex-col border-t border-white/10 bg-slate-900/95 lg:max-h-none lg:w-96 lg:border-t-0 lg:border-l">
          <div className="border-b border-white/10 px-4 py-3">
            <h3 className="font-display text-sm font-bold uppercase tracking-wider text-yellow-300">
              Lieux cultes &amp; Monuments de Lomé
            </h3>
            {!canTeleport && (
              <p className="mt-1 text-xs text-amber-300">
                Téléportation désactivée en Rush Chrono pour préserver l’équité du classement.
              </p>
            )}
          </div>

          <div className="tg-scroll-thin flex-1 space-y-2 overflow-y-auto p-3">
            {/* Bouton vedette Carrefour de Dékon */}
            <div className="rounded-2xl border-2 border-yellow-400/70 bg-gradient-to-br from-red-950/75 via-slate-900 to-amber-950/55 p-3 shadow-lg shadow-amber-950/30">
              <button
                type="button"
                onClick={() => {
                  setSelectedPoiKey('carrefour_dekon');
                  setCenter([1060, -883.8]);
                  setPxPerMeter((z) => Math.max(z, 1.15));
                }}
                className="flex w-full items-start gap-2.5 text-left"
              >
                <span className="mt-1 h-3.5 w-3.5 shrink-0 rounded-full bg-yellow-400 ring-2 ring-red-600" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-extrabold text-yellow-200">
                      Carrefour de Dékon
                    </span>
                    <span className="shrink-0 rounded-full bg-red-600/90 px-2 py-0.5 text-[10px] font-extrabold text-yellow-200">
                      VEDETTE
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-300">
                    Cœur commerçant • Bd du 13 Janvier
                  </p>
                </div>
              </button>

              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canTeleport}
                  onClick={() => {
                    onTeleportToCoords(
                      1014,
                      -880,
                      Math.PI * 0.5,
                      'Carrefour de Dékon',
                      'Cœur commerçant • Bd du 13 Janvier'
                    );
                    onClose();
                  }}
                  className={`inline-flex min-h-[46px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-extrabold transition ${
                    canTeleport
                      ? 'bg-gradient-to-r from-yellow-400 to-amber-400 text-slate-950 shadow-md hover:from-yellow-300 hover:to-amber-300'
                      : 'cursor-not-allowed bg-slate-800 text-slate-500'
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5" />
                  <span>Carrefour de Dékon</span>
                </button>
              </div>
            </div>

            {pois.map((poi) => {
              const active = selectedPoi?.key === poi.key;
              return (
                <div
                  key={poi.key}
                  className={`rounded-2xl border p-3 transition ${
                    active
                      ? 'border-yellow-400/60 bg-slate-800/90'
                      : 'border-white/10 bg-slate-950/60 hover:border-white/25'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPoiKey(poi.key);
                      setCenter(poi.position);
                      setPxPerMeter((z) => Math.max(z, 0.95));
                    }}
                    className="flex w-full items-start gap-2.5 text-left"
                  >
                    <span
                      className="mt-1 h-3 w-3 shrink-0 rounded-full ring-2 ring-slate-950"
                      style={{ backgroundColor: poi.accentColor }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-bold text-white">{poi.title}</span>
                        <span className="shrink-0 rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-slate-200">
                          {poi.kind === 'interior' ? 'Visitable' : 'Monument'}
                        </span>
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-400">{poi.subtitle}</p>
                    </div>
                  </button>

                  {poi.kind === 'interior' && poi.interiorId && (
                    <div className="mt-2.5 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={!canTeleport}
                        onClick={() => {
                          if (poi.interiorId) {
                            onTeleportToLandmark(poi.interiorId);
                            onClose();
                          }
                        }}
                        className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-3 text-xs font-bold transition ${
                          canTeleport
                            ? 'bg-yellow-400 text-slate-950 hover:bg-yellow-300'
                            : 'cursor-not-allowed bg-slate-800 text-slate-500'
                        }`}
                      >
                        <Navigation className="h-3.5 w-3.5" />
                        <span>Téléporter devant l’entrée</span>
                      </button>
                    </div>
                  )}

                  {poi.kind === 'monument' && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11px] text-sky-300">
                      <MapPin className="h-3.5 w-3.5" />
                      <span>Repère historique visible en 3D</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
      </div>
    </div>
  );
}
