import {
  isClimateSourceKind,
  type ProjectClimate,
  type ProjectLocation,
} from "./climate-types.ts";
import { canonicalHorizonProfile } from "./horizon.ts";
import {
  calculateElectricalDesign,
  inverterPowerModel,
  modulePowerModel,
  resolveInverter,
  resolveModule,
  validateElectricalDesign,
  withEquipmentSnapshots,
  type ElectricalConfiguration,
  type Inverter,
  type PvModule,
} from "./electrical.ts";
import {
  normalizeSimulationConfiguration,
  SIMULATION_INPUT_SCHEMA_VERSION,
  SIMULATION_MODEL_VERSION,
  validateSimulationConfiguration,
  type MonthlySimulationResult,
  type SimulationConfiguration,
  type SimulationLoss,
  type SimulationResult,
} from "./simulation.ts";
import {
  nearShadingSceneFingerprint,
  nearShadingSceneForSubarray,
  normalizeNearShadingScene,
  normalizeNearShadingSceneForPlant,
  validateNearShadingScene,
  type NearShadingSceneConfiguration,
} from "./shading.ts";
import {
  BIFACIAL_MODEL_VERSION,
  canonicalPlantConfiguration,
  normalizePlantConfiguration,
  PLANT_CONFIGURATION_SCHEMA_VERSION,
  plantConfigurationFingerprint,
  plantSupportsCurrentNearShadingScene,
  PLANT_MODEL_LIMITATIONS,
  TRACKER_MODEL_VERSION,
  validatePlantConfiguration,
  type PlantConfiguration,
  type PvSubarrayConfiguration,
} from "./plant.ts";
import {
  TRANSPOSITION_MODEL_METADATA,
  TRANSPOSITION_MODEL_VERSION,
  type TranspositionModel,
} from "./transposition.ts";
import {
  calculateAllEconomicScenarios,
  type EconomicConfiguration,
  type EconomicScenarios,
} from "./economic.ts";
import { validateBrazilianSceeConfiguration } from "./brazilian-regulation.ts";
import {
  normalizeEngineeringStudy,
  type EngineeringStudy,
} from "./engineering-lab.ts";
import {
  TERRAIN_MODEL_VERSION,
  terrainFingerprint,
} from "./terrain.ts";
import { GRID_NETWORK_MODEL_VERSION } from "./grid-network.ts";
import {
  buildGridAccessDossier,
  type GridAccessDossier,
} from "./grid-access.ts";
import {
  normalizeProjectEquipmentRegulatoryEvidence,
  type ProjectEquipmentRegulatoryEvidence,
} from "./inmetro-registry.ts";

export const REPORT_SCHEMA_VERSION = 18 as const;
export const REPORT_ENGINE_VERSION = "PVBR Technical Report 1.8";

export type ReportSettings = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  title: string;
  reportNumber: string;
  revision: string;
  issueDate: string;
  preparedBy: string;
  reviewedBy: string;
  company: string;
  executiveSummary: string;
  notes: string;
  language: "pt-BR";
  includeMonthlyResults: boolean;
  includeLossDiagram: boolean;
  includeNearShading: boolean;
  includeWarnings: boolean;
};

export type ReportProjectSnapshot = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  id: string;
  name: string;
  client: string;
  variant: string;
  projectType: string;
  capacityKwp: number | null;
  location: ProjectLocation | null;
  climate: ProjectClimate | null;
  climateWarnings: string[];
  system: ElectricalConfiguration | null;
  plantConfiguration: PlantConfiguration | null;
  plantNeedsReview: boolean;
  simulationConfiguration: SimulationConfiguration | null;
  lossesNeedsReview: boolean;
  sceneConfiguration: NearShadingSceneConfiguration | null;
  sceneNeedsReview: boolean;
  economic: EconomicConfiguration | null;
  engineeringStudy: EngineeringStudy | null;
  equipmentRegulatoryEvidence: ProjectEquipmentRegulatoryEvidence;
  simulation: SimulationResult | null;
};

export type ReportValidationIssue = {
  id: string;
  severity: "error" | "warning";
  category:
    | "project"
    | "result"
    | "climate"
    | "system"
    | "plant"
    | "scene"
    | "balance"
    | "method";
  message: string;
};

export type ReportValidation = {
  status: "ready" | "blocked";
  isReady: boolean;
  issues: ReportValidationIssue[];
  errors: ReportValidationIssue[];
  warnings: ReportValidationIssue[];
};

export type ReportMetricComparison = {
  baseline: number;
  candidate: number;
  delta: number;
  deltaPercent: number | null;
};

export type ReportLossComparison = {
  id: string;
  label: string;
  stage: SimulationLoss["stage"];
  baselinePercentOfReference: number;
  candidatePercentOfReference: number;
  deltaPercentagePoints: number;
  baselineKwhPerKwp: number;
  candidateKwhPerKwp: number;
  deltaKwhPerKwp: number;
};

export type ReportComparisonWarning = {
  id: "comparison-location" | "comparison-climate" | "comparison-result";
  message: string;
};

export type ReportComparison = {
  status: "ready" | "warning" | "blocked";
  basis: "specific-yield-and-relative-losses";
  compatible: boolean;
  baseline: {
    projectId: string;
    name: string;
    variant: string;
    capacityKwp: number | null;
    fingerprint: string;
  };
  candidate: {
    projectId: string;
    name: string;
    variant: string;
    capacityKwp: number | null;
    fingerprint: string;
  };
  compatibility: {
    sameLocation: boolean;
    locationDistanceKm: number | null;
    sameClimate: boolean;
    absoluteEnergyComparable: boolean;
    warnings: ReportComparisonWarning[];
  };
  metrics: {
    annualEnergyKwh: ReportMetricComparison;
    specificYieldKwhKwp: ReportMetricComparison;
    performanceRatioPercent: ReportMetricComparison;
    netLossPercentOfReference: ReportMetricComparison;
  } | null;
  losses: ReportLossComparison[];
};

export type ReportSubarraySummary = {
  id: string;
  label: string;
  orientation: PvSubarrayConfiguration["orientation"];
  bifacial: PvSubarrayConfiguration["bifacial"];
  totalStrings: number;
  inverterCount: number;
  totalModules: number | null;
  dcPowerKwp: number | null;
  acPowerKw: number | null;
  annualAcEnergyBeforePlantLossesKwh: number | null;
  specificYieldBeforePlantLossesKwhKwp: number | null;
  annualFrontPoaKwhM2: number | null;
  annualRearPoaKwhM2: number | null;
  annualBifacialDcGainKwh: number | null;
  minimumTrackerRotationDeg: number | null;
  maximumTrackerRotationDeg: number | null;
  trackerNightStowHours: number;
  trackerWindStowHours: number;
  moduleLayoutHoursApplied: number;
  moduleLayoutSeriesMismatchLossKwh: number;
  moduleLayoutParallelMismatchLossKwh: number;
  moduleLayoutInterconnectLossKwh: number;
};

export type TechnicalReport = {
  schemaVersion: typeof REPORT_SCHEMA_VERSION;
  engineVersion: typeof REPORT_ENGINE_VERSION;
  classification: {
    id: "pre-feasibility";
    label: "Estudo técnico de pré-viabilidade";
    bankable: false;
    disclaimer: string;
  };
  settings: ReportSettings;
  project: ReportProjectSnapshot;
  validation: ReportValidation;
  summary: {
    module: string;
    inverter: string;
    totalModules: number;
    dcPowerKwp: number;
    acPowerKw: number;
    apparentPowerKva: number;
    annualReactiveEnergyKvarh: number;
    peakReactivePowerKvar: number;
    minimumOperatingPowerFactor: number;
    reactivePowerCurtailmentKwh: number;
    annualGridNetworkLossKwh: number;
    minimumGridBusVoltagePu: number;
    maximumGridBusVoltagePu: number;
    maximumGridBranchLoadingPercent: number;
    annualInverterAuxiliaryConsumptionKwh: number;
    dcAcRatio: number;
    annualEnergyKwh: number;
    annualEnergyMwh: number;
    annualConsumptionKwh?: number;
    annualSelfConsumptionKwh?: number;
    annualExportEnergyKwh?: number;
    annualGridImportKwh?: number;
    annualDumpedEnergyKwh?: number;
    annualLossOfLoadKwh?: number;
    lossOfLoadHours?: number;
    lossOfLoadProbabilityPercent?: number;
    annualLoadServedKwh?: number;
    annualBatteryChargeKwh?: number;
    annualBatteryDischargeKwh?: number;
    annualBatteryLossKwh?: number;
    annualBatterySelfDischargeKwh?: number;
    annualBatteryEquivalentFullCycles?: number;
    batteryUsableWindowKwh?: number;
    batteryStateOfHealthPercent?: number;
    annualGeneratorEnergyKwh?: number;
    annualGeneratorFuelInputKwh?: number;
    annualGeneratorDumpedEnergyKwh?: number;
    generatorOperatingHours?: number;
    generatorStartCount?: number;
    annualWaterPumpedM3?: number;
    annualWaterShortageM3?: number;
    annualPumpElectricalEnergyKwh?: number;
    pumpOperatingHours?: number;
    pumpOperatingCurvePointCount?: number;
    pumpOperatingModel?: "manufacturer-hq-efficiency" | "nominal-part-load";
    waterServiceLevelPercent?: number;
    finalWaterTankVolumeM3?: number;
    selfConsumptionPercent?: number;
    solarFractionPercent?: number;
    specificYieldKwhKwp: number;
    performanceRatioPercent: number;
    capacityFactorPercent: number;
    annualGhiKwhM2: number;
    annualPoaKwhM2: number;
    annualPoaAfterNearShadingKwhM2: number;
    nearShadingElectricalLossKwh: number;
    moduleLayoutHoursApplied: number;
    moduleLayoutSeriesMismatchLossKwh: number;
    moduleLayoutParallelMismatchLossKwh: number;
    moduleLayoutInterconnectLossKwh: number;
    fieldCount: number;
    fixedFieldCount: number;
    trackerFieldCount: number;
    dualAxisFieldCount: number;
    bifacialFieldCount: number;
    nearShadingSceneApplicable: boolean;
    batteryUsableCapacityKwh?: number;
  } | null;
  subarrays: ReportSubarraySummary[];
  monthly: MonthlySimulationResult[];
  losses: SimulationLoss[];
  comparison: ReportComparison | null;
  methodLimitations: string[];
  economic?: EconomicScenarios & { configuration: EconomicConfiguration };
  gridAccess: GridAccessDossier;
  engineering: {
    comparisonCount: number;
    lastComparisonVerdict: string | null;
    hourlyParityCount: number;
    lastHourlyParityVerdict: string | null;
    lastHourlyParityCoveragePercent: number | null;
    lastHourlyParityStageCount: number;
    publicParityCaseCount: number;
    publicParityClaimEligibleCount: number;
    lastPublicParityVerdict: string | null;
    lastPublicParityClaimEligible: boolean;
    lastPublicParityEvidenceFingerprint: string | null;
    sensitivityScenarioCount: number;
    optimizationScenarioCount: number;
    optimizationObjective: string | null;
    multiYearCount: number;
    climatePxxSampleCount: number;
    climatePxxEvidenceLevel: string | null;
    climatePxxEvidenceFingerprint: string | null;
    moduleLayoutCount: number;
    protectionStudyCount: number;
  } | null;
  reproducibility: {
    fingerprint: string;
    simulationInputFingerprint: string | null;
    simulationInputDigest: string | null;
    simulationModelVersion: string | null;
    transpositionModel: TranspositionModel | null;
    transpositionModelLabel: string | null;
    transpositionModelVersion: string | null;
    operatingPointModelVersion: string | null;
    moduleLayoutModelVersion: string | null;
    moduleLayoutMode: SimulationResult["moduleLayoutMode"];
    moduleLayoutTopologyFingerprint: string | null;
    inverterPowerModel: string | null;
    /** Composição do ano típico, quando a série é um TMY. */
    tmyComposition: ProjectClimate["tmyComposition"] | null;
    climateQuality: ProjectClimate["quality"] | null;
    climateChecksum: string | null;
    moduleRevisionId: string | null;
    moduleSourceChecksum: string | null;
    inverterRevisionId: string | null;
    inverterSourceChecksum: string | null;
    plantConfigurationFingerprint: string | null;
    nearShadingSceneFingerprint: string | null;
    terrainModelVersion: string | null;
    terrainFingerprint: string | null;
    gridNetworkModelVersion: string | null;
    reportEngineVersion: typeof REPORT_ENGINE_VERSION;
  };
};

