import {
  runClimatePxxSimulation,
  type ClimatePxxAnnualSample,
  type ClimatePxxEvidenceLevel,
  type ClimatePxxResult,
} from "./engineering-lab.ts";
import {
  calculateUncertaintyBudget,
  type EconomicConfiguration,
  type UncertaintyBudgetResult,
} from "./economic.ts";
import type { ElectricalConfiguration } from "./electrical.ts";
import type { LongTermMcpResult, McpEvidenceLevel } from "./climate-mcp.ts";
import type { ModuleLayoutConfiguration } from "./module-layout.ts";
import type { PlantConfiguration } from "./plant.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import type { ClimateDataset, SimulationConfiguration } from "./simulation.ts";

export const MCP_ENERGY_PXX_MODEL_VERSION =
  "PVBR MCP Energy PXX 0.1 · simulação anual empírica";

export type McpEnergyValidationError = {
  code:
    | "missing-fingerprint"
    | "insufficient-years"
    | "missing-year"
    | "duplicate-year"
    | "duplicate-checksum"
    | "incomplete-year"
    | "unsupported-source"
    | "series-mismatch"
    | "provenance-mismatch"
    | "quality-rejected";
  message: string;
  year?: number;
};

export type McpEnergyAnnualSample = ClimatePxxAnnualSample & {
  correctedGhiKwhM2: number;
  resourceDeviationFromMeanPercent: number;
  energyDeviationFromMeanPercent: number;
  mcpCorrectedChecksum: string;
};

export type McpEnergyExcludedYear = {
  phase: "mcp" | "energy-simulation";
  calendarYear: number | null;
  datasetChecksum: string | null;
  label: string;
  reason: string;
};

export type McpEnergyPxxResult = {
  modelVersion: typeof MCP_ENERGY_PXX_MODEL_VERSION;
  method: "mcp-corrected-annual-energy";
  mcpModelVersion: LongTermMcpResult["modelVersion"];
  mcpFingerprint: string;
  /** Presente quando o MCP veio do consenso e do holdout entre provedores. */
  multiSourceMcpFingerprint?: string;
  /** Dispersão entre fontes; não inclui variabilidade climática interanual. */
  climateSourceUncertaintyPercent?: number;
  mcpEvidenceLevel: McpEvidenceLevel;
  energyEvidenceLevel: ClimatePxxEvidenceLevel;
  longTermEvidenceReady: boolean;
  evidenceFingerprint: string;
  sampleCount: number;
  meanAnnualEnergyKwh: number;
  sampleStandardDeviationKwh: number;
  interannualVariabilityPercent: number;
  weatherOnlyP50EnergyKwh: number;
  weatherOnlyP75EnergyKwh: number;
  weatherOnlyP90EnergyKwh: number;
  ghiEnergyPearsonR: number;
  ghiEnergyPearsonRSquared: number;
  annualEnergySamplesKwh: number[];
  samples: McpEnergyAnnualSample[];
  excludedYears: McpEnergyExcludedYear[];
  climatePxx: ClimatePxxResult;
  referenceSimulationInputFingerprint: string;
  completedAt: string;
  warnings: string[];
};

export type McpEnergyBuildResult = {
  result: McpEnergyPxxResult | null;
  errors: McpEnergyValidationError[];
};

const EXPECTED_HOURS = 8760;

function round(value: number, digits = 6) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function checksumOf(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `mcp-energy-${hash.toString(16).padStart(8, "0")}`;
}

function pearson(left: readonly number[], right: readonly number[]) {
  if (left.length !== right.length || left.length < 2) return 0;
  const leftMean = left.reduce((sum, value) => sum + value, 0) / left.length;
  const rightMean = right.reduce((sum, value) => sum + value, 0) / right.length;
  let covariance = 0;
  let leftVariance = 0;
  let rightVariance = 0;
  for (let index = 0; index < left.length; index += 1) {
    const leftDelta = left[index] - leftMean;
    const rightDelta = right[index] - rightMean;
    covariance += leftDelta * rightDelta;
    leftVariance += leftDelta ** 2;
    rightVariance += rightDelta ** 2;
  }
  const denominator = Math.sqrt(leftVariance * rightVariance);
  return denominator > 0 ? covariance / denominator : 0;
}

