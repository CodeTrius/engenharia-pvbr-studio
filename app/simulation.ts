import { calculateElectrochemicalFatigue } from "./battery-electrochemical.ts";
import {
  arrayOperatingPoint,
  sharedMpptOperatingPoint,
  calculateAcCircuit,
  calculateCellTemperatureC,
  calculateElectricalDesign,
  calculateReactivePowerDispatch,
  inverterAcPowerKw,
  inverterEffectiveMaxInputCurrentPerMpptA,
  inverterPowerModel,
  inverterThermalPowerLimitKw,
  moduleIvSolution,
  moduleMppPowerW,
  modulePowerModel,
  moduleQualityLossRecommendationPercent,
  moduleUsesOneDiode,
  moduleSpectralAirMassModifier,
  OPERATING_POINT_MODEL_VERSION,
  resolveInverter,
  resolveModule,
  validateElectricalDesign,
  withEquipmentSnapshots,
  type ElectricalCalculation,
  type ElectricalConfiguration,
  type Inverter,
  type ModuleIvSolution,
  type PvModule,
  type PumpOperatingPoint,
} from "./electrical.ts";
import type {
  BankableClimateQualitySummary,
  ClimateSourceKind,
  MultiSourceClimateConsensusSummary,
  TmyCompositionSummary,
} from "./climate-types.ts";
import {
  canonicalHorizonProfile,
  interpolateHorizonElevation,
  parseHorizonCsv,
  pvsystAzimuthToCompass,
  validateHorizonProfile,
  type HorizonCsvParseResult,
  type HorizonPoint,
} from "./horizon.ts";
import {
  calculateNearShadingDiffuseFactors,
  calculateNearShadingDirectionalVisibility,
  calculateNearShadingFactors,
  calculateNearShadingSubstringMask,
  createDefaultNearShadingScene,
  nearShadingSceneFingerprint,
  nearShadingSceneForSubarray,
  normalizeNearShadingSceneForPlant,
  validateNearShadingScene,
  NEAR_SHADING_MODEL_VERSION,
  type NearShadingSceneConfiguration,
  type NearShadingSubstringMask,
} from "./shading.ts";
import {
  MODULE_LAYOUT_MODEL_VERSION,
  applyAutomaticNearShadingMask,
  calculateModuleLayout,
  createRegularRowSubstringMask,
  moduleLayoutTopologyFingerprint,
  normalizeModuleLayout,
  validateModuleLayout,
  type ModuleLayoutConfiguration,
} from "./module-layout.ts";
import { inferManufacturerModuleTopology } from "./module-topology.ts";
import {
  IAM_MODEL_VERSION,
  calculateIam,
  iamModelLabel,
  type IamModel,
} from "./iam.ts";
import {
  MODULE_ELECTRONICS_LIMITATIONS,
  MODULE_ELECTRONICS_MODEL_VERSION,
  convertModulePower,
  moduleElectronicsLabel,
} from "./module-electronics.ts";
import { calculateDcWiringLosses } from "./cables.ts";
import {
  BIFACIAL_MODEL_VERSION,
  TRACKER_MODEL_VERSION,
  calculateInfiniteShedsIrradiance,
  calculateDualAxisOperatingOrientation,
  calculateSingleAxisOperatingOrientation,
  canonicalPlantConfiguration,
  combineBifacialEffectiveIrradiance,
  normalizePlantConfiguration,
  plantSupportsCurrentNearShadingScene,
  primaryOrientationStrings,
  seasonalTiltAt,
  validatePlantConfiguration,
  type PlantConfiguration,
  type PvSubarrayConfiguration,
} from "./plant.ts";
import {
  TRANSPOSITION_MODEL_METADATA,
  TRANSPOSITION_MODEL_VERSION,
  calculateRelativeAirMass,
  calculateTransposition,
  normalizeTranspositionConfiguration,
  validateTranspositionConfiguration,
  type TranspositionConfiguration,
  type TranspositionModel,
} from "./transposition.ts";
import { TERRAIN_MODEL_VERSION, terrainCrossAxisTiltsDeg } from "./terrain.ts";
import {
  GRID_NETWORK_MODEL_VERSION,
  calculateRadialGridNetwork,
  validateGridNetwork,
} from "./grid-network.ts";

export {
  interpolateHorizonElevation,
  parseHorizonCsv,
  pvsystAzimuthToCompass,
};
export type { HorizonCsvParseResult, HorizonPoint };
export type { NearShadingSceneConfiguration };

export const SIMULATION_MODEL_VERSION = "PVBR Interval 1.9";
export const SIMULATION_INPUT_SCHEMA_VERSION = 15 as const;

export type ClimateSite = {
  id: string;
  city: string;
  state: string;
  latitude: number;
  longitude: number;
  timeZone: number;
  annualGhiKwhM2: number;
  meanTemperatureC: number;
  seasonalTemperatureAmplitudeC: number;
  dailyTemperatureAmplitudeC: number;
  monthlySkyFactors: number[];
};

export type WeatherRecord = {
  month: number;
  dayOfMonth: number;
  dayOfYear: number;
  hour: number;
  ghiWm2: number;
  dniWm2: number | null;
  dhiWm2: number | null;
  tempAirC: number;
  windSpeedMs: number;
};

export type ClimateDataset = {
  source: ClimateSourceKind;
  label: string;
  checksum: string;
  latitude: number;
  longitude: number;
  timeZone: number;
  records: WeatherRecord[];
  /** Duração de cada registro. O núcleo aceita 5, 10, 15, 30 ou 60 minutos. */
  intervalMinutes?: 5 | 10 | 15 | 30 | 60;
  annualGhiKwhM2: number;
  meanTemperatureC: number;
  year?: number;
  timeStandard?: "civil" | "LST" | "UTC";
  apiVersion?: string;
  retrievedAt?: string;
  /** Presente somente quando `source` é `tmy`. */
  tmyComposition?: TmyCompositionSummary;
  /** Resultado agregado do controle radiométrico e de proveniência. */
  quality?: BankableClimateQualitySummary;
  /** Presente na série de consenso e preservado após o ajuste MCP. */
  multiSourceConsensus?: MultiSourceClimateConsensusSummary;
  warnings: string[];
};

export type WeatherCsvParseResult = {
  dataset: ClimateDataset | null;
  errors: string[];
  warnings: string[];
};

export type NasaPowerParseResult = WeatherCsvParseResult;

export type NasaPowerPayload = {
  header?: {
    api?: { version?: string };
    fill_value?: number;
    time_standard?: string;
  };
  geometry?: { coordinates?: number[] };
  properties?: {
    parameter?: Record<string, Record<string, number>>;
  };
};

export type ConsumptionProfileKind = "zero" | "constant" | "residential" | "commercial" | "industrial";

export type ConsumptionProfile =
  | { kind: "zero" }
  | { kind: ConsumptionProfileKind; monthlyKwh: number[] };

export type BatteryDispatchStrategy = "self-consumption" | "peak-shaving" | "tou";

export type SimulationConfiguration = {
  schemaVersion: 6;
  systemType?: "on-grid" | "off-grid" | "hybrid" | "pumping";
  transposition: TranspositionConfiguration;
  tiltDeg: number;
  azimuthDeg: number;
  albedo: number;
  diffuseModel?: "isotropic" | "perez-anisotropic";
  albedoModel?: "constant" | "bidirectional";
  iamB0: number;
  /**
   * Modelo de IAM. Ausente significa ASHRAE com o `iamB0` acima, que é o
   * comportamento histórico: nenhum projeto existente muda de resultado.
   */
  iamModel?: IamModel;
  thermalU0Wm2K: number;
  thermalU1Wm2KPerMs: number;
  soilingMonthlyPercent: number[];
  moduleQualityLossPercent: number;
  lidLossPercent: number;
  letidLossPercent: number;
  mismatchPercent: number;
  dcWiringLossPercentAtStc: number;
  dcCableCrossSectionSqMm?: number;
  acWiringLossPercentAtNominal: number;
  transformerIronLossKw: number;
  transformerCopperLossPercentAtNominal: number;
  transformerDisconnectAtNight: boolean;
  auxiliaryDayPowerKw: number;
  auxiliaryProportionalPercent: number;
  auxiliaryNightPowerKw: number;
  availabilityLossPercent: number;
  gridPowerLimitKw: number;
  batteryCapacityKwh: number;
  batteryEfficiencyPercent: number;
  /** Estado inicial explícito; evita energia inicial invisível no balanço. */
  batteryInitialStateOfChargePercent: number;
  batteryMinimumStateOfChargePercent: number;
  batteryMaximumStateOfChargePercent: number;
  batteryTechnology?: "lead-acid" | "lithium-ion";
  batterySelfDischargePercentPerMonth: number;
  batteryInitialStateOfHealthPercent: number;
  batteryCalendarDegradationPercentPerYear: number;
  batteryCycleLifeFullEquivalent: number;
  batteryEndOfLifeCapacityPercent: number;
  batteryMaxChargeKw: number;
  batteryMaxDischargeKw: number;
  batteryDispatchStrategy?: BatteryDispatchStrategy;
  peakShavingThresholdKw?: number;
  touPeakStartHour?: number;
  touPeakEndHour?: number;
  /** Ano civil usado para excluir fins de semana e feriados dos postos de ponta. */
  touReferenceYear?: number;
  batteryChargeFromGrid?: boolean;
  auxiliaryGeneratorCapacityKw?: number;
  auxiliaryGeneratorEfficiencyPercent?: number;
  auxiliaryGeneratorMinimumLoadPercent?: number;
  waterDemandM3PerDay?: number;
  waterHeadM?: number;
  pumpEfficiencyPercent?: number;
  pumpNominalPowerKw?: number;
  pumpMinimumPowerPercent?: number;
  pumpMaximumFlowM3h?: number;
  waterTankCapacityM3?: number;
  waterTankInitialFillPercent?: number;
  pumpOperatingCurve?: PumpOperatingPoint[];
  consumptionProfile: ConsumptionProfile;
  horizonProfile: HorizonPoint[];
  /** Compatibilidade com configurações salvas antes da Fase 5. */
  soilingPercent?: number;
  /** Compatibilidade com configurações salvas antes da Fase 5. */
  wiringPercent?: number;
};

export type MonthlySimulationResult = {
  month: number;
  energyKwh: number;
  ghiKwhM2: number;
  poaKwhM2: number;
  poaAfterHorizonKwhM2: number;
  poaAfterNearShadingKwhM2: number;
  effectivePoaKwhM2: number;
  gridImportKwh: number;
  netGridEnergyKwh: number;
  performanceRatioPercent: number;
  poaGlobalKwh: number;
  poaEffectiveKwh: number;
  dcKwh: number;
  acKwh: number;
  inverterLossKwh: number;
  acLossKwh: number;
  reactiveEnergyKvarh: number;
  nearShadingLossKwh: number;
  consumptionKwh: number;
  batteryChargeKwh: number;
  batteryDischargeKwh: number;
  dumpedEnergyKwh: number;
  exportKwh: number;
  lossOfLoadKwh: number;
  gridImportPeakKwh?: number;
  gridImportOffPeakKwh?: number;
  gridImportPeakDemandKw?: number;
  gridImportOffPeakDemandKw?: number;
  exportPeakKwh?: number;
  exportOffPeakKwh?: number;
  energyPeakKwh?: number;
  energyOffPeakKwh?: number;
  generatorEnergyKwh?: number;
  waterPumpedM3?: number;
  waterShortageM3?: number;
};

export type MonthlySubarraySimulationResult = {
  month: number;
  acEnergyBeforePlantLossesKwh: number;
  dcEnergyAfterWiringKwh: number;
  frontPoaKwhM2: number;
  rearPoaKwhM2: number;
  bifacialContributionKwhM2: number;
  bifacialDcGainKwh: number;
};

export type SubarraySimulationResult = {
  id: string;
  label: string;
  orientationKind: PvSubarrayConfiguration["orientation"]["kind"];
  moduleId: string;
  inverterId: string;
  totalModules: number;
  dcPowerKw: number;
  acPowerKw: number;
  annualAcEnergyBeforePlantLossesKwh: number;
  annualDcEnergyAfterWiringKwh: number;
  annualFrontPoaKwhM2: number;
  annualRearPoaKwhM2: number;
  annualBifacialContributionKwhM2: number;
  annualBifacialDcGainKwh: number;
  peakAcPowerKw: number;
  minimumTrackerRotationDeg: number | null;
  maximumTrackerRotationDeg: number | null;
  trackerNightStowHours: number;
  trackerWindStowHours: number;
  moduleLayoutHoursApplied: number;
  moduleLayoutSeriesMismatchLossKwh: number;
  moduleLayoutParallelMismatchLossKwh: number;
  moduleLayoutInterconnectLossKwh: number;
  moduleLayoutHotSpotHours: number;
  moduleLayoutZenerHours: number;
  moduleLayoutMaxCellDissipationW: number;
  moduleLayoutEstimatedMaxCellTemperatureC: number;
  monthly: MonthlySubarraySimulationResult[];
};

export type SimulationLoss = {
  id: string;
  label: string;
  stage: "irradiance" | "dc" | "ac" | "grid";
  inputEnergyKwh: number;
  outputEnergyKwh: number;
  energyKwh: number;
  percentOfInput: number;
  percentOfReference: number;
  kind: "loss" | "gain";
};

/** Trilha transitória produzida apenas para auditoria e paridade horária. */
export type HourlySimulationTraceRecord = {
  hourIndex: number;
  month: number;
  day: number;
  dayOfYear: number;
  hourCenter: number;
  ghiKwhM2: number;
  poaKwhM2: number;
  poaAfterHorizonKwhM2: number;
  poaAfterNearShadingKwhM2: number;
  effectivePoaKwhM2: number;
  idealDcKwh: number;
  afterHorizonKwh: number;
  afterNearShadingKwh: number;
  afterIamKwh: number;
  afterBifacialKwh: number;
  afterSoilingKwh: number;
  temperatureAdjustedDcKwh: number;
  afterNearShadingElectricalKwh: number;
  afterModuleQualityKwh: number;
  afterLidKwh: number;
  afterLetidKwh: number;
  afterMismatchKwh: number;
  afterDcWiringKwh: number;
  afterOperatingPointKwh: number;
  inverterUnclippedKwh: number;
  inverterClippedKwh: number;
  afterAvailabilityKwh: number;
  afterReactivePowerKwh: number;
  afterAcWiringKwh: number;
  afterTransformerKwh: number;
  afterAuxiliaryKwh: number;
  afterGridLimitKwh: number;
  pvGenerationKwh: number;
  exportKwh: number;
  gridImportKwh: number;
  netGridEnergyKwh: number;
  consumptionKwh: number;
  unavailable: boolean;
  mpptVoltageClamped: boolean;
  mpptCurrentClamped: boolean;
  mpptOvervoltageBlocked: boolean;
};

export type SimulationRunOptions = {
  /** Não habilitar no fluxo normal: adiciona um registro por passo ao retorno. */
  includeHourlyTrace?: boolean;
};

export type SimulationResult = {
  modelVersion: string;
  transpositionModelVersion: typeof TRANSPOSITION_MODEL_VERSION;
  inputFingerprint: string;
  climateSource: ClimateSourceKind;
  climateLabel: string;
  climateChecksum: string;
  climateYear?: number;
  climateTimeStandard?: "civil" | "LST" | "UTC";
  climateRetrievedAt?: string;
  /** Composição do ano típico, quando a série é um TMY. */
  climateTmyComposition?: TmyCompositionSummary;
  recordCount: number;
  intervalMinutes: number;
  latitude: number;
  longitude: number;
  timeZone: number;
  configuration: SimulationConfiguration;
  sceneConfiguration: NearShadingSceneConfiguration;
  plantConfiguration: PlantConfiguration;
  trackerModelVersion: typeof TRACKER_MODEL_VERSION | null;
  bifacialModelVersion: typeof BIFACIAL_MODEL_VERSION | null;
  subarrays: SubarraySimulationResult[];
  annualRearPoaKwhM2: number;
  annualBifacialContributionKwhM2: number;
  annualBifacialDcGainKwh: number;
  annualEnergyKwh: number;
  annualEnergyMwh: number;
  specificYieldKwhKwp: number;
  performanceRatioPercent: number;
  capacityFactorPercent: number;
  annualGhiKwhM2: number;
  annualPoaKwhM2: number;
  annualPoaAfterHorizonKwhM2: number;
  annualPoaAfterNearShadingKwhM2: number;
  annualEffectivePoaKwhM2: number;
  horizonBlockedHours: number;
  horizonSkyViewFactor: number;
  nearShadingModelVersion: string;
  nearShadingSceneFingerprint: string;
  nearShadingBlockedHours: number;
  nearShadingSkyViewFactor: number;
  nearShadingElectricalLossKwh: number;
  moduleLayoutModelVersion: typeof MODULE_LAYOUT_MODEL_VERSION | null;
  moduleLayoutMode: "automatic-2.5d" | "regular-rows" | "hybrid" | null;
  moduleLayoutHoursApplied: number;
  moduleLayoutTopologyFingerprint: string | null;
  annualModuleLayoutSeriesMismatchLossKwh: number;
  annualModuleLayoutParallelMismatchLossKwh: number;
  annualModuleLayoutInterconnectLossKwh: number;
  moduleLayoutHotSpotHours: number;
  moduleLayoutZenerHours: number;
  moduleLayoutMaxCellDissipationW: number;
  moduleLayoutEstimatedMaxCellTemperatureC: number;
  /** Modelo de ponto de operação: exige curva I–V one-diode em todos os campos. */
  operatingPointModelVersion: typeof OPERATING_POINT_MODEL_VERSION | null;
  /** Eletrônica por módulo aplicada, quando todos os campos a usam. */
  moduleElectronicsModelVersion:
    | typeof MODULE_ELECTRONICS_MODEL_VERSION
    | null;
  moduleElectronicsKind: "optimizer" | "microinverter" | null;
  /** Como a eficiência do inversor foi obtida neste cálculo. */
  inverterPowerModel: ReturnType<typeof inverterPowerModel>;
  mpptVoltageClampedHours: number;
  mpptCurrentClampedHours: number;
  mpptOvervoltageBlockedHours: number;
  unavailabilityHours: number;
  annualReactiveEnergyKvarh: number;
  peakReactivePowerKvar: number;
  peakApparentPowerKva: number;
  gridNetworkModelVersion: typeof GRID_NETWORK_MODEL_VERSION | null;
  annualGridNetworkLossKwh: number;
  minimumGridBusVoltagePu: number;
  maximumGridBusVoltagePu: number;
  maximumGridBranchLoadingPercent: number;
  annualInverterAuxiliaryConsumptionKwh: number;
  reactivePowerCurtailmentKwh: number;
  minimumOperatingPowerFactor: number;
  annualExportEnergyKwh: number;
  annualGridImportKwh: number;
  annualNetGridEnergyKwh: number;
  /** Geração FV AC positiva no ponto de conexão, antes do atendimento da carga. */
  annualPvGenerationKwh: number;
  annualPlantConsumptionKwh: number;
  annualConsumptionKwh: number;
  annualSelfConsumptionKwh: number;
  annualLoadServedKwh: number;
  annualBatteryChargeKwh: number;
  annualBatteryDischargeKwh: number;
  annualBatteryLossKwh: number;
  annualBatterySelfDischargeKwh: number;
  annualBatteryEquivalentFullCycles: number;
  /**
   * Fadiga eletroquímica acumulada no ano, em ciclos equivalentes ponderados
   * pela profundidade de descarga. Diferente de `annualBatteryEquivalentFullCycles`,
   * que conta energia: dez ciclos rasos desgastam menos que um profundo.
   */
  annualBatteryElectrochemicalFatigue: number;
  batteryUsableWindowKwh: number;
  batteryStateOfHealthPercent: number;
  batteryInitialStateOfChargeKwh: number;
  batteryFinalStateOfChargeKwh: number;
  annualDumpedEnergyKwh: number;
  annualLossOfLoadKwh: number;
  lossOfLoadHours: number;
  lossOfLoadProbabilityPercent: number;
  annualGeneratorEnergyKwh: number;
  annualGeneratorFuelInputKwh: number;
  annualGeneratorDumpedEnergyKwh: number;
  generatorOperatingHours: number;
  generatorStartCount: number;
  annualWaterPumpedM3: number;
  annualWaterShortageM3: number;
  annualPumpElectricalEnergyKwh: number;
  pumpOperatingHours: number;
  waterServiceLevelPercent: number;
  finalWaterTankVolumeM3: number;
  energyBalanceResidualKwh: number;
  peakAcPowerKw: number;
  monthly: MonthlySimulationResult[];
  /**
   * Energia perdida por forçar tensão comum entre orientações numa mesma
   * entrada MPPT. Já está descontada da energia final; existe separada porque
   * é a única perda que se elimina mudando a LIGAÇÃO, não o equipamento.
   */
  annualOrientationMixingLossKwh: number;
  /** Ausente em simulações normais para manter persistência e mensagens leves. */
  hourlyTrace?: HourlySimulationTraceRecord[];
  losses: SimulationLoss[];
  warnings: string[];
};

/**
 * Devolve o resultado sem a trilha horária, para gravação.
 *
 * A trilha é derivada e recalculável, e um ano inteiro dela passa de 4 MB em
 * JSON — sozinha estouraria a cota de ~5 MB do armazenamento local do
 * navegador. Quem for PERSISTIR um resultado passa por aqui; quem só o exibe
 * ou exporta usa o resultado completo, que vive em memória.
 *
 * Existe como função pura, e não como um `delete` solto na tela, porque assim
 * o invariante fica sob teste.
 */
export function withoutHourlyTrace(result: SimulationResult): SimulationResult {
  const persistable = { ...result };
  delete persistable.hourlyTrace;
  return persistable;
}

export type SimulationValidation = {
  id: string;
  severity: "error" | "warning";
  message: string;
};

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const DEFAULT_MONTHLY_SKY = [
  0.73, 0.75, 0.81, 0.88, 0.92, 0.95, 0.95, 0.96, 0.92, 0.85, 0.78, 0.73,
];

export const CLIMATE_SITES: ClimateSite[] = [
  {
    id: "piracicaba-sp",
    city: "Piracicaba",
    state: "SP",
    latitude: -22.725,
    longitude: -47.649,
    timeZone: -3,
    annualGhiKwhM2: 1840,
    meanTemperatureC: 22.4,
    seasonalTemperatureAmplitudeC: 3.8,
    dailyTemperatureAmplitudeC: 5.2,
    monthlySkyFactors: [
      0.72, 0.74, 0.8, 0.88, 0.94, 0.97, 0.97, 0.98, 0.94, 0.86, 0.78, 0.72,
    ],
  },
  {
    id: "guarulhos-sp",
    city: "Guarulhos",
    state: "SP",
    latitude: -23.454,
    longitude: -46.533,
    timeZone: -3,
    annualGhiKwhM2: 1720,
    meanTemperatureC: 20.2,
    seasonalTemperatureAmplitudeC: 4.1,
    dailyTemperatureAmplitudeC: 4.6,
    monthlySkyFactors: [
      0.68, 0.7, 0.77, 0.86, 0.93, 0.96, 0.96, 0.97, 0.92, 0.83, 0.74, 0.68,
    ],
  },
  {
    id: "petrolina-pe",
    city: "Petrolina",
    state: "PE",
    latitude: -9.389,
    longitude: -40.503,
    timeZone: -3,
    annualGhiKwhM2: 2200,
    meanTemperatureC: 26.4,
    seasonalTemperatureAmplitudeC: 2.1,
    dailyTemperatureAmplitudeC: 5.8,
    monthlySkyFactors: [
      0.82, 0.8, 0.79, 0.83, 0.9, 0.95, 0.98, 0.99, 0.99, 0.96, 0.9, 0.85,
    ],
  },
  {
    id: "belo-horizonte-mg",
    city: "Belo Horizonte",
    state: "MG",
    latitude: -19.916,
    longitude: -43.934,
    timeZone: -3,
    annualGhiKwhM2: 1900,
    meanTemperatureC: 21.5,
    seasonalTemperatureAmplitudeC: 3.3,
    dailyTemperatureAmplitudeC: 5,
    monthlySkyFactors: [
      0.7, 0.72, 0.79, 0.88, 0.94, 0.97, 0.98, 0.98, 0.94, 0.85, 0.76, 0.7,
    ],
  },
];

const GENERIC_SITE: ClimateSite = {
  id: "brasil-referencia",
  city: "Brasil central",
  state: "BR",
  latitude: -15.794,
  longitude: -47.882,
  timeZone: -3,
  annualGhiKwhM2: 1850,
  meanTemperatureC: 23,
  seasonalTemperatureAmplitudeC: 2.8,
  dailyTemperatureAmplitudeC: 5,
  monthlySkyFactors: DEFAULT_MONTHLY_SKY,
};

export const DEFAULT_SIMULATION_CONFIGURATION: SimulationConfiguration = {
  schemaVersion: 6,
  transposition: {
    schemaVersion: 1,
    model: "perez-ineichen",
  },
  tiltDeg: 0,
  azimuthDeg: 0,
  albedo: 0.2,
    diffuseModel: "isotropic",
    albedoModel: "constant",
  iamB0: 0.05,
  thermalU0Wm2K: 29.0,
  thermalU1Wm2KPerMs: 0,
  soilingMonthlyPercent: Array.from({ length: 12 }, () => 2),
  moduleQualityLossPercent: -0.8,
  lidLossPercent: 1.5,
  letidLossPercent: 0,
  mismatchPercent: 2.0,
  dcWiringLossPercentAtStc: 1.5,
  acWiringLossPercentAtNominal: 1.5,
  transformerIronLossKw: 0,
  transformerCopperLossPercentAtNominal: 0,
  transformerDisconnectAtNight: false,
  auxiliaryDayPowerKw: 0,
  auxiliaryProportionalPercent: 0,
  auxiliaryNightPowerKw: 0,
  availabilityLossPercent: 2.0,
  gridPowerLimitKw: 0,
  batteryCapacityKwh: 0,
  batteryEfficiencyPercent: 95,
  batteryInitialStateOfChargePercent: 50,
  batteryMinimumStateOfChargePercent: 10,
  batteryMaximumStateOfChargePercent: 100,
  batterySelfDischargePercentPerMonth: 0.2,
  batteryInitialStateOfHealthPercent: 100,
  batteryCalendarDegradationPercentPerYear: 1.5,
  batteryCycleLifeFullEquivalent: 6000,
  batteryEndOfLifeCapacityPercent: 70,
  batteryMaxChargeKw: 0,
  batteryMaxDischargeKw: 0,
  batteryDispatchStrategy: "self-consumption",
  peakShavingThresholdKw: 0,
  touPeakStartHour: 18,
  touPeakEndHour: 21,
  touReferenceYear: 2026,
  batteryChargeFromGrid: false,
  systemType: "on-grid",
  auxiliaryGeneratorCapacityKw: 0,
  auxiliaryGeneratorEfficiencyPercent: 30,
  auxiliaryGeneratorMinimumLoadPercent: 25,
  waterDemandM3PerDay: 10,
  waterHeadM: 20,
  pumpEfficiencyPercent: 50,
  pumpNominalPowerKw: 10,
  pumpMinimumPowerPercent: 20,
  pumpMaximumFlowM3h: 0,
  waterTankCapacityM3: 5,
  waterTankInitialFillPercent: 50,
  pumpOperatingCurve: [],
  consumptionProfile: { kind: "zero" },
  horizonProfile: [],
};

function toRadians(value: number) {
  return (value * Math.PI) / 180;
}

function toDegrees(value: number) {
  return (value * 180) / Math.PI;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(maximum, Math.max(minimum, value));
}

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function dayOfYear(month: number, day: number) {
  return (
    DAYS_IN_MONTH.slice(0, Math.max(0, month - 1)).reduce(
      (sum, days) => sum + days,
      0,
    ) + day
  );
}

function easterSundayUtc(year: number) {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function monthDayAtOffset(date: Date, offsetDays: number) {
  const shifted = new Date(date.getTime() + offsetDays * 86_400_000);
  return `${shifted.getUTCMonth() + 1}-${shifted.getUTCDate()}`;
}

export function isBrazilianTariffPeakPeriod(
  year: number,
  month: number,
  day: number,
  hour: number,
  peakStartHour: number,
  peakEndHour: number,
) {
  if (hour < peakStartHour || hour >= peakEndHour) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  const monthDay = `${month}-${day}`;
  const easter = easterSundayUtc(year);
  const holidays = new Set([
    "1-1",
    monthDayAtOffset(easter, -47),
    monthDayAtOffset(easter, -2),
    "4-21",
    "5-1",
    monthDayAtOffset(easter, 60),
    "9-7",
    "10-12",
    "11-2",
    "11-15",
    "12-25",
  ]);
  return !holidays.has(monthDay);
}

export function calendarFromIndex(index: number) {
  if (!Number.isFinite(index) || index < 0 || index > 8760) {
    throw new Error(`Índice horário inválido: ${index}`);
  }
  const dayIndex = Math.floor(index / 24);
  let remainingDays = dayIndex;
  let month = 1;
  while (month <= 12 && remainingDays >= DAYS_IN_MONTH[month - 1]) {
    remainingDays -= DAYS_IN_MONTH[month - 1];
    month += 1;
  }

  return {
    month: Math.min(month, 12),
    dayOfMonth: remainingDays + 1,
    dayOfYear: dayIndex + 1,
    hour: (index % 24) + 0.5,
  };
}

export function resolveClimateSite(city: string, state: string): ClimateSite {
  const normalizedCity = normalizeText(city);
  const normalizedState = normalizeText(state);
  return (
    CLIMATE_SITES.find(
      (site) =>
        normalizeText(site.city) === normalizedCity &&
        normalizeText(site.state) === normalizedState,
    ) ?? { ...GENERIC_SITE, city: city || GENERIC_SITE.city, state: state || "BR" }
  );
}

export function climateSiteFromCoordinates(
  city: string,
  state: string,
  latitude: number | undefined,
  longitude: number | undefined,
) {
  const reference = resolveClimateSite(city, state);
  if (
    latitude === undefined ||
    longitude === undefined ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude)
  ) {
    return reference;
  }
  return {
    ...reference,
    id: `coordinates-${latitude.toFixed(4)}-${longitude.toFixed(4)}`,
    city: city || reference.city,
    state: state || reference.state,
    latitude,
    longitude,
    timeZone: Math.max(-5, Math.min(-2, Math.round(longitude / 15))),
  };
}

export function isResolvedClimateSite(site: ClimateSite) {
  return (
    site.id !== GENERIC_SITE.id &&
    Number.isFinite(site.latitude) &&
    Number.isFinite(site.longitude) &&
    site.latitude >= -34 &&
    site.latitude <= 6 &&
    site.longitude >= -75 &&
    site.longitude <= -32
  );
}

export function defaultSimulationConfiguration(
  latitude: number,
): SimulationConfiguration {
  return {
    ...DEFAULT_SIMULATION_CONFIGURATION,
    tiltDeg: clamp(Math.round(Math.abs(latitude)), 10, 30),
    soilingMonthlyPercent: [...DEFAULT_SIMULATION_CONFIGURATION.soilingMonthlyPercent],
    horizonProfile: [],
  };
}

type LegacySimulationConfiguration = Omit<
  Partial<SimulationConfiguration>,
  "schemaVersion" | "transposition"
> & {
  schemaVersion?: number;
  transposition?: Partial<TranspositionConfiguration> | TranspositionModel | null;
  soilingPercent?: number;
  wiringPercent?: number;
};

