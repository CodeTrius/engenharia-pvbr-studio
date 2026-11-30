import {
  applyMonthlyStationSatelliteAdjustment,
  type MonthlyStationSatelliteAdjustment,
} from "./bankable-climate.ts";
import {
  calculateMcpConcurrentDiagnostics,
  type McpConcurrentDiagnostics,
} from "./climate-mcp.ts";
import type { BankableClimateStationAdjustmentSummary } from "./climate-types.ts";
import type { ClimateDataset, WeatherRecord } from "./simulation.ts";

export const MULTI_YEAR_MCP_ADJUSTMENT_VERSION =
  "PVBR multi-year monthly station-satellite adjustment 0.1";
export const MCP_INDEPENDENT_VALIDATION_VERSION =
  "PVBR MCP independent validation 0.1 · temporal holdout";

export type McpConcurrentYearPair = {
  station: ClimateDataset;
  reference: ClimateDataset;
};

export type McpPairValidationError = {
  code:
    | "insufficient-pairs"
    | "missing-year"
    | "year-mismatch"
    | "duplicate-year"
    | "incomplete-year"
    | "temporal-mismatch"
    | "station-series-mismatch"
    | "reference-series-mismatch"
    | "unsupported-source"
    | "quality-rejected"
    | "insufficient-monthly-samples"
    | "fit-domain";
  message: string;
  year?: number;
};

export type MultiYearMcpFitOptions = {
  minimumPairedSamplesPerMonthPerYear?: number;
};

export type McpValidationCriteria = {
  minimumCoveragePercent: number;
  minimumDaylightPairs: number;
  maximumAbsoluteAnnualGhiBiasPercent: number;
  maximumAbsoluteHourlyBiasPercent: number;
  maximumNormalizedRmsePercent: number;
  minimumPearsonR: number;
  minimumPearsonRSquared: number;
};

export const DEFAULT_MCP_VALIDATION_CRITERIA: Readonly<McpValidationCriteria> =
  Object.freeze({
    minimumCoveragePercent: 99,
    minimumDaylightPairs: 3000,
    maximumAbsoluteAnnualGhiBiasPercent: 5,
    maximumAbsoluteHourlyBiasPercent: 10,
    maximumNormalizedRmsePercent: 30,
    minimumPearsonR: 0.8,
    minimumPearsonRSquared: 0.64,
  });

export type McpHoldoutValidationResult = {
  modelVersion: typeof MCP_INDEPENDENT_VALIDATION_VERSION;
  method: "independent-year-holdout";
  status: "passed" | "failed";
  calibrationYears: number[];
  validationYear: number;
  criteria: McpValidationCriteria;
  model: MonthlyStationSatelliteAdjustment;
  diagnostics: McpConcurrentDiagnostics;
  annualGhiBiasBeforePercent: number;
  annualGhiBiasAfterPercent: number;
  correctedReferenceChecksum: string;
  failures: string[];
  fingerprint: string;
  warnings: string[];
};

export type McpLeaveOneYearOutAggregate = {
  meanAbsoluteAnnualGhiBiasPercent: number;
  maximumAbsoluteAnnualGhiBiasPercent: number;
  meanNormalizedRmsePercent: number;
  maximumNormalizedRmsePercent: number;
  minimumPearsonR: number;
  minimumPearsonRSquared: number;
  minimumCoveragePercent: number;
  worstValidationYear: number;
};

export type McpLeaveOneYearOutResult = {
  modelVersion: typeof MCP_INDEPENDENT_VALIDATION_VERSION;
  method: "leave-one-year-out";
  status: "passed" | "failed";
  screeningPassed: boolean;
  certificationEligible: false;
  pairCount: number;
  years: number[];
  criteria: McpValidationCriteria;
  passedFoldCount: number;
  failedFoldCount: number;
  folds: McpHoldoutValidationResult[];
  aggregate: McpLeaveOneYearOutAggregate;
  fingerprint: string;
  completedAt: string;
  warnings: string[];
};

export type McpValidationBuildResult<T> = {
  result: T | null;
  errors: McpPairValidationError[];
};

