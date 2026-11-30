import type {
  BankableClimateComponentQuality,
  BankableClimateQualitySummary,
  BankableClimateStationAdjustmentSummary,
  ClimateVariable,
} from "./climate-types.ts";
import {
  calculateSolarPosition,
  weatherRecordsChecksum,
  type ClimateDataset,
  type WeatherRecord,
} from "./simulation.ts";

export const BANKABLE_CLIMATE_QC_VERSION =
  "PVBR Climate QC 1.0 · BSRN/NREL 2024";
export const STATION_SATELLITE_ADJUSTMENT_VERSION =
  "PVBR monthly station-satellite adjustment 1.0";
export const REFERENCE_GAP_FILL_VERSION =
  "PVBR reference-series gap fill 1.0";

const NON_LEAP_MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

type RadiationComponent = "ghi" | "dni" | "dhi";

export type BankableClimateFlag = {
  recordIndex: number;
  month: number;
  dayOfMonth: number;
  hour: number;
  check:
    | "physically-possible"
    | "extremely-rare"
    | "component-closure"
    | "diffuse-ratio"
    | "meteorological";
  components: Array<RadiationComponent | "temperature" | "wind">;
  message: string;
};

export type BankableClimateAssessment = {
  summary: BankableClimateQualitySummary;
  flags: BankableClimateFlag[];
};

export type BankableClimateAssessmentOptions = {
  filledRecordIndexes?: Iterable<number>;
  maxFilledPercent?: number;
  stationAdjustment?: BankableClimateStationAdjustmentSummary;
};

type RadiationLimits = {
  physicallyPossibleLower: number;
  physicallyPossibleUpper: number;
  extremelyRareLower: number;
  extremelyRareUpper: number;
};

function round(value: number, digits = 4) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function expectedNonLeapDayOfYear(month: number, dayOfMonth: number) {
  if (
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(dayOfMonth) ||
    dayOfMonth < 1 ||
    dayOfMonth > NON_LEAP_MONTH_DAYS[month - 1]
  ) {
    return null;
  }
  return (
    NON_LEAP_MONTH_DAYS
      .slice(0, month - 1)
      .reduce((sum, days) => sum + days, 0) + dayOfMonth
  );
}
function calendarKey(record: Pick<WeatherRecord, "month" | "dayOfMonth" | "hour">) {
  return [
    record.month,
    record.dayOfMonth,
    round(record.hour, 6).toFixed(6),
  ].join("|");
}

function emptyComponentQuality(): BankableClimateComponentQuality {
  return {
    availableSamples: 0,
    missingSamples: 0,
    physicallyImpossibleCount: 0,
    extremelyRareCount: 0,
  };
}

function extraterrestrialNormalIrradiance(dayOfYear: number) {
  return (
    1367 *
    (1 + 0.033 * Math.cos((2 * Math.PI * dayOfYear) / 365))
  );
}

function radiationLimits(
  component: RadiationComponent,
  extraterrestrialNormalWm2: number,
  cosZenith: number,
): RadiationLimits {
  const cosPower12 = Math.max(0, cosZenith) ** 1.2;
  if (component === "ghi") {
    return {
      physicallyPossibleLower: -4,
      physicallyPossibleUpper:
        1.5 * extraterrestrialNormalWm2 * cosPower12 + 100,
      extremelyRareLower: -2,
      extremelyRareUpper:
        1.2 * extraterrestrialNormalWm2 * cosPower12 + 50,
    };
  }
  if (component === "dhi") {
    return {
      physicallyPossibleLower: -4,
      physicallyPossibleUpper:
        0.95 * extraterrestrialNormalWm2 * cosPower12 + 50,
      extremelyRareLower: -2,
      extremelyRareUpper:
        0.75 * extraterrestrialNormalWm2 * cosPower12 + 30,
    };
  }
  return {
    physicallyPossibleLower: -4,
    physicallyPossibleUpper: extraterrestrialNormalWm2,
    extremelyRareLower: -2,
    extremelyRareUpper:
      0.95 *
        extraterrestrialNormalWm2 *
        Math.max(0, cosZenith) ** 0.2 +
      10,
  };
}

function componentValue(record: WeatherRecord, component: RadiationComponent) {
  if (component === "ghi") return record.ghiWm2;
  if (component === "dni") return record.dniWm2;
  return record.dhiWm2;
}

