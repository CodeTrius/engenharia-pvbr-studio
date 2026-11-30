import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateNearShadingDiffuseFactors,
  calculateNearShadingFactors,
  calculateNearShadingSubstringMask,
  canonicalNearShadingScene,
  createDefaultNearShadingScene,
  nearShadingSceneFingerprint,
  nearShadingSceneForSubarray,
  normalizeNearShadingScene,
  projectObstacleShadowToGround,
  solarDirectionVector,
  validateNearShadingScene,
} from "../app/shading.ts";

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

function compactScene(obstacles = []) {
  const scene = createDefaultNearShadingScene(
    { ...electrical, modulesPerString: 1, totalStrings: 1 },
    0,
    0,
  );
  return {
    ...scene,
    enabled: true,
    pvField: {
      ...scene.pvField,
      rows: 1,
      modulesPerRow: 1,
      rowPitchM: 3,
      lowerEdgeHeightM: 0.8,
    },
    obstacles,
  };
}

test("usa a convenção cardinal local ENU", () => {
  const north = solarDirectionVector(0, 0);
  const east = solarDirectionVector(0, 90);
  const zenith = solarDirectionVector(90, 247);

  assert.ok(Math.abs(north.x) < 1e-12);
  assert.ok(Math.abs(north.y - 1) < 1e-12);
  assert.ok(Math.abs(north.z) < 1e-12);
  assert.ok(Math.abs(east.x - 1) < 1e-12);
  assert.ok(Math.abs(east.y) < 1e-12);
  assert.ok(Math.abs(zenith.x) < 1e-12);
  assert.ok(Math.abs(zenith.y) < 1e-12);
  assert.ok(Math.abs(zenith.z - 1) < 1e-12);
});

test("cria defaults vinculados ao módulo e ao arranjo elétrico", () => {
  const scene = createDefaultNearShadingScene(electrical, 22, 15);

  assert.equal(scene.schemaVersion, 3);
  assert.equal(scene.coordinateSystem, "local-ENU");
  assert.equal(scene.enabled, false);
  assert.equal(scene.moduleGeometry.widthM, 1.134);
  assert.equal(scene.moduleGeometry.heightM, 2.278);
  assert.equal(scene.pvField.rows, electrical.totalStrings);
  assert.equal(scene.pvField.modulesPerRow, electrical.modulesPerString);
  assert.equal(scene.pvField.tiltDeg, 22);
  assert.equal(scene.pvField.azimuthDeg, 15);
  assert.equal(scene.pvFields.length, 1);
  assert.equal(scene.pvFields[0].subarrayId, scene.pvField.subarrayId);
  const validations = validateNearShadingScene(scene, electrical);
  assert.equal(
    validations.some((validation) => validation.severity === "error"),
    false,
  );
  assert.ok(
    validations.some((validation) => validation.id === "partition-upper-bound"),
  );
});

test("normaliza entrada parcial com ou sem configuração elétrica", () => {
  const withoutElectrical = normalizeNearShadingScene({
    enabled: true,
    moduleGeometry: { widthM: 1.2, heightM: 2.4 },
    pvField: { rows: 3, modulesPerRow: 7, tiltDeg: 18, azimuthDeg: 90 },
  });
  const withElectrical = normalizeNearShadingScene(
    null,
    electrical,
    25,
    180,
  );
  const migratedElectrical = normalizeNearShadingScene(
    {
      moduleGeometry: { widthM: 9, heightM: 9 },
      pvField: { rows: 2, modulesPerRow: 4, tiltDeg: 25, azimuthDeg: 180 },
    },
    electrical,
    25,
    180,
  );

  assert.equal(withoutElectrical.pvField.rows, 3);
  assert.equal(withoutElectrical.pvField.modulesPerRow, 7);
  assert.equal(withoutElectrical.moduleGeometry.widthM, 1.2);
  assert.equal(withElectrical.pvField.rows, electrical.totalStrings);
  assert.equal(withElectrical.pvField.modulesPerRow, electrical.modulesPerString);
  assert.equal(withElectrical.pvField.tiltDeg, 25);
  assert.equal(withElectrical.pvField.azimuthDeg, 180);
  assert.equal(migratedElectrical.moduleGeometry.widthM, 1.134);
  assert.equal(migratedElectrical.moduleGeometry.heightM, 2.278);
  assert.equal(migratedElectrical.pvField.rows, electrical.totalStrings);
  assert.equal(
    migratedElectrical.pvField.modulesPerRow,
    electrical.modulesPerString,
  );
});

test("cena desativada ou sem obstáculos mantém todos os fatores unitários", () => {
  const empty = compactScene();
  const disabled = {
    ...compactScene([
      {
        id: "building-1",
        name: "Edificação",
        kind: "building",
        xM: 0,
        yM: 2,
        heightM: 10,
        widthM: 2,
        depthM: 1,
        rotationDeg: 0,
      },
    ]),
    enabled: false,
  };

  for (const scene of [empty, disabled]) {
    const beam = calculateNearShadingFactors(scene, 45, 0);
    const diffuse = calculateNearShadingDiffuseFactors(scene);
    assert.equal(beam.beamLinearFactor, 1);
    assert.equal(beam.beamElectricalFactor, 1);
    assert.equal(beam.combinedBeamFactor, 1);
    assert.equal(diffuse.skyDiffuseFactor, 1);
    assert.equal(diffuse.albedoFactor, 1);
  }
});

