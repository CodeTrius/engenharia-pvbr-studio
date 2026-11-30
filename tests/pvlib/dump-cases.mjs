/**
 * Emite em stdout, como JSON, os casos de comparação com o pvlib.
 *
 * Cada caso carrega apenas ENTRADAS: os parâmetros de um diodo que o motor
 * calcula e as condições de céu e geometria. O `build-fixture.py` consome esta
 * saída, pergunta a resposta ao pvlib e grava o fixture de referência. Os
 * resultados do PVBR não são gravados — quem os confere é o teste Node.
 */
import { findModule, moduleIvSolution } from "../../app/electrical.ts";
import { calculateTransposition } from "../../app/transposition.ts";
import { DEFAULT_PHYSICAL_IAM } from "../../app/iam.ts";

const oneDiodeModule = {
  ...findModule("pvbr-topcon-580"),
  id: "one-diode-csi",
  cellsInSeries: 72,
  oneDiode: {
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
  },
};

const oneDiode = [];
for (const irradianceWm2 of [100, 200, 400, 600, 800, 1000, 1100]) {
  for (const cellTemperatureC of [-10, 0, 15, 25, 40, 55, 70]) {
    const solution = moduleIvSolution(
      oneDiodeModule,
      irradianceWm2,
      cellTemperatureC,
    );
    if (!solution) continue;
    oneDiode.push({
      irradianceWm2,
      cellTemperatureC,
      parameters: {
        photocurrentA: solution.parameters.photocurrentA,
        saturationCurrentA: solution.parameters.saturationCurrentA,
        thermalVoltageV: solution.parameters.thermalVoltageV,
        seriesResistanceOhm: solution.parameters.seriesResistanceOhm,
        shuntResistanceOhm: solution.parameters.shuntResistanceOhm,
      },
    });
  }
}

const toRad = (deg) => (deg * Math.PI) / 180;
const skies = [
  { label: "céu limpo", dniWm2: 900, dhiWm2: 80 },
  { label: "parcialmente nublado", dniWm2: 450, dhiWm2: 280 },
  { label: "encoberto", dniWm2: 30, dhiWm2: 220 },
  { label: "muito limpo", dniWm2: 980, dhiWm2: 50 },
];

const transposition = [];
for (const model of ["isotropic", "hay-davies", "perez-ineichen"]) {
  for (const sky of skies) {
    for (const solarZenithDeg of [20, 40, 60, 75]) {
      for (const [surfaceTiltDeg, surfaceAzimuthDeg] of [
        [20, 0],
        [30, 180],
        [15, 90],
        [45, 315],
      ]) {
        const input = {
          ghiWm2: sky.dhiWm2 + sky.dniWm2 * Math.cos(toRad(solarZenithDeg)),
          dhiWm2: sky.dhiWm2,
          dniWm2: sky.dniWm2,
          solarZenithDeg,
          solarAzimuthDeg: 30,
          surfaceTiltDeg,
          surfaceAzimuthDeg,
          groundAlbedo: 0.2,
          dayOfYear: 172,
        };
        const result = calculateTransposition({ ...input, configuration: model });
        transposition.push({
          model,
          sky: sky.label,
          input,
          extraterrestrialDniWm2: result.diagnostics.extraterrestrialDniWm2,
          relativeAirMass: result.diagnostics.relativeAirMass,
        });
      }
    }
  }
}

// Posição solar: as equações NOAA não dependem do ano, então a comparação com
// o SPA do pvlib mede também esse truncamento. O ano de referência é fixado no
// fixture para que a diferença seja reprodutível.
const solarPositionYear = 2023;
const solarPosition = [];
for (const site of [
  { label: "Piracicaba", latitudeDeg: -22.72, longitudeDeg: -47.65, timeZone: -3 },
  { label: "Petrolina", latitudeDeg: -9.39, longitudeDeg: -40.5, timeZone: -3 },
  { label: "Porto Alegre", latitudeDeg: -30.03, longitudeDeg: -51.23, timeZone: -3 },
  { label: "Boa Vista", latitudeDeg: 2.82, longitudeDeg: -60.67, timeZone: -4 },
]) {
  for (const dayNumber of [15, 80, 172, 264, 355]) {
    for (const localHour of [8, 10, 12, 14, 16]) {
      solarPosition.push({
        site: site.label,
        latitudeDeg: site.latitudeDeg,
        longitudeDeg: site.longitudeDeg,
        timeZone: site.timeZone,
        dayNumber,
        localHour,
      });
    }
  }
}

