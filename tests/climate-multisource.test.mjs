import assert from "node:assert/strict";
import test from "node:test";

import {
  buildMultiSourceClimateConsensus,
  buildMultiSourceLongTermMcp,
  compareMultiSourceClimate,
  parseEra5HourlyPoints,
  parseNsrdbCsv,
  runMultiSourceMcpEnergyPxxSimulation,
  runMultiSourceProviderHoldout,
  validateMultiSourceClimateInputs,
  withMultiSourceClimateUncertainty,
} from "../app/climate-multisource.ts";
import { DEFAULT_ECONOMIC_CONFIGURATION } from "../app/economic.ts";
import { validateMcpEnergyInput } from "../app/mcp-energy.ts";
import { createDefaultPlantConfiguration } from "../app/plant.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
} from "../app/simulation.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const base = generateDemonstrationClimate(site);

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

function annualGhi(records, intervalMinutes = 60) {
  return (
    records.reduce((sum, record) => sum + record.ghiWm2, 0) *
    (intervalMinutes / 60) /
    1000
  );
}

function providerDataset(provider, year, factor = 1, options = {}) {
  const radiationFactor = factor * 0.8;
  const records = base.records.map((record) => ({
    ...record,
    ghiWm2: record.ghiWm2 * radiationFactor,
    dniWm2:
      provider === "era5" || record.dniWm2 === null
        ? null
        : record.dniWm2 * radiationFactor,
    dhiWm2:
      provider === "era5" || record.dhiWm2 === null
        ? null
        : record.dhiWm2 * radiationFactor,
    tempAirC: record.tempAirC + (options.temperatureOffsetC ?? 0),
    windSpeedMs: record.windSpeedMs * (options.windFactor ?? 1),
  }));
  return {
    ...base,
    source: provider,
    label: `${provider.toUpperCase()} ${year}`,
    checksum: `${provider}-${year}-${factor}-${options.suffix ?? "base"}`,
    latitude: options.latitude ?? site.latitude,
    longitude: options.longitude ?? site.longitude,
    timeZone: site.timeZone,
    timeStandard: "LST",
    intervalMinutes: 60,
    records,
    annualGhiKwhM2: annualGhi(records),
    meanTemperatureC:
      records.reduce((sum, record) => sum + record.tempAirC, 0) /
      records.length,
    year,
    retrievedAt: "2026-08-28T00:00:00.000Z",
    warnings: [],
  };
}

function sourceInputs(year, yearFactor = 1, unstableEra5 = false) {
  return [
    {
      provider: "pvgis",
      dataset: providerDataset("pvgis", year, yearFactor * 0.98),
    },
    {
      provider: "nsrdb",
      dataset: providerDataset("nsrdb", year, yearFactor),
    },
    {
      provider: "era5",
      dataset: providerDataset(
        "era5",
        year,
        yearFactor * (unstableEra5 ? 1.3 : 1.02),
      ),
    },
  ];
}

function stationDataset(year, yearFactor = 1) {
  const reference = providerDataset("pvgis", year, yearFactor * 0.95);
  return {
    ...reference,
    source: "sonda",
    label: `Estação ${year}`,
    checksum: `station-${year}-${yearFactor}`,
  };
}

function nsrdbCsv(ghiOffset = 0, missingIndex = -1) {
  const rows = [
    "Source,Location ID,Latitude,Longitude,Time Zone,Data Timezone,Version",
    `NSRDB,123,${site.latitude},${site.longitude},0,0,4.0.0`,
    "Year,Month,Day,Hour,Minute,GHI,DNI,DHI,Temperature,Wind Speed",
  ];
  base.records.forEach((record, index) => {
    if (index === missingIndex) return;
    rows.push(
      [
        2023,
        record.month,
        record.dayOfMonth,
        Math.floor(record.hour),
        0,
        record.ghiWm2 + (index === 100 ? ghiOffset : 0),
        record.dniWm2 ?? 0,
        record.dhiWm2 ?? 0,
        record.tempAirC,
        record.windSpeedMs,
      ].join(","),
    );
  });
  return rows.join("\n");
}

