import type { HourlySimulationTraceRecord } from "./simulation.ts";

export const PARITY_MODEL_VERSION = "PVBR Parity 0.1";

export type ParitySource = "pvsyst" | "measured";
export type HourlyTimestampConvention = "interval-start" | "interval-center" | "interval-end";
export type ParityEnergyBasis = "pv-generation" | "net-grid" | "export";
export type ParityStage =
  | "ghi"
  | "poa"
  | "effective-poa"
  | "dc-array"
  | "ac-inverter"
  | "grid";

export const PARITY_STAGE_METADATA: Record<ParityStage, { label: string; unit: string }> = {
  ghi: { label: "GHI", unit: "kWh/m²" },
  poa: { label: "POA incidente", unit: "kWh/m²" },
  "effective-poa": { label: "POA efetiva", unit: "kWh/m²" },
  "dc-array": { label: "Energia DC do arranjo", unit: "kWh" },
  "ac-inverter": { label: "Saída AC do inversor", unit: "kWh" },
  grid: { label: "Energia no ponto de conexão", unit: "kWh" },
};

export type HourlyReferenceRecord = {
  hourIndex: number;
  month: number;
  day: number;
  hourCenter: number;
  values: Partial<Record<ParityStage, number>>;
};

export type HourlyReferenceDataset = {
  modelVersion: typeof PARITY_MODEL_VERSION;
  source: ParitySource;
  label: string;
  basis: ParityEnergyBasis;
  timestampConvention: HourlyTimestampConvention;
  records: HourlyReferenceRecord[];
  availableStages: ParityStage[];
  checksum: string;
  importedAt: string;
  coveragePercent: number;
  duplicateHours: number[];
  missingHours: number[];
  invalidRowCount: number;
  warnings: string[];
};

export type HourlyReferenceParseResult = {
  dataset: HourlyReferenceDataset | null;
  errors: string[];
  warnings: string[];
};

export type HourlyComparisonMetric = {
  count: number;
  referenceTotal: number;
  simulatedTotal: number;
  meanBias: number;
  meanAbsoluteError: number;
  rootMeanSquareError: number;
  normalizedRmsePercent: number;
  meanBiasPercent: number;
  correlation: number | null;
  coefficientOfDetermination: number | null;
};

export type HourlyStageComparison = {
  stage: ParityStage;
  label: string;
  unit: string;
  metric: HourlyComparisonMetric;
  calibrationPartition: HourlyComparisonMetric | null;
  validationPartition: HourlyComparisonMetric | null;
};

export type HourlyResidual = {
  hourIndex: number;
  reference: number;
  simulated: number;
  delta: number;
};

export type HourlyParityResult = {
  modelVersion: typeof PARITY_MODEL_VERSION;
  source: ParitySource;
  label: string;
  basis: ParityEnergyBasis;
  referenceChecksum: string;
  simulationInputFingerprint: string;
  comparedAt: string;
  alignedHourCount: number;
  coveragePercent: number;
  primaryStage: ParityStage;
  stages: HourlyStageComparison[];
  largestResiduals: HourlyResidual[];
  verdict: "within-tolerance" | "attention" | "outside-tolerance" | "insufficient-data";
  tolerancePercent: number;
  warnings: string[];
};

const STAGE_ALIASES: Record<ParityStage, string[]> = {
  ghi: ["globhor", "glob_hor", "ghi", "global_horizontal", "global_horizontal_irradiance"],
  poa: ["globinc", "glob_inc", "poa", "plane_of_array", "global_incident"],
  "effective-poa": ["globeff", "glob_eff", "poa_effective", "effective_poa", "global_effective"],
  "dc-array": ["earray", "e_array", "earrmpp", "e_arr_mpp", "array_energy", "dc_array", "dc_energy"],
  "ac-inverter": ["eoutinv", "e_out_inv", "inverter_output", "ac_inverter", "inverter_energy"],
  grid: ["e_grid", "egrid", "grid_energy", "meter_energy", "pv_generation", "generation", "energy"],
};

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
  const cleaned = value.trim().replace(/\s/g, "");
  if (!cleaned || /^(nan|null|n\/a|---)$/i.test(cleaned)) return null;
  const normalized = cleaned.includes(",") && cleaned.includes(".")
    ? cleaned.lastIndexOf(",") > cleaned.lastIndexOf(".")
      ? cleaned.replace(/\./g, "").replace(",", ".")
      : cleaned.replace(/,/g, "")
    : cleaned.replace(",", ".");
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