export function normalizeSimulationConfiguration(
  configuration: LegacySimulationConfiguration | null | undefined,
  latitude = -20,
): SimulationConfiguration {
  const defaults = defaultSimulationConfiguration(latitude);
  const legacySoiling = Number.isFinite(configuration?.soilingPercent)
    ? configuration!.soilingPercent!
    : defaults.soilingMonthlyPercent[0];
  const soilingMonthlyPercent =
    Number.isFinite(configuration?.soilingPercent)
      ? Array.from({ length: 12 }, () => legacySoiling)
      : Array.isArray(configuration?.soilingMonthlyPercent) &&
    configuration.soilingMonthlyPercent.length === 12
      ? configuration.soilingMonthlyPercent.map(Number)
      : Array.from({ length: 12 }, () => legacySoiling);
  const dcWiringLossPercentAtStc = Number.isFinite(
    configuration?.wiringPercent,
  )
    ? configuration!.wiringPercent!
    : Number.isFinite(configuration?.dcWiringLossPercentAtStc)
      ? configuration!.dcWiringLossPercentAtStc!
      : defaults.dcWiringLossPercentAtStc;
  const horizonProfile = Array.isArray(configuration?.horizonProfile)
    ? configuration.horizonProfile
        .map((point) => ({
          azimuthDeg: Number(point.azimuthDeg),
          elevationDeg: Number(point.elevationDeg),
        }))
        .sort((first, second) => first.azimuthDeg - second.azimuthDeg)
    : [];
  const transposition = normalizeTranspositionConfiguration(
    configuration?.transposition ??
      // Configurações anteriores ao schema 3 usavam difusa isotrópica.
      (configuration && (configuration.schemaVersion ?? 0) < 3
        ? "isotropic"
        : defaults.transposition),
  );

  return {
    ...defaults,
    ...configuration,
    schemaVersion: 6,
    transposition,
    soilingMonthlyPercent,
    dcWiringLossPercentAtStc,
    transformerDisconnectAtNight:
      configuration?.transformerDisconnectAtNight ??
      defaults.transformerDisconnectAtNight,
    horizonProfile,
    soilingPercent: undefined,
    wiringPercent: undefined,
    batteryMaxDischargeKw:
      configuration?.batteryMaxDischargeKw ?? defaults.batteryMaxDischargeKw,
    batteryInitialStateOfChargePercent:
      configuration?.batteryInitialStateOfChargePercent ??
      defaults.batteryInitialStateOfChargePercent,
    batteryMinimumStateOfChargePercent:
      configuration?.batteryMinimumStateOfChargePercent ??
      defaults.batteryMinimumStateOfChargePercent,
    batteryMaximumStateOfChargePercent:
      configuration?.batteryMaximumStateOfChargePercent ??
      defaults.batteryMaximumStateOfChargePercent,
    batterySelfDischargePercentPerMonth:
      configuration?.batterySelfDischargePercentPerMonth ??
      defaults.batterySelfDischargePercentPerMonth,
    batteryInitialStateOfHealthPercent:
      configuration?.batteryInitialStateOfHealthPercent ??
      defaults.batteryInitialStateOfHealthPercent,
    batteryCalendarDegradationPercentPerYear:
      configuration?.batteryCalendarDegradationPercentPerYear ??
      defaults.batteryCalendarDegradationPercentPerYear,
    batteryCycleLifeFullEquivalent:
      configuration?.batteryCycleLifeFullEquivalent ??
      defaults.batteryCycleLifeFullEquivalent,
    batteryEndOfLifeCapacityPercent:
      configuration?.batteryEndOfLifeCapacityPercent ??
      defaults.batteryEndOfLifeCapacityPercent,
    batteryDispatchStrategy: configuration?.batteryDispatchStrategy ?? defaults.batteryDispatchStrategy,
    peakShavingThresholdKw: configuration?.peakShavingThresholdKw ?? defaults.peakShavingThresholdKw,
    touPeakStartHour: configuration?.touPeakStartHour ?? defaults.touPeakStartHour,
    touPeakEndHour: configuration?.touPeakEndHour ?? defaults.touPeakEndHour,
    touReferenceYear: configuration?.touReferenceYear ?? defaults.touReferenceYear,
    batteryChargeFromGrid: configuration?.batteryChargeFromGrid ?? defaults.batteryChargeFromGrid,
    systemType: configuration?.systemType ?? defaults.systemType,
    auxiliaryGeneratorCapacityKw: configuration?.auxiliaryGeneratorCapacityKw ?? defaults.auxiliaryGeneratorCapacityKw,
    auxiliaryGeneratorEfficiencyPercent: configuration?.auxiliaryGeneratorEfficiencyPercent ?? defaults.auxiliaryGeneratorEfficiencyPercent,
    auxiliaryGeneratorMinimumLoadPercent: configuration?.auxiliaryGeneratorMinimumLoadPercent ?? defaults.auxiliaryGeneratorMinimumLoadPercent,
    waterDemandM3PerDay: configuration?.waterDemandM3PerDay ?? defaults.waterDemandM3PerDay,
    waterHeadM: configuration?.waterHeadM ?? defaults.waterHeadM,
    pumpEfficiencyPercent: configuration?.pumpEfficiencyPercent ?? defaults.pumpEfficiencyPercent,
    pumpNominalPowerKw: configuration?.pumpNominalPowerKw ?? defaults.pumpNominalPowerKw,
    pumpMinimumPowerPercent: configuration?.pumpMinimumPowerPercent ?? defaults.pumpMinimumPowerPercent,
    pumpMaximumFlowM3h: configuration?.pumpMaximumFlowM3h ?? defaults.pumpMaximumFlowM3h,
    waterTankCapacityM3: configuration?.waterTankCapacityM3 ?? defaults.waterTankCapacityM3,
    waterTankInitialFillPercent: configuration?.waterTankInitialFillPercent ?? defaults.waterTankInitialFillPercent,
    pumpOperatingCurve: Array.isArray(configuration?.pumpOperatingCurve)
      ? configuration.pumpOperatingCurve
          .map((point) => ({ flowM3h: Number(point.flowM3h), headM: Number(point.headM), efficiencyPercent: Number(point.efficiencyPercent) }))
          .sort((first, second) => first.flowM3h - second.flowM3h)
      : [],
    consumptionProfile: configuration?.consumptionProfile ?? defaults.consumptionProfile,
  };
}

export function calculateSolarPosition(
  dayNumber: number,
  localHour: number,
  latitude: number,
  longitude: number,
  timeZone: number,
) {
  const fractionalYear =
    ((2 * Math.PI) / 365) *
    (dayNumber - 1 + (localHour - 12) / 24);
  const equationOfTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(fractionalYear) -
      0.032077 * Math.sin(fractionalYear) -
      0.014615 * Math.cos(2 * fractionalYear) -
      0.040849 * Math.sin(2 * fractionalYear));
  const declination =
    0.006918 -
    0.399912 * Math.cos(fractionalYear) +
    0.070257 * Math.sin(fractionalYear) -
    0.006758 * Math.cos(2 * fractionalYear) +
    0.000907 * Math.sin(2 * fractionalYear) -
    0.002697 * Math.cos(3 * fractionalYear) +
    0.00148 * Math.sin(3 * fractionalYear);
  const timeOffsetMinutes =
    equationOfTime + 4 * longitude - 60 * timeZone;
  let trueSolarMinutes = localHour * 60 + timeOffsetMinutes;
  trueSolarMinutes = ((trueSolarMinutes % 1440) + 1440) % 1440;
  let hourAngleDeg = trueSolarMinutes / 4 - 180;
  if (hourAngleDeg < -180) hourAngleDeg += 360;

  const latitudeRad = toRadians(latitude);
  const hourAngleRad = toRadians(hourAngleDeg);
  const cosZenith = clamp(
    Math.sin(latitudeRad) * Math.sin(declination) +
      Math.cos(latitudeRad) *
        Math.cos(declination) *
        Math.cos(hourAngleRad),
    -1,
    1,
  );
  const zenithDeg = toDegrees(Math.acos(cosZenith));
  const azimuthRad =
    Math.atan2(
      Math.sin(hourAngleRad),
      Math.cos(hourAngleRad) * Math.sin(latitudeRad) -
        Math.tan(declination) * Math.cos(latitudeRad),
    ) + Math.PI;
  const azimuthDeg = ((toDegrees(azimuthRad) % 360) + 360) % 360;

  return {
    zenithDeg,
    azimuthDeg,
    elevationDeg: 90 - zenithDeg,
    cosZenith: Math.max(0, cosZenith),
  };
}

/**
 * Correlação de Erbs (1982): fração difusa horária a partir do índice de
 * claridade. Exportada para que a síntese a partir de médias mensais use a
 * mesma decomposição do motor, em vez de uma segunda implementação.
 */
export function erbsDecomposition(
  ghiWm2: number,
  dayNumber: number,
  zenithDeg: number,
  cosZenith: number,
) {
  if (ghiWm2 <= 0 || zenithDeg > 87 || cosZenith <= 0) {
    return { dniWm2: 0, dhiWm2: Math.max(0, ghiWm2) };
  }

  const extraterrestrialNormal =
    1367 * (1 + 0.033 * Math.cos((2 * Math.PI * dayNumber) / 365));
  const clearnessIndex = clamp(
    ghiWm2 / (extraterrestrialNormal * Math.max(0.065, cosZenith)),
    0,
    1,
  );
  let diffuseFraction: number;
  if (clearnessIndex <= 0.22) {
    diffuseFraction = 1 - 0.09 * clearnessIndex;
  } else if (clearnessIndex <= 0.8) {
    diffuseFraction =
      0.9511 -
      0.1604 * clearnessIndex +
      4.388 * clearnessIndex ** 2 -
      16.638 * clearnessIndex ** 3 +
      12.336 * clearnessIndex ** 4;
  } else {
    diffuseFraction = 0.165;
  }
  const dhiWm2 = clamp(diffuseFraction, 0, 1) * ghiWm2;
  const dniWm2 = clamp((ghiWm2 - dhiWm2) / cosZenith, 0, 1400);
  return { dniWm2, dhiWm2 };
}

export function generateDemonstrationClimate(
  site: ClimateSite,
): ClimateDataset {
  const rawRecords: WeatherRecord[] = [];
  let rawAnnualGhi = 0;

  for (let index = 0; index < 8760; index += 1) {
    const calendar = calendarFromIndex(index);
    const solar = calculateSolarPosition(
      calendar.dayOfYear,
      calendar.hour,
      site.latitude,
      site.longitude,
      site.timeZone,
    );
    const skyFactor = site.monthlySkyFactors[calendar.month - 1] ?? 0.85;
    const deterministicVariation = clamp(
      0.92 +
        0.1 * Math.sin(calendar.dayOfYear * 1.73 + calendar.hour * 0.37) +
        0.05 * Math.sin(calendar.dayOfYear * 0.41),
      0.68,
      1.08,
    );
    const rawGhi =
      solar.cosZenith > 0
        ? 1000 * solar.cosZenith ** 0.78 * skyFactor * deterministicVariation
        : 0;
    const warmSeason = Math.cos(
      (2 * Math.PI * (calendar.dayOfYear - 20)) / 365,
    );
    const diurnalTemperature = Math.sin(
      (2 * Math.PI * (calendar.hour - 8)) / 24,
    );
    const tempAirC =
      site.meanTemperatureC +
      site.seasonalTemperatureAmplitudeC * warmSeason +
      site.dailyTemperatureAmplitudeC * diurnalTemperature;
    const windSpeedMs = clamp(
      2.1 +
        0.75 * Math.sin((2 * Math.PI * (calendar.hour - 10)) / 24) +
        0.35 * Math.sin(calendar.dayOfYear * 0.29),
      0.4,
      7,
    );

    rawAnnualGhi += rawGhi / 1000;
    rawRecords.push({
      ...calendar,
      ghiWm2: rawGhi,
      dniWm2: null,
      dhiWm2: null,
      tempAirC,
      windSpeedMs,
    });
  }

  const irradianceScale = site.annualGhiKwhM2 / rawAnnualGhi;
  const records = rawRecords.map((record) => {
    const ghiWm2 = clamp(record.ghiWm2 * irradianceScale, 0, 1200);
    const solar = calculateSolarPosition(
      record.dayOfYear,
      record.hour,
      site.latitude,
      site.longitude,
      site.timeZone,
    );
    const decomposition = erbsDecomposition(
      ghiWm2,
      record.dayOfYear,
      solar.zenithDeg,
      solar.cosZenith,
    );
    return { ...record, ghiWm2, ...decomposition };
  });
  const annualGhiKwhM2 = records.reduce(
    (sum, record) => sum + record.ghiWm2 / 1000,
    0,
  );
  const meanTemperatureC =
    records.reduce((sum, record) => sum + record.tempAirC, 0) /
    records.length;

  return {
    source: "demo",
    label: `Cenário demonstrativo · ${site.city}, ${site.state}`,
    checksum: weatherRecordsChecksum(records),
    latitude: site.latitude,
    longitude: site.longitude,
    timeZone: site.timeZone,
    records,
    annualGhiKwhM2,
    meanTemperatureC,
    warnings: [
      "Série sintética para validação do fluxo. Não substitui uma base TMY medida ou licenciada.",
    ],
  };
}

