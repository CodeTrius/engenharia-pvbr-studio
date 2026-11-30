import assert from "node:assert/strict";
import test from "node:test";

import {
  applyMonthlyStationSatelliteAdjustment,
  assessBankableClimate,
  fillClimateGapsFromReference,
  fitMonthlyStationSatelliteAdjustment,
} from "../app/bankable-climate.ts";
import {
  calculateSolarPosition,
  weatherRecordsChecksum,
} from "../app/simulation.ts";

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function buildCleanDataset(source = "nasa-power") {
  const latitude = -15.78;
  const longitude = -47.93;
  const timeZone = -3;
  const records = [];
  let dayOfYear = 0;
  for (let monthIndex = 0; monthIndex < MONTH_DAYS.length; monthIndex += 1) {
    for (
      let dayOfMonth = 1;
      dayOfMonth <= MONTH_DAYS[monthIndex];
      dayOfMonth += 1
    ) {
      dayOfYear += 1;
      for (let hour = 0; hour < 24; hour += 1) {
        const localHour = hour + 0.5;
        const solar = calculateSolarPosition(
          dayOfYear,
          localHour,
          latitude,
          longitude,
          timeZone,
        );
        const daylight = solar.cosZenith > 0.05;
        const dniWm2 = daylight ? 600 : 0;
        const dhiWm2 = daylight ? 80 * solar.cosZenith : 0;
        records.push({
          month: monthIndex + 1,
          dayOfMonth,
          dayOfYear,
          hour: localHour,
          ghiWm2: dhiWm2 + dniWm2 * solar.cosZenith,
          dniWm2,
          dhiWm2,
          tempAirC: 24,
          windSpeedMs: 3,
        });
      }
    }
  }
  const checksum = weatherRecordsChecksum(records, {
    source,
    latitude,
    longitude,
  });
  return {
    source,
    label: "Série física de teste",
    checksum,
    latitude,
    longitude,
    timeZone,
    records,
    intervalMinutes: 60,
    annualGhiKwhM2:
      records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000,
    meanTemperatureC: 24,
    year: 2025,
    timeStandard: "LST",
    warnings: [],
  };
}

function datasetWithRecords(dataset, records, identity) {
  return {
    ...dataset,
    records,
    checksum: weatherRecordsChecksum(records, {
      parent: dataset.checksum,
      identity,
    }),
    annualGhiKwhM2:
      records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000,
    meanTemperatureC:
      records.reduce((sum, record) => sum + record.tempAirC, 0) /
      records.length,
  };
}

test("QC BSRN aceita uma série anual completa e fisicamente consistente", () => {
  const dataset = buildCleanDataset();
  const first = assessBankableClimate(dataset);
  const second = assessBankableClimate(dataset);

  assert.equal(first.summary.evidenceLevel, "quality-controlled");
  assert.equal(first.summary.completeYear, true);
  assert.equal(first.summary.recordCount, 8760);
  assert.equal(first.summary.flaggedRecordCount, 0);
  assert.deepEqual(first, second);
});

test("QC rejeita irradiância acima do limite fisicamente possível", () => {
  const dataset = buildCleanDataset();
  const records = dataset.records.map((record) => ({ ...record }));
  const index = records.findIndex(
    (record) => record.month === 1 && record.dayOfMonth === 15 && record.hour === 12.5,
  );
  records[index].ghiWm2 = 5000;
  const assessment = assessBankableClimate(
    datasetWithRecords(dataset, records, "impossible-ghi"),
  );

  assert.equal(assessment.summary.evidenceLevel, "rejected");
  assert.ok(
    assessment.summary.components.ghi.physicallyImpossibleCount >= 1,
  );
  assert.ok(
    assessment.flags.some(
      (flag) =>
        flag.recordIndex === index && flag.check === "physically-possible",
    ),
  );
});

test("QC identifica quebra de fechamento entre GHI, DNI e DHI", () => {
  const dataset = buildCleanDataset();
  const records = dataset.records.map((record) => ({ ...record }));
  const index = records.findIndex(
    (record) => record.month === 3 && record.dayOfMonth === 15 && record.hour === 12.5,
  );
  records[index].dniWm2 = 0;
  records[index].dhiWm2 = records[index].ghiWm2 * 0.5;
  const assessment = assessBankableClimate(
    datasetWithRecords(dataset, records, "closure-failure"),
  );

  assert.equal(assessment.summary.evidenceLevel, "screening");
  assert.ok(assessment.summary.closureFailureCount >= 1);
  assert.ok(
    assessment.flags.some(
      (flag) =>
        flag.recordIndex === index && flag.check === "component-closure",
    ),
  );
});