function era5Rows(ghiFactor = 1) {
  const start = Date.UTC(2023, 0, 1);
  return base.records.map((record, index) => ({
    timestampUtc: new Date(start + (index + 1) * 3_600_000).toISOString(),
    surfaceSolarRadiationDownwardsJm2:
      record.ghiWm2 * ghiFactor * 3600,
    temperatureK: record.tempAirC + 273.15,
    uWind10mMs: record.windSpeedMs,
    vWind10mMs: 0,
  }));
}

test("parser NSRDB normaliza o CSV oficial e assina o conteúdo", () => {
  const first = parseNsrdbCsv(nsrdbCsv(), {
    fileName: "nsrdb.csv",
    parsedAt: "2026-08-28T00:00:00.000Z",
    product: "GOES Aggregated PSM v4",
  });
  const changed = parseNsrdbCsv(nsrdbCsv(1), {
    fileName: "nsrdb.csv",
    product: "GOES Aggregated PSM v4",
  });
  const incomplete = parseNsrdbCsv(nsrdbCsv(0, 100), {
    fileName: "nsrdb.csv",
  });

  assert.ok(first.dataset);
  assert.ok(changed.dataset);
  assert.equal(first.dataset.source, "nsrdb");
  assert.equal(first.dataset.records.length, 8760);
  assert.equal(first.dataset.intervalMinutes, 60);
  assert.equal(first.dataset.timeStandard, "UTC");
  assert.notEqual(first.dataset.checksum, changed.dataset.checksum);
  assert.equal(incomplete.dataset, null);
  assert.match(incomplete.errors.join(" "), /Lacuna NSRDB/u);
});

test("normalizador ERA5 converte energia acumulada, Kelvin e vento vetorial", () => {
  const parsed = parseEra5HourlyPoints(era5Rows(), {
    year: 2023,
    latitude: site.latitude,
    longitude: site.longitude,
    timestampConvention: "interval-end",
    datasetVersion: "ERA5 single levels",
  });

  assert.ok(parsed.dataset);
  assert.equal(parsed.dataset.source, "era5");
  assert.equal(parsed.dataset.records.length, 8760);
  assert.equal(parsed.dataset.timeStandard, "UTC");
  assert.equal(parsed.dataset.records[100].ghiWm2, base.records[100].ghiWm2);
  assert.equal(parsed.dataset.records[100].dniWm2, null);
  assert.equal(parsed.dataset.records[100].dhiWm2, null);
  assert.ok(
    parsed.dataset.warnings.some((warning) => /J\/m²/u.test(warning)),
  );
});

test("validação estrutural bloqueia provedor duplicado, calendário e distância", () => {
  const inputs = sourceInputs(2023);
  const duplicate = [inputs[0], { ...inputs[1], provider: "pvgis" }];
  const distant = [
    inputs[0],
    {
      ...inputs[1],
      dataset: { ...inputs[1].dataset, latitude: site.latitude + 2 },
    },
  ];

  assert.ok(
    validateMultiSourceClimateInputs(duplicate).some(
      (error) => error.code === "duplicate-provider",
    ),
  );
  assert.ok(
    validateMultiSourceClimateInputs(distant, {
      targetLatitude: site.latitude,
      targetLongitude: site.longitude,
      maximumDistanceKm: 50,
    }).some((error) => error.code === "location-mismatch"),
  );
});

test("consenso é ponderado, determinístico e separa dispersão de variabilidade", () => {
  const inputs = sourceInputs(2023);
  inputs[1].weight = 2;
  const first = buildMultiSourceClimateConsensus(inputs, {
    targetLatitude: site.latitude,
    targetLongitude: site.longitude,
  });
  const reordered = buildMultiSourceClimateConsensus([...inputs].reverse(), {
    targetLatitude: site.latitude,
    targetLongitude: site.longitude,
  });

  assert.ok(first.result);
  assert.ok(reordered.result);
  assert.equal(first.result.summary.fingerprint, reordered.result.summary.fingerprint);
  assert.equal(first.result.dataset.checksum, reordered.result.dataset.checksum);
  assert.equal(first.result.dataset.source, "multi-source-consensus");
  assert.equal(first.result.dataset.records[100].dniWm2, null);
  assert.equal(first.result.summary.certificationEligible, false);
  assert.equal(first.result.summary.providers[1].provider, "nsrdb");
  assert.equal(first.result.summary.providers[1].normalizedWeight, 0.5);
  assert.ok(first.result.summary.sourceSpreadPercent > 0);
  assert.ok(
    first.result.summary.recommendedClimateSourceUncertaintyPercent >=
      first.result.summary.sourceSpreadPercent,
  );
});

