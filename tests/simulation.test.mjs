import assert from "node:assert/strict";
import test from "node:test";

import {
  OPERATING_POINT_MODEL_VERSION,
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";

import {
  SIMULATION_MODEL_VERSION,
  applyBeamOnlySpectralModifier,
  calculateSolarPosition,
  calculatePumpOperatingPoint,
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  isResolvedClimateSite,
  parseWeatherCsv,
  resolveClimateSite,
  runHourlySimulation,
  simulationInputFingerprint,
  validateSimulationConfiguration,
} from "../app/simulation.ts";
import {
  BIFACIAL_MODEL_VERSION,
  TRACKER_MODEL_VERSION,
  createDefaultPlantConfiguration,
  normalizePlantConfiguration,
} from "../app/plant.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";
import { TRANSPOSITION_MODEL_VERSION } from "../app/transposition.ts";

test("correção espectral altera somente a componente beam frontal", () => {
  assert.equal(applyBeamOnlySpectralModifier(1000, 600, 0.9), 940);
  assert.equal(applyBeamOnlySpectralModifier(1000, 600, 1.1), 1060);
  assert.equal(applyBeamOnlySpectralModifier(400, 0, 0.5), 400);
  assert.equal(applyBeamOnlySpectralModifier(80, 100, 0.9), 70);
});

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

function createTwoFieldPlant() {
  const aggregateElectrical = {
    ...electricalConfiguration,
    inverterCount: 2,
  };
  const fieldElectrical = {
    ...electricalConfiguration,
    totalStrings: 5,
    inverterCount: 1,
  };
  const fixed = createDefaultPlantConfiguration(
    fieldElectrical,
    22,
    0,
    0.2,
  ).subarrays[0];
  return {
    aggregateElectrical,
    plant: normalizePlantConfiguration(
      {
        schemaVersion: 3,
        subarrays: [
          {
            ...fixed,
            id: "fixo-norte",
            label: "Fixo norte",
          },
          {
            ...fixed,
            id: "tracker-bifacial",
            label: "Tracker bifacial",
            electrical: {
              ...fieldElectrical,
              moduleId: "pvbr-bifacial-705",
            },
            orientation: {
              kind: "single-axis",
              axisTiltDeg: 0,
              axisAzimuthDeg: 0,
              minRotationDeg: -55,
              maxRotationDeg: 55,
              backtracking: true,
              crossAxisTiltDeg: 0,
              rows: {
                collectorWidthM: 2.384,
                pitchM: 5.96,
                centerHeightM: 1.8,
                rowCount: 5,
              },
            },
            bifacial: {
              ...fixed.bifacial,
              enabled: true,
              bifacialityFactor: 0.8,
              groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.32),
              structureShadingPercent: 5,
              rearMismatchPercent: 10,
            },
          },
        ],
      },
      aggregateElectrical,
    ),
  };
}

function createFixedBifacialPlant({
  pitchM = 6,
  tiltDeg = 25,
  azimuthDeg = 0,
  albedo = 0.3,
} = {}) {
  const base = createDefaultPlantConfiguration(
    electricalConfiguration,
    tiltDeg,
    azimuthDeg,
    albedo,
  ).subarrays[0];
  const collectorWidthM = 2.384;
  return normalizePlantConfiguration(
    {
      schemaVersion: 3,
      subarrays: [
        {
          ...base,
          id: "fixo-bifacial",
          label: "Fixo bifacial",
          electrical: {
            ...electricalConfiguration,
            moduleId: "pvbr-bifacial-705",
          },
          orientation: {
            kind: "fixed",
            tiltDeg,
            azimuthDeg,
            rows: {
              collectorWidthM,
              pitchM,
              centerHeightM:
                0.8 +
                (collectorWidthM * Math.sin((tiltDeg * Math.PI) / 180)) / 2,
              rowCount: 10,
            },
          },
          bifacial: {
            ...base.bifacial,
            enabled: true,
            bifacialityFactor: 0.8,
            groundAlbedoMonthly: Array.from({ length: 12 }, () => albedo),
            structureShadingPercent: 5,
            rearMismatchPercent: 10,
          },
        },
      ],
    },
    electricalConfiguration,
    tiltDeg,
    azimuthDeg,
    albedo,
  );
}

function singleDiffuseHourDataset(dataset) {
  const activeIndex = 171 * 24 + 11;
  return {
    ...dataset,
    checksum: `${dataset.checksum}-single-diffuse-hour`,
    annualGhiKwhM2: 0.24,
    records: dataset.records.map((record, index) => ({
      ...record,
      ghiWm2: index === activeIndex ? 240 : 0,
      dniWm2: 0,
      dhiWm2: index === activeIndex ? 240 : 0,
    })),
  };
}

test("reproduz o caso de posição solar das equações NOAA", () => {
  const position = calculateSolarPosition(79, 12, -23.5505, -46.6333, -3);

  assert.ok(Math.abs(position.zenithDeg - 23.363229) < 0.00001);
  assert.ok(Math.abs(position.azimuthDeg - 9.299649) < 0.00001);
});

test("gera um cenário climático demonstrativo completo", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);

  assert.equal(dataset.records.length, 8760);
  assert.ok(Math.abs(dataset.annualGhiKwhM2 - 1840) < 0.01);
  assert.ok(Math.abs(dataset.meanTemperatureC - 22.4) < 0.01);
  assert.ok(dataset.records.every((record) => record.ghiWm2 >= 0));
});

