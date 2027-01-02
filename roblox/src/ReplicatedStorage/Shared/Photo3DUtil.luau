--!strict
-- TGOGO Lomé — Utilitaire de placement, mise à l'échelle et montage des modèles Photo-to-3D PBR
-- Garantit un alignement sol au millimètre (y_min = 0) et un fallback automatique si un asset manque

local ReplicatedStorage = game:GetService("ReplicatedStorage")

local Photo3DUtil = {}

export type StaticPlaceOpts = {
	targetHeight: number?,
	targetLength: number?,
	targetWidth: number?,
	scale: number?,
	yawOffset: number?,
	canCollide: boolean?,
	castShadow: boolean?,
	streamingMode: Enum.ModelStreamingMode?,
	name: string?,
}

export type MountOpts = {
	targetLength: number?,
	targetHeight: number?,
	yawOffset: number?,
	localOffset: Vector3?,
	castShadow: boolean?,
}

local function getTemplate(assetName: string): Model?
	local folder = ReplicatedStorage:FindFirstChild("Photo3DAssets")
	if not folder then
		return nil
	end
	local inst = folder:FindFirstChild(assetName)
	if inst and inst:IsA("Model") then
		return inst
	end
	return nil
end

function Photo3DUtil.HasAsset(assetName: string): boolean
	return getTemplate(assetName) ~= nil
end

-- Place un modèle Photo-to-3D statique avec le centre inférieur exactement sur targetCf.Position
function Photo3DUtil.PlaceStatic(
	assetName: string,
	parent: Instance,
	targetCf: CFrame,
	opts: StaticPlaceOpts?
): (Model?, Vector3?)
	local tmpl = getTemplate(assetName)
	if not tmpl then
		return nil, nil
	end

	local o = opts or ({} :: StaticPlaceOpts)
	local clone = tmpl:Clone()
	clone.Name = o.name or assetName

	local _, origSz = clone:GetBoundingBox()
	local factor = 1
	if o.scale then
		factor = o.scale
	elseif o.targetHeight and origSz.Y > 0.01 then
		factor = o.targetHeight / origSz.Y
	elseif o.targetLength and origSz.Z > 0.01 then
		factor = o.targetLength / origSz.Z
	elseif o.targetWidth and origSz.X > 0.01 then
		factor = o.targetWidth / origSz.X
	end

	if math.abs(factor - 1) > 0.001 then
		clone:ScaleTo(factor)
	end

	-- Recalcule la boîte englobante en repère monde puis aligne le centre-bas exactement sur targetCf
	local yawRot = CFrame.Angles(0, o.yawOffset or 0, 0)
	local desiredCf = targetCf * yawRot

	-- 1) Applique d'abord la rotation autour de l'origine pour mesurer la boîte orientée
	local curPivot = clone:GetPivot()
	local bbCf0, bbSz0 = clone:GetBoundingBox()
	local bottomCenterLocal = curPivot:PointToObjectSpace(
		Vector3.new(bbCf0.Position.X, bbCf0.Position.Y - bbSz0.Y * 0.5, bbCf0.Position.Z)
	)

	-- 2) Positionne le pivot pour que bottomCenterLocal coïncide exactement avec desiredCf
	local pivotShift = CFrame.new(-bottomCenterLocal)
	clone:PivotTo(desiredCf * pivotShift)

	local collide = if o.canCollide ~= nil then o.canCollide else true
	local shadow = if o.castShadow ~= nil then o.castShadow else true
	for _, d in ipairs(clone:GetDescendants()) do
		if d:IsA("BasePart") then
			d.Anchored = true
			d.CanCollide = collide
			d.CastShadow = shadow
		end
	end

	if o.streamingMode then
		clone.ModelStreamingMode = o.streamingMode
	end

	clone.Parent = parent
	local _, finalSz = clone:GetBoundingBox()
	return clone, finalSz
end

-- Prépare une coque Photo-to-3D centrée à (0, 0, 0) (centre-bas au sol, avant vers -Z) dans un Model muni d'un Root PrimaryPart
function Photo3DUtil.BuildAnchoredMobileModel(
	assetName: string,
	modelName: string,
	parent: Instance,
	targetLength: number,
	yawOffset: number?,
	canCollide: boolean?
): (Model?, Vector3?)
	local tmpl = getTemplate(assetName)
	if not tmpl then
		return nil, nil
	end

	local wrapper = Instance.new("Model")
	wrapper.Name = modelName
	wrapper.ModelStreamingMode = Enum.ModelStreamingMode.Atomic

	local root = Instance.new("Part")
	root.Name = "Root"
	root.Size = Vector3.new(2, 1, 2)
	root.CFrame = CFrame.new(0, 0, 0)
	root.Transparency = 1
	root.Anchored = true
	root.CanCollide = false
	root.CastShadow = false
	root.Parent = wrapper
	wrapper.PrimaryPart = root

	local clone, finalSz = Photo3DUtil.PlaceStatic(assetName, wrapper, CFrame.new(0, 0, 0), {
		targetLength = targetLength,
		yawOffset = yawOffset or 0,
		canCollide = if canCollide ~= nil then canCollide else false,
		castShadow = true,
		name = "Photo3DShell",
	})
	if not clone or not finalSz then
		wrapper:Destroy()
		return nil, nil
	end

	wrapper.Parent = parent
	return wrapper, finalSz
end

-- Soude une carrosserie Photo-to-3D PBR sans masse ni collision sur un châssis physique (VehicleSystem)
function Photo3DUtil.MountOnChassis(
	assetName: string,
	vehicleModel: Model,
	chassis: BasePart,
	opts: MountOpts
): (Model?, Vector3?)
	local tmpl = getTemplate(assetName)
	if not tmpl then
		return nil, nil
	end

	local clone = tmpl:Clone()
	clone.Name = "Photo3DBody_" .. assetName

	local _, origSz = clone:GetBoundingBox()
	local factor = 1
	if opts.targetLength and origSz.Z > 0.01 then
		factor = opts.targetLength / origSz.Z
	elseif opts.targetHeight and origSz.Y > 0.01 then
		factor = opts.targetHeight / origSz.Y
	end
	if math.abs(factor - 1) > 0.001 then
		clone:ScaleTo(factor)
	end

	local curPivot = clone:GetPivot()
	local bbCf0, bbSz0 = clone:GetBoundingBox()
	local bottomCenterLocal = curPivot:PointToObjectSpace(
		Vector3.new(bbCf0.Position.X, bbCf0.Position.Y - bbSz0.Y * 0.5, bbCf0.Position.Z)
	)

	local localOffset = opts.localOffset or Vector3.new(0, 0, 0)
	local desiredCf = chassis.CFrame * CFrame.new(localOffset) * CFrame.Angles(0, opts.yawOffset or 0, 0)
	clone:PivotTo(desiredCf * CFrame.new(-bottomCenterLocal))

	local shadow = if opts.castShadow ~= nil then opts.castShadow else true
	for _, d in ipairs(clone:GetDescendants()) do
		if d:IsA("BasePart") then
			d.Anchored = false
			d.CanCollide = false
			d.Massless = true
			d.CastShadow = shadow
			local weld = Instance.new("WeldConstraint")
			weld.Part0 = chassis
			weld.Part1 = d
			weld.Parent = d
		end
	end

	clone.Parent = vehicleModel
	return clone, bbSz0
end

return Photo3DUtil
