import assert from "node:assert/strict";
import test from "node:test";

import {
  fitMultiYearMonthlyStationSatelliteAdjustment,
  runMcpIndependentYearHoldout,
  runMcpLeaveOneYearOutValidation,
  validateMcpConcurrentYearPairs,
} from "../app/climate-mcp-validation.ts";
import {
  generateDemonstrationClimate,
  resolveClimateSite,
} from "../app/simulation.ts";

function annualGhi(records) {
  return records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000;
}

function referenceYear(base, year, factor) {
  const records = base.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * factor,
    dniWm2: record.dniWm2 === null ? null : record.dniWm2 * factor,
    dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * factor,
  }));
  return {
    ...base,
    source: "pvgis",
    label: `Referência ${year}`,
    checksum: `reference-${year}-${factor}`,
    records,
    annualGhiKwhM2: annualGhi(records),
    year,
    timeStandard: "LST",
    warnings: [],
  };
}

function stationYear(reference, ratio = 0.9) {
  const records = reference.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * ratio,
    dniWm2: record.dniWm2 === null ? null : record.dniWm2 * ratio,
    dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * ratio,
    tempAirC: record.tempAirC + 1,
    windSpeedMs: record.windSpeedMs * 1.1,
  }));
  return {
    ...reference,
    source: "sonda",
    label: `Estação ${reference.year}`,
    checksum: `station-${reference.year}-${ratio}`,
    records,
    annualGhiKwhM2: annualGhi(records),
    meanTemperatureC: reference.meanTemperatureC + 1,
  };
}

function stablePairs() {
  const site = resolveClimateSite("Piracicaba", "SP");
  const base = generateDemonstrationClimate(site);
  return [
    referenceYear(base, 2018, 0.8),
    referenceYear(base, 2019, 0.85),
    referenceYear(base, 2020, 0.9),
    referenceYear(base, 2021, 0.95),
  ].map((reference) => ({ station: stationYear(reference), reference }));
}

test("ajuste multi-ano agrega somente os anos de calibração e preserva checksums", () => {
  const pairs = stablePairs();
  const fit = fitMultiYearMonthlyStationSatelliteAdjustment(pairs.slice(0, 3));

  assert.deepEqual(fit.errors, []);
  assert.ok(fit.result);
  assert.ok(
    fit.result.monthlyGhiFactors.every(
      (factor) => Math.abs(factor - 0.9) < 1e-8,
    ),
  );
  assert.ok(
    fit.result.monthlyTemperatureOffsetsC.every((offset) => offset === 1),
  );
  assert.ok(fit.result.monthlyWindFactors.every((factor) => factor === 1.1));
  assert.ok(
    fit.result.pairedSamplesByMonth.every((count) => count >= 3 * 500),
  );
  assert.match(fit.result.stationChecksum, /^mcp-stations-/u);
  assert.match(fit.result.referenceChecksum, /^mcp-references-/u);
});

test("holdout usa anos de calibração separados e aprova transferência estável", () => {
  const pairs = stablePairs();
  const holdout = runMcpIndependentYearHoldout(
    pairs.slice(0, 3),
    pairs[3],
  );

  assert.deepEqual(holdout.errors, []);
  assert.ok(holdout.result);
  assert.equal(holdout.result.status, "passed");
  assert.deepEqual(holdout.result.calibrationYears, [2018, 2019, 2020]);
  assert.equal(holdout.result.validationYear, 2021);
  assert.ok(
    holdout.result.model.monthlyGhiFactors.every(
      (factor) => Math.abs(factor - 0.9) < 1e-8,
    ),
  );
  assert.ok(Math.abs(holdout.result.annualGhiBiasAfterPercent) < 1e-6);
  assert.equal(holdout.result.diagnostics.pearsonRAfter, 1);
  assert.equal(holdout.result.diagnostics.normalizedRmsePercentAfter, 0);
  assert.deepEqual(holdout.result.failures, []);
});

