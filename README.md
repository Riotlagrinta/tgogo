# TGOGO — Zem & Street Rush 3D à Lomé

**TGOGO** est un jeu d'action, de conduite et d'exploration 3D dans les vraies rues de **Lomé (Togo)** : pilotez un Zemidjan, une moto Trail, un Taxi-ville ou un Prado VIP sur le Boulevard du Mono, l'Avenue de la Libération et autour de la Place de l'Indépendance, enchaînez les courses chrono en **FCFA** et explorez **4 lieux cultes visitables**.

## Architecture — Piste A (Vraie carte OpenStreetMap de Lomé)

- **Projection locale centrée sur la Place de l'Indépendance** (`6.1289° N, 1.2125° E`), couvrant **2,75 km × 2,40 km** (`[-1100m..+1650m]` Est-Ouest, `[-1200m..+1200m]` Nord-Sud) du **Palais de Lomé** au **Grand Marché Assigamé**, et de **Deckon** à la **Plage du Mono**.
- **Pipeline OSM automatisé** (`npm run map:build`) interrogeant Overpass API (3 miroirs avec cache local et générateur de secours fidèle à Lomé) pour produire un fichier `public/map/lome-core.json` léger (< 1,5 Mo brut), validé par schéma Zod, découpé en **16 chunks (4×4)** et accompagné d'un **graphe routier 100% connexe**.
- **Couche satellite Esri 2D optionnelle** (projection Web Mercator EPSG:3857) pour la minimap tactique.

## Les 4 lieux cultes visitables

1. **Hôtel 2 Février** (`6.1299, 1.2143`) — Lobby panoramique, contrats VIP et vue sur la Place de l'Indépendance.
2. **Garage 228 Moto Lab** (`6.1335, 1.2175`) — Achat de véhicules, peintures vibrantes, upgrades moteur/turbo/drift/pourboire.
3. **Maquis Plage du Mono** (`6.1218, 1.2155`) — Ambiance bord de mer, tenues togolaises (Wax, Boubou, Street 228) et défis spéciaux.
4. **Grand Marché Assigamé** (`6.1268, 1.2248`) — Missions express haute densité, combos FCFA et ravitaillement.

Monuments emblématiques extérieurs : **Monument de l'Indépendance** (`6.1289, 1.2125`) et **Palais de Lomé** (`6.1238, 1.2098`).

## Commandes

```bash
# Installer les dépendances
npm install

# Construire / rafraîchir la vraie carte OSM de Lomé (public/map/lome-core.json)
npm run map:build

# Lancer le frontend en développement (proxy /api -> http://127.0.0.1:8228)
npm run dev

# Vérifier le typage TypeScript strict (0 erreur)
npm run typecheck

# Lancer les tests automatisés (Vitest)
npm test

# Build de production (tsc --noEmit + vite build)
npm run build
```

### Déploiement Docker (à venir dans le lot Backend/DevOps)

```bash
docker compose up --build
```