test("processa 8.760 horas e fecha os balanços mensal e anual", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    defaultSimulationConfiguration(site.latitude),
  );
  const monthlyEnergy = result.monthly.reduce(
    (sum, month) => sum + month.energyKwh,
    0,
  );

  assert.ok(Math.abs(monthlyEnergy - result.annualEnergyKwh) < 0.0001);
  assert.ok(result.annualEnergyMwh > 100);
  assert.ok(result.specificYieldKwhKwp > 1000);
  assert.ok(result.performanceRatioPercent > 70);
  assert.ok(result.performanceRatioPercent < 100);
  assert.ok(result.peakAcPowerKw <= 60);
  assert.equal(result.plantConfiguration.schemaVersion, 4);
  assert.equal(result.subarrays.length, 1);
  assert.equal(result.subarrays[0].orientationKind, "fixed");
  assert.equal(result.trackerModelVersion, null);
  assert.equal(result.bifacialModelVersion, null);
  assert.equal(result.annualRearPoaKwhM2, 0);
  assert.equal(result.annualBifacialContributionKwhM2, 0);
  assert.equal(result.annualBifacialDcGainKwh, 0);
  assert.ok(
    result.losses.every(
      (loss) =>
        Number.isFinite(loss.energyKwh) &&
        loss.energyKwh >= 0 &&
        Number.isFinite(loss.percentOfReference),
    ),
  );
});

test("processa 17.520 intervalos de 30 minutos sem duplicar energia, carga ou horas", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const hourly = generateDemonstrationClimate(site);
  const halfHourly = {
    ...hourly,
    checksum: `${hourly.checksum}-30min-zero`,
    intervalMinutes: 30,
    annualGhiKwhM2: 0,
    records: hourly.records.flatMap((record) => [
      { ...record, hour: record.hour - 0.25, ghiWm2: 0, dniWm2: 0, dhiWm2: 0 },
      { ...record, hour: record.hour + 0.25, ghiWm2: 0, dniWm2: 0, dhiWm2: 0 },
    ]),
  };
  const result = runHourlySimulation(
    halfHourly,
    electricalConfiguration,
    {
      ...defaultSimulationConfiguration(site.latitude),
      consumptionProfile: {
        kind: "constant",
        monthlyKwh: Array.from({ length: 12 }).map(() => 120),
      },
    },
  );

  assert.equal(result.recordCount, 17_520);
  assert.equal(result.intervalMinutes, 30);
  assert.ok(Math.abs(result.annualConsumptionKwh - 1440) < 1e-6);
  assert.ok(Math.abs(result.annualGridImportKwh - 1440) < 1e-6);
  assert.equal(result.annualEnergyKwh, 0);
});

test("integra isotrópico, Hay-Davies e Perez ao motor e ao fingerprint", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const baseDataset = generateDemonstrationClimate(site);
  const activeIndex = 171 * 24 + 11;
  const dataset = {
    ...baseDataset,
    checksum: `${baseDataset.checksum}-transposition-hour`,
    records: baseDataset.records.map((record, index) => ({
      ...record,
      ghiWm2: index === activeIndex ? 760 : 0,
      dniWm2: index === activeIndex ? 680 : 0,
      dhiWm2: index === activeIndex ? 110 : 0,
    })),
  };
  const baseConfiguration = defaultSimulationConfiguration(site.latitude);
  const models = ["isotropic", "hay-davies", "perez-ineichen"];
  const results = models.map((model) =>
    runHourlySimulation(dataset, electricalConfiguration, {
      ...baseConfiguration,
      transposition: { schemaVersion: 1, model },
    }),
  );

  assert.deepEqual(
    results.map((result) => result.configuration.transposition.model),
    models,
  );
  assert.equal(new Set(results.map((result) => result.inputFingerprint)).size, 3);
  assert.equal(
    new Set(results.map((result) => result.annualPoaKwhM2.toFixed(8))).size,
    3,
  );
  assert.ok(results.every((result) => Math.abs(result.energyBalanceResidualKwh) < 1e-6));
});

test("importa CSV brasileiro com vírgula decimal e estima DNI/DHI", () => {
  const site = resolveClimateSite("Guarulhos", "SP");
  const rows = Array.from({ length: 8760 }, (_, index) => {
    const hour = index % 24;
    const ghi = hour >= 7 && hour < 17 ? "500,5" : "0,0";
    return `${ghi};25,5;2,0`;
  });
  const parsed = parseWeatherCsv(
    ["ghi;temp_air;wind_speed", ...rows].join("\n"),
    "serie-teste.csv",
    site,
  );

  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.dataset?.records.length, 8760);
  assert.ok(
    parsed.warnings.some((warning) => warning.includes("modelo Erbs")),
  );
  assert.ok(
    parsed.warnings.some((warning) => warning.includes("Timestamp ausente")),
  );
});

test("rejeita CSV incompleto e premissas fora da faixa", () => {
  const site = resolveClimateSite("Petrolina", "PE");
  const rows = Array.from({ length: 8759 }, () => "500;28;2");
  const parsed = parseWeatherCsv(
    ["ghi;temp_air;wind_speed", ...rows].join("\n"),
    "incompleto.csv",
    site,
  );
  const validations = validateSimulationConfiguration({
    ...defaultSimulationConfiguration(site.latitude),
    tiltDeg: 95,
    soilingPercent: -1,
  });
  const invalidCableSection = validateSimulationConfiguration({
    ...defaultSimulationConfiguration(site.latitude),
    dcCableCrossSectionSqMm: 0,
  });
  const nonNumericCableSection = validateSimulationConfiguration({
    ...defaultSimulationConfiguration(site.latitude),
    dcCableCrossSectionSqMm: Number.NaN,
  });

  assert.equal(parsed.dataset, null);
  assert.ok(parsed.errors.some((error) => error.includes("8.760")));
  assert.ok(validations.some((validation) => validation.id === "tilt"));
  assert.ok(
    validations.some((validation) => validation.id === "loss-range"),
  );
  assert.ok(
    invalidCableSection.some(
      (validation) => validation.id === "dc-cable-section",
    ),
  );
  assert.ok(
    nonNumericCableSection.some(
      (validation) => validation.id === "finite-values",
    ),
  );
});

