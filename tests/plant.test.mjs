import assert from "node:assert/strict";
import test from "node:test";

import {
  BIFACIAL_MODEL_VERSION,
  PLANT_MODEL_LIMITATIONS,
  TRACKER_MODEL_VERSION,
  calculateInfiniteShedsIrradiance,
  calculateInfiniteShedsViewFactors,
  calculateDualAxisOperatingOrientation,
  calculateSingleAxisOrientation,
  calculateSingleAxisOperatingOrientation,
  combineBifacialEffectiveIrradiance,
  createDefaultPlantConfiguration,
  normalizePlantConfiguration,
  orientationsEquivalent,
  plantConfigurationFingerprint,
  plantSupportsCurrentNearShadingScene,
  plantTotalStrings,
  validatePlantConfiguration,
} from "../app/plant.ts";

test("aplica stow noturno e por vento com prioridade de segurança", () => {
  const configuration = {
    kind: "single-axis",
    axisTiltDeg: 0,
    axisAzimuthDeg: 0,
    minRotationDeg: -60,
    maxRotationDeg: 60,
    backtracking: true,
    crossAxisTiltDeg: 0,
    nightStowAngleDeg: -5,
    windStowAngleDeg: 0,
    windStowSpeedMs: 12,
    rows: { collectorWidthM: 2.2, pitchM: 5, centerHeightM: 1.8, rowCount: 8 },
  };
  const night = calculateSingleAxisOperatingOrientation(95, 270, 2, configuration);
  const wind = calculateSingleAxisOperatingOrientation(50, 40, 15, configuration);
  const tracking = calculateSingleAxisOperatingOrientation(50, 40, 3, configuration);

  assert.equal(night.operatingMode, "night-stow");
  assert.equal(night.trackerThetaDeg, -5);
  assert.equal(wind.operatingMode, "wind-stow");
  assert.equal(wind.trackerThetaDeg, 0);
  assert.equal(tracking.operatingMode, "tracking");
});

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

test("migra um sistema legado para um campo fixo reprodutível", () => {
  const plant = createDefaultPlantConfiguration(electrical, 22, 4, 0.24);

  assert.equal(plant.schemaVersion, 4);
  assert.equal(plant.subarrays.length, 1);
  assert.equal(plant.subarrays[0].orientation.kind, "fixed");
  assert.equal(plant.subarrays[0].orientation.tiltDeg, 22);
  assert.equal(plant.subarrays[0].electrical.totalStrings, 10);
  assert.deepEqual(
    plant.subarrays[0].bifacial.groundAlbedoMonthly,
    Array.from({ length: 12 }, () => 0.24),
  );
  assert.equal(plantTotalStrings(plant), 10);
  assert.equal(plantSupportsCurrentNearShadingScene(plant), true);
  assert.equal(
    validatePlantConfiguration(plant, electrical).some(
      (validation) => validation.severity === "error",
    ),
    false,
  );
});

test("aplica a cena automática também ao campo bifacial", () => {
  const plant = createDefaultPlantConfiguration(electrical, 22, 0, 0.2);
  const bifacial = {
    ...plant,
    subarrays: plant.subarrays.map((field) => ({
      ...field,
      bifacial: { ...field.bifacial, enabled: true },
    })),
  };

  assert.equal(plantSupportsCurrentNearShadingScene(plant), true);
  assert.equal(plantSupportsCurrentNearShadingScene(bifacial), true);
});

test("normaliza tracker, alocação e parâmetros bifaciais", () => {
  const twoInverters = { ...electrical, inverterCount: 2 };
  const plant = normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "Tracker Norte",
          label: "Tracker norte",
          electrical: { ...electrical, totalStrings: 6, inverterCount: 1 },
          orientation: {
            kind: "single-axis",
            axisAzimuthDeg: 0,
            minRotationDeg: -55,
            maxRotationDeg: 55,
            rows: {
              collectorWidthM: 2.2,
              pitchM: 5.5,
              centerHeightM: 1.8,
              rowCount: 6,
            },
          },
          bifacial: {
            enabled: true,
            bifacialityFactor: 0.78,
            groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.3),
          },
        },
        {
          id: "fixo",
          electrical: { ...electrical, totalStrings: 4, inverterCount: 1 },
          orientation: { kind: "fixed", tiltDeg: 12, azimuthDeg: 350 },
        },
      ],
    },
    twoInverters,
  );

  assert.equal(plant.subarrays[0].id, "tracker-norte");
  assert.equal(plant.subarrays[0].orientation.kind, "single-axis");
  assert.equal(plant.subarrays[0].orientation.backtracking, true);
  assert.equal(plant.subarrays[0].bifacial.structureShadingPercent, 5);
  assert.equal(plantTotalStrings(plant), 10);
  assert.equal(
    validatePlantConfiguration(plant, twoInverters).some(
      (validation) => validation.severity === "error",
    ),
    false,
  );
  assert.equal(plantSupportsCurrentNearShadingScene(plant), true);
});

