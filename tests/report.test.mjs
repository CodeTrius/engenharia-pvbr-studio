import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateElectricalDesign,
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  buildLossCascade,
  buildTechnicalReport,
  compareReportVariants,
  DEFAULT_REPORT_SETTINGS,
  normalizeReportProjectSnapshot,
  normalizeReportSettings,
  reportInputFingerprint,
  validateReportProject,
} from "../app/report.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
} from "../app/simulation.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";
import {
  createDefaultPlantConfiguration,
  plantConfigurationFingerprint,
} from "../app/plant.ts";
import { DEFAULT_ECONOMIC_CONFIGURATION } from "../app/economic.ts";
import {
  createEmptyEngineeringStudy,
  summarizeClimatePxxSamples,
} from "../app/engineering-lab.ts";
import {
  BRAZILIAN_DG_REGULATION_VERSION,
  BRAZILIAN_GROUP_A_REGULATION_VERSION,
} from "../app/brazilian-regulation.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);

const baselineElectrical = {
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

function makeSnapshot({
  id = "boa-vista-base",
  name = "Usina Solar Boa Vista",
  variant = "Sistema base",
  electrical = baselineElectrical,
  plantConfiguration,
} = {}) {
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant =
    plantConfiguration ??
    createDefaultPlantConfiguration(
      electrical,
      configuration.tiltDeg,
      configuration.azimuthDeg,
      configuration.albedo,
    );
  const scene = createDefaultNearShadingScene(
    electrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  const simulation = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    scene,
    plant,
  );
  return normalizeReportProjectSnapshot({
    id,
    name,
    client: "Agro Boa Vista",
    variant,
    type: "Solo",
    capacityKwp: calculateElectricalDesign(electrical).dcPowerKw,
    location: {
      address: "Piracicaba, SP, Brasil",
      city: "Piracicaba",
      state: "SP",
      latitude: site.latitude,
      longitude: site.longitude,
      altitudeM: 547,
      source: "preset",
    },
    climate: {
      source: dataset.source,
      label: dataset.label,
      checksum: dataset.checksum,
      recordCount: dataset.records.length,
      annualGhiKwhM2: dataset.annualGhiKwhM2,
    },
    system: electrical,
    plantConfiguration: plant,
    plantNeedsReview: false,
    simulationConfiguration: configuration,
    sceneConfiguration: scene,
    lossesNeedsReview: false,
    sceneNeedsReview: false,
    simulation,
  });
}

const baseline = makeSnapshot();
const candidate = makeSnapshot({
  id: "boa-vista-ampliada",
  variant: "Sistema ampliado",
  electrical: {
    ...baselineElectrical,
    totalStrings: 20,
    inverterCount: 2,
  },
});

test("libera um relatório de pré-viabilidade completo quando o resultado está atual", () => {
  const validation = validateReportProject(baseline);
  const report = buildTechnicalReport(baseline);

  assert.equal(validation.status, "ready");
  assert.equal(validation.isReady, true);
  assert.deepEqual(validation.errors, []);
  assert.ok(validation.warnings.length > 0);
  assert.equal(report.classification.label, "Estudo técnico de pré-viabilidade");
  assert.equal(report.classification.bankable, false);
  assert.match(report.classification.disclaimer, /não é um relatório bancável/i);
  assert.equal(report.monthly.length, 12);
  assert.ok(report.losses.length > 0);
  assert.equal(report.summary?.totalModules, 130);
  assert.equal(report.summary?.fieldCount, 1);
  assert.equal(report.summary?.fixedFieldCount, 1);
  assert.equal(report.summary?.trackerFieldCount, 0);
  assert.equal(report.summary?.nearShadingSceneApplicable, true);
  assert.equal(report.subarrays.length, 1);
  assert.ok(report.subarrays[0].annualAcEnergyBeforePlantLossesKwh > 0);
  assert.ok(report.subarrays[0].specificYieldBeforePlantLossesKwhKwp > 0);
  assert.ok(report.subarrays[0].moduleLayoutHoursApplied >= 0);
  assert.match(
    report.reproducibility.plantConfigurationFingerprint,
    /^pvbr-report-[0-9a-f]{16}$/,
  );
  assert.equal(
    report.reproducibility.simulationInputFingerprint,
    baseline.simulation.inputFingerprint,
  );
  assert.match(
    report.reproducibility.simulationInputDigest,
    /^pvbr-report-[0-9a-f]{16}$/,
  );
  assert.equal(report.schemaVersion, 18);
  assert.equal(report.engineVersion, "PVBR Technical Report 1.8");
  assert.equal(report.gridAccess.classification, "minigeneration");
  assert.equal(report.gridAccess.overallStatus, "blocked");
  assert.equal(report.gridAccess.checklist.length, 9);
  assert.equal(report.reproducibility.transpositionModel, "perez-ineichen");
  assert.equal(report.reproducibility.terrainModelVersion, "PVBR Terrain 0.2");
  assert.match(report.reproducibility.terrainFingerprint, /^fnv1a-[0-9a-f]{8}$/);
  assert.equal(
    report.reproducibility.transpositionModelLabel,
    "Perez-Ineichen",
  );
  assert.equal(
    report.reproducibility.transpositionModelVersion,
    baseline.simulation.transpositionModelVersion,
  );
  // O módulo de referência é linear-gamma, então a etapa fica registrada como
  // não aplicada em vez de sumir do relatório.
  assert.equal(
    report.reproducibility.operatingPointModelVersion,
    baseline.simulation.operatingPointModelVersion ?? null,
  );
  assert.ok(
    report.methodLimitations.some(
      (item) => /Perez-Ineichen.*empírico/i.test(item),
    ),
  );
});

test("documenta as limitações do modelo de transposição selecionado", () => {
  const reportFor = (model) =>
    buildTechnicalReport({
      ...baseline,
      simulationConfiguration: {
        ...baseline.simulationConfiguration,
        transposition: {
          ...baseline.simulationConfiguration.transposition,
          model,
        },
      },
    });

  const isotropic = reportFor("isotropic");
  const hayDavies = reportFor("hay-davies");

  assert.equal(isotropic.reproducibility.transpositionModel, "isotropic");
  assert.ok(
    isotropic.methodLimitations.some(
      (item) => /isotrópica.*circumsolar.*horizonte/i.test(item),
    ),
  );
  assert.equal(hayDavies.reproducibility.transpositionModel, "hay-davies");
  assert.ok(
    hayDavies.methodLimitations.some(
      (item) => /Hay-Davies.*não representa.*horizonte/i.test(item),
    ),
  );
});

test("preserva fonte INMET, UTC e proveniência climática no snapshot", () => {
  const normalized = normalizeReportProjectSnapshot({
    ...baseline,
    simulation: null,
    climate: {
      source: "inmet",
      label: "INMET · A701 · 2023",
      year: 2023,
      checksum: "inmet-a701-2023",
      recordCount: 8760,
      timeStandard: "UTC",
      providerId: "inmet",
      stationId: "A701",
      stationName: "São Paulo - Mirante",
      originalFileName: "INMET_A701_2023.CSV",
      variableProvenance: {
        ghi: "station-observation",
        dni: "derived-by-engine",
        dhi: "derived-by-engine",
      },
    },
  });

  assert.equal(normalized.climate.source, "inmet");
  assert.equal(normalized.climate.timeStandard, "UTC");
  assert.equal(normalized.climate.providerId, "inmet");
  assert.equal(normalized.climate.stationId, "A701");
  assert.equal(normalized.climate.originalFileName, "INMET_A701_2023.CSV");
  assert.equal(
    normalized.climate.variableProvenance.dni,
    "derived-by-engine",
  );
});

test("preserva o QC climático no snapshot e na reprodutibilidade", () => {
  const component = {
    availableSamples: 8760,
    missingSamples: 0,
    physicallyImpossibleCount: 0,
    extremelyRareCount: 0,
  };
  const quality = {
    standardVersion: "PVBR Climate QC 1.0 · BSRN/NREL 2024",
    evidenceLevel: "quality-controlled",
    recordCount: 8760,
    expectedRecordCount: 8760,
    intervalMinutes: 60,
    completeYear: true,
    uniqueTimestampCount: 8760,
    components: { ghi: component, dni: component, dhi: component },
    closureFailureCount: 0,
    diffuseRatioFailureCount: 0,
    flaggedRecordCount: 0,
    flaggedPercent: 0,
    filledRecordCount: 0,
    filledPercent: 0,
    blockers: [],
    warnings: [],
  };
  const project = {
    ...baseline,
    climate: { ...baseline.climate, quality },
  };

  const normalized = normalizeReportProjectSnapshot(project);
  const report = buildTechnicalReport(project);

  assert.deepEqual(normalized.climate.quality, quality);
  assert.deepEqual(report.reproducibility.climateQuality, quality);
});
test("documenta fixo, tracker, bifacialidade e métricas reais por campo", () => {
  const electrical = {
    ...baselineElectrical,
    totalStrings: 20,
    inverterCount: 2,
  };
  const fieldElectrical = {
    ...electrical,
    totalStrings: 10,
    inverterCount: 1,
  };
  const fixed = createDefaultPlantConfiguration(fieldElectrical).subarrays[0];
  const plant = {
    schemaVersion: 4,
    subarrays: [
      {
        ...fixed,
        id: "campo-fixo",
        label: "Campo fixo",
      },
      {
        ...fixed,
        id: "campo-tracker",
        label: "Campo tracker bifacial",
        electrical: { ...fieldElectrical },
        orientation: {
          kind: "single-axis",
          axisTiltDeg: 0,
          axisAzimuthDeg: 0,
          minRotationDeg: -60,
          maxRotationDeg: 60,
          backtracking: true,
          crossAxisTiltDeg: 0,
          nightStowAngleDeg: 0,
          windStowAngleDeg: 30,
          windStowSpeedMs: 12,
          rows: { ...fixed.orientation.rows },
        },
        bifacial: {
          ...fixed.bifacial,
          enabled: true,
          bifacialityFactor: 0.8,
          groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.25),
        },
      },
    ],
  };
  const snapshot = makeSnapshot({
    id: "boa-vista-multicampo",
    variant: "Fixo + tracker bifacial",
    electrical,
    plantConfiguration: plant,
  });
  const report = buildTechnicalReport(snapshot);

  assert.equal(validateReportProject(snapshot).isReady, true);
  assert.equal(report.summary?.fieldCount, 2);
  assert.equal(report.summary?.fixedFieldCount, 1);
  assert.equal(report.summary?.trackerFieldCount, 1);
  assert.equal(report.summary?.bifacialFieldCount, 1);
  assert.equal(report.summary?.nearShadingSceneApplicable, true);
  assert.equal(report.subarrays.length, 2);
  assert.ok(
    report.subarrays.every(
      (field) => field.annualAcEnergyBeforePlantLossesKwh > 0,
    ),
  );
  const tracker = report.subarrays.find((field) => field.id === "campo-tracker");
  assert.ok(tracker);
  assert.equal(tracker.orientation.kind, "single-axis");
  assert.ok(tracker.minimumTrackerRotationDeg < tracker.maximumTrackerRotationDeg);
  assert.ok(tracker.annualBifacialDcGainKwh > 0);
  assert.ok(report.methodLimitations.some((item) => /wind stow/i.test(item)));
  assert.ok(report.methodLimitations.some((item) => /fileiras infinitas 2D/i.test(item)));
  assert.ok(
    report.methodLimitations.every(
      (item) => !/não inclui.*bifacialidade.*trackers/i.test(item),
    ),
  );
});

