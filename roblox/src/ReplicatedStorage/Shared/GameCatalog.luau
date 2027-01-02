--!strict
-- TGOGO Lomé — Catalogue partagé (Véhicules, Ambiances, Intérieurs, Utilitaires)

export type VehicleCategory = "moto" | "car"

export type VehicleSpec = {
	id: string,
	name: string,
	subtitle: string,
	category: VehicleCategory,
	price: number,
	maxSpeed: number,
	torque: number,
	steerAngle: number,
	suspensionStiffness: number,
	suspensionDamping: number,
	wheelRadius: number,
	wheelBase: number,
	trackWidth: number,
	bodySize: Vector3,
	primaryColor: Color3,
	secondaryColor: Color3,
	accentColor: Color3,
	nitroPower: number,
	nitroDuration: number,
}

export type LightingPresetId = "Soleil" | "Soir" | "Nuit"

export type LightingPreset = {
	id: LightingPresetId,
	label: string,
	clockTime: number,
	brightness: number,
	ambient: Color3,
	outdoorAmbient: Color3,
	atmosphereDensity: number,
	atmosphereColor: Color3,
	atmosphereDecay: Color3,
	atmosphereHaze: number,
	tintColor: Color3,
	nightLightsOn: boolean,
}

export type InteriorSpec = {
	id: string,
	name: string,
	subtitle: string,
	landmarkId: string,
	origin: Vector3,
	spawnOffset: Vector3,
	exitOffset: Vector3,
	roomSize: Vector3,
	accentColor: Color3,
	hasGarageTerminal: boolean,
	hasMissionTerminal: boolean,
}

local GameCatalog = {}

GameCatalog.STARTING_FCFA = 2500
GameCatalog.DEFAULT_VEHICLE_ID = "zem125"
GameCatalog.MISSION_PICKUP_RADIUS = 35
GameCatalog.MISSION_DROPOFF_RADIUS = 35
GameCatalog.MISSION_COOLDOWN_SEC = 2.0

GameCatalog.VEHICLES = {
	{
		id = "zem125",
		name = "Zem 125 Classic",
		subtitle = "Moto-taxi agile du Carrefour Dékon",
		category = "moto",
		price = 0,
		maxSpeed = 95,
		torque = 9500,
		steerAngle = 36,
		suspensionStiffness = 2200,
		suspensionDamping = 240,
		wheelRadius = 1.45,
		wheelBase = 4.8,
		trackWidth = 2.4,
		bodySize = Vector3.new(1.8, 1.5, 5.4),
		primaryColor = Color3.fromHex("#FACC15"),
		secondaryColor = Color3.fromRGB(28, 32, 38),
		accentColor = Color3.fromRGB(239, 68, 68),
		nitroPower = 38,
		nitroDuration = 3.2,
	},
	{
		id = "dr160",
		name = "DR 160 Sport",
		subtitle = "Moto nerveuse pour courses express",
		category = "moto",
		price = 12000,
		maxSpeed = 125,
		torque = 13500,
		steerAngle = 34,
		suspensionStiffness = 2600,
		suspensionDamping = 280,
		wheelRadius = 1.5,
		wheelBase = 5.0,
		trackWidth = 2.5,
		bodySize = Vector3.new(1.9, 1.55, 5.6),
		primaryColor = Color3.fromHex("#DC2626"),
		secondaryColor = Color3.fromRGB(20, 22, 26),
		accentColor = Color3.fromRGB(250, 204, 21),
		nitroPower = 48,
		nitroDuration = 3.8,
	},
	{
		id = "trail150",
		name = "Trail 150 Lomé",
		subtitle = "Tout-terrain haute garde au sol",
		category = "moto",
		price = 22000,
		maxSpeed = 115,
		torque = 14200,
		steerAngle = 38,
		suspensionStiffness = 2400,
		suspensionDamping = 260,
		wheelRadius = 1.65,
		wheelBase = 5.2,
		trackWidth = 2.6,
		bodySize = Vector3.new(2.0, 1.7, 5.8),
		primaryColor = Color3.fromHex("#059669"),
		secondaryColor = Color3.fromRGB(32, 36, 40),
		accentColor = Color3.fromRGB(245, 158, 11),
		nitroPower = 44,
		nitroDuration = 3.6,
	},
	{
		id = "taxi",
		name = "Taxi Jaune Lomé",
		subtitle = "Berline 4 roues iconique de la capitale",
		category = "car",
		price = 35000,
		maxSpeed = 135,
		torque = 24000,
		steerAngle = 32,
		suspensionStiffness = 6200,
		suspensionDamping = 520,
		wheelRadius = 1.55,
		wheelBase = 8.4,
		trackWidth = 5.4,
		bodySize = Vector3.new(6.2, 2.4, 13.0),
		primaryColor = Color3.fromHex("#EAB308"),
		secondaryColor = Color3.fromRGB(30, 34, 42),
		accentColor = Color3.fromRGB(248, 250, 252),
		nitroPower = 52,
		nitroDuration = 4.0,
	},
	{
		id = "minibus",
		name = "Minibus Sotral 228",
		subtitle = "Van collectif haute capacité",
		category = "car",
		price = 48000,
		maxSpeed = 118,
		torque = 32000,
		steerAngle = 30,
		suspensionStiffness = 8500,
		suspensionDamping = 680,
		wheelRadius = 1.7,
		wheelBase = 10.6,
		trackWidth = 6.2,
		bodySize = Vector3.new(7.2, 4.4, 16.4),
		primaryColor = Color3.fromHex("#F1F5F9"),
		secondaryColor = Color3.fromRGB(16, 128, 72),
		accentColor = Color3.fromRGB(250, 204, 21),
		nitroPower = 46,
		nitroDuration = 3.8,
	},
	{
		id = "prado",
		name = "Prado VIP 228",
		subtitle = "SUV prestige du Boulevard du Mono",
		category = "car",
		price = 85000,
		maxSpeed = 152,
		torque = 36000,
		steerAngle = 31,
		suspensionStiffness = 7800,
		suspensionDamping = 640,
		wheelRadius = 1.8,
		wheelBase = 9.4,
		trackWidth = 6.2,
		bodySize = Vector3.new(7.0, 3.2, 14.8),
		primaryColor = Color3.fromHex("#1E293B"),
		secondaryColor = Color3.fromRGB(148, 163, 184),
		accentColor = Color3.fromRGB(250, 204, 21),
		nitroPower = 62,
		nitroDuration = 4.5,
	},
} :: { VehicleSpec }