test("distingue conteúdos climáticos com o mesmo nome e GHI anual", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const makeRows = (startHour) =>
    Array.from({ length: 8760 }, (_, index) => {
      const hour = index % 24;
      return `${hour >= startHour && hour < startHour + 6 ? 500 : 0};24;2`;
    });
  const first = parseWeatherCsv(
    ["ghi;temp_air;wind_speed", ...makeRows(9)].join("\n"),
    "mesmo-nome.csv",
    site,
  ).dataset;
  const second = parseWeatherCsv(
    ["ghi;temp_air;wind_speed", ...makeRows(10)].join("\n"),
    "mesmo-nome.csv",
    site,
  ).dataset;

  assert.ok(first && second);
  assert.equal(first.annualGhiKwhM2, second.annualGhiKwhM2);
  assert.notEqual(first.checksum, second.checksum);
  assert.notEqual(
    simulationInputFingerprint(
      first,
      electricalConfiguration,
      defaultSimulationConfiguration(site.latitude),
    ),
    simulationInputFingerprint(
      second,
      electricalConfiguration,
      defaultSimulationConfiguration(site.latitude),
    ),
  );
});

test("rejeita lacunas temporais e componentes de irradiância absurdos", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const timestampRows = Array.from({ length: 8760 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 0, 1, index));
    if (index === 8759) date.setUTCHours(date.getUTCHours() - 1);
    return `${date.toISOString().slice(0, 13)}:00;0;20;1`;
  });
  const temporal = parseWeatherCsv(
    ["timestamp;ghi;temp_air;wind_speed", ...timestampRows].join("\n"),
    "lacuna.csv",
    site,
  );
  const irradianceRows = Array.from({ length: 8760 }, (_, index) => {
    const hour = index % 24;
    const daylight = hour >= 8 && hour < 17;
    const dni = index === 8 ? 9999 : 0;
    return `${daylight ? 500 : 0};${dni};${daylight ? 500 : 0};24;2`;
  });
  const irradiance = parseWeatherCsv(
    ["ghi;dni;dhi;temp_air;wind_speed", ...irradianceRows].join("\n"),
    "irradiancia.csv",
    site,
  );

  assert.equal(temporal.dataset, null);
  assert.ok(
    temporal.errors.some(
      (error) =>
        error.includes("passo irregular") ||
        error.includes("fora de ordem") ||
        error.includes("duplicado"),
    ),
  );
  assert.equal(irradiance.dataset, null);
  assert.ok(irradiance.errors.some((error) => error.includes("DNI ou DHI")));
});

test("preserva o ano civil declarado no timestamp do CSV", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const rows = Array.from({ length: 8760 }, (_, index) => {
    const date = new Date(Date.UTC(2025, 0, 1, index));
    return `${date.toISOString().slice(0, 13)}:00;0;20;1`;
  });
  const parsed = parseWeatherCsv(
    ["timestamp;ghi;temp_air;wind_speed", ...rows].join("\n"),
    "ano-2025.csv",
    site,
  );

  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.dataset?.year, 2025);
});

test("não resolve silenciosamente uma cidade fora da base de referência", () => {
  assert.equal(
    isResolvedClimateSite(resolveClimateSite("Cidade não cadastrada", "SP")),
    false,
  );
});

test("fingerprint v15 incorpora passo, snapshots, revisões, modelos e controles de rede", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const moduleSpec = {
    ...findModule("pvbr-topcon-580"),
    id: "pan-fingerprint",
    source: { kind: "pan", revisionId: "pan-r1", checksum: "pan-sha" },
  };
  const inverter = {
    ...findInverter("pvbr-string-60"),
    id: "ond-fingerprint",
    source: { kind: "ond", revisionId: "ond-r1", checksum: "ond-sha" },
    efficiencyCurve: [
      { inputPowerFraction: 0.05, efficiencyPercent: 90 },
      { inputPowerFraction: 1, efficiencyPercent: 98 },
    ],
  };
  const configuration = withEquipmentSnapshots(
    electricalConfiguration,
    moduleSpec,
    inverter,
  );
  const fingerprint = simulationInputFingerprint(
    dataset,
    configuration,
    defaultSimulationConfiguration(site.latitude),
  );
  const input = JSON.parse(fingerprint);

  assert.equal(input.schemaVersion, 15);
  assert.equal(input.climate.intervalMinutes, 60);
  assert.equal(input.model, SIMULATION_MODEL_VERSION);
  assert.equal(input.configuration.transposition.model, "perez-ineichen");
  assert.equal(input.module.id, moduleSpec.id);
  assert.equal(input.inverter.id, inverter.id);
  assert.equal(input.equipment.moduleRevisionId, "pan-r1");
  assert.equal(input.equipment.inverterRevisionId, "ond-r1");
  assert.equal(input.equipment.modulePowerModel, "linear-gamma");
  assert.equal(input.equipment.inverterPowerModel, "efficiency-curve");
  assert.deepEqual(input.electricalConfiguration.moduleSnapshot, moduleSpec);
  assert.equal(input.plantConfiguration.schemaVersion, 4);
  assert.equal(input.plantConfiguration.subarrays.length, 1);

  const reorderedModule = Object.fromEntries(
    Object.entries(moduleSpec).reverse(),
  );
  assert.equal(
    fingerprint,
    simulationInputFingerprint(
      dataset,
      withEquipmentSnapshots(
        electricalConfiguration,
        reorderedModule,
        inverter,
      ),
      defaultSimulationConfiguration(site.latitude),
    ),
  );

  const changed = withEquipmentSnapshots(
    configuration,
    {
      ...moduleSpec,
      gammaPmaxPercentC: moduleSpec.gammaPmaxPercentC - 0.01,
    },
    inverter,
  );
  assert.notEqual(
    fingerprint,
    simulationInputFingerprint(
      dataset,
      changed,
      defaultSimulationConfiguration(site.latitude),
    ),
  );
});

