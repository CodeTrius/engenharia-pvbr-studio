import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  DEFAULT_PERFORMANCE_RATIO,
  KLEIN_REPRESENTATIVE_DAYS,
  PRELIMINARY_DESIGN_VERSION,
  runPreliminaryDesign,
} from "../app/preliminary-design.ts";
import {
  defaultSimulationConfiguration,
  runHourlySimulation,
} from "../app/simulation.ts";
import { synthesizeHourlyClimate } from "../app/synthetic-climate.ts";

const site = { latitude: -22.72, longitude: -47.65, timeZone: -3 };
const monthlyDailyGhiKwhM2 = [
  5.8, 5.7, 5.3, 4.8, 4.1, 3.9, 4.1, 4.9, 5.0, 5.4, 5.9, 6.1,
];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const run = (overrides = {}) =>
  runPreliminaryDesign({
    ...site,
    monthlyDailyGhiKwhM2,
    tiltDeg: 23,
    azimuthDeg: 0,
    target: { kind: "capacity", capacityKwp: 10 },
    ...overrides,
  });

test("devolve doze meses coerentes com o total anual", () => {
  const { result, errors } = run();

  assert.deepEqual(errors, []);
  assert.equal(result.months.length, 12);
  assert.equal(result.version, PRELIMINARY_DESIGN_VERSION);
  assert.deepEqual(
    result.months.map((month) => month.representativeDayOfYear),
    [...KLEIN_REPRESENTATIVE_DAYS],
  );

  const annualPoa = result.months.reduce(
    (total, month) => total + month.monthlyPoaKwhM2,
    0,
  );
  const annualEnergy = result.months.reduce(
    (total, month) => total + month.monthlyEnergyKwh,
    0,
  );
  assert.ok(Math.abs(annualPoa - result.annualPoaKwhM2) < 1e-6);
  assert.ok(Math.abs(annualEnergy - result.annualEnergyKwh) < 1e-6);
});

test("inclinar em direção ao equador aumenta a irradiação captada", () => {
  const horizontal = run({ tiltDeg: 0 }).result;
  const tilted = run({ tiltDeg: 23 }).result;
  const annualGhi = monthlyDailyGhiKwhM2.reduce(
    (total, daily, month) => total + daily * DAYS_IN_MONTH[month],
    0,
  );

  // No plano horizontal a POA reproduz o GHI informado.
  assert.ok(Math.abs(horizontal.annualPoaKwhM2 - annualGhi) / annualGhi < 0.02);
  assert.ok(tilted.annualPoaKwhM2 > horizontal.annualPoaKwhM2);
});

test("a produtividade fica na faixa usual brasileira", () => {
  const { result } = run();

  assert.ok(
    result.specificYieldKwhKwp > 1100 && result.specificYieldKwhKwp < 1800,
    `produtividade ${result.specificYieldKwhKwp}`,
  );
  assert.equal(result.performanceRatio, DEFAULT_PERFORMANCE_RATIO);
});

test("os três alvos são consistentes entre si", () => {
  const byCapacity = run({ target: { kind: "capacity", capacityKwp: 10 } })
    .result;

  // Pedir a energia que 10 kWp produzem devolve 10 kWp.
  const byConsumption = run({
    target: {
      kind: "annual-consumption",
      annualKwh: byCapacity.annualEnergyKwh,
    },
  }).result;
  assert.ok(Math.abs(byConsumption.capacityKwp - 10) < 1e-6);
  assert.ok(
    Math.abs(byConsumption.consumptionCoverage.coverageFraction - 1) < 1e-9,
  );

  // Pedir a área que 10 kWp ocupam devolve 10 kWp.
  const byArea = run({
    target: { kind: "available-area", areaM2: byCapacity.moduleAreaM2 },
  }).result;
  assert.ok(Math.abs(byArea.capacityKwp - 10) < 1e-9);
  assert.equal(byArea.consumptionCoverage, null);
});

test("a estimativa preliminar acompanha o cálculo detalhado", () => {
  // Mesmas médias mensais nos dois caminhos: o preliminar pelo método mensal,
  // o detalhado pela série sintética hora a hora. Não devem coincidir — os
  // modelos de perda são diferentes — mas divergir muito indicaria que o
  // preliminar não serve nem para ordem de grandeza.
  const preliminary = run().result;

  const dataset = synthesizeHourlyClimate({
    label: "Piracicaba",
    ...site,
    normals: {
      dailyGhiKwhM2: monthlyDailyGhiKwhM2,
      meanTemperatureC: new Array(12).fill(22),
      dailyTemperatureAmplitudeC: new Array(12).fill(11),
      meanWindSpeedMs: new Array(12).fill(2.2),
    },
  }).result.dataset;

  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    tiltDeg: 23,
    azimuthDeg: 0,
  };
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
  const detailed = runHourlySimulation(dataset, electrical, configuration);

  // Compara produtividade, que independe do porte dos dois casos.
  const detailedYield =
    detailed.annualEnergyKwh /
    (findModule("pvbr-topcon-580").pmaxW * 130 / 1000);
  const relative =
    Math.abs(preliminary.specificYieldKwhKwp - detailedYield) / detailedYield;

  assert.ok(
    relative < 0.25,
    `preliminar ${preliminary.specificYieldKwhKwp.toFixed(0)} contra detalhado ${detailedYield.toFixed(0)} kWh/kWp`,
  );
});

test("entradas inválidas são recusadas", () => {
  assert.equal(
    runPreliminaryDesign({
      ...site,
      monthlyDailyGhiKwhM2: [1, 2, 3],
      tiltDeg: 20,
      azimuthDeg: 0,
      target: { kind: "capacity", capacityKwp: 5 },
    }).errors[0].code,
    "missing-monthly-ghi",
  );
  assert.equal(
    run({ performanceRatio: 1.5 }).errors[0].code,
    "invalid-performance-ratio",
  );
  assert.equal(
    run({ moduleEfficiencyPercent: 60 }).errors[0].code,
    "invalid-module-efficiency",
  );
  assert.equal(
    run({ target: { kind: "capacity", capacityKwp: 0 } }).errors[0].code,
    "invalid-target",
  );
});

test("o resultado se declara preliminar e pede o cálculo detalhado", () => {
  const { result } = run();

  assert.ok(
    result.warnings.some((warning) => /estimativa preliminar/i.test(warning)),
  );
  assert.ok(
    result.warnings.some((warning) =>
      /Execute o cálculo detalhado antes de qualquer proposta/i.test(warning),
    ),
  );
  assert.ok(
    result.warnings.some((warning) => /nunca para proposta firme/i.test(warning)),
  );
});
