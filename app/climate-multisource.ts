import {
  applyMonthlyStationSatelliteAdjustment,
  fitMonthlyStationSatelliteAdjustment,
} from "./bankable-climate.ts";
import {
  buildLongTermMcp,
  calculateMcpConcurrentDiagnostics,
  type LongTermMcpOptions,
  type LongTermMcpResult,
  type McpConcurrentDiagnostics,
} from "./climate-mcp.ts";
import {
  DEFAULT_MCP_VALIDATION_CRITERIA,
  type McpValidationCriteria,
} from "./climate-mcp-validation.ts";
import type {
  MultiSourceClimateConsensusSummary,
  MultiSourceClimateProviderId,
} from "./climate-types.ts";
import {
  DEFAULT_UNCERTAINTY_BUDGET,
  type EconomicConfiguration,
} from "./economic.ts";
import type { ElectricalConfiguration } from "./electrical.ts";
import {
  runMcpEnergyPxxSimulation,
  type McpEnergyBuildResult,
} from "./mcp-energy.ts";
import type { ModuleLayoutConfiguration } from "./module-layout.ts";
import type { PlantConfiguration } from "./plant.ts";
import type { NearShadingSceneConfiguration } from "./shading.ts";
import {
  weatherRecordsChecksum,
  type ClimateDataset,
  type SimulationConfiguration,
  type WeatherRecord,
} from "./simulation.ts";

export const NSRDB_CSV_PARSER_VERSION = "PVBR NSRDB CSV 0.1";
export const ERA5_POINT_PARSER_VERSION = "PVBR ERA5 hourly point 0.1";
export const MULTI_SOURCE_CLIMATE_MODEL_VERSION =
  "PVBR multi-source climate consensus 0.1";
export const MULTI_SOURCE_HOLDOUT_VERSION =
  "PVBR multi-source provider holdout 0.1";
export const MULTI_SOURCE_MCP_VERSION = "PVBR multi-source MCP bridge 0.1";

const PROVIDERS: readonly MultiSourceClimateProviderId[] = [
  "pvgis",
  "nsrdb",
  "era5",
];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export type ClimateProviderParseResult = {
  dataset: ClimateDataset | null;
  errors: string[];
  warnings: string[];
};

export type NsrdbParseOptions = {
  fileName: string;
  parsedAt?: string;
  product?: string;
  latitude?: number;
  longitude?: number;
  timeStandard?: "UTC" | "LST";
};

export type Era5HourlyPoint = {
  timestampUtc: string;
  surfaceSolarRadiationDownwardsJm2: number;
  temperatureK: number;
  uWind10mMs: number;
  vWind10mMs: number;
};

export type Era5ParseOptions = {
  year: number;
  latitude: number;
  longitude: number;
  requestedLatitude?: number;
  requestedLongitude?: number;
  retrievedAt?: string;
  datasetVersion?: string;
  timestampConvention?: "interval-start" | "interval-end";
};

export type MultiSourceClimateInput = {
  provider: MultiSourceClimateProviderId;
  dataset: ClimateDataset;
  weight?: number;
};

export type MultiSourceValidationCode =
  | "insufficient-sources"
  | "duplicate-provider"
  | "provider-mismatch"
  | "missing-year"
  | "year-mismatch"
  | "interval-mismatch"
  | "temporal-mismatch"
  | "location-mismatch"
  | "incomplete-year"
  | "calendar-mismatch"
  | "invalid-weight"
  | "quality-rejected";

export type MultiSourceValidationError = {
  code: MultiSourceValidationCode;
  message: string;
  provider?: MultiSourceClimateProviderId;
  year?: number;
};

export type MultiSourceComparisonCriteria = {
  maximumAbsoluteAnnualGhiDifferencePercent: number;
  maximumMeanAbsoluteMonthlyGhiDifferencePercent: number;
  maximumHourlyNormalizedRmsePercent: number;
  minimumHourlyPearsonR: number;
};

export const DEFAULT_MULTI_SOURCE_COMPARISON_CRITERIA:
Readonly<MultiSourceComparisonCriteria> = Object.freeze({
  maximumAbsoluteAnnualGhiDifferencePercent: 10,
  maximumMeanAbsoluteMonthlyGhiDifferencePercent: 15,
  maximumHourlyNormalizedRmsePercent: 40,
  minimumHourlyPearsonR: 0.7,
});

export type MultiSourcePairComparison = {
  leftProvider: MultiSourceClimateProviderId;
  rightProvider: MultiSourceClimateProviderId;
  pairedRecordCount: number;
  daylightPairCount: number;
  annualGhiDifferencePercent: number;
  monthlyGhiDifferencePercent: number[];
  meanAbsoluteMonthlyGhiDifferencePercent: number;
  hourlyPearsonR: number;
  hourlyPearsonRSquared: number;
  hourlyRmseWm2: number;
  hourlyNormalizedRmsePercent: number;
  meanTemperatureDifferenceC: number;
  meanWindDifferenceMs: number;
  failures: string[];
};

export type MultiSourceComparisonResult = {
  modelVersion: typeof MULTI_SOURCE_CLIMATE_MODEL_VERSION;
  year: number;
  criteria: MultiSourceComparisonCriteria;
  comparisons: MultiSourcePairComparison[];
  screeningPassed: boolean;
  fingerprint: string;
};

export type MultiSourceConsensusResult = {
  modelVersion: typeof MULTI_SOURCE_CLIMATE_MODEL_VERSION;
  dataset: ClimateDataset;
  comparison: MultiSourceComparisonResult;
  summary: MultiSourceClimateConsensusSummary;
  sourceAnnualGhiKwhM2: Record<MultiSourceClimateProviderId, number | null>;
  warnings: string[];
};

export type MultiSourceBuildResult<T> = {
  result: T | null;
  errors: MultiSourceValidationError[];
};

type NsrdbRawRecord = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  ghi: number;
  dni: number;
  dhi: number;
  temperature: number;
  wind: number;
};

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