function checksumText(value: string, initialHash = 2166136261) {
  let hash = initialHash;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

/**
 * Identidade determinística da série normalizada. Além das 8.760 medições,
 * aceita metadados físicos/proveniência para impedir que produtos, locais ou
 * versões diferentes sejam tratados como o mesmo clima.
 */
export function weatherRecordsChecksum(
  records: WeatherRecord[],
  identity: Record<string, string | number | boolean | null | undefined> = {},
) {
  let hash = 2166136261;
  const identityText = Object.entries(identity)
    .filter(([, value]) => value !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${String(value)}`)
    .join("|");
  hash = checksumText(identityText, hash);
  for (const record of records) {
    const serialized = [
      record.month,
      record.dayOfMonth,
      record.hour,
      record.ghiWm2,
      record.dniWm2 ?? "",
      record.dhiWm2 ?? "",
      record.tempAirC,
      record.windSpeedMs,
    ].join("|");
    hash = checksumText(serialized, hash);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function nasaParameter(
  payload: NasaPowerPayload,
  name: string,
) {
  return payload.properties?.parameter?.[name] ?? null;
}

function isMissingNasaValue(value: number | undefined, fillValue: number) {
  return (
    value === undefined ||
    !Number.isFinite(value) ||
    Math.abs(value - fillValue) < 0.0001
  );
}

export function parseNasaPowerClimate(
  payload: NasaPowerPayload,
  options: {
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    year: number;
    retrievedAt?: string;
  },
): NasaPowerParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const ghiSeries = nasaParameter(payload, "ALLSKY_SFC_SW_DWN");
  const dniSeries = nasaParameter(payload, "ALLSKY_SFC_SW_DNI");
  const dhiSeries = nasaParameter(payload, "ALLSKY_SFC_SW_DIFF");
  const temperatureSeries = nasaParameter(payload, "T2M");
  const windSeries = nasaParameter(payload, "WS10M");
  if (!ghiSeries || !temperatureSeries) {
    return {
      dataset: null,
      errors: [
        "A resposta NASA POWER não contém GHI e temperatura horária.",
      ],
      warnings,
    };
  }

  const fillValue = payload.header?.fill_value ?? -999;
  if (
    payload.header?.time_standard &&
    payload.header.time_standard.toUpperCase() !== "LST"
  ) {
    return {
      dataset: null,
      errors: ["A resposta NASA POWER não está em hora solar local (LST)."],
      warnings,
    };
  }
  const keys = Object.keys(ghiSeries)
    .filter((key) => key.startsWith(String(options.year)))
    .filter((key) => key.slice(4, 8) !== "0229")
    .sort();
  const leapDayRemoved = Object.keys(ghiSeries).some(
    (key) => key.startsWith(String(options.year)) && key.slice(4, 8) === "0229",
  );
  if (keys.length !== 8760) {
    return {
      dataset: null,
      errors: [
        `A NASA POWER retornou ${keys.length.toLocaleString("pt-BR")} horas válidas para ${options.year}; eram esperadas 8.760.`,
      ],
      warnings,
    };
  }

  const timeZone = Math.max(
    -5,
    Math.min(-2, Math.round(options.longitude / 15)),
  );
  const records: WeatherRecord[] = [];
  let missingWindRows = 0;
  let recomposedComponentRows = 0;
  for (const [index, key] of keys.entries()) {
    const timestamp = key.match(/^(\d{4})(\d{2})(\d{2})(\d{2})$/);
    if (!timestamp) {
      if (errors.length < 6) errors.push(`Timestamp NASA inválido: ${key}.`);
      continue;
    }
    const month = Number(timestamp[2]);
    const dayOfMonth = Number(timestamp[3]);
    const hourSlot = Number(timestamp[4]);
    const expected = calendarFromIndex(index);
    if (
      month !== expected.month ||
      dayOfMonth !== expected.dayOfMonth ||
      hourSlot !== Math.floor(expected.hour)
    ) {
      if (errors.length < 6) {
        errors.push(`A série NASA possui uma lacuna ou hora fora de ordem em ${key}.`);
      }
      continue;
    }
    const ghi = ghiSeries[key];
    const temperature = temperatureSeries[key];
    if (
      isMissingNasaValue(ghi, fillValue) ||
      isMissingNasaValue(temperature, fillValue)
    ) {
      if (errors.length < 6) {
        errors.push(`A série NASA possui valor ausente em ${key}.`);
      }
      continue;
    }
    if (ghi < -1 || ghi > 1500 || temperature < -60 || temperature > 70) {
      if (errors.length < 6) {
        errors.push(`A série NASA possui valor fora da faixa aceita em ${key}.`);
      }
      continue;
    }

    const windValue = windSeries?.[key];
    const windMissing = isMissingNasaValue(windValue, fillValue);
    if (windMissing) missingWindRows += 1;
    if (!windMissing && (windValue! < 0 || windValue! > 75)) {
      if (errors.length < 6) {
        errors.push(`A série NASA possui vento fora da faixa aceita em ${key}.`);
      }
      continue;
    }
    const windSpeedMs = windMissing ? 1 : windValue!;
    let dniWm2 =
      dniSeries && !isMissingNasaValue(dniSeries[key], fillValue)
        ? Math.max(0, dniSeries[key])
        : null;
    let dhiWm2 =
      dhiSeries && !isMissingNasaValue(dhiSeries[key], fillValue)
        ? Math.max(0, dhiSeries[key])
        : null;
    const ghiWm2 = Math.max(0, ghi);
    const hour = hourSlot + 0.5;
    const solar = calculateSolarPosition(
      expected.dayOfYear,
      hour,
      options.latitude,
      options.longitude,
      timeZone,
    );
    if (solar.cosZenith <= 0 && ghiWm2 >= 50) {
      if (errors.length < 6) {
        errors.push(
          `A série NASA possui irradiância incompatível com o Sol abaixo do horizonte em ${key}.`,
        );
      }
      continue;
    }
    if (dniWm2 !== null && dhiWm2 !== null && solar.cosZenith > 0) {
      const reconstructed = dniWm2 * solar.cosZenith + dhiWm2;
      if (Math.abs(ghiWm2 - reconstructed) > Math.max(60, ghiWm2 * 0.12)) {
        dniWm2 = null;
        dhiWm2 = null;
        recomposedComponentRows += 1;
      }
    }
    if (solar.cosZenith <= 0) {
      dniWm2 = dniWm2 === null ? null : 0;
      dhiWm2 = dhiWm2 === null ? null : 0;
    }
    records.push({
      ...expected,
      ghiWm2: solar.cosZenith <= 0 ? 0 : ghiWm2,
      dniWm2,
      dhiWm2,
      tempAirC: temperature,
      windSpeedMs,
    });
  }

  if (errors.length || records.length !== 8760) {
    if (records.length !== 8760) {
      errors.push(
        `Foram normalizadas ${records.length.toLocaleString("pt-BR")} horas; são necessárias 8.760.`,
      );
    }
    return { dataset: null, errors, warnings };
  }
  if (missingWindRows > 0) {
    warnings.push(
      `${missingWindRows.toLocaleString("pt-BR")} hora(s) sem vento adotaram 1,0 m/s.`,
    );
  }
  if (recomposedComponentRows > 0) {
    warnings.push(
      `${recomposedComponentRows.toLocaleString("pt-BR")} hora(s) com DNI/DHI sem fechamento foram recompostas pelo modelo Erbs.`,
    );
  }
  warnings.push(
    `Ano histórico NASA POWER ${options.year}; não representa um ano meteorológico típico (TMY).`,
    "Irradiação horária em Wh/m² interpretada numericamente como potência média em W/m² no intervalo de uma hora.",
    "NASA POWER usa grade aproximada de 1° para radiação solar; não substitui medição local ou base bancável.",
  );
  if (leapDayRemoved) {
    warnings.push(
      "O dia 29 de fevereiro foi removido para normalizar o ano bissexto em 8.760 horas.",
    );
  }

  const annualGhiKwhM2 = records.reduce(
    (sum, record) => sum + record.ghiWm2 / 1000,
    0,
  );
  const meanTemperatureC =
    records.reduce((sum, record) => sum + record.tempAirC, 0) /
    records.length;
  const apiVersion = payload.header?.api?.version;
  return {
    dataset: {
      source: "nasa-power",
      label: `NASA POWER · ${options.city}, ${options.state} · ${options.year}`,
      checksum: weatherRecordsChecksum(records),
      latitude: options.latitude,
      longitude: options.longitude,
      timeZone,
      records,
      annualGhiKwhM2,
      meanTemperatureC,
      year: options.year,
      timeStandard: "LST",
      apiVersion,
      retrievedAt: options.retrievedAt ?? new Date().toISOString(),
      warnings,
    },
    errors,
    warnings,
  };
}

function countDelimiter(line: string, delimiter: string) {
  let count = 0;
  let quoted = false;
  for (const character of line) {
    if (character === '"') quoted = !quoted;
    if (character === delimiter && !quoted) count += 1;
  }
  return count;
}

function splitDelimitedLine(line: string, delimiter: string) {
  const values: string[] = [];
  let current = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  values.push(current.trim());
  return values;
}

function parseNumericValue(value: string, delimiter: string) {
  const normalized =
    delimiter === ";" && value.includes(",")
      ? value.replace(/\./g, "").replace(",", ".")
      : value;
  const parsed = Number(normalized.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTimestamp(value: string) {
  const isoMatch = value.match(
    /^(\d{4})[-/]([01]?\d)[-/]([0-3]?\d)[ T]([0-2]?\d)(?::([0-5]\d))?/,
  );
  const brazilianMatch = value.match(
    /^([0-3]?\d)[-/]([01]?\d)[-/](\d{4})[ T]([0-2]?\d)(?::([0-5]\d))?/,
  );
  const match = isoMatch ?? brazilianMatch;
  if (!match) return null;
  const year = Number(isoMatch ? match[1] : match[3]);
  const month = Number(isoMatch ? match[2] : match[2]);
  const day = Number(isoMatch ? match[3] : match[1]);
  const hour = Number(match[4]) + Number(match[5] ?? 0) / 60;
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > DAYS_IN_MONTH[month - 1] ||
    hour < 0 ||
    hour >= 24
  ) {
    return null;
  }
  return { year, month, dayOfMonth: day, dayOfYear: dayOfYear(month, day), hour };
}

function findColumn(headers: string[], aliases: string[]) {
  const normalizedAliases = aliases.map(normalizeText);
  return headers.findIndex((header) => normalizedAliases.includes(header));
}

export function parseWeatherCsv(
  contents: string,
  fileName: string,
  site: ClimateSite,
): WeatherCsvParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = contents
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    return {
      dataset: null,
      errors: ["O arquivo está vazio ou não contém linhas horárias."],
      warnings,
    };
  }

  const delimiters = [";", ",", "\t"];
  const delimiter = delimiters.sort(
    (left, right) =>
      countDelimiter(lines[0], right) - countDelimiter(lines[0], left),
  )[0];
  const headers = splitDelimitedLine(lines[0], delimiter).map(normalizeText);
  const timestampColumn = findColumn(headers, [
    "timestamp",
    "datetime",
    "datahora",
    "data_hora",
    "time",
  ]);
  const ghiColumn = findColumn(headers, [
    "ghi",
    "globalhorizontal",
    "globalhorizontalirradiance",
    "irradianciaglobal",
    "irradianciaglobalhorizontal",
  ]);
  const dniColumn = findColumn(headers, [
    "dni",
    "directnormal",
    "directnormalirradiance",
    "irradianciadiretanormal",
  ]);
  const dhiColumn = findColumn(headers, [
    "dhi",
    "diffusehorizontal",
    "diffusehorizontalirradiance",
    "irradianciadifusahorizontal",
  ]);
  const temperatureColumn = findColumn(headers, [
    "tempair",
    "airtemperature",
    "temperature",
    "temperatura",
    "temperaturadoar",
    "tamb",
  ]);
  const windColumn = findColumn(headers, [
    "windspeed",
    "wind",
    "velocidadedovento",
    "velocidadevento",
    "vento",
  ]);

  if (ghiColumn < 0) errors.push("Coluna GHI não encontrada.");
  if (temperatureColumn < 0) {
    errors.push("Coluna de temperatura do ar não encontrada.");
  }
  if (errors.length) return { dataset: null, errors, warnings };
  if ((dniColumn < 0) !== (dhiColumn < 0)) {
    warnings.push(
      "DNI e DHI devem aparecer juntas; o motor recalculará ambas a partir de GHI.",
    );
  } else if (dniColumn < 0 && dhiColumn < 0) {
    warnings.push("DNI e DHI estimadas pelo modelo Erbs a partir de GHI.");
  }
  if (windColumn < 0) {
    warnings.push("Velocidade do vento ausente; adotado 1,0 m/s.");
  }
  if (timestampColumn < 0) {
    warnings.push(
      "Timestamp ausente; foi adotada uma sequência horária iniciando em 1º de janeiro.",
    );
  }

  const records: WeatherRecord[] = [];
  const seenTimestamps = new Set<string>();
  const declaredYears = new Set<number>();
  let inferredIntervalMinutes: 5 | 10 | 15 | 30 | 60 | null = null;
  let previousTimestampMinute: number | null = null;
  let recomposedComponentRows = 0;
  let normalizedNightRows = 0;
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const values = splitDelimitedLine(lines[lineIndex], delimiter);
    const inferredCalendar = calendarFromIndex(lineIndex - 1);
    const parsedTimestamp =
      timestampColumn >= 0 ? parseTimestamp(values[timestampColumn] ?? "") : null;
    if (timestampColumn >= 0 && !parsedTimestamp) {
      if (errors.length < 6) {
        errors.push(`Linha ${lineIndex + 1}: timestamp inválido.`);
      }
      continue;
    }
    const calendar = parsedTimestamp ?? inferredCalendar;
    if (parsedTimestamp) {
      declaredYears.add(parsedTimestamp.year);
      if (declaredYears.size > 1) {
        if (errors.length < 6) {
          errors.push("A série deve representar um único ano civil.");
        }
        continue;
      }
      const timestampMinute =
        (calendar.dayOfYear - 1) * 1440 + calendar.hour * 60;
      if (previousTimestampMinute === null) {
        if (
          calendar.month !== 1 ||
          calendar.dayOfMonth !== 1 ||
          calendar.hour > 1
        ) {
          errors.push("A série deve começar em 1º de janeiro, no primeiro intervalo do dia.");
          continue;
        }
      } else {
        const interval = Math.round(timestampMinute - previousTimestampMinute);
        if (inferredIntervalMinutes === null) {
          if (![5, 10, 15, 30, 60].includes(interval)) {
            errors.push(
              `Linha ${lineIndex + 1}: passo de ${interval} minutos não suportado; use 5, 10, 15, 30 ou 60 minutos.`,
            );
            continue;
          }
          inferredIntervalMinutes = interval as 5 | 10 | 15 | 30 | 60;
        } else if (interval !== inferredIntervalMinutes) {
          if (errors.length < 6) {
            errors.push(
              `Linha ${lineIndex + 1}: lacuna ou passo irregular; eram esperados ${inferredIntervalMinutes} minutos.`,
            );
          }
          continue;
        }
      }
      if (previousTimestampMinute !== null && timestampMinute <= previousTimestampMinute) {
        if (errors.length < 6) {
          errors.push(`Linha ${lineIndex + 1}: timestamps fora de ordem.`);
        }
        continue;
      }
      const timestampKey = `${parsedTimestamp.year}-${calendar.month}-${calendar.dayOfMonth}-${calendar.hour}`;
      if (seenTimestamps.has(timestampKey)) {
        if (errors.length < 6) {
          errors.push(`Linha ${lineIndex + 1}: timestamp duplicado.`);
        }
        continue;
      }
      seenTimestamps.add(timestampKey);
      previousTimestampMinute = timestampMinute;
    }
    const ghi = parseNumericValue(values[ghiColumn] ?? "", delimiter);
    const temperature = parseNumericValue(
      values[temperatureColumn] ?? "",
      delimiter,
    );
    const wind =
      windColumn >= 0
        ? parseNumericValue(values[windColumn] ?? "", delimiter)
        : 1;
    const useMeasuredComponents = dniColumn >= 0 && dhiColumn >= 0;
    const dni = useMeasuredComponents
      ? parseNumericValue(values[dniColumn] ?? "", delimiter)
      : null;
    const dhi = useMeasuredComponents
      ? parseNumericValue(values[dhiColumn] ?? "", delimiter)
      : null;

    if (
      ghi === null ||
      temperature === null ||
      wind === null ||
      (useMeasuredComponents && (dni === null || dhi === null))
    ) {
      if (errors.length < 6) {
        errors.push(`Linha ${lineIndex + 1}: valor numérico ausente ou inválido.`);
      }
      continue;
    }
    if (ghi < -1 || ghi > 1500 || temperature < -60 || temperature > 70) {
      if (errors.length < 6) {
        errors.push(`Linha ${lineIndex + 1}: valor climático fora da faixa aceita.`);
      }
      continue;
    }
    if (
      useMeasuredComponents &&
      ((dni ?? 0) < -1 ||
        (dni ?? 0) > 1500 ||
        (dhi ?? 0) < -1 ||
        (dhi ?? 0) > 1200)
    ) {
      if (errors.length < 6) {
        errors.push(
          `Linha ${lineIndex + 1}: DNI ou DHI fora da faixa física aceita.`,
        );
      }
      continue;
    }
    if (wind < 0 || wind > 75) {
      if (errors.length < 6) {
        errors.push(`Linha ${lineIndex + 1}: velocidade do vento fora da faixa aceita.`);
      }
      continue;
    }

    const solar = calculateSolarPosition(
      calendar.dayOfYear,
      calendar.hour,
      site.latitude,
      site.longitude,
      site.timeZone,
    );
    let normalizedGhi = Math.max(0, ghi);
    let normalizedDni = dni === null ? null : Math.max(0, dni);
    let normalizedDhi = dhi === null ? null : Math.max(0, dhi);
    if (
      solar.cosZenith <= 0 &&
      (normalizedGhi > 50 ||
        (normalizedDni ?? 0) > 50 ||
        (normalizedDhi ?? 0) > 50)
    ) {
      if (errors.length < 6) {
        errors.push(
          `Linha ${lineIndex + 1}: irradiância incompatível com o Sol abaixo do horizonte.`,
        );
      }
      continue;
    }
    if (
      solar.cosZenith <= 0 &&
      (normalizedGhi > 0 ||
        (normalizedDni ?? 0) > 0 ||
        (normalizedDhi ?? 0) > 0)
    ) {
      normalizedGhi = 0;
      normalizedDni = normalizedDni === null ? null : 0;
      normalizedDhi = normalizedDhi === null ? null : 0;
      normalizedNightRows += 1;
    }
    if (
      normalizedDni !== null &&
      normalizedDhi !== null &&
      solar.cosZenith > 0
    ) {
      const reconstructedGhi =
        normalizedDni * solar.cosZenith + normalizedDhi;
      const closureTolerance = Math.max(50, normalizedGhi * 0.1);
      if (Math.abs(normalizedGhi - reconstructedGhi) > closureTolerance) {
        normalizedDni = null;
        normalizedDhi = null;
        recomposedComponentRows += 1;
      }
    }

    records.push({
      month: calendar.month,
      dayOfMonth: calendar.dayOfMonth,
      dayOfYear: calendar.dayOfYear,
      hour: calendar.hour,
      ghiWm2: normalizedGhi,
      dniWm2: normalizedDni,
      dhiWm2: normalizedDhi,
      tempAirC: temperature,
      windSpeedMs: wind,
    });
  }

  const intervalMinutes = inferredIntervalMinutes ?? 60;
  const coveredHours = records.length * (intervalMinutes / 60);
  if (Math.abs(coveredHours - 8760) > 1e-9) {
    errors.push(
      `Foram lidos ${records.length.toLocaleString("pt-BR")} registros de ${intervalMinutes} min (${coveredHours.toLocaleString("pt-BR")} h); são necessárias 8.760 horas.`,
    );
  }
  if (errors.length) return { dataset: null, errors, warnings };
  if (recomposedComponentRows > 0) {
    warnings.push(
      `${recomposedComponentRows.toLocaleString("pt-BR")} linha(s) tinham DNI/DHI sem fechamento físico; os componentes foram recompostos pelo modelo Erbs.`,
    );
  }
  if (normalizedNightRows > 0) {
    warnings.push(
      `${normalizedNightRows.toLocaleString("pt-BR")} linha(s) com ruído noturno baixo foram normalizadas para irradiância zero.`,
    );
  }

  const annualGhiKwhM2 = records.reduce(
    (sum, record) =>
      sum + (record.ghiWm2 / 1000) * (intervalMinutes / 60),
    0,
  );
  const meanTemperatureC =
    records.reduce((sum, record) => sum + record.tempAirC, 0) /
    records.length;
  if (annualGhiKwhM2 < 500 || annualGhiKwhM2 > 2800) {
    warnings.push(
      `GHI anual de ${annualGhiKwhM2.toFixed(0)} kWh/m² está fora da faixa usual de revisão do produto.`,
    );
  }

  return {
    dataset: {
      source: "csv",
      label: fileName,
      checksum: weatherRecordsChecksum(records),
      latitude: site.latitude,
      longitude: site.longitude,
      timeZone: site.timeZone,
      records,
      intervalMinutes,
      annualGhiKwhM2,
      meanTemperatureC,
      year: declaredYears.size === 1 ? [...declaredYears][0] : undefined,
      warnings,
    },
    errors,
    warnings,
  };
}

export function validateSimulationConfiguration(
  configuration: SimulationConfiguration,
): SimulationValidation[] {
  const validations: SimulationValidation[] = [];
  const normalized = normalizeSimulationConfiguration(configuration);
  validateTranspositionConfiguration(configuration.transposition).forEach(
    (validation) =>
      validations.push({
        id: validation.id,
        severity: validation.severity,
        message: validation.message,
      }),
  );
  const numericValues = [
    normalized.tiltDeg,
    normalized.azimuthDeg,
    normalized.albedo,
    normalized.iamB0,
    normalized.thermalU0Wm2K,
    normalized.thermalU1Wm2KPerMs,
    ...normalized.soilingMonthlyPercent,
    normalized.moduleQualityLossPercent,
    normalized.lidLossPercent,
    normalized.letidLossPercent,
    normalized.mismatchPercent,
    normalized.dcWiringLossPercentAtStc,
    normalized.dcCableCrossSectionSqMm ?? 0,
    normalized.acWiringLossPercentAtNominal,
    normalized.transformerIronLossKw,
    normalized.transformerCopperLossPercentAtNominal,
    normalized.auxiliaryDayPowerKw,
    normalized.auxiliaryProportionalPercent,
    normalized.auxiliaryNightPowerKw,
    normalized.availabilityLossPercent,
    normalized.gridPowerLimitKw,
    normalized.batteryCapacityKwh,
    normalized.batteryEfficiencyPercent,
    normalized.batteryInitialStateOfChargePercent,
    normalized.batteryMinimumStateOfChargePercent,
    normalized.batteryMaximumStateOfChargePercent,
    normalized.batterySelfDischargePercentPerMonth,
    normalized.batteryInitialStateOfHealthPercent,
    normalized.batteryCalendarDegradationPercentPerYear,
    normalized.batteryCycleLifeFullEquivalent,
    normalized.batteryEndOfLifeCapacityPercent,
    normalized.batteryMaxChargeKw,
    normalized.batteryMaxDischargeKw,
    normalized.peakShavingThresholdKw ?? 0,
    normalized.touPeakStartHour ?? 0,
    normalized.touPeakEndHour ?? 0,
    normalized.touReferenceYear ?? 0,
    normalized.auxiliaryGeneratorCapacityKw ?? 0,
    normalized.auxiliaryGeneratorEfficiencyPercent ?? 0,
    normalized.auxiliaryGeneratorMinimumLoadPercent ?? 0,
    normalized.waterDemandM3PerDay ?? 0,
    normalized.waterHeadM ?? 0,
    normalized.pumpEfficiencyPercent ?? 0,
    normalized.pumpNominalPowerKw ?? 0,
    normalized.pumpMinimumPowerPercent ?? 0,
    normalized.pumpMaximumFlowM3h ?? 0,
    normalized.waterTankCapacityM3 ?? 0,
    normalized.waterTankInitialFillPercent ?? 0,
    ...(normalized.pumpOperatingCurve ?? []).flatMap((point) => [
      point.flowM3h,
      point.headM,
      point.efficiencyPercent,
    ]),
    ...(normalized.consumptionProfile.kind === "zero"
      ? []
      : normalized.consumptionProfile.monthlyKwh),
  ];
  if (numericValues.some((value) => !Number.isFinite(value))) {
    validations.push({
      id: "finite-values",
      severity: "error",
      message: "Todos os parâmetros da simulação devem ser numéricos.",
    });
  }
  if (
    !Array.isArray(configuration.soilingMonthlyPercent) ||
    configuration.soilingMonthlyPercent.length !== 12
  ) {
    validations.push({
      id: "soiling-months",
      severity: "error",
      message: "A sujidade deve conter exatamente doze valores mensais.",
    });
  }
  if (
    normalized.batteryCapacityKwh < 0 ||
    normalized.batteryMaxChargeKw < 0 ||
    normalized.batteryMaxDischargeKw < 0 ||
    normalized.batteryEfficiencyPercent <= 0 ||
    normalized.batteryEfficiencyPercent > 100 ||
    normalized.batteryInitialStateOfChargePercent < 0 ||
    normalized.batteryInitialStateOfChargePercent > 100 ||
    normalized.batteryMinimumStateOfChargePercent < 0 ||
    normalized.batteryMaximumStateOfChargePercent > 100 ||
    normalized.batteryMinimumStateOfChargePercent >=
      normalized.batteryMaximumStateOfChargePercent ||
    normalized.batteryInitialStateOfChargePercent <
      normalized.batteryMinimumStateOfChargePercent ||
    normalized.batteryInitialStateOfChargePercent >
      normalized.batteryMaximumStateOfChargePercent ||
    normalized.batterySelfDischargePercentPerMonth < 0 ||
    normalized.batterySelfDischargePercentPerMonth > 20 ||
    normalized.batteryInitialStateOfHealthPercent <= 0 ||
    normalized.batteryInitialStateOfHealthPercent > 100 ||
    normalized.batteryCalendarDegradationPercentPerYear < 0 ||
    normalized.batteryCalendarDegradationPercentPerYear > 20 ||
    normalized.batteryCycleLifeFullEquivalent <= 0 ||
    normalized.batteryEndOfLifeCapacityPercent <= 0 ||
    normalized.batteryEndOfLifeCapacityPercent >= 100
  ) {
    validations.push({
      id: "battery-range",
      severity: "error",
      message: "Revise capacidade, potências, eficiência, janela de SOC, autodescarga, SOH e parâmetros de envelhecimento da bateria.",
    });
  }
  if (
    normalized.batteryCapacityKwh > 0 &&
    (normalized.batteryMaxChargeKw <= 0 ||
      normalized.batteryMaxDischargeKw <= 0)
  ) {
    validations.push({
      id: "battery-power",
      severity: "error",
      message: "Uma bateria ativa exige potências máximas de carga e descarga maiores que zero.",
    });
  }
  if (
    !Number.isInteger(normalized.touReferenceYear) ||
    (normalized.touReferenceYear ?? 0) < 2000 ||
    (normalized.touReferenceYear ?? 0) > 2100 ||
    (normalized.touPeakStartHour ?? -1) < 0 ||
    (normalized.touPeakEndHour ?? 25) > 24 ||
    (normalized.touPeakEndHour ?? 0) <= (normalized.touPeakStartHour ?? 0)
  ) {
    validations.push({
      id: "tou-calendar",
      severity: "error",
      message: "O calendário tarifário exige ano civil válido e um intervalo de ponta crescente entre 0h e 24h.",
    });
  } else if (
    (normalized.touPeakEndHour ?? 0) -
      (normalized.touPeakStartHour ?? 0) !==
    3
  ) {
    validations.push({
      id: "tou-peak-duration",
      severity: "warning",
      message: "A ponta padrão do Grupo A tem 3 horas consecutivas; confirme a exceção homologada da distribuidora.",
    });
  }
  if (
    normalized.consumptionProfile.kind !== "zero" &&
    (normalized.consumptionProfile.monthlyKwh.length !== 12 ||
      normalized.consumptionProfile.monthlyKwh.some((value) => value < 0))
  ) {
    validations.push({
      id: "consumption-profile",
      severity: "error",
      message: "O perfil de consumo deve conter doze totais mensais não negativos.",
    });
  }
  if (
    normalized.systemType === "off-grid" &&
    normalized.consumptionProfile.kind === "zero"
  ) {
    validations.push({
      id: "off-grid-load",
      severity: "error",
      message: "Um sistema autônomo exige um perfil de carga anual.",
    });
  }
  if (
    normalized.systemType === "pumping" &&
    ((normalized.waterDemandM3PerDay ?? 0) <= 0 ||
      (normalized.waterHeadM ?? 0) <= 0 ||
      (normalized.pumpEfficiencyPercent ?? 0) <= 0 ||
      (normalized.pumpEfficiencyPercent ?? 0) > 100 ||
      (normalized.pumpNominalPowerKw ?? 0) <= 0 ||
      (normalized.pumpMinimumPowerPercent ?? 0) < 0 ||
      (normalized.pumpMinimumPowerPercent ?? 0) >= 100 ||
      (normalized.pumpMaximumFlowM3h ?? 0) < 0 ||
      (normalized.waterTankCapacityM3 ?? 0) <= 0)
  ) {
    validations.push({
      id: "pumping-range",
      severity: "error",
      message: "Bombeamento exige demanda, altura, potência/eficiência da bomba e reservatório válidos.",
    });
  }
  if (
    normalized.systemType === "pumping" &&
    normalized.pumpOperatingCurve?.length &&
    (normalized.pumpOperatingCurve.length < 2 ||
      normalized.pumpOperatingCurve.some(
        (point, index, points) =>
          !Number.isFinite(point.flowM3h) ||
          !Number.isFinite(point.headM) ||
          !Number.isFinite(point.efficiencyPercent) ||
          point.flowM3h < 0 ||
          point.headM <= 0 ||
          point.efficiencyPercent <= 0 ||
          point.efficiencyPercent > 100 ||
          (index > 0 && point.flowM3h <= points[index - 1].flowM3h),
      ))
  ) {
    validations.push({ id: "pump-curve", severity: "error", message: "A curva da bomba exige ao menos dois pontos com vazão crescente, altura positiva e eficiência entre 0 e 100%." });
  }
  if (
    (normalized.waterTankInitialFillPercent ?? 0) < 0 ||
    (normalized.waterTankInitialFillPercent ?? 0) > 100
  ) {
    validations.push({
      id: "water-tank-initial-fill",
      severity: "error",
      message: "O enchimento inicial do reservatório deve ficar entre 0% e 100%.",
    });
  }
  if (
    (normalized.auxiliaryGeneratorCapacityKw ?? 0) < 0 ||
    (normalized.auxiliaryGeneratorEfficiencyPercent ?? 0) <= 0 ||
    (normalized.auxiliaryGeneratorEfficiencyPercent ?? 0) > 100 ||
    (normalized.auxiliaryGeneratorMinimumLoadPercent ?? 0) < 0 ||
    (normalized.auxiliaryGeneratorMinimumLoadPercent ?? 0) >= 100
  ) {
    validations.push({
      id: "generator-range",
      severity: "error",
      message: "Revise potência, eficiência e carga mínima do gerador auxiliar.",
    });
  }
  if (normalized.tiltDeg < 0 || normalized.tiltDeg > 90) {
    validations.push({
      id: "tilt",
      severity: "error",
      message: "A inclinação deve permanecer entre 0° e 90°.",
    });
  }
  if (normalized.azimuthDeg < 0 || normalized.azimuthDeg >= 360) {
    validations.push({
      id: "azimuth",
      severity: "error",
      message: "O azimute deve permanecer entre 0° e 359°.",
    });
  }
  if (normalized.albedo < 0 || normalized.albedo > 1) {
    validations.push({
      id: "albedo",
      severity: "error",
      message: "O albedo deve permanecer entre 0,00 e 1,00.",
    });
  }
  if (normalized.iamB0 < 0 || normalized.iamB0 > 1) {
    validations.push({
      id: "iam",
      severity: "error",
      message: "O coeficiente IAM b₀ deve permanecer entre 0,00 e 1,00.",
    });
  }
  if (
    normalized.thermalU0Wm2K <= 0 ||
    normalized.thermalU0Wm2K > 100 ||
    normalized.thermalU1Wm2KPerMs < 0 ||
    normalized.thermalU1Wm2KPerMs > 50
  ) {
    validations.push({
      id: "thermal-model",
      severity: "error",
      message: "Revise os coeficientes térmicos U₀ e U₁ do modelo Faiman.",
    });
  }
  const losses = [
    ...normalized.soilingMonthlyPercent,
    normalized.lidLossPercent,
    normalized.letidLossPercent,
    normalized.mismatchPercent,
    normalized.dcWiringLossPercentAtStc,
    normalized.acWiringLossPercentAtNominal,
    normalized.transformerCopperLossPercentAtNominal,
    normalized.auxiliaryProportionalPercent,
    normalized.availabilityLossPercent,
  ];
  if (losses.some((loss) => loss < 0 || loss >= 100)) {
    validations.push({
      id: "loss-range",
      severity: "error",
      message: "Cada perda deve permanecer entre 0% e 99,9%.",
    });
  }
  if (
    normalized.dcCableCrossSectionSqMm !== undefined &&
    normalized.dcCableCrossSectionSqMm <= 0
  ) {
    validations.push({
      id: "dc-cable-section",
      severity: "error",
      message: "A seção do cabo CC deve ser maior que zero.",
    });
  }
  if (
    normalized.moduleQualityLossPercent < -5 ||
    normalized.moduleQualityLossPercent > 10
  ) {
    validations.push({
      id: "module-quality",
      severity: "error",
      message: "A qualidade do módulo deve permanecer entre −5% e +10%.",
    });
  }
  if (
    normalized.transformerIronLossKw < 0 ||
    normalized.auxiliaryDayPowerKw < 0 ||
    normalized.auxiliaryNightPowerKw < 0 ||
    normalized.gridPowerLimitKw < 0
  ) {
    validations.push({
      id: "power-loss-range",
      severity: "error",
      message: "Perdas em kW e o limite da rede não podem ser negativos.",
    });
  }
  const averageSoiling =
    normalized.soilingMonthlyPercent.reduce((sum, value) => sum + value, 0) /
    12;
  const combinedLosses = [
    averageSoiling,
    normalized.lidLossPercent,
    normalized.letidLossPercent,
    normalized.mismatchPercent,
    normalized.dcWiringLossPercentAtStc,
    normalized.acWiringLossPercentAtNominal,
    normalized.transformerCopperLossPercentAtNominal,
    normalized.auxiliaryProportionalPercent,
    normalized.availabilityLossPercent,
  ];
  const combinedLoss =
    1 -
    combinedLosses.reduce(
      (factor, loss) => factor * (1 - loss / 100),
      1,
    );
  if (combinedLoss > 0.3) {
    validations.push({
      id: "loss-review",
      severity: "warning",
      message: "As perdas configuráveis combinadas superam 30%; revise as premissas.",
    });
  }
  if (normalized.soilingMonthlyPercent.some((value) => value > 20)) {
    validations.push({
      id: "soiling-review",
      severity: "warning",
      message: "A sujidade supera 20% em pelo menos um mês; confirme a premissa.",
    });
  }
  const horizonValidation = validateHorizonProfile(normalized.horizonProfile);
  horizonValidation.errors.forEach((message, index) =>
    validations.push({
      id: `horizon-error-${index}`,
      severity: "error",
      message,
    }),
  );
  horizonValidation.warnings.forEach((message, index) =>
    validations.push({
      id: `horizon-warning-${index}`,
      severity: "warning",
      message,
    }),
  );
  return validations;
}

function canonicalSimulationInputValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalSimulationInputValue);
  if (value === null || typeof value !== "object") {
    return typeof value === "number" && !Number.isFinite(value) ? null : value;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => [key, canonicalSimulationInputValue(entry)]),
  );
}

function stableSimulationInputStringify(value: unknown) {
  return JSON.stringify(canonicalSimulationInputValue(value));
}

function withPlantEquipmentSnapshots(
  configuration: PlantConfiguration,
): PlantConfiguration {
  return {
    ...configuration,
    subarrays: configuration.subarrays.map((subarray) => ({
      ...subarray,
      electrical: withEquipmentSnapshots(
        subarray.electrical,
        resolveModule(subarray.electrical),
        resolveInverter(subarray.electrical),
      ),
    })),
  };
}

export function simulationInputFingerprint(
  dataset: ClimateDataset,
  electricalConfiguration: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  sceneConfiguration?: NearShadingSceneConfiguration,
  plantConfiguration?: PlantConfiguration,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
) {
  const normalized = normalizeSimulationConfiguration(
    configuration,
    dataset.latitude,
  );
  const selectedModuleSpec = resolveModule(electricalConfiguration);
  const inverter = resolveInverter(electricalConfiguration);
  const resolvedElectricalConfiguration = withEquipmentSnapshots(
    electricalConfiguration,
    selectedModuleSpec,
    inverter,
  );
  const resolvedPlant = withPlantEquipmentSnapshots(
    normalizePlantConfiguration(
      plantConfiguration,
      resolvedElectricalConfiguration,
      normalized.tiltDeg,
      normalized.azimuthDeg,
      normalized.albedo,
    ),
  );
  const supportsCurrentScene =
    plantSupportsCurrentNearShadingScene(resolvedPlant);
  const primarySubarray = resolvedPlant.subarrays[0];
  const primaryFixed =
    supportsCurrentScene && primarySubarray.orientation.kind === "fixed"
      ? primarySubarray.orientation
      : null;
  const sceneElectrical = supportsCurrentScene
    ? primarySubarray.electrical
    : resolvedElectricalConfiguration;
  const sceneTiltDeg = primaryFixed?.tiltDeg ?? normalized.tiltDeg;
  const sceneAzimuthDeg = primaryFixed?.azimuthDeg ?? normalized.azimuthDeg;
  const resolvedScene = normalizeNearShadingSceneForPlant(
    sceneConfiguration ??
      createDefaultNearShadingScene(
        sceneElectrical,
        sceneTiltDeg,
        sceneAzimuthDeg,
      ),
    resolvedPlant,
    sceneElectrical,
    sceneTiltDeg,
    sceneAzimuthDeg,
  );
  const resolvedModuleLayouts = resolvedPlant.subarrays.flatMap((subarray) => {
    const moduleSpec = resolveModule(subarray.electrical);
    return moduleUsesOneDiode(moduleSpec)
      ? [{
          subarrayId: subarray.id,
          fingerprint: moduleLayoutTopologyFingerprint(
            normalizeModuleLayout(
              moduleLayouts?.[subarray.id],
              subarray.id,
              subarray.electrical,
            ),
          ),
        }]
      : [];
  }).sort((first, second) => first.subarrayId.localeCompare(second.subarrayId));
  return stableSimulationInputStringify({
    schemaVersion: SIMULATION_INPUT_SCHEMA_VERSION,
    model: SIMULATION_MODEL_VERSION,
    climate: {
      source: dataset.source,
      checksum: dataset.checksum,
      records: dataset.records.length,
      intervalMinutes: dataset.intervalMinutes ?? 60,
      latitude: dataset.latitude,
      longitude: dataset.longitude,
      timeZone: dataset.timeZone,
      timeStandard: dataset.timeStandard ?? "civil",
    },
    electricalConfiguration: resolvedElectricalConfiguration,
    equipment: {
      moduleRevisionId: resolvedElectricalConfiguration.moduleRevisionId,
      inverterRevisionId: resolvedElectricalConfiguration.inverterRevisionId,
      modulePowerModel: modulePowerModel(selectedModuleSpec),
      inverterPowerModel: inverterPowerModel(inverter),
    },
    module: selectedModuleSpec,
    inverter,
    configuration: {
      ...normalized,
      horizonProfile: canonicalHorizonProfile(normalized.horizonProfile),
      soilingPercent: undefined,
      wiringPercent: undefined,
    },
    plantConfiguration: canonicalPlantConfiguration(resolvedPlant),
    nearShadingScene: supportsCurrentScene
      ? nearShadingSceneFingerprint(resolvedScene)
      : "not-applicable:plant-row-model",
    moduleLayoutTopologies: resolvedModuleLayouts.length
      ? resolvedModuleLayouts
      : "not-applicable:no-one-diode",
  });
}

type DiffuseOpticalFactors = {
  horizonFactor: number;
  skyCombinedFactor: number;
  skyCombinedIamFactor: number;
  albedoHorizonFactor: number;
  albedoCombinedFactor: number;
  albedoCombinedIamFactor: number;
};

type NearShadingBeamFactors = {
  beamLinearFactor: number;
  combinedBeamFactor: number;
};

type NearShadingSubstringMaskLookup = (
  elevationDeg: number,
  azimuthDeg: number,
) => NearShadingSubstringMask;

export function createNearShadingBeamLookup(
  scene: NearShadingSceneConfiguration,
) {
  const cache = new Map<string, NearShadingBeamFactors>();

  return (elevationDeg: number, azimuthDeg: number) => {
    if (
      elevationDeg <= 0 ||
      (scene.pvField.rows <= 1 &&
        scene.terrain.kind === "flat" &&
        (!scene.enabled || scene.obstacles.length === 0))
    ) {
      return { beamLinearFactor: 1, combinedBeamFactor: 1 };
    }
    const boundedElevation = clamp(elevationDeg, 0.000001, 90);
    const normalizedAzimuth = ((azimuthDeg % 360) + 360) % 360;
    const key = `${boundedElevation.toFixed(6)}:${normalizedAzimuth.toFixed(6)}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const factors = calculateNearShadingFactors(
      scene,
      boundedElevation,
      normalizedAzimuth,
    );
    const result = {
      beamLinearFactor: factors.beamLinearFactor,
      combinedBeamFactor: factors.combinedBeamFactor,
    } satisfies NearShadingBeamFactors;
    cache.set(key, result);
    return result;
  };
}

export function createNearShadingSubstringMaskLookup(
  scene: NearShadingSceneConfiguration,
  substringsPerModule: number,
  cellsX?: number,
  cellsY?: number,
): NearShadingSubstringMaskLookup {
  const cache = new Map<string, NearShadingSubstringMask>();
  return (elevationDeg: number, azimuthDeg: number) => {
    const boundedElevation = clamp(elevationDeg, 0, 90);
    const normalizedAzimuth = ((azimuthDeg % 360) + 360) % 360;
    // O centro da hora é a resolução temporal do Module Layout anual. A POA
    // geométrica continua integrada nos seis subpassos de dez minutos.
    const quantizedElevation = Math.round(boundedElevation * 4) / 4;
    const quantizedAzimuth = Math.round(normalizedAzimuth * 4) / 4;
    const key = `${quantizedElevation.toFixed(2)}:${quantizedAzimuth.toFixed(2)}`;
    const cached = cache.get(key);
    if (cached) return cached;
    const mask = calculateNearShadingSubstringMask(
      scene,
      quantizedElevation,
      quantizedAzimuth,
      substringsPerModule,
      2,
      cellsX,
      cellsY,
    );
    cache.set(key, mask);
    return mask;
  };
}

function surfaceCosine(
  elevationDeg: number,
  solarAzimuthDeg: number,
  tiltDeg: number,
  surfaceAzimuthDeg: number,
) {
  const elevationRad = toRadians(elevationDeg);
  const tiltRad = toRadians(tiltDeg);
  const differenceRad = toRadians(solarAzimuthDeg - surfaceAzimuthDeg);
  return Math.max(
    0,
    Math.sin(elevationRad) * Math.cos(tiltRad) +
      Math.cos(elevationRad) * Math.sin(tiltRad) * Math.cos(differenceRad),
  );
}

/**
 * Resolve o modelo de IAM em uso. Sem modelo declarado, o ASHRAE com o `iamB0`
 * da configuração — assim resultados anteriores permanecem idênticos.
 */
function resolvedIamModel(configuration: {
  iamModel?: IamModel;
  iamB0: number;
}): IamModel {
  return configuration.iamModel ?? { kind: "ashrae", b0: configuration.iamB0 };
}

function diffuseOpticalFactors(
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration,
): DiffuseOpticalFactors {
  let totalWeight = 0;
  let visibleWeight = 0;
  let combinedVisibleWeight = 0;
  let combinedIamWeight = 0;
  for (let elevationDeg = 2.5; elevationDeg < 90; elevationDeg += 5) {
    const solidAngleFactor = Math.cos(toRadians(elevationDeg));
    for (let azimuthDeg = 2.5; azimuthDeg < 360; azimuthDeg += 5) {
      const cosIncidence = surfaceCosine(
        elevationDeg,
        azimuthDeg,
        configuration.tiltDeg,
        configuration.azimuthDeg,
      );
      const weight = cosIncidence * solidAngleFactor;
      if (weight <= 0) continue;
      totalWeight += weight;
      if (
        elevationDeg >
        interpolateHorizonElevation(configuration.horizonProfile, azimuthDeg)
      ) {
        visibleWeight += weight;
        const nearVisibility =
          calculateNearShadingDirectionalVisibility(
            scene,
            elevationDeg,
            azimuthDeg,
          );
        combinedVisibleWeight += weight * nearVisibility;
        combinedIamWeight +=
          weight *
          nearVisibility *
          calculateIam(resolvedIamModel(configuration), cosIncidence);
      }
    }
  }
  let albedoWeight = 0;
  let albedoHorizonWeight = 0;
  let albedoCombinedWeight = 0;
  let albedoCombinedIamWeight = 0;
  for (let elevationDeg = -2.5; elevationDeg > -90; elevationDeg -= 5) {
    const solidAngleFactor = Math.cos(toRadians(elevationDeg));
    for (let azimuthDeg = 2.5; azimuthDeg < 360; azimuthDeg += 5) {
      const cosIncidence = surfaceCosine(
        elevationDeg,
        azimuthDeg,
        configuration.tiltDeg,
        configuration.azimuthDeg,
      );
      const weight = cosIncidence * solidAngleFactor;
      if (weight <= 0) continue;
      const horizonGroundVisibility = clamp(
        1 -
          interpolateHorizonElevation(
            configuration.horizonProfile,
            azimuthDeg,
          ) /
            20,
        0,
        1,
      );
      const nearVisibility =
        calculateNearShadingDirectionalVisibility(
          scene,
          elevationDeg,
          azimuthDeg,
        );
      albedoWeight += weight;
      albedoHorizonWeight += weight * horizonGroundVisibility;
      albedoCombinedWeight +=
        weight * horizonGroundVisibility * nearVisibility;
      albedoCombinedIamWeight +=
        weight *
        horizonGroundVisibility *
        nearVisibility *
        calculateIam(resolvedIamModel(configuration), cosIncidence);
    }
  }
  return {
    horizonFactor: totalWeight > 0 ? visibleWeight / totalWeight : 1,
    skyCombinedFactor:
      totalWeight > 0 ? combinedVisibleWeight / totalWeight : 1,
    skyCombinedIamFactor:
      totalWeight > 0 ? combinedIamWeight / totalWeight : 1,
    albedoHorizonFactor:
      albedoWeight > 0 ? albedoHorizonWeight / albedoWeight : 1,
    albedoCombinedFactor:
      albedoWeight > 0 ? albedoCombinedWeight / albedoWeight : 1,
    albedoCombinedIamFactor:
      albedoWeight > 0 ? albedoCombinedIamWeight / albedoWeight : 1,
  };
}

function planeOfArrayIrradiance(
  record: WeatherRecord,
  dataset: ClimateDataset,
  configuration: SimulationConfiguration,
  diffuseFactors: DiffuseOpticalFactors,
  nearShadingLookup: (
    elevationDeg: number,
    azimuthDeg: number,
  ) => NearShadingBeamFactors,
  surfaceOrientationAt?: (
    solarZenithDeg: number,
    solarAzimuthDeg: number,
  ) => Pick<ResolvedSurfaceOrientation, "tiltDeg" | "azimuthDeg">,
) {
  const centerSolar = calculateSolarPosition(
    record.dayOfYear,
    record.hour,
    dataset.latitude,
    dataset.longitude,
    dataset.timeZone,
  );
  const components =
    record.dniWm2 === null || record.dhiWm2 === null
      ? erbsDecomposition(
          record.ghiWm2,
          record.dayOfYear,
          centerSolar.zenithDeg,
          centerSolar.cosZenith,
        )
      : { dniWm2: record.dniWm2, dhiWm2: record.dhiWm2 };
  let beamCosineSum = 0;
  let horizonBeamCosineSum = 0;
  let nearLinearBeamCosineSum = 0;
  let iamHorizonBeamCosineSum = 0;
  let iamLinearBeamCosineSum = 0;
  let iamCombinedBeamCosineSum = 0;
  let skyDiffuseSum = 0;
  let circumsolarDiffuseSum = 0;
  let horizonCircumsolarDiffuseSum = 0;
  let iamHorizonCircumsolarDiffuseSum = 0;
  let nearCircumsolarDiffuseSum = 0;
  let iamCircumsolarDiffuseSum = 0;
  let groundDiffuseSum = 0;
  const substeps = 6;
  for (let substep = 0; substep < substeps; substep += 1) {
    const hour = record.hour - 0.5 + (substep + 0.5) / substeps;
    const solar = calculateSolarPosition(
      record.dayOfYear,
      hour,
      dataset.latitude,
      dataset.longitude,
      dataset.timeZone,
    );
    if (solar.cosZenith <= 0) continue;
    const elevationDeg = 90 - solar.zenithDeg;
    const activeSurface = surfaceOrientationAt?.(
      solar.zenithDeg,
      solar.azimuthDeg,
    ) ?? {
      tiltDeg: configuration.tiltDeg,
      azimuthDeg: configuration.azimuthDeg,
    };
    const cosIncidence = surfaceCosine(
      elevationDeg,
      solar.azimuthDeg,
      activeSurface.tiltDeg,
      activeSurface.azimuthDeg,
    );
    const transposition = calculateTransposition({
      configuration: configuration.transposition,
      ghiWm2: record.ghiWm2,
      dhiWm2: components.dhiWm2,
      dniWm2: components.dniWm2,
      solarZenithDeg: solar.zenithDeg,
      solarAzimuthDeg: solar.azimuthDeg,
      surfaceTiltDeg: activeSurface.tiltDeg,
      surfaceAzimuthDeg: activeSurface.azimuthDeg,
      groundAlbedo: configuration.albedo,
      dayOfYear: record.dayOfYear,
    });
    // O termo de horizonte do Perez pode ser negativo (escurecimento). Ele é
    // preservado como correção assinada para que a soma reproduza exatamente
    // a transposição antes das etapas ópticas.
    skyDiffuseSum +=
      transposition.components.isotropicSkyDiffuseWm2 +
      transposition.components.horizonBrighteningDiffuseWm2;
    const circumsolar =
      transposition.components.circumsolarDiffuseWm2;
    circumsolarDiffuseSum += circumsolar;
    groundDiffuseSum += transposition.components.groundReflectedWm2;
    beamCosineSum += cosIncidence;
    if (cosIncidence <= 0) continue;
    const horizonElevation = interpolateHorizonElevation(
      configuration.horizonProfile,
      solar.azimuthDeg,
    );
    if (elevationDeg > horizonElevation) {
      horizonBeamCosineSum += cosIncidence;
      horizonCircumsolarDiffuseSum += circumsolar;
      const iamFactor = calculateIam(resolvedIamModel(configuration), cosIncidence);
      iamHorizonBeamCosineSum += cosIncidence * iamFactor;
      iamHorizonCircumsolarDiffuseSum += circumsolar * iamFactor;
      const nearShading =
        components.dniWm2 > 0 || circumsolar > 0
          ? nearShadingLookup(elevationDeg, solar.azimuthDeg)
          : { beamLinearFactor: 1, combinedBeamFactor: 1 };
      nearLinearBeamCosineSum +=
        cosIncidence * nearShading.beamLinearFactor;
      nearCircumsolarDiffuseSum +=
        circumsolar * nearShading.beamLinearFactor;
      iamLinearBeamCosineSum +=
        cosIncidence * nearShading.beamLinearFactor * iamFactor;
      iamCircumsolarDiffuseSum +=
        circumsolar * nearShading.beamLinearFactor * iamFactor;
      iamCombinedBeamCosineSum +=
        cosIncidence *
        nearShading.combinedBeamFactor *
        iamFactor;
    }
  }
  const beamUnshaded = components.dniWm2 * (beamCosineSum / substeps);
  const beamAfterHorizon =
    components.dniWm2 * (horizonBeamCosineSum / substeps);
  const beamAfterNearShadingLinear =
    components.dniWm2 * (nearLinearBeamCosineSum / substeps);
  const beamAfterIam =
    components.dniWm2 * (iamLinearBeamCosineSum / substeps);
  const beamAfterHorizonIam =
    components.dniWm2 * (iamHorizonBeamCosineSum / substeps);
  const beamAfterIamElectricalEquivalent =
    components.dniWm2 * (iamCombinedBeamCosineSum / substeps);
  const skyDiffuseUnshaded = skyDiffuseSum / substeps;
  const circumsolarDiffuseUnshaded = circumsolarDiffuseSum / substeps;
  const circumsolarDiffuseAfterHorizon =
    horizonCircumsolarDiffuseSum / substeps;
  const circumsolarDiffuseAfterNearShading =
    nearCircumsolarDiffuseSum / substeps;
  const circumsolarDiffuseAfterIam =
    iamCircumsolarDiffuseSum / substeps;
  const circumsolarDiffuseAfterHorizonIam =
    iamHorizonCircumsolarDiffuseSum / substeps;
  const skyDiffuseAfterHorizon =
    skyDiffuseUnshaded * diffuseFactors.horizonFactor;
  const skyDiffuseAfterNearShading =
    skyDiffuseUnshaded * diffuseFactors.skyCombinedFactor;
  const skyDiffuseAfterIam =
    skyDiffuseUnshaded * diffuseFactors.skyCombinedIamFactor;
  const groundUnshaded = groundDiffuseSum / substeps;
  const groundAfterHorizon =
    groundUnshaded * diffuseFactors.albedoHorizonFactor;
  const groundAfterNearShading =
    groundUnshaded * diffuseFactors.albedoCombinedFactor;
  const groundAfterIam =
    groundUnshaded * diffuseFactors.albedoCombinedIamFactor;
  const poaUnshadedWm2 = Math.max(
    0,
    beamUnshaded +
      circumsolarDiffuseUnshaded +
      skyDiffuseUnshaded +
      groundUnshaded,
  );
  const poaAfterHorizonWm2 = Math.max(
    0,
    beamAfterHorizon +
      circumsolarDiffuseAfterHorizon +
      skyDiffuseAfterHorizon +
      groundAfterHorizon,
  );
  const poaAfterNearShadingLinearWm2 = Math.max(
    0,
    beamAfterNearShadingLinear +
      circumsolarDiffuseAfterNearShading +
      skyDiffuseAfterNearShading +
      groundAfterNearShading,
  );
  const poaEffectiveWm2 = Math.max(
    0,
    beamAfterIam +
      circumsolarDiffuseAfterIam +
      skyDiffuseAfterIam +
      groundAfterIam,
  );
  const poaEffectiveAfterElectricalEquivalentWm2 = Math.max(
    0,
    beamAfterIamElectricalEquivalent +
      circumsolarDiffuseAfterIam +
      skyDiffuseAfterIam +
      groundAfterIam,
  );
  return {
    poaUnshadedWm2,
    poaAfterHorizonWm2,
    poaAfterNearShadingLinearWm2,
    poaAfterNearShadingWm2: poaAfterNearShadingLinearWm2,
    poaEffectiveWm2,
    frontBeamEffectiveWm2: beamAfterIam,
    moduleLayoutDirectIrradianceWm2:
      beamAfterHorizonIam + circumsolarDiffuseAfterHorizonIam,
    moduleLayoutDiffuseIrradianceWm2:
      skyDiffuseAfterIam + groundAfterIam,
    nearShadingElectricalFactor:
      poaEffectiveWm2 > 0
        ? clamp(
            poaEffectiveAfterElectricalEquivalentWm2 / poaEffectiveWm2,
            0,
            1,
          )
        : 1,
    horizonBlockedFraction:
      beamUnshaded + circumsolarDiffuseUnshaded > 0
        ? clamp(
            1 -
              (beamAfterHorizon + circumsolarDiffuseAfterHorizon) /
                (beamUnshaded + circumsolarDiffuseUnshaded),
            0,
            1,
          )
        : 0,
    nearShadingBlockedFraction:
      beamAfterHorizon > 0
        ? clamp(
            1 - beamAfterNearShadingLinear / beamAfterHorizon,
            0,
            1,
          )
        : 0,
  };
}

type ResolvedSurfaceOrientation = {
  tiltDeg: number;
  azimuthDeg: number;
  trackerThetaDeg: number | null;
  trackerOperatingMode: "tracking" | "night-stow" | "wind-stow" | null;
};

type PlantPoaResult = ReturnType<typeof planeOfArrayIrradiance> & {
  frontEffectiveWm2: number;
  powerEffectiveWm2: number;
  rearPoaWm2: number;
  bifacialContributionWm2: number;
  regularRowShadedHeightFraction: number;
};

type SubarrayAccumulator = {
  annualAcEnergyBeforePlantLossesKwh: number;
  annualDcEnergyAfterWiringKwh: number;
  annualFrontPoaKwhM2: number;
  annualRearPoaKwhM2: number;
  annualBifacialContributionKwhM2: number;
  annualBifacialDcGainKwh: number;
  peakAcPowerKw: number;
  minimumTrackerRotationDeg: number;
  maximumTrackerRotationDeg: number;
  trackerNightStowHours: number;
  trackerWindStowHours: number;
  moduleLayoutHoursApplied: number;
  moduleLayoutSeriesMismatchLossKwh: number;
  moduleLayoutParallelMismatchLossKwh: number;
  moduleLayoutInterconnectLossKwh: number;
  moduleLayoutHotSpotHours: number;
  moduleLayoutZenerHours: number;
  moduleLayoutMaxCellDissipationW: number;
  moduleLayoutEstimatedMaxCellTemperatureC: number;
  monthly: MonthlySubarraySimulationResult[];
};

type PlantSubarrayRuntime = {
  subarray: PvSubarrayConfiguration;
  plantSubarrays: readonly PvSubarrayConfiguration[];
  electrical: ElectricalCalculation;
  module: PvModule;
  inverter: Inverter;
  diffuseFactors: DiffuseOpticalFactors | null;
  nearShadingLookup:
    | ((elevationDeg: number, azimuthDeg: number) => NearShadingBeamFactors)
    | null;
  nearShadingScene: NearShadingSceneConfiguration | null;
  dynamicNearShadingLookups: Map<
    string,
    (elevationDeg: number, azimuthDeg: number) => NearShadingBeamFactors
  >;
  moduleLayout: ModuleLayoutConfiguration | null;
  moduleLayoutSource: "scene-2.5d" | "regular-rows";
  moduleLayoutMaskLookup: NearShadingSubstringMaskLookup | null;
  dynamicModuleLayoutMaskLookups: Map<
    string,
    NearShadingSubstringMaskLookup
  >;
  /**
   * Companheiros de orientação que dividem as MESMAS entradas MPPT.
   *
   * Cada um calcula a própria POA e a própria curva I–V, com caches separados:
   * chaves compartilhadas entre orientações devolveriam a solução da outra água
   * do telhado sem que nada acusasse.
   */
  sharedOrientationRuntimes:
    | Array<{ strings: number; label: string; runtime: PlantSubarrayRuntime }>
    | null;
  /** Strings da orientação principal, já descontadas as compartilhadas. */
  primaryStrings: number;
  /** Cena por posição sazonal, quando a estrutura é remontada no ano. */
  seasonalSceneVariants: Map<
    number,
    {
      diffuseFactors: DiffuseOpticalFactors;
      nearShadingLookup: (
        elevationDeg: number,
        azimuthDeg: number,
      ) => NearShadingBeamFactors;
      moduleLayoutMaskLookup: NearShadingSubstringMaskLookup | null;
    }
  > | null;
  moduleLayoutResultCache: Map<
    string,
    {
      electricalFactor: number;
      seriesLossFactor: number;
      parallelLossFactor: number;
      interconnectLossFactor: number;
      reverseBiasedCellCount: number;
      zenerClampedCellCount: number;
      maxCellDissipationW: number;
    }
  >;
  horizonDiffuseCache: Map<string, number>;
  modulePowerCache: Map<string, number>;
  moduleIvCache: Map<string, ModuleIvSolution | null>;
  overloadLatchedUntilMorning: boolean[];
  overloadLatchDayOfYear: number | null;
  accumulator: SubarrayAccumulator;
};

function createSubarrayAccumulator(): SubarrayAccumulator {
  return {
    annualAcEnergyBeforePlantLossesKwh: 0,
    annualDcEnergyAfterWiringKwh: 0,
    annualFrontPoaKwhM2: 0,
    annualRearPoaKwhM2: 0,
    annualBifacialContributionKwhM2: 0,
    annualBifacialDcGainKwh: 0,
    peakAcPowerKw: 0,
    minimumTrackerRotationDeg: Number.POSITIVE_INFINITY,
    maximumTrackerRotationDeg: Number.NEGATIVE_INFINITY,
    trackerNightStowHours: 0,
    trackerWindStowHours: 0,
    moduleLayoutHoursApplied: 0,
    moduleLayoutSeriesMismatchLossKwh: 0,
    moduleLayoutParallelMismatchLossKwh: 0,
    moduleLayoutInterconnectLossKwh: 0,
    moduleLayoutHotSpotHours: 0,
    moduleLayoutZenerHours: 0,
    moduleLayoutMaxCellDissipationW: 0,
    moduleLayoutEstimatedMaxCellTemperatureC: 0,
    monthly: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      acEnergyBeforePlantLossesKwh: 0,
      dcEnergyAfterWiringKwh: 0,
      frontPoaKwhM2: 0,
      rearPoaKwhM2: 0,
      bifacialContributionKwhM2: 0,
      bifacialDcGainKwh: 0,
    })),
  };
}

