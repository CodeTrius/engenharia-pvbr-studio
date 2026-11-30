import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_ECONOMIC_CONFIGURATION } from "../app/economic.ts";
import { createDefaultPlantConfiguration } from "../app/plant.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";
import { assessSystemArea } from "../app/system-area.ts";
import {
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
} from "../app/simulation.ts";
import {
  SYSTEM_OPTIMIZER_VERSION,
  optimizeSystem,
} from "../app/system-optimizer.ts";

const site = resolveClimateSite("Piracicaba", "SP");
const dataset = generateDemonstrationClimate(site);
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
const configuration = {
  ...defaultSimulationConfiguration(site.latitude),
  gridPowerLimitKw: 45,
  batteryCapacityKwh: 20,
  batteryMaxChargeKw: 10,
  batteryMaxDischargeKw: 10,
  consumptionProfile: {
    kind: "residential",
    monthlyKwh: Array.from({ length: 12 }, () => 3000),
  },
};
const plantConfiguration = createDefaultPlantConfiguration(
  electricalConfiguration,
  configuration.tiltDeg,
  configuration.azimuthDeg,
  configuration.albedo,
);
const sceneConfiguration = createDefaultNearShadingScene(
  electricalConfiguration,
  configuration.tiltDeg,
  configuration.azimuthDeg,
);

const input = {
  dataset,
  electricalConfiguration,
  configuration,
  sceneConfiguration,
  plantConfiguration,
};

test("simulação avançada executa o motor completo e classifica busca conjunta", () => {
  const progress = [];
  const { result, errors } = optimizeSystem(
    input,
    {
      objective: "annual-energy",
      search: {
        orientation: true,
        dcAcRatio: true,
        gridLimit: true,
        battery: true,
      },
      maxIterations: 1,
      orientationCandidateCount: 1,
    },
    (item) => progress.push(item),
  );

  assert.deepEqual(errors, []);
  assert.equal(result.version, SYSTEM_OPTIMIZER_VERSION);
  assert.equal(result.searchStrategy, "coordinated");
  assert.ok(result.scenarios.length >= 5);
  assert.equal(result.scenarios[0].rank, 1);
  assert.equal(result.optimum.id, result.scenarios[0].id);
  assert.ok(result.baseline.isBaseline);
  assert.ok(result.baseline.annualEnergyKwh > 0);
  assert.ok(result.baseline.nearShadingLossKwh >= 0);
  assert.ok(result.baseline.clippingLossKwh >= 0);
  assert.ok(result.baseline.gridLimitLossKwh >= 0);
  assert.ok(
    result.scenarios.every(
      (scenario) =>
        Number.isFinite(scenario.annualEnergyKwh) &&
        Number.isFinite(scenario.performanceRatioPercent) &&
        Number.isFinite(scenario.dcAcRatio),
    ),
  );
  assert.ok(new Set(result.scenarios.map((scenario) => scenario.dcAcRatio)).size > 1);
  assert.ok(new Set(result.scenarios.map((scenario) => scenario.gridPowerLimitKw)).size > 1);
  assert.ok(new Set(result.scenarios.map((scenario) => scenario.batteryCapacityKwh)).size > 1);
  assert.ok(new Set(result.scenarios.map((scenario) => scenario.tiltDeg)).size > 1);
  assert.equal(progress.length, result.scenarios.length + result.discardedScenarios.length);
  assert.ok(result.warnings.some((warning) => /8\.760 h/i.test(warning)));
});

test("busca global combina dimensões e declara a cobertura limitada", () => {
  const progress = [];
  const { result, errors } = optimizeSystem(
    input,
    {
      objective: "annual-energy",
      searchStrategy: "global",
      globalCandidateBudget: 4,
      orientationCandidateCount: 5,
      search: {
        fieldSize: false,
        orientation: true,
        dcAcRatio: true,
        gridLimit: false,
        battery: false,
      },
    },
    (item) => progress.push(item),
  );

  assert.deepEqual(errors, []);
  assert.equal(result.searchStrategy, "global");
  assert.equal(result.candidateBudget, 4);
  assert.equal(result.searchSpaceTruncated, true);
  assert.ok(result.searchSpaceSize > result.candidateBudget);
  assert.equal(result.evaluatedScenarioCount, 4);
  assert.ok(
    result.scenarios.some(
      (scenario) =>
        scenario.changes.some((change) => /Orientação/u.test(change)) &&
        scenario.changes.some((change) => /inversor/u.test(change)),
    ),
  );
  assert.equal(progress.at(-1).totalScenarios, 4);
  assert.equal(progress.at(-1).completedScenarios, 4);
  assert.match(result.warnings.join(" "), /espaço combinado/u);
  assert.match(result.warnings.join(" "), /ótimo global.*grade discreta/iu);
});

test("VPL e LCOE não são inventados sem CAPEX salvo", () => {
  for (const objective of ["npv", "lcoe"]) {
    const { result, errors } = optimizeSystem(input, {
      objective,
      search: {
        orientation: false,
        dcAcRatio: false,
        gridLimit: false,
        battery: false,
      },
    });
    assert.equal(result, null);
    assert.equal(errors[0].code, "economic-objective-unavailable");
  }
});

test("objetivo econômico usa o mesmo fluxo de caixa auditável do projeto", () => {
  const economicConfiguration = {
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    capexTotal: 250_000,
    opexAnnual: 4_000,
    energyTariff: 0.9,
  };
  const { result, errors } = optimizeSystem(
    { ...input, economicConfiguration },
    {
      objective: "lcoe",
      search: {
        orientation: false,
        dcAcRatio: false,
        gridLimit: false,
        battery: false,
      },
    },
  );

  assert.deepEqual(errors, []);
  assert.equal(result.objectiveDirection, "minimize");
  assert.equal(result.scenarios.length, 1);
  assert.ok(result.optimum.economics);
  assert.ok(result.optimum.economics.totalCapex > 0);
  assert.ok(result.optimum.economics.lcoe > 0);
  assert.equal(result.optimum.objectiveValue, result.optimum.economics.lcoe);
});