function expectedAnnualRecordCount(intervalMinutes: ClimateDataset["intervalMinutes"]) {
  return (365 * 24 * 60) / (intervalMinutes ?? 60);
}

function percentage(count: number, total: number) {
  return total > 0 ? round((100 * count) / total, 4) : 0;
}

/**
 * Aplica os limites radiométricos BSRN reproduzidos no manual de boas práticas
 * do NREL, além do fechamento GHI = DHI + DNI cos(Z). Nenhum valor de entrada
 * é alterado: as ocorrências ficam no relatório e no resumo persistível.
 */
export function assessBankableClimate(
  dataset: ClimateDataset,
  options: BankableClimateAssessmentOptions = {},
): BankableClimateAssessment {
  const intervalMinutes = dataset.intervalMinutes ?? 60;
  const expectedRecordCount = expectedAnnualRecordCount(intervalMinutes);
  const components = {
    ghi: emptyComponentQuality(),
    dni: emptyComponentQuality(),
    dhi: emptyComponentQuality(),
  };
  const flags: BankableClimateFlag[] = [];
  const flaggedRecords = new Set<number>();
  const timestampKeys = new Set<string>();
  let closureFailureCount = 0;
  let diffuseRatioFailureCount = 0;
  let invalidMeteorologicalCount = 0;

  const addFlag = (
    recordIndex: number,
    record: WeatherRecord,
    flag: Omit<
      BankableClimateFlag,
      "recordIndex" | "month" | "dayOfMonth" | "hour"
    >,
  ) => {
    flags.push({
      recordIndex,
      month: record.month,
      dayOfMonth: record.dayOfMonth,
      hour: record.hour,
      ...flag,
    });
    flaggedRecords.add(recordIndex);
  };

  dataset.records.forEach((record, recordIndex) => {
    timestampKeys.add(calendarKey(record));
    const expectedDayOfYear = expectedNonLeapDayOfYear(
      record.month,
      record.dayOfMonth,
    );
    const calendarIsValid =
      expectedDayOfYear !== null &&
      record.dayOfYear === expectedDayOfYear &&
      Number.isFinite(record.hour) &&
      record.hour >= 0 &&
      record.hour < 24;
    const meteoIsValid =
      Number.isFinite(record.tempAirC) &&
      record.tempAirC >= -90 &&
      record.tempAirC <= 65 &&
      Number.isFinite(record.windSpeedMs) &&
      record.windSpeedMs >= 0 &&
      record.windSpeedMs <= 75;
    if (!calendarIsValid || !meteoIsValid) {
      invalidMeteorologicalCount += 1;
      addFlag(recordIndex, record, {
        check: "meteorological",
        components: ["temperature", "wind"],
        message:
          "Calendário, temperatura ou vento fora do domínio físico aceito.",
      });
    }

    const solar = calculateSolarPosition(
      record.dayOfYear,
      record.hour,
      dataset.latitude,
      dataset.longitude,
      dataset.timeStandard === "UTC" ? 0 : dataset.timeZone,
    );
    const extraterrestrialNormalWm2 =
      extraterrestrialNormalIrradiance(record.dayOfYear);

    (["ghi", "dni", "dhi"] as const).forEach((component) => {
      const value = componentValue(record, component);
      const quality = components[component];
      if (value === null) {
        quality.missingSamples += 1;
        return;
      }
      quality.availableSamples += 1;
      const limits = radiationLimits(
        component,
        extraterrestrialNormalWm2,
        solar.cosZenith,
      );
      if (
        !Number.isFinite(value) ||
        value < limits.physicallyPossibleLower ||
        value > limits.physicallyPossibleUpper
      ) {
        quality.physicallyImpossibleCount += 1;
        addFlag(recordIndex, record, {
          check: "physically-possible",
          components: [component],
          message:
            component.toUpperCase() +
            " fora dos limites fisicamente possíveis BSRN.",
        });
      }
      if (
        Number.isFinite(value) &&
        (value < limits.extremelyRareLower ||
          value > limits.extremelyRareUpper)
      ) {
        quality.extremelyRareCount += 1;
        addFlag(recordIndex, record, {
          check: "extremely-rare",
          components: [component],
          message:
            component.toUpperCase() +
            " fora dos limites extremamente raros BSRN.",
        });
      }
    });

    if (
      record.dniWm2 !== null &&
      record.dhiWm2 !== null &&
      Number.isFinite(record.ghiWm2) &&
      Number.isFinite(record.dniWm2) &&
      Number.isFinite(record.dhiWm2) &&
      solar.zenithDeg < 93
    ) {
      const reconstructedGhi =
        record.dhiWm2 + record.dniWm2 * solar.cosZenith;
      if (reconstructedGhi > 50) {
        const relativeClosureError = Math.abs(
          record.ghiWm2 / reconstructedGhi - 1,
        );
        const closureLimit = solar.zenithDeg < 75 ? 0.08 : 0.15;
        if (relativeClosureError >= closureLimit) {
          closureFailureCount += 1;
          addFlag(recordIndex, record, {
            check: "component-closure",
            components: ["ghi", "dni", "dhi"],
            message:
              "Componentes não fecham dentro da tolerância BSRN para o zênite.",
          });
        }
      }
      if (record.ghiWm2 > 50) {
        const diffuseRatio = record.dhiWm2 / record.ghiWm2;
        const diffuseRatioLimit = solar.zenithDeg < 75 ? 1.05 : 1.1;
        if (diffuseRatio >= diffuseRatioLimit) {
          diffuseRatioFailureCount += 1;
          addFlag(recordIndex, record, {
            check: "diffuse-ratio",
            components: ["ghi", "dhi"],
            message: "Razão DHI/GHI excede a tolerância BSRN.",
          });
        }
      }
    }
  });

  const filledRecordIndexes = new Set(options.filledRecordIndexes ?? []);
  const filledRecordCount = [...filledRecordIndexes].filter(
    (index) => index >= 0 && index < dataset.records.length,
  ).length;
  const filledPercent = percentage(filledRecordCount, dataset.records.length);
  const maxFilledPercent = options.maxFilledPercent ?? 2;
  const completeYear =
    dataset.records.length === expectedRecordCount &&
    timestampKeys.size === dataset.records.length;
  const physicallyImpossibleCount =
    components.ghi.physicallyImpossibleCount +
    components.dni.physicallyImpossibleCount +
    components.dhi.physicallyImpossibleCount;
  const extremelyRareCount =
    components.ghi.extremelyRareCount +
    components.dni.extremelyRareCount +
    components.dhi.extremelyRareCount;
  const missingRadiationComponents =
    components.dni.missingSamples > 0 || components.dhi.missingSamples > 0;
  const blockers: string[] = [];
  const warnings: string[] = [];

  if (dataset.records.length !== expectedRecordCount) {
    blockers.push(
      "A série possui " +
        dataset.records.length +
        " registros; eram esperados " +
        expectedRecordCount +
        " para o intervalo declarado.",
    );
  }
  if (timestampKeys.size !== dataset.records.length) {
    blockers.push(
      "A série contém horários duplicados ou não representa todos os instantes do ano.",
    );
  }
  if (invalidMeteorologicalCount > 0) {
    blockers.push(
      invalidMeteorologicalCount +
        " registro(s) possuem calendário, temperatura ou vento fisicamente inválido.",
    );
  }
  if (physicallyImpossibleCount > 0) {
    blockers.push(
      physicallyImpossibleCount +
        " medição(ões) reprovaram os limites fisicamente possíveis BSRN.",
    );
  }
  if (filledPercent > maxFilledPercent) {
    blockers.push(
      "O preenchimento auditado cobre " +
        filledPercent +
        "% da série, acima do limite de " +
        maxFilledPercent +
        "%.",
    );
  }
  if (dataset.source === "demo" || dataset.source === "synthetic-monthly") {
    blockers.push(
      "Séries demonstrativas ou sintetizadas de médias mensais não são evidência bancável.",
    );
  }
  if (missingRadiationComponents) {
    warnings.push(
      "DNI ou DHI não está disponível em todos os registros; a série permanece em triagem.",
    );
  }
  if (extremelyRareCount > 0) {
    warnings.push(
      extremelyRareCount +
        " medição(ões) reprovaram os limites extremamente raros BSRN.",
    );
  }
  if (closureFailureCount > 0) {
    warnings.push(
      closureFailureCount +
        " registro(s) falharam no fechamento entre GHI, DNI e DHI.",
    );
  }
  if (diffuseRatioFailureCount > 0) {
    warnings.push(
      diffuseRatioFailureCount +
        " registro(s) falharam na razão entre irradiância difusa e global.",
    );
  }
  if (filledRecordCount > 0) {
    warnings.push(
      filledRecordCount +
        " registro(s) foram preenchidos por uma série de referência e possuem trilha de auditoria.",
    );
  }

  let evidenceLevel: BankableClimateQualitySummary["evidenceLevel"];
  if (blockers.length > 0) {
    evidenceLevel = "rejected";
  } else if (
    missingRadiationComponents ||
    extremelyRareCount > 0 ||
    closureFailureCount > 0 ||
    diffuseRatioFailureCount > 0 ||
    filledRecordCount > 0
  ) {
    evidenceLevel = "screening";
  } else if (options.stationAdjustment) {
    evidenceLevel = "bankable-candidate";
  } else {
    evidenceLevel = "quality-controlled";
  }

  return {
    summary: {
      standardVersion: BANKABLE_CLIMATE_QC_VERSION,
      evidenceLevel,
      recordCount: dataset.records.length,
      expectedRecordCount,
      intervalMinutes,
      completeYear,
      uniqueTimestampCount: timestampKeys.size,
      components,
      closureFailureCount,
      diffuseRatioFailureCount,
      flaggedRecordCount: flaggedRecords.size,
      flaggedPercent: percentage(flaggedRecords.size, dataset.records.length),
      filledRecordCount,
      filledPercent,
      stationAdjustment: options.stationAdjustment,
      blockers,
      warnings,
    },
    flags,
  };
}