/** Inclinação vigente de um campo fixo no dia, já considerando o calendário. */
function activeFixedTiltDeg(
  subarray: PvSubarrayConfiguration,
  dayOfYear: number,
) {
  if (subarray.orientation.kind !== "fixed") return null;
  const { seasonalTilt, tiltDeg } = subarray.orientation;
  return seasonalTilt ? seasonalTiltAt(seasonalTilt, dayOfYear) : tiltDeg;
}

function resolvedSurfaceOrientation(
  subarray: PvSubarrayConfiguration,
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  dayOfYear: number,
): ResolvedSurfaceOrientation {
  if (subarray.orientation.kind === "fixed") {
    const { seasonalTilt } = subarray.orientation;
    return {
      // Com calendário sazonal, `tiltDeg` continua sendo a referência e a
      // inclinação efetiva desta hora vem da posição vigente no dia.
      tiltDeg: seasonalTilt
        ? seasonalTiltAt(seasonalTilt, dayOfYear)
        : subarray.orientation.tiltDeg,
      azimuthDeg: subarray.orientation.azimuthDeg,
      trackerThetaDeg: null,
      trackerOperatingMode: null,
    };
  }
  if (subarray.orientation.kind === "dual-axis") {
    const tracker = calculateDualAxisOperatingOrientation(
      solarZenithDeg,
      solarAzimuthDeg,
      windSpeedMs,
      subarray.orientation,
    );
    return tracker
      ? {
          tiltDeg: tracker.surfaceTiltDeg,
          azimuthDeg: tracker.surfaceAzimuthDeg,
          trackerThetaDeg: tracker.surfaceTiltDeg,
          trackerOperatingMode: tracker.operatingMode,
        }
      : {
          tiltDeg: subarray.orientation.nightStowTiltDeg,
          azimuthDeg: subarray.orientation.nightStowAzimuthDeg,
          trackerThetaDeg: null,
          trackerOperatingMode: null,
        };
  }
  const tracker = calculateSingleAxisOperatingOrientation(
    solarZenithDeg,
    solarAzimuthDeg,
    windSpeedMs,
    subarray.orientation,
  );
  return tracker
    ? {
        tiltDeg: tracker.surfaceTiltDeg,
        azimuthDeg: tracker.surfaceAzimuthDeg,
        trackerThetaDeg: tracker.trackerThetaDeg,
        trackerOperatingMode: tracker.operatingMode,
      }
    : {
        tiltDeg: subarray.orientation.axisTiltDeg,
        azimuthDeg: (subarray.orientation.axisAzimuthDeg + 90) % 360,
        trackerThetaDeg: null,
        trackerOperatingMode: null,
      };
}

function recordTrackerOperatingStep(
  runtime: PlantSubarrayRuntime,
  surface: ResolvedSurfaceOrientation,
  stepHours: number,
) {
  if (surface.trackerThetaDeg === null) return;
  runtime.accumulator.minimumTrackerRotationDeg = Math.min(
    runtime.accumulator.minimumTrackerRotationDeg,
    surface.trackerThetaDeg,
  );
  runtime.accumulator.maximumTrackerRotationDeg = Math.max(
    runtime.accumulator.maximumTrackerRotationDeg,
    surface.trackerThetaDeg,
  );
  if (surface.trackerOperatingMode === "night-stow") {
    runtime.accumulator.trackerNightStowHours += stepHours;
  } else if (surface.trackerOperatingMode === "wind-stow") {
    runtime.accumulator.trackerWindStowHours += stepHours;
  }
}

const NEAR_SHADING_ORIENTATION_STEP_DEG = 0.5;

function quantizedNearShadingOrientation(value: number) {
  return (
    Math.round(value / NEAR_SHADING_ORIENTATION_STEP_DEG) *
    NEAR_SHADING_ORIENTATION_STEP_DEG
  );
}

/**
 * Orienta, no mesmo instante, todos os campos mapeados na cena. Assim um
 * tracker pode sombrear outro campo com a posição realmente vigente, sem
 * congelar a geometria na posição de repouso salva pelo editor.
 */
function orientedNearShadingScene(
  runtime: PlantSubarrayRuntime,
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  dayOfYear: number,
) {
  if (!runtime.nearShadingScene) return null;
  let orientedScene = runtime.nearShadingScene;
  const fingerprintParts: string[] = [];
  for (const field of orientedScene.pvFields) {
    const subarray =
      field.subarrayId === runtime.subarray.id
        ? runtime.subarray
        : runtime.plantSubarrays.find(
            (candidate) => candidate.id === field.subarrayId,
          );
    if (!subarray) continue;
    const surface = resolvedSurfaceOrientation(
      subarray,
      solarZenithDeg,
      solarAzimuthDeg,
      windSpeedMs,
      dayOfYear,
    );
    const tiltDeg = quantizedNearShadingOrientation(surface.tiltDeg);
    const azimuthDeg =
      ((quantizedNearShadingOrientation(surface.azimuthDeg) % 360) + 360) %
      360;

    let rowOrientations: { tiltDeg: number; azimuthDeg: number }[] | undefined;
    let terrainOrientationFingerprint = "";

    if (
      subarray.orientation.kind === "single-axis" &&
      subarray.orientation.backtracking &&
      orientedScene.terrain.kind === "triangulated"
    ) {
      rowOrientations = [];
      const rows = Math.max(1, Math.round(field.rows));
      const layoutAzimuthRad = (field.azimuthDeg * Math.PI) / 180;
      const facing = { x: Math.sin(layoutAzimuthRad), y: Math.cos(layoutAzimuthRad) };
      const rowCenters = Array.from({ length: rows }, (_, rowIndex) => {
        const offsetM = ((rows - 1) / 2 - rowIndex) * field.rowPitchM;
        return {
          eastM: field.originEastM + facing.x * offsetM,
          northM: field.originNorthM + facing.y * offsetM,
        };
      });
      const crossAxisTiltsDeg = terrainCrossAxisTiltsDeg(
        orientedScene.terrain,
        rowCenters,
        field.rowPitchM,
        subarray.orientation.crossAxisTiltDeg,
      );

      for (let rowIndex = 0; rowIndex < rows; rowIndex++) {
        const trackerResult = calculateSingleAxisOperatingOrientation(
          solarZenithDeg,
          solarAzimuthDeg,
          windSpeedMs,
          {
            ...subarray.orientation,
            crossAxisTiltDeg: crossAxisTiltsDeg[rowIndex],
          },
        );

        const localTilt = quantizedNearShadingOrientation(
          trackerResult?.surfaceTiltDeg ?? surface.tiltDeg,
        );
        const localAzimuth =
          ((quantizedNearShadingOrientation(
            trackerResult?.surfaceAzimuthDeg ?? surface.azimuthDeg,
          ) % 360) + 360) % 360;
        rowOrientations.push({ tiltDeg: localTilt, azimuthDeg: localAzimuth });
        terrainOrientationFingerprint += `|${localTilt.toFixed(1)}:${localAzimuth.toFixed(1)}`;
      }
    }

    fingerprintParts.push(
      `${field.subarrayId}:${tiltDeg.toFixed(1)}:${azimuthDeg.toFixed(1)}${terrainOrientationFingerprint}`,
    );
    orientedScene =
      nearShadingSceneForSubarray(
        orientedScene,
        field.subarrayId,
        tiltDeg,
        azimuthDeg,
        rowOrientations,
      ) ?? orientedScene;
  }
  const targetField = orientedScene.pvFields.find(
    (field) => field.subarrayId === runtime.subarray.id,
  );
  const targetScene = nearShadingSceneForSubarray(
    orientedScene,
    runtime.subarray.id,
    undefined,
    undefined,
    targetField?.rowOrientations,
  );
  return targetScene
    ? { key: fingerprintParts.join("|"), scene: targetScene }
    : null;
}

function nearShadingLookupForSolar(
  runtime: PlantSubarrayRuntime,
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  dayOfYear: number,
) {
  const oriented = orientedNearShadingScene(
    runtime,
    solarZenithDeg,
    solarAzimuthDeg,
    windSpeedMs,
    dayOfYear,
  );
  if (!oriented) return runtime.nearShadingLookup;
  const cached = runtime.dynamicNearShadingLookups.get(oriented.key);
  if (cached) return cached;
  const lookup = createNearShadingBeamLookup(oriented.scene);
  runtime.dynamicNearShadingLookups.set(oriented.key, lookup);
  return lookup;
}

function moduleLayoutMaskLookupForSolar(
  runtime: PlantSubarrayRuntime,
  solarZenithDeg: number,
  solarAzimuthDeg: number,
  windSpeedMs: number,
  dayOfYear: number,
) {
  const oriented = orientedNearShadingScene(
    runtime,
    solarZenithDeg,
    solarAzimuthDeg,
    windSpeedMs,
    dayOfYear,
  );
  if (!oriented || !runtime.moduleLayout) {
    return runtime.moduleLayoutMaskLookup;
  }
  const cached = runtime.dynamicModuleLayoutMaskLookups.get(oriented.key);
  if (cached) return cached;
  const topology = runtime.moduleLayout.moduleTopology;
  const substringsPerModule = topology.cellColumns * topology.cellRows;
  const lookup = createNearShadingSubstringMaskLookup(
    oriented.scene,
    substringsPerModule,
    topology.cellColumns,
    topology.cellRows
  );
  runtime.dynamicModuleLayoutMaskLookups.set(oriented.key, lookup);
  return lookup;
}

function horizonDiffuseFactor(
  runtime: PlantSubarrayRuntime,
  configuration: SimulationConfiguration,
  surface: ResolvedSurfaceOrientation,
) {
  if (configuration.horizonProfile.length === 0) return 1;
  const key = `${surface.tiltDeg.toFixed(1)}:${surface.azimuthDeg.toFixed(1)}`;
  const cached = runtime.horizonDiffuseCache.get(key);
  if (cached !== undefined) return cached;
  let totalWeight = 0;
  let visibleWeight = 0;
  for (let elevationDeg = 5; elevationDeg < 90; elevationDeg += 10) {
    const solidAngleFactor = Math.cos(toRadians(elevationDeg));
    for (let azimuthDeg = 5; azimuthDeg < 360; azimuthDeg += 10) {
      const incidence = surfaceCosine(
        elevationDeg,
        azimuthDeg,
        surface.tiltDeg,
        surface.azimuthDeg,
      );
      const weight = incidence * solidAngleFactor;
      if (weight <= 0) continue;
      totalWeight += weight;
      if (
        elevationDeg >
        interpolateHorizonElevation(configuration.horizonProfile, azimuthDeg)
      ) {
        visibleWeight += weight;
      }
    }
  }
  const factor = totalWeight > 0 ? visibleWeight / totalWeight : 1;
  runtime.horizonDiffuseCache.set(key, factor);
  return factor;
}

function interpolatedModuleMppPowerW(
  runtime: PlantSubarrayRuntime,
  irradianceWm2: number,
  cellTemperatureC: number,
) {
  if (irradianceWm2 <= 0) return 0;
  const irradianceStep = 10;
  const temperatureStep = 1;
  const lowerIrradiance =
    Math.floor(irradianceWm2 / irradianceStep) * irradianceStep;
  const upperIrradiance = lowerIrradiance + irradianceStep;
  const lowerTemperature =
    Math.floor(cellTemperatureC / temperatureStep) * temperatureStep;
  const upperTemperature = lowerTemperature + temperatureStep;
  const powerAt = (irradiance: number, temperature: number) => {
    const key = `${irradiance}:${temperature}`;
    const cached = runtime.modulePowerCache.get(key);
    if (cached !== undefined) return cached;
    const power = moduleMppPowerW(runtime.module, irradiance, temperature);
    runtime.modulePowerCache.set(key, power);
    return power;
  };
  const irradiancePosition =
    (irradianceWm2 - lowerIrradiance) / irradianceStep;
  const temperaturePosition =
    (cellTemperatureC - lowerTemperature) / temperatureStep;
  const lowerPower =
    powerAt(lowerIrradiance, lowerTemperature) *
      (1 - irradiancePosition) +
    powerAt(upperIrradiance, lowerTemperature) * irradiancePosition;
  const upperPower =
    powerAt(lowerIrradiance, upperTemperature) *
      (1 - irradiancePosition) +
    powerAt(upperIrradiance, upperTemperature) * irradiancePosition;
  return (
    lowerPower * (1 - temperaturePosition) +
    upperPower * temperaturePosition
  );
}

/**
 * Curva I–V do módulo na mesma grade de 10 W/m² e 1 °C usada pela potência.
 * A janela de tensão do inversor é uma decisão de fronteira, não um valor
 * contínuo, então a grade é interpolada por vizinho inferior em vez de
 * bilinearmente: um ponto intermediário inventaria uma tensão que a curva não
 * produz. Devolve `null` para módulos sem parâmetros one-diode.
 */
function cachedModuleIvSolution(
  runtime: PlantSubarrayRuntime,
  irradianceWm2: number,
  cellTemperatureC: number,
) {
  if (irradianceWm2 <= 0) return null;
  const gridIrradiance = Math.floor(irradianceWm2 / 10) * 10;
  const gridTemperature = Math.floor(cellTemperatureC);
  const key = `${gridIrradiance}:${gridTemperature}`;
  const cached = runtime.moduleIvCache.get(key);
  if (cached !== undefined) return cached;
  const solution = moduleIvSolution(
    runtime.module,
    gridIrradiance,
    gridTemperature,
  );
  runtime.moduleIvCache.set(key, solution);
  return solution;
}

/**
 * Combina a POA de orientações que dividem as mesmas entradas MPPT.
 *
 * Duas regras, porque os campos têm naturezas diferentes:
 *
 * IRRADIÂNCIAS somam pelo número de strings — é a média do que cada plano
 * entrega, ponderada pelo tamanho de cada plano.
 *
 * FRAÇÕES não. Uma fração é uma razão, e a média de razões ponderada por
 * quantidade seria dominada pelo plano maior mesmo que ele esteja no escuro.
 * Elas são ponderadas pela irradiância que cada plano de fato traz, que é o que
 * dá peso físico ao quanto aquela fração importa naquela hora.
 *
 * Com uma orientação só o resultado é idêntico ao de entrada, e isso está sob
 * teste: é o que garante que ligar esta função não mexeu em nenhum projeto que
 * não use orientações compartilhadas.
 */
function blendPlantPoa(
  entries: readonly { poa: PlantPoaResult; strings: number }[],
): PlantPoaResult {
  if (entries.length === 1) return entries[0].poa;
  const stringTotal = entries.reduce((total, entry) => total + entry.strings, 0);
  if (stringTotal <= 0) return entries[0].poa;

  const byStrings = (pick: (poa: PlantPoaResult) => number) =>
    entries.reduce(
      (total, entry) => total + pick(entry.poa) * entry.strings,
      0,
    ) / stringTotal;

  // Peso energético: strings vezes o recurso que aquele plano traz na hora.
  const energyWeights = entries.map(
    (entry) => entry.strings * Math.max(0, entry.poa.poaUnshadedWm2),
  );
  const energyTotal = energyWeights.reduce((total, weight) => total + weight, 0);
  const byEnergy = (pick: (poa: PlantPoaResult) => number) =>
    energyTotal > 0
      ? entries.reduce(
          (total, entry, index) => total + pick(entry.poa) * energyWeights[index],
          0,
        ) / energyTotal
      : byStrings(pick);

  return {
    ...entries[0].poa,
    poaUnshadedWm2: byStrings((poa) => poa.poaUnshadedWm2),
    poaAfterHorizonWm2: byStrings((poa) => poa.poaAfterHorizonWm2),
    poaAfterNearShadingLinearWm2: byStrings(
      (poa) => poa.poaAfterNearShadingLinearWm2,
    ),
    poaAfterNearShadingWm2: byStrings((poa) => poa.poaAfterNearShadingWm2),
    poaEffectiveWm2: byStrings((poa) => poa.poaEffectiveWm2),
    frontBeamEffectiveWm2: byStrings((poa) => poa.frontBeamEffectiveWm2),
    moduleLayoutDirectIrradianceWm2: byStrings(
      (poa) => poa.moduleLayoutDirectIrradianceWm2,
    ),
    moduleLayoutDiffuseIrradianceWm2: byStrings(
      (poa) => poa.moduleLayoutDiffuseIrradianceWm2,
    ),
    frontEffectiveWm2: byStrings((poa) => poa.frontEffectiveWm2),
    powerEffectiveWm2: byStrings((poa) => poa.powerEffectiveWm2),
    rearPoaWm2: byStrings((poa) => poa.rearPoaWm2),
    bifacialContributionWm2: byStrings((poa) => poa.bifacialContributionWm2),
    nearShadingElectricalFactor: byEnergy(
      (poa) => poa.nearShadingElectricalFactor,
    ),
    horizonBlockedFraction: byEnergy((poa) => poa.horizonBlockedFraction),
    nearShadingBlockedFraction: byEnergy(
      (poa) => poa.nearShadingBlockedFraction,
    ),
    regularRowShadedHeightFraction: byEnergy(
      (poa) => poa.regularRowShadedHeightFraction,
    ),
  };
}