test("aplica a cena 2.5D a um campo único fixo bifacial", () => {
  const plant = createDefaultPlantConfiguration(baselineElectrical);
  plant.subarrays[0] = {
    ...plant.subarrays[0],
    bifacial: {
      ...plant.subarrays[0].bifacial,
      enabled: true,
      bifacialityFactor: 0.8,
      groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.25),
    },
  };
  const snapshot = makeSnapshot({
    id: "boa-vista-fixo-bifacial",
    variant: "Fixo bifacial",
    plantConfiguration: plant,
  });
  const report = buildTechnicalReport(snapshot);
  const sceneMarkedForReview = normalizeReportProjectSnapshot({
    ...snapshot,
    sceneNeedsReview: true,
  });

  assert.equal(report.summary?.fieldCount, 1);
  assert.equal(report.summary?.fixedFieldCount, 1);
  assert.equal(report.summary?.bifacialFieldCount, 1);
  assert.equal(report.summary?.nearShadingSceneApplicable, true);
  assert.ok(
    report.methodLimitations.some(
      (item) => /distribuição traseira|fileiras infinitas 2D/i.test(item),
    ),
  );
  assert.equal(
    validateReportProject(sceneMarkedForReview).errors.some(
      (issue) => issue.id === "simulation-stale-scene",
    ),
    true,
  );
});

