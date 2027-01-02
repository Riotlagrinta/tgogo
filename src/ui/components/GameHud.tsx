import {
  Camera,
  DoorOpen,
  Flame,
  Gamepad2,
  MapPin,
  Moon,
  Pause,
  Radio,
  Sun,
  Sunset,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { EngineToastEvent } from '../../engine/GameEngine';
import { INTERIORS_CATALOG, VEHICLES } from '../../shared/catalog';
import type {
  GameHudSnapshot,
  LightingPreset,
  MapData,
  MissionKind,
} from '../../shared/types';
import { MiniMapCanvas } from './MiniMapCanvas';

interface GameHudProps {
  hud: GameHudSnapshot;
  mapData: MapData;
  isOnFoot: boolean;
  touchEnabled: boolean;
  isMuted: boolean;
  toasts: EngineToastEvent[];
  onOpenWorldMap: () => void;
  onCycleLighting: () => void;
  onCycleCamera: () => void;
  onToggleMute: () => void;
  onToggleTouch: () => void;
  onPause: () => void;
  onInteract: () => void;
  onExitInterior: () => void;
  onHorn: () => void;
}

const MISSION_BADGE: Record<MissionKind, { label: string; className: string }> = {
  vip: {
    label: 'VIP',
    className: 'bg-yellow-400 text-slate-950',
  },
  express: {
    label: 'EXPRESS',
    className: 'bg-orange-500 text-white',
  },
  pickup: {
    label: 'CLIENT',
    className: 'bg-emerald-500 text-slate-950',
  },
  dropoff: {
    label: 'COURSE',
    className: 'bg-sky-400 text-slate-950',
  },
};

const LIGHTING_ICON: Record<LightingPreset, typeof Sun> = {
  sun: Sun,
  sunset: Sunset,
  night: Moon,
};

const TOAST_TONES: Record<EngineToastEvent['tone'], string> = {
  gold: 'border-yellow-400/60 bg-slate-950/90 text-yellow-200',
  emerald: 'border-emerald-400/60 bg-slate-950/90 text-emerald-200',
  cyan: 'border-cyan-400/60 bg-slate-950/90 text-cyan-200',
  amber: 'border-orange-400/60 bg-slate-950/90 text-orange-200',
  rose: 'border-rose-400/60 bg-slate-950/90 text-rose-200',
};

function formatChrono(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function GameHud({
  hud,
  mapData,
  isOnFoot,
  touchEnabled,
  isMuted,
  toasts,
  onOpenWorldMap,
  onCycleLighting,
  onCycleCamera,
  onToggleMute,
  onToggleTouch,
  onPause,
  onInteract,
  onExitInterior,
  onHorn,
}: GameHudProps) {
  const isInterior = hud.phase === 'interior' && hud.activeInterior !== null;
  const activeInteriorItem = hud.activeInterior
    ? INTERIORS_CATALOG[hud.activeInterior]
    : null;
  const vehicleSpec = VEHICLES[hud.vehicleId];
  const LightingIcon = LIGHTING_ICON[hud.lighting];

  const locationBadge = isInterior && activeInteriorItem
    ? `Dans ${activeInteriorItem.shortName}`
    : isOnFoot
      ? 'À pied'
      : `En véhicule • ${vehicleSpec.name}`;

  const rushTime = hud.rushTimeRemainingSec;
  const rushUrgent = hud.mode === 'rush' && rushTime !== null && rushTime <= 15;

  const mission = hud.activeMission;
  const missionPct =
    mission && mission.timeLimitSec > 0
      ? Math.max(0, Math.min(100, (mission.timeRemainingSec / mission.timeLimitSec) * 100))
      : 0;

  const prompt = hud.interactionPrompt;
  const fallbackDismountPrompt =
    !prompt && !isInterior && !isOnFoot && hud.speedKmh < 18
      ? {
          label: 'Descendre du véhicule',
          sublabel: 'Explorer Lomé à pied',
          keyHint: 'E',
        }
      : null;

  return (
    <div className="tg-hud-root tg-safe-hud pointer-events-none fixed inset-0 z-20 flex flex-col justify-between">
      {/* LIGNE SUPÉRIEURE */}
      <div className="flex items-start justify-between gap-2">
        {/* HAUT GAUCHE : MiniMap + Quartier / Rue / Statut */}
        <div className="pointer-events-auto flex items-start gap-2.5">
          {!isInterior && (
            <MiniMapCanvas
              mapData={mapData}
              playerPosition={hud.playerPosition}
              playerHeadingRad={hud.playerHeadingRad}
              activeMission={hud.activeMission}
              onOpenWorldMap={onOpenWorldMap}
            />
          )}

          <div className="tg-panel hidden max-w-[210px] flex-col gap-1 rounded-2xl px-3 py-2 sm:flex">
            <div className="flex items-center gap-1.5 text-xs font-extrabold text-yellow-300">
              <MapPin className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{hud.currentDistrict}</span>
            </div>
            <p className="truncate text-[11px] font-medium text-slate-200">{hud.currentStreet}</p>
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <span className="inline-flex w-fit items-center rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-200">
                {locationBadge}
              </span>
              {!isInterior && hud.cameraMode === 'orbit' && (
                <span className="inline-flex w-fit items-center rounded-full bg-yellow-400/20 px-2 py-0.5 text-[10px] font-extrabold text-yellow-300 ring-1 ring-yellow-400/40">
                  Maquette 3/4
                </span>
              )}
            </div>
          </div>
        </div>

        {/* HAUT CENTRE : Chrono Rush / Bannière Intérieur / Mission active */}
        <div className="pointer-events-auto flex min-w-0 flex-1 flex-col items-center gap-1.5 px-1">
          {hud.mode === 'rush' && rushTime !== null && (
            <div
              className={`rounded-2xl px-4 py-1.5 text-center shadow-xl transition ${
                rushUrgent
                  ? 'animate-tg-urgent border-2 border-rose-400 bg-rose-600/95 text-white'
                  : 'tg-panel-strong border-yellow-400/50 text-yellow-300'
              }`}
            >
              <div className="text-[10px] font-extrabold uppercase tracking-widest opacity-85">
                Rush Chrono
              </div>
              <div className="font-numeric text-2xl font-extrabold leading-none sm:text-3xl">
                {formatChrono(rushTime)}
              </div>
            </div>
          )}

          {isInterior && activeInteriorItem && (
            <div className="tg-panel-strong flex flex-wrap items-center justify-center gap-2 rounded-2xl px-3.5 py-2">
              <div className="text-left">
                <div className="text-[10px] font-bold uppercase tracking-wider text-yellow-300">
                  {activeInteriorItem.district}
                </div>
                <div className="font-display text-sm font-extrabold text-white">
                  {activeInteriorItem.name}
                </div>
              </div>
              <button
                type="button"
                onClick={onExitInterior}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-yellow-400 px-3 text-xs font-extrabold text-slate-950 transition hover:bg-yellow-300"
              >
                <DoorOpen className="h-4 w-4" />
                <span>Sortir dans Lomé</span>
              </button>
            </div>
          )}

          {!isInterior && mission && (
            <div className="tg-panel w-full max-w-[300px] rounded-2xl px-3 py-2">
              <div className="flex items-center justify-between gap-2">
                <span
                  className={`rounded-md px-1.5 py-0.5 font-numeric text-[10px] font-extrabold ${
                    MISSION_BADGE[mission.kind].className
                  }`}
                >
                  {MISSION_BADGE[mission.kind].label}
                </span>
                <span className="font-numeric text-xs font-extrabold text-yellow-300">
                  +{(mission.rewardFcfa + mission.tipBonusFcfa).toLocaleString('fr-FR')} F
                </span>
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-bold text-white">
                  {mission.passengerName} →{' '}
                  {mission.stage === 'to_pickup' ? mission.pickupLabel : mission.dropoffLabel}
                </span>
                <span className="shrink-0 font-numeric font-bold text-emerald-300">
                  {Math.round(mission.distanceMeters)} m
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full rounded-full transition-all duration-150 ${
                    mission.timeRemainingSec <= 10 ? 'bg-rose-500' : 'bg-yellow-400'
                  }`}
                  style={{ width: `${missionPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* HAUT DROITE : Solde FCFA + Combo + Boutons rapides */}
        <div className="pointer-events-auto flex flex-col items-end gap-1.5">
          <div className="flex items-center gap-1.5">
            {hud.comboCount > 1 && (
              <span className="rounded-xl bg-orange-500 px-2.5 py-1 font-numeric text-xs font-extrabold text-white shadow-lg">
                x{hud.comboCount}
              </span>
            )}
            <div className="tg-panel-strong rounded-2xl px-3 py-1.5 text-right">
              <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400">
                Solde
              </div>
              <div className="font-numeric text-sm font-extrabold text-yellow-300 sm:text-base">
                {hud.fcfa.toLocaleString('fr-FR')} F
              </div>
            </div>
          </div>

          <div className="flex flex-wrap justify-end gap-1">
            <button
              type="button"
              onClick={onCycleLighting}
              aria-label="Changer l'ambiance lumineuse"
              title="Ambiance Jour / Soir / Nuit"
              className="tg-panel flex h-10 w-10 items-center justify-center rounded-xl text-yellow-300 transition hover:border-yellow-400"
            >
              <LightingIcon className="h-4 w-4" />
            </button>

            {!isInterior && (
              <button
                type="button"
                onClick={onCycleCamera}
                aria-label={
                  hud.cameraMode === 'orbit'
                    ? 'Mode caméra Maquette 3/4 (C)'
                    : 'Changer la caméra (C)'
                }
                title={
                  hud.cameraMode === 'orbit' ? 'Maquette 3/4 [C]' : 'Caméra [C]'
                }
                className={`tg-panel flex h-10 items-center justify-center gap-1.5 rounded-xl transition hover:border-yellow-400 ${
                  hud.cameraMode === 'orbit'
                    ? 'border-yellow-400/80 px-2.5 text-yellow-300'
                    : 'w-10 text-slate-100'
                }`}
              >
                <Camera className="h-4 w-4 shrink-0" />
                {hud.cameraMode === 'orbit' && (
                  <span className="whitespace-nowrap text-[11px] font-extrabold">
                    Maquette 3/4
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleMute}
              aria-label={isMuted ? 'Activer le son' : 'Couper le son'}
              title={hud.radio === 'off' ? 'Audio coupé' : `Radio : ${hud.radio}`}
              className="tg-panel flex h-10 w-10 items-center justify-center rounded-xl text-slate-100 transition hover:border-yellow-400"
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4 text-rose-400" />
              ) : hud.radio !== 'off' ? (
                <Radio className="h-4 w-4 text-emerald-300" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={onToggleTouch}
              aria-label="Afficher ou masquer les contrôles tactiles"
              title="Mode Tactile"
              className={`tg-panel flex h-10 w-10 items-center justify-center rounded-xl transition hover:border-yellow-400 ${
                touchEnabled ? 'border-yellow-400/70 text-yellow-300' : 'text-slate-300'
              }`}
            >
              <Gamepad2 className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={onPause}
              aria-label="Pause (Échap)"
              title="Pause [Esc]"
              className="tg-panel flex h-10 w-10 items-center justify-center rounded-xl text-white transition hover:border-yellow-400"
            >
              <Pause className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {/* TOASTS FLOTTANTS (centre-haut sous la mission) */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="pointer-events-none fixed inset-x-0 top-28 z-30 flex flex-col items-center gap-1.5 px-3 sm:top-24"
        >
          {toasts.slice(-3).map((t) => (
            <div
              key={t.id}
              className={`animate-tg-toast max-w-sm rounded-2xl border px-3.5 py-2 text-center shadow-xl backdrop-blur-md ${
                TOAST_TONES[t.tone]
              }`}
            >
              <div className="text-xs font-extrabold sm:text-sm">{t.title}</div>
              {t.subtitle && <div className="text-[11px] opacity-85">{t.subtitle}</div>}
            </div>
          ))}
        </div>
      )}

      {/* LIGNE INFÉRIEURE : Prompt interactif + Tachymètre */}
      <div
        className={`flex items-end justify-between gap-2 ${
          touchEnabled ? 'mb-36 sm:mb-40' : ''
        }`}
      >
        <div className="hidden sm:block" />

        {/* BAS CENTRE / GAUCHE SUR MOBILE : Prompt interactif cliquable */}
        <div className="pointer-events-auto flex min-w-0 flex-1 justify-start sm:flex-initial sm:justify-center">
          {(prompt || fallbackDismountPrompt) && (
            <button
              type="button"
              onClick={onInteract}
              className="tg-panel-strong flex min-h-[44px] max-w-full items-center gap-2 rounded-2xl border-yellow-400/70 px-2.5 py-1.5 text-left text-xs transition hover:scale-[1.02] active:scale-95 sm:min-h-[46px] sm:gap-2.5 sm:px-4 sm:py-2"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-yellow-400 font-numeric text-[11px] font-extrabold text-slate-950 sm:h-7 sm:w-7 sm:text-xs">
                {prompt?.keyHint ?? fallbackDismountPrompt?.keyHint ?? 'E'}
              </span>
              <div className="min-w-0 leading-tight">
                <div className="truncate text-xs font-extrabold text-white sm:text-sm">
                  {prompt?.label ?? fallbackDismountPrompt?.label}
                </div>
                {(prompt?.sublabel || fallbackDismountPrompt?.sublabel) && (
                  <div className="truncate text-[10px] text-yellow-200/85 sm:text-[11px]">
                    {prompt?.sublabel ?? fallbackDismountPrompt?.sublabel}
                  </div>
                )}
              </div>
            </button>
          )}
        </div>

        {/* BAS DROITE : Tachymètre km/h + Nitro + DRIFT/TURBO + Klaxon */}
        {!isInterior && !isOnFoot ? (
          <div className="pointer-events-auto flex shrink-0 items-end gap-2">
            {!touchEnabled && (
              <button
                type="button"
                onClick={onHorn}
                aria-label="Klaxonner (touche H)"
                className="tg-panel hidden h-11 items-center gap-1.5 rounded-xl px-3 text-xs font-bold text-yellow-300 transition hover:border-yellow-400 sm:inline-flex"
              >
                <Volume2 className="h-4 w-4" />
                <span>[H]</span>
              </button>
            )}

            <div className="tg-panel-strong min-w-[104px] rounded-2xl px-2.5 py-2 sm:min-w-[146px] sm:px-3.5 sm:py-2.5">
              <div className="flex items-baseline justify-between gap-1.5 sm:gap-2">
                <span className="font-numeric text-xl font-extrabold leading-none text-white sm:text-3xl">
                  {hud.speedKmh}
                </span>
                <span className="font-numeric text-[10px] font-bold uppercase text-slate-400 sm:text-[11px]">
                  km/h
                </span>
              </div>

              {/* Jauge Nitro */}
              <div className="mt-2">
                <div className="mb-0.5 flex items-center justify-between text-[10px] font-bold">
                  <span className="inline-flex items-center gap-1 text-cyan-300">
                    <Flame className="h-3 w-3" />
                    NITRO
                  </span>
                  <span className="font-numeric text-slate-300">
                    {Math.round(hud.nitroNormalized * 100)}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-yellow-300 transition-all duration-100"
                    style={{ width: `${Math.round(hud.nitroNormalized * 100)}%` }}
                  />
                </div>
              </div>

              {(hud.isDrifting || hud.isBoosting) && (
                <div className="mt-1.5 flex items-center gap-1.5">
                  {hud.isDrifting && (
                    <span className="rounded bg-orange-500 px-1.5 py-0.5 font-numeric text-[10px] font-extrabold text-white">
                      DRIFT
                    </span>
                  )}
                  {hud.isBoosting && (
                    <span className="rounded bg-cyan-400 px-1.5 py-0.5 font-numeric text-[10px] font-extrabold text-slate-950">
                      TURBO
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="w-4" />
        )}
      </div>
    </div>
  );
}
