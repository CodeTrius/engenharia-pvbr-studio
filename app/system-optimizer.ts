import {
  calculateElectricalDesign,
  type ElectricalConfiguration,
} from "./electrical.ts";
import {
  calculateEconomicFeasibility,
  getCapexTotal,
  type EconomicConfiguration,
  type EconomicResult,
} from "./economic.ts";
import {
  optimizeOrientation,
  type OrientationGridPoint,
} from "./orientation-optimizer.ts";
import {
  runHourlySimulation,
  type ClimateDataset,
  type SimulationConfiguration,
  type SimulationResult,
} from "./simulation.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import type {
  PlantConfiguration,
  PvSubarrayConfiguration,
} from "./plant.ts";
import type { ModuleLayoutConfiguration } from "./module-layout.ts";
import {
  areaViolationMessage,
  assessSystemArea,
  type SystemAreaAssessment,
  type SystemAreaConstraint,
} from "./system-area.ts";
import {
  batteryUnitCostAvailable,
  calculateIncrementalCapex,
  fieldSizeUnitCostsAvailable,
  inverterUnitCostAvailable,
  validateSystemOptimizationUnitCosts,
  type SystemEquipmentQuantities,
  type SystemIncrementalCapexAssessment,
  type SystemOptimizationUnitCosts,
} from "./system-costs.ts";

export const SYSTEM_OPTIMIZER_VERSION =
  "PVBR Advanced System Optimizer 0.4";

export type SystemOptimizationObjective =
  | "annual-energy"
  | "performance-ratio"
  | "npv"
  | "lcoe";

export type SystemOptimizationDimension =
  | "field-size"
  | "orientation"
  | "dc-ac-ratio"
  | "grid-limit"
  | "battery";

export type SystemOptimizationStrategy = "coordinated" | "global";

export type SystemOptimizationSearch = {
  fieldSize: boolean;
  orientation: boolean;
  dcAcRatio: boolean;
  gridLimit: boolean;
  battery: boolean;
};

export type SystemOptimizationOptions = {
  objective?: SystemOptimizationObjective;
  search?: Partial<SystemOptimizationSearch>;
  /** Estratégia rápida coordenada ou combinação global limitada. */
  searchStrategy?: SystemOptimizationStrategy;
  /** Uma passagem é rápida; duas revisitam as dimensões após o primeiro ótimo. */
  maxIterations?: 1 | 2;
  /** Quantas orientações do pré-filtro solar chegam ao motor horário. */
  orientationCandidateCount?: number;
  /** Máximo de candidatos físicos da busca global, incluindo a configuração atual. */
  globalCandidateBudget?: number;
  /**
   * Orçamento geométrico temporário da busca. Não é persistido no projeto.
   * Quando presente, todo candidato precisa caber na área útil resultante.
   */
  areaConstraint?: SystemAreaConstraint;
  /**
   * Preços marginais temporários. Ajustam o CAPEX salvo somente pela diferença
   * de equipamento entre o cenário e a configuração atual.
   */
  unitCosts?: SystemOptimizationUnitCosts;
};

export type SystemOptimizationInput = {
  dataset: ClimateDataset;
  electricalConfiguration: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  sceneConfiguration?: NearShadingSceneConfiguration;
  plantConfiguration: PlantConfiguration;
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>;
  economicConfiguration?: EconomicConfiguration;
};

export type SystemOptimizationEconomics = Pick<
  EconomicResult,
  "npv" | "irrPercent" | "paybackYears" | "lcoe" | "totalCapex"
> & {
  capexAdjustment: SystemIncrementalCapexAssessment | null;
};

export type SystemOptimizationScenario = {
  id: string;
  rank: number;
  label: string;
  isBaseline: boolean;
  changes: string[];
  objectiveValue: number;
  annualEnergyKwh: number;
  performanceRatioPercent: number;
  specificYieldKwhKwp: number;
  annualNetGridEnergyKwh: number;
  annualExportEnergyKwh: number;
  annualSelfConsumptionKwh: number;
  clippingLossKwh: number;
  gridLimitLossKwh: number;
  nearShadingLossKwh: number;
  batteryEquivalentFullCycles: number;
  dcPowerKw: number;
  acPowerKw: number;
  dcAcRatio: number;
  inverterCount: number;
  gridPowerLimitKw: number;
  batteryCapacityKwh: number;
  moduleCount: number;
  occupiedAreaM2: number;
  usableAreaM2: number | null;
  areaUtilizationPercent: number | null;
  areaFeasible: boolean;
  tiltDeg: number | null;
  azimuthDeg: number | null;
  economics: SystemOptimizationEconomics | null;
  deltaObjectiveFromBaseline: number;
  deltaEnergyFromBaselineKwh: number;
};

export type SystemOptimizationRecommendedInputs = {
  electricalConfiguration: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  sceneConfiguration: NearShadingSceneConfiguration;
  plantConfiguration: PlantConfiguration;
};

export type DiscardedSystemOptimizationScenario = {
  label: string;
  reason: string;
};

export type SystemOptimizationResult = {
  version: typeof SYSTEM_OPTIMIZER_VERSION;
  objective: SystemOptimizationObjective;
  objectiveDirection: "maximize" | "minimize";
  searchStrategy: SystemOptimizationStrategy;
  search: SystemOptimizationSearch;
  areaConstraint: SystemAreaConstraint | null;
  unitCosts: SystemOptimizationUnitCosts | null;
  iterations: number;
  evaluatedScenarioCount: number;
  searchSpaceSize: number | null;
  candidateBudget: number | null;
  searchSpaceTruncated: boolean;
  scenarios: SystemOptimizationScenario[];
  baseline: SystemOptimizationScenario;
  optimum: SystemOptimizationScenario;
  recommendedInputs: SystemOptimizationRecommendedInputs;
  discardedScenarios: DiscardedSystemOptimizationScenario[];
  warnings: string[];
};

