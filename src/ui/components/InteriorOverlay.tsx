import { useEffect, useState } from 'react';
import {
  Check,
  Crown,
  Flame,
  Palette,
  Radio,
  Shirt,
  Sparkles,
  Trophy,
  Volume2,
  Waves,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { InteriorStationEvent } from '../../engine/GameEngine';
import {
  DEFAULT_VEHICLE_UPGRADES,
  INTERIORS_CATALOG,
  MAX_UPGRADE_LEVEL,
  OUTFIT_LIST,
  VEHICLE_COLOR_SWATCHES,
  VEHICLE_LIST,
  VEHICLES,
  getEffectiveVehicleStats,
  getUpgradeCost,
} from '../../shared/catalog';
import type {
  InteriorId,
  MissionKind,
  OutfitId,
  PlayerSave,
  RadioChannel,
  UpgradeStatKey,
  VehicleId,
} from '../../shared/types';
import { LeaderboardPanel } from './LeaderboardModal';

interface InteriorOverlayProps {
  station: InteriorStationEvent | null;
  save: PlayerSave;
  onClose: () => void;
  onBuyOrSelectVehicle: (vehicleId: VehicleId) => string | undefined;
  onSetVehicleColor: (vehicleId: VehicleId, hex: string) => string | undefined;
  onBuyVehicleUpgrade: (vehicleId: VehicleId, stat: UpgradeStatKey) => string | undefined;
  onBuyOrSelectOutfit: (outfitId: OutfitId) => string | undefined;
  onUpdateAudioSettings: (partial: {
    radio?: RadioChannel;
    sfxVolume?: number;
    musicVolume?: number;
  }) => void;
  onStartSpecialMission: (kind: MissionKind, originLandmarkId: InteriorId) => void;
  onExitToCity: () => void;
}

type GarageTab = 'vehicles' | 'paint' | 'upgrades';

const RADIO_CHANNELS: ReadonlyArray<{ id: RadioChannel; name: string; vibe: string }> = [
  { id: 'afrobeats', name: 'Afrobeats 228', vibe: 'Groove solaire de Lomé' },
  { id: 'lome_night', name: 'Lomé Night', vibe: 'Synthé urbain & nocturne' },
  { id: 'coast_chill', name: 'Coast Chill', vibe: 'Brise du Boulevard du Mono' },
  { id: 'off', name: 'Silencieux', vibe: 'Moteur & ville uniquement' },
];

const UPGRADE_ROWS: ReadonlyArray<{
  key: UpgradeStatKey;
  label: string;
  desc: string;
}> = [
  { key: 'speed', label: 'Moteur & Vitesse', desc: '+4,5 % vitesse max & +6 % accélération' },
  { key: 'turbo', label: 'Kit Turbo Nitro', desc: '+14 % capacité & +3,5 % poussée nitro' },
  { key: 'drift', label: 'Pneus & Drift', desc: '+3,5 maniabilité, freinage & grip sable' },
  { key: 'tip', label: 'Confort Client', desc: '+8 % pourboire FCFA sur chaque course' },
];

export function InteriorOverlay({
  station,
  save,
  onClose,
  onBuyOrSelectVehicle,
  onSetVehicleColor,
  onBuyVehicleUpgrade,
  onBuyOrSelectOutfit,
  onUpdateAudioSettings,
  onStartSpecialMission,
  onExitToCity,
}: InteriorOverlayProps) {
  const [garageTab, setGarageTab] = useState<GarageTab>('vehicles');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    setFeedbackError(null);
    setGarageTab('vehicles');
  }, [station?.stationId]);

  useEffect(() => {
    if (!station) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, station]);

  if (!station) {
    return null;
  }

  const interior = INTERIORS_CATALOG[station.interiorId];
  const activeVehicle = VEHICLES[save.selectedVehicleId];
  const activeUpgrades = save.vehicleUpgrades[save.selectedVehicleId] ?? DEFAULT_VEHICLE_UPGRADES;
  const activeStats = getEffectiveVehicleStats(activeVehicle, activeUpgrades);
  const activeColor = save.vehicleColors[save.selectedVehicleId] ?? activeVehicle.defaultColor;

  const runAction = (fn: () => string | undefined) => {
    const err = fn();
    setFeedbackError(err ?? null);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={station.label}
      className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/45 p-2.5 backdrop-blur-[3px] sm:items-center sm:p-6"
    >
      <div className="tg-panel-strong flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl">
        <div className="tg-wax-stripe shrink-0" />

        {/* En-tête */}
        <header className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3 sm:px-6">
          <div className="min-w-0">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-yellow-300">
              {interior.name} • {interior.district}
            </div>
            <h2 className="truncate font-display text-lg font-extrabold text-white sm:text-xl">
              {station.label}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="rounded-xl bg-slate-950/80 px-3 py-1.5 font-numeric text-xs font-extrabold text-yellow-300 ring-1 ring-yellow-400/30 sm:text-sm">
              {save.fcfa.toLocaleString('fr-FR')} F
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la station"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-slate-900 text-slate-200 hover:bg-slate-800"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </header>

        {feedbackError && (
          <div
            role="alert"
            className="mx-4 mt-3 rounded-xl border border-rose-400/50 bg-rose-500/20 px-3.5 py-2 text-xs font-bold text-rose-200 sm:mx-6"
          >
            {feedbackError}
          </div>
        )}

        {/* Corps dynamique selon la station */}
        <div className="tg-scroll-thin flex-1 overflow-y-auto p-4 sm:p-6">
          {/* 1. GARAGE 228 */}
          {station.stationId === 'garage_shop' && (
            <div className="space-y-4">
              {/* Onglets */}
              <div className="grid grid-cols-3 gap-1.5 rounded-2xl bg-slate-950/80 p-1 ring-1 ring-white/10">
                <button
                  type="button"
                  onClick={() => setGarageTab('vehicles')}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition ${
                    garageTab === 'vehicles'
                      ? 'bg-yellow-400 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Zap className="h-4 w-4" />
                  <span>Véhicules</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGarageTab('paint')}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition ${
                    garageTab === 'paint'
                      ? 'bg-yellow-400 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Palette className="h-4 w-4" />
                  <span>Peinture</span>
                </button>
                <button
                  type="button"
                  onClick={() => setGarageTab('upgrades')}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl text-xs font-extrabold transition ${
                    garageTab === 'upgrades'
                      ? 'bg-yellow-400 text-slate-950'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Wrench className="h-4 w-4" />
                  <span>Prépa 1-5</span>
                </button>
              </div>

              {/* Résumé stats du véhicule sélectionné */}
              <div className="rounded-2xl border border-white/10 bg-slate-950/70 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-4 w-4 rounded-full ring-2 ring-white/30"
                      style={{ backgroundColor: activeColor }}
                    />
                    <span className="text-sm font-extrabold text-white">{activeVehicle.name}</span>
                  </div>
                  <span className="font-numeric text-xs font-bold text-emerald-300">
                    +{activeStats.tipBonusPct}% pourboire
                  </span>
                </div>

                <div className="mt-2.5 grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    <div className="flex justify-between text-slate-300">
                      <span>Vitesse</span>
                      <span className="font-numeric font-bold">{activeStats.topSpeedKmh} km/h</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-yellow-400"
                        style={{
                          width: `${Math.min(100, Math.round((activeStats.topSpeedKmh / 165) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-slate-300">
                      <span>Maniabilité</span>
                      <span className="font-numeric font-bold">{activeStats.handling}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-emerald-400"
                        style={{ width: `${activeStats.handling}%` }}
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex justify-between text-slate-300">
                      <span>Nitro</span>
                      <span className="font-numeric font-bold">
                        {activeStats.nitroCapacity.toFixed(1)}s
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-cyan-400"
                        style={{
                          width: `${Math.min(100, Math.round((activeStats.nitroCapacity / 8.5) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Onglet Véhicules */}
              {garageTab === 'vehicles' && (
                <div className="space-y-2.5">
                  {VEHICLE_LIST.map((v) => {
                    const owned = save.ownedVehicles.includes(v.id);
                    const selected = save.selectedVehicleId === v.id;
                    const stats = getEffectiveVehicleStats(v, save.vehicleUpgrades[v.id]);
                    return (
                      <div
                        key={v.id}
                        className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center ${
                          selected
                            ? 'border-yellow-400/70 bg-yellow-400/10'
                            : 'border-white/10 bg-slate-900/75'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-extrabold text-white">{v.name}</span>
                            <span className="rounded-md bg-white/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-300">
                              {v.category === 'moto' ? 'Moto' : 'Auto'}
                            </span>
                            {v.tipBonusPct > 0 && (
                              <span className="rounded-md bg-emerald-500/20 px-1.5 py-0.5 font-numeric text-[10px] font-bold text-emerald-300">
                                +{stats.tipBonusPct}% FCFA
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs text-slate-400">{v.tagline}</p>
                          <div className="mt-1.5 font-numeric text-[11px] text-slate-300">
                            {stats.topSpeedKmh} km/h • Accél. {stats.acceleration} • Grip sable{' '}
                            {Math.round(stats.offroadGrip * 100)}%
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => runAction(() => onBuyOrSelectVehicle(v.id))}
                          className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-extrabold transition ${
                            selected
                              ? 'bg-emerald-500 text-slate-950'
                              : owned
                                ? 'bg-white text-slate-950 hover:bg-yellow-300'
                                : 'bg-yellow-400 text-slate-950 hover:bg-yellow-300'
                          }`}
                        >
                          {selected ? (
                            <>
                              <Check className="h-4 w-4" />
                              <span>Équipé</span>
                            </>
                          ) : owned ? (
                            <span>Sélectionner</span>
                          ) : (
                            <span className="font-numeric">
                              {v.priceFcfa.toLocaleString('fr-FR')} F
                            </span>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Onglet Peinture */}
              {garageTab === 'paint' && (
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {VEHICLE_COLOR_SWATCHES.map((swatch) => {
                    const isCurrent = activeColor.toUpperCase() === swatch.hex.toUpperCase();
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() =>
                          runAction(() => onSetVehicleColor(save.selectedVehicleId, swatch.hex))
                        }
                        className={`flex min-h-[64px] flex-col items-center justify-center gap-1.5 rounded-2xl border p-2.5 transition ${
                          isCurrent
                            ? 'border-yellow-400 bg-yellow-400/15'
                            : 'border-white/10 bg-slate-900/80 hover:border-white/30'
                        }`}
                      >
                        <span
                          className="h-7 w-7 rounded-full border-2 border-white/40 shadow"
                          style={{ backgroundColor: swatch.hex }}
                        />
                        <span className="text-[11px] font-bold text-slate-100">{swatch.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {/* Onglet Prépa Niv. 1-5 */}
              {garageTab === 'upgrades' && (
                <div className="space-y-2.5">
                  {UPGRADE_ROWS.map((row) => {
                    const level = activeUpgrades[row.key];
                    const nextCost = getUpgradeCost(row.key, level);
                    const maxed = level >= MAX_UPGRADE_LEVEL || nextCost === null;
                    return (
                      <div
                        key={row.key}
                        className="flex flex-col justify-between gap-3 rounded-2xl border border-white/10 bg-slate-900/80 p-3.5 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-extrabold text-white">{row.label}</span>
                            <span className="font-numeric text-xs font-bold text-yellow-300">
                              Niv. {level}/{MAX_UPGRADE_LEVEL}
                            </span>
                          </div>
                          <p className="mt-0.5 text-xs text-slate-400">{row.desc}</p>
                          <div className="mt-2 flex gap-1">
                            {[1, 2, 3, 4, 5].map((pip) => (
                              <span
                                key={pip}
                                className={`h-2 flex-1 rounded-full ${
                                  pip <= level ? 'bg-yellow-400' : 'bg-slate-800'
                                }`}
                              />
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={maxed}
                          onClick={() =>
                            runAction(() => onBuyVehicleUpgrade(save.selectedVehicleId, row.key))
                          }
                          className={`min-h-[44px] shrink-0 rounded-xl px-4 font-numeric text-xs font-extrabold transition ${
                            maxed
                              ? 'cursor-default bg-emerald-500/20 text-emerald-300'
                              : 'bg-yellow-400 text-slate-950 hover:bg-yellow-300'
                          }`}
                        >
                          {maxed ? 'MAX 5/5' : `${nextCost.toLocaleString('fr-FR')} F`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* 2. HÔTEL 2 FÉVRIER : CONTRAT VIP */}
          {station.stationId === 'vip_mission' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-yellow-400/35 bg-gradient-to-br from-yellow-400/15 via-slate-900 to-slate-950 p-5">
                <div className="flex items-center gap-2 text-yellow-300">
                  <Crown className="h-6 w-6" />
                  <span className="font-display text-lg font-extrabold">
                    Conciergerie Prestige — Hôtel 2 Février
                  </span>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-slate-200">
                  {interior.description}
                </p>
                <div className="mt-4 grid grid-cols-2 gap-2.5 text-center">
                  <div className="rounded-xl bg-slate-950/70 p-3">
                    <div className="text-[11px] font-semibold text-slate-400">Multiplicateur VIP</div>
                    <div className="font-numeric text-xl font-extrabold text-yellow-300">
                      ×2,8 FCFA
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-950/70 p-3">
                    <div className="text-[11px] font-semibold text-slate-400">Départ immédiat</div>
                    <div className="text-sm font-extrabold text-white">Place de l’Indépendance</div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartSpecialMission('vip', 'hotel_2_fevrier')}
                className="tg-btn-primary flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
              >
                <Crown className="h-5 w-5" />
                <span>Accepter contrat VIP (×2,8 FCFA)</span>
              </button>
            </div>
          )}

          {/* 3. MAQUIS MONO : RADIO & AUDIO */}
          {station.stationId === 'maquis_radio' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {RADIO_CHANNELS.map((ch) => {
                  const active = save.settings.radio === ch.id;
                  return (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => onUpdateAudioSettings({ radio: ch.id })}
                      className={`flex min-h-[60px] items-center justify-between rounded-2xl border p-3.5 text-left transition ${
                        active
                          ? 'border-emerald-400 bg-emerald-500/15'
                          : 'border-white/10 bg-slate-900/80 hover:border-white/25'
                      }`}
                    >
                      <div>
                        <div className="flex items-center gap-2 text-sm font-extrabold text-white">
                          <Radio className="h-4 w-4 text-emerald-300" />
                          <span>{ch.name}</span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-400">{ch.vibe}</div>
                      </div>
                      {active && <Check className="h-5 w-5 text-emerald-300" />}
                    </button>
                  );
                })}
              </div>

              <div className="space-y-3 rounded-2xl border border-white/10 bg-slate-950/70 p-4">
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Volume2 className="h-4 w-4 text-yellow-300" />
                      Volume Effets (Moteur / Klaxon)
                    </span>
                    <span className="font-numeric">
                      {Math.round(save.settings.sfxVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(save.settings.sfxVolume * 100)}
                    onChange={(e) =>
                      onUpdateAudioSettings({ sfxVolume: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-yellow-400"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs font-bold text-slate-200">
                    <span className="inline-flex items-center gap-1.5">
                      <Radio className="h-4 w-4 text-emerald-300" />
                      Volume Musique Radio
                    </span>
                    <span className="font-numeric">
                      {Math.round(save.settings.musicVolume * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(save.settings.musicVolume * 100)}
                    onChange={(e) =>
                      onUpdateAudioSettings({ musicVolume: Number(e.target.value) / 100 })
                    }
                    className="w-full accent-emerald-400"
                  />
                </div>
              </div>
            </div>
          )}

          {/* 4. TENUES TOGOLAISES (MAQUIS MONO & ASSIGAMÉ) */}
          {(station.stationId === 'maquis_outfits' ||
            station.stationId === 'assigame_outfits') && (
            <div className="space-y-2.5">
              {OUTFIT_LIST.map((outfit) => {
                const owned = save.ownedOutfits.includes(outfit.id);
                const selected = save.selectedOutfitId === outfit.id;
                return (
                  <div
                    key={outfit.id}
                    className={`flex flex-col justify-between gap-3 rounded-2xl border p-3.5 sm:flex-row sm:items-center ${
                      selected
                        ? 'border-yellow-400/70 bg-yellow-400/10'
                        : 'border-white/10 bg-slate-900/80'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-slate-950">
                        <Shirt className="h-5 w-5" style={{ color: outfit.primaryColor }} />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-extrabold text-white">{outfit.name}</span>
                          {outfit.hasHelmet && (
                            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                              Casque
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">{outfit.description}</p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => runAction(() => onBuyOrSelectOutfit(outfit.id))}
                      className={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-extrabold transition ${
                        selected
                          ? 'bg-emerald-500 text-slate-950'
                          : owned
                            ? 'bg-white text-slate-950 hover:bg-yellow-300'
                            : 'bg-yellow-400 text-slate-950 hover:bg-yellow-300'
                      }`}
                    >
                      {selected ? (
                        <>
                          <Check className="h-4 w-4" />
                          <span>Portée</span>
                        </>
                      ) : owned ? (
                        <span>Enfiler</span>
                      ) : (
                        <span className="font-numeric">
                          {outfit.priceFcfa.toLocaleString('fr-FR')} F
                        </span>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* 5. MAQUIS MONO : CLASSEMENT EN DIRECT */}
          {station.stationId === 'maquis_leaderboard' && (
            <div className="flex min-h-[340px] flex-col">
              <div className="mb-3 flex items-center gap-2 text-xs font-bold text-yellow-300">
                <Trophy className="h-4 w-4" />
                <span>Tableau d’honneur du Maquis Plage du Mono</span>
              </div>
              <LeaderboardPanel currentPlayerId={save.playerId} initialMode="rush" />
            </div>
          )}

          {/* 6. MAQUIS MONO : DÉFI CÔTIER */}
          {station.stationId === 'coastal_mission' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-emerald-400/35 bg-emerald-500/10 p-5">
                <div className="flex items-center gap-2 text-emerald-300">
                  <Waves className="h-6 w-6" />
                  <span className="font-display text-lg font-extrabold">
                    Défi Côtier — Boulevard du Mono
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-200">
                  Un client vous attend sur le front de mer pour une traversée rapide le long des
                  cocotiers de Lomé.
                </p>
              </div>

              <button
                type="button"
                onClick={() => onStartSpecialMission('pickup', 'maquis_mono')}
                className="tg-btn-emerald flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
              >
                <Waves className="h-5 w-5" />
                <span>Lancer le Défi Côtier</span>
              </button>
            </div>
          )}

          {/* 7. ASSIGAMÉ : LIVRAISON EXPRESS */}
          {station.stationId === 'assigame_express' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-orange-400/40 bg-orange-500/15 p-5">
                <div className="flex items-center gap-2 text-orange-300">
                  <Sparkles className="h-6 w-6" />
                  <span className="font-display text-lg font-extrabold">
                    Colis Express des Nana Benz
                  </span>
                </div>
                <p className="mt-2 text-sm text-slate-200">
                  Livrez un lot de pagnes Wax d’Assigamé en un temps record. Prime express et bonus
                  de combo immédiats !
                </p>
              </div>

              <button
                type="button"
                onClick={() => onStartSpecialMission('express', 'grand_marche')}
                className="tg-btn-primary flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
              >
                <Zap className="h-5 w-5" />
                <span>Accepter la livraison Express</span>
              </button>
            </div>
          )}

          {/* 8. ASSIGAMÉ : RECHARGE NITRO GRATUITE */}
          {station.stationId === 'assigame_nitro' && (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-400/40">
                <Flame className="h-8 w-8" />
              </div>
              <div>
                <h3 className="font-display text-xl font-extrabold text-white">
                  Nitro rechargé à 100 % !
                </h3>
                <p className="mt-1 text-sm text-slate-300">
                  Votre réservoir de turbo a été rempli gratuitement à la station du Grand Marché
                  Assigamé.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex min-h-[46px] items-center justify-center rounded-2xl border border-white/15 bg-slate-900 px-4 text-xs font-bold text-white hover:bg-slate-800"
                >
                  Rester dans le marché
                </button>
                <button
                  type="button"
                  onClick={onExitToCity}
                  className="tg-btn-primary flex min-h-[46px] items-center justify-center rounded-2xl px-4 text-xs sm:text-sm"
                >
                  Retourner en ville
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