export type IncompleteWeatherRecord = Omit<
  WeatherRecord,
  "ghiWm2" | "dniWm2" | "dhiWm2" | "tempAirC" | "windSpeedMs"
> & {
  ghiWm2: number | null;
  dniWm2: number | null;
  dhiWm2: number | null;
  tempAirC: number | null;
  windSpeedMs: number | null;
};

export type IncompleteClimateDataset = Omit<
  ClimateDataset,
  | "records"
  | "checksum"
  | "annualGhiKwhM2"
  | "meanTemperatureC"
  | "quality"
> & {
  records: Array<IncompleteWeatherRecord | null>;
  checksum?: string;
};

export type ClimateGapFillAuditEntry = {
  recordIndex: number;
  month: number;
  dayOfMonth: number;
  hour: number;
  variables: ClimateVariable[];
  donorChecksum: string;
  methodVersion: string;
};

export type ClimateGapFillResult = {
  dataset: ClimateDataset;
  audit: ClimateGapFillAuditEntry[];
};

function validRequiredValue(value: number | null) {
  return value !== null && Number.isFinite(value);
}

/**
 * Preenche apenas lacunas explícitas, sempre a partir de uma série doadora
 * alinhada. A entrada não é mutada e cada alteração recebe uma entrada de
 * auditoria com variável, instante, método e checksum do doador.
 */