export type SystemOptimizationError = {
  code:
    | "economic-objective-unavailable"
    | "invalid-unit-costs"
    | "invalid-area-constraint"
    | "baseline-invalid"
    | "no-valid-scenario";
  message: string;
};

export type SystemOptimizationProgress = {
  completedScenarios: number;
  totalScenarios?: number;
  label: string;
};

type Candidate = {
  electricalConfiguration: ElectricalConfiguration;
  configuration: SimulationConfiguration;
  sceneConfiguration?: NearShadingSceneConfiguration;
  plantConfiguration: PlantConfiguration;
  changes: Partial<Record<SystemOptimizationDimension, string>>;
};

type EvaluatedCandidate = {
  candidate: Candidate;
  result: SimulationResult;
  area: SystemAreaAssessment;
  economics: SystemOptimizationEconomics | null;
  objectiveValue: number;
  scenario: Omit<
    SystemOptimizationScenario,
    "rank" | "deltaObjectiveFromBaseline" | "deltaEnergyFromBaselineKwh"
  >;
};

type CandidateDimension = {
  id: SystemOptimizationDimension;
  variants: (candidate: Candidate) => Candidate[];
};

type GlobalCandidateSelection = {
  candidates: Candidate[];
  searchSpaceSize: number;
  candidateBudget: number;
  truncated: boolean;
};

const DEFAULT_SEARCH: SystemOptimizationSearch = {
  fieldSize: false,
  orientation: true,
  dcAcRatio: true,
  gridLimit: false,
  battery: false,
};

const DEFAULT_GLOBAL_CANDIDATE_BUDGET = 48;
const MIN_GLOBAL_CANDIDATE_BUDGET = 4;
const MAX_GLOBAL_CANDIDATE_BUDGET = 128;

function round(value: number, digits = 6) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function lossEnergy(result: SimulationResult, id: string) {
  return result.losses.find((loss) => loss.id === id)?.energyKwh ?? 0;
}

function scenarioLabel(changes: Candidate["changes"]) {
  const labels = Object.values(changes).filter(
    (label): label is string => Boolean(label),
  );
  return labels.length ? labels.join(" · ") : "Configuração atual";
}

function candidateKey(candidate: Candidate) {
  return JSON.stringify({
    configuration: candidate.configuration,
    electrical: candidate.electricalConfiguration,
    plant: candidate.plantConfiguration,
  });
}

function uniqueCandidates(candidates: Candidate[]) {
  const unique = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const key = candidateKey(candidate);
    if (!unique.has(key)) unique.set(key, candidate);
  }
  return [...unique.values()];
}

function buildGlobalCandidateSpace(
  baseline: Candidate,
  dimensions: CandidateDimension[],
) {
  let candidates = [baseline];
  for (const dimension of dimensions) {
    candidates = uniqueCandidates(
      candidates.flatMap((candidate) => [
        candidate,
        ...dimension.variants(candidate),
      ]),
    );
  }
  return candidates;
}

function stableCandidateHash(candidate: Candidate) {
  const value = candidateKey(candidate);
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return hash >>> 0;
}

function candidateDimensionSignature(candidate: Candidate) {
  return Object.keys(candidate.changes).sort().join("+");
}

function normalizeGlobalCandidateBudget(value: number | undefined) {
  const requested = Number.isFinite(value)
    ? Math.round(value as number)
    : DEFAULT_GLOBAL_CANDIDATE_BUDGET;
  return Math.max(
    MIN_GLOBAL_CANDIDATE_BUDGET,
    Math.min(MAX_GLOBAL_CANDIDATE_BUDGET, requested),
  );
}

function selectGlobalCandidates(
  candidates: Candidate[],
  baseline: Candidate,
  requestedBudget: number | undefined,
): GlobalCandidateSelection {
  const unique = uniqueCandidates(candidates);
  const candidateBudget = normalizeGlobalCandidateBudget(requestedBudget);
  if (unique.length <= candidateBudget) {
    return {
      candidates: unique,
      searchSpaceSize: unique.length,
      candidateBudget,
      truncated: false,
    };
  }

  const baselineKey = candidateKey(baseline);
  const selected = [
    unique.find((candidate) => candidateKey(candidate) === baselineKey) ??
      baseline,
  ];
  const groups = new Map<string, Candidate[]>();
  for (const candidate of unique) {
    if (candidateKey(candidate) === baselineKey) continue;
    const signature = candidateDimensionSignature(candidate);
    const group = groups.get(signature) ?? [];
    group.push(candidate);
    groups.set(signature, group);
  }
  const orderedGroups = [...groups.entries()]
    .map(([signature, entries]) => ({
      signature,
      depth: signature ? signature.split("+").length : 0,
      entries: entries.sort((left, right) => {
        const hashDelta = stableCandidateHash(left) - stableCandidateHash(right);
        return hashDelta || candidateKey(left).localeCompare(candidateKey(right));
      }),
      cursor: 0,
    }))
    .sort(
      (left, right) =>
        left.depth - right.depth ||
        left.signature.localeCompare(right.signature),
    );

  while (selected.length < candidateBudget) {
    let added = false;
    for (const group of orderedGroups) {
      const candidate = group.entries[group.cursor];
      if (!candidate) continue;
      selected.push(candidate);
      group.cursor += 1;
      added = true;
      if (selected.length >= candidateBudget) break;
    }
    if (!added) break;
  }

  return {
    candidates: selected,
    searchSpaceSize: unique.length,
    candidateBudget,
    truncated: true,
  };
}

function plantPower(plant: PlantConfiguration) {
  return plant.subarrays.reduce(
    (total, subarray) => {
      const electrical = calculateElectricalDesign(subarray.electrical);
      total.dcPowerKw += electrical.dcPowerKw;
      total.acPowerKw += electrical.acPowerKw;
      total.inverterCount += subarray.electrical.inverterCount;
      total.moduleCount += electrical.totalModules;
      return total;
    },
    { dcPowerKw: 0, acPowerKw: 0, inverterCount: 0, moduleCount: 0 },
  );
}

