import { useState } from 'react';
import {
  Cloud,
  CloudOff,
  Compass,
  Gauge,
  Map as MapIcon,
  Moon,
  Play,
  Sun,
  Sunset,
  Trophy,
  Zap,
} from 'lucide-react';
import { VEHICLES } from '../../shared/catalog';
import type {
  GameMode,
  LightingPreset,
  MapData,
  PlayerSave,
  QualityPreset,
} from '../../shared/types';

interface MainMenuProps {
  save: PlayerSave;
  mapData: MapData;
  cloudOnline: boolean | null;
  onStartMode: (mode: GameMode) => void;
  onUpdateNickname: (nickname: string) => string | undefined;
  onChangeLighting: (preset: LightingPreset) => void;
  onChangeQuality: (preset: QualityPreset) => void;
  onOpenWorldMap: () => void;
  onOpenLeaderboard: () => void;
}

const LIGHTING_OPTIONS: ReadonlyArray<{
  id: LightingPreset;
  label: string;
  Icon: typeof Sun;
}> = [
  { id: 'sun', label: 'Soleil', Icon: Sun },
  { id: 'sunset', label: 'Soir', Icon: Sunset },
  { id: 'night', label: 'Nuit', Icon: Moon },
];

const QUALITY_OPTIONS: ReadonlyArray<{ id: QualityPreset; label: string }> = [
  { id: 'auto', label: 'Auto' },
  { id: 'eco', label: 'Eco' },
  { id: 'high', label: 'Beau' },
];

