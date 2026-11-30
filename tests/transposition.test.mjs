import assert from "node:assert/strict";
import test from "node:test";

import {
  TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION,
  TRANSPOSITION_MODEL_METADATA,
  TRANSPOSITION_MODEL_VERSION,
  calculateAoiProjection,
  calculateExtraterrestrialDni,
  calculateRelativeAirMass,
  calculateTransposition,
  normalizeTranspositionConfiguration,
  validateTranspositionConfiguration,
  validateTranspositionInput,
} from "../app/transposition.ts";

const referenceInput = {
  ghiWm2: 800,
  dhiWm2: 120,
  dniWm2: 850,
  solarZenithDeg: 35,
  solarAzimuthDeg: 0,
  surfaceTiltDeg: 25,
  surfaceAzimuthDeg: 0,
  groundAlbedo: 0.2,
  dayOfYear: 172,
};

function almostEqual(actual, expected, tolerance = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `esperado ${expected}, recebido ${actual}`,
  );
}

test("normaliza o modelo legado e aliases sem perder a versão auditável", () => {
  assert.deepEqual(normalizeTranspositionConfiguration(), {
    schemaVersion: TRANSPOSITION_CONFIGURATION_SCHEMA_VERSION,
    model: "isotropic",
  });
  assert.equal(normalizeTranspositionConfiguration("hay").model, "hay-davies");
  assert.equal(
    normalizeTranspositionConfiguration({ model: "perez" }).model,
    "perez-ineichen",
  );
  assert.equal(
    calculateTransposition(referenceInput).modelVersion,
    TRANSPOSITION_MODEL_VERSION,
  );
});

test("rejeita modelos e entradas físicas inválidas e alerta fechamento radiométrico", () => {
  assert.equal(
    validateTranspositionConfiguration("modelo-inexistente")[0].severity,
    "error",
  );

  const invalid = validateTranspositionInput({
    ...referenceInput,
    configuration: "hay-davies",
    dniWm2: -1,
    groundAlbedo: 1.2,
    dayOfYear: 0,
  });
  assert.ok(invalid.some((item) => item.id === "dni" && item.severity === "error"));
  assert.ok(invalid.some((item) => item.id === "ground-albedo"));
  assert.ok(invalid.some((item) => item.id === "day-of-year"));
  assert.throws(
    () =>
      calculateTransposition({
        ...referenceInput,
        configuration: "modelo-inexistente",
      }),
    RangeError,
  );

  const inconsistent = validateTranspositionInput({
    ...referenceInput,
    ghiWm2: 100,
  });
  assert.ok(
    inconsistent.some(
      (item) => item.id === "irradiance-closure" && item.severity === "warning",
    ),
  );
});

test("calcula geometria solar e irradiância extraterrestre pelo contrato publicado", () => {
  almostEqual(calculateAoiProjection(25, 0, 35, 0), Math.cos((10 * Math.PI) / 180));
  almostEqual(calculateExtraterrestrialDni(172), 1321.6235925714136, 1e-9);
  almostEqual(calculateRelativeAirMass(35), 1.2198742289986713, 1e-12);
  assert.equal(calculateRelativeAirMass(90), null);
});

test("isotrópico separa feixe, céu e solo com fatores de vista exatos", () => {
  const result = calculateTransposition({
    ...referenceInput,
    configuration: "isotropic",
  });

  almostEqual(result.components.beamWm2, 837.0865900603769);
  almostEqual(result.components.isotropicSkyDiffuseWm2, 114.378467222199);
  assert.equal(result.components.circumsolarDiffuseWm2, 0);
  assert.equal(result.components.horizonBrighteningDiffuseWm2, 0);
  almostEqual(result.components.groundReflectedWm2, 7.495377037068005);
  almostEqual(result.poaGlobalWm2, 958.9604343196439);
});

test("Hay-Davies reproduz a equação de anisotropia e mantém circumsolar separado", () => {
  const result = calculateTransposition({
    ...referenceInput,
    configuration: "hay-davies",
  });

  almostEqual(result.diagnostics.anisotropyIndex, 0.6431483251189544);
  almostEqual(result.diagnostics.projectionRatio, 1.202228279692572);
  almostEqual(result.components.isotropicSkyDiffuseWm2, 40.81614759856849);
  almostEqual(result.components.circumsolarDiffuseWm2, 92.78533253939035);
  assert.equal(result.components.horizonBrighteningDiffuseWm2, 0);
  almostEqual(result.poaSkyDiffuseWm2, 133.60148013795884);
});

