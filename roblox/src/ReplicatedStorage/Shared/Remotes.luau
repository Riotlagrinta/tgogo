--!strict
-- TGOGO Lomé — Gestion centralisée des RemoteEvents (serveur autoritaire)

local ReplicatedStorage = game:GetService("ReplicatedStorage")
local RunService = game:GetService("RunService")

export type RemoteSet = {
	RequestSpawnVehicle: RemoteEvent,
	RequestBuyVehicle: RemoteEvent,
	RequestTeleport: RemoteEvent,
	RequestStartMission: RemoteEvent,
	RequestSetLighting: RemoteEvent,
	RequestVehicleControl: RemoteEvent,
	RequestEnterInterior: RemoteEvent,
	RequestExitInterior: RemoteEvent,
	HudStateSync: RemoteEvent,
	NotificationEvent: RemoteEvent,
}

local REMOTE_NAMES = {
	"RequestSpawnVehicle",
	"RequestBuyVehicle",
	"RequestTeleport",
	"RequestStartMission",
	"RequestSetLighting",
	"RequestVehicleControl",
	"RequestEnterInterior",
	"RequestExitInterior",
	"HudStateSync",
	"NotificationEvent",
}

local FOLDER_NAME = "TGOGO_Remotes"
local cachedRemotes: RemoteSet? = nil

local Remotes = {}

function Remotes.Get(): RemoteSet
	if cachedRemotes then
		return cachedRemotes
	end

	local folder: Folder
	if RunService:IsServer() then
		local existing = ReplicatedStorage:FindFirstChild(FOLDER_NAME)
		if existing and existing:IsA("Folder") then
			folder = existing
		else
			folder = Instance.new("Folder")
			folder.Name = FOLDER_NAME
			folder.Parent = ReplicatedStorage
		end

		for _, remoteName in ipairs(REMOTE_NAMES) do
			if not folder:FindFirstChild(remoteName) then
				local ev = Instance.new("RemoteEvent")
				ev.Name = remoteName
				ev.Parent = folder
			end
		end
	else
		folder = ReplicatedStorage:WaitForChild(FOLDER_NAME, 30) :: Folder
	end

	local function fetch(name: string): RemoteEvent
		if RunService:IsServer() then
			return folder:FindFirstChild(name) :: RemoteEvent
		end
		return folder:WaitForChild(name, 30) :: RemoteEvent
	end

	local set: RemoteSet = {
		RequestSpawnVehicle = fetch("RequestSpawnVehicle"),
		RequestBuyVehicle = fetch("RequestBuyVehicle"),
		RequestTeleport = fetch("RequestTeleport"),
		RequestStartMission = fetch("RequestStartMission"),
		RequestSetLighting = fetch("RequestSetLighting"),
		RequestVehicleControl = fetch("RequestVehicleControl"),
		RequestEnterInterior = fetch("RequestEnterInterior"),
		RequestExitInterior = fetch("RequestExitInterior"),
		HudStateSync = fetch("HudStateSync"),
		NotificationEvent = fetch("NotificationEvent"),
	}

	cachedRemotes = set
	return set
end

return Remotes
