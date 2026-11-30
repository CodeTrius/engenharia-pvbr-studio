import assert from "node:assert/strict";
import test from "node:test";

import {
  applySensitivityValue,
  compareMonthlyReference,
  createEmptyEngineeringStudy,
  normalizeEngineeringStudy,
  parseMonthlyReferenceCsv,
  runParametricOptimization,
  runMultiYearPhysicalSimulation,
  runClimatePxxSimulation,
  summarizeClimatePxxSamples,
  sensitivityValues,
} from "../app/engineering-lab.ts";
import {
  MODULE_LAYOUT_MODEL_VERSION,
  applyModuleLayoutShadePreset,
  applyAutomaticNearShadingMask,
  calculateModuleLayout,
  createRegularRowSubstringMask,
  createDefaultModuleLayout,
  moduleLayoutTopologyFingerprint,
  validateModuleLayout,
} from "../app/module-layout.ts";
import {
  calculateProtectionStudy,
  createDefaultProtectionConfiguration,
} from "../app/protection.ts";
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
import {
  createDefaultNearShadingScene,
  normalizeNearShadingSceneForPlant,
} from "../app/shading.ts";
import {
  BIFACIAL_MODEL_VERSION,
  createDefaultPlantConfiguration,
  normalizePlantConfiguration,
} from "../app/plant.ts";

const baseElectrical = {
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

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "module-layout-csi",
  cellsInSeries: 72,
  bypassDiodeCount: 3,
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

const oneDiodeElectrical = withEquipmentSnapshots(
  { ...baseElectrical, moduleId: oneDiodeModule.id },
  oneDiodeModule,
  findInverter("pvbr-string-60"),
);

test("migra estudos anteriores para o contrato P0 sem perder comparações", () => {
  const empty = createEmptyEngineeringStudy();
  const migrated = normalizeEngineeringStudy({
    ...empty,
    schemaVersion: 3,
    publicParityRuns: undefined,
  });

  assert.equal(empty.schemaVersion, 5);
  assert.equal(migrated.schemaVersion, 5);
  assert.deepEqual(migrated.publicParityRuns, []);
});

test("importa CSV mensal PVsyst com preâmbulo, decimal brasileiro e MWh", () => {
  const rows = Array.from({ length: 12 }, (_, index) =>
    `${index + 1};${(1 + index / 10).toFixed(2).replace(".", ",")};${100 + index};${120 + index}`,
  );
  const parsed = parseMonthlyReferenceCsv(
    ["Relatório PVsyst", "Month;E_Grid [MWh];GlobHor;GlobInc", ...rows].join("\n"),
    { source: "pvsyst", label: "referencia.csv", basis: "pv-generation", importedAt: "2026-08-13T00:00:00.000Z" },
  );
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.dataset.records.length, 12);
  assert.equal(parsed.dataset.records[0].energyKwh, 1000);
  assert.equal(parsed.dataset.records[11].energyKwh, 2100);
  assert.equal(parsed.dataset.records[3].ghiKwhM2, 103);
});

test("rejeita referência mensal incompleta", () => {
  const parsed = parseMonthlyReferenceCsv(
    "Mes;Energia kWh\n1;100\n2;110",
    { source: "measured", label: "medidor.csv", basis: "net-grid" },
  );
  assert.equal(parsed.dataset, null);
  assert.match(parsed.errors[0], /12 meses/);
});

test("calcula bias, nRMSE e veredito mensal sem esconder divergência", () => {
  const reference = {
    source: "pvsyst",
    label: "caso",
    basis: "pv-generation",
    checksum: "abc",
    importedAt: "2026-08-13T00:00:00.000Z",
    warnings: [],
    records: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      energyKwh: 1000,
      ghiKwhM2: 100,
      poaKwhM2: 120,
      performanceRatioPercent: 80,
    })),
  };
  const simulation = {
    monthly: Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      energyKwh: index === 0 ? 1100 : 1000,
      netGridEnergyKwh: 900,
      exportKwh: 950,
      ghiKwhM2: 100,
      poaKwhM2: 120,
    })),
  };
  const result = compareMonthlyReference(simulation, reference, 2);
  assert.ok(result.energy.meanBias > 0);
  assert.ok(result.energy.normalizedRmsePercent > 0);
  assert.equal(result.ghi.meanBias, 0);
  assert.equal(result.monthly[0].deltaPercent, 10);
});

