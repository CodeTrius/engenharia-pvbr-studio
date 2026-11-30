import assert from "node:assert/strict";
import test from "node:test";

import {
  DEFAULT_TMY_WEIGHTS,
  TMY_MODEL_VERSION,
  buildTypicalMeteorologicalYear,
  validateTmyInput,
} from "../app/tmy.ts";

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * Ano sintético com irradiância diária constante e controlável. Como cada ano
 * recebe um nível próprio, sabemos por construção qual é o "típico": o que
 * estiver mais próximo do centro da distribuição dos anos.
 */
function buildYear({ year, ghiLevel, tempLevel = 25, monthOverrides = {} }) {
  const records = [];
  for (let month = 1; month <= 12; month += 1) {
    const level = monthOverrides[month] ?? ghiLevel;
    for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day += 1) {
      for (let hour = 0; hour < 24; hour += 1) {
        const daytime = hour >= 6 && hour < 18;
        records.push({
          month,
          dayOfMonth: day,
          dayOfYear: 0,
          hour,
          ghiWm2: daytime ? level : 0,
          dniWm2: daytime ? level * 0.8 : 0,
          dhiWm2: daytime ? level * 0.2 : 0,
          tempAirC: tempLevel,
          windSpeedMs: 2,
        });
      }
    }
  }
  return {
    source: "nasa-power",
    label: "Sítio de teste",
    checksum: `checksum-${year}`,
    latitude: -22.72,
    longitude: -47.65,
    timeZone: -3,
    records,
    annualGhiKwhM2: 0,
    meanTemperatureC: tempLevel,
    year,
    timeStandard: "civil",
    warnings: [],
  };
}

const years = [
  buildYear({ year: 2018, ghiLevel: 300 }),
  buildYear({ year: 2019, ghiLevel: 500 }),
  buildYear({ year: 2020, ghiLevel: 700 }),
];

test("compõe 8.760 horas e declara o modelo usado", () => {
  const { result, errors } = buildTypicalMeteorologicalYear(years);

  assert.deepEqual(errors, []);
  assert.equal(result.dataset.records.length, 8760);
  assert.equal(result.dataset.source, "tmy");
  assert.equal(result.provenance.modelVersion, TMY_MODEL_VERSION);
  assert.deepEqual(result.provenance.candidateYears, [2018, 2019, 2020]);
  // O dia do ano é renumerado na sequência do ano típico, sem buracos.
  const days = new Set(result.dataset.records.map((r) => r.dayOfYear));
  assert.equal(days.size, 365);
  assert.equal(Math.min(...days), 1);
  assert.equal(Math.max(...days), 365);
});

test("o ano central da distribuição vence, e os extremos não", () => {
  const { result } = buildTypicalMeteorologicalYear(years);

  for (const month of result.provenance.months) {
    assert.equal(
      month.selectedYear,
      2019,
      `mês ${month.month} deveria escolher o ano central`,
    );
  }
  // O TMY carrega o nível do ano central em todas as horas de sol.
  const daytime = result.dataset.records.filter((r) => r.hour === 12);
  assert.ok(daytime.every((r) => r.ghiWm2 === 500));
});

test("um mês atípico troca a escolha só naquele mês", () => {
  // 2020 recebe, em julho, exatamente o nível central; 2019 vira o extremo.
  const withOutlier = [
    buildYear({ year: 2018, ghiLevel: 300 }),
    buildYear({ year: 2019, ghiLevel: 500, monthOverrides: { 7: 900 } }),
    buildYear({ year: 2020, ghiLevel: 700, monthOverrides: { 7: 500 } }),
  ];
  const { result } = buildTypicalMeteorologicalYear(withOutlier);
  const july = result.provenance.months.find((m) => m.month === 7);
  const june = result.provenance.months.find((m) => m.month === 6);

  assert.equal(july.selectedYear, 2020);
  assert.equal(june.selectedYear, 2019);

  const julyNoon = result.dataset.records.filter(
    (r) => r.month === 7 && r.hour === 12,
  );
  assert.ok(julyNoon.every((r) => r.ghiWm2 === 500));
});

test("os pesos mudam a escolha quando as variáveis discordam", () => {
  // A irradiância aponta 2019; a temperatura aponta 2020.
  const conflicting = [
    buildYear({ year: 2018, ghiLevel: 300, tempLevel: 10 }),
    buildYear({ year: 2019, ghiLevel: 500, tempLevel: 30 }),
    buildYear({ year: 2020, ghiLevel: 700, tempLevel: 20 }),
  ];

  const byIrradiance = buildTypicalMeteorologicalYear(conflicting, {
    weights: { ghi: 1, dni: 0, tempAir: 0, windSpeed: 0 },
  });
  const byTemperature = buildTypicalMeteorologicalYear(conflicting, {
    weights: { ghi: 0, dni: 0, tempAir: 1, windSpeed: 0 },
  });

  assert.equal(byIrradiance.result.provenance.months[0].selectedYear, 2019);
  assert.equal(byTemperature.result.provenance.months[0].selectedYear, 2020);
});