test("preenchimento por referência mantém trilha por variável e não muta a entrada", () => {
  const donor = buildCleanDataset("pvgis");
  const gapIndex = 1000;
  const records = donor.records.map((record) => ({ ...record }));
  records[gapIndex].ghiWm2 = null;
  records[gapIndex].tempAirC = null;
  const input = {
    source: "csv",
    label: "Estação com lacuna",
    latitude: donor.latitude,
    longitude: donor.longitude,
    timeZone: donor.timeZone,
    records,
    intervalMinutes: 60,
    year: donor.year,
    timeStandard: donor.timeStandard,
    warnings: [],
    checksum: "station-before-fill",
  };

  const result = fillClimateGapsFromReference(input, donor);

  assert.equal(records[gapIndex].ghiWm2, null);
  assert.equal(records[gapIndex].tempAirC, null);
  assert.equal(result.audit.length, 1);
  assert.equal(result.audit[0].recordIndex, gapIndex);
  assert.deepEqual(result.audit[0].variables, ["ghi", "airTemperature"]);
  assert.equal(result.audit[0].donorChecksum, donor.checksum);
  assert.equal(
    result.dataset.records[gapIndex].ghiWm2,
    donor.records[gapIndex].ghiWm2,
  );
  assert.equal(result.dataset.quality.filledRecordCount, 1);
  assert.equal(result.dataset.quality.evidenceLevel, "screening");
  assert.notEqual(result.dataset.checksum, input.checksum);
});

test("ajuste estação-satélite exige alinhamento temporal explícito", () => {
  const station = buildCleanDataset("sonda");
  const reference = {
    ...buildCleanDataset("pvgis"),
    timeStandard: "UTC",
    timeZone: 0,
  };

  assert.throws(
    () => fitMonthlyStationSatelliteAdjustment(station, reference),
    /mesmo padrão temporal e fuso/u,
  );
});
test("ajuste estação-satélite remove o viés conhecido e registra os insumos", () => {
  const station = buildCleanDataset("sonda");
  const referenceRecords = station.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * 0.9,
    dniWm2: record.dniWm2 * 0.9,
    dhiWm2: record.dhiWm2 * 0.9,
    tempAirC: record.tempAirC - 2,
    windSpeedMs: record.windSpeedMs * 0.5,
  }));
  const reference = datasetWithRecords(
    { ...station, source: "pvgis", label: "Referência satelital" },
    referenceRecords,
    "known-bias",
  );
  const model = fitMonthlyStationSatelliteAdjustment(station, reference);
  const adjusted = applyMonthlyStationSatelliteAdjustment(reference, model);

  assert.equal(model.stationChecksum, station.checksum);
  assert.equal(model.referenceChecksum, reference.checksum);
  assert.ok(model.monthlyGhiFactors.every((factor) => Math.abs(factor - 1 / 0.9) < 1e-7));
  assert.ok(model.monthlyTemperatureOffsetsC.every((offset) => offset === 2));
  assert.ok(model.monthlyWindFactors.every((factor) => factor === 2));
  assert.ok(Math.abs(model.summary.annualGhiBiasAfterPercent) < 0.0001);
  assert.equal(model.summary.monthlyGhiFactors.length, 12);
  assert.deepEqual(model.summary.monthlyGhiFactors, model.monthlyGhiFactors);
  assert.deepEqual(
    model.summary.monthlyTemperatureOffsetsC,
    model.monthlyTemperatureOffsetsC,
  );
  assert.deepEqual(model.summary.monthlyWindFactors, model.monthlyWindFactors);
  assert.deepEqual(model.summary.pairedSamplesByMonth, model.pairedSamplesByMonth);
  assert.ok(model.pairedSamplesByMonth.every((samples) => samples >= 500));
  assert.equal(adjusted.source, "bias-corrected");
  assert.equal(adjusted.quality.evidenceLevel, "bankable-candidate");
  assert.equal(
    adjusted.quality.stationAdjustment.stationChecksum,
    station.checksum,
  );
  assert.notEqual(adjusted.checksum, reference.checksum);
});
