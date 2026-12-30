import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Flame,
  Hand,
  Volume2,
  Zap,
} from 'lucide-react';
import type { PlayerControlState } from '../../shared/types';

type TouchButtonKey =
  | 'left'
  | 'right'
  | 'up'
  | 'down'
  | 'gas'
  | 'brake_drift'
  | 'turbo';

interface TouchControlsProps {
  visible: boolean;
  isOnFoot: boolean;
  canInteract: boolean;
  interactLabel?: string;
  onControlChange: (partial: Partial<PlayerControlState>) => void;
  onInteract: () => void;
  onHorn: () => void;
}

const NEUTRAL_CONTROLS: Partial<PlayerControlState> = {
  throttle: 0,
  brake: 0,
  steer: 0,
  boost: false,
  handbrake: false,
  moveX: 0,
  moveZ: 0,
};

export function TouchControls({
  visible,
  isOnFoot,
  canInteract,
  interactLabel,
  onControlChange,
  onInteract,
  onHorn,
}: TouchControlsProps) {
  const activePointersRef = useRef<Map<number, TouchButtonKey>>(new Map());
  const [activeKeys, setActiveKeys] = useState<Set<TouchButtonKey>>(() => new Set());

  const syncFromPointers = useCallback(() => {
    const keys = new Set<TouchButtonKey>(activePointersRef.current.values());
    setActiveKeys(keys);

    const left = keys.has('left') ? 1 : 0;
    const right = keys.has('right') ? 1 : 0;
    const up = keys.has('up') ? 1 : 0;
    const down = keys.has('down') ? 1 : 0;
    const gas = keys.has('gas') ? 1 : 0;
    const brakeDrift = keys.has('brake_drift');
    const turbo = keys.has('turbo');

    const steer = left - right; // +1 gauche, -1 droite
    const moveX = right - left; // +1 droite, -1 gauche
    const moveZ = Math.max(up, isOnFoot ? gas : 0) - Math.max(down, isOnFoot && brakeDrift ? 1 : 0);

    onControlChange({
      throttle: isOnFoot ? 0 : gas,
      brake: isOnFoot ? 0 : brakeDrift ? 0.75 : 0,
      steer: isOnFoot ? 0 : steer,
      handbrake: isOnFoot ? false : brakeDrift,
      boost: turbo,
      moveX,
      moveZ: Math.max(-1, Math.min(1, moveZ)),
    });
  }, [isOnFoot, onControlChange]);

  useEffect(() => {
    if (!visible) {
      activePointersRef.current.clear();
      setActiveKeys(new Set());
      onControlChange(NEUTRAL_CONTROLS);
    }
  }, [visible, onControlChange]);

  useEffect(() => {
    const clearAll = () => {
      if (activePointersRef.current.size > 0) {
        activePointersRef.current.clear();
        setActiveKeys(new Set());
        onControlChange(NEUTRAL_CONTROLS);
      }
    };
    window.addEventListener('blur', clearAll);
    return () => {
      window.removeEventListener('blur', clearAll);
      activePointersRef.current.clear();
      onControlChange(NEUTRAL_CONTROLS);
    };
  }, [onControlChange]);

  if (!visible) {
    return null;
  }

  const bindPointer = (key: TouchButtonKey) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignorer si pointerCapture non supporté
      }
      activePointersRef.current.set(e.pointerId, key);
      syncFromPointers();
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      if (activePointersRef.current.delete(e.pointerId)) {
        syncFromPointers();
      }
    },
    onPointerCancel: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointersRef.current.delete(e.pointerId)) {
        syncFromPointers();
      }
    },
    onLostPointerCapture: (e: React.PointerEvent<HTMLButtonElement>) => {
      if (activePointersRef.current.delete(e.pointerId)) {
        syncFromPointers();
      }
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const btnBase =
    'touch-none select-none flex items-center justify-center rounded-2xl border backdrop-blur-md transition active:scale-95';

  return (
    <div
      aria-label="Contrôles tactiles"
      className="tg-hud-root pointer-events-none fixed inset-x-0 bottom-0 z-20 flex items-end justify-between px-3 pb-3 sm:px-5 sm:pb-5"
      style={{
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        paddingLeft: 'max(0.75rem, env(safe-area-inset-left))',
        paddingRight: 'max(0.75rem, env(safe-area-inset-right))',
      }}
    >
      {/* Gauche : Direction (◀ / ▶, plus ▲ / ▼ si à pied ou en intérieur) */}
      <div className="pointer-events-auto flex flex-col items-center gap-2">
        {isOnFoot && (
          <button
            type="button"
            aria-label="Avancer à pied"
            {...bindPointer('up')}
            className={`${btnBase} h-13 w-14 ${
              activeKeys.has('up')
                ? 'border-yellow-300 bg-yellow-400 text-slate-950'
                : 'border-white/20 bg-slate-950/75 text-white'
            }`}
          >
            <ArrowUp className="h-6 w-6" />
          </button>
        )}

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            aria-label="Tourner à gauche"
            {...bindPointer('left')}
            className={`${btnBase} h-14 w-16 sm:h-16 sm:w-18 ${
              activeKeys.has('left')
                ? 'border-yellow-300 bg-yellow-400 text-slate-950 shadow-lg shadow-yellow-400/30'
                : 'border-white/20 bg-slate-950/75 text-white'
            }`}
          >
            <ArrowLeft className="h-7 w-7" />
          </button>

          <button
            type="button"
            aria-label="Tourner à droite"
            {...bindPointer('right')}
            className={`${btnBase} h-14 w-16 sm:h-16 sm:w-18 ${
              activeKeys.has('right')
                ? 'border-yellow-300 bg-yellow-400 text-slate-950 shadow-lg shadow-yellow-400/30'
                : 'border-white/20 bg-slate-950/75 text-white'
            }`}
          >
            <ArrowRight className="h-7 w-7" />
          </button>
        </div>

        {isOnFoot && (
          <button
            type="button"
            aria-label="Reculer à pied"
            {...bindPointer('down')}
            className={`${btnBase} h-13 w-14 ${
              activeKeys.has('down')
                ? 'border-yellow-300 bg-yellow-400 text-slate-950'
                : 'border-white/20 bg-slate-950/75 text-white'
            }`}
          >
            <ArrowDown className="h-6 w-6" />
          </button>
        )}
      </div>

      {/* Droite : Actions & Pédales */}
      <div className="pointer-events-auto flex flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onInteract}
            aria-label={interactLabel ?? 'Interagir / Descendre'}
            className={`${btnBase} h-12 min-w-[52px] gap-1.5 px-3 font-numeric text-xs font-extrabold ${
              canInteract
                ? 'border-emerald-300 bg-emerald-600 text-white shadow-lg shadow-emerald-950/60'
                : 'border-white/20 bg-slate-950/75 text-slate-200'
            }`}
          >
            <Hand className="h-4 w-4" />
            <span>E</span>
          </button>

          {!isOnFoot && (
            <button
              type="button"
              onClick={onHorn}
              aria-label="Klaxonner"
              className={`${btnBase} h-12 w-12 border-white/20 bg-slate-950/75 text-yellow-300 active:bg-yellow-400 active:text-slate-950`}
            >
              <Volume2 className="h-5 w-5" />
            </button>
          )}

          <button
            type="button"
            aria-label={isOnFoot ? 'Courir' : 'Turbo Nitro'}
            {...bindPointer('turbo')}
            className={`${btnBase} h-12 gap-1 px-3 font-numeric text-xs font-extrabold ${
              activeKeys.has('turbo')
                ? 'border-cyan-200 bg-cyan-400 text-slate-950 shadow-lg shadow-cyan-400/40'
                : 'border-cyan-400/40 bg-slate-950/75 text-cyan-300'
            }`}
          >
            <Flame className="h-4 w-4" />
            <span>{isOnFoot ? 'SPRINT' : 'TURBO'}</span>
          </button>
        </div>

        {!isOnFoot && (
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              aria-label="Freiner ou Drifter"
              {...bindPointer('brake_drift')}
              className={`${btnBase} h-14 px-4 font-numeric text-xs font-extrabold ${
                activeKeys.has('brake_drift')
                  ? 'border-rose-300 bg-rose-600 text-white shadow-lg shadow-rose-600/40'
                  : 'border-rose-400/35 bg-slate-950/80 text-rose-200'
              }`}
            >
              DRIFT / FREIN
            </button>

            <button
              type="button"
              aria-label="Accélérer"
              {...bindPointer('gas')}
              className={`${btnBase} h-16 w-20 flex-col gap-0.5 font-numeric text-xs font-extrabold ${
                activeKeys.has('gas')
                  ? 'border-yellow-200 bg-yellow-400 text-slate-950 shadow-lg shadow-yellow-400/40'
                  : 'border-yellow-400/50 bg-yellow-400/20 text-yellow-300'
              }`}
            >
              <Zap className="h-5 w-5" />
              <span>GAZ</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
