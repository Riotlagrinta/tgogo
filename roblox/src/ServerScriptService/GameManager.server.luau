--!strict
-- TGOGO Lomé — Gestionnaire Serveur Autoritaire (Économie FCFA, DataStore, Missions, TP, Intérieurs, Cycle Jour/Nuit)

local CollectionService = game:GetService("CollectionService")
local DataStoreService = game:GetService("DataStoreService")
local Lighting = game:GetService("Lighting")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local ServerStorage = game:GetService("ServerStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameCatalog = require(Shared:WaitForChild("GameCatalog"))
local Remotes = require(Shared:WaitForChild("Remotes")).Get()

-- API interne VehicleSystem
local vehicleApi = ServerStorage:WaitForChild("TGOGO_VehicleAPI", 15) :: Folder
local fnSpawnVehicle = vehicleApi:WaitForChild("SpawnVehicle") :: BindableFunction
local fnGetVehicle = vehicleApi:WaitForChild("GetVehicle") :: BindableFunction
local fnTeleportVehicle = vehicleApi:WaitForChild("TeleportVehicle") :: BindableFunction

-- Données réelles de Lomé (générées par Agent 2)
type LandmarkRecord = {
	id: string,
	name: string,
	subtitle: string?,
	x: number,
	z: number,
	spawnX: number?,
	spawnZ: number?,
	interiorId: string?,
	enterable: boolean?,
	accent: { r: number, g: number, b: number }?,
}

local function loadLandmarks(): { LandmarkRecord }
	local lomeData = ReplicatedStorage:FindFirstChild("LomeData")
	local mod = if lomeData then lomeData:FindFirstChild("LandmarksData") else nil
	if mod and mod:IsA("ModuleScript") then
		local ok, data = pcall(require, mod)
		if ok and type(data) == "table" and #data > 0 then
			return data :: { LandmarkRecord }
		end
	end
	return {
		{ id = "carrefour_dekon", name = "Carrefour de Dékon", x = 0, z = 0, spawnX = -155, spawnZ = 12 },
		{ id = "hotel_2_fevrier", name = "Hôtel 2 Février", x = -520, z = 620, interiorId = "hotel_2_fevrier" },
		{ id = "garage_228", name = "Garage 228 Moto Lab", x = 280, z = -190, interiorId = "garage_228" },
		{ id = "maquis_mono", name = "Maquis Plage du Mono", x = 420, z = 980, interiorId = "maquis_mono" },
		{ id = "grand_marche", name = "Grand Marché Assigamé", x = 240, z = 540, interiorId = "grand_marche" },
		{ id = "cathedrale_lome", name = "Cathédrale du Sacré-Cœur", x = 110, z = 680 },
		{ id = "monument_independance", name = "Monument de l'Indépendance", x = -460, z = 440 },
		{ id = "palais_de_lome", name = "Palais de Lomé", x = -860, z = 920 },
	}
end

local LANDMARKS: { LandmarkRecord } = loadLandmarks()
local LANDMARKS_BY_ID: { [string]: LandmarkRecord } = {}
for _, lm in ipairs(LANDMARKS) do
	LANDMARKS_BY_ID[lm.id] = lm
end

-- =========================================================================
-- PROFILS JOUEURS & DATASTORE SÉCURISÉ (PCALL)
-- =========================================================================
type ActiveMission = {
	stage: "pickup" | "dropoff",
	pickupId: string,
	pickupName: string,
	pickupPos: Vector3,
	dropoffId: string,
	dropoffName: string,
	dropoffPos: Vector3,
	reward: number,
	markerPart: Part?,
}

type PlayerSession = {
	fcfa: number,
	courses: number,
	combo: number,
	ownedVehicles: { [string]: boolean },
	equippedVehicle: string,
	activeInteriorId: string?,
	returnCFrame: CFrame?,
	mission: ActiveMission?,
	lastMissionReq: number,
	lastTeleportReq: number,
	lastActionReq: number,
	fcfaStat: IntValue,
	coursesStat: IntValue,
}

local playerStore: DataStore? = nil
do
	local ok, ds = pcall(function()
		return DataStoreService:GetDataStore("TGOGO_Lome_Profiles_v1")
	end)
	if ok then
		playerStore = ds
	else
		warn("[GameManager] DataStore indisponible (test local Studio) — mode mémoire actif.")
	end
end

local sessions: { [Player]: PlayerSession } = {}
local currentLighting: GameCatalog.LightingPresetId = "Soleil"
local lastLightingChange = 0

local markersFolder = Instance.new("Folder")
markersFolder.Name = "TGOGO_MissionMarkers"
markersFolder.Parent = workspace

local function notify(player: Player, message: string, kind: ("info" | "success" | "warning" | "error")?)
	Remotes.NotificationEvent:FireClient(player, {
		message = message,
		kind = kind or "info",
	})
end

local function buildMissionPayload(m: ActiveMission?): any
	if not m then
		return nil
	end
	local targetPos = if m.stage == "pickup" then m.pickupPos else m.dropoffPos
	return {
		stage = m.stage,
		pickupName = m.pickupName,
		dropoffName = m.dropoffName,
		reward = m.reward,
		targetX = targetPos.X,
		targetY = targetPos.Y,
		targetZ = targetPos.Z,
	}
end

local function syncHud(player: Player, extraModal: string?)
	local s = sessions[player]
	if not s then
		return
	end
	local ownedList: { string } = {}
	for vid, isOwned in pairs(s.ownedVehicles) do
		if isOwned then
			table.insert(ownedList, vid)
		end
	end
	Remotes.HudStateSync:FireClient(player, {
		fcfa = s.fcfa,
		courses = s.courses,
		combo = s.combo,
		ownedVehicles = ownedList,
		equippedVehicle = s.equippedVehicle,
		lighting = currentLighting,
		activeInteriorId = s.activeInteriorId,
		mission = buildMissionPayload(s.mission),
		openModal = extraModal,
	})
end

local function updateStats(s: PlayerSession)
	s.fcfaStat.Value = s.fcfa
	s.coursesStat.Value = s.courses
end

local function savePlayerProfile(player: Player)
	local s = sessions[player]
	if not s or not playerStore then
		return
	end
	local ownedList: { string } = {}
	for vid, owned in pairs(s.ownedVehicles) do
		if owned then
			table.insert(ownedList, vid)
		end
	end
	local dataToSave = {
		fcfa = s.fcfa,
		courses = s.courses,
		ownedVehicles = ownedList,
		equippedVehicle = s.equippedVehicle,
	}
	local ok, err = pcall(function()
		(playerStore :: DataStore):SetAsync("u_" .. tostring(player.UserId), dataToSave)
	end)
	if not ok then
		warn("[GameManager] Sauvegarde profil ignorée (" .. player.Name .. "): " .. tostring(err))
	end
end

local function loadPlayerProfile(player: Player): (number, number, { [string]: boolean }, string)
	local fcfa = GameCatalog.STARTING_FCFA
	local courses = 0
	local owned: { [string]: boolean } = { [GameCatalog.DEFAULT_VEHICLE_ID] = true }
	local equipped = GameCatalog.DEFAULT_VEHICLE_ID

	if playerStore then
		local ok, raw = pcall(function()
			return (playerStore :: DataStore):GetAsync("u_" .. tostring(player.UserId))
		end)
		if ok and type(raw) == "table" then
			if type(raw.fcfa) == "number" and raw.fcfa >= 0 then
				fcfa = math.floor(raw.fcfa)
			end
			if type(raw.courses) == "number" and raw.courses >= 0 then
				courses = math.floor(raw.courses)
			end
			if type(raw.ownedVehicles) == "table" then
				for _, vid in ipairs(raw.ownedVehicles) do
					if type(vid) == "string" and GameCatalog.GetVehicle(vid) then
						owned[vid] = true
					end
				end
			end
			if type(raw.equippedVehicle) == "string" and owned[raw.equippedVehicle] then
				equipped = raw.equippedVehicle
			end
		end
	end

	owned[GameCatalog.DEFAULT_VEHICLE_ID] = true
	return fcfa, courses, owned, equipped
end

-- =========================================================================
-- CYCLE JOUR / SOIR / NUIT (Lighting + Atmosphere + NightWindow + StreetLamp)
-- =========================================================================
local function applyLightingPreset(presetId: GameCatalog.LightingPresetId)
	local preset = GameCatalog.LIGHTING_PRESETS[presetId]
	if not preset then
		return
	end
	currentLighting = presetId

	Lighting.ClockTime = preset.clockTime
	Lighting.Brightness = preset.brightness
	Lighting.Ambient = preset.ambient
	Lighting.OutdoorAmbient = preset.outdoorAmbient

	local atmo = Lighting:FindFirstChildOfClass("Atmosphere")
	if atmo then
		atmo.Density = preset.atmosphereDensity
		atmo.Color = preset.atmosphereColor
		atmo.Decay = preset.atmosphereDecay
		atmo.Haze = preset.atmosphereHaze
	end

	local cc = Lighting:FindFirstChildOfClass("ColorCorrectionEffect")
	if cc then
		cc.TintColor = preset.tintColor
	end

	-- Fenêtres nocturnes
	local nightOn = preset.nightLightsOn
	for _, inst in ipairs(CollectionService:GetTagged("NightWindow")) do
		if inst:IsA("BasePart") then
			if nightOn then
				inst.Material = Enum.Material.Neon
				inst.Color = Color3.fromRGB(255, 224, 146)
			else
				inst.Material = Enum.Material.Glass
				inst.Color = Color3.fromRGB(52, 74, 98)
			end
		end
	end

	-- Lampadaires nocturnes
	for _, inst in ipairs(CollectionService:GetTagged("StreetLamp")) do
		if inst:IsA("BasePart") then
			inst.Material = if nightOn then Enum.Material.Neon else Enum.Material.SmoothPlastic
			local pl = inst:FindFirstChildOfClass("PointLight")
			if pl then
				pl.Enabled = nightOn
			end
		end
	end

	-- Diffuse la nouvelle ambiance à tous les joueurs
	for _, plr in ipairs(Players:GetPlayers()) do
		syncHud(plr)
	end
end

-- =========================================================================
-- MISSIONS ZEM / TAXI SERVEUR-AUTORITATIVES
-- =========================================================================
local function clearMissionMarker(s: PlayerSession)
	if s.mission and s.mission.markerPart then
		if s.mission.markerPart.Parent then
			s.mission.markerPart:Destroy()
		end
		s.mission.markerPart = nil
	end
end

local function createMissionMarker(player: Player, pos: Vector3, isPickup: boolean, labelText: string): Part
	local beacon = Instance.new("Part")
	beacon.Name = "MissionBeacon_" .. tostring(player.UserId)
	beacon.Shape = Enum.PartType.Cylinder
	beacon.Size = Vector3.new(42, 18, 18)
	beacon.CFrame = CFrame.new(pos.X, 21, pos.Z) * CFrame.Angles(0, 0, math.pi * 0.5)
	beacon.Color = if isPickup then Color3.fromRGB(16, 185, 129) else Color3.fromRGB(250, 204, 21)
	beacon.Material = Enum.Material.Neon
	beacon.Transparency = 0.58
	beacon.Anchored = true
	beacon.CanCollide = false
	beacon.CastShadow = false
	beacon:SetAttribute("OwnerUserId", player.UserId)
	beacon.Parent = markersFolder

	local bb = Instance.new("BillboardGui")
	bb.Size = UDim2.fromOffset(220, 62)
	bb.StudsOffset = Vector3.new(0, 26, 0)
	bb.AlwaysOnTop = true
	bb.Parent = beacon

	local txt = Instance.new("TextLabel")
	txt.Size = UDim2.fromScale(1, 1)
	txt.BackgroundColor3 = Color3.fromRGB(15, 23, 42)
	txt.BackgroundTransparency = 0.15
	txt.TextColor3 = if isPickup then Color3.fromRGB(52, 211, 153) else Color3.fromRGB(250, 204, 21)
	txt.Font = Enum.Font.GothamBlack
	txt.TextScaled = true
	txt.Text = labelText
	txt.Parent = bb

	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 10)
	corner.Parent = txt

	return beacon