test("tracker defaults preserve ground clearance at both rotation limits", () => {
  const plant = normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "tracker-default",
          orientation: {
            kind: "single-axis",
            axisTiltDeg: 12,
            minRotationDeg: -60,
            maxRotationDeg: 60,
          },
        },
      ],
    },
    electrical,
  );

  assert.equal(
    validatePlantConfiguration(plant).some(
      (validation) => validation.id === "row-clearance",
    ),
    false,
  );
});

test("calcula orientação de eixo único na convenção pvlib/NREL", () => {
  const rows = {
    collectorWidthM: 2,
    pitchM: 5,
    centerHeightM: 1.8,
    rowCount: 12,
  };
  const base = {
    kind: "single-axis",
    axisTiltDeg: 0,
    axisAzimuthDeg: 0,
    minRotationDeg: -60,
    maxRotationDeg: 60,
    backtracking: false,
    crossAxisTiltDeg: 0,
    rows,
  };
  const east = calculateSingleAxisOrientation(45, 90, base);
  const west = calculateSingleAxisOrientation(45, 270, base);

  assert.ok(east);
  assert.ok(west);
  assert.ok(Math.abs(east.trackerThetaDeg - 45) < 1e-9);
  assert.ok(Math.abs(east.surfaceTiltDeg - 45) < 1e-9);
  assert.ok(Math.abs(east.surfaceAzimuthDeg - 90) < 1e-9);
  assert.ok(Math.abs(east.cosAoi - 1) < 1e-9);
  assert.ok(Math.abs(east.aoiDeg) < 1e-9);
  assert.equal(east.backtrackingCorrectionDeg, 0);
  assert.equal(east.mechanicalClippingDeg, 0);
  assert.ok(Math.abs(west.trackerThetaDeg + 45) < 1e-9);
  assert.ok(Math.abs(west.surfaceAzimuthDeg - 270) < 1e-9);
  assert.equal(calculateSingleAxisOrientation(95, 90, base), null);
  assert.match(TRACKER_MODEL_VERSION, /pvlib\/NREL/);
});

test("reconstructs a tilted-axis unit normal exactly like pvlib", () => {
  const orientation = {
    kind: "single-axis",
    axisTiltDeg: 12,
    axisAzimuthDeg: 170,
    minRotationDeg: -90,
    maxRotationDeg: 90,
    backtracking: false,
    crossAxisTiltDeg: 0,
    rows: {
      collectorWidthM: 2,
      pitchM: 5,
      centerHeightM: 1.8,
      rowCount: 10,
    },
  };
  const result = calculateSingleAxisOrientation(53, 78, orientation);

  assert.ok(result);
  // Golden values from pvlib projected_solar_zenith_angle followed by
  // calc_surface_orientation for these scalar inputs.
  assert.ok(Math.abs(result.trackerThetaDeg - -53.86024340606826) < 1e-10);
  assert.ok(Math.abs(result.surfaceTiltDeg - 54.76935674646177) < 1e-10);
  assert.ok(Math.abs(result.surfaceAzimuthDeg - 88.63344470015716) < 1e-10);
  assert.ok(Math.abs(result.aoiDeg - 8.765298756191076) < 1e-10);
});

test("uses the NREL slope-aware backtracking sign convention", () => {
  const base = {
    kind: "single-axis",
    axisTiltDeg: 0,
    axisAzimuthDeg: 180,
    minRotationDeg: -90,
    maxRotationDeg: 90,
    backtracking: true,
    crossAxisTiltDeg: 5,
    rows: {
      collectorWidthM: 2,
      pitchM: 5,
      centerHeightM: 2,
      rowCount: 10,
    },
  };
  const downWest = calculateSingleAxisOrientation(80, 90, base);
  const downEast = calculateSingleAxisOrientation(80, 90, {
    ...base,
    crossAxisTiltDeg: -5,
  });

  assert.ok(downWest);
  assert.ok(downEast);
  assert.ok(Math.abs(downWest.trackerThetaDeg - -2.633960964373472) < 1e-10);
  assert.ok(Math.abs(downEast.trackerThetaDeg - -30.50536364124558) < 1e-10);
});