function fixedOrientation(plant: PlantConfiguration) {
  if (plant.subarrays.length !== 1) return null;
  const subarray = plant.subarrays[0];
  if (
    subarray.orientation.kind !== "fixed" ||
    subarray.sharedOrientations?.length
  ) {
    return null;
  }
  return subarray.orientation;
}

function economicsFor(
  configuration: EconomicConfiguration | undefined,
  simulation: SimulationResult,
  systemCapacityKwp: number,
  incrementalPricing?: {
    unitCosts: SystemOptimizationUnitCosts;
    baseline: SystemEquipmentQuantities;
    scenario: SystemEquipmentQuantities;
  },
): SystemOptimizationEconomics | null {
  if (!configuration) return null;
  const capexAdjustment = incrementalPricing
    ? calculateIncrementalCapex({
        baseCapex: getCapexTotal(configuration),
        baseline: incrementalPricing.baseline,
        scenario: incrementalPricing.scenario,
        unitCosts: incrementalPricing.unitCosts,
      })
    : null;
  const scenarioConfiguration = capexAdjustment
    ? {
        ...configuration,
        capexTotal: capexAdjustment.adjustedCapex,
      }
    : configuration;
  const firstYearPeakKwh = simulation.monthly.reduce(
    (sum, month) => sum + (month.energyPeakKwh ?? 0),
    0,
  );
  const firstYearOffPeakKwh = simulation.monthly.reduce(
    (sum, month) => sum + (month.energyOffPeakKwh ?? 0),
    0,
  );
  const result = calculateEconomicFeasibility(
    scenarioConfiguration,
    simulation.annualEnergyKwh,
    firstYearPeakKwh,
    firstYearOffPeakKwh,
    simulation.annualExportEnergyKwh,
    simulation.annualSelfConsumptionKwh,
    {
      systemCapacityKwp,
      batteryCapacityKwh: simulation.configuration.batteryCapacityKwh,
      monthlyExportedEnergyKwh: simulation.monthly.map(
        (month) => month.exportKwh,
      ),
      monthlyExportedEnergyPeakKwh: simulation.monthly.map(
        (month) => month.exportPeakKwh ?? 0,
      ),
      monthlyExportedEnergyOffPeakKwh: simulation.monthly.map(
        (month) => month.exportOffPeakKwh ?? 0,
      ),
    },
  );
  return {
    npv: result.npv,
    irrPercent: result.irrPercent,
    paybackYears: result.paybackYears,
    lcoe: result.lcoe,
    totalCapex: result.totalCapex,
    capexAdjustment,
  };
}

function objectiveValue(
  objective: SystemOptimizationObjective,
  result: SimulationResult,
  economics: SystemOptimizationEconomics | null,
) {
  switch (objective) {
    case "performance-ratio":
      return result.performanceRatioPercent;
    case "npv":
      return economics?.npv ?? Number.NEGATIVE_INFINITY;
    case "lcoe":
      return economics?.lcoe ?? Number.POSITIVE_INFINITY;
    default:
      return result.annualEnergyKwh;
  }
}

function isBetter(
  left: EvaluatedCandidate,
  right: EvaluatedCandidate,
  objective: SystemOptimizationObjective,
) {
  if (left.scenario.areaFeasible !== right.scenario.areaFeasible) {
    return left.scenario.areaFeasible;
  }
  const delta = left.objectiveValue - right.objectiveValue;
  if (Math.abs(delta) > 1e-9) {
    return objective === "lcoe" ? delta < 0 : delta > 0;
  }
  const leftChanges = Object.keys(left.candidate.changes).length;
  const rightChanges = Object.keys(right.candidate.changes).length;
  if (leftChanges !== rightChanges) return leftChanges < rightChanges;
  return scenarioLabel(left.candidate.changes).localeCompare(
    scenarioLabel(right.candidate.changes),
  ) < 0;
}

function withDimensionChange(
  candidate: Candidate,
  dimension: SystemOptimizationDimension,
  label: string | null,
) {
  const changes = { ...candidate.changes };
  if (label) changes[dimension] = label;
  else delete changes[dimension];
  return changes;
}

function separatedOrientationCandidates(
  points: OrientationGridPoint[],
  currentTiltDeg: number,
  currentAzimuthDeg: number,
  limit: number,
) {
  const circularDifference = (left: number, right: number) => {
    const delta = Math.abs(left - right) % 360;
    return Math.min(delta, 360 - delta);
  };
  const selected: OrientationGridPoint[] = [];
  for (const point of [...points].sort(
    (left, right) => right.objectiveValue - left.objectiveValue,
  )) {
    const isCurrent =
      Math.abs(point.tiltDeg - currentTiltDeg) < 0.1 &&
      circularDifference(point.azimuthDeg, currentAzimuthDeg) < 0.1;
    if (isCurrent) continue;
    const sufficientlyDifferent = selected.every(
      (entry) =>
        Math.abs(entry.tiltDeg - point.tiltDeg) >= 4 ||
        circularDifference(entry.azimuthDeg, point.azimuthDeg) >= 8,
    );
    if (!sufficientlyDifferent) continue;
    selected.push(point);
    if (selected.length >= limit) break;
  }
  return selected;
}

function orientationVariants(
  input: SystemOptimizationInput,
  candidateCount: number,
) {
  const orientation = fixedOrientation(input.plantConfiguration);
  if (!orientation) return [];
  const sweep = optimizeOrientation(input.dataset, input.configuration, {
    current: {
      tiltDeg: orientation.tiltDeg,
      azimuthDeg: orientation.azimuthDeg,
    },
  });
  if (!sweep.result) return [];
  return separatedOrientationCandidates(
    sweep.result.grid,
    orientation.tiltDeg,
    orientation.azimuthDeg,
    candidateCount,
  );
}