test("gera faixa de sensibilidade inclusiva e altera somente o parâmetro escolhido", () => {
  assert.deepEqual(
    sensitivityValues({ parameter: "mismatch", minimum: 1, maximum: 3, steps: 3 }),
    [1, 2, 3],
  );
  const base = defaultSimulationConfiguration(-23);
  const changed = applySensitivityValue(base, "soiling", 4.5);
  assert.deepEqual(changed.soilingMonthlyPercent, Array(12).fill(4.5));
  assert.equal(changed.mismatchPercent, base.mismatchPercent);
  assert.notEqual(changed.soilingMonthlyPercent, base.soilingMonthlyPercent);
});

test("Module Layout sem sombra fecha próximo da potência ideal", () => {
  const layout = createDefaultModuleLayout("campo-1", oneDiodeElectrical);
  assert.equal(validateModuleLayout(layout, oneDiodeElectrical).some((issue) => issue.severity === "error"), false);
  const result = calculateModuleLayout(layout, oneDiodeElectrical);
  assert.ok(result.arrayMppPowerW > 0);
  assert.ok(result.totalLossPercent < 0.5);
  assert.ok(result.electricalMismatchPercentOfAvailable < 0.5);
});

test("Module Layout separa perda óptica de mismatch por diodo/string/MPPT", () => {
  const clear = createDefaultModuleLayout("campo-1", oneDiodeElectrical);
  const shaded = applyModuleLayoutShadePreset(clear, "one-module", 0.1);
  const result = calculateModuleLayout(shaded, oneDiodeElectrical);
  assert.ok(result.opticalShadingLossW > 0);
  assert.ok(result.seriesMismatchLossW > 0);
  assert.ok(result.arrayMppPowerW < result.idealUnshadedPowerW);
  assert.equal(result.mppts.length, 2);
});

test("Module Layout applies interconnect resistance to the I-V curve", () => {
  const clear = createDefaultModuleLayout("campo-1", oneDiodeElectrical);
  const withoutResistance = calculateModuleLayout(clear, oneDiodeElectrical);
  const withResistance = calculateModuleLayout(
    { ...clear, interconnectResistanceOhmPerModule: 0.01 },
    oneDiodeElectrical,
  );
  assert.ok(withResistance.interconnectLossW > 0);
  assert.ok(withResistance.arrayMppPowerW < withoutResistance.arrayMppPowerW);
  assert.ok(withResistance.totalLossW > withoutResistance.totalLossW);
});