function normalizeHeader(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function splitCsvLine(line: string) {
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
    } else if (character === "," && !quoted) {
      values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  values.push(current.trim());
  return values;
}

function finiteNumber(value: string | undefined) {
  const parsed = Number(value?.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function daysBeforeMonth(month: number) {
  return DAYS_IN_MONTH.slice(0, month - 1).reduce(
    (sum, days) => sum + days,
    0,
  );
}

function timeKey(month: number, day: number, hour: number, minute: number) {
  return `${month}|${day}|${hour}|${minute}`;
}

function recordKey(record: WeatherRecord) {
  return `${record.month}|${record.dayOfMonth}|${record.hour.toFixed(6)}`;
}

function expectedParts(intervalMinutes: 10 | 30 | 60) {
  const parts: Array<{
    month: number;
    day: number;
    hour: number;
    minute: number;
    dayOfYear: number;
    centerHour: number;
  }> = [];
  for (let month = 1; month <= 12; month += 1) {
    for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day += 1) {
      for (let minuteOfDay = 0; minuteOfDay < 1440; minuteOfDay += intervalMinutes) {
        const hour = Math.floor(minuteOfDay / 60);
        const minute = minuteOfDay % 60;
        parts.push({
          month,
          day,
          hour,
          minute,
          dayOfYear: daysBeforeMonth(month) + day,
          centerHour: hour + minute / 60 + intervalMinutes / 120,
        });
      }
    }
  }
  return parts;
}

function validCoordinates(latitude: number, longitude: number) {
  return (
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180
  );
}

function annualGhi(records: readonly WeatherRecord[], intervalMinutes: number) {
  return (
    records.reduce((sum, record) => sum + record.ghiWm2, 0) *
    (intervalMinutes / 60) /
    1000
  );
}

function meanTemperature(records: readonly WeatherRecord[]) {
  return records.reduce((sum, record) => sum + record.tempAirC, 0) /
    Math.max(1, records.length);
}

function metadataNumber(
  metadata: Map<string, string>,
  aliases: readonly string[],
) {
  for (const alias of aliases) {
    const value = finiteNumber(metadata.get(alias));
    if (value !== null) return value;
  }
  return null;
}

export function parseNsrdbCsv(
  csvText: string,
  options: NsrdbParseOptions,
): ClimateProviderParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  const dataHeaderIndex = lines.findIndex((line) => {
    const columns = splitCsvLine(line).map(normalizeHeader);
    return ["year", "month", "day", "hour", "minute", "ghi"].every(
      (column) => columns.includes(column),
    );
  });
  if (dataHeaderIndex < 0) {
    return {
      dataset: null,
      errors: ["O CSV NSRDB não contém o cabeçalho horário obrigatório."],
      warnings,
    };
  }
  const metadata = new Map<string, string>();
  if (dataHeaderIndex >= 2) {
    const names = splitCsvLine(lines[0]).map(normalizeHeader);
    const values = splitCsvLine(lines[1]);
    names.forEach((name, index) => metadata.set(name, values[index] ?? ""));
  }
  const columns = splitCsvLine(lines[dataHeaderIndex]).map(normalizeHeader);
  const indexOf = (...aliases: string[]) =>
    columns.findIndex((column) => aliases.includes(column));
  const indexes = {
    year: indexOf("year"),
    month: indexOf("month"),
    day: indexOf("day"),
    hour: indexOf("hour"),
    minute: indexOf("minute"),
    ghi: indexOf("ghi"),
    dni: indexOf("dni"),
    dhi: indexOf("dhi"),
    temperature: indexOf(
      "temperature",
      "airtemperature",
      "surfaceairtemperaturenwp",
    ),
    wind: indexOf("windspeed", "windspeed10mnwp"),
  };
  for (const [name, index] of Object.entries(indexes)) {
    if (index < 0) errors.push(`Coluna NSRDB obrigatória ausente: ${name}.`);
  }
  if (errors.length > 0) return { dataset: null, errors, warnings };

  const raw: NsrdbRawRecord[] = [];
  let leapRows = 0;
  for (let lineIndex = dataHeaderIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    const row = splitCsvLine(lines[lineIndex]);
    const values = Object.fromEntries(
      Object.entries(indexes).map(([name, index]) => [
        name,
        finiteNumber(row[index]),
      ]),
    ) as Record<keyof typeof indexes, number | null>;
    if (Object.values(values).some((value) => value === null)) {
      if (errors.length < 8) errors.push(`Valor ausente ou inválido na linha ${lineIndex + 1}.`);
      continue;
    }
    const item = values as Record<keyof typeof indexes, number>;
    if (item.month === 2 && item.day === 29) {
      leapRows += 1;
      continue;
    }
    if (
      !Number.isInteger(item.year) ||
      item.month < 1 || item.month > 12 ||
      item.day < 1 || item.day > (DAYS_IN_MONTH[item.month - 1] ?? 0) ||
      item.hour < 0 || item.hour > 23 ||
      item.minute < 0 || item.minute > 59 ||
      item.ghi < 0 || item.ghi > 1500 ||
      item.dni < 0 || item.dni > 1500 ||
      item.dhi < 0 || item.dhi > 1500 ||
      item.temperature < -60 || item.temperature > 70 ||
      item.wind < 0 || item.wind > 75
    ) {
      if (errors.length < 8) errors.push(`Valor físico ou calendário inválido na linha ${lineIndex + 1}.`);
      continue;
    }
    raw.push(item as NsrdbRawRecord);
  }
  if (errors.length > 0) return { dataset: null, errors, warnings };
  const years = [...new Set(raw.map((row) => row.year))];
  if (years.length !== 1) {
    return {
      dataset: null,
      errors: ["O CSV NSRDB deve conter exatamente um ano civil."],
      warnings,
    };
  }
  const timestamps = raw.slice(0, 2000).map((row) =>
    Date.UTC(row.year, row.month - 1, row.day, row.hour, row.minute),
  );
  const differences = timestamps.slice(1)
    .map((value, index) => (value - timestamps[index]) / 60000)
    .filter((value) => value > 0 && value <= 60);
  const intervalMinutes = Math.min(...differences) as 10 | 30 | 60;
  if (![10, 30, 60].includes(intervalMinutes)) {
    return {
      dataset: null,
      errors: ["A resolução NSRDB deve ser de 10, 30 ou 60 minutos."],
      warnings,
    };
  }
  const byTimestamp = new Map<string, NsrdbRawRecord>();
  for (const row of raw) {
    const key = timeKey(row.month, row.day, row.hour, row.minute);
    if (byTimestamp.has(key)) {
      errors.push(`Timestamp NSRDB duplicado: ${key}.`);
      break;
    }
    byTimestamp.set(key, row);
  }
  const records: WeatherRecord[] = [];
  for (const expected of expectedParts(intervalMinutes)) {
    const row = byTimestamp.get(
      timeKey(expected.month, expected.day, expected.hour, expected.minute),
    );
    if (!row) {
      if (errors.length < 8) errors.push(
        `Lacuna NSRDB em ${expected.day}/${expected.month} ${expected.hour}:${String(expected.minute).padStart(2, "0")}.`,
      );
      continue;
    }
    records.push({
      month: expected.month,
      dayOfMonth: expected.day,
      dayOfYear: expected.dayOfYear,
      hour: expected.centerHour,
      ghiWm2: row.ghi,
      dniWm2: row.dni,
      dhiWm2: row.dhi,
      tempAirC: row.temperature,
      windSpeedMs: row.wind,
    });
  }
  if (errors.length > 0 || records.length !== expectedParts(intervalMinutes).length) {
    return { dataset: null, errors, warnings };
  }
  const latitude = metadataNumber(metadata, ["latitude"]) ?? options.latitude;
  const longitude = metadataNumber(metadata, ["longitude"]) ?? options.longitude;
  if (latitude === undefined || longitude === undefined || !validCoordinates(latitude, longitude)) {
    return {
      dataset: null,
      errors: ["O CSV NSRDB não informa coordenadas válidas e não houve fallback explícito."],
      warnings,
    };
  }
  const dataTimeZone = metadataNumber(metadata, [
    "datatimezone",
    "timezone",
    "localtimezone",
  ]) ?? 0;
  const timeStandard = options.timeStandard ?? (dataTimeZone === 0 ? "UTC" : "LST");
  const timeZone = timeStandard === "UTC" ? 0 : dataTimeZone;
  const year = years[0];
  const apiVersion = metadata.get("version") || options.product || "NSRDB";
  if (leapRows > 0) warnings.push(
    `${leapRows} registro(s) de 29 de fevereiro foram removidos explicitamente.`,
  );
  warnings.push(
    `Valores de irradiância NSRDB foram tratados como potência média em W/m² por intervalo de ${intervalMinutes} minutos.`,
    "A aptidão bancável depende da seleção do produto, da representatividade espacial e de validação independente.",
  );
  return {
    dataset: {
      source: "nsrdb",
      label: `${options.product ?? "NSRDB"} · ${year}`,
      checksum: weatherRecordsChecksum(records, {
        provider: "nsrdb",
        parserVersion: NSRDB_CSV_PARSER_VERSION,
        product: options.product ?? null,
        sourceVersion: apiVersion,
        latitude,
        longitude,
        year,
        intervalMinutes,
        timeStandard,
      }),
      latitude,
      longitude,
      timeZone,
      timeStandard,
      intervalMinutes,
      records,
      annualGhiKwhM2: annualGhi(records, intervalMinutes),
      meanTemperatureC: meanTemperature(records),
      year,
      apiVersion,
      retrievedAt: options.parsedAt,
      warnings,
    },
    errors: [],
    warnings,
  };
}

export function parseEra5HourlyPoints(
  rows: readonly Era5HourlyPoint[],
  options: Era5ParseOptions,
): ClimateProviderParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!Number.isInteger(options.year) || !validCoordinates(options.latitude, options.longitude)) {
    return {
      dataset: null,
      errors: ["Informe ano e coordenadas ERA5 válidos."],
      warnings,
    };
  }
  const convention = options.timestampConvention ?? "interval-end";
  const byTimestamp = new Map<string, WeatherRecord>();
  let leapRows = 0;
  for (const [index, row] of rows.entries()) {
    if (!/(?:Z|[+-]\d{2}:?\d{2})$/u.test(row.timestampUtc)) {
      if (errors.length < 8) errors.push(`Timestamp ERA5 sem offset UTC explícito na posição ${index + 1}.`);
      continue;
    }
    const validTime = new Date(row.timestampUtc);
    if (!Number.isFinite(validTime.getTime())) {
      if (errors.length < 8) errors.push(`Timestamp ERA5 inválido na posição ${index + 1}.`);
      continue;
    }
    const startTime = new Date(
      validTime.getTime() - (convention === "interval-end" ? 3_600_000 : 0),
    );
    const year = startTime.getUTCFullYear();
    if (year !== options.year) continue;
    const month = startTime.getUTCMonth() + 1;
    const day = startTime.getUTCDate();
    const hour = startTime.getUTCHours();
    if (month === 2 && day === 29) {
      leapRows += 1;
      continue;
    }
    const ghiWm2 = row.surfaceSolarRadiationDownwardsJm2 / 3600;
    const tempAirC = row.temperatureK - 273.15;
    const windSpeedMs = Math.hypot(row.uWind10mMs, row.vWind10mMs);
    if (
      ![ghiWm2, tempAirC, windSpeedMs].every(Number.isFinite) ||
      ghiWm2 < -1 || ghiWm2 > 1500 ||
      tempAirC < -90 || tempAirC > 70 ||
      windSpeedMs < 0 || windSpeedMs > 75
    ) {
      if (errors.length < 8) errors.push(`Valor ERA5 ausente ou fora do domínio na posição ${index + 1}.`);
      continue;
    }
    const key = timeKey(month, day, hour, 0);
    if (byTimestamp.has(key)) {
      errors.push(`Timestamp ERA5 duplicado: ${key}.`);
      break;
    }
    byTimestamp.set(key, {
      month,
      dayOfMonth: day,
      dayOfYear: daysBeforeMonth(month) + day,
      hour: hour + 0.5,
      ghiWm2: Math.max(0, ghiWm2),
      dniWm2: null,
      dhiWm2: null,
      tempAirC,
      windSpeedMs,
    });
  }
  const records: WeatherRecord[] = [];
  for (const expected of expectedParts(60)) {
    const record = byTimestamp.get(
      timeKey(expected.month, expected.day, expected.hour, 0),
    );
    if (!record) {
      if (errors.length < 8) errors.push(
        `Lacuna ERA5 em ${expected.day}/${expected.month} ${expected.hour}:00 UTC.`,
      );
      continue;
    }
    records.push(record);
  }
  if (errors.length > 0 || records.length !== 8760 || byTimestamp.size !== 8760) {
    if (errors.length === 0) errors.push(
      `Foram normalizadas ${records.length.toLocaleString("pt-BR")} horas ERA5; são exigidas 8.760.`,
    );
    return { dataset: null, errors, warnings };
  }
  if (leapRows > 0) warnings.push(
    `${leapRows} hora(s) de 29 de fevereiro foram removidas explicitamente.`,
  );
  warnings.push(
    "A radiação solar descendente ERA5 foi convertida de J/m² acumulados no intervalo para W/m² médios horários.",
    "ERA5 não fornece DNI e DHI diretamente neste adaptador; o motor deve decompor essas componentes a partir do GHI.",
    "A reanálise de grade não substitui observação local nem validação independente.",
  );
  const apiVersion = options.datasetVersion ?? "ERA5 single levels";
  return {
    dataset: {
      source: "era5",
      label: `ERA5 · ${options.year}`,
      checksum: weatherRecordsChecksum(records, {
        provider: "era5",
        parserVersion: ERA5_POINT_PARSER_VERSION,
        datasetVersion: apiVersion,
        latitude: options.latitude,
        longitude: options.longitude,
        requestedLatitude: options.requestedLatitude ?? null,
        requestedLongitude: options.requestedLongitude ?? null,
        year: options.year,
        convention,
      }),
      latitude: options.latitude,
      longitude: options.longitude,
      timeZone: 0,
      timeStandard: "UTC",
      intervalMinutes: 60,
      records,
      annualGhiKwhM2: annualGhi(records, 60),
      meanTemperatureC: meanTemperature(records),
      year: options.year,
      apiVersion,
      retrievedAt: options.retrievedAt,
      warnings,
    },
    errors: [],
    warnings,
  };
}