test("a proveniência registra a composição e os checksums de origem", () => {
  const { result } = buildTypicalMeteorologicalYear(years);

  assert.equal(result.provenance.months.length, 12);
  assert.deepEqual(
    result.provenance.sourceChecksums.map((entry) => entry.checksum),
    ["checksum-2018", "checksum-2019", "checksum-2020"],
  );
  for (const month of result.provenance.months) {
    assert.equal(month.candidates.length, 3);
    // Os candidatos vêm ordenados, o vencedor à frente.
    assert.equal(month.candidates[0].year, month.selectedYear);
    assert.ok(
      month.candidates[0].compositeScore <= month.candidates[1].compositeScore,
    );
  }
  assert.deepEqual(Object.keys(result.provenance.weights).sort(), [
    "dni",
    "ghi",
    "tempAir",
    "windSpeed",
  ]);
});

test("o resultado nunca se apresenta como ano observado", () => {
  const { result } = buildTypicalMeteorologicalYear(years);

  assert.equal(result.dataset.year, undefined);
  assert.match(result.dataset.label, /^TMY 2018–2020/);
  assert.ok(
    result.dataset.warnings.some((warning) =>
      /não representa nenhum ano civil observado/i.test(warning),
    ),
  );
});

test("29 de fevereiro é descartado em vez de esticar o ano", () => {
  const leap = buildYear({ year: 2020, ghiLevel: 700 });
  const february = leap.records.filter(
    (record) => record.month === 2 && record.dayOfMonth === 28,
  );
  for (const record of february) {
    leap.records.push({ ...record, dayOfMonth: 29 });
  }
  assert.equal(leap.records.length, 8784);

  const { result, errors } = buildTypicalMeteorologicalYear([
    buildYear({ year: 2018, ghiLevel: 300 }),
    buildYear({ year: 2019, ghiLevel: 500 }),
    leap,
  ]);
  assert.deepEqual(errors, []);
  assert.equal(result.dataset.records.length, 8760);
  assert.ok(
    result.dataset.records.every(
      (record) => !(record.month === 2 && record.dayOfMonth === 29),
    ),
  );
});

test("entradas incoerentes são recusadas em vez de acomodadas", () => {
  const single = buildTypicalMeteorologicalYear([years[0]]);
  assert.equal(single.result, null);
  assert.equal(single.errors[0].code, "insufficient-years");

  const otherSite = buildYear({ year: 2021, ghiLevel: 500 });
  otherSite.latitude = -10;
  const mismatched = buildTypicalMeteorologicalYear([years[0], otherSite]);
  assert.equal(mismatched.result, null);
  assert.ok(mismatched.errors.some((error) => error.code === "site-mismatch"));

  const otherStandard = buildYear({ year: 2022, ghiLevel: 500 });
  otherStandard.timeStandard = "UTC";
  const standards = buildTypicalMeteorologicalYear([years[0], otherStandard]);
  assert.ok(
    standards.errors.some((error) => error.code === "time-standard-mismatch"),
  );

  const truncated = buildYear({ year: 2023, ghiLevel: 500 });
  truncated.records = truncated.records.filter(
    (record) => !(record.month === 5 && record.dayOfMonth === 12),
  );
  const incomplete = buildTypicalMeteorologicalYear([years[0], truncated]);
  assert.ok(incomplete.errors.some((error) => error.code === "incomplete-year"));

  const duplicated = buildTypicalMeteorologicalYear([years[0], years[0]]);
  assert.ok(duplicated.errors.some((error) => error.code === "duplicate-year"));

  const noYear = buildYear({ year: 2024, ghiLevel: 500 });
  delete noYear.year;
  assert.ok(
    validateTmyInput([years[0], noYear]).some(
      (error) => error.code === "missing-year",
    ),
  );
});

test("pesos inválidos são recusados em vez de normalizados às cegas", () => {
  const negative = buildTypicalMeteorologicalYear(years, {
    weights: { ghi: -1 },
  });
  assert.equal(negative.result, null);
  assert.ok(negative.errors.some((error) => error.code === "invalid-weights"));

  const zeroed = buildTypicalMeteorologicalYear(years, {
    weights: { ghi: 0, dni: 0, tempAir: 0, windSpeed: 0 },
  });
  assert.equal(zeroed.result, null);

  // O padrão soma 1 depois de normalizado, sem alterar as proporções.
  const total = Object.values(DEFAULT_TMY_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1) < 1e-9);
});