test("fingerprint v15 inclui a planta e as posições de todos os campos na cena", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const { aggregateElectrical, plant } = createTwoFieldPlant();
  const firstScene = createDefaultNearShadingScene(
    aggregateElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  const movedUnusedScene = {
    ...firstScene,
    enabled: true,
    pvField: {
      ...firstScene.pvField,
      originEastM: 125,
      rowPitchM: firstScene.pvField.rowPitchM + 1,
    },
  };
  const fingerprint = simulationInputFingerprint(
    dataset,
    aggregateElectrical,
    configuration,
    firstScene,
    plant,
  );

  assert.notEqual(
    fingerprint,
    simulationInputFingerprint(
      dataset,
      aggregateElectrical,
      configuration,
      movedUnusedScene,
      plant,
    ),
  );
  assert.notEqual(
    fingerprint,
    simulationInputFingerprint(
      dataset,
      aggregateElectrical,
      configuration,
      firstScene,
      {
        ...plant,
        subarrays: plant.subarrays.map((field, index) =>
          index === 0 && field.orientation.kind === "fixed"
            ? {
                ...field,
                orientation: {
                  ...field.orientation,
                  tiltDeg: field.orientation.tiltDeg + 1,
                },
              }
            : field,
        ),
      },
    ),
  );
});

test("a escolha da transposição altera fingerprint e energia dos três modelos", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const base = defaultSimulationConfiguration(site.latitude);
  const withModel = (model) => ({
    ...base,
    transposition: { ...base.transposition, model },
  });
  const run = (model) => {
    const configuration = withModel(model);
    return {
      fingerprint: simulationInputFingerprint(
        dataset,
        electricalConfiguration,
        configuration,
      ),
      energyMwh: runHourlySimulation(
        dataset,
        electricalConfiguration,
        configuration,
      ).annualEnergyMwh,
    };
  };

  const isotropic = run("isotropic");
  const hayDavies = run("hay-davies");
  const perez = run("perez-ineichen");
  const fingerprints = new Set([
    isotropic.fingerprint,
    hayDavies.fingerprint,
    perez.fingerprint,
  ]);

  // Critério de aceite da fase 10: a escolha entra no fingerprint.
  assert.equal(fingerprints.size, 3);
  assert.equal(
    isotropic.fingerprint,
    simulationInputFingerprint(
      dataset,
      electricalConfiguration,
      withModel("isotropic"),
    ),
  );

  // Os modelos anisotrópicos concentram difusa em torno do sol, então o plano
  // inclinado recebe mais irradiância que a hipótese isotrópica.
  assert.ok(isotropic.energyMwh < hayDavies.energyMwh);
  assert.ok(hayDavies.energyMwh < perez.energyMwh);
});

test("simula campos independentes, tracker e bifacial antes das perdas comuns", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const { aggregateElectrical, plant } = createTwoFieldPlant();
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    availabilityLossPercent: 0,
    transformerIronLossKw: 0.25,
    transformerDisconnectAtNight: false,
  };
  const result = runHourlySimulation(
    dataset,
    aggregateElectrical,
    configuration,
    undefined,
    plant,
  );
  const availability = result.losses.find(
    (loss) => loss.id === "availability",
  );
  const transformerIron = result.losses.find(
    (loss) => loss.id === "transformer-iron",
  );
  const bifacialGain = result.losses.find(
    (loss) => loss.id === "bifacial-gain",
  );
  const tracker = result.subarrays.find(
    (subarray) => subarray.id === "tracker-bifacial",
  );
  const prePlantAcEnergy = result.subarrays.reduce(
    (sum, subarray) => sum + subarray.annualAcEnergyBeforePlantLossesKwh,
    0,
  );
  const weightedRearPoa = result.subarrays.reduce(
    (sum, subarray) =>
      sum +
      subarray.annualRearPoaKwhM2 *
        (subarray.dcPowerKw /
          result.subarrays.reduce(
            (power, field) => power + field.dcPowerKw,
            0,
          )),
    0,
  );

  assert.equal(result.subarrays.length, 2);
  assert.equal(
    result.plantConfiguration.subarrays[1].electrical.moduleSnapshot?.id,
    "pvbr-bifacial-705",
  );
  assert.equal(
    result.plantConfiguration.subarrays[1].electrical.inverterSnapshot?.id,
    "pvbr-string-60",
  );
  assert.equal(result.trackerModelVersion, TRACKER_MODEL_VERSION);
  assert.equal(result.bifacialModelVersion, BIFACIAL_MODEL_VERSION);
  assert.ok(tracker);
  assert.equal(tracker.orientationKind, "single-axis");
  assert.ok(tracker.minimumTrackerRotationDeg >= -55);
  assert.ok(tracker.maximumTrackerRotationDeg <= 55);
  assert.ok(tracker.minimumTrackerRotationDeg < 0);
  assert.ok(tracker.maximumTrackerRotationDeg > 0);
  assert.ok(tracker.annualRearPoaKwhM2 > 0);
  assert.ok(tracker.annualBifacialContributionKwhM2 > 0);
  assert.ok(tracker.annualBifacialDcGainKwh > 0);
  assert.ok(availability);
  assert.ok(Math.abs(availability.inputEnergyKwh - prePlantAcEnergy) < 1e-6);
  assert.ok(transformerIron);
  assert.ok(Math.abs(transformerIron.energyKwh - 0.25 * 8760) < 1e-6);
  assert.ok(bifacialGain);
  assert.equal(bifacialGain.kind, "gain");
  assert.ok(bifacialGain.energyKwh > 0);
  assert.ok(Math.abs(result.annualRearPoaKwhM2 - weightedRearPoa) < 1e-6);
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
  assert.equal(result.sceneConfiguration.pvFields.length, 2);
  assert.ok(
    result.warnings.every(
      (warning) => !warning.includes("não é aplicada em plantas com múltiplos campos"),
    ),
  );
});