export function fillClimateGapsFromReference(
  input: IncompleteClimateDataset,
  donor: ClimateDataset,
  maxFilledPercent = 2,
): ClimateGapFillResult {
  if (input.records.length !== donor.records.length) {
    throw new Error(
      "A série com lacunas e a série doadora devem ter o mesmo número de instantes.",
    );
  }
  const donorByCalendar = new Map(
    donor.records.map((record) => [calendarKey(record), record]),
  );
  const audit: ClimateGapFillAuditEntry[] = [];
  const filledIndexes = new Set<number>();

  const records = input.records.map((inputRecord, recordIndex) => {
    const donorAtIndex = donor.records[recordIndex];
    const donorRecord = inputRecord
      ? donorByCalendar.get(calendarKey(inputRecord))
      : donorAtIndex;
    if (!donorRecord) {
      throw new Error(
        "A série doadora não possui o instante de índice " + recordIndex + ".",
      );
    }
    if (
      inputRecord &&
      calendarKey(inputRecord) !== calendarKey(donorRecord)
    ) {
      throw new Error(
        "As séries não estão alinhadas no instante de índice " + recordIndex + ".",
      );
    }

    const base = inputRecord ?? {
      month: donorRecord.month,
      dayOfMonth: donorRecord.dayOfMonth,
      dayOfYear: donorRecord.dayOfYear,
      hour: donorRecord.hour,
      ghiWm2: null,
      dniWm2: null,
      dhiWm2: null,
      tempAirC: null,
      windSpeedMs: null,
    };
    const variables: ClimateVariable[] = [];
    const takeRequired = (
      current: number | null,
      donorValue: number,
      variable: ClimateVariable,
    ) => {
      if (validRequiredValue(current)) return current as number;
      if (!Number.isFinite(donorValue)) {
        throw new Error(
          "A série doadora possui valor inválido para " +
            variable +
            " no índice " +
            recordIndex +
            ".",
        );
      }
      variables.push(variable);
      return donorValue;
    };
    const takeOptional = (
      current: number | null,
      donorValue: number | null,
      variable: ClimateVariable,
    ) => {
      if (current !== null && Number.isFinite(current)) return current;
      if (donorValue !== null && Number.isFinite(donorValue)) {
        variables.push(variable);
        return donorValue;
      }
      return null;
    };

    const record: WeatherRecord = {
      month: base.month,
      dayOfMonth: base.dayOfMonth,
      dayOfYear: base.dayOfYear,
      hour: base.hour,
      ghiWm2: takeRequired(base.ghiWm2, donorRecord.ghiWm2, "ghi"),
      dniWm2: takeOptional(base.dniWm2, donorRecord.dniWm2, "dni"),
      dhiWm2: takeOptional(base.dhiWm2, donorRecord.dhiWm2, "dhi"),
      tempAirC: takeRequired(
        base.tempAirC,
        donorRecord.tempAirC,
        "airTemperature",
      ),
      windSpeedMs: takeRequired(
        base.windSpeedMs,
        donorRecord.windSpeedMs,
        "windSpeed",
      ),
    };
    if (variables.length > 0) {
      filledIndexes.add(recordIndex);
      audit.push({
        recordIndex,
        month: record.month,
        dayOfMonth: record.dayOfMonth,
        hour: record.hour,
        variables,
        donorChecksum: donor.checksum,
        methodVersion: REFERENCE_GAP_FILL_VERSION,
      });
    }
    return record;
  });

  const intervalHours = (input.intervalMinutes ?? 60) / 60;
  const annualGhiKwhM2 =
    records.reduce((sum, record) => sum + record.ghiWm2, 0) *
    intervalHours /
    1000;
  const meanTemperatureC =
    records.reduce((sum, record) => sum + record.tempAirC, 0) /
    records.length;
  const dataset: ClimateDataset = {
    ...input,
    source: "bias-corrected",
    label: input.label + " · lacunas preenchidas",
    records,
    checksum: "",
    annualGhiKwhM2,
    meanTemperatureC,
    warnings: [
      ...input.warnings,
      audit.length +
        " instante(s) receberam preenchimento auditado da série " +
        donor.label +
        ".",
    ],
  };
  dataset.checksum = weatherRecordsChecksum(records, {
    method: REFERENCE_GAP_FILL_VERSION,
    inputChecksum: input.checksum ?? null,
    donorChecksum: donor.checksum,
  });
  dataset.quality = assessBankableClimate(dataset, {
    filledRecordIndexes: filledIndexes,
    maxFilledPercent,
  }).summary;
  return { dataset, audit };
}

