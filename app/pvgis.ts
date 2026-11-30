import {
  type ClimateDataset,
  type WeatherRecord,
  calculateSolarPosition,
  calendarFromIndex,
  weatherRecordsChecksum,
} from "./simulation.ts";

export type PvgisHourlyRow = {
  time: string;
  "T2m": number;
  "WS10m": number;
  /** Campos publicados pelo produto TMY. */
  "G(h)"?: number;
  "Gb(n)"?: number;
  "Gd(h)"?: number;
  /** Campos publicados pelo endpoint histórico /seriescalc. */
  "G(i)"?: number;
  "Gb(i)"?: number;
  "Gd(i)"?: number;
  "Gr(i)"?: number;
  "RH"?: number;
  "IR(h)"?: number;
  "WD10m"?: number;
  "SP"?: number;
};
export type PvgisPayload = {
  inputs?: {
    location?: {
      latitude: number;
      longitude: number;
      elevation: number;
    };
    meteo_data?: {
      radiation_db: string;
      meteo_db: string;
      year_min: number;
      year_max: number;
      use_horizon: boolean;
      horizon_db: string;
    };
  };
  outputs?: {
    /** Endpoint /tmy. */
    tmy_hourly?: PvgisHourlyRow[];
    /** Endpoint /seriescalc para um ano civil observado. */
    hourly?: PvgisHourlyRow[];
  };
};

export type PvgisParseResult = {
  dataset: ClimateDataset | null;
  errors: string[];
  warnings: string[];
};