test("Module Layout usa característica reversa e clamp do snapshot PAN", () => {
  const reverseModule = {
    ...oneDiodeModule,
    id: "module-layout-reverse",
    oneDiode: {
      ...oneDiodeModule.oneDiode,
      reverseCharacteristic: {
        aRevQuadraticCoefficientAperV2: 1.1,
        bRevQuadraticCoefficientAperV2: 0.012288,
        quadraticCoefficientAperV2: 1.1,
        coefficientSource: "ARev",
        bypassDiodeResistanceOhm: 0.01,
        bypassDiodeForwardVoltageV: 0.7,
      },
    },
  };
  const electrical = withEquipmentSnapshots(
    { ...baseElectrical, moduleId: reverseModule.id },
    reverseModule,
    findInverter("pvbr-string-60"),
  );
  const layout = createDefaultModuleLayout("campo-reverse", electrical);
  const result = calculateModuleLayout(
    applyModuleLayoutShadePreset(layout, "bottom-substring", 0.95),
    electrical,
  );

  assert.equal(layout.bypassForwardVoltageV, 0.7);
  assert.equal(result.reverseCharacteristicModel, "pan-quadratic-cell");
  assert.equal(result.bypassDiodeForwardVoltageV, 0.7);
  assert.equal(result.bypassDiodeResistanceOhm, 0.01);
  assert.ok(result.warnings.some((warning) => warning.includes("ARev=")));
});
test("otimização multivariável usa os 30% finais como objetivo sem aplicar o candidato", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const base = {
    ...defaultSimulationConfiguration(site.latitude),
    mismatchPercent: 2,
    soilingMonthlyPercent: Array(12).fill(2),
  };
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    base.tiltDeg,
    base.azimuthDeg,
    base.albedo,
  );
  const referenceSimulation = runHourlySimulation(
    dataset,
    baseElectrical,
    base,
    createDefaultNearShadingScene(baseElectrical, base.tiltDeg, base.azimuthDeg),
    plant,
    undefined,
    { includeHourlyTrace: true },
  );
  const reference = {
    modelVersion: "fixture",
    source: "measured",
    label: "medição sintética",
    basis: "pv-generation",
    timestampConvention: "interval-center",
    records: referenceSimulation.hourlyTrace.map((record) => ({
      hourIndex: record.hourIndex,
      values: { grid: record.pvGenerationKwh },
    })),
    availableStages: ["grid"],
    checksum: "synthetic-hourly-reference",
    importedAt: "2026-08-13T00:00:00.000Z",
    coveragePercent: 100,
    warnings: [],
  };
  const result = runParametricOptimization(
    dataset,
    baseElectrical,
    base,
    createDefaultNearShadingScene(baseElectrical, base.tiltDeg, base.azimuthDeg),
    plant,
    {
      dimensions: [
        { parameter: "soiling", minimum: 0, maximum: 2, steps: 2 },
        { parameter: "mismatch", minimum: 0, maximum: 2, steps: 2 },
      ],
      maximumScenarios: 4,
    },
    reference,
  );
  const best = result.scenarios.find((scenario) => scenario.index === result.bestScenarioIndex);
  assert.equal(result.objective, "validation-nrmse");
  assert.equal(result.scenarios.length, 4);
  assert.deepEqual(best.values, { soiling: 2, mismatch: 2 });
  assert.ok(best.validationNrmsePercent < 1e-9);
  assert.equal(base.mismatchPercent, 2);
});

test("máscara automática altera irradiância sem mudar a topologia elétrica", () => {
  const clear = createDefaultModuleLayout("campo-1", oneDiodeElectrical);
  const before = moduleLayoutTopologyFingerprint(clear);
  const visibilityFactors = Array.from(
    {
      length:
        oneDiodeElectrical.totalStrings *
        oneDiodeElectrical.modulesPerString *
        3,
    },
    () => 1,
  );
  visibilityFactors[0] = 0;
  const automatic = applyAutomaticNearShadingMask(
    clear,
    {
      modelVersion: "PVBR Near Shading 0.2",
      rows: oneDiodeElectrical.totalStrings,
      modulesPerRow: oneDiodeElectrical.modulesPerString,
      substringsPerModule: 3,
      visibilityFactors,
      shadedSubstringCount: 1,
      sampleCount: visibilityFactors.length,
      signature: "fixture",
    },
    800,
    200,
  );
  const result = calculateModuleLayout(automatic, oneDiodeElectrical, 1000, 25);

  assert.equal(moduleLayoutTopologyFingerprint(automatic), before);
  assert.equal(automatic.strings[0].modules[0].substringIrradianceFactors[0], 0.2);
  assert.ok(result.seriesMismatchLossW > 0);
});