end

local function landmarkSpawnPos(lm: LandmarkRecord): Vector3
	return Vector3.new(lm.spawnX or lm.x, 2.5, lm.spawnZ or lm.z)
end

local function startMissionForPlayer(player: Player)
	local s = sessions[player]
	if not s then
		return
	end
	local now = os.clock()
	if now - s.lastMissionReq < GameCatalog.MISSION_COOLDOWN_SEC then
		return
	end
	s.lastMissionReq = now

	if #LANDMARKS < 2 then
		notify(player, "Aucun itinéraire disponible pour le moment.", "warning")
		return
	end

	clearMissionMarker(s)

	local idx1 = math.random(1, #LANDMARKS)
	local idx2 = math.random(1, #LANDMARKS - 1)
	if idx2 >= idx1 then
		idx2 += 1
	end

	local lmPickup = LANDMARKS[idx1]
	local lmDrop = LANDMARKS[idx2]
	local pPos = landmarkSpawnPos(lmPickup)
	local dPos = landmarkSpawnPos(lmDrop)

	local distStuds = (dPos - pPos).Magnitude
	local distMeters = distStuds / 3.5
	local baseReward = math.clamp(math.floor((500 + distMeters * 2.2) / 50) * 50, 500, 4500)

	local marker = createMissionMarker(player, pPos, true, "CLIENT : " .. lmPickup.name)

	s.mission = {
		stage = "pickup",
		pickupId = lmPickup.id,
		pickupName = lmPickup.name,
		pickupPos = pPos,
		dropoffId = lmDrop.id,
		dropoffName = lmDrop.name,
		dropoffPos = dPos,
		reward = baseReward,
		markerPart = marker,
	}

	notify(player, "Course acceptée ! Récupère le client à " .. lmPickup.name .. " (" .. GameCatalog.FormatFCFA(baseReward) .. ")", "info")
	syncHud(player)
end

-- =========================================================================
-- TÉLÉPORTATION & INTÉRIEURS VISITABLES (AVEC STREAMINGENABLED SAFE)
-- =========================================================================
local function safeStreamAndTeleport(player: Player, targetCf: CFrame, allowVehicle: boolean)
	pcall(function()
		player:RequestStreamAroundAsync(targetCf.Position, 3)
	end)

	local char = player.Character
	local hum = if char then char:FindFirstChildOfClass("Humanoid") else nil
	local seatPart = if hum then hum.SeatPart else nil

	if allowVehicle and seatPart and seatPart:IsA("VehicleSeat") then
		local activeVeh = fnGetVehicle:Invoke(player) :: Model?
		if activeVeh and seatPart:IsDescendantOf(activeVeh) then
			fnTeleportVehicle:Invoke(player, targetCf + Vector3.new(0, 3.5, 0))
			return
		end
	end

	if hum and hum.Sit then
		hum.Sit = false
		task.wait(0.08)
	end

	if char then
		char:PivotTo(targetCf + Vector3.new(0, 3.0, 0))
	end
end

local function enterInterior(player: Player, interiorOrLandmarkId: string)
	local s = sessions[player]
	if not s then
		return
	end
	local spec = GameCatalog.GetInterior(interiorOrLandmarkId)
	if not spec then
		notify(player, "Intérieur introuvable.", "warning")
		return
	end

	local char = player.Character
	if char and not s.activeInteriorId then
		local root = char:FindFirstChild("HumanoidRootPart")
		if root and root:IsA("BasePart") then
			s.returnCFrame = root.CFrame
		end
	end

	s.activeInteriorId = spec.id
	local insideCf = CFrame.new(spec.origin + spec.spawnOffset) * CFrame.Angles(0, 0, 0)
	safeStreamAndTeleport(player, insideCf, false)
	notify(player, "Bienvenue dans : " .. spec.name, "info")
	syncHud(player)
end

local function exitInterior(player: Player)
	local s = sessions[player]
	if not s or not s.activeInteriorId then
		return
	end

	local spec = GameCatalog.GetInterior(s.activeInteriorId)
	local targetCf = s.returnCFrame
	if not targetCf and spec then
		local lm = LANDMARKS_BY_ID[spec.landmarkId]
		if lm then
			targetCf = CFrame.new(landmarkSpawnPos(lm))
		end
	end
	targetCf = targetCf or CFrame.new(-155, 4, 12)

	s.activeInteriorId = nil
	s.returnCFrame = nil
	safeStreamAndTeleport(player, targetCf, false)
	notify(player, "Retour dans les rues de Lomé.", "info")
	syncHud(player)
end

-- Connexion des ProximityPrompts natifs (PC [E], Xbox/PS5 (X)/(□), Tactile iPhone/Android)
local function bindInteractivePrompt(prompt: Instance)
	if not prompt:IsA("ProximityPrompt") then
		return
	end
	prompt.Triggered:Connect(function(player: Player)
		local action = prompt:GetAttribute("TGOGO_Action")
		if action == "EnterInterior" then
			local intId = prompt:GetAttribute("TGOGO_InteriorId")
			local lmId = prompt:GetAttribute("TGOGO_LandmarkId")
			enterInterior(player, tostring(intId or lmId or ""))
		elseif action == "ExitInterior" then
			exitInterior(player)
		elseif action == "StartMission" then
			startMissionForPlayer(player)
		elseif action == "OpenGarage" then
			syncHud(player, "garage")
		end
	end)
end

for _, inst in ipairs(CollectionService:GetTagged("TGOGO_InteractivePrompt")) do
	bindInteractivePrompt(inst)
end
CollectionService:GetInstanceAddedSignal("TGOGO_InteractivePrompt"):Connect(bindInteractivePrompt)

-- =========================================================================
-- REMOTE EVENTS SERVEUR-AUTORITAIRES
-- =========================================================================
Remotes.RequestSpawnVehicle.OnServerEvent:Connect(function(player: Player, vehicleId: any)
	if type(vehicleId) ~= "string" then
		return
	end
	local s = sessions[player]
	if not s then
		return
	end
	local now = os.clock()
	if now - s.lastActionReq < 0.5 then
		return
	end
	s.lastActionReq = now

	local spec = GameCatalog.GetVehicle(vehicleId)
	if not spec then
		return
	end

	-- Vérification stricte de propriété côté serveur
	if not s.ownedVehicles[vehicleId] and spec.price > 0 then
		notify(player, "Tu dois d'abord acheter ce véhicule au Garage 228.", "warning")
		return
	end

	if s.activeInteriorId then
		exitInterior(player)
		task.wait(0.15)
	end

	s.equippedVehicle = vehicleId
	fnSpawnVehicle:Invoke(player, vehicleId, nil)
	notify(player, spec.name .. " prêt ! Bonne route à Lomé.", "success")
	syncHud(player)
end)

Remotes.RequestBuyVehicle.OnServerEvent:Connect(function(player: Player, vehicleId: any)
	if type(vehicleId) ~= "string" then
		return
	end
	local s = sessions[player]
	if not s then
		return
	end
	local now = os.clock()
	if now - s.lastActionReq < 0.5 then
		return
	end
	s.lastActionReq = now

	local spec = GameCatalog.GetVehicle(vehicleId)
	if not spec then
		return
	end
	if s.ownedVehicles[vehicleId] then
		notify(player, "Tu possèdes déjà " .. spec.name .. ".", "info")
		return
	end
	if s.fcfa < spec.price then
		notify(player, "Fonds insuffisants (" .. GameCatalog.FormatFCFA(spec.price) .. " requis).", "error")
		return
	end

	s.fcfa -= spec.price
	s.ownedVehicles[vehicleId] = true
	s.equippedVehicle = vehicleId
	updateStats(s)
	notify(player, "Achat validé : " .. spec.name .. " !", "success")

	if not s.activeInteriorId then
		fnSpawnVehicle:Invoke(player, vehicleId, nil)
	end
	syncHud(player)
end)

Remotes.RequestTeleport.OnServerEvent:Connect(function(player: Player, landmarkId: any)
	if type(landmarkId) ~= "string" then
		return
	end
	local s = sessions[player]
	if not s then
		return
	end
	local now = os.clock()
	if now - s.lastTeleportReq < 1.0 then
		return
	end
	s.lastTeleportReq = now

	local lm = LANDMARKS_BY_ID[landmarkId]
	if not lm then
		return
	end

	s.activeInteriorId = nil
	s.returnCFrame = nil

	local spawnPos = landmarkSpawnPos(lm)
	local lookTarget = Vector3.new(lm.x, spawnPos.Y, lm.z)
	local cf = if (lookTarget - spawnPos).Magnitude > 4
		then CFrame.lookAt(spawnPos, lookTarget)
		else CFrame.new(spawnPos)

	safeStreamAndTeleport(player, cf, true)
	notify(player, "Téléporté vers " .. lm.name, "info")
	syncHud(player)
end)

Remotes.RequestStartMission.OnServerEvent:Connect(function(player: Player)
	startMissionForPlayer(player)
end)

Remotes.RequestSetLighting.OnServerEvent:Connect(function(player: Player, presetId: any)
	if presetId ~= "Soleil" and presetId ~= "Soir" and presetId ~= "Nuit" then
		return
	end
	local now = os.clock()
	if now - lastLightingChange < 1.0 then
		return
	end
	lastLightingChange = now
	applyLightingPreset(presetId)
	notify(player, "Ambiance changée : " .. GameCatalog.LIGHTING_PRESETS[presetId].label, "info")
end)

Remotes.RequestEnterInterior.OnServerEvent:Connect(function(player: Player, interiorId: any)
	if type(interiorId) ~= "string" then
		return
	end
	enterInterior(player, interiorId)
end)

Remotes.RequestExitInterior.OnServerEvent:Connect(function(player: Player)
	exitInterior(player)
end)

-- =========================================================================
-- VALIDATION DE PROGRESSION DES MISSIONS (SERVEUR HEARTBEAT)
-- =========================================================================
RunService.Heartbeat:Connect(function()
	for player, s in pairs(sessions) do
		local m = s.mission
		if not m then
			continue
		end

		local char = player.Character
		local root = if char then char:FindFirstChild("HumanoidRootPart") else nil
		if not root or not root:IsA("BasePart") then
			continue
		end

		local playerPos = root.Position
		if m.stage == "pickup" then
			local dx = playerPos.X - m.pickupPos.X
			local dz = playerPos.Z - m.pickupPos.Z
			if dx * dx + dz * dz <= GameCatalog.MISSION_PICKUP_RADIUS * GameCatalog.MISSION_PICKUP_RADIUS then
				m.stage = "dropoff"
				clearMissionMarker(s)
				m.markerPart = createMissionMarker(player, m.dropoffPos, false, "DESTINATION : " .. m.dropoffName)
				notify(player, "Client à bord ! Direction " .. m.dropoffName, "success")
				syncHud(player)
			end
		elseif m.stage == "dropoff" then
			local dx = playerPos.X - m.dropoffPos.X
			local dz = playerPos.Z - m.dropoffPos.Z
			if dx * dx + dz * dz <= GameCatalog.MISSION_DROPOFF_RADIUS * GameCatalog.MISSION_DROPOFF_RADIUS then
				local comboBonusMult = math.min(s.combo * 0.15, 0.60)
				local totalReward = math.floor(m.reward * (1 + comboBonusMult) + 0.5)

				s.fcfa += totalReward
				s.courses += 1
				s.combo += 1
				updateStats(s)

				clearMissionMarker(s)
				s.mission = nil

				local bonusTxt = if comboBonusMult > 0 then (" (Combo x" .. tostring(s.combo) .. " !)") else ""
				notify(player, "Course terminée ! +" .. GameCatalog.FormatFCFA(totalReward) .. bonusTxt, "success")
				syncHud(player)
			end
		end
	end
end)

-- =========================================================================
-- CYCLE DE VIE JOUEURS & AUTOSAVE 90s + BINDTOCLOSE
-- =========================================================================
local function onPlayerAdded(player: Player)
	local fcfa, courses, owned, equipped = loadPlayerProfile(player)

	local leaderstats = Instance.new("Folder")
	leaderstats.Name = "leaderstats"
	leaderstats.Parent = player

	local fcfaVal = Instance.new("IntValue")
	fcfaVal.Name = "FCFA"
	fcfaVal.Value = fcfa
	fcfaVal.Parent = leaderstats

	local coursesVal = Instance.new("IntValue")
	coursesVal.Name = "Courses"
	coursesVal.Value = courses
	coursesVal.Parent = leaderstats

	sessions[player] = {
		fcfa = fcfa,
		courses = courses,
		combo = 0,
		ownedVehicles = owned,
		equippedVehicle = equipped,
		activeInteriorId = nil,
		returnCFrame = nil,
		mission = nil,
		lastMissionReq = 0,
		lastTeleportReq = 0,
		lastActionReq = 0,
		fcfaStat = fcfaVal,
		coursesStat = coursesVal,
	}

	task.defer(function()
		syncHud(player)
	end)
end

local function onPlayerRemoving(player: Player)
	local s = sessions[player]
	if s then
		clearMissionMarker(s)
		savePlayerProfile(player)
		sessions[player] = nil
	end
end

Players.PlayerAdded:Connect(onPlayerAdded)
Players.PlayerRemoving:Connect(onPlayerRemoving)
for _, p in ipairs(Players:GetPlayers()) do
	task.spawn(onPlayerAdded, p)
end

-- Autosave toutes les 90 secondes
task.spawn(function()
	while true do
		task.wait(90)
		for _, p in ipairs(Players:GetPlayers()) do
			savePlayerProfile(p)
		end
	end
end)

game:BindToClose(function()
	for _, p in ipairs(Players:GetPlayers()) do
		savePlayerProfile(p)
	end
end)