function expectedMcpEvidenceLevel(yearCount: number): McpEvidenceLevel {
  return yearCount >= 15
    ? "long-term-record"
    : yearCount >= 10
      ? "indicative"
      : "insufficient";
}

export function validateMcpEnergyInput(
  mcp: LongTermMcpResult,
): McpEnergyValidationError[] {
  const errors: McpEnergyValidationError[] = [];
  if (!mcp.fingerprint.trim()) {
    errors.push({
      code: "missing-fingerprint",
      message: "O estudo MCP não possui fingerprint de evidência.",
    });
  }
  if (mcp.adjustedYears.length < 2) {
    errors.push({
      code: "insufficient-years",
      message:
        "São necessários pelo menos dois anos MCP corrigidos para calcular uma distribuição de energia.",
    });
  }
  if (mcp.annualResources.length !== mcp.adjustedYears.length) {
    errors.push({
      code: "provenance-mismatch",
      message:
        "A quantidade de anos corrigidos diverge da tabela anual de proveniência MCP.",
    });
  }
  if (
    mcp.evidenceLevel !== expectedMcpEvidenceLevel(mcp.adjustedYears.length)
  ) {
    errors.push({
      code: "provenance-mismatch",
      message:
        "O nível de evidência MCP não corresponde à quantidade de anos corrigidos.",
    });
  }

  const reference = mcp.adjustedYears[0];
  const years = new Set<number>();
  const checksums = new Set<string>();
  const resourcesByYear = new Map(
    mcp.annualResources.map((entry) => [entry.year, entry]),
  );
  for (const dataset of mcp.adjustedYears) {
    const year = dataset.year;
    if (year === undefined || !Number.isInteger(year)) {
      errors.push({
        code: "missing-year",
        message: `A série "${dataset.label}" não declara um ano civil.`,
      });
      continue;
    }
    if (years.has(year)) {
      errors.push({
        code: "duplicate-year",
        message: `O ano ${year} aparece mais de uma vez no estudo MCP.`,
        year,
      });
    }
    years.add(year);
    if (checksums.has(dataset.checksum)) {
      errors.push({
        code: "duplicate-checksum",
        message: `O checksum ${dataset.checksum} aparece mais de uma vez no estudo MCP.`,
        year,
      });
    }
    checksums.add(dataset.checksum);
    if (dataset.records.length !== EXPECTED_HOURS) {
      errors.push({
        code: "incomplete-year",
        message: `O ano ${year} possui ${dataset.records.length.toLocaleString("pt-BR")} horas; são exigidas 8.760.`,
        year,
      });
    }
    if (dataset.source !== "bias-corrected") {
      errors.push({
        code: "unsupported-source",
        message: `O ano ${year} não foi produzido pelo ajuste estação–referência do MCP.`,
        year,
      });
    }
    if (
      reference &&
      (Math.abs(dataset.latitude - reference.latitude) > 1e-6 ||
        Math.abs(dataset.longitude - reference.longitude) > 1e-6 ||
        dataset.timeStandard !== reference.timeStandard ||
        dataset.timeZone !== reference.timeZone ||
        (dataset.intervalMinutes ?? 60) !== (reference.intervalMinutes ?? 60))
    ) {
      errors.push({
        code: "series-mismatch",
        message: `O ano ${year} não pertence ao mesmo ponto ou base temporal dos demais anos MCP.`,
        year,
      });
    }
    if (dataset.quality?.evidenceLevel === "rejected") {
      errors.push({
        code: "quality-rejected",
        message: `O ano ${year} foi rejeitado pelo controle climático: ${dataset.quality.blockers[0] ?? "bloqueio não especificado"}.`,
        year,
      });
    }
    const resource = resourcesByYear.get(year);
    if (
      !resource ||
      resource.correctedChecksum !== dataset.checksum ||
      Math.abs(resource.correctedGhiKwhM2 - dataset.annualGhiKwhM2) > 0.05
    ) {
      errors.push({
        code: "provenance-mismatch",
        message: `O ano ${year} diverge da tabela anual assinada pelo estudo MCP.`,
        year,
      });
    }
  }
  return errors;
}