test("máscara de fileira regular converte altura sombreada em faixas de submódulos", () => {
  const mask = createRegularRowSubstringMask(2, 3, 3, 0.5);
  assert.equal(mask.visibilityFactors.length, 18);
  assert.equal(mask.shadedSubstringCount, 12);
  assert.deepEqual(mask.visibilityFactors.slice(0, 3), [1, 0.5, 0]);
  assert.equal(mask.signature, "regular-row-mask-v2-2-3-3-bands-5000");
});

test("Module Layout anual automático atua em campo bifacial", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const dataset = {
    ...demonstration,
    checksum: "regular-row-module-layout",
    annualGhiKwhM2: 0.5,
    records: demonstration.records.map((record) =>
      record.dayOfYear === 172 && record.hour === 8.5
        ? { ...record, ghiWm2: 500, dniWm2: 650, dhiWm2: 80, tempAirC: 25, windSpeedMs: 2 }
        : { ...record, ghiWm2: 0, dniWm2: 0, dhiWm2: 0, tempAirC: 20, windSpeedMs: 2 },
    ),
  };
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(oneDiodeElectrical, 60, 0, configuration.albedo);
  plant.subarrays[0].orientation = {
    kind: "fixed",
    tiltDeg: 60,
    azimuthDeg: 0,
    rows: { collectorWidthM: oneDiodeModule.heightM, pitchM: 2.3, centerHeightM: 2, rowCount: 4 },
  };
  plant.subarrays[0].bifacial = {
    ...plant.subarrays[0].bifacial,
    enabled: true,
    bifacialityFactor: 0.7,
  };
  const subarrayId = plant.subarrays[0].id;
  const result = runHourlySimulation(
    dataset,
    oneDiodeElectrical,
    { ...configuration, tiltDeg: 60, azimuthDeg: 0 },
    createDefaultNearShadingScene(oneDiodeElectrical, 60, 0),
    plant,
    { [subarrayId]: createDefaultModuleLayout(subarrayId, oneDiodeElectrical) },
  );
  assert.equal(result.moduleLayoutModelVersion, MODULE_LAYOUT_MODEL_VERSION);
  assert.equal(result.moduleLayoutMode, "automatic-2.5d");
  assert.ok(result.moduleLayoutHoursApplied > 0);
  assert.ok(result.subarrays[0].moduleLayoutHoursApplied > 0);
  assert.ok(result.annualModuleLayoutSeriesMismatchLossKwh > 0);
  assert.ok(result.moduleLayoutHotSpotHours >= 0);
  assert.ok(result.moduleLayoutZenerHours >= 0);
  assert.ok(result.moduleLayoutMaxCellDissipationW >= 0);
  assert.ok(result.moduleLayoutEstimatedMaxCellTemperatureC >= 0);
  assert.ok(result.subarrays[0].moduleLayoutHotSpotHours >= 0);
  assert.ok(result.subarrays[0].moduleLayoutZenerHours >= 0);
  assert.ok(result.subarrays[0].moduleLayoutMaxCellDissipationW >= 0);
  assert.ok(result.subarrays[0].moduleLayoutEstimatedMaxCellTemperatureC >= 0);
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
});

