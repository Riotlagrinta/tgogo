--!strict
-- TGOGO Lomé — Carrefour de Dékon Héroïque à (0, 0, 0)
-- Modèles organisés par LandmarkAnchor_DekonNW/NE/SW/SE pour swap FBX Blender en 1 clic

local CollectionService = game:GetService("CollectionService")
local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Photo3DUtil = require(Shared:WaitForChild("Photo3DUtil"))

local DekonHeroBuilder = {}

local OLIVE_GRASS = Color3.fromRGB(98, 118, 68)
local CURB_RED = Color3.fromRGB(196, 48, 43)
local CURB_WHITE = Color3.fromRGB(236, 236, 232)
local POLYTANK_BLUE = Color3.fromRGB(29, 111, 184)
local ASPHALT_DARK = Color3.fromRGB(54, 57, 62)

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

local function addSignGui(
	part: BasePart,
	face: Enum.NormalId,
	title: string,
	subtitle: string?,
	bgColor: Color3,
	textColor: Color3
)
	local gui = Instance.new("SurfaceGui")
	gui.Face = face
	gui.SizingMode = Enum.SurfaceGuiSizingMode.PixelsPerStud
	gui.PixelsPerStud = 28
	gui.LightInfluence = 0.35
	gui.Parent = part

	local frame = Instance.new("Frame")
	frame.Size = UDim2.fromScale(1, 1)
	frame.BackgroundColor3 = bgColor
	frame.BorderSizePixel = 0
	frame.Parent = gui

	local label = Instance.new("TextLabel")
	label.Size = if subtitle then UDim2.fromScale(0.94, 0.58) else UDim2.fromScale(0.94, 0.86)
	label.Position = if subtitle then UDim2.fromScale(0.03, 0.08) else UDim2.fromScale(0.03, 0.07)
	label.BackgroundTransparency = 1
	label.Text = title
	label.TextColor3 = textColor
	label.Font = Enum.Font.GothamBlack
	label.TextScaled = true
	label.Parent = frame

	if subtitle then
		local sub = Instance.new("TextLabel")
		sub.Size = UDim2.fromScale(0.92, 0.28)
		sub.Position = UDim2.fromScale(0.04, 0.66)
		sub.BackgroundTransparency = 1
		sub.Text = subtitle
		sub.TextColor3 = textColor
		sub.TextTransparency = 0.15
		sub.Font = Enum.Font.GothamBold
		sub.TextScaled = true
		sub.Parent = frame
	end
end

local function buildPalmTree(parent: Instance, basePos: Vector3, height: number, seed: number)
	local p3d = Photo3DUtil.PlaceStatic(
		"TropicalPalm",
		parent,
		CFrame.new(basePos) * CFrame.Angles(0, seed * 1.37, 0),
		{ targetHeight = height + 4, canCollide = false, name = "PalmTree_PBR" }
	)
	if p3d then
		return
	end

	local tree = Instance.new("Model")
	tree.Name = "PalmTree"
	tree.Parent = parent

	local segments = 5
	local segH = height / segments
	local curPos = basePos
	local leanX = math.sin(seed * 2.1) * 0.65
	local leanZ = math.cos(seed * 1.7) * 0.65

	for i = 1, segments do
		local t = i / segments
		local nextPos = curPos + Vector3.new(leanX * t, segH, leanZ * t)
		local mid = (curPos + nextPos) * 0.5
		local r = 1.65 - t * 0.55
		makePart({
			name = "TrunkSeg",
			size = Vector3.new(segH + 0.4, r * 2, r * 2),
			cframe = CFrame.lookAt(mid, nextPos) * CFrame.Angles(0, math.pi * 0.5, 0),
			color = Color3.fromRGB(122, 95, 68),
			material = Enum.Material.Wood,
			shape = Enum.PartType.Cylinder,
			canCollide = (i <= 2),
			parent = tree,
		})
		curPos = nextPos
	end

	-- Couronne de palmes tropicales
	local frondCount = 7
	for i = 1, frondCount do
		local angle = (i / frondCount) * math.pi * 2 + seed
		local droop = math.rad(22 + (i % 3) * 8)
		local frondLen = 10 + (i % 2) * 2.5
		local cf = CFrame.new(curPos)
			* CFrame.Angles(0, angle, 0)
			* CFrame.Angles(-droop, 0, 0)
			* CFrame.new(0, 0, -frondLen * 0.48)
		makePart({
			name = "Frond",
			size = Vector3.new(2.8, 0.35, frondLen),
			cframe = cf,
			color = Color3.fromRGB(64, 102, 46),
			material = Enum.Material.Grass,
			canCollide = false,
			parent = tree,
		})
	end
end

