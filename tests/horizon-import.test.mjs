import assert from "node:assert/strict";
import test from "node:test";

import { interpolateHorizonElevation } from "../app/horizon.ts";
import {
  HORIZON_IMPORT_VERSION,
  detectHorizonFormat,
  importHorizonProfile,
} from "../app/horizon-import.ts";

/** Duas colunas, azimute de bússola de 0 a 350. Formato usual do PVGIS. */
const compassFile = [
  "# PVGIS horizon profile",
  "A,H_hor",
  ...Array.from({ length: 36 }, (_, index) => {
    const azimuth = index * 10;
    // Morro a leste: elevação alta perto de 90°.
    const elevation = azimuth >= 60 && azimuth <= 120 ? 20 : 3;
    return `${azimuth},${elevation}`;
  }),
].join("\n");

/**
 * Mesma barreira física na convenção PVsyst tal como o projeto já a define em
 * `pvsystAzimuthToCompass`: sentido invertido em relação à bússola, com os
 * valores assinados entre -180° e 180°.
 */
const pvsystFile = [
  "PVsyst horizon export",
  ...Array.from({ length: 36 }, (_, index) => {
    const compass = index * 10;
    const pvsyst = ((-compass + 180 + 720) % 360) - 180;
    const elevation = compass >= 60 && compass <= 120 ? 20 : 3;
    return `${pvsyst.toFixed(0)}\t${elevation}`;
  }),
].join("\n");

test("detecta a convenção de bússola quando os azimutes passam de 180 sem negativos", () => {
  const detection = detectHorizonFormat(compassFile);

  assert.equal(detection.layout, "azimuth-elevation");
  assert.equal(detection.azimuthConvention, "compass");
  assert.equal(detection.requiresConventionChoice, false);
  assert.equal(detection.pointCount, 36);
  assert.equal(detection.detectedTool, "PVGIS");
});

test("azimutes assinados são declarados ambíguos, não adivinhados", () => {
  const detection = detectHorizonFormat(pvsystFile);

  assert.equal(detection.layout, "azimuth-elevation");
  assert.equal(detection.azimuthConvention, null);
  assert.equal(detection.requiresConventionChoice, true);
  assert.ok(
    detection.notes.some((note) => /espelham o horizonte/i.test(note)),
  );

  // E a importação recusa em vez de escolher por conta própria.
  const { result, errors } = importHorizonProfile(pvsystFile);
  assert.equal(result, null);
  assert.equal(errors[0].code, "ambiguous-convention");
  assert.match(errors[0].message, /espelha o horizonte/i);
});

test("a mesma barreira nas duas convenções produz o mesmo horizonte", () => {
  // Este é o teste que importa: ler o arquivo PVsyst com a convenção certa
  // tem de reproduzir o morro a leste, no mesmo lugar do arquivo de bússola.
  const compass = importHorizonProfile(compassFile).result;
  const pvsyst = importHorizonProfile(pvsystFile, {
    azimuthConvention: "pvsyst",
  }).result;

  assert.ok(compass && pvsyst);
  for (const azimuth of [0, 45, 90, 135, 180, 270, 315]) {
    const fromCompass = interpolateHorizonElevation(compass.points, azimuth);
    const fromPvsyst = interpolateHorizonElevation(pvsyst.points, azimuth);
    assert.ok(
      Math.abs(fromCompass - fromPvsyst) < 0.5,
      `azimute ${azimuth}: ${fromCompass} contra ${fromPvsyst}`,
    );
  }
  // E o morro está mesmo a leste nos dois.
  assert.ok(interpolateHorizonElevation(compass.points, 90) > 15);
  assert.ok(interpolateHorizonElevation(pvsyst.points, 90) > 15);
  assert.ok(interpolateHorizonElevation(compass.points, 270) < 10);
});

test("ler o arquivo PVsyst como bússola espelha o horizonte", () => {
  // A leitura errada precisa produzir resultado visivelmente diferente —
  // é o que justifica recusar a importação ambígua.
  const wrong = importHorizonProfile(pvsystFile, {
    azimuthConvention: "compass",
  }).result;

  assert.ok(wrong);
  // O morro migra do leste para o oeste.
  assert.ok(interpolateHorizonElevation(wrong.points, 270) > 15);
  assert.ok(interpolateHorizonElevation(wrong.points, 90) < 10);
});

test("coluna única é lida como elevações em passo constante", () => {
  const singleColumn = Array.from({ length: 72 }, (_, index) =>
    index >= 12 && index <= 24 ? "18" : "2",
  ).join("\n");
  const detection = detectHorizonFormat(singleColumn);

  assert.equal(detection.layout, "elevation-only");
  assert.equal(detection.stepDeg, 5);
  assert.equal(detection.azimuthConvention, "compass");

  const { result } = importHorizonProfile(singleColumn);
  assert.equal(result.points.length, 72);
  // Índices 12 a 24 com passo de 5° correspondem a 60°–120°.
  assert.ok(interpolateHorizonElevation(result.points, 90) > 15);
  assert.ok(interpolateHorizonElevation(result.points, 270) < 5);
});

test("o deslocamento do primeiro azimute é respeitado na coluna única", () => {
  const singleColumn = Array.from({ length: 36 }, (_, index) =>
    index === 0 ? "25" : "1",
  ).join("\n");
  const shifted = importHorizonProfile(singleColumn, {
    firstAzimuthDeg: 180,
  }).result;

  assert.ok(interpolateHorizonElevation(shifted.points, 180) > 20);
  assert.ok(interpolateHorizonElevation(shifted.points, 0) < 5);
});

test("uma convenção informada que contraria a detectada é avisada", () => {
  const { result } = importHorizonProfile(compassFile, {
    azimuthConvention: "pvsyst",
  });

  assert.ok(
    result.warnings.some((warning) => /contraria a detectada/i.test(warning)),
  );
});

test("arquivo sem números é recusado", () => {
  const { result, errors } = importHorizonProfile(
    "Relatório de horizonte\nsem dados numéricos aqui",
  );

  assert.equal(result, null);
  assert.equal(errors[0].code, "no-numeric-rows");
});

test("a procedência viaja nos avisos", () => {
  const { result } = importHorizonProfile(compassFile);

  assert.equal(result.version, HORIZON_IMPORT_VERSION);
  assert.ok(result.warnings.some((warning) => /PVGIS/.test(warning)));
  assert.ok(
    result.warnings.some((warning) => /azimuth-elevation/.test(warning)),
  );
});
