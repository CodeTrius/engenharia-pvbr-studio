export const INMET_PARSER_VERSION = "PVBR INMET CSV 1.0";
export const INMET_HISTORICAL_DATA_URL =
  "https://portal.inmet.gov.br/dadoshistoricos";

const HOUR_MS = 60 * 60 * 1000;
const HALF_HOUR_MS = 30 * 60 * 1000;

export type InmetStationMetadata = {
  region: string | null;
  state: string | null;
  stationName: string | null;
  wmoCode: string | null;
  latitude: number | null;
  longitude: number | null;
  altitudeM: number | null;
  foundationDate: string | null;
  /** Pares de metadados preservados após normalização apenas do rótulo. */
  extra: Record<string, string>;
};

export type InmetHourlyRecord = {
  /** Timestamp publicado pelo INMET: fim do acumulado da hora anterior. */
  intervalEndUtc: string;
  /** Centro do intervalo, calculado como `intervalEndUtc - 30 min`. */
  timestampUtc: string;
  year: number;
  month: number;
  dayOfMonth: number;
  dayOfYear: number;
  /** Hora decimal UTC do centro do intervalo, sempre terminada em 0,5. */
  hour: number;
  ghiWm2: number | null;
  /** INMET não fornece DNI neste arquivo; nenhuma decomposição é inventada. */
  dniWm2: null;
  /** INMET não fornece DHI neste arquivo; nenhuma decomposição é inventada. */
  dhiWm2: null;
  tempAirC: number | null;
  windSpeedMs: number | null;
  sourceLine: number;
};

export type InmetQualitySummary = {
  expectedYear: number;
  isLeapYear: boolean;
  expectedHours: number;
  recordCount: number;
  uniqueTimestampCount: number;
  annualUniqueTimestampCount: number;
  completenessPercent: number;
  duplicateCount: number;
  invalidRowCount: number;
  outOfOrderCount: number;
  unexpectedTimestampCount: number;
  missingIntervalCount: number;
  /** Fins de intervalo ausentes; a função nunca cria registros para eles. */
  missingIntervalEndUtc: string[];
  leapDayRecordCount: number;
  missingGhiCount: number;
  missingTemperatureCount: number;
  missingWindCount: number;
  negativeGhiCount: number;
  implausibleGhiCount: number;
  implausibleTemperatureCount: number;
  implausibleWindCount: number;
  firstIntervalEndUtc: string | null;
  lastIntervalEndUtc: string | null;
};

export type InmetProvenance = {
  provider: "Instituto Nacional de Meteorologia (INMET)";
  sourceType: "user-upload";
  officialSourceUrl: typeof INMET_HISTORICAL_DATA_URL;
  parserVersion: typeof INMET_PARSER_VERSION;
  fileName: string | null;
  parsedAt: string | null;
  inputEncoding: "already-decoded-text";
  timestampInterpretation: "end-of-previous-hour-shifted-to-center-minus-30m";
  radiationConversion: "RADIACAO GLOBAL kJ/m2 divided by 3.6 to hourly-average W/m2";
  componentPolicy: "DNI/DHI not derived; both remain null";
  originalColumns: {
    date: string;
    hourUtc: string;
    globalRadiation: string;
    airTemperature: string;
    windSpeed: string;
  };
};

export type InmetDataset = {
  source: "inmet-upload";
  label: string;
  checksum: string;
  year: number;
  timeStandard: "UTC";
  intervalMinutes: 60;
  station: InmetStationMetadata;
  records: InmetHourlyRecord[];
  /** Soma somente valores GHI observados, uma vez por timestamp do ano-alvo. */
  observedGhiKwhM2: number;
  /** Disponível somente quando as 8.760/8.784 horas têm GHI válido e único. */
  annualGhiKwhM2: number | null;
  meanTemperatureC: number | null;
  meanWindSpeedMs: number | null;
  quality: InmetQualitySummary;
  provenance: InmetProvenance;
  warnings: string[];
};