function plantPlaneOfArrayIrradiance(
  record: WeatherRecord,
  dataset: ClimateDataset,
  configuration: SimulationConfiguration,
  runtime: PlantSubarrayRuntime,
  useCurrentScene: boolean,
): PlantPoaResult {
  const centerSolar = calculateSolarPosition(
    record.dayOfYear,
    record.hour,
    dataset.latitude,
    dataset.longitude,
    dataset.timeZone,
  );
  const components =
    record.dniWm2 === null || record.dhiWm2 === null
      ? erbsDecomposition(
          record.ghiWm2,
          record.dayOfYear,
          centerSolar.zenithDeg,
          centerSolar.cosZenith,
        )
      : { dniWm2: record.dniWm2, dhiWm2: record.dhiWm2 };
  const centerSurface = resolvedSurfaceOrientation(
    runtime.subarray,
    centerSolar.zenithDeg,
    centerSolar.azimuthDeg,
    record.windSpeedMs,
    record.dayOfYear,
  );
  const surfaceConfiguration = {
    ...configuration,
    tiltDeg: centerSurface.tiltDeg,
    azimuthDeg: centerSurface.azimuthDeg,
  };
  let front: ReturnType<typeof planeOfArrayIrradiance> | null = null;
  let rearPoaWm2 = 0;
  let regularRowShadedHeightFraction = 0;

  // Com ajuste sazonal, a cena desta hora é a da posição vigente. Sem ele, a
  // variante não existe e vale a cena única.
  const sceneVariant =
    runtime.seasonalSceneVariants?.get(centerSurface.tiltDeg) ?? null;
  const activeDiffuseFactors =
    sceneVariant?.diffuseFactors ?? runtime.diffuseFactors;
  const referenceNearShadingLookup =
    sceneVariant?.nearShadingLookup ?? runtime.nearShadingLookup;
  const activeNearShadingLookup = runtime.nearShadingScene
    ? (elevationDeg: number, azimuthDeg: number) =>
        nearShadingLookupForSolar(
          runtime,
          90 - elevationDeg,
          azimuthDeg,
          record.windSpeedMs,
          record.dayOfYear,
        )?.(elevationDeg, azimuthDeg) ?? {
          beamLinearFactor: 1,
          combinedBeamFactor: 1,
        }
    : referenceNearShadingLookup;

  if (useCurrentScene && activeDiffuseFactors && activeNearShadingLookup) {
    front = planeOfArrayIrradiance(
      record,
      dataset,
      surfaceConfiguration,
      activeDiffuseFactors,
      activeNearShadingLookup,
      (solarZenithDeg, solarAzimuthDeg) =>
        resolvedSurfaceOrientation(
          runtime.subarray,
          solarZenithDeg,
          solarAzimuthDeg,
          record.windSpeedMs,
          record.dayOfYear,
        ),
    );
  }

  if (
    useCurrentScene &&
    !runtime.subarray.bifacial.enabled &&
    runtime.subarray.orientation.kind !== "fixed"
  ) {
    const trackerSubsteps = 6;
    const intervalHours = (dataset.intervalMinutes ?? 60) / 60;
    for (let substep = 0; substep < trackerSubsteps; substep += 1) {
      const hour =
        record.hour -
        intervalHours / 2 +
        ((substep + 0.5) * intervalHours) / trackerSubsteps;
      const solar = calculateSolarPosition(
        record.dayOfYear,
        hour,
        dataset.latitude,
        dataset.longitude,
        dataset.timeZone,
      );
      recordTrackerOperatingStep(
        runtime,
        resolvedSurfaceOrientation(
          runtime.subarray,
          solar.zenithDeg,
          solar.azimuthDeg,
          record.windSpeedMs,
          record.dayOfYear,
        ),
        intervalHours / trackerSubsteps,
      );
    }
  }

  if (!useCurrentScene || runtime.subarray.bifacial.enabled) {
    const substeps = 6;
    const intervalHours = (dataset.intervalMinutes ?? 60) / 60;
    let poaUnshadedSum = 0;
    let poaAfterHorizonSum = 0;
    let frontDirectBeforeIamSum = 0;
    let frontDirectBeforeRowsAfterIamSum = 0;
    let frontDirectAfterIamSum = 0;
    let frontBeamAfterIamSum = 0;
    let frontSkySum = 0;
    let frontGroundSum = 0;
    let rearGlobalSum = 0;
    let beamUnshadedSum = 0;
    let beamAfterHorizonSum = 0;
    let regularRowShadedHeightFractionSum = 0;
    for (let substep = 0; substep < substeps; substep += 1) {
      const hour =
        record.hour -
        intervalHours / 2 +
        ((substep + 0.5) * intervalHours) / substeps;
      const solar = calculateSolarPosition(
        record.dayOfYear,
        hour,
        dataset.latitude,
        dataset.longitude,
        dataset.timeZone,
      );
      const surface = resolvedSurfaceOrientation(
        runtime.subarray,
        solar.zenithDeg,
        solar.azimuthDeg,
        record.windSpeedMs,
        record.dayOfYear,
      );
      recordTrackerOperatingStep(
        runtime,
        surface,
        intervalHours / substeps,
      );
      const elevationDeg = 90 - solar.zenithDeg;
      const sunAboveHorizon = solar.cosZenith > 0;
      const horizonVisible =
        sunAboveHorizon &&
        elevationDeg >
          interpolateHorizonElevation(
            configuration.horizonProfile,
            solar.azimuthDeg,
          );
      const rearSurface: ResolvedSurfaceOrientation = {
        tiltDeg: 180 - surface.tiltDeg,
        azimuthDeg: (surface.azimuthDeg + 180) % 360,
        trackerThetaDeg: null,
        trackerOperatingMode: null,
      };
      const groundSurface: ResolvedSurfaceOrientation = {
        tiltDeg: 0,
        azimuthDeg: 0,
        trackerThetaDeg: null,
        trackerOperatingMode: null,
      };
      const frontSkyHorizonFactor = horizonDiffuseFactor(
        runtime,
        configuration,
        surface,
      );
      const rearSkyHorizonFactor = horizonDiffuseFactor(
        runtime,
        configuration,
        rearSurface,
      );
      const groundSkyHorizonFactor = horizonDiffuseFactor(
        runtime,
        configuration,
        groundSurface,
      );
      const frontCosine = surfaceCosine(
        elevationDeg,
        solar.azimuthDeg,
        surface.tiltDeg,
        surface.azimuthDeg,
      );
      const rearCosine = surfaceCosine(
        elevationDeg,
        solar.azimuthDeg,
        rearSurface.tiltDeg,
        rearSurface.azimuthDeg,
      );
      const frontIam = calculateIam(resolvedIamModel(configuration), frontCosine);
      const rearIam = calculateIam(resolvedIamModel(configuration), rearCosine);
      const tiltRad = toRadians(surface.tiltDeg);
      const frontTransposition = calculateTransposition({
        configuration: configuration.transposition,
        ghiWm2: record.ghiWm2,
        dhiWm2: components.dhiWm2,
        dniWm2: components.dniWm2,
        solarZenithDeg: solar.zenithDeg,
        solarAzimuthDeg: solar.azimuthDeg,
        surfaceTiltDeg: surface.tiltDeg,
        surfaceAzimuthDeg: surface.azimuthDeg,
        groundAlbedo: configuration.albedo,
        dayOfYear: record.dayOfYear,
      });
      const rearTransposition = calculateTransposition({
        configuration: configuration.transposition,
        ghiWm2: record.ghiWm2,
        dhiWm2: components.dhiWm2,
        dniWm2: components.dniWm2,
        solarZenithDeg: solar.zenithDeg,
        solarAzimuthDeg: solar.azimuthDeg,
        surfaceTiltDeg: rearSurface.tiltDeg,
        surfaceAzimuthDeg: rearSurface.azimuthDeg,
        groundAlbedo: 0,
        dayOfYear: record.dayOfYear,
      });
      const groundTransposition = calculateTransposition({
        configuration: configuration.transposition,
        ghiWm2: record.ghiWm2,
        dhiWm2: components.dhiWm2,
        dniWm2: components.dniWm2,
        solarZenithDeg: solar.zenithDeg,
        solarAzimuthDeg: solar.azimuthDeg,
        surfaceTiltDeg: 0,
        surfaceAzimuthDeg: 0,
        groundAlbedo: 0,
        dayOfYear: record.dayOfYear,
      });
      const frontDirectionalWm2 =
        frontTransposition.components.beamWm2 +
        frontTransposition.components.circumsolarDiffuseWm2;
      const frontBeamWm2 = frontTransposition.components.beamWm2;
      const rearDirectionalWm2 =
        rearTransposition.components.beamWm2 +
        rearTransposition.components.circumsolarDiffuseWm2;
      const frontSkyUnshaded =
        frontTransposition.components.isotropicSkyDiffuseWm2 +
        frontTransposition.components.horizonBrighteningDiffuseWm2;
      const rearSkyUnshaded =
        rearTransposition.components.isotropicSkyDiffuseWm2 +
        rearTransposition.components.horizonBrighteningDiffuseWm2;
      const groundDirectionalWm2 =
        groundTransposition.components.beamWm2 +
        groundTransposition.components.circumsolarDiffuseWm2;
      const groundSkyWm2 =
        groundTransposition.components.isotropicSkyDiffuseWm2 +
        groundTransposition.components.horizonBrighteningDiffuseWm2;
      const beamUnshaded = sunAboveHorizon ? frontDirectionalWm2 : 0;
      const skyUnshaded = frontSkyUnshaded;
      const groundUnshaded =
        frontTransposition.components.groundReflectedWm2;
      const beamAfterHorizon = horizonVisible ? beamUnshaded : 0;
      const horizontalBeamAfterHorizonWm2 = horizonVisible
        ? groundDirectionalWm2
        : 0;
      const groundHorizontalIrradianceWm2 =
        horizontalBeamAfterHorizonWm2 +
        groundSkyWm2 * groundSkyHorizonFactor;
      const groundAfterHorizon =
        groundHorizontalIrradianceWm2 *
        configuration.albedo *
        (1 - Math.cos(tiltRad)) *
        0.5;
      if (
        (record.ghiWm2 <= 0 &&
          components.dhiWm2 <= 0 &&
          components.dniWm2 <= 0) ||
        (!horizonVisible && components.dhiWm2 <= 0)
      ) {
        poaUnshadedSum += beamUnshaded + skyUnshaded + groundUnshaded;
        poaAfterHorizonSum +=
          beamAfterHorizon +
          skyUnshaded * frontSkyHorizonFactor +
          groundAfterHorizon;
        beamUnshadedSum += beamUnshaded;
        beamAfterHorizonSum += beamAfterHorizon;
        continue;
      }
      const rows = calculateInfiniteShedsIrradiance({
        surfaceTiltDeg: surface.tiltDeg,
        surfaceAzimuthDeg: surface.azimuthDeg,
        solarZenithDeg: solar.zenithDeg,
        solarAzimuthDeg: solar.azimuthDeg,
        ghiWm2: record.ghiWm2,
        dhiWm2: components.dhiWm2,
        dniWm2: components.dniWm2,
        rows: runtime.subarray.orientation.rows,
        // O solo é reconstruído abaixo com horizonte horizontal próprio e
        // albedos independentes para a frente e a traseira.
        albedo: 0,
        frontIamFactor: frontIam,
        rearIamFactor: rearIam,
        samples: 100,
      });
      regularRowShadedHeightFractionSum += horizonVisible
        ? rows.front.shadedFraction
        : 0;
      const rearAlbedo =
        runtime.subarray.bifacial.groundAlbedoMonthly[record.month - 1] ??
        configuration.albedo;
      const frontDirectBeforeIam =
        horizonVisible
          ? frontDirectionalWm2 * (1 - rows.front.shadedFraction)
          : 0;
      const groundIrradianceBeforeAlbedoWm2 =
        rows.groundUnshadedFraction * horizontalBeamAfterHorizonWm2 +
        rows.viewFactors.groundSky *
          components.dhiWm2 *
          groundSkyHorizonFactor;
      const frontGroundWm2 =
        groundIrradianceBeforeAlbedoWm2 *
        rows.viewFactors.frontGround *
        configuration.albedo;
      const rearGroundWm2 =
        groundIrradianceBeforeAlbedoWm2 *
        rows.viewFactors.rearGround *
        rearAlbedo;
      const frontSkyViewFactor =
        frontTransposition.diagnostics.skyViewFactor;
      const rearSkyViewFactor =
        rearTransposition.diagnostics.skyViewFactor;
      const frontSkyAfterRowsWm2 =
        frontSkyViewFactor > 1e-9
          ? frontSkyUnshaded *
            clamp(rows.viewFactors.frontSky / frontSkyViewFactor, 0, 1)
          : 0;
      const rearSkyAfterRowsWm2 =
        rearSkyViewFactor > 1e-9
          ? rearSkyUnshaded *
            clamp(rows.viewFactors.rearSky / rearSkyViewFactor, 0, 1)
          : 0;

      poaUnshadedSum += beamUnshaded + skyUnshaded + groundUnshaded;
      poaAfterHorizonSum +=
        beamAfterHorizon +
        skyUnshaded * frontSkyHorizonFactor +
        groundAfterHorizon;
      frontDirectBeforeIamSum += frontDirectBeforeIam;
      frontDirectBeforeRowsAfterIamSum += horizonVisible
        ? frontDirectionalWm2 * frontIam
        : 0;
      frontDirectAfterIamSum += horizonVisible
        ? frontDirectionalWm2 *
          (1 - rows.front.shadedFraction) *
          frontIam
        : 0;
      frontBeamAfterIamSum += horizonVisible
        ? frontBeamWm2 * (1 - rows.front.shadedFraction) * frontIam
        : 0;
      frontSkySum +=
        frontSkyAfterRowsWm2 * frontSkyHorizonFactor;
      frontGroundSum += frontGroundWm2;
      rearGlobalSum +=
        (horizonVisible
          ? rearDirectionalWm2 *
            (1 - rows.rear.shadedFraction) *
            rearIam
          : 0) +
        rearSkyAfterRowsWm2 * rearSkyHorizonFactor +
        rearGroundWm2;
      beamUnshadedSum += beamUnshaded;
      beamAfterHorizonSum += beamAfterHorizon;
    }
    rearPoaWm2 = rearGlobalSum / substeps;
    regularRowShadedHeightFraction = clamp(
      regularRowShadedHeightFractionSum / substeps,
      0,
      1,
    );
    if (!useCurrentScene) {
      const poaUnshadedWm2 = Math.max(0, poaUnshadedSum / substeps);
      const poaAfterHorizonWm2 = Math.max(
        0,
        poaAfterHorizonSum / substeps,
      );
      const beamUnshaded = beamUnshadedSum / substeps;
      const beamAfterHorizon = beamAfterHorizonSum / substeps;
      const frontDirectBeforeIam = frontDirectBeforeIamSum / substeps;
      const frontAfterRowsBeforeIam =
        frontDirectBeforeIam +
        frontSkySum / substeps +
        frontGroundSum / substeps;
      const frontEffective =
        frontDirectAfterIamSum / substeps +
        frontSkySum / substeps +
        frontGroundSum / substeps;
      front = {
        poaUnshadedWm2,
        poaAfterHorizonWm2,
        poaAfterNearShadingLinearWm2: Math.max(
          0,
          frontAfterRowsBeforeIam,
        ),
        poaAfterNearShadingWm2: Math.max(0, frontAfterRowsBeforeIam),
        poaEffectiveWm2: Math.max(0, frontEffective),
        frontBeamEffectiveWm2: Math.max(
          0,
          frontBeamAfterIamSum / substeps,
        ),
        moduleLayoutDirectIrradianceWm2:
          frontDirectBeforeRowsAfterIamSum / substeps,
        moduleLayoutDiffuseIrradianceWm2:
          frontSkySum / substeps + frontGroundSum / substeps,
        nearShadingElectricalFactor: 1,
        horizonBlockedFraction:
          beamUnshaded > 0
            ? clamp(1 - beamAfterHorizon / beamUnshaded, 0, 1)
            : 0,
        nearShadingBlockedFraction:
          beamAfterHorizon > 0
            ? clamp(
                1 - frontDirectBeforeIam / beamAfterHorizon,
                0,
                1,
              )
            : 0,
      };
    }
  }
  if (!front) {
    throw new Error("Não foi possível calcular a irradiância frontal do campo.");
  }
  const bifacial = combineBifacialEffectiveIrradiance(
    front.poaEffectiveWm2,
    rearPoaWm2,
    runtime.subarray.bifacial,
    record.month,
  );
  return {
    ...front,
    moduleLayoutDiffuseIrradianceWm2:
      front.moduleLayoutDiffuseIrradianceWm2 +
      bifacial.rearBifacialContributionWm2,
    frontEffectiveWm2: front.poaEffectiveWm2,
    powerEffectiveWm2: bifacial.effectiveWm2,
    rearPoaWm2: bifacial.rearIncidentWm2,
    bifacialContributionWm2: bifacial.rearBifacialContributionWm2,
    regularRowShadedHeightFraction,
  };
}

export function quadraticOhmicLossKw(
  powerKw: number,
  nominalPowerKw: number,
  lossPercentAtNominal: number,
) {
  if (powerKw <= 0 || nominalPowerKw <= 0 || lossPercentAtNominal <= 0) {
    return 0;
  }
  const load = powerKw / nominalPowerKw;
  return nominalPowerKw * (lossPercentAtNominal / 100) * load * load;
}

/**
 * Aplica uma resposta espectral somente à parcela beam frontal. Difusa,
 * albedo e contribuição traseira permanecem inalteradas.
 */
export function applyBeamOnlySpectralModifier(
  totalEffectiveIrradianceWm2: number,
  frontBeamEffectiveWm2: number,
  spectralModifier: number,
) {
  const total = Math.max(0, totalEffectiveIrradianceWm2);
  // Perez pode produzir uma correção de horizonte difusa negativa; nesse caso
  // a soma efetiva fica menor que a própria parcela beam. Não limitar beam por
  // `total` preserva essa decomposição assinada.
  const beam = Math.max(0, frontBeamEffectiveWm2);
  const modifier = Number.isFinite(spectralModifier)
    ? Math.max(0, spectralModifier)
    : 1;
  return Math.max(0, total + beam * (modifier - 1));
}

export function calculatePumpOperatingPoint(
  availablePowerKw: number,
  systemHeadM: number,
  fallbackEfficiencyPercent: number,
  curve: PumpOperatingPoint[] | undefined,
) {
  const safePowerKw = Math.max(0, availablePowerKw);
  const safeHeadM = Math.max(1e-6, systemHeadM);
  const fallbackEfficiency = clamp(fallbackEfficiencyPercent, 0.1, 100) / 100;
  const validCurve = (curve ?? [])
    .filter((point) => point.flowM3h >= 0 && point.headM > 0 && point.efficiencyPercent > 0 && point.efficiencyPercent <= 100)
    .map((point) => ({
      ...point,
      requiredPowerKw:
        (9.81 * point.flowM3h * point.headM) /
        (3600 * (point.efficiencyPercent / 100)),
    }))
    .sort((first, second) => first.requiredPowerKw - second.requiredPowerKw);
  if (validCurve.length < 2) {
    return {
      flowM3h: (safePowerKw * 3600 * fallbackEfficiency) / (9.81 * safeHeadM),
      headM: safeHeadM,
      efficiencyPercent: fallbackEfficiency * 100,
      source: "nominal" as const,
    };
  }
  if (safePowerKw < validCurve[0].requiredPowerKw) {
    return { flowM3h: 0, headM: validCurve[0].headM, efficiencyPercent: validCurve[0].efficiencyPercent, source: "pump-curve" as const };
  }
  const upperIndex = validCurve.findIndex((point) => point.requiredPowerKw >= safePowerKw);
  if (upperIndex <= 0) {
    const last = validCurve.at(-1)!;
    return { flowM3h: last.flowM3h, headM: last.headM, efficiencyPercent: last.efficiencyPercent, source: "pump-curve" as const };
  }
  const lower = validCurve[upperIndex - 1];
  const upper = validCurve[upperIndex];
  const fraction = clamp(
    (safePowerKw - lower.requiredPowerKw) /
      Math.max(1e-9, upper.requiredPowerKw - lower.requiredPowerKw),
    0,
    1,
  );
  return {
    flowM3h: lower.flowM3h + (upper.flowM3h - lower.flowM3h) * fraction,
    headM: lower.headM + (upper.headM - lower.headM) * fraction,
    efficiencyPercent: lower.efficiencyPercent + (upper.efficiencyPercent - lower.efficiencyPercent) * fraction,
    source: "pump-curve" as const,
  };
}

function lossItem(
  id: string,
  label: string,
  stage: SimulationLoss["stage"],
  inputEnergyKwh: number,
  outputEnergyKwh: number,
  referenceEnergyKwh: number,
): SimulationLoss {
  const energyKwh = inputEnergyKwh - outputEnergyKwh;
  return {
    id,
    label,
    stage,
    inputEnergyKwh,
    outputEnergyKwh,
    energyKwh: Math.abs(energyKwh),
    percentOfInput:
      Math.abs(inputEnergyKwh) > 0
        ? (Math.abs(energyKwh) / Math.abs(inputEnergyKwh)) * 100
        : 0,
    percentOfReference:
      referenceEnergyKwh > 0
        ? (Math.abs(energyKwh) / referenceEnergyKwh) * 100
        : 0,
    kind: energyKwh >= 0 ? "loss" : "gain",
  };
}

