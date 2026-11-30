import { calculateEconomics, type EconomicsConfiguration } from "./economics.ts";
import {
  normalizeSimulationConfiguration,
  runHourlySimulation,
  simulationInputFingerprint,
  type ClimateDataset,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation.ts";
import {
  resolveInverter,
  resolveModule,
  type ElectricalConfiguration,
} from "./electrical.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import type { PlantConfiguration } from "./plant.ts";
import type { ModuleLayoutConfiguration, ModuleLayoutResult } from "./module-layout.ts";
import type { McpEnergyPxxResult } from "./mcp-energy.ts";
import type { McpLeaveOneYearOutResult } from "./climate-mcp-validation.ts";
import type { ProtectionConfiguration, ProtectionStudyResult } from "./protection.ts";
import {
  compareHourlyReference,
  type HourlyParityResult,
  type HourlyReferenceDataset,
} from "./parity.ts";
import {
  evaluatePublicParityCase,
  type PublicParityCaseManifest,
  type PublicParityCaseResult,
} from "./public-parity.ts";

export const ENGINEERING_LAB_VERSION = "PVBR Engineering Lab 0.6";
export const CLIMATE_PXX_MODEL_VERSION = "PVBR Climate PXX 1.0";

export type ComparisonSource = "measured" | "pvsyst";
export type ComparisonBasis = "net-grid" | "pv-generation" | "export";

export type MonthlyReferenceRecord = {
  month: number;
  energyKwh: number;
  ghiKwhM2: number | null;
  poaKwhM2: number | null;
  performanceRatioPercent: number | null;
};

export type MonthlyReferenceDataset = {
  source: ComparisonSource;
  label: string;
  basis: ComparisonBasis;
  records: MonthlyReferenceRecord[];
  checksum: string;
  importedAt: string;
  warnings: string[];
};

export type MonthlyReferenceParseResult = {
  dataset: MonthlyReferenceDataset | null;
  errors: string[];
  warnings: string[];
};

export type ComparisonMetric = {
  count: number;
  measuredTotal: number;
  simulatedTotal: number;
  meanBias: number;
  meanAbsoluteError: number;
  rootMeanSquareError: number;
  normalizedRmsePercent: number;
  meanBiasPercent: number;
  correlation: number | null;
  coefficientOfDetermination: number | null;
};

export type MonthlyComparisonRow = {
  month: number;
  referenceEnergyKwh: number;
  simulatedEnergyKwh: number;
  deltaKwh: number;
  deltaPercent: number | null;
  referenceGhiKwhM2: number | null;
  simulatedGhiKwhM2: number;
  referencePoaKwhM2: number | null;
  simulatedPoaKwhM2: number;
};

export type MonthlyComparisonResult = {
  source: ComparisonSource;
  label: string;
  basis: ComparisonBasis;
  referenceChecksum: string;
  energy: ComparisonMetric;
  ghi: ComparisonMetric | null;
  poa: ComparisonMetric | null;
  monthly: MonthlyComparisonRow[];
  verdict: "within-tolerance" | "attention" | "outside-tolerance";
  tolerancePercent: number;
  warnings: string[];
};

export type SensitivityParameter =
  | "soiling"
  | "mismatch"
  | "availability"
  | "dc-wiring"
  | "ac-wiring"
  | "albedo"
  | "iam-b0"
  | "thermal-u0"
  | "grid-limit"
  | "battery-capacity"
  | "battery-power"
  | "peak-threshold"
  /**
   * Orientação. Diferente das demais, estas NÃO vivem em
   * `SimulationConfiguration` e sim na cena, então são aplicadas por
   * `applySceneSensitivityValue`. Existem para que a grade possa varrer
   * geometria e perdas JUNTAS, avaliando cada combinação pela simulação
   * completa — com sombra, clipping, bateria e VPL — em vez de pela
   * irradiação incidente, que é tudo que `optimizeOrientation` enxerga.
   */
  | "scene.tiltDeg"
  | "scene.azimuthDeg";

export type SensitivityDefinition = {
  parameter: SensitivityParameter;
  minimum: number;
  maximum: number;
  steps: number;
};

export type SensitivityScenarioResult = {
  index: number;
  value: number;
  annualEnergyKwh: number;
  performanceRatioPercent: number;
  specificYieldKwhKwp: number;
  deltaFromBaselinePercent: number;
  calibrationNrmsePercent: number | null;
  inputFingerprint: string;
  npv?: number;
  lcoe?: number;
};

export type SensitivityBatchResult = {
  modelVersion: typeof ENGINEERING_LAB_VERSION;
  parameter: SensitivityParameter;
  baselineValue: number;
  baselineEnergyKwh: number;
  scenarios: SensitivityScenarioResult[];
  bestCalibrationValue: number | null;
  bestCalibrationNrmsePercent: number | null;
  completedAt: string;
  climateChecksum: string;
};

export type ParametricOptimizationDefinition = {
  dimensions: SensitivityDefinition[];
  /** Teto de segurança; o cálculo continua físico e executa o ano completo. */
  maximumScenarios?: number;
  economics?: EconomicsConfiguration;
};

export type ParametricOptimizationScenario = {
  index: number;
  values: Partial<Record<SensitivityParameter, number>>;
  annualEnergyKwh: number;
  performanceRatioPercent: number;
  specificYieldKwhKwp: number;
  calibrationNrmsePercent: number | null;
  validationNrmsePercent: number | null;
  objectiveValue: number;
  /** Só presentes quando a definição traz premissas econômicas. */
  npv?: number;
  lcoe?: number;
  inputFingerprint: string;
};

export type ParametricOptimizationResult = {
  modelVersion: typeof ENGINEERING_LAB_VERSION;
  objective: "validation-nrmse" | "annual-energy" | "npv";
  dimensions: SensitivityDefinition[];
  scenarios: ParametricOptimizationScenario[];
  bestScenarioIndex: number;
  climateChecksum: string;
  referenceChecksum: string | null;
  completedAt: string;
  warnings: string[];
};

export type MultiYearResultRow = {
  yearIndex: number;
  calendarYear: number | null;
  cumulativeDegradationPercent: number;
  mismatchPercent: number;
  annualEnergyKwh: number;
  annualEnergyMwh: number;
  performanceRatioPercent: number;
  specificYieldKwhKwp: number;
  batteryStateOfHealthPercent: number;
  batteryEquivalentFullCycles: number;
  batteryUsableCapacityKwh: number;
};

export type MultiYearSimulationResult = {
  modelVersion: typeof ENGINEERING_LAB_VERSION;
  years: number;
  annualDegradationPercent: number;
  annualMismatchGrowthPercent: number;
  climateMode: "repeated-current-dataset" | "individual-datasets";
  climateChecksums: string[];
  rows: MultiYearResultRow[];
  lifetimeEnergyMwh: number;
  firstYearEnergyMwh: number;
  lastYearEnergyMwh: number;
  completedAt: string;
  warnings: string[];
};

export type ClimatePxxEvidenceLevel =
  | "insufficient"
  | "indicative"
  | "long-term-record";

export type ClimatePxxAnnualSample = {
  datasetChecksum: string;
  label: string;
  source: ClimateDataset["source"];
  calendarYear: number | null;
  annualGhiKwhM2: number;
  annualEnergyKwh: number;
  annualEnergyMwh: number;
  performanceRatioPercent: number;
  specificYieldKwhKwp: number;
  simulationInputFingerprint: string;
};

export type ClimatePxxExcludedDataset = {
  datasetChecksum: string;
  label: string;
  calendarYear: number | null;
  reason: string;
};

export type ClimatePxxResult = {
  modelVersion: typeof CLIMATE_PXX_MODEL_VERSION;
  method: "empirical-annual-energy";
  evidenceLevel: ClimatePxxEvidenceLevel;
  minimumYearsForLongTermRecord: 15;
  sampleCount: number;
  source: ClimateDataset["source"] | null;
  meanAnnualEnergyKwh: number;
  medianAnnualEnergyKwh: number;
  sampleStandardDeviationKwh: number;
  interannualVariabilityPercent: number;
  weatherOnlyP50EnergyKwh: number;
  weatherOnlyP75EnergyKwh: number;
  weatherOnlyP90EnergyKwh: number;
  annualEnergySamplesKwh: number[];
  samples: ClimatePxxAnnualSample[];
  excludedDatasets: ClimatePxxExcludedDataset[];
  referenceClimateChecksum: string;
  referenceSimulationInputFingerprint: string;
  evidenceFingerprint: string;
  completedAt: string;
  warnings: string[];
};

export type EquipmentQualification = {
  equipmentFingerprint: string;
  status: "unverified" | "technically-reviewed" | "third-party-certified";
  reviewer: string;
  standard: string;
  evidenceUrl: string;
  validUntil: string | null;
  reviewedAt: string;
};

export type EngineeringStudy = {
  schemaVersion: 5;
  updatedAt: string;
  comparisons: MonthlyComparisonResult[];
  hourlyComparisons: HourlyParityResult[];
  publicParityRuns: PublicParityCaseResult[];
  lastSensitivity?: SensitivityBatchResult;
  lastOptimization?: ParametricOptimizationResult;
  lastMultiYear?: MultiYearSimulationResult;
  lastClimatePxx?: ClimatePxxResult;
  lastMcpEnergyPxx?: McpEnergyPxxResult;
  lastMcpLoy?: McpLeaveOneYearOutResult;
  moduleLayouts: Record<string, ModuleLayoutConfiguration>;
  moduleLayoutResults: Record<string, ModuleLayoutResult>;
  protections: Record<string, ProtectionConfiguration>;
  protectionResults: Record<string, ProtectionStudyResult>;
  equipmentQualifications: EquipmentQualification[];
};

export function createEmptyEngineeringStudy(): EngineeringStudy {
  return {
    schemaVersion: 5,
    updatedAt: new Date().toISOString(),
    comparisons: [],
    hourlyComparisons: [],
    publicParityRuns: [],
    moduleLayouts: {},
    moduleLayoutResults: {},
    protections: {},
    protectionResults: {},
    equipmentQualifications: [],
  };
}

export function normalizeEngineeringStudy(input: EngineeringStudy | undefined): EngineeringStudy {
  const fallback = createEmptyEngineeringStudy();
  const raw = input as (Omit<EngineeringStudy, "schemaVersion" | "hourlyComparisons" | "publicParityRuns"> & {
    schemaVersion: number;
    hourlyComparisons?: HourlyParityResult[];
    publicParityRuns?: PublicParityCaseResult[];
  }) | undefined;
  if (!raw || ![1, 2, 3, 4, 5].includes(raw.schemaVersion)) return fallback;
  return {
    ...fallback,
    ...raw,
    schemaVersion: 5,
    comparisons: Array.isArray(raw.comparisons) ? raw.comparisons.slice(-12) : [],
    hourlyComparisons: Array.isArray(raw.hourlyComparisons) ? raw.hourlyComparisons.slice(-12) : [],
    publicParityRuns: Array.isArray(raw.publicParityRuns) ? raw.publicParityRuns.slice(-12) : [],
    lastClimatePxx: normalizeStoredClimatePxx(raw.lastClimatePxx),
    moduleLayouts: raw.moduleLayouts ?? {},
    moduleLayoutResults: raw.moduleLayoutResults ?? {},
    protections: raw.protections ?? {},
    protectionResults: raw.protectionResults ?? {},
    equipmentQualifications: raw.equipmentQualifications ?? [],
  };
}

function recordValue(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeStoredClimatePxx(value: unknown): ClimatePxxResult | undefined {
  const raw = recordValue(value);
  if (
    !raw ||
    raw.modelVersion !== CLIMATE_PXX_MODEL_VERSION ||
    raw.method !== "empirical-annual-energy" ||
    !Array.isArray(raw.samples) ||
    !Array.isArray(raw.annualEnergySamplesKwh) ||
    !Array.isArray(raw.excludedDatasets) ||
    typeof raw.evidenceFingerprint !== "string" ||
    typeof raw.referenceSimulationInputFingerprint !== "string"
  ) {
    return undefined;
  }
  return raw as unknown as ClimatePxxResult;
}

export function runHourlyParityStudy(
  dataset: ClimateDataset,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  reference: HourlyReferenceDataset,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): HourlyParityResult {
  const result = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    scene,
    plant,
    moduleLayouts,
    { includeHourlyTrace: true },
  );
  if (!result.hourlyTrace?.length) {
    throw new Error("A simulação não produziu a trilha horária de auditoria.");
  }
  return compareHourlyReference(
    result.hourlyTrace,
    result.inputFingerprint,
    reference,
  );
}

export function runPublicParityStudy(
  dataset: ClimateDataset,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  reference: HourlyReferenceDataset,
  manifest: PublicParityCaseManifest,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): PublicParityCaseResult {
  const result = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    scene,
    plant,
    moduleLayouts,
    { includeHourlyTrace: true },
  );
  if (!result.hourlyTrace?.length) {
    throw new Error("A simulação não produziu a trilha horária de auditoria.");
  }
  return evaluatePublicParityCase({
    manifest,
    reference,
    trace: result.hourlyTrace,
    simulationInputFingerprint: result.inputFingerprint,
    climateChecksum: dataset.checksum,
    simulationModelVersion: result.modelVersion,
  });
}