export function runMcpEnergyPxxSimulation(
  mcp: LongTermMcpResult,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): McpEnergyBuildResult {
  const errors = validateMcpEnergyInput(mcp);
  if (errors.length > 0) return { result: null, errors };

  const orderedDatasets = [...mcp.adjustedYears].sort(
    (left, right) => left.year! - right.year!,
  );
  const climatePxx = runClimatePxxSimulation(
    orderedDatasets[0],
    orderedDatasets.slice(1),
    electrical,
    configuration,
    scene,
    plant,
    moduleLayouts,
  );
  const resourcesByYear = new Map(
    mcp.annualResources.map((entry) => [entry.year, entry]),
  );
  const energyMean = climatePxx.meanAnnualEnergyKwh;
  const samples: McpEnergyAnnualSample[] = climatePxx.samples.map((sample) => {
    const resource = resourcesByYear.get(sample.calendarYear!);
    return {
      ...sample,
      correctedGhiKwhM2: resource!.correctedGhiKwhM2,
      resourceDeviationFromMeanPercent: resource!.deviationFromMeanPercent,
      energyDeviationFromMeanPercent: round(
        energyMean > 0
          ? (100 * (sample.annualEnergyKwh - energyMean)) / energyMean
          : 0,
      ),
      mcpCorrectedChecksum: resource!.correctedChecksum,
    };
  });
  const excludedYears: McpEnergyExcludedYear[] = [
    ...mcp.excludedYears.map((entry) => ({
      phase: "mcp" as const,
      calendarYear: entry.year,
      datasetChecksum: null,
      label: `Ano climático ${entry.year}`,
      reason: entry.reason,
    })),
    ...climatePxx.excludedDatasets.map((entry) => ({
      phase: "energy-simulation" as const,
      calendarYear: entry.calendarYear,
      datasetChecksum: entry.datasetChecksum,
      label: entry.label,
      reason: entry.reason,
    })),
  ];
  const ghiValues = samples.map((sample) => sample.correctedGhiKwhM2);
  const energyValues = samples.map((sample) => sample.annualEnergyKwh);
  const ghiEnergyPearsonR = pearson(ghiValues, energyValues);
  const evidenceFingerprint = checksumOf(
    JSON.stringify({
      modelVersion: MCP_ENERGY_PXX_MODEL_VERSION,
      mcpFingerprint: mcp.fingerprint,
      climatePxxFingerprint: climatePxx.evidenceFingerprint,
      samples: samples.map((sample) => ({
        year: sample.calendarYear,
        climateChecksum: sample.mcpCorrectedChecksum,
        simulationInputFingerprint: sample.simulationInputFingerprint,
        annualEnergyKwh: sample.annualEnergyKwh,
      })),
      excludedYears,
    }),
  );
  const longTermEvidenceReady =
    mcp.evidenceLevel === "long-term-record" &&
    climatePxx.evidenceLevel === "long-term-record";
  const warnings = [
    ...mcp.warnings,
    ...climatePxx.warnings,
    ...(longTermEvidenceReady
      ? []
      : [
          "O PXX de energia ainda não possui simultaneamente evidência MCP e amostra energética de longo prazo.",
        ]),
    ...(excludedYears.length > 0
      ? [
          `${excludedYears.length} ano(s) foram excluídos no MCP ou na simulação elétrica; consulte a fase e o motivo de cada exclusão.`,
        ]
      : []),
    "Cada percentil foi calculado após simular integralmente cada ano corrigido; nenhuma série horária foi escalada por um fator PXX.",
    "O resultado mantém a mesma configuração elétrica em todos os anos e não aplica degradação plurianual.",
  ];

  return {
    result: {
      modelVersion: MCP_ENERGY_PXX_MODEL_VERSION,
      method: "mcp-corrected-annual-energy",
      mcpModelVersion: mcp.modelVersion,
      mcpFingerprint: mcp.fingerprint,
      mcpEvidenceLevel: mcp.evidenceLevel,
      energyEvidenceLevel: climatePxx.evidenceLevel,
      longTermEvidenceReady,
      evidenceFingerprint,
      sampleCount: climatePxx.sampleCount,
      meanAnnualEnergyKwh: climatePxx.meanAnnualEnergyKwh,
      sampleStandardDeviationKwh: climatePxx.sampleStandardDeviationKwh,
      interannualVariabilityPercent:
        climatePxx.interannualVariabilityPercent,
      weatherOnlyP50EnergyKwh: climatePxx.weatherOnlyP50EnergyKwh,
      weatherOnlyP75EnergyKwh: climatePxx.weatherOnlyP75EnergyKwh,
      weatherOnlyP90EnergyKwh: climatePxx.weatherOnlyP90EnergyKwh,
      ghiEnergyPearsonR: round(ghiEnergyPearsonR),
      ghiEnergyPearsonRSquared: round(ghiEnergyPearsonR ** 2),
      annualEnergySamplesKwh: [...climatePxx.annualEnergySamplesKwh],
      samples,
      excludedYears,
      climatePxx,
      referenceSimulationInputFingerprint:
        climatePxx.referenceSimulationInputFingerprint,
      completedAt: climatePxx.completedAt,
      warnings,
    },
    errors: [],
  };
}