function haversineDistanceKm(
  latitudeA: number,
  longitudeA: number,
  latitudeB: number,
  longitudeB: number,
) {
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latitudeDelta = radians(latitudeB - latitudeA);
  const longitudeDelta = radians(longitudeB - longitudeA);
  const sineLatitude = Math.sin(latitudeDelta / 2);
  const sineLongitude = Math.sin(longitudeDelta / 2);
  const value =
    sineLatitude ** 2 +
    Math.cos(radians(latitudeA)) *
      Math.cos(radians(latitudeB)) *
      sineLongitude ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function orderedInputs(inputs: readonly MultiSourceClimateInput[]) {
  return [...inputs].sort((left, right) =>
    left.provider.localeCompare(right.provider),
  );
}

function normalizedWeights(inputs: readonly MultiSourceClimateInput[]) {
  const ordered = orderedInputs(inputs);
  const total = ordered.reduce((sum, input) => sum + (input.weight ?? 1), 0);
  return ordered.map((input) => ({
    ...input,
    normalizedWeight: (input.weight ?? 1) / total,
  }));
}

function resolvedTimeStandard(dataset: ClimateDataset) {
  return dataset.timeStandard ?? (dataset.timeZone === 0 ? "UTC" : "LST");
}

export function validateMultiSourceClimateInputs(
  inputs: readonly MultiSourceClimateInput[],
  options: {
    minimumSources?: number;
    targetLatitude?: number;
    targetLongitude?: number;
    maximumDistanceKm?: number;
  } = {},
): MultiSourceValidationError[] {
  const errors: MultiSourceValidationError[] = [];
  const minimumSources = Math.max(2, options.minimumSources ?? 2);
  if (inputs.length < minimumSources) {
    errors.push({
      code: "insufficient-sources",
      message: `São necessárias pelo menos ${minimumSources} fontes horárias independentes; foram informadas ${inputs.length}.`,
    });
    return errors;
  }
  const ordered = orderedInputs(inputs);
  const reference = ordered[0].dataset;
  const referenceYear = reference.year;
  const referenceInterval = reference.intervalMinutes ?? 60;
  const referenceTimeStandard = resolvedTimeStandard(reference);
  const targetLatitude = options.targetLatitude ?? reference.latitude;
  const targetLongitude = options.targetLongitude ?? reference.longitude;
  const maximumDistanceKm = Math.max(0, options.maximumDistanceKm ?? 50);
  const providers = new Set<MultiSourceClimateProviderId>();
  const referenceKeys = new Set(reference.records.map(recordKey));
  for (const input of ordered) {
    const dataset = input.dataset;
    if (providers.has(input.provider)) {
      errors.push({
        code: "duplicate-provider",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} aparece mais de uma vez no mesmo consenso.`,
      });
    }
    providers.add(input.provider);
    if (!PROVIDERS.includes(input.provider) || dataset.source !== input.provider) {
      errors.push({
        code: "provider-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte declarada ${input.provider} não corresponde à origem ${dataset.source} da série.`,
      });
    }
    if (!Number.isInteger(dataset.year)) {
      errors.push({
        code: "missing-year",
        provider: input.provider,
        message: `A série ${input.provider} não declara um ano civil.`,
      });
    } else if (dataset.year !== referenceYear) {
      errors.push({
        code: "year-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `A série ${input.provider} pertence a ${dataset.year}, mas o grupo pertence a ${referenceYear}.`,
      });
    }
    const interval = dataset.intervalMinutes ?? 60;
    if (interval !== referenceInterval) {
      errors.push({
        code: "interval-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} usa ${interval} minutos, diferente dos ${referenceInterval} minutos do grupo.`,
      });
    }
    if (
      resolvedTimeStandard(dataset) !== referenceTimeStandard ||
      (referenceTimeStandard !== "UTC" && dataset.timeZone !== reference.timeZone)
    ) {
      errors.push({
        code: "temporal-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} não usa a mesma base temporal das demais.`,
      });
    }
    const expectedCount = (8760 * 60) / interval;
    if (dataset.records.length !== expectedCount) {
      errors.push({
        code: "incomplete-year",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} possui ${dataset.records.length.toLocaleString("pt-BR")} registros; eram esperados ${expectedCount.toLocaleString("pt-BR")}.`,
      });
    }
    const keys = new Set(dataset.records.map(recordKey));
    if (
      keys.size !== dataset.records.length ||
      keys.size !== referenceKeys.size ||
      [...referenceKeys].some((key) => !keys.has(key))
    ) {
      errors.push({
        code: "calendar-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} contém duplicatas, lacunas ou calendário diferente do grupo.`,
      });
    }
    if (!Number.isFinite(input.weight ?? 1) || (input.weight ?? 1) <= 0) {
      errors.push({
        code: "invalid-weight",
        provider: input.provider,
        year: dataset.year,
        message: `O peso da fonte ${input.provider} deve ser finito e positivo.`,
      });
    }
    const distance = haversineDistanceKm(
      targetLatitude,
      targetLongitude,
      dataset.latitude,
      dataset.longitude,
    );
    if (distance > maximumDistanceKm) {
      errors.push({
        code: "location-mismatch",
        provider: input.provider,
        year: dataset.year,
        message: `O ponto da fonte ${input.provider} está a ${distance.toFixed(1)} km do alvo; o máximo configurado é ${maximumDistanceKm.toFixed(1)} km.`,
      });
    }
    if (dataset.quality?.evidenceLevel === "rejected") {
      errors.push({
        code: "quality-rejected",
        provider: input.provider,
        year: dataset.year,
        message: `A fonte ${input.provider} foi rejeitada pelo QC: ${dataset.quality.blockers[0] ?? "bloqueio não especificado"}.`,
      });
    }
  }
  return errors;
}

