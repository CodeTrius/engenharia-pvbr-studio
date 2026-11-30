import {
  applyMonthlyStationSatelliteAdjustment,
  fitMonthlyStationSatelliteAdjustment,
  type MonthlyStationSatelliteAdjustment,
  type StationSatelliteFitOptions,
} from "./bankable-climate.ts";
import { type ClimateDataset, type WeatherRecord } from "./simulation.ts";
import {
  buildTypicalMeteorologicalYear,
  type TmyResult,
} from "./tmy.ts";

export const MCP_MODEL_VERSION =
  "PVBR MCP 0.1 · razão e deslocamento mensais estação–referência";

export const MCP_MODEL_LIMITATIONS = [
  "O ajuste é sazonal por mês e não representa explicitamente regimes de nuvens, aerossóis ou tendências climáticas.",
  "As métricas horárias são calculadas no período simultâneo usado no próprio ajuste; não constituem validação independente.",
  "Os percentis P50, P75 e P90 descrevem GHI anual corrigido, não energia produzida nem incerteza financeira.",
  "A representatividade espacial da estação e da referência continua sendo uma decisão técnica do estudo.",
] as const;

export type McpEvidenceLevel =
  | "insufficient"
  | "indicative"
  | "long-term-record";

export type McpConcurrentDiagnostics = {
  pairedHourCount: number;
  daylightPairCount: number;
  pairedCoveragePercent: number;
  daylightThresholdWm2: number;
  pearsonRBefore: number;
  pearsonRAfter: number;
  pearsonRSquaredBefore: number;
  pearsonRSquaredAfter: number;
  meanBiasErrorWm2Before: number;
  meanBiasErrorWm2After: number;
  meanBiasPercentBefore: number;
  meanBiasPercentAfter: number;
  rmseWm2Before: number;
  rmseWm2After: number;
  normalizedRmsePercentBefore: number;
  normalizedRmsePercentAfter: number;
};

export type McpAnnualResource = {
  year: number;
  referenceGhiKwhM2: number;
  correctedGhiKwhM2: number;
  adjustmentPercent: number;
  deviationFromMeanPercent: number;
  referenceChecksum: string;
  correctedChecksum: string;
};

export type McpResourceDistribution = {
  yearCount: number;
  meanGhiKwhM2: number;
  standardDeviationKwhM2: number;
  interannualVariabilityPercent: number;
  minimumGhiKwhM2: number;
  maximumGhiKwhM2: number;
  p50GhiKwhM2: number;
  p75GhiKwhM2: number;
  p90GhiKwhM2: number;
};

export type McpExcludedYear = {
  year: number;
  reason: string;
};

export type LongTermMcpResult = {
  modelVersion: typeof MCP_MODEL_VERSION;
  fingerprint: string;
  concurrentYear: number;
  evidenceLevel: McpEvidenceLevel;
  model: MonthlyStationSatelliteAdjustment;
  diagnostics: McpConcurrentDiagnostics;
  annualResources: McpAnnualResource[];
  distribution: McpResourceDistribution;
  adjustedYears: ClimateDataset[];
  tmy: TmyResult;
  excludedYears: McpExcludedYear[];
  warnings: string[];
};

export type McpBuildError = {
  code:
    | "concurrent-year-mismatch"
    | "invalid-concurrent-input"
    | "insufficient-years"
    | "missing-year"
    | "duplicate-year"
    | "incomplete-year"
    | "reference-series-mismatch"
    | "fit-failed"
    | "tmy-failed";
  message: string;
};

export type LongTermMcpOptions = StationSatelliteFitOptions & {
  excludedYears?: readonly McpExcludedYear[];
  daylightThresholdWm2?: number;
};

const EXPECTED_HOURS = 8760;

function round(value: number, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function calendarKey(record: WeatherRecord) {
  return `${record.month}-${record.dayOfMonth}-${record.hour}`;
}

function quantile(values: readonly number[], probability: number) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0];
  const position = Math.max(0, Math.min(1, probability)) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const weight = position - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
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

