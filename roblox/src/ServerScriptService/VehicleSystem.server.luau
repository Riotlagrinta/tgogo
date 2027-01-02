--!strict
-- TGOGO Lomé — Système de Véhicules Physiques à Suspensions (SpringConstraint + CylindricalConstraint)
-- Compatible PC, iPhone/Android, Xbox & PlayStation (gâchettes analogiques R2/L2, Nitro, Drift, Klaxon)

local Players = game:GetService("Players")
local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")
local ServerStorage = game:GetService("ServerStorage")

local Shared = ReplicatedStorage:WaitForChild("Shared")
local GameCatalog = require(Shared:WaitForChild("GameCatalog"))
local Photo3DUtil = require(Shared:WaitForChild("Photo3DUtil"))
local Remotes = require(Shared:WaitForChild("Remotes")).Get()

local function getPhotoAssetForVehicle(spec: GameCatalog.VehicleSpec): (string?, number)
	if spec.id == "taxi" then
		return "YellowTaxi", 14.0
	elseif spec.id == "minibus" then
		return "LomeMinibus", 16.4
	elseif spec.category == "moto" then
		return "Zem125", 6.6
	end
	return nil, 14.0
end

type ControlState = {
	throttleOverride: number?,
	steerOverride: number?,
	nitro: boolean,
	drift: boolean,
	lastUpdated: number,
}

type VehicleRuntime = {
	owner: Player,
	spec: GameCatalog.VehicleSpec,
	model: Model,
	chassis: Part,
	seat: VehicleSeat,
	steerCylinders: { CylindricalConstraint },
	driveMotors: { CylindricalConstraint },
	rearWheels: { Part },
	brakeLights: { Part },
	nitroEmitter: ParticleEmitter,
	nitroForce: LinearVelocity,
	uprightAlign: AlignOrientation,
	hornSound: Sound,
	nitroEnergy: number,
	lastHornTime: number,
	control: ControlState,
}

local vehiclesFolder = workspace:FindFirstChild("TGOGO_Vehicles")
if not vehiclesFolder then
	local f = Instance.new("Folder")
	f.Name = "TGOGO_Vehicles"
	f.Parent = workspace
	vehiclesFolder = f
end

local activeVehicles: { [Player]: VehicleRuntime } = {}

local function weldParts(a: BasePart, b: BasePart)
	local w = Instance.new("WeldConstraint")
	w.Part0 = a
	w.Part1 = b
	w.Parent = a
end

local function noCollide(a: BasePart, b: BasePart)
	local nc = Instance.new("NoCollisionConstraint")
	nc.Part0 = a
	nc.Part1 = b
	nc.Parent = a
end

local function makeDecorPart(props: {
	name: string,
	size: Vector3,
	cframe: CFrame,
	color: Color3,
	material: Enum.Material?,
	shape: Enum.PartType?,
	transparency: number?,
	reflectance: number?,
	parent: Instance,
	chassis: BasePart,
}): Part
	local p = Instance.new("Part")
	p.Name = props.name
	p.Size = props.size
	p.CFrame = props.cframe
	p.Color = props.color
	p.Material = props.material or Enum.Material.SmoothPlastic
	p.Shape = props.shape or Enum.PartType.Block
	p.Transparency = props.transparency or 0
	p.Reflectance = props.reflectance or 0
	p.CanCollide = false
	p.Massless = true
	p.TopSurface = Enum.SurfaceType.Smooth
	p.BottomSurface = Enum.SurfaceType.Smooth
	p.Parent = props.parent
	weldParts(props.chassis, p)
	return p
end