function inverterCountVariants(plant: PlantConfiguration) {
  const baseline = plant.subarrays.map((field) =>
    Math.max(1, Math.round(field.electrical.inverterCount)),
  );
  const decreased = baseline.map((count) => Math.max(1, count - 1));
  const increased = baseline.map((count) => count + 1);
  const unique = new Map<string, number[]>();
  for (const counts of [baseline, decreased, increased]) {
    unique.set(counts.join(","), counts);
  }
  return [...unique.values()];
}

function gridLimitVariants(
  configuration: SimulationConfiguration,
  plant: PlantConfiguration,
) {
  const power = plantPower(plant);
  const reference =
    configuration.gridPowerLimitKw > 0
      ? configuration.gridPowerLimitKw
      : power.acPowerKw;
  return [0, reference * 0.8, reference, reference * 1.2]
    .map((value) => round(Math.max(0, value), 3))
    .filter((value, index, values) => values.indexOf(value) === index);
}

function batteryVariants(configuration: SimulationConfiguration) {
  if (configuration.batteryCapacityKwh <= 0) return [];
  return [0, 0.5, 1, 1.5].map((factor) => ({
    capacityKwh: round(configuration.batteryCapacityKwh * factor, 3),
    maxChargeKw: round(configuration.batteryMaxChargeKw * factor, 3),
    maxDischargeKw: round(configuration.batteryMaxDischargeKw * factor, 3),
  }));
}

function fieldSizeSearchAvailable(plant: PlantConfiguration) {
  return (
    plant.subarrays.length === 1 &&
    !(plant.subarrays[0].sharedOrientations?.length)
  );
}

function applyFieldStringCount(
  candidate: Candidate,
  stringCount: number,
  baselineStringCount: number,
): Candidate {
  if (!fieldSizeSearchAvailable(candidate.plantConfiguration)) return candidate;
  const current = candidate.plantConfiguration.subarrays[0];
  const nextStringCount = Math.max(1, Math.round(stringCount));
  const currentStringCount = Math.max(
    1,
    Math.round(current.electrical.totalStrings),
  );
  const inverterCount = Math.max(
    1,
    Math.round(
      current.electrical.inverterCount *
        (nextStringCount / currentStringCount),
    ),
  );
  const electrical: ElectricalConfiguration = {
    ...current.electrical,
    totalStrings: nextStringCount,
    inverterCount,
    mpptAllocations: undefined,
  };
  const subarray: PvSubarrayConfiguration = {
    ...current,
    electrical,
    orientation: {
      ...current.orientation,
      rows: {
        ...current.orientation.rows,
        rowCount: nextStringCount,
      },
    },
  };
  return {
    ...candidate,
    electricalConfiguration: {
      ...candidate.electricalConfiguration,
      totalStrings: nextStringCount,
      inverterCount,
      mpptAllocations: undefined,
    },
    plantConfiguration: {
      ...candidate.plantConfiguration,
      subarrays: [subarray],
    },
    changes: withDimensionChange(
      candidate,
      "field-size",
      nextStringCount === baselineStringCount
        ? null
        : nextStringCount +
            " string(s) · " +
            nextStringCount * electrical.modulesPerString +
            " módulo(s)",
    ),
  };
}

const MAX_AREA_SEARCH_STRINGS = 5000;

function maximumFeasibleStringCount(
  candidate: Candidate,
  constraint: SystemAreaConstraint,
  baselineStringCount: number,
) {
  let minimum = 0;
  let maximum = MAX_AREA_SEARCH_STRINGS;
  while (minimum < maximum) {
    const middle = Math.ceil((minimum + maximum) / 2);
    const resized = applyFieldStringCount(
      candidate,
      middle,
      baselineStringCount,
    );
    const assessment = assessSystemArea({
      plantConfiguration: resized.plantConfiguration,
      sceneConfiguration: resized.sceneConfiguration,
      constraint,
    });
    if (assessment.feasible) minimum = middle;
    else maximum = middle - 1;
  }
  return minimum;
}

function fieldStringCountVariants(
  candidate: Candidate,
  constraint: SystemAreaConstraint,
  baselineStringCount: number,
) {
  const maximum = maximumFeasibleStringCount(
    candidate,
    constraint,
    baselineStringCount,
  );
  if (maximum <= 0) return [];
  const counts = new Set<number>([
    Math.max(1, Math.round(maximum * 0.5)),
    Math.max(1, Math.round(maximum * 0.75)),
    Math.min(maximum, Math.max(1, Math.round(baselineStringCount * 0.75))),
    Math.min(maximum, Math.max(1, baselineStringCount)),
    Math.min(maximum, Math.max(1, Math.round(baselineStringCount * 1.25))),
    maximum,
  ]);
  return [...counts]
    .filter((count) => count <= maximum)
    .sort((left, right) => left - right);
}

function applyOrientation(
  candidate: Candidate,
  point: OrientationGridPoint,
  baseline: SystemOptimizationInput,
): Candidate {
  const baselineOrientation = fixedOrientation(baseline.plantConfiguration);
  const isBaseline = Boolean(
    baselineOrientation &&
      Math.abs(point.tiltDeg - baselineOrientation.tiltDeg) < 0.001 &&
      Math.abs(point.azimuthDeg - baselineOrientation.azimuthDeg) < 0.001,
  );
  const subarray = candidate.plantConfiguration.subarrays[0];
  if (subarray.orientation.kind !== "fixed") return candidate;
  return {
    ...candidate,
    configuration: {
      ...candidate.configuration,
      tiltDeg: point.tiltDeg,
      azimuthDeg: point.azimuthDeg,
    },
    plantConfiguration: {
      ...candidate.plantConfiguration,
      subarrays: [
        {
          ...subarray,
          orientation: {
            ...subarray.orientation,
            tiltDeg: point.tiltDeg,
            azimuthDeg: point.azimuthDeg,
            seasonalTilt: undefined,
          },
        },
      ],
    },
    changes: withDimensionChange(
      candidate,
      "orientation",
      isBaseline
        ? null
        : `Orientação ${point.tiltDeg.toFixed(0)}° / az. ${point.azimuthDeg.toFixed(0)}°`,
    ),
  };
}