test("mantém resultado legado sem campos como desatualizado e não inventa rateios", () => {
  const legacy = normalizeReportProjectSnapshot({
    ...baseline,
    plantConfiguration: undefined,
    simulation: {
      ...baseline.simulation,
      plantConfiguration: undefined,
      subarrays: undefined,
      trackerModelVersion: undefined,
      bifacialModelVersion: undefined,
    },
  });
  const validation = validateReportProject(legacy);
  const report = buildTechnicalReport(legacy);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some(
      (issue) => issue.id === "plant-configuration-missing",
    ),
  );
  assert.ok(
    validation.errors.some((issue) => issue.id === "simulation-plant-missing"),
  );
  assert.equal(report.summary, null);
  assert.deepEqual(report.subarrays, []);

  const migratedPlant = normalizeReportProjectSnapshot({
    ...baseline,
    plantConfiguration: {
      ...baseline.plantConfiguration,
      schemaVersion: 2,
    },
  });
  assert.equal(migratedPlant.plantNeedsReview, true);
  assert.ok(
    validateReportProject(migratedPlant).errors.some(
      (issue) => issue.id === "plant-needs-review",
    ),
  );
});

test("relatório resolve snapshots PAN/OND e audita a revisão completa", () => {
  const importedModule = {
    ...findModule("pvbr-topcon-580"),
    id: "pan-report-580",
    manufacturer: "Fabricante PAN",
    model: "Módulo importado 580",
    source: { kind: "pan", revisionId: "pan-report-r1" },
  };
  const importedInverter = {
    ...findInverter("pvbr-string-60"),
    id: "ond-report-60",
    manufacturer: "Fabricante OND",
    model: "Inversor importado 60",
    source: { kind: "ond", revisionId: "ond-report-r1" },
    efficiencyCurve: [
      { inputPowerFraction: 0.05, efficiencyPercent: 94 },
      { inputPowerFraction: 1, efficiencyPercent: 98 },
    ],
  };
  const electrical = withEquipmentSnapshots(
    baselineElectrical,
    importedModule,
    importedInverter,
  );
  const imported = makeSnapshot({
    id: "relatorio-importado",
    variant: "PAN + OND",
    electrical,
  });
  const report = buildTechnicalReport(imported);

  assert.equal(validateReportProject(imported).isReady, true);
  assert.equal(report.summary?.module, "Fabricante PAN · Módulo importado 580");
  assert.equal(report.summary?.inverter, "Fabricante OND · Inversor importado 60");
  assert.equal(report.engineVersion, "PVBR Technical Report 1.8");

  const tampered = normalizeReportProjectSnapshot({
    ...imported,
    system: {
      ...imported.system,
      moduleSnapshot: {
        ...imported.system.moduleSnapshot,
        gammaPmaxPercentC:
          imported.system.moduleSnapshot.gammaPmaxPercentC - 0.01,
      },
    },
  });
  assert.ok(
    validateReportProject(tampered).errors.some(
      (issue) =>
        issue.id === "simulation-fingerprint-system" ||
        issue.id === "simulation-fingerprint-catalog",
    ),
  );
});