export type InmetCsvParseOptions = {
  fileName?: string;
  /** Torna a função determinística: nenhum horário atual é criado por padrão. */
  parsedAt?: string;
  /** Força o ano cuja completude anual deve ser avaliada. */
  expectedYear?: number;
};

export type InmetCsvParseResult = {
  dataset: InmetDataset | null;
  errors: string[];
  warnings: string[];
};

type ParsedColumns = {
  date: number;
  hourUtc: number;
  globalRadiation: number;
  airTemperature: number;
  windSpeed: number;
};

function repairCommonPortugueseMojibake(value: string) {
  const replacements: ReadonlyArray<readonly [string, string]> = [
    ["Ã‡", "Ç"],
    ["Ã§", "ç"],
    ["Ãƒ", "Ã"],
    ["Ã£", "ã"],
    ["Ã", "Á"],
    ["Ã¡", "á"],
    ["Ã‰", "É"],
    ["Ã©", "é"],
    ["Ã", "Í"],
    ["Ã­", "í"],
    ["Ã“", "Ó"],
    ["Ã³", "ó"],
    ["Ãš", "Ú"],
    ["Ãº", "ú"],
    ["Â°", "°"],
    ["Â²", "²"],
  ];
  let repaired = value;
  // Duas passagens também corrigem cabeçalhos que passaram por dupla
  // interpretação UTF-8/Windows-1252, sem tentar adivinhar o encoding do blob.
  for (let pass = 0; pass < 2; pass += 1) {
    for (const [broken, correct] of replacements) {
      repaired = repaired.replaceAll(broken, correct);
    }
  }
  return repaired;
}

function normalizedText(value: string) {
  return repairCommonPortugueseMojibake(value)
    .replace(/^\uFEFF/, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function splitSemicolonLine(line: string) {
  const cells: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ";" && !quoted) {
      cells.push(repairCommonPortugueseMojibake(cell.trim()));
      cell = "";
    } else {
      cell += character;
    }
  }
  cells.push(repairCommonPortugueseMojibake(cell.trim()));
  return cells;
}

function isMissingToken(value: string) {
  const normalized = normalizedText(value);
  return (
    normalized === "" ||
    normalized === "null" ||
    normalized === "nan" ||
    normalized === "na" ||
    normalized === "n a" ||
    /^\/+$/u.test(value.trim()) ||
    /^-?999(?:9)?(?:[.,]0+)?$/u.test(value.trim())
  );
}

function parseBrazilianNumber(value: string): number | null {
  if (isMissingToken(value)) return null;
  let normalized = value.trim().replace(/\s+/g, "");
  if (normalized.includes(",")) {
    normalized = normalized.replaceAll(".", "").replace(",", ".");
  }
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function validatedUtcDate(year: number, month: number, day: number) {
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day)
  ) {
    return null;
  }
  const timestamp = Date.UTC(year, month - 1, day);
  const date = new Date(timestamp);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return timestamp;
}

function parseDateUtc(value: string) {
  const trimmed = value.trim();
  let match = trimmed.match(/^(\d{4})[-/]([01]?\d)[-/]([0-3]?\d)$/u);
  if (match) {
    return validatedUtcDate(Number(match[1]), Number(match[2]), Number(match[3]));
  }
  match = trimmed.match(/^([0-3]?\d)[-/]([01]?\d)[-/](\d{4})$/u);
  if (match) {
    return validatedUtcDate(Number(match[3]), Number(match[2]), Number(match[1]));
  }
  return null;
}