test("holdout detecta mudança de regime sem contaminar o treinamento", () => {
  const pairs = stablePairs();
  const validation = {
    ...pairs[3],
    station: stationYear(pairs[3].reference, 0.7),
  };
  const holdout = runMcpIndependentYearHoldout(
    pairs.slice(0, 3),
    validation,
  );

  assert.ok(holdout.result);
  assert.equal(holdout.result.status, "failed");
  assert.ok(
    holdout.result.model.monthlyGhiFactors.every(
      (factor) => Math.abs(factor - 0.9) < 1e-8,
    ),
  );
  assert.ok(Math.abs(holdout.result.annualGhiBiasAfterPercent) > 20);
  assert.ok(holdout.result.failures.some((failure) => /Viés anual/u.test(failure)));
});

test("critérios de triagem são configuráveis e ficam gravados no resultado", () => {
  const pairs = stablePairs();
  const validation = {
    ...pairs[3],
    station: stationYear(pairs[3].reference, 0.7),
  };
  const holdout = runMcpIndependentYearHoldout(
    pairs.slice(0, 3),
    validation,
    {
      criteria: {
        maximumAbsoluteAnnualGhiBiasPercent: 40,
        maximumAbsoluteHourlyBiasPercent: 40,
        maximumNormalizedRmsePercent: 40,
      },
    },
  );

  assert.ok(holdout.result);
  assert.equal(holdout.result.status, "passed");
  assert.equal(
    holdout.result.criteria.maximumAbsoluteAnnualGhiBiasPercent,
    40,
  );
});

test("leave-one-year-out aprova todos os folds estáveis e nunca certifica automaticamente", () => {
  const pairs = stablePairs();
  const first = runMcpLeaveOneYearOutValidation(pairs, {
    completedAt: "2026-08-26T00:00:00.000Z",
  });
  const reordered = runMcpLeaveOneYearOutValidation([...pairs].reverse(), {
    completedAt: "2026-08-27T00:00:00.000Z",
  });

  assert.deepEqual(first.errors, []);
  assert.ok(first.result);
  assert.ok(reordered.result);
  assert.equal(first.result.status, "passed");
  assert.equal(first.result.screeningPassed, true);
  assert.equal(first.result.certificationEligible, false);
  assert.equal(first.result.passedFoldCount, 4);
  assert.equal(first.result.failedFoldCount, 0);
  assert.deepEqual(
    first.result.folds.map((fold) => fold.validationYear),
    [2018, 2019, 2020, 2021],
  );
  assert.equal(first.result.fingerprint, reordered.result.fingerprint);
});

test("leave-one-year-out identifica o pior ano e reprova transferência instável", () => {
  const pairs = stablePairs();
  pairs[2] = {
    ...pairs[2],
    station: stationYear(pairs[2].reference, 0.65),
  };
  const validation = runMcpLeaveOneYearOutValidation(pairs);

  assert.ok(validation.result);
  assert.equal(validation.result.status, "failed");
  assert.ok(validation.result.failedFoldCount >= 1);
  assert.ok(
    validation.result.folds.some(
      (fold) => fold.validationYear === 2020 && fold.status === "failed",
    ),
  );
  assert.equal(validation.result.aggregate.worstValidationYear, 2020);
});

test("validação estrutural bloqueia ano duplicado e produto de referência diferente", () => {
  const pairs = stablePairs();
  const duplicated = validateMcpConcurrentYearPairs(
    [pairs[0], pairs[0], pairs[1]],
    3,
  );
  assert.ok(duplicated.some((error) => error.code === "duplicate-year"));

  const mismatched = {
    ...pairs[2],
    reference: { ...pairs[2].reference, source: "nasa-power" },
  };
  const errors = validateMcpConcurrentYearPairs(
    [pairs[0], pairs[1], mismatched],
    3,
  );
  assert.ok(
    errors.some((error) => error.code === "reference-series-mismatch"),
  );
});

test("leave-one-year-out exige ao menos três anos simultâneos", () => {
  const result = runMcpLeaveOneYearOutValidation(stablePairs().slice(0, 2));

  assert.equal(result.result, null);
  assert.ok(result.errors.some((error) => error.code === "insufficient-pairs"));
});
