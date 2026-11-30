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
  interpolateHorizonElevation,
  normalizeSimulationConfiguration,
  parseHorizonCsv,
  pvsystAzimuthToCompass,
  quadraticOhmicLossKw,
  resolveClimateSite,
  runHourlySimulation,
  simulationInputFingerprint,
} from "../app/simulation.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";

const electricalConfiguration = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 13,
  totalStrings: 10,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);

function configuration(overrides = {}) {
  const defaults = defaultSimulationConfiguration(site.latitude);
  return {
    ...defaults,
    soilingMonthlyPercent: Array.from({ length: 12 }, () => 0),
    mismatchPercent: 0,
    dcWiringLossPercentAtStc: 0,
    availabilityLossPercent: 0,
    horizonProfile: [],
    ...overrides,
  };
}

function loss(result, id) {
  const item = result.losses.find((candidate) => candidate.id === id);
  assert.ok(item, `A perda ${id} deve existir no resultado.`);
  return item;
}

function morningOnly(source) {
  const records = source.records.map((record) =>
    record.hour >= 6 && record.hour < 12
      ? { ...record }
      : { ...record, ghiWm2: 0, dniWm2: 0, dhiWm2: 0 },
  );
  return {
    ...source,
    label: `${source.label} · somente manhã`,
    checksum: "morning-only-v1",
    records,
    annualGhiKwhM2: records.reduce(
      (sum, record) => sum + record.ghiWm2 / 1000,
      0,
    ),
  };
}

test("converte o azimute PVsyst para a convenção de bússola do motor", () => {
  assert.equal(pvsystAzimuthToCompass(0), 0);
  assert.equal(pvsystAzimuthToCompass(-90), 90);
  assert.equal(pvsystAzimuthToCompass(90), 270);
  assert.equal(pvsystAzimuthToCompass(450), 270);
});

test("interpola o horizonte circularmente atravessando o norte", () => {
  const profile = [
    { azimuthDeg: 350, elevationDeg: 10 },
    { azimuthDeg: 10, elevationDeg: 20 },
    { azimuthDeg: 180, elevationDeg: 5 },
  ];

  assert.equal(interpolateHorizonElevation(profile, 350), 10);
  assert.equal(interpolateHorizonElevation(profile, 10), 20);
  assert.ok(Math.abs(interpolateHorizonElevation(profile, 0) - 15) < 1e-12);
  assert.ok(Math.abs(interpolateHorizonElevation(profile, 355) - 12.5) < 1e-12);
  assert.ok(Math.abs(interpolateHorizonElevation(profile, 360) - 15) < 1e-12);
});

test("importa CSV de horizonte PVsyst e bloqueia perfis inválidos", () => {
  const parsed = parseHorizonCsv(
    [
      "# Perfil exportado",
      "azimuth;elevation",
      "-90;12,5",
      "Latitude 25.3°, Longitude 44.1°",
      "0;5,0",
      "90;7,5",
    ].join("\n"),
    { pvsystAzimuth: true },
  );
  const invalid = parseHorizonCsv(
    ["azimuth;elevation", "0;5", "180;90"].join("\n"),
  );

  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.points, [
    { azimuthDeg: 0, elevationDeg: 5 },
    { azimuthDeg: 90, elevationDeg: 12.5 },
    { azimuthDeg: 270, elevationDeg: 7.5 },
  ]);
  assert.ok(parsed.warnings.length >= 1);
  assert.equal(invalid.points, null);
  assert.ok(invalid.errors.length >= 1);

  const empty = parseHorizonCsv("azimuth;elevation\nLatitude -22.7°");
  assert.equal(empty.points, null);
  assert.ok(empty.errors.some((error) => /não contém pontos/.test(error)));
});

test("migra soilingPercent e wiringPercent legados para o schema atual", () => {
  const normalized = normalizeSimulationConfiguration(
    { soilingPercent: 3.25, wiringPercent: 1.75 },
    site.latitude,
  );

  assert.equal(normalized.schemaVersion, 6);
  assert.equal(normalized.transposition.model, "isotropic");
  assert.deepEqual(
    normalized.soilingMonthlyPercent,
    Array.from({ length: 12 }, () => 3.25),
  );
  assert.equal(normalized.dcWiringLossPercentAtStc, 1.75);
  assert.equal(normalized.soilingPercent, undefined);
  assert.equal(normalized.wiringPercent, undefined);
});

test("calcula perdas ôhmicas com dependência quadrática da carga", () => {
  assert.ok(Math.abs(quadraticOhmicLossKw(30, 60, 2) - 0.3) < 1e-12);
  assert.ok(Math.abs(quadraticOhmicLossKw(60, 60, 2) - 1.2) < 1e-12);
  assert.ok(Math.abs(quadraticOhmicLossKw(120, 60, 2) - 4.8) < 1e-12);
  assert.equal(quadraticOhmicLossKw(0, 60, 2), 0);
  assert.equal(quadraticOhmicLossKw(30, 0, 2), 0);
  assert.equal(quadraticOhmicLossKw(30, 60, 0), 0);
});

