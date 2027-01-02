import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Compass, RefreshCw } from 'lucide-react';
import {
  type EngineToastEvent,
  type InteriorStationEvent,
  type RushFinishedEvent,
  TgogoEngine,
} from '../engine/GameEngine';
import {
  bootstrapCloudSync,
  buyOrSelectOutfit,
  buyOrSelectVehicle,
  buyVehicleUpgrade,
  flushCloudSync,
  loadLocalSave,
  markInteriorVisited,
  persistLocalSave,
  recordSessionEarnings,
  scheduleCloudSync,
  setVehicleColor,
  updatePlayerNickname,
  updatePlayerSettings,
} from '../services/saveService';
import { MapDataSchema } from '../shared/schemas';
import type {
  GameHudSnapshot,
  GameMode,
  InteriorId,
  LightingPreset,
  MapData,
  MissionKind,
  OutfitId,
  PlayerControlState,
  PlayerSave,
  QualityPreset,
  RadioChannel,
  UpgradeStatKey,
  VehicleId,
} from '../shared/types';
import { GameHud } from './components/GameHud';
import { InteriorOverlay } from './components/InteriorOverlay';
import { LeaderboardModal } from './components/LeaderboardModal';
import { MainMenu } from './components/MainMenu';
import { PauseModal } from './components/PauseModal';
import { RushSummaryModal } from './components/RushSummaryModal';
import { TouchControls } from './components/TouchControls';
import { WorldMapModal } from './components/WorldMapModal';

function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(pointer: coarse)').matches ||
    (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0)
  );
}

const LIGHTING_ORDER: readonly LightingPreset[] = ['sun', 'sunset', 'night'];