function finiteOr(value: number | undefined, fallback: number) {
  return Number.isFinite(value) ? value! : fallback;
}

function resolveComparisonCriteria(
  partial: Partial<MultiSourceComparisonCriteria> | undefined,
): MultiSourceComparisonCriteria {
  return {
    maximumAbsoluteAnnualGhiDifferencePercent: Math.max(
      0,
      finiteOr(
        partial?.maximumAbsoluteAnnualGhiDifferencePercent,
        DEFAULT_MULTI_SOURCE_COMPARISON_CRITERIA.maximumAbsoluteAnnualGhiDifferencePercent,
      ),
    ),
    maximumMeanAbsoluteMonthlyGhiDifferencePercent: Math.max(
      0,
      finiteOr(
        partial?.maximumMeanAbsoluteMonthlyGhiDifferencePercent,
        DEFAULT_MULTI_SOURCE_COMPARISON_CRITERIA.maximumMeanAbsoluteMonthlyGhiDifferencePercent,
      ),
    ),
    maximumHourlyNormalizedRmsePercent: Math.max(
      0,
      finiteOr(
        partial?.maximumHourlyNormalizedRmsePercent,
        DEFAULT_MULTI_SOURCE_COMPARISON_CRITERIA.maximumHourlyNormalizedRmsePercent,
      ),
    ),
    minimumHourlyPearsonR: Math.max(
      -1,
      Math.min(
        1,
        finiteOr(
          partial?.minimumHourlyPearsonR,
          DEFAULT_MULTI_SOURCE_COMPARISON_CRITERIA.minimumHourlyPearsonR,
        ),
      ),
    ),
  };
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

function symmetricDifferencePercent(left: number, right: number) {
  const denominator = (Math.abs(left) + Math.abs(right)) / 2;
  return denominator > 0 ? (100 * (right - left)) / denominator : 0;
}

function pairComparison(
  left: MultiSourceClimateInput,
  right: MultiSourceClimateInput,
  criteria: MultiSourceComparisonCriteria,
  daylightThresholdWm2: number,
): MultiSourcePairComparison {
  const intervalMinutes = left.dataset.intervalMinutes ?? 60;
  const rightByCalendar = new Map(
    right.dataset.records.map((record) => [recordKey(record), record]),
  );
  const leftDaylight: number[] = [];
  const rightDaylight: number[] = [];
  const leftMonthly = Array(12).fill(0) as number[];
  const rightMonthly = Array(12).fill(0) as number[];
  let temperatureDifference = 0;
  let windDifference = 0;
  let pairedRecordCount = 0;
  for (const leftRecord of left.dataset.records) {
    const rightRecord = rightByCalendar.get(recordKey(leftRecord));
    if (!rightRecord) continue;
    pairedRecordCount += 1;
    leftMonthly[leftRecord.month - 1] += leftRecord.ghiWm2;
    rightMonthly[leftRecord.month - 1] += rightRecord.ghiWm2;
    temperatureDifference += rightRecord.tempAirC - leftRecord.tempAirC;
    windDifference += rightRecord.windSpeedMs - leftRecord.windSpeedMs;
    if (
      Math.max(leftRecord.ghiWm2, rightRecord.ghiWm2) >=
      daylightThresholdWm2
    ) {
      leftDaylight.push(leftRecord.ghiWm2);
      rightDaylight.push(rightRecord.ghiWm2);
    }
  }
  const intervalHours = intervalMinutes / 60;
  const leftAnnual =
    (leftMonthly.reduce((sum, value) => sum + value, 0) * intervalHours) /
    1000;
  const rightAnnual =
    (rightMonthly.reduce((sum, value) => sum + value, 0) * intervalHours) /
    1000;
  const monthlyGhiDifferencePercent = leftMonthly.map((value, index) =>
    round(symmetricDifferencePercent(value, rightMonthly[index])),
  );
  const differences = leftDaylight.map(
    (value, index) => rightDaylight[index] - value,
  );
  const rmse = Math.sqrt(
    differences.reduce((sum, value) => sum + value ** 2, 0) /
      Math.max(1, differences.length),
  );
  const meanObserved =
    leftDaylight.reduce((sum, value) => sum + value, 0) /
    Math.max(1, leftDaylight.length);
  const hourlyNormalizedRmsePercent =
    meanObserved > 0 ? (100 * rmse) / meanObserved : 0;
  const hourlyPearsonR = pearson(leftDaylight, rightDaylight);
  const annualGhiDifferencePercent = symmetricDifferencePercent(
    leftAnnual,
    rightAnnual,
  );
  const meanAbsoluteMonthlyGhiDifferencePercent =
    monthlyGhiDifferencePercent.reduce(
      (sum, value) => sum + Math.abs(value),
      0,
    ) / 12;
  const failures = [
    ...(Math.abs(annualGhiDifferencePercent) >
    criteria.maximumAbsoluteAnnualGhiDifferencePercent
      ? [
          `|Diferença anual| ${Math.abs(annualGhiDifferencePercent).toFixed(2)}% excede ${criteria.maximumAbsoluteAnnualGhiDifferencePercent.toFixed(2)}%.`,
        ]
      : []),
    ...(meanAbsoluteMonthlyGhiDifferencePercent >
    criteria.maximumMeanAbsoluteMonthlyGhiDifferencePercent
      ? [
          `Diferença mensal absoluta média ${meanAbsoluteMonthlyGhiDifferencePercent.toFixed(2)}% excede ${criteria.maximumMeanAbsoluteMonthlyGhiDifferencePercent.toFixed(2)}%.`,
        ]
      : []),
    ...(hourlyNormalizedRmsePercent >
    criteria.maximumHourlyNormalizedRmsePercent
      ? [
          `nRMSE horário ${hourlyNormalizedRmsePercent.toFixed(2)}% excede ${criteria.maximumHourlyNormalizedRmsePercent.toFixed(2)}%.`,
        ]
      : []),
    ...(hourlyPearsonR < criteria.minimumHourlyPearsonR
      ? [
          `Pearson r ${hourlyPearsonR.toFixed(4)} é menor que ${criteria.minimumHourlyPearsonR.toFixed(4)}.`,
        ]
      : []),
  ];
  return {
    leftProvider: left.provider,
    rightProvider: right.provider,
    pairedRecordCount,
    daylightPairCount: leftDaylight.length,
    annualGhiDifferencePercent: round(annualGhiDifferencePercent),
    monthlyGhiDifferencePercent,
    meanAbsoluteMonthlyGhiDifferencePercent: round(
      meanAbsoluteMonthlyGhiDifferencePercent,
    ),
    hourlyPearsonR: round(hourlyPearsonR),
    hourlyPearsonRSquared: round(hourlyPearsonR ** 2),
    hourlyRmseWm2: round(rmse),
    hourlyNormalizedRmsePercent: round(hourlyNormalizedRmsePercent),
    meanTemperatureDifferenceC: round(
      temperatureDifference / Math.max(1, pairedRecordCount),
    ),
    meanWindDifferenceMs: round(
      windDifference / Math.max(1, pairedRecordCount),
    ),
    failures,
  };
}

export function compareMultiSourceClimate(
  inputs: readonly MultiSourceClimateInput[],
  options: {
    criteria?: Partial<MultiSourceComparisonCriteria>;
    daylightThresholdWm2?: number;
    targetLatitude?: number;
    targetLongitude?: number;
    maximumDistanceKm?: number;
  } = {},
): MultiSourceBuildResult<MultiSourceComparisonResult> {
  const errors = validateMultiSourceClimateInputs(inputs, options);
  if (errors.length > 0) return { result: null, errors };
  const ordered = orderedInputs(inputs);
  const criteria = resolveComparisonCriteria(options.criteria);
  const comparisons: MultiSourcePairComparison[] = [];
  for (let leftIndex = 0; leftIndex < ordered.length; leftIndex += 1) {
    for (
      let rightIndex = leftIndex + 1;
      rightIndex < ordered.length;
      rightIndex += 1
    ) {
      comparisons.push(
        pairComparison(
          ordered[leftIndex],
          ordered[rightIndex],
          criteria,
          Math.max(0, options.daylightThresholdWm2 ?? 20),
        ),
      );
    }
  }
  const fingerprint = checksumOf("multisource-comparison", {
    modelVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
    inputs: ordered.map((input) => [input.provider, input.dataset.checksum]),
    criteria,
    comparisons,
  });
  return {
    result: {
      modelVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
      year: ordered[0].dataset.year!,
      criteria,
      comparisons,
      screeningPassed: comparisons.every(
        (comparison) => comparison.failures.length === 0,
      ),
      fingerprint,
    },
    errors: [],
  };
}

function weightedSpreadPercent(
  values: readonly number[],
  weights: readonly number[],
) {
  const mean = values.reduce(
    (sum, value, index) => sum + value * weights[index],
    0,
  );
  const variance = values.reduce(
    (sum, value, index) =>
      sum + weights[index] * (value - mean) ** 2,
    0,
  );
  return mean !== 0 ? (100 * Math.sqrt(variance)) / Math.abs(mean) : 0;
}

export function buildMultiSourceClimateConsensus(
  inputs: readonly MultiSourceClimateInput[],
  options: {
    criteria?: Partial<MultiSourceComparisonCriteria>;
    daylightThresholdWm2?: number;
    targetLatitude?: number;
    targetLongitude?: number;
    maximumDistanceKm?: number;
  } = {},
): MultiSourceBuildResult<MultiSourceConsensusResult> {
  const compared = compareMultiSourceClimate(inputs, options);
  if (!compared.result) return { result: null, errors: compared.errors };
  const weighted = normalizedWeights(inputs);
  const reference = weighted[0].dataset;
  const maps = weighted.map(
    (input) =>
      new Map(
        input.dataset.records.map((record) => [recordKey(record), record]),
      ),
  );
  const allComponentsAvailable = weighted.every((input) =>
    input.dataset.records.every(
      (record) => record.dniWm2 !== null && record.dhiWm2 !== null,
    ),
  );
  const records = reference.records.map((referenceRecord) => {
    const aligned = maps.map(
      (map) => map.get(recordKey(referenceRecord))!,
    );
    const average = (selector: (record: WeatherRecord) => number) =>
      aligned.reduce(
        (sum, record, index) =>
          sum + selector(record) * weighted[index].normalizedWeight,
        0,
      );
    return {
      ...referenceRecord,
      ghiWm2: average((record) => record.ghiWm2),
      dniWm2: allComponentsAvailable
        ? average((record) => record.dniWm2!)
        : null,
      dhiWm2: allComponentsAvailable
        ? average((record) => record.dhiWm2!)
        : null,
      tempAirC: average((record) => record.tempAirC),
      windSpeedMs: average((record) => record.windSpeedMs),
    };
  });
  const intervalMinutes = reference.intervalMinutes ?? 60;
  const weights = weighted.map((input) => input.normalizedWeight);
  const annualValues = weighted.map((input) =>
    annualGhi(input.dataset.records, intervalMinutes),
  );
  const sourceSpreadPercent = weightedSpreadPercent(annualValues, weights);
  const monthlySourceSpreadPercent = Array.from(
    { length: 12 },
    (_, monthIndex) => {
      const monthlyValues = weighted.map(
        (input) =>
          (input.dataset.records
            .filter((record) => record.month === monthIndex + 1)
            .reduce((sum, record) => sum + record.ghiWm2, 0) *
            (intervalMinutes / 60)) /
          1000,
      );
      return round(weightedSpreadPercent(monthlyValues, weights));
    },
  );
  const monthlyRmsSpread = Math.sqrt(
    monthlySourceSpreadPercent.reduce(
      (sum, value) => sum + value ** 2,
      0,
    ) / 12,
  );
  const recommendedClimateSourceUncertaintyPercent = round(
    Math.max(sourceSpreadPercent, monthlyRmsSpread),
  );
  const fingerprint = checksumOf("multisource", {
    modelVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
    inputs: weighted.map((input) => ({
      provider: input.provider,
      checksum: input.dataset.checksum,
      weight: round(input.normalizedWeight, 12),
    })),
    comparisonFingerprint: compared.result.fingerprint,
    sourceSpreadPercent: round(sourceSpreadPercent),
    monthlySourceSpreadPercent,
  });
  const summary: MultiSourceClimateConsensusSummary = {
    modelVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
    fingerprint,
    providers: weighted.map((input) => ({
      provider: input.provider,
      checksum: input.dataset.checksum,
      normalizedWeight: round(input.normalizedWeight, 12),
      latitude: input.dataset.latitude,
      longitude: input.dataset.longitude,
    })),
    sourceSpreadPercent: round(sourceSpreadPercent),
    monthlySourceSpreadPercent,
    recommendedClimateSourceUncertaintyPercent,
    screeningPassed: compared.result.screeningPassed,
    certificationEligible: false,
  };
  const latitude =
    options.targetLatitude ??
    weighted.reduce(
      (sum, input) =>
        sum + input.dataset.latitude * input.normalizedWeight,
      0,
    );
  const longitude =
    options.targetLongitude ??
    weighted.reduce(
      (sum, input) =>
        sum + input.dataset.longitude * input.normalizedWeight,
      0,
    );
  const warnings = [
    ...(!allComponentsAvailable
      ? [
          "DNI e DHI ficaram nulos porque ao menos uma fonte não fornece ambas as componentes; a decomposição será feita pelo motor a partir do GHI consensual.",
        ]
      : []),
    ...(!compared.result.screeningPassed
      ? [
          "Ao menos um par de fontes excedeu os gates de concordância; o consenso exige revisão técnica antes de uso.",
        ]
      : []),
    `A incerteza de fonte recomendada é ${recommendedClimateSourceUncertaintyPercent.toFixed(2)}% e representa dispersão entre fontes, não variabilidade interanual.`,
    "Consenso multi-fonte é triagem técnica e não constitui certificação bancária automática.",
  ];
  const dataset: ClimateDataset = {
    source: "multi-source-consensus",
    label: `Consenso ${weighted.map((input) => input.provider.toUpperCase()).join(" + ")} · ${reference.year}`,
    checksum: weatherRecordsChecksum(records, {
      method: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
      fingerprint,
      year: reference.year,
      latitude,
      longitude,
    }),
    latitude,
    longitude,
    timeZone: reference.timeZone,
    timeStandard: resolvedTimeStandard(reference),
    intervalMinutes: reference.intervalMinutes,
    records,
    annualGhiKwhM2: annualGhi(records, intervalMinutes),
    meanTemperatureC: meanTemperature(records),
    year: reference.year,
    apiVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
    retrievedAt: weighted
      .map((input) => input.dataset.retrievedAt)
      .filter((value): value is string => Boolean(value))
      .sort()
      .at(-1),
    multiSourceConsensus: summary,
    warnings,
  };
  const sourceAnnualGhiKwhM2: Record<
    MultiSourceClimateProviderId,
    number | null
  > = { pvgis: null, nsrdb: null, era5: null };
  weighted.forEach((input, index) => {
    sourceAnnualGhiKwhM2[input.provider] = round(annualValues[index]);
  });
  return {
    result: {
      modelVersion: MULTI_SOURCE_CLIMATE_MODEL_VERSION,
      dataset,
      comparison: compared.result,
      summary,
      sourceAnnualGhiKwhM2,
      warnings,
    },
    errors: [],
  };
}

export type MultiSourceProviderHoldoutFold = {
  validationProvider: MultiSourceClimateProviderId;
  calibrationProviders: MultiSourceClimateProviderId[];
  status: "passed" | "failed";
  diagnostics: McpConcurrentDiagnostics;
  annualGhiBiasBeforePercent: number;
  annualGhiBiasAfterPercent: number;
  correctedChecksum: string;
  calibrationConsensusFingerprint: string;
  failures: string[];
  fingerprint: string;
};

export type MultiSourceProviderHoldoutResult = {
  modelVersion: typeof MULTI_SOURCE_HOLDOUT_VERSION;
  method: "leave-one-provider-out";
  year: number;
  criteria: McpValidationCriteria;
  status: "passed" | "failed";
  screeningPassed: boolean;
  certificationEligible: false;
  passedFoldCount: number;
  failedFoldCount: number;
  worstProvider: MultiSourceClimateProviderId;
  folds: MultiSourceProviderHoldoutFold[];
  fingerprint: string;
  warnings: string[];
};

export type MultiSourceOperationError = {
  code:
    | "source-validation"
    | "station-mismatch"
    | "fit-failed"
    | "insufficient-years"
    | "duplicate-year"
    | "missing-concurrent-year"
    | "provider-set-mismatch"
    | "mcp-failed";
  message: string;
  year?: number;
  provider?: MultiSourceClimateProviderId;
};

export type MultiSourceOperationResult<T> = {
  result: T | null;
  errors: MultiSourceOperationError[];
};

function resolveMcpCriteria(
  partial: Partial<McpValidationCriteria> | undefined,
): McpValidationCriteria {
  const defaults = DEFAULT_MCP_VALIDATION_CRITERIA;
  return {
    minimumCoveragePercent: Math.max(
      0,
      Math.min(
        100,
        finiteOr(partial?.minimumCoveragePercent, defaults.minimumCoveragePercent),
      ),
    ),
    minimumDaylightPairs: Math.max(
      0,
      Math.round(
        finiteOr(partial?.minimumDaylightPairs, defaults.minimumDaylightPairs),
      ),
    ),
    maximumAbsoluteAnnualGhiBiasPercent: Math.max(
      0,
      finiteOr(
        partial?.maximumAbsoluteAnnualGhiBiasPercent,
        defaults.maximumAbsoluteAnnualGhiBiasPercent,
      ),
    ),
    maximumAbsoluteHourlyBiasPercent: Math.max(
      0,
      finiteOr(
        partial?.maximumAbsoluteHourlyBiasPercent,
        defaults.maximumAbsoluteHourlyBiasPercent,
      ),
    ),
    maximumNormalizedRmsePercent: Math.max(
      0,
      finiteOr(
        partial?.maximumNormalizedRmsePercent,
        defaults.maximumNormalizedRmsePercent,
      ),
    ),
    minimumPearsonR: Math.max(
      -1,
      Math.min(1, finiteOr(partial?.minimumPearsonR, defaults.minimumPearsonR)),
    ),
    minimumPearsonRSquared: Math.max(
      0,
      Math.min(
        1,
        finiteOr(
          partial?.minimumPearsonRSquared,
          defaults.minimumPearsonRSquared,
        ),
      ),
    ),
  };
}

function alignedAnnualBiasPercent(
  station: ClimateDataset,
  candidate: ClimateDataset,
) {
  const stationByCalendar = new Map(
    station.records.map((record) => [recordKey(record), record]),
  );
  let observed = 0;
  let predicted = 0;
  for (const record of candidate.records) {
    const stationRecord = stationByCalendar.get(recordKey(record));
    if (!stationRecord) continue;
    observed += stationRecord.ghiWm2;
    predicted += record.ghiWm2;
  }
  return observed !== 0 ? round((100 * (predicted - observed)) / observed) : 0;
}

function providerHoldoutFailures(
  diagnostics: McpConcurrentDiagnostics,
  annualBiasAfterPercent: number,
  criteria: McpValidationCriteria,
) {
  return [
    ...(diagnostics.pairedCoveragePercent < criteria.minimumCoveragePercent
      ? [
          `Cobertura ${diagnostics.pairedCoveragePercent.toFixed(2)}% é menor que ${criteria.minimumCoveragePercent.toFixed(2)}%.`,
        ]
      : []),
    ...(diagnostics.daylightPairCount < criteria.minimumDaylightPairs
      ? [
          `Há ${diagnostics.daylightPairCount} pares diurnos; são exigidos ${criteria.minimumDaylightPairs}.`,
        ]
      : []),
    ...(Math.abs(annualBiasAfterPercent) >
    criteria.maximumAbsoluteAnnualGhiBiasPercent
      ? [
          `|Viés anual| ${Math.abs(annualBiasAfterPercent).toFixed(3)}% excede ${criteria.maximumAbsoluteAnnualGhiBiasPercent.toFixed(3)}%.`,
        ]
      : []),
    ...(Math.abs(diagnostics.meanBiasPercentAfter) >
    criteria.maximumAbsoluteHourlyBiasPercent
      ? [
          `|Viés horário| ${Math.abs(diagnostics.meanBiasPercentAfter).toFixed(3)}% excede ${criteria.maximumAbsoluteHourlyBiasPercent.toFixed(3)}%.`,
        ]
      : []),
    ...(diagnostics.normalizedRmsePercentAfter >
    criteria.maximumNormalizedRmsePercent
      ? [
          `nRMSE ${diagnostics.normalizedRmsePercentAfter.toFixed(3)}% excede ${criteria.maximumNormalizedRmsePercent.toFixed(3)}%.`,
        ]
      : []),
    ...(diagnostics.pearsonRAfter < criteria.minimumPearsonR
      ? [
          `Pearson r ${diagnostics.pearsonRAfter.toFixed(4)} é menor que ${criteria.minimumPearsonR.toFixed(4)}.`,
        ]
      : []),
    ...(diagnostics.pearsonRSquaredAfter < criteria.minimumPearsonRSquared
      ? [
          `R² ${diagnostics.pearsonRSquaredAfter.toFixed(4)} é menor que ${criteria.minimumPearsonRSquared.toFixed(4)}.`,
        ]
      : []),
  ];
}

export function runMultiSourceProviderHoldout(
  station: ClimateDataset,
  inputs: readonly MultiSourceClimateInput[],
  options: {
    criteria?: Partial<McpValidationCriteria>;
    comparisonCriteria?: Partial<MultiSourceComparisonCriteria>;
    daylightThresholdWm2?: number;
    maximumDistanceKm?: number;
    minimumPairedSamplesPerMonth?: number;
  } = {},
): MultiSourceOperationResult<MultiSourceProviderHoldoutResult> {
  const sourceErrors = validateMultiSourceClimateInputs(inputs, {
    minimumSources: 3,
    targetLatitude: station.latitude,
    targetLongitude: station.longitude,
    maximumDistanceKm: options.maximumDistanceKm,
  });
  if (sourceErrors.length > 0) {
    return {
      result: null,
      errors: sourceErrors.map((error) => ({
        code: "source-validation" as const,
        message: error.message,
        year: error.year,
        provider: error.provider,
      })),
    };
  }
  const reference = inputs[0].dataset;
  const interval = reference.intervalMinutes ?? 60;
  const stationKeys = new Set(station.records.map(recordKey));
  const referenceKeys = new Set(reference.records.map(recordKey));
  if (
    station.year !== reference.year ||
    (station.intervalMinutes ?? 60) !== interval ||
    resolvedTimeStandard(station) !== resolvedTimeStandard(reference) ||
    (resolvedTimeStandard(reference) !== "UTC" &&
      station.timeZone !== reference.timeZone) ||
    stationKeys.size !== referenceKeys.size ||
    [...referenceKeys].some((key) => !stationKeys.has(key)) ||
    station.quality?.evidenceLevel === "rejected"
  ) {
    return {
      result: null,
      errors: [
        {
          code: "station-mismatch",
          year: station.year,
          message:
            "A estação deve pertencer ao mesmo ano, calendário e base temporal das fontes, além de passar no QC.",
        },
      ],
    };
  }
  const ordered = orderedInputs(inputs);
  const criteria = resolveMcpCriteria(options.criteria);
  const daylightThresholdWm2 = Math.max(
    0,
    options.daylightThresholdWm2 ?? 20,
  );
  const folds: MultiSourceProviderHoldoutFold[] = [];
  for (const heldOut of ordered) {
    const calibrationInputs = ordered.filter(
      (input) => input.provider !== heldOut.provider,
    );
    const consensus = buildMultiSourceClimateConsensus(calibrationInputs, {
      criteria: options.comparisonCriteria,
      daylightThresholdWm2,
      targetLatitude: station.latitude,
      targetLongitude: station.longitude,
      maximumDistanceKm: options.maximumDistanceKm,
    });
    if (!consensus.result) {
      return {
        result: null,
        errors: consensus.errors.map((error) => ({
          code: "source-validation" as const,
          message: error.message,
          year: error.year,
          provider: error.provider,
        })),
      };
    }
    let model;
    try {
      model = fitMonthlyStationSatelliteAdjustment(
        station,
        consensus.result.dataset,
        {
          minimumPairedSamplesPerMonth:
            options.minimumPairedSamplesPerMonth,
        },
      );
    } catch (error) {
      return {
        result: null,
        errors: [
          {
            code: "fit-failed",
            year: station.year,
            provider: heldOut.provider,
            message:
              error instanceof Error
                ? error.message
                : "O ajuste do holdout por provedor falhou.",
          },
        ],
      };
    }
    const corrected = applyMonthlyStationSatelliteAdjustment(
      heldOut.dataset,
      model,
    );
    const diagnostics = calculateMcpConcurrentDiagnostics(
      station,
      heldOut.dataset,
      corrected,
      daylightThresholdWm2,
    );
    const annualGhiBiasBeforePercent = alignedAnnualBiasPercent(
      station,
      heldOut.dataset,
    );
    const annualGhiBiasAfterPercent = alignedAnnualBiasPercent(
      station,
      corrected,
    );
    const failures = providerHoldoutFailures(
      diagnostics,
      annualGhiBiasAfterPercent,
      criteria,
    );
    const calibrationProviders = calibrationInputs
      .map((input) => input.provider)
      .sort();
    const fingerprint = checksumOf("provider-holdout-fold", {
      modelVersion: MULTI_SOURCE_HOLDOUT_VERSION,
      validationProvider: heldOut.provider,
      validationChecksum: heldOut.dataset.checksum,
      calibrationProviders,
      calibrationConsensusFingerprint: consensus.result.summary.fingerprint,
      stationChecksum: station.checksum,
      correctedChecksum: corrected.checksum,
      criteria,
      diagnostics,
      failures,
    });
    folds.push({
      validationProvider: heldOut.provider,
      calibrationProviders,
      status: failures.length > 0 ? "failed" : "passed",
      diagnostics,
      annualGhiBiasBeforePercent,
      annualGhiBiasAfterPercent,
      correctedChecksum: corrected.checksum,
      calibrationConsensusFingerprint: consensus.result.summary.fingerprint,
      failures,
      fingerprint,
    });
  }
  const worst = [...folds].sort(
    (left, right) =>
      right.diagnostics.normalizedRmsePercentAfter -
        left.diagnostics.normalizedRmsePercentAfter ||
      Math.abs(right.annualGhiBiasAfterPercent) -
        Math.abs(left.annualGhiBiasAfterPercent) ||
      left.validationProvider.localeCompare(right.validationProvider),
  )[0];
  const failedFoldCount = folds.filter(
    (fold) => fold.status === "failed",
  ).length;
  const fingerprint = checksumOf("provider-holdout", {
    modelVersion: MULTI_SOURCE_HOLDOUT_VERSION,
    year: station.year,
    stationChecksum: station.checksum,
    criteria,
    folds: folds.map((fold) => [
      fold.validationProvider,
      fold.fingerprint,
      fold.status,
    ]),
  });
  return {
    result: {
      modelVersion: MULTI_SOURCE_HOLDOUT_VERSION,
      method: "leave-one-provider-out",
      year: station.year!,
      criteria,
      status: failedFoldCount > 0 ? "failed" : "passed",
      screeningPassed: failedFoldCount === 0,
      certificationEligible: false,
      passedFoldCount: folds.length - failedFoldCount,
      failedFoldCount,
      worstProvider: worst.validationProvider,
      folds,
      fingerprint,
      warnings: [
        "Cada provedor foi validado por um ajuste treinado apenas no consenso dos demais provedores.",
        "A independência entre produtos não garante independência física; fontes podem compartilhar observações, modelos ou forçantes.",
        "A aprovação é triagem técnica e não substitui estação calibrada nem revisão externa.",
      ],
    },
    errors: [],
  };
}

export type MultiSourceYearGroup = {
  year: number;
  sources: readonly MultiSourceClimateInput[];
};

export type MultiSourceLongTermMcpResult = {
  modelVersion: typeof MULTI_SOURCE_MCP_VERSION;
  fingerprint: string;
  providers: MultiSourceClimateProviderId[];
  consensusYears: MultiSourceConsensusResult[];
  providerHoldout: MultiSourceProviderHoldoutResult | null;
  recommendedClimateSourceUncertaintyPercent: number;
  screeningPassed: boolean;
  certificationEligible: false;
  mcp: LongTermMcpResult;
  completedAt: string;
  warnings: string[];
};

export function buildMultiSourceLongTermMcp(
  station: ClimateDataset,
  groups: readonly MultiSourceYearGroup[],
  options: {
    comparisonCriteria?: Partial<MultiSourceComparisonCriteria>;
    holdoutCriteria?: Partial<McpValidationCriteria>;
    daylightThresholdWm2?: number;
    maximumDistanceKm?: number;
    runProviderHoldout?: boolean;
    mcp?: LongTermMcpOptions;
    completedAt?: string;
  } = {},
): MultiSourceOperationResult<MultiSourceLongTermMcpResult> {
  if (groups.length < 2) {
    return {
      result: null,
      errors: [
        {
          code: "insufficient-years",
          message:
            "São necessários pelo menos dois anos de consenso multi-fonte para construir o MCP.",
        },
      ],
    };
  }
  const orderedGroups = [...groups].sort(
    (left, right) => left.year - right.year,
  );
  const years = new Set<number>();
  const baselineProviders = orderedGroups[0].sources
    .map((input) => input.provider)
    .sort();
  const consensusYears: MultiSourceConsensusResult[] = [];
  for (const group of orderedGroups) {
    if (years.has(group.year)) {
      return {
        result: null,
        errors: [
          {
            code: "duplicate-year",
            year: group.year,
            message: `O ano multi-fonte ${group.year} aparece mais de uma vez.`,
          },
        ],
      };
    }
    years.add(group.year);
    if (
      group.sources.some((input) => input.dataset.year !== group.year)
    ) {
      return {
        result: null,
        errors: [
          {
            code: "source-validation",
            year: group.year,
            message:
              "O ano declarado pelo grupo diverge de uma ou mais séries climáticas.",
          },
        ],
      };
    }
    const providers = group.sources
      .map((input) => input.provider)
      .sort();
    if (
      providers.length !== baselineProviders.length ||
      providers.some(
        (provider, index) => provider !== baselineProviders[index],
      )
    ) {
      return {
        result: null,
        errors: [
          {
            code: "provider-set-mismatch",
            year: group.year,
            message:
              "Todos os anos MCP devem usar exatamente o mesmo conjunto de provedores.",
          },
        ],
      };
    }
    if (
      group.sources.some(
        (input) =>
          (input.dataset.intervalMinutes ?? 60) !== 60 ||
          input.dataset.records.length !== 8760,
      )
    ) {
      return {
        result: null,
        errors: [
          {
            code: "mcp-failed",
            year: group.year,
            message:
              "A ponte MCP multi-fonte exige anos horários completos com 8.760 registros.",
          },
        ],
      };
    }
    const consensus = buildMultiSourceClimateConsensus(group.sources, {
      criteria: options.comparisonCriteria,
      daylightThresholdWm2: options.daylightThresholdWm2,
      targetLatitude: station.latitude,
      targetLongitude: station.longitude,
      maximumDistanceKm: options.maximumDistanceKm,
    });
    if (!consensus.result) {
      return {
        result: null,
        errors: consensus.errors.map((error) => ({
          code: "source-validation" as const,
          message: error.message,
          year: error.year ?? group.year,
          provider: error.provider,
        })),
      };
    }
    consensusYears.push(consensus.result);
  }
  const concurrentIndex = consensusYears.findIndex(
    (entry) => entry.dataset.year === station.year,
  );
  if (concurrentIndex < 0) {
    return {
      result: null,
      errors: [
        {
          code: "missing-concurrent-year",
          year: station.year,
          message:
            "A campanha da estação não possui um grupo multi-fonte no mesmo ano.",
        },
      ],
    };
  }
  let providerHoldout: MultiSourceProviderHoldoutResult | null = null;
  const concurrentGroup = orderedGroups[concurrentIndex];
  if (
    options.runProviderHoldout !== false &&
    concurrentGroup.sources.length >= 3
  ) {
    const holdout = runMultiSourceProviderHoldout(
      station,
      concurrentGroup.sources,
      {
        criteria: options.holdoutCriteria,
        comparisonCriteria: options.comparisonCriteria,
        daylightThresholdWm2: options.daylightThresholdWm2,
        maximumDistanceKm: options.maximumDistanceKm,
        minimumPairedSamplesPerMonth:
          options.mcp?.minimumPairedSamplesPerMonth,
      },
    );
    if (!holdout.result) {
      return { result: null, errors: holdout.errors };
    }
    providerHoldout = holdout.result;
  }
  const concurrentReference = consensusYears[concurrentIndex].dataset;
  const mcpBuild = buildLongTermMcp(
    station,
    concurrentReference,
    consensusYears.map((entry) => entry.dataset),
    {
      ...options.mcp,
      daylightThresholdWm2:
        options.daylightThresholdWm2 ??
        options.mcp?.daylightThresholdWm2,
    },
  );
  if (!mcpBuild.result) {
    return {
      result: null,
      errors: mcpBuild.errors.map((error) => ({
        code: "mcp-failed" as const,
        message: error.message,
        year: station.year,
      })),
    };
  }
  const recommendedClimateSourceUncertaintyPercent = round(
    Math.max(
      ...consensusYears.map(
        (entry) =>
          entry.summary.recommendedClimateSourceUncertaintyPercent,
      ),
    ),
  );
  const screeningPassed =
    consensusYears.every((entry) => entry.summary.screeningPassed) &&
    (providerHoldout?.screeningPassed ?? true);
  const fingerprint = checksumOf("multisource-mcp", {
    modelVersion: MULTI_SOURCE_MCP_VERSION,
    stationChecksum: station.checksum,
    consensusYears: consensusYears.map((entry) => [
      entry.dataset.year,
      entry.summary.fingerprint,
      entry.dataset.checksum,
    ]),
    providerHoldoutFingerprint: providerHoldout?.fingerprint ?? null,
    mcpFingerprint: mcpBuild.result.fingerprint,
    recommendedClimateSourceUncertaintyPercent,
  });
  const warnings = [
    ...(!providerHoldout
      ? [
          "O holdout entre provedores não foi executado; ele exige três fontes no ano simultâneo e pode ter sido desativado explicitamente.",
        ]
      : []),
    ...(!screeningPassed
      ? [
          "Ao menos um gate de concordância ou holdout por provedor falhou; o MCP permanece calculável, mas exige revisão.",
        ]
      : []),
    "A dispersão entre fontes alimenta somente a incerteza de fonte climática; a variabilidade interanual continua sendo tratada pela distribuição empírica MCP.",
    "Mesmo com todas as triagens aprovadas, certificationEligible permanece falso até validação externa.",
  ];
  return {
    result: {
      modelVersion: MULTI_SOURCE_MCP_VERSION,
      fingerprint,
      providers: baselineProviders,
      consensusYears,
      providerHoldout,
      recommendedClimateSourceUncertaintyPercent,
      screeningPassed,
      certificationEligible: false,
      mcp: mcpBuild.result,
      completedAt: options.completedAt ?? new Date().toISOString(),
      warnings,
    },
    errors: [],
  };
}

export function withMultiSourceClimateUncertainty(
  configuration: EconomicConfiguration,
  study: MultiSourceLongTermMcpResult,
): EconomicConfiguration {
  return {
    ...configuration,
    uncertaintyBudget: {
      ...DEFAULT_UNCERTAINTY_BUDGET,
      ...configuration.uncertaintyBudget,
      climateSourcePercent:
        study.recommendedClimateSourceUncertaintyPercent,
    },
  };
}

export function runMultiSourceMcpEnergyPxxSimulation(
  study: MultiSourceLongTermMcpResult,
  electrical: ElectricalConfiguration,
  configuration: SimulationConfiguration,
  scene: NearShadingSceneConfiguration | undefined,
  plant: PlantConfiguration | undefined,
  moduleLayouts?: Record<string, ModuleLayoutConfiguration>,
): McpEnergyBuildResult {
  const built = runMcpEnergyPxxSimulation(
    study.mcp,
    electrical,
    configuration,
    scene,
    plant,
    moduleLayouts,
  );
  if (!built.result) return built;
  return {
    result: {
      ...built.result,
      multiSourceMcpFingerprint: study.fingerprint,
      climateSourceUncertaintyPercent:
        study.recommendedClimateSourceUncertaintyPercent,
      evidenceFingerprint: checksumOf("multisource-mcp-energy", {
        multiSourceMcpFingerprint: study.fingerprint,
        mcpEnergyFingerprint: built.result.evidenceFingerprint,
      }),
      warnings: [
        ...built.result.warnings,
        `O PXX está ligado ao consenso multi-fonte ${study.fingerprint} e à incerteza de fonte recomendada de ${study.recommendedClimateSourceUncertaintyPercent.toFixed(2)}%.`,
      ],
    },
    errors: [],
  };
}