test("bloqueia emissão quando as premissas mudaram após a simulação", () => {
  const stale = normalizeReportProjectSnapshot({
    ...baseline,
    lossesNeedsReview: true,
  });
  const validation = validateReportProject(stale);

  assert.equal(validation.status, "blocked");
  assert.equal(validation.isReady, false);
  assert.ok(
    validation.errors.some((issue) => issue.id === "simulation-stale-losses"),
  );
});

test("bloqueia resultado com versão antiga do modelo de transposição", () => {
  const stale = normalizeReportProjectSnapshot({
    ...baseline,
    simulation: {
      ...baseline.simulation,
      transpositionModelVersion: "PVBR Transposition legado",
    },
  });
  const validation = validateReportProject(stale);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some(
      (issue) => issue.id === "simulation-transposition-model-stale",
    ),
  );
});

test("falha de forma fechada quando o fingerprint de entrada está corrompido", () => {
  const corrupted = normalizeReportProjectSnapshot({
    ...baseline,
    simulation: {
      ...baseline.simulation,
      inputFingerprint: "fingerprint-inválido",
    },
  });
  const validation = validateReportProject(corrupted);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some(
      (issue) => issue.id === "simulation-fingerprint-invalid",
    ),
  );
});

test("bloqueia totais anuais e mensais que não reconciliam", () => {
  const annualMismatch = normalizeReportProjectSnapshot({
    ...baseline,
    simulation: {
      ...baseline.simulation,
      annualEnergyMwh: baseline.simulation.annualEnergyMwh + 999,
    },
  });
  const monthlyMismatch = JSON.parse(JSON.stringify(baseline));
  monthlyMismatch.simulation.monthly[0].energyKwh += 999_999;
  monthlyMismatch.simulation.monthly[0].netGridEnergyKwh += 999_999;

  assert.ok(
    validateReportProject(annualMismatch).errors.some(
      (issue) => issue.id === "simulation-annual-balance",
    ),
  );
  assert.ok(
    validateReportProject(monthlyMismatch).errors.some(
      (issue) => issue.id === "simulation-monthly-balance",
    ),
  );
});

