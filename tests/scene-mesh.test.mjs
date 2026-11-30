import assert from "node:assert/strict";
import test from "node:test";

import { parseWavefrontObj } from "../app/scene-mesh.ts";
import {
  calculateNearShadingFactors,
  createDefaultNearShadingScene,
  normalizeNearShadingScene,
  validateNearShadingScene,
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

const wallObj = [
  "# parede vertical arbitrária",
  "v 5 -5 0",
  "v 5 5 0",
  "v 5 5 10",
  "v 5 -5 10",
  "f 1 2 3 4",
].join("\n");

test("importa OBJ, triangula polígonos e normaliza a base", () => {
  const parsed = parseWavefrontObj(wallObj, { label: "parede.obj" });
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.obstacle.kind, "mesh");
  assert.equal(parsed.obstacle.vertices.length, 4);
  assert.equal(parsed.obstacle.triangles.length, 2);
  assert.equal(parsed.obstacle.xM, 5);
  assert.equal(parsed.obstacle.yM, 0);
  assert.equal(parsed.obstacle.heightM, 10);
});

test("rejeita face OBJ que referencia vértice inexistente", () => {
  const parsed = parseWavefrontObj("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 9");
  assert.equal(parsed.obstacle, null);
  assert.ok(parsed.errors.some((error) => /face OBJ inválida/i.test(error)));
});

test("malha arbitrária participa do ray casting e sobrevive à normalização", () => {
  const mesh = parseWavefrontObj(wallObj, { label: "parede.obj" }).obstacle;
  const scene = createDefaultNearShadingScene(electrical, 20, 180);
  scene.enabled = true;
  scene.obstacles = [mesh];
  const normalized = normalizeNearShadingScene(scene, electrical, 20, 180);
  assert.equal(normalized.obstacles[0].kind, "mesh");
  assert.equal(validateNearShadingScene(normalized, electrical).some((issue) => issue.severity === "error"), false);
  assert.ok(calculateNearShadingFactors(normalized, 20, 90).shadedFraction > 0.9);
});
