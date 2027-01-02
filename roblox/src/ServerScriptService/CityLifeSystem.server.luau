--!strict
-- TGOGO Lomé — Système de Vie Urbaine & PNJ Ultra-Optimisé (60 FPS Mobile/Console/PC)
-- 32 Piétons animés (sans Humanoid) + 14 Commerçants/Zems interactifs + 22 Véhicules IA sur routes OSM réelles

local Lighting = game:GetService("Lighting")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Photo3DUtil = require(Shared:WaitForChild("Photo3DUtil"))

-- =========================================================================
-- TYPES STRICTES
-- =========================================================================
type Point2D = { x: number, z: number }
type RoadEntry = {
	name: string?,
	kind: string?,
	width: number?,
	points: { Point2D },
}
type LandmarkEntry = {
	id: string,
	name: string,
	x: number,
	z: number,
	rotationY: number?,
}
type RoadSegment = {
	ax: number,
	az: number,
	bx: number,
	bz: number,
	dx: number,
	dz: number,
	len: number,
	width: number,
	kind: string,
	name: string,
}
type RoadEdge = {
	id: number,
	name: string,
	kind: string,
	width: number,
	points: { Point2D },
	segLengths: { number },
	totalLength: number,
	startNode: number,
	endNode: number,
	reverseEdgeId: number,
}
type RigidPartOffset = {
	part: Part,
	offset: CFrame,
}
type HumanRig = {
	model: Model,
	rigidParts: { RigidPartOffset },
	leftArm: Part,
	rightArm: Part,
	leftLeg: Part,
	rightLeg: Part,
}
type PedestrianAgent = {
	rig: HumanRig,
	ax: number,
	az: number,
	bx: number,
	bz: number,
	dirX: number,
	dirZ: number,
	segLen: number,
	dist: number,
	forward: number,
	speed: number,
	baseY: number,
	phase: number,
	yaw: number,
	dodgeOffset: number,
	activeNear: boolean,
}
type VendorAgent = {
	rig: HumanRig,
	baseCf: CFrame,
	seed: number,
	greetUntil: number,
	cooldownUntil: number,
	bubbleGui: BillboardGui,
	bubbleSeq: number,
	activeNear: boolean,
}
type VehicleKind = "taxi" | "minibus" | "zem" | "suv"
type VehicleAgent = {
	model: Model,
	kind: VehicleKind,
	edgeId: number,
	dist: number,
	speed: number,
	maxSpeed: number,
	posX: number,
	posZ: number,
	fwdX: number,
	fwdZ: number,
	baseY: number,
	headlights: { Part },
	spotLights: { SpotLight },
	activeNear: boolean,
}

-- =========================================================================
-- CONSTANTES & PALETTES AUTHENTIQUES LOMÉ
-- =========================================================================
local PEDESTRIAN_CULL_DIST = 550
local PEDESTRIAN_CULL_DIST_SQ = PEDESTRIAN_CULL_DIST * PEDESTRIAN_CULL_DIST
local VEHICLE_CULL_DIST = 900
local VEHICLE_CULL_DIST_SQ = VEHICLE_CULL_DIST * VEHICLE_CULL_DIST
local DEKON_ROUNDABOUT_MIN_R = 48
local DEKON_PED_MIN_R = 96

local SKIN_TONES: { Color3 } = {
	Color3.fromHex("#5C3A21"),
	Color3.fromHex("#6F4628"),
	Color3.fromHex("#4A2E1B"),
	Color3.fromHex("#7D502F"),
	Color3.fromHex("#3E2515"),
}

local TOP_COLORS: { Color3 } = {
	Color3.fromRGB(248, 250, 252), -- Chemise blanche
	Color3.fromHex("#059669"),     -- Émeraude
	Color3.fromHex("#D97706"),     -- Or / Ambre
	Color3.fromHex("#C2410C"),     -- Terracotta
	Color3.fromHex("#1D4ED8"),     -- Indigo
	Color3.fromHex("#B91C1C"),     -- Rouge bordeaux
	Color3.fromHex("#0F766E"),     -- Sarcelle
}

local WAX_COLORS: { Color3 } = {
	Color3.fromHex("#059669"), -- Émeraude wax
	Color3.fromHex("#EAB308"), -- Or soleil
	Color3.fromHex("#C2410C"), -- Terracotta
	Color3.fromHex("#3730A3"), -- Indigo profond
	Color3.fromHex("#BE123C"), -- Hibiscus
}

local PANTS_COLORS: { Color3 } = {
	Color3.fromRGB(30, 41, 59),
	Color3.fromRGB(51, 65, 85),
	Color3.fromRGB(24, 24, 27),
	Color3.fromRGB(87, 72, 58),
}

-- =========================================================================
-- UTILITAIRES GÉOMÉTRIQUES & RAYCAST SOL
-- =========================================================================
local function safeRequire(parent: Instance?, name: string): any
	if not parent then
		return nil
	end
	local mod = parent:FindFirstChild(name)
	if not mod or not mod:IsA("ModuleScript") then
		return nil
	end
	local ok, data = pcall(require, mod)
	if not ok then
		warn("[CityLifeSystem] Échec require " .. name .. ": " .. tostring(data))
		return nil
	end
	return data
end

local function waitForWorldReady()
	local deadline = os.clock() + 15
	while workspace:GetAttribute("TGOGO_WorldReady") ~= true and os.clock() < deadline do
		task.wait(0.25)
	end
end

local groundRayParams = RaycastParams.new()
groundRayParams.FilterType = Enum.RaycastFilterType.Include
groundRayParams.IgnoreWater = true

local function refreshGroundRayFilter()
	local world = workspace:FindFirstChild("TGOGO_World")
	if not world then
		return
	end
	local targets: { Instance } = {}
	for _, name in ipairs({ "Lome_TerrainAndOcean", "Lome_RoadsOSM", "Hero_CarrefourDekon", "Hero_Landmarks" }) do
		local child = world:FindFirstChild(name)
		if child then
			table.insert(targets, child)
		end
	end
	groundRayParams.FilterDescendantsInstances = targets
end

local function sampleGroundY(x: number, z: number, fallbackY: number): number
	if #groundRayParams.FilterDescendantsInstances == 0 then
		return fallbackY
	end
	local hit = workspace:Raycast(Vector3.new(x, 3.2, z), Vector3.new(0, -6.0, 0), groundRayParams)
	if hit and hit.Position.Y >= -0.5 and hit.Position.Y <= 2.4 then
		return hit.Position.Y
	end
	return fallbackY
end

local function makePart(
	name: string,
	size: Vector3,
	cf: CFrame,
	color: Color3,
	material: Enum.Material,
	parent: Instance,
	canCollide: boolean?,
	shape: Enum.PartType?
): Part
	local p = Instance.new("Part")
	p.Name = name
	p.Size = size
	p.CFrame = cf
	p.Color = color
	p.Material = material
	p.Shape = shape or Enum.PartType.Block
	p.Anchored = true
	p.CanCollide = if canCollide ~= nil then canCollide else false
	p.Massless = not p.CanCollide
	p.CastShadow = false
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.Parent = parent
	return p
end