type MonthlyAccumulator = {
  count: number;
  stationGhi: number;
  referenceGhi: number;
  stationTemperature: number;
  referenceTemperature: number;
  stationWind: number;
  referenceWind: number;
};

const EXPECTED_HOURS = 8760;

function round(value: number, digits = 6) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function checksumOf(prefix: string, value: unknown) {
  const text = JSON.stringify(value);
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `${prefix}-${hash.toString(16).padStart(8, "0")}`;
}

function calendarKey(record: WeatherRecord) {
  return `${record.month}|${record.dayOfMonth}|${round(record.hour, 6).toFixed(6)}`;
}

function relativeBiasPercent(candidate: number, observed: number) {
  return observed !== 0 ? (100 * (candidate - observed)) / observed : 0;
}

function sameLocation(left: ClimateDataset, right: ClimateDataset) {
  return (
    Math.abs(left.latitude - right.latitude) <= 1e-6 &&
    Math.abs(left.longitude - right.longitude) <= 1e-6
  );
}

function sameTemporalBasis(left: ClimateDataset, right: ClimateDataset) {
  return (
    (left.intervalMinutes ?? 60) === (right.intervalMinutes ?? 60) &&
    left.timeStandard === right.timeStandard &&
    (left.timeStandard === "UTC" || left.timeZone === right.timeZone)
  );
}

export function validateMcpConcurrentYearPairs(
  pairs: readonly McpConcurrentYearPair[],
  minimumPairs = 1,
): McpPairValidationError[] {
  const errors: McpPairValidationError[] = [];
  if (pairs.length < minimumPairs) {
    errors.push({
      code: "insufficient-pairs",
      message: `São necessários pelo menos ${minimumPairs} ano(s) simultâneo(s); foram informados ${pairs.length}.`,
    });
    return errors;
  }
  const years = new Set<number>();
  const first = pairs[0];
  for (const pair of pairs) {
    const stationYear = pair.station.year;
    const referenceYear = pair.reference.year;
    if (!Number.isInteger(stationYear) || !Number.isInteger(referenceYear)) {
      errors.push({
        code: "missing-year",
        message:
          "Cada série de estação e referência deve declarar seu ano civil.",
        year: stationYear ?? referenceYear,
      });
      continue;
    }
    if (stationYear !== referenceYear) {
      errors.push({
        code: "year-mismatch",
        message: `A estação de ${stationYear} foi pareada com a referência de ${referenceYear}.`,
        year: stationYear,
      });
      continue;
    }
    const concurrentYear = Number(stationYear);
    if (years.has(concurrentYear)) {
      errors.push({
        code: "duplicate-year",
        message: `O ano simultâneo ${stationYear} aparece mais de uma vez.`,
        year: stationYear,
      });
    }
    years.add(concurrentYear);
    if (
      pair.station.records.length !== EXPECTED_HOURS ||
      pair.reference.records.length !== EXPECTED_HOURS
    ) {
      errors.push({
        code: "incomplete-year",
        message: `O par de ${stationYear} precisa conter 8.760 horas completas em cada série.`,
        year: stationYear,
      });
    }
    if (!sameTemporalBasis(pair.station, pair.reference)) {
      errors.push({
        code: "temporal-mismatch",
        message: `Estação e referência de ${stationYear} não usam a mesma base temporal.`,
        year: stationYear,
      });
    }
    if (
      ["demo", "synthetic-monthly", "tmy"].includes(pair.station.source) ||
      ["demo", "synthetic-monthly", "tmy", "bias-corrected"].includes(
        pair.reference.source,
      )
    ) {
      errors.push({
        code: "unsupported-source",
        message: `O par de ${stationYear} contém uma fonte sintética, TMY ou já corrigida.`,
        year: stationYear,
      });
    }
    if (
      pair.station.quality?.evidenceLevel === "rejected" ||
      pair.reference.quality?.evidenceLevel === "rejected"
    ) {
      errors.push({
        code: "quality-rejected",
        message: `O controle de qualidade rejeitou a estação ou a referência de ${stationYear}.`,
        year: stationYear,
      });
    }
    if (first && pair !== first) {
      if (
        pair.station.source !== first.station.source ||
        !sameLocation(pair.station, first.station) ||
        !sameTemporalBasis(pair.station, first.station)
      ) {
        errors.push({
          code: "station-series-mismatch",
          message: `A estação de ${stationYear} não pertence à mesma campanha dos demais anos.`,
          year: stationYear,
        });
      }
      if (
        pair.reference.source !== first.reference.source ||
        !sameLocation(pair.reference, first.reference) ||
        !sameTemporalBasis(pair.reference, first.reference)
      ) {
        errors.push({
          code: "reference-series-mismatch",
          message: `A referência de ${stationYear} não pertence ao mesmo produto, ponto e base temporal dos demais anos.`,
          year: stationYear,
        });
      }
    }
  }
  return errors;
}

