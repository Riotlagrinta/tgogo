import { useCallback, useEffect, useState } from 'react';
import { Award, RefreshCw, Trophy, WifiOff, X } from 'lucide-react';
import { getLeaderboard } from '../../services/apiClient';
import { VEHICLE_LIST, VEHICLES } from '../../shared/catalog';
import type { GameMode, LeaderboardEntry, VehicleId } from '../../shared/types';

interface LeaderboardPanelProps {
  currentPlayerId: string;
  initialMode?: GameMode;
}

export function LeaderboardPanel({
  currentPlayerId,
  initialMode = 'rush',
}: LeaderboardPanelProps) {
  const [mode, setMode] = useState<GameMode>(initialMode);
  const [vehicleFilter, setVehicleFilter] = useState<VehicleId | 'all'>('all');
  const [status, setStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [errorMessage, setErrorMessage] = useState<string>('');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [totalPlayers, setTotalPlayers] = useState<number>(0);

  const fetchBoard = useCallback(async () => {
    setStatus('loading');
    const res = await getLeaderboard({
      mode,
      limit: 20,
      vehicle: vehicleFilter,
    });
    if (!res.ok) {
      setStatus('error');
      setErrorMessage(
        res.offline
          ? 'Serveur hors-ligne. Vos records restent sauvegardés localement.'
          : res.error
      );
      return;
    }
    setEntries(res.data.entries);
    setTotalPlayers(res.data.totalPlayers);
    setStatus('ready');
  }, [mode, vehicleFilter]);

  useEffect(() => {
    void fetchBoard();
  }, [fetchBoard]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {/* Onglets mode + Filtre véhicule */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-xl bg-slate-950/80 p-1 ring-1 ring-white/10">
          <button
            type="button"
            onClick={() => setMode('rush')}
            className={`min-h-[38px] rounded-lg px-3 text-xs font-extrabold transition ${
              mode === 'rush' ? 'bg-yellow-400 text-slate-950' : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Rush Chrono
          </button>
          <button
            type="button"
            onClick={() => setMode('career')}
            className={`min-h-[38px] rounded-lg px-3 text-xs font-extrabold transition ${
              mode === 'career'
                ? 'bg-emerald-500 text-slate-950'
                : 'text-slate-300 hover:bg-white/10'
            }`}
          >
            Carrière
          </button>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="tg-lb-vehicle" className="sr-only">
            Filtrer par véhicule
          </label>
          <select
            id="tg-lb-vehicle"
            value={vehicleFilter}
            onChange={(e) => setVehicleFilter(e.target.value as VehicleId | 'all')}
            className="min-h-[38px] rounded-xl border border-white/15 bg-slate-950 px-3 text-xs font-bold text-white"
          >
            <option value="all">Tous les véhicules</option>
            {VEHICLE_LIST.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void fetchBoard()}
            aria-label="Actualiser le classement"
            className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-white/15 bg-slate-950 text-slate-200 transition hover:border-yellow-400"
          >
            <RefreshCw className={`h-4 w-4 ${status === 'loading' ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Contenu avec les 4 états : loading, error, empty, data */}
      <div className="tg-scroll-thin min-h-[240px] flex-1 overflow-y-auto rounded-2xl border border-white/10 bg-slate-950/65 p-2.5">
        {status === 'loading' && (
          <div className="space-y-2 p-2" aria-busy="true">
            {[0, 1, 2, 3, 4].map((idx) => (
              <div
                key={idx}
                className="h-12 animate-pulse rounded-xl bg-white/5"
              />
            ))}
          </div>
        )}

        {status === 'error' && (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-3 p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-300">
              <WifiOff className="h-6 w-6" />
            </div>
            <div>
              <p className="text-sm font-bold text-white">Classement indisponible</p>
              <p className="mt-1 text-xs text-slate-400">{errorMessage}</p>
            </div>
            <button
              type="button"
              onClick={() => void fetchBoard()}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-yellow-400 px-4 text-xs font-extrabold text-slate-950 hover:bg-yellow-300"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Réessayer</span>
            </button>
          </div>
        )}

        {status === 'ready' && entries.length === 0 && (
          <div className="flex h-full min-h-[220px] flex-col items-center justify-center gap-2 p-6 text-center">
            <Award className="h-10 w-10 text-yellow-300/75" />
            <p className="text-sm font-bold text-white">Aucun record enregistré ici</p>
            <p className="max-w-xs text-xs text-slate-400">
              Soyez le premier pilote de Lomé à signer un chrono avec ce véhicule !
            </p>
          </div>
        )}

        {status === 'ready' && entries.length > 0 && (
          <div className="space-y-1.5">
            {entries.map((entry) => {
              const isMe = entry.playerId === currentPlayerId;
              const vehicleName = VEHICLES[entry.vehicleId].name;
              return (
                <div
                  key={`${entry.id}_${entry.rank}`}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                    isMe
                      ? 'border-yellow-400/65 bg-yellow-400/15'
                      : 'border-white/5 bg-slate-900/80'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg font-numeric text-xs font-extrabold ${
                        entry.rank === 1
                          ? 'bg-yellow-400 text-slate-950'
                          : entry.rank === 2
                            ? 'bg-slate-200 text-slate-950'
                            : entry.rank === 3
                              ? 'bg-orange-500 text-white'
                              : 'bg-white/10 text-slate-300'
                      }`}
                    >
                      #{entry.rank}
                    </span>

                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-extrabold text-white sm:text-sm">
                          {entry.nickname}
                        </span>
                        {isMe && (
                          <span className="rounded bg-yellow-400 px-1.5 py-0.5 text-[9px] font-extrabold text-slate-950">
                            VOUS
                          </span>
                        )}
                      </div>
                      <div className="truncate text-[11px] text-slate-400">
                        {vehicleName} • {entry.deliveries} courses • Combo x{entry.bestCombo}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right font-numeric">
                    <div className="text-sm font-extrabold text-yellow-300">
                      {entry.scoreFcfa.toLocaleString('fr-FR')} F
                    </div>
                    <div className="text-[10px] text-slate-400">{entry.durationSec}s</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {status === 'ready' && (
        <p className="text-right text-[11px] text-slate-400">
          {totalPlayers.toLocaleString('fr-FR')} pilote(s) classé(s) à Lomé
        </p>
      )}
    </div>
  );
}

interface LeaderboardModalProps {
  open: boolean;
  currentPlayerId: string;
  initialMode?: GameMode;
  onClose: () => void;
}

export function LeaderboardModal({
  open,
  currentPlayerId,
  initialMode = 'rush',
  onClose,
}: LeaderboardModalProps) {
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

  if (!open) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Classement Lomé TGOGO"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:p-6"
    >
      <div className="tg-panel-strong flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl">
        <div className="tg-wax-stripe shrink-0" />
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-yellow-400/15 text-yellow-300">
              <Trophy className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-display text-lg font-extrabold text-white">
                Classement de Lomé
              </h2>
              <p className="text-xs text-slate-400">Top 20 des meilleurs pilotes 228</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer le classement"
            className="flex h-11 w-11 items-center justify-center rounded-xl border border-white/15 bg-slate-900 text-slate-200 hover:bg-slate-800"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col p-4 sm:p-6">
          <LeaderboardPanel currentPlayerId={currentPlayerId} initialMode={initialMode} />
        </div>
      </div>
    </div>
  );
}
