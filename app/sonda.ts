import {
  type ClimateDataset,
  type WeatherRecord,
  calendarFromIndex,
  weatherRecordsChecksum,
} from "./simulation.ts";

export const SONDA_PARSER_VERSION = "PVBR SONDA hourly CSV 1.1";

export type SondaParseResult = {
  dataset: ClimateDataset | null;
  errors: string[];
  warnings: string[];
};

export type SondaParseOptions = {
  fileName: string;
  parsedAt: string;
  latitude: number;
  longitude: number;
  stationName?: string;
};

function normalizeHeader(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function parseNumber(value: string, delimiter: string) {
  const normalized = delimiter === ";" ? value.replace(",", ".") : value;
  const parsed = Number(normalized.trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function parseTimestamp(value: string) {
  const iso = value.match(
    /^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}):(\d{2})/,
  );
  const br = value.match(
    /^(\d{2})[-/](\d{2})[-/](\d{4})[ T](\d{2}):(\d{2})/,
  );
  if (!iso && !br) return null;
  const match = iso ?? br!;
  const year = Number(iso ? match[1] : match[3]);
  const month = Number(match[2]);
  const day = Number(iso ? match[3] : match[1]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    (minute !== 0 && minute !== 30)
  ) {
    return null;
  }
  return { year, month, day, hour, minute };
}

function columnIndex(columns: string[], aliases: string[]) {
  return columns.findIndex((column) =>
    aliases.some((alias) => column === alias || column.includes(alias)),
  );
}

export function parseSondaCsv(
  csvText: string,
  options: SondaParseOptions,
): SondaParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (
    !Number.isFinite(options.latitude) ||
    !Number.isFinite(options.longitude) ||
    options.latitude < -90 ||
    options.latitude > 90 ||
    options.longitude < -180 ||
    options.longitude > 180
  ) {
    return {
      dataset: null,
      errors: ["Informe coordenadas válidas da estação SONDA."],
      warnings,
    };
  }

  const lines = csvText
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    return {
      dataset: null,
      errors: ["Arquivo vazio ou sem registros horários."],
      warnings,
    };
  }

  const delimiter = lines[0].split(";").length > lines[0].split(",").length
    ? ";"
    : ",";
  const columns = lines[0].split(delimiter).map(normalizeHeader);
  const timeIndex = columnIndex(columns, ["timestamp", "datahora", "datetime", "time"]);
  const resolvedTimeIndex = timeIndex >= 0 ? timeIndex : 0;
  const ghiIndex = columnIndex(columns, ["glo_avg", "ghi"]);
  const dniIndex = columnIndex(columns, ["dir_avg", "dni"]);
  const dhiIndex = columnIndex(columns, ["dif_avg", "dhi"]);
  const temperatureIndex = columnIndex(columns, ["tar_avg", "t_avg", "temp"]);
  const windIndex = columnIndex(columns, ["ws_avg", "vel_vent", "wind"]);

  if (ghiIndex < 0) errors.push("Coluna GHI/Glo_Avg não encontrada.");
  if (temperatureIndex < 0) errors.push("Coluna de temperatura não encontrada.");
  if (windIndex < 0) errors.push("Coluna de velocidade do vento não encontrada.");
  if ((dniIndex < 0) !== (dhiIndex < 0)) {
    errors.push("DNI e DHI devem estar ambas presentes ou ambas ausentes.");
  }
  if (errors.length > 0) return { dataset: null, errors, warnings };

  const byHour = new Map<string, Omit<WeatherRecord, "dayOfYear" | "hour">>();
  let detectedYear: number | null = null;
  let leapRows = 0;
  for (let lineIndex = 1; lineIndex < lines.length; lineIndex += 1) {
    const row = lines[lineIndex].split(delimiter).map((value) => value.trim());
    const timestamp = parseTimestamp(row[resolvedTimeIndex] ?? "");
    if (!timestamp) {
      if (errors.length < 8) errors.push(`Timestamp inválido na linha ${lineIndex + 1}.`);
      continue;
    }
    if (timestamp.month === 2 && timestamp.day === 29) {
      leapRows += 1;
      continue;
    }
    if (detectedYear === null) detectedYear = timestamp.year;
    if (timestamp.year !== detectedYear) {
      if (errors.length < 8) errors.push(`Mais de um ano encontrado na linha ${lineIndex + 1}.`);
      continue;
    }
    const key = `${timestamp.month}-${timestamp.day}-${timestamp.hour}`;
    if (byHour.has(key)) {
      if (errors.length < 8) {
        errors.push(
          `Mais de um registro na hora ${key}. Exporte/normalize a série SONDA para resolução horária antes de importar.`,
        );
      }
      continue;
    }
    const ghi = parseNumber(row[ghiIndex] ?? "", delimiter);
    const temperature = parseNumber(row[temperatureIndex] ?? "", delimiter);
    const wind = parseNumber(row[windIndex] ?? "", delimiter);
    const dni = dniIndex >= 0 ? parseNumber(row[dniIndex] ?? "", delimiter) : null;
    const dhi = dhiIndex >= 0 ? parseNumber(row[dhiIndex] ?? "", delimiter) : null;
    if (
      ghi === null ||
      temperature === null ||
      wind === null ||
      ghi < 0 ||
      ghi > 1500 ||
      temperature < -60 ||
      temperature > 70 ||
      wind < 0 ||
      wind > 75 ||
      (dni !== null && (dni < 0 || dni > 1500)) ||
      (dhi !== null && (dhi < 0 || dhi > 1500))
    ) {
      if (errors.length < 8) errors.push(`Valor ausente ou inválido na linha ${lineIndex + 1}.`);
      continue;
    }
    byHour.set(key, {
      month: timestamp.month,
      dayOfMonth: timestamp.day,
      ghiWm2: ghi,
      dniWm2: dni,
      dhiWm2: dhi,
      tempAirC: temperature,
      windSpeedMs: wind,
    });
  }

  const records: WeatherRecord[] = [];
  for (let index = 0; index < 8760; index += 1) {
    const expected = calendarFromIndex(index);
    const value = byHour.get(
      `${expected.month}-${expected.dayOfMonth}-${Math.floor(expected.hour)}`,
    );
    if (!value) {
      if (errors.length < 8) {
        errors.push(
          `Lacuna em ${String(expected.dayOfMonth).padStart(2, "0")}/${String(expected.month).padStart(2, "0")} ${Math.floor(expected.hour)}:00 UTC.`,
        );
      }
      continue;
    }
    records.push({ ...value, dayOfYear: expected.dayOfYear, hour: expected.hour });
  }
  if (errors.length > 0 || records.length !== 8760 || byHour.size !== 8760) {
    if (errors.length === 0) {
      errors.push(`A série contém ${byHour.size} horas únicas; eram esperadas 8.760.`);
    }
    return { dataset: null, errors, warnings };
  }
  if (leapRows > 0) {
    warnings.push(`${leapRows} registro(s) de 29 de fevereiro foram removidos de forma explícita.`);
  }
  if (dniIndex < 0) {
    warnings.push("DNI e DHI não foram fornecidas; o motor fará decomposição explícita a partir de GHI.");
  }

  const annualGhiKwhM2 = records.reduce(
    (sum, record) => sum + record.ghiWm2 / 1000,
    0,
  );
  const meanTemperatureC =
    records.reduce((sum, record) => sum + record.tempAirC, 0) /
    records.length;
  const stationName = options.stationName?.trim() || options.fileName;
  return {
    dataset: {
      source: "sonda",
      label: `Rede SONDA · ${stationName}`,
      checksum: weatherRecordsChecksum(records, {
        provider: "sonda",
        parserVersion: SONDA_PARSER_VERSION,
        fileName: options.fileName,
        stationName,
        latitude: options.latitude,
        longitude: options.longitude,
        year: detectedYear,
        timeStandard: "UTC",
      }),
      latitude: options.latitude,
      longitude: options.longitude,
      timeZone: 0,
      timeStandard: "UTC",
      records,
      annualGhiKwhM2,
      meanTemperatureC,
      year: detectedYear ?? undefined,
      apiVersion: SONDA_PARSER_VERSION,
      retrievedAt: options.parsedAt,
      warnings,
    },
    errors: [],
    warnings,
  };
}