/** Payload NASA POWER sintético cobrindo vários anos, no formato YYYYMMDDHH. */
function buildNasaPayload(levelsByYear, { dropHour = null } = {}) {
  const ghi = {};
  const dni = {};
  const dhi = {};
  const temp = {};
  const wind = {};
  for (const [year, level] of Object.entries(levelsByYear)) {
    for (let month = 1; month <= 12; month += 1) {
      for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day += 1) {
        for (let hour = 0; hour < 24; hour += 1) {
          const key = `${year}${String(month).padStart(2, "0")}${String(day).padStart(2, "0")}${String(hour).padStart(2, "0")}`;
          if (dropHour === key) continue;
          // Janela estreita o bastante para o Sol estar acima do horizonte o
          // ano inteiro nesta latitude: o parser recusa irradiância noturna.
          const daytime = hour >= 9 && hour < 15;
          ghi[key] = daytime ? level : 0;
          dni[key] = daytime ? level * 0.8 : 0;
          dhi[key] = daytime ? level * 0.2 : 0;
          temp[key] = 25;
          wind[key] = 2;
        }
      }
    }
  }
  return {
    header: { fill_value: -999, time_standard: "LST", api: { version: "2.x" } },
    properties: {
      parameter: {
        ALLSKY_SFC_SW_DWN: ghi,
        ALLSKY_SFC_SW_DNI: dni,
        ALLSKY_SFC_SW_DIFF: dhi,
        T2M: temp,
        WS10M: wind,
      },
    },
  };
}

const nasaOptions = {
  city: "Piracicaba",
  state: "SP",
  latitude: -22.72,
  longitude: -47.65,
  startYear: 2019,
  endYear: 2021,
};

test("compõe TMY a partir de um payload NASA POWER de vários anos", async () => {
  const { buildTmyFromNasaPowerPayload } = await import("../app/tmy.ts");
  const payload = buildNasaPayload({ 2019: 300, 2020: 500, 2021: 700 });
  const { result, errors } = buildTmyFromNasaPowerPayload(payload, nasaOptions);

  assert.deepEqual(errors, []);
  assert.equal(result.dataset.records.length, 8760);
  assert.deepEqual(result.provenance.candidateYears, [2019, 2020, 2021]);
  assert.deepEqual(result.provenance.excludedYears, []);
  for (const month of result.provenance.months) {
    assert.equal(month.selectedYear, 2020);
  }
});

test("ano com lacuna sai da distribuição e a exclusão fica declarada", async () => {
  const { buildTmyFromNasaPowerPayload } = await import("../app/tmy.ts");
  const payload = buildNasaPayload(
    { 2019: 300, 2020: 500, 2021: 700 },
    { dropHour: "2021071512" },
  );
  const { result, errors } = buildTmyFromNasaPowerPayload(payload, nasaOptions);

  assert.deepEqual(errors, []);
  assert.deepEqual(result.provenance.candidateYears, [2019, 2020]);
  assert.equal(result.provenance.excludedYears.length, 1);
  assert.equal(result.provenance.excludedYears[0].year, 2021);
  assert.ok(
    result.dataset.warnings.some((warning) =>
      /ficaram de fora da distribuição/i.test(warning),
    ),
  );
});

test("menos de dois anos utilizáveis é erro, não composição silenciosa", async () => {
  const { buildTmyFromNasaPowerPayload } = await import("../app/tmy.ts");
  const payload = buildNasaPayload({ 2019: 300 });
  const { result, errors } = buildTmyFromNasaPowerPayload(payload, nasaOptions);

  assert.equal(result, null);
  assert.ok(errors[0].includes("1 ano(s) utilizáveis"));
});

test("o resumo da composição alimenta o relatório na ordem dos meses", async () => {
  const { tmyCompositionSummary } = await import("../app/tmy.ts");
  const withOutlier = [
    buildYear({ year: 2018, ghiLevel: 300 }),
    buildYear({ year: 2019, ghiLevel: 500, monthOverrides: { 7: 900 } }),
    buildYear({ year: 2020, ghiLevel: 700, monthOverrides: { 7: 500 } }),
  ];
  const { result } = buildTypicalMeteorologicalYear(withOutlier);
  const summary = tmyCompositionSummary(result.provenance);

  assert.equal(summary.monthlySourceYears.length, 12);
  // Julho é o sétimo elemento e é o único que difere.
  assert.equal(summary.monthlySourceYears[6], 2020);
  assert.deepEqual(
    summary.monthlySourceYears.filter((year) => year !== 2019),
    [2020],
  );
  assert.deepEqual(summary.candidateYears, [2018, 2019, 2020]);
  assert.deepEqual(summary.excludedYears, []);
});