function accumulatePair(
  pair: McpConcurrentYearPair,
  accumulators: MonthlyAccumulator[],
) {
  const referenceByCalendar = new Map(
    pair.reference.records.map((record) => [calendarKey(record), record]),
  );
  for (const stationRecord of pair.station.records) {
    const referenceRecord = referenceByCalendar.get(calendarKey(stationRecord));
    if (!referenceRecord) continue;
    if (
      ![
        stationRecord.ghiWm2,
        referenceRecord.ghiWm2,
        stationRecord.tempAirC,
        referenceRecord.tempAirC,
        stationRecord.windSpeedMs,
        referenceRecord.windSpeedMs,
      ].every(Number.isFinite)
    ) {
      continue;
    }
    const accumulator = accumulators[stationRecord.month - 1];
    if (!accumulator) continue;
    accumulator.count += 1;
    accumulator.stationGhi += stationRecord.ghiWm2;
    accumulator.referenceGhi += referenceRecord.ghiWm2;
    accumulator.stationTemperature += stationRecord.tempAirC;
    accumulator.referenceTemperature += referenceRecord.tempAirC;
    accumulator.stationWind += stationRecord.windSpeedMs;
    accumulator.referenceWind += referenceRecord.windSpeedMs;
  }
}

export function fitMultiYearMonthlyStationSatelliteAdjustment(
  pairs: readonly McpConcurrentYearPair[],
  options: MultiYearMcpFitOptions = {},
): McpValidationBuildResult<MonthlyStationSatelliteAdjustment> {
  const errors = validateMcpConcurrentYearPairs(pairs, 1);
  if (errors.length > 0) return { result: null, errors };
  const accumulators: MonthlyAccumulator[] = Array.from(
    { length: 12 },
    () => ({
      count: 0,
      stationGhi: 0,
      referenceGhi: 0,
      stationTemperature: 0,
      referenceTemperature: 0,
      stationWind: 0,
      referenceWind: 0,
    }),
  );
  for (const pair of pairs) accumulatePair(pair, accumulators);
  const minimumPerYear = options.minimumPairedSamplesPerMonthPerYear ?? 500;
  const minimumTotal = minimumPerYear * pairs.length;
  const monthlyGhiFactors: number[] = [];
  const monthlyTemperatureOffsetsC: number[] = [];
  const monthlyWindFactors: number[] = [];
  for (const [monthIndex, accumulator] of accumulators.entries()) {
    if (accumulator.count < minimumTotal) {
      errors.push({
        code: "insufficient-monthly-samples",
        message: `O mês ${monthIndex + 1} possui ${accumulator.count} pares de calibração; são exigidos ${minimumTotal}.`,
      });
      continue;
    }
    const ghiFactor =
      accumulator.referenceGhi > 0
        ? accumulator.stationGhi / accumulator.referenceGhi
        : Number.NaN;
    const temperatureOffset =
      (accumulator.stationTemperature - accumulator.referenceTemperature) /
      accumulator.count;
    const windFactor =
      accumulator.referenceWind > 0.05 * accumulator.count
        ? accumulator.stationWind / accumulator.referenceWind
        : 1;
    if (!Number.isFinite(ghiFactor) || ghiFactor < 0.5 || ghiFactor > 1.5) {
      errors.push({
        code: "fit-domain",
        message: `O fator GHI do mês ${monthIndex + 1} ficou fora do domínio 0,5–1,5.`,
      });
    }
    if (
      !Number.isFinite(temperatureOffset) ||
      temperatureOffset < -10 ||
      temperatureOffset > 10
    ) {
      errors.push({
        code: "fit-domain",
        message: `O deslocamento térmico do mês ${monthIndex + 1} excedeu ±10 °C.`,
      });
    }
    if (!Number.isFinite(windFactor) || windFactor < 0.25 || windFactor > 4) {
      errors.push({
        code: "fit-domain",
        message: `O fator de vento do mês ${monthIndex + 1} ficou fora do domínio 0,25–4.`,
      });
    }
    monthlyGhiFactors.push(round(ghiFactor, 8));
    monthlyTemperatureOffsetsC.push(round(temperatureOffset, 8));
    monthlyWindFactors.push(round(windFactor, 8));
  }
  if (errors.length > 0) return { result: null, errors };

  const orderedPairs = [...pairs].sort(
    (left, right) => left.station.year! - right.station.year!,
  );
  const stationChecksum = checksumOf(
    "mcp-stations",
    orderedPairs.map((pair) => [pair.station.year, pair.station.checksum]),
  );
  const referenceChecksum = checksumOf(
    "mcp-references",
    orderedPairs.map((pair) => [pair.reference.year, pair.reference.checksum]),
  );
  const stationGhi = accumulators.reduce(
    (sum, month) => sum + month.stationGhi,
    0,
  );
  const referenceGhi = accumulators.reduce(
    (sum, month) => sum + month.referenceGhi,
    0,
  );
  const adjustedGhi = accumulators.reduce(
    (sum, month, index) =>
      sum + month.referenceGhi * monthlyGhiFactors[index],
    0,
  );
  const summary: BankableClimateStationAdjustmentSummary = {
    modelVersion: MULTI_YEAR_MCP_ADJUSTMENT_VERSION,
    stationChecksum,
    referenceChecksum,
    sampleCount: accumulators.reduce((sum, month) => sum + month.count, 0),
    annualGhiBiasBeforePercent: round(
      relativeBiasPercent(referenceGhi, stationGhi),
      4,
    ),
    annualGhiBiasAfterPercent: round(
      relativeBiasPercent(adjustedGhi, stationGhi),
      4,
    ),
    meanAbsoluteMonthlyGhiAdjustmentPercent: round(
      monthlyGhiFactors.reduce(
        (sum, factor) => sum + Math.abs(factor - 1) * 100,
        0,
      ) / 12,
      4,
    ),
    monthlyGhiFactors,
    monthlyTemperatureOffsetsC,
    monthlyWindFactors,
    pairedSamplesByMonth: accumulators.map((month) => month.count),
  };
  return {
    result: {
      modelVersion: MULTI_YEAR_MCP_ADJUSTMENT_VERSION,
      stationChecksum,
      referenceChecksum,
      monthlyGhiFactors,
      monthlyTemperatureOffsetsC,
      monthlyWindFactors,
      pairedSamplesByMonth: accumulators.map((month) => month.count),
      summary,
    },
    errors: [],
  };
}