test("Module Layout automático cobre multicampo, tracker bifacial e terreno", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const solarRecord = demonstration.records.find(
    (record) => record.dayOfYear === 172 && record.hour === 12.5,
  );
  assert.ok(solarRecord);
  const dataset = {
    ...demonstration,
    checksum: "whole-plant-module-layout",
    annualGhiKwhM2: 0.8,
    records: demonstration.records.map((record) =>
      record === solarRecord
        ? {
            ...record,
            ghiWm2: 800,
            dniWm2: 850,
            dhiWm2: 100,
            tempAirC: 25,
            windSpeedMs: 2,
          }
        : {
            ...record,
            ghiWm2: 0,
            dniWm2: 0,
            dhiWm2: 0,
            tempAirC: 20,
            windSpeedMs: 2,
          },
    ),
  };
  const aggregateElectrical = {
    ...oneDiodeElectrical,
    totalStrings: 4,
    inverterCount: 2,
  };
  const configuration = defaultSimulationConfiguration(site.latitude);
  const baseField = createDefaultPlantConfiguration(
    oneDiodeElectrical,
    25,
    0,
    configuration.albedo,
  ).subarrays[0];
  const plant = normalizePlantConfiguration(
    {
      schemaVersion: 4,
      subarrays: [
        { ...baseField, id: "campo-fixo", label: "Campo fixo" },
        {
          ...baseField,
          id: "campo-tracker",
          label: "Campo tracker bifacial",
          orientation: {
            kind: "single-axis",
            axisTiltDeg: 0,
            axisAzimuthDeg: 0,
            minRotationDeg: -55,
            maxRotationDeg: 55,
            backtracking: true,
            crossAxisTiltDeg: 0,
            rows: {
              ...baseField.orientation.rows,
              centerHeightM: 1.8,
              pitchM: 5.7,
            },
          },
          bifacial: {
            ...baseField.bifacial,
            enabled: true,
            bifacialityFactor: 0.75,
          },
        },
      ],
    },
    aggregateElectrical,
  );
  const normalizedScene = normalizeNearShadingSceneForPlant(
    createDefaultNearShadingScene(aggregateElectrical, 25, 0),
    plant,
    aggregateElectrical,
    25,
    0,
  );
  const scene = {
    ...normalizedScene,
    enabled: true,
    terrain: {
      kind: "triangulated",
      vertices: [
        { eastM: -100, northM: -100, elevationM: 0 },
        { eastM: 100, northM: -100, elevationM: 0 },
        { eastM: 100, northM: 100, elevationM: 0 },
        { eastM: -100, northM: 100, elevationM: 0 },
      ],
      triangles: [[0, 1, 2], [0, 2, 3]],
      sourceLabel: "terreno-plano-de-regressao",
    },
    obstacles: [
      {
        id: "muro-multicampo",
        name: "Muro multicampo",
        kind: "wall",
        xM: 13,
        yM: 5,
        heightM: 20,
        widthM: 50,
        depthM: 0.3,
        rotationDeg: 0,
      },
    ],
  };
  const layouts = Object.fromEntries(
    plant.subarrays.map((subarray) => [
      subarray.id,
      createDefaultModuleLayout(subarray.id, subarray.electrical),
    ]),
  );
  const result = runHourlySimulation(
    dataset,
    aggregateElectrical,
    configuration,
    scene,
    plant,
    layouts,
  );

  assert.equal(result.sceneConfiguration.pvFields.length, 2);
  assert.deepEqual(
    result.sceneConfiguration.pvFields.map((field) => field.subarrayId).sort(),
    ["campo-fixo", "campo-tracker"],
  );
  assert.equal(result.sceneConfiguration.terrain.kind, "triangulated");
  assert.equal(result.moduleLayoutMode, "automatic-2.5d");
  assert.equal(result.bifacialModelVersion, BIFACIAL_MODEL_VERSION);
  assert.ok(result.moduleLayoutHoursApplied > 0);
  assert.ok(
    result.subarrays.every((subarray) => subarray.moduleLayoutHoursApplied > 0),
  );
  assert.ok(Math.abs(result.energyBalanceResidualKwh) < 1e-6);
});