export function MainMenu({
  save,
  mapData,
  cloudOnline,
  onStartMode,
  onUpdateNickname,
  onChangeLighting,
  onChangeQuality,
  onOpenWorldMap,
  onOpenLeaderboard,
}: MainMenuProps) {
  const [nicknameDraft, setNicknameDraft] = useState<string>(save.nickname);
  const [nicknameError, setNicknameError] = useState<string | null>(null);

  const activeVehicle = VEHICLES[save.selectedVehicleId];
  const buildingCount = mapData.tilesManifest?.totalBuildings ?? mapData.stats.buildingCount;

  const commitNickname = () => {
    const err = onUpdateNickname(nicknameDraft);
    if (err) {
      setNicknameError(err);
      setNicknameDraft(save.nickname);
    } else {
      setNicknameError(null);
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-30 flex items-end justify-start overflow-y-auto p-3 sm:items-center sm:p-6 lg:p-10">
      {/* Dégradé subtil à gauche/bas pour garantir le contraste sans masquer Lomé 3D à droite */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/35 to-transparent lg:bg-gradient-to-r lg:from-slate-950/90 lg:via-slate-950/45 lg:to-transparent"
      />

      <section
        aria-label="Menu principal TGOGO"
        className="tg-panel-strong pointer-events-auto relative z-10 w-full max-w-[440px] overflow-hidden rounded-3xl"
      >
        <div className="tg-wax-stripe" />

        <div className="space-y-4 p-4 sm:p-6">
          {/* En-tête identité + statuts */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="font-display text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
                  TGOGO
                </h1>
                <span className="rounded-lg bg-yellow-400 px-2 py-0.5 font-numeric text-[11px] font-extrabold tracking-wider text-slate-950">
                  228
                </span>
              </div>
              <p className="mt-0.5 text-xs font-medium text-yellow-200/90 sm:text-sm">
                Zem &amp; Street Rush — Lomé 3D
              </p>
            </div>

            <div className="flex flex-col items-end gap-1.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  cloudOnline
                    ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-400/35'
                    : 'bg-slate-800/90 text-slate-300 ring-1 ring-white/15'
                }`}
              >
                {cloudOnline ? (
                  <Cloud className="h-3.5 w-3.5" />
                ) : (
                  <CloudOff className="h-3.5 w-3.5" />
                )}
                <span>
                  {cloudOnline === null
                    ? 'Connexion…'
                    : cloudOnline
                      ? 'Cloud actif'
                      : 'Mode hors-ligne'}
                </span>
              </span>
            </div>
          </div>

          {/* Badge carte OSM / Overture */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold text-slate-300">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-slate-100">
              <Compass className="h-3.5 w-3.5 text-yellow-300" />
              <span>
                {mapData.tilesManifest
                  ? 'Lomé OSM + Overture'
                  : mapData.source === 'osm'
                    ? 'Lomé OSM'
                    : 'Lomé'}{' '}
                • {mapData.stats.roadCount.toLocaleString('fr-FR')} rues •{' '}
                {buildingCount.toLocaleString('fr-FR')} bâtiments
              </span>
            </span>
          </div>

          {/* Pseudo pilote + résumé progression */}
          <div className="rounded-2xl border border-white/10 bg-slate-950/60 p-3">
            <label
              htmlFor="tgogo-nickname"
              className="block text-[11px] font-bold uppercase tracking-wider text-slate-400"
            >
              Pilote
            </label>
            <div className="mt-1 flex items-center gap-2">
              <input
                id="tgogo-nickname"
                type="text"
                maxLength={18}
                value={nicknameDraft}
                onChange={(e) => {
                  setNicknameDraft(e.target.value);
                  if (nicknameError) setNicknameError(null);
                }}
                onBlur={commitNickname}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    commitNickname();
                    e.currentTarget.blur();
                  }
                }}
                placeholder="Pilote 228"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm font-bold text-white placeholder:text-slate-500"
              />
            </div>
            {nicknameError && (
              <p className="mt-1 text-xs font-medium text-rose-400">{nicknameError}</p>
            )}

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-2.5 text-center">
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Solde</div>
                <div className="font-numeric text-sm font-extrabold text-yellow-300">
                  {save.fcfa.toLocaleString('fr-FR')} F
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Véhicule</div>
                <div className="truncate text-xs font-bold text-white">{activeVehicle.name}</div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Record Rush</div>
                <div className="font-numeric text-sm font-extrabold text-emerald-300">
                  {save.bestRushScoreFcfa.toLocaleString('fr-FR')} F
                </div>
              </div>
            </div>
          </div>

          {/* 2 boutons primaires distincts */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                commitNickname();
                onStartMode('rush');
              }}
              className="tg-btn-primary flex min-h-[52px] items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm"
            >
              <Zap className="h-5 w-5 shrink-0" />
              <div className="text-left leading-tight">
                <div>Lancer Rush Chrono</div>
                <div className="font-numeric text-[11px] font-bold opacity-80">90 secondes</div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                commitNickname();
                onStartMode('career');
              }}
              className="tg-btn-emerald flex min-h-[52px] items-center justify-center gap-2 rounded-2xl px-4 py-3 text-sm"
            >
              <Play className="h-5 w-5 shrink-0" />
              <div className="text-left leading-tight">
                <div>Balade &amp; Carrière</div>
                <div className="text-[11px] font-semibold opacity-90">Lomé Libre</div>
              </div>
            </button>
          </div>

          {/* Barre d'accès rapides : Ambiance, Qualité, Carte, Classement */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl bg-slate-950/70 p-1 ring-1 ring-white/10">
                {LIGHTING_OPTIONS.map(({ id, label, Icon }) => {
                  const active = save.settings.lighting === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChangeLighting(id)}
                      className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition ${
                        active
                          ? 'bg-yellow-400 text-slate-950'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1 rounded-xl bg-slate-950/70 p-1 ring-1 ring-white/10">
                <Gauge className="ml-1.5 h-3.5 w-3.5 text-slate-400" />
                {QUALITY_OPTIONS.map(({ id, label }) => {
                  const active = save.settings.quality === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onChangeQuality(id)}
                      className={`min-h-[36px] rounded-lg px-2 text-xs font-bold transition ${
                        active
                          ? 'bg-white text-slate-950'
                          : 'text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onOpenWorldMap}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-slate-900/90 px-3 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800"
              >
                <MapIcon className="h-4 w-4 text-yellow-300" />
                <span>Carte de Lomé</span>
              </button>

              <button
                type="button"
                onClick={onOpenLeaderboard}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-slate-900/90 px-3 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800"
              >
                <Trophy className="h-4 w-4 text-yellow-300" />
                <span>Classement</span>
              </button>
            </div>
          </div>

          {/* Encart compact commandes clavier */}
          <div className="hidden rounded-xl border border-white/10 bg-slate-950/55 px-3 py-2 text-[11px] leading-relaxed text-slate-300 sm:block">
            <span className="font-bold text-yellow-300">Commandes :</span>{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">
              ZQSD / Flèches
            </kbd>{' '}
            Conduire •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">Espace</kbd>{' '}
            Drift •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">Shift</kbd>{' '}
            Turbo •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">E</kbd>{' '}
            Descendre/Entrer •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">C</kbd>{' '}
            Caméra •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">
              Glisser à droite / Souris
            </kbd>{' '}
            Orbite 360° •{' '}
            <kbd className="rounded bg-white/10 px-1 py-0.5 font-numeric text-[10px]">M</kbd>{' '}
            Carte
          </div>

          {/* Crédits sources cartographiques & textures CC0 */}
          <p className="text-[10px] leading-relaxed text-slate-400">
            Données : © OpenStreetMap contributors • Overture Maps Foundation • Textures Poly
            Haven (CC0) • Satellite Esri
          </p>
        </div>
      </section>
    </div>
  );
}