function mergeCriteria(
  criteria: Partial<McpValidationCriteria> | undefined,
): McpValidationCriteria {
  const merged = { ...DEFAULT_MCP_VALIDATION_CRITERIA, ...(criteria ?? {}) };
  const finite = (value: number, fallback: number) =>
    Number.isFinite(value) ? value : fallback;
  return {
    minimumCoveragePercent: Math.min(
      100,
      Math.max(
        0,
        finite(
          merged.minimumCoveragePercent,
          DEFAULT_MCP_VALIDATION_CRITERIA.minimumCoveragePercent,
        ),
      ),
    ),
    minimumDaylightPairs: Math.max(
      0,
      Math.round(
        finite(
          merged.minimumDaylightPairs,
          DEFAULT_MCP_VALIDATION_CRITERIA.minimumDaylightPairs,
        ),
      ),
    ),
    maximumAbsoluteAnnualGhiBiasPercent: Math.max(
      0,
      finite(
        merged.maximumAbsoluteAnnualGhiBiasPercent,
        DEFAULT_MCP_VALIDATION_CRITERIA.maximumAbsoluteAnnualGhiBiasPercent,
      ),
    ),
    maximumAbsoluteHourlyBiasPercent: Math.max(
      0,
      finite(
        merged.maximumAbsoluteHourlyBiasPercent,
        DEFAULT_MCP_VALIDATION_CRITERIA.maximumAbsoluteHourlyBiasPercent,
      ),
    ),
    maximumNormalizedRmsePercent: Math.max(
      0,
      finite(
        merged.maximumNormalizedRmsePercent,
        DEFAULT_MCP_VALIDATION_CRITERIA.maximumNormalizedRmsePercent,
      ),
    ),
    minimumPearsonR: Math.min(
      1,
      Math.max(
        -1,
        finite(
          merged.minimumPearsonR,
          DEFAULT_MCP_VALIDATION_CRITERIA.minimumPearsonR,
        ),
      ),
    ),
    minimumPearsonRSquared: Math.min(
      1,
      Math.max(
        0,
        finite(
          merged.minimumPearsonRSquared,
          DEFAULT_MCP_VALIDATION_CRITERIA.minimumPearsonRSquared,
        ),
      ),
    ),
  };
}
function annualGhiBias(
  station: ClimateDataset,
  candidate: ClimateDataset,
) {
  const stationByCalendar = new Map(
    station.records.map((record) => [calendarKey(record), record]),
  );
  let observed = 0;
  let predicted = 0;
  for (const record of candidate.records) {
    const stationRecord = stationByCalendar.get(calendarKey(record));
    if (!stationRecord) continue;
    if (
      !Number.isFinite(stationRecord.ghiWm2) ||
      !Number.isFinite(record.ghiWm2)
    ) {
      continue;
    }
    observed += stationRecord.ghiWm2;
    predicted += record.ghiWm2;
  }
  return round(relativeBiasPercent(predicted, observed), 6);
}