test("simulação anual liga a cena ao Module Layout sem dupla contagem", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const dataset = {
    ...demonstration,
    checksum: "single-sun-hour-module-layout",
    annualGhiKwhM2: 0.8,
    records: demonstration.records.map((record) =>
      record.dayOfYear === 172 && record.hour === 12.5
        ? { ...record, ghiWm2: 800, dniWm2: 850, dhiWm2: 100, tempAirC: 25, windSpeedMs: 2 }
        : { ...record, ghiWm2: 0, dniWm2: 0, dhiWm2: 0, tempAirC: 20, windSpeedMs: 2 },
    ),
  };
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    oneDiodeElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const subarrayId = plant.subarrays[0].id;
  const scene = createDefaultNearShadingScene(
    oneDiodeElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  scene.enabled = true;
  scene.obstacles = [{
    id: "narrow-wall",
    name: "Faixa de sombra",
    kind: "wall",
    xM: -6,
    yM: 5,
    heightM: 30,
    widthM: 0.35,
    depthM: 1,
    rotationDeg: 0,
  }];
  const moduleLayouts = {
    [subarrayId]: createDefaultModuleLayout(subarrayId, oneDiodeElectrical),
  };
  const withUpperBound = runHourlySimulation(
    dataset,
    oneDiodeElectrical,
    configuration,
    { ...scene, electricalEffectPercent: 100 },
    plant,
    moduleLayouts,
  );
  const linearFallbackDisabled = runHourlySimulation(
    dataset,
    oneDiodeElectrical,
    configuration,
    { ...scene, electricalEffectPercent: 0 },
    plant,
    moduleLayouts,
  );

  assert.equal(
    withUpperBound.moduleLayoutModelVersion,
    MODULE_LAYOUT_MODEL_VERSION,
  );
  assert.equal(withUpperBound.moduleLayoutMode, "automatic-2.5d");
  assert.ok(withUpperBound.moduleLayoutHoursApplied > 0);
  assert.ok(withUpperBound.annualModuleLayoutSeriesMismatchLossKwh > 0);
  assert.ok(Math.abs(withUpperBound.energyBalanceResidualKwh) < 1e-6);
  assert.ok(
    Math.abs(withUpperBound.annualEnergyKwh - linearFallbackDisabled.annualEnergyKwh) < 1e-9,
  );
});

test("proteção bloqueia disjuntor subdimensionado e Icu abaixo da Icc", () => {
  const defaults = createDefaultProtectionConfiguration(baseElectrical);
  const result = calculateProtectionStudy(baseElectrical, {
    ...defaults,
    acBreakerA: 10,
    acBreakingCapacityKa: 4.5,
    prospectiveShortCircuitKa: 10,
  });
  assert.equal(result.status, "blocked");
  assert.ok(result.checks.some((check) => check.id === "ac-breaker-current" && check.severity === "error"));
  assert.ok(result.checks.some((check) => check.id === "breaking-capacity" && check.severity === "error"));
  assert.ok(result.selectivityPoints.length >= 20);
});

test("simulação plurianual recalcula a física e reduz energia com degradação", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const scene = createDefaultNearShadingScene(baseElectrical, configuration.tiltDeg, configuration.azimuthDeg);
  const plant = createDefaultPlantConfiguration(baseElectrical, configuration.tiltDeg, configuration.azimuthDeg, configuration.albedo);
  const result = runMultiYearPhysicalSimulation(
    [dataset],
    baseElectrical,
    configuration,
    scene,
    plant,
    { years: 2, annualDegradationPercent: 1, annualMismatchGrowthPercent: 0.1 },
  );
  assert.equal(result.rows.length, 2);
  assert.equal(result.climateMode, "repeated-current-dataset");
  assert.ok(result.rows[1].annualEnergyKwh < result.rows[0].annualEnergyKwh);
  assert.ok(result.rows[1].cumulativeDegradationPercent > 0.99);
  assert.ok(result.lifetimeEnergyMwh > result.firstYearEnergyMwh);
});

test("plurianual usa anos climaticos individuais quando fornecidos", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const first = generateDemonstrationClimate(site);
  const second = {
    ...first,
    checksum: "segundo-ano-climatico",
    annualGhiKwhM2: first.annualGhiKwhM2 * 0.9,
    records: first.records.map((record) => ({
      ...record,
      ghiWm2: record.ghiWm2 * 0.9,
      dniWm2: record.dniWm2 === null ? null : record.dniWm2 * 0.9,
      dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * 0.9,
    })),
  };
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const result = runMultiYearPhysicalSimulation(
    [first, second],
    baseElectrical,
    configuration,
    createDefaultNearShadingScene(baseElectrical, configuration.tiltDeg, configuration.azimuthDeg),
    plant,
    { years: 2, annualDegradationPercent: 0, annualMismatchGrowthPercent: 0 },
  );
  assert.equal(result.climateMode, "individual-datasets");
  assert.deepEqual(result.climateChecksums, [first.checksum, second.checksum]);
  assert.ok(result.rows[1].annualEnergyKwh < result.rows[0].annualEnergyKwh);
});