local function attachWheelAssembly(
	model: Model,
	chassis: Part,
	spec: GameCatalog.VehicleSpec,
	localOffset: Vector3,
	isFront: boolean,
	isPrimaryWheel: boolean,
	isDriven: boolean,
	steerCylinders: { CylindricalConstraint },
	driveMotors: { CylindricalConstraint },
	rearWheels: { Part },
	hideVisual: boolean?
)
	local radius = spec.wheelRadius
	local wheelWidth = if spec.category == "moto" then 0.8 else 1.25
	local worldHubPos = (chassis.CFrame * CFrame.new(localOffset)).Position

	-- Moyeu (knuckle) pour suspension verticale + direction Servo
	local knuckle = Instance.new("Part")
	knuckle.Name = if isFront then "FrontKnuckle" else "RearKnuckle"
	knuckle.Size = Vector3.new(0.8, 0.8, 0.8)
	knuckle.CFrame = CFrame.new(worldHubPos) * (chassis.CFrame - chassis.CFrame.Position)
	knuckle.Transparency = 1
	knuckle.CanCollide = false
	knuckle.CustomPhysicalProperties = PhysicalProperties.new(1.5, 0.3, 0, 1, 1)
	knuckle.Parent = model

	local attChassisSusp = Instance.new("Attachment")
	attChassisSusp.Position = localOffset + Vector3.new(0, 1.4, 0)
	-- Axe X de l'Attachment aligné vers +Y (vertical) pour slide + direction autour de Y
	attChassisSusp.CFrame = CFrame.new(localOffset + Vector3.new(0, 1.4, 0)) * CFrame.Angles(0, 0, math.pi * 0.5)
	attChassisSusp.Parent = chassis

	local attKnuckleSusp = Instance.new("Attachment")
	attKnuckleSusp.CFrame = CFrame.Angles(0, 0, math.pi * 0.5)
	attKnuckleSusp.Parent = knuckle

	-- CylindricalConstraint vertical (débattement suspension + Servo direction)
	local suspCyl = Instance.new("CylindricalConstraint")
	suspCyl.Name = "SuspensionAndSteer"
	suspCyl.Attachment0 = attChassisSusp
	suspCyl.Attachment1 = attKnuckleSusp
	suspCyl.LimitsEnabled = true
	suspCyl.LowerLimit = -1.95
	suspCyl.UpperLimit = -0.85
	suspCyl.AngularActuatorType = Enum.ActuatorType.Servo
	suspCyl.ServoMaxTorque = 180000
	suspCyl.AngularSpeed = 12
	suspCyl.TargetAngle = 0
	suspCyl.Parent = knuckle

	if isFront then
		table.insert(steerCylinders, suspCyl)
	end

	-- SpringConstraint pour vraie compression de suspension sur les bosses
	local spring = Instance.new("SpringConstraint")
	spring.Name = "SuspensionSpring"
	spring.Attachment0 = attChassisSusp
	spring.Attachment1 = attKnuckleSusp
	spring.FreeLength = 1.65
	spring.Stiffness = spec.suspensionStiffness
	spring.Damping = spec.suspensionDamping
	spring.LimitsEnabled = true
	spring.MinLength = 0.75
	spring.MaxLength = 2.05
	spring.Parent = knuckle

	-- Roue physique cylindrique
	local wheel = Instance.new("Part")
	wheel.Name = if isPrimaryWheel then "Wheel" else "StabilizerWheel"
	wheel.Shape = Enum.PartType.Cylinder
	wheel.Size = Vector3.new(wheelWidth, radius * 2, radius * 2)
	wheel.CFrame = knuckle.CFrame
	wheel.Color = Color3.fromRGB(26, 28, 32)
	wheel.Material = Enum.Material.Rubber
	wheel.Transparency = if (isPrimaryWheel and not hideVisual) then 0 else 1
	wheel.CanCollide = true
	local friction = if isPrimaryWheel then 1.45 else 0.04
	wheel.CustomPhysicalProperties = PhysicalProperties.new(1.8, friction, 0.05, 10, 1)
	wheel.Parent = model

	noCollide(chassis, wheel)

	-- Jante visuelle sur les roues visibles (masquée si coque Photo-to-3D PBR active)
	if isPrimaryWheel and not hideVisual then
		local rim = Instance.new("Part")
		rim.Name = "Rim"
		rim.Shape = Enum.PartType.Cylinder
		rim.Size = Vector3.new(wheelWidth + 0.08, radius * 1.15, radius * 1.15)
		rim.CFrame = wheel.CFrame
		rim.Color = Color3.fromRGB(210, 216, 224)
		rim.Material = Enum.Material.Metal
		rim.CanCollide = false
		rim.Massless = true
		rim.Parent = model
		weldParts(wheel, rim)
	end

	-- CylindricalConstraint moteur sur l'axe de la roue (X local)
	local attKnuckleAxle = Instance.new("Attachment")
	attKnuckleAxle.CFrame = CFrame.new()
	attKnuckleAxle.Parent = knuckle

	local attWheelAxle = Instance.new("Attachment")
	attWheelAxle.CFrame = CFrame.new()
	attWheelAxle.Parent = wheel

	local driveCyl = Instance.new("CylindricalConstraint")
	driveCyl.Name = "WheelMotor"
	driveCyl.Attachment0 = attKnuckleAxle
	driveCyl.Attachment1 = attWheelAxle
	driveCyl.LimitsEnabled = true
	driveCyl.LowerLimit = 0
	driveCyl.UpperLimit = 0
	if isDriven then
		driveCyl.AngularActuatorType = Enum.ActuatorType.Motor
		driveCyl.MotorMaxTorque = spec.torque
		driveCyl.AngularVelocity = 0
		table.insert(driveMotors, driveCyl)
	else
		driveCyl.AngularActuatorType = Enum.ActuatorType.None
	end
	driveCyl.Parent = wheel

	if not isFront and isPrimaryWheel then
		table.insert(rearWheels, wheel)
	end
