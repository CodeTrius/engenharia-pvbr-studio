import assert from "node:assert/strict";
import test from "node:test";

import { createDefaultPlantConfiguration } from "../app/plant.ts";
import { createDefaultNearShadingScene } from "../app/shading.ts";
import {
  areaViolationMessage,
  assessSystemArea,
  SYSTEM_AREA_MODEL_VERSION,
} from "../app/system-area.ts";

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

const plant = createDefaultPlantConfiguration(electrical, 20, 0, 0.2);
const scene = createDefaultNearShadingScene(electrical, 20, 0);

test("calcula envelope físico por módulos, pitch, projeção e recuo", () => {
  const withoutSetback = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: scene,
  });
  const withSetback = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: scene,
    constraint: {
      grossAreaM2: withoutSetback.occupiedAreaM2 * 2,
      fieldSetbackM: 1,
      respectSceneObstacles: false,
    },
  });

  assert.equal(withoutSetback.version, SYSTEM_AREA_MODEL_VERSION);
  assert.equal(withoutSetback.fields.length, 1);
  assert.equal(withoutSetback.totalModules, 130);
  assert.equal(withoutSetback.fields[0].rows, 10);
  assert.equal(withoutSetback.fields[0].modulesPerRow, 13);
  assert.ok(withoutSetback.fields[0].widthM > 13);
  assert.ok(withoutSetback.fields[0].depthM > 40);
  assert.ok(withSetback.occupiedAreaM2 > withoutSetback.occupiedAreaM2);
  assert.ok(withSetback.feasible);
});

test("recusa ocupação acima da área útil com mensagem auditável", () => {
  const reference = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: scene,
  });
  const assessment = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: scene,
    constraint: {
      grossAreaM2: reference.occupiedAreaM2 - 1,
      fieldSetbackM: 0,
      respectSceneObstacles: false,
    },
  });

  assert.equal(assessment.feasible, false);
  assert.ok(assessment.utilizationPercent > 100);
  assert.match(areaViolationMessage(assessment), /acima dos .* m² úteis/u);
});

test("reserva obstáculos da cena e bloqueia sobreposição física", () => {
  const sceneWithObstacle = {
    ...scene,
    obstacles: [
      {
        id: "casa-1",
        name: "Casa existente",
        kind: "building",
        xM: 0,
        yM: 0,
        widthM: 8,
        depthM: 6,
        heightM: 4,
        rotationDeg: 0,
      },
    ],
  };
  const assessment = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: sceneWithObstacle,
    constraint: {
      grossAreaM2: 10_000,
      fieldSetbackM: 0.5,
      respectSceneObstacles: true,
    },
  });

  assert.equal(assessment.obstacleReservedAreaM2, 48);
  assert.equal(assessment.collisions.length, 1);
  assert.equal(assessment.collisions[0].kind, "field-obstacle");
  assert.equal(assessment.feasible, false);
  assert.match(areaViolationMessage(assessment), /Casa existente/u);
});

test("não reserva obstáculo fora da opção explícita", () => {
  const sceneWithTree = {
    ...scene,
    obstacles: [
      {
        id: "arvore-1",
        name: "Árvore",
        kind: "tree",
        xM: 0,
        yM: 0,
        diameterM: 4,
        heightM: 8,
      },
    ],
  };
  const assessment = assessSystemArea({
    plantConfiguration: plant,
    sceneConfiguration: sceneWithTree,
    constraint: {
      grossAreaM2: 10_000,
      fieldSetbackM: 0,
      respectSceneObstacles: false,
    },
  });

  assert.equal(assessment.obstacleReservedAreaM2, 0);
  assert.deepEqual(assessment.collisions, []);
  assert.ok(assessment.feasible);
});