export const DEFAULT_REPORT_SETTINGS: ReportSettings = Object.freeze({
  schemaVersion: REPORT_SCHEMA_VERSION,
  title: "Relatório técnico de pré-viabilidade",
  reportNumber: "",
  revision: "R00",
  issueDate: new Date().toISOString().slice(0, 10),
  preparedBy: "",
  reviewedBy: "",
  company: "",
  executiveSummary: "",
  notes: "",
  language: "pt-BR",
  includeMonthlyResults: true,
  includeLossDiagram: true,
  includeNearShading: true,
  includeWarnings: true,
});

const REPORT_DISCLAIMER =
  "Este documento é um estudo técnico de pré-viabilidade produzido pelo PVBR Solar Studio. Não é um relatório bancável, uma garantia de geração nem substitui projeto executivo, inspeção de campo, parecer de acesso, avaliação estrutural ou due diligence independente.";

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringValue(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function numberValue(value: unknown, fallback = Number.NaN) {
  return typeof value === "number" ? value : fallback;
}

function booleanValue(value: unknown, fallback: boolean) {
  return typeof value === "boolean" ? value : fallback;
}

function stringArray(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeLocation(
  value: unknown,
  source: UnknownRecord,
  simulation: SimulationResult | null,
): ProjectLocation | null {
  const raw = isRecord(value) ? value : null;
  const latitude = finiteNumber(raw?.latitude) ?? finiteNumber(simulation?.latitude);
  const longitude =
    finiteNumber(raw?.longitude) ?? finiteNumber(simulation?.longitude);
  if (latitude === null || longitude === null) return null;
  const city = stringValue(raw?.city, stringValue(source.city));
  const state = stringValue(raw?.state, stringValue(source.state));
  const rawSource = stringValue(raw?.source);
  const locationSource: ProjectLocation["source"] = [
    "preset",
    "geocoder",
    "manual",
    "device",
  ].includes(rawSource)
    ? (rawSource as ProjectLocation["source"])
    : "manual";
  return {
    address: stringValue(
      raw?.address,
      [city, state, "Brasil"].filter(Boolean).join(", "),
    ),
    city,
    state,
    latitude,
    longitude,
    altitudeM: finiteNumber(raw?.altitudeM),
    source: locationSource,
  };
}

function normalizeClimate(
  value: unknown,
  simulation: SimulationResult | null,
): ProjectClimate | null {
  const raw = isRecord(value) ? value : null;
  if (!raw && !simulation) return null;
  const rawSource = stringValue(raw?.source, simulation?.climateSource);
  // Derivado da constante única: uma fonte nova não pode cair silenciosamente
  // em "demo" por esquecimento de atualizar esta lista.
  const source: ProjectClimate["source"] = isClimateSourceKind(rawSource)
    ? rawSource
    : "demo";
  return {
    source,
    label: stringValue(raw?.label, simulation?.climateLabel ?? ""),
    year: finiteNumber(raw?.year) ?? simulation?.climateYear,
    checksum: stringValue(
      raw?.checksum,
      simulation?.climateChecksum ?? simulation?.inputFingerprint ?? "",
    ),
    recordCount: finiteNumber(raw?.recordCount) ?? simulation?.recordCount,
    intervalMinutes:
      ([5, 10, 15, 30, 60] as number[]).includes(
        finiteNumber(raw?.intervalMinutes) ?? simulation?.intervalMinutes ?? 60,
      )
        ? ((finiteNumber(raw?.intervalMinutes) ??
            simulation?.intervalMinutes ??
            60) as ProjectClimate["intervalMinutes"])
        : 60,
    annualGhiKwhM2:
      finiteNumber(raw?.annualGhiKwhM2) ?? simulation?.annualGhiKwhM2,
    meanTemperatureC: finiteNumber(raw?.meanTemperatureC) ?? undefined,
    meanWindSpeedMs: finiteNumber(raw?.meanWindSpeedMs) ?? undefined,
    timeStandard:
      raw?.timeStandard === "civil" ||
      raw?.timeStandard === "LST" ||
      raw?.timeStandard === "UTC"
        ? raw.timeStandard
        : simulation?.climateTimeStandard,
    apiVersion: stringValue(raw?.apiVersion) || undefined,
    retrievedAt:
      stringValue(raw?.retrievedAt, simulation?.climateRetrievedAt ?? "") ||
      undefined,
    providerId: stringValue(raw?.providerId) || undefined,
    referenceProviderId:
      stringValue(raw?.referenceProviderId) || undefined,
    stationDistanceKm: finiteNumber(raw?.stationDistanceKm) ?? undefined,
    stationId: stringValue(raw?.stationId) || undefined,
    stationName: stringValue(raw?.stationName) || undefined,
    originalFileName: stringValue(raw?.originalFileName) || undefined,
    variableProvenance: isRecord(raw?.variableProvenance)
      ? (raw.variableProvenance as ProjectClimate["variableProvenance"])
      : undefined,
    tmyComposition:
      source === "tmy" && isRecord(raw?.tmyComposition)
        ? (raw.tmyComposition as ProjectClimate["tmyComposition"])
        : undefined,
    quality: isRecord(raw?.quality)
      ? (raw.quality as ProjectClimate["quality"])
      : undefined,
  };
}

function normalizeElectricalConfiguration(
  value: unknown,
): ElectricalConfiguration | null {
  if (!isRecord(value)) return null;
  const moduleSnapshot = isRecord(value.moduleSnapshot)
    ? (value.moduleSnapshot as unknown as PvModule)
    : undefined;
  const inverterSnapshot = isRecord(value.inverterSnapshot)
    ? (value.inverterSnapshot as unknown as Inverter)
    : undefined;
  return {
    schemaVersion: value.schemaVersion === 5 ? 5 : undefined,
    moduleId: stringValue(value.moduleId),
    inverterId: stringValue(value.inverterId),
    moduleSnapshot,
    inverterSnapshot,
    moduleRevisionId: stringValue(value.moduleRevisionId) || undefined,
    inverterRevisionId: stringValue(value.inverterRevisionId) || undefined,
    modulesPerString: numberValue(value.modulesPerString),
    totalStrings: numberValue(value.totalStrings),
    inverterCount: numberValue(value.inverterCount),
    minimumAmbientTemperatureC: numberValue(
      value.minimumAmbientTemperatureC,
    ),
    minimumCellOperatingTemperatureC: numberValue(
      value.minimumCellOperatingTemperatureC,
    ),
    maximumCellTemperatureC: numberValue(value.maximumCellTemperatureC),
    shortCircuitSafetyFactor: numberValue(value.shortCircuitSafetyFactor),
    systemType:
      value.systemType === "on-grid" ||
      value.systemType === "off-grid" ||
      value.systemType === "hybrid" ||
      value.systemType === "pumping"
        ? value.systemType
        : undefined,
    powerFactor: finiteNumber(value.powerFactor) ?? undefined,
    gridVoltageV: finiteNumber(value.gridVoltageV) ?? undefined,
    gridPhaseCount:
      value.gridPhaseCount === 1 || value.gridPhaseCount === 3
        ? value.gridPhaseCount
        : undefined,
    gridNetwork: isRecord(value.gridNetwork)
      ? (value.gridNetwork as ElectricalConfiguration["gridNetwork"])
      : undefined,
  };
}

function resultFrom(value: unknown): SimulationResult | null {
  return isRecord(value) ? (value as unknown as SimulationResult) : null;
}

function normalizeReportPlantConfiguration(
  value: unknown,
  system: ElectricalConfiguration | null,
  configuration: SimulationConfiguration | null,
): PlantConfiguration | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.subarrays) ||
    value.subarrays.length === 0 ||
    !system
  ) {
    return null;
  }
  const normalized = normalizePlantConfiguration(
    value as Partial<PlantConfiguration>,
    system,
    configuration?.tiltDeg,
    configuration?.azimuthDeg,
    configuration?.albedo,
  );
  return {
    ...normalized,
    subarrays: normalized.subarrays.map((subarray) => {
      try {
        return {
          ...subarray,
          electrical: withEquipmentSnapshots(
            subarray.electrical,
            resolveModule(subarray.electrical),
            resolveInverter(subarray.electrical),
          ),
        };
      } catch {
        return subarray;
      }
    }),
  };
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (!isRecord(value)) {
    if (typeof value === "number" && !Number.isFinite(value)) return null;
    return value;
  }
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalValue(entry)]),
  );
}

function stableStringify(value: unknown) {
  return JSON.stringify(canonicalValue(value));
}

function approximatelyEqual(
  first: number,
  second: number,
  absoluteTolerance = 0.01,
  relativeTolerance = 1e-6,
) {
  return (
    Number.isFinite(first) &&
    Number.isFinite(second) &&
    Math.abs(first - second) <=
      Math.max(absoluteTolerance, Math.max(Math.abs(first), Math.abs(second)) * relativeTolerance)
  );
}

function electricalCalculationFor(system: ElectricalConfiguration | null) {
  if (!system) return null;
  try {
    resolveModule(system);
    resolveInverter(system);
    return calculateElectricalDesign(system);
  } catch {
    return null;
  }
}

function reportSupportsCurrentNearShadingScene(
  configuration: PlantConfiguration,
) {
  return plantSupportsCurrentNearShadingScene(configuration);
}

function fnv1a(value: string, seed: number) {
  let hash = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function deterministicFingerprint(value: unknown) {
  const serialized = stableStringify(value);
  return `pvbr-report-${fnv1a(serialized, 0x811c9dc5)}${fnv1a(serialized, 0x9e3779b9)}`;
}

export function normalizeReportSettings(input?: unknown): ReportSettings {
  const raw = isRecord(input) ? input : {};
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    title: stringValue(
      raw.title ?? raw.reportTitle,
      DEFAULT_REPORT_SETTINGS.title,
    ).slice(0, 90),
    reportNumber: stringValue(raw.reportNumber ?? raw.documentNumber).slice(
      0,
      40,
    ),
    revision: stringValue(raw.revision, DEFAULT_REPORT_SETTINGS.revision).slice(
      0,
      12,
    ),
    issueDate: stringValue(
      raw.issueDate,
      DEFAULT_REPORT_SETTINGS.issueDate,
    ).slice(0, 10),
    preparedBy: stringValue(raw.preparedBy ?? raw.author).slice(0, 80),
    reviewedBy: stringValue(raw.reviewedBy ?? raw.reviewer).slice(0, 80),
    company: stringValue(raw.company ?? raw.organization).slice(0, 80),
    executiveSummary: stringValue(
      raw.executiveSummary ?? raw.summary,
    ).slice(0, 600),
    notes: stringValue(raw.notes ?? raw.observations).slice(0, 800),
    language: "pt-BR",
    includeMonthlyResults: booleanValue(
      raw.includeMonthlyResults ?? raw.showMonthly,
      DEFAULT_REPORT_SETTINGS.includeMonthlyResults,
    ),
    includeLossDiagram: booleanValue(
      raw.includeLossDiagram ?? raw.showLosses,
      DEFAULT_REPORT_SETTINGS.includeLossDiagram,
    ),
    includeNearShading: booleanValue(
      raw.includeNearShading ?? raw.showNearShading,
      DEFAULT_REPORT_SETTINGS.includeNearShading,
    ),
    includeWarnings: booleanValue(
      raw.includeWarnings ?? raw.showWarnings,
      DEFAULT_REPORT_SETTINGS.includeWarnings,
    ),
  };
}

