# TGOGO Lomé — Roblox Edition (PC + iPhone/Android + Xbox + PlayStation)

Reproduction jouable du **Carrefour de Dékon** et du **Grand Lomé** (données réelles OpenStreetMap + Overture Maps), avec véhicules physiques à suspensions (`Zem 125`, `DR 160`, `Trail 150`, `Taxi Jaune`, `Minibus Sotral 228`, `Prado VIP 228`), économie **FCFA**, missions Zem/Taxi serveur-autoritatives et **4 intérieurs 3D visitables**.

---

## 1. Ouvrir le jeu dans Roblox Studio

1. Double-cliquez sur **`TGOGO-Lome.rbxlx`** pour l'ouvrir dans **Roblox Studio**.
2. Cliquez sur **Play (F5)** :
   - Vous apparaissez face au **Carrefour de Dékon** (`-155, 1.5, 12`) avec les 4 immeubles R+3, le rond-point paysager (palmiers, flamboyants, drapeau togolais) et les feux tricolores animés.
   - Le jeu fonctionne **100 % en local** même sans `DataStoreService` activé.

### Recompiler le fichier `.rbxlx` après une modification Luau (Rojo 7.8.1)

```powershell
E:\Tools\Rojo\rojo.exe build e:\PROJETS\TGOGO\roblox\default.project.json -o e:\PROJETS\TGOGO\roblox\TGOGO-Lome.rbxlx
```

---

## 2. Remplacer un monument par un `.fbx` Blender (Optionnel — 1 clic)

Chaque monument héroïque est construit dans un `Model` dédié prêt à accueillir vos assets Blender (`roblox/assets-fbx/`) :

| Repère de Lomé | Dossier / Ancre dans `Workspace.TGOGO_World` |
| :--- | :--- |
| Immeubles d'angle Carrefour Dékon | `Hero_CarrefourDekon/LandmarkAnchor_DekonNW`, `NE`, `SW`, `SE` |
| Hôtel 2 Février | `Hero_Landmarks/LandmarkAnchor_Hotel2Fevrier` |
| Cathédrale du Sacré-Cœur | `Hero_Landmarks/LandmarkAnchor_CathedraleLome` |
| Monument de l'Indépendance | `Hero_Landmarks/LandmarkAnchor_MonumentIndependance` |
| Grand Marché Assigamé | `Hero_Landmarks/LandmarkAnchor_GrandMarche` |
| Garage 228 Moto Lab | `Hero_Landmarks/LandmarkAnchor_Garage228` |
| Maquis Plage du Mono | `Hero_Landmarks/LandmarkAnchor_MaquisMono` |
| Palais de Lomé | `Hero_Landmarks/LandmarkAnchor_PalaisDeLome` |

**Procédure :**
1. Dans Roblox Studio : **Avatar / Home → Import 3D**, sélectionnez le `.fbx` depuis `roblox/assets-fbx/`.
2. Glissez le modèle importé à la même position (`PivotTo`) que le `LandmarkAnchor_*` correspondant.
3. Si le monument est visitable, conservez la Part d'entrée contenant le `ProximityPrompt` (`TGOGO_Action = "EnterInterior"`).

---

## 3. Activer PC, iPhone / Android, Xbox & PlayStation et publier

1. **File → Publish to Roblox...** (créez votre expérience *TGOGO Lomé*).
2. Ouvrez **Home → Game Settings** :
   - **Security** : activez **Enable Studio Access to API Services** (sauvegarde automatique FCFA, courses & garage via `DataStoreService`).
   - **Permissions / Playability** : cochez **Computer (PC/Mac)**, **Phone (iPhone/Android)**, **Tablet** et **Console (Xbox & PlayStation)**.
3. **File → Publish to Roblox** pour mettre en ligne.

---

## 4. Commandes Multi-Plateformes

| Action | PC (Clavier) | Xbox | PlayStation | iPhone / Android |
| :--- | :--- | :--- | :--- | :--- |
| Conduire / Freiner | `Z/Q/S/D` ou Flèches | `RT` / `LT` + Stick G | `R2` / `L2` + Stick G | Stick tactile gauche |
| Nitro Turbo | `Shift` | `RB` | `R1` | Bouton `NITRO` |
| Drift | `Espace` | `B` | `○` | Bouton `DRIFT` |
| Klaxon | `H` | `X` | `□` | Bouton `KLAXON` |
| Changer de Caméra (3 modes) | `C` | `Y` | `△` | Bouton `CAMÉRA` |
| Carte & Téléportation | `M` | `◀` (D-Pad) | `◀` (D-Pad) | Bouton `Carte / TP` |
| Garage 228 | `G` | `▲` (D-Pad) | `▲` (D-Pad) | Bouton `Garage` |
| Lancer une Mission | `J` | `▶` (D-Pad) | `▶` (D-Pad) | Bouton `Mission` |
| Entrer / Interagir | `E` | `X` | `□` | Bouton tactile natif |
| Fermer un menu | `Échap` | `B` | `○` | Bouton `✕ Fermer` |