test("obstáculo na direção do Sol bloqueia e no lado oposto não bloqueia", () => {
  const building = {
    id: "building-1",
    name: "Edificação norte",
    kind: "building",
    xM: 0,
    yM: 2,
    heightM: 10,
    widthM: 2,
    depthM: 1,
    rotationDeg: 0,
  };
  const blocked = calculateNearShadingFactors(
    compactScene([building]),
    45,
    0,
  );
  const clear = calculateNearShadingFactors(
    compactScene([{ ...building, id: "building-2", yM: -2 }]),
    45,
    0,
  );

  assert.ok(blocked.shadedFraction > 0.99);
  assert.equal(blocked.beamLinearFactor, 0);
  assert.equal(clear.shadedFraction, 0);
  assert.equal(clear.beamLinearFactor, 1);
});

test("broad-phase conservador mantém cilindros e prismas rotacionados candidatos", () => {
  const obstacles = [
    {
      id: "tree-1",
      name: "Árvore norte",
      kind: "tree",
      xM: 0,
      yM: 2,
      heightM: 10,
      diameterM: 2,
    },
    {
      id: "wall-1",
      name: "Muro rotacionado",
      kind: "wall",
      xM: 0,
      yM: 2,
      heightM: 10,
      widthM: 4,
      depthM: 0.2,
      rotationDeg: 45,
    },
  ];

  for (const obstacle of obstacles) {
    const factors = calculateNearShadingFactors(
      compactScene([obstacle]),
      45,
      0,
    );
    assert.equal(factors.shadedFraction, 1);
  }
});

test("efeito elétrico por string é um limite adicional configurável", () => {
  const base = createDefaultNearShadingScene(
    { ...electrical, modulesPerString: 1, totalStrings: 2 },
    0,
    0,
  );
  const obstacle = {
    id: "wall-1",
    name: "Faixa estreita",
    kind: "wall",
    xM: -0.28,
    yM: 5,
    heightM: 30,
    widthM: 0.32,
    depthM: 1,
    rotationDeg: 0,
  };
  const scene = {
    ...base,
    enabled: true,
    electricalEffectPercent: 100,
    pvField: {
      ...base.pvField,
      rows: 2,
      modulesPerRow: 1,
      lowerEdgeHeightM: 0.8,
    },
    obstacles: [obstacle],
  };
  const upperBound = calculateNearShadingFactors(scene, 45, 0);
  const linearOnly = calculateNearShadingFactors(
    { ...scene, electricalEffectPercent: 0 },
    45,
    0,
  );

  assert.ok(upperBound.shadedFraction > 0);
  assert.ok(upperBound.shadedFraction < 1);
  assert.ok(
    upperBound.beamElectricalFactor <= upperBound.beamLinearFactor,
  );
  assert.ok(upperBound.combinedBeamFactor <= upperBound.beamLinearFactor);
  assert.ok(upperBound.electricalAdditionalLossFraction > 0);
  assert.equal(linearOnly.combinedBeamFactor, linearOnly.beamLinearFactor);
});

test("considera o sombreamento mútuo entre fileiras mesmo sem obstáculos externos", () => {
  const scene = createDefaultNearShadingScene(
    { ...electrical, totalStrings: 2 },
    20,
    0,
  );
  scene.pvField.rowPitchM = 2.5;

  const lowSun = calculateNearShadingFactors(scene, 5, 0);
  const highSun = calculateNearShadingFactors(scene, 45, 0);

  assert.ok(lowSun.shadedFraction > 0);
  assert.equal(lowSun.affectedStrings, 1);
  assert.equal(highSun.shadedFraction, 0);
});

test("canonicalização e fingerprint não dependem da ordem dos obstáculos", () => {
  const building = {
    id: "building-1",
    name: "Prédio",
    kind: "building",
    xM: 4,
    yM: 5,
    heightM: 8,
    widthM: 6,
    depthM: 5,
    rotationDeg: 360,
  };
  const tree = {
    id: "tree-1",
    name: "Árvore",
    kind: "tree",
    xM: -3,
    yM: 2,
    heightM: 7,
    diameterM: 4,
  };
  const first = compactScene([building, tree]);
  const second = compactScene([tree, building]);

  assert.deepEqual(
    canonicalNearShadingScene(first),
    canonicalNearShadingScene(second),
  );
  assert.equal(
    nearShadingSceneFingerprint(first),
    nearShadingSceneFingerprint(second),
  );
});