test("simula tracker de dois eixos com curso mecânico e stow anual", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const base = createDefaultPlantConfiguration(electricalConfiguration);
  const plant = normalizePlantConfiguration({
    schemaVersion: 4,
    subarrays: [{
      ...base.subarrays[0],
      orientation: {
        kind: "dual-axis",
        minTiltDeg: 5,
        maxTiltDeg: 70,
        minAzimuthDeg: 45,
        maxAzimuthDeg: 315,
        nightStowTiltDeg: 10,
        nightStowAzimuthDeg: 180,
        windStowTiltDeg: 5,
        windStowAzimuthDeg: 180,
        windStowSpeedMs: 40,
        rows: { ...base.subarrays[0].orientation.rows, pitchM: 7 },
      },
    }],
  }, electricalConfiguration);
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    defaultSimulationConfiguration(site.latitude),
    undefined,
    plant,
  );
  assert.equal(result.trackerModelVersion, TRACKER_MODEL_VERSION);
  assert.equal(result.subarrays[0].orientationKind, "dual-axis");
  assert.ok(result.subarrays[0].minimumTrackerRotationDeg >= 5);
  assert.ok(result.subarrays[0].maximumTrackerRotationDeg <= 70);
  assert.ok(result.subarrays[0].trackerNightStowHours > 3000);
  assert.ok(result.annualEnergyKwh > 0);
});

test("campo fixo bifacial usa infinite-sheds nas duas faces e responde ao pitch", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    tiltDeg: 25,
    albedo: 0.3,
    availabilityLossPercent: 0,
  };
  const narrowPlant = createFixedBifacialPlant({ pitchM: 4 });
  const widePlant = createFixedBifacialPlant({ pitchM: 8 });
  const baseScene = createDefaultNearShadingScene(
    electricalConfiguration,
    25,
    0,
  );
  const retainedScene = {
    ...baseScene,
    enabled: false,
    electricalEffectPercent: 100,
    obstacles: [
      {
        id: "muro-preservado",
        name: "Muro preservado",
        kind: "wall",
        xM: 5,
        yM: 2,
        heightM: 4,
        widthM: 12,
        depthM: 0.2,
        rotationDeg: 0,
      },
    ],
  };
  const narrow = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
    retainedScene,
    narrowPlant,
  );
  const wide = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
    retainedScene,
    widePlant,
  );
  const narrowField = narrow.subarrays[0];
  const wideField = wide.subarrays[0];
  const narrowElectricalShading = narrow.losses.find(
    (loss) => loss.id === "near-shading-electrical",
  );

  assert.equal(narrow.bifacialModelVersion, BIFACIAL_MODEL_VERSION);
  assert.ok(wideField.annualFrontPoaKwhM2 > narrowField.annualFrontPoaKwhM2);
  assert.ok(wideField.annualRearPoaKwhM2 > narrowField.annualRearPoaKwhM2);
  assert.ok(
    wideField.annualBifacialDcGainKwh >
      narrowField.annualBifacialDcGainKwh,
  );
  assert.ok((narrowElectricalShading?.energyKwh ?? 0) > 0);
  assert.ok(narrowField.annualBifacialDcGainKwh > 0);
  assert.equal(narrow.sceneConfiguration.obstacles.length, 1);
  assert.ok(
    narrow.warnings.some((warning) => warning.includes("irradiância traseira")),
  );
  const withObstacle = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
    { ...retainedScene, enabled: true },
    narrowPlant,
  );
  assert.ok(withObstacle.annualEnergyKwh < narrow.annualEnergyKwh);
  assert.ok(Math.abs(withObstacle.energyBalanceResidualKwh) < 1e-6);
});