export function normalizeReportProjectSnapshot(
  input: unknown,
): ReportProjectSnapshot {
  const raw = isRecord(input) ? input : {};
  const simulation = resultFrom(raw.simulation ?? raw.result);
  const system = normalizeElectricalConfiguration(
    raw.system ?? raw.electricalConfiguration,
  );
  const location = normalizeLocation(raw.location, raw, simulation);
  const climate = normalizeClimate(raw.climate, simulation);
  const rawSimulationConfiguration =
    raw.simulationConfiguration ?? raw.configuration ?? simulation?.configuration;
  const simulationConfiguration = isRecord(rawSimulationConfiguration)
    ? normalizeSimulationConfiguration(
        rawSimulationConfiguration as Partial<SimulationConfiguration>,
        location?.latitude ?? simulation?.latitude,
      )
    : null;
  const rawPlant =
    raw.plantConfiguration ?? raw.plant ?? simulation?.plantConfiguration;
  const plantSchemaNeedsReview = Boolean(
    isRecord(rawPlant) &&
      rawPlant.schemaVersion !== PLANT_CONFIGURATION_SCHEMA_VERSION,
  );
  const plantConfiguration = normalizeReportPlantConfiguration(
    rawPlant,
    system,
    simulationConfiguration,
  );
  const rawScene = raw.sceneConfiguration ?? raw.scene ?? simulation?.sceneConfiguration;
  const hasKnownEquipment = Boolean(electricalCalculationFor(system));
  const sceneSubarray =
    plantConfiguration &&
    reportSupportsCurrentNearShadingScene(plantConfiguration)
      ? plantConfiguration.subarrays[0]
      : null;
  const sceneTiltDeg =
    sceneSubarray?.orientation.kind === "fixed"
      ? sceneSubarray.orientation.tiltDeg
      : simulationConfiguration?.tiltDeg;
  const sceneAzimuthDeg =
    sceneSubarray?.orientation.kind === "fixed"
      ? sceneSubarray.orientation.azimuthDeg
      : simulationConfiguration?.azimuthDeg;
  const sceneConfiguration =
    isRecord(rawScene) && system && simulationConfiguration && hasKnownEquipment
      ? plantConfiguration
        ? normalizeNearShadingSceneForPlant(
            rawScene as NearShadingSceneConfiguration,
            plantConfiguration,
            sceneSubarray?.electrical ?? system,
            sceneTiltDeg ?? simulationConfiguration.tiltDeg,
            sceneAzimuthDeg ?? simulationConfiguration.azimuthDeg,
          )
        : normalizeNearShadingScene(
            rawScene as NearShadingSceneConfiguration,
            system,
            sceneTiltDeg ?? simulationConfiguration.tiltDeg,
            sceneAzimuthDeg ?? simulationConfiguration.azimuthDeg,
          )
      : isRecord(rawScene)
        ? (rawScene as NearShadingSceneConfiguration)
        : null;
  const calculatedCapacity = electricalCalculationFor(system)?.dcPowerKw ?? null;

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    id: stringValue(raw.id, "projeto-sem-id"),
    name: stringValue(raw.name, "Projeto sem nome"),
    client: stringValue(raw.client, "Cliente não informado"),
    variant: stringValue(raw.variant, "Sistema base"),
    projectType: stringValue(raw.projectType ?? raw.type, "Não informado"),
    capacityKwp: finiteNumber(raw.capacityKwp) ?? calculatedCapacity,
    location,
    climate,
    climateWarnings: stringArray(raw.climateWarnings),
    system,
    plantConfiguration,
    plantNeedsReview:
      booleanValue(raw.plantNeedsReview, false) || plantSchemaNeedsReview,
    simulationConfiguration,
    lossesNeedsReview: booleanValue(raw.lossesNeedsReview, false),
    sceneConfiguration,
    sceneNeedsReview: booleanValue(raw.sceneNeedsReview, false),
    economic: isRecord(raw.economic)
      ? (raw.economic as unknown as EconomicConfiguration)
      : null,
    engineeringStudy: isRecord(raw.engineeringStudy)
      ? normalizeEngineeringStudy(raw.engineeringStudy as unknown as EngineeringStudy)
      : null,
    equipmentRegulatoryEvidence:
      normalizeProjectEquipmentRegulatoryEvidence(raw.equipmentRegulatoryEvidence),
    simulation,
  };
}

function addIssue(
  issues: ReportValidationIssue[],
  issue: ReportValidationIssue,
) {
  if (!issues.some((item) => item.id === issue.id)) issues.push(issue);
}

function addRequiredProjectIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  if (!snapshot.location) {
    addIssue(issues, {
      id: "location-missing",
      severity: "error",
      category: "project",
      message: "Defina uma localização válida antes de emitir o relatório.",
    });
  } else if (
    Math.abs(snapshot.location.latitude) > 90 ||
    Math.abs(snapshot.location.longitude) > 180
  ) {
    addIssue(issues, {
      id: "location-invalid",
      severity: "error",
      category: "project",
      message: "As coordenadas do projeto estão fora dos limites geográficos.",
    });
  }
  if (!snapshot.client || snapshot.client === "Cliente não informado") {
    addIssue(issues, {
      id: "client-missing",
      severity: "warning",
      category: "project",
      message: "O cliente não foi informado no cabeçalho do estudo.",
    });
  }
}

function addClimateIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  const { climate, simulation } = snapshot;
  if (!climate) {
    addIssue(issues, {
      id: "climate-missing",
      severity: "error",
      category: "climate",
      message: "Associe uma série climática ao projeto.",
    });
    return;
  }
  if (!climate.checksum) {
    addIssue(issues, {
      id: "climate-checksum-missing",
      severity: "error",
      category: "climate",
      message: "A série climática não possui checksum para rastreabilidade.",
    });
  }
  const climateIntervalMinutes = climate.intervalMinutes ?? 60;
  if (
    climate.recordCount !== undefined &&
    Math.abs(
      climate.recordCount * (climateIntervalMinutes / 60) - 8760,
    ) > 1e-9
  ) {
    addIssue(issues, {
      id: "climate-record-count",
      severity: "error",
      category: "climate",
      message: `A série climática possui ${climate.recordCount.toLocaleString("pt-BR")} registros de ${climateIntervalMinutes} min; o relatório exige cobertura anual de 8.760 horas.`,
    });
  }
  if (climate.source === "demo") {
    addIssue(issues, {
      id: "climate-demonstration",
      severity: "warning",
      category: "climate",
      message:
        "A série climática é demonstrativa e serve somente à pré-viabilidade; substitua-a por uma fonte rastreável antes de decisões de investimento.",
    });
  }
  if (
    simulation &&
    climate.checksum &&
    climate.checksum !== simulation.climateChecksum
  ) {
    addIssue(issues, {
      id: "simulation-stale-climate",
      severity: "error",
      category: "result",
      message:
        "O resultado foi calculado com outra série climática. Execute novamente a simulação.",
    });
  }
  if (
    simulation &&
    (climate.source !== simulation.climateSource ||
      (climate.year !== undefined && climate.year !== simulation.climateYear) ||
      (climate.timeStandard !== undefined &&
        climate.timeStandard !== (simulation.climateTimeStandard ?? "civil")) ||
      (climate.recordCount !== undefined &&
        climate.recordCount !== simulation.recordCount) ||
      (climate.intervalMinutes ?? 60) !==
        (simulation.intervalMinutes ?? 60) ||
      (climate.annualGhiKwhM2 !== undefined &&
        !approximatelyEqual(
          climate.annualGhiKwhM2,
          simulation.annualGhiKwhM2,
          0.01,
        )))
  ) {
    addIssue(issues, {
      id: "simulation-stale-climate-metadata",
      severity: "error",
      category: "climate",
      message:
        "Fonte, ano, padrão temporal ou totais climáticos diferem do resultado armazenado.",
    });
  }
  for (const [index, warning] of snapshot.climateWarnings.entries()) {
    addIssue(issues, {
      id: `climate-source-warning-${index}`,
      severity: "warning",
      category: "climate",
      message: warning,
    });
  }
}

function addSystemIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  if (!snapshot.system) {
    addIssue(issues, {
      id: "system-missing",
      severity: "error",
      category: "system",
      message: "Conclua o dimensionamento elétrico do sistema.",
    });
    return;
  }
  let moduleExists = true;
  let inverterExists = true;
  try {
    resolveModule(snapshot.system);
  } catch {
    moduleExists = false;
  }
  try {
    resolveInverter(snapshot.system);
  } catch {
    inverterExists = false;
  }
  if (!moduleExists) {
    addIssue(issues, {
      id: "module-catalog-missing",
      severity: "error",
      category: "system",
      message: "O módulo do projeto não existe no catálogo desta versão.",
    });
  }
  if (!inverterExists) {
    addIssue(issues, {
      id: "inverter-catalog-missing",
      severity: "error",
      category: "system",
      message: "O inversor do projeto não existe no catálogo desta versão.",
    });
  }
  if (!moduleExists || !inverterExists) return;
  for (const validation of validateElectricalDesign(snapshot.system)) {
    if (validation.severity === "ok") continue;
    addIssue(issues, {
      id: `system-${validation.id}`,
      severity: validation.severity,
      category: "system",
      message: `${validation.title}: ${validation.detail}`,
    });
  }
  const calculatedCapacity = electricalCalculationFor(snapshot.system)?.dcPowerKw;
  if (calculatedCapacity === undefined) return;
  if (
    snapshot.capacityKwp !== null &&
    Math.abs(snapshot.capacityKwp - calculatedCapacity) >
      Math.max(0.01, calculatedCapacity * 0.001)
  ) {
    addIssue(issues, {
      id: "project-capacity-stale",
      severity: "error",
      category: "system",
      message:
        "A potência exibida no projeto difere da potência calculada pelo arranjo elétrico. Revise o sistema antes de emitir o relatório.",
    });
  }
}

function addPlantIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  const plant = snapshot.plantConfiguration;
  if (!plant) {
    addIssue(issues, {
      id: "plant-configuration-missing",
      severity: "error",
      category: "plant",
      message:
        "O projeto ou resultado é anterior à configuração de campos FV. Revise os campos e execute novamente a simulação.",
    });
    return;
  }
  for (const validation of validatePlantConfiguration(
    plant,
    snapshot.system ?? undefined,
  )) {
    addIssue(issues, {
      id: `plant-${validation.subarrayId ?? "global"}-${validation.id}`,
      severity: validation.severity,
      category: "plant",
      message: validation.message,
    });
  }
  if (snapshot.plantNeedsReview) {
    addIssue(issues, {
      id: "plant-needs-review",
      severity: "error",
      category: "plant",
      message:
        "A configuração de campos FV foi migrada ou alterada e ainda precisa ser revisada.",
    });
  }
}

function addConfigurationAndSceneIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  if (!snapshot.simulationConfiguration) {
    addIssue(issues, {
      id: "losses-missing",
      severity: "error",
      category: "result",
      message: "Conclua as premissas de perdas e horizonte.",
    });
  } else {
    for (const validation of validateSimulationConfiguration(
      snapshot.simulationConfiguration,
    )) {
      addIssue(issues, {
        id: `configuration-${validation.id}`,
        severity: validation.severity,
        category: "result",
        message: validation.message,
      });
    }
  }
  if (snapshot.lossesNeedsReview) {
    addIssue(issues, {
      id: "simulation-stale-losses",
      severity: "error",
      category: "result",
      message:
        "As premissas de perdas ou horizonte foram alteradas depois da última simulação.",
    });
  }
  const currentSceneApplies = snapshot.plantConfiguration
    ? reportSupportsCurrentNearShadingScene(snapshot.plantConfiguration)
    : true;
  if (!snapshot.sceneConfiguration && currentSceneApplies) {
    addIssue(issues, {
      id: "scene-missing",
      severity: "error",
      category: "scene",
      message: "Confirme a cena de sombreamento próximo.",
    });
  } else if (snapshot.sceneConfiguration && currentSceneApplies) {
    const sceneTargets = snapshot.plantConfiguration
      ? snapshot.plantConfiguration.subarrays.map((subarray) => ({
          subarray,
          scene: nearShadingSceneForSubarray(
            snapshot.sceneConfiguration!,
            subarray.id,
          ),
        }))
      : [
          {
            subarray: null,
            scene: snapshot.sceneConfiguration,
          },
        ];
    for (const target of sceneTargets) {
      if (!target.scene) {
        addIssue(issues, {
          id: `scene-field-${target.subarray?.id ?? "primary"}`,
          severity: "error",
          category: "scene",
          message: `${target.subarray?.label ?? "Campo FV"}: campo sem vínculo na cena.`,
        });
        continue;
      }
      for (const validation of validateNearShadingScene(
        target.scene,
        target.subarray?.electrical ??
          (electricalCalculationFor(snapshot.system)
            ? snapshot.system ?? undefined
            : undefined),
      )) {
        addIssue(issues, {
          id: `scene-${target.subarray?.id ?? "primary"}-${validation.id}`,
          severity: validation.severity,
          category: "scene",
          message: validation.message,
        });
      }
    }
  }
  if (snapshot.sceneNeedsReview && currentSceneApplies) {
    addIssue(issues, {
      id: "simulation-stale-scene",
      severity: "error",
      category: "scene",
      message: "A cena precisa ser confirmada e simulada novamente.",
    });
  }
}