test("fingerprint da cena não depende do campo selecionado no editor", () => {
  const primaryScene = createDefaultNearShadingScene(electrical, 22, 0);
  const secondField = {
    ...primaryScene.pvField,
    id: "campo-2",
    subarrayId: "campo-2",
    label: "Campo 2",
    originEastM: 30,
  };
  const multiFieldScene = {
    ...primaryScene,
    pvFields: [primaryScene.pvField, secondField],
  };
  const selectedSecond = nearShadingSceneForSubarray(
    multiFieldScene,
    "campo-2",
  );

  assert.ok(selectedSecond);
  assert.equal(
    nearShadingSceneFingerprint(multiFieldScene),
    nearShadingSceneFingerprint(selectedSecond),
  );
});

test("projeção de sombra cai no sentido oposto ao azimute solar", () => {
  const obstacle = {
    id: "tree-1",
    name: "Árvore",
    kind: "tree",
    xM: 0,
    yM: 0,
    heightM: 5,
    diameterM: 2,
  };
  const polygon = projectObstacleShadowToGround(obstacle, 45, 0);
  const minimumNorth = Math.min(...polygon.map((point) => point.yM));
  const maximumNorth = Math.max(...polygon.map((point) => point.yM));

  assert.ok(polygon.length >= 4);
  assert.ok(minimumNorth < -5.9);
  assert.ok(maximumNorth <= 1 + 1e-12);
});

test("projeta máscara determinística por submódulo a partir da cena", () => {
  const building = {
    id: "building-mask",
    name: "Edificação norte",
    kind: "building",
    xM: 0,
    yM: 2,
    heightM: 10,
    widthM: 2,
    depthM: 1,
    rotationDeg: 0,
  };
  const blockedScene = compactScene([building]);
  const blocked = calculateNearShadingSubstringMask(
    blockedScene,
    45,
    0,
    3,
  );
  const repeated = calculateNearShadingSubstringMask(
    blockedScene,
    45,
    0,
    3,
  );
  const clear = calculateNearShadingSubstringMask(
    compactScene([{ ...building, id: "building-south", yM: -2 }]),
    45,
    0,
    3,
  );

  assert.deepEqual(blocked.visibilityFactors, [0, 0, 0]);
  assert.equal(blocked.shadedSubstringCount, 3);
  assert.equal(blocked.sampleCount, 6);
  assert.equal(blocked.signature, repeated.signature);
  assert.deepEqual(clear.visibilityFactors, [1, 1, 1]);
  assert.equal(clear.shadedSubstringCount, 0);
  assert.notEqual(blocked.signature, clear.signature);
});

test("máscara por submódulo captura sombra mútua de baixa elevação", () => {
  const scene = createDefaultNearShadingScene(
    { ...electrical, modulesPerString: 1, totalStrings: 2 },
    20,
    0,
  );
  scene.pvField.rowPitchM = 2.5;

  const lowSun = calculateNearShadingSubstringMask(scene, 5, 0, 3);
  const highSun = calculateNearShadingSubstringMask(scene, 45, 0, 3);

  assert.ok(lowSun.shadedSubstringCount > 0);
  assert.ok(lowSun.shadedSubstringCount < lowSun.visibilityFactors.length);
  assert.equal(highSun.shadedSubstringCount, 0);
});

test("integração difusa é determinística e permanece entre zero e um", () => {
  const scene = compactScene([
    {
      id: "building-1",
      name: "Edificação",
      kind: "building",
      xM: 0,
      yM: 2,
      heightM: 10,
      widthM: 4,
      depthM: 1,
      rotationDeg: 0,
    },
  ]);
  scene.pvField.tiltDeg = 30;
  const first = calculateNearShadingDiffuseFactors(scene);
  const second = calculateNearShadingDiffuseFactors(scene);

  assert.deepEqual(first, second);
  assert.ok(first.skyDiffuseFactor >= 0 && first.skyDiffuseFactor <= 1);
  assert.ok(first.albedoFactor >= 0 && first.albedoFactor <= 1);
  assert.ok(first.skyDiffuseFactor < 1);
  assert.ok(first.surfaceSampleCount > 0);
  assert.ok(first.skyDirectionCount > 0);
  assert.ok(first.albedoDirectionCount > 0);
});

test("validação bloqueia vínculo elétrico e geometria inválidos", () => {
  const scene = createDefaultNearShadingScene(electrical, 20, 0);
  const invalid = {
    ...scene,
    enabled: true,
    electricalEffectPercent: 120,
    pvField: {
      ...scene.pvField,
      rows: 2,
      modulesPerRow: 3,
      rowPitchM: -1,
    },
    obstacles: [
      {
        id: "tree-1",
        name: "Árvore",
        kind: "tree",
        xM: 0,
        yM: 1,
        heightM: 5,
        diameterM: -2,
      },
    ],
  };
  const validations = validateNearShadingScene(invalid, electrical);

  assert.ok(validations.some((item) => item.id === "row-pitch"));
  assert.ok(validations.some((item) => item.id === "electrical-effect"));
  assert.ok(validations.some((item) => item.id === "string-row-mismatch"));
  assert.ok(validations.some((item) => item.id === "module-count-mismatch"));
  assert.ok(validations.some((item) => item.id.startsWith("tree-diameter")));
  assert.ok(validations.some((item) => item.id === "opaque-tree-proxy"));
  assert.ok(validations.some((item) => item.id === "partition-upper-bound"));
});