test("horizonte difuso distingue frente, traseira e iluminação do solo", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = singleDiffuseHourDataset(
    generateDemonstrationClimate(site),
  );
  const northBlocked = [
    [0, 60],
    [45, 60],
    [90, 60],
    [135, 0],
    [180, 0],
    [225, 0],
    [270, 60],
    [315, 60],
  ].map(([azimuthDeg, elevationDeg]) => ({ azimuthDeg, elevationDeg }));
  const southBlocked = northBlocked
    .map((point) => ({
      azimuthDeg: (point.azimuthDeg + 180) % 360,
      elevationDeg: point.elevationDeg,
    }))
    .sort((left, right) => left.azimuthDeg - right.azimuthDeg);
  const uniformHigh = Array.from({ length: 8 }, (_, index) => ({
    azimuthDeg: index * 45,
    elevationDeg: 60,
  }));
  const verticalZeroAlbedo = createFixedBifacialPlant({
    pitchM: 8,
    tiltDeg: 90,
    albedo: 0,
  });
  const zeroAlbedoConfiguration = {
    ...defaultSimulationConfiguration(site.latitude),
    tiltDeg: 90,
    albedo: 0,
    availabilityLossPercent: 0,
  };
  const northResult = runHourlySimulation(
    dataset,
    electricalConfiguration,
    { ...zeroAlbedoConfiguration, horizonProfile: northBlocked },
    undefined,
    verticalZeroAlbedo,
  );
  const southResult = runHourlySimulation(
    dataset,
    electricalConfiguration,
    { ...zeroAlbedoConfiguration, horizonProfile: southBlocked },
    undefined,
    verticalZeroAlbedo,
  );

  assert.ok(
    northResult.subarrays[0].annualFrontPoaKwhM2 <
      southResult.subarrays[0].annualFrontPoaKwhM2,
  );
  assert.ok(
    northResult.subarrays[0].annualRearPoaKwhM2 >
      southResult.subarrays[0].annualRearPoaKwhM2,
  );

  const verticalReflective = createFixedBifacialPlant({
    pitchM: 8,
    tiltDeg: 90,
    albedo: 0.5,
  });
  const reflectiveConfiguration = {
    ...zeroAlbedoConfiguration,
    albedo: 0.5,
  };
  const clearZero = runHourlySimulation(
    dataset,
    electricalConfiguration,
    zeroAlbedoConfiguration,
    undefined,
    verticalZeroAlbedo,
  );
  const highZero = runHourlySimulation(
    dataset,
    electricalConfiguration,
    { ...zeroAlbedoConfiguration, horizonProfile: uniformHigh },
    undefined,
    verticalZeroAlbedo,
  );
  const clearReflective = runHourlySimulation(
    dataset,
    electricalConfiguration,
    reflectiveConfiguration,
    undefined,
    verticalReflective,
  );
  const highReflective = runHourlySimulation(
    dataset,
    electricalConfiguration,
    { ...reflectiveConfiguration, horizonProfile: uniformHigh },
    undefined,
    verticalReflective,
  );
  const clearRearGroundContribution =
    clearReflective.subarrays[0].annualRearPoaKwhM2 -
    clearZero.subarrays[0].annualRearPoaKwhM2;
  const highRearGroundContribution =
    highReflective.subarrays[0].annualRearPoaKwhM2 -
    highZero.subarrays[0].annualRearPoaKwhM2;

  assert.ok(clearRearGroundContribution > 0);
  assert.ok(highRearGroundContribution >= 0);
  assert.ok(highRearGroundContribution < clearRearGroundContribution);
});

test("aplica obstáculos 2.5D em plantas com múltiplos campos e tracker", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const { aggregateElectrical, plant } = createTwoFieldPlant();
  const emptyScene = createDefaultNearShadingScene(
    aggregateElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  const sceneWithObstacle = {
    ...emptyScene,
    enabled: true,
    obstacles: [
      {
        id: "predio-1",
        name: "Prédio",
        kind: "building",
        xM: 12,
        yM: 8,
        heightM: 6,
        widthM: 8,
        depthM: 5,
        rotationDeg: 0,
      },
    ],
  };

  const result = runHourlySimulation(
    dataset,
    aggregateElectrical,
    configuration,
    sceneWithObstacle,
    plant,
  );
  assert.equal(result.sceneConfiguration.pvFields.length, 2);
  assert.equal(result.sceneConfiguration.obstacles.length, 1);
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
  assert.ok(
    result.warnings.every(
      (warning) => !warning.includes("não é aplicada em plantas com múltiplos campos"),
    ),
  );
});

test("simulação usa curva OND importada e mantém o balanço contábil", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const moduleSpec = {
    ...findModule("pvbr-topcon-580"),
    id: "pan-engine",
  };
  const inverter = {
    ...findInverter("pvbr-string-60"),
    id: "ond-engine",
    thresholdPowerKw: 0.05,
    efficiencyCurve: [
      { inputPowerFraction: 0.01, efficiencyPercent: 50 },
      { inputPowerFraction: 1.5, efficiencyPercent: 50 },
    ],
  };
  const configuration = withEquipmentSnapshots(
    electricalConfiguration,
    moduleSpec,
    inverter,
  );
  const result = runHourlySimulation(
    dataset,
    configuration,
    defaultSimulationConfiguration(site.latitude),
  );
  const inverterLoss = result.losses.find((loss) => loss.id === "inverter");

  assert.equal(result.modelVersion, SIMULATION_MODEL_VERSION);
  assert.equal(result.transpositionModelVersion, TRANSPOSITION_MODEL_VERSION);
  assert.ok(inverterLoss && inverterLoss.energyKwh > 0);
  assert.ok(result.annualEnergyMwh > 0 && result.annualEnergyMwh < 100);
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
});

test("curva espectral explícita não altera um ano composto somente por difusa", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const dataset = {
    ...demonstration,
    checksum: "diffuse-only-spectral-regression",
    records: demonstration.records.map((record) => ({
      ...record,
      dniWm2: 0,
      dhiWm2: record.ghiWm2,
    })),
  };
  const baseModule = {
    ...findModule("pvbr-topcon-580"),
    id: "diffuse-only-base",
  };
  const spectralModule = {
    ...baseModule,
    id: "diffuse-only-spectral",
    spectralAirMassResponse: [
      { x: 1, relativePercent: 50 },
      { x: 40, relativePercent: 50 },
    ],
  };
  const inverter = findInverter("pvbr-string-60");
  const simulationConfiguration = defaultSimulationConfiguration(site.latitude);
  const baseline = runHourlySimulation(
    dataset,
    withEquipmentSnapshots(electricalConfiguration, baseModule, inverter),
    simulationConfiguration,
  );
  const corrected = runHourlySimulation(
    dataset,
    withEquipmentSnapshots(electricalConfiguration, spectralModule, inverter),
    simulationConfiguration,
  );

  assert.ok(
    Math.abs(corrected.annualEnergyKwh - baseline.annualEnergyKwh) < 1e-6,
  );
  assert.ok(
    corrected.warnings.some(
      (warning) => warning.includes("componente beam frontal"),
    ),
  );
});

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "one-diode-csi",
  cellsInSeries: 72,
  oneDiode: {
    model: "crystalline-silicon",
    seriesResistanceOhm: 0.2,
    shuntResistanceRefOhm: 900,
    shuntResistanceZeroOhm: 4000,
    shuntExponent: 5.5,
    diodeQualityFactor: 1.2,
    photocurrentRefA: 14.2,
    saturationCurrentRefA: 1.1e-9,
    energyGapEv: 1.121,
    temperatureCoefficientDiodeQualityPercentC: 0,
  },
};

