import assert from "node:assert/strict";
import test from "node:test";

import {
  SYNTHETIC_CLIMATE_MODEL_VERSION,
  synthesizeHourlyClimate,
  validateMonthlyNormals,
} from "../app/synthetic-climate.ts";

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Normais mensais no formato do Atlas Brasileiro, para Piracicaba (SP). */
const piracicaba = {
  dailyGhiKwhM2: [
    5.8, 5.7, 5.3, 4.8, 4.1, 3.9, 4.1, 4.9, 5.0, 5.4, 5.9, 6.1,
  ],
  meanTemperatureC: [
    24.5, 24.6, 24.0, 22.2, 19.7, 18.6, 18.4, 20.0, 21.5, 22.8, 23.5, 24.2,
  ],
  dailyTemperatureAmplitudeC: new Array(12).fill(11),
  meanWindSpeedMs: new Array(12).fill(2.2),
};

const site = {
  label: "Piracicaba, SP",
  latitude: -22.72,
  longitude: -47.65,
  timeZone: -3,
};

function monthlyDailyMeans(dataset) {
  const totals = new Array(12).fill(0);
  for (const record of dataset.records) {
    totals[record.month - 1] += record.ghiWm2 / 1000;
  }
  return totals.map((total, index) => total / DAYS_IN_MONTH[index]);
}

test("a série reproduz as médias mensais informadas", () => {
  const { result, errors } = synthesizeHourlyClimate({
    ...site,
    normals: piracicaba,
  });

  assert.deepEqual(errors, []);
  assert.equal(result.dataset.records.length, 8760);

  const produced = monthlyDailyMeans(result.dataset);
  for (const [index, target] of piracicaba.dailyGhiKwhM2.entries()) {
    const relative = Math.abs(produced[index] - target) / target;
    assert.ok(
      relative < 0.02,
      `mês ${index + 1}: alvo ${target}, obtido ${produced[index].toFixed(3)}`,
    );
  }
});

test("a série é determinística pela semente e muda quando a semente muda", () => {
  const first = synthesizeHourlyClimate({ ...site, normals: piracicaba, seed: 7 });
  const again = synthesizeHourlyClimate({ ...site, normals: piracicaba, seed: 7 });
  const other = synthesizeHourlyClimate({ ...site, normals: piracicaba, seed: 8 });

  assert.equal(first.result.dataset.checksum, again.result.dataset.checksum);
  assert.deepEqual(
    first.result.dataset.records.map((r) => r.ghiWm2),
    again.result.dataset.records.map((r) => r.ghiWm2),
  );
  assert.notDeepEqual(
    first.result.dataset.records.map((r) => r.ghiWm2),
    other.result.dataset.records.map((r) => r.ghiWm2),
  );
  assert.equal(first.result.provenance.seed, 7);
});

test("não há irradiância à noite e o dia tem forma de sino", () => {
  const { result } = synthesizeHourlyClimate({ ...site, normals: piracicaba });
  const midJune = result.dataset.records.filter(
    (record) => record.month === 6 && record.dayOfMonth === 15,
  );

  assert.equal(midJune.length, 24);
  assert.equal(midJune[0].ghiWm2, 0);
  assert.equal(midJune[23].ghiWm2, 0);
  // O máximo do dia fica próximo do meio-dia solar.
  const peakHour = midJune.reduce(
    (best, record) => (record.ghiWm2 > best.ghiWm2 ? record : best),
    midJune[0],
  ).hour;
  assert.ok(peakHour >= 10 && peakHour <= 14, `pico às ${peakHour}h`);
  assert.ok(result.dataset.records.every((record) => record.ghiWm2 >= 0));
});