test("Perez-Ineichen 1990 reproduz coeficientes, classe e três termos difusos", () => {
  const result = calculateTransposition({
    ...referenceInput,
    configuration: "perez-ineichen",
  });

  assert.equal(result.diagnostics.perezClearnessBin, 8);
  almostEqual(result.diagnostics.perezClearness, 6.724858184256603);
  almostEqual(result.diagnostics.perezBrightness, 0.11076142125688536);
  almostEqual(result.diagnostics.perezF1, 0.48906470569949473);
  almostEqual(result.diagnostics.perezF2, 0.1568086977169707);
  almostEqual(result.components.isotropicSkyDiffuseWm2, 58.43999581181493);
  almostEqual(result.components.circumsolarDiffuseWm2, 70.55609037497491);
  almostEqual(result.components.horizonBrighteningDiffuseWm2, 7.952426310596273);
  almostEqual(result.poaSkyDiffuseWm2, 136.94851249738613);
  almostEqual(result.poaGlobalWm2, 981.530479594831);
});

test("Perez preserva o termo de escurecimento do horizonte e fecha o balanço", () => {
  const result = calculateTransposition({
    configuration: "perez-ineichen",
    ghiWm2: 200,
    dhiWm2: 180,
    dniWm2: 40,
    solarZenithDeg: 60,
    solarAzimuthDeg: 180,
    surfaceTiltDeg: 90,
    surfaceAzimuthDeg: 180,
    groundAlbedo: 0.2,
    dayOfYear: 80,
  });

  assert.ok(result.components.horizonBrighteningDiffuseWm2 < 0);
  almostEqual(
    result.poaSkyDiffuseWm2,
    result.components.isotropicSkyDiffuseWm2 +
      result.components.circumsolarDiffuseWm2 +
      result.components.horizonBrighteningDiffuseWm2,
  );
  almostEqual(
    result.poaGlobalWm2,
    result.components.beamWm2 +
      result.poaSkyDiffuseWm2 +
      result.components.groundReflectedWm2,
  );
});

test("plano horizontal conserva DHI e feixe horizontal nos três modelos", () => {
  for (const model of ["isotropic", "hay-davies", "perez-ineichen"]) {
    const result = calculateTransposition({
      ...referenceInput,
      configuration: model,
      surfaceTiltDeg: 0,
      surfaceAzimuthDeg: 180,
    });
    const expectedBeam =
      referenceInput.dniWm2 *
      Math.cos((referenceInput.solarZenithDeg * Math.PI) / 180);
    almostEqual(result.components.beamWm2, expectedBeam);
    almostEqual(result.poaSkyDiffuseWm2, referenceInput.dhiWm2);
    assert.equal(result.components.groundReflectedWm2, 0);
  }
});

test("fallback noturno permanece finito e não cria componente direta", () => {
  for (const model of ["hay-davies", "perez-ineichen"]) {
    const result = calculateTransposition({
      ...referenceInput,
      configuration: model,
      ghiWm2: 20,
      dhiWm2: 20,
      dniWm2: 0,
      solarZenithDeg: 100,
      surfaceTiltDeg: 60,
    });
    assert.equal(result.components.beamWm2, 0);
    almostEqual(result.poaSkyDiffuseWm2, 15);
    assert.equal(result.diagnostics.usedNightIsotropicFallback, true);
    assert.ok(Number.isFinite(result.poaGlobalWm2));
  }
});

test("metadados descrevem capacidades, fontes e limitações de cada modelo", () => {
  for (const model of ["isotropic", "hay-davies", "perez-ineichen"]) {
    const metadata = TRANSPOSITION_MODEL_METADATA[model];
    assert.equal(metadata.id, model);
    assert.ok(metadata.references.every((reference) => reference.startsWith("https://")));
    assert.ok(metadata.limitations.length >= 2);
  }
  assert.equal(
    TRANSPOSITION_MODEL_METADATA["perez-ineichen"].includesHorizonBrightening,
    true,
  );
});