function addSimulationResultIssues(
  snapshot: ReportProjectSnapshot,
  issues: ReportValidationIssue[],
) {
  const result = snapshot.simulation;
  if (!result) {
    addIssue(issues, {
      id: "simulation-missing",
      severity: "error",
      category: "result",
      message: "Execute a simulação anual antes de emitir o relatório.",
    });
    return;
  }
  if (result.modelVersion !== SIMULATION_MODEL_VERSION) {
    addIssue(issues, {
      id: "simulation-model-stale",
      severity: "error",
      category: "result",
      message: `O resultado usa ${result.modelVersion}; recalcule com ${SIMULATION_MODEL_VERSION}.`,
    });
  }
  if (result.transpositionModelVersion !== TRANSPOSITION_MODEL_VERSION) {
    addIssue(issues, {
      id: "simulation-transposition-model-stale",
      severity: "error",
      category: "result",
      message:
        "A versão do modelo de transposição não corresponde ao motor atual. Execute novamente a simulação.",
    });
  }
  const resultPlant = normalizeReportPlantConfiguration(
    (result as unknown as UnknownRecord).plantConfiguration,
    snapshot.system,
    snapshot.simulationConfiguration ?? result.configuration,
  );
  if (!resultPlant) {
    addIssue(issues, {
      id: "simulation-plant-missing",
      severity: "error",
      category: "plant",
      message:
        "Este resultado é legado e não registra os campos FV usados no cálculo. Execute novamente a simulação.",
    });
  } else if (
    snapshot.plantConfiguration &&
    plantConfigurationFingerprint(resultPlant) !==
      plantConfigurationFingerprint(snapshot.plantConfiguration)
  ) {
    addIssue(issues, {
      id: "simulation-stale-plant",
      severity: "error",
      category: "plant",
      message:
        "Os campos FV atuais diferem daqueles usados na simulação. Execute novamente o cálculo.",
    });
  }
  if (snapshot.plantConfiguration) {
    const hasTracker = snapshot.plantConfiguration.subarrays.some(
      (subarray) => subarray.orientation.kind !== "fixed",
    );
    const hasBifacial = snapshot.plantConfiguration.subarrays.some(
      (subarray) => subarray.bifacial.enabled,
    );
    if (
      (hasTracker && result.trackerModelVersion !== TRACKER_MODEL_VERSION) ||
      (!hasTracker && result.trackerModelVersion !== null)
    ) {
      addIssue(issues, {
        id: "simulation-tracker-model-stale",
        severity: "error",
        category: "plant",
        message:
          "A versão do modelo de tracker não corresponde à configuração atual dos campos.",
      });
    }
    if (
      (hasBifacial && result.bifacialModelVersion !== BIFACIAL_MODEL_VERSION) ||
      (!hasBifacial && result.bifacialModelVersion !== null)
    ) {
      addIssue(issues, {
        id: "simulation-bifacial-model-stale",
        severity: "error",
        category: "plant",
        message:
          "A versão do modelo bifacial não corresponde à configuração atual dos campos.",
      });
    }
  }
  const recordedSubarrays = Array.isArray(
    (result as unknown as UnknownRecord).subarrays,
  )
    ? result.subarrays
    : [];
  if (
    !resultPlant ||
    recordedSubarrays.length !== resultPlant.subarrays.length ||
    resultPlant.subarrays.some(
      (subarray) =>
        !recordedSubarrays.some((recorded) => recorded.id === subarray.id),
    )
  ) {
    addIssue(issues, {
      id: "simulation-subarrays-missing",
      severity: "error",
      category: "plant",
      message:
        "O resultado não contém métricas completas e identificáveis para todos os campos FV.",
    });
  } else {
    for (const subarray of resultPlant.subarrays) {
      const recorded = recordedSubarrays.find((item) => item.id === subarray.id);
      const electrical = electricalCalculationFor(subarray.electrical);
      const values = recorded
        ? [
            recorded.totalModules,
            recorded.dcPowerKw,
            recorded.acPowerKw,
            recorded.annualAcEnergyBeforePlantLossesKwh,
            recorded.annualDcEnergyAfterWiringKwh,
            recorded.annualFrontPoaKwhM2,
            recorded.annualRearPoaKwhM2,
            recorded.annualBifacialContributionKwhM2,
            recorded.annualBifacialDcGainKwh,
            recorded.peakAcPowerKw,
          ]
        : [];
      if (
        !recorded ||
        !electrical ||
        recorded.orientationKind !== subarray.orientation.kind ||
        recorded.moduleId !== subarray.electrical.moduleId ||
        recorded.inverterId !== subarray.electrical.inverterId ||
        !approximatelyEqual(recorded.totalModules, electrical.totalModules) ||
        !approximatelyEqual(recorded.dcPowerKw, electrical.dcPowerKw) ||
        !approximatelyEqual(recorded.acPowerKw, electrical.acPowerKw) ||
        values.some((value) => !Number.isFinite(value) || value < 0)
      ) {
        addIssue(issues, {
          id: `simulation-subarray-invalid-${subarray.id}`,
          severity: "error",
          category: "plant",
          message: `${subarray.label}: as métricas do campo não reconciliam sua configuração elétrica e geométrica.`,
        });
      }
    }
  }
  if (!result.inputFingerprint) {
    addIssue(issues, {
      id: "simulation-fingerprint-missing",
      severity: "error",
      category: "result",
      message: "O resultado não possui fingerprint de entrada para auditoria.",
    });
  } else {
    let recordedInput: UnknownRecord | null = null;
    try {
      const parsed = JSON.parse(result.inputFingerprint) as unknown;
      recordedInput = isRecord(parsed) ? parsed : null;
    } catch {
      recordedInput = null;
    }
    if (!recordedInput) {
      addIssue(issues, {
        id: "simulation-fingerprint-invalid",
        severity: "error",
        category: "result",
        message: "O fingerprint de entrada da simulação está corrompido ou ilegível.",
      });
    } else {
      const recordedClimate = isRecord(recordedInput.climate)
        ? recordedInput.climate
        : null;
      const locationMatches = Boolean(
        snapshot.location &&
          recordedClimate &&
          finiteNumber(recordedClimate.latitude) !== null &&
          finiteNumber(recordedClimate.longitude) !== null &&
          Math.abs(
            snapshot.location.latitude -
              (finiteNumber(recordedClimate.latitude) as number),
          ) <= 0.000001 &&
          Math.abs(
            snapshot.location.longitude -
              (finiteNumber(recordedClimate.longitude) as number),
          ) <= 0.000001 &&
          Math.abs(snapshot.location.latitude - result.latitude) <= 0.000001 &&
          Math.abs(snapshot.location.longitude - result.longitude) <= 0.000001,
      );
      const climateMatches = Boolean(
        snapshot.climate &&
          recordedClimate &&
          stringValue(recordedClimate.source) === snapshot.climate.source &&
          stringValue(recordedClimate.source) === result.climateSource &&
          stringValue(recordedClimate.checksum) === snapshot.climate.checksum &&
          stringValue(recordedClimate.checksum) === result.climateChecksum &&
          finiteNumber(recordedClimate.records) === result.recordCount &&
          (finiteNumber(recordedClimate.intervalMinutes) ?? 60) ===
            (result.intervalMinutes ?? 60) &&
          finiteNumber(recordedClimate.timeZone) === result.timeZone &&
          stringValue(recordedClimate.timeStandard) ===
            (result.climateTimeStandard ?? "civil") &&
          (snapshot.climate.timeStandard === undefined ||
            stringValue(recordedClimate.timeStandard) ===
              snapshot.climate.timeStandard),
      );
      if (
        finiteNumber(recordedInput.schemaVersion) !==
          SIMULATION_INPUT_SCHEMA_VERSION ||
        stringValue(recordedInput.model) !== SIMULATION_MODEL_VERSION ||
        !locationMatches ||
        !climateMatches
      ) {
        addIssue(issues, {
          id: "simulation-fingerprint-climate",
          severity: "error",
          category: "result",
          message:
            "Local, clima ou versão do motor diferem do snapshot registrado na simulação.",
        });
      }
      if (snapshot.system) {
        let moduleSpec: PvModule | null = null;
        let inverter: Inverter | null = null;
        try {
          moduleSpec = resolveModule(snapshot.system);
          inverter = resolveInverter(snapshot.system);
        } catch {
          moduleSpec = null;
          inverter = null;
        }
        if (!moduleSpec || !inverter) {
          addIssue(issues, {
            id: "simulation-fingerprint-catalog",
            severity: "error",
            category: "system",
            message:
              "As especificações de catálogo usadas na simulação não estão disponíveis.",
          });
        } else {
          const expectedElectricalConfiguration = withEquipmentSnapshots(
            snapshot.system,
            moduleSpec,
            inverter,
          );
          if (
            stableStringify(recordedInput.electricalConfiguration) !==
            stableStringify(expectedElectricalConfiguration)
          ) {
            addIssue(issues, {
              id: "simulation-fingerprint-system",
              severity: "error",
              category: "system",
              message:
                "O arranjo elétrico atual difere do snapshot registrado na simulação.",
            });
          }
          const recordedEquipment = isRecord(recordedInput.equipment)
            ? recordedInput.equipment
            : null;
          const expectedEquipment = {
            moduleRevisionId:
              expectedElectricalConfiguration.moduleRevisionId,
            inverterRevisionId:
              expectedElectricalConfiguration.inverterRevisionId,
            modulePowerModel: modulePowerModel(moduleSpec),
            inverterPowerModel: inverterPowerModel(inverter),
          };
          if (
            stableStringify(recordedInput.module) !==
              stableStringify(moduleSpec) ||
            stableStringify(recordedInput.inverter) !==
              stableStringify(inverter) ||
            stableStringify(recordedEquipment) !==
              stableStringify(expectedEquipment)
          ) {
            addIssue(issues, {
              id: "simulation-fingerprint-catalog",
              severity: "error",
              category: "system",
              message:
                "As especificações de catálogo ou suas revisões diferem daquelas usadas na simulação.",
            });
          }
        }
      }
      if (snapshot.simulationConfiguration) {
        const normalizedConfiguration = normalizeSimulationConfiguration(
          snapshot.simulationConfiguration,
          snapshot.location?.latitude,
        );
        const expectedConfiguration = {
          ...normalizedConfiguration,
          horizonProfile: canonicalHorizonProfile(
            normalizedConfiguration.horizonProfile,
          ),
          soilingPercent: undefined,
          wiringPercent: undefined,
        };
        if (
          stableStringify(recordedInput.configuration) !==
          stableStringify(expectedConfiguration)
        ) {
          addIssue(issues, {
            id: "simulation-fingerprint-configuration",
            severity: "error",
            category: "result",
            message:
              "As premissas atuais diferem do snapshot registrado na simulação.",
          });
        }
      }
      if (
        snapshot.plantConfiguration &&
        stableStringify(recordedInput.plantConfiguration) !==
          stableStringify(
            canonicalPlantConfiguration(snapshot.plantConfiguration),
          )
      ) {
        addIssue(issues, {
          id: "simulation-fingerprint-plant",
          severity: "error",
          category: "plant",
          message:
            "Os campos FV atuais diferem do snapshot registrado na simulação.",
        });
      }
      const currentSceneApplies = snapshot.plantConfiguration
        ? reportSupportsCurrentNearShadingScene(snapshot.plantConfiguration)
        : true;
      const expectedSceneFingerprint = currentSceneApplies
        ? snapshot.sceneConfiguration
          ? nearShadingSceneFingerprint(snapshot.sceneConfiguration)
          : ""
        : "not-applicable:plant-row-model";
      if (
        expectedSceneFingerprint &&
        stringValue(recordedInput.nearShadingScene) !==
          expectedSceneFingerprint
      ) {
        addIssue(issues, {
          id: "simulation-fingerprint-scene",
          severity: "error",
          category: "scene",
          message:
            "A cena atual difere do snapshot registrado na simulação.",
        });
      }
    }
  }
  if (
    Math.abs(
      result.recordCount * ((result.intervalMinutes ?? 60) / 60) - 8760,
    ) > 1e-9
  ) {
    addIssue(issues, {
      id: "simulation-record-count",
      severity: "error",
      category: "result",
      message: `A simulação contém ${result.recordCount.toLocaleString("pt-BR")} passos de ${result.intervalMinutes ?? 60} min; o relatório anual exige cobertura de 8.760 horas.`,
    });
  }
  if (!Array.isArray(result.monthly) || result.monthly.length !== 12) {
    addIssue(issues, {
      id: "simulation-month-count",
      severity: "error",
      category: "result",
      message: "O resultado não contém os doze totais mensais esperados.",
    });
  }
  const coreValues = [
    result.annualEnergyKwh,
    result.annualEnergyMwh,
    result.specificYieldKwhKwp,
    result.performanceRatioPercent,
    result.annualGhiKwhM2,
  ];
  if (coreValues.some((value) => !Number.isFinite(value) || value < 0)) {
    addIssue(issues, {
      id: "simulation-values-invalid",
      severity: "error",
      category: "result",
      message: "O resultado contém indicadores energéticos inválidos.",
    });
  }
  const monthlyValuesValid =
    Array.isArray(result.monthly) &&
    result.monthly.length === 12 &&
    result.monthly.every(
      (month, index) =>
        month.month === index + 1 &&
        [
          month.energyKwh,
          month.ghiKwhM2,
          month.poaKwhM2,
          month.poaAfterHorizonKwhM2,
          month.poaAfterNearShadingKwhM2,
          month.effectivePoaKwhM2,
          month.gridImportKwh,
          month.netGridEnergyKwh,
          month.performanceRatioPercent,
        ].every(Number.isFinite) &&
        month.ghiKwhM2 >= 0 &&
        month.poaKwhM2 >= 0 &&
        month.gridImportKwh >= 0 &&
        month.energyKwh >= 0,
    );
  if (!monthlyValuesValid) {
    addIssue(issues, {
      id: "simulation-monthly-values",
      severity: "error",
      category: "result",
      message:
        "Os resultados mensais contêm índices, valores ou saldos internos inconsistentes.",
    });
  } else {
    const sum = (field: keyof MonthlySimulationResult) =>
      result.monthly.reduce((total, month) => total + Number(month[field]), 0);
    const monthlyConsistent =
      approximatelyEqual(sum("energyKwh"), result.annualEnergyKwh) &&
      approximatelyEqual(sum("netGridEnergyKwh"), result.annualNetGridEnergyKwh) &&
      approximatelyEqual(sum("gridImportKwh"), result.annualGridImportKwh) &&
      approximatelyEqual(sum("exportKwh"), result.annualExportEnergyKwh) &&
      approximatelyEqual(sum("consumptionKwh"), result.annualConsumptionKwh) &&
      approximatelyEqual(sum("batteryChargeKwh"), result.annualBatteryChargeKwh) &&
      approximatelyEqual(sum("batteryDischargeKwh"), result.annualBatteryDischargeKwh) &&
      approximatelyEqual(sum("dumpedEnergyKwh"), result.annualDumpedEnergyKwh) &&
      approximatelyEqual(sum("lossOfLoadKwh"), result.annualLossOfLoadKwh) &&
      approximatelyEqual(sum("ghiKwhM2"), result.annualGhiKwhM2) &&
      approximatelyEqual(sum("poaKwhM2"), result.annualPoaKwhM2) &&
      approximatelyEqual(
        sum("poaAfterHorizonKwhM2"),
        result.annualPoaAfterHorizonKwhM2,
      ) &&
      approximatelyEqual(
        sum("poaAfterNearShadingKwhM2"),
        result.annualPoaAfterNearShadingKwhM2,
      ) &&
      approximatelyEqual(
        sum("effectivePoaKwhM2"),
        result.annualEffectivePoaKwhM2,
      );
    if (!monthlyConsistent) {
      addIssue(issues, {
        id: "simulation-monthly-balance",
        severity: "error",
        category: "balance",
        message:
          "A soma dos doze meses não reconcilia os totais anuais da simulação.",
      });
    }
  }
  if (
    !approximatelyEqual(result.annualEnergyMwh * 1000, result.annualEnergyKwh) ||
    !approximatelyEqual(
      result.annualExportEnergyKwh - result.annualGridImportKwh,
      result.annualNetGridEnergyKwh,
    ) ||
    !approximatelyEqual(result.annualPvGenerationKwh, result.annualEnergyKwh) ||
    !approximatelyEqual(
      result.annualSelfConsumptionKwh,
      Math.max(
        0,
        result.annualPvGenerationKwh -
          result.annualExportEnergyKwh -
          result.annualDumpedEnergyKwh,
      ),
    ) ||
    !approximatelyEqual(
      result.annualLoadServedKwh,
      Math.max(0, result.annualConsumptionKwh - result.annualLossOfLoadKwh),
    )
  ) {
    addIssue(issues, {
      id: "simulation-annual-balance",
      severity: "error",
      category: "balance",
      message:
        "Os totais anuais em kWh, MWh, exportação, importação e saldo líquido não reconciliam.",
    });
  }
  if (
    snapshot.simulationConfiguration &&
    stableStringify(
      normalizeSimulationConfiguration(
        snapshot.simulationConfiguration,
        snapshot.location?.latitude,
      ),
    ) !==
      stableStringify(
        normalizeSimulationConfiguration(
          result.configuration,
          snapshot.location?.latitude,
        ),
      )
  ) {
    addIssue(issues, {
      id: "simulation-stale-configuration",
      severity: "error",
      category: "result",
      message: "A configuração armazenada difere daquela usada na simulação.",
    });
  }
  if (
    snapshot.sceneConfiguration &&
    (!snapshot.plantConfiguration ||
      reportSupportsCurrentNearShadingScene(snapshot.plantConfiguration)) &&
    result.nearShadingSceneFingerprint !==
      nearShadingSceneFingerprint(snapshot.sceneConfiguration)
  ) {
    addIssue(issues, {
      id: "simulation-stale-scene-fingerprint",
      severity: "error",
      category: "scene",
      message: "A cena atual difere daquela usada na simulação.",
    });
  }
  if (snapshot.system) {
    const electrical = electricalCalculationFor(snapshot.system);
    const currentCapacity = electrical?.dcPowerKw;
    if (currentCapacity === undefined || !electrical) return;
    const impliedCapacity = result.annualEnergyKwh / result.specificYieldKwhKwp;
    if (
      Math.abs(currentCapacity - impliedCapacity) >
      Math.max(0.05, currentCapacity * 0.001)
    ) {
      addIssue(issues, {
        id: "simulation-stale-system",
        severity: "error",
        category: "system",
        message:
          "A potência do arranjo elétrico difere daquela implícita no resultado. Execute novamente a simulação.",
      });
    }
    const expectedYield = result.annualEnergyKwh / currentCapacity;
    const expectedPerformanceRatio =
      result.annualPoaKwhM2 > 0
        ? (result.annualEnergyKwh /
            (currentCapacity * result.annualPoaKwhM2)) *
          100
        : 0;
    const expectedCapacityFactor =
      (result.annualEnergyKwh / (electrical.acPowerKw * 8760)) * 100;
    if (
      !approximatelyEqual(result.specificYieldKwhKwp, expectedYield, 0.01) ||
      !approximatelyEqual(
        result.performanceRatioPercent,
        expectedPerformanceRatio,
        0.001,
      ) ||
      !approximatelyEqual(
        result.capacityFactorPercent,
        expectedCapacityFactor,
        0.001,
      )
    ) {
      addIssue(issues, {
        id: "simulation-derived-metrics",
        severity: "error",
        category: "balance",
        message:
          "Yield, Performance Ratio ou fator de capacidade não reconciliam energia, potência e irradiação.",
      });
    }
  }
  const balanceToleranceKwh = Math.max(0.01, result.annualEnergyKwh * 1e-6);
  if (
    !Number.isFinite(result.energyBalanceResidualKwh) ||
    Math.abs(result.energyBalanceResidualKwh) > balanceToleranceKwh
  ) {
    addIssue(issues, {
      id: "energy-balance",
      severity: "error",
      category: "balance",
      message: `O balanço energético não fecha dentro da tolerância de ${balanceToleranceKwh.toFixed(3)} kWh.`,
    });
  }
  for (const [index, warning] of result.warnings.entries()) {
    addIssue(issues, {
      id: `simulation-warning-${index}`,
      severity: "warning",
      category: "method",
      message: warning,
    });
  }
}