test("resume percentis climáticos anuais com evidência determinística", () => {
  const sample = (year, energy) => ({
    datasetChecksum: `year-${year}`,
    label: String(year),
    source: "csv",
    calendarYear: year,
    annualGhiKwhM2: energy / 50,
    annualEnergyKwh: energy,
    annualEnergyMwh: energy / 1000,
    performanceRatioPercent: 80,
    specificYieldKwhKwp: 1500,
    simulationInputFingerprint: `input-${year}`,
  });
  const samples = [
    sample(2018, 80_000),
    sample(2019, 90_000),
    sample(2020, 100_000),
    sample(2021, 110_000),
    sample(2022, 120_000),
  ];
  const first = summarizeClimatePxxSamples(samples, [], {
    climateChecksum: "reference",
    simulationInputFingerprint: "reference-input",
    completedAt: "2026-08-22T00:00:00.000Z",
  });
  const reordered = summarizeClimatePxxSamples([...samples].reverse(), [], {
    climateChecksum: "reference",
    simulationInputFingerprint: "reference-input",
    completedAt: "2026-08-23T00:00:00.000Z",
  });

  assert.equal(first.evidenceLevel, "indicative");
  assert.equal(first.weatherOnlyP50EnergyKwh, 100_000);
  assert.equal(first.weatherOnlyP75EnergyKwh, 90_000);
  assert.equal(first.weatherOnlyP90EnergyKwh, 84_000);
  assert.ok(Math.abs(first.interannualVariabilityPercent - Math.sqrt(250)) < 1e-9);
  assert.equal(first.evidenceFingerprint, reordered.evidenceFingerprint);
});

test("PXX simula anos independentes sem misturar degradação", { timeout: 120_000 }, () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const demonstration = generateDemonstrationClimate(site);
  const first = {
    ...demonstration,
    source: "csv",
    label: "Ano 2020",
    year: 2020,
    checksum: "climate-2020",
  };
  const second = {
    ...first,
    label: "Ano 2021",
    year: 2021,
    checksum: "climate-2021",
    annualGhiKwhM2: first.annualGhiKwhM2 * 0.9,
    records: first.records.map((record) => ({
      ...record,
      ghiWm2: record.ghiWm2 * 0.9,
      dniWm2: record.dniWm2 === null ? null : record.dniWm2 * 0.9,
      dhiWm2: record.dhiWm2 === null ? null : record.dhiWm2 * 0.9,
    })),
  };
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const result = runClimatePxxSimulation(
    first,
    [second],
    baseElectrical,
    configuration,
    createDefaultNearShadingScene(
      baseElectrical,
      configuration.tiltDeg,
      configuration.azimuthDeg,
    ),
    plant,
  );

  assert.equal(result.sampleCount, 2);
  assert.equal(result.evidenceLevel, "indicative");
  assert.deepEqual(result.samples.map((sample) => sample.calendarYear), [2020, 2021]);
  assert.ok(result.weatherOnlyP90EnergyKwh < result.weatherOnlyP50EnergyKwh);
  assert.equal(result.referenceClimateChecksum, first.checksum);
  assert.ok(result.evidenceFingerprint.startsWith("climate-pxx-"));
});