function validationFailures(
  diagnostics: McpConcurrentDiagnostics,
  annualBiasAfterPercent: number,
  corrected: ClimateDataset,
  criteria: McpValidationCriteria,
) {
  return [
    ...(diagnostics.pairedCoveragePercent < criteria.minimumCoveragePercent
      ? [
          `Cobertura ${diagnostics.pairedCoveragePercent.toFixed(2)}% < ${criteria.minimumCoveragePercent.toFixed(2)}%.`,
        ]
      : []),
    ...(diagnostics.daylightPairCount < criteria.minimumDaylightPairs
      ? [
          `Somente ${diagnostics.daylightPairCount} pares diurnos; são exigidos ${criteria.minimumDaylightPairs}.`,
        ]
      : []),
    ...(Math.abs(annualBiasAfterPercent) >
    criteria.maximumAbsoluteAnnualGhiBiasPercent
      ? [
          `|Viés anual| ${Math.abs(annualBiasAfterPercent).toFixed(3)}% > ${criteria.maximumAbsoluteAnnualGhiBiasPercent.toFixed(3)}%.`,
        ]
      : []),
    ...(Math.abs(diagnostics.meanBiasPercentAfter) >
    criteria.maximumAbsoluteHourlyBiasPercent
      ? [
          `|Viés horário| ${Math.abs(diagnostics.meanBiasPercentAfter).toFixed(3)}% > ${criteria.maximumAbsoluteHourlyBiasPercent.toFixed(3)}%.`,
        ]
      : []),
    ...(diagnostics.normalizedRmsePercentAfter >
    criteria.maximumNormalizedRmsePercent
      ? [
          `nRMSE ${diagnostics.normalizedRmsePercentAfter.toFixed(3)}% > ${criteria.maximumNormalizedRmsePercent.toFixed(3)}%.`,
        ]
      : []),
    ...(diagnostics.pearsonRAfter < criteria.minimumPearsonR
      ? [
          `Pearson r ${diagnostics.pearsonRAfter.toFixed(4)} < ${criteria.minimumPearsonR.toFixed(4)}.`,
        ]
      : []),
    ...(diagnostics.pearsonRSquaredAfter < criteria.minimumPearsonRSquared
      ? [
          `R² ${diagnostics.pearsonRSquaredAfter.toFixed(4)} < ${criteria.minimumPearsonRSquared.toFixed(4)}.`,
        ]
      : []),
    ...(corrected.quality?.evidenceLevel === "rejected"
      ? [
          `A série corrigida foi rejeitada pelo QC: ${corrected.quality.blockers[0] ?? "bloqueio não especificado"}.`,
        ]
      : []),
  ];
}