function parseHourUtc(value: string) {
  const compact = value
    .toUpperCase()
    .replace("UTC", "")
    .replace(/\s+/g, "")
    .trim();
  let hour: number;
  let minute: number;
  const colon = compact.match(/^(\d{1,2}):(\d{2})$/u);
  if (colon) {
    hour = Number(colon[1]);
    minute = Number(colon[2]);
  } else if (/^\d{1,4}$/u.test(compact)) {
    if (compact.length <= 2) {
      // Alguns programas removem os zeros à esquerda ao abrir o CSV. Nesse
      // caso 0…23 representam horas inteiras, não minutos.
      hour = Number(compact);
      minute = 0;
    } else {
      const padded = compact.padStart(4, "0");
      hour = Number(padded.slice(0, 2));
      minute = Number(padded.slice(2));
    }
  } else {
    return null;
  }
  if (minute !== 0 || hour < 0 || hour > 24 || (hour === 24 && minute !== 0)) {
    return null;
  }
  return { hour, minute };
}

/** Retorna o fim do intervalo oficial em ISO UTC, ou `null` se inválido. */
export function parseInmetIntervalEndUtc(dateValue: string, hourValue: string) {
  const dateTimestamp = parseDateUtc(dateValue);
  const time = parseHourUtc(hourValue);
  if (dateTimestamp === null || time === null) return null;
  return new Date(dateTimestamp + time.hour * HOUR_MS).toISOString();
}

/**
 * kJ/m² acumulados durante uma hora ÷ 3,6 = W/m² médios nessa hora.
 */
export function inmetRadiationKjM2ToAverageWm2(value: number) {
  return value / 3.6;
}

function calendarAtUtc(timestamp: number) {
  const date = new Date(timestamp);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const dayOfMonth = date.getUTCDate();
  const dayOfYear =
    Math.floor((Date.UTC(year, month - 1, dayOfMonth) - Date.UTC(year, 0, 1)) / 86_400_000) +
    1;
  return {
    year,
    month,
    dayOfMonth,
    dayOfYear,
    hour: date.getUTCHours() + date.getUTCMinutes() / 60,
  };
}

function isLeapYear(year: number) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function findColumn(headers: readonly string[], predicate: (value: string) => boolean) {
  return headers.findIndex((header) => predicate(normalizedText(header)));
}

function resolveColumns(headers: readonly string[]): ParsedColumns | null {
  const date = findColumn(
    headers,
    (value) => value === "data" || value === "data medicao" || value.startsWith("data "),
  );
  const hourUtc = findColumn(
    headers,
    (value) => value.includes("hora") && (value.includes("utc") || value.includes("medicao")),
  );
  const globalRadiation = findColumn(
    headers,
    (value) =>
      value.includes("global") &&
      (value.includes("radiacao") || value.includes("kj m2") || value.includes("kj m")),
  );
  const airTemperature = findColumn(
    headers,
    (value) =>
      value.includes("temperatura") &&
      (value.includes("bulbo seco") || value.includes("do ar")) &&
      !value.includes("maxima") &&
      !value.includes("minima"),
  );
  const windSpeed = findColumn(
    headers,
    (value) =>
      value.includes("vento") &&
      value.includes("velocidade") &&
      !value.includes("rajada"),
  );
  if (
    date < 0 ||
    hourUtc < 0 ||
    globalRadiation < 0 ||
    airTemperature < 0 ||
    windSpeed < 0
  ) {
    return null;
  }
  return { date, hourUtc, globalRadiation, airTemperature, windSpeed };
}

function findHeader(lines: readonly string[]) {
  for (let index = 0; index < lines.length; index += 1) {
    if (!lines[index].includes(";")) continue;
    const headers = splitSemicolonLine(lines[index]);
    const columns = resolveColumns(headers);
    if (columns) return { index, headers, columns };
  }
  return null;
}

function emptyStationMetadata(): InmetStationMetadata {
  return {
    region: null,
    state: null,
    stationName: null,
    wmoCode: null,
    latitude: null,
    longitude: null,
    altitudeM: null,
    foundationDate: null,
    extra: {},
  };
}

