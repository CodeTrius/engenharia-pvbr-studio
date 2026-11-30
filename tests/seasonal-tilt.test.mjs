import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  normalizePlantConfiguration,
  seasonalTiltAt,
} from "../app/plant.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
} from "../app/simulation.ts";

/**
 * Ajuste sazonal: a estrutura é remontada duas vezes por ano, em duas posições
 * fixas. Não é rastreamento — não há motor nem controle, há uma equipe subindo
 * no telhado.
 */

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);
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
const configuration = defaultSimulationConfiguration(site.latitude);

/** Regra usual no hemisfério sul: menos inclinado no verão, mais no inverno. */
const schedule = {
  summerTiltDeg: 13,
  winterTiltDeg: 38,
  summerStartDayOfYear: 264,
  winterStartDayOfYear: 80,
};

const plantWith = (orientation) =>
  normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "campo-1",
          label: "Campo 1",
          electrical,
          orientation,
          bifacial: { enabled: false },
        },
      ],
    },
    electrical,
    23,
    0,
    configuration.albedo,
  );

const run = (orientation) =>
  runHourlySimulation(
    dataset,
    electrical,
    configuration,
    undefined,
    plantWith(orientation),
  );

test("o calendário atravessa a virada do ano sem inverter as estações", () => {
  // No hemisfério sul a posição de verão começa em setembro e vale até março,
  // cruzando 31 de dezembro. Comparar datas sem circularidade erraria aqui.
  assert.equal(seasonalTiltAt(schedule, 1), 13, "1º de janeiro é verão");
  assert.equal(seasonalTiltAt(schedule, 79), 13, "véspera da troca");
  assert.equal(seasonalTiltAt(schedule, 80), 38, "dia da troca para inverno");
  assert.equal(seasonalTiltAt(schedule, 172), 38, "junho é inverno");
  assert.equal(seasonalTiltAt(schedule, 263), 38, "véspera da troca");
  assert.equal(seasonalTiltAt(schedule, 264), 13, "dia da troca para verão");
  assert.equal(seasonalTiltAt(schedule, 365), 13, "31 de dezembro é verão");
});

test("o ajuste sazonal rende mais que a inclinação fixa de referência", () => {
  const fixed = run({ kind: "fixed", tiltDeg: 23, azimuthDeg: 0 });
  const seasonal = run({
    kind: "fixed",
    tiltDeg: 23,
    azimuthDeg: 0,
    seasonalTilt: schedule,
  });

  const gainPercent =
    (seasonal.annualEnergyKwh / fixed.annualEnergyKwh - 1) * 100;
  assert.ok(gainPercent > 1, `ganho de apenas ${gainPercent.toFixed(2)} %`);
  // Duas posições fixas não podem render como um seguidor: acima de uns 8 % o
  // número denunciaria erro de modelo, não vantagem real.
  assert.ok(gainPercent < 8, `ganho implausível de ${gainPercent.toFixed(2)} %`);
});

test("cada estação reproduz a simulação da sua própria posição fixa", () => {
  // Esta é a prova de que a cena de sombreamento acompanha a troca. Com a cena
  // congelada numa inclinação só, o ano sazonal superestimava em 1,42 %.
  const summer = run({ kind: "fixed", tiltDeg: 13, azimuthDeg: 0 });
  const winter = run({ kind: "fixed", tiltDeg: 38, azimuthDeg: 0 });
  const seasonal = run({
    kind: "fixed",
    tiltDeg: 23,
    azimuthDeg: 0,
    seasonalTilt: schedule,
  });

  const summerMonths = [10, 11, 12, 1, 2, 3];
  const winterMonths = [4, 5, 6, 7, 8, 9];
  const sumOf = (result, months) =>
    result.monthly
      .filter((month) => months.includes(month.month))
      .reduce((total, month) => total + month.energyKwh, 0);

  const reference =
    sumOf(summer, summerMonths) + sumOf(winter, winterMonths);
  const relative = Math.abs(seasonal.annualEnergyKwh / reference - 1);
  assert.ok(
    relative < 0.002,
    `sazonal ${seasonal.annualEnergyKwh.toFixed(0)} contra referência ${reference.toFixed(0)} (${(relative * 100).toFixed(2)} %)`,
  );
});

test("o espaçamento é dimensionado pela maior inclinação", () => {
  // A posição mais inclinada projeta a sombra mais longa. Dimensionar as
  // fileiras pela menor sombrearia a estrutura durante metade do ano.
  const seasonal = plantWith({
    kind: "fixed",
    tiltDeg: 23,
    azimuthDeg: 0,
    seasonalTilt: schedule,
  });
  const steepest = plantWith({ kind: "fixed", tiltDeg: 38, azimuthDeg: 0 });

  assert.equal(
    seasonal.subarrays[0].orientation.rows.centerHeightM,
    steepest.subarrays[0].orientation.rows.centerHeightM,
  );
});

test("o resultado declara o calendário aplicado", () => {
  const seasonal = run({
    kind: "fixed",
    tiltDeg: 23,
    azimuthDeg: 0,
    seasonalTilt: schedule,
  });

  const notice = seasonal.warnings.find((warning) =>
    /ajuste sazonal/i.test(warning),
  );
  assert.ok(notice, "o resultado não declara o ajuste sazonal");
  assert.match(notice, /13°/);
  assert.match(notice, /38°/);
  assert.match(notice, /264/);
  assert.match(notice, /80/);
});

test("sem calendário nada muda no resultado", () => {
  const plain = run({ kind: "fixed", tiltDeg: 23, azimuthDeg: 0 });

  assert.ok(
    !plain.warnings.some((warning) => /sazonal/i.test(warning)),
    "um campo sem calendário não deve falar em estações",
  );
  assert.equal(
    plain.configuration.tiltDeg,
    configuration.tiltDeg,
    "a configuração de referência não pode ser alterada",
  );
});

test("entradas fora de faixa são acomodadas em vez de quebrar o ano", () => {
  const plant = plantWith({
    kind: "fixed",
    tiltDeg: 23,
    azimuthDeg: 0,
    seasonalTilt: {
      summerTiltDeg: -5,
      winterTiltDeg: 120,
      summerStartDayOfYear: 0,
      winterStartDayOfYear: 900,
    },
  });
  const applied = plant.subarrays[0].orientation.seasonalTilt;

  assert.equal(applied.summerTiltDeg, 0);
  assert.equal(applied.winterTiltDeg, 90);
  assert.equal(applied.summerStartDayOfYear, 1);
  assert.equal(applied.winterStartDayOfYear, 365);
});