function checksum(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}

function findColumn(headers: string[], aliases: string[]) {
  return headers.findIndex((header) => aliases.some((alias) => header === alias || header.startsWith(`${alias}_`)));
}

function stageColumn(headers: string[], stage: ParityStage) {
  return findColumn(headers, STAGE_ALIASES[stage]);
}

function inferMultiplier(stage: ParityStage, heading: string, unitCell: string) {
  const unit = `${heading} ${unitCell}`.toLowerCase().replace(/²/g, "2");
  const irradiance = stage === "ghi" || stage === "poa" || stage === "effective-poa";
  if (irradiance) {
    if (/kwh\s*\/?\s*m2/.test(unit)) return 1;
    if (/wh\s*\/?\s*m2/.test(unit) || /w\s*\/?\s*m2/.test(unit)) return 0.001;
    return 0.001;
  }
  if (/mwh/.test(unit)) return 1000;
  if (/(^|[^k])wh/.test(unit)) return 0.001;
  return 1;
}

function parseHour(value: string) {
  const match = value.trim().match(/^(\d{1,2})(?::(\d{1,2}))?(?::\d{1,2})?$/);
  if (match) return Number(match[1]) + Number(match[2] ?? 0) / 60;
  return parseNumber(value);
}

function parseDate(value: string) {
  const text = value.trim();
  let match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T]+(.+))?$/);
  if (match) return { month: Number(match[2]), day: Number(match[3]), hour: match[4] ? parseHour(match[4]) : null };
  match = text.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?(?:[ T]+(.+))?$/);
  if (match) return { month: Number(match[2]), day: Number(match[1]), hour: match[4] ? parseHour(match[4]) : null };
  return null;
}

function canonicalHour(month: number, day: number, rawHour: number, convention: HourlyTimestampConvention) {
  const centeredHour = convention === "interval-start"
    ? rawHour + 0.5
    : convention === "interval-end"
      ? rawHour - 0.5
      : rawHour;
  const start = Date.UTC(2001, 0, 1);
  const timestamp = Date.UTC(2001, month - 1, day) + centeredHour * 3_600_000;
  const hourIndex = Math.floor((timestamp - start) / 3_600_000);
  const normalized = new Date(start + hourIndex * 3_600_000);
  return {
    hourIndex,
    month: normalized.getUTCMonth() + 1,
    day: normalized.getUTCDate(),
    hourCenter: normalized.getUTCHours() + 0.5,
  };
}