test("aplica backtracking e depois respeita limites mecânicos", () => {
  const orientation = {
    kind: "single-axis",
    axisTiltDeg: 0,
    axisAzimuthDeg: 0,
    minRotationDeg: -10,
    maxRotationDeg: 10,
    backtracking: true,
    crossAxisTiltDeg: 0,
    rows: {
      collectorWidthM: 2,
      pitchM: 5,
      centerHeightM: 1.8,
      rowCount: 10,
    },
  };
  const lowSun = calculateSingleAxisOrientation(80, 90, orientation);

  assert.ok(lowSun);
  assert.ok(Math.abs(lowSun.idealThetaDeg - 80) < 1e-10);
  assert.ok(
    Math.abs(lowSun.backtrackedThetaDeg - 15.729339573567628) < 1e-10,
  );
  assert.ok(
    Math.abs(lowSun.backtrackingCorrectionDeg + 64.27066042643237) < 1e-10,
  );
  assert.ok(
    Math.abs(lowSun.mechanicalClippingDeg + 5.729339573567628) < 1e-10,
  );
  assert.equal(lowSun.trackerThetaDeg, 10);
});

test("integra visão de céu, solo e irradiância traseira sem ganho constante", () => {
  const rows = {
    collectorWidthM: 2,
    pitchM: 6,
    centerHeightM: 1.6,
    rowCount: 8,
  };
  const factors = calculateInfiniteShedsViewFactors(25, rows, 100);
  const irradiance = calculateInfiniteShedsIrradiance({
    surfaceTiltDeg: 25,
    surfaceAzimuthDeg: 0,
    solarZenithDeg: 35,
    solarAzimuthDeg: 0,
    ghiWm2: 900,
    dhiWm2: 120,
    dniWm2: 820,
    rows,
    albedo: 0.3,
    samples: 100,
  });

  assert.equal(irradiance.modelVersion, BIFACIAL_MODEL_VERSION);
  // Golden scalar values from pvlib.bifacial.infinite_sheds (isotropic).
  assert.ok(Math.abs(factors.frontSky - 0.9320401133726861) < 1e-12);
  assert.ok(Math.abs(factors.frontGround - 0.03544873302960738) < 1e-12);
  assert.ok(Math.abs(factors.rearSky - factors.frontGround) < 1e-12);
  assert.ok(Math.abs(factors.rearGround - factors.frontSky) < 1e-12);
  assert.ok(Math.abs(factors.groundSky - 0.6775031575859333) < 1e-12);
  assert.ok(
    Math.abs(irradiance.groundUnshadedFraction - 0.599257240102476) < 1e-12,
  );
  assert.ok(Math.abs(irradiance.front.directWm2 - 807.5423574700106) < 1e-9);
  assert.ok(Math.abs(irradiance.front.skyDiffuseWm2 - 111.84481360472233) < 1e-9);
  assert.ok(Math.abs(irradiance.front.groundDiffuseWm2 - 5.83543954954504) < 1e-9);
  assert.ok(Math.abs(irradiance.rear.skyDiffuseWm2 - 4.253847963552886) < 1e-9);
  assert.ok(Math.abs(irradiance.rear.groundDiffuseWm2 - 153.4290022380993) < 1e-9);
  assert.equal(irradiance.rear.directWm2, 0);
  assert.equal(irradiance.front.shadedFraction, 0);
  assert.equal(irradiance.rear.shadedFraction, 1);
  assert.ok(
    Math.abs(
      irradiance.front.globalWm2 -
        irradiance.front.directWm2 -
        irradiance.front.skyDiffuseWm2 -
        irradiance.front.groundDiffuseWm2,
    ) < 1e-10,
  );
  const lowSun = calculateInfiniteShedsIrradiance({
    surfaceTiltDeg: 25,
    surfaceAzimuthDeg: 0,
    solarZenithDeg: 80,
    solarAzimuthDeg: 0,
    ghiWm2: 200,
    dhiWm2: 30,
    dniWm2: 800,
    rows,
    albedo: 0.3,
    samples: 100,
  });
  assert.ok(
    Math.abs(lowSun.front.shadedFraction - 0.0917609232434412) < 1e-12,
  );
  assert.equal(lowSun.groundUnshadedFraction, 0);
  assert.ok(PLANT_MODEL_LIMITATIONS.some((item) => item.includes("2D")));
});

