import assert from "node:assert/strict";
import test from "node:test";

import {
  batteryUnitCostAvailable,
  calculateIncrementalCapex,
  fieldSizeUnitCostsAvailable,
  inverterUnitCostAvailable,
  validateSystemOptimizationUnitCosts,
} from "../app/system-costs.ts";

const baseline = {
  moduleCount: 100,
  inverterCount: 2,
  batteryCapacityKwh: 20,
};

const unitCosts = {
  moduleUnitCost: 500,
  structurePerModuleCost: 100,
  inverterUnitCost: 10_000,
  batteryPerKwhCost: 2_000,
};

test("CAPEX incremental mantém o cenário-base sem dupla contagem", () => {
  const assessment = calculateIncrementalCapex({
    baseCapex: 100_000,
    baseline,
    scenario: baseline,
    unitCosts,
  });

  assert.equal(assessment.incrementalCapex, 0);
  assert.equal(assessment.adjustedCapex, 100_000);
  assert.deepEqual(assessment.breakdown, {
    modules: 0,
    structure: 0,
    inverters: 0,
    battery: 0,
  });
});

test("CAPEX incremental precifica o acréscimo por categoria", () => {
  const assessment = calculateIncrementalCapex({
    baseCapex: 100_000,
    baseline,
    scenario: {
      moduleCount: 120,
      inverterCount: 3,
      batteryCapacityKwh: 30,
    },
    unitCosts,
  });

  assert.deepEqual(assessment.breakdown, {
    modules: 10_000,
    structure: 2_000,
    inverters: 10_000,
    battery: 20_000,
  });
  assert.equal(assessment.incrementalCapex, 42_000);
  assert.equal(assessment.adjustedCapex, 142_000);
});

test("CAPEX incremental também credita equipamentos retirados", () => {
  const assessment = calculateIncrementalCapex({
    baseCapex: 100_000,
    baseline,
    scenario: {
      moduleCount: 80,
      inverterCount: 1,
      batteryCapacityKwh: 0,
    },
    unitCosts,
  });

  assert.equal(assessment.incrementalCapex, -62_000);
  assert.equal(assessment.adjustedCapex, 38_000);
});

test("preços inválidos e CAPEX ajustado não positivo são recusados", () => {
  assert.ok(
    validateSystemOptimizationUnitCosts({
      ...unitCosts,
      inverterUnitCost: -1,
    }).length > 0,
  );
  assert.throws(
    () =>
      calculateIncrementalCapex({
        baseCapex: 100,
        baseline: {
          moduleCount: 1,
          inverterCount: 0,
          batteryCapacityKwh: 0,
        },
        scenario: {
          moduleCount: 0,
          inverterCount: 0,
          batteryCapacityKwh: 0,
        },
        unitCosts: {
          moduleUnitCost: 101,
          structurePerModuleCost: 0,
          inverterUnitCost: 0,
          batteryPerKwhCost: 0,
        },
      }),
    /CAPEX total nulo ou negativo/u,
  );
});

test("cada dimensão econômica exige somente o preço que realmente altera", () => {
  assert.equal(fieldSizeUnitCostsAvailable(unitCosts), true);
  assert.equal(inverterUnitCostAvailable(unitCosts), true);
  assert.equal(batteryUnitCostAvailable(unitCosts), true);
  assert.equal(
    fieldSizeUnitCostsAvailable({ ...unitCosts, moduleUnitCost: 0 }),
    false,
  );
  assert.equal(
    inverterUnitCostAvailable({ ...unitCosts, inverterUnitCost: 0 }),
    false,
  );
  assert.equal(
    batteryUnitCostAvailable({ ...unitCosts, batteryPerKwhCost: 0 }),
    false,
  );
});
