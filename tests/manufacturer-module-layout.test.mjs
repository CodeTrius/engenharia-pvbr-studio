import assert from "node:assert/strict";
import test from "node:test";

import {
  findInverter,
  findModule,
  withEquipmentSnapshots,
} from "../app/electrical.ts";
import {
  applyAutomaticNearShadingMask,
  calculateModuleLayout,
  createDefaultModuleLayout,
  createRegularRowSubstringMask,
  normalizeModuleLayout,
} from "../app/module-layout.ts";
import {
  MODULE_CELL_TOPOLOGY_MODEL_VERSION,
  buildCellLevelModuleSampler,
  inferManufacturerModuleTopology,
  validateManufacturerModuleTopology,
} from "../app/module-topology.ts";

const oneDiode = {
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
  reverseCharacteristic: {
    aRevQuadraticCoefficientAperV2: 1.1,
    quadraticCoefficientAperV2: 1.1,
    coefficientSource: "ARev",
    bypassDiodeResistanceOhm: 0.01,
    bypassDiodeForwardVoltageV: 0.7,
    breakdownVoltageV: 1.5,
  },
};

const baseModule = {
  ...findModule("pvbr-topcon-580"),
  id: "manufacturer-topology-test",
  cellsInSeries: 72,
  bypassDiodeCount: 3,
  oneDiode,
};

const baseElectrical = {
  moduleId: baseModule.id,
  inverterId: "pvbr-string-60",
  modulesPerString: 1,
  totalStrings: 1,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

function electricalFor(moduleSpec) {
  return withEquipmentSnapshots(
    { ...baseElectrical, moduleId: moduleSpec.id },
    moduleSpec,
    findInverter("pvbr-string-60"),
  );
}

test("infere o circuito industrial 144 half-cut como três seções com dois caminhos", () => {
  const topology = inferManufacturerModuleTopology({
    ...baseModule,
    technology: "N-type · 144 meias-células",
  });

  assert.equal(topology.modelVersion, MODULE_CELL_TOPOLOGY_MODEL_VERSION);
  assert.equal(topology.kind, "half-cut");
  assert.equal(topology.cellColumns, 6);
  assert.equal(topology.cellRows, 24);
  assert.equal(topology.bypassSections.length, 3);
  assert.ok(
    topology.bypassSections.every(
      (section) =>
        section.parallelPaths.length === 2 &&
        section.parallelPaths.every((path) => path.cellIndexes.length === 24),
    ),
  );
  assert.deepEqual(validateManufacturerModuleTopology(topology), []);
});

test("infere 72 full-cell como três grupos de 24 células em série", () => {
  const topology = inferManufacturerModuleTopology({
    ...baseModule,
    technology: "Mono-c-Si · 72 células",
  });

  assert.equal(topology.kind, "full-cell");
  assert.equal(topology.cellColumns, 6);
  assert.equal(topology.cellRows, 12);
  assert.ok(
    topology.bypassSections.every(
      (section) =>
        section.parallelPaths.length === 1 &&
        section.parallelPaths[0].cellIndexes.length === 24,
    ),
  );
  assert.deepEqual(validateManufacturerModuleTopology(topology), []);
});

test("migra layout 0.5 sem fabricar uma máscara celular antiga", () => {
  const electrical = electricalFor({
    ...baseModule,
    technology: "Mono-c-Si · 72 células",
  });
  const current = createDefaultModuleLayout("campo", electrical);
  const legacy = {
    ...current,
    schemaVersion: 2,
  };
  delete legacy.moduleTopology;

  const migrated = normalizeModuleLayout(legacy, "campo", electrical);
  assert.equal(migrated.schemaVersion, 3);
  assert.equal(migrated.moduleTopology.kind, "full-cell");
  assert.equal(
    migrated.strings[0].modules[0].cellIrradianceFactors,
    undefined,
    "fatores antigos por diodo devem ser expandidos somente no cálculo",
  );
});

test("sombra fina da cena chega às células e diferencia full-cell de half-cut", () => {
  const fullModule = {
    ...baseModule,
    id: "full-cell-test",
    technology: "Mono-c-Si · 72 células",
  };
  const halfModule = {
    ...baseModule,
    id: "half-cut-test",
    technology: "N-type · 144 meias-células",
  };
  const fullElectrical = electricalFor(fullModule);
  const halfElectrical = electricalFor(halfModule);
  const fullLayout = createDefaultModuleLayout("full", fullElectrical);
  const halfLayout = createDefaultModuleLayout("half", halfElectrical);
  const shadeBottomHalf = (layout) => {
    const topology = layout.moduleTopology;
    const count = topology.cellRows * topology.cellColumns;
    return applyAutomaticNearShadingMask(
      layout,
      createRegularRowSubstringMask(
        1,
        1,
        count,
        0.5,
        topology.cellColumns,
        topology.cellRows,
      ),
      800,
      200,
    );
  };

  const fullShaded = shadeBottomHalf(fullLayout);
  const halfShaded = shadeBottomHalf(halfLayout);
  assert.equal(
    fullShaded.strings[0].modules[0].cellIrradianceFactors.length,
    72,
  );
  assert.equal(
    halfShaded.strings[0].modules[0].cellIrradianceFactors.length,
    144,
  );

  const fullResult = calculateModuleLayout(
    fullShaded,
    fullElectrical,
    1000,
    45,
  );
  const halfResult = calculateModuleLayout(
    halfShaded,
    halfElectrical,
    1000,
    45,
  );
  assert.equal(fullResult.modelVersion, "PVBR Module Layout 1.0");
  assert.equal(halfResult.topologyKind, "half-cut");
  assert.ok(
    halfResult.arrayMppPowerW > fullResult.arrayMppPowerW * 1.15,
    `half-cut ${halfResult.arrayMppPowerW.toFixed(1)} W contra full-cell ${fullResult.arrayMppPowerW.toFixed(1)} W`,
  );
});

test("ramo reverso publica bypass, Zener e triagem térmica no ponto analisado", () => {
  const moduleSpec = {
    ...baseModule,
    technology: "Mono-c-Si · 72 células",
  };
  const topology = {
    ...inferManufacturerModuleTopology(moduleSpec),
    source: "manufacturer",
    cellThermalResistanceCPerW: 10,
    hotSpotTemperatureLimitC: 60,
  };
  const factors = Array.from(
    { length: topology.cellRows * topology.cellColumns },
    () => 1,
  );
  factors[topology.bypassSections[0].parallelPaths[0].cellIndexes[0]] = 0.02;
  const sampler = buildCellLevelModuleSampler(
    moduleSpec,
    topology,
    factors,
    1000,
    45,
    0.7,
    0.01,
  );
  const diagnostics = sampler.diagnosticsAtCurrent(15);

  assert.ok(diagnostics.activeBypassDiodeCount >= 1);
  assert.ok(diagnostics.reverseBiasedCellCount >= 1);
  assert.ok(diagnostics.zenerClampedCellCount >= 1);
  assert.ok(diagnostics.maxCellDissipationW > 0);
  assert.ok(diagnostics.estimatedMaxCellTemperatureC > 45);
});