local function pointToSegmentDistSq(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number
	local dx = bx - ax
	local dz = bz - az
	local lenSq = dx * dx + dz * dz
	if lenSq <= 1e-6 then
		local ex = px - ax
		local ez = pz - az
		return ex * ex + ez * ez
	end
	local t = math.clamp(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1)
	local cx = ax + dx * t
	local cz = az + dz * t
	local rx = px - cx
	local rz = pz - cz
	return rx * rx + rz * rz
end

local function safeLookAt(pos: Vector3, target: Vector3): CFrame
	local diff = target - pos
	if diff.Magnitude < 1e-4 then
		return CFrame.new(pos)
	end
	return CFrame.lookAt(pos, target)
end

-- =========================================================================
-- CONSTRUCTEUR DE RIG HUMAIN LÉGER (PROPORTIONS 5.5 STUDS, ZERO HUMANOID)
-- =========================================================================
type OutfitConfig = {
	skin: Color3,
	shirt: Color3,
	pants: Color3,
	hasWaxSkirt: boolean,
	waxColor: Color3,
	hasZemVest: boolean,
	hairStyle: "afro" | "braids" | "cap" | "foulard" | "helmet",
	headAccent: Color3,
	hasBackpack: boolean,
	hasBasin: boolean,
}

local function createHumanRig(name: string, parent: Instance, cfg: OutfitConfig): HumanRig
	local model = Instance.new("Model")
	model.Name = name
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local rigidParts: { RigidPartOffset } = {}
	local function addRigid(partName: string, size: Vector3, offset: CFrame, color: Color3, mat: Enum.Material, shape: Enum.PartType?)
		local p = makePart(partName, size, offset, color, mat, model, false, shape)
		table.insert(rigidParts, { part = p, offset = offset })
		return p
	end

	-- Torse (hauteur totale du rig = ~5.5 studs : jambes 2.1 + torse 2.0 + tête 1.15 + coiffure 0.25)
	local torso = addRigid(
		"Torso",
		Vector3.new(1.85, 2.0, 0.95),
		CFrame.new(0, 3.1, 0),
		if cfg.hasZemVest then Color3.fromHex("#FACC15") else cfg.shirt,
		Enum.Material.SmoothPlastic
	)
	model.PrimaryPart = torso

	if cfg.hasZemVest then
		-- Bandes réfléchissantes Zémidjan
		addRigid(
			"VestStripeF",
			Vector3.new(1.9, 0.26, 1.0),
			CFrame.new(0, 2.95, 0),
			Color3.fromRGB(226, 232, 240),
			Enum.Material.Neon
		)
	end

	if cfg.hasWaxSkirt then
		-- Pagne / jupe wax colorée
		addRigid(
			"WaxSkirt",
			Vector3.new(1.96, 1.65, 1.08),
			CFrame.new(0, 1.8, 0),
			cfg.waxColor,
			Enum.Material.Fabric
		)
		addRigid(
			"WaxTrim",
			Vector3.new(2.0, 0.25, 1.12),
			CFrame.new(0, 1.15, 0),
			Color3.fromHex("#FACC15"),
			Enum.Material.Fabric
		)
	end

	-- Tête
	addRigid("Head", Vector3.new(1.15, 1.15, 1.15), CFrame.new(0, 4.72, 0), cfg.skin, Enum.Material.SmoothPlastic)

	-- Coiffure / Couvre-chef varié
	if cfg.hairStyle == "afro" then
		addRigid("HairAfro", Vector3.new(1.36, 0.72, 1.36), CFrame.new(0, 5.26, 0.04), Color3.fromRGB(22, 18, 16), Enum.Material.Fabric, Enum.PartType.Ball)
	elseif cfg.hairStyle == "braids" then
		addRigid("HairTop", Vector3.new(1.22, 0.36, 1.24), CFrame.new(0, 5.34, 0.04), Color3.fromRGB(22, 18, 16), Enum.Material.SmoothPlastic)
		addRigid("BraidsBack", Vector3.new(1.08, 0.95, 0.34), CFrame.new(0, 4.65, 0.62), Color3.fromRGB(22, 18, 16), Enum.Material.SmoothPlastic)
	elseif cfg.hairStyle == "cap" then
		addRigid("CapDome", Vector3.new(1.26, 0.45, 1.26), CFrame.new(0, 5.32, 0), cfg.headAccent, Enum.Material.Fabric)
		addRigid("CapVisor", Vector3.new(1.16, 0.14, 0.62), CFrame.new(0, 5.14, -0.74), cfg.headAccent, Enum.Material.Fabric)
	elseif cfg.hairStyle == "foulard" then
		addRigid("Foulard", Vector3.new(1.3, 0.62, 1.3), CFrame.new(0, 5.34, 0.02), cfg.waxColor, Enum.Material.Fabric)
		addRigid("FoulardKnot", Vector3.new(0.45, 0.45, 0.45), CFrame.new(0.42, 5.45, 0.36), cfg.waxColor, Enum.Material.Fabric, Enum.PartType.Ball)
	elseif cfg.hairStyle == "helmet" then
		addRigid("Helmet", Vector3.new(1.36, 0.92, 1.38), CFrame.new(0, 5.12, 0.02), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic)
		addRigid("HelmetVisor", Vector3.new(1.18, 0.32, 0.2), CFrame.new(0, 4.92, -0.68), Color3.fromRGB(15, 23, 42), Enum.Material.Glass)
	end

	-- Sac à dos (optionnel)
	if cfg.hasBackpack then
		addRigid("Backpack", Vector3.new(1.28, 1.45, 0.56), CFrame.new(0, 3.15, 0.72), Color3.fromRGB(30, 58, 138), Enum.Material.Fabric)
	end

	-- Bassine de vendeuse ambulante sur la tête (optionnel)
	if cfg.hasBasin then
		addRigid("Basin", Vector3.new(0.75, 2.0, 2.0), CFrame.new(0, 5.85, 0) * CFrame.Angles(0, 0, math.pi * 0.5), Color3.fromHex("#EA580C"), Enum.Material.SmoothPlastic, Enum.PartType.Cylinder)
		addRigid("GoodsA", Vector3.new(0.7, 0.65, 0.7), CFrame.new(-0.35, 6.2, -0.2), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, Enum.PartType.Ball)
		addRigid("GoodsB", Vector3.new(0.65, 0.65, 0.65), CFrame.new(0.32, 6.22, 0.25), Color3.fromHex("#16A34A"), Enum.Material.SmoothPlastic, Enum.PartType.Ball)
	end

	-- Bras & Jambes articulés (cframes mis à jour en lot via BulkMoveTo)
	local leftArm = makePart("LeftArm", Vector3.new(0.72, 1.92, 0.72), CFrame.new(-1.3, 3.05, 0), cfg.skin, Enum.Material.SmoothPlastic, model, false)
	local rightArm = makePart("RightArm", Vector3.new(0.72, 1.92, 0.72), CFrame.new(1.3, 3.05, 0), cfg.skin, Enum.Material.SmoothPlastic, model, false)
	-- Manches courtes colorées intégrées sur le haut des bras via couleur si tee-shirt ? Garder peau + jambes pantalon net
	local legColor = if cfg.hasWaxSkirt then cfg.skin else cfg.pants
	local leftLeg = makePart("LeftLeg", Vector3.new(0.84, 2.1, 0.88), CFrame.new(-0.46, 1.05, 0), legColor, Enum.Material.SmoothPlastic, model, false)
	local rightLeg = makePart("RightLeg", Vector3.new(0.84, 2.1, 0.88), CFrame.new(0.46, 1.05, 0), legColor, Enum.Material.SmoothPlastic, model, false)

	return {
		model = model,
		rigidParts = rigidParts,
		leftArm = leftArm,
		rightArm = rightArm,
		leftLeg = leftLeg,
		rightLeg = rightLeg,
	}
end

local function appendHumanToBulk(
	rig: HumanRig,
	rootCf: CFrame,
	limbSwing: number,
	rightWaveAngle: number?,
	bulkParts: { BasePart },
	bulkCFrames: { CFrame }
)
	for _, entry in ipairs(rig.rigidParts) do
		table.insert(bulkParts, entry.part)
		table.insert(bulkCFrames, rootCf * entry.offset)
	end

	-- Pivot hanches à y=2.1, épaules à y=3.95
	local leftLegCf = rootCf * CFrame.new(-0.46, 2.1, 0) * CFrame.Angles(limbSwing, 0, 0) * CFrame.new(0, -1.05, 0)
	local rightLegCf = rootCf * CFrame.new(0.46, 2.1, 0) * CFrame.Angles(-limbSwing, 0, 0) * CFrame.new(0, -1.05, 0)
	local leftArmCf = rootCf * CFrame.new(-1.3, 3.95, 0) * CFrame.Angles(-limbSwing * 0.85, 0, 0) * CFrame.new(0, -0.92, 0)
	local rightArmCf: CFrame
	if rightWaveAngle then
		rightArmCf = rootCf * CFrame.new(1.3, 3.95, 0) * CFrame.Angles(rightWaveAngle, 0, math.rad(16)) * CFrame.new(0, -0.92, 0)
	else
		rightArmCf = rootCf * CFrame.new(1.3, 3.95, 0) * CFrame.Angles(limbSwing * 0.85, 0, 0) * CFrame.new(0, -0.92, 0)
	end

	table.insert(bulkParts, rig.leftLeg)
	table.insert(bulkCFrames, leftLegCf)
	table.insert(bulkParts, rig.rightLeg)
	table.insert(bulkCFrames, rightLegCf)
	table.insert(bulkParts, rig.leftArm)
	table.insert(bulkCFrames, leftArmCf)
	table.insert(bulkParts, rig.rightArm)
	table.insert(bulkCFrames, rightArmCf)
end

-- =========================================================================
-- 1. SYSTÈME DE PIÉTONS LOMÉENS (32 PIÉTONS SUR TROTTOIRS RÉELS)
-- =========================================================================
local function buildAllRoadSegments(roadsData: { RoadEntry }): { RoadSegment }
	local segs: { RoadSegment } = {}
	for _, road in ipairs(roadsData) do
		local pts = road.points
		if not pts or #pts < 2 then
			continue
		end
		local kind = road.kind or "residential"
		local isMajor = (kind == "primary" or kind == "trunk" or kind == "secondary")
		local width = math.clamp(road.width or (if isMajor then 28 else 16), 8, 64)
		local name = road.name or "Rue de Lomé"
		for i = 1, #pts - 1 do
			local a = pts[i]
			local b = pts[i + 1]
			local dx = b.x - a.x
			local dz = b.z - a.z
			local len = math.sqrt(dx * dx + dz * dz)
			if len >= 2 then
				table.insert(segs, {
					ax = a.x,
					az = a.z,
					bx = b.x,
					bz = b.z,
					dx = dx / len,
					dz = dz / len,
					len = len,
					width = width,
					kind = kind,
					name = name,
				})
			end
		end
	end
	return segs
end

local function isPointClearOfRoadsAndDekon(px: number, pz: number, allSegments: { RoadSegment }): boolean
	-- Jamais dans le rond-point central ni sur sa chaussée circulaire
	local rDekon = math.sqrt(px * px + pz * pz)
	if rDekon < DEKON_ROUNDABOUT_MIN_R then
		return false
	end
	if rDekon < 94 then
		return false
	end
	for _, seg in ipairs(allSegments) do
		-- Bounding box rapide avant distance exacte
		local pad = seg.width * 0.5 + 2.0
		local minX = math.min(seg.ax, seg.bx) - pad
		local maxX = math.max(seg.ax, seg.bx) + pad
		local minZ = math.min(seg.az, seg.bz) - pad
		local maxZ = math.max(seg.az, seg.bz) + pad
		if px >= minX and px <= maxX and pz >= minZ and pz <= maxZ then
			local d2 = pointToSegmentDistSq(px, pz, seg.ax, seg.az, seg.bx, seg.bz)
			if d2 < (seg.width * 0.5 + 1.2) * (seg.width * 0.5 + 1.2) then
				return false
			end
		end
	end
	return true
end

type SidewalkCandidate = {
	ax: number,
	az: number,
	bx: number,
	bz: number,
	len: number,
	score: number,
	hasRaisedSidewalk: boolean,
}

local function findSidewalkCandidatesForZone(
	cx: number,
	cz: number,
	maxRadius: number,
	allSegments: { RoadSegment },
	minDekonR: number
): { SidewalkCandidate }
	local candidates: { SidewalkCandidate } = {}
	for _, seg in ipairs(allSegments) do
		if seg.len < 24 then
			continue
		end
		local mx = (seg.ax + seg.bx) * 0.5
		local mz = (seg.az + seg.bz) * 0.5
		local distCenter = math.sqrt((mx - cx) * (mx - cx) + (mz - cz) * (mz - cz))
		if distCenter > maxRadius then
			continue
		end

		local isSidewalked = (seg.kind == "primary" or seg.kind == "secondary" or seg.kind == "tertiary")
		local latOffset = seg.width * 0.5 + 5.0

		-- Vecteur normal droit dans le plan XZ : si dir = (dx, dz), droite = (-dz, dx)
		local nx = -seg.dz
		local nz = seg.dx

		for _, side in ipairs({ -1, 1 }) do
			-- Découpe les segments longs en tronçons de patrouille de 55..130 studs
			local subCount = math.clamp(math.floor(seg.len / 95), 1, 4)
			for s = 1, subCount do
				local t0 = ((s - 1) / subCount) * seg.len + 4
				local t1 = (s / subCount) * seg.len - 4
				if t1 - t0 < 18 then
					continue
				end
				local pAx = seg.ax + seg.dx * t0 + nx * (side * latOffset)
				local pAz = seg.az + seg.dz * t0 + nz * (side * latOffset)
				local pBx = seg.ax + seg.dx * t1 + nx * (side * latOffset)
				local pBz = seg.az + seg.dz * t1 + nz * (side * latOffset)
				local pMx = (pAx + pBx) * 0.5
				local pMz = (pAz + pBz) * 0.5

				if
					math.sqrt(pAx * pAx + pAz * pAz) >= minDekonR
					and math.sqrt(pBx * pBx + pBz * pBz) >= minDekonR
					and isPointClearOfRoadsAndDekon(pAx, pAz, allSegments)
					and isPointClearOfRoadsAndDekon(pBx, pBz, allSegments)
					and isPointClearOfRoadsAndDekon(pMx, pMz, allSegments)
				then
					local dZone = math.sqrt((pMx - cx) * (pMx - cx) + (pMz - cz) * (pMz - cz))
					local kindBonus = if seg.kind == "primary" then 0 elseif seg.kind == "secondary" then 80 else 220
					table.insert(candidates, {
						ax = pAx,
						az = pAz,
						bx = pBx,
						bz = pBz,
						len = t1 - t0,
						score = dZone + kindBonus,
						hasRaisedSidewalk = isSidewalked,
					})
				end
			end
		end
	end

	table.sort(candidates, function(a, b)
		return a.score < b.score
	end)
	return candidates
end

local function makePedestrianOutfit(idx: number): OutfitConfig
	local isFemale = (idx % 2 == 0)
	local hairOptions: { "afro" | "braids" | "cap" | "foulard" | "helmet" } = if isFemale
		then { "braids", "foulard", "afro", "foulard" }
		else { "afro", "cap", "afro", "cap" }
	local isZemOffDuty = (not isFemale) and (idx % 7 == 1)
	local hasBasin = isFemale and (idx % 4 == 0)
	local hasBackpack = (not hasBasin) and (idx % 5 == 2)

	return {
		skin = SKIN_TONES[(idx % #SKIN_TONES) + 1],
		shirt = TOP_COLORS[((idx * 3) % #TOP_COLORS) + 1],
		pants = PANTS_COLORS[(idx % #PANTS_COLORS) + 1],
		hasWaxSkirt = isFemale and (idx % 3 ~= 1),
		waxColor = WAX_COLORS[((idx * 2) % #WAX_COLORS) + 1],
		hasZemVest = isZemOffDuty,
		hairStyle = hairOptions[(idx % #hairOptions) + 1],
		headAccent = TOP_COLORS[((idx + 2) % #TOP_COLORS) + 1],
		hasBackpack = hasBackpack,
		hasBasin = hasBasin,
	}
end

local function buildPedestrians(
	pedFolder: Folder,
	allSegments: { RoadSegment },
	landmarksById: { [string]: LandmarkEntry }
): { PedestrianAgent }
	local hotel = landmarksById["hotel_2_fevrier"]
	local marche = landmarksById["grand_marche"]

	local zoneSpecs = {
		{
			label = "Dekon",
			cx = 0,
			cz = 0,
			radius = 520,
			count = 16,
			minDekonR = DEKON_PED_MIN_R,
		},
		{
			label = "Hotel2Fevrier",
			cx = if hotel then hotel.x else -3012.8,
			cz = if hotel then hotel.z else 2706.2,
			radius = 900,
			count = 8,
			minDekonR = DEKON_PED_MIN_R,
		},
		{
			label = "GrandMarche",
			cx = if marche then marche.x else 1054.9,
			cz = if marche then marche.z else 3906.0,
			radius = 650,
			count = 8,
			minDekonR = DEKON_PED_MIN_R,
		},
	}

	local agents: { PedestrianAgent } = {}
	local pedIndex = 0
	local bulkParts: { BasePart } = {}
	local bulkCFrames: { CFrame } = {}

	for _, zone in ipairs(zoneSpecs) do
		local cands = findSidewalkCandidatesForZone(zone.cx, zone.cz, zone.radius, allSegments, zone.minDekonR)
		if #cands == 0 then
			warn("[CityLifeSystem] Aucun trottoir trouvé pour la zone " .. zone.label)
			continue
		end

		-- Évite d'empiler tous les piétons sur le même bout de trottoir : prend un pas réparti parmi les meilleurs candidats
		local poolSize = math.min(#cands, zone.count * 2)
		for i = 1, zone.count do
			pedIndex += 1
			local candIdx = ((i - 1) * 2) % poolSize + 1
			local c = cands[candIdx]
			local dx = c.bx - c.ax
			local dz = c.bz - c.az
			local len = math.max(1, math.sqrt(dx * dx + dz * dz))
			local dirX = dx / len
			local dirZ = dz / len

			local startDist = ((i * 0.27) % 0.8 + 0.1) * len
			local px = c.ax + dirX * startDist
			local pz = c.az + dirZ * startDist
			local fallbackY = if c.hasRaisedSidewalk then 0.68 else 0.05
			local groundY = sampleGroundY(px, pz, fallbackY)
			local forward = if (i % 2 == 0) then 1 else -1
			local yaw = math.atan2(-dirX * forward, -dirZ * forward)

			local rig = createHumanRig(
				string.format("Pedestrian_%s_%02d", zone.label, pedIndex),
				pedFolder,
				makePedestrianOutfit(pedIndex)
			)

			local rootCf = CFrame.new(px, groundY, pz) * CFrame.Angles(0, yaw, 0)
			appendHumanToBulk(rig, rootCf, 0, nil, bulkParts, bulkCFrames)

			table.insert(agents, {
				rig = rig,
				ax = c.ax,
				az = c.az,
				bx = c.bx,
				bz = c.bz,
				dirX = dirX,
				dirZ = dirZ,
				segLen = len,
				dist = startDist,
				forward = forward,
				speed = 5.4 + (pedIndex % 4) * 0.75,
				baseY = groundY,
				phase = pedIndex * 1.1,
				yaw = yaw,
				dodgeOffset = 0,
				activeNear = false,
			})
		end
	end

	if #bulkParts > 0 then
		workspace:BulkMoveTo(bulkParts, bulkCFrames, Enum.BulkMoveMode.FireCFrameChanged)
	end
	return agents
end

-- =========================================================================
-- 2. SYSTÈME DE COMMERÇANTS, VENDEUSES & ZÉMIDJANS INTERACTIFS (14 PNJ)
-- =========================================================================
type VendorSpec = {
	name: string,
	role: string,
	dialogue: string,
	cf: CFrame,
	outfit: OutfitConfig,
	propType: "fruits" | "kiosk_tray" | "wax_pile" | "none",
}

local function attachVendorUIAndPrompt(
	rig: HumanRig,
	spec: VendorSpec,
	agentRef: VendorAgent
): BillboardGui
	local headPart = rig.model:FindFirstChild("Head")
	local anchorPart = if headPart and headPart:IsA("BasePart") then headPart else rig.model.PrimaryPart :: BasePart

	-- Étiquette discrète nom + rôle (< 45 studs)
	local tag = Instance.new("BillboardGui")
	tag.Name = "VendorTag"
	tag.Adornee = anchorPart
	tag.Size = UDim2.fromOffset(180, 42)
	tag.StudsOffset = Vector3.new(0, 1.9, 0)
	tag.MaxDistance = 45
	tag.AlwaysOnTop = false
	tag.LightInfluence = 0.2
	tag.Parent = anchorPart

	local pill = Instance.new("Frame")
	pill.Size = UDim2.fromScale(1, 1)
	pill.BackgroundColor3 = Color3.fromRGB(15, 23, 42)
	pill.BackgroundTransparency = 0.22
	pill.BorderSizePixel = 0
	pill.Parent = tag

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 8)
	corner.Parent = pill

	local stroke = Instance.new("UIStroke")
	stroke.Color = Color3.fromRGB(250, 204, 21)
	stroke.Thickness = 1.2
	stroke.Transparency = 0.25
	stroke.Parent = pill

	local nameLbl = Instance.new("TextLabel")
	nameLbl.Size = UDim2.new(1, -10, 0.54, 0)
	nameLbl.Position = UDim2.fromOffset(5, 2)
	nameLbl.BackgroundTransparency = 1
	nameLbl.Text = spec.name
	nameLbl.TextColor3 = Color3.fromRGB(250, 204, 21)
	nameLbl.Font = Enum.Font.GothamBold
	nameLbl.TextScaled = true
	nameLbl.Parent = pill

	local roleLbl = Instance.new("TextLabel")
	roleLbl.Size = UDim2.new(1, -10, 0.4, 0)
	roleLbl.Position = UDim2.new(0, 5, 0.55, 0)
	roleLbl.BackgroundTransparency = 1
	roleLbl.Text = spec.role
	roleLbl.TextColor3 = Color3.fromRGB(241, 245, 249)
	roleLbl.Font = Enum.Font.GothamMedium
	roleLbl.TextScaled = true
	roleLbl.Parent = pill

	-- Bulle de dialogue stylée (affichée 5s après interaction)
	local bubble = Instance.new("BillboardGui")
	bubble.Name = "DialogueBubble"
	bubble.Adornee = anchorPart
	bubble.Size = UDim2.fromOffset(250, 74)
	bubble.StudsOffset = Vector3.new(0, 4.1, 0)
	bubble.MaxDistance = 72
	bubble.AlwaysOnTop = true
	bubble.Enabled = false
	bubble.Parent = anchorPart

	local card = Instance.new("Frame")
	card.Size = UDim2.fromScale(1, 1)
	card.BackgroundColor3 = Color3.fromRGB(255, 251, 235)
	card.BorderSizePixel = 0
	card.Parent = bubble

	local bCorner = Instance.new("UICorner")
	bCorner.CornerRadius = UDim.new(0, 12)
	bCorner.Parent = card

	local bStroke = Instance.new("UIStroke")
	bStroke.Color = Color3.fromRGB(217, 119, 6)
	bStroke.Thickness = 2
	bStroke.Parent = card

	local bHeader = Instance.new("TextLabel")
	bHeader.Size = UDim2.new(1, -16, 0, 18)
	bHeader.Position = UDim2.fromOffset(8, 5)
	bHeader.BackgroundTransparency = 1
	bHeader.Text = spec.name
	bHeader.TextXAlignment = Enum.TextXAlignment.Left
	bHeader.TextColor3 = Color3.fromRGB(180, 83, 9)
	bHeader.Font = Enum.Font.GothamBold
	bHeader.TextSize = 12
	bHeader.Parent = card

	local bText = Instance.new("TextLabel")
	bText.Size = UDim2.new(1, -16, 1, -26)
	bText.Position = UDim2.fromOffset(8, 22)
	bText.BackgroundTransparency = 1
	bText.Text = "« " .. spec.dialogue .. " »"
	bText.TextWrapped = true
	bText.TextXAlignment = Enum.TextXAlignment.Left
	bText.TextYAlignment = Enum.TextYAlignment.Top
	bText.TextColor3 = Color3.fromRGB(15, 23, 42)
	bText.Font = Enum.Font.GothamMedium
	bText.TextSize = 13
	bText.Parent = card

	-- ProximityPrompt natif compatible PC [E] / Xbox (X) / PS (□) / iPhone Tactile
	local promptTarget = rig.model.PrimaryPart :: BasePart
	local prompt = Instance.new("ProximityPrompt")
	prompt.Name = "TalkPrompt"
	prompt.ActionText = "Parler"
	prompt.ObjectText = spec.name .. " • " .. spec.role
	prompt.KeyboardKeyCode = Enum.KeyCode.E
	prompt.GamepadKeyCode = Enum.KeyCode.ButtonX
	prompt.HoldDuration = 0
	prompt.MaxActivationDistance = 14
	prompt.RequiresLineOfSight = false
	prompt.Parent = promptTarget

	prompt.Triggered:Connect(function()
		local now = os.clock()
		if now < agentRef.cooldownUntil then
			return
		end
		agentRef.cooldownUntil = now + 1.4
		agentRef.greetUntil = now + 2.6
		agentRef.bubbleSeq += 1
		local seq = agentRef.bubbleSeq
		bubble.Enabled = true

		task.delay(5.0, function()
			if agentRef.bubbleSeq == seq and bubble.Parent ~= nil then
				bubble.Enabled = false
			end
		end)
	end)

	return bubble
end

local function buildVendorProps(model: Model, baseCf: CFrame, propType: "fruits" | "kiosk_tray" | "wax_pile" | "none")
	if propType == "fruits" then
		-- Petite table en bois + mangues/ananas colorés devant la vendeuse
		makePart("FruitTable", Vector3.new(3.2, 1.5, 1.8), baseCf * CFrame.new(1.8, 0.75, -1.6), Color3.fromRGB(134, 96, 62), Enum.Material.Wood, model, false)
		makePart("Mangoes", Vector3.new(0.65, 0.65, 0.65), baseCf * CFrame.new(1.3, 1.8, -1.6), Color3.fromHex("#F59E0B"), Enum.Material.SmoothPlastic, model, false, Enum.PartType.Ball)
		makePart("Pineapples", Vector3.new(0.75, 0.9, 0.75), baseCf * CFrame.new(2.3, 1.9, -1.55), Color3.fromHex("#84CC16"), Enum.Material.SmoothPlastic, model, false)
	elseif propType == "wax_pile" then
		makePart("WaxTable", Vector3.new(3.0, 1.5, 1.8), baseCf * CFrame.new(-1.9, 0.75, -1.5), Color3.fromRGB(120, 82, 50), Enum.Material.Wood, model, false)
		makePart("WaxRoll1", Vector3.new(1.1, 0.45, 0.8), baseCf * CFrame.new(-2.2, 1.72, -1.5), Color3.fromHex("#059669"), Enum.Material.Fabric, model, false)
		makePart("WaxRoll2", Vector3.new(1.1, 0.45, 0.8), baseCf * CFrame.new(-1.4, 1.72, -1.5), Color3.fromHex("#EAB308"), Enum.Material.Fabric, model, false)
	elseif propType == "kiosk_tray" then
		makePart("MiniStool", Vector3.new(1.3, 1.1, 1.3), baseCf * CFrame.new(1.7, 0.55, 0.2), Color3.fromRGB(51, 65, 85), Enum.Material.Metal, model, false)
	end
end

local function buildVendors(vendorsFolder: Folder, landmarksById: { [string]: LandmarkEntry }): { VendorAgent }
	-- Repères exacts des 4 coins de Dékon (alignés avec DekonHeroBuilder)
	local nwCf = CFrame.new(-168, 0, -168) * CFrame.Angles(0, math.rad(135), 0)
	local neCf = CFrame.new(168, 0, -162) * CFrame.Angles(0, math.rad(-135), 0)
	local swCf = CFrame.new(-161, 0, 170) * CFrame.Angles(0, math.rad(45), 0)
	local seCf = CFrame.new(182, 0, 170) * CFrame.Angles(0, math.rad(-45), 0)

	local lmHotel = landmarksById["hotel_2_fevrier"]
	local lmMarche = landmarksById["grand_marche"]
	local lmGarage = landmarksById["garage_228"]
	local lmMaquis = landmarksById["maquis_mono"]

	local hotelCf = CFrame.new(if lmHotel then lmHotel.x else -3012.8, 0, if lmHotel then lmHotel.z else 2706.2)
		* CFrame.Angles(0, if lmHotel and lmHotel.rotationY then lmHotel.rotationY else -0.35, 0)
	local marcheCf = CFrame.new(if lmMarche then lmMarche.x else 1054.9, 0, if lmMarche then lmMarche.z else 3906.0)
		* CFrame.Angles(0, if lmMarche and lmMarche.rotationY then lmMarche.rotationY else 0.1, 0)
	local garageCf = CFrame.new(if lmGarage then lmGarage.x else -1773.1, 0, if lmGarage then lmGarage.z else 1312.8)
		* CFrame.Angles(0, if lmGarage and lmGarage.rotationY then lmGarage.rotationY else 0.2, 0)
	local maquisCf = CFrame.new(if lmMaquis then lmMaquis.x else -2548.0, 0, if lmMaquis then lmMaquis.z else 5841.5)
		* CFrame.Angles(0, if lmMaquis and lmMaquis.rotationY then lmMaquis.rotationY else -0.18, 0)

	local specs: { VendorSpec } = {
		-- 8 PNJ sur les 4 coins de Carrefour de Dékon (2 par coin)
		{
			name = "Maman Akossiwa",
			role = "Vendeuse de fruits • Dékon NW",
			dialogue = "Bonne arrivée mon fils ! Mangues et ananas bien frais de Lomé !",
			cf = nwCf * CFrame.new(13, 0.9, -37),
			outfit = {
				skin = SKIN_TONES[2],
				shirt = Color3.fromHex("#C2410C"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#059669"),
				hasZemVest = false,
				hairStyle = "foulard",
				headAccent = Color3.fromHex("#EAB308"),
				hasBackpack = false,
				hasBasin = true,
			},
			propType = "fruits",
		},
		{
			name = "Kofi",
			role = "Agent T-Money • Kiosque Dékon",
			dialogue = "Transfert rapide 24h/24 ! Fais des courses Zem pour remplir ton solde FCFA.",
			cf = nwCf * CFrame.new(-21, 0.9, -41),
			outfit = {
				skin = SKIN_TONES[1],
				shirt = Color3.fromHex("#EAB308"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[2],
				hasZemVest = false,
				hairStyle = "cap",
				headAccent = Color3.fromHex("#CA8A04"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "kiosk_tray",
		},
		{
			name = "Afi",
			role = "Boutique Tech Mobile • Dékon NE",
			dialogue = "Ici c'est le vrai Carrefour de Dékon, le cœur qui ne dort jamais !",
			cf = neCf * CFrame.new(15, 0.9, -37),
			outfit = {
				skin = SKIN_TONES[4],
				shirt = Color3.fromHex("#1D4ED8"),
				pants = PANTS_COLORS[2],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#EAB308"),
				hasZemVest = false,
				hairStyle = "braids",
				headAccent = Color3.fromHex("#1D4ED8"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},
		{
			name = "Edem",
			role = "Agent Flooz • Kiosque Dékon",
			dialogue = "Dépôt et retrait Flooz instantanés ! Toujours ouvert pour les chauffeurs TGOGO.",
			cf = neCf * CFrame.new(-21, 0.9, -41),
			outfit = {
				skin = SKIN_TONES[3],
				shirt = Color3.fromRGB(37, 99, 235),
				pants = PANTS_COLORS[3],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[4],
				hasZemVest = false,
				hairStyle = "afro",
				headAccent = Color3.fromRGB(37, 99, 235),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "kiosk_tray",
		},
		{
			name = "Kodjo",
			role = "Chef Zémidjan • Dékon SW",
			dialogue = "Prends ton Zem 125 et file vers l'Hôtel 2 Février, ça paye bien aujourd'hui !",
			cf = swCf * CFrame.new(-12, 0.9, -42),
			outfit = {
				skin = SKIN_TONES[5],
				shirt = Color3.fromHex("#FACC15"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[2],
				hasZemVest = true,
				hairStyle = "helmet",
				headAccent = Color3.fromHex("#FACC15"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},
		{
			name = "Tata Sena",
			role = "Alimentation Dékon • Coin SW",
			dialogue = "Eau fraîche, brochettes et beignets tout chauds avant de reprendre la route !",
			cf = swCf * CFrame.new(14, 0.9, -37),
			outfit = {
				skin = SKIN_TONES[2],
				shirt = Color3.fromHex("#059669"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#C2410C"),
				hasZemVest = false,
				hairStyle = "foulard",
				headAccent = Color3.fromHex("#C2410C"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "fruits",
		},
		{
			name = "Dédé",
			role = "Boutique Wax • Dékon SE",
			dialogue = "Des motifs wax uniques à Lomé ! Passe aussi faire un tour à Assigamé.",
			cf = seCf * CFrame.new(-12, 0.9, -37),
			outfit = {
				skin = SKIN_TONES[4],
				shirt = Color3.fromHex("#BE123C"),
				pants = PANTS_COLORS[2],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#3730A3"),
				hasZemVest = false,
				hairStyle = "foulard",
				headAccent = Color3.fromHex("#3730A3"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "wax_pile",
		},
		{
			name = "Koffi-Jean",
			role = "Change & Taxi • Dékon SE",
			dialogue = "Un taxi jaune vers le Palais de Lomé ou le Boulevard du Mono ? C'est par ici !",
			cf = seCf * CFrame.new(16, 0.9, -40),
			outfit = {
				skin = SKIN_TONES[1],
				shirt = Color3.fromRGB(248, 250, 252),
				pants = PANTS_COLORS[3],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[1],
				hasZemVest = false,
				hairStyle = "cap",
				headAccent = Color3.fromRGB(30, 41, 59),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "kiosk_tray",
		},

		-- 2 PNJ au Grand Marché Assigamé
		{
			name = "Maman Adjovi",
			role = "Grand Marché Assigamé",
			dialogue = "Bienvenue à Assigamé ! Les plus beaux pagnes wax de toute l'Afrique de l'Ouest.",
			cf = marcheCf * CFrame.new(-8, 1.0, -34),
			outfit = {
				skin = SKIN_TONES[3],
				shirt = Color3.fromHex("#D97706"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#059669"),
				hasZemVest = false,
				hairStyle = "foulard",
				headAccent = Color3.fromHex("#059669"),
				hasBackpack = false,
				hasBasin = true,
			},
			propType = "wax_pile",
		},
		{
			name = "Maman Ablavi",
			role = "Épices & Fruits • Assigamé",
			dialogue = "Piment rouge, gingembre et ananas sucré : tout Assigamé sent bon le Togo !",
			cf = marcheCf * CFrame.new(20, 1.0, -37),
			outfit = {
				skin = SKIN_TONES[2],
				shirt = Color3.fromHex("#0F766E"),
				pants = PANTS_COLORS[2],
				hasWaxSkirt = true,
				waxColor = Color3.fromHex("#C2410C"),
				hasZemVest = false,
				hairStyle = "braids",
				headAccent = Color3.fromHex("#C2410C"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "fruits",
		},

		-- 2 PNJ au Parvis Hôtel 2 Février
		{
			name = "Réceptionniste VIP",
			role = "Hôtel 2 Février",
			dialogue = "Bienvenue au 2 Février, 36 étages au-dessus de Lomé !",
			cf = hotelCf * CFrame.new(-10, 1.2, -62),
			outfit = {
				skin = SKIN_TONES[1],
				shirt = Color3.fromRGB(15, 23, 42),
				pants = PANTS_COLORS[3],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[2],
				hasZemVest = false,
				hairStyle = "afro",
				headAccent = Color3.fromHex("#EAB308"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},
		{
			name = "Moussa",
			role = "Chauffeur VIP • Hôtel 2 Février",
			dialogue = "Course premium vers la Place de l'Indépendance ou la Plage du Mono prête !",
			cf = hotelCf * CFrame.new(24, 1.2, -70),
			outfit = {
				skin = SKIN_TONES[5],
				shirt = Color3.fromRGB(248, 250, 252),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[4],
				hasZemVest = false,
				hairStyle = "cap",
				headAccent = Color3.fromRGB(15, 23, 42),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},

		-- 1 PNJ au Garage 228 Moto Lab
		{
			name = "Tonton Yao",
			role = "Mécanicien • Garage 228",
			dialogue = "Passe au Garage 228 quand tu as assez de FCFA pour débloquer le Prado VIP !",
			cf = garageCf * CFrame.new(-14, 0.8, -22),
			outfit = {
				skin = SKIN_TONES[4],
				shirt = Color3.fromHex("#B91C1C"),
				pants = PANTS_COLORS[1],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[3],
				hasZemVest = false,
				hairStyle = "cap",
				headAccent = Color3.fromHex("#B91C1C"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},

		-- 1 PNJ au Maquis Plage du Mono
		{
			name = "DJ Komlan",
			role = "Maquis Plage du Mono",
			dialogue = "Le vent de l'océan, les grillades et la bonne musique, c'est ici !",
			cf = maquisCf * CFrame.new(12, 1.2, -24),
			outfit = {
				skin = SKIN_TONES[2],
				shirt = Color3.fromHex("#059669"),
				pants = PANTS_COLORS[4],
				hasWaxSkirt = false,
				waxColor = WAX_COLORS[2],
				hasZemVest = false,
				hairStyle = "afro",
				headAccent = Color3.fromHex("#FACC15"),
				hasBackpack = false,
				hasBasin = false,
			},
			propType = "none",
		},
	}

	local agents: { VendorAgent } = {}
	local bulkParts: { BasePart } = {}
	local bulkCFrames: { CFrame } = {}

	for idx, spec in ipairs(specs) do
		-- Ajuste la hauteur Y exactement sur le parvis/trottoir réel
		local pos = spec.cf.Position
		local exactY = sampleGroundY(pos.X, pos.Z, pos.Y)
		local groundedCf = CFrame.new(pos.X, exactY, pos.Z) * (spec.cf - pos)

		local rig = createHumanRig(string.format("Vendor_%02d_%s", idx, spec.name:gsub("%s+", "")), vendorsFolder, spec.outfit)
		buildVendorProps(rig.model, groundedCf, spec.propType)

		local agent: VendorAgent = {
			rig = rig,
			baseCf = groundedCf,
			seed = idx * 1.37,
			greetUntil = 0,
			cooldownUntil = 0,
			bubbleGui = nil :: any,
			bubbleSeq = 0,
			activeNear = false,
		}
		agent.bubbleGui = attachVendorUIAndPrompt(rig, spec, agent)
		appendHumanToBulk(rig, groundedCf, 0, nil, bulkParts, bulkCFrames)
		table.insert(agents, agent)
	end

	if #bulkParts > 0 then
		workspace:BulkMoveTo(bulkParts, bulkCFrames, Enum.BulkMoveMode.FireCFrameChanged)
	end
	return agents
end

-- =========================================================================
-- 3. SYSTÈME DE TRAFIC ROUTIER PNJ (22 VÉHICULES SUR ROUTES OSM)
-- =========================================================================
local function buildRoadGraph(roadsData: { RoadEntry }): ({ RoadEdge }, { { number } })
	local edges: { RoadEdge } = {}
	local nodeCoords: { Point2D } = {}
	local nodeGrid: { [string]: { number } } = {}
	local outEdges: { { number } } = {}

	local function getOrCreateNode(x: number, z: number): number
		local gx = math.floor(x / 6)
		local gz = math.floor(z / 6)
		for ox = -1, 1 do
			for oz = -1, 1 do
				local key = tostring(gx + ox) .. ":" .. tostring(gz + oz)
				local bucket = nodeGrid[key]
				if bucket then
					for _, nid in ipairs(bucket) do
						local p = nodeCoords[nid]
						local dx = p.x - x
						local dz = p.z - z
						if dx * dx + dz * dz <= 36 then -- <= 6 studs
							return nid
						end
					end
				end
			end
		end
		local newId = #nodeCoords + 1
		nodeCoords[newId] = { x = x, z = z }
		outEdges[newId] = {}
		local key = tostring(gx) .. ":" .. tostring(gz)
		local bucket = nodeGrid[key]
		if not bucket then
			bucket = {}
			nodeGrid[key] = bucket
		end
		table.insert(bucket, newId)
		return newId
	end

	local function addDirectedEdge(
		name: string,
		kind: string,
		width: number,
		pts: { Point2D },
		startNode: number,
		endNode: number
	): number
		local segLengths: { number } = {}
		local totalLen = 0
		for i = 1, #pts - 1 do
			local dx = pts[i + 1].x - pts[i].x
			local dz = pts[i + 1].z - pts[i].z
			local l = math.sqrt(dx * dx + dz * dz)
			segLengths[i] = l
			totalLen += l
		end
		if totalLen < 4 then
			return 0
		end
		local id = #edges + 1
		edges[id] = {
			id = id,
			name = name,
			kind = kind,
			width = width,
			points = pts,
			segLengths = segLengths,
			totalLength = totalLen,
			startNode = startNode,
			endNode = endNode,
			reverseEdgeId = 0,
		}
		table.insert(outEdges[startNode], id)
		return id
	end

	for _, road in ipairs(roadsData) do
		local kind = road.kind or "residential"
		if kind ~= "primary" and kind ~= "secondary" and kind ~= "trunk" then
			continue
		end
		local pts = road.points
		if not pts or #pts < 2 then
			continue
		end
		local width = math.clamp(road.width or 35, 16, 64)
		local name = road.name or "Artère de Lomé"

		local nStart = getOrCreateNode(pts[1].x, pts[1].z)
		local nEnd = getOrCreateNode(pts[#pts].x, pts[#pts].z)
		local fwdId = addDirectedEdge(name, kind, width, pts, nStart, nEnd)

		local revPts: { Point2D } = {}
		for i = #pts, 1, -1 do
			table.insert(revPts, pts[i])
		end
		local revId = addDirectedEdge(name, kind, width, revPts, nEnd, nStart)

		if fwdId > 0 and revId > 0 then
			edges[fwdId].reverseEdgeId = revId
			edges[revId].reverseEdgeId = fwdId
		end
	end

	return edges, outEdges
end

local function sampleEdgeTransform(edge: RoadEdge, dist: number): (number, number, number, number, number)
	local d = math.clamp(dist, 0, edge.totalLength)
	local acc = 0
	local segIdx = 1
	local localD = d
	for i, segLen in ipairs(edge.segLengths) do
		if acc + segLen >= d or i == #edge.segLengths then
			segIdx = i
			localD = d - acc
			break
		end
		acc += segLen
	end

	local a = edge.points[segIdx]
	local b = edge.points[segIdx + 1]
	local segLen = math.max(1e-4, edge.segLengths[segIdx])
	local t = math.clamp(localD / segLen, 0, 1)

	local cx = a.x + (b.x - a.x) * t
	local cz = a.z + (b.z - a.z) * t
	local fwdX = (b.x - a.x) / segLen
	local fwdZ = (b.z - a.z) / segLen

	-- Rouler à droite : en repère Roblox XZ, Right = (-fwdZ, fwdX)
	local rightX = -fwdZ
	local rightZ = fwdX
	local laneOffset = edge.width * 0.24

	return cx + rightX * laneOffset, cz + rightZ * laneOffset, fwdX, fwdZ, edge.width
end

local function pickNextEdge(currentEdge: RoadEdge, edges: { RoadEdge }, outEdges: { { number } }): number
	local candidates = outEdges[currentEdge.endNode]
	if not candidates or #candidates == 0 then
		return currentEdge.reverseEdgeId > 0 and currentEdge.reverseEdgeId or currentEdge.id
	end

	local pA = currentEdge.points[#currentEdge.points - 1]
	local pB = currentEdge.points[#currentEdge.points]
	local prevDx = pB.x - pA.x
	local prevDz = pB.z - pA.z
	local prevLen = math.max(1e-4, math.sqrt(prevDx * prevDx + prevDz * prevDz))
	prevDx /= prevLen
	prevDz /= prevLen

	local bestId = 0
	local bestScore = -999
	for _, nextId in ipairs(candidates) do
		if nextId == currentEdge.reverseEdgeId then
			continue
		end
		local ne = edges[nextId]
		local npA = ne.points[1]
		local npB = ne.points[2]
		local ndx = npB.x - npA.x
		local ndz = npB.z - npA.z
		local nlen = math.max(1e-4, math.sqrt(ndx * ndx + ndz * ndz))
		local dot = prevDx * (ndx / nlen) + prevDz * (ndz / nlen)
		if dot > -0.25 then
			local sameNameBonus = if ne.name == currentEdge.name then 0.35 else 0
			local score = dot + sameNameBonus + (ne.totalLength > 120 and 0.15 or 0)
			if score > bestScore then
				bestScore = score
				bestId = nextId
			end
		end
	end

	if bestId > 0 then
		return bestId
	end
	return if currentEdge.reverseEdgeId > 0 then currentEdge.reverseEdgeId else currentEdge.id
end

local function addVehicleWheel(model: Model, name: string, pos: Vector3, radius: number, width: number)
	makePart(
		name,
		Vector3.new(width, radius * 2, radius * 2),
		CFrame.new(pos) * CFrame.Angles(0, 0, math.pi * 0.5),
		Color3.fromRGB(24, 24, 27),
		Enum.Material.SmoothPlastic,
		model,
		false,
		Enum.PartType.Cylinder
	)
	makePart(
		name .. "Rim",
		Vector3.new(width + 0.08, radius * 1.1, radius * 1.1),
		CFrame.new(pos) * CFrame.Angles(0, 0, math.pi * 0.5),
		Color3.fromRGB(203, 213, 225),
		Enum.Material.Metal,
		model,
		false,
		Enum.PartType.Cylinder
	)
end

local function addHeadlightPair(
	model: Model,
	leftPos: Vector3,
	rightPos: Vector3,
	size: Vector3,
	headlightsOut: { Part },
	spotsOut: { SpotLight }
)
	for idx, pos in ipairs({ leftPos, rightPos }) do
		local lamp = makePart(
			"Headlight_" .. idx,
			size,
			CFrame.new(pos),
			Color3.fromRGB(254, 249, 195),
			Enum.Material.SmoothPlastic,
			model,
			false
		)
		local spot = Instance.new("SpotLight")
		spot.Face = Enum.NormalId.Front
		spot.Range = 52
		spot.Angle = 62
		spot.Brightness = 2.6
		spot.Color = Color3.fromRGB(254, 243, 199)
		spot.Enabled = false
		spot.Parent = lamp
		table.insert(headlightsOut, lamp)
		table.insert(spotsOut, spot)
	end
end

local function createVehicleModel(
	name: string,
	kind: VehicleKind,
	variantIdx: number,
	parent: Instance
): (Model, { Part }, { SpotLight })
	local headlights: { Part } = {}
	local spotLights: { SpotLight } = {}

	-- Modèles Photo-to-3D PBR haute fidélité pour Taxis, Minibus et Zems de Lomé
	local photoAsset: string? = nil
	local targetLen = 13.8
	if kind == "taxi" then
		photoAsset = "YellowTaxi"
		targetLen = 13.8
	elseif kind == "minibus" then
		photoAsset = "LomeMinibus"
		targetLen = 16.0
	elseif kind == "zem" then
		photoAsset = "Zem125"
		targetLen = 6.2
	end

	if photoAsset and Photo3DUtil.HasAsset(photoAsset) then
		local pModel, pSz = Photo3DUtil.BuildAnchoredMobileModel(photoAsset, name, parent, targetLen, 0, true)
		if pModel and pSz then
			local halfZ = pSz.Z * 0.48
			local halfX = pSz.X * 0.34
			if kind == "zem" then
				-- Chauffeur Zémidjan en gilet jaune assis sur la moto PBR
				local skin = SKIN_TONES[(variantIdx % #SKIN_TONES) + 1]
				makePart("RiderTorso", Vector3.new(1.55, 1.8, 0.85), CFrame.new(0, 3.65, 0.55) * CFrame.Angles(math.rad(-14), 0, 0), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderVestBand", Vector3.new(1.6, 0.24, 0.9), CFrame.new(0, 3.55, 0.55) * CFrame.Angles(math.rad(-14), 0, 0), Color3.fromRGB(226, 232, 240), Enum.Material.Neon, pModel, false)
				makePart("RiderHead", Vector3.new(1.0, 1.0, 1.0), CFrame.new(0, 4.95, 0.35), skin, Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderHelmet", Vector3.new(1.22, 0.84, 1.24), CFrame.new(0, 5.22, 0.35), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderArmL", Vector3.new(0.54, 1.65, 0.54), CFrame.new(-0.92, 3.55, -0.45) * CFrame.Angles(math.rad(-56), 0, 0), skin, Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderArmR", Vector3.new(0.54, 1.65, 0.54), CFrame.new(0.92, 3.55, -0.45) * CFrame.Angles(math.rad(-56), 0, 0), skin, Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderLegL", Vector3.new(0.64, 1.7, 0.68), CFrame.new(-0.76, 2.15, 0.45) * CFrame.Angles(math.rad(16), 0, 0), Color3.fromRGB(30, 41, 59), Enum.Material.SmoothPlastic, pModel, false)
				makePart("RiderLegR", Vector3.new(0.64, 1.7, 0.68), CFrame.new(0.76, 2.15, 0.45) * CFrame.Angles(math.rad(16), 0, 0), Color3.fromRGB(30, 41, 59), Enum.Material.SmoothPlastic, pModel, false)

				local lamp = makePart("Headlight", Vector3.new(0.5, 0.5, 0.25), CFrame.new(0, 2.8, -halfZ), Color3.fromRGB(254, 249, 195), Enum.Material.SmoothPlastic, pModel, false)
				lamp.Transparency = 1
				local spot = Instance.new("SpotLight")
				spot.Face = Enum.NormalId.Front
				spot.Range = 52
				spot.Angle = 62
				spot.Brightness = 2.6
				spot.Color = Color3.fromRGB(254, 243, 199)
				spot.Enabled = false
				spot.Parent = lamp
				table.insert(headlights, lamp)
				table.insert(spotLights, spot)
			else
				addHeadlightPair(
					pModel,
					Vector3.new(-halfX, 2.1, -halfZ),
					Vector3.new(halfX, 2.1, -halfZ),
					Vector3.new(0.8, 0.5, 0.2),
					headlights,
					spotLights
				)
				for _, hl in ipairs(headlights) do
					hl.Transparency = 1
				end
			end
			return pModel, headlights, spotLights
		end
	end

	local model = Instance.new("Model")
	model.Name = name
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	if kind == "taxi" then
		-- Taxi Jaune Lomé (#EAB308) + damier latéral + panneau TAXI + 4 roues
		local taxiYellow = Color3.fromHex("#EAB308")
		local chassis = makePart("Chassis", Vector3.new(6.8, 2.0, 13.8), CFrame.new(0, 1.9, 0), taxiYellow, Enum.Material.SmoothPlastic, model, true)
		model.PrimaryPart = chassis

		makePart("Cabin", Vector3.new(6.2, 1.75, 6.8), CFrame.new(0, 3.7, 0.4), taxiYellow, Enum.Material.SmoothPlastic, model, false)
		makePart("Windshield", Vector3.new(5.8, 1.45, 7.0), CFrame.new(0, 3.7, 0.4), Color3.fromRGB(30, 41, 59), Enum.Material.Glass, model, false)
		makePart("FrontGrille", Vector3.new(4.6, 0.85, 0.3), CFrame.new(0, 1.85, -6.95), Color3.fromRGB(30, 41, 59), Enum.Material.Metal, model, false)

		-- Damier noir/blanc sur les flancs gauche & droit
		for _, sideX in ipairs({ -3.45, 3.45 }) do
			for c = 0, 5 do
				local zOff = -3.0 + c * 1.15
				local isBlack = (c % 2 == 0)
				makePart(
					"CheckerTop",
					Vector3.new(0.14, 0.42, 1.15),
					CFrame.new(sideX, 2.25, zOff),
					if isBlack then Color3.fromRGB(15, 23, 42) else Color3.new(1, 1, 1),
					Enum.Material.SmoothPlastic,
					model,
					false
				)
				makePart(
					"CheckerBot",
					Vector3.new(0.14, 0.42, 1.15),
					CFrame.new(sideX, 1.83, zOff),
					if isBlack then Color3.new(1, 1, 1) else Color3.fromRGB(15, 23, 42),
					Enum.Material.SmoothPlastic,
					model,
					false
				)
			end
		end

		-- Panneau lumineux TAXI sur le toit
		local taxiSign = makePart("TaxiSign", Vector3.new(2.6, 0.75, 1.1), CFrame.new(0, 4.95, 0.2), Color3.fromRGB(254, 240, 138), Enum.Material.Neon, model, false)
		for _, face in ipairs({ Enum.NormalId.Front, Enum.NormalId.Back }) do
			local sg = Instance.new("SurfaceGui")
			sg.Face = face
			sg.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
			sg.PixelsPerStud = 36
			sg.Parent = taxiSign
			local lbl = Instance.new("TextLabel")
			lbl.Size = UDim2.fromScale(1, 1)
			lbl.BackgroundTransparency = 1
			lbl.Text = "TAXI"
			lbl.TextColor3 = Color3.fromRGB(15, 23, 42)
			lbl.Font = Enum.Font.GothamBlack
			lbl.TextScaled = true
			lbl.Parent = sg
		end

		for _, xW in ipairs({ -3.2, 3.2 }) do
			for _, zW in ipairs({ -4.3, 4.3 }) do
				addVehicleWheel(model, "Wheel", Vector3.new(xW, 1.1, zW), 1.1, 0.85)
			end
		end
		addHeadlightPair(model, Vector3.new(-2.3, 2.0, -6.92), Vector3.new(2.3, 2.0, -6.92), Vector3.new(1.1, 0.65, 0.25), headlights, spotLights)
		makePart("Taillights", Vector3.new(5.6, 0.5, 0.22), CFrame.new(0, 2.1, 6.92), Color3.fromRGB(220, 38, 38), Enum.Material.Neon, model, false)
	elseif kind == "minibus" then
		-- Minibus Blanc Sotral / Gbaka (#F1F5F9) + bande verte/jaune + galerie toit
		local vanWhite = Color3.fromHex("#F1F5F9")
		local chassis = makePart("Chassis", Vector3.new(7.4, 3.4, 16.2), CFrame.new(0, 2.7, 0), vanWhite, Enum.Material.SmoothPlastic, model, true)
		model.PrimaryPart = chassis

		-- Bande verte & jaune Lomé
		makePart("StripeGreen", Vector3.new(7.52, 0.55, 16.0), CFrame.new(0, 2.0, 0), Color3.fromHex("#15803D"), Enum.Material.SmoothPlastic, model, false)
		makePart("StripeYellow", Vector3.new(7.52, 0.35, 16.0), CFrame.new(0, 2.45, 0), Color3.fromHex("#EAB308"), Enum.Material.SmoothPlastic, model, false)

		-- Vitres teintées
		makePart("SideWindows", Vector3.new(7.48, 1.35, 13.6), CFrame.new(0, 3.55, 0.5), Color3.fromRGB(30, 41, 59), Enum.Material.Glass, model, false)
		makePart("FrontWindshield", Vector3.new(6.6, 1.45, 0.3), CFrame.new(0, 3.6, -8.05), Color3.fromRGB(30, 41, 59), Enum.Material.Glass, model, false)

		-- Galerie de toit + colis
		makePart("RoofRack", Vector3.new(6.4, 0.28, 12.2), CFrame.new(0, 4.55, 0.4), Color3.fromRGB(100, 116, 139), Enum.Material.Metal, model, false)
		makePart("LuggageA", Vector3.new(3.2, 1.0, 2.8), CFrame.new(-1.0, 5.15, -1.6), Color3.fromHex("#B45309"), Enum.Material.Fabric, model, false)
		makePart("LuggageB", Vector3.new(2.8, 0.85, 3.4), CFrame.new(1.2, 5.08, 2.2), Color3.fromHex("#1D4ED8"), Enum.Material.Fabric, model, false)

		for _, xW in ipairs({ -3.5, 3.5 }) do
			for _, zW in ipairs({ -5.2, 5.2 }) do
				addVehicleWheel(model, "Wheel", Vector3.new(xW, 1.25, zW), 1.25, 0.95)
			end
		end
		addHeadlightPair(model, Vector3.new(-2.5, 1.85, -8.12), Vector3.new(2.5, 1.85, -8.12), Vector3.new(1.15, 0.7, 0.25), headlights, spotLights)
		makePart("Taillights", Vector3.new(6.2, 0.55, 0.22), CFrame.new(0, 1.9, 8.12), Color3.fromRGB(220, 38, 38), Enum.Material.Neon, model, false)
	elseif kind == "zem" then
		-- Moto Zem PNJ avec chauffeur en gilet jaune assis dessus !
		local zemYellow = Color3.fromHex("#EAB308")
		local chassis = makePart("Chassis", Vector3.new(2.0, 1.6, 6.2), CFrame.new(0, 1.55, 0), zemYellow, Enum.Material.SmoothPlastic, model, true)
		model.PrimaryPart = chassis

		-- Roues moto
		addVehicleWheel(model, "FrontWheel", Vector3.new(0, 1.0, -2.35), 1.0, 0.5)
		addVehicleWheel(model, "RearWheel", Vector3.new(0, 1.0, 2.25), 1.0, 0.55)

		-- Fourche, réservoir, selle, guidon
		makePart("Fork", Vector3.new(0.45, 2.1, 0.45), CFrame.new(0, 1.95, -2.1) * CFrame.Angles(math.rad(-18), 0, 0), Color3.fromRGB(148, 163, 184), Enum.Material.Metal, model, false)
		makePart("Handlebar", Vector3.new(2.5, 0.24, 0.24), CFrame.new(0, 2.95, -1.75), Color3.fromRGB(30, 41, 59), Enum.Material.Metal, model, false)
		makePart("FuelTank", Vector3.new(1.3, 0.85, 1.7), CFrame.new(0, 2.5, -0.7), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, model, false)
		makePart("Seat", Vector3.new(1.2, 0.45, 2.6), CFrame.new(0, 2.35, 1.05), Color3.fromRGB(24, 24, 27), Enum.Material.SmoothPlastic, model, false)

		-- Chauffeur PNJ assis sur la moto (gilet jaune + casque)
		local skin = SKIN_TONES[(variantIdx % #SKIN_TONES) + 1]
		makePart("RiderTorso", Vector3.new(1.65, 1.85, 0.9), CFrame.new(0, 3.55, 0.65) * CFrame.Angles(math.rad(-14), 0, 0), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, model, false)
		makePart("RiderVestBand", Vector3.new(1.7, 0.24, 0.95), CFrame.new(0, 3.45, 0.65) * CFrame.Angles(math.rad(-14), 0, 0), Color3.fromRGB(226, 232, 240), Enum.Material.Neon, model, false)
		makePart("RiderHead", Vector3.new(1.05, 1.05, 1.05), CFrame.new(0, 4.9, 0.42), skin, Enum.Material.SmoothPlastic, model, false)
		makePart("RiderHelmet", Vector3.new(1.28, 0.88, 1.3), CFrame.new(0, 5.18, 0.42), Color3.fromHex("#FACC15"), Enum.Material.SmoothPlastic, model, false)
		makePart("RiderArmL", Vector3.new(0.58, 1.7, 0.58), CFrame.new(-0.98, 3.45, -0.45) * CFrame.Angles(math.rad(-58), 0, 0), skin, Enum.Material.SmoothPlastic, model, false)
		makePart("RiderArmR", Vector3.new(0.58, 1.7, 0.58), CFrame.new(0.98, 3.45, -0.45) * CFrame.Angles(math.rad(-58), 0, 0), skin, Enum.Material.SmoothPlastic, model, false)
		makePart("RiderLegL", Vector3.new(0.68, 1.75, 0.72), CFrame.new(-0.82, 2.05, 0.55) * CFrame.Angles(math.rad(18), 0, 0), Color3.fromRGB(30, 41, 59), Enum.Material.SmoothPlastic, model, false)
		makePart("RiderLegR", Vector3.new(0.68, 1.75, 0.72), CFrame.new(0.82, 2.05, 0.55) * CFrame.Angles(math.rad(18), 0, 0), Color3.fromRGB(30, 41, 59), Enum.Material.SmoothPlastic, model, false)

		local lamp = makePart("Headlight", Vector3.new(0.7, 0.65, 0.35), CFrame.new(0, 2.55, -2.5), Color3.fromRGB(254, 249, 195), Enum.Material.SmoothPlastic, model, false)
		local spot = Instance.new("SpotLight")
		spot.Face = Enum.NormalId.Front
		spot.Range = 52
		spot.Angle = 62
		spot.Brightness = 2.6
		spot.Color = Color3.fromRGB(254, 243, 199)
		spot.Enabled = false
		spot.Parent = lamp
		table.insert(headlights, lamp)
		table.insert(spotLights, spot)
		makePart("Taillight", Vector3.new(0.8, 0.4, 0.2), CFrame.new(0, 2.15, 2.95), Color3.fromRGB(220, 38, 38), Enum.Material.Neon, model, false)
	else
		-- Prado / Berline VIP (gris ardoise / bleu nuit)
		local suvColor = if variantIdx % 2 == 0 then Color3.fromHex("#334155") else Color3.fromHex("#1E3A5F")
		local chassis = makePart("Chassis", Vector3.new(7.4, 2.4, 15.0), CFrame.new(0, 2.25, 0), suvColor, Enum.Material.SmoothPlastic, model, true)
		model.PrimaryPart = chassis

		makePart("Cabin", Vector3.new(6.8, 2.0, 9.0), CFrame.new(0, 4.3, 1.0), suvColor, Enum.Material.SmoothPlastic, model, false)
		makePart("Glass", Vector3.new(6.9, 1.55, 8.2), CFrame.new(0, 4.3, 1.0), Color3.fromRGB(15, 23, 42), Enum.Material.Glass, model, false)
		makePart("ChromeGrille", Vector3.new(5.2, 1.1, 0.3), CFrame.new(0, 2.2, -7.52), Color3.fromRGB(203, 213, 225), Enum.Material.Metal, model, false)
		makePart("RoofRailL", Vector3.new(0.28, 0.28, 7.6), CFrame.new(-2.8, 5.42, 1.1), Color3.fromRGB(203, 213, 225), Enum.Material.Metal, model, false)
		makePart("RoofRailR", Vector3.new(0.28, 0.28, 7.6), CFrame.new(2.8, 5.42, 1.1), Color3.fromRGB(203, 213, 225), Enum.Material.Metal, model, false)

		for _, xW in ipairs({ -3.5, 3.5 }) do
			for _, zW in ipairs({ -4.7, 4.7 }) do
				addVehicleWheel(model, "Wheel", Vector3.new(xW, 1.28, zW), 1.28, 1.0)
			end
		end
		addHeadlightPair(model, Vector3.new(-2.6, 2.35, -7.52), Vector3.new(2.6, 2.35, -7.52), Vector3.new(1.25, 0.65, 0.25), headlights, spotLights)
		makePart("Taillights", Vector3.new(6.2, 0.55, 0.22), CFrame.new(0, 2.5, 7.52), Color3.fromRGB(220, 38, 38), Enum.Material.Neon, model, false)
	end

	if model.PrimaryPart then
		model.PrimaryPart.PivotOffset = CFrame.new(0, -model.PrimaryPart.Position.Y, 0)
	end
	return model, headlights, spotLights
end

local function buildAiTraffic(trafficFolder: Folder, edges: { RoadEdge }): { VehicleAgent }
	if #edges == 0 then
		warn("[CityLifeSystem] Aucune route primary/secondary pour le trafic IA.")
		return {}
	end

	-- Classe les arêtes prioritaires (Boulevard du 13 Janvier, Avenue de la Libération, Dékon, Grand Marché, 2 Février)
	local priorityEdges: { number } = {}
	local secondaryEdges: { number } = {}
	for _, e in ipairs(edges) do
		if e.totalLength < 45 then
			continue
		end
		local n = e.name
		local isHero = (
			n:find("13 Janvier", 1, true) ~= nil
			or n:find("Libérat", 1, true) ~= nil
			or n:find("République", 1, true) ~= nil
			or n:find("Mitterrand", 1, true) ~= nil
			or n:find("Calais", 1, true) ~= nil
			or n:find("Pompidou", 1, true) ~= nil
		)
		if isHero then
			table.insert(priorityEdges, e.id)
		else
			table.insert(secondaryEdges, e.id)
		end
	end
	if #priorityEdges == 0 then
		for _, e in ipairs(edges) do
			table.insert(priorityEdges, e.id)
		end
	end

	-- 22 véhicules exacts : 10 Taxis Jaunes, 5 Minibus Blancs, 5 Motos Zem, 2 Prado/Berlines
	local fleetSpecs: { { kind: VehicleKind, maxSpeed: number } } = {}
	for _ = 1, 10 do
		table.insert(fleetSpecs, { kind = "taxi", maxSpeed = 34 })
	end
	for _ = 1, 5 do
		table.insert(fleetSpecs, { kind = "minibus", maxSpeed = 28 })
	end
	for _ = 1, 5 do
		table.insert(fleetSpecs, { kind = "zem", maxSpeed = 38 })
	end
	for _ = 1, 2 do
		table.insert(fleetSpecs, { kind = "suv", maxSpeed = 36 })
	end

	local agents: { VehicleAgent } = {}
	for idx, spec in ipairs(fleetSpecs) do
		local pool = if idx <= 17 or #secondaryEdges == 0 then priorityEdges else secondaryEdges
		local edgeId = pool[((idx * 3 - 1) % #pool) + 1]
		local edge = edges[edgeId]
		local startDist = ((idx * 0.37) % 0.85 + 0.05) * edge.totalLength
		local px, pz, fwdX, fwdZ = sampleEdgeTransform(edge, startDist)
		local roadY = math.clamp(sampleGroundY(px, pz, 0.16), 0.0, 0.22)

		local model, headlights, spotLights = createVehicleModel(
			string.format("AI_%s_%02d", spec.kind:upper(), idx),
			spec.kind,
			idx,
			trafficFolder
		)
		local cf = safeLookAt(Vector3.new(px, roadY, pz), Vector3.new(px + fwdX * 10, roadY, pz + fwdZ * 10))
		model:PivotTo(cf)

		table.insert(agents, {
			model = model,
			kind = spec.kind,
			edgeId = edgeId,
			dist = startDist,
			speed = spec.maxSpeed * 0.75,
			maxSpeed = spec.maxSpeed,
			posX = px,
			posZ = pz,
			fwdX = fwdX,
			fwdZ = fwdZ,
			baseY = roadY,
			headlights = headlights,
			spotLights = spotLights,
			activeNear = false,
		})
	end

	return agents
end

-- =========================================================================
-- SYNCHRONISATION FEUX DE DÉKON & PHARES NOCTURNES
-- =========================================================================
local function getDekonTrafficLightState(): ("green" | "orange" | "red", "green" | "orange" | "red")
	local attrNS = workspace:GetAttribute("DekonLightNS")
	if typeof(attrNS) == "string" then
		local ns = attrNS:lower()
		if ns == "green" or ns == "orange" or ns == "red" then
			local attrEW = workspace:GetAttribute("DekonLightEW")
			if typeof(attrEW) == "string" then
				local ew = attrEW:lower()
				if ew == "green" or ew == "orange" or ew == "red" then
					return ns :: "green" | "orange" | "red", ew :: "green" | "orange" | "red"
				end
			end
			if ns == "green" or ns == "orange" then
				return ns :: "green" | "orange", "red"
			else
				return "red", "green"
			end
		end
	elseif typeof(attrNS) == "boolean" then
		if attrNS then
			return "green", "red"
		else
			return "red", "green"
		end
	end

	-- Cycle déterministe standard 20 s : [0..8) N/S vert, [8..10) N/S orange, [10..18) E/O vert, [18..20) E/O orange
	local t = os.clock() % 20
	if t < 8 then
		return "green", "red"
	elseif t < 10 then
		return "orange", "red"
	elseif t < 18 then
		return "red", "green"
	else
		return "red", "orange"
	end
end

-- =========================================================================
-- INITIALISATION & BOUCLE UNIQUE HEARTBEAT (< 1.5 ms SERVEUR)
-- =========================================================================
local function initCityLife()
	waitForWorldReady()
	refreshGroundRayFilter()

	local lomeData = ReplicatedStorage:WaitForChild("LomeData", 10)
	local roadsData: { RoadEntry } = safeRequire(lomeData, "RoadsData") or {}
	local landmarksData: { LandmarkEntry } = safeRequire(lomeData, "LandmarksData") or {}

	local landmarksById: { [string]: LandmarkEntry } = {}
	for _, lm in ipairs(landmarksData) do
		landmarksById[lm.id] = lm
	end

	local existing = workspace:FindFirstChild("LomeCityLife")
	if existing then
		existing:Destroy()
	end

	local cityFolder = Instance.new("Folder")
	cityFolder.Name = "LomeCityLife"
	cityFolder.Parent = workspace

	local pedFolder = Instance.new("Folder")
	pedFolder.Name = "Pedestrians"
	pedFolder.Parent = cityFolder

	local vendorsFolder = Instance.new("Folder")
	vendorsFolder.Name = "Vendors"
	vendorsFolder.Parent = cityFolder

	local trafficFolder = Instance.new("Folder")
	trafficFolder.Name = "AiTraffic"
	trafficFolder.Parent = cityFolder

	local allSegments = buildAllRoadSegments(roadsData)
	local roadEdges, outEdges = buildRoadGraph(roadsData)

	local pedestrians = buildPedestrians(pedFolder, allSegments, landmarksById)
	local vendors = buildVendors(vendorsFolder, landmarksById)
	local vehicles = buildAiTraffic(trafficFolder, roadEdges)

	print(
		string.format(
			"[CityLifeSystem] Lomé vivante prête : %d piétons, %d commerçants interactifs, %d véhicules IA.",
			#pedestrians,
			#vendors,
			#vehicles
		)
	)

	local bulkParts: { BasePart } = {}
	local bulkCFrames: { CFrame } = {}
	local playerPositions: { Vector3 } = {}
	local obstaclePositions: { Vector3 } = {}
	local lastNightCheck = -1.0
	local isCurrentlyNight = false

	RunService.Heartbeat:Connect(function(dt: number)
		local clampedDt = math.min(dt, 0.08)
		local now = os.clock()

		-- 1. Récupère les positions joueurs + véhicules joueurs une seule fois par frame
		table.clear(playerPositions)
		table.clear(obstaclePositions)
		for _, player in ipairs(Players:GetPlayers()) do
			local char = player.Character
			if char then
				local hrp = char:FindFirstChild("HumanoidRootPart")
				if hrp and hrp:IsA("BasePart") then
					table.insert(playerPositions, hrp.Position)
					table.insert(obstaclePositions, hrp.Position)
				end
			end
		end

		local playerVehiclesFolder = workspace:FindFirstChild("TGOGO_Vehicles")
		if playerVehiclesFolder then
			for _, vModel in ipairs(playerVehiclesFolder:GetChildren()) do
				if vModel:IsA("Model") and vModel.PrimaryPart then
					table.insert(obstaclePositions, vModel.PrimaryPart.Position)
				end
			end
		end

		local hasPlayers = #playerPositions > 0

		-- 2. Mise à jour phares nocturnes (uniquement toutes les 0.5s et seulement si changement d'état)
		if now - lastNightCheck >= 0.5 then
			lastNightCheck = now
			local clock = Lighting.ClockTime
			local shouldBeNight = (clock >= 18.5 or clock <= 6.0)
			if shouldBeNight ~= isCurrentlyNight then
				isCurrentlyNight = shouldBeNight
				local mat = if shouldBeNight then Enum.Material.Neon else Enum.Material.SmoothPlastic
				for _, v in ipairs(vehicles) do
					for _, lamp in ipairs(v.headlights) do
						lamp.Material = mat
					end
					for _, spot in ipairs(v.spotLights) do
						spot.Enabled = shouldBeNight
					end
				end
			end
		end

		table.clear(bulkParts)
		table.clear(bulkCFrames)

		-- 3. Piétons : proximité culling < 550 studs
		if hasPlayers then
			for _, ped in ipairs(pedestrians) do
				local curX = ped.ax + ped.dirX * ped.dist
				local curZ = ped.az + ped.dirZ * ped.dist

				local minDistSq = math.huge
				local closestPlayerPos: Vector3? = nil
				for _, pPos in ipairs(playerPositions) do
					local dx = pPos.X - curX
					local dz = pPos.Z - curZ
					local d2 = dx * dx + dz * dz
					if d2 < minDistSq then
						minDistSq = d2
						closestPlayerPos = pPos
					end
				end

				if minDistSq <= PEDESTRIAN_CULL_DIST_SQ then
					local speedMult = 1.0
					local targetDodge = 0.0

					-- S'écarte / s'arrête brièvement si un joueur passe à < 10 studs
					if closestPlayerPos and minDistSq < 100 then
						local d = math.sqrt(minDistSq)
						if d < 5.5 then
							speedMult = 0.0
						else
							speedMult = 0.45
							-- Écart latéral opposé au joueur
							local sideSign = (closestPlayerPos.X - curX) * (-ped.dirZ) + (closestPlayerPos.Z - curZ) * ped.dirX
							targetDodge = if sideSign >= 0 then -2.6 else 2.6
						end
					end

					ped.dodgeOffset += (targetDodge - ped.dodgeOffset) * math.min(1, clampedDt * 6)
					local step = ped.speed * speedMult * clampedDt
					ped.dist += step * ped.forward
					if ped.dist >= ped.segLen then
						ped.dist = ped.segLen
						ped.forward = -1
					elseif ped.dist <= 0 then
						ped.dist = 0
						ped.forward = 1
					end

					local targetYaw = math.atan2(-ped.dirX * ped.forward, -ped.dirZ * ped.forward)
					local diffYaw = (targetYaw - ped.yaw + math.pi) % (math.pi * 2) - math.pi
					ped.yaw += diffYaw * math.min(1, clampedDt * 8)

					local newX = ped.ax + ped.dirX * ped.dist + (-ped.dirZ) * ped.dodgeOffset
					local newZ = ped.az + ped.dirZ * ped.dist + ped.dirX * ped.dodgeOffset

					if speedMult > 0.05 then
						ped.phase += clampedDt * ped.speed * 1.45 * speedMult
					end
					local swing = math.sin(ped.phase) * 0.52 * speedMult
					local bob = math.abs(math.sin(ped.phase)) * 0.20 * speedMult

					local rootCf = CFrame.new(newX, ped.baseY + bob, newZ) * CFrame.Angles(0, ped.yaw, 0)
					appendHumanToBulk(ped.rig, rootCf, swing, nil, bulkParts, bulkCFrames)
					ped.activeNear = true
				elseif ped.activeNear then
					ped.activeNear = false
				end
			end

			-- 4. Commerçants & Zems fixes : animation idle + salut (< 550 studs)
			for _, vendor in ipairs(vendors) do
				local vPos = vendor.baseCf.Position
				local minDistSq = math.huge
				for _, pPos in ipairs(playerPositions) do
					local dx = pPos.X - vPos.X
					local dz = pPos.Z - vPos.Z
					local d2 = dx * dx + dz * dz
					if d2 < minDistSq then
						minDistSq = d2
					end
				end

				if minDistSq <= PEDESTRIAN_CULL_DIST_SQ then
					local idleSway = math.sin(now * 1.9 + vendor.seed) * 0.045
					local waveAngle: number? = nil
					if now < vendor.greetUntil then
						waveAngle = math.rad(132) + math.sin(now * 10.5) * 0.34
					end
					local rootCf = vendor.baseCf * CFrame.Angles(0, idleSway, 0)
					appendHumanToBulk(vendor.rig, rootCf, idleSway * 0.6, waveAngle, bulkParts, bulkCFrames)
					vendor.activeNear = true
				elseif vendor.activeNear then
					vendor.activeNear = false
				end
			end

			if #bulkParts > 0 then
				workspace:BulkMoveTo(bulkParts, bulkCFrames, Enum.BulkMoveMode.FireCFrameChanged)
			end
		end

		-- 5. Trafic Routier PNJ (22 véhicules)
		local lightNS, lightEW = getDekonTrafficLightState()
		for vIdx, v in ipairs(vehicles) do
			local edge = roadEdges[v.edgeId]
			local targetSpeed = v.maxSpeed

			-- A) Arrêt aux feux rouges du Carrefour de Dékon (approche entre 55 et 115 studs)
			local distDekon = math.sqrt(v.posX * v.posX + v.posZ * v.posZ)
			if distDekon >= 55 and distDekon <= 115 then
				-- Ne freine que si le véhicule SE DIRIGE vers (0, 0)
				local approachDot = -(v.posX * v.fwdX + v.posZ * v.fwdZ) / math.max(1, distDekon)
				if approachDot > 0.35 then
					local axisLight = if math.abs(v.fwdZ) >= math.abs(v.fwdX) then lightNS else lightEW
					if axisLight == "red" or (axisLight == "orange" and distDekon > 76) then
						targetSpeed = 0
					elseif axisLight == "orange" then
						targetSpeed = v.maxSpeed * 0.45
					end
				end
			end

			-- B) Freinage courtois devant un joueur ou son véhicule (< 24 studs dans le cône avant)
			if targetSpeed > 0 and #obstaclePositions > 0 then
				for _, obsPos in ipairs(obstaclePositions) do
					local ox = obsPos.X - v.posX
					local oz = obsPos.Z - v.posZ
					local d2 = ox * ox + oz * oz
					if d2 < 24 * 24 and d2 > 0.01 then
						local d = math.sqrt(d2)
						local fwdProj = ox * v.fwdX + oz * v.fwdZ
						if fwdProj > 0 and fwdProj < 24 then
							local latProj = math.abs(ox * (-v.fwdZ) + oz * v.fwdX)
							if latProj < 8.5 then
								targetSpeed = 0
								break
							end
						elseif d < 9 then
							targetSpeed = 0
							break
						end
					end
				end
			end

			-- C) Maintien distance de sécurité avec le véhicule IA devant sur la même voie
			if targetSpeed > 0 then
				for oIdx, other in ipairs(vehicles) do
					if oIdx ~= vIdx then
						local ox = other.posX - v.posX
						local oz = other.posZ - v.posZ
						local d2 = ox * ox + oz * oz
						if d2 < 24 * 24 then
							local fwdProj = ox * v.fwdX + oz * v.fwdZ
							if fwdProj > 0 and fwdProj < 22 then
								local latProj = math.abs(ox * (-v.fwdZ) + oz * v.fwdX)
								local headingDot = v.fwdX * other.fwdX + v.fwdZ * other.fwdZ
								if latProj < 6.0 and headingDot > 0.55 then
									targetSpeed = math.min(targetSpeed, other.speed * 0.85)
									if fwdProj < 16 then
										targetSpeed = 0
									end
									break
								end
							end
						end
					end
				end
			end

			-- Accélération / décélération fluide
			local accelRate = if targetSpeed < v.speed then 34 else 18
			if v.speed < targetSpeed then
				v.speed = math.min(targetSpeed, v.speed + accelRate * clampedDt)
			elseif v.speed > targetSpeed then
				v.speed = math.max(targetSpeed, v.speed - accelRate * clampedDt)
			end

			-- Avance logique le long de la route OSM
			if v.speed > 0.05 then
				v.dist += v.speed * clampedDt
				local hops = 0
				while v.dist >= edge.totalLength and hops < 4 do
					v.dist -= edge.totalLength
					v.edgeId = pickNextEdge(edge, roadEdges, outEdges)
					edge = roadEdges[v.edgeId]
					hops += 1
				end
				if v.dist >= edge.totalLength then
					v.dist = 0
				end
				local nx, nz, nfwdX, nfwdZ = sampleEdgeTransform(edge, v.dist)
				v.posX = nx
				v.posZ = nz
				v.fwdX = nfwdX
				v.fwdZ = nfwdZ
			end

			-- Proximity culling pour PivotTo (< 900 studs d'un joueur)
			local nearPlayer = false
			if hasPlayers then
				for _, pPos in ipairs(playerPositions) do
					local dx = pPos.X - v.posX
					local dz = pPos.Z - v.posZ
					if dx * dx + dz * dz <= VEHICLE_CULL_DIST_SQ then
						nearPlayer = true
						break
					end
				end
			end

			if nearPlayer then
				if not v.activeNear or v.speed > 0.05 then
					local cf = safeLookAt(
						Vector3.new(v.posX, v.baseY, v.posZ),
						Vector3.new(v.posX + v.fwdX * 10, v.baseY, v.posZ + v.fwdZ * 10)
					)
					v.model:PivotTo(cf)
				end
				v.activeNear = true
			elseif v.activeNear then
				v.activeNear = false
			end
		end
	end)
end

task.spawn(initCityLife)