export function parseHourlyReferenceCsv(
  text: string,
  options: {
    source: ParitySource;
    label: string;
    basis: ParityEnergyBasis;
    timestampConvention: HourlyTimestampConvention;
    importedAt?: string;
  },
): HourlyReferenceParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim());
  if (!lines.length) return { dataset: null, errors: ["O arquivo está vazio."], warnings };
  const delimiter = [";", "\t", ","]
    .map((candidate) => ({ candidate, count: lines.slice(0, 30).reduce((sum, line) => sum + splitCsvLine(line, candidate).length - 1, 0) }))
    .sort((a, b) => b.count - a.count)[0].candidate;
  let headerIndex = -1;
  let headers: string[] = [];
  let originalHeaders: string[] = [];
  const stages = Object.keys(PARITY_STAGE_METADATA) as ParityStage[];
  for (let index = 0; index < Math.min(80, lines.length); index += 1) {
    originalHeaders = splitCsvLine(lines[index], delimiter);
    headers = originalHeaders.map(normalizeHeader);
    const hasDate = findColumn(headers, ["timestamp", "datetime", "date_time", "date", "data"]) >= 0;
    const hasCalendar = findColumn(headers, ["month", "mes"]) >= 0 && findColumn(headers, ["day", "dia"]) >= 0;
    if ((hasDate || hasCalendar) && stages.some((stage) => stageColumn(headers, stage) >= 0)) {
      headerIndex = index;
      break;
    }
  }
  if (headerIndex < 0) {
    return { dataset: null, errors: ["Não encontrei cabeçalho com data/hora e uma grandeza reconhecida (GlobHor, GlobInc, GlobEff, EArray, EOutInv ou E_Grid)."], warnings };
  }
  const timestampIndex = findColumn(headers, ["timestamp", "datetime", "date_time"]);
  const dateIndex = timestampIndex >= 0 ? timestampIndex : findColumn(headers, ["date", "data"]);
  const monthIndex = findColumn(headers, ["month", "mes"]);
  const dayIndex = findColumn(headers, ["day", "dia"]);
  const hourIndex = findColumn(headers, ["hour", "hora", "time"]);
  const stageIndexes = new Map<ParityStage, number>();
  for (const stage of stages) {
    const index = stageColumn(headers, stage);
    if (index >= 0) stageIndexes.set(stage, index);
  }
  const possibleUnits = splitCsvLine(lines[headerIndex + 1] ?? "", delimiter);
  const unitRow = possibleUnits.filter((cell) => /(?:k?wh|mwh|kw|w\/m|kwh\/m)/i.test(cell)).length >= 1
    ? possibleUnits
    : [];
  const records: HourlyReferenceRecord[] = [];
  let invalidRowCount = 0;
  let leapDayCount = 0;
  const duplicates: number[] = [];
  const seen = new Set<number>();
  for (let lineIndex = headerIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    if (lineIndex === headerIndex + 1 && unitRow.length) continue;
    const cells = splitCsvLine(lines[lineIndex], delimiter);
    const parsedDate = dateIndex >= 0 ? parseDate(cells[dateIndex] ?? "") : null;
    const month = parsedDate?.month ?? (monthIndex >= 0 ? parseNumber(cells[monthIndex] ?? "") : null);
    const day = parsedDate?.day ?? (dayIndex >= 0 ? parseNumber(cells[dayIndex] ?? "") : null);
    const hour = parsedDate?.hour ?? (hourIndex >= 0 ? parseHour(cells[hourIndex] ?? "") : null);
    if (month === 2 && day === 29) {
      leapDayCount += 1;
      continue;
    }
    if (month === null || day === null || hour === null) {
      invalidRowCount += 1;
      continue;
    }
    const canonical = canonicalHour(month, day, hour, options.timestampConvention);
    if (canonical.hourIndex < 0 || canonical.hourIndex >= 8760) {
      invalidRowCount += 1;
      continue;
    }
    const values: Partial<Record<ParityStage, number>> = {};
    for (const [stage, columnIndex] of stageIndexes) {
      const parsed = parseNumber(cells[columnIndex] ?? "");
      if (parsed === null) continue;
      values[stage] = parsed * inferMultiplier(stage, originalHeaders[columnIndex] ?? "", unitRow[columnIndex] ?? "");
    }
    if (!Object.keys(values).length) {
      invalidRowCount += 1;
      continue;
    }
    if (seen.has(canonical.hourIndex)) {
      duplicates.push(canonical.hourIndex);
      continue;
    }
    seen.add(canonical.hourIndex);
    records.push({ ...canonical, values });
  }
  records.sort((a, b) => a.hourIndex - b.hourIndex);
  if (!records.length) errors.push("Nenhum registro horário válido foi encontrado.");
  if (duplicates.length) errors.push(`Existem ${duplicates.length} hora(s) duplicada(s); corrija a convenção temporal ou o arquivo.`);
  const missingHours = Array.from({ length: 8760 }, (_, index) => index).filter((index) => !seen.has(index));
  const availableStages = stages.filter((stage) => records.some((record) => record.values[stage] !== undefined));
  if (invalidRowCount) warnings.push(`${invalidRowCount} linha(s) sem data/hora ou valor útil foram ignoradas.`);
  if (leapDayCount) warnings.push(`${leapDayCount} registro(s) de 29/02 foram removidos para alinhar o ano canônico de 8.760 horas.`);
  if (missingHours.length) warnings.push(`Cobertura incompleta: faltam ${missingHours.length} hora(s) no ano canônico.`);
  if (errors.length) return { dataset: null, errors, warnings };
  return {
    dataset: {
      modelVersion: PARITY_MODEL_VERSION,
      source: options.source,
      label: options.label,
      basis: options.basis,
      timestampConvention: options.timestampConvention,
      records,
      availableStages,
      checksum: checksum(text),
      importedAt: options.importedAt ?? new Date().toISOString(),
      coveragePercent: (seen.size / 8760) * 100,
      duplicateHours: duplicates,
      missingHours,
      invalidRowCount,
      warnings,
    },
    errors,
    warnings,
  };
}