export function runMcpIndependentYearHoldout(
  calibrationPairs: readonly McpConcurrentYearPair[],
  validationPair: McpConcurrentYearPair,
  options: {
    criteria?: Partial<McpValidationCriteria>;
    daylightThresholdWm2?: number;
    minimumPairedSamplesPerMonthPerYear?: number;
  } = {},
): McpValidationBuildResult<McpHoldoutValidationResult> {
  const allPairs = [...calibrationPairs, validationPair];
  const errors = validateMcpConcurrentYearPairs(allPairs, 2);
  if (errors.length > 0) return { result: null, errors };
  const fit = fitMultiYearMonthlyStationSatelliteAdjustment(calibrationPairs, {
    minimumPairedSamplesPerMonthPerYear:
      options.minimumPairedSamplesPerMonthPerYear,
  });
  if (!fit.result) return { result: null, errors: fit.errors };
  const criteria = mergeCriteria(options.criteria);
  const corrected = applyMonthlyStationSatelliteAdjustment(
    validationPair.reference,
    fit.result,
  );
  const diagnostics = calculateMcpConcurrentDiagnostics(
    validationPair.station,
    validationPair.reference,
    corrected,
    Math.max(0, options.daylightThresholdWm2 ?? 20),
  );
  const annualGhiBiasBeforePercent = annualGhiBias(
    validationPair.station,
    validationPair.reference,
  );
  const annualGhiBiasAfterPercent = annualGhiBias(
    validationPair.station,
    corrected,
  );
  const failures = validationFailures(
    diagnostics,
    annualGhiBiasAfterPercent,
    corrected,
    criteria,
  );
  const calibrationYears = calibrationPairs
    .map((pair) => pair.station.year!)
    .sort((left, right) => left - right);
  const validationYear = validationPair.station.year!;
  const fingerprint = checksumOf("mcp-holdout", {
    modelVersion: MCP_INDEPENDENT_VALIDATION_VERSION,
    calibration: [...calibrationPairs]
      .sort((left, right) => left.station.year! - right.station.year!)
      .map((pair) => [
        pair.station.year,
        pair.station.checksum,
        pair.reference.checksum,
      ]),
    validation: [
      validationYear,
      validationPair.station.checksum,
      validationPair.reference.checksum,
    ],
    criteria,
    model: {
      stationChecksum: fit.result.stationChecksum,
      referenceChecksum: fit.result.referenceChecksum,
      ghi: fit.result.monthlyGhiFactors,
      temperature: fit.result.monthlyTemperatureOffsetsC,
      wind: fit.result.monthlyWindFactors,
    },
    diagnostics,
    annualGhiBiasBeforePercent,
    annualGhiBiasAfterPercent,
    correctedChecksum: corrected.checksum,
    failures,
  });
  return {
    result: {
      modelVersion: MCP_INDEPENDENT_VALIDATION_VERSION,
      method: "independent-year-holdout",
      status: failures.length > 0 ? "failed" : "passed",
      calibrationYears,
      validationYear,
      criteria,
      model: fit.result,
      diagnostics,
      annualGhiBiasBeforePercent,
      annualGhiBiasAfterPercent,
      correctedReferenceChecksum: corrected.checksum,
      failures,
      fingerprint,
      warnings: [
        "O ano de validação não participou do ajuste dos fatores mensais.",
        "Os limites são critérios de triagem configuráveis do PVBR, não uma norma de certificação ou parecer bancário.",
        "A validação temporal não substitui revisão da representatividade espacial, calibração dos sensores e auditoria independente.",
      ],
    },
    errors: [],
  };
}