export type MonthlyStationSatelliteAdjustment = {
  modelVersion: string;
  stationChecksum: string;
  referenceChecksum: string;
  monthlyGhiFactors: number[];
  monthlyTemperatureOffsetsC: number[];
  monthlyWindFactors: number[];
  pairedSamplesByMonth: number[];
  summary: BankableClimateStationAdjustmentSummary;
};

export type StationSatelliteFitOptions = {
  minimumPairedSamplesPerMonth?: number;
};

function relativeBiasPercent(candidate: number, observed: number) {
  if (observed === 0) return 0;
  return (100 * (candidate - observed)) / observed;
}

/**
 * Ajusta o viés mensal de uma referência satelital/reanálise contra uma série
 * de estação alinhada. O modelo guarda os checksums dos dois insumos e nunca
 * altera as séries usadas no ajuste.
 */
export function fitMonthlyStationSatelliteAdjustment(
  station: ClimateDataset,
  reference: ClimateDataset,
  options: StationSatelliteFitOptions = {},
): MonthlyStationSatelliteAdjustment {
  if ((station.intervalMinutes ?? 60) !== (reference.intervalMinutes ?? 60)) {
    throw new Error("Estação e referência devem usar o mesmo intervalo temporal.");
  }
  if (
    station.timeStandard !== reference.timeStandard ||
    (station.timeStandard !== "UTC" &&
      station.timeZone !== reference.timeZone)
  ) {
    throw new Error(
      "Estação e referência devem estar no mesmo padrão temporal e fuso antes do ajuste.",
    );
  }
  const referenceByCalendar = new Map(
    reference.records.map((record) => [calendarKey(record), record]),
  );
  const minimumPairedSamplesPerMonth =
    options.minimumPairedSamplesPerMonth ?? 500;
  const accumulators = Array.from({ length: 12 }, () => ({
    count: 0,
    stationGhi: 0,
    referenceGhi: 0,
    stationTemperature: 0,
    referenceTemperature: 0,
    stationWind: 0,
    referenceWind: 0,
  }));

  station.records.forEach((stationRecord) => {
    const referenceRecord = referenceByCalendar.get(calendarKey(stationRecord));
    if (!referenceRecord) return;
    const values = [
      stationRecord.ghiWm2,
      referenceRecord.ghiWm2,
      stationRecord.tempAirC,
      referenceRecord.tempAirC,
      stationRecord.windSpeedMs,
      referenceRecord.windSpeedMs,
    ];
    if (!values.every(Number.isFinite)) return;
    const accumulator = accumulators[stationRecord.month - 1];
    if (!accumulator) return;
    accumulator.count += 1;
    accumulator.stationGhi += stationRecord.ghiWm2;
    accumulator.referenceGhi += referenceRecord.ghiWm2;
    accumulator.stationTemperature += stationRecord.tempAirC;
    accumulator.referenceTemperature += referenceRecord.tempAirC;
    accumulator.stationWind += stationRecord.windSpeedMs;
    accumulator.referenceWind += referenceRecord.windSpeedMs;
  });

  const monthlyGhiFactors: number[] = [];
  const monthlyTemperatureOffsetsC: number[] = [];
  const monthlyWindFactors: number[] = [];
  for (const [monthIndex, accumulator] of accumulators.entries()) {
    if (accumulator.count < minimumPairedSamplesPerMonth) {
      throw new Error(
        "O mês " +
          (monthIndex + 1) +
          " possui somente " +
          accumulator.count +
          " pares válidos; são exigidos " +
          minimumPairedSamplesPerMonth +
          ".",
      );
    }
    if (accumulator.referenceGhi <= 0 || accumulator.stationGhi <= 0) {
      throw new Error(
        "O mês " + (monthIndex + 1) + " não possui irradiância útil para ajuste.",
      );
    }
    const ghiFactor =
      accumulator.stationGhi / accumulator.referenceGhi;
    const temperatureOffset =
      (accumulator.stationTemperature -
        accumulator.referenceTemperature) /
      accumulator.count;
    const referenceMeanWind =
      accumulator.referenceWind / accumulator.count;
    const windFactor =
      referenceMeanWind > 0.05
        ? accumulator.stationWind / accumulator.referenceWind
        : 1;
    if (ghiFactor < 0.5 || ghiFactor > 1.5) {
      throw new Error(
        "O fator mensal de GHI do mês " +
          (monthIndex + 1) +
          " ficou fora do domínio 0,5–1,5.",
      );
    }
    if (temperatureOffset < -10 || temperatureOffset > 10) {
      throw new Error(
        "O desvio mensal de temperatura do mês " +
          (monthIndex + 1) +
          " excedeu ±10 °C.",
      );
    }
    if (windFactor < 0.25 || windFactor > 4) {
      throw new Error(
        "O fator mensal de vento do mês " +
          (monthIndex + 1) +
          " ficou fora do domínio 0,25–4.",
      );
    }
    monthlyGhiFactors.push(round(ghiFactor, 8));
    monthlyTemperatureOffsetsC.push(round(temperatureOffset, 8));
    monthlyWindFactors.push(round(windFactor, 8));
  }

  const stationAnnualGhi = accumulators.reduce(
    (sum, month) => sum + month.stationGhi,
    0,
  );
  const referenceAnnualGhi = accumulators.reduce(
    (sum, month) => sum + month.referenceGhi,
    0,
  );
  const adjustedAnnualGhi = accumulators.reduce(
    (sum, month, monthIndex) =>
      sum + month.referenceGhi * monthlyGhiFactors[monthIndex],
    0,
  );
  const summary: BankableClimateStationAdjustmentSummary = {
    modelVersion: STATION_SATELLITE_ADJUSTMENT_VERSION,
    stationChecksum: station.checksum,
    referenceChecksum: reference.checksum,
    sampleCount: accumulators.reduce((sum, month) => sum + month.count, 0),
    annualGhiBiasBeforePercent: round(
      relativeBiasPercent(referenceAnnualGhi, stationAnnualGhi),
      4,
    ),
    annualGhiBiasAfterPercent: round(
      relativeBiasPercent(adjustedAnnualGhi, stationAnnualGhi),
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
    modelVersion: STATION_SATELLITE_ADJUSTMENT_VERSION,
    stationChecksum: station.checksum,
    referenceChecksum: reference.checksum,
    monthlyGhiFactors,
    monthlyTemperatureOffsetsC,
    monthlyWindFactors,
    pairedSamplesByMonth: accumulators.map((month) => month.count),
    summary,
  };
}

export function applyMonthlyStationSatelliteAdjustment(
  target: ClimateDataset,
  model: MonthlyStationSatelliteAdjustment,
): ClimateDataset {
  if (
    model.monthlyGhiFactors.length !== 12 ||
    model.monthlyTemperatureOffsetsC.length !== 12 ||
    model.monthlyWindFactors.length !== 12
  ) {
    throw new Error("O modelo estação–satélite deve conter exatamente 12 meses.");
  }
  const records = target.records.map((record) => {
    const monthIndex = record.month - 1;
    const ghiFactor = model.monthlyGhiFactors[monthIndex];
    const temperatureOffset = model.monthlyTemperatureOffsetsC[monthIndex];
    const windFactor = model.monthlyWindFactors[monthIndex];
    if (
      ghiFactor === undefined ||
      temperatureOffset === undefined ||
      windFactor === undefined
    ) {
      throw new Error("Registro com mês inválido no alvo do ajuste.");
    }
    return {
      ...record,
      ghiWm2: Math.max(0, record.ghiWm2 * ghiFactor),
      dniWm2:
        record.dniWm2 === null
          ? null
          : Math.max(0, record.dniWm2 * ghiFactor),
      dhiWm2:
        record.dhiWm2 === null
          ? null
          : Math.max(0, record.dhiWm2 * ghiFactor),
      tempAirC: record.tempAirC + temperatureOffset,
      windSpeedMs: Math.max(0, record.windSpeedMs * windFactor),
    };
  });
  const intervalHours = (target.intervalMinutes ?? 60) / 60;
  const dataset: ClimateDataset = {
    ...target,
    source: "bias-corrected",
    label: target.label + " · ajustada por estação",
    checksum: "",
    records,
    annualGhiKwhM2:
      records.reduce((sum, record) => sum + record.ghiWm2, 0) *
      intervalHours /
      1000,
    meanTemperatureC:
      records.reduce((sum, record) => sum + record.tempAirC, 0) /
      records.length,
    warnings: [
      ...target.warnings,
      "Viés mensal reconciliado com estação pelo modelo " +
        model.modelVersion +
        "; a validação independente continua obrigatória.",
    ],
  };
  dataset.checksum = weatherRecordsChecksum(records, {
    method: model.modelVersion,
    targetChecksum: target.checksum,
    stationChecksum: model.stationChecksum,
    referenceChecksum: model.referenceChecksum,
    ghiFactors: model.monthlyGhiFactors.join(","),
    temperatureOffsets: model.monthlyTemperatureOffsetsC.join(","),
    windFactors: model.monthlyWindFactors.join(","),
  });
  dataset.quality = assessBankableClimate(dataset, {
    stationAdjustment: model.summary,
  }).summary;
  return dataset;
}