export function validateReportProject(input: unknown): ReportValidation {
  const snapshot = normalizeReportProjectSnapshot(input);
  const issues: ReportValidationIssue[] = [];
  addRequiredProjectIssues(snapshot, issues);
  addClimateIssues(snapshot, issues);
  addSystemIssues(snapshot, issues);
  addPlantIssues(snapshot, issues);
  addConfigurationAndSceneIssues(snapshot, issues);
  addSimulationResultIssues(snapshot, issues);
  if (snapshot.economic?.scee) {
    for (const issue of validateBrazilianSceeConfiguration(snapshot.economic.scee)) {
      addIssue(issues, {
        id: `scee-${issue.id}`,
        severity: issue.severity,
        category: "method",
        message: `SCEE: ${issue.message}`,
      });
    }
  }
  const errors = issues.filter((issue) => issue.severity === "error");
  const warnings = issues.filter((issue) => issue.severity === "warning");
  return {
    status: errors.length === 0 ? "ready" : "blocked",
    isReady: errors.length === 0,
    issues: [...errors, ...warnings],
    errors,
    warnings,
  };
}

function haversineDistanceKm(
  first: ProjectLocation | null,
  second: ProjectLocation | null,
) {
  if (!first || !second) return null;
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const deltaLatitude = radians(second.latitude - first.latitude);
  const deltaLongitude = radians(second.longitude - first.longitude);
  const latitude1 = radians(first.latitude);
  const latitude2 = radians(second.latitude);
  const a =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(latitude1) *
      Math.cos(latitude2) *
      Math.sin(deltaLongitude / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function metricComparison(
  baseline: number,
  candidate: number,
): ReportMetricComparison {
  const delta = candidate - baseline;
  return {
    baseline,
    candidate,
    delta,
    deltaPercent:
      Math.abs(baseline) > 1e-12 ? (delta / Math.abs(baseline)) * 100 : null,
  };
}

function signedNetLossPercent(result: SimulationResult) {
  return result.losses.reduce(
    (sum, loss) =>
      sum +
      (loss.kind === "loss"
        ? loss.percentOfReference
        : -loss.percentOfReference),
    0,
  );
}

function lossMap(result: SimulationResult | null) {
  const map = new Map<string, SimulationLoss>();
  for (const loss of result?.losses ?? []) map.set(loss.id, loss);
  return map;
}

export function reportInputFingerprint(
  project: unknown,
  settings?: unknown,
  comparisonProject?: unknown,
) {
  const snapshot = normalizeReportProjectSnapshot(project);
  const comparison = comparisonProject
    ? normalizeReportProjectSnapshot(comparisonProject)
    : null;
  return deterministicFingerprint({
    engineVersion: REPORT_ENGINE_VERSION,
    schemaVersion: REPORT_SCHEMA_VERSION,
    settings: normalizeReportSettings(settings),
    project: snapshot,
    comparisonProject: comparison,
  });
}

export function compareReportVariants(
  baselineInput: unknown,
  candidateInput: unknown,
): ReportComparison {
  const baseline = normalizeReportProjectSnapshot(baselineInput);
  const candidate = normalizeReportProjectSnapshot(candidateInput);
  const baselineValidation = validateReportProject(baseline);
  const candidateValidation = validateReportProject(candidate);
  const distance = haversineDistanceKm(baseline.location, candidate.location);
  const sameLocation = distance !== null && distance <= 0.5;
  const sameClimate = Boolean(
    baseline.climate?.checksum &&
      candidate.climate?.checksum &&
      baseline.climate.checksum === candidate.climate.checksum &&
      baseline.climate.source === candidate.climate.source &&
      (baseline.climate.year ?? baseline.simulation?.climateYear) ===
        (candidate.climate.year ?? candidate.simulation?.climateYear) &&
      (baseline.climate.timeStandard ??
        baseline.simulation?.climateTimeStandard ??
        "civil") ===
        (candidate.climate.timeStandard ??
          candidate.simulation?.climateTimeStandard ??
          "civil") &&
      (baseline.climate.recordCount ?? baseline.simulation?.recordCount) ===
        (candidate.climate.recordCount ?? candidate.simulation?.recordCount) &&
      (baseline.climate.intervalMinutes ??
        baseline.simulation?.intervalMinutes ??
        60) ===
        (candidate.climate.intervalMinutes ??
          candidate.simulation?.intervalMinutes ??
          60) &&
      baseline.simulation?.timeZone === candidate.simulation?.timeZone,
  );
  const warnings: ReportComparisonWarning[] = [];
  if (!sameLocation) {
    warnings.push({
      id: "comparison-location",
      message:
        "As variantes usam localizações diferentes; compare yield e PR apenas como referência, não como alternativas equivalentes.",
    });
  }
  if (!sameClimate) {
    warnings.push({
      id: "comparison-climate",
      message:
        "As variantes usam séries climáticas diferentes; a variação de energia não pode ser atribuída somente ao projeto.",
    });
  }
  const hasResults = Boolean(baseline.simulation && candidate.simulation);
  if (!hasResults || !baselineValidation.isReady || !candidateValidation.isReady) {
    warnings.push({
      id: "comparison-result",
      message:
        "Uma ou ambas as variantes não possuem resultado anual atual e validado.",
    });
  }
  const baselineCapacity =
    electricalCalculationFor(baseline.system)?.dcPowerKw ?? baseline.capacityKwp;
  const candidateCapacity =
    electricalCalculationFor(candidate.system)?.dcPowerKw ?? candidate.capacityKwp;
  const baselineLosses = lossMap(baseline.simulation);
  const candidateLosses = lossMap(candidate.simulation);
  const lossIds = [...new Set([...baselineLosses.keys(), ...candidateLosses.keys()])].sort();
  const losses: ReportLossComparison[] = lossIds.map((id) => {
    const baselineLoss = baselineLosses.get(id);
    const candidateLoss = candidateLosses.get(id);
    const baselinePercent = baselineLoss?.percentOfReference ?? 0;
    const candidatePercent = candidateLoss?.percentOfReference ?? 0;
    const baselineKwhPerKwp =
      baselineLoss && baselineCapacity && baselineCapacity > 0
        ? (baselineLoss.kind === "loss" ? 1 : -1) *
          (baselineLoss.energyKwh / baselineCapacity)
        : 0;
    const candidateKwhPerKwp =
      candidateLoss && candidateCapacity && candidateCapacity > 0
        ? (candidateLoss.kind === "loss" ? 1 : -1) *
          (candidateLoss.energyKwh / candidateCapacity)
        : 0;
    return {
      id,
      label: candidateLoss?.label ?? baselineLoss?.label ?? id,
      stage: candidateLoss?.stage ?? baselineLoss?.stage ?? "grid",
      baselinePercentOfReference:
        baselineLoss?.kind === "gain" ? -baselinePercent : baselinePercent,
      candidatePercentOfReference:
        candidateLoss?.kind === "gain" ? -candidatePercent : candidatePercent,
      deltaPercentagePoints:
        (candidateLoss?.kind === "gain" ? -candidatePercent : candidatePercent) -
        (baselineLoss?.kind === "gain" ? -baselinePercent : baselinePercent),
      baselineKwhPerKwp,
      candidateKwhPerKwp,
      deltaKwhPerKwp: candidateKwhPerKwp - baselineKwhPerKwp,
    };
  });
  const baselineResult = baseline.simulation;
  const candidateResult = candidate.simulation;
  const metrics =
    baselineResult && candidateResult
      ? {
          annualEnergyKwh: metricComparison(
            baselineResult.annualEnergyKwh,
            candidateResult.annualEnergyKwh,
          ),
          specificYieldKwhKwp: metricComparison(
            baselineResult.specificYieldKwhKwp,
            candidateResult.specificYieldKwhKwp,
          ),
          performanceRatioPercent: metricComparison(
            baselineResult.performanceRatioPercent,
            candidateResult.performanceRatioPercent,
          ),
          netLossPercentOfReference: metricComparison(
            signedNetLossPercent(baselineResult),
            signedNetLossPercent(candidateResult),
          ),
        }
      : null;
  const blocked = !hasResults || !baselineValidation.isReady || !candidateValidation.isReady;

  return {
    status: blocked ? "blocked" : warnings.length > 0 ? "warning" : "ready",
    basis: "specific-yield-and-relative-losses",
    compatible: !blocked && sameLocation && sameClimate,
    baseline: {
      projectId: baseline.id,
      name: baseline.name,
      variant: baseline.variant,
      capacityKwp: baselineCapacity,
      fingerprint: reportInputFingerprint(baseline),
    },
    candidate: {
      projectId: candidate.id,
      name: candidate.name,
      variant: candidate.variant,
      capacityKwp: candidateCapacity,
      fingerprint: reportInputFingerprint(candidate),
    },
    compatibility: {
      sameLocation,
      locationDistanceKm: distance,
      sameClimate,
      absoluteEnergyComparable: !blocked && sameLocation && sameClimate,
      warnings,
    },
    metrics,
    losses,
  };
}

function nonNegativeMetric(value: unknown) {
  const normalized = finiteNumber(value);
  return normalized !== null && normalized >= 0 ? normalized : null;
}

function buildSubarraySummaries(
  project: ReportProjectSnapshot,
): ReportSubarraySummary[] {
  if (!project.plantConfiguration) return [];
  const recordedSubarrays = Array.isArray(project.simulation?.subarrays)
    ? project.simulation.subarrays
    : [];
  return project.plantConfiguration.subarrays.map((subarray) => {
    const recorded = recordedSubarrays.find((item) => item.id === subarray.id);
    const dcPowerKwp = nonNegativeMetric(recorded?.dcPowerKw);
    const annualAcEnergyBeforePlantLossesKwh = nonNegativeMetric(
      recorded?.annualAcEnergyBeforePlantLossesKwh,
    );
    return {
      id: subarray.id,
      label: subarray.label,
      orientation: {
        ...subarray.orientation,
        rows: { ...subarray.orientation.rows },
      },
      bifacial: {
        ...subarray.bifacial,
        groundAlbedoMonthly: [...subarray.bifacial.groundAlbedoMonthly],
      },
      totalStrings: subarray.electrical.totalStrings,
      inverterCount: subarray.electrical.inverterCount,
      totalModules: nonNegativeMetric(recorded?.totalModules),
      dcPowerKwp,
      acPowerKw: nonNegativeMetric(recorded?.acPowerKw),
      annualAcEnergyBeforePlantLossesKwh,
      specificYieldBeforePlantLossesKwhKwp:
        annualAcEnergyBeforePlantLossesKwh !== null &&
        dcPowerKwp !== null &&
        dcPowerKwp > 0
          ? annualAcEnergyBeforePlantLossesKwh / dcPowerKwp
          : null,
      annualFrontPoaKwhM2: nonNegativeMetric(recorded?.annualFrontPoaKwhM2),
      annualRearPoaKwhM2: nonNegativeMetric(recorded?.annualRearPoaKwhM2),
      annualBifacialDcGainKwh: nonNegativeMetric(
        recorded?.annualBifacialDcGainKwh,
      ),
      minimumTrackerRotationDeg:
        subarray.orientation.kind !== "fixed"
          ? finiteNumber(recorded?.minimumTrackerRotationDeg)
          : null,
      maximumTrackerRotationDeg:
        subarray.orientation.kind !== "fixed"
          ? finiteNumber(recorded?.maximumTrackerRotationDeg)
          : null,
      trackerNightStowHours:
        subarray.orientation.kind !== "fixed"
          ? nonNegativeMetric(recorded?.trackerNightStowHours) ?? 0
          : 0,
      trackerWindStowHours:
        subarray.orientation.kind !== "fixed"
          ? nonNegativeMetric(recorded?.trackerWindStowHours) ?? 0
          : 0,
      moduleLayoutHoursApplied:
        nonNegativeMetric(recorded?.moduleLayoutHoursApplied) ?? 0,
      moduleLayoutSeriesMismatchLossKwh:
        nonNegativeMetric(recorded?.moduleLayoutSeriesMismatchLossKwh) ?? 0,
      moduleLayoutParallelMismatchLossKwh:
        nonNegativeMetric(recorded?.moduleLayoutParallelMismatchLossKwh) ?? 0,
      moduleLayoutInterconnectLossKwh:
        nonNegativeMetric(recorded?.moduleLayoutInterconnectLossKwh) ?? 0,
    };
  });
}

function buildMethodLimitations(project: ReportProjectSnapshot) {
  const plant = project.plantConfiguration;
  const hasTracker = Boolean(
    plant?.subarrays.some(
      (subarray) => subarray.orientation.kind !== "fixed",
    ),
  );
  const hasBifacial = Boolean(
    plant?.subarrays.some((subarray) => subarray.bifacial.enabled),
  );
  const supportsNearScene = Boolean(
    plant && reportSupportsCurrentNearShadingScene(plant),
  );
  const transpositionModel =
    project.simulationConfiguration?.transposition.model ?? null;
  const transpositionLimitation = transpositionModel
    ? {
        isotropic:
          "A transposição difusa isotrópica distribui a DHI uniformemente e não representa brilho circumsolar nem a faixa de horizonte.",
        "hay-davies":
          "Hay-Davies inclui a parcela circumsolar, mas não representa brilho ou escurecimento da faixa de horizonte.",
        "perez-ineichen":
          "Perez-Ineichen é um modelo empírico por classes discretas de claridade e depende da coerência horária entre DNI, DHI e posição solar.",
      }[transpositionModel]
    : null;
  const climatePxx = project.engineeringStudy?.lastClimatePxx;
  const climatePxxIsCurrent = Boolean(
    climatePxx &&
      project.simulation?.inputFingerprint &&
      climatePxx.referenceSimulationInputFingerprint ===
        project.simulation.inputFingerprint,
  );
  return [
    "Estimativa horária de pré-viabilidade; não constitui estudo bancável nem substitui projeto executivo.",
    ...(transpositionLimitation ? [transpositionLimitation] : []),
    project.simulation?.moduleLayoutModelVersion
      ? project.simulation.moduleLayoutMode === "automatic-2.5d"
        ? "A cena geometrica orienta todos os campos e trackers no passo solar e alimenta o Module Layout 1.0 por celula, secao de bypass, modulo, string e MPPT. O circuito distingue full-cell e half-cut, aplica ARev/BRev, RDiode, VRevDiode e VBreakdown quando declarados e publica triagem termica Rth·P. Mapas inferidos exigem confirmacao de datasheet; difusa espacial e face traseira bifacial por celula permanecem uniformes."
        : "O Module Layout 1.0 de fileiras regulares converte a altura sombreada em mascara celular e resolve caminhos full-cell/half-cut, diodos, strings e MPPT. A sombra e uniforme ao longo da fileira e nao inclui efeitos de extremidade, sombra entre campos nem obstaculos externos."
      : supportsNearScene
        ? "O equipamento não ofereceu parâmetros one-diode completos; a cena geométrica manteve a aproximação elétrica superior por strings."
        : "A planta excede o limite atual de 12 campos para a cena geométrica automática.",
    ...(project.sceneConfiguration?.terrain.kind === "triangulated"
      ? [
          `O relevo usa ${TERRAIN_MODEL_VERSION}: a malha triangular participa da oclusão do feixe, posiciona campo/obstáculos e ajusta localmente a geometria de sombra de trackers pela declividade transversal. A POA e a energia usam a orientação do campo; visão difusa espacial e reflexão anisotrópica ainda não são resolvidas pelo terreno.`,
        ]
      : []),
    ...(project.sceneConfiguration?.obstacles.some(
      (obstacle) => obstacle.kind === "mesh",
    )
      ? [
          "Malhas OBJ são trianguladas e opacas no ray casting direto. Materiais, transparência, espessura, auto-sombra e unidades georreferenciadas do arquivo não são inferidos.",
        ]
      : []),
    ...(hasTracker ? [PLANT_MODEL_LIMITATIONS[0]] : []),
    ...(hasBifacial
      ? [PLANT_MODEL_LIMITATIONS[1], PLANT_MODEL_LIMITATIONS[2]]
      : []),
    ...(plant && plant.subarrays.length > 1
      ? [PLANT_MODEL_LIMITATIONS[3]]
      : []),
    ...(project.system?.gridNetwork?.enabled
      ? [
          `${GRID_NETWORK_MODEL_VERSION} resolve uma rede radial trifásica balanceada em regime permanente. Não executa fluxo de potência desequilibrado, harmônicos, curto-circuito, coordenação de proteção, estabilidade ou transitórios eletromagnéticos.`,
        ]
      : []),
    ...(project.engineeringStudy?.publicParityRuns.length
      ? [
          "A suíte pública PVsyst sustenta somente o caso, a revisão, os checksums e a versão de motor registrados. Casos aprovados não constituem equivalência global entre PVBR e PVsyst.",
        ]
      : []),
    ...(project.simulationConfiguration?.systemType === "pumping"
      ? project.simulationConfiguration.pumpOperatingCurve?.length
        ? [
            `O bombeamento interpola ${project.simulationConfiguration.pumpOperatingCurve.length} pontos H-Q-eta informados e fecha o reservatorio em cada intervalo. Nivel dinamico do poco, perdas hidraulicas variaveis, curva do motor/controlador e sazonalidade da demanda devem ser fornecidos no projeto executivo.`,
          ]
        : [
            "O bombeamento usa eficiencia nominal com correcao agregada em carga parcial porque nenhuma curva H-Q-eta foi fornecida. O resultado permanece uma aproximacao de pre-dimensionamento.",
          ]
      : []),
    "A energia por campo é informada na saída AC antes das perdas comuns da usina; indisponibilidade, transformação, auxiliares e limite de exportação não são rateados entre subarranjos.",
    ...(project.economic
      ? [
          climatePxxIsCurrent
            ? `P50, P75 e P90 usam ${climatePxx!.sampleCount} anos simulados sob a mesma configuração, com percentis climáticos empíricos e convolução das demais incertezas. O nível da evidência climática é ${climatePxx!.evidenceLevel}; isso não substitui parecer independente.`
            : climatePxx
              ? "A distribuição climática PXX não corresponde ao fingerprint da simulação atual; P50/P75/P90 voltaram ao orçamento normal informado pelo usuário até que o estudo seja reexecutado."
              : "P50, P75 e P90 usam uma distribuição normal e o orçamento de incertezas informado pelo usuário; não substituem campanha de medição nem parecer independente.",
          project.engineeringStudy?.lastMultiYear
            ? `O laboratório recalculou ${project.engineeringStudy.lastMultiYear.years} anos físicos; ${project.engineeringStudy.lastMultiYear.climateMode === "repeated-current-dataset" ? "a mesma série horária foi repetida, sem variabilidade climática interanual" : "foram usadas séries anuais individuais"}.`
            : "A projeção econômica plurianual escala o resultado físico do ano-base; execute o laboratório plurianual para recalcular MPPT, clipping, bateria e rede em cada ano.",
          project.economic.scee
            ? "O SCEE detalhado usa excedentes mensais, respeita o custo mínimo e baixa créditos por FIFO em 60 meses. Para o Grupo A, consumo, compensação e conversão pela TE Energia são separados por ponta/fora de ponta; demanda e ultrapassagem vêm das máximas informadas da fatura e não são tratadas como benefício solar."
            : "Sem um perfil detalhado do SCEE, a receita usa simultaneidade e peso agregado do Fio B; cadastre as unidades consumidoras para auditar alocação, custo mínimo e créditos.",
          ...(project.economic.scee
            ? [
                "Tributos, benefícios locais e demais componentes não compensáveis variam por distribuidora, UF, classe e ciclo tarifário; devem ser informados e conferidos nas faturas e resoluções homologatórias vigentes.",
                ...(project.economic.scee.consumerUnits.some(
                  (unit) => unit.tariffGroup === "A",
                )
                  ? [
                      "No Grupo A, confira na memória de massa ou fatura as demandas máximas integralizadas em 15 minutos. A projeção repete o perfil dos 12 ciclos e escala as tarifas pela inflação informada. O calendário exclui fins de semana e feriados nacionais; exceções de posto e tarifas TE/TUSD devem ser confrontadas com a resolução homologatória da distribuidora.",
                    ]
                  : []),
              ]
            : []),
          "O balanço de carbono depende dos fatores de emissão e do carbono incorporado informados. Sem EPD/inventário verificado, a classificação permanece pré-viabilidade.",
        ]
      : []),
    ...(project.plantNeedsReview ? [PLANT_MODEL_LIMITATIONS[4]] : []),
    "O dossiê de acesso é uma matriz de prontidão documental baseada na REN 1.000/2021, no Módulo 3 do PRODIST e no formulário padrão da REH 3.171/2023. Ele não substitui ART, protocolo, orçamento, parecer de acesso ou padrão técnico da distribuidora.",
  ];
}

export function buildTechnicalReport(
  projectInput: unknown,
  settingsInput?: unknown,
  comparisonProjectInput?: unknown,
): TechnicalReport {
  const project = normalizeReportProjectSnapshot(projectInput);
  const settings = normalizeReportSettings(settingsInput);
  const validation = validateReportProject(project);
  const result = project.simulation;
  const transpositionModel =
    project.simulationConfiguration?.transposition.model ?? null;
  const transpositionMetadata = transpositionModel
    ? TRANSPOSITION_MODEL_METADATA[transpositionModel]
    : null;
  const electrical = electricalCalculationFor(project.system);
  const plant = project.plantConfiguration;
  let moduleSpec: PvModule | null = null;
  let inverterSpec: Inverter | null = null;
  if (project.system) {
    try {
      moduleSpec = resolveModule(project.system);
      inverterSpec = resolveInverter(project.system);
    } catch {
      moduleSpec = null;
      inverterSpec = null;
    }
  }
  const summary =
    result && project.system && plant && electrical && moduleSpec && inverterSpec
      ? {
          module: `${moduleSpec.manufacturer} · ${moduleSpec.model}`,
          inverter: `${inverterSpec.manufacturer} · ${inverterSpec.model}`,
          totalModules: electrical.totalModules,
          dcPowerKwp: electrical.dcPowerKw,
          acPowerKw: electrical.acPowerKw,
          apparentPowerKva: electrical.apparentPowerKva,
          annualReactiveEnergyKvarh: result.annualReactiveEnergyKvarh ?? 0,
          peakReactivePowerKvar: result.peakReactivePowerKvar ?? 0,
          minimumOperatingPowerFactor: result.minimumOperatingPowerFactor ?? 1,
          reactivePowerCurtailmentKwh: result.reactivePowerCurtailmentKwh ?? 0,
          annualGridNetworkLossKwh: result.annualGridNetworkLossKwh ?? 0,
          minimumGridBusVoltagePu: result.minimumGridBusVoltagePu ?? 1,
          maximumGridBusVoltagePu: result.maximumGridBusVoltagePu ?? 1,
          maximumGridBranchLoadingPercent:
            result.maximumGridBranchLoadingPercent ?? 0,
          annualInverterAuxiliaryConsumptionKwh:
            result.annualInverterAuxiliaryConsumptionKwh ?? 0,
          dcAcRatio: electrical.dcAcRatio,
          annualEnergyKwh: result.annualEnergyKwh,
          annualEnergyMwh: result.annualEnergyMwh,
          annualConsumptionKwh: result.annualConsumptionKwh,
          annualSelfConsumptionKwh: result.annualSelfConsumptionKwh,
          annualExportEnergyKwh: result.annualExportEnergyKwh,
          annualGridImportKwh: result.annualGridImportKwh,
          annualDumpedEnergyKwh: result.annualDumpedEnergyKwh,
          annualLossOfLoadKwh: result.annualLossOfLoadKwh,
          lossOfLoadHours: result.lossOfLoadHours,
          lossOfLoadProbabilityPercent: result.lossOfLoadProbabilityPercent,
          annualLoadServedKwh: result.annualLoadServedKwh,
          annualBatteryChargeKwh: result.annualBatteryChargeKwh,
          annualBatteryDischargeKwh: result.annualBatteryDischargeKwh,
          annualBatteryLossKwh: result.annualBatteryLossKwh,
          annualBatterySelfDischargeKwh:
            result.annualBatterySelfDischargeKwh,
          annualBatteryEquivalentFullCycles:
            result.annualBatteryEquivalentFullCycles,
          batteryUsableWindowKwh: result.batteryUsableWindowKwh,
          batteryStateOfHealthPercent: result.batteryStateOfHealthPercent,
          annualGeneratorEnergyKwh: result.annualGeneratorEnergyKwh,
          annualGeneratorFuelInputKwh: result.annualGeneratorFuelInputKwh,
          annualGeneratorDumpedEnergyKwh:
            result.annualGeneratorDumpedEnergyKwh,
          generatorOperatingHours: result.generatorOperatingHours,
          generatorStartCount: result.generatorStartCount,
          annualWaterPumpedM3: result.annualWaterPumpedM3,
          annualWaterShortageM3: result.annualWaterShortageM3,
          annualPumpElectricalEnergyKwh:
            result.annualPumpElectricalEnergyKwh,
          pumpOperatingHours: result.pumpOperatingHours,
          pumpOperatingCurvePointCount:
            result.configuration.pumpOperatingCurve?.length ?? 0,
          pumpOperatingModel: result.configuration.pumpOperatingCurve?.length
            ? ("manufacturer-hq-efficiency" as const)
            : ("nominal-part-load" as const),
          waterServiceLevelPercent: result.waterServiceLevelPercent,
          finalWaterTankVolumeM3: result.finalWaterTankVolumeM3,
          selfConsumptionPercent:
            result.annualPvGenerationKwh > 0
              ? (result.annualSelfConsumptionKwh /
                  result.annualPvGenerationKwh) *
                100
              : 0,
          solarFractionPercent:
            result.annualConsumptionKwh > 0
              ? (Math.min(
                  result.annualLoadServedKwh,
                  result.annualSelfConsumptionKwh,
                ) /
                  result.annualConsumptionKwh) *
                100
              : 0,
          batteryUsableCapacityKwh: electrical.batteryUsableCapacityKwh,
          specificYieldKwhKwp: result.specificYieldKwhKwp,
          performanceRatioPercent: result.performanceRatioPercent,
          capacityFactorPercent: result.capacityFactorPercent,
          annualGhiKwhM2: result.annualGhiKwhM2,
          annualPoaKwhM2: result.annualPoaKwhM2,
          annualPoaAfterNearShadingKwhM2:
            result.annualPoaAfterNearShadingKwhM2,
          nearShadingElectricalLossKwh: result.nearShadingElectricalLossKwh,
          moduleLayoutHoursApplied: result.moduleLayoutHoursApplied ?? 0,
          moduleLayoutSeriesMismatchLossKwh:
            result.annualModuleLayoutSeriesMismatchLossKwh ?? 0,
          moduleLayoutParallelMismatchLossKwh:
            result.annualModuleLayoutParallelMismatchLossKwh ?? 0,
          moduleLayoutInterconnectLossKwh:
            result.annualModuleLayoutInterconnectLossKwh ?? 0,
          fieldCount: plant.subarrays.length,
          fixedFieldCount: plant.subarrays.filter(
            (subarray) => subarray.orientation.kind === "fixed",
          ).length,
          trackerFieldCount: plant.subarrays.filter(
            (subarray) => subarray.orientation.kind !== "fixed",
          ).length,
          dualAxisFieldCount: plant.subarrays.filter(
            (subarray) => subarray.orientation.kind === "dual-axis",
          ).length,
          bifacialFieldCount: plant.subarrays.filter(
            (subarray) => subarray.bifacial.enabled,
          ).length,
          nearShadingSceneApplicable:
            reportSupportsCurrentNearShadingScene(plant),
        }
      : null;
  const comparison = comparisonProjectInput
    ? compareReportVariants(project, comparisonProjectInput)
    : null;
  const fingerprint = reportInputFingerprint(
    project,
    settings,
    comparisonProjectInput,
  );

  const annualPeakEnergyKwh = result?.monthly?.reduce((acc, m) => acc + (m.energyPeakKwh ?? 0), 0);
  const annualOffPeakEnergyKwh = result?.monthly?.reduce((acc, m) => acc + (m.energyOffPeakKwh ?? 0), 0);

  const annualExportedKwh = result?.annualExportEnergyKwh;
  const annualSelfConsumedKwh = result?.annualSelfConsumptionKwh;
  const climatePxx = project.engineeringStudy?.lastClimatePxx;
  const currentClimatePxx =
    climatePxx?.referenceSimulationInputFingerprint === result?.inputFingerprint
      ? climatePxx
      : undefined;

  const economic =
    project.economic && result?.annualEnergyKwh
      ? {
          ...calculateAllEconomicScenarios(
            project.economic,
            result.annualEnergyKwh,
            annualPeakEnergyKwh,
            annualOffPeakEnergyKwh,
            annualExportedKwh,
            annualSelfConsumedKwh,
            {
              systemCapacityKwp: summary?.dcPowerKwp,
              batteryCapacityKwh: result.configuration.batteryCapacityKwh,
              monthlyExportedEnergyKwh: result.monthly.map(
                (month) => month.exportKwh,
              ),
              monthlyExportedEnergyPeakKwh: result.monthly.map(
                (month) => month.exportPeakKwh ?? 0,
              ),
              monthlyExportedEnergyOffPeakKwh: result.monthly.map(
                (month) => month.exportOffPeakKwh ?? month.exportKwh,
              ),
            },
            currentClimatePxx,
          ),
          configuration: project.economic,
        }
      : undefined;
  const gridAccess = buildGridAccessDossier({
    projectName: project.name,
    client: project.client,
    location: project.location,
    capacityKwp: project.capacityKwp,
    system: project.system,
    simulation: project.simulation,
    engineeringStudy: project.engineeringStudy,
    equipmentRegulatoryEvidence: project.equipmentRegulatoryEvidence,
    distributorId: project.economic?.scee?.distributorId ?? null,
    generatorUnitId: project.economic?.scee?.generatorUnitId ?? null,
    preparedBy: settings.preparedBy,
    reviewedBy: settings.reviewedBy,
  });

  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    engineVersion: REPORT_ENGINE_VERSION,
    classification: {
      id: "pre-feasibility",
      label: "Estudo técnico de pré-viabilidade",
      bankable: false,
      disclaimer: REPORT_DISCLAIMER,
    },
    settings,
    project,
    validation,
    summary,
    subarrays: buildSubarraySummaries(project),
    monthly:
      settings.includeMonthlyResults && result ? [...result.monthly] : [],
    losses: settings.includeLossDiagram && result ? [...result.losses] : [],
    comparison,
    methodLimitations: buildMethodLimitations(project),
    gridAccess,
    engineering: project.engineeringStudy
      ? {
          comparisonCount: project.engineeringStudy.comparisons.length,
          lastComparisonVerdict:
            project.engineeringStudy.comparisons.at(-1)?.verdict ?? null,
          hourlyParityCount: project.engineeringStudy.hourlyComparisons.length,
          lastHourlyParityVerdict:
            project.engineeringStudy.hourlyComparisons.at(-1)?.verdict ?? null,
          lastHourlyParityCoveragePercent:
            project.engineeringStudy.hourlyComparisons.at(-1)?.coveragePercent ?? null,
          lastHourlyParityStageCount:
            project.engineeringStudy.hourlyComparisons.at(-1)?.stages.length ?? 0,
          publicParityCaseCount:
            project.engineeringStudy.publicParityRuns.length,
          publicParityClaimEligibleCount:
            project.engineeringStudy.publicParityRuns.filter(
              (result) => result.claimEligible,
            ).length,
          lastPublicParityVerdict:
            project.engineeringStudy.publicParityRuns.at(-1)?.verdict ?? null,
          lastPublicParityClaimEligible:
            project.engineeringStudy.publicParityRuns.at(-1)?.claimEligible ?? false,
          lastPublicParityEvidenceFingerprint:
            project.engineeringStudy.publicParityRuns.at(-1)?.evidenceFingerprint ?? null,
          sensitivityScenarioCount:
            project.engineeringStudy.lastSensitivity?.scenarios.length ?? 0,
          optimizationScenarioCount:
            project.engineeringStudy.lastOptimization?.scenarios.length ?? 0,
          optimizationObjective:
            project.engineeringStudy.lastOptimization?.objective ?? null,
          multiYearCount:
            project.engineeringStudy.lastMultiYear?.years ?? 0,
          climatePxxSampleCount:
            project.engineeringStudy.lastClimatePxx?.sampleCount ?? 0,
          climatePxxEvidenceLevel:
            project.engineeringStudy.lastClimatePxx?.evidenceLevel ?? null,
          climatePxxEvidenceFingerprint:
            project.engineeringStudy.lastClimatePxx?.evidenceFingerprint ?? null,
          moduleLayoutCount: Object.keys(
            project.engineeringStudy.moduleLayoutResults,
          ).length,
          protectionStudyCount: Object.keys(
            project.engineeringStudy.protectionResults,
          ).length,
        }
      : null,
    reproducibility: {
      fingerprint,
      simulationInputFingerprint: result?.inputFingerprint ?? null,
      simulationInputDigest: result?.inputFingerprint
        ? deterministicFingerprint({
            simulationInputFingerprint: result.inputFingerprint,
          })
        : null,
      simulationModelVersion: result?.modelVersion ?? null,
      transpositionModel,
      transpositionModelLabel: transpositionMetadata?.label ?? null,
      transpositionModelVersion: result?.transpositionModelVersion ?? null,
      operatingPointModelVersion: result?.operatingPointModelVersion ?? null,
      moduleLayoutModelVersion: result?.moduleLayoutModelVersion ?? null,
      moduleLayoutMode: result?.moduleLayoutMode ?? null,
      moduleLayoutTopologyFingerprint:
        result?.moduleLayoutTopologyFingerprint ?? null,
      inverterPowerModel: result?.inverterPowerModel ?? null,
      tmyComposition: project.climate?.tmyComposition ?? null,
      climateQuality: project.climate?.quality ?? null,
      climateChecksum: project.climate?.checksum ?? null,
      moduleRevisionId:
        project.system?.moduleRevisionId ??
        moduleSpec?.source?.revisionId ??
        null,
      moduleSourceChecksum: moduleSpec?.source?.checksum ?? null,
      inverterRevisionId:
        project.system?.inverterRevisionId ??
        inverterSpec?.source?.revisionId ??
        null,
      inverterSourceChecksum: inverterSpec?.source?.checksum ?? null,
      plantConfigurationFingerprint: plant
        ? deterministicFingerprint({
            plantConfiguration: plantConfigurationFingerprint(plant),
          })
        : null,
      nearShadingSceneFingerprint:
        result?.nearShadingSceneFingerprint ??
        (project.sceneConfiguration
          ? nearShadingSceneFingerprint(project.sceneConfiguration)
          : null),
      terrainModelVersion: project.sceneConfiguration
        ? TERRAIN_MODEL_VERSION
        : null,
      terrainFingerprint: project.sceneConfiguration
        ? terrainFingerprint(project.sceneConfiguration.terrain)
        : null,
      gridNetworkModelVersion: result?.gridNetworkModelVersion ?? null,
      reportEngineVersion: REPORT_ENGINE_VERSION,
    },
    economic,
  };
}

/**
 * Diagrama de perdas em cascata — a assinatura visual do relatório do PVsyst.
 *
 * A lista ordenada que já existia responde "qual perda é a maior?". Esta
 * responde "para onde foi a energia?", que é outra pergunta: mostra o valor
 * absoluto descendo degrau a degrau, da energia nominal do arranjo até a
 * injetada na rede.
 *
 * A diferença entre as duas não é estética. Uma classificação continua legível
 * com um item de fora — fica incompleta, e só. Uma cascata com um degrau de
 * fora fica ERRADA: quem somar os degraus não chega no valor final impresso
 * embaixo, e o documento se contradiz sozinho. Por isso a cascata é sempre
 * construída sobre a cadeia completa, e os degraus que as opções do relatório
 * mandam esconder são AGRUPADOS numa linha declarada, nunca descartados.
 *
 * Cada degrau traz `percentOfInput` — a fração da energia que ENTRA naquele
 * ponto, e não da referência. É assim que o PVsyst imprime, e é a leitura certa
 * para uma cascata: 3 % perdidos no fim do caminho valem menos energia que 3 %
 * perdidos no começo, porque incidem sobre o que sobrou.
 */
export type LossCascadeStep = {
  id: string;
  label: string;
  energyKwh: number;
  percentOfInput: number;
  percentOfReference: number;
  kind: "loss" | "gain";
  /** Quantos degraus da cadeia esta linha representa. > 1 quando agrupada. */
  mergedCount: number;
};

export type LossCascadeNode = {
  id: "reference" | SimulationLoss["stage"];
  label: string;
  energyKwh: number;
  /** Energia que sobra neste ponto, sobre a referência. */
  percentOfReference: number;
};

export type LossCascadeStage = {
  stage: SimulationLoss["stage"];
  steps: LossCascadeStep[];
  /** Nó que FECHA o estágio, com a energia acumulada até ali. */
  node: LossCascadeNode;
};

export type LossCascade = {
  head: LossCascadeNode;
  stages: LossCascadeStage[];
  finalEnergyKwh: number;
  /** Degraus dobrados numa linha agrupada porque as opções os escondem. */
  mergedStepCount: number;
};

const CASCADE_NODE_LABELS: Record<SimulationLoss["stage"], string> = {
  irradiance: "Energia após perdas ópticas",
  dc: "Energia CC na entrada do inversor",
  ac: "Energia CA na saída do sistema",
  grid: "Energia injetada na rede",
};

const CASCADE_STAGE_ORDER: SimulationLoss["stage"][] = ["irradiance", "dc", "ac", "grid"];

export function buildLossCascade(
  losses: SimulationLoss[],
  options?: { hiddenStepIds?: (id: string) => boolean },
): LossCascade | null {
  if (!losses.length) return null;

  const referenceEnergyKwh = losses[0].inputEnergyKwh;
  if (!(referenceEnergyKwh > 0)) return null;

  const share = (energyKwh: number) => (energyKwh / referenceEnergyKwh) * 100;
  const isHidden = options?.hiddenStepIds;

  const stages: LossCascadeStage[] = [];
  let mergedStepCount = 0;

  for (const stage of CASCADE_STAGE_ORDER) {
    const inStage = losses.filter((loss) => loss.stage === stage);
    if (!inStage.length) continue;

    const steps: LossCascadeStep[] = [];
    // Os escondidos viram UMA linha por estágio. Agrupar entre estágios
    // diferentes juntaria energia óptica com energia elétrica no mesmo número,
    // e aí a linha não significaria mais nada.
    const hidden = isHidden ? inStage.filter((loss) => isHidden(loss.id)) : [];
    const shown = isHidden ? inStage.filter((loss) => !isHidden(loss.id)) : inStage;

    for (const loss of shown) {
      steps.push({
        id: loss.id,
        label: loss.label,
        energyKwh: loss.energyKwh,
        percentOfInput: loss.percentOfInput,
        percentOfReference: loss.percentOfReference,
        kind: loss.kind,
        mergedCount: 1,
      });
    }

    if (hidden.length) {
      // Somamos com SINAL para que a linha agrupada feche a cadeia mesmo
      // quando ganho e perda caem juntos no grupo. `energyKwh` chega sempre
      // positivo do motor, então o sinal vem de `kind`.
      const signedKwh = hidden.reduce(
        (total, loss) => total + (loss.kind === "gain" ? -loss.energyKwh : loss.energyKwh),
        0,
      );
      const inputKwh = hidden[0].inputEnergyKwh;
      mergedStepCount += hidden.length;
      steps.push({
        id: "merged-hidden",
        label:
          hidden.length === 1
            ? "1 etapa omitida nas opções do relatório"
            : `${hidden.length} etapas omitidas nas opções do relatório`,
        energyKwh: Math.abs(signedKwh),
        percentOfInput: inputKwh > 0 ? (Math.abs(signedKwh) / inputKwh) * 100 : 0,
        percentOfReference: share(Math.abs(signedKwh)),
        kind: signedKwh >= 0 ? "loss" : "gain",
        mergedCount: hidden.length,
      });
    }

    const closingEnergyKwh = inStage[inStage.length - 1].outputEnergyKwh;
    stages.push({
      stage,
      steps,
      node: {
        id: stage,
        label: CASCADE_NODE_LABELS[stage],
        energyKwh: closingEnergyKwh,
        percentOfReference: share(closingEnergyKwh),
      },
    });
  }

  if (!stages.length) return null;

  return {
    head: {
      id: "reference",
      label: "Energia nominal do arranjo (eficiência STC)",
      energyKwh: referenceEnergyKwh,
      percentOfReference: 100,
    },
    stages,
    finalEnergyKwh: stages[stages.length - 1].node.energyKwh,
    mergedStepCount,
  };
}