GameCatalog.VEHICLES_BY_ID = {} :: { [string]: VehicleSpec }
for _, spec in ipairs(GameCatalog.VEHICLES) do
	GameCatalog.VEHICLES_BY_ID[spec.id] = spec
end

GameCatalog.LIGHTING_PRESETS = {
	Soleil = {
		id = "Soleil",
		label = "Soleil (14h)",
		clockTime = 14.2,
		brightness = 2.6,
		ambient = Color3.new(0.28, 0.28, 0.30),
		outdoorAmbient = Color3.new(0.46, 0.45, 0.42),
		atmosphereDensity = 0.26,
		atmosphereColor = Color3.new(0.96, 0.89, 0.76),
		atmosphereDecay = Color3.new(0.78, 0.66, 0.52),
		atmosphereHaze = 1.35,
		tintColor = Color3.new(1.0, 0.97, 0.93),
		nightLightsOn = false,
	},
	Soir = {
		id = "Soir",
		label = "Soir doré (17h45)",
		clockTime = 17.75,
		brightness = 2.1,
		ambient = Color3.new(0.32, 0.24, 0.22),
		outdoorAmbient = Color3.new(0.55, 0.38, 0.28),
		atmosphereDensity = 0.34,
		atmosphereColor = Color3.new(0.98, 0.68, 0.44),
		atmosphereDecay = Color3.new(0.62, 0.34, 0.26),
		atmosphereHaze = 2.1,
		tintColor = Color3.new(1.0, 0.90, 0.82),
		nightLightsOn = true,
	},
	Nuit = {
		id = "Nuit",
		label = "Nuit Lomé (21h30)",
		clockTime = 21.5,
		brightness = 0.75,
		ambient = Color3.new(0.11, 0.14, 0.20),
		outdoorAmbient = Color3.new(0.14, 0.18, 0.28),
		atmosphereDensity = 0.38,
		atmosphereColor = Color3.new(0.18, 0.24, 0.38),
		atmosphereDecay = Color3.new(0.08, 0.10, 0.18),
		atmosphereHaze = 1.8,
		tintColor = Color3.new(0.88, 0.93, 1.0),
		nightLightsOn = true,
	},
} :: { [LightingPresetId]: LightingPreset }