test("área útil redimensiona strings e retira a configuração atual inviável da disputa", () => {
  const currentArea = assessSystemArea({
    plantConfiguration,
    sceneConfiguration,
    constraint: {
      grossAreaM2: 1,
      fieldSetbackM: 0.5,
      respectSceneObstacles: false,
    },
  }).occupiedAreaM2;
  const { result, errors } = optimizeSystem(
    {
      ...input,
      configuration: {
        ...configuration,
        gridPowerLimitKw: 0,
        batteryCapacityKwh: 0,
        batteryMaxChargeKw: 0,
        batteryMaxDischargeKw: 0,
      },
    },
    {
      objective: "annual-energy",
      search: {
        fieldSize: true,
        orientation: false,
        dcAcRatio: false,
        gridLimit: false,
        battery: false,
      },
      areaConstraint: {
        grossAreaM2: currentArea * 0.65,
        fieldSetbackM: 0.5,
        respectSceneObstacles: false,
      },
    },
  );

  assert.deepEqual(errors, []);
  assert.equal(result.search.fieldSize, true);
  assert.equal(result.baseline.areaFeasible, false);
  assert.equal(result.baseline.rank, 0);
  assert.ok(result.optimum.areaFeasible);
  assert.ok(result.optimum.moduleCount < result.baseline.moduleCount);
  assert.ok(result.optimum.occupiedAreaM2 <= result.optimum.usableAreaM2);
  assert.ok(
    result.scenarios
      .filter((scenario) => scenario.areaFeasible)
      .every((scenario) => scenario.rank > 0),
  );
  assert.ok(
    new Set(result.scenarios.map((scenario) => scenario.moduleCount)).size > 1,
  );
});

test("restrição geométrica inválida é recusada antes da simulação", () => {
  const { result, errors } = optimizeSystem(input, {
    areaConstraint: {
      grossAreaM2: 0,
      fieldSetbackM: 0.5,
      respectSceneObstacles: true,
    },
  });

  assert.equal(result, null);
  assert.equal(errors[0].code, "invalid-area-constraint");
});

test("VPL não redimensiona potência sem preços unitários incrementais", () => {
  const economicConfiguration = {
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    capexTotal: 250_000,
  };
  const currentArea = assessSystemArea({
    plantConfiguration,
    sceneConfiguration,
  }).occupiedAreaM2;
  const { result, errors } = optimizeSystem(
    { ...input, economicConfiguration },
    {
      objective: "npv",
      search: {
        fieldSize: true,
        orientation: false,
        dcAcRatio: false,
        gridLimit: false,
        battery: false,
      },
      areaConstraint: {
        grossAreaM2: currentArea * 2,
        fieldSetbackM: 0,
        respectSceneObstacles: false,
      },
    },
  );

  assert.deepEqual(errors, []);
  assert.equal(result.search.fieldSize, false);
  assert.equal(result.scenarios.length, 1);
  assert.match(
    result.warnings.join(" "),
    /preços unitários incrementais/u,
  );
});

test("VPL redimensiona o campo quando os preços marginais são informados", () => {
  const economicConfiguration = {
    ...DEFAULT_ECONOMIC_CONFIGURATION,
    capexTotal: 250_000,
    opexAnnual: 4_000,
    energyTariff: 0.9,
  };
  const currentArea = assessSystemArea({
    plantConfiguration,
    sceneConfiguration,
  }).occupiedAreaM2;
  const unitCosts = {
    moduleUnitCost: 500,
    structurePerModuleCost: 100,
    inverterUnitCost: 10_000,
    batteryPerKwhCost: 2_000,
  };
  const { result, errors } = optimizeSystem(
    { ...input, economicConfiguration },
    {
      objective: "npv",
      search: {
        fieldSize: true,
        orientation: false,
        dcAcRatio: false,
        gridLimit: false,
        battery: false,
      },
      areaConstraint: {
        grossAreaM2: currentArea * 1.5,
        fieldSetbackM: 0,
        respectSceneObstacles: false,
      },
      unitCosts,
    },
  );

  assert.deepEqual(errors, []);
  assert.equal(result.search.fieldSize, true);
  assert.deepEqual(result.unitCosts, unitCosts);
  assert.ok(new Set(result.scenarios.map((item) => item.moduleCount)).size > 1);
  assert.equal(result.baseline.economics.capexAdjustment.incrementalCapex, 0);
  assert.equal(result.baseline.economics.totalCapex, 250_000);
  for (const scenario of result.scenarios) {
    const adjustment = scenario.economics.capexAdjustment;
    assert.ok(adjustment);
    assert.equal(
      scenario.economics.totalCapex,
      adjustment.baseCapex + adjustment.incrementalCapex,
    );
    assert.equal(adjustment.adjustedCapex, scenario.economics.totalCapex);
  }
  assert.match(result.warnings.join(" "), /CAPEX de cada cenário/u);
});

test("preço marginal inválido é recusado antes da simulação", () => {
  const { result, errors } = optimizeSystem(input, {
    unitCosts: {
      moduleUnitCost: -1,
      structurePerModuleCost: 0,
      inverterUnitCost: 0,
      batteryPerKwhCost: 0,
    },
  });

  assert.equal(result, null);
  assert.equal(errors[0].code, "invalid-unit-costs");
});
