import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { INTERIORS_CATALOG, VEHICLE_LIST } from '../shared/catalog';
import './index.css';

function BootstrapShell() {
  return (
    <main className="flex h-full w-full flex-col items-center justify-center bg-slate-950 px-6 text-center text-slate-50">
      <div className="max-w-lg rounded-3xl border border-yellow-400/20 bg-slate-900/90 p-8 shadow-2xl">
        <span className="inline-flex items-center gap-2 rounded-full bg-yellow-400/15 px-3 py-1 text-xs font-bold uppercase tracking-widest text-yellow-300">
          Lomé, Togo • Piste A OSM
        </span>
        <h1
          className="mt-4 text-4xl font-extrabold tracking-tight text-white"
          style={{ fontFamily: 'var(--font-display)' }}
        >
          TGOGO
        </h1>
        <p className="mt-2 text-sm text-slate-300">
          Fondations &amp; pipeline carte OSM Lomé prêts ({VEHICLE_LIST.length} véhicules,{' '}
          {Object.keys(INTERIORS_CATALOG).length} lieux cultes visitables).
        </p>
      </div>
    </main>
  );
}

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error('Élément #root introuvable dans index.html');
}

createRoot(rootElement).render(
  <StrictMode>
    <BootstrapShell />
  </StrictMode>
);
