export const SYSTEM_INCREMENTAL_COST_MODEL_VERSION =
  "PVBR Incremental CAPEX 0.1";

export type SystemOptimizationUnitCosts = {
  moduleUnitCost: number;
  structurePerModuleCost: number;
  inverterUnitCost: number;
  batteryPerKwhCost: number;
};

export type SystemEquipmentQuantities = {
  moduleCount: number;
  inverterCount: number;
  batteryCapacityKwh: number;
};

export type SystemIncrementalCapexBreakdown = {
  modules: number;
  structure: number;
  inverters: number;
  battery: number;
};

export type SystemIncrementalCapexAssessment = {
  version: typeof SYSTEM_INCREMENTAL_COST_MODEL_VERSION;
  baseCapex: number;
  incrementalCapex: number;
  adjustedCapex: number;
  breakdown: SystemIncrementalCapexBreakdown;
  baseline: SystemEquipmentQuantities;
  scenario: SystemEquipmentQuantities;
  unitCosts: SystemOptimizationUnitCosts;
};

const MAX_UNIT_COST = 1_000_000_000;

export function validateSystemOptimizationUnitCosts(
  costs: SystemOptimizationUnitCosts,
) {
  const entries = [
    ["módulo", costs.moduleUnitCost],
    ["estrutura por módulo", costs.structurePerModuleCost],
    ["inversor", costs.inverterUnitCost],
    ["bateria", costs.batteryPerKwhCost],
  ] as const;
  return entries.flatMap(([label, value]) =>
    !Number.isFinite(value) || value < 0 || value > MAX_UNIT_COST
      ? [
          "O custo unitário de " +
            label +
            " deve ficar entre R$ 0 e R$ " +
            MAX_UNIT_COST.toLocaleString("pt-BR") +
            ".",
        ]
      : [],
  );
}

export function fieldSizeUnitCostsAvailable(
  costs: SystemOptimizationUnitCosts | undefined,
) {
  return Boolean(
    costs &&
      costs.moduleUnitCost > 0 &&
      costs.inverterUnitCost > 0,
  );
}

export function inverterUnitCostAvailable(
  costs: SystemOptimizationUnitCosts | undefined,
) {
  return Boolean(costs && costs.inverterUnitCost > 0);
}

export function batteryUnitCostAvailable(
  costs: SystemOptimizationUnitCosts | undefined,
) {
  return Boolean(costs && costs.batteryPerKwhCost > 0);
}

export function calculateIncrementalCapex(options: {
  baseCapex: number;
  baseline: SystemEquipmentQuantities;
  scenario: SystemEquipmentQuantities;
  unitCosts: SystemOptimizationUnitCosts;
}): SystemIncrementalCapexAssessment {
  const errors = validateSystemOptimizationUnitCosts(options.unitCosts);
  if (errors.length) throw new Error(errors[0]);
  if (!Number.isFinite(options.baseCapex) || options.baseCapex <= 0) {
    throw new Error(
      "O CAPEX-base precisa ser positivo para aplicar custos incrementais.",
    );
  }
  const breakdown: SystemIncrementalCapexBreakdown = {
    modules:
      (options.scenario.moduleCount - options.baseline.moduleCount) *
      options.unitCosts.moduleUnitCost,
    structure:
      (options.scenario.moduleCount - options.baseline.moduleCount) *
      options.unitCosts.structurePerModuleCost,
    inverters:
      (options.scenario.inverterCount - options.baseline.inverterCount) *
      options.unitCosts.inverterUnitCost,
    battery:
      (options.scenario.batteryCapacityKwh -
        options.baseline.batteryCapacityKwh) *
      options.unitCosts.batteryPerKwhCost,
  };
  const incrementalCapex =
    breakdown.modules +
    breakdown.structure +
    breakdown.inverters +
    breakdown.battery;
  const adjustedCapex = options.baseCapex + incrementalCapex;
  if (!Number.isFinite(adjustedCapex) || adjustedCapex <= 0) {
    throw new Error(
      "Os custos marginais resultam em CAPEX total nulo ou negativo; revise o CAPEX-base e os preços unitários.",
    );
  }
  return {
    version: SYSTEM_INCREMENTAL_COST_MODEL_VERSION,
    baseCapex: options.baseCapex,
    incrementalCapex,
    adjustedCapex,
    breakdown,
    baseline: { ...options.baseline },
    scenario: { ...options.scenario },
    unitCosts: { ...options.unitCosts },
  };
}