test("comparação sinaliza uma fonte divergente sem ocultar o consenso", () => {
  const inputs = sourceInputs(2023, 1, true);
  const comparison = compareMultiSourceClimate(inputs);
  const consensus = buildMultiSourceClimateConsensus(inputs);

  assert.ok(comparison.result);
  assert.equal(comparison.result.screeningPassed, false);
  assert.ok(
    comparison.result.comparisons.some(
      (entry) =>
        [entry.leftProvider, entry.rightProvider].includes("era5") &&
        entry.failures.length > 0,
    ),
  );
  assert.ok(consensus.result);
  assert.equal(consensus.result.summary.screeningPassed, false);
  assert.ok(
    consensus.result.warnings.some((warning) => /excedeu os gates/u.test(warning)),
  );
});

test("holdout por provedor treina somente nas demais fontes", () => {
  const built = runMultiSourceProviderHoldout(
    stationDataset(2023),
    sourceInputs(2023),
  );

  assert.deepEqual(built.errors, []);
  assert.ok(built.result);
  assert.equal(built.result.folds.length, 3);
  assert.equal(built.result.status, "passed");
  assert.equal(built.result.certificationEligible, false);
  for (const fold of built.result.folds) {
    assert.ok(!fold.calibrationProviders.includes(fold.validationProvider));
  }
});

test("holdout reprova mudança forte de regime e identifica ERA5 como pior", () => {
  const built = runMultiSourceProviderHoldout(
    stationDataset(2023),
    sourceInputs(2023, 1, true),
  );

  assert.ok(built.result);
  assert.equal(built.result.status, "failed");
  assert.equal(built.result.worstProvider, "era5");
  assert.ok(
    built.result.folds.find((fold) => fold.validationProvider === "era5")
      .failures.length > 0,
  );
});

test(
  "ponte multi-ano preserva consenso no MCP, incerteza e fingerprint do PXX",
  { timeout: 120_000 },
  () => {
    const groups = [
      { year: 2021, sources: sourceInputs(2021, 0.94) },
      { year: 2022, sources: sourceInputs(2022, 1) },
      { year: 2023, sources: sourceInputs(2023, 1.06) },
    ];
    const built = buildMultiSourceLongTermMcp(
      stationDataset(2022),
      groups,
      { completedAt: "2026-08-28T00:00:00.000Z" },
    );

    assert.deepEqual(built.errors, []);
    assert.ok(built.result);
    assert.equal(built.result.consensusYears.length, 3);
    assert.equal(built.result.providerHoldout.status, "passed");
    assert.equal(built.result.certificationEligible, false);
    assert.ok(
      built.result.mcp.adjustedYears.every(
        (dataset) => dataset.multiSourceConsensus?.fingerprint,
      ),
    );
    assert.deepEqual(validateMcpEnergyInput(built.result.mcp), []);

    const economic = withMultiSourceClimateUncertainty(
      DEFAULT_ECONOMIC_CONFIGURATION,
      built.result,
    );
    assert.equal(
      economic.uncertaintyBudget.climateSourcePercent,
      built.result.recommendedClimateSourceUncertaintyPercent,
    );
    assert.equal(
      economic.uncertaintyBudget.interannualVariabilityPercent,
      DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget
        .interannualVariabilityPercent,
    );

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
    const pxx = runMultiSourceMcpEnergyPxxSimulation(
      built.result,
      electrical,
      configuration,
      scene,
      plant,
    );
    assert.deepEqual(pxx.errors, []);
    assert.ok(pxx.result);
    assert.match(pxx.result.evidenceFingerprint, /^multisource-mcp-energy-/u);
    assert.equal(
      pxx.result.multiSourceMcpFingerprint,
      built.result.fingerprint,
    );
    assert.equal(
      pxx.result.climateSourceUncertaintyPercent,
      built.result.recommendedClimateSourceUncertaintyPercent,
    );
    assert.ok(
      pxx.result.warnings.some((warning) => /consenso multi-fonte/u.test(warning)),
    );
  },
);