function parseStationMetadata(lines: readonly string[]) {
  const metadata = emptyStationMetadata();
  for (const line of lines) {
    if (!line.includes(";")) continue;
    const cells = splitSemicolonLine(line);
    const rawKey = cells[0]?.replace(/:\s*$/u, "").trim() ?? "";
    const rawValue = cells.slice(1).find((cell) => cell.trim() !== "")?.trim() ?? "";
    if (!rawKey || !rawValue) continue;
    const key = normalizedText(rawKey);
    metadata.extra[key] = rawValue;
    if (key === "regiao") metadata.region = rawValue;
    else if (key === "uf") metadata.state = rawValue;
    else if (key === "estacao" || key === "nome da estacao") {
      metadata.stationName = rawValue;
    } else if (key.includes("codigo") && key.includes("wmo")) {
      metadata.wmoCode = rawValue;
    } else if (key === "latitude") {
      metadata.latitude = parseBrazilianNumber(rawValue);
    } else if (key === "longitude") {
      metadata.longitude = parseBrazilianNumber(rawValue);
    } else if (key === "altitude") {
      metadata.altitudeM = parseBrazilianNumber(rawValue);
    } else if (key.includes("data") && key.includes("fundacao")) {
      metadata.foundationDate = rawValue;
    }
  }
  return metadata;
}