export function App() {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<TgogoEngine | null>(null);

  const [save, setSave] = useState<PlayerSave>(() => loadLocalSave());
  const saveRef = useRef<PlayerSave>(save);
  saveRef.current = save;

  const [mapData, setMapData] = useState<MapData | null>(null);
  const [mapStatus, setMapStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [mapError, setMapError] = useState<string>('');
  const [mapReloadNonce, setMapReloadNonce] = useState<number>(0);

  const [hud, setHud] = useState<GameHudSnapshot | null>(null);
  const hudRef = useRef<GameHudSnapshot | null>(null);
  hudRef.current = hud;

  const [cloudOnline, setCloudOnline] = useState<boolean | null>(null);
  const [toasts, setToasts] = useState<EngineToastEvent[]>([]);
  const [isOnFootOutdoor, setIsOnFootOutdoor] = useState<boolean>(false);
  const [touchEnabled, setTouchEnabled] = useState<boolean>(() => detectTouchDevice());
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const prevVolumesRef = useRef<{ sfx: number; music: number }>({
    sfx: save.settings.sfxVolume,
    music: save.settings.musicVolume,
  });

  const [worldMapOpen, setWorldMapOpen] = useState<boolean>(false);
  const [leaderboardOpen, setLeaderboardOpen] = useState<boolean>(false);
  const [activeStation, setActiveStation] = useState<InteriorStationEvent | null>(null);
  const [rushSummary, setRushSummary] = useState<RushFinishedEvent | null>(null);

  const worldMapOpenRef = useRef(worldMapOpen);
  worldMapOpenRef.current = worldMapOpen;
  const leaderboardOpenRef = useRef(leaderboardOpen);
  leaderboardOpenRef.current = leaderboardOpen;
  const activeStationRef = useRef(activeStation);
  activeStationRef.current = activeStation;

  const commitSave = useCallback((updater: (prev: PlayerSave) => PlayerSave) => {
    const next = persistLocalSave(updater(saveRef.current));
    saveRef.current = next;
    setSave(next);
    engineRef.current?.syncSave(next);
    scheduleCloudSync(next, ({ save: syncedSave, online }) => {
      setCloudOnline(online);
      if (syncedSave.playerId !== saveRef.current.playerId) {
        saveRef.current = syncedSave;
        setSave(syncedSave);
        engineRef.current?.syncSave(syncedSave);
      }
    });
    return next;
  }, []);

  // 1. Chargement de la carte OSM de Lomé
  useEffect(() => {
    let cancelled = false;
    setMapStatus('loading');
    setMapError('');

    const loadMap = async () => {
      try {
        const res = await fetch('/map/lome-core.json');
        if (!res.ok) {
          throw new Error(`Impossible de charger la carte (HTTP ${res.status})`);
        }
        const json: unknown = await res.json();
        const parsed = MapDataSchema.safeParse(json);
        if (!parsed.success) {
          throw new Error('Données cartographiques Lomé corrompues ou invalides.');
        }
        if (!cancelled) {
          setMapData(parsed.data);
          setMapStatus('ready');
        }
      } catch (err) {
        if (!cancelled) {
          setMapStatus('error');
          setMapError(
            err instanceof Error ? err.message : 'Erreur réseau lors du chargement de Lomé.'
          );
        }
      }
    };

    void loadMap();
    return () => {
      cancelled = true;
    };
  }, [mapReloadNonce]);

  // 2. Synchronisation cloud initiale en arrière-plan (non bloquante)
  useEffect(() => {
    let cancelled = false;
    void bootstrapCloudSync(saveRef.current).then(({ save: synced, online }) => {
      if (cancelled) return;
      setCloudOnline(online);
      if (synced !== saveRef.current) {
        saveRef.current = synced;
        setSave(synced);
        engineRef.current?.syncSave(synced);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // 3. Instanciation unique du moteur 3D Three.js
  useEffect(() => {
    const container = canvasHostRef.current;
    if (!container || !mapData) {
      return;
    }

    const toastTimers = new Set<ReturnType<typeof setTimeout>>();

    const engine = new TgogoEngine(container, mapData, saveRef.current, {
      onHudUpdate: (snapshot) => {
        setHud(snapshot);
        if (typeof snapshot.isOnFoot === 'boolean') {
          setIsOnFootOutdoor(snapshot.isOnFoot);
        } else if (
          snapshot.phase === 'interior' ||
          snapshot.phase === 'menu' ||
          snapshot.speedKmh > 2
        ) {
          setIsOnFootOutdoor(false);
        }
      },
      onFcfaEarned: (deltaFcfa, _reason, meta) => {
        commitSave((prev) =>
          recordSessionEarnings(prev, {
            deltaFcfa,
            deliveryCompleted: meta?.deliveryCompleted,
            combo: meta?.combo,
            distanceDeltaKm: meta?.distanceDeltaKm,
          })
        );
      },
      onDistanceDelta: (kmDelta) => {
        commitSave((prev) => recordSessionEarnings(prev, { distanceDeltaKm: kmDelta }));
      },
      onToast: (event) => {
        if (event.title === 'Exploration à pied') {
          setIsOnFootOutdoor(true);
        }
        setToasts((prev) => [...prev.slice(-3), event]);
        const timer = setTimeout(() => {
          toastTimers.delete(timer);
          setToasts((prev) => prev.filter((item) => item.id !== event.id));
        }, 3000);
        toastTimers.add(timer);
      },
      onInteriorChanged: (interiorId) => {
        setIsOnFootOutdoor(false);
        if (interiorId) {
          commitSave((prev) => markInteriorVisited(prev, interiorId));
        } else {
          setActiveStation(null);
        }
      },
      onInteriorStation: (event) => {
        setActiveStation(event);
      },
      onRushFinished: (event) => {
        const updated = commitSave((prev) =>
          recordSessionEarnings(prev, {
            rushScoreFcfa: event.scoreFcfa,
            combo: event.bestCombo,
          })
        );
        void flushCloudSync();
        setSave(updated);
        setRushSummary(event);
      },
      onMapToggleRequested: () => {
        setWorldMapOpen((prev) => !prev);
      },
      onPauseToggleRequested: () => {
        if (activeStationRef.current) {
          setActiveStation(null);
          return;
        }
        if (worldMapOpenRef.current) {
          setWorldMapOpen(false);
          return;
        }
        if (leaderboardOpenRef.current) {
          setLeaderboardOpen(false);
          return;
        }
        const phase = hudRef.current?.phase;
        if (phase === 'paused') {
          engineRef.current?.setPaused(false);
        } else if (phase === 'playing' || phase === 'interior') {
          engineRef.current?.setPaused(true);
        }
      },
    });

    engineRef.current = engine;

    return () => {
      for (const timer of toastTimers) {
        clearTimeout(timer);
      }
      toastTimers.clear();
      engine.dispose();
      engineRef.current = null;
    };
  }, [commitSave, mapData]);

  // Handlers UI connectés à saveService + TgogoEngine
  const handleStartMode = useCallback((mode: GameMode) => {
    setRushSummary(null);
    setActiveStation(null);
    setWorldMapOpen(false);
    setLeaderboardOpen(false);
    setIsOnFootOutdoor(false);
    engineRef.current?.startMode(mode);
  }, []);

  const handleUpdateNickname = useCallback(
    (nickname: string): string | undefined => {
      const result = updatePlayerNickname(saveRef.current, nickname);
      if (!result.changed) {
        return result.error;
      }
      commitSave(() => result.save);
      return undefined;
    },
    [commitSave]
  );

  const handleChangeLighting = useCallback(
    (lighting: LightingPreset) => {
      commitSave((prev) => updatePlayerSettings(prev, { lighting }));
    },
    [commitSave]
  );

  const handleCycleLighting = useCallback(() => {
    const current = saveRef.current.settings.lighting;
    const idx = LIGHTING_ORDER.indexOf(current);
    const next = LIGHTING_ORDER[(idx + 1) % LIGHTING_ORDER.length] ?? 'sun';
    handleChangeLighting(next);
  }, [handleChangeLighting]);

  const handleChangeQuality = useCallback(
    (quality: QualityPreset) => {
      commitSave((prev) => updatePlayerSettings(prev, { quality }));
    },
    [commitSave]
  );

  const handleToggleSatellite = useCallback(
    (satelliteOverlay: boolean) => {
      commitSave((prev) => updatePlayerSettings(prev, { satelliteOverlay }));
    },
    [commitSave]
  );

  const handleToggleSatelliteGround = useCallback(() => {
    commitSave((prev) =>
      updatePlayerSettings(prev, { satelliteGround: !prev.settings.satelliteGround })
    );
  }, [commitSave]);

  const handleToggleMute = useCallback(() => {
    if (!isMuted) {
      prevVolumesRef.current = {
        sfx: saveRef.current.settings.sfxVolume > 0 ? saveRef.current.settings.sfxVolume : 0.75,
        music:
          saveRef.current.settings.musicVolume > 0 ? saveRef.current.settings.musicVolume : 0.55,
      };
      setIsMuted(true);
      commitSave((prev) => updatePlayerSettings(prev, { sfxVolume: 0, musicVolume: 0 }));
    } else {
      setIsMuted(false);
      commitSave((prev) =>
        updatePlayerSettings(prev, {
          sfxVolume: prevVolumesRef.current.sfx,
          musicVolume: prevVolumesRef.current.music,
        })
      );
    }
  }, [commitSave, isMuted]);

  const handleBuyOrSelectVehicle = useCallback(
    (vehicleId: VehicleId): string | undefined => {
      const res = buyOrSelectVehicle(saveRef.current, vehicleId);
      if (!res.changed) return res.error;
      commitSave(() => res.save);
      return undefined;
    },
    [commitSave]
  );

  const handleSetVehicleColor = useCallback(
    (vehicleId: VehicleId, hex: string): string | undefined => {
      const res = setVehicleColor(saveRef.current, vehicleId, hex);
      if (!res.changed) return res.error;
      commitSave(() => res.save);
      return undefined;
    },
    [commitSave]
  );

  const handleBuyVehicleUpgrade = useCallback(
    (vehicleId: VehicleId, stat: UpgradeStatKey): string | undefined => {
      const res = buyVehicleUpgrade(saveRef.current, vehicleId, stat);
      if (!res.changed) return res.error;
      commitSave(() => res.save);
      return undefined;
    },
    [commitSave]
  );

  const handleBuyOrSelectOutfit = useCallback(
    (outfitId: OutfitId): string | undefined => {
      const res = buyOrSelectOutfit(saveRef.current, outfitId);
      if (!res.changed) return res.error;
      commitSave(() => res.save);
      return undefined;
    },
    [commitSave]
  );

  const handleUpdateAudioSettings = useCallback(
    (partial: { radio?: RadioChannel; sfxVolume?: number; musicVolume?: number }) => {
      if (
        (partial.sfxVolume !== undefined && partial.sfxVolume > 0) ||
        (partial.musicVolume !== undefined && partial.musicVolume > 0)
      ) {
        setIsMuted(false);
      }
      commitSave((prev) => updatePlayerSettings(prev, partial));
    },
    [commitSave]
  );

  const handleTouchControlChange = useCallback((partial: Partial<PlayerControlState>) => {
    engineRef.current?.setTouchInput(partial);
  }, []);

  const handleInteract = useCallback(() => {
    if (hudRef.current?.interactionPrompt?.targetId === 'mount_vehicle') {
      setIsOnFootOutdoor(false);
    }
    engineRef.current?.triggerInteract();
  }, []);

  const handleStartSpecialMission = useCallback(
    (kind: MissionKind, originLandmarkId: InteriorId) => {
      setActiveStation(null);
      setIsOnFootOutdoor(false);
      engineRef.current?.startSpecialMission(kind, originLandmarkId);
    },
    []
  );

  const handleReturnToMenu = useCallback(() => {
    setRushSummary(null);
    setActiveStation(null);
    setWorldMapOpen(false);
    setIsOnFootOutdoor(false);
    engineRef.current?.returnToMenu();
  }, []);

  // Écran de chargement ou d'erreur carte
  if (mapStatus === 'loading') {
    return (
      <main className="flex h-full w-full flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-50">
        <div className="tg-panel-strong w-full max-w-sm overflow-hidden rounded-3xl">
          <div className="tg-wax-stripe" />
          <div className="space-y-4 p-7">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-yellow-400/15 text-yellow-300 ring-1 ring-yellow-400/35">
              <Compass className="h-7 w-7 animate-spin" />
            </div>
            <div>
              <h1 className="font-display text-3xl font-extrabold tracking-tight text-white">
                TGOGO
              </h1>
              <p className="mt-1 text-xs font-medium text-slate-300">
                Chargement de la carte réelle de Lomé (OSM)…
              </p>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div className="h-full w-2/3 animate-pulse rounded-full bg-yellow-400" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (mapStatus === 'error' || !mapData) {
    return (
      <main className="flex h-full w-full flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-50">
        <div className="tg-panel-strong w-full max-w-md overflow-hidden rounded-3xl">
          <div className="tg-wax-stripe" />
          <div className="space-y-4 p-7">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-300">
              <AlertTriangle className="h-7 w-7" />
            </div>
            <div>
              <h1 className="font-display text-xl font-extrabold text-white">
                Carte de Lomé indisponible
              </h1>
              <p className="mt-1 text-xs text-slate-300">{mapError}</p>
            </div>
            <button
              type="button"
              onClick={() => setMapReloadNonce((n) => n + 1)}
              className="tg-btn-primary inline-flex min-h-[46px] items-center justify-center gap-2 rounded-2xl px-5 text-sm"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Réessayer</span>
            </button>
          </div>
        </div>
      </main>
    );
  }

  const phase = hud?.phase ?? 'menu';
  const showGameplayHud = (phase === 'playing' || phase === 'interior') && hud !== null;
  const showTouchControls =
    showGameplayHud && touchEnabled && !worldMapOpen && !activeStation && !rushSummary;
  const isOnFootAnywhere = phase === 'interior' || isOnFootOutdoor;

  return (
    <main className="relative h-full w-full overflow-hidden bg-slate-950">
      {/* Canvas 3D Three.js plein écran */}
      <div
        ref={canvasHostRef}
        className="h-full w-full"
        aria-label="Vue 3D de Lomé — TGOGO"
      />

      {/* Menu principal superposé au live 3D */}
      {phase === 'menu' && (
        <MainMenu
          save={save}
          mapData={mapData}
          cloudOnline={cloudOnline}
          onStartMode={handleStartMode}
          onUpdateNickname={handleUpdateNickname}
          onChangeLighting={handleChangeLighting}
          onChangeQuality={handleChangeQuality}
          onOpenWorldMap={() => setWorldMapOpen(true)}
          onOpenLeaderboard={() => setLeaderboardOpen(true)}
        />
      )}

      {/* HUD en jeu (Lomé ou Intérieur) */}
      {showGameplayHud && hud && (
        <GameHud
          hud={hud}
          mapData={mapData}
          isOnFoot={isOnFootOutdoor}
          touchEnabled={touchEnabled}
          isMuted={isMuted}
          toasts={toasts}
          onOpenWorldMap={() => setWorldMapOpen(true)}
          onCycleLighting={handleCycleLighting}
          onCycleCamera={() => engineRef.current?.cycleCamera()}
          onToggleMute={handleToggleMute}
          onToggleTouch={() => setTouchEnabled((v) => !v)}
          onPause={() => engineRef.current?.setPaused(true)}
          onInteract={handleInteract}
          onExitInterior={() => engineRef.current?.exitInterior()}
          onHorn={() => engineRef.current?.triggerHorn()}
        />
      )}

      {/* Contrôles tactiles Mobile-First */}
      <TouchControls
        visible={showTouchControls}
        isOnFoot={isOnFootAnywhere}
        canInteract={Boolean(hud?.interactionPrompt)}
        interactLabel={hud?.interactionPrompt?.label}
        onControlChange={handleTouchControlChange}
        onInteract={handleInteract}
        onHorn={() => engineRef.current?.triggerHorn()}
      />

      {/* Overlay interactif des 4 lieux cultes */}
      <InteriorOverlay
        station={activeStation}
        save={save}
        onClose={() => setActiveStation(null)}
        onBuyOrSelectVehicle={handleBuyOrSelectVehicle}
        onSetVehicleColor={handleSetVehicleColor}
        onBuyVehicleUpgrade={handleBuyVehicleUpgrade}
        onBuyOrSelectOutfit={handleBuyOrSelectOutfit}
        onUpdateAudioSettings={handleUpdateAudioSettings}
        onStartSpecialMission={handleStartSpecialMission}
        onExitToCity={() => {
          setActiveStation(null);
          engineRef.current?.exitInterior();
        }}
      />

      {/* Pause */}
      <PauseModal
        open={phase === 'paused' && !worldMapOpen}
        lighting={save.settings.lighting}
        touchEnabled={touchEnabled}
        satelliteGround={save.settings.satelliteGround}
        onResume={() => engineRef.current?.setPaused(false)}
        onOpenWorldMap={() => setWorldMapOpen(true)}
        onCycleLighting={handleCycleLighting}
        onToggleSatelliteGround={handleToggleSatelliteGround}
        onToggleTouch={() => setTouchEnabled((v) => !v)}
        onReturnToMenu={handleReturnToMenu}
      />

      {/* Grande carte 2D interactive + Satellite Esri */}
      <WorldMapModal
        open={worldMapOpen}
        mapData={mapData}
        playerPosition={hud?.playerPosition ?? [0, 0]}
        playerHeadingRad={hud?.playerHeadingRad ?? 0}
        activeMission={hud?.activeMission ?? null}
        mode={hud?.mode ?? 'career'}
        satelliteEnabled={save.settings.satelliteOverlay}
        onToggleSatellite={handleToggleSatellite}
        onTeleportToLandmark={(landmarkId) => {
          setIsOnFootOutdoor(false);
          engineRef.current?.teleportNearLandmark(landmarkId);
        }}
        onTeleportToCoords={(x, z, headingRad, title, subtitle) => {
          setIsOnFootOutdoor(false);
          engineRef.current?.teleportToCoords(x, z, headingRad, title, subtitle);
        }}
        onClose={() => setWorldMapOpen(false)}
      />

      {/* Classement national de Lomé */}
      <LeaderboardModal
        open={leaderboardOpen}
        currentPlayerId={save.playerId}
        initialMode={hud?.mode ?? 'rush'}
        onClose={() => setLeaderboardOpen(false)}
      />

      {/* Récapitulatif fin de Rush Chrono */}
      <RushSummaryModal
        event={rushSummary}
        save={save}
        onReplayRush={() => handleStartMode('rush')}
        onContinueCareer={() => handleStartMode('career')}
        onReturnToMenu={handleReturnToMenu}
      />
    </main>
  );
}