test("a composição atravessa a simulação e chega ao resultado", async () => {
  const { findInverter, findModule, withEquipmentSnapshots } = await import(
    "../app/electrical.ts"
  );
  const { defaultSimulationConfiguration, runHourlySimulation } = await import(
    "../app/simulation.ts"
  );
  const { result } = buildTypicalMeteorologicalYear([
    buildYear({ year: 2018, ghiLevel: 300 }),
    buildYear({ year: 2019, ghiLevel: 500, monthOverrides: { 7: 900 } }),
    buildYear({ year: 2020, ghiLevel: 700, monthOverrides: { 7: 500 } }),
  ]);

  const configuration = withEquipmentSnapshots(
    {
      moduleId: "pvbr-topcon-580",
      inverterId: "pvbr-string-60",
      modulesPerString: 13,
      totalStrings: 10,
      inverterCount: 1,
      minimumAmbientTemperatureC: -5,
      minimumCellOperatingTemperatureC: 20,
      maximumCellTemperatureC: 70,
      shortCircuitSafetyFactor: 1.25,
    },
    findModule("pvbr-topcon-580"),
    findInverter("pvbr-string-60"),
  );
  const simulated = runHourlySimulation(
    result.dataset,
    configuration,
    defaultSimulationConfiguration(result.dataset.latitude),
  );

  // Sem isto, o relatório teria um leitor sem escritor: o campo existiria no
  // contrato mas nunca seria preenchido por um cálculo real.
  assert.equal(simulated.climateSource, "tmy");
  assert.ok(simulated.climateTmyComposition);
  assert.equal(simulated.climateTmyComposition.monthlySourceYears[6], 2020);
  assert.equal(simulated.climateYear, undefined);
  assert.ok(simulated.annualEnergyMwh > 0);
});

test("a composição aparece no relatório técnico, não só no resultado", async () => {
  const { findInverter, findModule, withEquipmentSnapshots } = await import(
    "../app/electrical.ts"
  );
  const { defaultSimulationConfiguration, runHourlySimulation } = await import(
    "../app/simulation.ts"
  );
  const { buildTechnicalReport, normalizeReportProjectSnapshot } = await import(
    "../app/report.ts"
  );

  const { result } = buildTypicalMeteorologicalYear([
    buildYear({ year: 2018, ghiLevel: 300 }),
    buildYear({ year: 2019, ghiLevel: 500, monthOverrides: { 7: 900 } }),
    buildYear({ year: 2020, ghiLevel: 700, monthOverrides: { 7: 500 } }),
  ]);
  const electrical = withEquipmentSnapshots(
    {
      moduleId: "pvbr-topcon-580",
      inverterId: "pvbr-string-60",
      modulesPerString: 13,
      totalStrings: 10,
      inverterCount: 1,
      minimumAmbientTemperatureC: -5,
      minimumCellOperatingTemperatureC: 20,
      maximumCellTemperatureC: 70,
      shortCircuitSafetyFactor: 1.25,
    },
    findModule("pvbr-topcon-580"),
    findInverter("pvbr-string-60"),
  );
  const configuration = defaultSimulationConfiguration(result.dataset.latitude);
  const simulation = runHourlySimulation(
    result.dataset,
    electrical,
    configuration,
  );

  // Mesmo caminho do app: o clima do projeto vem do resultado da simulação.
  const snapshot = normalizeReportProjectSnapshot({
    id: "tmy-projeto",
    name: "Usina com ano típico",
    variant: "Base",
    type: "Solo",
    capacityKwp: 75.24,
    location: {
      address: "Piracicaba, SP",
      city: "Piracicaba",
      state: "SP",
      latitude: result.dataset.latitude,
      longitude: result.dataset.longitude,
      altitudeM: 547,
      source: "preset",
    },
    climate: {
      source: simulation.climateSource,
      label: simulation.climateLabel,
      checksum: simulation.climateChecksum,
      recordCount: simulation.recordCount,
      annualGhiKwhM2: simulation.annualGhiKwhM2,
      tmyComposition: simulation.climateTmyComposition,
    },
    system: electrical,
    simulationConfiguration: configuration,
    simulation,
  });

  assert.equal(snapshot.climate.source, "tmy");
  assert.ok(
    snapshot.climate.tmyComposition,
    "a normalização do relatório descartou a composição",
  );

  const report = buildTechnicalReport(snapshot);
  assert.ok(
    report.reproducibility.tmyComposition,
    "a composição não chegou ao bloco de reprodutibilidade",
  );
  assert.equal(
    report.reproducibility.tmyComposition.monthlySourceYears[6],
    2020,
  );
});