end

local function buildVehicleVisuals(
	model: Model,
	chassis: Part,
	spec: GameCatalog.VehicleSpec,
	brakeLights: { Part },
	usePhotoShell: boolean
): Part
	local sz = spec.bodySize
	local cf = chassis.CFrame

	-- Carrosserie Photo-to-3D PBR haute fidélité soudée sans masse sur le châssis physique
	if usePhotoShell then
		local photoAsset, targetLen = getPhotoAssetForVehicle(spec)
		if photoAsset then
			local yDrop = -(spec.wheelRadius + (if spec.category == "moto" then 1.18 else 1.15))
			local mounted, pSz = Photo3DUtil.MountOnChassis(photoAsset, model, chassis, {
				targetLength = targetLen,
				localOffset = Vector3.new(0, yDrop, 0),
				yawOffset = 0,
				castShadow = true,
			})
			if mounted and pSz then
				local halfZ = pSz.Z * 0.48
				local halfX = pSz.X * 0.34
				if spec.category == "moto" then
					local hl = makeDecorPart({
						name = "Headlight",
						size = Vector3.new(0.6, 0.6, 0.3),
						cframe = cf * CFrame.new(0, 1.4, -halfZ),
						color = Color3.fromRGB(255, 248, 214),
						material = Enum.Material.Neon,
						transparency = 1,
						parent = model,
						chassis = chassis,
					})
					local spot = Instance.new("SpotLight")
					spot.Face = Enum.NormalId.Front
					spot.Range = 58
					spot.Angle = 62
					spot.Brightness = 3.2
					spot.Color = Color3.fromRGB(255, 244, 212)
					spot.Parent = hl

					local bl = makeDecorPart({
						name = "BrakeLight",
						size = Vector3.new(0.7, 0.35, 0.2),
						cframe = cf * CFrame.new(0, 1.1, halfZ),
						color = Color3.fromRGB(150, 24, 24),
						material = Enum.Material.SmoothPlastic,
						transparency = 1,
						parent = model,
						chassis = chassis,
					})
					table.insert(brakeLights, bl)

					return makeDecorPart({
						name = "Exhaust",
						size = Vector3.new(0.4, 0.4, 0.8),
						cframe = cf * CFrame.new(0.7, -0.4, halfZ * 0.7),
						color = Color3.fromRGB(148, 156, 166),
						material = Enum.Material.Metal,
						transparency = 1,
						parent = model,
						chassis = chassis,
					})
				else
					for _, sx in ipairs({ -1, 1 }) do
						local hl = makeDecorPart({
							name = "Headlight",
							size = Vector3.new(0.8, 0.5, 0.3),
							cframe = cf * CFrame.new(sx * halfX, 0.5, -halfZ),
							color = Color3.fromRGB(255, 250, 224),
							material = Enum.Material.Neon,
							transparency = 1,
							parent = model,
							chassis = chassis,
						})
						local spot = Instance.new("SpotLight")
						spot.Face = Enum.NormalId.Front
						spot.Range = 70
						spot.Angle = 60
						spot.Brightness = 3.0
						spot.Color = Color3.fromRGB(255, 245, 214)
						spot.Parent = hl

						local bl = makeDecorPart({
							name = "BrakeLight",
							size = Vector3.new(1.1, 0.5, 0.2),
							cframe = cf * CFrame.new(sx * halfX, 0.55, halfZ),
							color = Color3.fromRGB(150, 24, 24),
							material = Enum.Material.SmoothPlastic,
							transparency = 1,
							parent = model,
							chassis = chassis,
						})
						table.insert(brakeLights, bl)
					end
					return makeDecorPart({
						name = "Exhaust",
						size = Vector3.new(0.5, 0.5, 0.8),
						cframe = cf * CFrame.new(halfX * 0.75, -0.6, halfZ),
						color = Color3.fromRGB(120, 128, 138),
						material = Enum.Material.Metal,
						transparency = 1,
						parent = model,
						chassis = chassis,
					})
				end
			end
		end
	end

	if spec.category == "moto" then
		-- Réservoir / carénage moto
		makeDecorPart({
			name = "Tank",
			size = Vector3.new(sz.X * 0.9, 1.35, 2.2),
			cframe = cf * CFrame.new(0, 1.15, -0.7),
			color = spec.primaryColor,
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})
		-- Selle longue Zem
		makeDecorPart({
			name = "MotoSaddle",
			size = Vector3.new(sz.X * 0.85, 0.55, 2.6),
			cframe = cf * CFrame.new(0, 1.0, 1.15),
			color = spec.secondaryColor,
			material = Enum.Material.Leather,
			parent = model,
			chassis = chassis,
		})
		-- Fourche + guidon
		makeDecorPart({
			name = "FrontFork",
			size = Vector3.new(0.9, 2.4, 0.45),
			cframe = cf * CFrame.new(0, 1.1, -2.05) * CFrame.Angles(math.rad(-22), 0, 0),
			color = Color3.fromRGB(186, 194, 204),
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})
		makeDecorPart({
			name = "Handlebar",
			size = Vector3.new(3.1, 0.28, 0.28),
			cframe = cf * CFrame.new(0, 2.2, -1.7),
			color = Color3.fromRGB(36, 40, 46),
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})
		-- Phare avant + SpotLight
		local hl = makeDecorPart({
			name = "Headlight",
			size = Vector3.new(0.9, 0.8, 0.5),
			cframe = cf * CFrame.new(0, 1.75, -2.45),
			color = Color3.fromRGB(255, 248, 214),
			material = Enum.Material.Neon,
			parent = model,
			chassis = chassis,
		})
		local spot = Instance.new("SpotLight")
		spot.Face = Enum.NormalId.Front
		spot.Range = 55
		spot.Angle = 62
		spot.Brightness = 3.2
		spot.Color = Color3.fromRGB(255, 244, 212)
		spot.Parent = hl

		-- Feu stop arrière
		local bl = makeDecorPart({
			name = "BrakeLight",
			size = Vector3.new(0.85, 0.45, 0.35),
			cframe = cf * CFrame.new(0, 1.15, sz.Z * 0.5 + 0.1),
			color = Color3.fromRGB(150, 24, 24),
			material = Enum.Material.SmoothPlastic,
			parent = model,
			chassis = chassis,
		})
		table.insert(brakeLights, bl)

		-- Pot d'échappement (support particule Nitro)
		return makeDecorPart({
			name = "Exhaust",
			size = Vector3.new(0.42, 0.42, 2.1),
			cframe = cf * CFrame.new(0.75, 0.1, 1.8),
			color = Color3.fromRGB(148, 156, 166),
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})
	else
		-- Carrosserie principale 4 roues (Taxi / Minibus / Prado VIP)
		makeDecorPart({
			name = "LowerBody",
			size = Vector3.new(sz.X, sz.Y * 0.58, sz.Z),
			cframe = cf * CFrame.new(0, sz.Y * 0.25, 0),
			color = spec.primaryColor,
			material = Enum.Material.Metal,
			reflectance = if spec.id == "prado" then 0.22 else 0.1,
			parent = model,
			chassis = chassis,
		})

		-- Bande latérale (Sotral / Taxi)
		if spec.id == "minibus" or spec.id == "taxi" then
			makeDecorPart({
				name = "AccentStripe",
				size = Vector3.new(sz.X + 0.12, 0.55, sz.Z - 0.6),
				cframe = cf * CFrame.new(0, sz.Y * 0.24, 0),
				color = spec.secondaryColor,
				material = Enum.Material.SmoothPlastic,
				parent = model,
				chassis = chassis,
			})
		end

		-- Cabine / habitacle vitré
		local cabinLen = if spec.id == "minibus" then sz.Z * 0.84 else sz.Z * 0.56
		local cabinZ = if spec.id == "minibus" then 0.4 else 0.6
		local cabinH = if spec.id == "minibus" then 2.6 else 2.0
		makeDecorPart({
			name = "CabinGlass",
			size = Vector3.new(sz.X - 0.6, cabinH, cabinLen),
			cframe = cf * CFrame.new(0, sz.Y * 0.52 + cabinH * 0.5, cabinZ),
			color = Color3.fromRGB(32, 46, 62),
			material = Enum.Material.Glass,
			transparency = 0.32,
			reflectance = 0.35,
			parent = model,
			chassis = chassis,
		})
		makeDecorPart({
			name = "CabinRoof",
			size = Vector3.new(sz.X - 0.45, 0.45, cabinLen + 0.2),
			cframe = cf * CFrame.new(0, sz.Y * 0.52 + cabinH + 0.22, cabinZ),
			color = spec.primaryColor,
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})

		-- Lumineux TAXI sur le toit du Taxi Jaune Lomé
		if spec.id == "taxi" then
			local sign = makeDecorPart({
				name = "TaxiRoofSign",
				size = Vector3.new(2.2, 0.75, 0.9),
				cframe = cf * CFrame.new(0, sz.Y * 0.52 + cabinH + 0.82, 0.1),
				color = Color3.fromRGB(254, 240, 138),
				material = Enum.Material.Neon,
				parent = model,
				chassis = chassis,
			})
			local gui = Instance.new("SurfaceGui")
			gui.Face = Enum.NormalId.Front
			gui.Parent = sign
			local lbl = Instance.new("TextLabel")
			lbl.Size = UDim2.fromScale(1, 1)
			lbl.BackgroundTransparency = 1
			lbl.Text = "TAXI 228"
			lbl.TextColor3 = Color3.fromRGB(15, 23, 42)
			lbl.Font = Enum.Font.GothamBlack
			lbl.TextScaled = true
			lbl.Parent = gui
		end

		-- Phares avant gauche/droite
		for _, sx in ipairs({ -1, 1 }) do
			local hl = makeDecorPart({
				name = "Headlight",
				size = Vector3.new(1.2, 0.65, 0.35),
				cframe = cf * CFrame.new(sx * (sz.X * 0.34), sz.Y * 0.3, -sz.Z * 0.5 - 0.08),
				color = Color3.fromRGB(255, 250, 224),
				material = Enum.Material.Neon,
				parent = model,
				chassis = chassis,
			})
			local spot = Instance.new("SpotLight")
			spot.Face = Enum.NormalId.Front
			spot.Range = 68
			spot.Angle = 60
			spot.Brightness = 3.0
			spot.Color = Color3.fromRGB(255, 245, 214)
			spot.Parent = hl

			local bl = makeDecorPart({
				name = "BrakeLight",
				size = Vector3.new(1.3, 0.6, 0.3),
				cframe = cf * CFrame.new(sx * (sz.X * 0.34), sz.Y * 0.32, sz.Z * 0.5 + 0.08),
				color = Color3.fromRGB(150, 24, 24),
				material = Enum.Material.SmoothPlastic,
				parent = model,
				chassis = chassis,
			})
			table.insert(brakeLights, bl)
		end

		return makeDecorPart({
			name = "Exhaust",
			size = Vector3.new(0.6, 0.6, 1.4),
			cframe = cf * CFrame.new(sz.X * 0.28, -0.3, sz.Z * 0.5 + 0.4),
			color = Color3.fromRGB(120, 128, 138),
			material = Enum.Material.Metal,
			parent = model,
			chassis = chassis,
		})
	end