test("a seção física do cabo substitui a perda manual mesmo sem sombras", () => {
  const scene = createDefaultNearShadingScene(
    electricalConfiguration,
    20,
    0,
  );
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({
      dcWiringLossPercentAtStc: 99,
      dcCableCrossSectionSqMm: 4,
    }),
    scene,
  );

  assert.equal(scene.enabled, false);
  assert.ok(result.configuration.dcWiringLossPercentAtStc > 0);
  assert.ok(result.configuration.dcWiringLossPercentAtStc < 99);
});

test("horizonte plano não altera fingerprint nem energia", () => {
  const empty = configuration();
  const flat = configuration({
    horizonProfile: [
      { azimuthDeg: 0, elevationDeg: 0 },
      { azimuthDeg: 90, elevationDeg: 0 },
      { azimuthDeg: 180, elevationDeg: 0 },
      { azimuthDeg: 270, elevationDeg: 0 },
    ],
  });
  const emptyResult = runHourlySimulation(
    dataset,
    electricalConfiguration,
    empty,
  );
  const flatResult = runHourlySimulation(
    dataset,
    electricalConfiguration,
    flat,
  );

  assert.equal(
    simulationInputFingerprint(dataset, electricalConfiguration, empty),
    simulationInputFingerprint(dataset, electricalConfiguration, flat),
  );
  assert.ok(
    Math.abs(emptyResult.annualEnergyKwh - flatResult.annualEnergyKwh) < 1e-9,
  );
  assert.equal(flatResult.horizonBlockedHours, 0);
});

test("horizonte a leste reduz a produção de uma série concentrada na manhã", () => {
  const morningDataset = morningOnly(dataset);
  const eastProfile = [
    { azimuthDeg: 0, elevationDeg: 0 },
    { azimuthDeg: 30, elevationDeg: 75 },
    { azimuthDeg: 60, elevationDeg: 75 },
    { azimuthDeg: 90, elevationDeg: 75 },
    { azimuthDeg: 120, elevationDeg: 75 },
    { azimuthDeg: 150, elevationDeg: 75 },
    { azimuthDeg: 180, elevationDeg: 0 },
    { azimuthDeg: 210, elevationDeg: 0 },
    { azimuthDeg: 240, elevationDeg: 0 },
    { azimuthDeg: 270, elevationDeg: 0 },
    { azimuthDeg: 300, elevationDeg: 0 },
    { azimuthDeg: 330, elevationDeg: 0 },
  ];
  const westProfile = eastProfile.map((point) => ({
    azimuthDeg: (360 - point.azimuthDeg) % 360,
    elevationDeg: point.elevationDeg,
  }));
  const east = runHourlySimulation(
    morningDataset,
    electricalConfiguration,
    configuration({ horizonProfile: eastProfile }),
  );
  const west = runHourlySimulation(
    morningDataset,
    electricalConfiguration,
    configuration({ horizonProfile: westProfile }),
  );

  assert.ok(east.horizonBlockedHours > west.horizonBlockedHours);
  assert.ok(east.annualEnergyKwh < west.annualEnergyKwh);
  assert.ok(loss(east, "horizon").energyKwh > loss(west, "horizon").energyKwh);
});

test("aplica a sujidade somente ao mês configurado", () => {
  const clean = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration(),
  );
  const januarySoiling = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({
      soilingMonthlyPercent: [20, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    }),
  );

  assert.ok(januarySoiling.monthly[0].energyKwh < clean.monthly[0].energyKwh);
  for (let month = 1; month < 12; month += 1) {
    assert.ok(
      Math.abs(
        januarySoiling.monthly[month].energyKwh - clean.monthly[month].energyKwh,
      ) < 1e-9,
    );
  }
  assert.ok(loss(januarySoiling, "soiling").energyKwh > 0);
});

test("qualidade negativa do módulo aparece como ganho", () => {
  const neutral = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({ moduleQualityLossPercent: 0 }),
  );
  const positiveTolerance = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({ moduleQualityLossPercent: -2 }),
  );
  const quality = loss(positiveTolerance, "module-quality");

  assert.equal(quality.kind, "gain");
  assert.ok(quality.energyKwh > 0);
  assert.ok(positiveTolerance.annualEnergyKwh > neutral.annualEnergyKwh);
});