test("bloqueia padrão temporal climático divergente do resultado", () => {
  const staleTimeStandard = normalizeReportProjectSnapshot({
    ...baseline,
    climate: {
      ...baseline.climate,
      timeStandard:
        baseline.simulation.climateTimeStandard === "LST" ? "civil" : "LST",
    },
  });
  const validation = validateReportProject(staleTimeStandard);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some(
      (issue) => issue.id === "simulation-stale-climate-metadata",
    ),
  );
});

test("detecta alteração elétrica mesmo quando a potência total permanece igual", () => {
  const parsedFingerprint = JSON.parse(baseline.simulation.inputFingerprint);
  parsedFingerprint.electricalConfiguration = {
    ...parsedFingerprint.electricalConfiguration,
    minimumAmbientTemperatureC: -10,
  };
  const altered = normalizeReportProjectSnapshot({
    ...baseline,
    simulation: {
      ...baseline.simulation,
      inputFingerprint: JSON.stringify(parsedFingerprint),
    },
  });
  const validation = validateReportProject(altered);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some(
      (issue) => issue.id === "simulation-fingerprint-system",
    ),
  );
});

test("bloqueia equipamento desconhecido sem interromper a montagem do relatório", () => {
  const unknownEquipment = normalizeReportProjectSnapshot({
    ...baseline,
    system: {
      ...baseline.system,
      moduleId: "modulo-fora-do-catalogo",
    },
  });
  const validation = validateReportProject(unknownEquipment);
  const report = buildTechnicalReport(unknownEquipment);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some((issue) => issue.id === "module-catalog-missing"),
  );
  assert.equal(report.summary, null);
});

test("bloqueia potência de capa divergente do arranjo elétrico", () => {
  const staleCapacity = normalizeReportProjectSnapshot({
    ...baseline,
    capacityKwp: baseline.capacityKwp + 1,
  });
  const validation = validateReportProject(staleCapacity);

  assert.equal(validation.status, "blocked");
  assert.ok(
    validation.errors.some((issue) => issue.id === "project-capacity-stale"),
  );
});

test("bloqueia comparação quando o clima diverge do fingerprint da simulação", () => {
  const incompatibleClimate = normalizeReportProjectSnapshot({
    ...candidate,
    climate: {
      ...candidate.climate,
      checksum: "clima-alternativo-2024",
      label: "Outra série climática",
    },
    simulation: {
      ...candidate.simulation,
      climateChecksum: "clima-alternativo-2024",
      climateLabel: "Outra série climática",
    },
  });
  const comparison = compareReportVariants(baseline, incompatibleClimate);

  assert.equal(comparison.status, "blocked");
  assert.equal(comparison.compatible, false);
  assert.equal(comparison.compatibility.sameLocation, true);
  assert.equal(comparison.compatibility.sameClimate, false);
  assert.equal(comparison.compatibility.absoluteEnergyComparable, false);
  assert.ok(
    comparison.compatibility.warnings.some(
      (warning) => warning.id === "comparison-climate",
    ),
  );
});

test("normaliza comparação por kWp e por perdas relativas", () => {
  const comparison = compareReportVariants(baseline, candidate);

  assert.equal(comparison.status, "ready");
  assert.equal(comparison.compatible, true);
  assert.equal(comparison.basis, "specific-yield-and-relative-losses");
  assert.ok(comparison.metrics);
  assert.ok(comparison.metrics.annualEnergyKwh.deltaPercent > 80);
  assert.ok(
    Math.abs(comparison.metrics.specificYieldKwhKwp.deltaPercent) < 10,
  );
  assert.ok(Number.isFinite(comparison.metrics.performanceRatioPercent.delta));
  assert.ok(comparison.losses.length > 0);
  assert.ok(
    comparison.losses.every(
      (loss) =>
        Number.isFinite(loss.deltaPercentagePoints) &&
        Number.isFinite(loss.deltaKwhPerKwp),
    ),
  );
});