test("applies IAM only to direct irradiance in the pvlib contract", () => {
  const rows = {
    collectorWidthM: 2,
    pitchM: 6,
    centerHeightM: 1.6,
    rowCount: 8,
  };
  const input = {
    surfaceTiltDeg: 25,
    surfaceAzimuthDeg: 0,
    solarZenithDeg: 35,
    solarAzimuthDeg: 0,
    ghiWm2: 900,
    dhiWm2: 120,
    dniWm2: 820,
    rows,
    albedo: 0.3,
    samples: 100,
  };
  const reference = calculateInfiniteShedsIrradiance(input);
  const halfDirect = calculateInfiniteShedsIrradiance({
    ...input,
    frontIamFactor: 0.5,
    rearIamFactor: 0.5,
  });

  assert.ok(
    Math.abs(halfDirect.front.directWm2 - reference.front.directWm2 * 0.5) <
      1e-10,
  );
  assert.equal(halfDirect.front.skyDiffuseWm2, reference.front.skyDiffuseWm2);
  assert.equal(
    halfDirect.front.groundDiffuseWm2,
    reference.front.groundDiffuseWm2,
  );
  assert.equal(halfDirect.rear.skyDiffuseWm2, reference.rear.skyDiffuseWm2);
  assert.equal(
    halfDirect.rear.groundDiffuseWm2,
    reference.rear.groundDiffuseWm2,
  );
});

test("pondera somente a contribuição traseira por bifacialidade e perdas", () => {
  const result = combineBifacialEffectiveIrradiance(800, 200, {
    enabled: true,
    bifacialityFactor: 0.8,
    groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.25),
    structureShadingPercent: 5,
    rearMismatchPercent: 10,
  });

  assert.equal(result.frontContributionWm2, 800);
  assert.equal(result.rearIncidentWm2, 200);
  assert.ok(Math.abs(result.rearStructureLossWm2 - 10) < 1e-9);
  assert.ok(Math.abs(result.rearStructureEquivalentLossWm2 - 8) < 1e-9);
  assert.ok(Math.abs(result.rearMismatchLossWm2 - 15.2) < 1e-9);
  assert.ok(Math.abs(result.effectiveWm2 - 936.8) < 1e-9);
});

test("fingerprint ignora nomes e ordem, mas detecta mudança física", () => {
  const base = normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "a",
          label: "Campo A",
          electrical: { ...electrical, totalStrings: 4 },
        },
        {
          id: "b",
          label: "Campo B",
          electrical: { ...electrical, totalStrings: 6 },
        },
      ],
    },
    electrical,
  );
  const reordered = {
    ...base,
    subarrays: [
      { ...base.subarrays[1], label: "Outro nome" },
      { ...base.subarrays[0], label: "Nome de apresentação" },
    ],
  };
  const changed = {
    ...base,
    subarrays: base.subarrays.map((field, index) =>
      index
        ? field
        : {
            ...field,
            orientation: {
              ...field.orientation,
              tiltDeg: field.orientation.kind === "fixed" ? 21 : undefined,
            },
          },
    ),
  };

  assert.equal(
    plantConfigurationFingerprint(base),
    plantConfigurationFingerprint(reordered),
  );
  assert.notEqual(
    plantConfigurationFingerprint(base),
    plantConfigurationFingerprint(changed),
  );
});

test("fingerprint canonicalizes nested equipment snapshots", () => {
  const left = createDefaultPlantConfiguration(electrical);
  const right = createDefaultPlantConfiguration(electrical);
  left.subarrays[0].electrical.moduleSnapshot = {
    id: "snapshot",
    pmaxW: 580,
    source: { kind: "manual", checksum: "abc" },
  };
  right.subarrays[0].electrical.moduleSnapshot = {
    source: { checksum: "abc", kind: "manual" },
    pmaxW: 580,
    id: "snapshot",
  };
  const rows = left.subarrays[0].orientation.rows;
  left.subarrays[0].orientation.rows = {
    collectorWidthM: rows.collectorWidthM,
    pitchM: rows.pitchM,
    centerHeightM: rows.centerHeightM,
    rowCount: rows.rowCount,
  };
  right.subarrays[0].orientation.rows = {
    rowCount: rows.rowCount,
    centerHeightM: rows.centerHeightM,
    pitchM: rows.pitchM,
    collectorWidthM: rows.collectorWidthM,
  };

  assert.equal(
    plantConfigurationFingerprint(left),
    plantConfigurationFingerprint(right),
  );
});