test("simulação declara a recomendação de qualidade proveniente do PAN", () => {
  const moduleSpec = {
    ...findModule("pvbr-topcon-580"),
    nominalPowerToleranceLowPercent: 0,
    nominalPowerToleranceHighPercent: 3,
    source: {
      kind: "pan",
      fileName: "positive-sorting.pan",
      checksum: "pan-positive-sorting",
    },
  };
  const electrical = withEquipmentSnapshots(
    electricalConfiguration,
    moduleSpec,
    findInverter("pvbr-string-60"),
  );
  const result = runHourlySimulation(
    dataset,
    electrical,
    configuration({ moduleQualityLossPercent: -0.75 }),
  );

  assert.ok(
    result.warnings.some(
      (warning) =>
        warning.includes("tolerância PAN sugere ganho de 0.75%") &&
        warning.includes("-0.75% como perda assinada"),
    ),
  );
});

test("aplica IAM também à contribuição de albedo", () => {
  const albedoOnlyDataset = {
    ...dataset,
    checksum: "albedo-only-v1",
    records: dataset.records.map((record) => ({
      ...record,
      dniWm2: 0,
      dhiWm2: 0,
    })),
  };
  const withoutIam = runHourlySimulation(
    albedoOnlyDataset,
    electricalConfiguration,
    configuration({ tiltDeg: 60, albedo: 0.8, iamB0: 0 }),
  );
  const withIam = runHourlySimulation(
    albedoOnlyDataset,
    electricalConfiguration,
    configuration({ tiltDeg: 60, albedo: 0.8, iamB0: 0.2 }),
  );

  assert.ok(
    withIam.annualEffectivePoaKwhM2 < withoutIam.annualEffectivePoaKwhM2,
  );
  assert.ok(withIam.annualEnergyKwh < withoutIam.annualEnergyKwh);
  assert.ok(loss(withIam, "iam").energyKwh > 0);
});

test("limite da rede restringe o pico e contabiliza o corte", () => {
  const unrestricted = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration(),
  );
  const limited = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({ gridPowerLimitKw: 20 }),
  );

  assert.ok(limited.peakAcPowerKw <= 20 + 1e-12);
  assert.ok(limited.annualEnergyKwh < unrestricted.annualEnergyKwh);
  assert.equal(loss(limited, "grid-limit").kind, "loss");
  assert.ok(loss(limited, "grid-limit").energyKwh > 0);
});

test("transformador conectado e auxiliares noturnos geram importação", () => {
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration({
      transformerIronLossKw: 0.2,
      transformerCopperLossPercentAtNominal: 1,
      transformerDisconnectAtNight: false,
      auxiliaryDayPowerKw: 0.1,
      auxiliaryProportionalPercent: 0.5,
      auxiliaryNightPowerKw: 0.1,
    }),
  );

  assert.ok(result.annualGridImportKwh > 0);
  assert.ok(result.annualNetGridEnergyKwh < result.annualExportEnergyKwh);
  assert.ok(
    Math.abs(result.annualEnergyKwh - result.annualPvGenerationKwh) < 1e-9,
  );
  assert.ok(
    Math.abs(
      result.specificYieldKwhKwp * 75.4 -
        result.annualPvGenerationKwh,
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(
      result.monthly.reduce((sum, month) => sum + month.energyKwh, 0) -
        result.annualPvGenerationKwh,
    ) < 1e-6,
  );
  assert.ok(loss(result, "transformer-iron").energyKwh > 0);
  assert.ok(loss(result, "transformer-copper").energyKwh > 0);
  assert.ok(loss(result, "auxiliaries").energyKwh > 0);
  assert.ok(result.monthly.some((month) => month.gridImportKwh > 0));
});

test("fecha o balanço de energia e inclui premissas avançadas no fingerprint", () => {
  const base = configuration();
  const advanced = configuration({
    soilingMonthlyPercent: [1, 2, 3, 4, 5, 6, 6, 5, 4, 3, 2, 1],
    moduleQualityLossPercent: -1,
    lidLossPercent: 0.8,
    letidLossPercent: 0.4,
    mismatchPercent: 1.5,
    dcWiringLossPercentAtStc: 1,
    acWiringLossPercentAtNominal: 0.5,
    transformerIronLossKw: 0.1,
    transformerCopperLossPercentAtNominal: 0.7,
    transformerDisconnectAtNight: false,
    auxiliaryDayPowerKw: 0.05,
    auxiliaryProportionalPercent: 0.2,
    auxiliaryNightPowerKw: 0.02,
    availabilityLossPercent: 0.3,
    gridPowerLimitKw: 45,
    horizonProfile: [
      { azimuthDeg: 0, elevationDeg: 3 },
      { azimuthDeg: 90, elevationDeg: 8 },
      { azimuthDeg: 180, elevationDeg: 2 },
      { azimuthDeg: 270, elevationDeg: 4 },
    ],
  });
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    advanced,
  );
  const baseFingerprint = simulationInputFingerprint(
    dataset,
    electricalConfiguration,
    base,
  );
  const advancedFingerprint = simulationInputFingerprint(
    dataset,
    electricalConfiguration,
    advanced,
  );

  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
  assert.notEqual(advancedFingerprint, baseFingerprint);
  assert.equal(result.inputFingerprint, advancedFingerprint);
});