test("mantém migração e fingerprint determinísticos e sensíveis às premissas", () => {
  const migratedSettings = normalizeReportSettings({
    reportTitle: "Memorial energético",
    author: "Equipe solar",
    showMonthly: false,
    showLosses: true,
  });
  const cloned = JSON.parse(JSON.stringify(baseline));
  const first = reportInputFingerprint(baseline, migratedSettings, candidate);
  const second = reportInputFingerprint(cloned, migratedSettings, candidate);
  const changed = reportInputFingerprint(
    cloned,
    { ...migratedSettings, title: "Memorial revisado" },
    candidate,
  );
  const changedPlant = JSON.parse(JSON.stringify(baseline.plantConfiguration));
  changedPlant.subarrays[0].orientation.tiltDeg += 1;
  const changedByPlant = reportInputFingerprint(
    { ...cloned, plantConfiguration: changedPlant },
    migratedSettings,
    candidate,
  );
  const report = buildTechnicalReport(baseline, migratedSettings, candidate);

  assert.equal(migratedSettings.schemaVersion, 18);
  assert.equal(migratedSettings.title, "Memorial energético");
  assert.equal(migratedSettings.preparedBy, "Equipe solar");
  assert.equal(migratedSettings.includeMonthlyResults, false);
  assert.equal(migratedSettings.language, DEFAULT_REPORT_SETTINGS.language);
  assert.equal(first, second);
  assert.notEqual(first, changed);
  assert.notEqual(
    plantConfigurationFingerprint(baseline.plantConfiguration),
    plantConfigurationFingerprint(changedPlant),
  );
  assert.notEqual(first, changedByPlant);
  assert.equal(report.reproducibility.fingerprint, first);
  assert.match(first, /^pvbr-report-[0-9a-f]{16}$/);
});

test("leva a distribuição climática vigente aos cenários econômicos e à evidência", () => {
  const baseEnergy = baseline.simulation.annualEnergyKwh;
  const sample = (year, factor) => ({
    datasetChecksum: `report-climate-${year}`,
    label: `Ano ${year}`,
    source: "csv",
    calendarYear: year,
    annualGhiKwhM2: baseline.simulation.annualGhiKwhM2 * factor,
    annualEnergyKwh: baseEnergy * factor,
    annualEnergyMwh: (baseEnergy * factor) / 1000,
    performanceRatioPercent: baseline.simulation.performanceRatioPercent,
    specificYieldKwhKwp: baseline.simulation.specificYieldKwhKwp * factor,
    simulationInputFingerprint: `sample-input-${year}`,
  });
  const climatePxx = summarizeClimatePxxSamples(
    [sample(2019, 0.9), sample(2020, 1), sample(2021, 1.1)],
    [],
    {
      climateChecksum: baseline.simulation.climateChecksum,
      simulationInputFingerprint: baseline.simulation.inputFingerprint,
      completedAt: "2026-08-22T12:00:00.000Z",
    },
  );
  const project = {
    ...baseline,
    economic: {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      pxxMethod: "auto",
      uncertaintyBudget: {
        ...DEFAULT_ECONOMIC_CONFIGURATION.uncertaintyBudget,
        climateSourcePercent: 0,
        transpositionPercent: 0,
        pvModelPercent: 0,
        lossesPercent: 0,
        availabilityPercent: 0,
        otherPercent: 0,
      },
    },
    engineeringStudy: {
      ...createEmptyEngineeringStudy(),
      lastClimatePxx: climatePxx,
    },
  };
  const report = buildTechnicalReport(project);

  assert.equal(report.economic.uncertainty.method, "empirical-climate-convolution");
  assert.equal(report.economic.uncertainty.climateSampleCount, 3);
  assert.equal(
    report.economic.uncertainty.climateEvidenceFingerprint,
    climatePxx.evidenceFingerprint,
  );
  assert.equal(report.engineering.climatePxxSampleCount, 3);
  assert.equal(
    report.engineering.climatePxxEvidenceFingerprint,
    climatePxx.evidenceFingerprint,
  );
  assert.ok(
    report.methodLimitations.some(
      (item) => /percentis climáticos empíricos/i.test(item),
    ),
  );
});