function applyInverterCounts(
  candidate: Candidate,
  counts: number[],
  baselineCounts: number[],
): Candidate {
  const subarrays = candidate.plantConfiguration.subarrays.map(
    (subarray, index): PvSubarrayConfiguration => ({
      ...subarray,
      electrical: {
        ...subarray.electrical,
        inverterCount: counts[index] ?? subarray.electrical.inverterCount,
        mpptAllocations: undefined,
      },
    }),
  );
  const inverterCount = subarrays.reduce(
    (sum, subarray) => sum + subarray.electrical.inverterCount,
    0,
  );
  const isBaseline = counts.every(
    (count, index) => count === baselineCounts[index],
  );
  return {
    ...candidate,
    electricalConfiguration: {
      ...candidate.electricalConfiguration,
      inverterCount,
      mpptAllocations: undefined,
    },
    plantConfiguration: {
      ...candidate.plantConfiguration,
      subarrays,
    },
    changes: withDimensionChange(
      candidate,
      "dc-ac-ratio",
      isBaseline
        ? null
        : `${inverterCount} inversor(es) para ajustar CC/CA`,
    ),
  };
}

function applyGridLimit(
  candidate: Candidate,
  limitKw: number,
  baselineLimitKw: number,
): Candidate {
  return {
    ...candidate,
    configuration: {
      ...candidate.configuration,
      gridPowerLimitKw: limitKw,
    },
    changes: withDimensionChange(
      candidate,
      "grid-limit",
      Math.abs(limitKw - baselineLimitKw) < 0.001
        ? null
        : limitKw > 0
          ? `Limite de rede ${limitKw.toFixed(1)} kW`
          : "Sem limite de exportação",
    ),
  };
}

function applyBattery(
  candidate: Candidate,
  battery: ReturnType<typeof batteryVariants>[number],
  baselineCapacityKwh: number,
): Candidate {
  return {
    ...candidate,
    configuration: {
      ...candidate.configuration,
      batteryCapacityKwh: battery.capacityKwh,
      batteryMaxChargeKw: battery.maxChargeKw,
      batteryMaxDischargeKw: battery.maxDischargeKw,
    },
    changes: withDimensionChange(
      candidate,
      "battery",
      Math.abs(battery.capacityKwh - baselineCapacityKwh) < 0.001
        ? null
        : battery.capacityKwh > 0
          ? `Bateria ${battery.capacityKwh.toFixed(1)} kWh`
          : "Sem bateria",
    ),
  };
}

