import assert from "node:assert/strict";
import test from "node:test";

import {
  CHART_LIBRARY,
  CHART_LIBRARY_VERSION,
  buildChart,
  listCharts,
} from "../app/chart-library.ts";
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
} from "../app/simulation.ts";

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
const withTrace = runHourlySimulation(
  dataset,
  electrical,
  configuration,
  undefined,
  undefined,
  undefined,
  { includeHourlyTrace: true },
);
const withoutTrace = runHourlySimulation(dataset, electrical, configuration);

test("todo gráfico declara eixos com unidade e identificador único", () => {
  const ids = CHART_LIBRARY.map((chart) => chart.id);
  assert.equal(new Set(ids).size, ids.length);

  for (const chart of CHART_LIBRARY) {
    assert.ok(chart.title.length > 0, `${chart.id} sem título`);
    assert.ok(chart.description.length > 0, `${chart.id} sem descrição`);
    assert.ok(chart.x.label.length > 0, `${chart.id} sem rótulo em x`);
    assert.ok(chart.y.label.length > 0, `${chart.id} sem rótulo em y`);
    // A unidade pode ser vazia em eixo categórico como "Mês", mas nunca undefined.
    assert.equal(typeof chart.x.unit, "string");
    assert.equal(typeof chart.y.unit, "string");
  }
});

test("todos os gráficos constroem sobre um resultado com traço", () => {
  for (const definition of CHART_LIBRARY) {
    const { chart, errors } = buildChart(definition.id, withTrace);
    assert.deepEqual(errors, [], `${definition.id}: ${JSON.stringify(errors)}`);
    assert.ok(chart.series.length > 0, `${definition.id} sem séries`);
    assert.ok(
      chart.series.some((series) => series.points.length > 0),
      `${definition.id} sem pontos`,
    );
  }
});

test("gráficos que exigem traço horário recusam sem ele", () => {
  const needTrace = CHART_LIBRARY.filter((chart) => chart.requiresHourlyTrace);
  assert.ok(needTrace.length > 0);

  for (const definition of needTrace) {
    const { chart, errors } = buildChart(definition.id, withoutTrace);
    assert.equal(chart, null);
    assert.equal(errors[0].code, "missing-hourly-trace");
    assert.match(errors[0].message, /includeHourlyTrace/);
  }
});

test("a listagem filtra o que não pode ser desenhado", () => {
  const all = listCharts();
  const withoutTraceCharts = listCharts({ hourlyTraceAvailable: false });

  assert.ok(withoutTraceCharts.length < all.length);
  assert.ok(
    withoutTraceCharts.every((chart) => !chart.requiresHourlyTrace),
  );
});

test("a energia mensal do gráfico bate com o resultado", () => {
  const { chart } = buildChart("monthly-energy", withTrace);
  const total = chart.series[0].points.reduce((sum, point) => sum + point.y, 0);

  assert.equal(chart.series[0].points.length, 12);
  assert.ok(Math.abs(total - withTrace.annualEnergyKwh) / total < 1e-9);
});

test("as produções normalizadas seguem a ordem física Yr ≥ Ya ≥ Yf", () => {
  const { chart } = buildChart("normalized-productions", withTrace);
  const [yr, ya, yf] = chart.series;

  assert.deepEqual(
    [yr.id, ya.id, yf.id],
    ["yr", "ya", "yf"],
  );
  for (let index = 0; index < 12; index += 1) {
    // Cada etapa só pode perder: o recurso limita o gerador, que limita a rede.
    assert.ok(
      yr.points[index].y >= ya.points[index].y - 1e-9,
      `mês ${index + 1}: Ya superou Yr`,
    );
    assert.ok(
      ya.points[index].y >= yf.points[index].y - 1e-9,
      `mês ${index + 1}: Yf superou Ya`,
    );
  }
  assert.equal(chart.y.unit, "h/dia");
});

test("a irradiação no plano supera a horizontal num sistema inclinado", () => {
  const { chart } = buildChart("monthly-irradiation", withTrace);
  const ghi = chart.series.find((series) => series.id === "ghi");
  const poa = chart.series.find((series) => series.id === "poa");
  const effective = chart.series.find((series) => series.id === "effective");

  const annual = (series) =>
    series.points.reduce((sum, point) => sum + point.y, 0);
  assert.ok(annual(poa) > annual(ghi));
  // A efetiva já desconta perdas ópticas, então fica abaixo da incidente.
  assert.ok(annual(effective) <= annual(poa) + 1e-9);
});

test("o diagrama diário tem um ponto por dia do ano", () => {
  const { chart } = buildChart("daily-input-output", withTrace);

  assert.equal(chart.series[0].points.length, 365);
  assert.ok(chart.series[0].points.every((point) => point.x >= 0 && point.y >= 0));
});

test("o histograma de potência soma as horas de geração", () => {
  const { chart } = buildChart("power-distribution", withTrace);
  const totalHours = chart.series[0].points.reduce(
    (sum, point) => sum + point.y,
    0,
  );
  const generatingHours = withTrace.hourlyTrace.filter(
    (record) => record.pvGenerationKwh > 0,
  ).length;

  assert.equal(totalHours, generatingHours);
});

test("a curva acumulada é monotônica e termina no total anual", () => {
  const { chart } = buildChart("cumulative-energy", withTrace);
  const points = chart.series[0].points;

  for (let index = 1; index < points.length; index += 1) {
    assert.ok(points[index].y >= points[index - 1].y - 1e-9);
  }
  const last = points[points.length - 1].y;
  assert.ok(Math.abs(last - withTrace.annualEnergyKwh) / last < 1e-6);
});

test("cada gráfico carrega a proveniência do resultado", () => {
  const { chart } = buildChart("monthly-energy", withTrace);

  assert.ok(chart.notes.some((note) => note.includes(CHART_LIBRARY_VERSION)));
  assert.ok(
    chart.notes.some((note) => note.includes(withTrace.inputFingerprint)),
  );
});

test("um identificador desconhecido é recusado", () => {
  const { chart, errors } = buildChart("grafico-inexistente", withTrace);

  assert.equal(chart, null);
  assert.equal(errors[0].code, "unknown-chart");
});