test("inclui a compensação detalhada do SCEE e sua versão no relatório", () => {
  const annualExportEnergyKwh = baseline.simulation.annualExportEnergyKwh;
  const scee = {
    schemaVersion: 1,
    regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
    modality: "local",
    allocationMode: "percentage",
    generatorUnitId: "uc-geradora",
    distributorId: "cpfl-paulista",
    creditValidityMonths: 60,
    consumerUnits: [
      {
        id: "uc-geradora",
        label: "UC geradora",
        distributorId: "cpfl-paulista",
        tariffGroup: "B",
        annualConsumptionKwh: annualExportEnergyKwh * 2,
        energyTariffRskWh: 1,
        minimumBillKwhPerMonth: 0,
        allocationPercent: 100,
        priority: 1,
        otherNonCompensableRskWh: 0,
      },
    ],
  };
  const project = {
    ...baseline,
    economic: {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      analysisPeriodYears: 2,
      commissioningYear: 2026,
      annualDegradationPercent: 0,
      energyInflationPercent: 0,
      scee,
    },
  };

  const validation = validateReportProject(project);
  const report = buildTechnicalReport(project);

  assert.equal(validation.isReady, true);
  assert.equal(report.economic.p50.regulatoryYears.length, 2);
  assert.equal(
    report.economic.p50.regulatoryYears[0].regulationVersion,
    BRAZILIAN_DG_REGULATION_VERSION,
  );
  assert.ok(
    Math.abs(
      report.economic.p50.regulatoryYears[0].exportedEnergyKwh -
        annualExportEnergyKwh,
    ) < 1e-9,
  );
  assert.equal(report.economic.p50.regulatoryLedger.methodology, "monthly-fifo-scee");
  assert.equal(report.economic.p50.regulatoryLedger.periods.length, 24);
  assert.equal(
    report.economic.p50.regulatoryYears[0].methodology,
    "monthly-fifo-scee",
  );
  assert.ok(
    report.methodLimitations.some(
      (item) => /SCEE detalhado.*excedentes mensais.*FIFO.*60 meses/i.test(item),
    ),
  );
});

test("leva postos e faturamento de demanda do Grupo A ao relatório", () => {
  const annualConsumptionKwh = baseline.simulation.annualExportEnergyKwh * 2;
  const unit = {
    id: "uc-geradora",
    label: "UC industrial",
    distributorId: "cpfl-paulista",
    tariffGroup: "A",
    annualConsumptionKwh,
    energyTariffRskWh: 1,
    minimumBillKwhPerMonth: 0,
    allocationPercent: 100,
    priority: 1,
    otherNonCompensableRskWh: 0,
    groupATariff: {
      modality: "green",
      monthlyConsumptionPeakKwh: Array(12).fill(0),
      monthlyConsumptionOffPeakKwh: Array(12).fill(annualConsumptionKwh / 12),
      teEnergyPeakRskWh: 0.6,
      teEnergyOffPeakRskWh: 0.3,
      energyTariffPeakRskWh: 1.8,
      energyTariffOffPeakRskWh: 1,
      monthlyMeasuredDemandPeakKw: Array(12).fill(90),
      monthlyMeasuredDemandOffPeakKw: Array(12).fill(120),
      contractedDemandOffPeakKw: 100,
      demandTariffOffPeakRskW: 10,
    },
  };
  const project = {
    ...baseline,
    economic: {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      analysisPeriodYears: 1,
      commissioningYear: 2026,
      annualDegradationPercent: 0,
      energyInflationPercent: 0,
      regulatoryModel: "gd-i",
      scee: {
        schemaVersion: 1,
        regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
        modality: "local",
        allocationMode: "percentage",
        generatorUnitId: unit.id,
        distributorId: unit.distributorId,
        creditValidityMonths: 60,
        consumerUnits: [unit],
      },
    },
  };

  const report = buildTechnicalReport(project);
  assert.equal(validateReportProject(project).isReady, true);
  assert.equal(report.economic.p50.regulatoryLedger.periods.length, 12);
  assert.equal(report.economic.p50.regulatoryYears[0].groupADemandChargeR$, 14_400);
  assert.equal(
    report.economic.p50.regulatoryYears[0].groupADemandOverrunChargeR$,
    4_800,
  );
  assert.equal(BRAZILIAN_GROUP_A_REGULATION_VERSION.includes("arts-293-301"), true);
  assert.ok(
    report.methodLimitations.some((item) => /Grupo A.*15 minutos/i.test(item)),
  );
});

test("bloqueia relatório econômico com perfil SCEE regulatoriamente inválido", () => {
  const invalid = {
    ...baseline,
    economic: {
      ...DEFAULT_ECONOMIC_CONFIGURATION,
      scee: {
        schemaVersion: 1,
        regulationVersion: BRAZILIAN_DG_REGULATION_VERSION,
        modality: "remote-self-consumption",
        allocationMode: "percentage",
        generatorUnitId: "uc-geradora",
        distributorId: "cpfl-paulista",
        creditValidityMonths: 60,
        consumerUnits: [
          {
            id: "uc-geradora",
            label: "UC geradora",
            distributorId: "enel-sp",
            tariffGroup: "B",
            annualConsumptionKwh: 10_000,
            energyTariffRskWh: 1,
            minimumBillKwhPerMonth: 30,
            allocationPercent: 100,
            priority: 1,
          },
        ],
      },
    },
  };
  const validation = validateReportProject(invalid);

  assert.equal(validation.isReady, false);
  assert.ok(
    validation.errors.some((issue) => issue.id === "scee-unit-distributor-uc-geradora"),
  );
});

