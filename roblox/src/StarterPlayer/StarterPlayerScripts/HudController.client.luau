--!strict
-- TGOGO Lomé — HUD Moderne & Modales 100 % Navigables PC / iPhone-Android / Xbox / PlayStation

local GuiService = game:GetService("GuiService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")
local UserInputService = game:GetService("UserInputService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameCatalog = require(Shared:WaitForChild("GameCatalog"))
local Remotes = require(Shared:WaitForChild("Remotes")).Get()

local player = Players.LocalPlayer
local playerGui = player:WaitForChild("PlayerGui")

type PlatformKind = "PC" | "Mobile" | "Xbox" | "PlayStation"

type MissionState = {
	stage: "pickup" | "dropoff",
	pickupName: string,
	dropoffName: string,
	reward: number,
	targetX: number,
	targetY: number,
	targetZ: number,
}

type LandmarkItem = {
	id: string,
	name: string,
	subtitle: string?,
	x: number,
	z: number,
	enterable: boolean?,
	interiorId: string?,
	accent: any?,
}

-- Palette TGOGO Lomé
local COL_DARK = Color3.fromHex("#0F172A")
local COL_PANEL = Color3.fromRGB(22, 31, 50)
local COL_GOLD = Color3.fromHex("#FACC15")
local COL_EMERALD = Color3.fromHex("#10B981")
local COL_WHITE = Color3.fromRGB(248, 250, 252)
local COL_MUTED = Color3.fromRGB(148, 163, 184)
local COL_DANGER = Color3.fromRGB(239, 68, 68)

-- Charge les repères réels de Lomé
local LANDMARKS: { LandmarkItem } = {}
do
	local lomeData = ReplicatedStorage:FindFirstChild("LomeData")
	local mod = if lomeData then lomeData:FindFirstChild("LandmarksData") else nil
	if mod and mod:IsA("ModuleScript") then
		local ok, data = pcall(require, mod)
		if ok and type(data) == "table" then
			LANDMARKS = data :: { LandmarkItem }
		end
	end
	if #LANDMARKS == 0 then
		LANDMARKS = {
			{ id = "carrefour_dekon", name = "Carrefour de Dékon", subtitle = "Cœur de Lomé", x = 0, z = 0 },
			{ id = "hotel_2_fevrier", name = "Hôtel 2 Février", subtitle = "36 étages • Lobby VIP", x = -520, z = 620, enterable = true, interiorId = "hotel_2_fevrier" },
			{ id = "garage_228", name = "Garage 228 Moto Lab", subtitle = "Motos Zem & VIP", x = 280, z = -190, enterable = true, interiorId = "garage_228" },
			{ id = "maquis_mono", name = "Maquis Plage du Mono", subtitle = "Bord de mer", x = 420, z = 980, enterable = true, interiorId = "maquis_mono" },
			{ id = "grand_marche", name = "Grand Marché Assigamé", subtitle = "Pagne Wax & Épices", x = 240, z = 540, enterable = true, interiorId = "grand_marche" },
			{ id = "cathedrale_lome", name = "Cathédrale du Sacré-Cœur", subtitle = "Centre historique", x = 110, z = 680 },
			{ id = "monument_independance", name = "Monument de l'Indépendance", subtitle = "Place de l'Indépendance", x = -460, z = 440 },
			{ id = "palais_de_lome", name = "Palais de Lomé", subtitle = "Centre d'art & culture", x = -860, z = 920 },
		}
	end
end

-- État HUD réactif
local hudState = {
	fcfa = GameCatalog.STARTING_FCFA,
	courses = 0,
	combo = 0,
	ownedVehicles = { zem125 = true } :: { [string]: boolean },
	equippedVehicle = GameCatalog.DEFAULT_VEHICLE_ID,
	lighting = "Soleil" :: GameCatalog.LightingPresetId,
	activeInteriorId = nil :: string?,
	mission = nil :: MissionState?,
}

local currentPlatform: PlatformKind = "PC"
local openModalName: ("map" | "garage")? = nil
local actionBusy = false

local function detectPlatform(): PlatformKind
	local lastType = UserInputService:GetLastInputType()
	if lastType == Enum.UserInputType.Gamepad1 or (UserInputService.GamepadEnabled and not UserInputService.KeyboardEnabled and not UserInputService.TouchEnabled) then
		local btnStr = UserInputService:GetStringForKeyCode(Enum.KeyCode.ButtonA)
		if btnStr == "ButtonCross" then
			return "PlayStation"
		end
		return "Xbox"
	elseif lastType == Enum.UserInputType.Touch or (UserInputService.TouchEnabled and not UserInputService.KeyboardEnabled) then
		return "Mobile"
	end
	return "PC"
end

local function isGamepadActive(): boolean
	return currentPlatform == "Xbox" or currentPlatform == "PlayStation"
end

local function keyHint(action: "close" | "cam" | "nitro" | "drift" | "horn" | "map" | "garage"): string
	if currentPlatform == "PlayStation" then
		if action == "close" then return "○" end
		if action == "cam" then return "△" end
		if action == "nitro" then return "R1" end
		if action == "drift" then return "○" end
		if action == "horn" then return "□" end
		if action == "map" then return "◀" end
		return "▲"
	elseif currentPlatform == "Xbox" then
		if action == "close" then return "B" end
		if action == "cam" then return "Y" end
		if action == "nitro" then return "RB" end
		if action == "drift" then return "B" end
		if action == "horn" then return "X" end
		if action == "map" then return "◀" end
		return "▲"
	elseif currentPlatform == "Mobile" then
		return ""
	else
		if action == "close" then return "Échap" end
		if action == "cam" then return "C" end
		if action == "nitro" then return "Shift" end
		if action == "drift" then return "Espace" end
		if action == "horn" then return "H" end
		if action == "map" then return "M" end
		return "G"
	end
end

-- =========================================================================
-- CONSTRUCTION DU SCREENGUI PRINCIPAL (SAFE-AREA IPHONE & TV CONSOLE)
-- =========================================================================
local screenGui = Instance.new("ScreenGui")
screenGui.Name = "TGOGO_Lome_HUD"
screenGui.ResetOnSpawn = false
screenGui.IgnoreGuiInset = true
screenGui.DisplayOrder = 10
screenGui.Parent = playerGui

local safeRoot = Instance.new("Frame")
safeRoot.Name = "SafeRoot"
safeRoot.Size = UDim2.fromScale(1, 1)
safeRoot.BackgroundTransparency = 1
safeRoot.Parent = screenGui

local safePad = Instance.new("UIPadding")
safePad.PaddingTop = UDim.new(0, 44)
safePad.PaddingBottom = UDim.new(0, 22)
safePad.PaddingLeft = UDim.new(0, 22)
safePad.PaddingRight = UDim.new(0, 22)
safePad.Parent = safeRoot

local function addCorner(inst: GuiObject, radius: number)
	local c = Instance.new("UICorner")
	c.CornerRadius = UDim.new(0, radius)
	c.Parent = inst
end

local function addStroke(inst: GuiObject, color: Color3, transparency: number?, thickness: number?)
	local s = Instance.new("UIStroke")
	s.Color = color
	s.Transparency = transparency or 0.65
	s.Thickness = thickness or 1.5
	s.Parent = inst
end

-- 1. BADGE SOLDE FCFA & COURSES (Haut Gauche)
local topLeft = Instance.new("Frame")
topLeft.Name = "WalletCard"
topLeft.Size = UDim2.fromOffset(230, 62)
topLeft.Position = UDim2.fromOffset(0, 0)
topLeft.BackgroundColor3 = COL_DARK
topLeft.BackgroundTransparency = 0.1
topLeft.Parent = safeRoot
addCorner(topLeft, 14)
addStroke(topLeft, COL_GOLD, 0.45, 1.5)

local fcfaLabel = Instance.new("TextLabel")
fcfaLabel.Size = UDim2.new(1, -18, 0, 30)
fcfaLabel.Position = UDim2.fromOffset(12, 6)
fcfaLabel.BackgroundTransparency = 1
fcfaLabel.Text = "2 500 F"
fcfaLabel.TextColor3 = COL_GOLD
fcfaLabel.Font = Enum.Font.GothamBlack
fcfaLabel.TextSize = 23
fcfaLabel.TextXAlignment = Enum.TextXAlignment.Left
fcfaLabel.Parent = topLeft

local subStatsLabel = Instance.new("TextLabel")
subStatsLabel.Size = UDim2.new(1, -18, 0, 20)
subStatsLabel.Position = UDim2.fromOffset(12, 36)
subStatsLabel.BackgroundTransparency = 1
subStatsLabel.Text = "0 courses • PC"
subStatsLabel.TextColor3 = COL_MUTED
subStatsLabel.Font = Enum.Font.GothamBold
subStatsLabel.TextSize = 12
subStatsLabel.TextXAlignment = Enum.TextXAlignment.Left
subStatsLabel.Parent = topLeft

-- 2. BANDEAU MISSION ACTIVE (Haut Centre)
local missionBanner = Instance.new("Frame")
missionBanner.Name = "MissionBanner"
missionBanner.AnchorPoint = Vector2.new(0.5, 0)
missionBanner.Position = UDim2.new(0.5, 0, 0, 0)
missionBanner.Size = UDim2.fromOffset(360, 66)
missionBanner.BackgroundColor3 = COL_DARK
missionBanner.BackgroundTransparency = 0.08
missionBanner.Visible = false
missionBanner.Parent = safeRoot
addCorner(missionBanner, 14)
addStroke(missionBanner, COL_EMERALD, 0.25, 2)

local missionTitle = Instance.new("TextLabel")
missionTitle.Size = UDim2.new(1, -24, 0, 24)
missionTitle.Position = UDim2.fromOffset(12, 8)
missionTitle.BackgroundTransparency = 1
missionTitle.Text = "CLIENT → DESTINATION"
missionTitle.TextColor3 = COL_EMERALD
missionTitle.Font = Enum.Font.GothamBlack
missionTitle.TextSize = 15
missionTitle.TextXAlignment = Enum.TextXAlignment.Left
missionTitle.TextTruncate = Enum.TextTruncate.AtEnd
missionTitle.Parent = missionBanner

local missionDetail = Instance.new("TextLabel")
missionDetail.Size = UDim2.new(1, -24, 0, 22)
missionDetail.Position = UDim2.fromOffset(12, 36)
missionDetail.BackgroundTransparency = 1
missionDetail.Text = "Distance : 0 m • Gain : 1 200 F"
missionDetail.TextColor3 = COL_WHITE
missionDetail.Font = Enum.Font.GothamBold
missionDetail.TextSize = 13
missionDetail.TextXAlignment = Enum.TextXAlignment.Left
missionDetail.Parent = missionBanner

-- 3. TOAST NOTIFICATIONS (Haut Droite)
local toastFrame = Instance.new("Frame")
toastFrame.Name = "Toast"
toastFrame.AnchorPoint = Vector2.new(1, 0)
toastFrame.Position = UDim2.new(1, 0, 0, 0)
toastFrame.Size = UDim2.fromOffset(300, 54)
toastFrame.BackgroundColor3 = COL_DARK
toastFrame.BackgroundTransparency = 0.08
toastFrame.Visible = false
toastFrame.Parent = safeRoot
addCorner(toastFrame, 12)
local toastStroke = Instance.new("UIStroke")
toastStroke.Color = COL_GOLD
toastStroke.Thickness = 1.8
toastStroke.Parent = toastFrame

local toastText = Instance.new("TextLabel")
toastText.Size = UDim2.new(1, -20, 1, -10)
toastText.Position = UDim2.fromOffset(10, 5)
toastText.BackgroundTransparency = 1
toastText.TextColor3 = COL_WHITE
toastText.Font = Enum.Font.GothamBold
toastText.TextSize = 13
toastText.TextWrapped = true
toastText.TextXAlignment = Enum.TextXAlignment.Left
toastText.Parent = toastFrame

local toastSeq = 0
local function showToast(msg: string, kind: string)
	toastSeq += 1
	local mySeq = toastSeq
	toastText.Text = msg
	if kind == "success" then
		toastStroke.Color = COL_EMERALD
	elseif kind == "error" then
		toastStroke.Color = COL_DANGER
	elseif kind == "warning" then
		toastStroke.Color = COL_GOLD
	else
		toastStroke.Color = Color3.fromRGB(56, 189, 248)
	end
	toastFrame.Visible = true
	toastFrame.BackgroundTransparency = 0.08
	task.delay(4.0, function()
		if toastSeq == mySeq then
			toastFrame.Visible = false
		end
	end)
end

-- 4. COMPTEUR VITESSE + BARRE NITRO (Bas Droite, visible en véhicule)
local speedPanel = Instance.new("Frame")
speedPanel.Name = "Speedometer"
speedPanel.AnchorPoint = Vector2.new(1, 1)
speedPanel.Position = UDim2.new(1, 0, 1, -6)
speedPanel.Size = UDim2.fromOffset(196, 94)
speedPanel.BackgroundColor3 = COL_DARK
speedPanel.BackgroundTransparency = 0.1
speedPanel.Visible = false
speedPanel.Parent = safeRoot
addCorner(speedPanel, 14)
addStroke(speedPanel, COL_GOLD, 0.4, 1.5)

local speedLabel = Instance.new("TextLabel")
speedLabel.Size = UDim2.new(1, -16, 0, 38)
speedLabel.Position = UDim2.fromOffset(8, 6)
speedLabel.BackgroundTransparency = 1
speedLabel.Text = "0 km/h"
speedLabel.TextColor3 = COL_WHITE
speedLabel.Font = Enum.Font.GothamBlack
speedLabel.TextSize = 28
speedLabel.TextXAlignment = Enum.TextXAlignment.Right
speedLabel.Parent = speedPanel

local nitroBg = Instance.new("Frame")
nitroBg.Size = UDim2.new(1, -20, 0, 10)
nitroBg.Position = UDim2.fromOffset(10, 50)
nitroBg.BackgroundColor3 = Color3.fromRGB(30, 41, 59)
nitroBg.BorderSizePixel = 0
nitroBg.Parent = speedPanel
addCorner(nitroBg, 5)

local nitroFill = Instance.new("Frame")
nitroFill.Size = UDim2.fromScale(1, 1)
nitroFill.BackgroundColor3 = Color3.fromRGB(249, 115, 22)
nitroFill.BorderSizePixel = 0
nitroFill.Parent = nitroBg
addCorner(nitroFill, 5)

local driveHintLabel = Instance.new("TextLabel")
driveHintLabel.Size = UDim2.new(1, -16, 0, 22)
driveHintLabel.Position = UDim2.fromOffset(8, 66)
driveHintLabel.BackgroundTransparency = 1
driveHintLabel.Text = "Shift Nitro • Espace Drift • H Klaxon"
driveHintLabel.TextColor3 = COL_MUTED
driveHintLabel.Font = Enum.Font.GothamBold
driveHintLabel.TextSize = 11
driveHintLabel.TextXAlignment = Enum.TextXAlignment.Center
driveHintLabel.Parent = speedPanel

-- 5. BARRE D'ACCÈS RAPIDE (Bas Centre — Zones de clic >= 44px)
local dock = Instance.new("Frame")
dock.Name = "QuickDock"
dock.AnchorPoint = Vector2.new(0.5, 1)
dock.Position = UDim2.new(0.5, 0, 1, 0)
dock.AutomaticSize = Enum.AutomaticSize.X
dock.Size = UDim2.fromOffset(0, 52)
dock.BackgroundColor3 = COL_DARK
dock.BackgroundTransparency = 0.1
dock.Parent = safeRoot
addCorner(dock, 16)
addStroke(dock, Color3.new(1, 1, 1), 0.82, 1.2)

local dockLayout = Instance.new("UIListLayout")
dockLayout.FillDirection = Enum.FillDirection.Horizontal
dockLayout.VerticalAlignment = Enum.VerticalAlignment.Center
dockLayout.Padding = UDim.new(0, 8)
dockLayout.Parent = dock

local dockPad = Instance.new("UIPadding")
dockPad.PaddingLeft = UDim.new(0, 10)
dockPad.PaddingRight = UDim.new(0, 10)
dockPad.Parent = dock

local function makeDockButton(name: string, text: string, accent: Color3, onClick: () -> ()): TextButton
	local btn = Instance.new("TextButton")
	btn.Name = name
	btn.AutomaticSize = Enum.AutomaticSize.X
	btn.Size = UDim2.fromOffset(0, 44)
	btn.BackgroundColor3 = COL_PANEL
	btn.Text = text
	btn.TextColor3 = COL_WHITE
	btn.Font = Enum.Font.GothamBold
	btn.TextSize = 13
	btn.AutoButtonColor = true
	btn.Selectable = true
	btn.Parent = dock
	addCorner(btn, 10)
	addStroke(btn, accent, 0.45, 1.3)

	local p = Instance.new("UIPadding")
	p.PaddingLeft = UDim.new(0, 12)
	p.PaddingRight = UDim.new(0, 12)
	p.Parent = btn

	btn.Activated:Connect(onClick)
	return btn
end

-- Bouton Sortir d'un intérieur (visible uniquement en intérieur)
local exitInteriorBtn = Instance.new("TextButton")
exitInteriorBtn.Name = "ExitInteriorBtn"
exitInteriorBtn.AnchorPoint = Vector2.new(0.5, 1)
exitInteriorBtn.Position = UDim2.new(0.5, 0, 1, -64)
exitInteriorBtn.Size = UDim2.fromOffset(220, 46)
exitInteriorBtn.BackgroundColor3 = COL_GOLD
exitInteriorBtn.Text = "SORTIR VERS LOMÉ"
exitInteriorBtn.TextColor3 = COL_DARK
exitInteriorBtn.Font = Enum.Font.GothamBlack
exitInteriorBtn.TextSize = 15
exitInteriorBtn.Visible = false
exitInteriorBtn.Selectable = true
exitInteriorBtn.Parent = safeRoot
addCorner(exitInteriorBtn, 12)
exitInteriorBtn.Activated:Connect(function()
	Remotes.RequestExitInterior:FireServer()
end)

-- =========================================================================
-- MODALES (CARTE/TP & GARAGE 228) — 100 % CERTIFIABLES XBOX & PLAYSTATION
-- =========================================================================
local modalBackdrop = Instance.new("Frame")
modalBackdrop.Name = "ModalBackdrop"
modalBackdrop.Size = UDim2.fromScale(1, 1)
modalBackdrop.BackgroundColor3 = Color3.new(0, 0, 0)
modalBackdrop.BackgroundTransparency = 0.45
modalBackdrop.Visible = false
modalBackdrop.ZIndex = 20
modalBackdrop.Parent = screenGui

local modalBox = Instance.new("Frame")
modalBox.Name = "ModalBox"
modalBox.AnchorPoint = Vector2.new(0.5, 0.5)
modalBox.Position = UDim2.fromScale(0.5, 0.5)
modalBox.Size = UDim2.new(0.88, 0, 0.78, 0)
modalBox.BackgroundColor3 = COL_DARK
modalBox.ZIndex = 21
modalBox.Parent = modalBackdrop
addCorner(modalBox, 18)
addStroke(modalBox, COL_GOLD, 0.3, 2)

local sizeConstraint = Instance.new("UISizeConstraint")
sizeConstraint.MaxSize = Vector2.new(760, 540)
sizeConstraint.MinSize = Vector2.new(300, 320)
sizeConstraint.Parent = modalBox

local modalTitle = Instance.new("TextLabel")
modalTitle.Size = UDim2.new(1, -110, 0, 44)
modalTitle.Position = UDim2.fromOffset(20, 12)
modalTitle.BackgroundTransparency = 1
modalTitle.Text = "CARTE DE LOMÉ"
modalTitle.TextColor3 = COL_GOLD
modalTitle.Font = Enum.Font.GothamBlack
modalTitle.TextSize = 22
modalTitle.TextXAlignment = Enum.TextXAlignment.Left
modalTitle.ZIndex = 22
modalTitle.Parent = modalBox

local closeModalBtn = Instance.new("TextButton")
closeModalBtn.Name = "CloseModalBtn"
closeModalBtn.AnchorPoint = Vector2.new(1, 0)
closeModalBtn.Position = UDim2.new(1, -16, 0, 12)
closeModalBtn.Size = UDim2.fromOffset(92, 44)
closeModalBtn.BackgroundColor3 = COL_PANEL
closeModalBtn.Text = "Fermer"
closeModalBtn.TextColor3 = COL_WHITE
closeModalBtn.Font = Enum.Font.GothamBold
closeModalBtn.TextSize = 14
closeModalBtn.Selectable = true
closeModalBtn.ZIndex = 22
closeModalBtn.Parent = modalBox
addCorner(closeModalBtn, 10)
addStroke(closeModalBtn, COL_MUTED, 0.5, 1.2)

local modalScroll = Instance.new("ScrollingFrame")
modalScroll.Name = "ModalList"
modalScroll.Position = UDim2.fromOffset(18, 66)
modalScroll.Size = UDim2.new(1, -36, 1, -84)
modalScroll.BackgroundTransparency = 1
modalScroll.BorderSizePixel = 0
modalScroll.ScrollBarThickness = 6
modalScroll.ScrollBarImageColor3 = COL_GOLD
modalScroll.AutomaticCanvasSize = Enum.AutomaticSize.Y
modalScroll.CanvasSize = UDim2.fromOffset(0, 0)
modalScroll.ZIndex = 22
modalScroll.Parent = modalBox

local gridLayout = Instance.new("UIGridLayout")
gridLayout.CellPadding = UDim2.fromOffset(12, 12)
gridLayout.CellSize = UDim2.new(0.485, 0, 0, 104)
gridLayout.SortOrder = Enum.SortOrder.LayoutOrder
gridLayout.Parent = modalScroll

local function closeModal()
	openModalName = nil
	modalBackdrop.Visible = false
	player:SetAttribute("TGOGO_ModalOpen", false)
	GuiService.SelectedObject = nil
end

closeModalBtn.Activated:Connect(closeModal)

local function clearModalItems()
	for _, ch in ipairs(modalScroll:GetChildren()) do
		if ch:IsA("GuiObject") then
			ch:Destroy()
		end
	end
end

local function triggerActionDebounced(fn: () -> ())
	if actionBusy then
		return
	end
	actionBusy = true
	fn()
	task.delay(0.35, function()
		actionBusy = false
	end)
end

local function openModal(kind: "map" | "garage")
	openModalName = kind
	player:SetAttribute("TGOGO_ModalOpen", true)
	clearModalItems()

	local hintClose = keyHint("close")
	closeModalBtn.Text = if hintClose ~= "" then ("✕ " .. hintClose) else "✕ Fermer"

	local firstSelectable: GuiObject? = nil

	if kind == "map" then
		modalTitle.Text = "CARTE & TÉLÉPORTATION — LOMÉ"
		for idx, lm in ipairs(LANDMARKS) do
			local card = Instance.new("Frame")
			card.LayoutOrder = idx
			card.BackgroundColor3 = COL_PANEL
			card.ZIndex = 23
			card.Parent = modalScroll
			addCorner(card, 12)
			local accentCol = GameCatalog.ToColor3(lm.accent, COL_GOLD)
			addStroke(card, accentCol, 0.35, 1.5)

			local title = Instance.new("TextLabel")
			title.Size = UDim2.new(1, -18, 0, 24)
			title.Position = UDim2.fromOffset(10, 8)
			title.BackgroundTransparency = 1
			title.Text = lm.name
			title.TextColor3 = COL_WHITE
			title.Font = Enum.Font.GothamBlack
			title.TextSize = 15
			title.TextXAlignment = Enum.TextXAlignment.Left
			title.TextTruncate = Enum.TextTruncate.AtEnd
			title.ZIndex = 24
			title.Parent = card

			local sub = Instance.new("TextLabel")
			sub.Size = UDim2.new(1, -18, 0, 18)
			sub.Position = UDim2.fromOffset(10, 32)
			sub.BackgroundTransparency = 1
			sub.Text = lm.subtitle or "Repère de Lomé"
			sub.TextColor3 = COL_MUTED
			sub.Font = Enum.Font.Gotham
			sub.TextSize = 12
			sub.TextXAlignment = Enum.TextXAlignment.Left
			sub.TextTruncate = Enum.TextTruncate.AtEnd
			sub.ZIndex = 24
			sub.Parent = card

			local tpBtn = Instance.new("TextButton")
			tpBtn.Size = if lm.enterable then UDim2.new(0.47, 0, 0, 40) else UDim2.new(1, -20, 0, 40)
			tpBtn.Position = UDim2.new(0, 10, 1, -48)
			tpBtn.BackgroundColor3 = COL_GOLD
			tpBtn.Text = "Y aller (TP)"
			tpBtn.TextColor3 = COL_DARK
			tpBtn.Font = Enum.Font.GothamBlack
			tpBtn.TextSize = 13
			tpBtn.Selectable = true
			tpBtn.ZIndex = 24
			tpBtn.Parent = card
			addCorner(tpBtn, 9)
			tpBtn.Activated:Connect(function()
				triggerActionDebounced(function()
					Remotes.RequestTeleport:FireServer(lm.id)
					closeModal()
				end)
			end)
			if not firstSelectable then
				firstSelectable = tpBtn
			end

			if lm.enterable and lm.interiorId then
				local enterBtn = Instance.new("TextButton")
				enterBtn.Size = UDim2.new(0.45, 0, 0, 40)
				enterBtn.Position = UDim2.new(0.52, 0, 1, -48)
				enterBtn.BackgroundColor3 = COL_EMERALD
				enterBtn.Text = "Entrer"
				enterBtn.TextColor3 = COL_DARK
				enterBtn.Font = Enum.Font.GothamBlack
				enterBtn.TextSize = 13
				enterBtn.Selectable = true
				enterBtn.ZIndex = 24
				enterBtn.Parent = card
				addCorner(enterBtn, 9)
				local intId = lm.interiorId
				enterBtn.Activated:Connect(function()
					triggerActionDebounced(function()
						Remotes.RequestEnterInterior:FireServer(intId)
						closeModal()
					end)
				end)
			end
		end
	else
		modalTitle.Text = "GARAGE 228 — " .. GameCatalog.FormatFCFA(hudState.fcfa)
		for idx, spec in ipairs(GameCatalog.VEHICLES) do
			local owned = hudState.ownedVehicles[spec.id] == true or spec.price == 0
			local canAfford = hudState.fcfa >= spec.price

			local card = Instance.new("Frame")
			card.LayoutOrder = idx
			card.BackgroundColor3 = COL_PANEL
			card.ZIndex = 23
			card.Parent = modalScroll
			addCorner(card, 12)
			addStroke(card, if owned then COL_EMERALD else spec.primaryColor, 0.35, 1.5)

			local title = Instance.new("TextLabel")
			title.Size = UDim2.new(1, -18, 0, 22)
			title.Position = UDim2.fromOffset(10, 8)
			title.BackgroundTransparency = 1
			title.Text = spec.name
			title.TextColor3 = COL_WHITE
			title.Font = Enum.Font.GothamBlack
			title.TextSize = 15
			title.TextXAlignment = Enum.TextXAlignment.Left
			title.ZIndex = 24
			title.Parent = card

			local meta = Instance.new("TextLabel")
			meta.Size = UDim2.new(1, -18, 0, 18)
			meta.Position = UDim2.fromOffset(10, 31)
			meta.BackgroundTransparency = 1
			meta.Text = string.format("%s • Vitesse %d", if spec.category == "moto" then "Moto" else "4 Roues", spec.maxSpeed)
			meta.TextColor3 = COL_MUTED
			meta.Font = Enum.Font.GothamBold
			meta.TextSize = 12
			meta.TextXAlignment = Enum.TextXAlignment.Left
			meta.ZIndex = 24
			meta.Parent = card

			local actionBtn = Instance.new("TextButton")
			actionBtn.Size = UDim2.new(1, -20, 0, 42)
			actionBtn.Position = UDim2.new(0, 10, 1, -48)
			actionBtn.Font = Enum.Font.GothamBlack
			actionBtn.TextSize = 13
			actionBtn.Selectable = true
			actionBtn.ZIndex = 24
			actionBtn.Parent = card
			addCorner(actionBtn, 9)

			if owned then
				actionBtn.BackgroundColor3 = COL_EMERALD
				actionBtn.TextColor3 = COL_DARK
				actionBtn.Text = "SORTIR CE VÉHICULE"
				actionBtn.Activated:Connect(function()
					triggerActionDebounced(function()
						Remotes.RequestSpawnVehicle:FireServer(spec.id)
						closeModal()
					end)
				end)
			else
				actionBtn.BackgroundColor3 = if canAfford then COL_GOLD else Color3.fromRGB(51, 65, 85)
				actionBtn.TextColor3 = if canAfford then COL_DARK else COL_MUTED
				actionBtn.Text = "ACHETER • " .. GameCatalog.FormatFCFA(spec.price)
				actionBtn.Activated:Connect(function()
					triggerActionDebounced(function()
						Remotes.RequestBuyVehicle:FireServer(spec.id)
					end)
				end)
			end

			if not firstSelectable then
				firstSelectable = actionBtn
			end
		end
	end

	modalBackdrop.Visible = true
	if isGamepadActive() and firstSelectable then
		GuiService.SelectedObject = firstSelectable
	end
end

-- Boutons de la barre rapide
local btnMap = makeDockButton("MapBtn", "Carte / TP", COL_GOLD, function()
	if openModalName == "map" then closeModal() else openModal("map") end
end)
local btnGarage = makeDockButton("GarageBtn", "Garage", COL_EMERALD, function()
	if openModalName == "garage" then closeModal() else openModal("garage") end
end)
local btnLighting = makeDockButton("LightBtn", "Soleil", Color3.fromRGB(251, 191, 36), function()
	local idx = table.find(GameCatalog.LIGHTING_ORDER, hudState.lighting) or 1
	local nextPreset = GameCatalog.LIGHTING_ORDER[(idx % #GameCatalog.LIGHTING_ORDER) + 1]
	Remotes.RequestSetLighting:FireServer(nextPreset)
end)
local btnCamera = makeDockButton("CamBtn", "Caméra", Color3.fromRGB(56, 189, 248), function()
	local ev = player:FindFirstChild("TGOGO_ToggleCamera")
	if ev and ev:IsA("BindableEvent") then
		ev:Fire()
	end
end)
local btnMission = makeDockButton("MissionBtn", "Mission", COL_EMERALD, function()
	Remotes.RequestStartMission:FireServer()
end)

-- =========================================================================
-- FLÈCHE 3D BEAM AU-DESSUS DU JOUEUR VERS LA MISSION ACTIVE
-- =========================================================================
local beamFolder = Instance.new("Folder")
beamFolder.Name = "TGOGO_ClientGuide"
beamFolder.Parent = workspace

local guideAnchorA = Instance.new("Part")
guideAnchorA.Name = "GuideStart"
guideAnchorA.Size = Vector3.new(0.4, 0.4, 0.4)
guideAnchorA.Transparency = 1
guideAnchorA.Anchored = true
guideAnchorA.CanCollide = false
guideAnchorA.Parent = beamFolder

local guideAnchorB = Instance.new("Part")
guideAnchorB.Name = "GuideEnd"
guideAnchorB.Size = Vector3.new(0.4, 0.4, 0.4)
guideAnchorB.Transparency = 1
guideAnchorB.Anchored = true
guideAnchorB.CanCollide = false
guideAnchorB.Parent = beamFolder

local attA = Instance.new("Attachment")
attA.Parent = guideAnchorA
local attB = Instance.new("Attachment")
attB.Parent = guideAnchorB

local guideBeam = Instance.new("Beam")
guideBeam.Attachment0 = attA
guideBeam.Attachment1 = attB
guideBeam.Width0 = 1.6
guideBeam.Width1 = 0.25
guideBeam.FaceCamera = true
guideBeam.LightEmission = 0.9
guideBeam.TextureSpeed = 2.0
guideBeam.Enabled = false
guideBeam.Parent = beamFolder

-- =========================================================================
-- MISE À JOUR VISUELLE HUD + ADAPTATION PLATEFORME
-- =========================================================================
local function refreshPlatformLabels()
	currentPlatform = detectPlatform()
	subStatsLabel.Text = string.format("%d courses • %s", hudState.courses, currentPlatform)

	local hMap = keyHint("map")
	local hGar = keyHint("garage")
	local hCam = keyHint("cam")

	btnMap.Text = if hMap ~= "" then ("Carte [" .. hMap .. "]") else "Carte / TP"
	btnGarage.Text = if hGar ~= "" then ("Garage [" .. hGar .. "]") else "Garage"
	btnCamera.Text = if hCam ~= "" then ("Caméra [" .. hCam .. "]") else "Caméra"
	btnLighting.Text = hudState.lighting

	if currentPlatform == "PlayStation" then
		driveHintLabel.Text = "R2 Gaz • L2 Frein • R1 Nitro • ○ Drift"
	elseif currentPlatform == "Xbox" then
		driveHintLabel.Text = "RT Gaz • LT Frein • RB Nitro • B Drift"
	elseif currentPlatform == "Mobile" then
		driveHintLabel.Text = "Stick Gauche • Boutons Droite"
	else
		driveHintLabel.Text = "Shift Nitro • Espace Drift • H Klaxon"
	end
end

local function refreshHudFromState()
	fcfaLabel.Text = GameCatalog.FormatFCFA(hudState.fcfa)
	exitInteriorBtn.Visible = (hudState.activeInteriorId ~= nil)
	refreshPlatformLabels()

	local m = hudState.mission
	if m then
		missionBanner.Visible = true
		if m.stage == "pickup" then
			missionTitle.Text = "CLIENT : " .. m.pickupName
			missionTitle.TextColor3 = COL_EMERALD
			guideBeam.Color = ColorSequence.new(COL_EMERALD)
		else
			missionTitle.Text = "DESTINATION : " .. m.dropoffName
			missionTitle.TextColor3 = COL_GOLD
			guideBeam.Color = ColorSequence.new(COL_GOLD)
		end
	else
		missionBanner.Visible = false
		guideBeam.Enabled = false
	end

	-- Rafraîchit la modale Garage en direct après un achat
	if openModalName == "garage" then
		openModal("garage")
	end
end

-- Réception des synchronisations serveur
Remotes.HudStateSync.OnClientEvent:Connect(function(payload: any)
	if type(payload) ~= "table" then
		return
	end
	if type(payload.fcfa) == "number" then hudState.fcfa = payload.fcfa end
	if type(payload.courses) == "number" then hudState.courses = payload.courses end
	if type(payload.combo) == "number" then hudState.combo = payload.combo end
	if type(payload.equippedVehicle) == "string" then hudState.equippedVehicle = payload.equippedVehicle end
	if payload.lighting == "Soleil" or payload.lighting == "Soir" or payload.lighting == "Nuit" then
		hudState.lighting = payload.lighting
	end
	hudState.activeInteriorId = if type(payload.activeInteriorId) == "string" then payload.activeInteriorId else nil
	hudState.mission = if type(payload.mission) == "table" then payload.mission else nil

	if type(payload.ownedVehicles) == "table" then
		local mapOwned: { [string]: boolean } = {}
		for _, vid in ipairs(payload.ownedVehicles) do
			if type(vid) == "string" then
				mapOwned[vid] = true
			end
		end
		hudState.ownedVehicles = mapOwned
	end

	refreshHudFromState()

	if payload.openModal == "garage" then
		openModal("garage")
	elseif payload.openModal == "map" then
		openModal("map")
	end
end)

Remotes.NotificationEvent.OnClientEvent:Connect(function(payload: any)
	if type(payload) == "table" and type(payload.message) == "string" then
		showToast(payload.message, tostring(payload.kind or "info"))
	end
end)

-- Raccourcis clavier & manette (fermeture ButtonB / Escape, ouverture Carte / Garage / Mission)
UserInputService.InputBegan:Connect(function(input: InputObject, gameProcessed: boolean)
	if openModalName ~= nil then
		if input.KeyCode == Enum.KeyCode.Escape or input.KeyCode == Enum.KeyCode.ButtonB then
			closeModal()
		end
		return
	end

	if gameProcessed then
		return
	end

	if input.KeyCode == Enum.KeyCode.M or input.KeyCode == Enum.KeyCode.DPadLeft then
		openModal("map")
	elseif input.KeyCode == Enum.KeyCode.G or input.KeyCode == Enum.KeyCode.DPadUp then
		openModal("garage")
	elseif input.KeyCode == Enum.KeyCode.J or input.KeyCode == Enum.KeyCode.DPadRight then
		Remotes.RequestStartMission:FireServer()
	end
end)

UserInputService.LastInputTypeChanged:Connect(refreshPlatformLabels)

-- Boucle RenderStepped : compteur km/h, barre Nitro, distance mission & flèche 3D Beam
RunService.RenderStepped:Connect(function()
	local char = player.Character
	local hum = if char then char:FindFirstChildOfClass("Humanoid") else nil
	local root = if char then char:FindFirstChild("HumanoidRootPart") else nil

	local seat = if hum then hum.SeatPart else nil
	if seat and seat:IsA("VehicleSeat") then
		speedPanel.Visible = true
		local studsPerSec = seat.AssemblyLinearVelocity.Magnitude
		local kmh = math.floor(studsPerSec * 1.12 + 0.5)
		speedLabel.Text = tostring(kmh) .. " km/h"

		local vehModel = seat.Parent
		local nitroVal = if vehModel then vehModel:GetAttribute("Nitro") else 100
		local ratio = math.clamp((if type(nitroVal) == "number" then nitroVal else 100) / 100, 0, 1)
		TweenService:Create(nitroFill, TweenInfo.new(0.08), { Size = UDim2.fromScale(ratio, 1) }):Play()
	else
		speedPanel.Visible = false
	end

	local m = hudState.mission
	if m and root and root:IsA("BasePart") then
		local targetPos = Vector3.new(m.targetX, m.targetY + 5, m.targetZ)
		local originPos = root.Position + Vector3.new(0, 9, 0)
		local diff = targetPos - originPos
		local distStuds = diff.Magnitude
		local distMeters = math.floor(distStuds / 3.5 + 0.5)

		missionDetail.Text = string.format(
			"Distance : %d m • Gain : %s",
			distMeters,
			GameCatalog.FormatFCFA(m.reward)
		)

		-- Flèche Beam 3D au-dessus du joueur pointant vers la cible (22 studs de long)
		if distStuds > 4 then
			local dir = diff.Unit
			guideAnchorA.CFrame = CFrame.new(originPos)
			guideAnchorB.CFrame = CFrame.new(originPos + dir * math.min(24, distStuds))
			guideBeam.Enabled = true
		else
			guideBeam.Enabled = false
		end
	else
		guideBeam.Enabled = false
	end
end)

refreshHudFromState()