const normalizeHeader = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");

function splitCsvLine(line: string, delimiter: string) {
  const cells: string[] = [];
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
      cells.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseNumber(value: string) {
  const normalized = value
    .replace(/\s/g, "")
    .replace(/\.(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".")
    .replace(/[^0-9eE+\-.]/g, "");
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

const MONTH_ALIASES: Record<string, number> = {
  jan: 1, janeiro: 1, feb: 2, fev: 2, fevereiro: 2, mar: 3, marco: 3,
  apr: 4, abr: 4, abril: 4, may: 5, mai: 5, maio: 5, jun: 6, junho: 6,
  jul: 7, julho: 7, aug: 8, ago: 8, agosto: 8, sep: 9, set: 9, setembro: 9,
  oct: 10, out: 10, outubro: 10, nov: 11, novembro: 11, dec: 12, dez: 12, dezembro: 12,
};

function parseMonth(value: string) {
  const numeric = parseNumber(value);
  if (numeric && Number.isInteger(numeric) && numeric >= 1 && numeric <= 12) return numeric;
  return MONTH_ALIASES[normalizeHeader(value)] ?? null;
}

function simpleChecksum(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function findHeader(headers: string[], aliases: string[]) {
  return headers.findIndex((header) => aliases.some((alias) => header === alias || header.includes(alias)));
}

export function parseMonthlyReferenceCsv(
  text: string,
  options: {
    source: ComparisonSource;
    label: string;
    basis: ComparisonBasis;
    importedAt?: string;
  },
): MonthlyReferenceParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (!lines.length) return { dataset: null, errors: ["O arquivo está vazio."], warnings };
  const candidates = [";", "\t", ","];
  const delimiter = candidates
    .map((candidate) => ({ candidate, count: lines.slice(0, 20).reduce((sum, line) => sum + (line.split(candidate).length - 1), 0) }))
    .sort((a, b) => b.count - a.count)[0].candidate;
  let headerIndex = -1;
  let headers: string[] = [];
  for (let index = 0; index < Math.min(lines.length, 40); index += 1) {
    const candidateHeaders = splitCsvLine(lines[index], delimiter).map(normalizeHeader);
    const hasMonth = findHeader(candidateHeaders, ["month", "mes", "mth"]) >= 0;
    const hasEnergy = findHeader(candidateHeaders, ["e_grid", "egrid", "energy", "energia", "yield", "pv_generation"]) >= 0;
    if (hasMonth && hasEnergy) {
      headerIndex = index;
      headers = candidateHeaders;
      break;
    }
  }
  if (headerIndex < 0) {
    return { dataset: null, errors: ["Não encontrei uma linha de cabeçalho com mês e energia."], warnings };
  }
  const monthIndex = findHeader(headers, ["month", "mes", "mth"]);
  const energyIndex = findHeader(headers, ["e_grid", "egrid", "energy", "energia", "yield", "pv_generation"]);
  const ghiIndex = findHeader(headers, ["globhor", "ghi", "global_horizontal"]);
  const poaIndex = findHeader(headers, ["globinc", "poa", "plane_of_array"]);
  const prIndex = findHeader(headers, ["pr", "performance_ratio"]);
  const energyHeader = headers[energyIndex] ?? "";
  const originalHeader = splitCsvLine(lines[headerIndex], delimiter)[energyIndex]?.toLowerCase() ?? "";
  const energyMultiplier = /mwh/.test(originalHeader) || energyHeader.includes("mwh") ? 1000 : 1;
  const records: MonthlyReferenceRecord[] = [];
  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const cells = splitCsvLine(lines[index], delimiter);
    const month = parseMonth(cells[monthIndex] ?? "");
    if (!month) continue;
    const energy = parseNumber(cells[energyIndex] ?? "");
    if (energy === null) {
      errors.push(`Linha ${index + 1}: energia inválida.`);
      continue;
    }
    const nullable = (cellIndex: number) => cellIndex >= 0 ? parseNumber(cells[cellIndex] ?? "") : null;
    records.push({
      month,
      energyKwh: energy * energyMultiplier,
      ghiKwhM2: nullable(ghiIndex),
      poaKwhM2: nullable(poaIndex),
      performanceRatioPercent: nullable(prIndex),
    });
  }
  const uniqueMonths = new Set(records.map((record) => record.month));
  if (records.length !== 12 || uniqueMonths.size !== 12) {
    errors.push(`A série precisa ter exatamente 12 meses únicos; foram encontrados ${uniqueMonths.size}.`);
  }
  if (ghiIndex < 0) warnings.push("O arquivo não contém GHI mensal; a validação climática será omitida.");
  if (poaIndex < 0) warnings.push("O arquivo não contém POA mensal; a validação de transposição será omitida.");
  if (errors.length) return { dataset: null, errors, warnings };
  records.sort((a, b) => a.month - b.month);
  return {
    dataset: {
      source: options.source,
      label: options.label,
      basis: options.basis,
      records,
      checksum: simpleChecksum(text),
      importedAt: options.importedAt ?? new Date().toISOString(),
      warnings,
    },
    errors,
    warnings,
  };
}

function metric(reference: number[], simulated: number[]): ComparisonMetric | null {
  if (!reference.length || reference.length !== simulated.length) return null;
  const errors = simulated.map((value, index) => value - reference[index]);
  const measuredTotal = reference.reduce((sum, value) => sum + value, 0);
  const simulatedTotal = simulated.reduce((sum, value) => sum + value, 0);
  const meanReference = measuredTotal / reference.length;
  const meanSimulated = simulatedTotal / simulated.length;
  const meanBias = errors.reduce((sum, value) => sum + value, 0) / errors.length;
  const meanAbsoluteError = errors.reduce((sum, value) => sum + Math.abs(value), 0) / errors.length;
  const rootMeanSquareError = Math.sqrt(errors.reduce((sum, value) => sum + value * value, 0) / errors.length);
  const covariance = reference.reduce((sum, value, index) => sum + (value - meanReference) * (simulated[index] - meanSimulated), 0);
  const referenceVariance = reference.reduce((sum, value) => sum + (value - meanReference) ** 2, 0);
  const simulatedVariance = simulated.reduce((sum, value) => sum + (value - meanSimulated) ** 2, 0);
  const correlation = referenceVariance > 0 && simulatedVariance > 0
    ? covariance / Math.sqrt(referenceVariance * simulatedVariance)
    : null;
  return {
    count: reference.length,
    measuredTotal,
    simulatedTotal,
    meanBias,
    meanAbsoluteError,
    rootMeanSquareError,
    normalizedRmsePercent: Math.abs(meanReference) > 0 ? (rootMeanSquareError / Math.abs(meanReference)) * 100 : 0,
    meanBiasPercent: Math.abs(meanReference) > 0 ? (meanBias / Math.abs(meanReference)) * 100 : 0,
    correlation,
    coefficientOfDetermination: correlation === null ? null : correlation * correlation,
  };
}

function monthlyEnergyForBasis(result: SimulationResult, basis: ComparisonBasis) {
  return result.monthly.map((month) =>
    basis === "net-grid"
      ? month.netGridEnergyKwh
      : basis === "export"
        ? month.exportKwh
        : month.energyKwh,
  );
}

export function compareMonthlyReference(
  simulation: SimulationResult,
  reference: MonthlyReferenceDataset,
  tolerancePercent = reference.source === "pvsyst" ? 2 : 8,
): MonthlyComparisonResult {
  const simulatedEnergy = monthlyEnergyForBasis(simulation, reference.basis);
  const referenceEnergy = reference.records.map((record) => record.energyKwh);
  const energy = metric(referenceEnergy, simulatedEnergy);
  if (!energy) throw new Error("Não foi possível reconciliar as 12 séries mensais.");
  const pairedMetric = (
    selectorReference: (record: MonthlyReferenceRecord) => number | null,
    selectorSimulation: (month: SimulationResult["monthly"][number]) => number,
  ) => {
    const pairs = reference.records
      .map((record, index) => ({ reference: selectorReference(record), simulated: selectorSimulation(simulation.monthly[index]) }))
      .filter((pair): pair is { reference: number; simulated: number } => pair.reference !== null);
    return metric(pairs.map((pair) => pair.reference), pairs.map((pair) => pair.simulated));
  };
  const ghi = pairedMetric((record) => record.ghiKwhM2, (month) => month.ghiKwhM2);
  const poa = pairedMetric((record) => record.poaKwhM2, (month) => month.poaKwhM2);
  const absoluteAnnualBiasPercent = Math.abs(
    energy.measuredTotal !== 0
      ? ((energy.simulatedTotal - energy.measuredTotal) / energy.measuredTotal) * 100
      : energy.meanBiasPercent,
  );
  const verdict =
    absoluteAnnualBiasPercent <= tolerancePercent && energy.normalizedRmsePercent <= tolerancePercent * 1.5
      ? "within-tolerance"
      : absoluteAnnualBiasPercent <= tolerancePercent * 2 && energy.normalizedRmsePercent <= tolerancePercent * 3
        ? "attention"
        : "outside-tolerance";
  return {
    source: reference.source,
    label: reference.label,
    basis: reference.basis,
    referenceChecksum: reference.checksum,
    energy,
    ghi,
    poa,
    monthly: reference.records.map((record, index) => ({
      month: record.month,
      referenceEnergyKwh: record.energyKwh,
      simulatedEnergyKwh: simulatedEnergy[index],
      deltaKwh: simulatedEnergy[index] - record.energyKwh,
      deltaPercent: record.energyKwh !== 0 ? ((simulatedEnergy[index] - record.energyKwh) / record.energyKwh) * 100 : null,
      referenceGhiKwhM2: record.ghiKwhM2,
      simulatedGhiKwhM2: simulation.monthly[index].ghiKwhM2,
      referencePoaKwhM2: record.poaKwhM2,
      simulatedPoaKwhM2: simulation.monthly[index].poaKwhM2,
    })),
    verdict,
    tolerancePercent,
    warnings: [
      ...reference.warnings,
      ...(reference.source === "measured"
        ? ["Antes de calibrar, filtre indisponibilidade, clipping externo, curtailment e falhas de medição que não pertencem ao modelo físico."]
        : ["A comparação PVsyst exige as mesmas séries climáticas, componentes, convenção temporal e opções de modelo; um bom erro agregado não prova paridade interna."]),
    ],
  };
}

export const SENSITIVITY_PARAMETER_LABELS: Record<SensitivityParameter, { label: string; unit: string }> = {
  "scene.tiltDeg": { label: "Inclinação", unit: "°" },
  "scene.azimuthDeg": { label: "Azimute", unit: "°" },
  soiling: { label: "Sujidade uniforme", unit: "%" },
  mismatch: { label: "Mismatch DC", unit: "%" },
  availability: { label: "Indisponibilidade", unit: "%" },
  "dc-wiring": { label: "Cabeamento CC em STC", unit: "%" },
  "ac-wiring": { label: "Cabeamento AC nominal", unit: "%" },
  albedo: { label: "Albedo frontal", unit: "" },
  "iam-b0": { label: "IAM ASHRAE b0", unit: "" },
  "thermal-u0": { label: "Coeficiente térmico U0", unit: "W/m²K" },
  "grid-limit": { label: "Limite de rede", unit: "kW" },
  "battery-capacity": { label: "Capacidade da bateria", unit: "kWh" },
  "battery-power": { label: "Potencia da bateria", unit: "kW" },
  "peak-threshold": { label: "Limiar peak shaving", unit: "kW" },
};

export function sensitivityBaselineValue(configuration: SimulationConfiguration, parameter: SensitivityParameter) {
  switch (parameter) {
    case "soiling": return configuration.soilingMonthlyPercent.reduce((sum, value) => sum + value, 0) / 12;
    case "mismatch": return configuration.mismatchPercent;
    case "availability": return configuration.availabilityLossPercent;
    case "dc-wiring": return configuration.dcWiringLossPercentAtStc;
    case "ac-wiring": return configuration.acWiringLossPercentAtNominal;
    case "albedo": return configuration.albedo;
    case "iam-b0": return configuration.iamB0;
    case "thermal-u0": return configuration.thermalU0Wm2K;
    case "grid-limit": return configuration.gridPowerLimitKw;
    case "battery-capacity": return configuration.batteryCapacityKwh;
    case "battery-power": return Math.min(
      configuration.batteryMaxChargeKw,
      configuration.batteryMaxDischargeKw,
    );
    case "peak-threshold": return configuration.peakShavingThresholdKw ?? 0;
    // A orientação não está na configuração; o baseline vem da cena, e o
    // chamador que tiver a cena deve sobrescrever este zero.
    case "scene.tiltDeg":
    case "scene.azimuthDeg": return 0;
  }
}

/** Dimensões que agem na cena, não na configuração de simulação. */
const SCENE_SENSITIVITY_PARAMETERS = new Set<SensitivityParameter>([
  "scene.tiltDeg",
  "scene.azimuthDeg",
]);

export const isSceneSensitivityParameter = (parameter: SensitivityParameter) =>
  SCENE_SENSITIVITY_PARAMETERS.has(parameter);

/**
 * Aplica orientação à cena: o campo ativo e a lista.
 *
 * Os dois guardam o mesmo campo e o estúdio lê o ativo — mexer só na lista
 * deixaria a varredura girando um valor que a tela nunca mostra. É o mesmo
 * invariante que `changeActiveField` mantém.
 *
 * A cena governa a GEOMETRIA DE SOMBRA. A transposição lê a orientação do
 * `PlantConfiguration`, e por isso `applyPlantSensitivityValue` também precisa
 * ser chamada: mudar só a cena moveria as fileiras sem mudar a energia, e a
 * varredura ficaria decorativa.
 *
 * A inclinação é limitada a 0–90° e o azimute normalizado para (−180, 180],
 * porque a grade pode pedir 190° ou −200°.
 */
export function applySceneSensitivityValue(
  scene: NearShadingSceneConfiguration | undefined,
  parameter: SensitivityParameter,
  value: number,
): NearShadingSceneConfiguration | undefined {
  if (!scene || !isSceneSensitivityParameter(parameter)) return scene;
  const field =
    parameter === "scene.tiltDeg"
      ? { tiltDeg: normalizedTilt(value) }
      : { azimuthDeg: normalizedAzimuth(value) };
  return {
    ...scene,
    pvField: { ...scene.pvField, ...field },
    pvFields: scene.pvFields.map((entry) => ({ ...entry, ...field })),
  };
}

const normalizedTilt = (value: number) => Math.min(90, Math.max(0, value));
const normalizedAzimuth = (value: number) =>
  ((((value + 180) % 360) + 360) % 360) - 180;

/**
 * Aplica orientação aos subarranjos de orientação FIXA.
 *
 * É esta que muda a energia: `resolveSurfaceOrientation` lê
 * `subarray.orientation.tiltDeg` para a transposição. Subarranjos com tracker
 * são deixados intactos de propósito — a inclinação deles é resolvida hora a
 * hora pelo algoritmo de rastreamento, e sobrescrevê-la não teria sentido
 * físico.
 */
export function applyPlantSensitivityValue(
  plant: PlantConfiguration | undefined,
  parameter: SensitivityParameter,
  value: number,
): PlantConfiguration | undefined {
  if (!plant || !isSceneSensitivityParameter(parameter)) return plant;
  return {
    ...plant,
    subarrays: plant.subarrays.map((subarray) =>
      subarray.orientation.kind === "fixed"
        ? {
            ...subarray,
            orientation:
              parameter === "scene.tiltDeg"
                ? { ...subarray.orientation, tiltDeg: normalizedTilt(value) }
                : {
                    ...subarray.orientation,
                    azimuthDeg: normalizedAzimuth(value),
                  },
          }
        : subarray,
    ),
  };
}

export function applySensitivityValue(
  configuration: SimulationConfiguration,
  parameter: SensitivityParameter,
  value: number,
): SimulationConfiguration {
  const result: SimulationConfiguration = {
    ...configuration,
    soilingMonthlyPercent: [...configuration.soilingMonthlyPercent],
    horizonProfile: configuration.horizonProfile.map((point) => ({ ...point })),
    consumptionProfile:
      configuration.consumptionProfile.kind === "zero"
        ? { kind: "zero" }
        : { ...configuration.consumptionProfile, monthlyKwh: [...configuration.consumptionProfile.monthlyKwh] },
  };
  switch (parameter) {
    case "soiling": result.soilingMonthlyPercent = Array.from({ length: 12 }, () => value); break;
    case "mismatch": result.mismatchPercent = value; break;
    case "availability": result.availabilityLossPercent = value; break;
    case "dc-wiring": result.dcWiringLossPercentAtStc = value; break;
    case "ac-wiring": result.acWiringLossPercentAtNominal = value; break;
    case "albedo": result.albedo = value; break;
    case "iam-b0": result.iamB0 = value; break;
    case "thermal-u0": result.thermalU0Wm2K = value; break;
    case "grid-limit": result.gridPowerLimitKw = value; break;
    case "battery-capacity": result.batteryCapacityKwh = value; break;
    case "battery-power":
      result.batteryMaxChargeKw = value;
      result.batteryMaxDischargeKw = value;
      break;
    case "peak-threshold": result.peakShavingThresholdKw = value; break;
    // Aplicada por `applySceneSensitivityValue`, não aqui.
    case "scene.tiltDeg":
    case "scene.azimuthDeg": break;
  }
  return result;
}

export function sensitivityValues(definition: SensitivityDefinition) {
  const steps = Math.max(2, Math.min(15, Math.round(definition.steps)));
  return Array.from({ length: steps }, (_, index) =>
    definition.minimum + ((definition.maximum - definition.minimum) * index) / (steps - 1),
  );
}

export function runSensitivityBatch(
  dataset: ClimateDataset,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  definition: SensitivityDefinition,
  calibrationReference?: MonthlyReferenceDataset,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): SensitivityBatchResult {
  const normalized = normalizeSimulationConfiguration(configuration, dataset.latitude);
  const baselineResult = runHourlySimulation(
    dataset,
    electrical,
    normalized,
    scene,
    plant,
    moduleLayouts,
  );
  const values = sensitivityValues(definition);
  const scenarios = values.map((value, index) => {
    const result = runHourlySimulation(
      dataset,
      electrical,
      applySensitivityValue(normalized, definition.parameter, value),
      scene,
      plant,
      moduleLayouts,
    );
    const comparison = calibrationReference ? compareMonthlyReference(result, calibrationReference) : null;
    return {
      index,
      value,
      annualEnergyKwh: result.annualEnergyKwh,
      performanceRatioPercent: result.performanceRatioPercent,
      specificYieldKwhKwp: result.specificYieldKwhKwp,
      deltaFromBaselinePercent:
        baselineResult.annualEnergyKwh !== 0
          ? ((result.annualEnergyKwh - baselineResult.annualEnergyKwh) / baselineResult.annualEnergyKwh) * 100
          : 0,
      calibrationNrmsePercent: comparison?.energy.normalizedRmsePercent ?? null,
      inputFingerprint: result.inputFingerprint,
    };
  });
  const calibrated = scenarios
    .filter((scenario) => scenario.calibrationNrmsePercent !== null)
    .sort((a, b) => (a.calibrationNrmsePercent ?? Infinity) - (b.calibrationNrmsePercent ?? Infinity))[0];
  return {
    modelVersion: ENGINEERING_LAB_VERSION,
    parameter: definition.parameter,
    baselineValue: sensitivityBaselineValue(normalized, definition.parameter),
    baselineEnergyKwh: baselineResult.annualEnergyKwh,
    scenarios,
    bestCalibrationValue: calibrated?.value ?? null,
    bestCalibrationNrmsePercent: calibrated?.calibrationNrmsePercent ?? null,
    completedAt: new Date().toISOString(),
    climateChecksum: dataset.checksum,
  };
}

function parametricCombinations(
  definitions: SensitivityDefinition[],
  maximumScenarios: number,
) {
  const unique = new Set<SensitivityParameter>();
  for (const definition of definitions) {
    if (unique.has(definition.parameter)) {
      throw new Error(`O parâmetro ${definition.parameter} foi repetido na otimização.`);
    }
    unique.add(definition.parameter);
  }
  if (definitions.length < 2 || definitions.length > 4) {
    throw new Error("A otimização aceita entre 2 e 4 parâmetros independentes.");
  }
  let combinations: Array<Partial<Record<SensitivityParameter, number>>> = [{}];
  for (const definition of definitions) {
    const values = sensitivityValues(definition);
    combinations = combinations.flatMap((combination) =>
      values.map((value) => ({ ...combination, [definition.parameter]: value })),
    );
    if (combinations.length > maximumScenarios) {
      throw new Error(
        `A grade produziria ${combinations.length} cenários; reduza os passos para no máximo ${maximumScenarios}.`,
      );
    }
  }
  return combinations;
}

export function runParametricOptimization(
  dataset: ClimateDataset,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  definition: ParametricOptimizationDefinition,
  reference?: HourlyReferenceDataset,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): ParametricOptimizationResult {
  const maximumScenarios = Math.max(
    4,
    Math.min(64, Math.round(definition.maximumScenarios ?? 36)),
  );
  const combinations = parametricCombinations(
    definition.dimensions,
    maximumScenarios,
  );
  const normalized = normalizeSimulationConfiguration(
    configuration,
    dataset.latitude,
  );
  const scenarios = combinations.map((values, index) => {
    const adjusted = Object.entries(values).reduce(
      (current, [parameter, value]) =>
        applySensitivityValue(
          current,
          parameter as SensitivityParameter,
          value,
        ),
      normalized,
    );
    // A grade pode varrer geometria junto com as perdas. Orientação não vive
    // em `SimulationConfiguration`, então a cena é ajustada em paralelo e cada
    // combinação roda a simulação COMPLETA — sombra próxima, horizonte, IAM,
    // clipping, bateria e economia. É a diferença para `optimizeOrientation`,
    // que varre a mesma geometria enxergando só a irradiação incidente.
    const adjustedScene = Object.entries(values).reduce<
      NearShadingSceneConfiguration | undefined
    >(
      (current, [parameter, value]) =>
        applySceneSensitivityValue(
          current,
          parameter as SensitivityParameter,
          value,
        ),
      scene,
    );
    // A transposição lê a orientação daqui, não da cena.
    const adjustedPlant = Object.entries(values).reduce<
      PlantConfiguration | undefined
    >(
      (current, [parameter, value]) =>
        applyPlantSensitivityValue(
          current,
          parameter as SensitivityParameter,
          value,
        ),
      plant,
    );
    const result = runHourlySimulation(
      dataset,
      electrical,
      adjusted,
      adjustedScene,
      adjustedPlant,
      moduleLayouts,
      reference ? { includeHourlyTrace: true } : undefined,
    );
    let calibrationNrmsePercent: number | null = null;
    let validationNrmsePercent: number | null = null;
    if (reference && result.hourlyTrace) {
      const comparison = compareHourlyReference(
        result.hourlyTrace,
        result.inputFingerprint,
        reference,
      );
      const primary = comparison.stages.find(
        (stage) => stage.stage === comparison.primaryStage,
      );
      calibrationNrmsePercent =
        primary?.calibrationPartition?.normalizedRmsePercent ?? null;
      validationNrmsePercent =
        primary?.validationPartition?.normalizedRmsePercent ?? null;
    }
    
    let npv: number | undefined = undefined;
    let lcoe: number | undefined = undefined;
    let objValue = validationNrmsePercent ?? -result.annualEnergyKwh;

    if (definition.economics) {
      // Potência real do equipamento escolhido. Antes eram 600 W por módulo e
      // 50 kW por inversor chumbados, o que dava VPL de um sistema de tamanho
      // inventado: um projeto com módulo de 450 W aparecia 33 % maior do que é.
      const moduleSpec = resolveModule(electrical);
      const inverterSpec = resolveInverter(electrical);
      const systemKwp =
        (electrical.modulesPerString * electrical.totalStrings * moduleSpec.pmaxW) / 1000;
      const inverterKw = electrical.inverterCount * inverterSpec.nominalAcKw;

      // O passo entre fileiras não é dimensão de sensibilidade — `scene` não
      // faz parte de `SimulationConfiguration` —, então vem da cena quando ela
      // existe e cai no padrão quando não.
      const pitch = scene?.pvField?.rowPitchM ?? 5;
      const landSqm = (electrical.modulesPerString * electrical.totalStrings) * 2.5 * (pitch / 2);

      const eco = calculateEconomics(definition.economics, systemKwp, inverterKw, landSqm, result.annualEnergyKwh);
      npv = eco.npv;
      lcoe = eco.lcoe;
      objValue = -npv; // smaller is better in the sorter, so we negate NPV
    }

    return {
      index,
      values,
      annualEnergyKwh: result.annualEnergyKwh,
      performanceRatioPercent: result.performanceRatioPercent,
      specificYieldKwhKwp: result.specificYieldKwhKwp,
      calibrationNrmsePercent,
      validationNrmsePercent,
      objectiveValue: objValue,
      npv,
      lcoe,
      inputFingerprint: result.inputFingerprint,
    } satisfies ParametricOptimizationScenario;
  });
  const best = [...scenarios].sort((first, second) =>
    first.objectiveValue - second.objectiveValue || first.index - second.index,
  )[0];
  return {
    modelVersion: ENGINEERING_LAB_VERSION,
    objective: definition.economics ? "npv" : reference ? "validation-nrmse" : "annual-energy",
    dimensions: definition.dimensions.map((dimension) => ({ ...dimension })),
    scenarios,
    bestScenarioIndex: best.index,
    climateChecksum: dataset.checksum,
    referenceChecksum: reference?.checksum ?? null,
    completedAt: new Date().toISOString(),
    warnings: reference
      ? [
          "O cenário é classificado pelo nRMSE dos 30% finais da série. Os 70% iniciais servem somente para diagnóstico de calibração.",
          "O melhor cenário é uma recomendação de auditoria e nunca altera o projeto automaticamente.",
        ]
      : [
          "Sem referência horária, a grade maximiza energia e não representa calibração nem ótimo econômico.",
        ],
  };
}

export function runMultiYearPhysicalSimulation(
  datasets: ClimateDataset[],
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  options: {
    years: number;
    annualDegradationPercent: number;
    annualMismatchGrowthPercent: number;
  },
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): MultiYearSimulationResult {
  if (!datasets.length) throw new Error("Forneça ao menos uma série climática anual.");
  const years = Math.max(1, Math.min(30, Math.round(options.years)));
  const annualDegradationPercent = Math.max(0, Math.min(10, options.annualDegradationPercent));
  const annualMismatchGrowthPercent = Math.max(0, Math.min(5, options.annualMismatchGrowthPercent));
  const base = normalizeSimulationConfiguration(configuration, datasets[0].latitude);
  const rows: MultiYearResultRow[] = [];
  let batteryStateOfHealthPercent = base.batteryInitialStateOfHealthPercent;
  for (let yearIndex = 0; yearIndex < years; yearIndex += 1) {
    const dataset = datasets[yearIndex % datasets.length];
    const remainingFactor = Math.pow(1 - annualDegradationPercent / 100, yearIndex);
    const cumulativeDegradationPercent = (1 - remainingFactor) * 100;
    const adjusted: SimulationConfiguration = {
      ...base,
      moduleQualityLossPercent: Math.min(99, base.moduleQualityLossPercent + cumulativeDegradationPercent),
      mismatchPercent: Math.min(99, base.mismatchPercent + annualMismatchGrowthPercent * yearIndex),
      batteryInitialStateOfHealthPercent: batteryStateOfHealthPercent,
      soilingMonthlyPercent: [...base.soilingMonthlyPercent],
      horizonProfile: base.horizonProfile.map((point) => ({ ...point })),
    };
    const result = runHourlySimulation(
      dataset,
      electrical,
      adjusted,
      scene,
      plant,
      moduleLayouts,
    );
    rows.push({
      yearIndex: yearIndex + 1,
      calendarYear: dataset.year ?? null,
      cumulativeDegradationPercent,
      mismatchPercent: adjusted.mismatchPercent,
      annualEnergyKwh: result.annualEnergyKwh,
      annualEnergyMwh: result.annualEnergyMwh,
      performanceRatioPercent: result.performanceRatioPercent,
      specificYieldKwhKwp: result.specificYieldKwhKwp,
      batteryStateOfHealthPercent: result.batteryStateOfHealthPercent,
      batteryEquivalentFullCycles: result.annualBatteryEquivalentFullCycles,
      batteryUsableCapacityKwh: result.batteryUsableWindowKwh,
    });
    // Agora o dano cíclico já vem computado pela Curva de Wöhler diária.
    // O dano é retornado como fração da vida útil perdida.
    const fatigueFraction = result.annualBatteryElectrochemicalFatigue || 0;
    const capacityDropWindow = 100 - base.batteryEndOfLifeCapacityPercent;
    const cycleFadePercent = fatigueFraction * capacityDropWindow;
    batteryStateOfHealthPercent = Math.max(
      0,
      batteryStateOfHealthPercent -
        base.batteryCalendarDegradationPercentPerYear -
        cycleFadePercent,
    );
  }
  return {
    modelVersion: ENGINEERING_LAB_VERSION,
    years,
    annualDegradationPercent,
    annualMismatchGrowthPercent,
    climateMode: datasets.length === 1 ? "repeated-current-dataset" : "individual-datasets",
    climateChecksums: datasets.map((dataset) => dataset.checksum),
    rows,
    lifetimeEnergyMwh: rows.reduce((sum, row) => sum + row.annualEnergyMwh, 0),
    firstYearEnergyMwh: rows[0].annualEnergyMwh,
    lastYearEnergyMwh: rows[rows.length - 1].annualEnergyMwh,
    completedAt: new Date().toISOString(),
    warnings: [
      datasets.length === 1
        ? "A mesma série horária foi repetida em todos os anos; a degradação é física no pipeline, mas não representa variabilidade interanual do clima."
        : "As séries anuais são aplicadas ciclicamente quando o horizonte excede o número de datasets fornecidos.",
      "Degradação é aplicada antes do inversor, de modo que clipping, MPPT, bateria e perdas de planta são recalculados a cada ano.",
      ...(base.batteryCapacityKwh > 0
        ? [
            "A capacidade da bateria envelhece por degradação de calendário e ciclos completos equivalentes; reposições não são inseridas automaticamente.",
          ]
        : []),
    ],
  };
}

function empiricalQuantile(values: number[], probability: number) {
  if (!values.length) return 0;
  const ordered = [...values].sort((left, right) => left - right);
  if (ordered.length === 1) return ordered[0];
  const position = Math.min(1, Math.max(0, probability)) * (ordered.length - 1);
  const lowerIndex = Math.floor(position);
  const upperIndex = Math.ceil(position);
  const weight = position - lowerIndex;
  return ordered[lowerIndex] * (1 - weight) + ordered[upperIndex] * weight;
}

export function summarizeClimatePxxSamples(
  samples: ClimatePxxAnnualSample[],
  excludedDatasets: ClimatePxxExcludedDataset[] = [],
  reference: {
    climateChecksum?: string;
    simulationInputFingerprint?: string;
    completedAt?: string;
  } = {},
): ClimatePxxResult {
  const orderedSamples = [...samples].sort(
    (left, right) =>
      (left.calendarYear ?? Number.MAX_SAFE_INTEGER) -
        (right.calendarYear ?? Number.MAX_SAFE_INTEGER) ||
      left.datasetChecksum.localeCompare(right.datasetChecksum),
  );
  const energies = orderedSamples
    .map((sample) => sample.annualEnergyKwh)
    .filter((energy) => Number.isFinite(energy) && energy >= 0);
  const mean = energies.length
    ? energies.reduce((sum, energy) => sum + energy, 0) / energies.length
    : 0;
  const sampleVariance =
    energies.length > 1
      ? energies.reduce((sum, energy) => sum + (energy - mean) ** 2, 0) /
        (energies.length - 1)
      : 0;
  const sampleStandardDeviationKwh = Math.sqrt(Math.max(0, sampleVariance));
  const interannualVariabilityPercent =
    mean > 0 ? (sampleStandardDeviationKwh / mean) * 100 : 0;
  const yearsAreTraceable = orderedSamples.every(
    (sample) => Number.isInteger(sample.calendarYear) && sample.calendarYear! > 0,
  );
  const evidenceLevel: ClimatePxxEvidenceLevel =
    energies.length < 2
      ? "insufficient"
      : energies.length >= 15 && yearsAreTraceable
        ? "long-term-record"
        : "indicative";
  const canonicalEvidence = {
    modelVersion: CLIMATE_PXX_MODEL_VERSION,
    method: "empirical-annual-energy",
    referenceClimateChecksum: reference.climateChecksum ?? "",
    referenceSimulationInputFingerprint:
      reference.simulationInputFingerprint ?? "",
    samples: orderedSamples.map((sample) => ({
      datasetChecksum: sample.datasetChecksum,
      calendarYear: sample.calendarYear,
      annualGhiKwhM2: sample.annualGhiKwhM2,
      annualEnergyKwh: sample.annualEnergyKwh,
      simulationInputFingerprint: sample.simulationInputFingerprint,
    })),
    excludedDatasets: [...excludedDatasets]
      .map((entry) => ({
        datasetChecksum: entry.datasetChecksum,
        calendarYear: entry.calendarYear,
        reason: entry.reason,
      }))
      .sort(
        (left, right) =>
          left.datasetChecksum.localeCompare(right.datasetChecksum) ||
          left.reason.localeCompare(right.reason),
      ),
  };
  const warnings = [
    ...(energies.length < 2
      ? [
          "São necessários ao menos dois anos climáticos independentes para estimar variabilidade interanual.",
        ]
      : energies.length < 15
        ? [
            `A distribuição contém ${energies.length} anos; o resultado é indicativo. Para P90 de longo prazo, use ao menos 15 anos completos e rastreáveis.`,
          ]
        : []),
    ...(!yearsAreTraceable && energies.length > 0
      ? [
          "Um ou mais arquivos não declaram o ano civil; a distribuição pode ser calculada, mas não recebe nível de evidência de longo prazo.",
        ]
      : []),
    ...(excludedDatasets.length
      ? [
          `${excludedDatasets.length} série(s) foram excluídas antes da distribuição; consulte os motivos por arquivo.`,
        ]
      : []),
    "Os percentis empíricos são anuais. Eles não devem ser usados para escalar uniformemente uma série horária ou mensal.",
  ];
  return {
    modelVersion: CLIMATE_PXX_MODEL_VERSION,
    method: "empirical-annual-energy",
    evidenceLevel,
    minimumYearsForLongTermRecord: 15,
    sampleCount: energies.length,
    source: orderedSamples[0]?.source ?? null,
    meanAnnualEnergyKwh: mean,
    medianAnnualEnergyKwh: empiricalQuantile(energies, 0.5),
    sampleStandardDeviationKwh,
    interannualVariabilityPercent,
    weatherOnlyP50EnergyKwh: empiricalQuantile(energies, 0.5),
    weatherOnlyP75EnergyKwh: empiricalQuantile(energies, 0.25),
    weatherOnlyP90EnergyKwh: empiricalQuantile(energies, 0.1),
    annualEnergySamplesKwh: [...energies].sort((left, right) => left - right),
    samples: orderedSamples,
    excludedDatasets: [...excludedDatasets],
    referenceClimateChecksum: reference.climateChecksum ?? "",
    referenceSimulationInputFingerprint:
      reference.simulationInputFingerprint ?? "",
    evidenceFingerprint: `climate-pxx-${simpleChecksum(JSON.stringify(canonicalEvidence)).replace("fnv1a-", "")}`,
    completedAt: reference.completedAt ?? new Date().toISOString(),
    warnings,
  };
}

function climatePxxStaticExclusionReason(
  dataset: ClimateDataset,
  reference: ClimateDataset,
  acceptedChecksums: Set<string>,
  acceptedYears: Set<number>,
) {
  if (["demo", "synthetic-monthly", "tmy"].includes(dataset.source)) {
    return "A série é demonstrativa, sintética ou TMY; não representa um ano histórico independente.";
  }
  if (acceptedChecksums.has(dataset.checksum)) {
    return "Checksum duplicado; o mesmo ano não pode ter peso adicional na distribuição.";
  }
  if (dataset.source !== reference.source) {
    return `Fonte ${dataset.source} incompatível com a fonte de referência ${reference.source}; fontes diferentes medem viés, não variabilidade interanual.`;
  }
  if (
    Math.abs(dataset.latitude - reference.latitude) > 0.02 ||
    Math.abs(dataset.longitude - reference.longitude) > 0.02 ||
    Math.abs(dataset.timeZone - reference.timeZone) > 1e-9
  ) {
    return "Localização ou fuso incompatível com a série climática de referência.";
  }
  if ((dataset.timeStandard ?? "civil") !== (reference.timeStandard ?? "civil")) {
    return "Padrão temporal incompatível com a série climática de referência.";
  }
  if (Number.isInteger(dataset.year) && acceptedYears.has(dataset.year!)) {
    return `O ano civil ${dataset.year} já está representado na distribuição.`;
  }
  return null;
}

export function runClimatePxxSimulation(
  referenceDataset: ClimateDataset,
  annualDatasets: ClimateDataset[],
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): ClimatePxxResult {
  const candidates = [referenceDataset, ...annualDatasets];
  const eligibleReference = candidates.find(
    (dataset) => !["demo", "synthetic-monthly", "tmy"].includes(dataset.source),
  );
  const referenceSimulationFingerprint = simulationInputFingerprint(
    referenceDataset,
    electrical,
    configuration,
    scene,
    plant,
    moduleLayouts,
  );
  if (!eligibleReference) {
    return summarizeClimatePxxSamples(
      [],
      candidates.map((dataset) => ({
        datasetChecksum: dataset.checksum,
        label: dataset.label,
        calendarYear: dataset.year ?? null,
        reason:
          "A série é demonstrativa, sintética ou TMY; forneça anos históricos independentes.",
      })),
      {
        climateChecksum: referenceDataset.checksum,
        simulationInputFingerprint: referenceSimulationFingerprint,
      },
    );
  }
  const acceptedChecksums = new Set<string>();
  const acceptedYears = new Set<number>();
  const samples: ClimatePxxAnnualSample[] = [];
  const excludedDatasets: ClimatePxxExcludedDataset[] = [];
  for (const dataset of candidates) {
    const reason = climatePxxStaticExclusionReason(
      dataset,
      eligibleReference,
      acceptedChecksums,
      acceptedYears,
    );
    if (reason) {
      excludedDatasets.push({
        datasetChecksum: dataset.checksum,
        label: dataset.label,
        calendarYear: dataset.year ?? null,
        reason,
      });
      continue;
    }
    try {
      const result = runHourlySimulation(
        dataset,
        electrical,
        configuration,
        scene,
        plant,
        moduleLayouts,
      );
      samples.push({
        datasetChecksum: dataset.checksum,
        label: dataset.label,
        source: dataset.source,
        calendarYear: dataset.year ?? null,
        annualGhiKwhM2: result.annualGhiKwhM2,
        annualEnergyKwh: result.annualEnergyKwh,
        annualEnergyMwh: result.annualEnergyMwh,
        performanceRatioPercent: result.performanceRatioPercent,
        specificYieldKwhKwp: result.specificYieldKwhKwp,
        simulationInputFingerprint: result.inputFingerprint,
      });
      acceptedChecksums.add(dataset.checksum);
      if (Number.isInteger(dataset.year)) acceptedYears.add(dataset.year!);
    } catch (error) {
      excludedDatasets.push({
        datasetChecksum: dataset.checksum,
        label: dataset.label,
        calendarYear: dataset.year ?? null,
        reason:
          error instanceof Error
            ? `A simulação anual foi recusada: ${error.message}`
            : "A simulação anual foi recusada por erro desconhecido.",
      });
    }
  }
  return summarizeClimatePxxSamples(samples, excludedDatasets, {
    climateChecksum: referenceDataset.checksum,
    simulationInputFingerprint: referenceSimulationFingerprint,
  });
}