const cascadeLoss = (id, stage, inputEnergyKwh, outputEnergyKwh, referenceEnergyKwh) => {
  const delta = inputEnergyKwh - outputEnergyKwh;
  return {
    id,
    label: id,
    stage,
    inputEnergyKwh,
    outputEnergyKwh,
    energyKwh: Math.abs(delta),
    percentOfInput: inputEnergyKwh > 0 ? (Math.abs(delta) / inputEnergyKwh) * 100 : 0,
    percentOfReference: referenceEnergyKwh > 0 ? (Math.abs(delta) / referenceEnergyKwh) * 100 : 0,
    kind: delta >= 0 ? "loss" : "gain",
  };
};

// Cadeia sintética contígua: 1000 -> 950 -> 970 (ganho) -> 900 -> 880 -> 870.
const CASCADE_CHAIN = [
  cascadeLoss("horizon", "irradiance", 1000, 950, 1000),
  cascadeLoss("bifacial-gain", "irradiance", 950, 970, 1000),
  cascadeLoss("temperature", "dc", 970, 900, 1000),
  cascadeLoss("inverter", "ac", 900, 880, 1000),
  cascadeLoss("grid-limit", "grid", 880, 870, 1000),
];

test("a cascata de perdas fecha: a soma assinada dos degraus leva ao valor final", () => {
  const cascade = buildLossCascade(CASCADE_CHAIN);
  assert.ok(cascade);
  assert.equal(cascade.head.energyKwh, 1000);
  assert.equal(cascade.finalEnergyKwh, 870);

  // É esta a propriedade que uma classificação não precisa ter e uma cascata
  // precisa: descer degrau a degrau tem de chegar exatamente no rodapé.
  let running = cascade.head.energyKwh;
  for (const stage of cascade.stages) {
    for (const step of stage.steps) {
      running += step.kind === "gain" ? step.energyKwh : -step.energyKwh;
    }
    assert.equal(running, stage.node.energyKwh);
  }
  assert.equal(running, cascade.finalEnergyKwh);
});

test("a cascata usa a energia que entra no degrau, e nao a referencia", () => {
  const cascade = buildLossCascade(CASCADE_CHAIN);
  const gridStep = cascade.stages.at(-1).steps[0];
  // 10 de 880 que entram = 1,136 %; sobre a referência de 1000 daria 1,0 %.
  assert.ok(Math.abs(gridStep.percentOfInput - (10 / 880) * 100) < 1e-9);
  assert.ok(Math.abs(gridStep.percentOfReference - 1) < 1e-9);
  assert.notEqual(gridStep.percentOfInput, gridStep.percentOfReference);
});

test("degraus escondidos sao agrupados, e a cascata continua fechando", () => {
  const cascade = buildLossCascade(CASCADE_CHAIN, {
    hiddenStepIds: (id) => id === "horizon" || id === "bifacial-gain",
  });
  assert.equal(cascade.mergedStepCount, 2);

  const irradiance = cascade.stages[0];
  assert.equal(irradiance.steps.length, 1);
  assert.equal(irradiance.steps[0].id, "merged-hidden");
  assert.equal(irradiance.steps[0].mergedCount, 2);
  // -50 e +20 no mesmo grupo: some com sinal, 30 de perda líquida.
  assert.equal(irradiance.steps[0].energyKwh, 30);
  assert.equal(irradiance.steps[0].kind, "loss");

  let running = cascade.head.energyKwh;
  for (const stage of cascade.stages) {
    for (const step of stage.steps) {
      running += step.kind === "gain" ? step.energyKwh : -step.energyKwh;
    }
    assert.equal(running, stage.node.energyKwh);
  }
  assert.equal(running, 870);
});

test("um grupo com ganho liquido e declarado como ganho", () => {
  const cascade = buildLossCascade(
    [
      cascadeLoss("horizon", "irradiance", 1000, 990, 1000),
      cascadeLoss("bifacial-gain", "irradiance", 990, 1040, 1000),
    ],
    { hiddenStepIds: () => true },
  );
  const merged = cascade.stages[0].steps[0];
  assert.equal(merged.kind, "gain");
  assert.equal(merged.energyKwh, 40);
  assert.equal(cascade.finalEnergyKwh, 1040);
});

test("a cascata recusa cadeia vazia ou referencia nao positiva", () => {
  assert.equal(buildLossCascade([]), null);
  assert.equal(buildLossCascade([cascadeLoss("horizon", "irradiance", 0, 0, 0)]), null);
});