// Temperatura de célula. `u1 = 0` deixa a condição de vento explícita no caso;
// o teste Node é que monta os dois módulos comparados — o de referência e um
// que zera as extensões do PVsyst (absorção e eficiência extraída).
const cellTemperature = [];
for (const poaWm2 of [200, 500, 800, 1000]) {
  for (const ambientTemperatureC of [5, 20, 35]) {
    for (const windSpeedMs of [0, 1, 3, 6]) {
      const thermalU0Wm2K = 29;
      const thermalU1Wm2KPerMs = 0;
      cellTemperature.push({
        poaWm2,
        ambientTemperatureC,
        windSpeedMs,
        thermalU0Wm2K,
        thermalU1Wm2KPerMs,
      });
    }
  }
}

// Tracker de eixo único. O PVBR declara ser porta escalar de
// `pvlib.tracking.singleaxis`; estes casos varrem eixo inclinado, azimute de
// eixo fora do norte-sul, inclinação transversal e limites mecânicos, que é
// onde uma porta costuma divergir do original.
const singleAxis = [];
for (const geometry of [
  { axisTiltDeg: 0, axisAzimuthDeg: 0, crossAxisTiltDeg: 0, label: "eixo N-S horizontal" },
  { axisTiltDeg: 10, axisAzimuthDeg: 0, crossAxisTiltDeg: 0, label: "eixo N-S inclinado" },
  { axisTiltDeg: 0, axisAzimuthDeg: 20, crossAxisTiltDeg: 0, label: "eixo girado" },
  { axisTiltDeg: 5, axisAzimuthDeg: 350, crossAxisTiltDeg: -8, label: "encosta transversal" },
]) {
  for (const backtracking of [true, false]) {
    for (const gcrCase of [
      { collectorWidthM: 2, pitchM: 5 },
      { collectorWidthM: 4, pitchM: 6 },
    ]) {
      for (const solarZenithDeg of [15, 35, 55, 75, 85]) {
        for (const solarAzimuthDeg of [60, 90, 180, 270, 300]) {
          singleAxis.push({
            label: geometry.label,
            solarZenithDeg,
            solarAzimuthDeg,
            axisTiltDeg: geometry.axisTiltDeg,
            axisAzimuthDeg: geometry.axisAzimuthDeg,
            crossAxisTiltDeg: geometry.crossAxisTiltDeg,
            backtracking,
            maxRotationDeg: 60,
            collectorWidthM: gcrCase.collectorWidthM,
            pitchM: gcrCase.pitchM,
          });
        }
      }
    }
  }
}

// Bifacialidade. O PVBR declara usar o infinite-sheds; estes casos varrem
// GCR, altura do coletor e posição solar, que é onde os fatores de vista e a
// fração iluminada do solo mais mudam.
const infiniteSheds = [];
for (const rows of [
  { collectorWidthM: 2, pitchM: 5, centerHeightM: 1.5, rowCount: 12 },
  { collectorWidthM: 4, pitchM: 6, centerHeightM: 2.5, rowCount: 12 },
  { collectorWidthM: 2, pitchM: 8, centerHeightM: 1, rowCount: 12 },
]) {
  for (const surfaceTiltDeg of [10, 25, 40]) {
    for (const solarZenithDeg of [25, 45, 70]) {
      for (const solarAzimuthDeg of [90, 180, 300]) {
        infiniteSheds.push({
          surfaceTiltDeg,
          surfaceAzimuthDeg: 0,
          solarZenithDeg,
          solarAzimuthDeg,
          ghiWm2: 700,
          dhiWm2: 200,
          dniWm2: 750,
          albedo: 0.25,
          rows,
        });
      }
    }
  }
}

// IAM físico: os parâmetros do vidro são os mesmos nos dois lados, então a
// comparação isola a equação de Fresnel mais Bouguer.
const iamPhysical = [];
for (const angleDeg of [0, 5, 10, 20, 30, 40, 50, 60, 70, 75, 80, 85, 87.5]) {
  iamPhysical.push({
    angleDeg,
    refractiveIndex: DEFAULT_PHYSICAL_IAM.refractiveIndex,
    extinctionCoefficientPerM: DEFAULT_PHYSICAL_IAM.extinctionCoefficientPerM,
    thicknessM: DEFAULT_PHYSICAL_IAM.thicknessM,
  });
}

process.stdout.write(
  JSON.stringify({
    iamPhysical,
    oneDiode,
    transposition,
    solarPositionYear,
    solarPosition,
    cellTemperature,
    singleAxis,
    infiniteSheds,
  }),
);