test("a persistência aproxima dias vizinhos sem achatar a variação", () => {
  const daily = (persistence) => {
    const { result } = synthesizeHourlyClimate({
      ...site,
      normals: piracicaba,
      seed: 42,
      dailyPersistence: persistence,
    });
    const totals = new Array(365).fill(0);
    for (const record of result.dataset.records) {
      totals[record.dayOfYear - 1] += record.ghiWm2;
    }
    return totals;
  };
  const lagOne = (values) => {
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    let numerator = 0;
    let denominator = 0;
    for (let index = 0; index < values.length; index += 1) {
      denominator += (values[index] - mean) ** 2;
      if (index > 0) {
        numerator += (values[index] - mean) * (values[index - 1] - mean);
      }
    }
    return denominator > 0 ? numerator / denominator : 0;
  };

  const withPersistence = daily(0.7);
  const withoutPersistence = daily(0);

  assert.ok(lagOne(withPersistence) > lagOne(withoutPersistence));
  // Persistência não pode virar constância: a variação diária permanece.
  const spread = Math.max(...withPersistence) - Math.min(...withPersistence);
  assert.ok(spread > 0.3 * Math.max(...withPersistence));
});

test("o resultado se declara sintético de forma inequívoca", () => {
  const { result } = synthesizeHourlyClimate({ ...site, normals: piracicaba });

  assert.equal(result.dataset.source, "synthetic-monthly");
  assert.match(result.dataset.label, /^Série sintética/);
  assert.equal(result.dataset.year, undefined);
  assert.match(result.dataset.warnings[0], /nenhuma hora foi medida/i);
  assert.equal(
    result.provenance.modelVersion,
    SYNTHETIC_CLIMATE_MODEL_VERSION,
  );
  assert.ok(
    result.dataset.warnings.some((warning) =>
      /não sustenta afirmação bancável/i.test(warning),
    ),
  );
});

test("entradas fora da faixa física são recusadas", () => {
  assert.ok(
    validateMonthlyNormals({
      dailyGhiKwhM2: [1, 2, 3],
      meanTemperatureC: piracicaba.meanTemperatureC,
    }).some((error) => error.code === "missing-monthly-series"),
  );

  const impossible = synthesizeHourlyClimate({
    ...site,
    normals: {
      ...piracicaba,
      dailyGhiKwhM2: piracicaba.dailyGhiKwhM2.map(() => 11.5),
    },
  });
  assert.equal(impossible.result, null);
  assert.equal(impossible.errors[0].code, "clearness-out-of-range");

  const negative = synthesizeHourlyClimate({
    ...site,
    normals: { ...piracicaba, dailyGhiKwhM2: piracicaba.dailyGhiKwhM2.map(() => -1) },
  });
  assert.equal(negative.result, null);
  assert.equal(negative.errors[0].code, "irradiation-out-of-range");
});

test("o índice de claridade mensal fica em faixa plausível para o Brasil", () => {
  const { result } = synthesizeHourlyClimate({ ...site, normals: piracicaba });

  for (const [index, clearness] of result.provenance.monthlyClearnessIndex.entries()) {
    assert.ok(
      clearness > 0.35 && clearness < 0.75,
      `mês ${index + 1}: Kt ${clearness.toFixed(3)}`,
    );
  }
});

test("as componentes ficam dentro dos limites físicos", () => {
  const { result } = synthesizeHourlyClimate({ ...site, normals: piracicaba });
  const records = result.dataset.records;

  const maxGhi = Math.max(...records.map((record) => record.ghiWm2));
  const maxDni = Math.max(...records.map((record) => record.dniWm2 ?? 0));

  assert.ok(maxGhi < 1250, `GHI máximo ${maxGhi}`);
  // O teto de 1400 W/m² do decompositor é uma salvaguarda, não um valor
  // esperado: encostar nele indica irradiância demais em horas de sol baixo,
  // sintoma de perfil horário desalinhado do meio-dia solar real.
  assert.ok(maxDni < 1100, `DNI máximo ${maxDni}`);

  for (const record of records) {
    const dni = record.dniWm2 ?? 0;
    const dhi = record.dhiWm2 ?? 0;
    assert.ok(record.ghiWm2 >= 0 && dni >= 0 && dhi >= 0);
    // A difusa nunca supera a global.
    assert.ok(dhi <= record.ghiWm2 + 1e-9);
  }

  const daylightHours = records.filter((record) => record.ghiWm2 > 0).length;
  assert.ok(
    daylightHours > 4000 && daylightHours < 4800,
    `horas com sol ${daylightHours}`,
  );
});