function fnv1aChecksum(parts: readonly string[]) {
  let hash = 2166136261;
  for (const part of parts) {
    for (let index = 0; index < part.length; index += 1) {
      hash ^= part.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function mostFrequentEndYear(records: readonly InmetHourlyRecord[]) {
  const counts = new Map<number, number>();
  for (const record of records) {
    const year = new Date(record.intervalEndUtc).getUTCFullYear();
    counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts.entries()].sort(
    (left, right) => right[1] - left[1] || left[0] - right[0],
  )[0]?.[0] ?? null;
}

function finiteMean(values: readonly (number | null)[]) {
  const finite = values.filter((value): value is number => value !== null);
  return finite.length
    ? finite.reduce((sum, value) => sum + value, 0) / finite.length
    : null;
}

/**
 * Analisa o CSV anual oficial de estação automática do INMET.
 *
 * A entrada deve ser texto já decodificado pelo chamador. A função é pura: não
 * lê arquivos, não acessa a rede, não cria timestamps atuais, não preenche
 * lacunas e não estima DNI/DHI.
 */
export function parseInmetCsv(
  text: string,
  options: InmetCsvParseOptions = {},
): InmetCsvParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!text.trim()) {
    return {
      dataset: null,
      errors: ["O arquivo INMET está vazio."],
      warnings,
    };
  }

  const lines = text
    .replace(/^\uFEFF/u, "")
    .split(/\r?\n/u)
    .map((line) => line.replace(/\r$/u, ""));
  const header = findHeader(lines);
  if (!header) {
    return {
      dataset: null,
      errors: [
        "Cabeçalho INMET não reconhecido. São obrigatórias DATA, HORA UTC, RADIACAO GLOBAL (kJ/m²), temperatura do ar e velocidade do vento.",
      ],
      warnings,
    };
  }
  const radiationHeader = normalizedText(
    header.headers[header.columns.globalRadiation] ?? "",
  );
  if (!radiationHeader.includes("kj")) {
    return {
      dataset: null,
      errors: [
        "A unidade da coluna RADIACAO GLOBAL não foi reconhecida como kJ/m²; nenhuma conversão foi aplicada.",
      ],
      warnings,
    };
  }

  const station = parseStationMetadata(lines.slice(0, header.index));
  const records: InmetHourlyRecord[] = [];
  const invalidExamples: string[] = [];
  let invalidRowCount = 0;
  let outOfOrderCount = 0;
  let previousEndTimestamp: number | null = null;

  for (let lineIndex = header.index + 1; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    if (!line.trim()) continue;
    const cells = splitSemicolonLine(line);
    const intervalEndIso = parseInmetIntervalEndUtc(
      cells[header.columns.date] ?? "",
      cells[header.columns.hourUtc] ?? "",
    );
    if (!intervalEndIso) {
      invalidRowCount += 1;
      if (invalidExamples.length < 3) {
        invalidExamples.push(`linha ${lineIndex + 1}`);
      }
      continue;
    }
    const intervalEndTimestamp = Date.parse(intervalEndIso);
    if (
      previousEndTimestamp !== null &&
      intervalEndTimestamp < previousEndTimestamp
    ) {
      outOfOrderCount += 1;
    }
    previousEndTimestamp = intervalEndTimestamp;
    const centerTimestamp = intervalEndTimestamp - HALF_HOUR_MS;
    const calendar = calendarAtUtc(centerTimestamp);
    const radiationKjM2 = parseBrazilianNumber(
      cells[header.columns.globalRadiation] ?? "",
    );
    records.push({
      intervalEndUtc: intervalEndIso,
      timestampUtc: new Date(centerTimestamp).toISOString(),
      ...calendar,
      ghiWm2:
        radiationKjM2 === null
          ? null
          : inmetRadiationKjM2ToAverageWm2(radiationKjM2),
      dniWm2: null,
      dhiWm2: null,
      tempAirC: parseBrazilianNumber(
        cells[header.columns.airTemperature] ?? "",
      ),
      windSpeedMs: parseBrazilianNumber(
        cells[header.columns.windSpeed] ?? "",
      ),
      sourceLine: lineIndex + 1,
    });
  }

  if (!records.length) {
    return {
      dataset: null,
      errors: ["Nenhuma linha horária válida foi encontrada no arquivo INMET."],
      warnings: invalidRowCount
        ? [`${invalidRowCount} linha(s) possuíam DATA/HORA UTC inválida(s).`]
        : warnings,
    };
  }

  records.sort(
    (left, right) =>
      left.intervalEndUtc.localeCompare(right.intervalEndUtc) ||
      left.sourceLine - right.sourceLine,
  );
  const inferredYear = mostFrequentEndYear(records);
  const expectedYear = options.expectedYear ?? inferredYear;
  if (
    expectedYear === null ||
    !Number.isInteger(expectedYear) ||
    expectedYear < 1900 ||
    expectedYear > 2200
  ) {
    return {
      dataset: null,
      errors: ["Não foi possível determinar um ano anual válido para a série INMET."],
      warnings,
    };
  }

  const allTimestampCounts = new Map<string, number>();
  for (const record of records) {
    allTimestampCounts.set(
      record.intervalEndUtc,
      (allTimestampCounts.get(record.intervalEndUtc) ?? 0) + 1,
    );
  }
  const duplicateCount = [...allTimestampCounts.values()].reduce(
    (sum, count) => sum + Math.max(0, count - 1),
    0,
  );
  const annualRecords = records.filter(
    (record) => new Date(record.intervalEndUtc).getUTCFullYear() === expectedYear,
  );
  const canonicalAnnualRecords = new Map<string, InmetHourlyRecord>();
  for (const record of annualRecords) {
    if (!canonicalAnnualRecords.has(record.intervalEndUtc)) {
      canonicalAnnualRecords.set(record.intervalEndUtc, record);
    }
  }
  const missingIntervalEndUtc: string[] = [];
  for (
    let timestamp = Date.UTC(expectedYear, 0, 1);
    timestamp < Date.UTC(expectedYear + 1, 0, 1);
    timestamp += HOUR_MS
  ) {
    const iso = new Date(timestamp).toISOString();
    if (!canonicalAnnualRecords.has(iso)) missingIntervalEndUtc.push(iso);
  }
  const uniqueAnnualRecords = [...canonicalAnnualRecords.values()];
  const leap = isLeapYear(expectedYear);
  const expectedHours = leap ? 8784 : 8760;
  const missingGhiCount = uniqueAnnualRecords.filter(
    (record) => record.ghiWm2 === null,
  ).length;
  const missingTemperatureCount = uniqueAnnualRecords.filter(
    (record) => record.tempAirC === null,
  ).length;
  const missingWindCount = uniqueAnnualRecords.filter(
    (record) => record.windSpeedMs === null,
  ).length;
  const negativeGhiCount = uniqueAnnualRecords.filter(
    (record) => record.ghiWm2 !== null && record.ghiWm2 < 0,
  ).length;
  const implausibleGhiCount = uniqueAnnualRecords.filter(
    (record) => record.ghiWm2 !== null && record.ghiWm2 > 1_500,
  ).length;
  const implausibleTemperatureCount = uniqueAnnualRecords.filter(
    (record) =>
      record.tempAirC !== null &&
      (record.tempAirC < -60 || record.tempAirC > 70),
  ).length;
  const implausibleWindCount = uniqueAnnualRecords.filter(
    (record) =>
      record.windSpeedMs !== null &&
      (record.windSpeedMs < 0 || record.windSpeedMs > 75),
  ).length;
  const leapDayRecordCount = uniqueAnnualRecords.filter((record) => {
    const end = new Date(record.intervalEndUtc);
    return end.getUTCMonth() === 1 && end.getUTCDate() === 29;
  }).length;
  const observedGhiKwhM2 = uniqueAnnualRecords.reduce(
    (sum, record) => sum + (record.ghiWm2 ?? 0) / 1000,
    0,
  );
  const annualGhiKwhM2 =
    missingIntervalEndUtc.length === 0 &&
    missingGhiCount === 0 &&
    negativeGhiCount === 0 &&
    implausibleGhiCount === 0 &&
    duplicateCount === 0
      ? observedGhiKwhM2
      : null;
  const firstIntervalEndUtc = records[0]?.intervalEndUtc ?? null;
  const lastIntervalEndUtc = records.at(-1)?.intervalEndUtc ?? null;
  const quality: InmetQualitySummary = {
    expectedYear,
    isLeapYear: leap,
    expectedHours,
    recordCount: records.length,
    uniqueTimestampCount: allTimestampCounts.size,
    annualUniqueTimestampCount: canonicalAnnualRecords.size,
    completenessPercent:
      Math.round((canonicalAnnualRecords.size / expectedHours) * 100_000) / 1000,
    duplicateCount,
    invalidRowCount,
    outOfOrderCount,
    unexpectedTimestampCount: records.length - annualRecords.length,
    missingIntervalCount: missingIntervalEndUtc.length,
    missingIntervalEndUtc,
    leapDayRecordCount,
    missingGhiCount,
    missingTemperatureCount,
    missingWindCount,
    negativeGhiCount,
    implausibleGhiCount,
    implausibleTemperatureCount,
    implausibleWindCount,
    firstIntervalEndUtc,
    lastIntervalEndUtc,
  };

  warnings.push(
    "DATA + HORA UTC foram interpretadas como fim do acumulado da hora anterior; cada registro foi deslocado 30 minutos para o centro do intervalo.",
    "RADIACAO GLOBAL em kJ/m² foi dividida por 3,6 para obter W/m² médios na hora.",
    "DNI e DHI não constam no arquivo INMET e não foram inferidas; ambas permanecem nulas até uma decomposição solar explícita e validada.",
    "Nenhuma lacuna, duplicata ou variável ausente foi preenchida automaticamente.",
    "Dados de estação histórica não constituem automaticamente um ano meteorológico típico (TMY) nem uma fonte bancável.",
  );
  if (invalidRowCount) {
    warnings.push(
      `${invalidRowCount.toLocaleString("pt-BR")} linha(s) com DATA/HORA UTC inválida(s) foram preservadas apenas na contagem de qualidade (${invalidExamples.join(", ")}).`,
    );
  }
  if (duplicateCount) {
    warnings.push(
      `${duplicateCount.toLocaleString("pt-BR")} registro(s) duplicado(s) detectado(s); os registros foram mantidos e os resumos usam a primeira ocorrência de cada timestamp.`,
    );
  }
  if (missingIntervalEndUtc.length) {
    warnings.push(
      `${missingIntervalEndUtc.length.toLocaleString("pt-BR")} intervalo(s) horário(s) ausente(s) em ${expectedYear}; a série não foi completada artificialmente.`,
    );
  }
  if (leap) {
    warnings.push(
      `Ano bissexto ${expectedYear}: esperadas 8.784 horas; 29 de fevereiro foi mantido (${leapDayRecordCount} registro(s)).`,
    );
  }
  if (missingGhiCount || missingTemperatureCount || missingWindCount) {
    warnings.push(
      `Valores ausentes no ano-alvo — GHI: ${missingGhiCount}, temperatura: ${missingTemperatureCount}, vento: ${missingWindCount}.`,
    );
  }
  if (
    negativeGhiCount ||
    implausibleGhiCount ||
    implausibleTemperatureCount ||
    implausibleWindCount
  ) {
    warnings.push(
      `Controle de faixa sinalizou GHI negativo: ${negativeGhiCount}, GHI > 1.500 W/m²: ${implausibleGhiCount}, temperatura fora de -60…70 °C: ${implausibleTemperatureCount}, vento fora de 0…75 m/s: ${implausibleWindCount}; os valores originais foram mantidos.`,
    );
  }
  if (outOfOrderCount) {
    warnings.push(
      `${outOfOrderCount.toLocaleString("pt-BR")} inversão(ões) cronológica(s) foi(ram) detectada(s) no arquivo; a saída foi ordenada sem criar registros.`,
    );
  }
  if (options.expectedYear !== undefined && inferredYear !== options.expectedYear) {
    warnings.push(
      `O ano solicitado (${options.expectedYear}) difere do ano predominante nos timestamps de fim (${inferredYear}).`,
    );
  }

  const stationIdentity =
    station.wmoCode ?? station.stationName ?? options.fileName ?? "estação sem identificação";
  const provenance: InmetProvenance = {
    provider: "Instituto Nacional de Meteorologia (INMET)",
    sourceType: "user-upload",
    officialSourceUrl: INMET_HISTORICAL_DATA_URL,
    parserVersion: INMET_PARSER_VERSION,
    fileName: options.fileName ?? null,
    parsedAt: options.parsedAt ?? null,
    inputEncoding: "already-decoded-text",
    timestampInterpretation:
      "end-of-previous-hour-shifted-to-center-minus-30m",
    radiationConversion:
      "RADIACAO GLOBAL kJ/m2 divided by 3.6 to hourly-average W/m2",
    componentPolicy: "DNI/DHI not derived; both remain null",
    originalColumns: {
      date: header.headers[header.columns.date],
      hourUtc: header.headers[header.columns.hourUtc],
      globalRadiation: header.headers[header.columns.globalRadiation],
      airTemperature: header.headers[header.columns.airTemperature],
      windSpeed: header.headers[header.columns.windSpeed],
    },
  };
  const checksum = fnv1aChecksum([
    INMET_PARSER_VERSION,
    stationIdentity,
    ...records.map((record) =>
      [
        record.intervalEndUtc,
        record.ghiWm2 ?? "",
        record.tempAirC ?? "",
        record.windSpeedMs ?? "",
      ].join("|"),
    ),
  ]);
  const dataset: InmetDataset = {
    source: "inmet-upload",
    label: `INMET · ${stationIdentity} · ${expectedYear}`,
    checksum,
    year: expectedYear,
    timeStandard: "UTC",
    intervalMinutes: 60,
    station,
    records,
    observedGhiKwhM2,
    annualGhiKwhM2,
    meanTemperatureC: finiteMean(
      uniqueAnnualRecords.map((record) => record.tempAirC),
    ),
    meanWindSpeedMs: finiteMean(
      uniqueAnnualRecords.map((record) => record.windSpeedMs),
    ),
    quality,
    provenance,
    warnings,
  };
  return { dataset, errors, warnings };
}