export function runHourlySimulation(
  dataset: ClimateDataset,
  electricalConfiguration: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  sceneConfiguration?: NearShadingSceneConfiguration,
  plantConfiguration?: PlantConfiguration,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
  options?: SimulationRunOptions,
): SimulationResult {
  const resolvedConfiguration = normalizeSimulationConfiguration(
    configuration,
    dataset.latitude,
  );
  const resolvedPlant = withPlantEquipmentSnapshots(
    normalizePlantConfiguration(
      plantConfiguration,
      electricalConfiguration,
      resolvedConfiguration.tiltDeg,
      resolvedConfiguration.azimuthDeg,
      resolvedConfiguration.albedo,
    ),
  );
  const plantValidations = validatePlantConfiguration(
    resolvedPlant,
    electricalConfiguration,
  );
  const blockingPlantValidation = plantValidations.find(
    (validation) => validation.severity === "error",
  );
  if (blockingPlantValidation) throw new Error(blockingPlantValidation.message);
  for (const subarray of resolvedPlant.subarrays) {
    const electricalValidation = validateElectricalDesign(
      subarray.electrical,
    ).find(
      (validation) =>
        validation.severity === "error" ||
        validation.id === "mppt-operating-current",
    );
    if (electricalValidation) {
      throw new Error(
        `${subarray.label}: ${electricalValidation.title}: ${electricalValidation.detail}`,
      );
    }
  }
  const configurationValidations = validateSimulationConfiguration(
    resolvedConfiguration,
  );
  const blockingValidation = configurationValidations.find(
    (validation) => validation.severity === "error",
  );
  if (blockingValidation) throw new Error(blockingValidation.message);
  const supportsCurrentScene =
    plantSupportsCurrentNearShadingScene(resolvedPlant);
  const primarySubarray = resolvedPlant.subarrays[0];
  const primaryFixed =
    supportsCurrentScene && primarySubarray.orientation.kind === "fixed"
      ? primarySubarray.orientation
      : null;
  const sceneElectrical = supportsCurrentScene
    ? primarySubarray.electrical
    : electricalConfiguration;
  const sceneTiltDeg = primaryFixed?.tiltDeg ?? resolvedConfiguration.tiltDeg;
  const sceneAzimuthDeg =
    primaryFixed?.azimuthDeg ?? resolvedConfiguration.azimuthDeg;
  const resolvedScene = normalizeNearShadingSceneForPlant(
    sceneConfiguration ??
      createDefaultNearShadingScene(
        sceneElectrical,
        sceneTiltDeg,
        sceneAzimuthDeg,
      ),
    resolvedPlant,
    sceneElectrical,
    sceneTiltDeg,
    sceneAzimuthDeg,
  );
  const sceneValidation = resolvedPlant.subarrays.flatMap((subarray) => {
    const fieldScene = nearShadingSceneForSubarray(
      resolvedScene,
      subarray.id,
    );
    return fieldScene
      ? validateNearShadingScene(fieldScene, subarray.electrical)
      : [{
          id: `scene-field-${subarray.id}`,
          severity: "error" as const,
          message: `${subarray.label}: o campo não está vinculado à cena 3D.`,
        }];
  });
  const blockingSceneValidation = sceneValidation.find(
    (validation) => validation.severity === "error",
  );
  if (blockingSceneValidation) throw new Error(blockingSceneValidation.message);
  const intervalMinutes = dataset.intervalMinutes ?? 60;
  if (![5, 10, 15, 30, 60].includes(intervalMinutes)) {
    throw new Error("O passo climático deve ser 5, 10, 15, 30 ou 60 minutos.");
  }
  const intervalHours = intervalMinutes / 60;
  const annualDurationHours = dataset.records.length * intervalHours;
  if (Math.abs(annualDurationHours - 8760) > 1e-9) {
    throw new Error(
      `A série deve cobrir 8.760 horas; recebeu ${dataset.records.length.toLocaleString("pt-BR")} registros de ${intervalMinutes} minutos.`,
    );
  }

  if (resolvedConfiguration.dcCableCrossSectionSqMm !== undefined) {
    const cableLayout = calculateDcWiringLosses(
      resolvedScene,
      resolvedPlant,
      resolvedConfiguration.dcCableCrossSectionSqMm,
    );
    if (
      !Number.isFinite(cableLayout.ohmicLossStcPercent) ||
      cableLayout.ohmicLossStcPercent >= 100
    ) {
      throw new Error(
        "A seção do cabo CC produz perda resistiva igual ou superior a 100% em STC.",
      );
    }
    resolvedConfiguration.dcWiringLossPercentAtStc =
      cableLayout.ohmicLossStcPercent;
  }

  const runtimes: PlantSubarrayRuntime[] = resolvedPlant.subarrays.map(
    (subarray) => {
      const moduleSpec = resolveModule(subarray.electrical);
      const candidateLayout =
        moduleUsesOneDiode(moduleSpec)
          ? normalizeModuleLayout(
              moduleLayouts?.[subarray.id],
              subarray.id,
              subarray.electrical,
            )
          : null;
      const moduleLayout =
        candidateLayout &&
        !validateModuleLayout(candidateLayout, subarray.electrical).some(
          (issue) => issue.severity === "error",
        )
          ? candidateLayout
          : null;
      const topology =
        moduleLayout?.moduleTopology ??
        inferManufacturerModuleTopology(moduleSpec);
      const substringsPerModule =
        topology.cellColumns * topology.cellRows;
      const cellsX = topology.cellColumns;
      const cellsY = topology.cellRows;
      const fieldScene = nearShadingSceneForSubarray(
        resolvedScene,
        subarray.id,
      );
      const surfaceConfiguration = {
        ...resolvedConfiguration,
        tiltDeg: fieldScene?.pvField.tiltDeg ?? resolvedConfiguration.tiltDeg,
        azimuthDeg:
          fieldScene?.pvField.azimuthDeg ?? resolvedConfiguration.azimuthDeg,
      };
      /**
       * Variantes de cena por posição sazonal.
       *
       * A cena carrega a inclinação do campo FV, e a sombra que ele projeta em
       * si mesmo muda quando a estrutura é remontada. Congelar a cena na
       * inclinação de referência superestimava a energia em 1,42 % no caso
       * medido — quase um terço do próprio ganho sazonal, alto demais para uma
       * nota de rodapé. São só duas posições, então duas cenas resolvem.
       *
       * Os obstáculos informados pelo usuário são preservados: só a inclinação
       * do campo muda entre as variantes.
       */
      const seasonalSchedule =
        subarray.orientation.kind === "fixed"
          ? subarray.orientation.seasonalTilt
          : undefined;
      const sceneVariantFor = (tiltDeg: number) => {
        const variantScene = nearShadingSceneForSubarray(
          resolvedScene,
          subarray.id,
          tiltDeg,
          fieldScene?.pvField.azimuthDeg,
        )!;
        return {
          diffuseFactors: diffuseOpticalFactors(
            { ...surfaceConfiguration, tiltDeg },
            variantScene,
          ),
          nearShadingLookup: createNearShadingBeamLookup(variantScene),
          moduleLayoutMaskLookup: moduleLayout
            ? createNearShadingSubstringMaskLookup(
                variantScene,
                substringsPerModule,
                cellsX,
                cellsY
              )
            : null,
        };
      };
      const seasonalSceneVariants =
        fieldScene && seasonalSchedule
          ? new Map(
              [
                seasonalSchedule.summerTiltDeg,
                seasonalSchedule.winterTiltDeg,
              ].map((tiltDeg) => [tiltDeg, sceneVariantFor(tiltDeg)]),
            )
          : null;

      const base = {
        subarray,
        plantSubarrays: resolvedPlant.subarrays,
        electrical: calculateElectricalDesign(subarray.electrical),
        module: moduleSpec,
        inverter: resolveInverter(subarray.electrical),
        seasonalSceneVariants,
        diffuseFactors: fieldScene
          ? diffuseOpticalFactors(surfaceConfiguration, fieldScene)
          : null,
        nearShadingLookup: fieldScene
          ? createNearShadingBeamLookup(fieldScene)
          : null,
        nearShadingScene: fieldScene,
        dynamicNearShadingLookups: new Map(),
        moduleLayout,
        moduleLayoutSource: fieldScene
          ? "scene-2.5d"
          : "regular-rows",
        moduleLayoutMaskLookup: moduleLayout && fieldScene
          ? createNearShadingSubstringMaskLookup(
              fieldScene,
              substringsPerModule,
              cellsX,
              cellsY
            )
          : null,
        dynamicModuleLayoutMaskLookups: new Map(),
        moduleLayoutResultCache: new Map(),
        horizonDiffuseCache: new Map(),
        modulePowerCache: new Map(),
        moduleIvCache: new Map(),
        overloadLatchedUntilMorning: Array.from({
          length: subarray.electrical.inverterCount,
        }).map(() => false),
        overloadLatchDayOfYear: null,
        accumulator: createSubarrayAccumulator(),
      };

      // Companheiro por orientação compartilhada: mesma eletrônica, mesma
      // cena, mesmo inversor — só o plano muda. Caches próprios, porque a
      // chave de cache não distingue orientação e devolveria a curva errada.
      const sharedOrientationRuntimes = (subarray.sharedOrientations ?? []).map(
        (group) => ({
          strings: group.strings,
          label: group.label,
          runtime: {
            ...base,
            subarray: { ...subarray, orientation: group.orientation },
            moduleLayoutResultCache: new Map(),
            dynamicNearShadingLookups: new Map(),
            dynamicModuleLayoutMaskLookups: new Map(),
            horizonDiffuseCache: new Map(),
            modulePowerCache: new Map(),
            moduleIvCache: new Map(),
            sharedOrientationRuntimes: null,
            primaryStrings: group.strings,
          } as PlantSubarrayRuntime,
        }),
      );

      return {
        ...base,
        sharedOrientationRuntimes: sharedOrientationRuntimes.length
          ? sharedOrientationRuntimes
          : null,
        primaryStrings: primaryOrientationStrings(subarray),
      } as PlantSubarrayRuntime;
    },
  );
  const electrical = {
    totalModules: runtimes.reduce(
      (sum, runtime) => sum + runtime.electrical.totalModules,
      0,
    ),
    dcPowerKw: runtimes.reduce(
      (sum, runtime) => sum + runtime.electrical.dcPowerKw,
      0,
    ),
    acPowerKw: runtimes.reduce(
      (sum, runtime) => sum + runtime.electrical.acPowerKw,
      0,
    ),
    apparentPowerKva: runtimes.reduce(
      (sum, runtime) => sum + runtime.electrical.apparentPowerKva,
      0,
    ),
  };
  const activeModuleLayoutRuntimes = runtimes.filter(
    (runtime) => runtime.moduleLayout !== null,
  );
  const moduleLayoutModelApplied = activeModuleLayoutRuntimes.length > 0;
  const moduleLayoutSources = new Set(
    activeModuleLayoutRuntimes.map((runtime) => runtime.moduleLayoutSource),
  );
  const resolvedModuleLayoutMode = !moduleLayoutModelApplied
    ? null
    : moduleLayoutSources.size > 1
      ? "hybrid"
      : moduleLayoutSources.has("regular-rows")
        ? "regular-rows"
        : "automatic-2.5d";
  const resolvedModuleLayoutTopologyFingerprint = moduleLayoutModelApplied
    ? activeModuleLayoutRuntimes
        .map((runtime) =>
          `${runtime.subarray.id}:${moduleLayoutTopologyFingerprint(runtime.moduleLayout!)}`,
        )
        .sort()
        .join("|")
    : null;
  const nearShadingDiffuseEntries = supportsCurrentScene
    ? runtimes.flatMap((runtime) => {
        const fieldScene = nearShadingSceneForSubarray(
          resolvedScene,
          runtime.subarray.id,
        );
        return fieldScene
          ? [
              {
                weight: runtime.electrical.dcPowerKw,
                factors: calculateNearShadingDiffuseFactors(fieldScene),
              },
            ]
          : [];
      })
    : [];
  const nearShadingDiffuseWeight = nearShadingDiffuseEntries.reduce(
    (total, entry) => total + entry.weight,
    0,
  );
  const nearShadingDiffuseFactors = nearShadingDiffuseWeight > 0
    ? {
        skyDiffuseFactor:
          nearShadingDiffuseEntries.reduce(
            (total, entry) =>
              total + entry.factors.skyDiffuseFactor * entry.weight,
            0,
          ) / nearShadingDiffuseWeight,
        albedoFactor:
          nearShadingDiffuseEntries.reduce(
            (total, entry) =>
              total + entry.factors.albedoFactor * entry.weight,
            0,
          ) / nearShadingDiffuseWeight,
        surfaceSampleCount: nearShadingDiffuseEntries.reduce(
          (total, entry) => total + entry.factors.surfaceSampleCount,
          0,
        ),
        skyDirectionCount: Math.max(
          0,
          ...nearShadingDiffuseEntries.map(
            (entry) => entry.factors.skyDirectionCount,
          ),
        ),
        albedoDirectionCount: Math.max(
          0,
          ...nearShadingDiffuseEntries.map(
            (entry) => entry.factors.albedoDirectionCount,
          ),
        ),
      }
    : {
        skyDiffuseFactor: 1,
        albedoFactor: 1,
        surfaceSampleCount: 0,
        skyDirectionCount: 0,
        albedoDirectionCount: 0,
      };
  const unavailableTargetSteps = Math.round(
    (dataset.records.length * resolvedConfiguration.availabilityLossPercent) /
      100,
  );
  const monthly = Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    energyKwh: 0,
    ghiKwhM2: 0,
    poaKwhM2: 0,
    poaAfterHorizonKwhM2: 0,
    poaAfterNearShadingKwhM2: 0,
    effectivePoaKwhM2: 0,
    gridImportKwh: 0,
    netGridEnergyKwh: 0,
    performanceRatioPercent: 0,
    poaGlobalKwh: 0,
    poaEffectiveKwh: 0,
    dcKwh: 0,
    acKwh: 0,
    inverterLossKwh: 0,
    acLossKwh: 0,
    reactiveEnergyKvarh: 0,
    nearShadingLossKwh: 0,
    consumptionKwh: 0,
    batteryChargeKwh: 0,
    batteryDischargeKwh: 0,
    dumpedEnergyKwh: 0,
    exportKwh: 0,
    lossOfLoadKwh: 0,
    gridImportPeakKwh: 0,
    gridImportOffPeakKwh: 0,
    gridImportPeakDemandKw: 0,
    gridImportOffPeakDemandKw: 0,
    exportPeakKwh: 0,
    exportOffPeakKwh: 0,
    energyPeakKwh: 0,
    energyOffPeakKwh: 0,
    generatorEnergyKwh: 0,
    waterPumpedM3: 0,
    waterShortageM3: 0,
  }));

  let referenceEnergyKwh = 0;
  let afterHorizonKwh = 0;
  let afterNearShadingKwh = 0;
  let afterIamKwh = 0;
  let afterBifacialKwh = 0;
  let afterSoilingKwh = 0;
  let temperatureAdjustedDcKwh = 0;
  let afterNearShadingElectricalKwh = 0;
  let afterModuleQualityKwh = 0;
  let afterLidKwh = 0;
  let afterLetidKwh = 0;
  let afterMismatchKwh = 0;
  let afterDcWiringKwh = 0;
  let afterOperatingPointKwh = 0;
  /**
   * Parcela da perda do ponto de operação causada só por forçar tensão comum
   * entre orientações. Já está descontada da energia pela razão do resolvedor;
   * é acumulada aqui para poder ser NOMEADA, não para ser subtraída de novo.
   */
  let orientationMixingLossKwh = 0;
  let afterModuleElectronicsKwh = 0;
  let operatingPointModelApplied = false;
  let mpptVoltageClampedHours = 0;
  let mpptCurrentClampedHours = 0;
  let mpptOvervoltageBlockedHours = 0;
  let inverterUnclippedKwh = 0;
  let inverterClippedKwh = 0;
  let afterAvailabilityKwh = 0;
  let afterReactivePowerKwh = 0;
  let afterAcWiringKwh = 0;
  let afterTransformerIronKwh = 0;
  let afterTransformerKwh = 0;
  let afterAuxiliaryKwh = 0;
  let afterGridLimitKwh = 0;
  let annualExportEnergyKwh = 0;
  let annualGridImportKwh = 0;
  let annualPoaKwhM2 = 0;
  let annualPoaAfterHorizonKwhM2 = 0;
  let annualPoaAfterNearShadingKwhM2 = 0;
  let annualEffectivePoaKwhM2 = 0;
  let horizonBlockedHours = 0;
  let nearShadingBlockedHours = 0;
  let nearShadingElectricalLossKwh = 0;
  let moduleLayoutHoursApplied = 0;
  let annualModuleLayoutSeriesMismatchLossKwh = 0;
  let annualModuleLayoutParallelMismatchLossKwh = 0;
  let annualModuleLayoutInterconnectLossKwh = 0;
  let moduleLayoutHotSpotHours = 0;
  let moduleLayoutZenerHours = 0;
  let moduleLayoutMaxCellDissipationW = 0;
  let moduleLayoutEstimatedMaxCellTemperatureC = 0;
  let unavailabilityHours = 0;
  let peakAcPowerKw = 0;
  let annualReactiveEnergyKvarh = 0;
  let peakReactivePowerKvar = 0;
  let peakApparentPowerKva = 0;
  let reactivePowerCurtailmentKwh = 0;
  let minimumOperatingPowerFactor = 1;
  let annualGridNetworkLossKwh = 0;
  let annualInverterAuxiliaryConsumptionKwh = 0;
  let minimumGridBusVoltagePu = Infinity;
  let maximumGridBusVoltagePu = -Infinity;
  let maximumGridBranchLoadingPercent = 0;
  const gridNetwork = electricalConfiguration.gridNetwork;
  const gridNetworkEnabled = Boolean(gridNetwork?.enabled);
  if (gridNetworkEnabled) {
    const gridNetworkError = validateGridNetwork(gridNetwork!).find(
      (issue) => issue.severity === "error",
    );
    if (gridNetworkError) throw new Error(gridNetworkError.message);
  }

  const batteryStateOfHealthPercent = clamp(
    resolvedConfiguration.batteryInitialStateOfHealthPercent,
    0,
    100,
  );
  const effectiveBatteryCapacityKwh =
    resolvedConfiguration.batteryCapacityKwh *
    (batteryStateOfHealthPercent / 100);
  const batteryMinimumSocKwh =
    effectiveBatteryCapacityKwh *
    (resolvedConfiguration.batteryMinimumStateOfChargePercent / 100);
  const batteryMaximumSocKwh =
    effectiveBatteryCapacityKwh *
    (resolvedConfiguration.batteryMaximumStateOfChargePercent / 100);
  const batteryUsableWindowKwh = Math.max(
    0,
    batteryMaximumSocKwh - batteryMinimumSocKwh,
  );
  const batteryInitialStateOfChargeKwh = clamp(
    effectiveBatteryCapacityKwh *
      (resolvedConfiguration.batteryInitialStateOfChargePercent / 100),
    batteryMinimumSocKwh,
    batteryMaximumSocKwh,
  );
  let currentBatterySoCKwh = batteryInitialStateOfChargeKwh;
  let currentTankVolumeM3 =
    (resolvedConfiguration.waterTankCapacityM3 ?? 0) *
    ((resolvedConfiguration.waterTankInitialFillPercent ?? 0) / 100);
  let annualPvGenerationKwh = 0;
  let annualPlantConsumptionKwh = 0;
  let annualBatteryChargeKwh = 0;
  let annualBatteryDischargeKwh = 0;
  let annualBatteryLossKwh = 0;
  
  let annualBatterySelfDischargeKwh = 0;
  let annualBatteryElectrochemicalFatigue = 0;
  let dailyMinSocKwh = currentBatterySoCKwh;
  let dailyMaxSocKwh = currentBatterySoCKwh;

  let annualDumpedEnergyKwh = 0;
  let annualLossOfLoadKwh = 0;
  let lossOfLoadHours = 0;
  let annualConsumptionKwh = 0;
  let annualGeneratorEnergyKwh = 0;
  let annualGeneratorFuelInputKwh = 0;
  let annualGeneratorDumpedEnergyKwh = 0;
  let generatorOperatingHours = 0;
  let generatorStartCount = 0;
  let generatorWasRunning = false;
  let annualWaterPumpedM3 = 0;
  let annualWaterShortageM3 = 0;
  let annualPumpElectricalEnergyKwh = 0;
  let pumpOperatingHours = 0;
  const hourlyTrace = options?.includeHourlyTrace
    ? ([] as HourlySimulationTraceRecord[])
    : undefined;

  for (const [recordIndex, record] of dataset.records.entries()) {
    let hourlyIdealDcKw = 0;
    let hourlyAfterHorizonKw = 0;
    let hourlyAfterNearShadingKw = 0;
    let hourlyAfterIamKw = 0;
    let hourlyAfterBifacialKw = 0;
    let hourlyAfterSoilingKw = 0;
    let hourlyTemperatureAdjustedDcKw = 0;
    let hourlyAfterNearShadingElectricalKw = 0;
    let hourlyAfterModuleQualityKw = 0;
    let hourlyAfterLidKw = 0;
    let hourlyAfterLetidKw = 0;
    let hourlyAfterMismatchKw = 0;
    let hourlyAfterDcWiringKw = 0;
    let hourlyAfterOperatingPointKw = 0;
    let hourlyAfterModuleElectronicsKw = 0;
    let hourlyVoltageClamped = false;
    let hourlyCurrentClamped = false;
    let hourlyOvervoltageBlocked = false;
    let hourlyInverterUnclippedKw = 0;
    let hourlyInverterClippedKw = 0;
    let hourlyPoaKwhM2 = 0;
    let hourlyPoaAfterHorizonKwhM2 = 0;
    let hourlyPoaAfterNearShadingKwhM2 = 0;
    let hourlyEffectivePoaKwhM2 = 0;
    let hourlyHorizonBlockedFraction = 0;
    let hourlyNearShadingBlockedFraction = 0;
    let hourlyNearShadingElectricalLossKwh = 0;
    let hourlyModuleLayoutSeriesMismatchLossKwh = 0;
    let hourlyModuleLayoutParallelMismatchLossKwh = 0;
    let hourlyModuleLayoutInterconnectLossKwh = 0;
    let hourlyModuleLayoutApplied = false;
    let hourlyModuleLayoutHotSpot = false;
    let hourlyModuleLayoutZener = false;
    let hourlyModuleLayoutMaxCellDissipationW = 0;
    let hourlyModuleLayoutEstimatedMaxCellTemperatureC = 0;
    let hourlyInverterAuxiliaryConsumptionKw = 0;
    // Custo de forçar tensão comum entre orientações, ponderado pela potência
    // que passa por cada entrada. Fica em zero quando não há mistura.
    let hourlyOrientationMixingRatioSum = 0;
    let hourlyOrientationMixingWeight = 0;

    for (const runtime of runtimes) {
      if (runtime.overloadLatchDayOfYear !== record.dayOfYear) {
        runtime.overloadLatchedUntilMorning.fill(false);
        runtime.overloadLatchDayOfYear = record.dayOfYear;
      }
      const moduleElectronics = runtime.subarray.electrical.moduleElectronics;
      const primaryPoa = plantPlaneOfArrayIrradiance(
        record,
        dataset,
        resolvedConfiguration,
        runtime,
        supportsCurrentScene,
      );
      // Cada orientação da mesma entrada MPPT tem a sua POA. A cadeia CC usa a
      // mistura ponderada; as curvas I–V individuais ficam para o resolvedor
      // do ponto de operação, onde a perda por tensão comum é calculada.
      const sharedPoaEntries = runtime.sharedOrientationRuntimes
        ? runtime.sharedOrientationRuntimes.map((companion) => ({
            strings: companion.strings,
            label: companion.label,
            poa: plantPlaneOfArrayIrradiance(
              record,
              dataset,
              resolvedConfiguration,
              companion.runtime,
              supportsCurrentScene,
            ),
          }))
        : [];
      const poa = sharedPoaEntries.length
        ? blendPlantPoa([
            { poa: primaryPoa, strings: runtime.primaryStrings },
            ...sharedPoaEntries.map((entry) => ({
              poa: entry.poa,
              strings: entry.strings,
            })),
          ])
        : primaryPoa;
      const dcWeight = runtime.electrical.dcPowerKw / electrical.dcPowerKw;
      const idealDcKw =
        runtime.electrical.dcPowerKw * (poa.poaUnshadedWm2 / 1000);
      const afterHorizonKw =
        runtime.electrical.dcPowerKw * (poa.poaAfterHorizonWm2 / 1000);
      const afterNearShadingKw =
        runtime.electrical.dcPowerKw *
        (poa.poaAfterNearShadingWm2 / 1000);
      const iamAdjustedDcKw =
        runtime.electrical.dcPowerKw * (poa.frontEffectiveWm2 / 1000);
      const bifacialAdjustedDcKw =
        runtime.electrical.dcPowerKw * (poa.powerEffectiveWm2 / 1000);
      const soilingFactor =
        1 -
        resolvedConfiguration.soilingMonthlyPercent[record.month - 1] / 100;
      const afterSoilingKw = bifacialAdjustedDcKw * soilingFactor;
      const cellTemperatureC = calculateCellTemperatureC(
        runtime.module,
        poa.powerEffectiveWm2,
        record.tempAirC,
        record.windSpeedMs,
        resolvedConfiguration.thermalU0Wm2K,
        resolvedConfiguration.thermalU1Wm2KPerMs,
      );
      const effectiveModuleIrradianceWm2 =
        poa.powerEffectiveWm2 * soilingFactor;
      const moduleSolarPosition = calculateSolarPosition(
        record.dayOfYear,
        record.hour,
        dataset.latitude,
        dataset.longitude,
        dataset.timeZone,
      );
      const spectralModifier = moduleSpectralAirMassModifier(
        runtime.module,
        calculateRelativeAirMass(moduleSolarPosition.zenithDeg) ?? 38,
      );
      const spectrallyAdjustedModuleIrradianceWm2 =
        applyBeamOnlySpectralModifier(
          poa.powerEffectiveWm2,
          poa.frontBeamEffectiveWm2,
          spectralModifier,
        ) * soilingFactor;
      const frontModuleIrradianceWm2 =
        applyBeamOnlySpectralModifier(
          poa.frontEffectiveWm2,
          poa.frontBeamEffectiveWm2,
          spectralModifier,
        ) * soilingFactor;
      const preserveLegacyPowerPath =
        supportsCurrentScene &&
        runtimes.length === 1 &&
        !runtime.subarray.bifacial.enabled;
      const modulePower = preserveLegacyPowerPath
        ? moduleMppPowerW(
            runtime.module,
            spectrallyAdjustedModuleIrradianceWm2,
            cellTemperatureC,
          )
        : interpolatedModuleMppPowerW(
            runtime,
            spectrallyAdjustedModuleIrradianceWm2,
            cellTemperatureC,
          );
      const temperatureAdjustedDcKw =
        (runtime.electrical.totalModules * modulePower) / 1000;
      const frontOnlyDcKw = runtime.subarray.bifacial.enabled
        ? (runtime.electrical.totalModules *
            interpolatedModuleMppPowerW(
              runtime,
              frontModuleIrradianceWm2,
              cellTemperatureC,
            )) /
          1000
        : temperatureAdjustedDcKw;
      const bifacialDcGainKw = Math.max(
        0,
        temperatureAdjustedDcKw - frontOnlyDcKw,
      );
      let moduleLayoutElectricalFactor = poa.nearShadingElectricalFactor;
      let moduleLayoutSeriesLossFactor = 0;
      let moduleLayoutParallelLossFactor = 0;
      let moduleLayoutInterconnectLossFactor = 0;
      if (runtime.moduleLayout) {
        // A POA linear continua integrada em 6 subpassos. O Module Layout usa
        // a mÃ¡scara espacial no centro da hora e aplica apenas o mismatch
        // adicional; a perda Ã³ptica nÃ£o Ã© contada novamente.
        moduleLayoutElectricalFactor = 1;
        let mask: NearShadingSubstringMask | null = null;
        // A máscara por célula também vem da cena, e portanto também muda
        // com a posição sazonal.
        const seasonalTiltDeg = activeFixedTiltDeg(
          runtime.subarray,
          record.dayOfYear,
        );
        const maskLookup = runtime.nearShadingScene
          ? moduleLayoutMaskLookupForSolar(
              runtime,
              moduleSolarPosition.zenithDeg,
              moduleSolarPosition.azimuthDeg,
              record.windSpeedMs,
              record.dayOfYear,
            )
          : (seasonalTiltDeg === null
              ? null
              : (runtime.seasonalSceneVariants?.get(seasonalTiltDeg)
                  ?.moduleLayoutMaskLookup ?? null)) ??
            runtime.moduleLayoutMaskLookup;
        if (runtime.moduleLayoutSource === "scene-2.5d" && maskLookup) {
          const centerSolar = calculateSolarPosition(
            record.dayOfYear,
            record.hour,
            dataset.latitude,
            dataset.longitude,
            dataset.timeZone,
          );
          const centerElevationDeg = 90 - centerSolar.zenithDeg;
          if (centerElevationDeg > 0) {
            mask = maskLookup(centerElevationDeg, centerSolar.azimuthDeg);
          }
        } else if (poa.regularRowShadedHeightFraction > 0) {
          const topology = runtime.moduleLayout.moduleTopology;
          const substringsPerModule =
            topology.cellColumns * topology.cellRows;
          mask = createRegularRowSubstringMask(
            runtime.subarray.electrical.totalStrings,
            runtime.subarray.electrical.modulesPerString,
            substringsPerModule,
            poa.regularRowShadedHeightFraction,
            topology.cellColumns,
            topology.cellRows
          );
        }
        if (mask && effectiveModuleIrradianceWm2 > 0) {
          if (mask.shadedSubstringCount > 0) {
            const directIrradianceWm2 = Math.max(
              0,
              poa.moduleLayoutDirectIrradianceWm2,
            );
            const diffuseIrradianceWm2 = Math.max(
              0,
              poa.moduleLayoutDiffuseIrradianceWm2,
            );
            const referenceIrradianceWm2 =
              (directIrradianceWm2 + diffuseIrradianceWm2) * soilingFactor;
            if (referenceIrradianceWm2 > 0) {
              const diffuseShare =
                diffuseIrradianceWm2 /
                Math.max(1e-9, directIrradianceWm2 + diffuseIrradianceWm2);
              const diffuseBucket = Math.round(diffuseShare * 4) / 4;
              const cacheKey = [
                mask.signature,
                diffuseBucket.toFixed(2),
              ].join(":");
              let factors = runtime.moduleLayoutResultCache.get(cacheKey);
              if (!factors) {
                const automaticLayout = applyAutomaticNearShadingMask(
                  runtime.moduleLayout,
                  mask,
                  (1 - diffuseBucket) * 1000,
                  diffuseBucket * 1000,
                );
                const layoutResult = calculateModuleLayout(
                  automaticLayout,
                  runtime.subarray.electrical,
                  1000,
                  25,
                );
                const available = layoutResult.availableShadedModulePowerW;
                factors = {
                  electricalFactor:
                    available > 0
                      ? clamp(layoutResult.arrayMppPowerW / available, 0, 1)
                      : 1,
                  seriesLossFactor:
                    available > 0
                      ? clamp(layoutResult.seriesMismatchLossW / available, 0, 1)
                      : 0,
                  parallelLossFactor:
                    available > 0
                      ? clamp(layoutResult.parallelMismatchLossW / available, 0, 1)
                      : 0,
                  interconnectLossFactor:
                    available > 0
                      ? clamp(layoutResult.interconnectLossW / available, 0, 1)
                      : 0,
                  reverseBiasedCellCount:
                    layoutResult.reverseBiasedCellCount,
                  zenerClampedCellCount:
                    layoutResult.zenerClampedCellCount,
                  maxCellDissipationW:
                    layoutResult.maxCellDissipationW,
                };
                runtime.moduleLayoutResultCache.set(cacheKey, factors);
              }
              moduleLayoutElectricalFactor = factors.electricalFactor;
              moduleLayoutSeriesLossFactor = factors.seriesLossFactor;
              moduleLayoutParallelLossFactor = factors.parallelLossFactor;
              moduleLayoutInterconnectLossFactor = factors.interconnectLossFactor;
              const estimatedMaxCellTemperatureC =
                cellTemperatureC +
                factors.maxCellDissipationW *
                  runtime.moduleLayout.moduleTopology
                    .cellThermalResistanceCPerW;
              const hotSpotDetected =
                factors.reverseBiasedCellCount > 0 &&
                estimatedMaxCellTemperatureC >=
                  runtime.moduleLayout.moduleTopology
                    .hotSpotTemperatureLimitC;
              const zenerDetected = factors.zenerClampedCellCount > 0;
              hourlyModuleLayoutHotSpot ||= hotSpotDetected;
              hourlyModuleLayoutZener ||= zenerDetected;
              hourlyModuleLayoutMaxCellDissipationW = Math.max(
                hourlyModuleLayoutMaxCellDissipationW,
                factors.maxCellDissipationW,
              );
              hourlyModuleLayoutEstimatedMaxCellTemperatureC = Math.max(
                hourlyModuleLayoutEstimatedMaxCellTemperatureC,
                estimatedMaxCellTemperatureC,
              );
              hourlyModuleLayoutApplied = true;
              runtime.accumulator.moduleLayoutHoursApplied += intervalHours;
              if (hotSpotDetected) {
                runtime.accumulator.moduleLayoutHotSpotHours += intervalHours;
              }
              if (zenerDetected) {
                runtime.accumulator.moduleLayoutZenerHours += intervalHours;
              }
              runtime.accumulator.moduleLayoutMaxCellDissipationW = Math.max(
                runtime.accumulator.moduleLayoutMaxCellDissipationW,
                factors.maxCellDissipationW,
              );
              runtime.accumulator.moduleLayoutEstimatedMaxCellTemperatureC =
                Math.max(
                  runtime.accumulator
                    .moduleLayoutEstimatedMaxCellTemperatureC,
                  estimatedMaxCellTemperatureC,
                );
              runtime.accumulator.moduleLayoutSeriesMismatchLossKwh +=
                temperatureAdjustedDcKw * factors.seriesLossFactor *
                intervalHours;
              runtime.accumulator.moduleLayoutParallelMismatchLossKwh +=
                temperatureAdjustedDcKw * factors.parallelLossFactor *
                intervalHours;
              runtime.accumulator.moduleLayoutInterconnectLossKwh +=
                temperatureAdjustedDcKw * factors.interconnectLossFactor *
                intervalHours;
            }
          }
        }
      }
      const afterNearShadingElectricalKw =
        temperatureAdjustedDcKw * moduleLayoutElectricalFactor;
      hourlyModuleLayoutSeriesMismatchLossKwh +=
        temperatureAdjustedDcKw * moduleLayoutSeriesLossFactor;
      hourlyModuleLayoutParallelMismatchLossKwh +=
        temperatureAdjustedDcKw * moduleLayoutParallelLossFactor;
      hourlyModuleLayoutInterconnectLossKwh +=
        temperatureAdjustedDcKw * moduleLayoutInterconnectLossFactor;
      const afterModuleQualityKw =
        afterNearShadingElectricalKw *
        (1 - resolvedConfiguration.moduleQualityLossPercent / 100);
      const afterLidKw =
        afterModuleQualityKw *
        (1 - resolvedConfiguration.lidLossPercent / 100);
      const afterLetidKw =
        afterLidKw * (1 - resolvedConfiguration.letidLossPercent / 100);
      // Com eletrônica por módulo nenhum módulo é arrastado pela corrente
      // comum da string, então o mismatch entre módulos deixa de se aplicar.
      // Zerar aqui é a física do equipamento, e a etapa segue no diagrama com
      // perda nula em vez de desaparecer sem explicação.
      const afterMismatchKw =
        afterLetidKw *
        (moduleElectronics
          ? 1
          : 1 - resolvedConfiguration.mismatchPercent / 100);
      const dcWiringLossKw = quadraticOhmicLossKw(
        afterMismatchKw,
        runtime.electrical.dcPowerKw,
        resolvedConfiguration.dcWiringLossPercentAtStc,
      );
      const afterDcWiringKw = Math.max(
        0,
        afterMismatchKw - dcWiringLossKw,
      );
      let subarrayInverterUnclippedKw = 0;
      let subarrayInverterClippedKw = 0;
      let subarrayAfterOperatingPointKw = 0;
      let subarrayAfterModuleElectronicsKw = 0;
      const subarrayElectrical = runtime.subarray.electrical;
      const baseStrings = Math.floor(
        subarrayElectrical.totalStrings / subarrayElectrical.inverterCount,
      );
      const extraStrings =
        subarrayElectrical.totalStrings % subarrayElectrical.inverterCount;
      const ivSolution = cachedModuleIvSolution(
        runtime,
        spectrallyAdjustedModuleIrradianceWm2,
        cellTemperatureC,
      );
      // Curva I–V de cada orientação da entrada compartilhada, cada uma na sua
      // própria irradiância e temperatura de célula. É o que permite medir o
      // custo de forçar tensão comum entre planos diferentes.
      const sharedIvGroups = sharedPoaEntries.length
        ? sharedPoaEntries.map((entry, index) => {
            const companion = runtime.sharedOrientationRuntimes![index];
            const companionEffectiveWm2 =
              applyBeamOnlySpectralModifier(
                entry.poa.powerEffectiveWm2,
                entry.poa.frontBeamEffectiveWm2,
                spectralModifier,
              ) * soilingFactor;
            const companionTemperatureC = calculateCellTemperatureC(
              runtime.module,
              entry.poa.powerEffectiveWm2,
              record.tempAirC,
              record.windSpeedMs,
              resolvedConfiguration.thermalU0Wm2K,
              resolvedConfiguration.thermalU1Wm2KPerMs,
            );
            return {
              strings: entry.strings,
              label: entry.label,
              solution: cachedModuleIvSolution(
                companion.runtime,
                companionEffectiveWm2,
                companionTemperatureC,
              ),
            };
          })
        : [];
      for (
        let inverterIndex = 0;
        inverterIndex < subarrayElectrical.inverterCount;
        inverterIndex += 1
      ) {
        let inverterConstrainedKwTotal = 0;
        let lastStringVoltageV: number | undefined;

        const mpptAllocations = subarrayElectrical.mpptAllocations && subarrayElectrical.mpptAllocations.length > 0
          ? subarrayElectrical.mpptAllocations
          : Array.from({ length: runtime.inverter.mpptCount }).map((_, i) => {
              const assignedStrings = baseStrings + (inverterIndex < extraStrings ? 1 : 0);
              return { mpptIndex: i, strings: assignedStrings / runtime.inverter.mpptCount };
            });

        for (const mppt of mpptAllocations) {
          if (mppt.strings <= 0) continue;

          const mpptInputKw = subarrayElectrical.totalStrings > 0
            ? afterDcWiringKw * (mppt.strings / subarrayElectrical.totalStrings)
            : 0;

          // O dispositivo por módulo regula a tensão do barramento, então a
          // janela MPPT do arranjo deixa de restringir. Sem eletrônica, o
          // ponto de operação continua sendo confrontado com o inversor.
          //
          // Com orientações compartilhadas, cada plano é espalhado igualmente
          // entre as entradas — que é a prática usual de instalação e a única
          // hipótese possível sem o mapa de ligação de cada string.
          const sharedPoint =
            sharedIvGroups.length && ivSolution && !moduleElectronics
              ? sharedMpptOperatingPoint(
                  [
                    {
                      solution: ivSolution,
                      strings:
                        mppt.strings *
                        (runtime.primaryStrings /
                          Math.max(1, subarrayElectrical.totalStrings)),
                    },
                    ...sharedIvGroups
                      .filter((group) => group.solution)
                      .map((group) => ({
                        solution: group.solution!,
                        strings:
                          mppt.strings *
                          (group.strings /
                            Math.max(1, subarrayElectrical.totalStrings)),
                      })),
                  ],
                  runtime.inverter,
                  subarrayElectrical.modulesPerString,
                )
              : null;
          if (sharedPoint) {
            hourlyOrientationMixingRatioSum +=
              sharedPoint.orientationMismatchRatio * mpptInputKw;
            hourlyOrientationMixingWeight += mpptInputKw;
          }
          const operatingPoint =
            sharedPoint ??
            (ivSolution && !moduleElectronics
              ? arrayOperatingPoint(
                  ivSolution,
                  runtime.inverter,
                  subarrayElectrical.modulesPerString,
                  mppt.strings,
                )
              : null);

          if (operatingPoint) {
            operatingPointModelApplied = true;
            if (
              operatingPoint.status === "clamped-voltage-high" ||
              operatingPoint.status === "clamped-voltage-low" ||
              operatingPoint.status === "blocked-mppt-window"
            ) {
              hourlyVoltageClamped = true;
            } else if (operatingPoint.status === "clamped-current") {
              hourlyCurrentClamped = true;
            } else if (operatingPoint.status === "blocked-overvoltage") {
              hourlyOvervoltageBlocked = true;
            }
            lastStringVoltageV = operatingPoint.stringVoltageV;
          }

          inverterConstrainedKwTotal += mpptInputKw * (operatingPoint?.ratio ?? 1);
        }

        subarrayAfterOperatingPointKw += inverterConstrainedKwTotal;

        // Conversão por módulo. Como os módulos são idênticos neste modelo, a
        // conversão de um só é multiplicada pela contagem: exato enquanto não
        // houver irradiância por módulo vinda do Module Layout.
        let afterElectronicsKw = inverterConstrainedKwTotal;
        if (moduleElectronics && runtime.electrical.totalModules > 0) {
          const modulesOnThisInverter =
            runtime.electrical.totalModules / subarrayElectrical.inverterCount;
          const perModuleW =
            (inverterConstrainedKwTotal * 1000) / modulesOnThisInverter;
          const conversion = convertModulePower(moduleElectronics, perModuleW);
          afterElectronicsKw =
            (conversion.outputPowerW * modulesOnThisInverter) / 1000;
        }
        subarrayAfterModuleElectronicsKw += afterElectronicsKw;

        // Microinversor já entrega alternada: o inversor central não participa.
        const inverterUnclippedOutputKw =
          moduleElectronics?.kind === "microinverter"
            ? afterElectronicsKw
            : inverterAcPowerKw(
                runtime.inverter,
                afterElectronicsKw,
                false,
                lastStringVoltageV,
              );
        const thermalLimitKw = inverterThermalPowerLimitKw(
          runtime.inverter,
          record.tempAirC,
        );
        if (
          runtime.inverter.overloadMode === "cut-until-morning" &&
          inverterUnclippedOutputKw > thermalLimitKw
        ) {
          runtime.overloadLatchedUntilMorning[inverterIndex] = true;
        }
        const inverterClippedOutputKw =
          runtime.overloadLatchedUntilMorning[inverterIndex]
            ? 0
            : moduleElectronics?.kind === "microinverter"
              ? // O recorte do microinversor já foi aplicado por módulo.
                afterElectronicsKw
              : inverterAcPowerKw(
                  runtime.inverter,
                  afterElectronicsKw,
                  true,
                  lastStringVoltageV,
                  record.tempAirC,
                );
        subarrayInverterUnclippedKw += inverterUnclippedOutputKw;
        subarrayInverterClippedKw += inverterClippedOutputKw;
        hourlyInverterAuxiliaryConsumptionKw +=
          inverterClippedOutputKw > 0
            ? Math.max(0, runtime.inverter.standbyPowerKw ?? 0)
            : Math.max(0, runtime.inverter.nightPowerKw ?? 0);
      }

      const subarrayMonth = runtime.accumulator.monthly[record.month - 1];
      runtime.accumulator.annualAcEnergyBeforePlantLossesKwh +=
        subarrayInverterClippedKw * intervalHours;
      runtime.accumulator.annualDcEnergyAfterWiringKwh +=
        afterDcWiringKw * intervalHours;
      runtime.accumulator.annualFrontPoaKwhM2 +=
        (poa.frontEffectiveWm2 / 1000) * intervalHours;
      runtime.accumulator.annualRearPoaKwhM2 +=
        (poa.rearPoaWm2 / 1000) * intervalHours;
      runtime.accumulator.annualBifacialContributionKwhM2 +=
        (poa.bifacialContributionWm2 / 1000) * intervalHours;
      runtime.accumulator.annualBifacialDcGainKwh +=
        bifacialDcGainKw * intervalHours;
      runtime.accumulator.peakAcPowerKw = Math.max(
        runtime.accumulator.peakAcPowerKw,
        subarrayInverterClippedKw,
      );
      subarrayMonth.acEnergyBeforePlantLossesKwh +=
        subarrayInverterClippedKw * intervalHours;
      subarrayMonth.dcEnergyAfterWiringKwh += afterDcWiringKw * intervalHours;
      subarrayMonth.frontPoaKwhM2 +=
        (poa.frontEffectiveWm2 / 1000) * intervalHours;
      subarrayMonth.rearPoaKwhM2 +=
        (poa.rearPoaWm2 / 1000) * intervalHours;
      subarrayMonth.bifacialContributionKwhM2 +=
        (poa.bifacialContributionWm2 / 1000) * intervalHours;
      subarrayMonth.bifacialDcGainKwh += bifacialDcGainKw * intervalHours;

      hourlyIdealDcKw += idealDcKw;
      hourlyAfterHorizonKw += afterHorizonKw;
      hourlyAfterNearShadingKw += afterNearShadingKw;
      hourlyAfterIamKw += iamAdjustedDcKw;
      hourlyAfterBifacialKw += bifacialAdjustedDcKw;
      hourlyAfterSoilingKw += afterSoilingKw;
      hourlyTemperatureAdjustedDcKw += temperatureAdjustedDcKw;
      hourlyAfterNearShadingElectricalKw += afterNearShadingElectricalKw;
      hourlyAfterModuleQualityKw += afterModuleQualityKw;
      hourlyAfterLidKw += afterLidKw;
      hourlyAfterLetidKw += afterLetidKw;
      hourlyAfterMismatchKw += afterMismatchKw;
      hourlyAfterDcWiringKw += afterDcWiringKw;
      hourlyAfterOperatingPointKw += subarrayAfterOperatingPointKw;
      hourlyAfterModuleElectronicsKw += subarrayAfterModuleElectronicsKw;
      hourlyInverterUnclippedKw += subarrayInverterUnclippedKw;
      hourlyInverterClippedKw += subarrayInverterClippedKw;
      hourlyPoaKwhM2 += (poa.poaUnshadedWm2 / 1000) * dcWeight;
      hourlyPoaAfterHorizonKwhM2 +=
        (poa.poaAfterHorizonWm2 / 1000) * dcWeight;
      hourlyPoaAfterNearShadingKwhM2 +=
        (poa.poaAfterNearShadingWm2 / 1000) * dcWeight;
      hourlyEffectivePoaKwhM2 +=
        (poa.powerEffectiveWm2 / 1000) * dcWeight;
      hourlyHorizonBlockedFraction += poa.horizonBlockedFraction * dcWeight;
      hourlyNearShadingBlockedFraction +=
        poa.nearShadingBlockedFraction * dcWeight;
      hourlyNearShadingElectricalLossKwh += Math.max(
        0,
        temperatureAdjustedDcKw - afterNearShadingElectricalKw,
      );
    }

    const unavailable =
      unavailableTargetSteps > 0 &&
      Math.floor(
        ((recordIndex + 1) * unavailableTargetSteps) / dataset.records.length,
      ) >
        Math.floor(
          (recordIndex * unavailableTargetSteps) / dataset.records.length,
        );
    const afterAvailabilityKw = unavailable ? 0 : hourlyInverterClippedKw;
    const reactiveDispatch = afterAvailabilityKw > 0
      ? calculateReactivePowerDispatch(
          afterAvailabilityKw,
          electrical.apparentPowerKva,
          electricalConfiguration,
        )
      : calculateReactivePowerDispatch(0, electrical.apparentPowerKva, {
          reactivePowerMode: "fixed-power-factor",
          powerFactor: 1,
        });
    const afterReactivePowerKw = reactiveDispatch.activePowerKw;
    const detailedAcCircuit = calculateAcCircuit(
      afterReactivePowerKw,
      reactiveDispatch.reactivePowerKvar,
      electricalConfiguration,
    );
    const hasDetailedAcCircuit = detailedAcCircuit.segments.length > 0;
    const acWiringLossKw = hasDetailedAcCircuit
      ? detailedAcCircuit.totalActiveLossKw
      : quadraticOhmicLossKw(
          afterReactivePowerKw,
          electrical.acPowerKw,
          resolvedConfiguration.acWiringLossPercentAtNominal,
        );
    const afterAcWiringKw = hasDetailedAcCircuit
      ? detailedAcCircuit.outputActivePowerKw
      : Math.max(0, afterReactivePowerKw - acWiringLossKw);
    const transformerConnected =
      !resolvedConfiguration.transformerDisconnectAtNight ||
      afterAvailabilityKw > 0;
    const hourlyGridNetwork = gridNetworkEnabled && transformerConnected
      ? calculateRadialGridNetwork(
          gridNetwork!,
          Math.max(0, afterAcWiringKw),
          reactiveDispatch.reactivePowerKvar,
        )
      : null;
    const transformerIronLossKw = gridNetworkEnabled
      ? hourlyGridNetwork?.activeLossKw ?? 0
      : transformerConnected
        ? resolvedConfiguration.transformerIronLossKw
        : 0;
    const afterTransformerIronKw =
      afterAcWiringKw - transformerIronLossKw;
    const transformerCopperLossKw = gridNetworkEnabled
      ? 0
      : quadraticOhmicLossKw(
          Math.max(0, afterAcWiringKw),
          electrical.acPowerKw,
          resolvedConfiguration.transformerCopperLossPercentAtNominal,
        );
    const afterTransformerKw =
      afterTransformerIronKw - transformerCopperLossKw;
    if (hourlyGridNetwork) {
      annualGridNetworkLossKwh +=
        hourlyGridNetwork.activeLossKw * intervalHours;
      minimumGridBusVoltagePu = Math.min(
        minimumGridBusVoltagePu,
        hourlyGridNetwork.minimumVoltagePu,
      );
      maximumGridBusVoltagePu = Math.max(
        maximumGridBusVoltagePu,
        hourlyGridNetwork.maximumVoltagePu,
      );
      maximumGridBranchLoadingPercent = Math.max(
        maximumGridBranchLoadingPercent,
        hourlyGridNetwork.maximumAmpacityUtilizationPercent,
      );
    }
    const auxiliaryLossKw =
      afterAvailabilityKw > 0
        ? resolvedConfiguration.auxiliaryDayPowerKw +
          Math.max(0, afterTransformerKw) *
            (resolvedConfiguration.auxiliaryProportionalPercent / 100) +
          hourlyInverterAuxiliaryConsumptionKw
        : resolvedConfiguration.auxiliaryNightPowerKw +
          hourlyInverterAuxiliaryConsumptionKw;
    const afterAuxiliaryKw = afterTransformerKw - auxiliaryLossKw;
    annualInverterAuxiliaryConsumptionKwh +=
      hourlyInverterAuxiliaryConsumptionKw * intervalHours;
    const afterGridLimitKw =
      resolvedConfiguration.gridPowerLimitKw > 0
        ? Math.min(
            afterAuxiliaryKw,
            resolvedConfiguration.gridPowerLimitKw,
          )
        : afterAuxiliaryKw;

    // Calcular o consumo da hora atual
    const daysInMonth = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    const monthDays = daysInMonth[record.month - 1];
    const monthConsumption = resolvedConfiguration.consumptionProfile.kind === "zero"
      ? 0
      : resolvedConfiguration.consumptionProfile.monthlyKwh[record.month - 1] ?? 0;

    let hourlyConsumptionKw = 0;
    if (resolvedConfiguration.consumptionProfile.kind === "constant") {
      hourlyConsumptionKw = monthConsumption / (monthDays * 24);
    } else if (resolvedConfiguration.consumptionProfile.kind === "residential") {
      // Perfil residencial simplificado: pico de manhã (6-8) e noite (18-22)
      // Média diária = monthConsumption / monthDays
      // Distribuindo de forma grosseira:
      const dailyKwh = monthConsumption / monthDays;
      const hour = record.hour;
      if (hour >= 18 && hour <= 22) hourlyConsumptionKw = (dailyKwh * 0.4) / 5;
      else if (hour >= 6 && hour <= 8) hourlyConsumptionKw = (dailyKwh * 0.2) / 3;
      else hourlyConsumptionKw = (dailyKwh * 0.4) / 16;
    } else if (resolvedConfiguration.consumptionProfile.kind === "commercial") {
      // Perfil comercial: maior uso no horário comercial (8-18)
      const dailyKwh = monthConsumption / monthDays;
      const hour = record.hour;
      if (hour >= 8 && hour <= 18) hourlyConsumptionKw = (dailyKwh * 0.7) / 11;
      else hourlyConsumptionKw = (dailyKwh * 0.3) / 13;
    } else if (resolvedConfiguration.consumptionProfile.kind === "industrial") {
      // Perfil industrial: constante (turnos) com pequena queda na madrugada
      hourlyConsumptionKw = monthConsumption / (monthDays * 24);
    }

    // Balanço de energia (Geração vs Consumo)
    const hourlyPvGenerationKwh =
      Math.max(0, afterGridLimitKw) * intervalHours;
    const hourlyPlantConsumptionKwh =
      Math.max(0, -afterGridLimitKw) * intervalHours;
    const hourlyConsumptionKwh = hourlyConsumptionKw * intervalHours;
    let netEnergyKw =
      (afterGridLimitKw - hourlyConsumptionKw) * intervalHours;
    let exportedKw = 0;
    let importedKw = 0;
    let hourlyBatteryChargeKwh = 0;
    let hourlyBatteryDischargeKwh = 0;
    let hourlyDumpedEnergyKwh = 0;
    let hourlyLossOfLoadKwh = 0;

    const batteryCapacity = effectiveBatteryCapacityKwh;
    const maxCharge =
      resolvedConfiguration.batteryMaxChargeKw * intervalHours;
    const maxDischarge =
      resolvedConfiguration.batteryMaxDischargeKw * intervalHours;
    const roundTripEfficiency = clamp(
      resolvedConfiguration.batteryEfficiencyPercent / 100,
      0.0001,
      1,
    );
    const chargeEfficiency = Math.sqrt(roundTripEfficiency);
    const dischargeEfficiency = chargeEfficiency;
    const selfDischargeFractionPerHour =
      clamp(
        resolvedConfiguration.batterySelfDischargePercentPerMonth / 100,
        0,
        1,
      ) /
      (365.25 / 12 * 24);
    const hourlyBatterySelfDischargeKwh = batteryCapacity > 0
      ? Math.min(
          Math.max(0, currentBatterySoCKwh - batteryMinimumSocKwh),
          currentBatterySoCKwh * selfDischargeFractionPerHour * intervalHours,
        )
      : 0;
    currentBatterySoCKwh -= hourlyBatterySelfDischargeKwh;
    const dispatchStrategy = resolvedConfiguration.batteryDispatchStrategy ?? "self-consumption";
    const peakStart = resolvedConfiguration.touPeakStartHour ?? 18;
    const peakEnd = resolvedConfiguration.touPeakEndHour ?? 21;
    const tariffReferenceYear =
      dataset.year ?? resolvedConfiguration.touReferenceYear ?? 2026;
    const isPeakHour = isBrazilianTariffPeakPeriod(
      tariffReferenceYear,
      record.month,
      record.dayOfMonth,
      record.hour,
      peakStart,
      peakEnd,
    );
    let hourlyWaterPumpedM3 = 0;
    let hourlyWaterShortageM3 = 0;
    let hourlyPumpElectricalEnergyKwh = 0;
    let hourlyGeneratorEnergyKwh = 0;
    let hourlyGeneratorFuelInputKwh = 0;
    let hourlyGeneratorDumpedEnergyKwh = 0;

    if (resolvedConfiguration.systemType === "pumping") {
      const H = resolvedConfiguration.waterHeadM || 1;
      const nominalPumpPowerKw = resolvedConfiguration.pumpNominalPowerKw || 1;
      const minimumPumpPowerKw =
        nominalPumpPowerKw *
        ((resolvedConfiguration.pumpMinimumPowerPercent ?? 20) / 100);
      const availablePumpPowerKw = Math.min(
        hourlyPvGenerationKwh / intervalHours,
        nominalPumpPowerKw,
      );
      const pumpRunning = availablePumpPowerKw >= minimumPumpPowerKw;
      const loading = pumpRunning
        ? availablePumpPowerKw / nominalPumpPowerKw
        : 0;
      const ratedEfficiencyPercent =
        resolvedConfiguration.pumpEfficiencyPercent || 50;
      const nominalPartLoadEfficiencyPercent = pumpRunning
        ? ratedEfficiencyPercent * (0.55 + 0.45 * loading)
        : 0;
      const operatingPoint = calculatePumpOperatingPoint(
        pumpRunning ? availablePumpPowerKw : 0,
        H,
        nominalPartLoadEfficiencyPercent,
        resolvedConfiguration.pumpOperatingCurve,
      );
      const hydraulicVolume = pumpRunning
        ? operatingPoint.flowM3h * intervalHours
        : 0;
      const maximumFlowM3h = resolvedConfiguration.pumpMaximumFlowM3h ?? 0;
      const potentialPumpVolume = maximumFlowM3h > 0
        ? Math.min(hydraulicVolume, maximumFlowM3h * intervalHours)
        : hydraulicVolume;

      const tankCapacity = resolvedConfiguration.waterTankCapacityM3 || 0;
      const spaceInTank = Math.max(0, tankCapacity - currentTankVolumeM3);
      hourlyWaterPumpedM3 = Math.min(potentialPumpVolume, spaceInTank);
      hourlyPumpElectricalEnergyKwh = hourlyWaterPumpedM3 > 0
        ? (hourlyWaterPumpedM3 * 9.81 * operatingPoint.headM) /
          (3600 * Math.max(1e-6, operatingPoint.efficiencyPercent / 100))
        : 0;

      currentTankVolumeM3 += hourlyWaterPumpedM3;
      hourlyDumpedEnergyKwh = Math.max(
        0,
        hourlyPvGenerationKwh - hourlyPumpElectricalEnergyKwh,
      );

      // Consume water
      const demandM3 =
        ((resolvedConfiguration.waterDemandM3PerDay || 0) / 24) *
        intervalHours;
      if (currentTankVolumeM3 >= demandM3) {
        currentTankVolumeM3 -= demandM3;
      } else {
        hourlyWaterShortageM3 = demandM3 - currentTankVolumeM3;
        currentTankVolumeM3 = 0;
      }

      exportedKw = 0;
      importedKw = 0;
      netEnergyKw = 0;
    } else {
      if (batteryCapacity > 0) {
        if (dispatchStrategy === "self-consumption") {
          if (netEnergyKw > 0) { // Excesso de PV, carrega a bateria
            const chargePotential = Math.min(netEnergyKw, maxCharge);
            const spaceInBattery = (batteryMaximumSocKwh - currentBatterySoCKwh) / chargeEfficiency;
            const charge = Math.min(chargePotential, spaceInBattery);
            currentBatterySoCKwh += charge * chargeEfficiency;
            hourlyBatteryChargeKwh = charge;
            netEnergyKw -= charge;
          } else if (netEnergyKw < 0) { // Falta PV, descarrega a bateria
            const dischargePotential = Math.min(-netEnergyKw, maxDischarge);
            const availableInBattery = Math.max(0, currentBatterySoCKwh - batteryMinimumSocKwh) * dischargeEfficiency;
            const discharge = Math.min(dischargePotential, availableInBattery);
            currentBatterySoCKwh -= discharge / dischargeEfficiency;
            hourlyBatteryDischargeKwh = discharge;
            netEnergyKw += discharge;
          }
        } else if (dispatchStrategy === "peak-shaving") {
          const threshold = resolvedConfiguration.peakShavingThresholdKw ?? 0;
          if (netEnergyKw > 0) { // Excesso, carrega
            const chargePotential = Math.min(netEnergyKw, maxCharge);
            const spaceInBattery = (batteryMaximumSocKwh - currentBatterySoCKwh) / chargeEfficiency;
            const charge = Math.min(chargePotential, spaceInBattery);
            currentBatterySoCKwh += charge * chargeEfficiency;
            hourlyBatteryChargeKwh = charge;
            netEnergyKw -= charge;
          } else if (netEnergyKw < 0) {
            // Só descarrega se a rede for fornecer mais que o threshold
            const gridNeed = -netEnergyKw;
            if (gridNeed > threshold * intervalHours) {
              const dischargePotential = Math.min(
                gridNeed - threshold * intervalHours,
                maxDischarge,
              );
              const availableInBattery = Math.max(0, currentBatterySoCKwh - batteryMinimumSocKwh) * dischargeEfficiency;
              const discharge = Math.min(dischargePotential, availableInBattery);
              currentBatterySoCKwh -= discharge / dischargeEfficiency;
              hourlyBatteryDischargeKwh = discharge;
              netEnergyKw += discharge;
            }
          }
        } else if (dispatchStrategy === "tou") {
          // TOU: carrega fora de ponta, descarrega na ponta
          if (isPeakHour) {
            // Na ponta: Descarrega se houver consumo (e talvez limite de rede)
            if (netEnergyKw < 0) {
              const dischargePotential = Math.min(-netEnergyKw, maxDischarge);
              const availableInBattery = Math.max(0, currentBatterySoCKwh - batteryMinimumSocKwh) * dischargeEfficiency;
              const discharge = Math.min(dischargePotential, availableInBattery);
              currentBatterySoCKwh -= discharge / dischargeEfficiency;
              hourlyBatteryDischargeKwh = discharge;
              netEnergyKw += discharge;
            }
          } else {
            // Fora de ponta: Carrega com PV excedente
            if (netEnergyKw > 0) {
              const chargePotential = Math.min(netEnergyKw, maxCharge);
              const spaceInBattery = (batteryMaximumSocKwh - currentBatterySoCKwh) / chargeEfficiency;
              const charge = Math.min(chargePotential, spaceInBattery);
              currentBatterySoCKwh += charge * chargeEfficiency;
              hourlyBatteryChargeKwh = charge;
              netEnergyKw -= charge;
            } else if (resolvedConfiguration.batteryChargeFromGrid) {
              // Carrega da rede se configurado
              const spaceInBattery = (batteryMaximumSocKwh - currentBatterySoCKwh) / chargeEfficiency;
              if (spaceInBattery > 0) {
                const charge = Math.min(maxCharge, spaceInBattery);
                currentBatterySoCKwh += charge * chargeEfficiency;
                hourlyBatteryChargeKwh = charge;
                netEnergyKw -= charge; // Aumenta a importação da rede
              }
            }
          }
        }
      }

      // O que sobra vai pra rede
      if (netEnergyKw > 0) {
        exportedKw = netEnergyKw;
      } else {
        importedKw = -netEnergyKw;
      }

      // Dumped energy (Off-grid) ou Loss of Load
      if (resolvedConfiguration.systemType === "off-grid") {
        hourlyDumpedEnergyKwh = exportedKw;
        exportedKw = 0;

        const deficit = importedKw;
        const genCap = resolvedConfiguration.auxiliaryGeneratorCapacityKw || 0;
        if (genCap > 0 && deficit > 0) {
           const minimumGeneratorPowerKwh =
             genCap *
             ((resolvedConfiguration.auxiliaryGeneratorMinimumLoadPercent ?? 25) / 100) *
             intervalHours;
           const generatorCapacityKwh = genCap * intervalHours;
           const generatorOutputKwh = Math.min(
             generatorCapacityKwh,
             Math.max(
               Math.min(deficit, generatorCapacityKwh),
               minimumGeneratorPowerKwh,
             ),
           );
           const servedByGeneratorKwh = Math.min(deficit, generatorOutputKwh);
           hourlyGeneratorEnergyKwh = generatorOutputKwh;
           hourlyGeneratorDumpedEnergyKwh = Math.max(
             0,
             generatorOutputKwh - servedByGeneratorKwh,
           );
           const loading = generatorCapacityKwh > 0
             ? generatorOutputKwh / generatorCapacityKwh
             : 0;
           const nominalEfficiency = clamp(
             (resolvedConfiguration.auxiliaryGeneratorEfficiencyPercent ?? 30) / 100,
             0.0001,
             1,
           );
           const partLoadEfficiency = nominalEfficiency * (0.5 + 0.5 * loading);
           hourlyGeneratorFuelInputKwh =
             generatorOutputKwh / partLoadEfficiency;
           hourlyLossOfLoadKwh = deficit - servedByGeneratorKwh;
        } else {
           hourlyLossOfLoadKwh = deficit;
        }
        importedKw = 0;
      }
    }

    const monthResult = monthly[record.month - 1];

    // Estes quatro campos existiam no contrato mensal e nunca eram
    // preenchidos. Ya da IEC 61724 depende do CC mensal, então ficavam zerados
    // sem que nada acusasse. Agregados aqui a partir das mesmas parcelas
    // horárias que alimentam o balanço anual.
    monthResult.dcKwh += hourlyAfterDcWiringKw * intervalHours;
    monthResult.acKwh += hourlyInverterClippedKw * intervalHours;
    monthResult.poaGlobalKwh += hourlyPoaKwhM2;
    monthResult.poaEffectiveKwh += hourlyEffectivePoaKwhM2;

    referenceEnergyKwh += hourlyIdealDcKw * intervalHours;
    afterHorizonKwh += hourlyAfterHorizonKw * intervalHours;
    afterNearShadingKwh += hourlyAfterNearShadingKw * intervalHours;
    afterIamKwh += hourlyAfterIamKw * intervalHours;
    afterBifacialKwh += hourlyAfterBifacialKw * intervalHours;
    afterSoilingKwh += hourlyAfterSoilingKw * intervalHours;
    temperatureAdjustedDcKwh +=
      hourlyTemperatureAdjustedDcKw * intervalHours;
    afterNearShadingElectricalKwh +=
      hourlyAfterNearShadingElectricalKw * intervalHours;
    afterModuleQualityKwh += hourlyAfterModuleQualityKw * intervalHours;
    afterLidKwh += hourlyAfterLidKw * intervalHours;
    afterLetidKwh += hourlyAfterLetidKw * intervalHours;
    afterMismatchKwh += hourlyAfterMismatchKw * intervalHours;
    afterDcWiringKwh += hourlyAfterDcWiringKw * intervalHours;
    afterOperatingPointKwh += hourlyAfterOperatingPointKw * intervalHours;
    if (hourlyOrientationMixingWeight > 0) {
      const meanRatio =
        hourlyOrientationMixingRatioSum / hourlyOrientationMixingWeight;
      orientationMixingLossKwh +=
        hourlyOrientationMixingWeight * (1 - meanRatio) * intervalHours;
    }
    afterModuleElectronicsKwh +=
      hourlyAfterModuleElectronicsKw * intervalHours;
    if (hourlyVoltageClamped) mpptVoltageClampedHours += intervalHours;
    if (hourlyCurrentClamped) mpptCurrentClampedHours += intervalHours;
    if (hourlyOvervoltageBlocked) mpptOvervoltageBlockedHours += intervalHours;
    inverterUnclippedKwh += hourlyInverterUnclippedKw * intervalHours;
    inverterClippedKwh += hourlyInverterClippedKw * intervalHours;
    afterAvailabilityKwh += afterAvailabilityKw * intervalHours;
    afterReactivePowerKwh += afterReactivePowerKw * intervalHours;
    afterAcWiringKwh += afterAcWiringKw * intervalHours;
    annualReactiveEnergyKvarh +=
      reactiveDispatch.reactivePowerKvar * intervalHours;
    peakReactivePowerKvar = Math.max(
      peakReactivePowerKvar,
      Math.abs(reactiveDispatch.reactivePowerKvar),
    );
    peakApparentPowerKva = Math.max(
      peakApparentPowerKva,
      reactiveDispatch.apparentPowerKva,
    );
    reactivePowerCurtailmentKwh +=
      reactiveDispatch.curtailedActivePowerKw * intervalHours;
    if (reactiveDispatch.apparentPowerKva > 0) {
      minimumOperatingPowerFactor = Math.min(
        minimumOperatingPowerFactor,
        reactiveDispatch.powerFactor,
      );
    }
    afterTransformerIronKwh += afterTransformerIronKw * intervalHours;
    afterTransformerKwh += afterTransformerKw * intervalHours;
    afterAuxiliaryKwh += afterAuxiliaryKw * intervalHours;
    afterGridLimitKwh += afterGridLimitKw * intervalHours;
    const hourlyBatteryLossKwh =
      hourlyBatteryChargeKwh * (1 - chargeEfficiency) +
      hourlyBatteryDischargeKwh * (1 / dischargeEfficiency - 1) +
      hourlyBatterySelfDischargeKwh;
    hourlyTrace?.push({
      hourIndex: recordIndex,
      month: record.month,
      day: record.dayOfMonth,
      dayOfYear: record.dayOfYear,
      hourCenter: record.hour,
      ghiKwhM2: (record.ghiWm2 / 1000) * intervalHours,
      poaKwhM2: hourlyPoaKwhM2 * intervalHours,
      poaAfterHorizonKwhM2: hourlyPoaAfterHorizonKwhM2 * intervalHours,
      poaAfterNearShadingKwhM2:
        hourlyPoaAfterNearShadingKwhM2 * intervalHours,
      effectivePoaKwhM2: hourlyEffectivePoaKwhM2 * intervalHours,
      idealDcKwh: hourlyIdealDcKw * intervalHours,
      afterHorizonKwh: hourlyAfterHorizonKw * intervalHours,
      afterNearShadingKwh: hourlyAfterNearShadingKw * intervalHours,
      afterIamKwh: hourlyAfterIamKw * intervalHours,
      afterBifacialKwh: hourlyAfterBifacialKw * intervalHours,
      afterSoilingKwh: hourlyAfterSoilingKw * intervalHours,
      temperatureAdjustedDcKwh:
        hourlyTemperatureAdjustedDcKw * intervalHours,
      afterNearShadingElectricalKwh:
        hourlyAfterNearShadingElectricalKw * intervalHours,
      afterModuleQualityKwh: hourlyAfterModuleQualityKw * intervalHours,
      afterLidKwh: hourlyAfterLidKw * intervalHours,
      afterLetidKwh: hourlyAfterLetidKw * intervalHours,
      afterMismatchKwh: hourlyAfterMismatchKw * intervalHours,
      afterDcWiringKwh: hourlyAfterDcWiringKw * intervalHours,
      afterOperatingPointKwh: hourlyAfterOperatingPointKw * intervalHours,
      inverterUnclippedKwh: hourlyInverterUnclippedKw * intervalHours,
      inverterClippedKwh: hourlyInverterClippedKw * intervalHours,
      afterAvailabilityKwh: afterAvailabilityKw * intervalHours,
      afterReactivePowerKwh: afterReactivePowerKw * intervalHours,
      afterAcWiringKwh: afterAcWiringKw * intervalHours,
      afterTransformerKwh: afterTransformerKw * intervalHours,
      afterAuxiliaryKwh: afterAuxiliaryKw * intervalHours,
      afterGridLimitKwh: afterGridLimitKw * intervalHours,
      pvGenerationKwh: hourlyPvGenerationKwh,
      exportKwh: exportedKw,
      gridImportKwh: importedKw,
      netGridEnergyKwh: exportedKw - importedKw,
      consumptionKwh: hourlyConsumptionKwh,
      unavailable,
      mpptVoltageClamped: hourlyVoltageClamped,
      mpptCurrentClamped: hourlyCurrentClamped,
      mpptOvervoltageBlocked: hourlyOvervoltageBlocked,
    });
    annualPvGenerationKwh += hourlyPvGenerationKwh;
    annualPlantConsumptionKwh += hourlyPlantConsumptionKwh;
    annualExportEnergyKwh += exportedKw;
    annualGridImportKwh += importedKw;
    annualConsumptionKwh += hourlyConsumptionKwh;
    annualBatteryChargeKwh += hourlyBatteryChargeKwh;
    annualBatteryDischargeKwh += hourlyBatteryDischargeKwh;
    annualBatteryLossKwh += hourlyBatteryLossKwh;
    annualBatterySelfDischargeKwh += hourlyBatterySelfDischargeKwh;
    annualDumpedEnergyKwh += hourlyDumpedEnergyKwh;
    annualLossOfLoadKwh += hourlyLossOfLoadKwh;
    if (hourlyLossOfLoadKwh > 1e-9) lossOfLoadHours += intervalHours;
    annualGeneratorEnergyKwh += hourlyGeneratorEnergyKwh;
    annualGeneratorFuelInputKwh += hourlyGeneratorFuelInputKwh;
    annualGeneratorDumpedEnergyKwh += hourlyGeneratorDumpedEnergyKwh;
    annualDumpedEnergyKwh += hourlyGeneratorDumpedEnergyKwh;
    if (hourlyGeneratorEnergyKwh > 1e-9) {
      generatorOperatingHours += intervalHours;
      if (!generatorWasRunning) generatorStartCount += 1;
      generatorWasRunning = true;
    } else {
      generatorWasRunning = false;
    }
    annualWaterPumpedM3 += hourlyWaterPumpedM3;
    annualWaterShortageM3 += hourlyWaterShortageM3;
    annualPumpElectricalEnergyKwh += hourlyPumpElectricalEnergyKwh;
    if (hourlyPumpElectricalEnergyKwh > 1e-9) {
      pumpOperatingHours += intervalHours;
    }

    annualPoaKwhM2 += hourlyPoaKwhM2 * intervalHours;
    annualPoaAfterHorizonKwhM2 +=
      hourlyPoaAfterHorizonKwhM2 * intervalHours;
    annualPoaAfterNearShadingKwhM2 +=
      hourlyPoaAfterNearShadingKwhM2 * intervalHours;
    annualEffectivePoaKwhM2 += hourlyEffectivePoaKwhM2 * intervalHours;
    horizonBlockedHours += hourlyHorizonBlockedFraction * intervalHours;
    nearShadingBlockedHours +=
      hourlyNearShadingBlockedFraction * intervalHours;
    nearShadingElectricalLossKwh +=
      hourlyNearShadingElectricalLossKwh * intervalHours;
    if (hourlyModuleLayoutApplied) moduleLayoutHoursApplied += intervalHours;
    if (hourlyModuleLayoutHotSpot) {
      moduleLayoutHotSpotHours += intervalHours;
    }
    if (hourlyModuleLayoutZener) {
      moduleLayoutZenerHours += intervalHours;
    }
    moduleLayoutMaxCellDissipationW = Math.max(
      moduleLayoutMaxCellDissipationW,
      hourlyModuleLayoutMaxCellDissipationW,
    );
    moduleLayoutEstimatedMaxCellTemperatureC = Math.max(
      moduleLayoutEstimatedMaxCellTemperatureC,
      hourlyModuleLayoutEstimatedMaxCellTemperatureC,
    );
    annualModuleLayoutSeriesMismatchLossKwh +=
      hourlyModuleLayoutSeriesMismatchLossKwh * intervalHours;
    annualModuleLayoutParallelMismatchLossKwh +=
      hourlyModuleLayoutParallelMismatchLossKwh * intervalHours;
    annualModuleLayoutInterconnectLossKwh +=
      hourlyModuleLayoutInterconnectLossKwh * intervalHours;
    if (unavailable) unavailabilityHours += intervalHours;
    peakAcPowerKw = Math.max(
      peakAcPowerKw,
      Math.max(0, afterGridLimitKw),
    );

    monthResult.energyKwh += hourlyPvGenerationKwh;
    monthResult.reactiveEnergyKvarh +=
      reactiveDispatch.reactivePowerKvar * intervalHours;
    monthResult.ghiKwhM2 += (record.ghiWm2 / 1000) * intervalHours;
    monthResult.poaKwhM2 += hourlyPoaKwhM2 * intervalHours;
    monthResult.poaAfterHorizonKwhM2 +=
      hourlyPoaAfterHorizonKwhM2 * intervalHours;
    monthResult.poaAfterNearShadingKwhM2 +=
      hourlyPoaAfterNearShadingKwhM2 * intervalHours;
    monthResult.effectivePoaKwhM2 +=
      hourlyEffectivePoaKwhM2 * intervalHours;
    monthResult.gridImportKwh += importedKw;
    monthResult.netGridEnergyKwh += (exportedKw - importedKw);
    monthResult.consumptionKwh += hourlyConsumptionKwh;
    monthResult.batteryChargeKwh += hourlyBatteryChargeKwh;
    monthResult.batteryDischargeKwh += hourlyBatteryDischargeKwh;

    dailyMinSocKwh = Math.min(dailyMinSocKwh, currentBatterySoCKwh);
    dailyMaxSocKwh = Math.max(dailyMaxSocKwh, currentBatterySoCKwh);

    // Fecha o dia na última hora, ou no último registro da série.
    //
    // `WeatherRecord` não tem `timestamp` — tem `hour` direto. Construir um
    // `Date` para depois pedir `getHours()` também traria o fuso da máquina
    // para dentro de um cálculo que é do relógio local do sítio.
    if (record.hour === 23 || recordIndex === dataset.records.length - 1) {
      if (batteryCapacity > 0) {
        const dodKwh = dailyMaxSocKwh - dailyMinSocKwh;
        // FRAÇÃO de 0 a 1, não porcentagem: a lei de Wöhler eleva este valor a
        // −k, e um 50 no lugar de 0,5 devolveria dano milhões de vezes menor.
        // O nome anterior era `dodPercent` e convidava exatamente esse erro.
        const depthOfDischargeFraction = dodKwh / batteryCapacity;
        annualBatteryElectrochemicalFatigue += calculateElectrochemicalFatigue(
          depthOfDischargeFraction,
          resolvedConfiguration.batteryTechnology,
          resolvedConfiguration.batteryCycleLifeFullEquivalent
        );
      }
      dailyMinSocKwh = currentBatterySoCKwh;
      dailyMaxSocKwh = currentBatterySoCKwh;
    }

    monthResult.dumpedEnergyKwh +=
      hourlyDumpedEnergyKwh + hourlyGeneratorDumpedEnergyKwh;
    monthResult.exportKwh += exportedKw;
    monthResult.lossOfLoadKwh += hourlyLossOfLoadKwh;
    monthResult.generatorEnergyKwh! += hourlyGeneratorEnergyKwh;
    monthResult.waterPumpedM3! += hourlyWaterPumpedM3;
    monthResult.waterShortageM3! += hourlyWaterShortageM3;

    if (isPeakHour) {
      monthResult.gridImportPeakKwh! += importedKw;
      monthResult.gridImportPeakDemandKw = Math.max(
        monthResult.gridImportPeakDemandKw ?? 0,
        intervalHours > 0 ? importedKw / intervalHours : 0,
      );
      monthResult.exportPeakKwh! += exportedKw;
      monthResult.energyPeakKwh! += afterGridLimitKw * intervalHours;
    } else {
      monthResult.gridImportOffPeakKwh! += importedKw;
      monthResult.gridImportOffPeakDemandKw = Math.max(
        monthResult.gridImportOffPeakDemandKw ?? 0,
        intervalHours > 0 ? importedKw / intervalHours : 0,
      );
      monthResult.exportOffPeakKwh! += exportedKw;
      monthResult.energyOffPeakKwh! += afterGridLimitKw * intervalHours;
    }
  }

  for (const monthResult of monthly) {
    monthResult.performanceRatioPercent =
      monthResult.poaKwhM2 > 0
        ? (monthResult.energyKwh /
            (electrical.dcPowerKw * monthResult.poaKwhM2)) *
          100
        : 0;
  }

  // Eletrônica por módulo declarada no resultado. Só é reportada quando TODOS
  // os campos usam o mesmo dispositivo: uma planta mista não pode alegar um
  // comportamento que vale só para parte dela.
  const electronicsPerRuntime = runtimes.map(
    (runtime) => runtime.subarray.electrical.moduleElectronics ?? null,
  );
  const moduleElectronicsDevice =
    electronicsPerRuntime.length > 0 &&
    electronicsPerRuntime.every(
      (device) => device && device.kind === electronicsPerRuntime[0]?.kind,
    )
      ? electronicsPerRuntime[0]
      : null;
  const losses = [
    lossItem(
      "horizon",
      "Horizonte distante",
      "irradiance",
      referenceEnergyKwh,
      afterHorizonKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "near-shading",
      "Sombra próxima e entre fileiras",
      "irradiance",
      afterHorizonKwh,
      afterNearShadingKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "iam",
      "Reflexão angular (IAM)",
      "irradiance",
      afterNearShadingKwh,
      afterIamKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "bifacial-gain",
      "Ganho bifacial efetivo",
      "irradiance",
      afterIamKwh,
      afterBifacialKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "soiling",
      "Sujidade mensal",
      "irradiance",
      afterBifacialKwh,
      afterSoilingKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "temperature",
      "Modelo do módulo e efeito térmico",
      "dc",
      afterSoilingKwh,
      temperatureAdjustedDcKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "near-shading-electrical",
      moduleLayoutModelApplied
        ? "Module Layout · diodos, strings e MPPT"
        : "Sombra · efeito elétrico por strings",
      "dc",
      temperatureAdjustedDcKwh,
      afterNearShadingElectricalKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "module-quality",
      "Qualidade do módulo",
      "dc",
      afterNearShadingElectricalKwh,
      afterModuleQualityKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "lid",
      "Degradação inicial (LID)",
      "dc",
      afterModuleQualityKwh,
      afterLidKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "letid",
      "LeTID equivalente",
      "dc",
      afterLidKwh,
      afterLetidKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "mismatch",
      "Mismatch",
      "dc",
      afterLetidKwh,
      afterMismatchKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "dc-wiring",
      "Cabeamento CC (I²R)",
      "dc",
      afterMismatchKwh,
      afterDcWiringKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "mppt-window",
      operatingPointModelApplied
        ? "Janela de operação do MPPT"
        : "Janela de operação do MPPT (não aplicada)",
      "dc",
      afterDcWiringKwh,
      afterOperatingPointKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "module-electronics",
      moduleElectronicsDevice
        ? moduleElectronicsLabel(moduleElectronicsDevice.kind)
        : "Eletrônica por módulo (não aplicada)",
      "dc",
      afterOperatingPointKwh,
      afterModuleElectronicsKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "inverter",
      moduleElectronicsDevice?.kind === "microinverter"
        ? "Conversão do inversor central (dispensado pelo microinversor)"
        : "Conversão do inversor",
      "ac",
      afterModuleElectronicsKwh,
      inverterUnclippedKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "clipping",
      "Clipping do inversor",
      "ac",
      inverterUnclippedKwh,
      inverterClippedKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "availability",
      "Indisponibilidade horária",
      "ac",
      inverterClippedKwh,
      afterAvailabilityKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "reactive-power-limit",
      "Reserva de potência reativa / limite kVA",
      "ac",
      afterAvailabilityKwh,
      afterReactivePowerKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "ac-wiring",
      "Cabeamento CA (I²R)",
      "ac",
      afterReactivePowerKwh,
      afterAcWiringKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "transformer-iron",
      gridNetworkEnabled ? "Rede coletora MT/AT e transformação" : "Transformador · ferro",
      "ac",
      afterAcWiringKwh,
      afterTransformerIronKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "transformer-copper",
      "Transformador · cobre",
      "ac",
      afterTransformerIronKwh,
      afterTransformerKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "auxiliaries",
      "Consumos auxiliares",
      "ac",
      afterTransformerKwh,
      afterAuxiliaryKwh,
      referenceEnergyKwh,
    ),
    lossItem(
      "grid-limit",
      "Limite de exportação",
      "grid",
      afterAuxiliaryKwh,
      afterGridLimitKwh,
      referenceEnergyKwh,
    ),
  ];
  const annualNetGridEnergyKwh =
    annualExportEnergyKwh - annualGridImportKwh;
  const annualEnergyKwh = annualPvGenerationKwh;
  const annualSelfConsumptionKwh = Math.max(
    0,
    annualPvGenerationKwh - annualExportEnergyKwh - annualDumpedEnergyKwh,
  );
  const annualLoadServedKwh = Math.max(
    0,
    annualConsumptionKwh - annualLossOfLoadKwh,
  );
  const performanceRatioPercent =
    annualPoaKwhM2 > 0
      ? (annualEnergyKwh / (electrical.dcPowerKw * annualPoaKwhM2)) * 100
      : 0;
  const subarrays: SubarraySimulationResult[] = runtimes.map((runtime) => ({
    id: runtime.subarray.id,
    label: runtime.subarray.label,
    orientationKind: runtime.subarray.orientation.kind,
    moduleId: runtime.subarray.electrical.moduleId,
    inverterId: runtime.subarray.electrical.inverterId,
    totalModules: runtime.electrical.totalModules,
    dcPowerKw: runtime.electrical.dcPowerKw,
    acPowerKw: runtime.electrical.acPowerKw,
    annualAcEnergyBeforePlantLossesKwh:
      runtime.accumulator.annualAcEnergyBeforePlantLossesKwh,
    annualDcEnergyAfterWiringKwh:
      runtime.accumulator.annualDcEnergyAfterWiringKwh,
    annualFrontPoaKwhM2: runtime.accumulator.annualFrontPoaKwhM2,
    annualRearPoaKwhM2: runtime.accumulator.annualRearPoaKwhM2,
    annualBifacialContributionKwhM2:
      runtime.accumulator.annualBifacialContributionKwhM2,
    annualBifacialDcGainKwh:
      runtime.accumulator.annualBifacialDcGainKwh,
    peakAcPowerKw: runtime.accumulator.peakAcPowerKw,
    minimumTrackerRotationDeg: Number.isFinite(
      runtime.accumulator.minimumTrackerRotationDeg,
    )
      ? runtime.accumulator.minimumTrackerRotationDeg
      : null,
    maximumTrackerRotationDeg: Number.isFinite(
      runtime.accumulator.maximumTrackerRotationDeg,
    )
      ? runtime.accumulator.maximumTrackerRotationDeg
      : null,
    trackerNightStowHours: runtime.accumulator.trackerNightStowHours,
    trackerWindStowHours: runtime.accumulator.trackerWindStowHours,
    moduleLayoutHoursApplied: runtime.accumulator.moduleLayoutHoursApplied,
    moduleLayoutSeriesMismatchLossKwh:
      runtime.accumulator.moduleLayoutSeriesMismatchLossKwh,
    moduleLayoutParallelMismatchLossKwh:
      runtime.accumulator.moduleLayoutParallelMismatchLossKwh,
    moduleLayoutInterconnectLossKwh:
      runtime.accumulator.moduleLayoutInterconnectLossKwh,
    moduleLayoutHotSpotHours:
      runtime.accumulator.moduleLayoutHotSpotHours,
    moduleLayoutZenerHours:
      runtime.accumulator.moduleLayoutZenerHours,
    moduleLayoutMaxCellDissipationW:
      runtime.accumulator.moduleLayoutMaxCellDissipationW,
    moduleLayoutEstimatedMaxCellTemperatureC:
      runtime.accumulator.moduleLayoutEstimatedMaxCellTemperatureC,
    monthly: runtime.accumulator.monthly,
  }));
  const annualRearPoaKwhM2 = runtimes.reduce(
    (sum, runtime) =>
      sum +
      runtime.accumulator.annualRearPoaKwhM2 *
        (runtime.electrical.dcPowerKw / electrical.dcPowerKw),
    0,
  );
  const annualBifacialContributionKwhM2 = runtimes.reduce(
    (sum, runtime) =>
      sum +
      runtime.accumulator.annualBifacialContributionKwhM2 *
        (runtime.electrical.dcPowerKw / electrical.dcPowerKw),
    0,
  );
  const annualBifacialDcGainKwh = runtimes.reduce(
    (sum, runtime) => sum + runtime.accumulator.annualBifacialDcGainKwh,
    0,
  );
  const hasTracker = runtimes.some(
    (runtime) => runtime.subarray.orientation.kind !== "fixed",
  );
  const hasBifacial = runtimes.some(
    (runtime) => runtime.subarray.bifacial.enabled,
  );
  const seasonalSchedules = runtimes.flatMap((runtime) =>
    runtime.subarray.orientation.kind === "fixed" &&
    runtime.subarray.orientation.seasonalTilt
      ? [
          {
            label: runtime.subarray.label,
            schedule: runtime.subarray.orientation.seasonalTilt,
          },
        ]
      : [],
  );
  const hasSeasonalTilt = seasonalSchedules.length > 0;
  const sharedOrientationSummary = runtimes
    .flatMap((runtime) =>
      (runtime.subarray.sharedOrientations ?? []).map(
        (group) =>
          `${runtime.subarray.label} (${runtime.primaryStrings} strings) + ${group.label} (${group.strings} strings, azimute ${Math.round(group.orientation.azimuthDeg)}°)`,
      ),
    )
    .join("; ");
  const seasonalTiltSummary = seasonalSchedules
    .map(
      (entry) =>
        `${entry.label}: ${entry.schedule.summerTiltDeg}° a partir do dia ${entry.schedule.summerStartDayOfYear} e ${entry.schedule.winterTiltDeg}° a partir do dia ${entry.schedule.winterStartDayOfYear}`,
    )
    .join("; ");
  const horizonSkyViewFactor = supportsCurrentScene
    ? (runtimes[0].diffuseFactors?.horizonFactor ?? 1)
    : annualPoaKwhM2 > 0
      ? clamp(annualPoaAfterHorizonKwhM2 / annualPoaKwhM2, 0, 1)
      : 1;
  const nearShadingSkyViewFactor = supportsCurrentScene
    ? nearShadingDiffuseFactors.skyDiffuseFactor
    : annualPoaAfterHorizonKwhM2 > 0
      ? clamp(
          annualPoaAfterNearShadingKwhM2 /
            annualPoaAfterHorizonKwhM2,
          0,
          1,
        )
      : 1;
  // Campos podem usar inversores diferentes. O resultado declara o modelo mais
  // fraco em uso, para nunca prometer uma curva por tensão que só um campo tem.
  const inverterPowerModels = runtimes.map((runtime) =>
    inverterPowerModel(runtime.inverter),
  );
  const resolvedInverterPowerModel = inverterPowerModels.includes(
    "nominal-polynomial",
  )
    ? "nominal-polynomial"
    : inverterPowerModels.includes("efficiency-curve")
      ? "efficiency-curve"
      : "voltage-efficiency-curves";
  const equipmentWarnings = runtimes.flatMap((runtime) => {
    const qualityRecommendation =
      moduleQualityLossRecommendationPercent(runtime.module);
    return [
    ...(runtime.module.oneDiode &&
    !moduleUsesOneDiode(runtime.module)
      ? [
          `${runtime.subarray.label}: o conjunto one-diode importado está incompleto ou pertence a uma tecnologia ainda não suportada; foi aplicado o fallback linear por Pmax e gamma.`,
        ]
      : []),
    ...(runtime.inverter.efficiencyCurve &&
    inverterPowerModel(runtime.inverter) !== "efficiency-curve"
      ? [
          `${runtime.subarray.label}: a curva de eficiência importada do inversor é inválida; foi aplicado o modelo nominal de fallback.`,
        ]
      : []),
    ...(runtime.module.technology.includes("N-type") &&
    resolvedConfiguration.lidLossPercent > 0
      ? [
          `${runtime.subarray.label}: o módulo é N-type; confirme antes de aplicar LID convencional.`,
        ]
      : []),
    ...(runtime.module.lowLightResponse
      ? [`${runtime.subarray.label}: foi aplicada a curva declarada de resposta relativa em baixa irradiância.`]
      : []),
    ...(runtime.module.spectralAirMassResponse
      ? [`${runtime.subarray.label}: foi aplicada à componente beam frontal a correção espectral explícita por massa de ar relativa; difusa e face traseira não foram corrigidas, e pressão/vapor d'água não são resolvidos por esta curva empírica.`]
      : []),
    ...(runtime.module.airMassReference !== undefined ||
    runtime.module.sandiaAirMassCorrectionParameter !== undefined
      ? [
          `${runtime.subarray.label}: AirMassRef/SandiaAMCorr foram preservados como referência PAN, mas não alteram o cálculo sem uma curva espectral explícita com coeficientes rastreáveis.`,
        ]
      : []),
    ...(qualityRecommendation !== undefined
      ? [
          `${runtime.subarray.label}: a tolerância PAN sugere ${qualityRecommendation < 0 ? "ganho" : "perda"} de ${Math.abs(qualityRecommendation).toFixed(2)}% por qualidade; a premissa revisável do projeto usa ${resolvedConfiguration.moduleQualityLossPercent.toFixed(2)}% como perda assinada.`,
        ]
      : []),
    ...(runtime.inverter.thermalDeratingCurve
      ? [`${runtime.subarray.label}: o limite CA foi interpolado pela curva térmica do inversor e pela temperatura ambiente horária.`]
      : []),
    ...(runtime.inverter.minimumVoltageForNominalPowerV !== undefined ||
    runtime.inverter.maximumDcInputCurrentA !== undefined
      ? [
          `${runtime.subarray.label}: os limites OND VMpp_PMax/IdcMax foram reconciliados com a corrente máxima declarada; o teto efetivo é ${inverterEffectiveMaxInputCurrentPerMpptA(runtime.inverter).toFixed(2)} A por MPPT.`,
        ]
      : []),
    ...(runtime.inverter.overloadMode === "cut-until-morning"
      ? [`${runtime.subarray.label}: uma ocorrência de sobrecarga no modo Cut until morning mantém o inversor desligado até 00:00 do dia seguinte.`]
      : []),
    ];
  });
  const warnings = [
    ...dataset.warnings,
    ...TRANSPOSITION_MODEL_METADATA[
      resolvedConfiguration.transposition.model
    ].limitations.slice(0, 1),
    ...plantValidations
      .filter((validation) => validation.severity === "warning")
      .map((validation) => validation.message),
    ...configurationValidations
      .filter((validation) => validation.severity === "warning")
      .map((validation) => validation.message),
    ...sceneValidation
      .filter((validation) => validation.severity === "warning")
      .map((validation) => validation.message),
    ...equipmentWarnings,
    ...(supportsCurrentScene
      ? resolvedScene.enabled
        ? moduleLayoutModelApplied
          ? [
              `O sombreamento próximo usa ${resolvedScene.pvFields.length} campo(s) da cena geométrica e ${MODULE_LAYOUT_MODEL_VERSION}: a máscara beam horária é resolvida por célula, seção de bypass, módulo, string e MPPT.`,
              "Todos os trackers são orientados no passo solar; a grade do Sol é de 0,25 grau e a orientação geométrica, de 0,5 grau. O circuito distingue full-cell e half-cut, caminhos paralelos e diodos compartilhados; ARev/BRev, RDiode, VRevDiode e VBreakdown participam quando declarados.",
              "A temperatura de hot-spot é uma triagem concentrada Rth·P, não CFD nem certificação térmica. Mapas inferidos devem ser confirmados contra o datasheet; a difusa espacial e a distribuição traseira bifacial por célula permanecem uniformes.",
              `A posição solar usa as equações NOAA e a transposição usa ${TRANSPOSITION_MODEL_VERSION}; resultados na borda das sombras continuam aproximados.`,
            ]
          : [
              "O módulo não possui parâmetros one-diode completos; o efeito elétrico da sombra permanece na aproximação superior por strings.",
              `A posição solar usa as equações NOAA e a transposição usa ${TRANSPOSITION_MODEL_VERSION}; resultados na borda das sombras continuam aproximados.`,
            ]
        : resolvedScene.obstacles.length > 0
          ? [
              `A cena desativada preserva ${resolvedScene.obstacles.length} obstáculo(s), mas eles não afetam este cálculo; o sombreamento mútuo entre fileiras continua ativo.`,
            ]
          : [
              "A ausência de obstáculos externos foi confirmada; o sombreamento mútuo entre fileiras continua ativo.",
            ]
      : [
          "A cena geométrica automática aceita no máximo 12 campos por planta.",
          ...(resolvedScene.obstacles.length > 0
            ? [
                `A cena desativada preserva ${resolvedScene.obstacles.length} obstáculo(s) para uma futura configuração compatível, mas eles não afetam este cálculo.`,
              ]
            : []),
        ]),
    ...(moduleLayoutSources.has("regular-rows")
      ? [
          `${MODULE_LAYOUT_MODEL_VERSION} converte a altura sombreada das fileiras regulares em máscara celular e resolve caminhos full-cell/half-cut, diodos, strings e MPPT. A sombra é uniforme ao longo de cada fileira; efeitos de extremidade, sombras entre campos e distribuição traseira por célula não são incluídos.`,
        ]
      : []),
    ...(resolvedScene.terrain.kind === "triangulated" && supportsCurrentScene
      ? [
          `${TERRAIN_MODEL_VERSION} posiciona o campo e os obstáculos sobre a malha, inclui o relevo na oclusão do feixe e usa declividade transversal local na geometria de sombra dos trackers. A POA e a energia permanecem orientadas no nível do campo; visão difusa do céu e reflexão anisotrópica continuam aproximadas.`,
        ]
      : []),
    ...(resolvedScene.obstacles.some((obstacle) => obstacle.kind === "mesh") &&
    supportsCurrentScene
      ? [
          "Malhas OBJ são tratadas como superfícies triangulares opacas no ray casting direto; materiais, transparência e unidades externas não são inferidos.",
        ]
      : []),
    ...(hasTracker
      ? [
          `O tracker usa ${TRACKER_MODEL_VERSION}; descanso noturno e wind stow são aplicados com o vento horário. Controle por zonas e otimização por irradiância não estão incluídos.`,
        ]
      : []),
    ...(hasBifacial
      ? [
          `A bifacialidade usa ${BIFACIAL_MODEL_VERSION}: a frente recebe a cena geométrica e o Module Layout; a irradiância traseira usa fileiras infinitas 2D sobre terreno horizontal, sem efeitos de extremidade, obstáculos traseiros ou distribuição elétrica por célula.`,
        ]
      : []),
    ...(hasSeasonalTilt
      ? [
          `Ajuste sazonal de inclinação aplicado em ${seasonalTiltSummary}. O espaçamento entre fileiras foi dimensionado pela maior inclinação, que projeta a sombra mais longa.`,
        ]
      : []),
    ...(sharedOrientationSummary
      ? [
          `Orientações compartilhando entradas MPPT: ${sharedOrientationSummary}. Forçar tensão comum custou ${orientationMixingLossKwh.toFixed(0)} kWh no ano. Cada plano é espalhado igualmente entre as entradas do inversor; separar as águas em entradas MPPT distintas elimina essa perda.`,
        ]
      : []),
    ...(hasSeasonalTilt && supportsCurrentScene
      ? [
          "A cena de sombreamento orienta todos os campos para cada posição sazonal: as inclinações acompanham o calendário e os obstáculos permanecem onde estão. O modelo não representa o dia da remontagem nem o custo de mão de obra dessa operação.",
        ]
      : []),
    ...[
      `IAM: ${iamModelLabel(resolvedIamModel(resolvedConfiguration))} (${IAM_MODEL_VERSION}).`,
    ],
    ...(moduleElectronicsDevice
      ? [
          `${moduleElectronicsLabel(moduleElectronicsDevice.kind)} (${MODULE_ELECTRONICS_MODEL_VERSION}): cada módulo opera no próprio ponto de máxima potência.`,
          `Por isso o mismatch entre módulos (${resolvedConfiguration.mismatchPercent}% configurado) e a janela MPPT do arranjo NÃO são aplicados: ambos aparecem no diagrama com perda nula.`,
          ...(moduleElectronicsDevice.kind === "microinverter"
            ? [
                "A conversão termina no módulo; o inversor central cadastrado não participa do cálculo e sua etapa aparece sem perda.",
              ]
            : []),
          ...MODULE_ELECTRONICS_LIMITATIONS,
        ]
      : []),
    ...(operatingPointModelApplied
      ? [
          `O ponto de operação usa ${OPERATING_POINT_MODEL_VERSION}: a curva I–V do módulo é confrontada com a janela MPPT e a corrente máxima de entrada a cada passo, incluindo os limites OND VMpp_PMax/IdcMax quando declarados.`,
          ...(mpptOvervoltageBlockedHours > 0
            ? [
                `Em ${mpptOvervoltageBlockedHours} hora(s) a tensão de circuito aberto da string superou a tensão CC máxima do inversor e a entrada foi considerada desligada. Revise o número de módulos por string: é um erro de projeto, não uma perda operacional.`,
              ]
            : []),
          ...(mpptVoltageClampedHours > 0
            ? [
                `Em ${mpptVoltageClampedHours} hora(s) o MPP ficou fora da janela de tensão e o inversor operou no limite, abaixo da potência máxima disponível.`,
              ]
            : []),
          ...(mpptCurrentClampedHours > 0
            ? [
                `Em ${mpptCurrentClampedHours} hora(s) a corrente de entrada por MPPT foi limitada, deslocando a operação para a direita do MPP.`,
              ]
            : []),
        ]
      : [
          "A janela de operação do MPPT não foi aplicada: o módulo não tem parâmetros one-diode completos, então não há tensão para confrontar com os limites do inversor.",
        ]),
    ...(resolvedConfiguration.batteryCapacityKwh > 0
      ? [
          "A bateria respeita janela de SOC, potência, eficiência de ciclo, autodescarga e SOH. O envelhecimento por calendário e ciclos é aplicado no laboratório plurianual; temperatura, tensão por célula e curva eletroquímica permanecem agregadas.",
        ]
      : []),
    ...(resolvedConfiguration.systemType === "off-grid"
      ? [
          "O sistema autônomo registra perda de carga, LOLP, gerador, combustível, partidas e excedentes. A curva de combustível em carga parcial é uma aproximação agregada e não substitui dados do grupo gerador.",
        ]
      : []),
    ...(resolvedConfiguration.systemType === "pumping"
      ? [
          resolvedConfiguration.pumpOperatingCurve?.length
            ? `O bombeamento interpola ${resolvedConfiguration.pumpOperatingCurve.length} pontos H-Q-eta e fecha o reservatorio em cada intervalo. Nivel dinamico do poco, perdas hidraulicas variaveis e sazonalidade da demanda ainda exigem dados locais.`
            : "O bombeamento usa eficiencia nominal e uma correcao agregada em carga parcial porque nenhuma curva H-Q-eta foi informada; o resultado e de pre-dimensionamento.",
        ]
      : []),
    ...(gridNetworkEnabled
      ? [
          `${GRID_NETWORK_MODEL_VERSION} calcula a rede radial balanceada em regime permanente, com perdas I²R, reatância, transformadores, ampacidade e tensão por barra. Curto-circuito IEC 60909, fluxo trifásico desequilibrado, harmônicos e proteção MT/AT exigem estudo especializado.`,
        ]
      : []),
  ];
  const signedLossEnergyKwh = losses.reduce(
    (sum, loss) => sum + (loss.kind === "loss" ? loss.energyKwh : -loss.energyKwh),
    0,
  );
  const energyBalanceResidualKwh =
    referenceEnergyKwh - signedLossEnergyKwh - afterGridLimitKwh;

  return {
    modelVersion: SIMULATION_MODEL_VERSION,
    transpositionModelVersion: TRANSPOSITION_MODEL_VERSION,
    inputFingerprint: simulationInputFingerprint(
      dataset,
      electricalConfiguration,
      resolvedConfiguration,
      resolvedScene,
      resolvedPlant,
      moduleLayouts,
    ),
    climateSource: dataset.source,
    climateLabel: dataset.label,
    climateChecksum: dataset.checksum,
    climateYear: dataset.year,
    climateTimeStandard: dataset.timeStandard,
    climateRetrievedAt: dataset.retrievedAt,
    climateTmyComposition: dataset.tmyComposition,
    recordCount: dataset.records.length,
    intervalMinutes,
    latitude: dataset.latitude,
    longitude: dataset.longitude,
    timeZone: dataset.timeZone,
    configuration: resolvedConfiguration,
    sceneConfiguration: resolvedScene,
    plantConfiguration: resolvedPlant,
    trackerModelVersion: hasTracker ? TRACKER_MODEL_VERSION : null,
    bifacialModelVersion: hasBifacial ? BIFACIAL_MODEL_VERSION : null,
    subarrays,
    annualRearPoaKwhM2,
    annualBifacialContributionKwhM2,
    annualBifacialDcGainKwh,
    annualEnergyKwh,
    annualOrientationMixingLossKwh: orientationMixingLossKwh,
    annualEnergyMwh: annualEnergyKwh / 1000,
    specificYieldKwhKwp: annualEnergyKwh / electrical.dcPowerKw,
    performanceRatioPercent,
    capacityFactorPercent:
      (annualEnergyKwh / (electrical.acPowerKw * 8760)) * 100,
    annualGhiKwhM2: dataset.annualGhiKwhM2,
    annualPoaKwhM2,
    annualPoaAfterHorizonKwhM2,
    annualPoaAfterNearShadingKwhM2,
    annualEffectivePoaKwhM2,
    horizonBlockedHours,
    horizonSkyViewFactor,
    nearShadingModelVersion: NEAR_SHADING_MODEL_VERSION,
    nearShadingSceneFingerprint:
      nearShadingSceneFingerprint(resolvedScene),
    nearShadingBlockedHours,
    nearShadingSkyViewFactor,
    nearShadingElectricalLossKwh,
    moduleLayoutModelVersion: moduleLayoutModelApplied
      ? MODULE_LAYOUT_MODEL_VERSION
      : null,
    moduleLayoutMode: resolvedModuleLayoutMode,
    moduleLayoutHoursApplied,
    moduleLayoutTopologyFingerprint:
      resolvedModuleLayoutTopologyFingerprint,
    annualModuleLayoutSeriesMismatchLossKwh,
    annualModuleLayoutParallelMismatchLossKwh,
    annualModuleLayoutInterconnectLossKwh,
    moduleLayoutHotSpotHours,
    moduleLayoutZenerHours,
    moduleLayoutMaxCellDissipationW,
    moduleLayoutEstimatedMaxCellTemperatureC,
    operatingPointModelVersion: operatingPointModelApplied
      ? OPERATING_POINT_MODEL_VERSION
      : null,
    moduleElectronicsModelVersion: moduleElectronicsDevice
      ? MODULE_ELECTRONICS_MODEL_VERSION
      : null,
    moduleElectronicsKind: moduleElectronicsDevice?.kind ?? null,
    inverterPowerModel: resolvedInverterPowerModel,
    mpptVoltageClampedHours,
    mpptCurrentClampedHours,
    mpptOvervoltageBlockedHours,
    unavailabilityHours,
    annualReactiveEnergyKvarh,
    peakReactivePowerKvar,
    peakApparentPowerKva,
    gridNetworkModelVersion: gridNetworkEnabled
      ? GRID_NETWORK_MODEL_VERSION
      : null,
    annualGridNetworkLossKwh,
    minimumGridBusVoltagePu: gridNetworkEnabled
      ? minimumGridBusVoltagePu
      : 1,
    maximumGridBusVoltagePu: gridNetworkEnabled
      ? maximumGridBusVoltagePu
      : 1,
    maximumGridBranchLoadingPercent,
    annualInverterAuxiliaryConsumptionKwh,
    reactivePowerCurtailmentKwh,
    minimumOperatingPowerFactor,
    annualExportEnergyKwh,
    annualGridImportKwh,
    annualNetGridEnergyKwh,
    annualPvGenerationKwh,
    annualPlantConsumptionKwh,
    annualConsumptionKwh,
    annualSelfConsumptionKwh,
    annualLoadServedKwh,
    annualBatteryChargeKwh,
    annualBatteryDischargeKwh,
    annualBatteryLossKwh,
    annualBatterySelfDischargeKwh,
    annualBatteryEquivalentFullCycles:
      batteryUsableWindowKwh > 0
        ? annualBatteryDischargeKwh / batteryUsableWindowKwh
        : 0,
    // Acumulada dia a dia no laço horário e, até aqui, descartada: a variável
    // somava e nunca chegava ao resultado.
    annualBatteryElectrochemicalFatigue,
    batteryUsableWindowKwh,
    batteryStateOfHealthPercent,
    batteryInitialStateOfChargeKwh,
    batteryFinalStateOfChargeKwh: currentBatterySoCKwh,
    annualDumpedEnergyKwh,
    annualLossOfLoadKwh,
    lossOfLoadHours,
    lossOfLoadProbabilityPercent:
      (lossOfLoadHours / annualDurationHours) * 100,
    annualGeneratorEnergyKwh,
    annualGeneratorFuelInputKwh,
    annualGeneratorDumpedEnergyKwh,
    generatorOperatingHours,
    generatorStartCount,
    annualWaterPumpedM3,
    annualWaterShortageM3,
    annualPumpElectricalEnergyKwh,
    pumpOperatingHours,
    waterServiceLevelPercent:
      (resolvedConfiguration.waterDemandM3PerDay ?? 0) > 0
        ? (Math.max(
            0,
            (resolvedConfiguration.waterDemandM3PerDay ?? 0) * 365 -
              annualWaterShortageM3,
          ) /
            ((resolvedConfiguration.waterDemandM3PerDay ?? 0) * 365)) *
          100
        : 100,
    finalWaterTankVolumeM3: currentTankVolumeM3,
    energyBalanceResidualKwh,
    peakAcPowerKw,
    monthly,
    ...(hourlyTrace ? { hourlyTrace } : {}),
    losses,
    warnings,
  };
}