end

local function despawnPlayerVehicle(player: Player)
	local rt = activeVehicles[player]
	if rt then
		activeVehicles[player] = nil
		if rt.model.Parent then
			rt.model:Destroy()
		end
	end
end

local function spawnVehicleForPlayer(player: Player, vehicleId: string, spawnCFrame: CFrame?): Model?
	local spec = GameCatalog.GetVehicle(vehicleId)
	if not spec then
		return nil
	end

	-- Détruit proprement l'ancien véhicule du joueur (zéro fuite mémoire)
	despawnPlayerVehicle(player)

	local targetCf = spawnCFrame
	if not targetCf then
		local char = player.Character
		local root = if char then char:FindFirstChild("HumanoidRootPart") else nil
		if root and root:IsA("BasePart") then
			targetCf = root.CFrame * CFrame.new(0, 3.2, -10)
		else
			targetCf = CFrame.new(-150, 4, 12)
		end
	end

	local model = Instance.new("Model")
	model.Name = "Vehicle_" .. player.Name .. "_" .. spec.id
	model.ModelStreamingMode = Enum.ModelStreamingMode.Atomic
	model:SetAttribute("VehicleId", spec.id)
	model:SetAttribute("VehicleName", spec.name)
	model:SetAttribute("OwnerUserId", player.UserId)
	model:SetAttribute("Nitro", 100)
	model:SetAttribute("MaxSpeed", spec.maxSpeed)

	local photoAssetName = getPhotoAssetForVehicle(spec)
	local hasPhotoShell = (photoAssetName ~= nil and Photo3DUtil.HasAsset(photoAssetName))

	-- Châssis physique central
	local chassis = Instance.new("Part")
	chassis.Name = "Chassis"
	chassis.Size = Vector3.new(spec.bodySize.X * 0.88, 1.1, spec.bodySize.Z * 0.9)
	chassis.CFrame = targetCf
	chassis.Color = spec.secondaryColor
	chassis.Material = Enum.Material.Metal
	chassis.Transparency = if hasPhotoShell then 1 else 0
	chassis.CanCollide = true
	chassis.CustomPhysicalProperties = PhysicalProperties.new(if spec.category == "moto" then 0.85 else 1.15, 0.3, 0.05, 1, 1)
	chassis.Parent = model
	model.PrimaryPart = chassis

	-- VehicleSeat soudé sur le châssis (abaissé sur coques PBR pour garder la tête dans l'habitacle)
	local seatY = if spec.category == "moto"
		then (if hasPhotoShell then 1.05 else 1.35)
		else (if hasPhotoShell then -0.85 else 1.2)
	local seatZ = if spec.category == "moto" then 0.35 else -0.35
	local seat = Instance.new("VehicleSeat")
	seat.Name = "DriveSeat"
	seat.Size = Vector3.new(2.0, 0.6, 2.0)
	seat.CFrame = targetCf * CFrame.new(0, seatY, seatZ)
	seat.Transparency = 1
	seat.CanCollide = false
	seat.Massless = true
	seat.MaxSpeed = spec.maxSpeed
	seat.Torque = 0 -- Piloté directement par nos CylindricalConstraint
	seat.TurnSpeed = 0
	seat.HeadsUpDisplay = false
	seat.Parent = model
	weldParts(chassis, seat)

	local steerCylinders: { CylindricalConstraint } = {}
	local driveMotors: { CylindricalConstraint } = {}
	local rearWheels: { Part } = {}
	local brakeLights: { Part } = {}

	local halfBase = spec.wheelBase * 0.5
	local halfTrack = spec.trackWidth * 0.5

	if spec.category == "moto" then
		-- 2 roues physiques centrées (avant directrice + arrière motrice)
		attachWheelAssembly(model, chassis, spec, Vector3.new(0, -1.15, -halfBase), true, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
		attachWheelAssembly(model, chassis, spec, Vector3.new(0, -1.15, halfBase), false, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
		-- 2 stabilisateurs invisibles latéraux (jamais de chute à l'arrêt)
		attachWheelAssembly(model, chassis, spec, Vector3.new(-halfTrack * 1.1, -1.05, 0.3), false, false, false, steerCylinders, driveMotors, rearWheels, true)
		attachWheelAssembly(model, chassis, spec, Vector3.new(halfTrack * 1.1, -1.05, 0.3), false, false, false, steerCylinders, driveMotors, rearWheels, true)
	else
		-- 4 roues suspendues (avant directrices + 4x4 motrices)
		attachWheelAssembly(model, chassis, spec, Vector3.new(-halfTrack, -1.1, -halfBase), true, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
		attachWheelAssembly(model, chassis, spec, Vector3.new(halfTrack, -1.1, -halfBase), true, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
		attachWheelAssembly(model, chassis, spec, Vector3.new(-halfTrack, -1.1, halfBase), false, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
		attachWheelAssembly(model, chassis, spec, Vector3.new(halfTrack, -1.1, halfBase), false, true, true, steerCylinders, driveMotors, rearWheels, hasPhotoShell)
	end

	-- Carrosserie, phares, feux stop, pot d'échappement
	local exhaust = buildVehicleVisuals(model, chassis, spec, brakeLights, hasPhotoShell)

	-- Particules flamme Nitro sur le pot d'échappement
	local nitroEmitter = Instance.new("ParticleEmitter")
	nitroEmitter.Name = "NitroFlame"
	nitroEmitter.Enabled = false
	nitroEmitter.Rate = 70
	nitroEmitter.Lifetime = NumberRange.new(0.16, 0.32)
	nitroEmitter.Speed = NumberRange.new(18, 32)
	nitroEmitter.EmissionDirection = Enum.NormalId.Back
	nitroEmitter.Color = ColorSequence.new({
		ColorSequenceKeypoint.new(0, Color3.fromRGB(255, 240, 120)),
		ColorSequenceKeypoint.new(0.5, Color3.fromRGB(249, 115, 22)),
		ColorSequenceKeypoint.new(1, Color3.fromRGB(220, 38, 38)),
	})
	nitroEmitter.Size = NumberSequence.new({
		NumberSequenceKeypoint.new(0, 0.9),
		NumberSequenceKeypoint.new(1, 0.1),
	})
	nitroEmitter.LightEmission = 0.85
	nitroEmitter.Parent = exhaust

	-- Boost Nitro LinearVelocity (désactivé par défaut)
	local centerAtt = Instance.new("Attachment")
	centerAtt.Name = "CenterForceAtt"
	centerAtt.Parent = chassis

	local nitroForce = Instance.new("LinearVelocity")
	nitroForce.Name = "NitroBoost"
	nitroForce.Attachment0 = centerAtt
	nitroForce.VelocityConstraintMode = Enum.VelocityConstraintMode.Line
	nitroForce.LineDirection = Vector3.new(0, 0, -1)
	nitroForce.LineVelocity = 0
	nitroForce.MaxForce = 120000
	nitroForce.RelativeTo = Enum.ActuatorRelativeTo.Attachment0
	nitroForce.Enabled = false
	nitroForce.Parent = chassis

	-- Anti-retournement doux (et inclinaison réaliste en virage pour les motos)
	local uprightAlign = Instance.new("AlignOrientation")
	uprightAlign.Name = "AntiFlipAlign"
	uprightAlign.Mode = Enum.OrientationAlignmentMode.OneAttachment
	uprightAlign.Attachment0 = centerAtt
	uprightAlign.MaxTorque = if spec.category == "moto" then 26000 else 55000
	uprightAlign.Responsiveness = if spec.category == "moto" then 14 else 10
	uprightAlign.Enabled = (spec.category == "moto")
	uprightAlign.CFrame = targetCf
	uprightAlign.Parent = chassis

	-- Klaxon Sound
	local hornSound = Instance.new("Sound")
	hornSound.Name = "HornSound"
	hornSound.SoundId = "rbxassetid://9114221580"
	hornSound.Volume = 0.85
	hornSound.PlaybackSpeed = if spec.category == "moto" then 1.35 else 0.95
	hornSound.RollOffMaxDistance = 120
	hornSound.Parent = chassis

	model.Parent = vehiclesFolder

	local runtime: VehicleRuntime = {
		owner = player,
		spec = spec,
		model = model,
		chassis = chassis,
		seat = seat,
		steerCylinders = steerCylinders,
		driveMotors = driveMotors,
		rearWheels = rearWheels,
		brakeLights = brakeLights,
		nitroEmitter = nitroEmitter,
		nitroForce = nitroForce,
		uprightAlign = uprightAlign,
		hornSound = hornSound,
		nitroEnergy = 100,
		lastHornTime = 0,
		control = {
			throttleOverride = nil,
			steerOverride = nil,
			nitro = false,
			drift = false,
			lastUpdated = 0,
		},
	}

	activeVehicles[player] = runtime

	-- Assied immédiatement le joueur si son personnage est présent
	local char = player.Character
	local hum = if char then char:FindFirstChildOfClass("Humanoid") else nil
	if hum and hum.Health > 0 then
		task.defer(function()
			if seat.Parent and hum.Parent then
				seat:Sit(hum)
			end
		end)
	end

	return model
end

-- Réception des contrôles avancés (Manette Xbox/PS5 R2/L2, Tactile Nitro/Drift/Klaxon, PC)
Remotes.RequestVehicleControl.OnServerEvent:Connect(function(player: Player, payload: any)
	if type(payload) ~= "table" then
		return
	end
	local rt = activeVehicles[player]
	if not rt or not rt.model.Parent then
		return
	end

	-- Vérifie que le joueur est bien assis au volant de son véhicule
	local occupant = rt.seat.Occupant
	if not occupant or occupant.Parent ~= player.Character then
		return
	end

	if type(payload.throttle) == "number" then
		rt.control.throttleOverride = math.clamp(payload.throttle, -1, 1)
	elseif payload.throttle == false then
		rt.control.throttleOverride = nil
	end

	if type(payload.steer) == "number" then
		rt.control.steerOverride = math.clamp(payload.steer, -1, 1)
	elseif payload.steer == false then
		rt.control.steerOverride = nil
	end

	if type(payload.nitro) == "boolean" then
		rt.control.nitro = payload.nitro
	end

	if type(payload.drift) == "boolean" then
		rt.control.drift = payload.drift
	end

	if payload.horn == true then
		local now = os.clock()
		if now - rt.lastHornTime >= 0.45 then
			rt.lastHornTime = now
			rt.hornSound:Play()
		end
	end

	rt.control.lastUpdated = os.clock()
end)

-- Boucle physique Heartbeat (moteurs, direction Servo, Nitro, Drift, Anti-retournement)
RunService.Heartbeat:Connect(function(dt: number)
	local now = os.clock()
	for player, rt in pairs(activeVehicles) do
		if not rt.model.Parent or not rt.chassis.Parent then
			activeVehicles[player] = nil
			continue
		end

		local occupied = rt.seat.Occupant ~= nil
		local spec = rt.spec

		-- Expiration de l'override analogique si le client n'envoie plus de paquets
		if now - rt.control.lastUpdated > 1.2 then
			rt.control.throttleOverride = nil
			rt.control.steerOverride = nil
			rt.control.nitro = false
			rt.control.drift = false
		end

		local throttle = 0
		local steer = 0
		if occupied then
			throttle = if rt.control.throttleOverride ~= nil then rt.control.throttleOverride else rt.seat.ThrottleFloat
			steer = if rt.control.steerOverride ~= nil then rt.control.steerOverride else rt.seat.SteerFloat
		end

		-- Direction Servo sur les roues avant (angle en degrés)
		local targetAngle = -steer * spec.steerAngle
		for _, cyl in ipairs(rt.steerCylinders) do
			cyl.TargetAngle = targetAngle
		end

		-- Moteur sur les roues motrices (vitesse angulaire = -v / R pour avancer en -Z)
		local speedBoost = if (occupied and rt.control.nitro and rt.nitroEnergy > 2) then 1.32 else 1.0
		local targetLinSpeed = throttle * spec.maxSpeed * speedBoost
		local targetAngVel = -targetLinSpeed / spec.wheelRadius

		for _, motor in ipairs(rt.driveMotors) do
			if math.abs(throttle) > 0.04 then
				motor.MotorMaxTorque = spec.torque * speedBoost
				motor.AngularVelocity = targetAngVel
			else
				-- Frein moteur doux à l'arrêt
				motor.MotorMaxTorque = spec.torque * 0.25
				motor.AngularVelocity = 0
			end
		end

		-- Gestion Nitro & particule flamme
		local nitroActive = occupied and rt.control.nitro and rt.nitroEnergy > 2 and throttle > 0.1
		if nitroActive then
			local drainRate = 100 / spec.nitroDuration
			rt.nitroEnergy = math.max(0, rt.nitroEnergy - drainRate * dt)
			rt.nitroEmitter.Enabled = true
			rt.nitroForce.Enabled = true
			rt.nitroForce.LineVelocity = spec.maxSpeed + spec.nitroPower
		else
			rt.nitroEnergy = math.min(100, rt.nitroEnergy + 18 * dt)
			rt.nitroEmitter.Enabled = false
			rt.nitroForce.Enabled = false
		end
		rt.model:SetAttribute("Nitro", math.floor(rt.nitroEnergy + 0.5))

		-- Drift : adhérence réduite sur les roues arrière
		local targetRearFriction = if (occupied and rt.control.drift) then 0.32 else 1.45
		for _, rw in ipairs(rt.rearWheels) do
			local curProps = rw.CustomPhysicalProperties
			if not curProps or math.abs(curProps.Friction - targetRearFriction) > 0.05 then
				rw.CustomPhysicalProperties = PhysicalProperties.new(1.8, targetRearFriction, 0.05, 10, 1)
			end
		end

		-- Feux stop lumineux au freinage / marche arrière
		local isBraking = occupied and (throttle < -0.08 or rt.control.drift)
		for _, bl in ipairs(rt.brakeLights) do
			bl.Material = if isBraking then Enum.Material.Neon else Enum.Material.SmoothPlastic
			bl.Color = if isBraking then Color3.fromRGB(239, 68, 68) else Color3.fromRGB(130, 22, 22)
		end

		-- Stabilisateur moto (inclinaison en virage) & Anti-retournement automatique voiture
		local _, yaw, _ = rt.chassis.CFrame:ToEulerAnglesYXZ()
		if spec.category == "moto" then
			local leanRoll = -steer * math.rad(13) * math.clamp(rt.chassis.AssemblyLinearVelocity.Magnitude / 50, 0, 1)
			rt.uprightAlign.Enabled = true
			rt.uprightAlign.CFrame = CFrame.Angles(0, yaw, leanRoll)
		else
			local isFlipped = rt.chassis.CFrame.UpVector.Y < 0.35
			rt.uprightAlign.Enabled = isFlipped
			if isFlipped then
				rt.uprightAlign.CFrame = CFrame.Angles(0, yaw, 0)
			end
		end
	end
end)

Players.PlayerRemoving:Connect(function(player: Player)
	despawnPlayerVehicle(player)
end)

-- API interne Serveur via BindableFunctions pour GameManager.server.luau
local apiFolder = Instance.new("Folder")
apiFolder.Name = "TGOGO_VehicleAPI"
apiFolder.Parent = ServerStorage

local fnSpawn = Instance.new("BindableFunction")
fnSpawn.Name = "SpawnVehicle"
fnSpawn.OnInvoke = function(player: Player, vehicleId: string, spawnCf: CFrame?): Model?
	return spawnVehicleForPlayer(player, vehicleId, spawnCf)
end
fnSpawn.Parent = apiFolder

local fnDespawn = Instance.new("BindableFunction")
fnDespawn.Name = "DespawnVehicle"
fnDespawn.OnInvoke = function(player: Player)
	despawnPlayerVehicle(player)
end
fnDespawn.Parent = apiFolder

local fnGet = Instance.new("BindableFunction")
fnGet.Name = "GetVehicle"
fnGet.OnInvoke = function(player: Player): Model?
	local rt = activeVehicles[player]
	return if rt and rt.model.Parent then rt.model else nil
end
fnGet.Parent = apiFolder

local fnTeleport = Instance.new("BindableFunction")
fnTeleport.Name = "TeleportVehicle"
fnTeleport.OnInvoke = function(player: Player, targetCf: CFrame): boolean
	local rt = activeVehicles[player]
	if not rt or not rt.model.Parent then
		return false
	end
	rt.chassis.AssemblyLinearVelocity = Vector3.zero
	rt.chassis.AssemblyAngularVelocity = Vector3.zero
	rt.model:PivotTo(targetCf)
	return true
end
fnTeleport.Parent = apiFolder