local function buildFlamboyantTree(parent: Instance, basePos: Vector3, scale: number, seed: number)
	local p3d = Photo3DUtil.PlaceStatic(
		"FlamboyantTree",
		parent,
		CFrame.new(basePos) * CFrame.Angles(0, seed * 1.61, 0),
		{ targetHeight = 22 * scale, canCollide = false, name = "FlamboyantTree_PBR" }
	)
	if p3d then
		return
	end

	local tree = Instance.new("Model")
	tree.Name = "FlamboyantTree"
	tree.Parent = parent

	local trunkH = 9.5 * scale
	makePart({
		name = "Trunk",
		size = Vector3.new(trunkH, 2.2 * scale, 2.2 * scale),
		cframe = CFrame.new(basePos + Vector3.new(0, trunkH * 0.5, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(108, 86, 66),
		material = Enum.Material.Wood,
		shape = Enum.PartType.Cylinder,
		canCollide = true,
		parent = tree,
	})

	local top = basePos + Vector3.new(0, trunkH + 1.5 * scale, 0)
	local canopyOffsets = {
		{ off = Vector3.new(0, 1.4, 0), sz = Vector3.new(13, 4.2, 13), col = Color3.fromRGB(224, 68, 30) },
		{ off = Vector3.new(4.2, 0.2, 2.6), sz = Vector3.new(8.5, 3.6, 8.5), col = Color3.fromRGB(238, 102, 34) },
		{ off = Vector3.new(-4.4, 0.3, -2.0), sz = Vector3.new(8.8, 3.4, 8.8), col = Color3.fromRGB(208, 52, 28) },
		{ off = Vector3.new(1.5, -0.5, -4.0), sz = Vector3.new(7.4, 3.0, 7.4), col = Color3.fromRGB(84, 110, 48) },
	}
	for idx, c in ipairs(canopyOffsets) do
		local rot = CFrame.Angles(0, seed + idx * 0.9, 0)
		makePart({
			name = "Blossom",
			size = c.sz * scale,
			cframe = CFrame.new(top) * rot * CFrame.new(c.off * scale),
			color = c.col,
			material = Enum.Material.Grass,
			shape = Enum.PartType.Ball,
			canCollide = false,
			parent = tree,
		})
	end
end

local function buildTogoFlagpole(parent: Instance, center: Vector3)
	local model = Instance.new("Model")
	model.Name = "TogoFlagpole"
	model.Parent = parent

	-- Socle octogonal/cylindrique
	makePart({
		name = "Pedestal",
		size = Vector3.new(3.2, 10, 10),
		cframe = CFrame.new(center + Vector3.new(0, 1.6, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(225, 222, 214),
		material = Enum.Material.Concrete,
		shape = Enum.PartType.Cylinder,
		parent = model,
	})

	-- Mât métallique
	local poleH = 44
	makePart({
		name = "Pole",
		size = Vector3.new(poleH, 0.9, 0.9),
		cframe = CFrame.new(center + Vector3.new(0, poleH * 0.5 + 2.5, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(215, 220, 226),
		material = Enum.Material.Metal,
		shape = Enum.PartType.Cylinder,
		parent = model,
	})

	-- Boule dorée sommet
	makePart({
		name = "Finial",
		size = Vector3.new(1.8, 1.8, 1.8),
		cframe = CFrame.new(center + Vector3.new(0, poleH + 3.0, 0)),
		color = Color3.fromRGB(250, 204, 21),
		material = Enum.Material.Metal,
		shape = Enum.PartType.Ball,
		canCollide = false,
		parent = model,
	})

	-- Drapeau du Togo (5 bandes vert/jaune + canton rouge + étoile blanche)
	local flagW = 15
	local flagH = 9.5
	local flagY = poleH + 2.2 - flagH * 0.5
	local flagPart = makePart({
		name = "TogoFlag",
		size = Vector3.new(flagW, flagH, 0.25),
		cframe = CFrame.new(center + Vector3.new(flagW * 0.5 + 0.5, flagY, 0)),
		color = Color3.fromRGB(0, 106, 78),
		material = Enum.Material.Fabric,
		canCollide = false,
		parent = model,
	})

	for _, face in ipairs({ Enum.NormalId.Front, Enum.NormalId.Back }) do
		local gui = Instance.new("SurfaceGui")
		gui.Face = face
		gui.SizingMode = Enum.SurfaceGuiSizingMode.FixedSize
		gui.CanvasSize = Vector2.new(300, 190)
		gui.LightInfluence = 0.25
		gui.Parent = flagPart

		local stripeColors = {
			Color3.fromRGB(0, 106, 78),
			Color3.fromRGB(255, 206, 0),
			Color3.fromRGB(0, 106, 78),
			Color3.fromRGB(255, 206, 0),
			Color3.fromRGB(0, 106, 78),
		}
		for i, col in ipairs(stripeColors) do
			local stripe = Instance.new("Frame")
			stripe.Size = UDim2.fromScale(1, 0.2)
			stripe.Position = UDim2.fromScale(0, (i - 1) * 0.2)
			stripe.BackgroundColor3 = col
			stripe.BorderSizePixel = 0
			stripe.Parent = gui
		end

		local canton = Instance.new("Frame")
		canton.Size = UDim2.fromScale(0.38, 0.6)
		canton.Position = if face == Enum.NormalId.Front then UDim2.fromScale(0, 0) else UDim2.fromScale(0.62, 0)
		canton.BackgroundColor3 = Color3.fromRGB(210, 16, 52)
		canton.BorderSizePixel = 0
		canton.ZIndex = 2
		canton.Parent = gui

		local star = Instance.new("TextLabel")
		star.Size = UDim2.fromScale(0.8, 0.8)
		star.Position = UDim2.fromScale(0.1, 0.08)
		star.BackgroundTransparency = 1
		star.Text = "★"
		star.TextColor3 = Color3.new(1, 1, 1)
		star.Font = Enum.Font.GothamBlack
		star.TextScaled = true
		star.ZIndex = 3
		star.Parent = canton
	end
end

local function buildRoundabout(parent: Instance)
	local model = Instance.new("Model")
	model.Name = "DekonRoundabout"
	model.Parent = parent

	local radius = 46

	-- Anneau d'asphalte autour du rond-point (garantit une surface lisse à Dékon)
	makePart({
		name = "RoundaboutApron",
		size = Vector3.new(0.22, 232, 232),
		cframe = CFrame.new(0, 0.05, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = ASPHALT_DARK,
		material = Enum.Material.Asphalt,
		shape = Enum.PartType.Cylinder,
		canCollide = true,
		parent = model,
	})

	-- Dalle gazon olive centrale
	makePart({
		name = "CentralLawn",
		size = Vector3.new(1.5, radius * 2, radius * 2),
		cframe = CFrame.new(0, 0.75, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = OLIVE_GRASS,
		material = Enum.Material.Grass,
		shape = Enum.PartType.Cylinder,
		canCollide = true,
		parent = model,
	})

	-- Bordures peintes rouge/blanc alternées (36 segments)
	local curbCount = 36
	local segArc = (2 * math.pi * (radius + 0.8)) / curbCount
	for i = 1, curbCount do
		local angle = (i / curbCount) * math.pi * 2
		local x = math.cos(angle) * (radius + 0.65)
		local z = math.sin(angle) * (radius + 0.65)
		makePart({
			name = "Curb",
			size = Vector3.new(1.6, 1.75, segArc + 0.25),
			cframe = CFrame.new(x, 0.88, z) * CFrame.Angles(0, -angle, 0),
			color = if i % 2 == 0 then CURB_RED else CURB_WHITE,
			material = Enum.Material.Concrete,
			parent = model,
		})
	end

	-- 6 palmiers tropicaux
	for i = 1, 6 do
		local angle = (i / 6) * math.pi * 2 + 0.25
		local dist = 28 + (i % 2) * 5
		buildPalmTree(model, Vector3.new(math.cos(angle) * dist, 1.4, math.sin(angle) * dist), 23 + (i % 3) * 4, i)
	end

	-- 5 flamboyants fleuris rouge-orange
	for i = 1, 5 do
		local angle = (i / 5) * math.pi * 2 + 0.7
		local dist = 17 + (i % 2) * 4
		buildFlamboyantTree(model, Vector3.new(math.cos(angle) * dist, 1.4, math.sin(angle) * dist), 0.95 + (i % 2) * 0.18, i * 1.4)
	end

	-- Mât drapeau togolais au centre
	buildTogoFlagpole(model, Vector3.new(0, 1.4, 0))
end

local function buildZebraCrossings(parent: Instance)
	local model = Instance.new("Model")
	model.Name = "DekonCrosswalks"
	model.Parent = parent

	local dirs = {
		{ pos = Vector3.new(0, 0.19, -104), rotY = 0 },
		{ pos = Vector3.new(0, 0.19, 104), rotY = 0 },
		{ pos = Vector3.new(-104, 0.19, 0), rotY = math.pi * 0.5 },
		{ pos = Vector3.new(104, 0.19, 0), rotY = math.pi * 0.5 },
	}
	for _, d in ipairs(dirs) do
		for s = -5, 5 do
			makePart({
				name = "ZebraStripe",
				size = Vector3.new(3.2, 0.08, 12.5),
				cframe = CFrame.new(d.pos) * CFrame.Angles(0, d.rotY, 0) * CFrame.new(s * 5.8, 0, 0),
				color = Color3.fromRGB(242, 242, 238),
				material = Enum.Material.SmoothPlastic,
				canCollide = false,
				castShadow = false,
				parent = model,
			})
		end
	end
end

type TrafficLampGroup = {
	red: Part,
	orange: Part,
	green: Part,
	light: PointLight,
}

local function buildTrafficLights(parent: Instance)
	local model = Instance.new("Model")
	model.Name = "DekonTrafficLights"
	model.Parent = parent

	local nsGroups: { TrafficLampGroup } = {}
	local ewGroups: { TrafficLampGroup } = {}

	local placements = {
		{ pos = Vector3.new(-74, 0, -78), yaw = 0, axis = "NS" },
		{ pos = Vector3.new(74, 0, 78), yaw = math.pi, axis = "NS" },
		{ pos = Vector3.new(-78, 0, 74), yaw = math.pi * 0.5, axis = "EW" },
		{ pos = Vector3.new(78, 0, -74), yaw = -math.pi * 0.5, axis = "EW" },
	}

	for idx, info in ipairs(placements) do
		local baseCf = CFrame.new(info.pos) * CFrame.Angles(0, info.yaw, 0)

		-- Poteau vertical potence
		makePart({
			name = "Pole_" .. idx,
			size = Vector3.new(22, 1.3, 1.3),
			cframe = baseCf * CFrame.new(0, 11, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(72, 78, 86),
			material = Enum.Material.Metal,
			shape = Enum.PartType.Cylinder,
			parent = model,
		})

		-- Bras horizontal potence au-dessus de la voie
		makePart({
			name = "Arm_" .. idx,
			size = Vector3.new(18, 0.9, 0.9),
			cframe = baseCf * CFrame.new(8.5, 20.5, 0),
			color = Color3.fromRGB(72, 78, 86),
			material = Enum.Material.Metal,
			shape = Enum.PartType.Cylinder,
			canCollide = false,
			parent = model,
		})

		-- Boîtier tricolore
		makePart({
			name = "Housing_" .. idx,
			size = Vector3.new(2.4, 7.2, 2.0),
			cframe = baseCf * CFrame.new(14.5, 19.6, 0),
			color = Color3.fromRGB(24, 27, 32),
			material = Enum.Material.Metal,
			canCollide = false,
			parent = model,
		})

		local redLamp = makePart({
			name = "Red",
			size = Vector3.new(1.4, 1.4, 1.4),
			cframe = baseCf * CFrame.new(14.5, 21.8, -0.85),
			color = Color3.fromRGB(60, 18, 18),
			material = Enum.Material.SmoothPlastic,
			shape = Enum.PartType.Ball,
			canCollide = false,
			castShadow = false,
			parent = model,
		})
		local orangeLamp = makePart({
			name = "Orange",
			size = Vector3.new(1.4, 1.4, 1.4),
			cframe = baseCf * CFrame.new(14.5, 19.6, -0.85),
			color = Color3.fromRGB(65, 45, 14),
			material = Enum.Material.SmoothPlastic,
			shape = Enum.PartType.Ball,
			canCollide = false,
			castShadow = false,
			parent = model,
		})
		local greenLamp = makePart({
			name = "Green",
			size = Vector3.new(1.4, 1.4, 1.4),
			cframe = baseCf * CFrame.new(14.5, 17.4, -0.85),
			color = Color3.fromRGB(16, 65, 32),
			material = Enum.Material.SmoothPlastic,
			shape = Enum.PartType.Ball,
			canCollide = false,
			castShadow = false,
			parent = model,
		})

		local pl = Instance.new("PointLight")
		pl.Range = 28
		pl.Brightness = 2.0
		pl.Color = Color3.fromRGB(34, 197, 94)
		pl.Parent = orangeLamp

		local group: TrafficLampGroup = {
			red = redLamp,
			orange = orangeLamp,
			green = greenLamp,
			light = pl,
		}
		if info.axis == "NS" then
			table.insert(nsGroups, group)
		else
			table.insert(ewGroups, group)
		end
	end

	local function applyState(groups: { TrafficLampGroup }, state: "green" | "orange" | "red")
		for _, g in ipairs(groups) do
			g.red.Material = if state == "red" then Enum.Material.Neon else Enum.Material.SmoothPlastic
			g.red.Color = if state == "red" then Color3.fromRGB(239, 68, 68) else Color3.fromRGB(58, 18, 18)

			g.orange.Material = if state == "orange" then Enum.Material.Neon else Enum.Material.SmoothPlastic
			g.orange.Color = if state == "orange" then Color3.fromRGB(245, 158, 11) else Color3.fromRGB(64, 42, 12)

			g.green.Material = if state == "green" then Enum.Material.Neon else Enum.Material.SmoothPlastic
			g.green.Color = if state == "green" then Color3.fromRGB(34, 197, 94) else Color3.fromRGB(14, 58, 28)

			if state == "red" then
				g.light.Color = Color3.fromRGB(239, 68, 68)
			elseif state == "orange" then
				g.light.Color = Color3.fromRGB(245, 158, 11)
			else
				g.light.Color = Color3.fromRGB(34, 197, 94)
			end
		end
	end

	-- Cycle réaliste Vert / Orange / Rouge sur axes N/S et E/O
	task.spawn(function()
		while model.Parent ~= nil do
			applyState(nsGroups, "green")
			applyState(ewGroups, "red")
			task.wait(10)

			applyState(nsGroups, "orange")
			task.wait(2.5)

			applyState(nsGroups, "red")
			applyState(ewGroups, "green")
			task.wait(10)

			applyState(ewGroups, "orange")
			task.wait(2.5)
		end
	end)
end

local function buildPolytank(parent: Instance, pos: Vector3)
	-- Support métallique
	makePart({
		name = "PolytankStand",
		size = Vector3.new(5.5, 2.2, 5.5),
		cframe = CFrame.new(pos + Vector3.new(0, 1.1, 0)),
		color = Color3.fromRGB(58, 64, 72),
		material = Enum.Material.Metal,
		parent = parent,
	})
	-- Citerne bleue Polytank
	makePart({
		name = "Polytank",
		size = Vector3.new(6.4, 5.4, 5.4),
		cframe = CFrame.new(pos + Vector3.new(0, 5.4, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = POLYTANK_BLUE,
		material = Enum.Material.SmoothPlastic,
		shape = Enum.PartType.Cylinder,
		parent = parent,
	})
end

local function buildParkedZem(parent: Instance, cf: CFrame, bodyColor: Color3)
	local p3d = Photo3DUtil.PlaceStatic(
		"Zem125",
		parent,
		cf,
		{ targetLength = 6.2, canCollide = false, name = "ParkedZem_PBR" }
	)
	if p3d then
		return
	end

	local m = Instance.new("Model")
	m.Name = "ParkedZem"
	m.Parent = parent

	-- Roues
	for _, zOff in ipairs({ -2.1, 2.1 }) do
		makePart({
			name = "Wheel",
			size = Vector3.new(0.75, 2.4, 2.4),
			cframe = cf * CFrame.new(0, 1.2, zOff),
			color = Color3.fromRGB(24, 26, 30),
			material = Enum.Material.Rubber,
			shape = Enum.PartType.Cylinder,
			canCollide = false,
			parent = m,
		})
	end
	-- Châssis + réservoir
	makePart({
		name = "Frame",
		size = Vector3.new(1.3, 1.5, 4.4),
		cframe = cf * CFrame.new(0, 2.2, 0),
		color = bodyColor,
		material = Enum.Material.Metal,
		canCollide = false,
		parent = m,
	})
	-- Selle noire
	makePart({
		name = "Seat",
		size = Vector3.new(1.2, 0.5, 2.2),
		cframe = cf * CFrame.new(0, 3.1, 0.5),
		color = Color3.fromRGB(22, 24, 28),
		material = Enum.Material.Leather,
		canCollide = false,
		parent = m,
	})
	-- Guidon
	makePart({
		name = "Handlebar",
		size = Vector3.new(2.8, 0.25, 0.25),
		cframe = cf * CFrame.new(0, 3.6, -1.6),
		color = Color3.fromRGB(190, 198, 206),
		material = Enum.Material.Metal,
		canCollide = false,
		parent = m,
	})
end

local function buildKiosk(parent: Instance, cf: CFrame, primaryColor: Color3, label: string)
	local kiosk = Instance.new("Model")
	kiosk.Name = "Kiosk_" .. label
	kiosk.Parent = parent

	makePart({
		name = "KioskBody",
		size = Vector3.new(9.5, 8.8, 7.2),
		cframe = cf * CFrame.new(0, 4.4, 0),
		color = primaryColor,
		material = Enum.Material.Metal,
		parent = kiosk,
	})
	makePart({
		name = "KioskRoof",
		size = Vector3.new(11.4, 0.8, 9.2),
		cframe = cf * CFrame.new(0, 9.1, 0),
		color = Color3.fromRGB(36, 44, 58),
		material = Enum.Material.Metal,
		parent = kiosk,
	})
	local sign = makePart({
		name = "KioskSign",
		size = Vector3.new(8.6, 2.2, 0.3),
		cframe = cf * CFrame.new(0, 7.4, -3.75),
		color = Color3.fromRGB(15, 23, 42),
		material = Enum.Material.SmoothPlastic,
		canCollide = false,
		parent = kiosk,
	})
	addSignGui(sign, Enum.NormalId.Front, label, "228 • MOBILE MONEY", Color3.fromRGB(15, 23, 42), Color3.fromRGB(250, 204, 21))
end

local function buildBillboard(parent: Instance, cf: CFrame, title: string, subtitle: string, bg: Color3, fg: Color3)
	local bb = Instance.new("Model")
	bb.Name = "Billboard_4x3"
	bb.Parent = parent

	makePart({
		name = "Pillar",
		size = Vector3.new(20, 1.8, 1.8),
		cframe = cf * CFrame.new(0, 10, 0) * CFrame.Angles(0, 0, math.pi * 0.5),
		color = Color3.fromRGB(64, 70, 78),
		material = Enum.Material.Metal,
		shape = Enum.PartType.Cylinder,
		parent = bb,
	})
	local board = makePart({
		name = "Board",
		size = Vector3.new(24, 14, 1.1),
		cframe = cf * CFrame.new(0, 22, 0),
		color = bg,
		material = Enum.Material.SmoothPlastic,
		parent = bb,
	})
	addSignGui(board, Enum.NormalId.Front, title, subtitle, bg, fg)
	addSignGui(board, Enum.NormalId.Back, title, subtitle, bg, fg)
end

type CornerBuildingConfig = {
	anchorName: string,
	pos: Vector3,
	yaw: number,
	photoAsset: string?,
	photoHeight: number?,
	photoYawOffset: number?,
	facadeColor: Color3,
	trimColor: Color3,
	awningColors: { Color3 },
	signs: { { title: string, sub: string, bg: Color3, fg: Color3 } },
	kioskColor: Color3,
	kioskLabel: string,
	billboardTitle: string,
	billboardSub: string,
	billboardBg: Color3,
}

local function buildCornerBuilding(parent: Instance, cfg: CornerBuildingConfig)
	local model = Instance.new("Model")
	model.Name = cfg.anchorName
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model.Parent = parent

	local baseCf = CFrame.new(cfg.pos) * CFrame.Angles(0, cfg.yaw, 0)
	local w = 78
	local d = 64
	local floorH = 12.5
	local floors = 4 -- RDC + R+3 = 4 niveaux (~50 studs)
	local totalH = floorH * floors

	-- Trottoir / socle surélevé
	local sidewalk = makePart({
		name = "SidewalkPad",
		size = Vector3.new(w + 26, 0.9, d + 26),
		cframe = baseCf * CFrame.new(0, 0.45, 0),
		color = Color3.fromRGB(184, 178, 168),
		material = Enum.Material.Concrete,
		parent = model,
	})
	model.PrimaryPart = sidewalk

	-- Version Photo-to-3D PBR haute fidélité (si présente dans ReplicatedStorage.Photo3DAssets)
	if cfg.photoAsset and Photo3DUtil.HasAsset(cfg.photoAsset) then
		local p3d, p3dSize = Photo3DUtil.PlaceStatic(
			cfg.photoAsset,
			model,
			baseCf * CFrame.new(0, 0.9, 4),
			{
				targetHeight = cfg.photoHeight or 60,
				yawOffset = cfg.photoYawOffset or math.pi,
				canCollide = true,
				name = "Photo3DCornerBuilding",
			}
		)
		if p3d and p3dSize then
			local frontZ = -math.max(d * 0.5, p3dSize.Z * 0.48) - 8
			-- Enseigne totem Lomé sur le trottoir (ne bloque pas la façade PBR)
			local sign0 = cfg.signs[1]
			if sign0 then
				local totemPost = makePart({
					name = "TotemPost",
					size = Vector3.new(12, 1.1, 1.1),
					cframe = baseCf * CFrame.new(w * 0.34, 6.9, frontZ) * CFrame.Angles(0, 0, math.pi * 0.5),
					color = Color3.fromRGB(48, 56, 68),
					material = Enum.Material.Metal,
					shape = Enum.PartType.Cylinder,
					parent = model,
				})
				local _ = totemPost
				local totemBoard = makePart({
					name = "TotemSign",
					size = Vector3.new(18, 5.2, 0.9),
					cframe = baseCf * CFrame.new(w * 0.34, 13.8, frontZ),
					color = sign0.bg,
					material = Enum.Material.SmoothPlastic,
					canCollide = false,
					parent = model,
				})
				addSignGui(totemBoard, Enum.NormalId.Front, sign0.title, sign0.sub, sign0.bg, sign0.fg)
				addSignGui(totemBoard, Enum.NormalId.Back, sign0.title, sign0.sub, sign0.bg, sign0.fg)
			end

			-- Kiosque T-Money/Flooz + 2 motos Zem PBR garées sur le trottoir avant
			buildKiosk(model, baseCf * CFrame.new(-w * 0.34, 0.9, frontZ - 1), cfg.kioskColor, cfg.kioskLabel)
			buildParkedZem(model, baseCf * CFrame.new(-8, 0.9, frontZ - 1.5) * CFrame.Angles(0, math.rad(72), 0), Color3.fromHex("#FACC15"))
			buildParkedZem(model, baseCf * CFrame.new(2, 0.9, frontZ - 1.5) * CFrame.Angles(0, math.rad(68), 0), Color3.fromHex("#DC2626"))
			return
		end
	end

	-- Corps principal R+3 béton patiné
	makePart({
		name = "MainStructure",
		size = Vector3.new(w, totalH, d),
		cframe = baseCf * CFrame.new(0, 0.9 + totalH * 0.5, 0),
		color = cfg.facadeColor,
		material = Enum.Material.Concrete,
		parent = model,
	})

	-- Acrotère toit plat
	makePart({
		name = "Parapet",
		size = Vector3.new(w + 1.6, 2.8, d + 1.6),
		cframe = baseCf * CFrame.new(0, 0.9 + totalH + 1.4, 0),
		color = cfg.trimColor,
		material = Enum.Material.Concrete,
		parent = model,
	})

	-- Balcons en creux avec garde-corps + fenêtres nocturnes sur R+1, R+2, R+3
	for floorIdx = 1, floors - 1 do
		local yFloor = 0.9 + floorIdx * floorH
		-- Dalle balcon avant (face vers le carrefour)
		makePart({
			name = "BalconySlab_F" .. floorIdx,
			size = Vector3.new(w - 6, 1.0, 5.4),
			cframe = baseCf * CFrame.new(0, yFloor, -d * 0.5 - 2.4),
			color = cfg.trimColor,
			material = Enum.Material.Concrete,
			parent = model,
		})
		-- Garde-corps métallique
		makePart({
			name = "Railing_F" .. floorIdx,
			size = Vector3.new(w - 6.4, 3.2, 0.45),
			cframe = baseCf * CFrame.new(0, yFloor + 2.1, -d * 0.5 - 4.8),
			color = Color3.fromRGB(45, 52, 62),
			material = Enum.Material.Metal,
			parent = model,
		})
		-- Niche sombre de balcon + fenêtres éclairées la nuit
		for col = -2, 2 do
			local xOff = col * 14
			local win = makePart({
				name = "Window",
				size = Vector3.new(8.2, 6.2, 0.6),
				cframe = baseCf * CFrame.new(xOff, yFloor + 5.8, -d * 0.5 - 0.15),
				color = Color3.fromRGB(42, 56, 74),
				material = Enum.Material.Glass,
				reflectance = 0.3,
				canCollide = false,
				castShadow = false,
				parent = model,
			})
			CollectionService:AddTag(win, "NightWindow")

			-- Climatiseur blanc extérieur sur certains étages
			if (col + floorIdx) % 2 == 0 then
				makePart({
					name = "ACUnit",
					size = Vector3.new(2.8, 2.0, 1.6),
					cframe = baseCf * CFrame.new(xOff + 5.4, yFloor + 3.0, -d * 0.5 - 0.9),
					color = Color3.fromRGB(234, 236, 240),
					material = Enum.Material.Metal,
					canCollide = false,
					parent = model,
				})
			end
		end
	end

	-- RDC : Auvents rayés colorés + enseignes SurfaceGui lisibles
	local shopCount = #cfg.signs
	local shopSpan = (w - 8) / shopCount
	for i, signData in ipairs(cfg.signs) do
		local xOff = -(w - 8) * 0.5 + shopSpan * (i - 0.5)

		-- Bandeau d'enseigne
		local signBoard = makePart({
			name = "ShopSign_" .. i,
			size = Vector3.new(shopSpan - 2.2, 4.2, 0.9),
			cframe = baseCf * CFrame.new(xOff, 11.4, -d * 0.5 - 0.55),
			color = signData.bg,
			material = Enum.Material.SmoothPlastic,
			canCollide = false,
			parent = model,
		})
		addSignGui(signBoard, Enum.NormalId.Front, signData.title, signData.sub, signData.bg, signData.fg)

		-- Auvent rayé incliné (alternance 2 couleurs)
		local stripes = 4
		local stripeW = (shopSpan - 2.4) / stripes
		for s = 1, stripes do
			local sx = xOff - (shopSpan - 2.4) * 0.5 + stripeW * (s - 0.5)
			local col = cfg.awningColors[(s % #cfg.awningColors) + 1]
			makePart({
				name = "AwningStripe",
				size = Vector3.new(stripeW, 0.35, 6.2),
				cframe = baseCf * CFrame.new(sx, 8.6, -d * 0.5 - 2.8) * CFrame.Angles(math.rad(16), 0, 0),
				color = col,
				material = Enum.Material.Fabric,
				canCollide = false,
				parent = model,
			})
		end

		-- Vitrine RDC
		local shopWin = makePart({
			name = "ShopWindow_" .. i,
			size = Vector3.new(shopSpan - 4.5, 6.8, 0.5),
			cframe = baseCf * CFrame.new(xOff, 4.5, -d * 0.5 - 0.12),
			color = Color3.fromRGB(58, 74, 92),
			material = Enum.Material.Glass,
			reflectance = 0.25,
			canCollide = false,
			parent = model,
		})
		CollectionService:AddTag(shopWin, "NightWindow")
	end

	-- Citernes bleues Polytank sur le toit
	buildPolytank(model, (baseCf * CFrame.new(-16, 0.9 + totalH, 10)).Position)
	buildPolytank(model, (baseCf * CFrame.new(-7, 0.9 + totalH, 10)).Position)

	-- Annexe tôle rouillée à l'arrière
	makePart({
		name = "BackAnnex",
		size = Vector3.new(26, 11, 18),
		cframe = baseCf * CFrame.new(12, 6.4, d * 0.5 + 9),
		color = Color3.fromRGB(168, 152, 134),
		material = Enum.Material.Concrete,
		parent = model,
	})
	makePart({
		name = "RustyRoof",
		size = Vector3.new(28, 0.7, 20),
		cframe = baseCf * CFrame.new(12, 12.6, d * 0.5 + 9) * CFrame.Angles(math.rad(-8), 0, 0),
		color = Color3.fromRGB(134, 78, 52),
		material = Enum.Material.Metal,
		parent = model,
	})

	-- Kiosque jaune/bleu sur le trottoir avant
	buildKiosk(model, baseCf * CFrame.new(-w * 0.36, 0.9, -d * 0.5 - 10), cfg.kioskColor, cfg.kioskLabel)

	-- Panneau publicitaire 4×3
	buildBillboard(
		model,
		baseCf * CFrame.new(w * 0.12, 0.9 + totalH, -d * 0.32),
		cfg.billboardTitle,
		cfg.billboardSub,
		cfg.billboardBg,
		Color3.new(1, 1, 1)
	)

	-- 2 motos Zem garées devant l'immeuble
	buildParkedZem(model, baseCf * CFrame.new(-8, 0.9, -d * 0.5 - 9.5) * CFrame.Angles(0, math.rad(72), 0), Color3.fromHex("#FACC15"))
	buildParkedZem(model, baseCf * CFrame.new(-2, 0.9, -d * 0.5 - 9.5) * CFrame.Angles(0, math.rad(68), 0), Color3.fromHex("#DC2626"))
end

local function buildUtilityPolesAndWires(parent: Instance)
	local model = Instance.new("Model")
	model.Name = "DekonUtilityNetwork"
	model.Parent = parent

	local polePositions = {
		Vector3.new(-108, 0, -108),
		Vector3.new(108, 0, -108),
		Vector3.new(108, 0, 108),
		Vector3.new(-108, 0, 108),
	}

	local attachments: { Attachment } = {}
	for i, pos in ipairs(polePositions) do
		local pole = makePart({
			name = "UtilityPole_" .. i,
			size = Vector3.new(28, 1.3, 1.3),
			cframe = CFrame.new(pos + Vector3.new(0, 14, 0)) * CFrame.Angles(0, 0, math.pi * 0.5),
			color = Color3.fromRGB(110, 106, 100),
			material = Enum.Material.Concrete,
			shape = Enum.PartType.Cylinder,
			parent = model,
		})

		-- Traverse + lampadaire nocturne
		local lampHead = makePart({
			name = "StreetLamp_" .. i,
			size = Vector3.new(3.2, 0.7, 1.6),
			cframe = CFrame.new(pos + Vector3.new(0, 27.5, 0)),
			color = Color3.fromRGB(255, 226, 165),
			material = Enum.Material.SmoothPlastic,
			canCollide = false,
			parent = model,
		})
		local light = Instance.new("PointLight")
		light.Range = 56
		light.Brightness = 2.2
		light.Color = Color3.fromRGB(255, 214, 148)
		light.Enabled = false
		light.Parent = lampHead
		CollectionService:AddTag(lampHead, "StreetLamp")

		local att = Instance.new("Attachment")
		att.Position = Vector3.new(12.5, 0, 0) -- extrémité haute du cylindre tourné
		att.Parent = pole
		table.insert(attachments, att)
	end

	-- Câbles aériens (Beams) entre poteaux
	for i = 1, #attachments do
		local nextIdx = (i % #attachments) + 1
		local beam = Instance.new("Beam")
		beam.Attachment0 = attachments[i]
		beam.Attachment1 = attachments[nextIdx]
		beam.Color = ColorSequence.new(Color3.fromRGB(24, 24, 28))
		beam.Width0 = 0.22
		beam.Width1 = 0.22
		beam.CurveSize0 = -6
		beam.CurveSize1 = -6
		beam.Segments = 12
		beam.FaceCamera = true
		beam.Parent = model
	end
end

function DekonHeroBuilder.Build(worldFolder: Folder): SpawnLocation
	local dekonFolder = Instance.new("Folder")
	dekonFolder.Name = "Hero_CarrefourDekon"
	dekonFolder.Parent = worldFolder

	-- SpawnLocation discret sur le trottoir Ouest de Dékon (-142, 1.2, -52) face au carrefour
	local spawnLoc = workspace:FindFirstChild("DekonWestSpawn") :: SpawnLocation?
	if not spawnLoc then
		local created = Instance.new("SpawnLocation")
		created.Name = "DekonWestSpawn"
		created.Parent = dekonFolder
		spawnLoc = created
	end
	assert(spawnLoc ~= nil)
	spawnLoc.Size = Vector3.new(10, 1, 10)
	spawnLoc.CFrame = CFrame.lookAt(Vector3.new(-142, 1.2, -52), Vector3.new(0, 1.2, 0))
	spawnLoc.Anchored = true
	spawnLoc.CanCollide = false
	spawnLoc.Transparency = 1
	spawnLoc.Neutral = true
	spawnLoc.Duration = 0
	spawnLoc.AllowTeamChangeOnTouch = false
	for _, child in ipairs(spawnLoc:GetChildren()) do
		if child:IsA("Decal") then
			child:Destroy()
		end
	end

	-- Rond-point paysager, passages piétons, feux tricolores animés, poteaux/câbles
	buildRoundabout(dekonFolder)
	buildZebraCrossings(dekonFolder)
	buildTrafficLights(dekonFolder)
	buildUtilityPolesAndWires(dekonFolder)

	-- 4 Palmiers PBR encadrant les 4 avenues autour de Carrefour de Dékon
	local avenuePalms = {
		Vector3.new(-118, 0, -112),
		Vector3.new(118, 0, -112),
		Vector3.new(-118, 0, 112),
		Vector3.new(118, 0, 112),
	}
	for idx, pos in ipairs(avenuePalms) do
		buildPalmTree(dekonFolder, pos, 24, idx * 2.3)
	end

	-- 4 Immeubles d'angle R+3 détaillés dans leurs LandmarkAnchor_* respectifs
	local corners: { CornerBuildingConfig } = {
		{
			anchorName = "LandmarkAnchor_DekonNW",
			pos = Vector3.new(-152, 0, -152),
			yaw = math.rad(-135),
			photoAsset = "DekonBeigeBank",
			photoHeight = 68,
			photoYawOffset = math.rad(135),
			facadeColor = Color3.fromRGB(216, 198, 170),
			trimColor = Color3.fromRGB(168, 146, 118),
			awningColors = { Color3.fromRGB(220, 38, 38), Color3.fromRGB(248, 250, 252) },
			signs = {
				{ title = "BANQUE LOMÉ", sub = "AGENCE DÉKON", bg = Color3.fromRGB(15, 42, 82), fg = Color3.fromRGB(250, 204, 21) },
				{ title = "PHARMA DÉKON", sub = "GARDE 24H/24", bg = Color3.fromRGB(12, 118, 68), fg = Color3.new(1, 1, 1) },
			},
			kioskColor = Color3.fromRGB(250, 204, 21),
			kioskLabel = "T-MONEY",
			billboardTitle = "TGOGO 228",
			billboardSub = "LOMÉ EN DIRECT • ZEM & TAXI",
			billboardBg = Color3.fromRGB(15, 23, 42),
		},
		{
			anchorName = "LandmarkAnchor_DekonNE",
			pos = Vector3.new(152, 0, -148),
			yaw = math.rad(135),
			photoAsset = "DekonBuilding",
			photoHeight = 70,
			photoYawOffset = math.pi,
			facadeColor = Color3.fromRGB(210, 186, 156),
			trimColor = Color3.fromRGB(142, 126, 108),
			awningColors = { Color3.fromRGB(29, 78, 216), Color3.fromRGB(250, 204, 21) },
			signs = {
				{ title = "TELECOM 228", sub = "FIBRE & 4G+", bg = Color3.fromRGB(18, 64, 152), fg = Color3.new(1, 1, 1) },
				{ title = "TECH MOBILE", sub = "SMARTPHONES", bg = Color3.fromRGB(28, 32, 42), fg = Color3.fromRGB(56, 189, 248) },
			},
			kioskColor = Color3.fromRGB(37, 99, 235),
			kioskLabel = "FLOOZ",
			billboardTitle = "FIBRE 228",
			billboardSub = "CONNECTEZ LOMÉ À TRÈS HAUT DÉBIT",
			billboardBg = Color3.fromRGB(14, 116, 144),
		},
		{
			anchorName = "LandmarkAnchor_DekonSW",
			pos = Vector3.new(-148, 0, 154),
			yaw = math.rad(-45),
			photoAsset = "DekonCornerShop",
			photoHeight = 60,
			photoYawOffset = math.pi,
			facadeColor = Color3.fromRGB(204, 178, 146),
			trimColor = Color3.fromRGB(156, 110, 78),
			awningColors = { Color3.fromRGB(16, 185, 129), Color3.fromRGB(248, 250, 252) },
			signs = {
				{ title = "TRANSFERT 228", sub = "CASH EXPRESS", bg = Color3.fromRGB(180, 83, 9), fg = Color3.new(1, 1, 1) },
				{ title = "ALIMENTATION", sub = "SUPERETTE DÉKON", bg = Color3.fromRGB(153, 27, 27), fg = Color3.fromRGB(254, 240, 138) },
			},
			kioskColor = Color3.fromRGB(250, 204, 21),
			kioskLabel = "KIOSQUE 228",
			billboardTitle = "GARAGE 228",
			billboardSub = "MOTOS ZEM • DR 160 • PRADO VIP",
			billboardBg = Color3.fromRGB(153, 27, 27),
		},
		{
			anchorName = "LandmarkAnchor_DekonSE",
			pos = Vector3.new(162, 0, 154),
			yaw = math.rad(45),
			photoAsset = "DekonBeigeBank",
			photoHeight = 64,
			photoYawOffset = math.rad(135),
			facadeColor = Color3.fromRGB(224, 208, 184),
			trimColor = Color3.fromRGB(146, 138, 126),
			awningColors = { Color3.fromRGB(245, 158, 11), Color3.fromRGB(30, 41, 59) },
			signs = {
				{ title = "BOUTIQUE WAX", sub = "GRAND MARCHÉ", bg = Color3.fromRGB(124, 45, 18), fg = Color3.fromRGB(253, 224, 71) },
				{ title = "CASH EXPRESS", sub = "CHANGE & BILLETS", bg = Color3.fromRGB(22, 101, 52), fg = Color3.new(1, 1, 1) },
			},
			kioskColor = Color3.fromRGB(29, 78, 216),
			kioskLabel = "CABINE 228",
			billboardTitle = "HÔTEL 2 FÉVRIER",
			billboardSub = "SKYLINE & LOBBY VIP DE LOMÉ",
			billboardBg = Color3.fromRGB(30, 41, 59),
		},
	}

	for _, cfg in ipairs(corners) do
		buildCornerBuilding(dekonFolder, cfg)
	end

	return spawnLoc
end

return DekonHeroBuilder
