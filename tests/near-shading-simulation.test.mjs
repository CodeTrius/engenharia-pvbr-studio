import assert from "node:assert/strict";
import test from "node:test";

import {
  createNearShadingBeamLookup,
  defaultSimulationConfiguration,
  generateDemonstrationClimate,
  resolveClimateSite,
  runHourlySimulation,
  SIMULATION_MODEL_VERSION,
} from "../app/simulation.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";

const electrical = {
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

test("a consulta exata preserva uma sombra estreita entre ângulos inteiros", () => {
  const compactElectrical = {
    ...electrical,
    modulesPerString: 1,
    totalStrings: 1,
  };
  const base = createDefaultNearShadingScene(compactElectrical, 0, 0);
  const scene = {
    ...base,
    enabled: true,
    pvField: { ...base.pvField, lowerEdgeHeightM: 0.8 },
    obstacles: [
      {
        id: "narrow-wall",
        name: "Muro estreito",
        kind: "wall",
        xM: 0.15,
        yM: 10,
        widthM: 0.1,
        depthM: 1,
        heightM: 20,
        rotationDeg: 0,
      },
    ],
  };

  const lookup = createNearShadingBeamLookup(scene);

  assert.ok(lookup(45, 2.5).beamLinearFactor < 1);
  assert.equal(lookup(45, 0).beamLinearFactor, 1);
  assert.equal(lookup(45, 5).beamLinearFactor, 1);
});

test("integra a cena 3D ao balanço horário sem misturar a perda elétrica à POA", () => {
  const site = resolveClimateSite("Piracicaba", "SP");
  const dataset = generateDemonstrationClimate(site);
  const configuration = defaultSimulationConfiguration(site.latitude);
  const clearScene = createDefaultNearShadingScene(
    electrical,
    configuration.tiltDeg,
    configuration.azimuthDeg,
  );
  const modeledScene = {
    ...clearScene,
    enabled: true,
    electricalEffectPercent: 100,
    obstacles: [
      {
        id: "north-building",
        name: "Edificação ao norte",
        kind: "building",
        xM: 0,
        yM: 28,
        widthM: 70,
        depthM: 4,
        heightM: 35,
        rotationDeg: 0,
      },
    ],
  };

  const clear = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    clearScene,
  );
  const shaded = runHourlySimulation(
    dataset,
    electrical,
    configuration,
    modeledScene,
  );
  const geometricLoss = shaded.losses.find(
    (loss) => loss.id === "near-shading",
  );
  const electricalLoss = shaded.losses.find(
    (loss) => loss.id === "near-shading-electrical",
  );

  assert.equal(shaded.modelVersion, SIMULATION_MODEL_VERSION);
  assert.ok(shaded.annualEnergyKwh < clear.annualEnergyKwh);
  assert.ok(shaded.annualPoaAfterNearShadingKwhM2 < shaded.annualPoaAfterHorizonKwhM2);
  assert.ok(geometricLoss && geometricLoss.energyKwh > 0);
  assert.ok(electricalLoss && electricalLoss.energyKwh > 0);
  assert.equal(geometricLoss.stage, "irradiance");
  assert.equal(electricalLoss.stage, "dc");
  assert.ok(shaded.nearShadingElectricalLossKwh > 0);
  assert.ok(shaded.nearShadingBlockedHours > 0);
  assert.notEqual(shaded.inputFingerprint, clear.inputFingerprint);
  assert.ok(Math.abs(shaded.energyBalanceResidualKwh) < 0.001);
});
