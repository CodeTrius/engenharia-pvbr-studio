import assert from "node:assert/strict";
import test from "node:test";

import {
  canonicalSceneTerrain,
  parseTerrainCsv,
  parseTerrainKml,
  terrainCrossAxisTiltsDeg,
  terrainElevationAt,
  terrainFingerprint,
  validateSceneTerrain,
} from "../app/terrain.ts";
import {
  calculateNearShadingFactors,
  createDefaultNearShadingScene,
  nearShadingSceneFingerprint,
} from "../app/shading.ts";

const electrical = {
  moduleId: "pvbr-topcon-580",
  inverterId: "pvbr-string-60",
  modulesPerString: 2,
  totalStrings: 1,
  inverterCount: 1,
  minimumAmbientTemperatureC: -5,
  minimumCellOperatingTemperatureC: 20,
  maximumCellTemperatureC: 70,
  shortCircuitSafetyFactor: 1.25,
};

test("importa grade XYZ, triangula células e interpola a cota", () => {
  const parsed = parseTerrainCsv([
    "East;North;Elevation",
    "0;0;100",
    "10;0;110",
    "0;10;120",
    "10;10;130",
  ].join("\n"), "levantamento.csv");
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.terrain.kind, "triangulated");
  assert.equal(parsed.terrain.vertices.length, 4);
  assert.equal(parsed.terrain.triangles.length, 2);
  assert.equal(terrainElevationAt(parsed.terrain, 5, 5), 115);
  assert.equal(validateSceneTerrain(parsed.terrain).some((issue) => issue.severity === "error"), false);
});

test("aceita nuvem irregular (TIN arbitrário) e aglutina coordenada duplicada", () => {
  const irregular = parseTerrainCsv("X;Y;Z\n0;0;0\n10;0;1\n0;10;2", "irregular.csv");
  assert.equal(irregular.terrain.kind, "triangulated");
  assert.equal(irregular.terrain.triangles.length, 1);
  const duplicate = parseTerrainCsv("X;Y;Z\n0;0;0\n0;0;1\n0;10;2\n10;0;3", "duplicado.csv");
  assert.equal(duplicate.terrain.kind, "triangulated");
  assert.equal(duplicate.warnings.length, 1);
  assert.match(duplicate.warnings[0], /sobreposta/i);
});

test("ancora KML na coordenada do projeto sem depender da ordem dos pontos", () => {
  const anchor = { latitude: -23, longitude: -46 };
  const first = parseTerrainKml(
    "<kml><coordinates>-46.0001,-23.0001,100 -45.9999,-23.0001,110 -46,-22.9999,120</coordinates></kml>",
    "levantamento.kml",
    anchor,
  );
  const reordered = parseTerrainKml(
    "<kml><coordinates>-46,-22.9999,120 -46.0001,-23.0001,100 -45.9999,-23.0001,110</coordinates></kml>",
    "levantamento-reordenado.kml",
    anchor,
  );
  assert.deepEqual(first.errors, []);
  assert.deepEqual(reordered.errors, []);
  assert.equal(first.terrain.kind, "triangulated");
  assert.equal(reordered.terrain.kind, "triangulated");
  assert.equal(terrainFingerprint(first.terrain), terrainFingerprint(reordered.terrain));
  assert.ok(Math.abs(terrainElevationAt(first.terrain, 0, 0) - 112.5) < 1e-6);
});

test("rejeita KML sem âncora geográfica válida", () => {
  const parsed = parseTerrainKml(
    "<kml><coordinates>-46,-23,100 -45.999,-23,101 -46,-22.999,102</coordinates></kml>",
  );
  assert.equal(parsed.terrain, null);
  assert.match(parsed.errors[0], /latitude e longitude válidas/i);
});

test("preserva cross-axis configurado no plano e deriva o sinal no terreno", () => {
  const centers = [
    { eastM: 5, northM: 0 },
    { eastM: 0, northM: 0 },
    { eastM: -5, northM: 0 },
  ];
  assert.deepEqual(
    terrainCrossAxisTiltsDeg({ kind: "flat", elevationM: 0 }, centers, 5, 7),
    [7, 7, 7],
  );
  const terrain = {
    kind: "triangulated",
    vertices: [
      { eastM: -10, northM: -10, elevationM: 10 },
      { eastM: 10, northM: -10, elevationM: 0 },
      { eastM: -10, northM: 10, elevationM: 10 },
      { eastM: 10, northM: 10, elevationM: 0 },
    ],
    triangles: [[0, 1, 3], [0, 3, 2]],
  };
  const tilts = terrainCrossAxisTiltsDeg(terrain, centers, 5, 0);
  const expected = Math.atan2(2.5, 5) * (180 / Math.PI);
  tilts.forEach((tilt) => assert.ok(Math.abs(tilt - expected) < 1e-6));
});

test("fingerprint do terreno independe da ordem dos vértices e faces", () => {
  const original = {
    kind: "triangulated",
    vertices: [
      { eastM: 0, northM: 0, elevationM: 0 },
      { eastM: 10, northM: 0, elevationM: 1 },
      { eastM: 0, northM: 10, elevationM: 2 },
      { eastM: 10, northM: 10, elevationM: 3 },
    ],
    triangles: [[0, 1, 3], [0, 3, 2]],
  };
  const canonical = canonicalSceneTerrain(original);
  const reordered = {
    kind: "triangulated",
    vertices: [...canonical.vertices].reverse(),
    triangles: canonical.triangles.map((triangle) => triangle.map((index) => canonical.vertices.length - 1 - index)).reverse(),
  };
  assert.equal(terrainFingerprint(original), terrainFingerprint(reordered));
});

test("relevo a montante bloqueia o feixe e entra no fingerprint da cena", () => {
  const scene = createDefaultNearShadingScene(electrical, 20, 180);
  const flatFingerprint = nearShadingSceneFingerprint(scene);
  scene.terrain = {
    kind: "triangulated",
    vertices: [
      { eastM: -5, northM: -10, elevationM: 0 },
      { eastM: 0, northM: -10, elevationM: 0 },
      { eastM: 5, northM: -10, elevationM: 10 },
      { eastM: 10, northM: -10, elevationM: 0 },
      { eastM: -5, northM: 10, elevationM: 0 },
      { eastM: 0, northM: 10, elevationM: 0 },
      { eastM: 5, northM: 10, elevationM: 10 },
      { eastM: 10, northM: 10, elevationM: 0 },
    ],
    triangles: [
      [0, 1, 5], [0, 5, 4],
      [1, 2, 6], [1, 6, 5],
      [2, 3, 7], [2, 7, 6],
    ],
  };
  const shaded = calculateNearShadingFactors(scene, 20, 90);
  assert.ok(shaded.shadedFraction > 0.9);
  assert.notEqual(nearShadingSceneFingerprint(scene), flatFingerprint);
});