GameCatalog.LIGHTING_ORDER = { "Soleil", "Soir", "Nuit" } :: { LightingPresetId }

GameCatalog.INTERIORS = {
	hotel_2_fevrier_lobby = {
		id = "hotel_2_fevrier_lobby",
		name = "Lobby VIP — Hôtel 2 Février",
		subtitle = "Hall marbre & conciergerie prestige",
		landmarkId = "hotel_2_fevrier",
		origin = Vector3.new(-300, -280, -300),
		spawnOffset = Vector3.new(0, 3.5, 22),
		exitOffset = Vector3.new(0, 3.5, 29),
		roomSize = Vector3.new(74, 24, 68),
		accentColor = Color3.fromRGB(234, 179, 8),
		hasGarageTerminal = false,
		hasMissionTerminal = true,
	},
	garage_228_atelier = {
		id = "garage_228_atelier",
		name = "Atelier Garage 228 Moto Lab",
		subtitle = "Préparation motos Zem & véhicules VIP",
		landmarkId = "garage_228",
		origin = Vector3.new(0, -280, -300),
		spawnOffset = Vector3.new(0, 3.5, 18),
		exitOffset = Vector3.new(0, 3.5, 24),
		roomSize = Vector3.new(64, 20, 56),
		accentColor = Color3.fromRGB(220, 38, 38),
		hasGarageTerminal = true,
		hasMissionTerminal = true,
	},
	maquis_mono_salle = {
		id = "maquis_mono_salle",
		name = "Maquis Plage du Mono",
		subtitle = "Grillades, musique live & détente",
		landmarkId = "maquis_mono",
		origin = Vector3.new(300, -280, -300),
		spawnOffset = Vector3.new(0, 3.5, 16),
		exitOffset = Vector3.new(0, 3.5, 22),
		roomSize = Vector3.new(58, 18, 52),
		accentColor = Color3.fromRGB(16, 185, 129),
		hasGarageTerminal = false,
		hasMissionTerminal = true,
	},
	grand_marche_hall = {
		id = "grand_marche_hall",
		name = "Hall du Grand Marché Assigamé",
		subtitle = "Pagne Wax, épices & commerce de Lomé",
		landmarkId = "grand_marche",
		origin = Vector3.new(600, -280, -300),
		spawnOffset = Vector3.new(0, 3.5, 20),
		exitOffset = Vector3.new(0, 3.5, 27),
		roomSize = Vector3.new(72, 22, 62),
		accentColor = Color3.fromRGB(245, 158, 11),
		hasGarageTerminal = false,
		hasMissionTerminal = true,
	},
} :: { [string]: InteriorSpec }

function GameCatalog.GetVehicle(vehicleId: string): VehicleSpec?
	return GameCatalog.VEHICLES_BY_ID[vehicleId]
end

function GameCatalog.GetInterior(interiorId: string): InteriorSpec?
	local exact = GameCatalog.INTERIORS[interiorId]
	if exact then
		return exact
	end
	for _, spec in pairs(GameCatalog.INTERIORS) do
		if spec.landmarkId == interiorId then
			return spec
		end
	end
	return nil
end

function GameCatalog.FormatFCFA(amount: number): string
	local rounded = math.floor(amount + 0.5)
	local s = tostring(math.abs(rounded))
	local formatted = string.reverse(s):gsub("(%d%d%d)", "%1 "):reverse():gsub("^ ", "")
	if rounded < 0 then
		return "-" .. formatted .. " F"
	end
	return formatted .. " F"
end

function GameCatalog.ToColor3(c: any, fallback: Color3): Color3
	if type(c) ~= "table" then
		return fallback
	end
	local r = c.r or c[1] or 0
	local g = c.g or c[2] or 0
	local b = c.b or c[3] or 0
	if r > 1 or g > 1 or b > 1 then
		return Color3.fromRGB(math.clamp(math.floor(r), 0, 255), math.clamp(math.floor(g), 0, 255), math.clamp(math.floor(b), 0, 255))
	end
	return Color3.new(math.clamp(r, 0, 1), math.clamp(g, 0, 1), math.clamp(b, 0, 1))
end

return GameCatalog
