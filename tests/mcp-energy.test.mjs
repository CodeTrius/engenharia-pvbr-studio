import assert from "node:assert/strict";
import test from "node:test";

import { buildLongTermMcp } from "../app/climate-mcp.ts";
import { DEFAULT_ECONOMIC_CONFIGURATION } from "../app/economic.ts";
import {
  calculateMcpEnergyUncertaintyBudget,
  mcpEnergyDatasetForYear,
  mcpEnergyPxxSummaryCsv,
  runMcpEnergyPxxSimulation,
  validateMcpEnergyInput,
} from "../app/mcp-energy.ts";
import { createDefaultPlantConfiguration } from "../app/plant.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
} from "../app/simulation.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";

const electrical = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 2,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

function annualGhi(records) {
  return records.reduce((sum, record) => sum + record.ghiWm2, 0) / 1000;
}

function scaledHistoricalYear(base, year, factor) {
  const records = base.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * factor,
    dniWm2: record.dniWm2 === null ? null : record.dniWm2 * factor,
    dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * factor,
  }));
  return {
    ...base,
    source: "pvgis",
    label: `PVGIS histórico ${year}`,
    checksum: `pvgis-${year}-${factor}`,
    records,
    annualGhiKwhM2: annualGhi(records),
    year,
    timeStandard: "LST",
    warnings: [],
  };
}

function stationFrom(reference) {
  const records = reference.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * 0.95,
    dniWm2: record.dniWm2 === null ? null : record.dniWm2 * 0.95,
    dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * 0.95,
    tempAirC: record.tempAirC + 1,
    windSpeedMs: record.windSpeedMs * 1.1,
  }));
  return {
    ...reference,
    source: "sonda",
    label: `Estação ${reference.year}`,
    checksum: `station-${reference.year}`,
    records,
    annualGhiKwhM2: annualGhi(records),
    meanTemperatureC: reference.meanTemperatureC + 1,
  };
}

function mcpFixture() {
  const site = resolveClimateSite("Piracicaba", "SP");
  const base = generateDemonstrationClimate(site);
  const references = [
    scaledHistoricalYear(base, 2019, 0.85),
    scaledHistoricalYear(base, 2020, 0.9),
    scaledHistoricalYear(base, 2021, 0.95),
  ];
  const concurrent = references[1];
  const built = buildLongTermMcp(
    stationFrom(concurrent),
    concurrent,
    references,
    {
      excludedYears: [
        { year: 2018, reason: "Ano incompleto no provedor de referência." },
      ],
    },
  );
  assert.deepEqual(built.errors, []);
  assert.ok(built.result);
  return { site, mcp: built.result };
}

function runFixture() {
  const { site, mcp } = mcpFixture();
  const configuration = defaultSimulationConfiguration(site.latitude);
  const scene = createDefaultNearShadingScene(
    electrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  const plant = createDefaultPlantConfiguration(
    electrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const built = runMcpEnergyPxxSimulation(
    mcp,
    electrical,
    configuration,
    scene,
    plant,
  );
  return { mcp, built };
}

test(
  "simula integralmente cada ano MCP e calcula P50/P75/P90 de energia",
  { timeout: 120_000 },
  () => {
    const { mcp, built } = runFixture();

    assert.deepEqual(built.errors, []);
    assert.ok(built.result);
    assert.equal(built.result.mcpFingerprint, mcp.fingerprint);
    assert.equal(built.result.sampleCount, 3);
    assert.deepEqual(
      built.result.samples.map((sample) => sample.calendarYear),
      [2019, 2020, 2021],
    );
    assert.ok(
      built.result.weatherOnlyP90EnergyKwh <=
        built.result.weatherOnlyP75EnergyKwh,
    );
    assert.ok(
      built.result.weatherOnlyP75EnergyKwh <=
        built.result.weatherOnlyP50EnergyKwh,
    );
    assert.ok(built.result.ghiEnergyPearsonR > 0.99);
    assert.ok(built.result.samples.every((sample) => sample.annualEnergyKwh > 0));
    assert.ok(
      built.result.samples.every(
        (sample) => sample.mcpCorrectedChecksum === sample.datasetChecksum,
      ),
    );
    assert.ok(
      built.result.warnings.some((warning) => /não aplica degradação/u.test(warning)),
    );
    assert.deepEqual(
      built.result.excludedYears.map((entry) => [entry.phase, entry.calendarYear]),
      [["mcp", 2018]],
    );
  },
);

test("recusa MCP adulterado antes de iniciar as simulações elétricas", () => {
  const { mcp } = mcpFixture();
  const tampered = {
    ...mcp,
    annualResources: mcp.annualResources.map((entry, index) =>
      index === 0 ? { ...entry, correctedChecksum: "adulterado" } : entry,
    ),
  };
  const errors = validateMcpEnergyInput(tampered);

  assert.ok(errors.some((error) => error.code === "provenance-mismatch"));
});

test(
  "convolui os anos MCP com as incertezas residuais sem contar a variabilidade duas vezes",
  { timeout: 120_000 },
  () => {
    const { built } = runFixture();
    assert.ok(built.result);
    const uncertainty = calculateMcpEnergyUncertaintyBudget(
      built.result,
      {
        ...DEFAULT_ECONOMIC_CONFIGURATION,
        pxxMethod: "auto",
        uncertaintyBudget: {
          ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget,
          interannualVariabilityPercent: 99,
          climateSourcePercent: 2,
          transpositionPercent: 1,
          pvModelPercent: 1,
          lossesPercent: 1,
          availabilityPercent: 0.5,
          otherPercent: 0,
        },
      },
    );

    assert.equal(uncertainty.method, "empirical-climate-convolution");
    assert.equal(
      uncertainty.climateEvidenceFingerprint,
      built.result.evidenceFingerprint,
    );
    assert.notEqual(uncertainty.budget.interannualVariabilityPercent, 99);
    assert.ok(uncertainty.p90EnergyKwh < uncertainty.p50EnergyKwh);
    assert.ok(
      uncertainty.p90EnergyKwh <= uncertainty.weatherOnlyP90EnergyKwh,
    );
  },
);

test(
  "gera CSV auditável e recupera o ano corrigido sem copiar ou persistir dados",
  { timeout: 120_000 },
  () => {
    const { mcp, built } = runFixture();
    assert.ok(built.result);
    const csv = mcpEnergyPxxSummaryCsv(built.result);

    assert.match(csv, /# mcp_fingerprint=mcp-/u);
    assert.match(csv, /year;corrected_ghi_kwh_m2;annual_energy_kwh/u);
    assert.match(csv, /2019;/u);
    assert.equal(mcpEnergyDatasetForYear(mcp, 2020)?.year, 2020);
    assert.equal(mcpEnergyDatasetForYear(mcp, 1999), null);
  },
);
