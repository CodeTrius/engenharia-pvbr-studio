import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
  withoutHourlyTrace,
} from "../app/simulation.ts";
import { buildChart } from "../app/chart-library.ts";
import { buildHourlyExport } from "../app/hourly-export.ts";

/**
 * O traço horário alimenta gráficos e exportação, mas não pode ser gravado
 * junto do projeto: o navegador guarda todos os projetos num único documento
 * de armazenamento local, cuja cota é de cerca de 5 MB por origem.
 *
 * Estes testes prendem esse limite. Se alguém um dia decidir persistir o
 * resultado completo, a suíte acusa antes de o aplicativo parar de salvar na
 * máquina de um usuário.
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

const traced = runHourlySimulation(
  dataset,
  electrical,
  configuration,
  undefined,
  undefined,
  undefined,
  { includeHourlyTrace: true },
);

const MEGABYTE = 1024 * 1024;

test("um ano de traço horário sozinho estoura a cota do armazenamento local", () => {
  const tracedBytes = JSON.stringify(traced).length;

  assert.ok(traced.hourlyTrace.length > 8000, "o traço deveria cobrir o ano");
  // Esta é a razão de existir de `withoutHourlyTrace`. Se algum dia o traço
  // encolher a ponto de caber, a decisão pode ser revista — mas conscientemente.
  assert.ok(
    tracedBytes > 4 * MEGABYTE,
    `o resultado com traço ocupa ${(tracedBytes / MEGABYTE).toFixed(2)} MB`,
  );
});

test("o resultado gravável cabe com folga e não perde nada além do traço", () => {
  const persistable = withoutHourlyTrace(traced);
  const persistableBytes = JSON.stringify(persistable).length;

  assert.equal(persistable.hourlyTrace, undefined);
  assert.ok(
    persistableBytes < 0.5 * MEGABYTE,
    `o resultado gravável ocupa ${(persistableBytes / MEGABYTE).toFixed(3)} MB`,
  );

  // Nada além do traço pode ter sumido: o restante do contrato é o que o
  // relatório, o econômico e os gráficos mensais leem depois de recarregar.
  const expected = { ...traced };
  delete expected.hourlyTrace;
  assert.deepEqual(persistable, expected);
});

test("a origem não é modificada ao produzir a versão gravável", () => {
  const before = traced.hourlyTrace.length;
  withoutHourlyTrace(traced);

  // Se a função mutasse o resultado, a tela perderia os gráficos horários no
  // instante em que o projeto fosse salvo.
  assert.equal(traced.hourlyTrace.length, before);
});

test("um resultado recarregado recusa exportação em vez de gerar arquivo vazio", () => {
  const reloaded = withoutHourlyTrace(traced);
  const { export: hourlyCsv, errors } = buildHourlyExport(reloaded);

  assert.equal(hourlyCsv, null);
  assert.equal(errors[0].code, "missing-trace");
  assert.match(errors[0].message, /includeHourlyTrace/);
});

test("os gráficos mensais continuam desenháveis depois de recarregar", () => {
  const reloaded = withoutHourlyTrace(traced);

  for (const chartId of [
    "monthly-energy",
    "monthly-irradiation",
    "normalized-productions",
    "performance-ratio-monthly",
    "loss-diagram",
    "monthly-grid-balance",
  ]) {
    const { chart, errors } = buildChart(chartId, reloaded);
    assert.deepEqual(errors, [], `${chartId}: ${JSON.stringify(errors)}`);
    assert.ok(chart.series.some((series) => series.points.length > 0));
  }
});

test("o diagrama de perdas encadeia etapas contíguas contra a mesma referência", () => {
  // O desenho em cascata só é honesto se a saída de uma etapa for a entrada da
  // seguinte. Se alguém inserir uma perda calculada em paralelo, a cascata
  // passa a somar duas vezes a mesma energia — e isso não apareceria na tela.
  const losses = traced.losses;
  assert.ok(losses.length > 5);

  for (let index = 1; index < losses.length; index += 1) {
    const previous = losses[index - 1];
    const current = losses[index];
    assert.ok(
      Math.abs(current.inputEnergyKwh - previous.outputEnergyKwh) < 1e-6,
      `${current.label} não parte da saída de ${previous.label}`,
    );
  }

  // E o degrau declarado tem que bater com a energia que a etapa consumiu.
  const reference = losses[0].inputEnergyKwh;
  for (const loss of losses) {
    const expected =
      (Math.abs(loss.inputEnergyKwh - loss.outputEnergyKwh) / reference) * 100;
    assert.ok(
      Math.abs(loss.percentOfReference - expected) < 1e-9,
      `${loss.label}: degrau ${loss.percentOfReference} contra ${expected}`,
    );
  }
});
