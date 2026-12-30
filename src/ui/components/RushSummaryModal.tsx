import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudOff,
  Compass,
  Home,
  Loader2,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import type { RushFinishedEvent } from '../../engine/GameEngine';
import {
  loadStoredAuth,
  postLeaderboardScore,
  registerPlayer,
} from '../../services/apiClient';
import { VEHICLES } from '../../shared/catalog';
import type { PlayerSave } from '../../shared/types';

interface RushSummaryModalProps {
  event: RushFinishedEvent | null;
  save: PlayerSave;
  onReplayRush: () => void;
  onContinueCareer: () => void;
  onReturnToMenu: () => void;
}

type SubmitStatus =
  | { state: 'submitting' }
  | { state: 'ranked'; rank: number; isPersonalBest: boolean }
  | { state: 'local_only'; reason: string };

export function RushSummaryModal({
  event,
  save,
  onReplayRush,
  onContinueCareer,
  onReturnToMenu,
}: RushSummaryModalProps) {
  const [submitStatus, setSubmitStatus] = useState<SubmitStatus>({ state: 'submitting' });

  useEffect(() => {
    if (!event) {
      return;
    }
    let cancelled = false;
    setSubmitStatus({ state: 'submitting' });

    const submit = async () => {
      let auth = loadStoredAuth();
      if (!auth) {
        const reg = await registerPlayer(save.nickname);
        if (!reg.ok) {
          if (!cancelled) {
            setSubmitStatus({
              state: 'local_only',
              reason: 'Mode hors-ligne : record sauvegardé localement.',
            });
          }
          return;
        }
        auth = reg.data.auth;
      }

      const res = await postLeaderboardScore(auth, {
        playerId: auth.playerId,
        nickname: save.nickname,
        mode: 'rush',
        scoreFcfa: event.scoreFcfa,
        deliveries: event.deliveries,
        bestCombo: event.bestCombo,
        vehicleId: event.vehicleId,
        durationSec: Math.max(10, Math.round(event.durationSec)),
      });

      if (cancelled) return;

      if (res.ok) {
        setSubmitStatus({
          state: 'ranked',
          rank: res.data.rank,
          isPersonalBest: res.data.isPersonalBest,
        });
      } else {
        setSubmitStatus({
          state: 'local_only',
          reason: res.offline
            ? 'Sauvegardé localement (serveur hors-ligne).'
            : `Sauvegardé localement (${res.error}).`,
        });
      }
    };

    void submit();
    return () => {
      cancelled = true;
    };
  }, [event, save.nickname]);

  if (!event) {
    return null;
  }

  const vehicleName = VEHICLES[event.vehicleId].name;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fin du Street Rush"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-md sm:p-6"
    >
      <div className="tg-panel-strong w-full max-w-md overflow-hidden rounded-3xl">
        <div className="tg-wax-stripe" />

        <div className="space-y-5 p-5 sm:p-6">
          <div className="text-center">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-yellow-400/15 px-3 py-1 text-[11px] font-extrabold uppercase tracking-wider text-yellow-300">
              <Trophy className="h-3.5 w-3.5" />
              <span>Fin du Rush Chrono</span>
            </span>
            <h2 className="mt-2 font-display text-2xl font-extrabold text-white sm:text-3xl">
              Temps écoulé !
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {save.nickname} • {vehicleName}
            </p>
          </div>

          {/* Score principal */}
          <div className="rounded-2xl border border-yellow-400/35 bg-slate-950/75 p-4 text-center">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Score de session
            </div>
            <div className="mt-1 font-numeric text-4xl font-extrabold text-yellow-300">
              {event.scoreFcfa.toLocaleString('fr-FR')} FCFA
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-white/10 pt-3 text-center">
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Courses</div>
                <div className="font-numeric text-base font-extrabold text-white">
                  {event.deliveries}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Meilleur combo</div>
                <div className="font-numeric text-base font-extrabold text-orange-400">
                  x{event.bestCombo}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-slate-400">Record perso</div>
                <div className="font-numeric text-base font-extrabold text-emerald-300">
                  {save.bestRushScoreFcfa.toLocaleString('fr-FR')} F
                </div>
              </div>
            </div>
          </div>

          {/* Statut classement cloud */}
          <div className="flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-slate-900/80 px-3 py-2.5 text-xs font-bold">
            {submitStatus.state === 'submitting' && (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-yellow-300" />
                <span className="text-slate-200">Envoi au classement de Lomé…</span>
              </>
            )}
            {submitStatus.state === 'ranked' && (
              <>
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span className="text-emerald-300">
                  Classé #{submitStatus.rank} à Lomé !
                  {submitStatus.isPersonalBest ? ' Nouveau record personnel !' : ''}
                </span>
              </>
            )}
            {submitStatus.state === 'local_only' && (
              <>
                <CloudOff className="h-4 w-4 text-slate-400" />
                <span className="text-slate-300">{submitStatus.reason}</span>
              </>
            )}
          </div>

          {/* Actions */}
          <div className="space-y-2">
            <button
              type="button"
              onClick={onReplayRush}
              className="tg-btn-primary flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm"
            >
              <RotateCcw className="h-4 w-4" />
              <span>Rejouer Rush (90 s)</span>
            </button>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onContinueCareer}
                className="tg-btn-emerald flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl px-3 text-xs sm:text-sm"
              >
                <Compass className="h-4 w-4" />
                <span>Continuer en Carrière</span>
              </button>

              <button
                type="button"
                onClick={onReturnToMenu}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-2xl border border-white/15 bg-slate-900 px-3 text-xs font-bold text-white transition hover:bg-slate-800 sm:text-sm"
              >
                <Home className="h-4 w-4" />
                <span>Menu principal</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
