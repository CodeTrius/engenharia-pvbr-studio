import assert from "node:assert/strict";
import test from "node:test";

import {
  COPPER_RESISTIVITY_OHM_MM2_PER_M,
  calculateDcWiringLosses,
} from "../app/cables.ts";
import { resolveModule } from "../app/electrical.ts";

const electrical = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 1,
  totalStrings: 3,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

function field({
  id = "field-1",
  originEastM = 0,
  originNorthM = 0,
  rows = 3,
  modulesPerRow = 1,
  rowPitchM = 10,
} = {}) {
  return {
    id,
    subarrayId: id,
    label: id,
    originEastM,
    originNorthM,
    rows,
    modulesPerRow,
    rowPitchM,
    moduleGapM: 0,
    lowerEdgeHeightM: 0.8,
    centerHeightM: 1.2,
    tiltDeg: 0,
    azimuthDeg: 0,
    moduleWidthM: 1,
    moduleHeightM: 2,
  };
}

function scene(fields) {
  return {
    schemaVersion: 3,
    enabled: false,
    coordinateSystem: "local-ENU",
    terrain: { kind: "flat", elevationM: 0 },
    moduleGeometry: {
      widthM: fields[0].moduleWidthM,
      heightM: fields[0].moduleHeightM,
      orientation: "portrait",
    },
    pvField: fields[0],
    pvFields: fields,
    obstacles: [],
    electricalEffectPercent: 100,
    inverterPositionM: { eastM: 0, northM: 0 },
  };
}

function plant(entries) {
  return {
    schemaVersion: 4,
    subarrays: entries.map(({ id, electrical: entryElectrical = electrical }) => ({
      id,
      label: id,
      electrical: entryElectrical,
    })),
  };
}

test("centraliza as fileiras na origem ENU usada pela cena 3D", () => {
  const pvField = field();
  const result = calculateDcWiringLosses(
    scene([pvField]),
    plant([{ id: pvField.subarrayId }]),
    4,
  );

  // Três fileiras em +10, 0 e -10 m. Cada string possui ida e volta.
  assert.equal(result.daisyChainMeters, 0);
  assert.equal(result.trunkMeters, 40);
  assert.equal(result.totalMeters, 40);
  assert.ok(
    Math.abs(
      result.resistanceOhm -
        (COPPER_RESISTIVITY_OHM_MM2_PER_M * 40) / 4,
    ) < 1e-12,
  );
});

test("soma todos os campos mesmo quando a cena de sombras está desativada", () => {
  const first = field({
    id: "field-1",
    originEastM: 10,
    rows: 1,
  });
  const secondElectrical = {
    ...electrical,
    modulesPerString: 1,
    totalStrings: 1,
  };
  const second = field({
    id: "field-2",
    originEastM: 20,
    rows: 1,
  });
  const result = calculateDcWiringLosses(
    scene([first, second]),
    plant([
      { id: first.subarrayId, electrical: secondElectrical },
      { id: second.subarrayId, electrical: secondElectrical },
    ]),
    4,
  );
  const moduleSpec = resolveModule(secondElectrical);
  const expectedResistance =
    (COPPER_RESISTIVITY_OHM_MM2_PER_M * 60) / 4;
  const expectedLossW = moduleSpec.impA ** 2 * expectedResistance;

  assert.equal(result.trunkMeters, 60);
  assert.equal(result.nominalPowerKw, (2 * moduleSpec.pmaxW) / 1000);
  assert.ok(Math.abs(result.ohmicLossStcKw - expectedLossW / 1000) < 1e-12);
  assert.ok(result.ohmicLossStcPercent > 0);
});

test("duplicar a seção reduz resistência e perda STC pela metade", () => {
  const pvField = field();
  const selectedPlant = plant([{ id: pvField.subarrayId }]);
  const atFour = calculateDcWiringLosses(
    scene([pvField]),
    selectedPlant,
    4,
  );
  const atEight = calculateDcWiringLosses(
    scene([pvField]),
    selectedPlant,
    8,
  );

  assert.ok(Math.abs(atEight.resistanceOhm * 2 - atFour.resistanceOhm) < 1e-12);
  assert.ok(
    Math.abs(atEight.ohmicLossStcPercent * 2 - atFour.ohmicLossStcPercent) <
      1e-12,
  );
});

test("recusa seção inválida e campo sem vínculo elétrico", () => {
  const pvField = field();
  const selectedScene = scene([pvField]);
  const selectedPlant = plant([{ id: pvField.subarrayId }]);

  assert.throws(
    () => calculateDcWiringLosses(selectedScene, selectedPlant, 0),
    /maior que zero/i,
  );
  assert.throws(
    () => calculateDcWiringLosses(selectedScene, selectedPlant, -4),
    /maior que zero/i,
  );
  assert.throws(
    () =>
      calculateDcWiringLosses(
        selectedScene,
        plant([{ id: "field-ausente" }]),
        4,
      ),
    /não está vinculado/i,
  );
});