/**
 * Otimização conjunta: a grade paramétrica varre geometria JUNTO com perdas.
 *
 * A diferença para `optimizeOrientation` é o que cada uma enxerga. Aquela
 * varre a mesma inclinação avaliando só a irradiação incidente — o próprio
 * módulo declara isso: "a varredura usa SOMENTE a transposição". Esta roda a
 * simulação completa por combinação, então sombra próxima, IAM, clipping,
 * bateria e economia entram na escolha.
 *
 * Sem estes testes a dimensão seria decorativa: apareceria na interface e não
 * mudaria resultado nenhum, que é o defeito mais comum desta base.
 */
test("a inclinação varrida pela grade muda a energia simulada", () => {
  const site = resolveClimateSite("Petrolina", "PE");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const scene = createDefaultNearShadingScene(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );

  const result = runParametricOptimization(
    dataset,
    baseElectrical,
    configuration,
    scene,
    plant,
    {
      dimensions: [
        { parameter: "scene.tiltDeg", minimum: 0, maximum: 40, steps: 3 },
        // A grade exige de 2 a 4 dimensões. A sujidade entra fixa em zero para
        // não interferir: o que se mede aqui é o efeito da geometria sozinha.
        { parameter: "soiling", minimum: 0, maximum: 0, steps: 2 },
      ],
      maximumScenarios: 8,
    },
  );

  const energias = [
    ...new Map(
      result.scenarios.map((s) => [s.values["scene.tiltDeg"], s.annualEnergyKwh]),
    ).values(),
  ];
  assert.equal(
    new Set(energias.map((e) => e.toFixed(3))).size,
    3,
    `as três inclinações deram a mesma energia: ${JSON.stringify(energias)}`,
  );
  // Em Petrolina, latitude −9°, a horizontal perde para uma inclinação
  // moderada, e 40° já passa do ponto. O ótimo é o do meio.
  assert.equal(
    energias.indexOf(Math.max(...energias)),
    1,
    `esperava o ótimo em 20°, veio ${JSON.stringify(energias)}`,
  );
});

test("o azimute também entra na grade, e volta normalizado", () => {
  const site = resolveClimateSite("Petrolina", "PE");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const scene = createDefaultNearShadingScene(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );

  const result = runParametricOptimization(
    dataset,
    baseElectrical,
    configuration,
    scene,
    plant,
    {
      dimensions: [
        { parameter: "scene.azimuthDeg", minimum: -90, maximum: 90, steps: 3 },
        { parameter: "soiling", minimum: 0, maximum: 0, steps: 2 },
      ],
      maximumScenarios: 8,
    },
  );

  const energias = [
    ...new Map(
      result.scenarios.map((s) => [
        s.values["scene.azimuthDeg"],
        s.annualEnergyKwh,
      ]),
    ).values(),
  ];
  assert.equal(new Set(energias.map((e) => e.toFixed(3))).size, 3);
  // No hemisfério sul o painel olha para o norte: azimute 0 vence leste e oeste.
  assert.equal(energias.indexOf(Math.max(...energias)), 1);
});

test("geometria e perdas varrem juntas na mesma grade", () => {
  const site = resolveClimateSite("Petrolina", "PE");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const plant = createDefaultPlantConfiguration(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
    configuration.albedo,
  );
  const scene = createDefaultNearShadingScene(
    baseElectrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );

  const result = runParametricOptimization(
    dataset,
    baseElectrical,
    configuration,
    scene,
    plant,
    {
      dimensions: [
        { parameter: "scene.tiltDeg", minimum: 10, maximum: 30, steps: 2 },
        { parameter: "soiling", minimum: 0, maximum: 6, steps: 2 },
      ],
      maximumScenarios: 8,
    },
  );

  assert.equal(result.scenarios.length, 4, "2 × 2 combinações");
  for (const cenario of result.scenarios) {
    assert.ok("scene.tiltDeg" in cenario.values);
    assert.ok("soiling" in cenario.values);
  }
  // Sujidade zero com a melhor inclinação tem de vencer.
  const melhor = result.scenarios[result.bestScenarioIndex];
  assert.equal(melhor.values.soiling, 0);
});
