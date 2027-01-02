--!strict
-- TGOGO Lomé — Monuments Héroïques + 4 Intérieurs 3D Visitables (Y = -280)
-- Chaque monument réside dans son LandmarkAnchor_* pour remplacement FBX Blender en 1 clic

local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameCatalog = require(Shared:WaitForChild("GameCatalog"))
local Photo3DUtil = require(Shared:WaitForChild("Photo3DUtil"))

export type LandmarkEntry = {
	id: string,
	name: string,
	subtitle: string?,
	x: number,
	z: number,
	spawnX: number?,
	spawnZ: number?,
	rotationY: number?,
	exclusionRadius: number?,
	enterable: boolean?,
	interiorId: string?,
	accent: { r: number, g: number, b: number }?,
	anchorName: string?,
}

local LandmarkHeroBuilder = {}

local OLIVE_GRASS = Color3.fromRGB(98, 118, 68)
local TURQUOISE = Color3.fromRGB(26, 178, 198)

local function makePart(props: {
	name: string?,
	size: Vector3,
	cframe: CFrame,
	color: Color3,
	material: Enum.Material?,
	shape: Enum.PartType?,
	canCollide: boolean?,
	transparency: number?,
	reflectance: number?,
	castShadow: boolean?,
	parent: Instance,
}): Part
	local p = Instance.new("Part")
	p.Name = props.name or "Part"
	p.Size = props.size
	p.CFrame = props.cframe
	p.Color = props.color
	p.Material = props.material or Enum.Material.Concrete
	p.Shape = props.shape or Enum.PartType.Block
	p.Anchored = true
	p.CanCollide = if props.canCollide ~= nil then props.canCollide else true
	p.Transparency = props.transparency or 0
	p.Reflectance = props.reflectance or 0
	p.CastShadow = if props.castShadow ~= nil then props.castShadow else true
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.Parent = props.parent
	return p
end

local function addSurfaceSign(
	part: BasePart,
	face: Enum.NormalId,
	text: string,
	bgColor: Color3,
	textColor: Color3,
	subtext: string?
)
	local gui = Instance.new("SurfaceGui")
	gui.Face = face
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	gui.PixelsPerStud = 20
	gui.LightInfluence = 0.2
	gui.Parent = part

	local frame = Instance.new("Frame")
	frame.Size = UDim2.fromScale(1, 1)
	frame.BackgroundColor3 = bgColor
	frame.BorderSizePixel = 0
	frame.Parent = gui

	local lbl = Instance.new("TextLabel")
	lbl.Size = if subtext then UDim2.fromScale(0.92, 0.56) else UDim2.fromScale(0.92, 0.86)
	lbl.Position = if subtext then UDim2.fromScale(0.04, 0.08) else UDim2.fromScale(0.04, 0.07)
	lbl.BackgroundTransparency = 1
	lbl.Text = text
	lbl.TextColor3 = textColor
	lbl.Font = Enum.Font.GothamBlack
	lbl.TextScaled = true
	lbl.Parent = frame

	if subtext then
		local sub = Instance.new("TextLabel")
		sub.Size = UDim2.fromScale(0.9, 0.28)
		sub.Position = UDim2.fromScale(0.05, 0.66)
		sub.BackgroundTransparency = 1
		sub.Text = subtext
		sub.TextColor3 = textColor
		sub.TextTransparency = 0.15
		sub.Font = Enum.Font.GothamBold
		sub.TextScaled = true
		sub.Parent = frame
	end
end

local function attachPrompt(
	parentPart: BasePart,
	actionText: string,
	objectText: string,
	actionType: string,
	extraAttrs: { [string]: string }
): ProximityPrompt
	local prompt = Instance.new("ProximityPrompt")
	prompt.ActionText = actionText
	prompt.ObjectText = objectText
	prompt.HoldDuration = 0
	prompt.MaxActivationDistance = 16
	prompt.RequiresLineOfSight = false
	prompt.KeyboardKeyCode = Enum.KeyCode.E
	prompt.GamepadKeyCode = Enum.KeyCode.ButtonX
	prompt:SetAttribute("TGOGO_Action", actionType)
	for k, v in pairs(extraAttrs) do
		prompt:SetAttribute(k, v)
	end
	prompt.Parent = parentPart
	CollectionService:AddTag(prompt, "TGOGO_InteractivePrompt")
	return prompt
end