function metric(reference: number[], simulated: number[]): HourlyComparisonMetric | null {
  if (!reference.length || reference.length !== simulated.length) return null;
  const residuals = simulated.map((value, index) => value - reference[index]);
  const referenceTotal = reference.reduce((sum, value) => sum + value, 0);
  const simulatedTotal = simulated.reduce((sum, value) => sum + value, 0);
  const referenceMean = referenceTotal / reference.length;
  const simulatedMean = simulatedTotal / simulated.length;
  const meanBias = residuals.reduce((sum, value) => sum + value, 0) / residuals.length;
  const meanAbsoluteError = residuals.reduce((sum, value) => sum + Math.abs(value), 0) / residuals.length;
  const rootMeanSquareError = Math.sqrt(residuals.reduce((sum, value) => sum + value * value, 0) / residuals.length);
  const covariance = reference.reduce((sum, value, index) => sum + (value - referenceMean) * (simulated[index] - simulatedMean), 0);
  const referenceVariance = reference.reduce((sum, value) => sum + (value - referenceMean) ** 2, 0);
  const simulatedVariance = simulated.reduce((sum, value) => sum + (value - simulatedMean) ** 2, 0);
  const correlation = referenceVariance > 0 && simulatedVariance > 0
    ? covariance / Math.sqrt(referenceVariance * simulatedVariance)
    : null;
  return {
    count: reference.length,
    referenceTotal,
    simulatedTotal,
    meanBias,
    meanAbsoluteError,
    rootMeanSquareError,
    normalizedRmsePercent: Math.abs(referenceMean) > 1e-12 ? (rootMeanSquareError / Math.abs(referenceMean)) * 100 : 0,
    meanBiasPercent: Math.abs(referenceMean) > 1e-12 ? (meanBias / Math.abs(referenceMean)) * 100 : 0,
    correlation,
    coefficientOfDetermination: correlation === null ? null : correlation * correlation,
  };
}

function simulatedValue(trace: HourlySimulationTraceRecord, stage: ParityStage, basis: ParityEnergyBasis) {
  switch (stage) {
    case "ghi": return trace.ghiKwhM2;
    case "poa": return trace.poaKwhM2;
    case "effective-poa": return trace.effectivePoaKwhM2;
    case "dc-array": return trace.afterDcWiringKwh;
    case "ac-inverter": return trace.inverterClippedKwh;
    case "grid":
      return basis === "net-grid"
        ? trace.netGridEnergyKwh
        : basis === "export"
          ? trace.exportKwh
          : trace.pvGenerationKwh;
  }
}