function errorMetrics(candidate: readonly number[], observed: readonly number[]) {
  const count = Math.min(candidate.length, observed.length);
  if (count === 0) {
    return { mbe: 0, biasPercent: 0, rmse: 0, normalizedRmsePercent: 0 };
  }
  let errorSum = 0;
  let squaredErrorSum = 0;
  let observedSum = 0;
  for (let index = 0; index < count; index += 1) {
    const error = candidate[index] - observed[index];
    errorSum += error;
    squaredErrorSum += error ** 2;
    observedSum += observed[index];
  }
  const observedMean = observedSum / count;
  const mbe = errorSum / count;
  const rmse = Math.sqrt(squaredErrorSum / count);
  return {
    mbe,
    biasPercent: observedMean !== 0 ? (100 * mbe) / observedMean : 0,
    rmse,
    normalizedRmsePercent:
      observedMean !== 0 ? (100 * rmse) / observedMean : 0,
  };
}

export function calculateMcpConcurrentDiagnostics(
  station: ClimateDataset,
  reference: ClimateDataset,
  adjusted: ClimateDataset,
  daylightThresholdWm2: number,
): McpConcurrentDiagnostics {
  const referenceByCalendar = new Map(
    reference.records.map((record) => [calendarKey(record), record]),
  );
  const adjustedByCalendar = new Map(
    adjusted.records.map((record) => [calendarKey(record), record]),
  );
  const observed: number[] = [];
  const before: number[] = [];
  const after: number[] = [];
  let pairedHourCount = 0;
  for (const stationRecord of station.records) {
    const referenceRecord = referenceByCalendar.get(calendarKey(stationRecord));
    const adjustedRecord = adjustedByCalendar.get(calendarKey(stationRecord));
    if (!referenceRecord || !adjustedRecord) continue;
    if (
      ![
        stationRecord.ghiWm2,
        referenceRecord.ghiWm2,
        adjustedRecord.ghiWm2,
      ].every(Number.isFinite)
    ) {
      continue;
    }
    pairedHourCount += 1;
    if (
      Math.max(stationRecord.ghiWm2, referenceRecord.ghiWm2) <
      daylightThresholdWm2
    ) {
      continue;
    }
    observed.push(stationRecord.ghiWm2);
    before.push(referenceRecord.ghiWm2);
    after.push(adjustedRecord.ghiWm2);
  }
  const beforeError = errorMetrics(before, observed);
  const afterError = errorMetrics(after, observed);
  const rBefore = pearson(before, observed);
  const rAfter = pearson(after, observed);
  return {
    pairedHourCount,
    daylightPairCount: observed.length,
    pairedCoveragePercent: round(
      (100 * pairedHourCount) /
        Math.max(1, station.records.length, reference.records.length),
      4,
    ),
    daylightThresholdWm2,
    pearsonRBefore: round(rBefore, 6),
    pearsonRAfter: round(rAfter, 6),
    pearsonRSquaredBefore: round(rBefore ** 2, 6),
    pearsonRSquaredAfter: round(rAfter ** 2, 6),
    meanBiasErrorWm2Before: round(beforeError.mbe, 4),
    meanBiasErrorWm2After: round(afterError.mbe, 4),
    meanBiasPercentBefore: round(beforeError.biasPercent, 4),
    meanBiasPercentAfter: round(afterError.biasPercent, 4),
    rmseWm2Before: round(beforeError.rmse, 4),
    rmseWm2After: round(afterError.rmse, 4),
    normalizedRmsePercentBefore: round(
      beforeError.normalizedRmsePercent,
      4,
    ),
    normalizedRmsePercentAfter: round(
      afterError.normalizedRmsePercent,
      4,
    ),
  };
}

function checksumOf(text: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `mcp-${hash.toString(16).padStart(8, "0")}`;
}