export function calculateMcpEnergyUncertaintyBudget(
  result: McpEnergyPxxResult,
  configuration: EconomicConfiguration,
): UncertaintyBudgetResult {
  return calculateUncertaintyBudget(
    configuration,
    result.weatherOnlyP50EnergyKwh,
    {
      evidenceLevel: result.energyEvidenceLevel,
      sampleCount: result.sampleCount,
      annualEnergySamplesKwh: result.annualEnergySamplesKwh,
      evidenceFingerprint: result.evidenceFingerprint,
    },
  );
}

export function mcpEnergyPxxSummaryCsv(result: McpEnergyPxxResult) {
  const metadata = [
    `# model_version=${result.modelVersion}`,
    `# evidence_fingerprint=${result.evidenceFingerprint}`,
    `# mcp_fingerprint=${result.mcpFingerprint}`,
    `# mcp_evidence_level=${result.mcpEvidenceLevel}`,
    `# energy_evidence_level=${result.energyEvidenceLevel}`,
    `# sample_count=${result.sampleCount}`,
    `# p50_energy_kwh=${result.weatherOnlyP50EnergyKwh}`,
    `# p75_energy_kwh=${result.weatherOnlyP75EnergyKwh}`,
    `# p90_energy_kwh=${result.weatherOnlyP90EnergyKwh}`,
    `# interannual_variability_percent=${result.interannualVariabilityPercent}`,
    `# ghi_energy_pearson_r=${result.ghiEnergyPearsonR}`,
  ];
  const header =
    "year;corrected_ghi_kwh_m2;annual_energy_kwh;annual_energy_mwh;performance_ratio_percent;specific_yield_kwh_kwp;resource_deviation_percent;energy_deviation_percent;climate_checksum;simulation_input_fingerprint";
  const rows = result.samples.map((sample) =>
    [
      sample.calendarYear ?? "",
      sample.correctedGhiKwhM2,
      sample.annualEnergyKwh,
      sample.annualEnergyMwh,
      sample.performanceRatioPercent,
      sample.specificYieldKwhKwp,
      sample.resourceDeviationFromMeanPercent,
      sample.energyDeviationFromMeanPercent,
      sample.mcpCorrectedChecksum,
      sample.simulationInputFingerprint,
    ].join(";"),
  );
  return [...metadata, header, ...rows].join("\n");
}

export function mcpEnergyDatasetForYear(
  mcp: LongTermMcpResult,
  year: number,
): ClimateDataset | null {
  return (
    mcp.adjustedYears.find((dataset) => dataset.year === year) ?? null
  );
}
