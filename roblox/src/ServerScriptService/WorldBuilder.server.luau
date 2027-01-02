--!strict
-- TGOGO Lomé — Constructeur Principal du Monde Réel de Lomé (OSM + Overture Maps)

local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local ServerScriptService = game:GetService("ServerScriptService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameCatalog = require(Shared:WaitForChild("GameCatalog"))

local DekonHeroBuilder = require(ServerScriptService:WaitForChild("DekonHeroBuilder"))
local LandmarkHeroBuilder = require(ServerScriptService:WaitForChild("LandmarkHeroBuilder"))

type Point2D = { x: number, z: number }
type ParkEntry = { cx: number, cz: number, w: number, d: number, rotY: number? }
type RoadEntry = { name: string?, kind: string?, width: number?, points: { Point2D } }
type BuildingEntry = {
	cx: number,
	cz: number,
	w: number,
	d: number,
	h: number,
	rotY: number?,
	cat: string?,
	rt: string?,
	wc: { r: number, g: number, b: number }?,
	rc: { r: number, g: number, b: number }?,
	pt: boolean?,
}

local OLIVE_GRASS = Color3.fromRGB(98, 118, 68)
local URBAN_GROUND = Color3.fromRGB(162, 144, 122)
local BEACH_SAND = Color3.fromRGB(224, 198, 152)
local OCEAN_BLUE = Color3.fromRGB(18, 126, 168)
local ASPHALT_COLOR = Color3.fromRGB(58, 61, 66)
local SIDEWALK_COLOR = Color3.fromRGB(180, 174, 164)
local CURB_RED = Color3.fromRGB(196, 48, 43)
local CURB_WHITE = Color3.fromRGB(236, 236, 232)
local POLYTANK_BLUE = Color3.fromRGB(29, 111, 184)

local function safeRequire(parent: Instance?, childName: string): any
	if not parent then
		return nil
	end
	local mod = parent:FindFirstChild(childName)
	if not mod or not mod:IsA("ModuleScript") then
		return nil
	end
	local ok, result = pcall(require, mod)
	if not ok then
		warn("[WorldBuilder] Échec require " .. childName .. ": " .. tostring(result))
		return nil
	end
	return result
end

local function makeStaticPart(
	name: string,
	size: Vector3,
	cf: CFrame,
	color: Color3,
	material: Enum.Material,
	parent: Instance,
	canCollide: boolean?,
	castShadow: boolean?
): Part
	local p = Instance.new("Part")
	p.Name = name
	p.Size = size
	p.CFrame = cf
	p.Color = color
	p.Material = material
	p.Anchored = true
	p.CanCollide = if canCollide ~= nil then canCollide else true
	p.CastShadow = if castShadow ~= nil then castShadow else true
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.Parent = parent
	return p
end

-- =========================================================================
-- 1. SOL URBAIN, PLAGE, OCÉAN ATLANTIQUE & PARCS
-- =========================================================================
local function buildTerrainAndOcean(worldFolder: Folder, mapConfig: any)
	local envFolder = Instance.new("Folder")
	envFolder.Name = "Lome_TerrainAndOcean"
	envFolder.Parent = worldFolder

	local bounds = (mapConfig and mapConfig.BOUNDS) or { minX = -3200, maxX = 3200, minZ = -3200, maxZ = 2400 }
	local margin = 900
	local minX = bounds.minX - margin
	local maxX = bounds.maxX + margin
	local minZ = bounds.minZ - margin
	local maxZ = bounds.maxZ + margin

	-- Détermine la ligne de côte Z(x) par interpolation linéaire sur COASTLINE
	local coastline: { Point2D } = (mapConfig and mapConfig.COASTLINE) or {}
	local function getCoastZAtX(x: number): number
		if #coastline < 2 then
			return maxZ - margin * 0.4
		end
		if x <= coastline[1].x then
			return coastline[1].z
		end
		for i = 1, #coastline - 1 do
			local a = coastline[i]
			local b = coastline[i + 1]
			if x >= a.x and x <= b.x then
				local span = math.max(1, b.x - a.x)
				local t = (x - a.x) / span
				return a.z + (b.z - a.z) * t
			end
		end
		return coastline[#coastline].z
	end

	-- Grande dalle sol urbain au Nord de la côte réelle (tuiles max 1200 studs pour épouser la côte oblique)
	local tileSize = 1200
	local xCursor = minX
	while xCursor < maxX do
		local w = math.min(tileSize, maxX - xCursor)
		local midX = xCursor + w * 0.5
		local localCoastZ = getCoastZAtX(midX)
		local zCursor = minZ
		while zCursor < localCoastZ do
			local d = math.min(tileSize, localCoastZ - zCursor)
			if d > 10 then
				makeStaticPart(
					"UrbanGroundTile",
					Vector3.new(w, 4, d),
					CFrame.new(midX, -2, zCursor + d * 0.5),
					URBAN_GROUND,
					Enum.Material.Concrete,
					envFolder,
					true,
					false
				)
			end
			zCursor += d
		end
		xCursor += w
	end

	-- Bande de sable plage + Océan Atlantique au Sud de chaque segment de COASTLINE
	if #coastline >= 2 then
		for i = 1, #coastline - 1 do
			local a = coastline[i]
			local b = coastline[i + 1]
			local dx = b.x - a.x
			local dz = b.z - a.z
			local len = math.sqrt(dx * dx + dz * dz)
			if len > 2 then
				local midX = (a.x + b.x) * 0.5
				local midZ = (a.z + b.z) * 0.5
				local yaw = math.atan2(-dz, dx)
				local baseCoastCf = CFrame.new(midX, 0, midZ) * CFrame.Angles(0, yaw, 0)
				makeStaticPart(
					"BeachSand",
					Vector3.new(len + 60, 1.8, 220),
					baseCoastCf * CFrame.new(0, -0.5, 45),
					BEACH_SAND,
					Enum.Material.Sand,
					envFolder,
					true,
					false
				)
				-- Écume côtière
				makeStaticPart(
					"SurfFoam",
					Vector3.new(len + 30, 0.25, 22),
					baseCoastCf * CFrame.new(0, 0.12, 152),
					Color3.fromRGB(232, 246, 250),
					Enum.Material.SmoothPlastic,
					envFolder,
					false,
					false
				)
				-- Océan Atlantique s'étendant loin vers le Sud
				local oceanSeg = makeStaticPart(
					"AtlanticOcean",
					Vector3.new(len + 90, 2.5, 1900),
					baseCoastCf * CFrame.new(0, -1.25, 1080),
					OCEAN_BLUE,
					Enum.Material.Glass,
					envFolder,
					true,
					false
				)
				oceanSeg.Reflectance = 0.42
				oceanSeg.Transparency = 0.12
			end
		end
	else
		local landMaxZ = maxZ - margin * 0.4
		local xB = minX
		while xB < maxX do
			local w = math.min(tileSize, maxX - xB)
			makeStaticPart(
				"BeachSand",
				Vector3.new(w, 1.6, 180),
				CFrame.new(xB + w * 0.5, -0.4, landMaxZ + 70),
				BEACH_SAND,
				Enum.Material.Sand,
				envFolder,
				true,
				false
			)
			local oceanTile = makeStaticPart(
				"AtlanticOcean",
				Vector3.new(w, 2.5, 1900),
				CFrame.new(xB + w * 0.5, -1.35, landMaxZ + 1090),
				OCEAN_BLUE,
				Enum.Material.Glass,
				envFolder,
				true,
				false
			)
			oceanTile.Reflectance = 0.42
			oceanTile.Transparency = 0.12
			xB += w
		end
	end

	-- Parcs tropicaux en herbe olive naturelle (JAMAIS de vert fluo)
	local parks: { ParkEntry } = (mapConfig and mapConfig.PARKS) or {}
	for idx, park in ipairs(parks) do
		local pw = math.clamp(park.w or 60, 8, 1200)
		local pd = math.clamp(park.d or 60, 8, 1200)
		makeStaticPart(
			"Park_" .. idx,
			Vector3.new(pw, 0.3, pd),
			CFrame.new(park.cx, 0.15, park.cz) * CFrame.Angles(0, park.rotY or 0, 0),
			OLIVE_GRASS,
			Enum.Material.Grass,
			envFolder,
			true,
			false
		)
	end
end

-- =========================================================================
-- 2. ROUTES OSM RÉELLES (ASPHALTE, LIGNES, TROTTOIRS, BORDURES ROUGE/BLANC)
-- =========================================================================
local function buildRoads(worldFolder: Folder, roadsData: { RoadEntry })
	local roadsFolder = Instance.new("Folder")
	roadsFolder.Name = "Lome_RoadsOSM"
	roadsFolder.Parent = worldFolder

	local segCounter = 0
	for rIdx, road in ipairs(roadsData) do
		local pts = road.points
		if not pts or #pts < 2 then
			continue
		end
		local kind = road.kind or "residential"
		local isMajor = (kind == "primary" or kind == "trunk" or kind == "secondary")
		local hasSidewalks = isMajor or kind == "tertiary"
		local width = math.clamp(road.width or (if isMajor then 28 else 16), 8, 64)

		for i = 1, #pts - 1 do
			local a = pts[i]
			local b = pts[i + 1]
			local dx = b.x - a.x
			local dz = b.z - a.z
			local len = math.sqrt(dx * dx + dz * dz)
			if len < 1.5 then
				continue
			end

			local midX = (a.x + b.x) * 0.5
			local midZ = (a.z + b.z) * 0.5
			local cf = CFrame.lookAt(Vector3.new(midX, 0.08, midZ), Vector3.new(b.x, 0.08, b.z))

			-- Chaussée asphalte
			makeStaticPart(
				"Road_" .. rIdx,
				Vector3.new(width, 0.16, len + width * 0.35),
				cf,
				ASPHALT_COLOR,
				Enum.Material.Asphalt,
				roadsFolder,
				true,
				false
			)

			-- Marquage central (jaune pour primary/trunk, blanc pour secondary/tertiary)
			if hasSidewalks and len >= 8 then
				local lineColor = if (kind == "primary" or kind == "trunk")
					then Color3.fromRGB(245, 198, 42)
					else Color3.fromRGB(238, 240, 242)
				makeStaticPart(
					"CenterLine",
					Vector3.new(0.55, 0.06, len * 0.88),
					cf * CFrame.new(0, 0.11, 0),
					lineColor,
					Enum.Material.SmoothPlastic,
					roadsFolder,
					false,
					false
				)
			end

			-- Trottoirs béton surélevés + bordures peintes rouge/blanc alternées sur primary/secondary
			-- (on évite les trottoirs auto dans le cœur du Carrefour de Dékon déjà sculpté sur mesure)
			local distDekonSq = midX * midX + midZ * midZ
			if hasSidewalks and len >= 10 and distDekonSq > (118 * 118) then
				local swWidth = if isMajor then 5.2 else 3.6
				local swOffset = width * 0.5 + swWidth * 0.5
				for _, side in ipairs({ -1, 1 }) do
					makeStaticPart(
						"Sidewalk",
						Vector3.new(swWidth, 0.72, len),
						cf * CFrame.new(side * swOffset, 0.32, 0),
						SIDEWALK_COLOR,
						Enum.Material.Concrete,
						roadsFolder,
						true,
						false
					)

					if isMajor then
						local curbPieces = math.clamp(math.floor(len / 14), 1, 8)
						local pieceLen = len / curbPieces
						for c = 1, curbPieces do
							local zOff = -len * 0.5 + pieceLen * (c - 0.5)
							makeStaticPart(
								"CurbPaint",
								Vector3.new(0.65, 0.76, pieceLen - 0.15),
								cf * CFrame.new(side * (width * 0.5 + 0.25), 0.34, zOff),
								if (c + i) % 2 == 0 then CURB_RED else CURB_WHITE,
								Enum.Material.Concrete,
								roadsFolder,
								false,
								false
							)
						end
					end
				end
			end

			segCounter += 1
			if segCounter % 85 == 0 then
				task.wait()
			end
		end
	end
end

-- =========================================================================
-- 3. BÂTIMENTS OVERTURE MAPS PAR QUARTIERS (CHUNKS POUR STREAMINGENABLED)
-- =========================================================================
type ExclusionZone = { x: number, z: number, r2: number }

local function buildOvertureBuildings(
	worldFolder: Folder,
	lomeDataFolder: Instance?,
	mapConfig: any,
	landmarks: { LandmarkHeroBuilder.LandmarkEntry }
)
	if not lomeDataFolder then
		return
	end
	local chunksFolder = lomeDataFolder:FindFirstChild("BuildingsChunks")
	if not chunksFolder then
		return
	end

	-- Zones d'exclusion (Carrefour Dékon + tous les monuments héroïques)
	local exclusions: { ExclusionZone } = {
		{ x = 0, z = 0, r2 = 240 * 240 },
	}
	for _, lm in ipairs(landmarks) do
		local r = lm.exclusionRadius or 115
		table.insert(exclusions, { x = lm.x, z = lm.z, r2 = r * r })
	end

	local function isExcluded(cx: number, cz: number): boolean
		for _, ex in ipairs(exclusions) do
			local dx = cx - ex.x
			local dz = cz - ex.z
			if dx * dx + dz * dz <= ex.r2 then
				return true
			end
		end
		return false
	end

	local buildingsRoot = Instance.new("Folder")
	buildingsRoot.Name = "Lome_OvertureBuildings"
	buildingsRoot.Parent = worldFolder

	local chunkNames: { string } = (mapConfig and mapConfig.CHUNK_NAMES) or {}
	if #chunkNames == 0 then
		for _, child in ipairs(chunksFolder:GetChildren()) do
			if child:IsA("ModuleScript") then
				table.insert(chunkNames, child.Name)
			end
		end
		table.sort(chunkNames)
	end

	local builtCount = 0
	for _, chunkName in ipairs(chunkNames) do
		local chunkData: { BuildingEntry }? = safeRequire(chunksFolder, chunkName)
		if not chunkData then
			continue
		end

		local chunkModel = Instance.new("Model")
		chunkModel.Name = chunkName
		chunkModel.ModelStreamingMode = Enum.ModelStreamingMode.Default
		chunkModel.Parent = buildingsRoot

		for bIdx, b in ipairs(chunkData) do
			if isExcluded(b.cx, b.cz) then
				continue
			end

			local w = math.clamp(b.w or 18, 6, 220)
			local d = math.clamp(b.d or 18, 6, 220)
			local h = math.clamp(b.h or 14, 7, 260)
			local yaw = b.rotY or 0
			local wallColor = GameCatalog.ToColor3(b.wc, Color3.fromRGB(214, 198, 174))
			local roofColor = GameCatalog.ToColor3(b.rc, Color3.fromRGB(142, 82, 58))
			local baseCf = CFrame.new(b.cx, 0, b.cz) * CFrame.Angles(0, yaw, 0)

			-- Corps du bâtiment
			local wallMat = if (bIdx % 3 == 0) then Enum.Material.Plaster else Enum.Material.Concrete
			makeStaticPart(
				"B",
				Vector3.new(w, h, d),
				baseCf * CFrame.new(0, h * 0.5, 0),
				wallColor,
				wallMat,
				chunkModel,
				true,
				true
			)

			-- Toit incliné en tôle ondulée (WedgePart) sur gable / hip
			local roofType = b.rt or "flat"
			if roofType == "gable" or roofType == "hip" then
				local roofH = math.clamp(math.min(w, d) * 0.24, 2.6, 12)
				local w1 = Instance.new("WedgePart")
				w1.Name = "RoofL"
				w1.Size = Vector3.new(d + 1.2, roofH, w * 0.5 + 0.6)
				w1.CFrame = baseCf * CFrame.new(-w * 0.25, h + roofH * 0.5, 0) * CFrame.Angles(0, math.pi * 0.5, 0)
				w1.Color = roofColor
				w1.Material = Enum.Material.CorrugatedMetal
				w1.Anchored = true
				w1.CanCollide = false
				w1.Parent = chunkModel

				local w2 = Instance.new("WedgePart")
				w2.Name = "RoofR"
				w2.Size = Vector3.new(d + 1.2, roofH, w * 0.5 + 0.6)
				w2.CFrame = baseCf * CFrame.new(w * 0.25, h + roofH * 0.5, 0) * CFrame.Angles(0, -math.pi * 0.5, 0)
				w2.Color = roofColor
				w2.Material = Enum.Material.CorrugatedMetal
				w2.Anchored = true
				w2.CanCollide = false
				w2.Parent = chunkModel
			else
				-- Acrotère toit plat + citerne bleue Polytank si pt == true
				makeStaticPart(
					"RoofCap",
					Vector3.new(w + 0.8, 1.0, d + 0.8),
					baseCf * CFrame.new(0, h + 0.5, 0),
					roofColor,
					Enum.Material.Concrete,
					chunkModel,
					false,
					false
				)
				if b.pt == true then
					local tank = Instance.new("Part")
					tank.Name = "Polytank"
					tank.Shape = Enum.PartType.Cylinder
					tank.Size = Vector3.new(4.8, 4.0, 4.0)
					tank.CFrame = baseCf * CFrame.new(w * 0.2, h + 3.2, d * 0.2) * CFrame.Angles(0, 0, math.pi * 0.5)
					tank.Color = POLYTANK_BLUE
					tank.Material = Enum.Material.SmoothPlastic
					tank.Anchored = true
					tank.CanCollide = false
					tank.Parent = chunkModel
				end
			end

			-- Bandeau vitré nocturne léger sur immeubles >= 18 studs (optimisé mobile)
			if h >= 18 and (bIdx % 2 == 0) then
				local winBand = makeStaticPart(
					"NightWin",
					Vector3.new(w * 0.72, math.min(h * 0.36, 12), 0.35),
					baseCf * CFrame.new(0, h * 0.62, -d * 0.5 - 0.15),
					Color3.fromRGB(48, 62, 80),
					Enum.Material.Glass,
					chunkModel,
					false,
					false
				)
				winBand.Reflectance = 0.22
				CollectionService:AddTag(winBand, "NightWindow")
			end

			builtCount += 1
			if builtCount % 120 == 0 then
				task.wait()
			end
		end
	end
end

-- =========================================================================
-- INITIALISATION COMPLÈTE DU MONDE
-- =========================================================================
local function initWorld()
	local existing = workspace:FindFirstChild("TGOGO_World")
	if existing then
		existing:Destroy()
	end

	local worldFolder = Instance.new("Folder")
	worldFolder.Name = "TGOGO_World"
	worldFolder.Parent = workspace

	local lomeData = ReplicatedStorage:FindFirstChild("LomeData")
	local mapConfig = safeRequire(lomeData, "MapConfig")
	local landmarksData: { LandmarkHeroBuilder.LandmarkEntry } = safeRequire(lomeData, "LandmarksData") or {
		{ id = "carrefour_dekon", name = "Carrefour de Dékon", x = 0, z = 0, spawnX = -155, spawnZ = 12, exclusionRadius = 240 },
		{ id = "hotel_2_fevrier", name = "Hôtel 2 Février", x = -520, z = 620, exclusionRadius = 155, enterable = true, interiorId = "hotel_2_fevrier_lobby" },
		{ id = "garage_228", name = "Garage 228 Moto Lab", x = 280, z = -190, exclusionRadius = 90, enterable = true, interiorId = "garage_228_atelier" },
		{ id = "maquis_mono", name = "Maquis Plage du Mono", x = 420, z = 980, exclusionRadius = 90, enterable = true, interiorId = "maquis_mono_salle" },
		{ id = "grand_marche", name = "Grand Marché Assigamé", x = 240, z = 540, exclusionRadius = 120, enterable = true, interiorId = "grand_marche_hall" },
		{ id = "cathedrale_lome", name = "Cathédrale du Sacré-Cœur", x = 110, z = 680, exclusionRadius = 110 },
		{ id = "monument_independance", name = "Monument de l'Indépendance", x = -460, z = 440, exclusionRadius = 120 },
		{ id = "palais_de_lome", name = "Palais de Lomé", x = -860, z = 920, exclusionRadius = 135 },
	}
	local roadsData: { RoadEntry } = safeRequire(lomeData, "RoadsData") or {}

	buildTerrainAndOcean(worldFolder, mapConfig)
	buildRoads(worldFolder, roadsData)
	DekonHeroBuilder.Build(worldFolder)
	LandmarkHeroBuilder.BuildAll(worldFolder, landmarksData)
	buildOvertureBuildings(worldFolder, lomeData, mapConfig, landmarksData)

	workspace:SetAttribute("TGOGO_WorldReady", true)
	print("[WorldBuilder] Lomé construit avec succès (" .. tostring(#roadsData) .. " routes, " .. tostring(#landmarksData) .. " repères).")
end

initWorld()