function runWithOperatingPoint({
  maximumCellTemperatureC = 70,
  mpptMinVoltageV = 200,
  module = oneDiodeModule,
} = {}) {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const inverter = {
    ...findInverter("pvbr-string-60"),
    id: "operating-point-inverter",
    mpptMinVoltageV,
  };
  const configuration = withEquipmentSnapshots(
    { ...electricalConfiguration, maximumCellTemperatureC },
    module,
    inverter,
  );
  const result = runHourlySimulation(
    dataset,
    configuration,
    defaultSimulationConfiguration(site.latitude),
  );
  return {
    result,
    loss: result.losses.find((loss) => loss.id === "mppt-window"),
  };
}

test("ponto de operação segue a curva I–V e não custa energia dentro da janela", () => {
  const { result, loss } = runWithOperatingPoint();

  assert.equal(result.operatingPointModelVersion, OPERATING_POINT_MODEL_VERSION);
  assert.ok(loss);
  assert.ok(Math.abs(loss.energyKwh) < 1e-9);
  assert.equal(result.mpptVoltageClampedHours, 0);
  assert.equal(result.mpptCurrentClampedHours, 0);
  assert.equal(result.mpptOvervoltageBlockedHours, 0);
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
});

test("janela MPPT captura as horas que o limite declarado de temperatura escondeu", () => {
  // A conferência estática confia na temperatura de célula declarada, então
  // uma declaração otimista passa no pré-dimensionamento. O passo horário usa
  // a temperatura efetivamente simulada e encontra as horas que sobraram.
  assert.throws(
    () => runWithOperatingPoint({ mpptMinVoltageV: 495 }),
    /janela MPPT/i,
  );

  const baseline = runWithOperatingPoint();
  const optimistic = runWithOperatingPoint({
    maximumCellTemperatureC: 45,
    mpptMinVoltageV: 495,
  });

  assert.ok(optimistic.result.mpptVoltageClampedHours > 0);
  assert.ok(optimistic.loss.energyKwh > 0);
  assert.ok(
    optimistic.result.annualEnergyKwh < baseline.result.annualEnergyKwh,
  );
  assert.ok(Math.abs(optimistic.result.energyBalanceResidualKwh) < 1e-6);
  assert.ok(
    optimistic.result.warnings.some((warning) =>
      /fora da janela de tensão/i.test(warning),
    ),
  );
});

test("módulo sem curva I–V declara a janela MPPT como não aplicada", () => {
  const { result, loss } = runWithOperatingPoint({
    module: findModule("pvbr-topcon-580"),
  });

  assert.equal(result.operatingPointModelVersion, null);
  assert.match(loss.label, /não aplicada/i);
  assert.ok(Math.abs(loss.energyKwh) < 1e-9);
  assert.ok(
    result.warnings.some((warning) =>
      /não foi aplicada.*one-diode/is.test(warning),
    ),
  );
});

test("curvas OND por tensão participam do cálculo horário", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const singleCurve = [
    { inputPowerFraction: 0.1, efficiencyPercent: 90 },
    { inputPowerFraction: 1, efficiencyPercent: 94 },
  ];
  const run = (inverterOverrides) => {
    const inverter = {
      ...findInverter("pvbr-string-60"),
      id: "ond-tensoes",
      ...inverterOverrides,
    };
    return runHourlySimulation(
      dataset,
      withEquipmentSnapshots(electricalConfiguration, oneDiodeModule, inverter),
      defaultSimulationConfiguration(site.latitude),
    );
  };

  const single = run({ efficiencyCurve: singleCurve });
  // A string opera perto de 550 V, então o conjunto por tensão entrega uma
  // eficiência maior que a curva única — a diferença só aparece se a tensão
  // resolvida pelo ponto de operação for de fato consultada.
  const byVoltage = run({
    efficiencyCurve: singleCurve,
    efficiencyCurves: [
      { inputVoltageV: 200, points: singleCurve },
      {
        inputVoltageV: 600,
        points: [
          { inputPowerFraction: 0.1, efficiencyPercent: 96 },
          { inputPowerFraction: 1, efficiencyPercent: 99 },
        ],
      },
    ],
  });

  assert.equal(single.inverterPowerModel, "efficiency-curve");
  assert.equal(byVoltage.inverterPowerModel, "voltage-efficiency-curves");
  assert.ok(byVoltage.annualEnergyKwh > single.annualEnergyKwh);
  assert.ok(Math.abs(byVoltage.energyBalanceResidualKwh) < 1e-6);
});

test("simulação rejeita equipamento ausente em vez de usar referência", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const missing = {
    ...electricalConfiguration,
    moduleId: "pan-inexistente",
  };

  assert.throws(
    () =>
      runHourlySimulation(
        dataset,
        missing,
        defaultSimulationConfiguration(site.latitude),
      ),
    /catálogo|encontrado|indisponível/i,
  );
});

test("separa geração FV, autoconsumo, rede e perdas da bateria", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    consumptionProfile: {
      kind: "residential",
      monthlyKwh: Array.from({ length: 12 }, () => 3000),
    },
    batteryCapacityKwh: 40,
    batteryEfficiencyPercent: 81,
    batteryInitialStateOfChargePercent: 0,
    batteryMinimumStateOfChargePercent: 0,
    batteryMaxChargeKw: 20,
    batteryMaxDischargeKw: 20,
  };
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
  );

  assert.ok(result.annualPvGenerationKwh > 0);
  assert.equal(result.annualEnergyKwh, result.annualPvGenerationKwh);
  assert.ok(result.annualConsumptionKwh > 0);
  assert.ok(result.annualSelfConsumptionKwh > 0);
  assert.ok(result.annualBatteryChargeKwh > 0);
  assert.ok(result.annualBatteryDischargeKwh > 0);
  assert.ok(result.annualBatteryLossKwh > 0);
  assert.ok(result.annualBatteryEquivalentFullCycles > 0);
  assert.equal(result.batteryStateOfHealthPercent, 100);
  assert.ok(
    Math.abs(
      result.annualNetGridEnergyKwh -
        (result.annualExportEnergyKwh - result.annualGridImportKwh),
    ) < 1e-6,
  );
  assert.ok(
    Math.abs(
      result.monthly.reduce((sum, month) => sum + month.energyKwh, 0) -
        result.annualEnergyKwh,
    ) < 1e-6,
  );
});

