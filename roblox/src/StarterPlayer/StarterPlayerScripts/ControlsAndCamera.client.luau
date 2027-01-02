--!strict
-- TGOGO Lomé — Contrôles & Caméra 100 % Multi-Plateforme (PC, iPhone/Android, Xbox, PlayStation)

local ContextActionService = game:GetService("ContextActionService")
local GuiService = game:GetService("GuiService")
local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local UserInputService = game:GetService("UserInputService")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local Remotes = require(Shared:WaitForChild("Remotes")).Get()

local player = Players.LocalPlayer
local camera = workspace.CurrentCamera

type CameraMode = "Rue GTA" | "Capot / Guidon" | "Maquette 3/4"
local CAMERA_MODES: { CameraMode } = { "Rue GTA", "Capot / Guidon", "Maquette 3/4" }
local cameraModeIndex = 1
local dioramaYaw = math.rad(45)

-- État conduite temps réel
local currentSeat: VehicleSeat? = nil
local r2Value = 0
local l2Value = 0
local stickSteerX = 0
local gamepadDrivingActive = false
local nitroHeld = false
local driftHeld = false
local touchNitroHeld = false
local touchDriftHeld = false
local lastSentTime = 0
local lastSentSig = ""

-- Événement local pour basculer la caméra depuis le HUD
local toggleCamEvent = Instance.new("BindableEvent")
toggleCamEvent.Name = "TGOGO_ToggleCamera"
toggleCamEvent.Parent = player

local function getCameraMode(): CameraMode
	return CAMERA_MODES[cameraModeIndex]
end

local function isModalOpen(): boolean
	return player:GetAttribute("TGOGO_ModalOpen") == true
end

local function applyCameraMode()
	local mode = getCameraMode()
	player:SetAttribute("TGOGO_CameraMode", mode)
	if not camera then
		camera = workspace.CurrentCamera
	end
	if not camera then
		return
	end
	if mode == "Rue GTA" then
		camera.CameraType = Enum.CameraType.Custom
		camera.FieldOfView = 70
		player.CameraMaxZoomDistance = 120
		player.CameraMinZoomDistance = 6
	elseif mode == "Capot / Guidon" then
		camera.CameraType = Enum.CameraType.Scriptable
		camera.FieldOfView = 78
	elseif mode == "Maquette 3/4" then
		camera.CameraType = Enum.CameraType.Scriptable
		camera.FieldOfView = 42
	end
end

