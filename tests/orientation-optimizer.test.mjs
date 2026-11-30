import assert from "node:assert/strict";
import test from "node:test";

import {
  ORIENTATION_OPTIMIZER_VERSION,
  optimizeOrientation,
} from "../app/orientation-optimizer.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
} from "../app/simulation.ts";
import { synthesizeHourlyClimate } from "../app/synthetic-climate.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);
const configuration = defaultSimulationConfiguration(site.latitude);

test("no hemisfério sul o ótimo aponta para o norte", () => {
  const { result, errors } = optimizeOrientation(dataset, configuration);

  assert.deepEqual(errors, []);
  assert.ok(site.latitude < 0);
  // Azimute de bússola: 0° é norte.
  assert.ok(
    result.optimum.azimuthDeg === 0 || result.optimum.azimuthDeg === 360,
    `azimute ótimo ${result.optimum.azimuthDeg}`,
  );
  assert.equal(result.version, ORIENTATION_OPTIMIZER_VERSION);
});

test("no hemisfério norte o ótimo inverte para o sul", () => {
  // Espelhar apenas a latitude da série do sul produziria um clima
  // incoerente: a sazonalidade da irradiância continuaria a do sul enquanto a
  // geometria viraria norte. A série é gerada de novo, na latitude norte, para
  // que só a geometria decida.
  const northern = synthesizeHourlyClimate({
    label: "Espelho norte",
    latitude: Math.abs(site.latitude),
    longitude: site.longitude,
    timeZone: site.timeZone,
    normals: {
      dailyGhiKwhM2: new Array(12).fill(5),
      meanTemperatureC: new Array(12).fill(22),
    },
  }).result.dataset;

  const { result } = optimizeOrientation(northern, configuration);
  assert.ok(
    Math.abs(result.optimum.azimuthDeg - 180) < 1e-9,
    `azimute ótimo ${result.optimum.azimuthDeg}`,
  );

  // E a mesma série no sul aponta ao norte: a inversão é da geometria.
  const southern = synthesizeHourlyClimate({
    label: "Espelho sul",
    latitude: site.latitude,
    longitude: site.longitude,
    timeZone: site.timeZone,
    normals: {
      dailyGhiKwhM2: new Array(12).fill(5),
      meanTemperatureC: new Array(12).fill(22),
    },
  }).result.dataset;
  const mirrored = optimizeOrientation(southern, configuration).result;
  assert.ok(
    mirrored.optimum.azimuthDeg === 0 || mirrored.optimum.azimuthDeg === 360,
    `azimute ótimo sul ${mirrored.optimum.azimuthDeg}`,
  );
});

test("a inclinação ótima anual fica na vizinhança da latitude", () => {
  const { result } = optimizeOrientation(dataset, configuration);
  const latitudeMagnitude = Math.abs(site.latitude);

  assert.ok(
    result.optimum.tiltDeg > latitudeMagnitude - 10 &&
      result.optimum.tiltDeg < latitudeMagnitude + 15,
    `inclinação ótima ${result.optimum.tiltDeg} para latitude ${latitudeMagnitude}`,
  );
});

test("priorizar o inverno inclina mais o plano", () => {
  const annual = optimizeOrientation(dataset, configuration).result;
  const winter = optimizeOrientation(dataset, configuration, {
    // Inverno do hemisfério sul.
    objective: { kind: "months", months: [6, 7, 8] },
  }).result;

  assert.ok(
    winter.optimum.tiltDeg > annual.optimum.tiltDeg,
    `inverno ${winter.optimum.tiltDeg} deveria superar anual ${annual.optimum.tiltDeg}`,
  );
});

test("o ótimo é o topo da grade e vale 1 na escala relativa", () => {
  const { result } = optimizeOrientation(dataset, configuration);

  assert.ok(Math.abs(result.optimum.relativeToOptimum - 1) < 1e-12);
  for (const point of result.grid) {
    assert.ok(point.objectiveValue <= result.optimum.objectiveValue + 1e-9);
    assert.ok(point.relativeToOptimum <= 1 + 1e-12);
  }
  // Doze meses somam o anual em cada ponto.
  for (const point of result.grid) {
    const monthlySum = point.monthlyPoaKwhM2.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(monthlySum - point.annualPoaKwhM2) < 1e-6);
  }
});

test("o ótimo é plano: desviar pouco custa pouco", () => {
  const { result } = optimizeOrientation(dataset, configuration, {
    current: { tiltDeg: Math.abs(site.latitude), azimuthDeg: 0 },
  });

  assert.ok(result.current);
  // Inclinar na latitude, virado ao norte, perde muito pouco. Essa planura é
  // a razão de a escolha final ser decidida por estrutura e não por 0,x%.
  assert.ok(
    result.current.lossVsOptimumPercent < 2,
    `perda ${result.current.lossVsOptimumPercent}%`,
  );
  assert.ok(result.current.lossVsOptimumPercent >= 0);
});

test("apontar para o sul no hemisfério sul custa caro", () => {
  const { result } = optimizeOrientation(dataset, configuration, {
    current: { tiltDeg: 30, azimuthDeg: 180 },
  });

  assert.ok(
    result.current.lossVsOptimumPercent > 15,
    `perda ${result.current.lossVsOptimumPercent}%`,
  );
});

test("pesos mensais deslocam o ótimo em relação ao anual", () => {
  const annual = optimizeOrientation(dataset, configuration).result;
  // Consumo concentrado no inverno.
  const weights = [0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0];
  const weighted = optimizeOrientation(dataset, configuration, {
    objective: { kind: "monthly-weights", weights },
  }).result;

  assert.ok(weighted.optimum.tiltDeg > annual.optimum.tiltDeg);
  assert.equal(weighted.objective.kind, "monthly-weights");
});

test("entradas inválidas são recusadas em vez de varrer errado", () => {
  assert.equal(
    optimizeOrientation({ ...dataset, records: [] }, configuration).errors[0]
      .code,
    "empty-dataset",
  );
  assert.equal(
    optimizeOrientation(dataset, configuration, {
      tiltRangeDeg: [60, 10],
    }).errors[0].code,
    "invalid-range",
  );
  assert.equal(
    optimizeOrientation(dataset, configuration, {
      objective: { kind: "months", months: [0, 13] },
    }).errors[0].code,
    "invalid-objective",
  );
  assert.equal(
    optimizeOrientation(dataset, configuration, {
      objective: { kind: "monthly-weights", weights: new Array(12).fill(0) },
    }).errors[0].code,
    "invalid-objective",
  );
});

test("o resultado declara o que a varredura não considera", () => {
  const { result } = optimizeOrientation(dataset, configuration);

  assert.ok(
    result.warnings.some((warning) =>
      /somente irradiação incidente/i.test(warning),
    ),
  );
  assert.ok(
    result.warnings.some((warning) => /sombra próxima/i.test(warning)),
  );
});