export type PvgisHistoricalYearsResult = {
  datasets: ClimateDataset[];
  excludedYears: { year: number; reason: string }[];
  errors: string[];
  warnings: string[];
};
export function parsePvgisClimate(
  payload: PvgisPayload,
  options: {
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    year?: number;
    product?: "tmy" | "historical";
    retrievedAt?: string;
  }
): PvgisParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const product =
    options.product ?? (payload.outputs?.hourly ? "historical" : "tmy");
  const hourly =
    product === "historical"
      ? payload.outputs?.hourly
      : payload.outputs?.tmy_hourly;
  if (!hourly || !Array.isArray(hourly)) {
    return {
      dataset: null,
      errors: [
        product === "historical"
          ? "A resposta PVGIS não contém a série histórica hourly."
          : "A resposta PVGIS não contém dados horários tmy_hourly.",
      ],
      warnings,
    };
  }

  // Remove o dia 29 de fevereiro se vier no TMY
  const validRecords = hourly.filter((row) => {
    const time = row.time || "";
    return time.slice(4, 8) !== "0229";
  });

  if (validRecords.length !== 8760) {
    return {
      dataset: null,
      errors: [
        `O PVGIS retornou ${validRecords.length.toLocaleString("pt-BR")} horas válidas; eram esperadas 8.760.`,
      ],
      warnings,
    };
  }

  // A API TMY publica timestamps UTC; o núcleo deve receber a mesma base.
  const timeZone = 0;

  const records: WeatherRecord[] = [];
  let missingWindRows = 0;
  
  let annualGhiSum = 0;
  let annualTempSum = 0;

  for (const [index, row] of validRecords.entries()) {
    const time = row.time || "";
    const match = time.match(/^(\d{4})(\d{2})(\d{2}):(\d{2})(\d{2})$/);
    if (!match) {
      if (errors.length < 6) errors.push(`Timestamp PVGIS inválido: ${time}.`);
      continue;
    }

    const recordYear = Number(match[1]);
    const month = Number(match[2]);
    const dayOfMonth = Number(match[3]);
    const hourSlot = Number(match[4]);
    
    // TMY PVGIS utiliza UTC (verificar time standard, PVGIS TMY é UTC por padrão)
    // Para simplificar, assumiremos que PVGIS entrega o índice horário.
    const expected = calendarFromIndex(index);
    if (
      (product === "historical" &&
        options.year !== undefined &&
        recordYear !== options.year) ||
      month !== expected.month ||
      dayOfMonth !== expected.dayOfMonth ||
      hourSlot !== Math.floor(expected.hour)
    ) {
      if (errors.length < 6) {
        errors.push(`A série PVGIS possui uma lacuna ou hora fora de ordem em ${time}.`);
      }
      continue;
    }

    const temperature = row["T2m"];
    const windValue = row["WS10m"];
    let ghi: number | undefined;
    let dniValue: number | undefined;
    let dhiValue: number | undefined;
    if (product === "historical") {
      const beamHorizontal = row["Gb(i)"];
      const diffuseHorizontal = row["Gd(i)"];
      const reflectedHorizontal = row["Gr(i)"] ?? 0;
      if (
        beamHorizontal !== undefined &&
        diffuseHorizontal !== undefined &&
        Number.isFinite(reflectedHorizontal)
      ) {
        ghi =
          row["G(i)"] ??
          beamHorizontal + diffuseHorizontal + reflectedHorizontal;
        dhiValue = diffuseHorizontal + reflectedHorizontal;
        const solar = calculateSolarPosition(
          expected.dayOfYear,
          expected.hour,
          payload.inputs?.location?.latitude ?? options.latitude,
          payload.inputs?.location?.longitude ?? options.longitude,
          timeZone,
        );
        dniValue =
          solar.cosZenith > 0.01
            ? beamHorizontal / solar.cosZenith
            : beamHorizontal <= 1
              ? 0
              : undefined;
      }
    } else {
      ghi = row["G(h)"];
      dniValue = row["Gb(n)"];
      dhiValue = row["Gd(h)"];
    }
    const windMissing = windValue === undefined;
    if (windMissing) missingWindRows += 1;
    if (
      ghi === undefined ||
      temperature === undefined ||
      windMissing ||
      dniValue === undefined ||
      dhiValue === undefined
    ) {
      if (errors.length < 6) {
        errors.push(`A série PVGIS possui componente obrigatório ausente em ${time}.`);
      }
      continue;
    }

    if (ghi < -1 || ghi > 1500 || temperature < -60 || temperature > 70) {
      if (errors.length < 6) {
        errors.push(`A série PVGIS possui valor fora da faixa aceita em ${time}.`);
      }
      continue;
    }
    if (windValue < 0 || windValue > 75) {
      if (errors.length < 6) {
        errors.push(`A série PVGIS possui vento fora da faixa aceita em ${time}.`);
      }
      continue;
    }
    if (dniValue < -1 || dniValue > 1500 || dhiValue < -1 || dhiValue > 1500) {
      if (errors.length < 6) {
        errors.push(`A série PVGIS possui DNI/DHI fora da faixa aceita em ${time}.`);
      }
      continue;
    }
    const windSpeedMs = windValue;
    const dniWm2 = Math.max(0, dniValue);
    const dhiWm2 = Math.max(0, dhiValue);

    annualGhiSum += ghi;
    annualTempSum += temperature;

    records.push({
      month: expected.month,
      dayOfMonth: expected.dayOfMonth,
      dayOfYear: expected.dayOfYear,
      hour: expected.hour,
      ghiWm2: Math.max(0, ghi),
      dniWm2,
      dhiWm2,
      tempAirC: temperature,
      windSpeedMs,
    });
  }

  if (errors.length > 0 || records.length !== 8760) {
    return { dataset: null, errors, warnings };
  }

  if (missingWindRows > 0) {
    warnings.push(
      `A velocidade do vento não foi informada em ${missingWindRows.toLocaleString("pt-BR")} horas e foi assumida como 1 m/s.`
    );
  }

  const radiationDatabase =
    payload.inputs?.meteo_data?.radiation_db ?? "não informado";
  const apiVersion = "5.3";
  if (product === "tmy") {
    warnings.push(
      "PVGIS TMY é um ano meteorológico típico composto; não representa um ano civil observado.",
    );
  } else {
    warnings.push(
      "PVGIS histórico anual usado para comparação temporal com a estação; não é um TMY.",
      "O endpoint histórico fornece o feixe no plano horizontal; o DNI foi derivado pela posição solar e os slots UTC foram normalizados para o centro da hora.",
    );
  }

  return {
    dataset: {
      source: "pvgis", 
      label:
        product === "tmy"
          ? `PVGIS TMY (${radiationDatabase})`
          : `PVGIS histórico ${options.year ?? "ano"} (${radiationDatabase})`,
      checksum: weatherRecordsChecksum(records, {
        provider: "pvgis",
        product,
        apiVersion,
        radiationDatabase,
        latitude: payload.inputs?.location?.latitude ?? options.latitude,
        longitude: payload.inputs?.location?.longitude ?? options.longitude,
        sourceYear: options.year ?? null,
      }),
      latitude: payload.inputs?.location?.latitude ?? options.latitude,
      longitude: payload.inputs?.location?.longitude ?? options.longitude,
      timeZone,
      timeStandard: "UTC",
      records,
      year: product === "historical" ? options.year : undefined,
      annualGhiKwhM2: annualGhiSum / 1000,
      meanTemperatureC: annualTempSum / 8760,
      apiVersion,
      retrievedAt: options.retrievedAt,
      warnings,
    },
    errors: [],
    warnings,
  };
}
/**
 * Separa uma resposta /seriescalc multi-ano e normaliza cada ano civil de
 * forma independente. Anos bissextos perdem somente 29/02 no parser anual;
 * qualquer outra lacuna exclui o ano inteiro e fica registrada.
 */