local function cycleCameraMode()
	cameraModeIndex = (cameraModeIndex % #CAMERA_MODES) + 1
	applyCameraMode()
end

toggleCamEvent.Event:Connect(cycleCameraMode)
player:SetAttribute("TGOGO_CameraMode", getCameraMode())

-- =========================================================================
-- INTERFACE TACTILE VÉHICULE (iPhone / Android uniquement quand assis)
-- =========================================================================
local touchGui: ScreenGui? = nil

local function buildTouchDrivingControls(): ScreenGui
	local gui = Instance.new("ScreenGui")
	gui.Name = "TGOGO_TouchDriveControls"
	gui.ResetOnSpawn = false
	gui.IgnoreGuiInset = true
	gui.Enabled = false
	gui.DisplayOrder = 15
	gui.Parent = player:WaitForChild("PlayerGui")

	local container = Instance.new("Frame")
	container.Name = "ActionCluster"
	container.AnchorPoint = Vector2.new(1, 1)
	container.Position = UDim2.new(1, -22, 1, -104)
	container.Size = UDim2.fromOffset(172, 172)
	container.BackgroundTransparency = 1
	container.Parent = gui

	local function makeTouchBtn(
		name: string,
		label: string,
		pos: UDim2,
		size: UDim2,
		bgColor: Color3,
		textColor: Color3,
		onDown: () -> (),
		onUp: (() -> ())?
	)
		local btn = Instance.new("TextButton")
		btn.Name = name
		btn.Position = pos
		btn.Size = size
		btn.BackgroundColor3 = bgColor
		btn.BackgroundTransparency = 0.12
		btn.Text = label
		btn.TextColor3 = textColor
		btn.Font = Enum.Font.GothamBlack
		btn.TextSize = 14
		btn.AutoButtonColor = true
		btn.Selectable = false
		btn.Parent = container

		local corner = Instance.new("UICorner")
		corner.CornerRadius = UDim.new(0, 16)
		corner.Parent = btn

		local stroke = Instance.new("UIStroke")
		stroke.Color = Color3.new(1, 1, 1)
		stroke.Transparency = 0.72
		stroke.Thickness = 1.5
		stroke.Parent = btn

		btn.InputBegan:Connect(function(inp: InputObject)
			if inp.UserInputType == Enum.UserInputType.Touch or inp.UserInputType == Enum.UserInputType.MouseButton1 then
				onDown()
			end
		end)
		if onUp then
			btn.InputEnded:Connect(function(inp: InputObject)
				if inp.UserInputType == Enum.UserInputType.Touch or inp.UserInputType == Enum.UserInputType.MouseButton1 then
					onUp()
				end
			end)
		end
	end

	-- 4 boutons ergonomiques >= 56px : NITRO, DRIFT, KLAXON, CAMÉRA
	makeTouchBtn(
		"NitroBtn",
		"NITRO",
		UDim2.fromOffset(92, 0),
		UDim2.fromOffset(78, 78),
		Color3.fromRGB(234, 88, 12),
		Color3.new(1, 1, 1),
		function()
			touchNitroHeld = true
		end,
		function()
			touchNitroHeld = false
		end
	)
	makeTouchBtn(
		"DriftBtn",
		"DRIFT",
		UDim2.fromOffset(0, 20),
		UDim2.fromOffset(78, 66),
		Color3.fromRGB(15, 23, 42),
		Color3.fromRGB(250, 204, 21),
		function()
			touchDriftHeld = true
		end,
		function()
			touchDriftHeld = false
		end
	)
	makeTouchBtn(
		"HornBtn",
		"KLAXON",
		UDim2.fromOffset(0, 98),
		UDim2.fromOffset(78, 62),
		Color3.fromRGB(30, 41, 59),
		Color3.new(1, 1, 1),
		function()
			if currentSeat then
				Remotes.RequestVehicleControl:FireServer({ horn = true })
			end
		end,
		nil
	)
	makeTouchBtn(
		"CamBtn",
		"CAMÉRA",
		UDim2.fromOffset(92, 92),
		UDim2.fromOffset(78, 68),
		Color3.fromRGB(16, 185, 129),
		Color3.fromRGB(15, 23, 42),
		function()
			cycleCameraMode()
		end,
		nil
	)

	return gui
end

local function updateTouchVisibility()
	if not UserInputService.TouchEnabled then
		return
	end
	if not touchGui then
		touchGui = buildTouchDrivingControls()
	end
	if touchGui then
		touchGui.Enabled = (currentSeat ~= nil) and not isModalOpen()
	end
end

-- =========================================================================
-- DÉTECTION DU SIÈGE VÉHICULE
-- =========================================================================
local function bindCharacter(char: Model)
	local hum = char:WaitForChild("Humanoid", 15)
	if not hum or not hum:IsA("Humanoid") then
		return
	end

	local function refreshSeat()
		local sp = hum.SeatPart
		if sp and sp:IsA("VehicleSeat") then
			currentSeat = sp
		else
			currentSeat = nil
			nitroHeld = false
			driftHeld = false
			touchNitroHeld = false
			touchDriftHeld = false
			r2Value = 0
			l2Value = 0
			gamepadDrivingActive = false
		end
		updateTouchVisibility()
	end

	hum:GetPropertyChangedSignal("SeatPart"):Connect(refreshSeat)
	refreshSeat()
end

if player.Character then
	task.spawn(bindCharacter, player.Character)
end
player.CharacterAdded:Connect(bindCharacter)
player:GetAttributeChangedSignal("TGOGO_ModalOpen"):Connect(updateTouchVisibility)

-- =========================================================================
-- CONTRÔLES PC + XBOX + PLAYSTATION (ContextActionService + InputChanged)
-- =========================================================================
ContextActionService:BindAction("TGOGO_CycleCamera", function(_, state: Enum.UserInputState)
	if state == Enum.UserInputState.Begin and not isModalOpen() then
		cycleCameraMode()
		return Enum.ContextActionResult.Sink
	end
	return Enum.ContextActionResult.Pass
end, false, Enum.KeyCode.C, Enum.KeyCode.ButtonY)

ContextActionService:BindAction("TGOGO_Nitro", function(_, state: Enum.UserInputState)
	if not currentSeat or isModalOpen() then
		return Enum.ContextActionResult.Pass
	end
	if state == Enum.UserInputState.Begin then
		nitroHeld = true
		return Enum.ContextActionResult.Sink
	elseif state == Enum.UserInputState.End or state == Enum.UserInputState.Cancel then
		nitroHeld = false
		return Enum.ContextActionResult.Sink
	end
	return Enum.ContextActionResult.Pass
end, false, Enum.KeyCode.LeftShift, Enum.KeyCode.ButtonR1)

ContextActionService:BindAction("TGOGO_Drift", function(_, state: Enum.UserInputState)
	if not currentSeat or isModalOpen() then
		return Enum.ContextActionResult.Pass
	end
	if state == Enum.UserInputState.Begin then
		driftHeld = true
		return Enum.ContextActionResult.Sink
	elseif state == Enum.UserInputState.End or state == Enum.UserInputState.Cancel then
		driftHeld = false
		return Enum.ContextActionResult.Sink
	end
	return Enum.ContextActionResult.Pass
end, false, Enum.KeyCode.Space, Enum.KeyCode.ButtonB)

ContextActionService:BindAction("TGOGO_Horn", function(_, state: Enum.UserInputState)
	if not currentSeat or isModalOpen() then
		return Enum.ContextActionResult.Pass
	end
	if state == Enum.UserInputState.Begin then
		Remotes.RequestVehicleControl:FireServer({ horn = true })
		return Enum.ContextActionResult.Sink
	end
	return Enum.ContextActionResult.Pass
end, false, Enum.KeyCode.H, Enum.KeyCode.ButtonX)

-- Lecture analogique manette Xbox / PlayStation (R2 = gaz, L2 = frein/arrière, Thumbstick1 = direction)
UserInputService.InputChanged:Connect(function(input: InputObject, gameProcessed: boolean)
	if gameProcessed and isModalOpen() then
		return
	end
	if input.UserInputType == Enum.UserInputType.Gamepad1 then
		if input.KeyCode == Enum.KeyCode.ButtonR2 then
			r2Value = math.clamp(input.Position.Z, 0, 1)
			gamepadDrivingActive = true
		elseif input.KeyCode == Enum.KeyCode.ButtonL2 then
			l2Value = math.clamp(input.Position.Z, 0, 1)
			gamepadDrivingActive = true
		elseif input.KeyCode == Enum.KeyCode.Thumbstick1 then
			local x = input.Position.X
			stickSteerX = if math.abs(x) < 0.12 then 0 else x
		elseif input.KeyCode == Enum.KeyCode.Thumbstick2 then
			if getCameraMode() == "Maquette 3/4" and math.abs(input.Position.X) > 0.2 then
				dioramaYaw -= input.Position.X * 0.04
			end
		end
	end
end)

UserInputService.InputEnded:Connect(function(input: InputObject)
	if input.UserInputType == Enum.UserInputType.Gamepad1 then
		if input.KeyCode == Enum.KeyCode.ButtonR2 then
			r2Value = 0
		elseif input.KeyCode == Enum.KeyCode.ButtonL2 then
			l2Value = 0
		end
	end
end)

-- =========================================================================
-- BOUCLE RENDERSTEPPED : CAMÉRA 3 MODES + SYNCHRO CONTRÔLES VÉHICULE
-- =========================================================================
RunService.RenderStepped:Connect(function(dt: number)
	if not camera then
		camera = workspace.CurrentCamera
	end
	local char = player.Character
	local root = if char then char:FindFirstChild("HumanoidRootPart") else nil
	local mode = getCameraMode()

	-- 1. Envoi des contrôles véhicule au serveur (throttlé à 20Hz ou changement d'état)
	if currentSeat and currentSeat.Parent then
		local now = os.clock()
		local useNitro = nitroHeld or touchNitroHeld
		local useDrift = driftHeld or touchDriftHeld

		local throttlePayload: any = false
		local steerPayload: any = false
		if gamepadDrivingActive and (r2Value > 0.03 or l2Value > 0.03 or math.abs(stickSteerX) > 0.05) then
			throttlePayload = math.clamp(r2Value - l2Value, -1, 1)
			steerPayload = math.clamp(stickSteerX, -1, 1)
		end

		local sig = string.format("%.2f|%.2f|%s|%s",
			if type(throttlePayload) == "number" then throttlePayload else -9,
			if type(steerPayload) == "number" then steerPayload else -9,
			tostring(useNitro),
			tostring(useDrift)
		)

		if sig ~= lastSentSig or (now - lastSentTime) >= 0.12 then
			lastSentSig = sig
			lastSentTime = now
			Remotes.RequestVehicleControl:FireServer({
				throttle = throttlePayload,
				steer = steerPayload,
				nitro = useNitro,
				drift = useDrift,
			})
		end
	end

	if not camera or not root or not root:IsA("BasePart") then
		return
	end

	-- 2. Gestion des 3 modes de caméra
	if mode == "Rue GTA" then
		if camera.CameraType ~= Enum.CameraType.Custom then
			camera.CameraType = Enum.CameraType.Custom
		end
		local speed = root.AssemblyLinearVelocity.Magnitude
		local targetFov = math.clamp(70 + (speed / 120) * 12, 70, 84)
		camera.FieldOfView = camera.FieldOfView + (targetFov - camera.FieldOfView) * math.min(1, dt * 6)
	elseif mode == "Capot / Guidon" then
		camera.CameraType = Enum.CameraType.Scriptable
		local targetCf: CFrame
		if currentSeat and currentSeat.Parent then
			local seatCf = currentSeat.CFrame
			targetCf = seatCf * CFrame.new(0, 2.5, -1.6)
		else
			local head = char and char:FindFirstChild("Head")
			if head and head:IsA("BasePart") then
				targetCf = head.CFrame * CFrame.new(0, 0.35, -0.6)
			else
				targetCf = root.CFrame * CFrame.new(0, 2.0, -0.6)
			end
		end
		camera.CFrame = camera.CFrame:Lerp(targetCf, math.min(1, dt * 18))
		camera.FieldOfView = 78
	elseif mode == "Maquette 3/4" then
		camera.CameraType = Enum.CameraType.Scriptable
		-- Rotation clavier optionnelle Q / E en vue Maquette
		if not isModalOpen() and not GuiService.SelectedObject then
			if UserInputService:IsKeyDown(Enum.KeyCode.Q) then
				dioramaYaw += dt * 1.1
			elseif UserInputService:IsKeyDown(Enum.KeyCode.E) then
				dioramaYaw -= dt * 1.1
			end
		end
		local focusPos = root.Position + Vector3.new(0, 4, 0)
		local dist = 135
		local height = 98
		local camPos = focusPos + Vector3.new(math.cos(dioramaYaw) * dist, height, math.sin(dioramaYaw) * dist)
		local desiredCf = CFrame.lookAt(camPos, focusPos)
		camera.CFrame = camera.CFrame:Lerp(desiredCf, math.min(1, dt * 8))
		camera.FieldOfView = 42
	end
end)