export function runMcpLeaveOneYearOutValidation(
  pairs: readonly McpConcurrentYearPair[],
  options: {
    criteria?: Partial<McpValidationCriteria>;
    daylightThresholdWm2?: number;
    minimumPairedSamplesPerMonthPerYear?: number;
    completedAt?: string;
  } = {},
): McpValidationBuildResult<McpLeaveOneYearOutResult> {
  const errors = validateMcpConcurrentYearPairs(pairs, 3);
  if (errors.length > 0) return { result: null, errors };
  const orderedPairs = [...pairs].sort(
    (left, right) => left.station.year! - right.station.year!,
  );
  const folds: McpHoldoutValidationResult[] = [];
  for (const validationPair of orderedPairs) {
    const calibrationPairs = orderedPairs.filter(
      (pair) => pair !== validationPair,
    );
    const fold = runMcpIndependentYearHoldout(
      calibrationPairs,
      validationPair,
      options,
    );
    if (!fold.result) return { result: null, errors: fold.errors };
    folds.push(fold.result);
  }
  const worst = [...folds].sort(
    (left, right) =>
      right.diagnostics.normalizedRmsePercentAfter -
        left.diagnostics.normalizedRmsePercentAfter ||
      Math.abs(right.annualGhiBiasAfterPercent) -
        Math.abs(left.annualGhiBiasAfterPercent) ||
      left.validationYear - right.validationYear,
  )[0];
  const criteria = mergeCriteria(options.criteria);
  const aggregate: McpLeaveOneYearOutAggregate = {
    meanAbsoluteAnnualGhiBiasPercent: round(
      folds.reduce(
        (sum, fold) => sum + Math.abs(fold.annualGhiBiasAfterPercent),
        0,
      ) / folds.length,
    ),
    maximumAbsoluteAnnualGhiBiasPercent: round(
      Math.max(...folds.map((fold) => Math.abs(fold.annualGhiBiasAfterPercent))),
    ),
    meanNormalizedRmsePercent: round(
      folds.reduce(
        (sum, fold) => sum + fold.diagnostics.normalizedRmsePercentAfter,
        0,
      ) / folds.length,
    ),
    maximumNormalizedRmsePercent: round(
      Math.max(
        ...folds.map(
          (fold) => fold.diagnostics.normalizedRmsePercentAfter,
        ),
      ),
    ),
    minimumPearsonR: round(
      Math.min(...folds.map((fold) => fold.diagnostics.pearsonRAfter)),
    ),
    minimumPearsonRSquared: round(
      Math.min(
        ...folds.map((fold) => fold.diagnostics.pearsonRSquaredAfter),
      ),
    ),
    minimumCoveragePercent: round(
      Math.min(
        ...folds.map((fold) => fold.diagnostics.pairedCoveragePercent),
      ),
    ),
    worstValidationYear: worst.validationYear,
  };
  const failedFoldCount = folds.filter(
    (fold) => fold.status === "failed",
  ).length;
  const fingerprint = checksumOf("mcp-loyo", {
    modelVersion: MCP_INDEPENDENT_VALIDATION_VERSION,
    criteria,
    folds: folds.map((fold) => [
      fold.validationYear,
      fold.fingerprint,
      fold.status,
    ]),
    aggregate,
  });
  return {
    result: {
      modelVersion: MCP_INDEPENDENT_VALIDATION_VERSION,
      method: "leave-one-year-out",
      status: failedFoldCount > 0 ? "failed" : "passed",
      screeningPassed: failedFoldCount === 0,
      certificationEligible: false,
      pairCount: orderedPairs.length,
      years: orderedPairs.map((pair) => pair.station.year!),
      criteria,
      passedFoldCount: folds.length - failedFoldCount,
      failedFoldCount,
      folds,
      aggregate,
      fingerprint,
      completedAt: options.completedAt ?? new Date().toISOString(),
      warnings: [
        "Cada ano foi validado por um modelo treinado somente nos demais anos; nenhuma observação do ano retido entrou no ajuste daquele fold.",
        "Leave-one-year-out mede transferência temporal dentro da mesma campanha e produto de referência; não é validação por entidade independente.",
        "Mesmo com todos os folds aprovados, certificationEligible permanece falso até revisão externa, evidência de calibração dos sensores e representatividade espacial documentada.",
      ],
    },
    errors: [],
  };
}