export function parsePvgisHistoricalYears(
  payload: PvgisPayload,
  options: {
    city: string;
    state: string;
    latitude: number;
    longitude: number;
    startYear: number;
    endYear: number;
    retrievedAt?: string;
  },
): PvgisHistoricalYearsResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const datasets: ClimateDataset[] = [];
  const excludedYears: { year: number; reason: string }[] = [];
  if (
    !Number.isInteger(options.startYear) ||
    !Number.isInteger(options.endYear) ||
    options.endYear < options.startYear ||
    options.endYear - options.startYear + 1 > 20
  ) {
    return {
      datasets,
      excludedYears,
      errors: ["A faixa histórica deve conter de 1 a 20 anos civis."],
      warnings,
    };
  }
  const hourly = payload.outputs?.hourly;
  if (!hourly || !Array.isArray(hourly)) {
    return {
      datasets,
      excludedYears,
      errors: ["A resposta PVGIS não contém a série histórica hourly."],
      warnings,
    };
  }

  for (let year = options.startYear; year <= options.endYear; year += 1) {
    const yearRows = hourly.filter(
      (row) => row.time?.slice(0, 4) === String(year),
    );
    const parsed = parsePvgisClimate(
      { ...payload, outputs: { hourly: yearRows } },
      {
        city: options.city,
        state: options.state,
        latitude: options.latitude,
        longitude: options.longitude,
        year,
        product: "historical",
        retrievedAt: options.retrievedAt,
      },
    );
    if (parsed.dataset) {
      datasets.push(parsed.dataset);
      for (const warning of parsed.warnings) {
        if (!warnings.includes(warning)) warnings.push(warning);
      }
      continue;
    }
    excludedYears.push({
      year,
      reason:
        parsed.errors[0] ??
        `O PVGIS não forneceu um ano completo para ${year}.`,
    });
  }

  if (datasets.length === 0) {
    errors.push(
      `Nenhum ano completo foi aceito na faixa ${options.startYear}–${options.endYear}.`,
    );
  }
  if (excludedYears.length > 0) {
    warnings.push(
      `${excludedYears.length} ano(s) ficaram fora da série longa; os motivos foram preservados para auditoria.`,
    );
  }
  return { datasets, excludedYears, errors, warnings };
}