local function buildMiniPalm(parent: Instance, pos: Vector3, height: number)
	local p3d = Photo3DUtil.PlaceStatic(
		"TropicalPalm",
		parent,
		CFrame.new(pos) * CFrame.Angles(0, (pos.X + pos.Z) * 0.05, 0),
		{ targetHeight = height + 4, canCollide = false, name = "MiniPalm_PBR" }
	)
	if p3d then
		return
	end

	makePart({
		name = "PalmTrunk",
		size = Vector3.new(height, 2.2, 2.2),
		cframe = CFrame.new(pos + Vector3.new(0, height * 0.5, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(118, 92, 66),
		material = Enum.Material.Wood,
		shape = Enum.PartType.Cylinder,
		parent = parent,
	})
	for i = 1, 6 do
		local a = (i / 6) * math.pi * 2
		makePart({
			name = "Frond",
			size = Vector3.new(2.4, 0.35, 9.5),
			cframe = CFrame.new(pos + Vector3.new(0, height, 0))
				* CFrame.Angles(0, a, 0)
				* CFrame.Angles(math.rad(-22), 0, 0)
				* CFrame.new(0, 0, -4.5),
			color = Color3.fromRGB(64, 102, 46),
			material = Enum.Material.Grass,
			canCollide = false,
			parent = parent,
		})
	end
end

-- =========================================================================
-- 1. HÔTEL 2 FÉVRIER (Tour 340 studs + podium + fontaines + piscine)
-- =========================================================================
local function buildHotel2Fevrier(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_Hotel2Fevrier"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Persistent
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	-- Parvis principal
	local plaza = makePart({
		name = "HotelPlaza",
		size = Vector3.new(260, 0.8, 280),
		cframe = baseCf * CFrame.new(0, 0.4, 0),
		color = Color3.fromRGB(198, 192, 182),
		material = Enum.Material.Limestone,
		parent = model,
	})
	model.PrimaryPart = plaza

	-- Modèle Photo-to-3D PBR haute fidélité de l'Hôtel 2 Février (socle encastré à fleur du sol)
	if Photo3DUtil.HasAsset("Hotel2Fevrier") then
		local p3d, p3dSize = Photo3DUtil.PlaceStatic(
			"Hotel2Fevrier",
			model,
			baseCf * CFrame.new(0, -11, 0),
			{
				targetHeight = 300,
				yawOffset = math.pi,
				canCollide = true,
				streamingMode = Enum.ModelStreamingMode.Persistent,
				name = "Photo3D_Hotel2Fevrier",
			}
		)
		if p3d and p3dSize then
			for _, xOff in ipairs({ -38, 38 }) do
				local beacon = makePart({
					name = "AviationBeacon",
					size = Vector3.new(2.4, 2.4, 2.4),
					cframe = baseCf * CFrame.new(xOff, p3dSize.Y + 4, 0),
					color = Color3.fromRGB(239, 68, 68),
					material = Enum.Material.Neon,
					shape = Enum.PartType.Ball,
					canCollide = false,
					parent = model,
				})
				local pl = Instance.new("PointLight")
				pl.Range = 42
				pl.Brightness = 3
				pl.Color = Color3.fromRGB(239, 68, 68)
				pl.Parent = beacon
			end

			local doorZ = -(p3dSize.Z * 0.46)
			local door = makePart({
				name = "LobbyEntrance",
				size = Vector3.new(14, 11, 2.0),
				cframe = baseCf * CFrame.new(0, 6.4, doorZ),
				color = Color3.fromRGB(250, 204, 21),
				material = Enum.Material.Neon,
				transparency = 0.55,
				canCollide = false,
				parent = model,
			})
			attachPrompt(door, "Entrer dans le Lobby VIP", "Hôtel 2 Février", "EnterInterior", {
				TGOGO_InteriorId = lm.interiorId or "hotel_2_fevrier_lobby",
				TGOGO_LandmarkId = lm.id,
			})
			return model
		end
	end

	-- Podium 3 niveaux avec brise-soleil verticaux
	makePart({
		name = "PodiumBase",
		size = Vector3.new(142, 34, 86),
		cframe = baseCf * CFrame.new(0, 18.2, -10),
		color = Color3.fromRGB(224, 218, 206),
		material = Enum.Material.Limestone,
		parent = model,
	})
	for x = -64, 64, 8 do
		makePart({
			name = "BriseSoleil",
			size = Vector3.new(1.4, 30, 3.6),
			cframe = baseCf * CFrame.new(x, 18.5, -54.2),
			color = Color3.fromRGB(238, 234, 224),
			material = Enum.Material.Concrete,
			canCollide = false,
			parent = model,
		})
	end

	-- Tour emblématique 340 studs en travertin gris-crème
	local towerH = 340
	local towerW = 76
	local towerD = 48
	makePart({
		name = "TowerCore",
		size = Vector3.new(towerW, towerH, towerD),
		cframe = baseCf * CFrame.new(0, 1.2 + towerH * 0.5, -10),
		color = Color3.fromRGB(222, 216, 205),
		material = Enum.Material.Limestone,
		parent = model,
	})

	-- Grand mur-rideau verre bleu-acier réfléchissant (avant + arrière)
	for _, zSign in ipairs({ -1, 1 }) do
		local glass = makePart({
			name = "CurtainWall",
			size = Vector3.new(towerW - 18, towerH - 42, 1.2),
			cframe = baseCf * CFrame.new(0, 38 + (towerH - 42) * 0.5, -10 + zSign * (towerD * 0.5 + 0.3)),
			color = Color3.fromRGB(64, 108, 148),
			material = Enum.Material.Glass,
			reflectance = 0.45,
			canCollide = false,
			parent = model,
		})
		CollectionService:AddTag(glass, "NightWindow")
	end

	-- Bandeaux d'étages architecturaux tous les 26 studs
	for y = 52, towerH - 12, 26 do
		makePart({
			name = "FloorBand",
			size = Vector3.new(towerW + 2.4, 2.2, towerD + 2.4),
			cframe = baseCf * CFrame.new(0, y, -10),
			color = Color3.fromRGB(205, 198, 186),
			material = Enum.Material.Concrete,
			canCollide = false,
			parent = model,
		})
	end

	-- Enseigne verticale emblématique HÔTEL 2 FÉVRIER
	local signPanel = makePart({
		name = "VerticalSign",
		size = Vector3.new(12, 128, 1.6),
		cframe = baseCf * CFrame.new(towerW * 0.5 + 1.2, 225, -10),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(signPanel, Enum.NormalId.Right, "H\nÔ\nT\nE\nL\n\n2\n\nF\nÉ\nV", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21))
	addSurfaceSign(signPanel, Enum.NormalId.Front, "HÔTEL\n2\nFÉVRIER", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21))

	-- Bandeau sommet + équipements techniques + balises aériennes rouges
	makePart({
		name = "RoofCrown",
		size = Vector3.new(towerW + 4, 14, towerD + 4),
		cframe = baseCf * CFrame.new(0, towerH + 7, -10),
		color = Color3.fromRGB(236, 232, 222),
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "TechPenthouse",
		size = Vector3.new(34, 16, 22),
		cframe = baseCf * CFrame.new(0, towerH + 22, -10),
		color = Color3.fromRGB(148, 156, 166),
		material = Enum.Material.Metal,
		parent = model,
	})
	for _, xOff in ipairs({ -36, 36 }) do
		local beacon = makePart({
			name = "AviationBeacon",
			size = Vector3.new(2.2, 2.2, 2.2),
			cframe = baseCf * CFrame.new(xOff, towerH + 17, -10),
			color = Color3.fromRGB(239, 68, 68),
			material = Enum.Material.Neon,
			shape = Enum.PartType.Ball,
			canCollide = false,
			parent = model,
		})
		local pl = Instance.new("PointLight")
		pl.Range = 36
		pl.Brightness = 3
		pl.Color = Color3.fromRGB(239, 68, 68)
		pl.Parent = beacon
	end

	-- Verrière + porte-cochère entrée principale
	makePart({
		name = "PorteCochereRoof",
		size = Vector3.new(44, 2.2, 24),
		cframe = baseCf * CFrame.new(0, 15, -66),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.Metal,
		parent = model,
	})
	makePart({
		name = "GlassCanopy",
		size = Vector3.new(38, 0.7, 18),
		cframe = baseCf * CFrame.new(0, 16.4, -66),
		color = Color3.fromRGB(125, 211, 252),
		material = Enum.Material.Glass,
		transparency = 0.35,
		canCollide = false,
		parent = model,
	})
	for _, xP in ipairs({ -19, 19 }) do
		makePart({
			name = "CanopyPillar",
			size = Vector3.new(2.6, 14, 2.6),
			cframe = baseCf * CFrame.new(xP, 8, -75),
			color = Color3.fromRGB(234, 179, 8),
			material = Enum.Material.Metal,
			parent = model,
		})
	end

	-- 2 Fontaines turquoise devant le parvis
	for _, xF in ipairs({ -44, 44 }) do
		makePart({
			name = "FountainBasin",
			size = Vector3.new(3.2, 20, 20),
			cframe = baseCf * CFrame.new(xF, 2.2, -78) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(218, 214, 206),
			material = Enum.Material.Marble,
			shape = Enum.PartType.Cylinder,
			parent = model,
		})
		makePart({
			name = "FountainWater",
			size = Vector3.new(2.6, 17.5, 17.5),
			cframe = baseCf * CFrame.new(xF, 2.7, -78) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = TURQUOISE,
			material = Enum.Material.Glass,
			reflectance = 0.35,
			shape = Enum.PartType.Cylinder,
			canCollide = false,
			parent = model,
		})
	end

	-- Piscine arrière turquoise + transats/parasols + palmiers
	makePart({
		name = "PoolDeck",
		size = Vector3.new(112, 1.4, 72),
		cframe = baseCf * CFrame.new(0, 1.4, 68),
		color = Color3.fromRGB(228, 216, 196),
		material = Enum.Material.Limestone,
		parent = model,
	})
	makePart({
		name = "SwimmingPool",
		size = Vector3.new(66, 1.2, 34),
		cframe = baseCf * CFrame.new(0, 1.9, 68),
		color = TURQUOISE,
		material = Enum.Material.Glass,
		reflectance = 0.4,
		canCollide = true,
		parent = model,
	})
	for i = -2, 2 do
		-- Transat blanc + parasol
		makePart({
			name = "Lounger",
			size = Vector3.new(4.2, 1.2, 7.6),
			cframe = baseCf * CFrame.new(i * 12, 2.7, 92),
			color = Color3.fromRGB(248, 250, 252),
			material = Enum.Material.Fabric,
			parent = model,
		})
		makePart({
			name = "ParasolPole",
			size = Vector3.new(8.5, 0.45, 0.45),
			cframe = baseCf * CFrame.new(i * 12 + 3.5, 6.2, 92) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(226, 232, 240),
			material = Enum.Material.Metal,
			shape = Enum.PartType.Cylinder,
			canCollide = false,
			parent = model,
		})
		makePart({
			name = "ParasolTop",
			size = Vector3.new(0.8, 8.2, 8.2),
			cframe = baseCf * CFrame.new(i * 12 + 3.5, 10.6, 92) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = if i % 2 == 0 then Color3.fromRGB(234, 179, 8) else Color3.fromRGB(248, 250, 252),
			material = Enum.Material.Fabric,
			shape = Enum.PartType.Cylinder,
			canCollide = false,
			parent = model,
		})
	end
	for _, xPalm in ipairs({ -48, 48 }) do
		buildMiniPalm(model, (baseCf * CFrame.new(xPalm, 1.8, 52)).Position, 22)
		buildMiniPalm(model, (baseCf * CFrame.new(xPalm, 1.8, 88)).Position, 20)
	end

	-- Porte d'entrée Lobby VIP avec ProximityPrompt natif
	local door = makePart({
		name = "LobbyEntrance",
		size = Vector3.new(12, 10, 1.4),
		cframe = baseCf * CFrame.new(0, 6.2, -53.5),
		color = Color3.fromRGB(250, 204, 21),
		material = Enum.Material.Neon,
		transparency = 0.55,
		canCollide = false,
		parent = model,
	})
	attachPrompt(door, "Entrer dans le Lobby VIP", "Hôtel 2 Février", "EnterInterior", {
		TGOGO_InteriorId = lm.interiorId or "hotel_2_fevrier_lobby",
		TGOGO_LandmarkId = lm.id,
	})

	return model
end

-- =========================================================================
-- 2. CATHÉDRALE DU SACRÉ-CŒUR DE LOMÉ
-- =========================================================================
local function buildCathedrale(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_CathedraleLome"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)
	local cream = Color3.fromRGB(238, 228, 206)
	local ochre = Color3.fromRGB(198, 152, 92)

	local parvis = makePart({
		name = "Parvis",
		size = Vector3.new(130, 1.0, 160),
		cframe = baseCf * CFrame.new(0, 0.5, 0),
		color = Color3.fromRGB(205, 198, 186),
		material = Enum.Material.Limestone,
		parent = model,
	})
	model.PrimaryPart = parvis

	if Photo3DUtil.HasAsset("CathedraleLome") then
		local p3d = Photo3DUtil.PlaceStatic(
			"CathedraleLome",
			model,
			baseCf * CFrame.new(0, 1.0, 0),
			{ targetHeight = 132, yawOffset = math.pi, canCollide = true, name = "Photo3D_CathedraleLome" }
		)
		if p3d then
			buildMiniPalm(model, (baseCf * CFrame.new(-48, 1.0, -58)).Position, 22)
			buildMiniPalm(model, (baseCf * CFrame.new(48, 1.0, -58)).Position, 22)
			return model
		end
	end

	-- Nef centrale
	makePart({
		name = "Nave",
		size = Vector3.new(54, 46, 104),
		cframe = baseCf * CFrame.new(0, 24.4, 8),
		color = cream,
		material = Enum.Material.Limestone,
		parent = model,
	})
	-- Toit en bâtière
	local roofL = Instance.new("WedgePart")
	roofL.Name = "NaveRoofL"
	roofL.Size = Vector3.new(108, 16, 28)
	roofL.CFrame = baseCf * CFrame.new(-14, 55.4, 8) * CFrame.Angles(0, math.pi * 0.5, 0)
	roofL.Color = Color3.fromRGB(142, 62, 46)
	roofL.Material = Enum.Material.Slate
	roofL.Anchored = true
	roofL.Parent = model

	local roofR = Instance.new("WedgePart")
	roofR.Name = "NaveRoofR"
	roofR.Size = Vector3.new(108, 16, 28)
	roofR.CFrame = baseCf * CFrame.new(14, 55.4, 8) * CFrame.Angles(0, -math.pi * 0.5, 0)
	roofR.Color = Color3.fromRGB(142, 62, 46)
	roofR.Material = Enum.Material.Slate
	roofR.Anchored = true
	roofR.Parent = model

	-- Tours jumelles à flèches + croix dorées
	for _, xSide in ipairs({ -22, 22 }) do
		makePart({
			name = "BellTower",
			size = Vector3.new(18, 92, 18),
			cframe = baseCf * CFrame.new(xSide, 47.4, -46),
			color = cream,
			material = Enum.Material.Limestone,
			parent = model,
		})
		makePart({
			name = "TowerTrim",
			size = Vector3.new(19.5, 4, 19.5),
			cframe = baseCf * CFrame.new(xSide, 93, -46),
			color = ochre,
			material = Enum.Material.Concrete,
			parent = model,
		})
		-- Flèche élancée
		makePart({
			name = "SpireLower",
			size = Vector3.new(12, 24, 12),
			cframe = baseCf * CFrame.new(xSide, 107, -46),
			color = ochre,
			material = Enum.Material.Limestone,
			parent = model,
		})
		makePart({
			name = "SpireUpper",
			size = Vector3.new(5.5, 22, 5.5),
			cframe = baseCf * CFrame.new(xSide, 130, -46),
			color = ochre,
			material = Enum.Material.Limestone,
			parent = model,
		})
		-- Croix dorée
		makePart({
			name = "CrossV",
			size = Vector3.new(1.1, 10, 1.1),
			cframe = baseCf * CFrame.new(xSide, 146, -46),
			color = Color3.fromRGB(250, 204, 21),
			material = Enum.Material.Metal,
			canCollide = false,
			parent = model,
		})
		makePart({
			name = "CrossH",
			size = Vector3.new(6.2, 1.1, 1.1),
			cframe = baseCf * CFrame.new(xSide, 148, -46),
			color = Color3.fromRGB(250, 204, 21),
			material = Enum.Material.Metal,
			canCollide = false,
			parent = model,
		})
	end

	-- Rosace lumineuse centrale
	local rose = makePart({
		name = "RoseWindow",
		size = Vector3.new(1.2, 16, 16),
		cframe = baseCf * CFrame.new(0, 38, -44.5) * CFrame.Angles(0, math.pi * 0.5, 0),
		color = Color3.fromRGB(251, 191, 36),
		material = Enum.Material.Neon,
		shape = Enum.PartType.Cylinder,
		canCollide = false,
		parent = model,
	})
	CollectionService:AddTag(rose, "NightWindow")

	return model
end

-- =========================================================================
-- 3. MONUMENT DE L'INDÉPENDANCE
-- =========================================================================
local function buildMonumentIndependance(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_MonumentIndependance"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	local lawn = makePart({
		name = "EsplanadeLawn",
		size = Vector3.new(1.2, 148, 148),
		cframe = baseCf * CFrame.new(0, 0.6, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = OLIVE_GRASS,
		material = Enum.Material.Grass,
		shape = Enum.PartType.Cylinder,
		parent = model,
	})
	model.PrimaryPart = lawn

	if Photo3DUtil.HasAsset("MonumentIndependance") then
		local p3d = Photo3DUtil.PlaceStatic(
			"MonumentIndependance",
			model,
			baseCf * CFrame.new(0, 1.2, 0),
			{ targetHeight = 76, yawOffset = math.pi, canCollide = true, name = "Photo3D_MonumentIndependance" }
		)
		if p3d then
			local lamp = makePart({
				name = "MonumentAccentLight",
				size = Vector3.new(2, 2, 2),
				cframe = baseCf * CFrame.new(0, 26, -14),
				color = Color3.fromRGB(255, 224, 150),
				material = Enum.Material.Neon,
				transparency = 1,
				canCollide = false,
				castShadow = false,
				parent = model,
			})
			local pl = Instance.new("PointLight")
			pl.Range = 58
			pl.Brightness = 2.2
			pl.Color = Color3.fromRGB(255, 214, 130)
			pl.Parent = lamp
			for i = 1, 4 do
				local a = (i / 4) * math.pi * 2 + 0.4
				buildMiniPalm(model, (baseCf * CFrame.new(math.cos(a) * 56, 1.2, math.sin(a) * 56)).Position, 22)
			end
			return model
		end
	end

	-- Marches concentriques
	for step = 1, 3 do
		local d = 64 - step * 10
		makePart({
			name = "Step_" .. step,
			size = Vector3.new(2.4, d, d),
			cframe = baseCf * CFrame.new(0, step * 2.4, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(224, 218, 208),
			material = Enum.Material.Marble,
			shape = Enum.PartType.Cylinder,
			parent = model,
		})
	end

	-- 4 Arches monumentales en béton blanc
	for i = 0, 3 do
		local a = i * (math.pi * 0.5)
		local cf = baseCf * CFrame.Angles(0, a, 0)
		makePart({
			name = "ArchLeg",
			size = Vector3.new(6, 56, 6),
			cframe = cf * CFrame.new(14, 34, 0) * CFrame.Angles(0, 0, math.rad(11)),
			color = Color3.fromRGB(238, 234, 224),
			material = Enum.Material.Concrete,
			parent = model,
		})
	end

	-- Couronne sommitale + Flamme éternelle
	makePart({
		name = "CrownRing",
		size = Vector3.new(4, 24, 24),
		cframe = baseCf * CFrame.new(0, 62, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(250, 204, 21),
		material = Enum.Material.Metal,
		shape = Enum.PartType.Cylinder,
		parent = model,
	})
	local flameHolder = makePart({
		name = "EternalFlame",
		size = Vector3.new(5, 9, 5),
		cframe = baseCf * CFrame.new(0, 69, 0),
		color = Color3.fromRGB(251, 146, 60),
		material = Enum.Material.Neon,
		shape = Enum.PartType.Ball,
		canCollide = false,
		parent = model,
	})
	local fire = Instance.new("Fire")
	fire.Size = 9
	fire.Heat = 12
	fire.Color = Color3.fromRGB(255, 165, 36)
	fire.SecondaryColor = Color3.fromRGB(239, 68, 68)
	fire.Parent = flameHolder
	local pl = Instance.new("PointLight")
	pl.Range = 54
	pl.Brightness = 2.6
	pl.Color = Color3.fromRGB(255, 175, 72)
	pl.Parent = flameHolder

	return model
end

-- =========================================================================
-- 4. GRAND MARCHÉ ASSIGAMÉ
-- =========================================================================
local function buildGrandMarche(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_GrandMarche"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	local pad = makePart({
		name = "MarketPlaza",
		size = Vector3.new(130, 1.0, 120),
		cframe = baseCf * CFrame.new(0, 0.5, 0),
		color = Color3.fromRGB(186, 176, 160),
		material = Enum.Material.Concrete,
		parent = model,
	})
	model.PrimaryPart = pad

	-- Halle principale 3 niveaux ocre/blanc
	makePart({
		name = "MainHall",
		size = Vector3.new(86, 36, 68),
		cframe = baseCf * CFrame.new(0, 19, 6),
		color = Color3.fromRGB(228, 194, 146),
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "HallRoof",
		size = Vector3.new(92, 2.2, 74),
		cframe = baseCf * CFrame.new(0, 38.2, 6),
		color = Color3.fromRGB(154, 68, 44),
		material = Enum.Material.Metal,
		parent = model,
	})

	local sign = makePart({
		name = "MarketSign",
		size = Vector3.new(54, 7.5, 1.2),
		cframe = baseCf * CFrame.new(0, 31, -28.6),
		color = Color3.fromRGB(124, 45, 18),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(sign, Enum.NormalId.Front, "GRAND MARCHÉ ASSIGAMÉ", Color3.fromRGB(124, 45, 18), Color3.fromRGB(254, 240, 138), "PAGNE WAX • ÉPICES • ARTISANAT")

	-- Étals colorés Wax à l'extérieur
	local stallColors = {
		Color3.fromRGB(220, 38, 38),
		Color3.fromRGB(245, 158, 11),
		Color3.fromRGB(16, 185, 129),
		Color3.fromRGB(37, 99, 235),
	}
	for i = -3, 3 do
		if i ~= 0 then
			local col = stallColors[(math.abs(i) % #stallColors) + 1]
			makePart({
				name = "StallTable",
				size = Vector3.new(10, 3.4, 6),
				cframe = baseCf * CFrame.new(i * 14, 2.7, -42),
				color = Color3.fromRGB(134, 96, 62),
				material = Enum.Material.Wood,
				parent = model,
			})
			makePart({
				name = "StallCanopy",
				size = Vector3.new(11.5, 0.5, 7.6),
				cframe = baseCf * CFrame.new(i * 14, 9.2, -42) * CFrame.Angles(math.rad(10), 0, 0),
				color = col,
				material = Enum.Material.Fabric,
				canCollide = false,
				parent = model,
			})
		end
	end

	local entrance = makePart({
		name = "MarketEntrance",
		size = Vector3.new(12, 10, 1.4),
		cframe = baseCf * CFrame.new(0, 6, -28.4),
		color = Color3.fromRGB(245, 158, 11),
		material = Enum.Material.Neon,
		transparency = 0.55,
		canCollide = false,
		parent = model,
	})
	attachPrompt(entrance, "Entrer au Grand Marché", "Grand Marché Assigamé", "EnterInterior", {
		TGOGO_InteriorId = lm.interiorId or "grand_marche_hall",
		TGOGO_LandmarkId = lm.id,
	})

	return model
end

-- =========================================================================
-- 5. GARAGE 228 MOTO LAB
-- =========================================================================
local function buildGarage228(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_Garage228"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	local apron = makePart({
		name = "GarageApron",
		size = Vector3.new(96, 0.8, 86),
		cframe = baseCf * CFrame.new(0, 0.4, 0),
		color = Color3.fromRGB(72, 76, 84),
		material = Enum.Material.Concrete,
		parent = model,
	})
	model.PrimaryPart = apron

	-- Hangar moderne anthracite + bandeau rouge 228
	makePart({
		name = "WorkshopBuilding",
		size = Vector3.new(66, 24, 46),
		cframe = baseCf * CFrame.new(0, 12.8, 8),
		color = Color3.fromRGB(36, 42, 52),
		material = Enum.Material.Metal,
		parent = model,
	})
	makePart({
		name = "RedAccentBand",
		size = Vector3.new(68, 3.6, 48),
		cframe = baseCf * CFrame.new(0, 23.2, 8),
		color = Color3.fromRGB(220, 38, 38),
		material = Enum.Material.SmoothPlastic,
		parent = model,
	})

	local sign = makePart({
		name = "GarageSign",
		size = Vector3.new(44, 6.8, 1.2),
		cframe = baseCf * CFrame.new(0, 20.5, -15.8),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(sign, Enum.NormalId.Front, "GARAGE 228 MOTO LAB", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21), "ZEM • DR 160 • TAXI • PRADO VIP")

	local entrance = makePart({
		name = "GarageDoor",
		size = Vector3.new(14, 11, 1.4),
		cframe = baseCf * CFrame.new(0, 6.3, -15.4),
		color = Color3.fromRGB(220, 38, 38),
		material = Enum.Material.Neon,
		transparency = 0.55,
		canCollide = false,
		parent = model,
	})
	attachPrompt(entrance, "Entrer dans l'Atelier", "Garage 228 Moto Lab", "EnterInterior", {
		TGOGO_InteriorId = lm.interiorId or "garage_228_atelier",
		TGOGO_LandmarkId = lm.id,
	})

	return model
end

-- =========================================================================
-- 6. MAQUIS PLAGE DU MONO
-- =========================================================================
local function buildMaquisMono(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_MaquisMono"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	local deck = makePart({
		name = "MaquisDeck",
		size = Vector3.new(84, 1.2, 72),
		cframe = baseCf * CFrame.new(0, 0.6, 0),
		color = Color3.fromRGB(168, 126, 82),
		material = Enum.Material.WoodPlanks,
		parent = model,
	})
	model.PrimaryPart = deck

	-- Paillote principale bois & chaume tropical
	for _, xp in ipairs({ -24, 0, 24 }) do
		for _, zp in ipairs({ -16, 16 }) do
			makePart({
				name = "Post",
				size = Vector3.new(15, 1.6, 1.6),
				cframe = baseCf * CFrame.new(xp, 8.7, zp) * CFrame.Angles(0, 0, math.pi * 0.5),
				color = Color3.fromRGB(112, 78, 48),
				material = Enum.Material.Wood,
				shape = Enum.PartType.Cylinder,
				parent = model,
			})
		end
	end

	makePart({
		name = "ThatchRoof",
		size = Vector3.new(60, 3.8, 44),
		cframe = baseCf * CFrame.new(0, 17.5, 0),
		color = Color3.fromRGB(166, 134, 76),
		material = Enum.Material.Grass,
		parent = model,
	})

	local sign = makePart({
		name = "MaquisSign",
		size = Vector3.new(36, 5.5, 1.0),
		cframe = baseCf * CFrame.new(0, 15.2, -22.5),
		color = Color3.fromRGB(6, 78, 59),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(sign, Enum.NormalId.Front, "MAQUIS PLAGE DU MONO", Color3.fromRGB(6, 78, 59), Color3.fromRGB(250, 204, 21), "GRILLADES • MUSIQUE LIVE • LOMÉ")

	buildMiniPalm(model, (baseCf * CFrame.new(-36, 1.0, -24)).Position, 20)
	buildMiniPalm(model, (baseCf * CFrame.new(36, 1.0, -24)).Position, 22)

	local entrance = makePart({
		name = "MaquisEntrance",
		size = Vector3.new(12, 9, 1.4),
		cframe = baseCf * CFrame.new(0, 5.7, -18),
		color = Color3.fromRGB(16, 185, 129),
		material = Enum.Material.Neon,
		transparency = 0.55,
		canCollide = false,
		parent = model,
	})
	attachPrompt(entrance, "Entrer au Maquis", "Maquis Plage du Mono", "EnterInterior", {
		TGOGO_InteriorId = lm.interiorId or "maquis_mono_salle",
		TGOGO_LandmarkId = lm.id,
	})

	return model
end

-- =========================================================================
-- 7. PALAIS DE LOMÉ
-- =========================================================================
local function buildPalaisDeLome(parent: Instance, lm: LandmarkEntry): Model
	local model = Instance.new("Model")
	model.Name = lm.anchorName or "LandmarkAnchor_PalaisDeLome"
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(lm.x, 0, lm.z) * CFrame.Angles(0, lm.rotationY or 0, 0)

	local garden = makePart({
		name = "PalaceGarden",
		size = Vector3.new(176, 1.0, 140),
		cframe = baseCf * CFrame.new(0, 0.5, 0),
		color = OLIVE_GRASS,
		material = Enum.Material.Grass,
		parent = model,
	})
	model.PrimaryPart = garden

	if Photo3DUtil.HasAsset("PalaisDeLome") then
		local p3d = Photo3DUtil.PlaceStatic(
			"PalaisDeLome",
			model,
			baseCf * CFrame.new(0, 1.0, 6),
			{ targetHeight = 52, yawOffset = math.pi, canCollide = true, name = "Photo3D_PalaisDeLome" }
		)
		if p3d then
			local sign = makePart({
				name = "PalaceSign",
				size = Vector3.new(34, 5.2, 1.0),
				cframe = baseCf * CFrame.new(0, 6.2, -56),
				color = Color3.fromRGB(15, 23, 42),
				material = Enum.Material.SmoothPlastic,
				canCollide = false,
				parent = model,
			})
			addSurfaceSign(sign, Enum.NormalId.Front, "PALAIS DE LOMÉ", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21), "CENTRE D'ART & DE CULTURE")
			for _, xp in ipairs({ -62, 62 }) do
				buildMiniPalm(model, (baseCf * CFrame.new(xp, 1.0, -48)).Position, 24)
				buildMiniPalm(model, (baseCf * CFrame.new(xp, 1.0, 48)).Position, 24)
			end
			return model
		end
	end

	-- Corps colonial blanc/sable à colonnade
	makePart({
		name = "PalaceCore",
		size = Vector3.new(108, 34, 52),
		cframe = baseCf * CFrame.new(0, 18, 6),
		color = Color3.fromRGB(242, 236, 224),
		material = Enum.Material.Limestone,
		parent = model,
	})
	makePart({
		name = "PalaceRoof",
		size = Vector3.new(114, 3.2, 58),
		cframe = baseCf * CFrame.new(0, 36.4, 6),
		color = Color3.fromRGB(168, 74, 48),
		material = Enum.Material.Slate,
		parent = model,
	})

	-- Colonnade véranda avant
	for x = -48, 48, 12 do
		makePart({
			name = "Column",
			size = Vector3.new(32, 2.4, 2.4),
			cframe = baseCf * CFrame.new(x, 17, -23) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(248, 244, 236),
			material = Enum.Material.Marble,
			shape = Enum.PartType.Cylinder,
			parent = model,
		})
	end

	local sign = makePart({
		name = "PalaceSign",
		size = Vector3.new(40, 5.2, 1.0),
		cframe = baseCf * CFrame.new(0, 31, -24.5),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(sign, Enum.NormalId.Front, "PALAIS DE LOMÉ", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21), "CENTRE D'ART & DE CULTURE")

	return model
end

-- =========================================================================
-- 8. CONSTRUCTEUR DES 4 INTÉRIEURS 3D VISITABLES (Y = -280)
-- =========================================================================
local function buildSingleInterior(parent: Instance, spec: GameCatalog.InteriorSpec)
	local model = Instance.new("Model")
	model.Name = "Interior_" .. spec.id
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local o = spec.origin
	local sz = spec.roomSize
	local floorColor = Color3.fromRGB(214, 208, 198)
	local floorMat = Enum.Material.Marble
	local wallColor = Color3.fromRGB(238, 234, 226)

	if spec.id == "garage_228_atelier" then
		floorColor = Color3.fromRGB(58, 64, 72)
		floorMat = Enum.Material.Concrete
		wallColor = Color3.fromRGB(44, 50, 60)
	elseif spec.id == "maquis_mono_salle" then
		floorColor = Color3.fromRGB(142, 102, 68)
		floorMat = Enum.Material.WoodPlanks
		wallColor = Color3.fromRGB(204, 178, 138)
	elseif spec.id == "grand_marche_hall" then
		floorColor = Color3.fromRGB(196, 186, 168)
		floorMat = Enum.Material.Concrete
		wallColor = Color3.fromRGB(234, 206, 164)
	end

	-- Sol, plafond, 4 murs isolés
	local floor = makePart({
		name = "Floor",
		size = Vector3.new(sz.X, 2, sz.Z),
		cframe = CFrame.new(o + Vector3.new(0, -1, 0)),
		color = floorColor,
		material = floorMat,
		parent = model,
	})
	model.PrimaryPart = floor

	makePart({
		name = "Ceiling",
		size = Vector3.new(sz.X, 2, sz.Z),
		cframe = CFrame.new(o + Vector3.new(0, sz.Y + 1, 0)),
		color = Color3.fromRGB(240, 240, 240),
		material = Enum.Material.SmoothPlastic,
		parent = model,
	})
	makePart({
		name = "WallNorth",
		size = Vector3.new(sz.X, sz.Y, 2),
		cframe = CFrame.new(o + Vector3.new(0, sz.Y * 0.5, -sz.Z * 0.5)),
		color = wallColor,
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "WallSouth",
		size = Vector3.new(sz.X, sz.Y, 2),
		cframe = CFrame.new(o + Vector3.new(0, sz.Y * 0.5, sz.Z * 0.5)),
		color = wallColor,
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "WallWest",
		size = Vector3.new(2, sz.Y, sz.Z),
		cframe = CFrame.new(o + Vector3.new(-sz.X * 0.5, sz.Y * 0.5, 0)),
		color = wallColor,
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "WallEast",
		size = Vector3.new(2, sz.Y, sz.Z),
		cframe = CFrame.new(o + Vector3.new(sz.X * 0.5, sz.Y * 0.5, 0)),
		color = wallColor,
		material = Enum.Material.Concrete,
		parent = model,
	})

	-- Éclairage plafond généreux et chaleureux
	for _, lx in ipairs({ -sz.X * 0.25, sz.X * 0.25 }) do
		for _, lz in ipairs({ -sz.Z * 0.22, sz.Z * 0.22 }) do
			local lamp = makePart({
				name = "CeilingLight",
				size = Vector3.new(6, 0.7, 6),
				cframe = CFrame.new(o + Vector3.new(lx, sz.Y - 0.5, lz)),
				color = Color3.fromRGB(255, 244, 218),
				material = Enum.Material.Neon,
				canCollide = false,
				parent = model,
			})
			local pl = Instance.new("PointLight")
			pl.Range = 54
			pl.Brightness = 1.9
			pl.Color = Color3.fromRGB(255, 240, 212)
			pl.Parent = lamp
		end
	end

	-- Enseigne murale Nord
	local banner = makePart({
		name = "InteriorBanner",
		size = Vector3.new(sz.X * 0.65, 6.5, 0.8),
		cframe = CFrame.new(o + Vector3.new(0, sz.Y - 6, -sz.Z * 0.5 + 1.5)),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = model,
	})
	addSurfaceSign(banner, Enum.NormalId.Back, spec.name, Color3.fromRGB(15, 23, 42), spec.accentColor, spec.subtitle)

	-- Mobilier thématique (comptoir central)
	makePart({
		name = "CentralDesk",
		size = Vector3.new(18, 4.2, 5.2),
		cframe = CFrame.new(o + Vector3.new(0, 2.1, -10)),
		color = spec.accentColor,
		material = Enum.Material.Wood,
		parent = model,
	})

	-- Borne Mission
	if spec.hasMissionTerminal then
		local term = makePart({
			name = "MissionTerminal",
			size = Vector3.new(4.5, 7.5, 3.2),
			cframe = CFrame.new(o + Vector3.new(-14, 3.75, -6)),
			color = Color3.fromRGB(15, 23, 42),
			material = Enum.Material.Metal,
			parent = model,
		})
		addSurfaceSign(term, Enum.NormalId.Back, "MISSIONS\nZEM / TAXI", Color3.fromRGB(15, 23, 42), Color3.fromRGB(16, 185, 129), "GAGNER DES FCFA")
		attachPrompt(term, "Lancer une course", "Borne Missions 228", "StartMission", {
			TGOGO_InteriorId = spec.id,
		})
	end

	-- Borne Garage (dans Garage 228)
	if spec.hasGarageTerminal then
		local gTerm = makePart({
			name = "GarageTerminal",
			size = Vector3.new(4.5, 7.5, 3.2),
			cframe = CFrame.new(o + Vector3.new(14, 3.75, -6)),
			color = Color3.fromRGB(15, 23, 42),
			material = Enum.Material.Metal,
			parent = model,
		})
		addSurfaceSign(gTerm, Enum.NormalId.Back, "GARAGE 228", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21), "ACHETER & SORTIR UN VÉHICULE")
		attachPrompt(gTerm, "Ouvrir le Garage 228", "Atelier Moto Lab", "OpenGarage", {
			TGOGO_InteriorId = spec.id,
		})
	end

	-- Porte de sortie vers Lomé
	local exitDoor = makePart({
		name = "ExitDoor",
		size = Vector3.new(10, 9.5, 1.4),
		cframe = CFrame.new(o + spec.exitOffset + Vector3.new(0, 1.25, 0)),
		color = Color3.fromRGB(250, 204, 21),
		material = Enum.Material.Neon,
		transparency = 0.45,
		canCollide = false,
		parent = model,
	})
	attachPrompt(exitDoor, "Sortir vers Lomé", spec.name, "ExitInterior", {
		TGOGO_InteriorId = spec.id,
		TGOGO_LandmarkId = spec.landmarkId,
	})
end

function LandmarkHeroBuilder.BuildAll(worldFolder: Folder, landmarks: { LandmarkEntry })
	local lmFolder = Instance.new("Folder")
	lmFolder.Name = "Hero_Landmarks"
	lmFolder.Parent = worldFolder

	for _, lm in ipairs(landmarks) do
		if lm.id == "hotel_2_fevrier" then
			buildHotel2Fevrier(lmFolder, lm)
		elseif lm.id == "cathedrale_lome" then
			buildCathedrale(lmFolder, lm)
		elseif lm.id == "monument_independance" then
			buildMonumentIndependance(lmFolder, lm)
		elseif lm.id == "grand_marche" then
			buildGrandMarche(lmFolder, lm)
		elseif lm.id == "garage_228" then
			buildGarage228(lmFolder, lm)
		elseif lm.id == "maquis_mono" then
			buildMaquisMono(lmFolder, lm)
		elseif lm.id == "palais_de_lome" then
			buildPalaisDeLome(lmFolder, lm)
		end
	end

	-- Construction des 4 intérieurs 3D isolés à Y = -280
	local intFolder = Instance.new("Folder")
	intFolder.Name = "Visitables_Interiors"
	intFolder.Parent = worldFolder

	for _, spec in pairs(GameCatalog.INTERIORS) do
		buildSingleInterior(intFolder, spec)
	end
end

return LandmarkHeroBuilder