function validateLongTermReferences(
  concurrentReference: ClimateDataset,
  references: readonly ClimateDataset[],
) {
  const errors: McpBuildError[] = [];
  const years = new Set<number>();
  if (references.length < 2) {
    errors.push({
      code: "insufficient-years",
      message:
        "O MCP precisa de pelo menos dois anos históricos completos para compor uma distribuição e um TMY.",
    });
  }
  for (const reference of references) {
    if (reference.year === undefined) {
      errors.push({
        code: "missing-year",
        message: `A série "${reference.label}" não declara o ano de origem.`,
      });
      continue;
    }
    if (years.has(reference.year)) {
      errors.push({
        code: "duplicate-year",
        message: `O ano ${reference.year} foi informado mais de uma vez.`,
      });
    }
    years.add(reference.year);
    if (reference.records.length !== EXPECTED_HOURS) {
      errors.push({
        code: "incomplete-year",
        message: `O ano ${reference.year} possui ${reference.records.length.toLocaleString("pt-BR")} horas; são exigidas 8.760.`,
      });
    }
    if (
      reference.source !== concurrentReference.source ||
      Math.abs(reference.latitude - concurrentReference.latitude) > 1e-6 ||
      Math.abs(reference.longitude - concurrentReference.longitude) > 1e-6 ||
      reference.timeStandard !== concurrentReference.timeStandard ||
      reference.timeZone !== concurrentReference.timeZone ||
      (reference.intervalMinutes ?? 60) !==
        (concurrentReference.intervalMinutes ?? 60)
    ) {
      errors.push({
        code: "reference-series-mismatch",
        message: `O ano ${reference.year} não pertence à mesma fonte, ponto geográfico ou base temporal da referência simultânea.`,
      });
    }
  }
  return errors;
}