export function optimizeSystem(
  input: SystemOptimizationInput,
  options: SystemOptimizationOptions = {},
  onProgress?: (progress: SystemOptimizationProgress) => void,
): {
  result: SystemOptimizationResult | null;
  errors: SystemOptimizationError[];
} {
  const objective = options.objective ?? "annual-energy";
  const economicObjective = objective === "npv" || objective === "lcoe";
  const searchStrategy: SystemOptimizationStrategy =
    options.searchStrategy === "global" ? "global" : "coordinated";
  const requestedSearch: SystemOptimizationSearch = {
    ...DEFAULT_SEARCH,
    ...(options.search ?? {}),
  };
  const areaConstraint = options.areaConstraint;
  const unitCosts = options.unitCosts;
  if (unitCosts) {
    const unitCostErrors = validateSystemOptimizationUnitCosts(unitCosts);
    if (unitCostErrors.length) {
      return {
        result: null,
        errors: [
          {
            code: "invalid-unit-costs",
            message: unitCostErrors[0],
          },
        ],
      };
    }
  }
  if (
    areaConstraint &&
    (!Number.isFinite(areaConstraint.grossAreaM2) ||
      areaConstraint.grossAreaM2 <= 0 ||
      !Number.isFinite(areaConstraint.fieldSetbackM) ||
      areaConstraint.fieldSetbackM < 0 ||
      areaConstraint.fieldSetbackM > 100)
  ) {
    return {
      result: null,
      errors: [
        {
          code: "invalid-area-constraint",
          message:
            "A área bruta precisa ser positiva e o recuo deve ficar entre 0 e 100 m.",
        },
      ],
    };
  }
  const search: SystemOptimizationSearch = {
    ...requestedSearch,
    fieldSize:
      requestedSearch.fieldSize &&
      Boolean(areaConstraint) &&
      (!economicObjective || fieldSizeUnitCostsAvailable(unitCosts)) &&
      fieldSizeSearchAvailable(input.plantConfiguration),
    dcAcRatio:
      requestedSearch.dcAcRatio &&
      (!economicObjective || inverterUnitCostAvailable(unitCosts)),
    battery:
      requestedSearch.battery &&
      (!economicObjective || batteryUnitCostAvailable(unitCosts)),
  };
  const iterations =
    searchStrategy === "global" ? 1 : options.maxIterations === 2 ? 2 : 1;
  if (
    economicObjective &&
    (!input.economicConfiguration ||
      getCapexTotal(input.economicConfiguration) <= 0)
  ) {
    return {
      result: null,
      errors: [
        {
          code: "economic-objective-unavailable",
          message:
            "VPL e LCOE exigem uma avaliação econômica salva com CAPEX maior que zero.",
        },
      ],
    };
  }

  const baselineCandidate: Candidate = {
    electricalConfiguration: input.electricalConfiguration,
    configuration: input.configuration,
    sceneConfiguration: input.sceneConfiguration,
    plantConfiguration: input.plantConfiguration,
    changes: {},
  };
  const baselinePower = plantPower(input.plantConfiguration);
  const baselineQuantities: SystemEquipmentQuantities = {
    moduleCount: baselinePower.moduleCount,
    inverterCount: baselinePower.inverterCount,
    batteryCapacityKwh: input.configuration.batteryCapacityKwh,
  };
  const evaluatedByKey = new Map<string, EvaluatedCandidate>();
  const evaluatedCandidates: EvaluatedCandidate[] = [];
  const discardedScenarios: DiscardedSystemOptimizationScenario[] = [];
  let completedScenarios = 0;
  let progressTotalScenarios: number | undefined;

  const evaluate = (candidate: Candidate): EvaluatedCandidate | null => {
    const initialArea = assessSystemArea({
      plantConfiguration: candidate.plantConfiguration,
      sceneConfiguration: candidate.sceneConfiguration,
      constraint: areaConstraint,
    });
    const preparedCandidate: Candidate = {
      ...candidate,
      sceneConfiguration: initialArea.sceneConfiguration,
    };
    const key = candidateKey(preparedCandidate);
    const cached = evaluatedByKey.get(key);
    if (cached) return cached;
    const label = scenarioLabel(preparedCandidate.changes);
    const isBaseline = Object.keys(preparedCandidate.changes).length === 0;
    if (areaConstraint && !initialArea.feasible && !isBaseline) {
      discardedScenarios.push({
        label,
        reason:
          areaViolationMessage(initialArea) ??
          "O cenário não respeita a restrição geométrica informada.",
      });
      completedScenarios += 1;
      onProgress?.({
        completedScenarios,
        totalScenarios: progressTotalScenarios,
        label,
      });
      return null;
    }
    try {
      const result = runHourlySimulation(
        input.dataset,
        preparedCandidate.electricalConfiguration,
        preparedCandidate.configuration,
        preparedCandidate.sceneConfiguration,
        preparedCandidate.plantConfiguration,
        input.moduleLayouts,
      );
      const power = plantPower(result.plantConfiguration);
      const scenarioQuantities: SystemEquipmentQuantities = {
        moduleCount: power.moduleCount,
        inverterCount: power.inverterCount,
        batteryCapacityKwh: result.configuration.batteryCapacityKwh,
      };
      const resolvedArea = assessSystemArea({
        plantConfiguration: result.plantConfiguration,
        sceneConfiguration: result.sceneConfiguration,
        constraint: areaConstraint,
      });
      let economics: SystemOptimizationEconomics | null = null;
      try {
        economics = economicsFor(
          input.economicConfiguration,
          result,
          power.dcPowerKw,
          unitCosts
            ? {
                unitCosts,
                baseline: baselineQuantities,
                scenario: scenarioQuantities,
              }
            : undefined,
        );
      } catch (error) {
        if (economicObjective) throw error;
      }
      const value = objectiveValue(objective, result, economics);
      const primaryOrientation = fixedOrientation(result.plantConfiguration);
      const scenario = {
        id: `cenario-${evaluatedByKey.size + 1}`,
        label,
        isBaseline,
        changes: Object.values(preparedCandidate.changes).filter(
          (change): change is string => Boolean(change),
        ),
        objectiveValue: value,
        annualEnergyKwh: result.annualEnergyKwh,
        performanceRatioPercent: result.performanceRatioPercent,
        specificYieldKwhKwp: result.specificYieldKwhKwp,
        annualNetGridEnergyKwh: result.annualNetGridEnergyKwh,
        annualExportEnergyKwh: result.annualExportEnergyKwh,
        annualSelfConsumptionKwh: result.annualSelfConsumptionKwh,
        clippingLossKwh: lossEnergy(result, "clipping"),
        gridLimitLossKwh: lossEnergy(result, "grid-limit"),
        nearShadingLossKwh:
          lossEnergy(result, "near-shading") +
          lossEnergy(result, "near-shading-electrical"),
        batteryEquivalentFullCycles:
          result.annualBatteryEquivalentFullCycles,
        dcPowerKw: power.dcPowerKw,
        acPowerKw: power.acPowerKw,
        dcAcRatio: power.acPowerKw > 0 ? power.dcPowerKw / power.acPowerKw : 0,
        inverterCount: power.inverterCount,
        gridPowerLimitKw: result.configuration.gridPowerLimitKw,
        batteryCapacityKwh: result.configuration.batteryCapacityKwh,
        moduleCount: power.moduleCount,
        occupiedAreaM2: resolvedArea.occupiedAreaM2,
        usableAreaM2: resolvedArea.usableAreaM2,
        areaUtilizationPercent: resolvedArea.utilizationPercent,
        areaFeasible: !areaConstraint || resolvedArea.feasible,
        tiltDeg: primaryOrientation?.tiltDeg ?? null,
        azimuthDeg: primaryOrientation?.azimuthDeg ?? null,
        economics,
      };
      const evaluated: EvaluatedCandidate = {
        candidate: {
          ...preparedCandidate,
          configuration: result.configuration,
          sceneConfiguration: result.sceneConfiguration,
          plantConfiguration: result.plantConfiguration,
        },
        result,
        area: resolvedArea,
        economics,
        objectiveValue: value,
        scenario,
      };
      evaluatedByKey.set(key, evaluated);
      // O motor injeta snapshots dos equipamentos na planta normalizada. A
      // chave normalizada também aponta para a mesma execução, evitando que a
      // passagem seguinte recalcule um cenário idêntico só porque o input
      // original ainda não carregava esses snapshots derivados.
      evaluatedByKey.set(candidateKey(evaluated.candidate), evaluated);
      evaluatedCandidates.push(evaluated);
      completedScenarios += 1;
      onProgress?.({
        completedScenarios,
        totalScenarios: progressTotalScenarios,
        label,
      });
      return evaluated;
    } catch (error) {
      const reason =
        error instanceof Error
          ? error.message
          : "O cenário não pôde ser simulado.";
      discardedScenarios.push({ label, reason });
      completedScenarios += 1;
      onProgress?.({
        completedScenarios,
        totalScenarios: progressTotalScenarios,
        label,
      });
      return null;
    }
  };

  const baseline = evaluate(baselineCandidate);
  if (!baseline) {
    return {
      result: null,
      errors: [
        {
          code: "baseline-invalid",
          message:
            discardedScenarios[0]?.reason ??
            "A configuração atual não pôde ser simulada.",
        },
      ],
    };
  }

  const baselineStringCount = Math.max(
    1,
    Math.round(
      input.plantConfiguration.subarrays[0]?.electrical.totalStrings ??
        input.electricalConfiguration.totalStrings,
    ),
  );
  const orientationPoints = search.orientation
    ? orientationVariants(
        input,
        Math.max(1, Math.min(5, options.orientationCandidateCount ?? 3)),
      )
    : [];
  const baselineCounts = input.plantConfiguration.subarrays.map((field) =>
    Math.max(1, Math.round(field.electrical.inverterCount)),
  );
  const batteries = search.battery
    ? batteryVariants(input.configuration)
    : [];
  const dimensions: CandidateDimension[] = [
    ...(search.fieldSize && areaConstraint
      ? [
          {
            id: "field-size" as const,
            variants: (candidate: Candidate) =>
              fieldStringCountVariants(
                candidate,
                areaConstraint,
                baselineStringCount,
              ).map((stringCount) =>
                applyFieldStringCount(candidate, stringCount, baselineStringCount),
              ),
          },
        ]
      : []),
    ...(orientationPoints.length
      ? [
          {
            id: "orientation" as const,
            variants: (candidate: Candidate) =>
              orientationPoints.map((point) =>
                applyOrientation(candidate, point, input),
              ),
          },
        ]
      : []),
    ...(search.dcAcRatio
      ? [
          {
            id: "dc-ac-ratio" as const,
            variants: (candidate: Candidate) =>
              inverterCountVariants(candidate.plantConfiguration).map(
                (counts) =>
                  applyInverterCounts(candidate, counts, baselineCounts),
              ),
          },
        ]
      : []),
    ...(search.gridLimit
      ? [
          {
            id: "grid-limit" as const,
            variants: (candidate: Candidate) =>
              gridLimitVariants(
                candidate.configuration,
                candidate.plantConfiguration,
              ).map((limit) =>
                applyGridLimit(candidate, limit, input.configuration.gridPowerLimitKw),
              ),
          },
        ]
      : []),
    ...(batteries.length
      ? [
          {
            id: "battery" as const,
            variants: (candidate: Candidate) =>
              batteries.map((battery) =>
                applyBattery(
                  candidate,
                  battery,
                  input.configuration.batteryCapacityKwh,
                ),
              ),
          },
        ]
      : []),
  ];

  let searchSpaceSize: number | null = null;
  let candidateBudget: number | null = null;
  let searchSpaceTruncated = false;
  if (searchStrategy === "global") {
    const globalOrder: SystemOptimizationDimension[] = [
      "orientation",
      "field-size",
      "dc-ac-ratio",
      "grid-limit",
      "battery",
    ];
    const globalDimensions = [...dimensions].sort(
      (left, right) =>
        globalOrder.indexOf(left.id) - globalOrder.indexOf(right.id),
    );
    const candidateSpace = buildGlobalCandidateSpace(
      baselineCandidate,
      globalDimensions,
    );
    const selection = selectGlobalCandidates(
      candidateSpace,
      baselineCandidate,
      options.globalCandidateBudget,
    );
    searchSpaceSize = selection.searchSpaceSize;
    candidateBudget = selection.candidateBudget;
    searchSpaceTruncated = selection.truncated;
    progressTotalScenarios = selection.candidates.length;
    for (const candidate of selection.candidates) evaluate(candidate);
  } else {
    let currentBest = baseline;
    for (let iteration = 0; iteration < iterations; iteration += 1) {
      let changedInIteration = false;
      for (const dimension of dimensions) {
        const candidates = dimension.variants(currentBest.candidate);
        let dimensionBest = currentBest;
        for (const candidate of candidates) {
          const evaluated = evaluate(candidate);
          if (evaluated && isBetter(evaluated, dimensionBest, objective)) {
            dimensionBest = evaluated;
          }
        }
        if (dimensionBest !== currentBest) changedInIteration = true;
        currentBest = dimensionBest;
      }
      if (!changedInIteration) break;
    }
  }

  const eligible = evaluatedCandidates.filter(
    (entry) => entry.scenario.areaFeasible,
  );
  if (!eligible.length) {
    return {
      result: null,
      errors: [
        {
          code: "no-valid-scenario",
          message:
            areaConstraint && !baseline.scenario.areaFeasible
              ? "Nenhum dimensionamento avaliado cabe na área útil informada. Revise a área, o recuo, o pitch ou os obstáculos."
              : "Nenhum cenário válido foi encontrado.",
        },
      ],
    };
  }
  eligible.sort((left, right) =>
    isBetter(left, right, objective) ? -1 : isBetter(right, left, objective) ? 1 : 0,
  );
  const evaluated = baseline.scenario.areaFeasible
    ? eligible
    : [...eligible, baseline];
  const baselineValue = baseline.objectiveValue;
  const baselineEnergy = baseline.result.annualEnergyKwh;
  const scenarios = evaluated.map((entry, index): SystemOptimizationScenario => ({
    ...entry.scenario,
    rank: entry.scenario.areaFeasible ? index + 1 : 0,
    deltaObjectiveFromBaseline: entry.objectiveValue - baselineValue,
    deltaEnergyFromBaselineKwh:
      entry.result.annualEnergyKwh - baselineEnergy,
  }));
  const baselineScenario = scenarios.find((scenario) => scenario.isBaseline)!;
  const optimum = scenarios.find((scenario) => scenario.areaFeasible)!;
  const recommended = eligible[0];
  const warnings = [
    ...(searchStrategy === "global"
      ? [
          `Busca global limitada processou ${completedScenarios} de ${searchSpaceSize ?? completedScenarios} combinação(ões); cada candidato físico válido executou os 8.760 h, incluindo sombreamento, IAM, temperatura, cadeia elétrica, clipping, limite de rede e despacho da bateria.`,
          ...(searchSpaceTruncated
            ? [
                `O espaço combinado excedeu o orçamento de ${candidateBudget ?? completedScenarios} cenários. A seleção determinística preservou configurações simples e distribuiu o restante entre interações de duas ou mais dimensões.`,
              ]
            : [
                "Todas as combinações distintas da grade discreta foram avaliadas ou descartadas por uma restrição explícita.",
              ]),
          "O ótimo global informado vale para a grade discreta e para o orçamento declarados; não prova o ótimo contínuo fora desses pontos.",
        ]
      : [
          `Busca coordenada de ${completedScenarios} cenário(s) completos; cada candidato executou os 8.760 h, incluindo sombreamento, IAM, temperatura, cadeia elétrica, clipping, limite de rede e despacho da bateria.`,
          "A busca coordenada é determinística e limitada; ela encontra o melhor candidato avaliado, não prova o ótimo matemático global.",
        ]),
    ...(areaConstraint
      ? [
          "Restrição geométrica ativa: " +
            areaConstraint.grossAreaM2.toFixed(1) +
            " m² brutos, recuo de " +
            areaConstraint.fieldSetbackM.toFixed(2) +
            " m por campo" +
            (areaConstraint.respectSceneObstacles
              ? " e reserva dos obstáculos cadastrados."
              : "."),
        ]
      : []),
    ...(areaConstraint && !baseline.scenario.areaFeasible
      ? [
          "A configuração atual excede ou conflita com a área informada; ela aparece somente como referência e não concorre à recomendação.",
        ]
      : []),
    ...(requestedSearch.fieldSize && !areaConstraint
      ? [
          "A potência do campo não foi variada porque nenhuma área disponível foi informada.",
        ]
      : []),
    ...(requestedSearch.fieldSize &&
    economicObjective &&
    !fieldSizeUnitCostsAvailable(unitCosts)
      ? [
          "A potência do campo não foi variada para VPL/LCOE: faltam preços unitários incrementais de módulos e inversores; estrutura pode ser zero.",
        ]
      : []),
    ...(requestedSearch.dcAcRatio &&
    economicObjective &&
    !inverterUnitCostAvailable(unitCosts)
      ? [
          "A relação CC/CA não foi variada para VPL/LCOE porque o preço unitário do inversor não foi informado.",
        ]
      : []),
    ...(requestedSearch.battery &&
    economicObjective &&
    !batteryUnitCostAvailable(unitCosts)
      ? [
          "A bateria não foi variada para VPL/LCOE porque o preço marginal por kWh não foi informado.",
        ]
      : []),
    ...(requestedSearch.fieldSize &&
    areaConstraint &&
    !fieldSizeSearchAvailable(input.plantConfiguration)
      ? [
          "A potência do campo não foi variada: o redimensionamento por área exige um único campo sem orientações compartilhadas.",
        ]
      : []),
    ...(search.orientation && !fixedOrientation(input.plantConfiguration)
      ? [
          "A orientação não foi variada: esta etapa exige um único campo fixo sem orientações compartilhadas.",
        ]
      : []),
    ...(search.battery && input.configuration.batteryCapacityKwh <= 0
      ? [
          "A bateria não foi variada porque o projeto não possui uma capacidade e potências de referência.",
        ]
      : []),
    ...(unitCosts && input.economicConfiguration
      ? [
          "O CAPEX de cada cenário parte do CAPEX salvo e soma ou subtrai diferenças marginais de módulos, estrutura, inversores e bateria.",
          "Custos de reposição, OPEX, financiamento e impostos permanecem exatamente como foram salvos; os preços marginais ajustam somente o investimento inicial.",
        ]
      : []),
    ...(!unitCosts &&
    input.economicConfiguration &&
    evaluatedCandidates.some(
      (entry) =>
        entry.scenario.moduleCount !== baseline.scenario.moduleCount ||
        entry.scenario.inverterCount !== baseline.scenario.inverterCount ||
        Math.abs(
          entry.scenario.batteryCapacityKwh -
            baseline.scenario.batteryCapacityKwh,
        ) > 0.001,
    )
      ? [
          "As métricas econômicas mantiveram o CAPEX salvo porque nenhum conjunto de preços marginais foi ativado.",
        ]
      : []),
    ...(search.gridLimit
      ? [
          "Cenários sem limite ou acima do limite atual são diagnósticos; a recomendação não substitui o parecer de acesso da distribuidora.",
        ]
      : []),
  ];

  return {
    result: {
      version: SYSTEM_OPTIMIZER_VERSION,
      objective,
      objectiveDirection: objective === "lcoe" ? "minimize" : "maximize",
      searchStrategy,
      search,
      areaConstraint: areaConstraint ?? null,
      unitCosts: unitCosts ?? null,
      iterations,
      evaluatedScenarioCount: completedScenarios,
      searchSpaceSize,
      candidateBudget,
      searchSpaceTruncated,
      scenarios,
      baseline: baselineScenario,
      optimum,
      recommendedInputs: {
        electricalConfiguration: recommended.candidate.electricalConfiguration,
        configuration: recommended.result.configuration,
        sceneConfiguration: recommended.result.sceneConfiguration,
        plantConfiguration: recommended.result.plantConfiguration,
      },
      discardedScenarios,
      warnings,
    },
    errors: [],
  };
}