test("bloqueia alocação, GCR, altura e faixas bifaciais inválidas", () => {
  const plant = createDefaultPlantConfiguration(electrical, 20, 0);
  plant.subarrays[0].electrical.totalStrings = 9;
  plant.subarrays[0].orientation.rows.pitchM = 1;
  plant.subarrays[0].orientation.rows.centerHeightM = 0.1;
  plant.subarrays[0].bifacial.bifacialityFactor = 1.2;
  const validations = validatePlantConfiguration(plant, electrical);

  assert.ok(validations.some((validation) => validation.id === "string-allocation"));
  assert.ok(validations.some((validation) => validation.id === "row-pitch"));
  assert.ok(validations.some((validation) => validation.id === "row-clearance"));
  assert.ok(validations.some((validation) => validation.id === "bifacial-parameters"));
});

test("rejects non-finite tracker and bifacial parameters", () => {
  const plant = normalizePlantConfiguration(
    {
      subarrays: [
        {
          id: "tracker",
          orientation: {
            kind: "single-axis",
            axisTiltDeg: 0,
            axisAzimuthDeg: 0,
            minRotationDeg: -60,
            maxRotationDeg: 60,
            crossAxisTiltDeg: 0,
          },
          bifacial: { enabled: true },
        },
      ],
    },
    electrical,
  );
  plant.subarrays[0].orientation.axisTiltDeg = Number.NaN;
  plant.subarrays[0].bifacial.structureShadingPercent = Number.NaN;
  const validations = validatePlantConfiguration(plant);

  assert.ok(validations.some((validation) => validation.id === "tracker-axis"));
  assert.ok(
    validations.some((validation) => validation.id === "bifacial-parameters"),
  );
});

test("compara orientações sem confundir azimutes circulares", () => {
  const rows = {
    collectorWidthM: 2,
    pitchM: 5,
    centerHeightM: 1.5,
    rowCount: 5,
  };
  assert.equal(
    orientationsEquivalent(
      { kind: "fixed", tiltDeg: 20, azimuthDeg: 359.9998, rows },
      { kind: "fixed", tiltDeg: 20, azimuthDeg: 0.0002, rows },
    ),
    true,
  );
});

test("bifacial aplica transparência estrutural e sujidade traseira mensal", () => {
  const result = combineBifacialEffectiveIrradiance(800, 200, {
    enabled: true,
    bifacialityFactor: 0.8,
    groundAlbedoMonthly: Array.from({ length: 12 }, () => 0.25),
    structureShadingPercent: 20,
    structureTransparencyPercent: 50,
    rearMismatchPercent: 10,
    rearIamB0: 0.05,
    rearSoilingPercent: 5,
    rearSoilingMonthlyPercent: [0, 10, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  }, 2);
  assert.ok(Math.abs(result.rearStructureLossWm2 - 20) < 1e-9);
  assert.ok(Math.abs(result.rearSoilingLossWm2 - 18) < 1e-9);
  assert.ok(Math.abs(result.rearBifacialContributionWm2 - 116.64) < 1e-9);
  assert.ok(Math.abs(result.effectiveWm2 - 916.64) < 1e-9);
});

test("tracker de dois eixos aponta ao Sol e respeita stow e limites", () => {
  const configuration = {
    kind: "dual-axis",
    minTiltDeg: 5,
    maxTiltDeg: 70,
    minAzimuthDeg: 45,
    maxAzimuthDeg: 315,
    nightStowTiltDeg: 10,
    nightStowAzimuthDeg: 180,
    windStowTiltDeg: 5,
    windStowAzimuthDeg: 180,
    windStowSpeedMs: 12,
    rows: { collectorWidthM: 2, pitchM: 6, centerHeightM: 2, rowCount: 8 },
  };
  const tracking = calculateDualAxisOperatingOrientation(35, 120, 3, configuration);
  const clipped = calculateDualAxisOperatingOrientation(82, 20, 3, configuration);
  const wind = calculateDualAxisOperatingOrientation(35, 120, 14, configuration);
  const night = calculateDualAxisOperatingOrientation(96, 250, 2, configuration);
  assert.equal(tracking.operatingMode, "tracking");
  assert.ok(Math.abs(tracking.cosAoi - 1) < 1e-9);
  assert.equal(clipped.surfaceTiltDeg, 70);
  assert.equal(clipped.surfaceAzimuthDeg, 45);
  assert.equal(wind.operatingMode, "wind-stow");
  assert.equal(wind.surfaceTiltDeg, 5);
  assert.equal(night.operatingMode, "night-stow");
  assert.equal(night.surfaceAzimuthDeg, 180);
});