export function compareHourlyReference(
  trace: HourlySimulationTraceRecord[],
  simulationInputFingerprint: string,
  reference: HourlyReferenceDataset,
  tolerancePercent = reference.source === "pvsyst" ? 2 : 8,
): HourlyParityResult {
  const traceByHour = new Map(trace.map((record) => [record.hourIndex, record]));
  const stages: HourlyStageComparison[] = [];
  for (const stage of reference.availableStages) {
    const pairs = reference.records.flatMap((record) => {
      const referenceValue = record.values[stage];
      const simulated = traceByHour.get(record.hourIndex);
      return referenceValue === undefined || !simulated
        ? []
        : [{ hourIndex: record.hourIndex, reference: referenceValue, simulated: simulatedValue(simulated, stage, reference.basis) }];
    });
    const all = metric(pairs.map((pair) => pair.reference), pairs.map((pair) => pair.simulated));
    if (!all) continue;
    const splitIndex = Math.max(1, Math.floor(pairs.length * 0.7));
    const calibration = pairs.slice(0, splitIndex);
    const validation = pairs.slice(splitIndex);
    stages.push({
      stage,
      ...PARITY_STAGE_METADATA[stage],
      metric: all,
      calibrationPartition: metric(calibration.map((pair) => pair.reference), calibration.map((pair) => pair.simulated)),
      validationPartition: metric(validation.map((pair) => pair.reference), validation.map((pair) => pair.simulated)),
    });
  }
  if (!stages.length) throw new Error("Nenhuma grandeza do arquivo pôde ser alinhada à trilha horária PVBR.");
  const priority: ParityStage[] = ["grid", "ac-inverter", "dc-array", "effective-poa", "poa", "ghi"];
  const primaryStage = priority.find((stage) => stages.some((result) => result.stage === stage)) ?? stages[0].stage;
  const primary = stages.find((stage) => stage.stage === primaryStage)!;
  const alignedRecords = reference.records.filter((record) => traceByHour.has(record.hourIndex));
  const requiredCoverage = reference.source === "pvsyst" ? 99 : 80;
  const annualBiasPercent = primary.metric.referenceTotal !== 0
    ? Math.abs((primary.metric.simulatedTotal - primary.metric.referenceTotal) / primary.metric.referenceTotal) * 100
    : Math.abs(primary.metric.meanBiasPercent);
  const verdict = reference.coveragePercent < requiredCoverage
    ? "insufficient-data"
    : annualBiasPercent <= tolerancePercent && primary.metric.normalizedRmsePercent <= tolerancePercent * 3
      ? "within-tolerance"
      : annualBiasPercent <= tolerancePercent * 2 && primary.metric.normalizedRmsePercent <= tolerancePercent * 6
        ? "attention"
        : "outside-tolerance";
  const primaryPairs = reference.records.flatMap((record) => {
    const referenceValue = record.values[primaryStage];
    const simulated = traceByHour.get(record.hourIndex);
    return referenceValue === undefined || !simulated
      ? []
      : [{ hourIndex: record.hourIndex, reference: referenceValue, simulated: simulatedValue(simulated, primaryStage, reference.basis), delta: simulatedValue(simulated, primaryStage, reference.basis) - referenceValue }];
  });
  return {
    modelVersion: PARITY_MODEL_VERSION,
    source: reference.source,
    label: reference.label,
    basis: reference.basis,
    referenceChecksum: reference.checksum,
    simulationInputFingerprint,
    comparedAt: new Date().toISOString(),
    alignedHourCount: alignedRecords.length,
    coveragePercent: reference.coveragePercent,
    primaryStage,
    stages,
    largestResiduals: primaryPairs.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 24),
    verdict,
    tolerancePercent,
    warnings: [
      ...reference.warnings,
      `Partição de auditoria: primeiras 70% das horas alinhadas para calibração exploratória e 30% finais para validação fora da amostra.`,
      ...(reference.source === "pvsyst"
        ? ["Paridade exige o mesmo arquivo climático, convenção temporal, componentes e opções de modelo; o resultado não licencia nem reproduz algoritmos proprietários."]
        : ["Antes de calibrar, classifique falhas de medidor, indisponibilidade externa, curtailment e intervenções operacionais."]),
    ],
  };
}
