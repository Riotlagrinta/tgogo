import {
  Gamepad2,
  Home,
  Map as MapIcon,
  Moon,
  Play,
  Satellite,
  Sun,
  Sunset,
} from 'lucide-react';
import type { LightingPreset } from '../../shared/types';

interface PauseModalProps {
  open: boolean;
  lighting: LightingPreset;
  touchEnabled: boolean;
  satelliteGround: boolean;
  onResume: () => void;
  onOpenWorldMap: () => void;
  onCycleLighting: () => void;
  onToggleSatelliteGround: () => void;
  onToggleTouch: () => void;
  onReturnToMenu: () => void;
}

const LIGHTING_LABEL: Record<LightingPreset, { label: string; Icon: typeof Sun }> = {
  sun: { label: 'Ambiance : Soleil de Lomé', Icon: Sun },
  sunset: { label: 'Ambiance : Coucher du Mono', Icon: Sunset },
  night: { label: 'Ambiance : Nuit Atlantique', Icon: Moon },
};

export function PauseModal({
  open,
  lighting,
  touchEnabled,
  satelliteGround,
  onResume,
  onOpenWorldMap,
  onCycleLighting,
  onToggleSatelliteGround,
  onToggleTouch,
  onReturnToMenu,
}: PauseModalProps) {
  if (!open) {
    return null;
  }

  const { label, Icon } = LIGHTING_LABEL[lighting];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Jeu en pause"
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-md"
    >
      <div className="tg-panel-strong w-full max-w-sm overflow-hidden rounded-3xl">
        <div className="tg-wax-stripe" />
        <div className="space-y-4 p-5 sm:p-6">
          <div className="text-center">
            <span className="text-[11px] font-extrabold uppercase tracking-widest text-yellow-300">
              TGOGO • Lomé 228
            </span>
            <h2 className="mt-1 font-display text-2xl font-extrabold text-white">Pause</h2>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={onResume}
              className="tg-btn-primary flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
            >
              <Play className="h-4 w-4" />
              <span>Reprendre</span>
            </button>

            <button
              type="button"
              onClick={onOpenWorldMap}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-slate-900 px-4 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800 sm:text-sm"
            >
              <MapIcon className="h-4 w-4 text-yellow-300" />
              <span>Carte de Lomé</span>
            </button>

            <button
              type="button"
              onClick={onCycleLighting}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-slate-900 px-4 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800 sm:text-sm"
            >
              <Icon className="h-4 w-4 text-yellow-300" />
              <span>{label}</span>
            </button>

            <button
              type="button"
              onClick={onToggleSatelliteGround}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-slate-900 px-4 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800 sm:text-sm"
            >
              <Satellite
                className={`h-4 w-4 ${satelliteGround ? 'text-emerald-300' : 'text-slate-400'}`}
              />
              <span>Sol Satellite 3D : {satelliteGround ? 'Activé' : 'Désactivé'}</span>
            </button>

            <button
              type="button"
              onClick={onToggleTouch}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-white/15 bg-slate-900 px-4 text-xs font-bold text-white transition hover:border-yellow-400/60 hover:bg-slate-800 sm:text-sm"
            >
              <Gamepad2 className="h-4 w-4 text-emerald-300" />
              <span>Mode Tactile : {touchEnabled ? 'Activé' : 'Désactivé'}</span>
            </button>

            <button
              type="button"
              onClick={onReturnToMenu}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-2xl border border-rose-400/30 bg-rose-500/15 px-4 text-xs font-bold text-rose-200 transition hover:bg-rose-500/25 sm:text-sm"
            >
              <Home className="h-4 w-4" />
              <span>Retour au menu</span>
            </button>
          </div>

          <p className="border-t border-white/10 pt-3 text-center text-[10px] leading-relaxed text-slate-400">
            © OpenStreetMap contributors • Overture Maps Foundation • Textures Poly Haven (CC0) •
            Satellite Esri
          </p>
        </div>
      </div>
    </div>
  );
}