export function buildLongTermMcp(
  station: ClimateDataset,
  concurrentReference: ClimateDataset,
  longTermReferences: readonly ClimateDataset[],
  options: LongTermMcpOptions = {},
): { result: LongTermMcpResult | null; errors: McpBuildError[] } {
  const errors: McpBuildError[] = [];
  if (
    station.year === undefined ||
    concurrentReference.year === undefined ||
    station.year !== concurrentReference.year
  ) {
    errors.push({
      code: "concurrent-year-mismatch",
      message:
        "Estação e referência simultânea devem declarar exatamente o mesmo ano civil.",
    });
  }
  if (
    station.records.length !== EXPECTED_HOURS ||
    concurrentReference.records.length !== EXPECTED_HOURS
  ) {
    errors.push({
      code: "invalid-concurrent-input",
      message:
        "O período simultâneo deve conter 8.760 horas completas em cada série.",
    });
  }
  errors.push(
    ...validateLongTermReferences(concurrentReference, longTermReferences),
  );
  if (errors.length > 0) return { result: null, errors };

  let model: MonthlyStationSatelliteAdjustment;
  try {
    model = fitMonthlyStationSatelliteAdjustment(station, concurrentReference, {
      minimumPairedSamplesPerMonth: options.minimumPairedSamplesPerMonth,
    });
  } catch (error) {
    return {
      result: null,
      errors: [
        {
          code: "fit-failed",
          message:
            error instanceof Error
              ? error.message
              : "O ajuste simultâneo não pôde ser estimado.",
        },
      ],
    };
  }

  const adjustedConcurrent = applyMonthlyStationSatelliteAdjustment(
    concurrentReference,
    model,
  );
  const daylightThresholdWm2 = Math.max(
    0,
    options.daylightThresholdWm2 ?? 20,
  );
  const diagnostics = calculateMcpConcurrentDiagnostics(
    station,
    concurrentReference,
    adjustedConcurrent,
    daylightThresholdWm2,
  );
  const orderedReferences = [...longTermReferences].sort(
    (left, right) => left.year! - right.year!,
  );
  const adjustedYears = orderedReferences.map((reference) =>
    applyMonthlyStationSatelliteAdjustment(reference, model),
  );
  const correctedValues = adjustedYears.map(
    (dataset) => dataset.annualGhiKwhM2,
  );
  const mean =
    correctedValues.reduce((sum, value) => sum + value, 0) /
    correctedValues.length;
  const variance =
    correctedValues.length > 1
      ? correctedValues.reduce(
          (sum, value) => sum + (value - mean) ** 2,
          0,
        ) /
        (correctedValues.length - 1)
      : 0;
  const standardDeviation = Math.sqrt(variance);
  const annualResources = adjustedYears.map((corrected, index) => {
    const reference = orderedReferences[index];
    return {
      year: corrected.year!,
      referenceGhiKwhM2: round(reference.annualGhiKwhM2, 4),
      correctedGhiKwhM2: round(corrected.annualGhiKwhM2, 4),
      adjustmentPercent: round(
        reference.annualGhiKwhM2 !== 0
          ? (100 *
              (corrected.annualGhiKwhM2 - reference.annualGhiKwhM2)) /
              reference.annualGhiKwhM2
          : 0,
        4,
      ),
      deviationFromMeanPercent: round(
        mean !== 0 ? (100 * (corrected.annualGhiKwhM2 - mean)) / mean : 0,
        4,
      ),
      referenceChecksum: reference.checksum,
      correctedChecksum: corrected.checksum,
    };
  });
  const distribution: McpResourceDistribution = {
    yearCount: correctedValues.length,
    meanGhiKwhM2: round(mean, 4),
    standardDeviationKwhM2: round(standardDeviation, 4),
    interannualVariabilityPercent: round(
      mean !== 0 ? (100 * standardDeviation) / mean : 0,
      4,
    ),
    minimumGhiKwhM2: round(Math.min(...correctedValues), 4),
    maximumGhiKwhM2: round(Math.max(...correctedValues), 4),
    p50GhiKwhM2: round(quantile(correctedValues, 0.5), 4),
    p75GhiKwhM2: round(quantile(correctedValues, 0.25), 4),
    p90GhiKwhM2: round(quantile(correctedValues, 0.1), 4),
  };

  const tmyInput = adjustedYears.map((dataset) => ({
    ...dataset,
    records: dataset.records.map((record) => ({ ...record })),
    warnings: [...dataset.warnings],
  }));
  const tmyBuild = buildTypicalMeteorologicalYear(tmyInput, {
    label: `TMY MCP ${annualResources[0].year}–${annualResources[annualResources.length - 1].year}`,
    excludedYears: [...(options.excludedYears ?? [])],
  });
  if (!tmyBuild.result) {
    return {
      result: null,
      errors: tmyBuild.errors.map((error) => ({
        code: "tmy-failed" as const,
        message: error.message,
      })),
    };
  }

  const evidenceLevel: McpEvidenceLevel =
    adjustedYears.length >= 15
      ? "long-term-record"
      : adjustedYears.length >= 10
        ? "indicative"
        : "insufficient";
  const warnings = [
    ...(adjustedYears.length < 10
      ? [
          `A distribuição possui somente ${adjustedYears.length} anos; use pelo menos 10 anos completos para uma análise de longo prazo indicativa.`,
        ]
      : adjustedYears.length < 15
        ? [
            `A distribuição possui ${adjustedYears.length} anos; 15 ou mais anos fortalecem a caracterização da variabilidade interanual.`,
          ]
        : []),
    ...(diagnostics.pearsonRBefore < 0.7
      ? [
          `A correlação horária simultânea antes do ajuste é baixa (r=${diagnostics.pearsonRBefore.toFixed(3)}); revise a referência e a representatividade espacial.`,
        ]
      : []),
    ...(diagnostics.normalizedRmsePercentAfter > 30
      ? [
          `O nRMSE horário após o ajuste permanece alto (${diagnostics.normalizedRmsePercentAfter.toFixed(1)}%).`,
        ]
      : []),
    ...(options.excludedYears?.length
      ? [
          `${options.excludedYears.length} ano(s) solicitado(s) ficaram fora da distribuição e permanecem registrados na proveniência.`,
        ]
      : []),
    ...MCP_MODEL_LIMITATIONS,
  ];
  const fingerprint = checksumOf(
    JSON.stringify({
      model: MCP_MODEL_VERSION,
      station: station.checksum,
      concurrentReference: concurrentReference.checksum,
      adjustment: model,
      years: adjustedYears.map((dataset) => [dataset.year, dataset.checksum]),
      excludedYears: options.excludedYears ?? [],
      tmy: tmyBuild.result.dataset.checksum,
    }),
  );

  return {
    result: {
      modelVersion: MCP_MODEL_VERSION,
      fingerprint,
      concurrentYear: station.year!,
      evidenceLevel,
      model,
      diagnostics,
      annualResources,
      distribution,
      adjustedYears,
      tmy: tmyBuild.result,
      excludedYears: [...(options.excludedYears ?? [])],
      warnings,
    },
    errors: [],
  };
}