test("sistema autônomo mantém geração e PR mesmo sem intercâmbio com a rede", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    systemType: "off-grid",
    consumptionProfile: {
      kind: "constant",
      monthlyKwh: Array.from({ length: 12 }, () => 9000),
    },
    batteryCapacityKwh: 30,
    batteryEfficiencyPercent: 90,
    batteryInitialStateOfChargePercent: 0,
    batteryMinimumStateOfChargePercent: 0,
    batteryMaxChargeKw: 15,
    batteryMaxDischargeKw: 15,
    auxiliaryGeneratorCapacityKw: 5,
    auxiliaryGeneratorEfficiencyPercent: 30,
  };
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
  );

  assert.ok(result.annualEnergyKwh > 0);
  assert.ok(result.performanceRatioPercent > 0);
  assert.equal(result.annualExportEnergyKwh, 0);
  assert.equal(result.annualGridImportKwh, 0);
  assert.equal(result.annualNetGridEnergyKwh, 0);
  assert.ok(result.annualLoadServedKwh > 0);
  assert.ok(result.annualLossOfLoadKwh > 0);
  assert.ok(result.annualGeneratorEnergyKwh > 0);
  assert.ok(
    result.annualGeneratorFuelInputKwh > result.annualGeneratorEnergyKwh,
  );
});

test("bateria respeita janela de SOC e registra autodescarga", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const dataset = {
    ...demonstration,
    checksum: "battery-self-discharge",
    annualGhiKwhM2: 0,
    records: demonstration.records.map((record) => ({
      ...record,
      ghiWm2: 0,
      dniWm2: 0,
      dhiWm2: 0,
    })),
  };
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    batteryCapacityKwh: 100,
    batteryInitialStateOfChargePercent: 80,
    batteryMinimumStateOfChargePercent: 20,
    batteryMaximumStateOfChargePercent: 90,
    batterySelfDischargePercentPerMonth: 10,
    batteryMaxChargeKw: 20,
    batteryMaxDischargeKw: 20,
  };
  const result = runHourlySimulation(dataset, electricalConfiguration, configuration);
  assert.equal(result.batteryUsableWindowKwh, 70);
  assert.ok(result.annualBatterySelfDischargeKwh > 0);
  assert.ok(result.batteryFinalStateOfChargeKwh >= 20 - 1e-9);
  assert.ok(result.batteryFinalStateOfChargeKwh < result.batteryInitialStateOfChargeKwh);
});

test("bombeamento contabiliza geração, água e déficit sem reutilizar o estado da bateria", () => {
  const site = resolveClimateSite("Petrolina", "PE");
  const dataset = generateDemonstrationClimate(site);
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    systemType: "pumping",
    waterDemandM3PerDay: 80,
    waterHeadM: 60,
    pumpEfficiencyPercent: 60,
    waterTankCapacityM3: 200,
  };
  const result = runHourlySimulation(
    dataset,
    electricalConfiguration,
    configuration,
  );

  assert.ok(result.annualEnergyKwh > 0);
  assert.ok(result.annualWaterPumpedM3 > 0);
  assert.ok(result.annualWaterShortageM3 >= 0);
  assert.equal(result.annualNetGridEnergyKwh, 0);
  assert.equal(result.annualBatteryChargeKwh, 0);
  assert.equal(result.batteryFinalStateOfChargeKwh, 0);
});

test("curva H-Q-eta da bomba interpola vazão e não confunde kWh com kW", () => {
  const curve = [
    { flowM3h: 4, headM: 50, efficiencyPercent: 50 },
    { flowM3h: 10, headM: 40, efficiencyPercent: 65 },
    { flowM3h: 16, headM: 25, efficiencyPercent: 60 },
  ];
  const low = calculatePumpOperatingPoint(1, 40, 50, curve);
  const medium = calculatePumpOperatingPoint(2, 40, 50, curve);
  assert.equal(low.source, "pump-curve");
  assert.ok(medium.flowM3h >= low.flowM3h);

  const site = resolveClimateSite("Petrolina", "PE");
  const hourly = generateDemonstrationClimate(site);
  const halfHourly = {
    ...hourly,
    checksum: "pump-30min",
    intervalMinutes: 30,
    records: hourly.records.flatMap((record) => [
      { ...record, hour: record.hour - 0.25 },
      { ...record, hour: record.hour + 0.25 },
    ]),
  };
  const configuration = {
    ...defaultSimulationConfiguration(site.latitude),
    systemType: "pumping",
    waterDemandM3PerDay: 80,
    waterHeadM: 40,
    pumpNominalPowerKw: 10,
    pumpOperatingCurve: curve,
    waterTankCapacityM3: 500,
  };
  const hourlyResult = runHourlySimulation(hourly, electricalConfiguration, configuration);
  const halfHourlyResult = runHourlySimulation(halfHourly, electricalConfiguration, configuration);
  assert.ok(Math.abs(hourlyResult.annualWaterPumpedM3 - halfHourlyResult.annualWaterPumpedM3) / hourlyResult.annualWaterPumpedM3 < 0.02);
});
