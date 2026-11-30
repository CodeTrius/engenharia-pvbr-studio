import assert from "node:assert/strict";
import test from "node:test";

import {
  MCP_MODEL_VERSION,
  buildLongTermMcp,
} from "../app/climate-mcp.ts";

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function buildYear({
  year,
  source = "pvgis",
  ghiLevel = 400,
  temperature = 24,
  wind = 2,
}) {
  const records = [];
  let dayOfYear = 0;
  for (let month = 1; month <= 12; month += 1) {
    for (let day = 1; day <= DAYS_IN_MONTH[month - 1]; day += 1) {
      dayOfYear += 1;
      for (let hour = 0; hour < 24; hour += 1) {
        const daylight = hour >= 6 && hour < 18;
        records.push({
          month,
          dayOfMonth: day,
          dayOfYear,
          hour,
          ghiWm2: daylight ? ghiLevel : 0,
          dniWm2: daylight ? ghiLevel * 0.75 : 0,
          dhiWm2: daylight ? ghiLevel * 0.25 : 0,
          tempAirC: temperature,
          windSpeedMs: wind,
        });
      }
    }
  }
  return {
    source,
    label: `${source} ${year}`,
    checksum: `${source}-${year}-${ghiLevel}-${temperature}-${wind}`,
    latitude: -9.39,
    longitude: -40.5,
    timeZone: 0,
    records,
    intervalMinutes: 60,
    annualGhiKwhM2:
      records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000,
    meanTemperatureC: temperature,
    year,
    timeStandard: "UTC",
    warnings: [],
  };
}

function stationFrom(reference) {
  const records = reference.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * 1.1,
    dniWm2: record.dniWm2 * 1.1,
    dhiWm2: record.dhiWm2 * 1.1,
    tempAirC: record.tempAirC + 2,
    windSpeedMs: record.windSpeedMs * 1.5,
  }));
  return {
    ...reference,
    source: "sonda",
    label: `Estação ${reference.year}`,
    checksum: `station-${reference.year}`,
    records,
    annualGhiKwhM2:
      records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000,
    meanTemperatureC: reference.meanTemperatureC + 2,
  };
}

function longTermYears(count = 15) {
  return Array.from({ length: count }, (_, index) =>
    buildYear({
      year: 2009 + index,
      ghiLevel: 360 + index * 6,
      temperature: 22 + index * 0.1,
    }),
  );
}

test("MCP corrige o viés conhecido, mede o ajuste e compõe um TMY rastreável", () => {
  const references = longTermYears(15);
  const concurrent = references.find((dataset) => dataset.year === 2020);
  const station = stationFrom(concurrent);
  const { result, errors } = buildLongTermMcp(
    station,
    concurrent,
    references,
  );

  assert.deepEqual(errors, []);
  assert.ok(result);
  assert.equal(result.modelVersion, MCP_MODEL_VERSION);
  assert.equal(result.evidenceLevel, "long-term-record");
  assert.equal(result.distribution.yearCount, 15);
  assert.equal(result.adjustedYears.length, 15);
  assert.equal(result.tmy.dataset.records.length, 8760);
  assert.equal(result.tmy.provenance.months.length, 12);
  assert.ok(result.model.monthlyGhiFactors.every((factor) => Math.abs(factor - 1.1) < 1e-7));
  assert.ok(result.model.monthlyTemperatureOffsetsC.every((offset) => offset === 2));
  assert.ok(result.model.monthlyWindFactors.every((factor) => factor === 1.5));
  assert.equal(result.diagnostics.pearsonRAfter, 1);
  assert.equal(result.diagnostics.normalizedRmsePercentAfter, 0);
  assert.ok(result.diagnostics.normalizedRmsePercentBefore > 0);
  assert.ok(result.distribution.p90GhiKwhM2 <= result.distribution.p75GhiKwhM2);
  assert.ok(result.distribution.p75GhiKwhM2 <= result.distribution.p50GhiKwhM2);
  assert.match(result.fingerprint, /^mcp-[0-9a-f]{8}$/u);
  assert.notEqual(result.adjustedYears[0].checksum, references[0].checksum);
});

test("MCP abaixo de dez anos permanece disponível, mas marcado como insuficiente", () => {
  const references = longTermYears(9);
  const concurrent = references[5];
  const { result, errors } = buildLongTermMcp(
    stationFrom(concurrent),
    concurrent,
    references,
  );

  assert.deepEqual(errors, []);
  assert.ok(result);
  assert.equal(result.evidenceLevel, "insufficient");
  assert.ok(result.warnings.some((warning) => /pelo menos 10 anos/u.test(warning)));
});

test("MCP recusa anos duplicados e séries de outro ponto", () => {
  const references = longTermYears(3);
  const concurrent = references[0];
  const station = stationFrom(concurrent);
  const duplicated = buildLongTermMcp(station, concurrent, [
    references[0],
    references[0],
  ]);
  assert.equal(duplicated.result, null);
  assert.ok(duplicated.errors.some((error) => error.code === "duplicate-year"));

  const otherSite = { ...references[1], latitude: -10 };
  const mismatched = buildLongTermMcp(station, concurrent, [
    references[0],
    otherSite,
  ]);
  assert.equal(mismatched.result, null);
  assert.ok(
    mismatched.errors.some(
      (error) => error.code === "reference-series-mismatch",
    ),
  );
});

test("MCP exige o mesmo ano civil no período simultâneo", () => {
  const references = longTermYears(3);
  const concurrent = references[0];
  const station = { ...stationFrom(concurrent), year: 2024 };
  const built = buildLongTermMcp(station, concurrent, references);

  assert.equal(built.result, null);
  assert.ok(
    built.errors.some((error) => error.code === "concurrent-year-mismatch"),
  );
});
